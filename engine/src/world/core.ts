/**
 * The world's core. One process holds world.db, one loop moves it, and everything that changes it goes through apply.
 *
 * apply(actor, req, {seen}) is the one path, for a client's intent and for the world's own wakes alike. It's synchronous and never
 * awaits, because BEGIN IMMEDIATE on one connection can't survive an await. Inside one transaction it checks seen (a verb that moves
 * you checks rev; any other act checks acts; a read needs neither), runs the keeper's own rules on the caller the door named
 * (whereabouts-service.ts answer, with world-keeper.ts joined: the same laws, the same tests), writes what's told into the outbox,
 * and commits. Telling is a row, written with the effect; sending is after the commit, by cursor.
 *
 * Entities: players are Rules' bodies (store.ts). Anything else is a kind from the mudlib, { kind, nextWake?, onWake?, onEvent?,
 * read?, deadlineMs? }, one row each, saying when it next wants waking (`wake_at`, the earliest of all its dues). A
 * player's wake is falling asleep, at last act + 30 min, told to whoever is there.
 *
 * The loop: one setTimeout, to the earliest of a wake, a call's expiry, and the outbox's oldest row aging out (so an idle world still
 * forgets on time), capped at an hour (past 2^31-1 ms Bun fires at once). A drain takes the earliest due each time and
 * applies it at its own due time, so a wake that arms something earlier still runs in order, and catch-up is capped per kind (a week
 * down doesn't mean 10,000 cat steps). Boot drains first, then arms.
 *
 * A kind that throws is rolled back, logged by its id, and left with no wake: it wakes next on an event or a reload, so it can't spin
 * the chip. A wake that asks to wake again at once is the same spin, and is treated the same. A mob notices by an outbox
 * row of its own, delivered with the event in hand (onEvent), each in its own apply, deleted in the same transaction. A feed's read
 * runs outside apply, against its deadline; late, hung or throwing, it's logged and stays unread.
 */
import { deckCall } from "./deck-call.ts";
import type { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listWalks } from "../../../interaction/walks.ts";
import {
  figureCanSit,
  isSeatedAtSpot,
  loadAvatarCatalog,
  mindFormById,
  mindFormOfOwner,
  toVisibleForm,
  validateAvatarChoice,
  visibleMindForm,
  type AvatarCatalog,
  type VisibleForm,
} from "../../../interaction/mind-forms.ts";
import { inViewAt } from "../../../interaction/arrival.ts";
import { houseFile, keepersOf } from "../../../interaction/keepers.ts";
import { IDLE_MIN, readWalk, Rules, type Spot, type Stepped } from "../../../interaction/whereabouts.ts";
import { answer as keeperAnswer, type Attached } from "../../../interaction/whereabouts-service.ts";
import { joinWorld, OVERVIEW_FOR } from "../../../interaction/world-keeper.ts";
import { busy, DECK, type Standing, type WorldGuard } from "./standing.ts";
import { agedWind } from "../../../interaction/boat-laws.ts";
import type { Heard, Reach } from "../../../interaction/reach.ts";
import { EngineMarks, EngineStore, openWorldDb, wallStore, type WallStore } from "./store.ts";
import { Trails } from "./trails.ts";
import { renameAtOpen } from "./renames-at-open.ts";
import { householdRenamesBeside, houseRenames } from "../../../interaction/room-renames.ts";

/** How long the outbox keeps a told event: a cursor older than this is an explicit gap. */
export const OUTBOX_KEEP_MS = 10 * 60_000;
/** The loop never sleeps longer than this, whatever's due: Bun fires a longer timeout at once. */
export const ARM_CAP_MS = 3_600_000;
/** Catch-up: past this many wakes of one kind in one drain, the rest of that kind wake once, now, not at every due they missed. */
export const CATCH_UP_PER_KIND = 100;
/** When the loop itself fails (a bad disk, a bad row: not a kind, which fails alone), it logs and tries again this much later. */
export const LOOP_RETRY_MS = 60_000;
/** A wake or a kind's event that the talk guard refused is tried again after this long (putOff). Each try can wait the guard's
 *  whole wait on the world's one thread, so a messaging side that has frozen costs the world that wait once a second, not in a spin. */
export const HELD_AGAIN_MS = 1000;
/**
 * How long a walker has to stay in a room they came into before everyone in it the step didn't ring is rung (the human behind this repository:
 * "any of the siblings arriving provides ambient information on the arrival ... When one enters the room,
 * you should be told"). Everyone in the room is
 * told at once, riding along, so it's there at their next look if that comes within the outbox's ten minutes (OUTBOX_KEEP_MS; past
 * it, it's gone, and a look on a route that has acked before says gap); only someone awake at the walker's own place is rung at the step.
 * If the walker is still in the room this much later, the rest are rung. Someone passing (a carry's step) is gone by then.
 */
export const SETTLE_MS = 10_000;
/** A walker who stays, goes and comes back rings the same ear once in this long, as foldTelling folds an arrival. */
export const SETTLE_FOLD_MS = 60_000;
/** A feed that names no deadline gets this long to answer. */
export const FEED_DEADLINE_MS = 5_000;

export type Seen = { rev: number; acts: number };
/** What a kind is shown of an entity: its id, where it is, and its own data. */
export type View = { id: string; kind: string; room: string | null; place: string | null; carried_by?: string | null; rev?: number; data: Record<string, any> };
/** One line of a vehicle's log. It names who only while her voyage is open, or if it's signed on purpose (the root's rule: endVoyage forgets the rest). */
export type LogEntry = { who: string; act: string; at: string | null; ms: number; words?: string | null; signed?: boolean };
/**
 * What a kind's hook or verb can do. set: its own entity's data (a hook's; a verb has no entity of its own). update and move reach
 * only entities of the kind's own kind, never a player's row (nobody can write where anyone is), and a move is refused into
 * a closed room, as a door stops the cat today. tell: an event to one recipient, in the same transaction. The reads are the
 * three the cat's rules have from catWorld: rooms, who's awake in one, whether its door is shut.
 */
export type Ctx = {
  theatreBill?: string;
  displayName?: (id: string) => string;
  now: number;
  set(d: Record<string, unknown>): void;
  entity(id: string): View;
  update(id: string, d: Record<string, unknown>): { ok: boolean; why?: string };
  move(id: string, to: Spot): { ok: boolean; why?: string };
  /** ring: this one is waiting on them (a stroke on their oar, their vehicle coming in), so it may spend a turn; else it rides along. */
  tell(recipient: string, world: Record<string, unknown>, opts?: { ring?: boolean }): void;
  rooms(): string[];
  here(room: string): string[];
  /** Who's awake at one place: who the cat is with or asks is only ever someone at her own place. */
  at(room: string, place: string): string[];
  /** Nobody's at that place at all, awake or asleep. Never says who (a free chair at the kitchen table; at() leaves sleepers out). */
  empty(room: string, place: string): boolean;
  /** Whether somebody awake has a seat where they are, by the rule the page draws by: a body that can't sit, or a second at one chair, stands. */
  seated(room: string, place: string, who: string): boolean;
  closed(room: string): boolean;
  /** Who's being carried by this entity of the kind's own. */
  riders(id: string): string[];
  /** Whether a player is awake now, as the world's rules read it. */
  awake(who: string): boolean;
  /** The small sound the body they're in now makes, in their own words (bodies.json `sound`), or null when they've written none. Never a name. */
  sound(who: string): string | null;
  /** Narrow island-only doors: list all players ashore on `island` (awake or asleep)
   *  and gently move a stranded shore body to `lighthouse/foot` inside tx(). Granted only to kind "verdemere". */
  ashoreOnIsland?(): string[];
  returnFromIsland?(who: string, words: string): { ok: boolean; why?: string };
  /** The two narrow doors onto a body (a kind writes no player's row): only a verb's own actor, only where the vehicle is, each
   *  bumping rev and acts, because you've been moved. Neither takes a place: you get on where she is and off where she is, and if
   *  that isn't ground, you stay aboard. Past these, nothing a kind does can say where anyone is. */
  board(id: string): { ok: boolean; why?: string };
  alight(): { ok: boolean; why?: string };
  shipsLog: { add(e: LogEntry): void; read(n: number): LogEntry[]; endVoyage(): void };
  /** Each room's wall (room memory): its pieces in the world's own tables, nothing ever deleted. */
  wall: WallStore;
  /** Who keeps a room: its walk's `owner`, or null. */
  /** Who keeps a room: the household's `household.rooms.<id>.keeper`, never the base's (interaction/keepers.ts). */
  keepersOf(room: string): string[];
  /** The household's humans (engine/house.json `household.humans`, as the arrival reads them). */
  humans(): string[];
  /** The household's agents, each with the colour they chose (`household.colours`: name to colour, in the file's order; an agent
   *  the file gives no colour is left out): the lighthouse's panes. The household's word, never the base's. */
  colours(): [string, string][];
};
/** A verb a kind adds to the world (pet, boat.raise, pull). seen says which half of seen it checks; "none" must say why it's safe
 *  to repeat (it's an open door on any verb that changes something). An accepted "acts" verb bumps the actor's acts.
 *  requireSeen also requires the token on direct core calls; keepAwake:false makes a pure read leave the body alone. Both are opt-in. */
export type Verb = { seen: "rev" | "acts" | "none"; requireSeen?: boolean; keepAwake?: boolean; why?: string; run(actor: View, args: Record<string, unknown>, ctx: Ctx): any };
/** What a shared thing shows where it reaches: its state, and the acts it offers there (each its kind's verb `${kind}.${act}`). */
export type Shared = { detail?: string; keeps?: string; state: Record<string, unknown>; acts: string[] };
/** One shared thing as it reaches someone: which, where it is, what it shows and offers them, and its words, which are its describe's. */
export type Thing = { say?: Record<string, string>; hint?: Record<string, string>; detail?: string; keeps?: string; id: string; kind: string; at: { room: string; place: string | null }; state: Record<string, unknown>; words: string; acts: string[] };
export type Kind = {
  kind: string;
  /** Short button labels for a person. Only the actions offered here reach the page. */
  say?: Record<string, string>;
  /** Two or three words beside a verb that could be taken two ways, for whoever reads the acts as words: take (carry home). The verb stays
   *  the verb. Two of us took our own chairs home inside a minute, meaning to sit in them. */
  hint?: Record<string, string>;
  /** An opt-in hint at boot, used only to bring an existing wake forward (or wake an unscheduled row).
   * It does not change data: the ordinary onWake hook still performs any adaptation. */
  startupWake?(e: View, now: number): number | null | undefined;
  /** A feed may have changed stations. Check the saved reading before any consumer sees it, even on the first look. */
  acceptsReading?(data: Record<string, unknown>): boolean;
  nextWake?(e: View, now: number): number | null | undefined;
  onWake?(e: View, ctx: Ctx): void;
  onEvent?(e: View, ev: unknown, ctx: Ctx): void;
  onRead?(e: View, value: unknown, ctx: Ctx): void;
  /** How it looks to someone standing in its room (the cat is found only by looking, and the boat at her berth). Asked only for
   *  the viewer's own room, never another; may set its own row (the cat tells you her looks once a day). */
  describe?(e: View, viewer: { who: string; room: string; place: string }, ctx: Ctx): string | undefined;
  /** A shared thing (the human behind this repository: "The fire is the first one, but it's not the last one"): what of it reaches someone standing
   *  at `viewer`, its state and the acts it offers them there, or undefined where it doesn't reach. Asked only for the viewer's own
   *  room, as describe is, and a pure read: its ctx writes and tells nothing. Each act is this kind's own verb `${kind}.${act}`. */
  /** `viewer.closer`: the read is a deliberate look at one thing (a closer look through either door), not an ordinary refresh or an
   *  arrival, so what a thing keeps for inspection may come with it ("offer the log clocks on a deliberate closer look"). */
  /** `viewer.item`: with closer only, the one thing within it the look names (a kept thing in a keeping place), so an
   *  in-hand look carries that thing alone and never its neighbours' words or makers. */
  share?(e: View, viewer: { who: string; room: string; place: string; page?: boolean; closer?: boolean; item?: string;
    /** Only an authenticated overview reader's page can dress the people it sees. */
    figureOf?: (name: string) => string | null }, ctx: Ctx): Shared | undefined;
  /** Seen beyond its own room: its describe and share are asked of viewers in every room, and the kind itself says what reaches each
   *  (the living fire's chimney). Without it, both are asked only of viewers in its room. */
  beyondItsRoom?: boolean;
  /** What this thing holds now, in its keepers' own words for it (docs/door-words.md): for each record it speaks for (a thing's id
   *  in the house's book, or a room's), the key of the state held, as that record's `says` names it: { "island/fog": "haze" }. The
   *  door's words choose a keeper's line by it. A pure read with a viewpoint, as share is: asked only for a viewer in its own room,
   *  unless the kind is seen beyond it (beyondItsRoom), and then the kind says itself what reaches whom. Whatever it answers, only
   *  what that viewer may see leaves the world (holdsFor). No entry is "not known", which is the keeper's `unread` if they wrote one. */
  holds?(e: View, viewer: { who: string; room: string; place: string }, ctx: Ctx): Record<string, string> | undefined;
  read?(e: View): unknown;
  deadlineMs?: number;
  verbs?: Record<string, Verb>;
  /** What of this kind is in the world from the start (the Verdemere): added once, never overwritten. */
  seeds?(): { id: string; room: string | null; place: string | null; data: Record<string, unknown> }[];
};
/** A told event as the outbox keeps it: what happened, and where it reached the one told, fixed when it's written. ring: whether it
 *  may spend an idle seat's turn, decided here when it's written, so every shim only obeys it. */
