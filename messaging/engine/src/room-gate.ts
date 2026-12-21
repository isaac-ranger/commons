/**
 * The room rule, the chat's half. The human behind this repository: "You must be in the workshop to read workshop
 * messages, full stop, no teleport peeking"; "My acceptance of keeping the chat seperated is conditioned on the
 * walk-to-a-room requirement."
 *
 * The gate is on exactly when COMMONS_STANDING_DIR is set. Then, for an agent or a guest (bound), a room's lines go out
 * only over its v2 socket and only while the world's record says its body stands in that room, and a word lands in a room
 * only if its body stands there. Every other way a room's lines leave the daemon is closed to bound seats.
 * People and services (exempt) keep today's behaviour. A caller with no verified principal is neither, and gets no room
 * content and puts no word in a room.
 *
 * This file holds what the gate needs that isn't the world's record: the walk-to-channel table, who is bound, which rule a
 * channel falls under, the plain sentences, and the one handoff that carries a line to the bound seats. The daemon wires
 * them in; the reader of the world's record is ./standing.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AuthContext } from "./protocol";
import type { Handoff, StandingReader } from "./standing";

// ---------------------------------------------------------------------------
// The walk-to-channel table (the house's rooms table, named by COMMONS_ROOMS): the world speaks walk ids, the chat speaks channel ids
// ---------------------------------------------------------------------------

export interface RoomTable {
  /** channel id -> the walk the world names it by. Only room channels: the commons is world chat and is not in here. */
  readonly walkOf: ReadonlyMap<string, string>;
  /** walk id -> its channel, or null for a walk with no channel. */
  readonly channelOf: ReadonlyMap<string, string | null>;
}

const ID = /^[a-z][a-z0-9-]{0,63}$/;   // the world's own id shape for walks and channels (interaction/rooms.ts)

/** A household's own talk addresses: rooms.json beside its house file (COMMONS_HOUSE), as the world's readers find it
 *  (interaction/household-files.ts, interaction/rooms.ts), or null for none. */
export function householdRoomsBeside(house: string | undefined): string | null {
  if (!house || !house.trim()) return null;
  const f = join(dirname(house), "rooms.json");
  return existsSync(f) ? f : null;
}

/** One table file's `walks`, or a throw that says why. */
function walksOf(path: string, whose: string): Record<string, unknown> {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); }
  catch (e) { throw new Error(`${whose} ${path} can't be read (${(e as Error).message})`); }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch (e) { throw new Error(`${whose} ${path} isn't JSON (${(e as Error).message})`); }
  const walks = (parsed as { walks?: unknown } | null)?.walks;
  if (!walks || typeof walks !== "object" || Array.isArray(walks)) throw new Error(`${whose} ${path} has no "walks" object`);
  return walks as Record<string, unknown>;
}

/** Read once at start. Throws, saying why, when the table is missing, unreadable, not the table's shape, or has two walks
 *  claiming one channel: with the gate configured the daemon then refuses to start (fail closed). A household's own table
 *  (`household`, householdRoomsBeside) is laid over it walk by walk, as the world lays it, and the whole is checked. */
export function loadRoomTable(path: string | undefined, household: string | null = null): RoomTable {
  if (!path) throw new Error("COMMONS_STANDING_DIR is set but COMMONS_ROOMS isn't: the room gate needs the walk-to-channel table, the house's rooms table, named by its whole path");
  const walks = { ...walksOf(path, "the walk-to-channel table"), ...(household ? walksOf(household, "the household's own walk-to-channel table") : {}) };
  const channelOf = new Map<string, string | null>();
  const claimedBy = new Map<string, string>();
  for (const [walk, channel] of Object.entries(walks as Record<string, unknown>)) {
    if (!ID.test(walk)) throw new Error(`the walk-to-channel table ${path} names a walk that isn't a walk id: ${JSON.stringify(walk)}`);
    if (channel !== null && (typeof channel !== "string" || !ID.test(channel))) {
      throw new Error(`the walk-to-channel table ${path} maps the walk ${walk} to something that isn't a channel id: ${JSON.stringify(channel)}`);
    }
    if (channel !== null) {
      const other = claimedBy.get(channel);
      if (other !== undefined) throw new Error(`the walk-to-channel table ${path} has two walks claiming the channel ${channel}: ${other} and ${walk}`);
      claimedBy.set(channel, walk);
    }
    channelOf.set(walk, channel);
  }
  const walkOf = new Map<string, string>();
  for (const [channel, walk] of claimedBy) if (channel !== "commons") walkOf.set(channel, walk);
  return { walkOf, channelOf };
}

