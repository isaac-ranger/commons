/**
 * Whereabouts: where each of us is in the walked world, kept by the world (on foot).
 *
 * The world has shared rules and keeps track of state, so being in a place means something. The rules live here, with the
 * state, not with whoever asks. Once you exist you're always somewhere: with no step of yours on record you're in your own
 * room (homes.json beside the walks), and closing a seat doesn't move you. Only a step moves you (a real call will be the one
 * other way, and it's the world's, not yours): along a way the place you're at names, asked from where the world says you
 * are (a Where, with its revision), so a repeated or stale step, even one replayed after you've come back, can't move you. There is no coming onto
 * the world somewhere else and no stepping off it, so there's no teleport by leaving here and arriving there.
 *
 * You ask as a walker, and who you are is fixed when you get one. What you learn of others is only relative to you: who is at
 * your place, by name (company), and how many are awake one step away, with no names (nearby: the voice before the face;
 * through an open doorway too, through a closed door nothing, and nothing two steps off). No call answers who is at a place you aren't. The house
 * as a whole gives only the names of who is awake, never places (awake: the lamp's notice).
 *
 * A body stays where you left it. The world keeps the time of your last act, which only an accepted act moves; past IDLE_MIN
 * you're asleep where you stand, and with no act on record you're asleep at home. You can be met asleep, and a sleeper makes
 * no sound one step away.
 *
 * Reading isn't being there. `visit --at` is the guidebook and never touches this; `visit --as` is you walking.
 *
 * StandInWhereabouts is a file and a typed name. The name is a claim, not evidence: the real store takes who you are from the
 * operating system. Anything built on the stand-in says so (verified: false).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { houseRenames, resolveId } from "./room-renames.ts";
import { deadWaysFrom, readWalk as readLayeredWalk, type WalkOpts } from "./walks.ts";
import { wetStep } from "./dry-feet.ts";
import type { VisibleForm } from "./mind-forms.ts";

export type Spot = { room: string; place: string };
/** Where the world says you are, and its revision. A step is asked from one of these, never from a place you name, so a replayed
 * request (A to B, back to A, then the old A-to-B again) carries a stale revision and is refused. `from` is the place your last
 * move left (null if you haven't moved): what changed between the two is the walker's sense of motion (arrival reads it). */
export type Where = { at: Spot; rev: number; from?: Spot | null };
/** unknown: the answer was lost on the way back, so whether the act happened can't be told from here (ask where you are). */
export type Moved = { ok: true; at: Spot | null } | { ok: false; why: string; at: Spot | null; unknown?: true };
/** `trail` is added by the engine where it keeps one (engine/src/world/trails.ts `near`): how that body crossed the room you share, never when. */
export type Companion = { name: string; displayName?: string; asleep: boolean; trail?: Spot[]; avatar?: string; seated?: boolean; visible_form?: VisibleForm };

export interface Walker {
  readonly name: string;
  readonly verified: boolean;
  here(): Spot | null;
  where(): Where | null;
  company(): Companion[];
  nearby(): { spot: Spot; awake: number }[];
  step(from: Where, to: Spot, opts?: StepOpts): Moved;
  /** A deliberate act where you stand (a look, a press): it keeps you awake, moves nothing, and leaves your revision alone. */
  notice(from: Where): Moved;
  /** A real call: name who, never where; it lasts at most CALL_MAX_MIN. */
  call(name: string, opts?: { ttlMin?: number }): Called;
  /** Answer a call: once, at once, to where the caller was, while they still are. */
  answer(id: string): Moved;
  /** Who is calling you: names and expiries, never places. */
  calls(): Pending[];
  /** All you'd learn standing still, from one read of the world, so its parts can't disagree. */
  look(): Look;
  /** Close or open the door of the room you're in, if it's your room (your home is in it). Never automatic. */
  close(from: Where): Moved;
  open(from: Where): Moved;
  /** Knock at a closed door a way from here leads through. It moves no one. owners is who of the room's own is home to hear it:
   * that's for telling them, never for telling the knocker. */
  knock(from: Where): Knocked;
}

/** quiet: the walker declines to leave wear on this step (the marks piece reads it; the world itself only passes it on). */
export type StepOpts = { quiet?: boolean };
/** One accepted step, as the one mover saw it. Marks hang wear on this, inside the step's own lock, so nothing moves you without it. */
export type Stepped = { actor: string; from: Spot; to: Spot; quiet: boolean; at: string; left: string[]; joined: string[]; via: "step" | "call" | "come-in" };

export interface World {
  walker(name?: string): Walker;
  awake(): string[];
}