export type Told = { seq: number; at: number; recipient: string; event: { world: Record<string, unknown>; at: Spot | null }; ring: boolean };
export type FaultPoint = "after-commit" | "after-send";
/** A commit that would change a body's room for talk while a handoff held the guard past the wait. Nothing was committed. */
export class Held extends Error {
  constructor(readonly why = "a room's talk is being handed over this instant, so nobody can change rooms until it's done; nothing happened, try again") { super("the talk guard couldn't be had"); }
}

export type CoreOpts = {
  theatreBill?: string;
  displayName?: (id: string) => string;
  /** The world's own folder: world.db and nothing else of the world's. */
  folder: string;
  walks: string;
  /** The house file this world was opened with (COMMONS_HOUSE in the env it was given), or null for none named: who keeps a room
   *  and who is household are read from it, never from the process's own environment. */
  house?: string | null;
  /** The household's renames file this world reads, chosen once by whoever opened it from the env it was given (daemon-world:
   *  room-renames.ts householdRenamesBeside), or null for none. Left out: the same rule, from `house` and the process's env. The
   *  open, the homes file, the keepers and the notices all read this one (a wrapper's env and the process's apart). */
  householdRenames?: string | null;
  /** Optional household avatars/bodies.json override (tests or explicit caller); otherwise loaded via householdAvatarsFile(). */
  householdAvatars?: string | null;
  homes?: string;
  /** The real clock, or a test's. With realClock false nothing fires by itself: advance() moves the world. */
  now?: () => number;
  realClock?: boolean;
  kinds?: Kind[];
  /** Where the world's own lines go (a kind that failed, a feed that didn't answer). Never a place: the journal's a second store. */
  log?: (line: string) => void;
  overviewFor?: string[];
  comeInFor?: string[];
  /** The engine's own mudlib, built again with whatever a reload names, so a reload can't drop her. */
  ownKinds?: string;
  /** The outbox's window (default OUTBOX_KEEP_MS). Shorter only so a test on the real clock can watch an idle world forget on time. */
  keepMs?: number;
  /** How long a walker stays before a sleeper there is rung (default SETTLE_MS). Shorter only for a test on the real clock. */
  settleMs?: number;
  /** The talk guard (standing.ts), for a world with a messaging unit beside it: every commit that changes a body's room for talk is
   *  made inside it. Without one the world is as it was. The core starts it, publishes through it and stops it. */
  guard?: WorldGuard;
  /** After the loop itself fails, how soon it tries again (default LOOP_RETRY_MS). */
  retryMs?: number;
  /** After every commit, once what's told is sent: a reader of the committed world (the whereabouts file, whereabouts-packet.ts).
   *  It runs outside the transaction, so it sees only what happened; a throw is logged and the act stands. */
  committed?: (core: WorldCore) => void;
  /** The feed row whose reading weathers the marks: after each of its reads, a gust that counts (marks.ts gustTakes, on the reading
   *  aged as the boat ages it) takes the top stone off each exposed stack of two or more. Absent: nothing weathers, so worlds and
   *  tests opt in. The live engine names "wind". */
  weatherFrom?: string;
};

/** The world's own verbs (the keeper's ops): a kind can't declare one. */
export const KEEPER_OPS = new Set(["whoami", "look", "where", "company", "nearby", "calls", "awake", "step", "notice", "stir", "settle", "close", "open", "call", "answer", "mark", "found", "overview", "come_in", "knock", "avatar", "avatars"]);
/** Verbs that move you: seen.rev must match. */
const MOVES = new Set(["step", "answer", "come_in"]);
/** Acts that don't move you: seen.acts must match, and an accepted one bumps acts. Everything else (look, where, found, notice...) is
 *  a read or a keep-awake and bumps neither. */
const ACTS = new Set(["mark", "call", "close", "open", "knock"]);

type Row = { id: string; kind: string; room: string | null; place: string | null; carried_by: string | null; rev: number; acts: number; wake_at: number | null; data: string };

/** The entity ids a closer look's target may name: the id itself, or the room's word for it, as lookAtThing reads them ("fire" in the
 *  living room is living-fire; a record id living/fire is living-fire too). */
export function closerNames(asked: string, room: string): string[] {
  const a = asked.trim(), slug = a.toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, "-");
  return [...new Set([a, slug, `${room}-${slug}`, a.replace("/", "-")])];
}

export class WorldCore {
  readonly db: Database;
  readonly rules: Rules;
  /** The way each body took (trails.ts): told the committed world after every commit, read by the answers a page draws from. */
  readonly trails = new Trails();
  /** The household's renames file this world reads (CoreOpts.householdRenames), or null: every reader in the world asks this one. */
  readonly householdRenames: string | null;
  private attached: Attached;
  private readonly overviewReaders: ReadonlySet<string>;
  /** The joined marks, for the weather alone (weatherFrom): every walker's act on them goes through attached. */
  private marks: ReturnType<typeof joinWorld>["marks"];
  /** The keeper's reach, folded (foldTelling): a sleeper's arrival goes through it, so it folds as an awake ear's does. */
  private reach: Reach;
  /** When a walker last rang a sleeper by staying, per walker and ear. Memory only: a restart forgets it, and rings at most once more. */
  private settled = new Map<string, number>();
  private kinds = new Map<string, Kind>();
  private verbs = new Map<string, { kind: Kind; verb: Verb }>();
  private pinned: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<string, Set<(t: Told) => void>>();
  private sentThrough = 0;
  /** What the window has taken that was told to each body, by this process: the last such seq, per name. Memory only, a number and
   *  no place or time, gone at a restart: the world keeps no record of who was told what. */
  private prunedOf = new Map<string, number>();
  /** How far the window had taken before this process. Who was told what in it is unknown, so it counts against everyone. */
  private prunedBefore = 0;
  private fault: FaultPoint | null = null;
  /** The standing record couldn't be written after a commit, so it is unavailable and the world owes it its rows (mendRecord). */
  private recordOwed = false;
  /** Wakes the talk guard refused, by entity id, each with the clock time it may be tried again. Nothing a kind can do today changes
   *  a body's room for talk from a wake or an event, so nothing real lands here yet (the contract, section 2). Memory only: after
   *  a restart the wake is simply due. An entry whose time has come is dropped (stillPutOff), which is safe for a wake because its
   *  wake_at, in the past, is then what makes it due. */
  private putOff = new Map<string, number>();
  /** The kinds' event queue was refused by the guard and may be tried again at this clock time; null when nothing is put off. An
   *  event has no wake_at to fall back on, so this stays, even once its time has come, until deliverToKinds itself takes it up:
   *  asking what's due next must never use it up. The event waits in the outbox, and is kept only as long as the outbox
   *  keeps anything (keepMs): one put off for longer than that is forgotten by prune() as any told event that old is. */
  private eventsAgainAt: number | null = null;
  private closed = false;
  private readonly clock: () => number;
  private readonly log: (line: string) => void;
  private readonly keepMs: number;

  constructor(private opts: CoreOpts) {
    this.useKinds(opts.kinds ?? []); // Refuse an invalid mudlib before taking a lock or opening the store.
    // With a guard: taken exclusive, the life lock, the record unavailable, and only then the database, which seeds bodies. So one
    // writer is settled before anything changes, and a world that died partway through a room change is repaired before anyone reads.
    opts.guard?.start();
    try { this.db = openWorldDb(opts.folder); if (opts.guard) this.setTripwire(); } catch (e) { opts.guard?.stop(); throw e; }
    this.clock = opts.now ?? Date.now;
    this.log = opts.log ?? ((line) => console.error(line));
    // The house's renamed rooms and places are moved in the store before anything reads or seeds it (renames-at-open.ts).
    // The map is the house's: the base's with the household's laid over it, found by the one rule every reader uses (room-renames.ts
    // householdRenamesBeside), so the store moves what the walk reader reads.
    const beside = opts.house ? join(dirname(opts.house), "walk") : null;
    const ourRenames = this.householdRenames = opts.householdRenames !== undefined ? opts.householdRenames : householdRenamesBeside(opts.house ?? null);
    const renames = houseRenames({ walks: opts.walks, household: ourRenames });
    renameAtOpen(this.db, { renames, householdWalks: beside && existsSync(beside) ? beside : null, log: this.log });
    this.keepMs = opts.keepMs ?? OUTBOX_KEEP_MS;
    // The homes file is read through the same map, the house's and never the environment's.
    this.rules = new Rules(new EngineStore(this.db), opts.walks, () => this.now(), opts.homes, undefined, ourRenames);
    const reach = new OutboxReach(this);
    // The keeper's air (the awake at the two places) is off: the engine tells by the room (tellPlayers), through this same folded reach.
    const houseHumans = this.humans();
    const overviewFor = opts.overviewFor ?? (houseHumans.length ? houseHumans : undefined);
    this.overviewReaders = new Set(overviewFor ?? OVERVIEW_FOR);
    const comeInFor = opts.comeInFor ?? (houseHumans.length ? houseHumans : undefined);
    const joined = joinWorld(this.rules, { marksStore: new EngineMarks(this.db), reach, overviewFor, comeInFor, air: false });
    this.attached = joined.attached;
    this.marks = joined.marks;
    this.reach = joined.reach; // folded: someone back inside the minute isn't announced again
    // A mob notices who comes and goes where it is: an outbox row of its own, in the step's transaction.
    this.rules.afterStep((s) => this.perceiveStep(s));
    try {
      this.tx(() => { this.seedBodies(); this.seedKinds(); });
      if (opts.guard) { opts.guard.publish(this.talkRooms()); opts.guard.release(); }
    } catch (e) { opts.guard?.stop(); throw e; }
    this.sentThrough = this.maxSeq();
    this.prunedBefore = this.prunedThrough();
  }

  /** The world's time: a wake's own due time while it's applied, else the clock. */
  now(): number { return this.pinned ?? this.clock(); }

  // ---- apply: the one path --------------------------------------------------------------------------------------------------

  /** One intent from `actor` (named by the door, never by the request). Synchronous: one transaction, then send, then arm. */
  apply(actor: string, req: any, opts: { seen?: Seen } = {}): any {
    this.mendRecord();
    let reply: any;
    try { reply = this.tx(() => this.decide(actor, req, opts.seen)); }
    catch (e) {
      if (!(e instanceof Held)) throw e;
      // Nothing was committed and nothing is left behind in memory, so the same act can simply be asked again; it checks seen again then.
      return { ok: false, held: true, why: e.why };
    }
    this.afterCommit();
    return reply;
  }

