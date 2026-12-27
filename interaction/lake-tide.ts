/**
 * The lake's tide, and what the water did while nobody was looking. These are only the sums; nothing here
 * is stored, said or stepped. The lake's true level, its weir and its locks are waters.ts's and stay as they are.
 *
 *  - The lake is far too small for a tide and has one anyway: the pull worked out as if it were an ocean under this sky, the real moon
 *    (moon.ts) and the real sun (sun.ts), and then let through at a few centimetres. So it is a mixed tide, as some ocean coasts have: two
 *    highs most days, one much the bigger when the moon stands far north or south, springs at new and full, neaps at the quarters.
 *  - A gap is a stretch when nobody looked. Its highest water is where the weed line lies afterwards.
 *  - Fish rise only in a gap. Every rise there has ever been is fixed by the clock, so a gap has the same rises whoever works it out; a ring
 *    spreads for a minute and a half and is gone. Nobody ever sees the fish.
 *  - The lake is one water and is watched whole. Two things are kept apart. The TIDE is the moon's and goes on whoever
 *    is there: what it did is told from the last LOOK to this one. The FISH know when somebody is there, looking or not: they rise only in
 *    the quiet between the last watcher going (or falling asleep) and the next one coming, and not in its first five minutes.
 *  - What a look finds is told once. Whoever comes up in the same minute is told the same; whoever looks again is told nothing.
 */
import { moonOverYard } from "./moon.ts";
import { sunOverYard, type Phase } from "./sun.ts";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MOON_CM = 3;                 // what the moon overhead would lift this water, in centimetres
const SUN_PART = 0.46;             // the sun's pull beside the moon's
const STEP = 10 * MIN;             // how finely a gap is walked for its highs
export const TIDE_BACK = 15 * DAY; // a weed line older than a round of springs has been washed over by a later one

const rad = (d: number) => (d * Math.PI) / 180;
/** The pull of something that high in the sky: most when it is overhead or underfoot, least on the horizon. */
const pull = (alt: number) => (3 * Math.sin(rad(alt)) ** 2 - 1) / 2;

/** Centimetres over the lake's still level, at a time. About -2 to +4. */
export function tideCm(utcMs: number): number {
  return MOON_CM * (pull(moonOverYard(utcMs).alt) + SUN_PART * pull(sunOverYard(utcMs).elevation_deg));
}

export type High = { at: number; cm: number };
/** Every high water after one time and up to another, oldest first, each to the minute. */
export function highsBetween(from: number, to: number): High[] {
  const out: High[] = [];
  let a = tideCm(from - STEP), b = tideCm(from);
  for (let t = from; t <= to + STEP; t += STEP) { // one sample past the end, or a top in the last ten minutes is missed
    const c = tideCm(t + STEP);
    if (b > a && b >= c) out.push(top(t - STEP, t + STEP));
    a = b; b = c;
  }
  return out.filter((h) => h.at > from && h.at <= to); // after the one time and up to the other, as rises are: an interval cut in two counts a high once
}
/** The top of the one rise between two times, to the minute. */
function top(lo: number, hi: number): High {
  while (hi - lo > MIN) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (tideCm(m1) < tideCm(m2)) lo = m1; else hi = m2;
  }
  const at = Math.round((lo + hi) / 2 / MIN) * MIN;
  return { at, cm: tideCm(at) };
}

/** What the water did from one look to the next: how high it got and when (the weed line), how many highs there were, where it stands now
 *  and which way it is going. A gap longer than TIDE_BACK is read as its last TIDE_BACK. */
export type Held = { top: High; highs: number; now: number; making: boolean };
export function heldBetween(from: number, to: number): Held {
  const start = Math.max(from, to - TIDE_BACK), highs = highsBetween(start, to);
  const ends: High[] = [{ at: start, cm: tideCm(start) }, { at: to, cm: tideCm(to) }];
  const best = [...highs, ...ends].reduce((x, y) => (y.cm > x.cm ? y : x));
  return { top: best, highs: highs.length, now: tideCm(to), making: tideCm(to + MIN) > tideCm(to) };
}

export const SLOT = 30_000;        // a fish thinks about it this often
export const RING_MS = 90_000;     // how long a ring can be seen on still water
export const RISES_BACK = DAY;     // nobody could tell more than a day of rises from a day
const RING_M_PER_S = 0.25;         // how fast a ring goes out
const CHANCE: Record<Phase, number> = { dusk: 0.3, day: 0.08, night: 0.04 }; // they rise in the half light, morning and evening
const MOST = Math.max(...Object.values(CHANCE));