export const IDLE_MIN = 30;
/** A time the talk gives for one of its words to the world may run a little ahead of the world's clock (it numbers its
 *  requests a millisecond apart); further ahead than this it is taken as now. */
const AHEAD_MS = 5000;
const NAME = /^[a-z][a-z0-9-]{0,31}$/; // a seat's name: plain, so no name can reach an object's own machinery
const OUT = "@out";
const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;
const same = (a: Spot | null, b: Spot | null) => !!a && !!b && a.room === b.room && a.place === b.place;
const label = (s: Spot) => `${s.room}/${s.place}`;

/** The world's rule for a step: the places the ways at `from` lead to, read from the walk files themselves. */
export function neighbours(walks: string, from: Spot, opts?: WalkOpts): Spot[] {
  const place = readWalk(walks, from.room, opts)?.places?.[from.place];
  if (!place) return [];
  return Object.values<string>(place.ways ?? {}).flatMap((to) => {
    if (to === OUT || to.startsWith(OUT + ":")) return [];
    const m = to.match(ELSEWHERE);
    const dest = m ? { room: m[1], place: m[2] } : { room: from.room, place: to };
    return readWalk(walks, dest.room, opts)?.places?.[dest.place] ? [dest] : [];
  });
}

export function readWalk(walks: string, room: string, opts?: WalkOpts): any {
  return readLayeredWalk(walks, room, opts);
}

export type Body = { room: string; place: string; since: string | null; last: string | null; rev: number; prev?: Spot | null;
  /** When this body's seat last stopped listening where it stood (settle), by the talk's own time for that leave. Kept apart
   *  from `last`, so a word or a second leave can be ordered against it whatever else has happened. */
  left?: string | null };
export type Call = { caller: string; recipient: string; at: Spot; rev: number; expires: string };
export type State = { authority: string; at: Record<string, Body>; calls: Record<string, Call>; closed: Record<string, true> };

/** Where the world's state is kept. The rules decide and a store only keeps. FileStore is the stand-in's and
 *  the keeper's: one JSON file, rewritten whole, and a lock directory between processes. The engine's store keeps rows in
 *  world.db: inside apply its lock is apply's own transaction; anywhere else it opens one, so a read-decide-write is whole or not
 *  at all (a write that failed partway left a body in the table with its call unwritten). */
export interface WorldStore {
  /** A path naming the store, for files kept beside it (marks, the cat) and for messages. */
  readonly file: string;
  read(): State;
  write(state: State): void;
  /** Hold the store against other writers for one read-decide-write; returns the release, which is told whether it finished
   *  (false: it threw, so a store that can undo should). */
  lock(): (finished?: boolean) => void;
}
export type Called = { ok: true; id: string; expires: string } | { ok: false; why: string };
export type Pending = { id: string; caller: string; expires: string };
export type Knocked = { ok: true; room: string; owners: string[] } | { ok: false; why: string };
export const CALL_MAX_MIN = 10;
/** A call the world has recorded: who called whom, and until when. Never where. */
export type CallMade = { caller: string; recipient: string; id: string; expires: string };
export type Look = { where: Where | null; company: Companion[]; nearby: { spot: Spot; awake: number }[]; calls: Pending[] };

/** The rules over one store. Every writer of where-you-are goes through this, whoever it trusts for the name. */
export class Rules {
  private homes: Record<string, Spot>;
  /** Those who come and go, and the one place each arrives (homes.json `arrive`). Whoever has a home is always
   *  somewhere, asleep there until they step: that is an agent who lives here, resting between its turns. Someone who comes and
   *  goes is a visitor, or a person of the household, who is in the house only while they are at it: the world holds no body for
   *  them until they come in, and none once they have been still past IDLE_MIN. So nobody is told of a visitor who hasn't
   *  arrived (eleven sleepers on the footbridge), and nobody finds a person asleep on the porch all night. */
  private guests: Record<string, Spot>;
  private watchers: ((s: Stepped) => void)[] = [];
  private afterWatchers: ((s: Stepped) => void)[] = [];
  private callWatchers: ((c: CallMade) => void)[] = [];
  /** mode: the store file's permissions. The stand-in is one shared file every seat writes, so it stays group-writable; the
   * real store is written by one account only, at 0600. */
  readonly store: WorldStore;
  private readonly walkOpts?: WalkOpts;
  get file(): string { return this.store.file; }
  constructor(store: string | WorldStore, readonly walks: string, readonly now: () => number = Date.now, homesFile?: string, mode = 0o660, householdRenames?: string | null) {
    this.store = typeof store === "string" ? new FileStore(store, mode) : store;
    this.walkOpts = householdRenames !== undefined ? { renames: householdRenames } : undefined;
    const path = homesFile ?? join(walks, "homes.json");
    const file = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    // A homes file is the household's: a room the base has renamed is read through the map, never rewritten, so a
    // file still saying den/window-seat is their home at library/window-seat (or they can't open their own door).
    const renames = houseRenames({ walks, household: householdRenames });
    const spots = (raw: Record<string, string>) => {
      const out: Record<string, Spot> = Object.create(null);
      for (const [name, at] of Object.entries(raw)) {
        const [room, place] = resolveId(String(at), renames).split("/");
        if (NAME.test(name) && readWalk(walks, room, this.walkOpts)?.places?.[place]) out[name] = { room, place };
      }
      return out;
    };
    this.homes = spots(file.homes ?? {});
    this.guests = spots(file.arrive ?? file.guests ?? {});
    for (const name of Object.keys(this.homes)) delete this.guests[name]; // living here wins: nobody is both
  }