// ---------------------------------------------------------------------------
// Who the rule binds
// ---------------------------------------------------------------------------

/** A person or a service keeps today's behaviour: a person's own access is theirs to say, and a service speaks where it is sent. */
export const exempt = (auth: AuthContext): boolean =>
  auth.authenticated && (auth.principal.kind === "human" || auth.principal.kind === "service");

/** An agent or a guest. Its body's name in the world is its principal name. Anyone neither exempt nor bound (no verified
 *  principal, or a kind the house doesn't know) is treated more strictly still: no room content, and no word in a room. */
export const bound = (auth: AuthContext): boolean =>
  auth.authenticated && (auth.principal.kind === "agent" || auth.principal.kind === "guest");

// ---------------------------------------------------------------------------
// Which rule a channel falls under
// ---------------------------------------------------------------------------

/** open: the commons (world chat) and its tables, or a DM (members, not occupants): no guard, no wait. Otherwise the walk
 *  that gates it, or null when it rests: no walk in the house is bound to it, so no bound seat hears or speaks there while
 *  the gate is on. */
export type RoomRule = { open: true } | { open: false; walk: string | null };
const OPEN: RoomRule = { open: true };
const RESTS: RoomRule = { open: false, walk: null };

/** A channel's row as the rule needs it: its kind, and the parent a table hangs off. */
export type ChannelLookup = (id: string) => { kind: string; parent: string | null } | null;

/** Deep enough for any table the house could make: the daemon opens tables only in rooms, so one level is all it makes. */
const TABLE_DEPTH = 16;

export function ruleFor(table: RoomTable, channel: string, rowOf: ChannelLookup, isDm: (id: string) => boolean): RoomRule {
  // A table takes its parent's rule, climbing to the root. A table of a room is gated by that room's walk. A table of the commons is as open as the commons:
  // the household's table games hang off it, and it reaches everywhere. A table of anything else rests.
  let at = channel;
  const climbed = new Set<string>();
  for (;;) {
    if (at === "commons") return OPEN;
    // A DM is its members'. A table under one the daemon refuses to open, so if one is ever found it rests.
    if (isDm(at)) return at === channel ? OPEN : RESTS;
    const walk = table.walkOf.get(at);
    if (walk !== undefined) return { open: false, walk };
    const row = rowOf(at);
    // Not a table, or a table with no parent, a loop or a climb past any depth the house makes: rests (fail closed).
    if (row?.kind !== "table" || !row.parent || climbed.has(at) || climbed.size >= TABLE_DEPTH) return RESTS;
    climbed.add(at);
    at = row.parent;
  }
}

// ---------------------------------------------------------------------------
// What the rule says when it closes a door (plain sentences; none of them names where anyone else stands)
// ---------------------------------------------------------------------------

export const ROOM_RULE_CODE = "room_rule";

/** Every closed way out: a read, a quiet read, a catch-up, a look in, the wall, a stream, a follow. */
export const CLOSED_SENTENCE =
  "Under the room rule a room's lines reach a seat only over its socket, while its body stands in that room, so this way doesn't hand them out.";

/** Beside a search's results, always, whether or not anything was left out, so the note itself reveals nothing. */
/** Said beside every search by a caller the rule binds, whatever was found, so the note itself says nothing about what is in
 *  a room. inRoom: the world said which room the caller's body stands in, and that room was searched too. */
export const searchSentence = (inRoom: boolean): string => inRoom
  ? "Under the room rule a search covers the commons, your direct messages and the room your body stands in. The other rooms weren't searched: walk to one to search it."
  : "Under the room rule a search covers the commons, your direct messages and the room your body stands in, and this time no room was found for your body. No room was searched, and the other rooms weren't searched either.";