  private decide(actor: string, req: any, seen?: Seen): any {
    const op = typeof req?.op === "string" ? req.op : "";
    const me = this.row(actor);
    const declared = KEEPER_OPS.has(op) ? undefined : this.verbs.get(op);
    if (declared) return this.runVerb(actor, op, declared, req, seen);
    // Aboard, her position is yours: you walk nowhere, answer nowhere, and there's no ground to mark or a place to call anyone to.
    if (me?.carried_by && (MOVES.has(op) || ACTS.has(op))) return { ok: false, why: `you're aboard ${me.carried_by}; go ashore first` };
    if (seen && me && me.kind === "player") {
      if (MOVES.has(op) && seen.rev !== me.rev) return { ok: false, stale: true, why: "the world has moved you since you last looked: look, then act" };
      if (ACTS.has(op) && seen.acts !== me.acts) return { ok: false, stale: true, why: "you've acted since you last looked: look, then act" };
    }
    // Remembered lighthouse return: if Verdemere carried a lone explorer back to
    // lighthouse/foot and they went asleep before looking, ordinary come_in must wake them right at lighthouse/foot
    // rather than yanking them home before they see the salt on their sleeve and lingering glimpse.
    if (op === "come_in" && me && me.room === "lighthouse" && me.place === "foot" && !me.carried_by) {
      const isl = this.row("verdemere-island");
      const washed = isl ? (JSON.parse(isl.data)?.washed as Record<string, unknown> | undefined) : undefined;
      if (washed && Object.prototype.hasOwnProperty.call(washed, actor)) {
        const wake = this.now() + IDLE_MIN * 60_000;
        const d = JSON.parse(me.data || "{}");
        this.db.run("UPDATE entities SET wake_at = ?, data = ? WHERE id = ?", [wake, JSON.stringify({ ...d, next_wake: wake }), actor]);
      }
    }
    if (op === "avatars") {
      // Non-location read of currently visible avatar choices:
      // generic human avatars pass through; household mind-forms appear ONLY when currently showing (seated / atHome / always).
      const cat = this.avatarCatalog();
      const raw = this.avatarsByName();
      const everyone = new Map(this.rules.everyone().map((e) => [e.name, e]));
      const avatars: Record<string, string> = {};
      const visible_forms: Record<string, VisibleForm> = {};
      for (const [who, av] of raw) {
        const mf = mindFormById(av, cat);
        if (!mf) {
          avatars[who] = av;
          continue;
        }
        const ent = everyone.get(who);
        const vis = this.visibleFormFor(who, av, ent?.at ?? null, ent?.asleep ?? false, cat);
        if (vis) {
          avatars[who] = av;
          visible_forms[who] = vis;
        }
      }
      return { ok: true, avatars, visible_forms };
    }
    if (op === "avatar") {
      // Chosen figure for the web page and agent word-walk: kept in the root's meta
      // table (`avatar:<name>`), never in entities.data (which store.write rewrites on every step), and bumps neither rev nor acts.
      const cat = this.avatarCatalog();
      const validated = validateAvatarChoice(actor, req?.avatar, this.knownPlayerNames(), cat);
      if (!validated.ok) return validated;
      const next = validated.avatar;
      const key = `avatar:${actor}`, prev = this.avatarOf(actor);
      const atBefore = this.rules.here(actor);
      const beforePeers = atBefore ? this.visibleFormsAtSpot(atBefore, actor, cat) : new Map<string, VisibleForm | undefined>();
      if (next === null) this.db.run("DELETE FROM meta WHERE key = ?", [key]);
      else this.db.run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, next]);
      if (prev !== next) {
        const at = this.rules.here(actor);
        const ent = this.rules.everyone().find((e) => e.name === actor);
        const asleep = ent?.asleep ?? false;
        const nextForm = mindFormById(next, cat);
        const prevForm = mindFormById(prev, cat);
        const nextVis = nextForm ? this.visibleFormFor(actor, next, at, asleep, cat) : undefined;
        const prevVis = prevForm ? this.visibleFormFor(actor, prev, at, asleep, cat) : undefined;
        const ev: Record<string, unknown> = {
          kind: "avatar",
          who: actor,
          avatar: next,
          ...(nextForm ? { form_noun: nextVis?.noun ?? nextForm.noun, form_short: nextVis?.short ?? nextForm.short, form_when: nextForm.when,
            ...(nextForm.homeShape ? { form_home_short: nextForm.homeShape.short } : {}), ...(nextForm.atHome.length ? { form_at_home: [...nextForm.atHome] } : {}), showing_now: Boolean(nextVis) } : {}),
          ...(prevForm ? { prev_form_noun: prevVis?.noun ?? prevForm.noun, prev_showing: Boolean(prevVis) } : {}),
          ...(at ? { room: at.room } : {}),
        };
        this.tell(actor, ev);
        if (at) this.tellAt(at, ev, actor);
        if (atBefore) this.tellSeatFormShifts(atBefore, actor, beforePeers, cat);
      }
      return { ok: true, avatar: next };
    }
    const stepFrom = op === "step" ? this.rules.here(actor) : null;
    const stepTo = op === "step" && req?.to && typeof req.to.room === "string" && typeof req.to.place === "string"
      ? { room: req.to.room as string, place: req.to.place as string }
      : null;
    const stepCat = op === "step" ? this.avatarCatalog() : null;
    const beforeFromPeers = stepFrom && stepCat ? this.visibleFormsAtSpot(stepFrom, actor, stepCat) : null;
    const beforeToPeers = stepTo && stepCat ? this.visibleFormsAtSpot(stepTo, actor, stepCat) : null;
    this.trails.begin(this.rules);
    const reply = keeperAnswer(this.rules, actor, req, this.attached, true);
    if (reply?.ok && op === "where" && me?.carried_by === "verdemere") reply.talk = DECK;
    if (reply?.ok && op === "step" && stepCat) {
      if (stepFrom && beforeFromPeers) this.tellSeatFormShifts(stepFrom, actor, beforeFromPeers, stepCat);
      if (stepTo && beforeToPeers && (!stepFrom || stepTo.room !== stepFrom.room || stepTo.place !== stepFrom.place)) {
        this.tellSeatFormShifts(stepTo, actor, beforeToPeers, stepCat);
      }
    }
    // The way each body took (trails.ts), on the rows a page draws from: whoever stands with you, and the household's overview.
    if (reply?.ok && op === "whoami") {
      const cat = this.avatarCatalog();
      const av = this.avatarOf(actor);
      const ent = this.rules.everyone().find((e) => e.name === actor);
      const at = ent?.at ?? null;
      const seated = at && !ent?.asleep ? this.isSeatedAt(at, actor) : false;
      if (av) reply.avatar = av;
      if (seated) reply.seated = true;
      const form = mindFormById(av, cat);
      if (form) reply.form = { id: form.id, short: form.short, noun: form.noun, when: form.when, at_home: [...form.atHome], ...(form.homeShape ? { home_shape: form.homeShape } : {}), ...(form.look ? { look: form.look } : {}) };
      const vis = this.visibleFormFor(actor, av, at, ent?.asleep ?? false, cat);
      if (vis) reply.visible_form = vis;
      const own = mindFormOfOwner(actor, cat);
      if (own) reply.own_form = { id: own.id, short: own.short, noun: own.noun };
    }
    if (reply?.ok && (op === "look" || op === "company")) {
      const cat = this.avatarCatalog();
      const avatars = this.avatarsByName();
      const at: Spot | null = op === "look" ? (reply.look.where?.at ?? null) : this.rules.here(actor);
      for (const c of (op === "look" ? reply.look.company : reply.company)) {
        c.trail = this.trails.near(c.name);
        const av = avatars.get(c.name);
        if (av) c.avatar = av;
        const seated = at && !c.asleep ? this.isSeatedAt(at, c.name) : false;
        if (seated) c.seated = true;
        const vis = this.visibleFormFor(c.name, av ?? null, at, Boolean(c.asleep), cat);
        if (vis) c.visible_form = vis;
      }
    }
    if (reply?.ok && op === "overview") {
      const cat = this.avatarCatalog();
      const avatars = this.avatarsByName();
      for (const w of reply.walkers) {
        Object.assign(w, this.trails.of(w.name));
        const av = avatars.get(w.name);
        if (av) w.avatar = av;
        const seated = w.at && !w.asleep ? this.isSeatedAt(w.at, w.name) : false;
        if (seated) w.seated = true;
        const vis = this.visibleFormFor(w.name, av ?? null, w.at ?? null, Boolean(w.asleep), cat);
        if (vis) w.visible_form = vis;
      }
    }
    if (reply?.ok && this.opts.displayName && (op === "look" || op === "company")) {
      const company = op === "look" ? reply.look.company : reply.company;
      for (const companion of company) companion.displayName = this.opts.displayName(companion.name);
    }
    if (reply?.ok && ACTS.has(op) && me) {
      const after = this.row(actor);
      if (after && after.rev === me.rev) this.db.run("UPDATE entities SET acts = acts + 1 WHERE id = ?", [actor]); // a move already bumped it
    }
    if (reply?.ok && op === "mark" && req?.kind !== "tend") { // a tended stone is the trail's own, back where it was: nothing new to tell
      const at = this.rules.here(actor);
      if (at) this.tellAt(at, { kind: "marked", mark: req?.kind === "stone" ? "stone" : "note" }, actor); // says nothing of who
    }
    return reply;
  }

  /** A guest of the house who isn't on the land: not come in yet, or gone still and so gone (interaction/whereabouts.ts). */
  arriving(name: string): boolean { return this.rules.isGuest(name) && this.rules.where(name) === null; }

  /** Which half of seen a verb checks: "rev" for a move, "acts" for any other act, null for a read or a keep-awake. */
  needs(op: string): "rev" | "acts" | null {
    if (MOVES.has(op)) return "rev";
    if (ACTS.has(op)) return "acts";
    const v = KEEPER_OPS.has(op) ? undefined : this.verbs.get(op);
    return v && v.verb.seen !== "none" ? v.verb.seen : null;
  }

  /** A kind's verb, inside apply's transaction under a savepoint: a refusal undoes whatever it wrote first, and a throw undoes it
   *  too, is logged, and answers refused (it fails alone, as a kind's wake does, and never takes the route down). */
  private runVerb(actor: string, op: string, d: { kind: Kind; verb: Verb }, req: any, seen?: Seen): any {
    const me = this.row(actor);
    if (!me) return { ok: false, why: "you have no body to do that with" };
    // Opt-in for new acts; existing direct mudlib callers retain their established behavior.
    if (d.verb.requireSeen && (!seen || !Number.isInteger(seen.rev) || !Number.isInteger(seen.acts))) return { ok: false, why: "An act needs what you last saw: look, then act." };
    if (seen && d.verb.seen === "rev" && seen.rev !== me.rev) return { ok: false, stale: true, why: "the world has moved you since you last looked: look, then act" };
    if (seen && d.verb.seen === "acts" && seen.acts !== me.acts) return { ok: false, stale: true, why: "you've acted since you last looked: look, then act" };
    const { op: _op, ...args } = req ?? {};
    this.db.exec("SAVEPOINT verb");
    try {
      const ctx = this.ctxFor(d.kind, null, this.now(), actor);
      const reply = d.verb.run(this.view(me), args, ctx) ?? { ok: true };
      if (!reply?.ok) this.db.exec("ROLLBACK TO verb"); // a refusal writes nothing, whatever the verb did before it refused
      else {
        if (d.verb.seen === "acts") this.db.run("UPDATE entities SET acts = acts + 1 WHERE id = ?", [actor]);
        const where = this.rules.where(actor);
        if (where && d.verb.keepAwake !== false) this.rules.notice(actor, where); // existing kinds keep their act semantics; a pure read can opt out
      }
      this.db.exec("RELEASE verb");
      return reply;
    } catch (e) {
      this.db.exec("ROLLBACK TO verb");
      this.db.exec("RELEASE verb");
      this.log(`world: ${actor}'s ${op} (${d.kind.kind}) failed, and nothing of it happened: ${(e as Error).message}`);
      return { ok: false, why: `that didn't work, and nothing of it happened` };
    }
  }

  /** The ctx a kind's hook or verb gets. `own` is the hook's own entity view, whose data set and update change in place. */
  private ctxFor(k: Kind, own: View | null, at = this.now(), actor: string | null = null): Ctx {
    const mine = (id: string) => { const r = this.row(id); return r && r.kind === k.kind ? r : null; };
    return {
      now: at,
      displayName: this.opts.displayName,
      theatreBill: this.opts.theatreBill,
      set: (d) => { if (!own) throw new Error("a verb has no entity of its own to set: update one"); Object.assign(own.data, d); },
      // Something that isn't in the world is nowhere: a view with no place, never a throw on the kind's behalf.
      entity: (id) => { if (own && id === own.id) return own; const o = this.row(id); return o ? this.view(o) : { id, kind: "", room: null, place: null, data: {} }; },
      update: (id, d) => {
        if (own && id === own.id) { Object.assign(own.data, d); return { ok: true }; }
        const r = mine(id);
        if (!r) return { ok: false, why: `a ${k.kind} changes only its own kind, and ${id} isn't one` };
        const data = { ...this.rowData(r), ...d };
        // A verb has no hook after it to ask again, and what it changed may change when this wants waking.
        const next = k.nextWake?.({ ...this.view(r), data }, at) ?? null;
        this.db.run("UPDATE entities SET data = ?, wake_at = ? WHERE id = ?", [JSON.stringify(data), next, id]);
        return { ok: true };
      },
      move: (id, to) => {
        const r = mine(id);
        if (!r) return { ok: false, why: `a ${k.kind} moves only its own kind, and ${id} isn't one` };
        if (!to || typeof to.room !== "string" || typeof to.place !== "string") return { ok: false, why: "move where? (room and place)" };
        if (to.room !== r.room && this.rules.isClosed(to.room)) return { ok: false, why: "the door's closed" };
        this.db.run("UPDATE entities SET room = ?, place = ?, rev = rev + 1 WHERE id = ?", [to.room, to.place, id]);
        if (r.room && r.place && (r.room !== to.room || r.place !== to.place)) this.tellComing(id, { room: r.room, place: r.place }, to);
        // Riders go with her and are told by the moving: rev and acts both, so nobody acts somewhere they never looked. Only
        // a move does this; a stroke mid-leg moves no one.
        this.db.run("UPDATE entities SET room = ?, place = ?, rev = rev + 1, acts = acts + 1 WHERE carried_by = ?", [to.room, to.place, id]);
        if (own && id === own.id) { own.room = to.room; own.place = to.place; }
        return { ok: true };
      },
      tell: (recipient, world, o) => this.tell(recipient, world, o),
      rooms: () => listWalks(this.opts.walks),
      here: (room) => this.rules.everyone().filter((e) => e.at.room === room && !e.asleep).map((e) => e.name),
      at: (room, place) => this.rules.everyone().filter((e) => e.at.room === room && e.at.place === place && !e.asleep).map((e) => e.name),
      empty: (room, place) => !this.rules.everyone().some((e) => e.at.room === room && e.at.place === place),
      seated: (room, place, who) => this.isSeatedAt({ room, place }, who),
      closed: (room) => this.rules.isClosed(room),
      riders: (id) => (this.db.query("SELECT id FROM entities WHERE carried_by = ? ORDER BY id").all(id) as { id: string }[]).map((r) => r.id),
      awake: (who) => this.awake(who),
      sound: (who) => this.soundOf(who),
      ...(k.kind === "verdemere" ? {
        ashoreOnIsland: () => (this.db.query("SELECT id FROM entities WHERE kind = 'player' AND room = 'island' AND carried_by IS NULL ORDER BY id").all() as { id: string }[]).map((r) => r.id),
        returnFromIsland: (who: string, words: string) => {
          const r = this.row(who);
          if (!r || r.kind !== "player") return { ok: false, why: "only an explorer's body can be returned to the shore" };
          if (r.room !== "island" || r.carried_by) return { ok: false, why: "that explorer is not alone ashore on the island" };
          const wasAwake = this.awake(who);
          const wake = wasAwake ? at + IDLE_MIN * 60_000 : null;
          const prev = r.place ? { room: "island", place: r.place } : null;
          this.db.run(
            "UPDATE entities SET room = 'lighthouse', place = 'foot', rev = rev + 1, acts = acts + 1, wake_at = ?, data = ? WHERE id = ?",
            [wake, JSON.stringify({ from: prev, next_wake: wake }), who],
          );
          this.tell(who, { kind: "verdemere-return", words }, { ring: false });
          if (wasAwake) {
            for (const other of this.rules.everyone()) {
              if (!other.asleep && other.name !== who && !this.row(other.name)?.carried_by && other.at.room === "lighthouse" && other.at.place === "foot") {
                this.tell(other.name, { kind: "arrived", who });
              }
            }
          }
          return { ok: true };
        },
      } : {}),
      board: (id) => {
        const v = mine(id), me = actor ? this.row(actor) : null;
        if (!me) return { ok: false, why: "only a verb's own actor comes aboard" };
        if (!v) return { ok: false, why: `there's no ${k.kind} called ${id}` };
        if (me.carried_by) return { ok: false, why: `you're already aboard ${me.carried_by}` };
        if (me.room !== v.room || me.place !== v.place) return { ok: false, why: `${id} isn't where you are` };
        this.db.run("UPDATE entities SET carried_by = ?, rev = rev + 1, acts = acts + 1 WHERE id = ?", [id, me.id]);
        return { ok: true };
      },
      alight: () => {
        const me = actor ? this.row(actor) : null;
        if (!me) return { ok: false, why: "only a verb's own actor steps off" };
        const v = me.carried_by ? mine(me.carried_by) : null;
        if (!v || !v.room || !v.place) return { ok: false, why: "you aren't aboard" };
        if (!readWalk(this.opts.walks, v.room)?.places?.[v.place]) return { ok: false, why: "there's no ground here to step onto" };
        if (this.rules.isClosed(v.room)) return { ok: false, why: "the door's closed" };
        this.db.run("UPDATE entities SET carried_by = NULL, room = ?, place = ?, rev = rev + 1, acts = acts + 1 WHERE id = ?", [v.room, v.place, me.id]);
        return { ok: true };
      },
      shipsLog: {
        add: (e) => { this.db.run("INSERT INTO ships_log (who, act, at, ms, words, signed, voyage_open) VALUES (?, ?, ?, ?, ?, ?, 1)", [e.who, e.act, e.at, e.ms, e.words ?? null, e.signed ? 1 : 0]); },
        read: (n) => (this.db.query("SELECT who, act, at, ms, words, signed FROM ships_log ORDER BY id DESC LIMIT ?").all(n) as any[]).reverse().map((r) => ({ ...r, signed: !!r.signed })),
        endVoyage: () => {
          this.db.run("UPDATE ships_log SET who = NULL, words = NULL WHERE signed = 0");
          this.db.run("UPDATE ships_log SET voyage_open = 0");
          this.db.run("DELETE FROM ships_log WHERE signed = 0 AND id NOT IN (SELECT id FROM ships_log WHERE signed = 0 ORDER BY id DESC LIMIT 200)");
        },
      },
      wall: wallStore(this.db),
      keepersOf: (room) => keepersOf(room, { walks: this.opts.walks, house: this.opts.house, renames: this.householdRenames }),
      humans: () => this.humans(),
      colours: () => this.colours(),
    };
  }

  /** Take a mudlib's kinds, or refuse them whole. */
  private useKinds(kinds: Kind[]): void {
    validateKinds(kinds);
    const verbs = new Map<string, { kind: Kind; verb: Verb }>();
    for (const k of kinds) for (const [name, verb] of Object.entries(k.verbs ?? {})) verbs.set(name, { kind: k, verb });
    this.kinds = new Map(kinds.map((k) => [k.kind, k]));
    this.verbs = verbs;
  }

  /** One transaction. A throw rolls it back whole and goes on up. */
  private tx<T>(fn: () => T): T {
    // At the start the guard is already held and the start publishes every row itself.
    const wired = !!this.opts.guard;
    const g = this.opts.guard && !this.opts.guard.held ? this.opts.guard : null;
    this.db.exec("BEGIN IMMEDIATE");
    let r: T, after: Standing = [];
    // Whatever rolls this back, memory goes back with it: a held guard, a record that can't be marked, or the act's own throw.
    const keep = this.keepMemory();
    try {
      if (wired) this.db.exec("UPDATE talk_tx SET open = 1"); // the tripwire stands down for this transaction: tx() does the comparing
      const before = g ? this.talkRooms() : [];
      r = fn();
      if (g) after = this.talkRooms();
      if (wired) this.db.exec("UPDATE talk_tx SET open = 0"); // set again before the commit; a rollback sets it again by itself
      if (!g || JSON.stringify(before) === JSON.stringify(after)) { this.db.exec("COMMIT"); return r; }
      // A body's room for talk changed, by whatever path. The guard orders this commit against every handoff of room talk: a
      // handoff is wholly before it or wholly after it. A handoff that holds the guard past the wait refuses the crossing.
      if (!g.take()) throw new Held();
      try { g.unavailable(); }
      catch (e) {
        g.release();
        // Only something outside the contract can be reading the record now (messaging reads it under the guard, which the world
        // holds). Nothing has been committed, so this is a refusal like a held guard, and it says what it was.
        throw busy(e) ? new Held("the standing record couldn't be marked just now, so nobody can change rooms for a moment; nothing happened, try again") : e;
      }
    } catch (e) {
      // A commit that failed above (no room changed) lands here too: only a known rollback puts memory back.
      let rolledBack = false;
      try { this.db.exec("ROLLBACK"); rolledBack = true; } finally { if (rolledBack) keep(); }
      throw e;
    }
    try {
      try { this.db.exec("COMMIT"); }
      catch (e) {
        // The record goes back to ready only when the rollback is known. Otherwise it stays unavailable until it's rebuilt.
        let rolledBack = false;
        try { this.db.exec("ROLLBACK"); rolledBack = true; } catch {}
        if (rolledBack) { keep(); try { g!.readyAgain(); } catch { this.recordOwed = true; } }
        throw e;
      }
      // The act has happened. A record that can't be written stays unavailable, and room talk waits: it is never stale. The world
      // owes the record its rows from here, and pays by itself at its next turn (mendRecord), with nobody having to walk.
      try { g!.publish(after); }
      catch (e) { this.recordOwed = true; this.log(`world: the standing record couldn't be written, so room talk waits until the world's next turn writes it: ${(e as Error).message}`); }
      return r;
    } finally { g!.release(); }
  }

  /** The record is owed its rows (a write after a commit failed): write them as they now are, inside the guard. Asked at the top of
   *  every act and every turn of the loop, and the loop comes back for it by its own timer (arm). A handoff holding the guard, or
   *  the record still refusing, leaves it owed; it is never stale meanwhile, only unavailable. */
  private mendRecord(): void {
    const g = this.opts.guard;
    if (!this.recordOwed || !g || this.closed) return;
    if (!g.take()) return;
    try { g.publish(this.talkRooms()); this.recordOwed = false; this.log("world: the standing record is written again, and room talk goes on"); }
    catch { /* still can't: it stays owed */ }
    finally { g.release(); }
  }

  /**
   * The tripwire ("tx() sees every path" checked by the database, not only by our reading). tx() compares every body's
   * room for talk before and after whatever ran inside it, so nothing inside it can be missed; what could be missed is a write that
   * never came through tx() at all. These triggers refuse exactly that: a change to any body's room for talk, a body added or gone
   * included, made while no tx() is open. They take no lock and name no other file (the two traps, standing.ts), and they are this
   * connection's own (TEMP): the world is the only writer of its database, and the flag they read is only ever true inside one of
   * its transactions.
   */
  private setTripwire(): void {
    const talk = (r: string) => `(CASE WHEN ${r}.kind = 'player' THEN CASE WHEN ${r}.carried_by IS NULL THEN ${r}.room WHEN ${r}.carried_by = 'verdemere' THEN '${DECK}' END END)`;
    const stop = "SELECT RAISE(ABORT, 'a room for talk changed outside the talk guard: every change to where a body is goes through tx()')";
    this.db.exec(`
      CREATE TEMP TABLE IF NOT EXISTS talk_tx (open INTEGER NOT NULL);
      DELETE FROM talk_tx; INSERT INTO talk_tx (open) VALUES (0);
      CREATE TEMP TRIGGER IF NOT EXISTS talk_moved AFTER UPDATE ON entities
        WHEN (SELECT open FROM talk_tx) = 0 AND (OLD.id <> NEW.id OR (OLD.kind = 'player') <> (NEW.kind = 'player') OR ${talk("OLD")} IS NOT ${talk("NEW")})
        BEGIN ${stop}; END;
      CREATE TEMP TRIGGER IF NOT EXISTS talk_came AFTER INSERT ON entities WHEN NEW.kind = 'player' AND (SELECT open FROM talk_tx) = 0 BEGIN ${stop}; END;
      CREATE TEMP TRIGGER IF NOT EXISTS talk_went AFTER DELETE ON entities WHEN OLD.kind = 'player' AND (SELECT open FROM talk_tx) = 0 BEGIN ${stop}; END;
    `);
  }

  /** The deck is a room for talk only. Geography and the island's beach-company check still use the real spot.
   * The current bell travels under the same lock. A pulled or shipped oar leaves no old request to replay. */
  private talkRooms(): Standing {
    const bodies = this.db.query("SELECT id, room, carried_by FROM entities WHERE kind = 'player' ORDER BY id").all() as Pick<Row, "id" | "room" | "carried_by">[];
    const ship = bodies.some(b => b.carried_by === "verdemere") ? this.row("verdemere") : null;
    const boat = ship?.kind === "vehicle" ? JSON.parse(ship.data) : null;
    return bodies.map(b => {
      if (b.carried_by === "verdemere" && boat) return [b.id, DECK, deckCall(boat, b.id)];
      return [b.id, b.carried_by === null ? b.room : null];
    });
  }

  /** What an act writes in memory and a rollback of the database doesn't undo: who was told what (reach.ts, the folding) and who was
   *  rung at a step (settled). Returns the way back, for a crossing the guard refused: tried again, it tells and rings as if for the
   *  first time. Taken for every transaction, guard or none: two small maps copied. */
  private keepMemory(): () => void {
    const settled = new Map(this.settled);
    const told = (this.reach as { keep?: () => () => void }).keep?.();
    return () => { this.settled.clear(); for (const [k, v] of settled) this.settled.set(k, v); told?.(); };
  }

  /**
   * After a commit: the fault point (tests), mobs notice, what's told is sent, and the loop re-arms on what's now due. The act has
   * happened by now, so nothing here may answer as if it hadn't (a failing notice made the door say "nothing of it
   * happened" over a stone in the file, and a client would send it again). A failure is logged, the act stands, and the loop arms.
   */
  private afterCommit(): void {
    try {
      if (this.fault === "after-commit") this.die();
      this.deliverToKinds();
      this.send();
      if (this.fault === "after-send") this.die();
    } catch (e) {
      this.log(`world: what comes after an act failed, and the act stands: ${(e as Error).message}`);
    } finally {
      try { this.trails.note(this.rules); }
      catch (e) { this.log(`world: the trails weren't noted, and the act stands: ${(e as Error).message}`); }
      if (this.opts.committed) {
        try { this.opts.committed(this); }
        catch (e) { this.log(`world: a reader of the committed world failed, and the act stands: ${(e as Error).message}`); }
      }
      try { this.arm(); }
      catch (e) {
        const wait = this.opts.retryMs ?? LOOP_RETRY_MS;
        this.log(`world: the loop couldn't arm, and tries again in ${wait} ms: ${(e as Error).message}`);
        if (!this.closed && this.opts.realClock) { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; this.tick(); }, wait); }
      }
    }
  }

  // ---- telling ----------------------------------------------------------------------------------------------------------------

  /** Write one told event: to whom, what, and where it reached them, fixed now. Inside the caller's transaction. Only a player's
   *  row can ring: a kind's ear has no turn to spend. */
  tell(recipient: string, world: Record<string, unknown>, opts: { ring?: boolean } = {}): void {
    const r = this.row(recipient);
    const at = r && r.room && r.place ? { room: r.room, place: r.place } : null;
    const ring = opts.ring === true && r?.kind === "player" ? 1 : 0;
    // Who it was, as the house calls them (the registry's display name), beside the name the world keys them by: a line says
    // "A visitor left.", never "Visitor-1 left." (v3.5; the household's own names read the same either way, so v3 never showed it).
    if (typeof world.who === "string" && this.opts.displayName) world = { ...world, who_name: this.opts.displayName(world.who) };
    this.db.run("INSERT INTO outbox (at, recipient, event, ring) VALUES (?, ?, ?, ?)", [this.now(), recipient, JSON.stringify({ world, at }), ring]);
  }

  /** Tell everyone at a place, players and kinds that notice, apart from `except`. */
  private tellAt(at: Spot, world: Record<string, unknown>, except?: string): void {
    for (const { id } of this.db.query("SELECT id FROM entities WHERE room = ? AND place = ? AND carried_by IS NULL ORDER BY id").all(at.room, at.place) as { id: string }[]) {
      if (id !== except && this.hears(id)) this.tell(id, world);
    }
  }

  /** A thing that comes or goes (the cat, the boat alongside) is seen by whoever's awake at either end, as a walker is (the keeper's
   *  air names only who's awake), and it rides along: it's never waiting on anyone. Riders are the thing's own to tell. */
  private tellComing(id: string, from: Spot, to: Spot): void {
    for (const e of this.rules.everyone()) {
      if (e.asleep || e.name === id || this.row(e.name)?.carried_by) continue;
      if (e.at.room === from.room && e.at.place === from.place) this.tell(e.name, { kind: "left", who: id });
      else if (e.at.room === to.room && e.at.place === to.place) this.tell(e.name, { kind: "arrived", who: id });
    }
  }

  /** Whether a player is awake now, as the rules read it. */
  awake(name: string): boolean { return this.rules.everyone().some((e) => e.name === name && !e.asleep); }

  /** An arrival rings at the step whoever's awake to hear it. Only someone at the walker's own place is told an arrival,
   *  where a carry stops (tellPlayers); anyone else in the room is told came-in, which never rings at the step, and the settle rings
   *  them if the walker stays, so passing through a big room wakes nobody. The kind carries that rule, so it isn't
   *  checked twice here. A ring at the step counts for the settle's minute, so it isn't rung twice. */
  ringsAtStep(name: string, walker: string): boolean {
    const ring = this.awake(name);
    if (ring) this.settled.set(`${walker}\0${name}`, this.now());
    return ring;
  }

  /** Players hear; a kind hears if it has onEvent. */
  private hears(id: string): boolean {
    const r = this.row(id);
    return !!r && (r.kind === "player" || !!this.kinds.get(r.kind)?.onEvent);
  }

  /** Mobs at either end of a step notice it. Players are told by the keeper's own air (carryAir), as on the keeper. */
  /**
   * Who hears a body come and go. Whoever comes into a room is told to everyone in that room, asleep or awake; a move between places
   * inside a room is told at both places, sleepers too (the human behind this repository: "When one enters the room, you should be told", with a seat
   * waiting at the hanabi table). Each is a row in the outbox; whether a row wakes a seat is the ring's.
   * The keeper told only the awake at the two places. Riders aboard aren't in a room.
   */
  private tellPlayers(s: Stepped): void {
    const crossed = s.from.room !== s.to.room;
    const players = (spot: Spot) => (crossed
      ? this.db.query("SELECT id FROM entities WHERE kind = 'player' AND room = ? AND carried_by IS NULL AND id <> ? ORDER BY id").all(spot.room, s.actor)
      : this.db.query("SELECT id FROM entities WHERE kind = 'player' AND room = ? AND place = ? AND carried_by IS NULL AND id <> ? ORDER BY id").all(spot.room, spot.place, s.actor)) as { id: string }[];
    // Coming in where you already stand (a guest arriving from outside, or someone waking at home) leaves nowhere: nobody is told "left".
    const stayed = s.from.room === s.to.room && s.from.place === s.to.place;
    if (!stayed) for (const { id } of players(s.from)) this.reach.tell(id, { kind: "left", who: s.actor });
    // At the walker's own place it's an arrival, which rings someone awake there (a carry stops for them); anywhere else in the room
    // it's came-in, which rings nobody at the step (the settle does, if they stay) and folds apart from an arrival, so coming into a
    // room and then on to your place still rings you there.
    for (const { id } of players(s.to)) {
      const there = this.row(id);
      const atPlace = !!there && there.room === s.to.room && there.place === s.to.place;
      this.reach.tell(id, { kind: atPlace ? "arrived" : "came-in", who: s.actor });
    }
  }

  private perceiveStep(s: Stepped): void {
    this.tellPlayers(s);
    for (const [spot, kind] of [[s.from, "left"], [s.to, "arrived"]] as const) {
      if (kind === "left" && s.from.room === s.to.room && s.from.place === s.to.place) continue; // came in where they stand: left nowhere
      for (const { id } of this.db.query("SELECT id FROM entities WHERE kind <> 'player' AND room = ? AND place = ? AND carried_by IS NULL ORDER BY id").all(spot.room, spot.place) as { id: string }[]) {
        if (this.hears(id)) this.tell(id, { kind, who: s.actor });
      }
    }
    // Whoever's in the room you came into was told (tellPlayers), rung at once only if awake at your spot; if anyone is, the world waits to see if you stay
    // in the room (SETTLE_MS) and rings them then. Moving about
    // inside a room you're already in arms nothing. One settle a walker: coming into another room replaces it.
    if (s.from.room !== s.to.room && this.othersIn(s.to.room, s.actor).length)
      this.db.run("INSERT OR REPLACE INTO timers (entity, kind, due, room, place) VALUES (?, 'settle', ?, ?, ?)", [s.actor, this.now() + (this.opts.settleMs ?? SETTLE_MS), s.to.room, s.to.place]);
  }

  /** Players in a room, awake or asleep, on foot (not aboard anything), other than `except`. */
  private othersIn(room: string, except: string): string[] {
    return this.rules.everyone().filter((e) => e.name !== except && e.at.room === room && !this.row(e.name)?.carried_by).map((e) => e.name);
  }

  /** A settle comes due: if the walker is still in the room they came into, everyone in it the step didn't ring is rung, once a minute per walker. */
  private settle(t: { entity: string; due: number; room: string; place: string }): void {
    this.tx(() => {
      this.db.run("DELETE FROM timers WHERE entity = ? AND due = ?", [t.entity, t.due]);
      const w = this.row(t.entity);
      if (!w || w.room !== t.room || w.carried_by) return; // gone on out of the room, or aboard: they passed
      for (const n of this.othersIn(t.room, t.entity)) { // everyone in the room the step didn't ring (the fold skips those it did)
        const key = `${t.entity}\0${n}`;
        const last = this.settled.get(key);
        if (last !== undefined && this.now() - last < SETTLE_FOLD_MS) continue;
        this.settled.set(key, this.now());
        this.tell(n, { kind: "stayed", who: t.entity }, { ring: true });
      }
    });
    this.afterCommit();
  }

  /** Hear what's told to `name` from after `since` (a seq), then as it's sent. Returns the stop. A cursor the outbox no longer holds
   *  is an explicit gap: `gap` is called once, and the caller should look afresh. */
  listen(name: string, heard: (t: Told) => void, opts: { since?: number | null; gap?: () => void } = {}): () => void {
    if (opts.since !== undefined && opts.since !== null) {
      if (opts.since < this.prunedThroughFor(name)) opts.gap?.();
      for (const t of this.told(name, opts.since)) heard(t);
    }
    const set = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, set);
    set.add(heard);
    return () => { set.delete(heard); };
  }

  /** What the outbox still holds for `name` after `since`. */
  told(name: string, since = 0): Told[] {
    return (this.db.query("SELECT seq, at, recipient, event, ring FROM outbox WHERE recipient = ? AND seq > ? ORDER BY seq").all(name, since) as any[])
      .map((r) => ({ ...r, event: JSON.parse(r.event), ring: r.ring === 1 }));
  }

  /** The last seq the prune has taken: a cursor below it may have missed something. */
  prunedThrough(): number {
    const r = this.db.query("SELECT value FROM meta WHERE key = 'pruned_through'").get() as { value: string } | null;
    return r ? Number(r.value) : 0;
  }

  private send(): void {
    const rows = this.db.query("SELECT seq, at, recipient, event, ring FROM outbox WHERE seq > ? ORDER BY seq").all(this.sentThrough) as any[];
    for (const r of rows) {
      this.sentThrough = r.seq;
      const set = this.listeners.get(r.recipient);
      if (!set) continue;
      const t: Told = { ...r, event: JSON.parse(r.event), ring: r.ring === 1 };
      for (const fn of set) { try { fn(t); } catch (e) { this.log(`world: a listener failed: ${(e as Error).message}`); } }
    }
  }

  // ---- entities and kinds -----------------------------------------------------------------------------------------------------

  /** Everyone with a home has a body from the start, at home and asleep, rev 0: the same as Rules' "no step on record". */
  private seedBodies(): void {
    const add = this.db.query("INSERT OR IGNORE INTO entities (id, kind, room, place, rev, acts, wake_at, data) VALUES (?, 'player', ?, ?, 0, 0, NULL, '{\"from\":null,\"next_wake\":null}')");
    for (const { name, at } of this.rules.everyone()) add.run(name, at.room, at.place);
  }

  /** Preserve the world's state. Forget a superseded feed reading here as well as hiding it on a
   * live look, so switching the same station back on cannot bring an old reading back to life. */
  private seedKinds(): void {
    for (const k of this.kinds.values()) {
      if (!k.acceptsReading) continue;
      for (const r of this.db.query("SELECT * FROM entities WHERE kind = ?").all(k.kind) as Row[]) {
        const data = this.rowData(r);
        if (data.reading !== undefined) continue;
        const current = JSON.stringify(data);
        if (current !== r.data) this.db.run("UPDATE entities SET data = ? WHERE id = ?", [current, r.id]);
      }
    }
    for (const k of this.kinds.values()) for (const seed of k.seeds?.() ?? []) {
      if (this.row(seed.id)) continue;
      const view: View = { id: seed.id, kind: k.kind, room: seed.room, place: seed.place, data: seed.data };
      this.db.run("INSERT INTO entities (id, kind, room, place, rev, acts, wake_at, data) VALUES (?, ?, ?, ?, 0, 0, ?, ?)", [seed.id, k.kind, seed.room, seed.place, k.nextWake?.(view, this.now()) ?? null, JSON.stringify(seed.data)]);
    }
  }

  private avatarCatalog(): AvatarCatalog {
    return this.opts.householdAvatars !== undefined
      ? loadAvatarCatalog({ householdFile: this.opts.householdAvatars })
      : loadAvatarCatalog();
  }

  private knownPlayerNames(): Set<string> {
    const names = new Set<string>();
    for (const r of this.db.query("SELECT id FROM entities WHERE kind = 'player'").all() as { id: string }[]) names.add(r.id);
    for (const e of this.rules.everyone()) names.add(e.name);
    if (this.opts.homes) {
      try {
        const h = JSON.parse(readFileSync(this.opts.homes, "utf8")) as { homes?: Record<string, unknown>; arrive?: Record<string, unknown> };
        for (const k of Object.keys(h.homes ?? {})) names.add(k);
        for (const k of Object.keys(h.arrive ?? {})) names.add(k);
      } catch {}
    }
    if (this.opts.house) {
      try {
        const hf = JSON.parse(readFileSync(this.opts.house, "utf8")) as { siblings?: unknown[]; humans?: unknown[] };
        for (const k of [...(hf.siblings ?? []), ...(hf.humans ?? [])]) if (typeof k === "string") names.add(k);
      } catch {}
    }
    return names;
  }

  private isSeatedAt(spot: Spot, actor: string, cat?: AvatarCatalog): boolean {
    const catalog = cat ?? this.avatarCatalog();
    const avatars = this.avatarsByName();
    // Mirror home/web/built/life.js: all sitters at the spot (awake AND asleep) take slots in alphabetical name order;
    // bodies that cannot sit (e.g. procedural stone stack with no sit clip) do not consume a chair slot.
    const sittersHere = this.rules.everyone()
      .filter((e) => e.at.room === spot.room && e.at.place === spot.place && figureCanSit(e.name, avatars.get(e.name) ?? null, catalog))
      .map((e) => e.name);
    return isSeatedAtSpot(this.opts.walks, spot.room, spot.place, actor, sittersHere);
  }

  private visibleFormFor(actor: string, avatar: string | null, at: Spot | null, asleep: boolean, cat: AvatarCatalog): VisibleForm | undefined {
    if (!avatar) return undefined;
    const seated = at && !asleep ? this.isSeatedAt(at, actor, cat) : false;
    return toVisibleForm(visibleMindForm(avatar, { room: at?.room, place: at?.place, seated, asleep }, cat));
  }

  private soundOf(name: string): string | null {
    const body = this.rules.everyone().find((e) => e.name === name);
    if (!body) return null;
    const cat = this.avatarCatalog(), avatar = this.avatarOf(name);
    const form = this.visibleFormFor(name, avatar, body.at, body.asleep, cat); // a mind-form that isn't showing here sounds like its walking body
    const figure = form?.id ?? (avatar && cat.generic.includes(avatar) ? avatar : name);
    return Object.hasOwn(cat.sounds, figure) ? cat.sounds[figure]! : null;
  }

  private visibleFormsAtSpot(spot: Spot, except: string, cat: AvatarCatalog): Map<string, VisibleForm | undefined> {
    const avatars = this.avatarsByName();
    const out = new Map<string, VisibleForm | undefined>();
    for (const e of this.rules.everyone()) {
      if (e.name === except || e.asleep || e.at.room !== spot.room || e.at.place !== spot.place) continue;
      out.set(e.name, this.visibleFormFor(e.name, avatars.get(e.name) ?? null, spot, false, cat));
    }
    return out;
  }

  /** Ride-along personal line when another seat taking or leaving a chair flips your own visible mind-form. */
  private tellSeatFormShifts(spot: Spot, actor: string, before: Map<string, VisibleForm | undefined>, cat: AvatarCatalog): void {
    if (!before.size) return;
    const after = this.visibleFormsAtSpot(spot, actor, cat);
    for (const [peer, prev] of before) {
      if (!after.has(peer)) continue;
      const next = after.get(peer);
      if ((prev?.id ?? null) === (next?.id ?? null)) continue;
      const words = next ? `You settle into ${next.noun}.` : "You're back in your walking body.";
      this.tell(peer, { kind: "form-shift", words });
    }
  }

  private avatarAllowedForRead(name: string, val: string, cat: AvatarCatalog): boolean {
    if (!val) return false;
    const mf = mindFormById(val, cat);
    if (mf) return mf.owner === name;
    return cat.generic.includes(val);
  }

  private avatarOf(name: string): string | null {
    const r = this.db.query("SELECT value FROM meta WHERE key = ?").get(`avatar:${name}`) as { value: string } | null;
    if (!r?.value) return null;
    return this.avatarAllowedForRead(name, r.value, this.avatarCatalog()) ? r.value : null;
  }

  private avatarsByName(): Map<string, string> {
    const cat = this.avatarCatalog();
    const rows = this.db.query("SELECT key, value FROM meta WHERE key LIKE 'avatar:%'").all() as { key: string; value: string }[];
    const out = new Map<string, string>();
    for (const r of rows) {
      const who = r.key.slice("avatar:".length);
      if (this.avatarAllowedForRead(who, r.value, cat)) out.set(who, r.value);
    }
    return out;
  }

  private row(id: string): Row | null {
    return this.db.query("SELECT * FROM entities WHERE id = ?").get(id) as Row | null;
  }

  private rowData(r: Row): Record<string, any> {
    const data = JSON.parse(r.data);
    if (data.reading !== undefined && this.kinds.get(r.kind)?.acceptsReading?.(data) === false) {
      delete data.reading;
      delete data.read_at;
      delete data.read_from;
    }
    return data;
  }

  private view(r: Row): View {
    return { id: r.id, kind: r.kind, room: r.room, place: r.place, carried_by: r.carried_by, rev: r.rev, data: this.rowData(r) };
  }

  /** One entity as the world holds it (data parsed), or null. */
  entity(id: string): (Omit<Row, "data"> & { data: Record<string, any>; asleep?: boolean }) | null {
    const r = this.row(id);
    if (!r) return null;
    const e: any = { ...r, data: this.rowData(r) };
    if (r.kind === "player") e.asleep = typeof e.data.next_wake !== "number" || e.data.next_wake <= this.now();
    return e;
  }

  /** Put a kind's entity in the world, as the world itself (tests and the mudlib's own seeding). */
  /**
   * What someone standing at `at` can see of the world's other entities: each one in that room whose kind says how it looks from
   * there, in id order. Only the viewer's own room is asked (where, never what, from anywhere else). A describe may set its own
   * row, in its own transaction, and the row's next wake is asked again after; one that throws is logged by its id, left out of the
   * look, and changes nothing (a look never puts a kind to sleep). Words come back as one line, as a mark's do.
   */
  describeFor(who: string, at: { room: string; place: string }, opts: { write?: boolean } = {}): { id: string; kind: string; words: string }[] {
    const write = opts.write !== false;
    const out: { id: string; kind: string; words: string }[] = [];
    const rows = this.db.query("SELECT * FROM entities WHERE (room = ? OR kind IN (SELECT value FROM json_each(?))) AND kind <> 'player' ORDER BY id").all(at.room, this.beyondKinds()) as Row[];
    let wrote = false;
    for (const r of rows) {
      const k = this.kinds.get(r.kind);
      if (!k?.describe) continue;
      const now = this.now();
      try {
        const words = this.tx(() => {
          const v = this.view(r);
          // A look is no act (it carries no seen), so all it may do is set its own row and read: moving, changing another
          // or telling anyone is refused. A look by a second client (a browser) only reads: it can't use up her once-a-day line.
          const full = this.ctxFor(k, v, now);
          const refused = { ok: false, why: "a look can't change anything but its own row" };
          const ctx: Ctx = {
            ...full, update: () => refused, move: () => refused, board: () => refused, alight: () => refused, returnFromIsland: () => refused,
            tell: () => { throw new Error("a look can't tell anyone"); },
            shipsLog: { read: full.shipsLog.read, add: () => { throw new Error("a look can't write the log"); }, endVoyage: () => { throw new Error("a look can't end a voyage"); } },
            wall: this.wallSeenFrom(at.room, full.wall, "a look"),
          };
          const said = k.describe!(v, { who, room: at.room, place: at.place }, ctx);
          const data = JSON.stringify(v.data);
          if (write && data !== r.data) {
            this.db.run("UPDATE entities SET data = ?, wake_at = ? WHERE id = ?", [data, k.nextWake?.(v, now) ?? null, r.id]);
            wrote = true;
          }
          return said;
        });
        if (typeof words === "string" && words.trim()) out.push({ id: r.id, kind: r.kind, words: words.replace(/[\s\u0000-\u001f\u2028\u2029]+/g, " ").trim() });
      } catch (e) {
        this.log(`world: ${r.id} (${r.kind}) failed to say how it looks, and is left out of the look: ${(e as Error).message}`);
      }
    }
    if (wrote) this.afterCommit();
    return out;
  }

  /**
   * The shared things that reach `who` where they stand, in id order (one route for every shared thing,
   * and the route doesn't know what any of them is). Each entity in their room whose kind's share says it reaches them comes with its
   * state, the acts it offers them there, and its words, which are its describe's, so the agent's look and the page say the same thing
   * at the same moment. A pure read: no row is written, nothing is told and no body is noticed, so a page may ask as often as it likes.
   * A share that throws is logged by its id and left out, as a describe is. Nobody with no body has any.
   */
  /** The kinds seen beyond their own room, as JSON for the queries above. */
  private beyondKinds(): string {
    return JSON.stringify([...this.kinds.values()].filter((k) => k.beyondItsRoom).map((k) => k.kind));
  }

  /** `page`: the read is a window's (the person's page), which draws the house from outside, not a walker's own look about them. `closer`:
   *  a deliberate look at one thing, named (its id, or the room's word for it: "fire" is living-fire) and resolved to exactly one
   *  thing in view; only that thing's share is told viewer.closer, so a closer look at the fire never brings the wall's signed
   *  pieces with it. There is no look at everything at once: a name that fits none, or more than one, tells none. */
  thingsFor(who: string, opts: { page?: boolean; closer?: string; item?: string } = {}): Thing[] {
    const where = this.rules.where(who);
    if (!where || !this.row(who)) return [];
    const at = where.at;
    const rows = (this.db.query("SELECT * FROM entities WHERE (room = ? OR kind IN (SELECT value FROM json_each(?))) AND kind <> 'player' ORDER BY id").all(at.room, this.beyondKinds()) as Row[]).filter((r) => this.kinds.get(r.kind)?.share);
    if (!rows.length) return [];
    const words = new Map(this.describeFor(who, at, { write: false }).map((d) => [d.id, d.words]));
    const names = typeof opts.closer === "string" && opts.closer.trim() ? closerNames(opts.closer, at.room) : [];
    const fits = rows.filter((r) => names.includes(r.id));
    const target = fits.length === 1 ? fits[0]!.id : null;
    const figureOf = opts.page === true && this.overviewReaders.has(who) ? (name: string) => this.avatarOf(name) : undefined;
    const out: Thing[] = [];
    for (const r of rows) {
      const k = this.kinds.get(r.kind)!;
      try {
        const v = this.view(r);
        const read = this.readCtx(k, v, this.now());
        const closer = r.id === target;
        const shown = k.share!(v, { who, room: at.room, place: at.place, page: opts.page === true, ...(figureOf ? { figureOf } : {}), ...(closer ? { closer: true, ...(typeof opts.item === "string" && opts.item ? { item: opts.item } : {}) } : {}) }, { ...read, wall: this.wallSeenFrom(at.room, wallStore(this.db), "a read") });
        if (!shown) continue;
        out.push({
          id: r.id, kind: r.kind, at: { room: r.room ?? at.room, place: r.place },
          ...(shown.detail === undefined ? {} : { detail: shown.detail }),
          ...(shown.keeps === undefined ? {} : { keeps: shown.keeps }),
          state: { ...shown.state }, words: words.get(r.id) ?? "",
          acts: shown.acts.filter((a) => typeof a === "string"),
          ...(opts.page && k.say && shown.acts.length ? { say: Object.fromEntries(Object.entries(k.say).filter(([act]) => shown.acts.includes(act))) } : {}),
          ...(!opts.page && k.hint && shown.acts.some((a) => k.hint![a]) ? { hint: Object.fromEntries(Object.entries(k.hint).filter(([act]) => shown.acts.includes(act))) } : {}),
        });
      } catch (e) {
        this.log(`world: ${r.id} (${r.kind}) failed to say what it shares, and is left out: ${(e as Error).message}`);
      }
    }
    return out;
  }

  /** What the house's living things hold, as it reaches `who` where they stand (Kind.holds): record id to the keeper's key for the
   *  state held. A pure read with a viewpoint, as thingsFor is. Three gates, all here ("A table being in use is a fact
   *  about that room even when its key contains no person's name. The door filters the prose only after the map has left the
   *  world."): nobody without a body is told anything; only things in the walker's own room are asked, and the kinds seen beyond
   *  theirs; and of what they answer, only the walker's own room's record and the things in view from their place are told, by the
   *  list an arrival there has (interaction/arrival.ts inViewAt). A thing that fails to say is left out and said in the log. */
  holdsFor(who: string): Record<string, string> {
    const where = this.rules.where(who);
    if (!where || !this.row(who)) return {};
    const at = where.at;
    const rows = (this.db.query("SELECT * FROM entities WHERE (room = ? OR kind IN (SELECT value FROM json_each(?))) AND kind <> 'player' ORDER BY id").all(at.room, this.beyondKinds()) as Row[]).filter((r) => this.kinds.get(r.kind)?.holds);
    if (!rows.length) return {};
    const may = new Set<string>([at.room, ...(inViewAt(this.opts.walks, at, this.now()) ?? []).map((id) => (id.includes("/") ? id : `${at.room}/${id}`))]);
    const out: Record<string, string> = {};
    for (const r of rows) {
      const k = this.kinds.get(r.kind)!;
      try {
        const v = this.view(r);
        const held = k.holds!(v, { who, room: at.room, place: at.place }, this.readCtx(k, v, this.now())) ?? {};
        for (const [id, key] of Object.entries(held)) if (may.has(id) && typeof key === "string" && key) out[id] = key;
      } catch (e) {
        this.log(`world: ${r.id} (${r.kind}) failed to say what it holds, and is left out: ${(e as Error).message}`);
      }
    }
    return out;
  }

  /** The ctx a share gets: it only reads. Changing, moving or telling anyone is refused, as at a look, and so is setting its own row,
   *  which a resident's look may do and a page's read of things may not. */
  private readCtx(k: Kind, v: View, at: number): Ctx {
    const full = this.ctxFor(k, v, at);
    const refused = { ok: false, why: "a read can't change anything" };
    const no = (what: string) => () => { throw new Error(`a read can't ${what}`); };
    return {
      ...full, set: no("set its own row"), update: () => refused, move: () => refused, board: () => refused, alight: () => refused, returnFromIsland: () => refused, tell: no("tell anyone"),
      shipsLog: { read: full.shipsLog.read, add: no("write the log"), endVoyage: no("end a voyage") },
      wall: this.wallSeenFrom(null, full.wall, "a read"), // a share's read is bound to its viewer's room in thingsFor
    };
  }

  /** A wall seen from `room` by a look or a share: only that room's pieces, and nothing it may change (read-only was
   *  not yet room-bound, and scope rested on each kind). `null`: no room's. */
  private wallSeenFrom(room: string | null, wall: WallStore, who: string): WallStore {
    const no = (what: string) => () => { throw new Error(`${who} can't ${what}`); };
    return {
      read: (r) => (room !== null && r === room ? wall.read(r) : []),
      kept: (r, place) => (room !== null && r === room ? wall.kept(r, place) : []), // a keeping place, behind the same gate

      piece: (id) => { const p = room === null ? null : wall.piece(id); return p && p.room === room ? p : null; },
      hang: no("hang anything"), replace: no("change a wall"), take: no("take anything down"),
    };
  }

  /** The household's humans, as the arrival reads them (engine/house.json beside the walks' tree, `household.humans`). */
  private humans(): string[] {
    try {
      // The same house the keepers come from (interaction/keepers.ts houseFile): the one this world was opened with, else the one
      // beside its walks; a copy of the walks with none beside it has nobody, never the bundled house's person.
      const f = houseFile({ walks: this.opts.walks, house: this.opts.house });
      if (!f) return [];
      const raw = JSON.parse(readFileSync(f, "utf8"))?.household?.humans;
      return Array.isArray(raw) ? raw.filter((h: unknown): h is string => typeof h === "string") : [];
    } catch { return []; }
  }

  /** The household's agents' colours (Ctx.colours), from the same house file as the humans. */
  private colours(): [string, string][] {
    try {
      const f = houseFile({ walks: this.opts.walks, house: this.opts.house });
      if (!f) return [];
      const h = JSON.parse(readFileSync(f, "utf8"))?.household;
      const agents = new Set(Array.isArray(h?.siblings) ? h.siblings : []);
      const c = h?.colours && typeof h.colours === "object" && !Array.isArray(h.colours) ? h.colours : {};
      return Object.entries(c).filter((e): e is [string, string] => agents.has(e[0]) && typeof e[1] === "string" && e[1].trim() !== "");
    } catch { return []; }
  }

  spawn(id: string, kind: string, at: string, data: Record<string, unknown> = {}): { ok: boolean; why?: string } {
    const k = this.kinds.get(kind);
    const [room, place] = at.split("/");
    if (!k) return { ok: false, why: `there's no kind "${kind}" in this mudlib` };
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return { ok: false, why: `"${id}" isn't an id an entity can have` };
    if (!room || !place) return { ok: false, why: "spawn where? (room/place)" };
    const r = this.tx(() => {
      if (this.row(id)) return { ok: false, why: `there's already something called ${id}` };
      const view: View = { id, kind, room, place, data: { ...data } };
      const next = k.nextWake?.(view, this.now()) ?? null;
      this.db.run("INSERT INTO entities (id, kind, room, place, rev, acts, wake_at, data) VALUES (?, ?, ?, ?, 0, 0, ?, ?)", [id, kind, room, place, next, JSON.stringify(view.data)]);
      return { ok: true };
    });
    this.afterCommit();
    return r;
  }

  /** Swap the mudlib whole, or refuse it whole and keep the old one. Entities keep their rows; each kind's next wake is asked again. */
  async reload(entry: string): Promise<{ ok: boolean; why?: string }> {
    let kinds: Kind[];
    try { kinds = [...(this.opts.ownKinds ? await loadKinds(this.opts.ownKinds) : []), ...await loadKinds(entry)]; }
    catch (e) { this.log(`world: the new rules were refused, and the old ones stand: ${(e as Error).message}`); return { ok: false, why: (e as Error).message }; }
    try { this.useKinds(kinds); }
    catch (e) { this.log(`world: the new rules were refused, and the old ones stand: ${(e as Error).message}`); return { ok: false, why: (e as Error).message }; }
    this.tx(() => {
      this.seedKinds();
      for (const r of this.db.query("SELECT * FROM entities WHERE kind <> 'player'").all() as Row[]) {
        const k = this.kinds.get(r.kind);
        let next: number | null = null;
        try { next = k?.nextWake?.(this.view(r), this.now()) ?? null; } catch (e) { this.log(`world: ${r.id} (${r.kind}) failed asking its next wake: ${(e as Error).message}`); }
        this.db.run("UPDATE entities SET wake_at = ? WHERE id = ?", [next, r.id]);
      }
    });
    this.afterCommit();
    return { ok: true };
  }

  /** Run one kind's hook on one entity in its own transaction, with the next wake asked after. A throw rolls back, is logged by id,
   *  and leaves no wake. `spin`: a next wake at or before now is a spin (true for a wake, false for an event, where a due is due). */
  private runKind(r: Row, k: Kind, hook: (v: View, ctx: Ctx) => void, opts: { spin: boolean; consume?: number }): void {
    const at = this.now();
    try {
      this.tx(() => {
        const v = this.view(r);
        const ctx = this.ctxFor(k, v, at);
        hook(v, ctx);
        let next = k.nextWake?.(v, at) ?? null;
        if (opts.spin && next !== null && next <= at) {
          this.log(`world: ${r.id} (${r.kind}) asked to wake again at once; it won't until something happens to it`);
          next = null;
        }
        this.db.run("UPDATE entities SET data = ?, wake_at = ? WHERE id = ?", [JSON.stringify(v.data), next, r.id]);
        if (opts.consume !== undefined) this.db.run("DELETE FROM outbox WHERE seq = ?", [opts.consume]);
      });
    } catch (e) {
      if (e instanceof Held) throw e; // not the kind's failure: its wake stays due, and the loop comes back to it (tick)
      this.log(`world: ${r.id} (${r.kind}) failed, and is left asleep: ${(e as Error).message}`);
      this.db.run("UPDATE entities SET wake_at = NULL WHERE id = ?", [r.id]);
      if (opts.consume !== undefined) this.db.run("DELETE FROM outbox WHERE seq = ?", [opts.consume]);
    }
  }

  /** Mobs' own outbox rows, oldest first, each delivered with the event in hand and deleted in the same transaction. */
  private deliverToKinds(): void {
    if (this.eventsAgainAt !== null && this.clock() < this.eventsAgainAt) return;
    this.eventsAgainAt = null; // taken up here, and nowhere else
    for (let n = 0; n < 10_000; n++) {
      const o = this.db.query("SELECT o.seq, o.event, e.* FROM outbox o JOIN entities e ON e.id = o.recipient WHERE e.kind <> 'player' ORDER BY o.seq LIMIT 1").get() as (Row & { seq: number; event: string }) | null;
      if (!o) return;
      const k = this.kinds.get(o.kind);
      const ev = JSON.parse(o.event);
      if (!k?.onEvent) { this.db.run("DELETE FROM outbox WHERE seq = ?", [o.seq]); continue; }
      try { this.runKind(o, k, (v, ctx) => k.onEvent!(v, ev, ctx), { spin: false, consume: o.seq }); }
      catch (e) {
        if (!(e instanceof Held)) throw e;
        // The event is still in the outbox, rolled back with the rest. Events are delivered oldest first, so the queue waits with it.
        this.eventsAgainAt = this.clock() + HELD_AGAIN_MS;
        this.log(`world: what ${o.id} (${o.kind}) heard would change a room while that room's talk was being handed over, so it is put off; it is kept as long as any told event is`);
        return;
      }
    }
  }

  /** The wakes that are put off and may not be tried yet, by id. One whose time has come is forgotten here, and so is tried again. */
  private stillPutOff(): string[] {
    if (!this.putOff.size) return [];
    const now = this.clock();
    for (const [key, t] of this.putOff) if (t <= now) this.putOff.delete(key);
    return [...this.putOff.keys()];
  }

  // ---- the loop ---------------------------------------------------------------------------------------------------------------

  /** The earliest thing the world must do by itself: a wake, a call running out, or the outbox's oldest row aging out. */
  nextDue(): number | null {
    const q = (sql: string) => (this.db.query(sql).get() as { t: number | null }).t;
    // A wake that was put off is due when it may be tried again, not when it first was: its wake_at is in the past, and reading it
    // here would bring the loop straight back to wait on the guard again.
    const off = this.stillPutOff();
    const wake = off.length
      ? (this.db.query(`SELECT MIN(wake_at) AS t FROM entities WHERE id NOT IN (${off.map(() => "?").join(", ")})`).get(...off) as { t: number | null }).t
      : q("SELECT MIN(wake_at) AS t FROM entities");
    const all = [wake, q("SELECT MIN(expires) AS t FROM calls"), q(`SELECT MIN(at) + ${this.keepMs} AS t FROM outbox`), q("SELECT MIN(due) AS t FROM timers"), ...off.map((key) => this.putOff.get(key)!), this.eventsAgainAt];
    const due = all.filter((t): t is number => t !== null);
    return due.length ? Math.min(...due) : null;
  }

  /** Do everything due by `until`, earliest first, each at its own due time; then forget what's aged out. */
  drain(until: number): void {
    this.mendRecord();
    const counts = new Map<string, number>();
    // A wake the guard refuses in this turn stays stepped over for the whole of it, however long the turn takes: each refusal costs
    // the guard's whole wait, so a turn with several can outlast the time before one may be tried again, and trying it again here
    // would put it ahead of wakes that are waiting behind it.
    const stepped = new Set<string>();
    for (let n = 0; n < 100_000 && !this.closed; n++) {
      const off = [...new Set([...this.stillPutOff(), ...stepped])];
      const due = this.db.query(`SELECT * FROM entities WHERE wake_at IS NOT NULL AND wake_at <= ?${off.length ? ` AND id NOT IN (${off.map(() => "?").join(", ")})` : ""} ORDER BY wake_at, id LIMIT 1`).get(until, ...off) as Row | null;
      const timer = this.db.query("SELECT * FROM timers WHERE due <= ? ORDER BY due, entity LIMIT 1").get(until) as { entity: string; due: number; room: string; place: string } | null;
      if (timer && (!due || timer.due <= due.wake_at!)) {
        this.pinned = timer.due;
        try { this.settle(timer); } finally { this.pinned = null; }
        continue;
      }
      if (!due) break;
      const c = (counts.get(due.kind) ?? 0) + 1;
      counts.set(due.kind, c);
      this.pinned = c > CATCH_UP_PER_KIND ? Math.max(until, due.wake_at!) : due.wake_at!;
      try { this.wake(due); }
      catch (e) {
        if (!(e instanceof Held)) throw e;
        // Not a failure of the kind or of the loop: the wake rolled back whole and is still due. It is stepped over, so the wakes
        // behind it don't wait on a handoff, and it comes back by itself (nextDue).
        stepped.add(due.id);
        this.putOff.set(due.id, this.clock() + HELD_AGAIN_MS);
        this.log(`world: ${due.id} (${due.kind}) would change a room while that room's talk was being handed over, so its turn is put off, not lost`);
      } finally { this.pinned = null; }
    }
    this.pinned = until;
    try { this.prune(); this.afterCommit(); } finally { this.pinned = null; }
  }

  private wake(r: Row): void {
    if (r.kind === "player") {
      this.tx(() => {
        // Asleep where they stand, told to whoever is there: the clock moved, nobody asked. The body keeps its own sleep time
        // (data.next_wake, which Rules reads); only the loop's schedule empties.
        this.db.run("UPDATE entities SET wake_at = NULL WHERE id = ?", [r.id]);
        // Someone who comes and goes has no body once still this long (whereabouts.ts): to whoever is there, they left.
        // Drop a departing visitor slot's chosen avatar (`visitor-*`) so the next human given that slot starts fresh,
        // while household humans who also come and go keep their chosen figure across visits.
        const departed = this.rules.comesAndGoes(r.id);
        if (departed && /^visitor-/.test(r.id)) this.db.run("DELETE FROM meta WHERE key = ?", [`avatar:${r.id}`]);
        if (r.room && r.place) this.tellAt({ room: r.room, place: r.place }, { kind: departed ? "left" : "asleep", who: r.id }, r.id);
        // Anyone falling asleep ashore or alongside Two Quills may leave a companion alone on Verdemere.
        if (r.room === "island" && this.hears("verdemere-island")) this.tell("verdemere-island", { kind: "company-changed", asleep: r.id });
      });
      this.afterCommit();
      return;
    }
    const k = this.kinds.get(r.kind);
    if (!k) {
      this.log(`world: ${r.id} is a ${r.kind}, and this mudlib has no such kind; it sleeps until one does`);
      this.db.run("UPDATE entities SET wake_at = NULL WHERE id = ?", [r.id]);
      return;
    }
    if (k.read) { this.ask(r, k); return; }
    this.runKind(r, k, (v, ctx) => k.onWake?.(v, ctx), { spin: true });
    this.afterCommit();
  }

  /**
   * The weather on the marks, after the weatherFrom feed's read has committed: its own transaction, so a throw here can't roll back
   * the reading or leave the feed asleep (the boat mustn't lose her wind over a stone). The take and the observation it
   * counted (meta weather_counted) commit together or not at all; EngineMarks' lock is this transaction. It tells nobody and its
   * line names no place: a fallen stone is found by standing there. Runs on no other wake, so a restart replays nothing.
   */
  private weather(id: string): void {
    try {
      this.tx(() => {
        const row = this.row(id);
        const raw = row ? this.rowData(row).reading : null;
        if (!raw) return;
        const reading = agedWind(raw, this.now());
        const last = (this.db.query("SELECT value FROM meta WHERE key = 'weather_counted'").get() as { value: string } | null)?.value ?? null;
        const r = this.marks.weather(reading, last);
        if (!r.counted) return;
        this.db.run("INSERT INTO meta (key, value) VALUES ('weather_counted', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [r.counted]);
        if (r.took) this.log(`world: a gust of ${reading.gust_kn} kn took the top stone off ${r.took} stack${r.took === 1 ? "" : "s"}`);
      });
    } catch (e) { this.log(`world: the weather failed, and the ${id} reading stands: ${(e as Error).message}`); }
  }

  /** A feed: its next wake is set now, and its read runs outside apply, against its deadline. A late answer is dropped. */
  private ask(r: Row, k: Kind): void {
    this.runKind(r, k, () => {}, { spin: true });
    const ms = k.deadlineMs ?? FEED_DEADLINE_MS;
    let settled = false;
    const late = setTimeout(() => { if (!settled) { settled = true; this.log(`world: ${r.id} (${r.kind}) didn't answer in ${ms} ms; it stays unread`); } }, ms);
    Promise.resolve().then(() => k.read!(this.view(r))).then(
      (value) => {
        if (settled || this.closed) return;
        settled = true; clearTimeout(late);
        const now = this.row(r.id);
        if (now && k.onRead) {
          try { this.runKind(now, k, (v, ctx) => k.onRead!(v, value, ctx), { spin: false }); }
          catch (e) {
            if (!(e instanceof Held)) throw e;
            // A reading has nowhere to be kept, and a feed is asked again at its next wake, which is already set.
            this.log(`world: what ${r.id} (${r.kind}) read would change a room while that room's talk was being handed over, so this reading is let go; it reads again at its next wake`);
            return;
          }
          if (this.opts.weatherFrom === r.id) this.weather(r.id);
          this.afterCommit();
        }
      },
      (e) => { if (settled) return; settled = true; clearTimeout(late); this.log(`world: ${r.id} (${r.kind}) failed to read: ${(e as Error)?.message ?? e}`); },
    );
  }

  /** Forget told events older than the window (recording how far, so an old cursor is a gap), and calls that have run out. */
  private prune(): void {
    const before = this.now() - this.keepMs;
    let taken: { recipient: string; s: number }[] = [];
    this.tx(() => {
      const last = (this.db.query("SELECT MAX(seq) AS s FROM outbox WHERE at <= ?").get(before) as { s: number | null }).s;
      if (last !== null) {
        taken = this.db.query("SELECT recipient, MAX(seq) AS s FROM outbox WHERE seq <= ? GROUP BY recipient").all(last) as typeof taken;
        this.db.run("DELETE FROM outbox WHERE seq <= ?", [last]);
        this.db.run("INSERT INTO meta (key, value) VALUES ('pruned_through', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(last)]);
      }
      this.db.run("DELETE FROM calls WHERE expires <= ?", [this.now()]);
    });
    for (const t of taken) this.prunedOf.set(t.recipient, Math.max(this.prunedOf.get(t.recipient) ?? 0, t.s)); // only once it's committed
  }

  /** The last seq the window may have taken of what was told to `name`: a mark or cursor below it may have missed something of
   *  theirs. Someone else's news ageing out is no gap of yours (a quiet seat would hear "may be missing" at every look). */
  prunedThroughFor(name: string): number {
    return Math.max(this.prunedBefore, this.prunedOf.get(name) ?? 0);
  }

  /** On the real clock, one timer to the next due, capped at an hour. On a test clock, nothing: advance() moves the world. */
  private arm(): void {
    if (!this.opts.realClock || this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // An owed record brings the loop back by itself, however far off the next thing due is.
    const owed = this.recordOwed ? this.clock() + (this.opts.retryMs ?? LOOP_RETRY_MS) : null;
    const next = this.nextDue();
    const due = next === null ? owed : owed === null ? next : Math.min(next, owed);
    if (due === null) return;
    const wait = Math.max(0, Math.min(due - this.clock(), ARM_CAP_MS));
    this.timer = setTimeout(() => { this.timer = null; this.tick(); }, wait);
  }

  /**
   * One turn of the loop, which never takes the process down and never stops for good (a throw in a timer killed
   * speech with the world, and a caught one left the loop unarmed after the fault cleared). A world error is logged and tried
   * again; a crash is a crash, not any world error.
   */
  private tick(): void {
    try { this.drain(this.clock()); }
    catch (e) {
      this.pinned = null;
      const wait = this.opts.retryMs ?? LOOP_RETRY_MS;
      this.log(`world: the loop failed, and tries again in ${wait} ms: ${(e as Error).message}`);
      if (!this.closed && this.opts.realClock) { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; this.tick(); }, wait); }
    }
  }

  /** Boot: catch up on what came due while it was down, in order, then arm for what's still to come. A fault that's still there at
   *  boot is the same: logged, tried again, never a restart loop. */
  start(): void {
    const now=this.now();
    this.tx(() => {
      for (const k of this.kinds.values()) {
        if (!k.startupWake) continue;
        for (const r of this.db.query("SELECT * FROM entities WHERE kind = ?").all(k.kind) as Row[]) {
          try {
            const due=k.startupWake(this.view(r),now);
            if (due===null || due===undefined) continue;
            if (!Number.isFinite(due)) throw new Error("startup wake must be a finite time");
            if (r.wake_at===null || due<r.wake_at) this.db.run("UPDATE entities SET wake_at = ? WHERE id = ?",[due,r.id]);
          } catch (e) { this.log(`world: ${r.id} (${r.kind}) failed asking its startup wake; its schedule is unchanged: ${(e as Error).message}`); }
        }
      }
    });
    this.tick();
  }

  /** Tests: move the world's clock by ms (the caller's clock must follow), draining what comes due on the way. */
  advanceTo(target: number): void { this.drain(target); }

  /** Tests: die at a named boundary on the next apply, by a kill the test can see. */
  setFault(point: FaultPoint | null): void { this.fault = point; }
  private die(): never { process.kill(process.pid, "SIGKILL"); throw new Error("killed"); }

  private maxSeq(): number { return (this.db.query("SELECT COALESCE(MAX(seq), 0) AS s FROM outbox").get() as { s: number }).s; }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
    this.db.close();
    this.opts.guard?.stop();
  }
}