  /** Does this one come and go (a visitor, or a person of the household), with no body here while away? Whether they are of the
   *  household is another matter, and the house file's. */
  comesAndGoes(actor: string): boolean { return Object.hasOwn(this.guests, actor); }
  /** The earlier name for the same question. */
  isGuest(actor: string): boolean { return this.comesAndGoes(actor); }

  private bodiesIn(state: State): [string, Body][] { return this.bodies(state); }

  /** Who the world knows: everyone with a home, and anyone with a step on record. */
  private bodies(state: State): [string, Body][] {
    const names = new Set([...Object.keys(this.homes), ...Object.keys(state.at)]);
    return [...names].sort().flatMap((n) => { const b = this.body(state, n); return b ? [[n, b] as [string, Body]] : []; });
  }

  private body(state: State, actor: string): Body | null {
    if (!NAME.test(actor)) return null;
    if (this.isGuest(actor)) { const b = Object.hasOwn(state.at, actor) ? state.at[actor] : null; return b && !this.asleep(b) ? b : null; }
    if (Object.hasOwn(state.at, actor)) return state.at[actor];
    const home = this.homes[actor];
    return home ? { ...home, since: null, last: null, rev: 0 } : null;
  }

  here(actor: string): Spot | null {
    return this.where(actor)?.at ?? null;
  }

  /** where, company, nearby and calls from ONE read of the store: a look can't straddle someone's move. */
  look(actor: string): Look {
    const state = this.read();
    return { where: this.whereIn(state, actor), company: this.companyIn(state, actor), nearby: this.nearbyIn(state, actor), calls: this.callsIn(state, actor) };
  }

  where(actor: string): Where | null { return this.whereIn(this.read(), actor); }
  private whereIn(state: State, actor: string): Where | null {
    const b = this.body(state, actor);
    return b ? { at: { room: b.room, place: b.place }, rev: b.rev ?? 0, from: b.prev ?? null } : null;
  }

  company(actor: string): Companion[] { return this.companyIn(this.read(), actor); }
  private companyIn(state: State, actor: string): Companion[] {
    const me = this.body(state, actor);
    if (!me) return [];
    return this.bodies(state).filter(([a, b]) => a !== actor && same(b, me)).map(([a, b]) => ({ name: a, asleep: this.asleep(b) }));
  }

  nearby(actor: string): { spot: Spot; awake: number }[] { return this.nearbyIn(this.read(), actor); }
  private nearbyIn(state: State, actor: string): { spot: Spot; awake: number }[] {
    const me = this.body(state, actor);
    if (!me) return [];
    const bodies = this.bodies(state);
    // Through a doorway you hear what you'd hear a step away, while neither room's door is closed; a closed door carries
    // nothing, not even that there's a place beyond it.
    return neighbours(this.walks, me).filter((spot) => spot.room === me.room || (!Object.hasOwn(state.closed, spot.room) && !Object.hasOwn(state.closed, me.room))).map((spot) => ({
      spot, awake: bodies.filter(([a, b]) => a !== actor && same(b, spot) && !this.asleep(b)).length,
    }));
  }

  awake(): string[] {
    return this.bodies(this.read()).filter(([, b]) => !this.asleep(b)).map(([a]) => a);
  }
  /** Where each of us is, and whether awake, for the one reader the house gives an overview (the human behind this repository: "it doesn't
   *  hurt to SEE where each sibling is. Just not what they're doing"). Names, places, asleep: no revision, no times. It's not on
   *  Walker, since a walker learns who's somewhere only by being there; the keeper decides who may ask (world-keeper.ts). */
  everyone(): { name: string; at: Spot; asleep: boolean }[] {
    return this.bodies(this.read()).map(([name, b]) => ({ name, at: { room: b.room, place: b.place }, asleep: this.asleep(b) }))
      .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  }

