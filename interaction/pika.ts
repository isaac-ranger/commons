/**
 * The pika in the trailhead's cairn: a small round animal that lives in rock piles, cuts grass by day, dries it in a stack under
 * the stones, and eats it through the winter instead of sleeping. These are its rules; engine/src/world/kinds/pika.ts seats it.
 *
 *  - It hears you come in, squeaks once, and is gone. Keep still in the clearing for a while and it forgets about you and comes out.
 *  - It never comes out while the cat is at the trailhead, or in the dark.
 *  - Nobody calls it, feeds it, pets it or moves it, and it never posts. There is nothing to press.
 *  - The hay is real in the only way hay here can be: every stem on the stack is a trip it made, and it goes down on winter nights.
 *  - It keeps the names of who's in the clearing now, so it can tell somebody new from somebody it's used to, and drops a name at its
 *    next step after they've gone. Falling asleep on the step stone isn't going: that's the best way to see it. It never says a name.
 *
 * Time is lazy, as Cinder's is: one next_at, and a step works through whatever came due. The dice are in the state.
 */
import { homePlace } from "./sun.ts";

export type Doing = "in" | "out" | "carrying" | "sitting";
export type Phase = "day" | "dusk" | "night";
export interface PikaState {
  doing: Doing;
  load: string | null;       // what's in its mouth, while carrying
  newest: string | null;     // the last thing put on the stack
  hay: number;               // mouthfuls on the stack
  cat: boolean;              // whether the cat was there, the last it knew
  company: string[];         // who it knows is in the clearing, as of its last step or somebody's look
  startled_at: number | null;
  wary_until: number;        // it stays in till then
  ate_on: string | null;     // the night it last ate, by the date that night began
  next_at: number;
  seed: number;
}
/** What it can know: who's awake in the clearing, whether somebody it knew of is still there (awake or not), the cat, and the light. */
export interface PikaWorld { here(): string[]; still(who: string): boolean; cat(): boolean; phase(at: number): Phase }

export const MIN = 60_000;
export const STARTLED_MS = 90_000;                    // how long the squeak is what you'd have just heard
const WARY: [number, number] = [6 * MIN, 12 * MIN];   // how long you keep still for
const START_HAY = 300;                                // about what's left at Christmas of a stack that was full on the first of November
const EMPTY_HANDED = 0.55;                            // of its winter trips, how many find nothing: it eats a little more by night than it brings, and lasts till spring
const MOST_HAY = 600;
/** In its mouth, and once it's on the stack. */
const LOADS: [string, string][] = [["a mouthful of dry grass", "grass"], ["a mouthful of dry grass", "grass"],
  ["a stalk of grass longer than it is", "a long stalk of grass gone to seed"], ["a sprig of rosemary", "a sprig of rosemary, still green"],
  ["a curl of grey lichen", "a curl of grey lichen"], ["a lupine gone to seed", "a lupine gone to seed"],
  ["a stem of yarrow", "a stem of yarrow"], ["a whole thistle, held very carefully,", "a thistle, set down with some care"]];

export const fresh = (now: number, seed = 0x91ca): PikaState => ({ doing: "in", load: null, newest: null, hay: START_HAY, cat: false, company: [],
  startled_at: null, wary_until: 0, ate_on: null, next_at: now, seed });

/** A row's data as a state, or null if it isn't one. */
export function fittingPika(d: unknown): PikaState | null {
  const s = d as PikaState;
  const num = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  return s && ["in", "out", "carrying", "sitting"].includes(s.doing) && num(s.hay) && num(s.next_at) && num(s.seed) && num(s.wary_until)
    && Array.isArray(s.company) ? structuredClone(s) : null;
}