/**
 * Which of the keeper's own tells ring an idle seat: someone arriving
 * where you are, a call naming you, a knock on your door. A ring may be a turn, and turns are the person's allowance, so everything else
 * rides along to your next look: someone leaving, falling asleep, a mark, and whatever a kind tells unless it says it's waiting on
 * you. Folded before it gets here (foldTelling: once per walker per ear per minute, a call or knock per five). An arrival rings
 * an awake ear at the step; a sleeper is told it riding along, and rung by the settle if the walker stays (SETTLE_MS).
 * A carry rings only where it stops, with no verb of its own: it stops wherever someone's awake (arrival.ts newsSince), and
 * it's gone from a sleeper's place before the settle fires.
 */
export const RINGS: ReadonlySet<string> = new Set<Heard["kind"]>(["arrived", "called", "knock"]);

/** The keeper's Reach, on the outbox: a tell is a row, written in the act's transaction, and it's held for the window whether or
 *  not anyone is listening yet, so foldTelling counts it told. */
class OutboxReach implements Reach {
  constructor(private core: WorldCore) {}
  tell(name: string, event: Heard): { delivered: boolean } {
    // An arrival rings an awake ear at once; to a sleeper it rides along, and the settle rings them if the walker stays (SETTLE_MS).
    const ring = event.kind === "arrived" ? this.core.ringsAtStep(name, event.who) : RINGS.has(event.kind);
    this.core.tell(name, { ...event }, { ring });
    return { delivered: true };
  }
  listen(name: string, heard: (event: Heard) => void): () => void {
    return this.core.listen(name, (t) => heard(t.event.world as Heard));
  }
}