  notice(actor: string, from: Where): Moved {
    return this.change(actor, {}, (cur, rev) => {
      if (!cur) return `${actor} has no body to act with`;
      if (!from || !same(cur, from.at) || from.rev !== rev) return `you're at ${label(cur)} now, not where this was asked from`;
      return cur;
    }, true);
  }

  /**
   * Speaking is being awake (the human behind this repository: "And talking means awake, obviously"). Their page drew an agent asleep at
   * the trailhead while that agent talked in the workshop, and the world read the person themselves as asleep in the workshop while they
   * spoke there: only a step or a deliberate act where you stand counted, and a word said in a room is neither to the world.
   * The talk says this for whoever's word it has just taken. It moves nothing and leaves the revision alone, like notice, but
   * asks for no `from`: the talk never looked, and what it reports is that the speaker is here now, wherever here is. It
   * reads the record itself, so a person of the household who went still past IDLE_MIN (and so has no body to anyone else)
   * is awake again where they stood, having never left their page. No one is told: the word they said is the telling.
   */
  stir(actor: string, spokeAt?: string): Moved {
    return this.transact((state, now) => {
      const b = Object.hasOwn(state.at, actor) ? state.at[actor] : null;
      if (!b) return { ok: false, why: `${actor} has no body here to wake`, at: null };
      // The word's own time, when the talk gives it: the talk's two words to the world, "spoke" and "stopped listening", can
      // arrive in either order, and the later act is the one that stands. A word no newer than
      // the seat's last leave wakes nobody: the seat said goodnight and then left, and the goodnight's word came in last. A
      // body asleep by the idle time alone has no leave to be older than, and any word wakes it. Without a time, a word wakes
      // as it always has.
      const t = spokeAt !== undefined ? Date.parse(spokeAt) : NaN;
      if (Number.isFinite(t)) {
        const when = t > this.now() + AHEAD_MS ? this.now() : t;
        if (b.left != null && when <= Date.parse(b.left)) return { ok: true, at: { room: b.room, place: b.place } };   // older than the leave
        if (b.last !== null && when <= Date.parse(b.last)) return { ok: true, at: { room: b.room, place: b.place } };  // awake by a newer act already
        state.at[actor] = { ...b, since: b.since ?? now, last: new Date(when).toISOString() };
      } else {
        state.at[actor] = { ...b, since: b.since ?? now, last: now };
      }
      this.write(state);
      return { ok: true, at: { room: b.room, place: b.place } };
    });
  }

  /**
   * Stopping listening is going to sleep (the other side of stir). A seat that leaves the room its body stands in used
   * to leave a figure there awake and deaf until IDLE_MIN had passed (the human behind this repository: "You're in the kitchen.
   * But then when i speak IN the kitchen, you don't see it"), by a leave instead of a walk. The talk says this for the seat
   * that has just left, as that seat, with its own key: the body is asleep where it stands, from now. Like stir it moves
   * nothing, leaves the revision alone, asks for no `from` and tells no one. It is undone by anything that wakes a body: a
   * step, an act, or the seat's next word (stir). Someone already asleep stays as they were. A person of the household is
   * never settled: asleep, the world holds no body for them, and their page is theirs to close.
   */
  settle(actor: string, leftAt?: string): Moved {
    return this.transact((state, now) => {
      const b = Object.hasOwn(state.at, actor) ? state.at[actor] : null;
      if (!b) return { ok: false, why: `${actor} has no body here to settle`, at: null };
      if (this.isGuest(actor)) return { ok: false, why: `${actor} comes and goes: there is no body to leave asleep`, at: null };
      // When the seat left, as the talk has it. A step, an act or a word since then is newer than the leave, and stands: this
      // request was held somewhere and has arrived after the seat came back (a leave's word released
      // after a later DM had woken the body put it back to sleep with its voice in the room). A leave no newer than one
      // already kept changes nothing. A newer leave of a body already asleep is still kept (leave, a DM whose
      // wake is delayed, leave again; the second leave found the body asleep and kept nothing, so the DM's late wake stood).
      const t = leftAt !== undefined ? Date.parse(leftAt) : NaN;
      const when = !Number.isFinite(t) || t > this.now() + AHEAD_MS ? this.now() : t;
      if (b.left != null && when <= Date.parse(b.left)) return { ok: true, at: { room: b.room, place: b.place } };
      const awake = !this.asleep(b);
      if (awake && b.last !== null && Date.parse(b.last) > when) return { ok: false, why: `${actor} has been awake since that leave`, at: { room: b.room, place: b.place } };
      // Asleep from the leave: an awake body's last act is put back to just past the idle time before it.
      state.at[actor] = { ...b, left: new Date(when).toISOString(), ...(awake ? { last: new Date(Math.min(when, this.now()) - IDLE_MIN * 60_000 - 1).toISOString() } : {}) };
      this.write(state);
      return { ok: true, at: { room: b.room, place: b.place } };
    });
  }