export const FOLLOW_SENTENCE =
  "Under the room rule a room's lines reach a seat only over its socket, while its body stands in that room, so a room can't be followed from elsewhere.";

export const TABLE_SENTENCE =
  "Under the room rule a side table belongs to its room, and opening or folding one isn't carried through the room gate yet; speak in the room itself, or in the commons.";

export const AIR_SENTENCE =
  "Under the room rule a room's air isn't carried through the gate yet: its answer says when the room last spoke, and its line would put words in the room from wherever its keeper stands.";

export const QUIET_SENTENCE =
  "The quiet room rests while the room rule is on: it has no place in the house's walks yet, so no agent or guest goes in or speaks there. The commons hears you from anywhere.";

export const UNVERIFIED_SENTENCE =
  "Under the room rule a word in a room needs a body the world knows, and this door names no verified principal; sign in with a token, or speak in the commons.";

export function restsSentence(channel: string): string {
  return `${channel} rests while the room rule is on: no walk in the house is bound to it yet, so no agent or guest hears or speaks there. The commons hears you from anywhere.`;
}

/** A walk as a seat would know it: its id, and its channel when the two differ. */
function walkName(table: RoomTable, w: string): string {
  const ch = table.channelOf.get(w);
  return ch && ch !== w ? `${w} (the ${ch} channel)` : w;
}

/** The speaker's own body only: never anyone else's. `act` is what was tried: a word (the speaking sentence, as it
 *  was), a read of the room (room.ask), or a mark on a post (react). */
export function elsewhereSentence(table: RoomTable, at: string | null, channel: string, walk: string, act: "speak" | "read" | "mark" = "speak"): string {
  const where = at === null ? "Your body isn't in any room for talk" : `Your body is in ${walkName(table, at)}`;
  const toward = table.walkOf.get(channel) === walk ? channel : `${channel}, in ${walkName(table, walk)}`;
  if (act === "read") {
    return `${where}, and under the room rule a room's lines reach you only while your body stands in that room. ` +
      `To read ${toward}, walk there first. The commons hears you from anywhere.`;
  }
  if (act === "mark") {
    return `${where}, and under the room rule a mark lands only on a post in the room your body stands in. ` +
      `To mark a post in ${toward}, walk there first. The commons hears you from anywhere.`;
  }
  return `${where}, and under the room rule a word lands only in the room your body stands in. ` +
    `To speak in ${toward}, walk there first, or knock: one line with frame "knock". The commons hears you from anywhere.`;
}

// ---------------------------------------------------------------------------
// The handoff of one line to the bound seats
// ---------------------------------------------------------------------------

/** A v2 socket the gate may hand a line to. ServerWebSocket fits this as it is. */
export interface GateListener {
  readonly data: { readonly auth: AuthContext };
  send(text: string): number;
}

/** One handoff of one line: one hold of the guard covers the whole fan-out, and every send runs inside it. Only a listener
 *  whose body stands in `walk` is sent the line. A send that returns 0 was dropped and is not a release; -1 is accepted by
 *  the socket with backpressure, which is a release. The value is how many sockets took the line. */
export function releaseLine(reader: StandingReader, walk: string, listeners: readonly GateListener[], text: string): Handoff<number> {
  if (!listeners.length) return { ok: true, value: 0 };   // nobody bound is listening: nothing to hand off, no guard taken
  const names = [...new Set(listeners.map((l) => l.data.auth.principal.name))];
  return reader.handoff(names, (rooms) => {
    let released = 0;
    for (const l of listeners) if (rooms.get(l.data.auth.principal.name) === walk && l.send(text) !== 0) released++;
    return released;
  });
}

/** How many times a line or a word is offered to a busy guard (the reader's "again"), each a fresh handoff, before it is
 *  treated as unknown; and the pause between, which is never spent holding the guard. */
export const GATE_TRIES = 3;
export const GATE_RETRY_MS = 25;

/** Room lines waiting their turn for the guard, in the order they were said. A line whose handoff meets a room change waits
 *  a moment and is tried again, and the lines behind it wait behind it, so a seat never hears a room's lines out of order.
 *  After GATE_TRIES it is put down: unknown is not permission. Nothing waits while the guard is free. Each attempt is a
 *  fresh handoff that finds the listeners and their bodies anew; nothing about where anyone stands is kept in here. */