/**
 * Load a mudlib: built to a temp folder outside the world's (nothing of the world's is kept but world.db), imported, and the build
 * deleted. Each generation is bundled with its own imports, so a reload reloads them too (v1-dep, then v2-dep). A
 * build that fails, or a default export that isn't kinds, refuses the whole mudlib.
 */
export async function loadKinds(entry: string): Promise<Kind[]> {
  const out = mkdtempSync(join(tmpdir(), "mudlib-"));
  try {
    let built: Awaited<ReturnType<typeof Bun.build>>;
    try { built = await Bun.build({ entrypoints: [entry], target: "bun", outdir: out, naming: "kinds-[hash].js" }); }
    catch (e) { throw new Error(`the mudlib didn't build: ${(e as Error).message}`); }
    if (!built.success) throw new Error(`the mudlib didn't build: ${built.logs.map(String).join("; ")}`);
    const made = built.outputs[0];
    if (!made) throw new Error("the mudlib built, but into no file");
    const mod = await import(made.path);
    const kinds = mod.default;
    if (!Array.isArray(kinds)) throw new Error("the mudlib's default export isn't a list of kinds");
    validateKinds(kinds);
    return kinds;
  } finally { rmSync(out, { recursive: true, force: true }); }
}

/** A mudlib is taken whole or not at all: plain unique names, functions where there should be, and verbs that are new to the world,
 *  each declared once, each saying which half of seen it checks, and "none" only with its reason. */