/** Two numbers from 0 to 1 that belong to a slot and never change. */
function dice(slot: number, n: number): number {
  let t = (Math.imul(slot | 0, 0x9e3779b1) + Math.imul(n + 1, 0x6d2b79f5)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** A rise: when, and how far out (0 at your feet, 1 as far as you could see one). */
export type Rise = { at: number; out: number };
/** Every rise after one time and up to another, oldest first. The same two times always give the same rises. */
export function risesBetween(from: number, to: number): Rise[] {
  const out: Rise[] = [];
  for (let slot = Math.floor(Math.max(from, to - RISES_BACK) / SLOT); slot * SLOT <= to; slot++) {
    const chance = dice(slot, 0);
    if (chance >= MOST) continue;
    const at = slot * SLOT + Math.floor(dice(slot, 1) * SLOT);
    if (at <= from || at > to || chance >= CHANCE[sunOverYard(at).phase]) continue;
    out.push({ at, out: dice(slot, 2) });
  }
  return out;
}

/** A ring still on the water: how far out it began, and how wide across it has got, in metres. */
export type Ring = { out: number; across: number };
/** The rings to be seen at a time, from the rises of a gap that began at `from` and ended at `until`; widest (oldest) first. */
export function ringsAt(from: number, now: number, until = now): Ring[] {
  return risesBetween(Math.max(from, now - RING_MS), Math.min(until, now)).map((r) => ({ out: r.out, across: (2 * RING_M_PER_S * (now - r.at)) / 1000 }));
}

export const QUIET_MS = 5 * MIN;    // how long the water takes to forget anybody was there: nothing rises before that, and a look sooner finds nothing moved
export const TELLING_MS = MIN;      // how long "together" is: whoever comes up within this of a telling is told the same

/** What the world keeps for the lake's watching.
 *  looked_at: the last look. quiet_from, quiet_to: the last stretch with nobody awake there, from the last watcher going to the next one
 *  coming (quiet_to null while it is still quiet; quiet_from null when nobody has ever been). from, told_at, told_quiet, heard: the last
 *  telling, kept for whoever comes up in the same minute; the names only as long as that. */
export interface LakeWatch { looked_at: number | null; quiet_from: number | null; quiet_to: number | null; from: number; told_at: number | null; told_quiet: [number, number] | null; heard: string[] }
export const fresh = (): LakeWatch => ({ looked_at: null, quiet_from: null, quiet_to: null, from: 0, told_at: null, told_quiet: null, heard: [] });
/** A row's data as a watch, or null if it isn't one. */
export function fittingWatch(d: unknown): LakeWatch | null {
  const s = d as LakeWatch, num = (n: unknown) => typeof n === "number" && Number.isFinite(n), time = (n: unknown) => n === null || num(n);
  const pair = (q: unknown) => q === null || (Array.isArray(q) && q.length === 2 && q.every(num));
  return s && time(s.looked_at) && time(s.quiet_from) && time(s.quiet_to) && time(s.told_at) && num(s.from) && pair(s.told_quiet) && Array.isArray(s.heard)
    ? { looked_at: s.looked_at, quiet_from: s.quiet_from, quiet_to: s.quiet_to, from: s.from, told_at: s.told_at, told_quiet: s.told_quiet ? [s.told_quiet[0], s.told_quiet[1]] : null, heard: [...s.heard] } : null;
}

/** What a look finds: the water's account since the last look (from), how many times a fish rose in the quiet, the rings still out there,
 *  how long since the last look, and whether this is the first anybody has looked at all (then it is as far back as the weed could tell). */
export type Found = { held: Held; rises: number; rings: Ring[]; from: number; gap_ms: number; first: boolean };
function found(from: number, at: number, now: number, quiet: [number, number], first: boolean): Found {
  const calm = quiet[0] + QUIET_MS;
  return { held: heldBetween(from, at), rises: risesBetween(calm, quiet[1]).length, rings: ringsAt(calm, now, quiet[1]), from, gap_ms: at - from, first };
}

/** Somebody awake has come to where the lake can be seen, or is found standing there: the quiet is over, whether or not they ask what's there. */
export function came(s: LakeWatch, now: number): void {
  if (s.quiet_to === null) s.quiet_to = now;
}
/** The last of them has gone, or fallen asleep: the quiet begins. */
export function alone(s: LakeWatch, now: number): void {
  s.quiet_from = now; s.quiet_to = null;
}
/** Nobody's name is kept past the telling they heard. */
export function forget(s: LakeWatch, now: number): void {
  if (s.told_at === null || now - s.told_at >= TELLING_MS) s.heard = [];
}

/** Somebody looks at the lake. If it is five minutes or more since the last look they are told what the water did since then and what the
 *  quiet left on it, once; anybody else who looks within TELLING_MS of that is told the same. Any other look finds nothing new. Look every
 *  four minutes all day and the tide is never mentioned: watch it and it doesn't move. */
export function look(s: LakeWatch, who: string, now: number): Found | undefined {
  forget(s, now);
  const telling = s.told_at !== null && now - s.told_at < TELLING_MS;
  const first = s.looked_at === null && s.told_at === null, from = s.looked_at ?? now - TIDE_BACK;
  const quiet: [number, number] = [s.quiet_from ?? from, s.quiet_to ?? now];
  s.looked_at = now; came(s, now);
  if (telling) {
    if (s.heard.includes(who)) return undefined;
    s.heard = [...s.heard, who].sort();
    return found(s.from, s.told_at!, now, s.told_quiet!, false);
  }
  if (now - from < QUIET_MS) return undefined;
  s.from = from; s.told_at = now; s.told_quiet = quiet; s.heard = [who];
  s.quiet_from = quiet[1]; // that quiet has been told: there has been none since
  return found(from, now, now, quiet, first);
}

// --- the words. What a telling says from where you are: the reach has the reeds at the lake's mouth to read the water by; out on the lake
// there is only the water. Nothing here ever says what made a ring.

/** The air's part: the light, and whether the water is still enough to hold a ring (null when nobody has read the weather: then it says less). */
export type Air = { phase: Phase; still: boolean | null };
export const SEEN_FROM = ["reach", "lake"]; // the places in the dory's walk the lake is looked at from

const fingers = (cm: number) => (cm < 1 ? null : cm < 3 ? "a finger's width" : cm < 5 ? "two fingers" : "three fingers");
const whereOut = (out: number) => (out < 0.33 ? "Close by the boat" : out < 0.66 ? "A little way off" : "Far out");
const wide = (m: number) => (m < 4 ? "still small and sharp" : m < 15 ? "already wider than the dory is long" : m < 30 ? "wide and slow" : "so wide and faint it's nearly gone");

function reedWords(f: Found, now: number): string | null {
  const drop = fingers(f.held.top.cm - f.held.now);
  const way = f.held.making ? "It's on its way back up." : "It's still going down.";
  // The top was the last look itself: somebody saw the water that high, and it has only fallen since. Otherwise it came and went unseen.
  if (drop) return f.held.top.at === f.from ? `The reed stems at the lake's mouth are dark and wet ${drop} above the water: it has gone down that far since anyone last looked. ${way}`
    : `The reed stems at the lake's mouth are dark and wet ${drop} above the water, from a high water nobody saw. ${way}`;
  return f.gap_ms >= HOUR && f.held.now - tideCm(now - f.gap_ms) >= 1 ? "The water stands higher among the reed stems at the lake's mouth than it did, and nobody saw it come up." : null;
}
function ringWords(rings: Ring[], air: Air): string | null {
  const newest = rings.at(-1);
  if (!newest || air.still !== true) return null;
  if (air.phase === "night") return newest.across <= 10 ? "Out on the dark water something touched the surface, once. Whatever it was has gone quiet." : null;
  // Older is wider, not farther: where the older one lies is its own rise's to say.
  const older = rings.length === 2 ? `, and an older one is fading ${rings[0]!.out > newest.out ? "beyond it" : "nearer in"}` : rings.length > 2 ? ", and older ones are fading here and there" : "";
  return `${whereOut(newest.out)}, a ring is spreading on the water, ${wide(newest.across)}${older}. Whatever made ${older ? "them" : "it"} isn't there now.`;
}
/** What somebody at `place` is told of what a gap held; undefined when there's nothing they could see of it from there. */
export function wordsOf(f: Found, place: string, now: number, air: Air): string | undefined {
  if (!SEEN_FROM.includes(place)) return undefined;
  const reeds = place === "reach" && air.phase !== "night" ? reedWords(f, now) : null;
  return [reeds, ringWords(f.rings, air)].filter(Boolean).join(" ") || undefined;
}