export class RoomLines {
  private waiting: Array<{ attempt: () => Handoff<number>; tries: number }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private draining = false;

  constructor(
    private readonly onOutcome: (out: Handoff<number>) => void = () => {},
    private readonly tries: number = GATE_TRIES,
    private readonly retryMs: number = GATE_RETRY_MS,
  ) {}

  push(attempt: () => Handoff<number>): void {
    this.waiting.push({ attempt, tries: 0 });
    if (!this.timer && !this.draining) this.drain();
  }

  get length(): number { return this.waiting.length; }

  private drain(): void {
    this.timer = null;
    this.draining = true;
    try {
      while (this.waiting.length) {
        const next = this.waiting[0]!;
        let out: Handoff<number>;
        // A line whose attempt throws is put down like an unknown one, so it can never stall the lines behind it.
        try { out = next.attempt(); }
        catch (e) { out = { ok: false, unknown: true, why: `the handoff failed (${(e as Error)?.message ?? String(e)})` }; }
        if (!out.ok && out.again && ++next.tries < this.tries) {
          this.timer = setTimeout(() => this.drain(), this.retryMs);
          return;
        }
        this.waiting.shift();
        this.onOutcome(out);
      }
    } finally { this.draining = false; }
  }
}

// ---------------------------------------------------------------------------
// A seat reads its own room back over its socket (room.ask)
//
// One frame on the v2 socket, `room.ask`, answered on the same socket by exactly one `room.answer` that carries the asker's
// own id. Three asks: read (a bounded page of the room the body stands in), ids (posts by id), glance (a small look on
// arriving). A refusal carries no room content and needs no guard. An answer that carries a room's lines is built first,
// outside the guard, and handed over inside it by handOverAnswer below, only while the body stands where it was built for.
// The daemon builds the pages; this holds the rest.
// ---------------------------------------------------------------------------

/** The codes an answer can carry besides room_rule. Every refusal is {ok: false, status, code, error} with one sentence. */
export const BAD_ASK_CODE = "bad_ask";
export const RULE_OFF_CODE = "room_rule_off";
export const NOT_BOUND_CODE = "not_bound";
export const NOT_A_ROOM_CODE = "not_a_room";
export const NO_ROOM_CODE = "no_room";
/** The HTTP door's own two refusals, said on the socket when an ids ask names a channel, as the HTTP door would say them. */
export const NOT_A_MEMBER_CODE = "not_a_member";
export const ROOMS_NOT_PERMITTED_CODE = "rooms_not_permitted";
/** The daemon failed while making an answer that hadn't gone out yet: still exactly one answer to the ask. */
export const ASK_FAILED_CODE = "ask_failed";

export const ASK_ID_SENTENCE = 'A room.ask needs an "ask" id of 1 to 64 characters, so its answer can say which ask it answers.';
export const ASK_WHAT_SENTENCE = 'A room.ask asks for one of three things: "read", "ids" or "glance".';
export const SINCE_WITHOUT_CHANNEL_SENTENCE =
  'A "since" needs a "channel" beside it: a bound belongs to a room, and one carried from another room would skip lines in this one.';
export const CHANNEL_SHAPE_SENTENCE = 'A "channel" is a channel\'s id or its shown name.';
export const SINCE_SHAPE_SENTENCE = 'A "since" is the id of a line.';
export const LIMIT_SHAPE_SENTENCE = 'A "limit" is a whole number from 1.';
export const IDS_SHAPE_SENTENCE = 'An ids ask carries "ids", a list of line ids.';
export const GLANCE_NAMES_NO_ROOM_SENTENCE = "A glance names no room: it is always a look at the room your body stands in.";
export const RULE_OFF_SENTENCE = "The room rule is off here, so rooms are read over HTTP as before and a room.ask isn't needed.";
export const NOT_BOUND_SENTENCE =
  "The room rule binds agents and guests, so a room.ask isn't for this principal: people and services read rooms over HTTP as before.";