  /**
   * A real call: the one way the world moves you other than a step. The caller names who, never where: the
   * call records the caller's own place and revision, and an expiry (at most CALL_MAX_MIN, so no call is a jump kept for later).
   * Answering moves the recipient there at once, once, and only while the caller is still there as they were when they called.
   * A call isn't a step on the way, so it leaves no wear (no onStep). Calling is an act: it keeps the caller awake.
   */
  call(caller: string, recipient: string, opts: { ttlMin?: number } = {}): Called {
    const ttl = opts.ttlMin ?? CALL_MAX_MIN;
    if (!Number.isFinite(ttl) || ttl <= 0 || ttl > CALL_MAX_MIN) return { ok: false, why: `a call lasts more than 0 and at most ${CALL_MAX_MIN} minutes` };
    return this.transact((state, now) => {
      const from = this.body(state, caller), to = this.body(state, recipient);
      if (!from) return { ok: false, why: `${caller} has no body to call from` };
      if (!to) return { ok: false, why: `there's nobody called ${recipient} to call` };
      if (caller === recipient) return { ok: false, why: "you can't call yourself" };
      if (from.room !== to.room && (from.room === "island" || to.room === "island")) {
        return { ok: false, why: "a voice doesn't carry two kilometres across open water — only the Verdemere crosses between the island and shore" };
      }
      for (const [id, c] of Object.entries(state.calls)) if (Date.parse(c.expires) <= Date.parse(now)) delete state.calls[id];
      const id = crypto.randomUUID().replaceAll("-", "");
      const expires = new Date(Date.parse(now) + ttl * 60_000).toISOString();
      state.calls[id] = { caller, recipient, at: { room: from.room, place: from.place }, rev: from.rev ?? 0, expires };
      state.at[caller] = { ...from, since: from.since ?? now, last: now, rev: from.rev ?? 0 };
      this.write(state);
      for (const fn of this.callWatchers) {
        try { fn({ caller, recipient, id, expires }); } catch (e) { console.error(`whereabouts: ${caller}'s call to ${recipient} stands, but telling of it failed: ${(e as Error).message}`); }
      }
      return { ok: true, id, expires };
    });
  }

  answer(recipient: string, id: string): Moved {
    return this.transact((state, now) => {
      const me = this.body(state, recipient);
      const cur = me ? { room: me.room, place: me.place } : null;
      const c = Object.hasOwn(state.calls, id) ? state.calls[id] : undefined;
      if (!me) return { ok: false, why: `${recipient} has no body to answer with`, at: null };
      if (!c || c.recipient !== recipient) return { ok: false, why: "there's no such call for you", at: cur };
      if (Date.parse(c.expires) <= Date.parse(now)) { delete state.calls[id]; this.write(state); return { ok: false, why: "that call has gone quiet; it expired", at: cur }; }
      const caller = this.body(state, c.caller);
      if (!caller || !same(caller, c.at) || (caller.rev ?? 0) !== c.rev) {
        delete state.calls[id]; this.write(state);
        return { ok: false, why: `${c.caller} isn't where they called from any more`, at: cur };
      }
      // A closed door holds against a call too, unless the call comes from inside by the room's own, or you're coming home.
      if (c.at.room !== me.room && (c.at.room === "island" || me.room === "island"))
        return { ok: false, why: "that call is across open water — only the Verdemere crosses between the island and shore", at: cur };
      if (c.at.room !== me.room && Object.hasOwn(state.closed, c.at.room) && !this.owns(recipient, c.at.room) && !this.owns(c.caller, c.at.room))
        return { ok: false, why: `${c.caller} is behind a closed door that isn't theirs to open; the call can't bring you through it`, at: cur };
      const awakeAt = (spot: Spot) => this.bodies(state).filter(([a, x]) => a !== recipient && same(x, spot) && !this.asleep(x)).map(([a]) => a);
      const moved: Stepped = { actor: recipient, from: cur!, to: { ...c.at }, quiet: true, at: now, left: awakeAt(cur!), joined: awakeAt(c.at), via: "call" };
      delete state.calls[id];
      state.at[recipient] = { ...c.at, since: now, last: now, rev: (me.rev ?? 0) + 1, prev: cur };
      this.write(state);
      this.tell(moved);
      return { ok: true, at: { ...c.at } };
    });
  }

