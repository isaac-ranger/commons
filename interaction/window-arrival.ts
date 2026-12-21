/**
 * The person's arrival on their page. The same arrival as ours, by
 * the same rule, for someone who walks continuously and has ears. The window puts this beside `text` in its step and look replies.
 *
 * - Passing: the window takes a step whenever the place nearest them changes, and on a step they're still walking. So a step gives the
 *   place's name, for the page to show like a sign as they go in, and `news`: only what's worth answering, by carry's own rule
 *   (`newsSince`: someone awake here who wasn't, a voice newly near, a caller not yet seen, a sense that couldn't be read). News
 *   is said while they walk and never stops their body; they're the one walking.
 * - Stopped: a look (they've stood still, and the page asked) or their first look gives `text`, the whole place in the words a
 *   sibling's door prints (`say`), so their words and ours can't drift apart.
 * - A voice: someone awake one way on, through an open doorway, as `nearby` reports it. For the page it's a murmur placed at
 *   that place, one voice or more, sounding while they're near; its news is said once. Never a name, never words: there's no
 *   name in it to give.
 * - A call: who's calling, once per caller, with the call ids answering takes.
 * - Marks: on the ground as they walk by, in passing too (a person sees a stone without stopping): stones as a
 *   count with no names, notes' words made safe the way our door makes them. Never news: a mark doesn't stop us either.
 * - `context` is what their page hands back on the next step, the same plain thing carry keeps between looks (`stopContext`).
 *
 * A world that couldn't answer is passed on as that, never as an empty place. What anyone's doing reaches them only through the
 * place they're standing in (its live lines, in `text`), never from across the house.
 */
import { CALLING_UNREAD, HEARING_UNREAD, newsSince, quoted, say, stopContext, voiceWords, type Arrival, type News, type NotThere, type StopContext } from "./arrival.ts";
import type { Companion, Spot } from "./whereabouts.ts";
import { nearData, type Near } from "./room-distances.ts";

export type PageVoice = { toward: string; at: Spot; many: boolean };
export type PageCall = { caller: string; ids: string[] };
export type PageMarks = { stones: number; notes: { words: string; by?: string }[] };
export type PageArrival = {
  ok: true;
  name: string;
  /** A step they walked through (true), or where they're stopped or first looked (false). */
  passing: boolean;
  /** The whole place, as our door prints it, when they're stopped; null while they're passing. */
  text: string | null;
  news: string[];
  voices: PageVoice[];
  calls: PageCall[];
  here: Companion[];
  /** What's on the ground where they are, for the page to draw as they walk by: never news, never a stop. */
  marks: PageMarks;
  /** What's near, as data (room-distances' nearData): the same list an agent reads as Far Eye lines, for the page to draw in its
   *  own words, so it never reads them back out of `text`. Absent when nothing is in view. */
  near?: Near;
  /** What the place and the things in it are doing now, as the arrival's own lines (the light, what's happening; then each
   *  living thing here in its own words: the fire's "A steady fire", the board's ink). They arrive with the place, unasked
   *  (docs/things.md: "What a thing is doing arrives"), as data, so a page never cuts them back out of `text`. */
  /** The place's own words without its name (`name` is the place's one name; `text` begins with both). */
  words?: string;
  live?: string[];
  kinds?: string[];
  context: StopContext;
};

/** What their page shows for an arrival. `prev` is the `context` their page last got back (anything else reads as none: strict). */
export function forPage(a: Arrival | NotThere, prev: unknown, opts: { wornWord?: (worn: number) => string } = {}): PageArrival | NotThere {
  if (a.ok === false) return a.unknown ? { ok: false, unknown: true, why: a.why } : { ok: false, why: a.why };
  const passing = a.moved === "stepped";
  const callers = [...new Set(a.calls.map((c) => c.caller))];
  return {
    ok: true,
    name: a.name,
    passing,
    text: passing ? null : say(a, { wornWord: opts.wornWord }),
    // a name in the news is the one the house uses for them (the world's displayName), never a raw id
    news: newsSince(prev as StopContext | null, a).map((n) => words(n, (id) => a.here.find((c) => c.name === id)?.displayName ?? id)),
    voices: a.heard.map((v) => ({ toward: v.toward, at: v.at, many: v.what !== "a voice" })),
    calls: callers.map((caller) => ({ caller, ids: a.calls.filter((c) => c.caller === caller).map((c) => c.id) })),
    // trail is the engine's (trails.ts): how that body crossed this room to where you stand, so the page can walk it in. Absent from a world that keeps none.
    here: a.here.map((c) => ({ name: c.name, ...(c.displayName ? { displayName: c.displayName } : {}), asleep: c.asleep, ...(Array.isArray(c.trail) ? { trail: c.trail } : {}), ...(c.avatar ? { avatar: c.avatar } : {}) })),
    marks: marksOf(a.marks),
    ...(a.distances && a.in_view.length ? { near: nearData(a.distances, (id) => a.in_view.find((t) => t.id === id)?.label ?? id, a.in_view.map((t) => t.id)) } : {}),
    ...(passing ? {} : { words: a.words, live: a.live, kinds: a.kinds ?? [] }),   // a place you only pass through is a sign, and nothing else
    context: stopContext(a),
  };
}

function words(n: News, named: (id: string) => string = (id) => id): string {
  if (n.kind === "here") { const ns = n.names.map(named); return ns.length === 1 ? `${ns[0]} is here.` : `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)} are here.`; }
  if (n.kind === "voice") return voiceWords(n.voice);
  if (n.kind === "called") return `${n.caller} is calling you.`;
  return n.sense === "hearing" ? HEARING_UNREAD : CALLING_UNREAD;
}

/** Stones as a count and notes as words, by the same reading `say` makes of them (anything else on the ground is passed over). */
function marksOf(marks: unknown[]): PageMarks {
  const ms = marks as any[];
  return {
    stones: ms.filter((m) => m?.kind === "stone").length,
    notes: ms.filter((m) => m?.kind === "note").map((m) => (m.by ? { words: quoted(m.words), by: quoted(m.by) } : { words: quoted(m.words) })),
  };
}
