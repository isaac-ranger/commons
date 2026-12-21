/**
 * The door's words (docs/door-words.md): what a room says as you come in, from words its keepers wrote ahead of time.
 *
 * - A glance: one line, dealt when you arrive in a room, from the room's own record (thing zero) and the things in view that
 *   have one, in turn, per walker. A look in the same room shows the same card again and spends nothing (the page looks
 *   every 15 s). A glance that is a list deals its own lines in turn.
 * - Says: for the room and then each thing in view, the keeper's words for the state the house holds now, chosen, never
 *   composed. No held state, no line, unless the keeper wrote `unread` (words for not knowing). The room's line and at most
 *   two things speak at the door (the lead's cap, 05:4x); a closer look still gives any thing its own.
 *
 * Pure: the caller passes what the house holds (`held`) and the walker's last deal (`last`), and keeps the `deal` it gets
 * back with the walker.
 */
import { seasonOf, type Step } from "./season.ts";
import { sunOverYard } from "./sun.ts";

export type DayPart = "dawn" | "day" | "dusk" | "night";
type Words = string | string[];
export type Rec = { id: string; glance?: Words; says?: Record<string, unknown>; lives_as?: string };
export type Records = { rooms: Record<string, Rec>; things: Rec[] };
/** What the house holds now. `states` is keyed by a thing's record id (or its lives_as), and holds the writer's key itself. */
export type Held = { daypart?: DayPart; season?: Step | string; states?: Record<string, string> };
/** The walker's deal, kept with the walker between looks: the room last dealt for and its card; per room, the sources that
 *  have had their turn; per list, the next line. */
export type Deal = { room: string | null; card: { id: string; words: string } | null; turns: Record<string, string[]>; lines: Record<string, number> };
export type NowLine = { id: string; state: string; words: string };
export type DoorWordsOut = { glance: { id: string; words: string } | null; now: NowLine[]; deal: Deal };

/** Things that speak at the door after the room's own line. */
export const DOOR_THINGS = 2;

/** The sun's part of the day at the house: sun.ts's phases, its twilight told apart by the sun's bearing, as lightWords does it
 *  (east of south, coming up: dawn). */
export function dayPartAt(utcMs: number): DayPart {
  const sun = sunOverYard(utcMs);
  if (sun.phase !== "dusk") return sun.phase;
  return sun.azimuth_deg < 180 ? "dawn" : "dusk";
}

/** What the house's own clocks hold at a moment: the part of the day and the season. */
export function heldAt(utcMs: number, states: Record<string, string> = {}): Held {
  return { daypart: dayPartAt(utcMs), season: seasonOf(utcMs).step, states };
}

/** The house's name for a season, and the names its writers may have used for it (the glade wrote "autumn"). The reading maps to
 *  the writer's key, never the reverse. */
const SEASON_KEYS: Record<string, string[]> = { spring: ["spring"], summer: ["summer"], fall: ["fall", "autumn"], "late-fall": ["late-fall", "fall", "autumn"], winter: ["winter"] };

const isWords = (v: unknown): v is Words => typeof v === "string" || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string"));

/** The writer's key for what the house holds, for one record's says, or null. A living thing's own state outranks the clocks. */
function heldKey(rec: Rec, says: Record<string, unknown>, held: Held): string | null {
  const has = (k: string | undefined) => !!k && isWords(says[k]);
  const own = held.states?.[rec.id] ?? (rec.lives_as ? held.states?.[rec.lives_as] : undefined);
  if (has(own)) return own!;
  if (has(held.daypart)) return held.daypart!;
  for (const k of held.season ? SEASON_KEYS[held.season] ?? [held.season] : []) if (has(k)) return k;
  return has("unread") ? "unread" : null;
}

export function doorWords(o: { room: string; inView: string[]; records: Records; held: Held; last: Deal | null; cap?: number }): DoorWordsOut {
  const { room, records, held } = o;
  const byId = new Map(records.things.map((t) => [t.id, t]));
  const roomRec = records.rooms?.[room] ?? null;
  const inView = o.inView.map((short) => byId.get(short.includes("/") ? short : `${room}/${short}`)).filter((t): t is Rec => !!t);
  const sources = [roomRec, ...inView].filter((r): r is Rec => !!r);
  const deal: Deal = { room: o.last?.room ?? null, card: o.last?.card ?? null, turns: { ...(o.last?.turns ?? {}) }, lines: { ...(o.last?.lines ?? {}) } };
  const arriving = deal.room !== room;
  /** A list's line: `lines` keeps the index last shown; an arrival moves it on, a look shows it again (a re-look
   *  must not flip a says line under the reader's eyes). A single string is always itself. */
  const lineOf = (key: string, w: Words): string => {
    if (typeof w === "string") return w;
    const shown = deal.lines[key];
    const i = arriving ? (shown === undefined ? 0 : shown + 1) : (shown ?? 0);
    if (arriving) deal.lines[key] = i;
    return w[i % w.length]!;
  };

  // The glance: dealt on arrival only; a look in the same room shows the card it already has.
  if (arriving) {
    const deck = sources.filter((r) => isWords(r.glance));
    // Turns are kept for the whole room, whichever doorway dealt them; when every glance in view from here has
    // had its turn, only those come round, and another doorway's turns are kept.
    let had = deal.turns[room] ?? [];
    let next = deck.find((r) => !had.includes(r.id));
    if (!next && deck.length) { had = had.filter((id) => !deck.some((r) => r.id === id)); next = deck[0]; }
    deal.card = next ? { id: next.id, words: lineOf(`glance:${next.id}`, next.glance as Words) } : null;
    if (next) deal.turns[room] = [...had, next.id];
    deal.room = room;
  }
  // The card is kept for the room, and shown only where what it is about can be seen: a room of several places kept the first
  // place's card for every other, and a walker up the river was told of the tributary's road bridge at the crossing, past the
  // last gauge. A step still deals nothing new; walking back to where
  // the thing is in view shows the same card again.
  const card = deal.card && sources.some((r) => r.id === deal.card!.id) ? deal.card : null;

  // Says: the room's line, then things in view order, each only for a held state, at most `cap` things.
  const now: NowLine[] = [];
  let things = 0;
  for (const r of sources) {
    const isRoom = r === roomRec;
    if (!isRoom && things >= (o.cap ?? DOOR_THINGS)) break;
    const says = r.says;
    if (!says || typeof says !== "object") continue;
    const key = heldKey(r, says, held);
    if (!key) continue;
    now.push({ id: r.id, state: key, words: lineOf(`says:${r.id}:${key}`, says[key] as Words) });
    if (!isRoom) things += 1;
  }
  return { glance: card, now, deal };
}