/** mulberry32, stepped in the state, so the same state is the same pika. */
function roll(s: PikaState): number {
  s.seed = (s.seed + 0x6d2b79f5) >>> 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (s: PikaState, a: number, b: number) => a + roll(s) * (b - a);
/** The yard's own time by its longitude, whatever zone this runs in. A night is named by the day it began, so the small hours are the evening before's. */
const yard = (at: number) => at + (homePlace().lon / 15) * 60 * MIN;
const nightOf = (at: number) => new Date(yard(at) - 12 * 60 * MIN).toISOString().slice(0, 10);
const winter = (at: number) => [10, 11, 0, 1, 2].includes(new Date(yard(at)).getUTCMonth());

/** Somebody it isn't used to is in the clearing, or the cat's just come: in it goes. Somebody who's gone is forgotten. */
export function notice(s: PikaState, w: PikaWorld, now: number, looking?: string): void {
  const here = [...w.here(), ...(looking ? [looking] : [])];
  const isNew = here.some((n) => !s.company.includes(n));
  s.company = [...new Set([...s.company.filter((n) => w.still(n)), ...here])].sort();
  const cat = w.cat(), catCame = cat && !s.cat;
  s.cat = cat;
  if (!isNew && !catCame) return;
  if (s.doing !== "in") s.startled_at = now;           // it was out, so there's a squeak to hear
  s.doing = "in"; s.load = null;                       // whatever it had, it dropped
  s.wary_until = now + between(s, ...WARY);
  s.next_at = s.wary_until;
}

function once(s: PikaState, w: PikaWorld, at: number): void {
  const dark = w.phase(at) === "night";
  if (dark || w.cat()) {
    s.doing = "in"; s.load = null;
    if (dark && winter(at) && s.ate_on !== nightOf(at)) { s.hay = Math.max(0, s.hay - Math.round(between(s, 24, 36))); s.ate_on = nightOf(at); }
    s.next_at = at + between(s, 10 * MIN, 30 * MIN);
    return;
  }
  if (at < s.wary_until) { s.doing = "in"; s.load = null; s.next_at = s.wary_until; return; }
  const go = (doing: Doing, a: number, b: number) => { s.doing = doing; s.next_at = at + between(s, a * MIN, b * MIN); };
  if (s.doing === "carrying") {                        // home with it
    s.hay = Math.min(MOST_HAY, s.hay + 1); s.newest = LOADS.find(([carried]) => carried === s.load)?.[1] ?? null; s.load = null;
    return go("in", 2, 6);
  }
  if (s.doing === "out" && winter(at) && roll(s) < EMPTY_HANDED) return go("in", 2, 6);
  if (s.doing === "out") { s.load = LOADS[Math.floor(roll(s) * LOADS.length)]![0]; return go("carrying", 1, 2); }
  if (s.doing === "in" && roll(s) < 0.3) return go("sitting", 2, 6);
  return go("out", 3, 8);
}

/** Work through whatever came due. Who's here is as of now, whatever hour is being caught up on. */
export function advance(s: PikaState, w: PikaWorld, now: number): void {
  notice(s, w, now);
  for (let n = 0; s.next_at <= now && n < 2_000; n++) once(s, w, s.next_at);
  if (s.next_at <= now) s.next_at = now + MIN;         // away longer than it can catch up on: it's simply in the present
  if (s.startled_at !== null && now - s.startled_at >= STARTLED_MS) s.startled_at = null;
}
/** When the loop should come back: its own next step, or sooner while somebody's here, only to see whether they still are (so a name is
 *  never kept long after they've gone). Looking up isn't a step, or company would make it work twice as fast. */
export const LOOK_UP_MS = 3 * MIN;
export const wake = (s: PikaState, now: number) => (s.company.length ? Math.min(s.next_at, now + LOOK_UP_MS) : s.next_at);

/** One of the ways to say it: the dice as they stand, so it holds while it's at one thing and changes when it's at the next. */
const pick = (s: PikaState, ways: string[]) => ways[s.seed % ways.length]!;

function stack(s: PikaState): string | null {
  if (s.hay <= 0) return null;
  const size = s.hay < 10 ? "A few stems of dry grass stick out from under the cairn's bottom stone."
    : s.hay < 40 ? "There's a tuft of drying grass under the cairn's bottom stone, too neat to have blown there."
    : s.hay < 120 ? "There's an armful of hay packed in under the cairn, stems all one way."
    : s.hay < 400 ? "There's a proper haystack under the cairn, as deep as the stones allow."
    : "The hay under the cairn has started to come out of the other side.";
  return s.newest && s.newest !== "grass" ? `${size} The newest thing on it is ${s.newest}.` : size;
}

/** What somebody standing at `place` would see or hear of it, or nothing. */
export function wordsAt(s: PikaState, w: PikaWorld, place: string, now: number): string | undefined {
  const near = place === "cairn" || place === "step-stone";
  const hay = place === "cairn" ? stack(s) : null;
  let it: string | null = null;
  if (s.startled_at !== null && now - s.startled_at < STARTLED_MS) it = "One sharp squeak from the cairn, and whatever made it has gone in between the stones.";
  else if (s.doing === "out") it = pick(s, [
    "A pika is out along the foot of the wall, small and round and grey-brown, cutting grass with its back to you.",
    "There's a pika at the edge of the trail, biting off one stem at a time and keeping hold of all of them.",
    "Something small and grey-brown is working along behind the register box. It's a pika, and it's busy.",
    "A pika has got as far as the trees and is deciding between two kinds of grass."]);
  else if (s.doing === "carrying") it = pick(s, [
    `A pika goes by with ${s.load} and doesn't look up.`,
    `A pika crosses the clearing in four hops with ${s.load}.`,
    place === "step-stone" ? `A pika comes past your feet with ${s.load}, as if you were part of the wall.` : `A pika comes back over the step stone with ${s.load}.`]).replace(",,", ",").replace(",.", ".");
  else if (s.doing === "sitting") it = pick(s, [
    "A pika is sitting on top of the cairn, perfectly still. Only its ears move.",
    "A pika has come out on the top stone to look things over, you included.",
    "The top stone of the cairn has a pika on it, listening to something you can't hear."]);
  else if (near && w.cat()) it = "The stones are keeping very quiet.";
  else if (near && w.phase(now) === "night" && s.hay > 0 && now >= s.wary_until) it = "Somewhere inside the stones, if you hold still, somebody is eating hay.";
  return [it, hay].filter(Boolean).join(" ") || undefined;
}