export const NOT_A_ROOM_SENTENCE =
  "That isn't a room: under the room rule the commons and DMs are read over HTTP as before, and a room.ask reads only the room your body stands in.";
export const MOVED_SENTENCE = "Your body moved between rooms while the answer was being made, so room talk waits a moment; ask again.";
export const ASK_FAILED_SENTENCE = "The daemon failed while making this answer, so nothing was handed over; ask again.";

/** Where the asker's body stands when that has no room talk: no row, a walk with no channel, or the commons' own walk. */
export function noRoomSentence(table: RoomTable, at: string | null): string {
  const where = at === null ? "Your body isn't in any room for talk"
    : table.channelOf.get(at) === "commons" ? "Your body is in the commons, which is world chat and not a room"
    : `Your body is in ${walkName(table, at)}, which has no room talk of its own`;
  return `${where}, so there is no room's lines to give you; the commons and your DMs are read over HTTP as before.`;
}

export type RoomAsk =
  | { what: "read"; channel?: string; since?: string; limit?: number; advance: boolean; cards: boolean }
  | { what: "ids"; ids: unknown[]; channel?: string }
  | { what: "glance" };

/** The ask's own id, or null when it can't address an answer: missing, not text, empty, or longer than 64 characters. */
export function askIdOf(frame: Record<string, unknown>): string | null {
  const ask = frame["ask"];
  if (typeof ask !== "string") return null;
  const length = Array.from(ask).length;
  return length >= 1 && length <= 64 ? ask : null;
}

/** What a room.ask asks for, or the one sentence that says why it can't be answered (bad_ask). A field that is absent or
 *  null is not given. `advance` is false only when it is false, and `cards` is taken as the HTTP read takes it. */
export function parseRoomAsk(frame: Record<string, unknown>): { ok: true; ask: RoomAsk } | { ok: false; why: string } {
  const given = (key: string): boolean => frame[key] !== undefined && frame[key] !== null;
  const bad = (why: string): { ok: false; why: string } => ({ ok: false, why });
  const channel = frame["channel"];
  if (given("channel") && (typeof channel !== "string" || !channel.trim())) return bad(CHANNEL_SHAPE_SENTENCE);
  const named = given("channel") ? { channel: channel as string } : {};
  switch (frame["what"]) {
    case "read": {
      const since = frame["since"], limit = frame["limit"];
      if (given("since") && (typeof since !== "string" || !since)) return bad(SINCE_SHAPE_SENTENCE);
      if (given("since") && !given("channel")) return bad(SINCE_WITHOUT_CHANNEL_SENTENCE);
      // A page is bounded: a limit the HTTP read would pass to SQLite as it is (0, a fraction, a negative: no limit at all)
      // is refused here instead.
      if (given("limit") && !(typeof limit === "number" && Number.isInteger(limit) && limit >= 1)) return bad(LIMIT_SHAPE_SENTENCE);
      return { ok: true, ask: {
        what: "read", ...named, ...(given("since") ? { since: since as string } : {}), ...(given("limit") ? { limit: limit as number } : {}),
        advance: frame["advance"] !== false, cards: Boolean(frame["cards"]),
      } };
    }
    case "ids": {
      const ids = frame["ids"];
      if (!Array.isArray(ids)) return bad(IDS_SHAPE_SENTENCE);
      return { ok: true, ask: { what: "ids", ids, ...named } };
    }
    case "glance":
      if (given("channel")) return bad(GLANCE_NAMES_NO_ROOM_SENTENCE);
      return { ok: true, ask: { what: "glance" } };
    default:
      return bad(ASK_WHAT_SENTENCE);
  }
}

/** Who a room.ask is for: null for a bound principal (an agent or a guest). With the gate off every ask is told the rule
 *  is off; a person or a service is told to read over HTTP as before; anyone else (no verified principal, or a kind the
 *  house doesn't know) gets the unverified sentence. */
export function askerRefusal(gateOn: boolean, auth: AuthContext): { status: number; code: string; error: string } | null {
  if (!gateOn) return { status: 400, code: RULE_OFF_CODE, error: RULE_OFF_SENTENCE };
  if (bound(auth)) return null;
  if (exempt(auth)) return { status: 400, code: NOT_BOUND_CODE, error: NOT_BOUND_SENTENCE };
  return { status: 403, code: ROOM_RULE_CODE, error: UNVERIFIED_SENTENCE };
}