  /**
   * Coming in by the front (the human behind this repository: "most of the time I should enter in via the front of the house").
   * Someone who reads asleep is put back at their home with no way walked, so no wear. It rings like arriving: whoever's awake at
   * home hears them come, and whoever's awake where they slept hears them go (afterStep, via "come-in"). Awake, nothing moves, so
   * a reload is harmless. Our bodies move only by steps and calls, so who may come in is the keeper's to say (world-keeper.ts).
   */
  comeIn(actor: string): Moved {
    return this.transact((state, now) => {
      const me = this.body(state, actor);
      if (this.isGuest(actor)) {
        // A guest arrives: from nowhere to the place guests arrive, awake. Still here and awake, nothing moves (a reload is harmless).
        if (me) return { ok: true, at: { room: me.room, place: me.place } };
        const to = this.guests[actor], rev = (Object.hasOwn(state.at, actor) ? state.at[actor].rev ?? 0 : 0) + 1;
        const moved: Stepped = { actor, from: { ...to }, to: { ...to }, quiet: true, at: now, left: [],
          joined: this.bodies(state).filter(([a, x]) => a !== actor && same(x, to) && !this.asleep(x)).map(([a]) => a), via: "come-in" };
        state.at[actor] = { ...to, since: now, last: now, rev };
        this.write(state);
        this.tell(moved);
        return { ok: true, at: { ...to } };
      }
      const home = this.homes[actor];
      if (!me || !home) return { ok: false, why: `${actor} has no home to come in to`, at: null };
      const cur = { room: me.room, place: me.place };
      if (!this.asleep(me)) return { ok: true, at: cur };
      const here = same(cur, home);
      const awakeAt = (spot: Spot) => this.bodies(state).filter(([a, x]) => a !== actor && same(x, spot) && !this.asleep(x)).map(([a]) => a);
      const moved: Stepped = { actor, from: cur, to: { ...home }, quiet: true, at: now, left: here ? [] : awakeAt(cur), joined: awakeAt(home), via: "come-in" };
      state.at[actor] = here ? { ...me, last: now } : { ...home, since: now, last: now, rev: (me.rev ?? 0) + 1, prev: cur };
      this.write(state);
      this.tell(moved);
      return { ok: true, at: { ...home } };
    });
  }

  calls(recipient: string): Pending[] { return this.callsIn(this.read(), recipient); }
  private callsIn(state: State, recipient: string): Pending[] {
    const now = this.now();
    return Object.entries(state.calls).filter(([, c]) => c.recipient === recipient && Date.parse(c.expires) > now)
      .map(([id, c]) => ({ id, caller: c.caller, expires: c.expires }));
  }

  /** Called once for every accepted step, inside the step's lock, BEFORE the world writes it: if one throws, the step doesn't
   * happen. For what must not be skipped (wear). Never for a refused step, and never for an answered call (no wear on a call). */
  onStep(fn: (s: Stepped) => void): void { this.watchers.push(fn); }
  /** Called once for every recorded call, after the world has written it, still inside the lock: for telling the one called
   * (reach), wherever the call was made from, the keeper included. It can't fail the call: a throw is reported, the call stands. */
  afterCall(fn: (c: CallMade) => void): void { this.callWatchers.push(fn); }

  /** Called once for every accepted move after the world has written it, still inside the lock: for telling others it's true
   * (reach's air). That's every step and every answered call (via says which). It can't fail the move: one that throws is
   * reported on stderr and the move stands. */
  afterStep(fn: (s: Stepped) => void): void { this.afterWatchers.push(fn); }