export function validateKinds(kinds: unknown): asserts kinds is Kind[] {
  if (!Array.isArray(kinds)) throw new Error("the mudlib's default export isn't a list of kinds");
  const seen = new Set<string>(), verbs = new Map<string, string>();
  for (const k of kinds as any[]) {
    if (!k || typeof k.kind !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(k.kind)) throw new Error(`a kind needs a plain name: ${JSON.stringify(k?.kind)}`);
    if (k.kind === "player") throw new Error("player is the world's own, not a mudlib's");
    if (seen.has(k.kind)) throw new Error(`two kinds called ${k.kind}`);
    seen.add(k.kind);
    for (const f of ["startupWake", "acceptsReading", "nextWake", "onWake", "onEvent", "onRead", "read", "describe", "share", "holds", "seeds"]) if (k[f] !== undefined && typeof k[f] !== "function") throw new Error(`${k.kind}.${f} isn't a function`);
    for (const [name, v] of Object.entries<any>(k.verbs ?? {})) {
      if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$/.test(name) || name.startsWith("test.")) throw new Error(`${k.kind}'s verb "${name}" isn't a plain name`);
      if (KEEPER_OPS.has(name)) throw new Error(`${k.kind} can't declare "${name}": it's the world's own`);
      if (verbs.has(name)) throw new Error(`two kinds declare "${name}": ${verbs.get(name)} and ${k.kind}`);
      verbs.set(name, k.kind);
      if (!v || typeof v.run !== "function") throw new Error(`${k.kind}'s verb "${name}" has nothing to run`);
      if (!["rev", "acts", "none"].includes(v.seen)) throw new Error(`${k.kind}'s verb "${name}" must say which half of seen it checks: rev, acts or none`);
      for (const flag of ["requireSeen", "keepAwake"]) if (v[flag] !== undefined && typeof v[flag] !== "boolean") throw new Error(`${name}.${flag} must be a boolean`);
      if (v.seen === "none" && !(typeof v.why === "string" && v.why.trim())) throw new Error(`${k.kind}'s verb "${name}" checks no seen, and must say why it's safe to repeat`);
    }
  }
}