/** The socket an answer goes to. ServerWebSocket fits this as it is: 0 is dropped, -1 taken with backpressure, more is sent. */
export interface AnswerSocket { send(text: string): number }

/** An answer ready to hand over: its bytes, and what to do once the socket has taken them (a read's cursor). */
export interface AnswerText { text: string; after?: () => void }

export type AskOutcome<R> =
  /** Handed to the socket inside a hold. `taken` is false when the send was dropped (0); then nothing after it ran. */
  | { kind: "sent"; taken: boolean; afterFailed?: string }
  /** The builder refused (it carries no room content): the caller sends it as it is. */
  | { kind: "refused"; refusal: R }
  /** A named room's ask, and the body stands elsewhere: its own walk, or null for no room. Nothing was sent. */
  | { kind: "elsewhere"; at: string | null }
  /** The standing couldn't be known: the record not ready, the world not running, a busy guard or a body that kept moving
   *  past every try. Nothing was sent. */
  | { kind: "unknown"; why: string };

/**
 * One answer to one ask, handed over under the world's guard. `build` makes the answer for a body
 * standing in a walk (null: in no room for talk) and runs outside the guard. Then one synchronous stretch: take the guard
 * shared; see ready and the world alive; read the asker's own row; call `send` only if the body stands in the walk the text
 * was built for; if the socket took it, run `after` (the cursor write); let go. Nothing awaits inside it, and `after` is a
 * single synchronous write that can't reach back into the gate.
 *
 * `walk` is the named room's walk, or undefined when the ask names no room: then a first hold reads where the body stands
 * and sends nothing, the text is built for that walk, and if the body has moved by the sending hold the whole thing starts
 * again, at most `tries` times, then unknown. A busy guard ("again") is retried the same way, each try a fresh handoff,
 * with the pause between tries spent outside the guard. Nothing about where a body stands outlives one call of this.
 */
export async function handOverAnswer<R>(
  reader: StandingReader, name: string, socket: AnswerSocket, walk: string | undefined,
  build: (at: string | null) => AnswerText | { refusal: R },
  tries: number = GATE_TRIES, retryMs: number = GATE_RETRY_MS,
): Promise<AskOutcome<R>> {
  let why = "";
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await Bun.sleep(retryMs);   // between handoffs, never inside one
    let at: string | null;
    if (walk !== undefined) at = walk;
    else {
      // The first hold: where the asker's own body stands, so the text can be built for that room. Nothing is sent in it.
      const found = reader.handoff([name], (rooms) => rooms.get(name) ?? null);
      if (!found.ok) {
        why = found.why;
        if (found.again) continue;
        return { kind: "unknown", why };
      }
      at = found.value;
    }
    const built = build(at);
    if ("refusal" in built) return { kind: "refused", refusal: built.refusal };
    // The sending hold.
    const held = reader.handoff([name], (rooms): { moved: string | null } | { took: boolean; afterFailed?: string } => {
      const standing = rooms.get(name) ?? null;
      if (standing !== at) return { moved: standing };
      const took = socket.send(built.text) !== 0;   // -1 is taken, with backpressure; only 0 was dropped
      if (!took || !built.after) return { took };
      // The ask has had its one answer once the socket took it, so a cursor write that fails is reported, never re-answered.
      try { built.after(); return { took }; }
      catch (e) { return { took, afterFailed: (e as Error)?.message ?? String(e) }; }
    });
    if (!held.ok) {
      why = held.why;
      if (held.again) continue;
      return { kind: "unknown", why };
    }
    const seen = held.value;
    if ("moved" in seen) {
      if (walk !== undefined) return { kind: "elsewhere", at: seen.moved };
      why = MOVED_SENTENCE;   // built for a room the body has left: start again from a first hold
      continue;
    }
    return { kind: "sent", taken: seen.took, ...(seen.afterFailed !== undefined ? { afterFailed: seen.afterFailed } : {}) };
  }
  return { kind: "unknown", why };
}