  step(actor: string, from: Where, to: Spot, opts: StepOpts = {}): Moved {
    return this.change(actor, opts, (cur, rev) => {
      if (!cur) return NAME.test(actor) ? `${actor} has no room in this house yet, so no body to walk` : `"${actor}" isn't a name a walker can have`;
      if (!from || !same(cur, from.at)) return `you're at ${label(cur)}, not ${from ? label(from.at) : "nowhere"}, so this step isn't yours to take from there`;
      if (from.rev !== rev) return `this step was asked from ${label(from.at)} as it was ${rev - from.rev} act(s) ago; you've moved since`;
      const dead = deadWaysFrom(this.walks, cur.room, cur.place, this.walkOpts).find((d) => d.target === label(to));
      if (dead) return dead.message;
      if (!readWalk(this.walks, to.room, this.walkOpts)?.places?.[to.place]) return `${label(to)} isn't in the walks any more`;
      if (!neighbours(this.walks, cur, this.walkOpts).some((n) => same(n, to))) return `${label(to)} isn't a way on from ${label(cur)}`;
      const wet = wetStep(this.walks, cur, to, this.walkOpts);   // nobody walks onto the world's water (dry-feet.ts)
      if (wet) return wet;
      if (to.room !== cur.room && this.isClosed(to.room) && !this.owns(actor, to.room)) return "the door's closed; you can knock";
      return to;
    });
  }

  /** Doors: a room is its owners' (whoever's home is in it); an owner closes or opens it from inside. */
  private owns(actor: string, room: string): boolean {
    return Object.hasOwn(this.homes, actor) && this.homes[actor].room === room;
  }
  /** Whether a room's door is closed, read from the world: for what moves by the world's doors without being a walker.
   *  A name the world doesn't know is open, never an error. */
  isClosed(room: string): boolean {
    return Object.hasOwn(this.read().closed, room);
  }
  close(actor: string, from: Where): Moved { return this.door(actor, from, true); }
  open(actor: string, from: Where): Moved { return this.door(actor, from, false); }
  knock(actor: string, from: Where): Knocked {
    const state = this.read();
    const b = this.body(state, actor);
    if (!b || !from || !same(b, from.at) || from.rev !== (b.rev ?? 0)) return { ok: false, why: "you're not where this was asked from" };
    const door = neighbours(this.walks, b).find((n) => n.room !== b.room && Object.hasOwn(state.closed, n.room));
    if (!door) return { ok: false, why: "there's no closed door here to knock at" };
    // You hear your door only when you're home: anywhere in the room, not only at the door.
    return { ok: true, room: door.room, owners: Object.keys(this.homes).filter((n) => this.homes[n].room === door.room && this.body(state, n)?.room === door.room) };
  }

  private door(actor: string, from: Where, shut: boolean): Moved {
    return this.transact((state, now) => {
      const b = this.body(state, actor);
      const cur = b ? { room: b.room, place: b.place } : null;
      if (!b || !cur) return { ok: false, why: `${actor} has no body`, at: null };
      if (!from || !same(cur, from.at) || from.rev !== (b.rev ?? 0)) return { ok: false, why: "you're not where this was asked from", at: cur };
      if (!this.owns(actor, cur.room)) return { ok: false, why: `this isn't your room; only its own can ${shut ? "close" : "open"} its door`, at: cur };
      if (shut) state.closed[cur.room] = true; else delete state.closed[cur.room];
      state.at[actor] = { ...b, since: b.since ?? now, last: now, rev: b.rev ?? 0 };
      this.write(state);
      return { ok: true, at: cur };
    });
  }

  private asleep(b: Body): boolean {
    return b.last === null || this.now() - Date.parse(b.last) > IDLE_MIN * 60_000;
  }

  /** Read, decide and write under one lock, so two walkers can't both act on the same old state. Only an accepted act writes. */
  private change(actor: string, opts: StepOpts, decide: (cur: Spot | null, rev: number) => Spot | string, stay = false): Moved {
    return this.locked(() => {
      const state = this.read();
      const b = this.body(state, actor);
      const cur = b ? { room: b.room, place: b.place } : null;
      const rev = b?.rev ?? 0;
      const next = decide(cur, rev);
      if (typeof next === "string") return { ok: false, why: next, at: cur };
      if (!next) return { ok: false, why: "nobody steps off the world", at: cur };
      const now = new Date(this.now()).toISOString();
      let stepped: Stepped | null = null;
      if (!stay) {
        // The watchers (wear) run before the world writes the step, inside the lock: if one can't record it, the step
        // doesn't happen, so nothing moves you without them, and a step is never reported failed after it moved you.
        const awakeAt = (spot: Spot) => this.bodiesIn(state).filter(([a, x]) => a !== actor && same(x, spot) && !this.asleep(x)).map(([a]) => a);
        stepped = { actor, from: cur!, to: next, quiet: !!opts.quiet, at: now, left: awakeAt(cur!), joined: awakeAt(next), via: "step" };
        try { for (const fn of this.watchers) fn(stepped); }
        catch (e) { return { ok: false, why: `the world couldn't record this step, so it didn't happen: ${(e as Error).message}`, at: cur }; }
      }
      if (stay) { state.at[actor] = { ...next, since: b!.since ?? now, last: now, rev, prev: b!.prev ?? null }; }
      else state.at[actor] = { ...next, since: now, last: now, rev: rev + 1, prev: cur };
      this.write(state);
      if (stepped) this.tell(stepped);
      return { ok: true, at: next };
    });
  }

  private tell(s: Stepped): void {
    for (const fn of this.afterWatchers) {
      try { fn(s); } catch (e) { console.error(`whereabouts: ${s.actor}'s ${s.via} stands, but telling of it failed: ${(e as Error).message}`); }
    }
  }

  /** Read, decide and write under the lock, for acts that aren't a walker's own move (calls). */
  private transact<T>(fn: (state: State, now: string) => T): T {
    return this.locked(() => fn(this.read(), new Date(this.now()).toISOString()));
  }

  /** One read-decide-write under the store's lock; the release is told whether it finished, so a store that can undo one that threw does. */
  private locked<T>(fn: () => T): T {
    const unlock = this.lock();
    let finished = false;
    try { const r = fn(); finished = true; return r; } finally { unlock(finished); }
  }

  private read(): State { return this.store.read(); }
  private write(state: State): void { this.store.write(state); }
  private lock(): (finished?: boolean) => void { return this.store.lock(); }
}

/** The world kept in one JSON file: the stand-in's (0660, every seat writes it) and the keeper's (0600). Rewritten whole through a
 *  temp file, with a lock directory between processes. */
export class FileStore implements WorldStore {
  constructor(readonly file: string, private mode = 0o660) {}

  write(state: State): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 1)}\n`, { mode: this.mode });
    chmodSync(tmp, this.mode); // the umask and the directory's ACL mask don't get a say in who can read the world
    renameSync(tmp, this.file);
  }

  read(): State {
    const at = Object.create(null), calls = Object.create(null), closed = Object.create(null);
    if (!existsSync(this.file)) return { authority: "whereabouts", at, calls, closed };
    const state = JSON.parse(readFileSync(this.file, "utf8"));
    for (const [n, b] of Object.entries(state.at ?? {})) if (NAME.test(n)) at[n] = b;
    for (const [id, c] of Object.entries<any>(state.calls ?? {})) if (/^[0-9a-f]{32}$/.test(id)) calls[id] = c;
    for (const room of Object.keys(state.closed ?? {})) if (/^[a-z0-9][a-z0-9-]*$/.test(room)) closed[room] = true;
    return { authority: state.authority ?? "whereabouts", at, calls, closed };
  }

  lock(): () => void {
    const lock = `${this.file}.lock`;
    mkdirSync(dirname(this.file), { recursive: true });
    for (let i = 0; i < 200; i++) {
      try { mkdirSync(lock); return () => rmSync(lock, { recursive: true, force: true }); }
      catch {
        try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true }); } catch {}
        Bun.sleepSync(20);
      }
    }
    throw new Error(`the whereabouts lock at ${lock} is held and not letting go`);
  }
}

/** A walker over the rules, with its name fixed. */
export class RuledWalker implements Walker {
  constructor(readonly name: string, readonly verified: boolean, private rules: Rules) {}
  here() { return this.rules.here(this.name); }
  where() { return this.rules.where(this.name); }
  company() { return this.rules.company(this.name); }
  nearby() { return this.rules.nearby(this.name); }
  step(from: Where, to: Spot, opts?: StepOpts) { return this.rules.step(this.name, from, to, opts); }
  notice(from: Where) { return this.rules.notice(this.name, from); }
  call(name: string, opts?: { ttlMin?: number }) { return this.rules.call(this.name, name, opts); }
  answer(id: string) { return this.rules.answer(this.name, id); }
  calls() { return this.rules.calls(this.name); }
  look() { return this.rules.look(this.name); }
  close(from: Where) { return this.rules.close(this.name, from); }
  open(from: Where) { return this.rules.open(this.name, from); }
  knock(from: Where) { return this.rules.knock(this.name, from); }
}

/** The stand-in: the rules over a file, and whatever name you type. For tests and for walking before the real store runs. */
export class StandInWhereabouts implements World {
  readonly rules: Rules;
  constructor(file: string, walks: string, now: () => number = Date.now, homesFile?: string) { this.rules = new Rules(file, walks, now, homesFile); }
  walker(name?: string): Walker {
    if (!name) throw new Error("the stand-in takes a name on your word; give one");
    return new RuledWalker(name, false, this.rules);
  }
  awake(): string[] { return this.rules.awake(); }
}
