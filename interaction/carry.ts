/**
 * Carry: a walk you've chosen, taken one real step at a time, stopping where there's something to answer (on foot).
 *
 * A walk can be ten steps or more. A reasoning turn for every empty place spends the person's budget, and a jump loses the voyage
 * and whoever you'd have met on it. So the resident names the ways, in order, and carry takes them: each way is read only at
 * the place the world has you, and taken through the walker the world gave you, so every place is crossed and whatever the
 * world hangs on a step (wear, reach) sees each one. Where you set out, after every step, and at the last place, it looks
 * (arrival's arrive) and asks arrival's one rule (stops) whether something here is worth answering, and stops there if so.
 * It never answers a call, picks a way, retries a step, or makes or writes a body.
 *
 * Tokens, not places: carry sets out from the world's own where(), looks against it, and asks again before each step. If the
 * world has you somewhere other than where carry last looked, something else is walking you, and carry stops rather than walk
 * on from a place it didn't see. A step that throws, or comes back unknown (its answer lost on the way back), may or may not
 * have happened: status is unknown, so it isn't counted or tried again, and no place is said to be reached unless carry looked and found you there.
 *
 * A stop can be gone on from (without it, carrying on after a stop stopped again on the same voice).
 * A stopped carry hands back `resume`: the world's token for the look that stopped and what was there (arrival's stopContext),
 * plain JSON. Handed back as `continueFrom`, it says "I've heard that; go on". Carry takes it only whole, and only while the world
 * has you exactly there (same place, same revision), and then weighs each look with arrival's stopsSince against the look before
 * it instead of stops. What's new is arrival's to say, never carry's. A newly heard caller stops; an acknowledged call stays
 * visible and answerable. A look that cannot hear or read calls always stops. Without a continuation every look is strict.
 * It's the host's acknowledgment for this body at this
 * revision, not proof of anything and not a permission.
 *
 * One bounded request: at most maxSteps steps, nothing left running. Only a resident walks; mode is the host's word about
 * who's asking, not proof of it (a process can lie about its mode), so the line against that is the world's and the host's.
 * Between a look and the next step something can still happen that carry won't see: it reads each place, it doesn't watch it.
 */
import { arrive, stopContext, stops, stopsSince, type Arrival, type ArriveOptions, type Placed, type StopContext, type ViewingWalker as Reads } from "./arrival.ts";
import { readWalk } from "./walks.ts";
import type { Moved, Spot, StepOpts, Where } from "./whereabouts.ts";

type MaybeAsync<T> = T | Promise<T>;

/** Arrival's walker, able to step as well: whereabouts.ts's fits (the stand-in's or the keeper's), sync or async. */
export interface Walker extends Reads {
  step(from: Where, to: Spot, opts?: StepOpts): MaybeAsync<Moved>;
}

export type Mode = "resident" | "check" | "dream" | "executor";

export type CarryOptions = {
  /** The walk files, the same ones the world reads. */
  walks: string;
  /** The world's walker for you (openStandIn or openWorld), so the world's effects hang on each step. Who you are is in it. */
  walker: Walker;
  /** The ways you chose, by label, in order. Each is read only at the place carry has got to. */
  ways: readonly string[];
  /** Who's asking. Only a resident walks, and nothing walks by default. */
  mode: Mode;
  /** The most steps this call takes: a whole number from 1 to MAX_STEPS, DEFAULT_STEPS if not given. */
  maxSteps?: number;
  /** Leave no wear, on every step. */
  quiet?: boolean;
  /** Looked at before setting out and between steps; a step the world has taken is always looked at first. */
  signal?: AbortSignal;
  /** For arrive, as they are. */
  found?: ArriveOptions["found"];
  live?: string;
  now?: () => number;
  /** Go on from a stop: the `resume` a stopped carry gave, as it was (through JSON is fine). Taken only whole, and only while the
   *  world has you exactly where it was given, same revision; a malformed or stale one is refused, and nothing moves. */
  continueFrom?: Resume;
  /** You've chosen to leave where you stand, so who is there as you set out is known to you and doesn't stop you: whoever is
   *  awake beside you, and a voice a way on. A call waiting there still stops you, before any step: this look is the first you've
   *  been shown of it. Each look after is weighed against the one before, as when going on from a stop. For a walk to
   *  a named room (tools/visit.ts `to`); a carry of chosen ways stays strict without it. */
  fromHere?: boolean;
  /** The place and revision the ways were worked out from. If the world has you anywhere else when carry sets out, something
   *  moved you after the plan was made, and carry refuses before any step: ways read off one place aren't walked from another,
   *  even where the labels happen to exist there too. */
  plannedFrom?: Where;
  /** "pass": a voice a way on doesn't stop the walk. Someone awake at the place you're in, a call, and a look that couldn't
   *  hear or couldn't tell if you're called still do. Default: every look stops for a voice, as carry always has. */
  voices?: "pass";
};

/** What a stopped carry hands back so you can choose to go on: the world's token for the look that stopped (where) and what was
 *  there to answer (seen, arrival's stopContext). Plain JSON and nothing else: no words, live lines, marks, call ids or who's
 *  asking. Bound to this body at that revision: the host's acknowledgment, not proof of anything and not a permission. */
export type Resume = { v: 2; where: { at: Spot; rev: number }; seen: StopContext & { called: string[] } };

export type Status = "complete" | "stopped" | "budget" | "refused" | "unknown" | "aborted" | "ineligible";

export type Carried = {
  status: Status;
  /** Steps the world took. */
  steps: number;
  /** The look where you set out, then one for each place a step reached, in order. */
  arrivals: Arrival[];
  /** Why it ended, in words. Stopped: exactly what arrival's stopsSince said of the last place (that's stops, unless going on). */
  reasons: string[];
  /** The ways not taken, from the first one that wasn't (a refused one included), so the walk can go on from here. With status unknown the outcome or current observation is unread; look first; this is not an automatic retry instruction. */
  remaining: string[];
  /** Only when stopped, from the look that stopped: hand it back as continueFrom to go on, once you've chosen to. */
  resume?: Resume;
};

export const DEFAULT_STEPS = 16;
export const MAX_STEPS = 256;
const MODES = ["resident", "check", "dream", "executor"];
const OUT = "@out";
const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;
const ROOM = /^[a-z0-9][a-z0-9-]*$/;

/** Carry the resident along the ways they chose, as far as the first thing worth answering, the budget, or the route's end. */
export async function carry(o: CarryOptions): Promise<Carried> {
  const route: string[] = isRoute(o?.ways) ? [...o.ways] : [];
  const arrivals: Arrival[] = [];
  let taken = 0;
  let steps = 0;
  const end = (status: Status, reasons: string[], stoppedAt?: Look): Carried => {
    const r: Carried = { status, steps, arrivals: [...arrivals], reasons, remaining: route.slice(taken) };
    if (status === "stopped" && stoppedAt) r.resume = resumeFrom(stoppedAt);
    return r;
  };

  // Who's asking comes before anything is asked of the world.
  if (o?.mode !== "resident") return end("ineligible", [notResident(o?.mode)]);
  const resumed = o.continueFrom === undefined ? null : readResume(o.continueFrom);
  const wrong = [...problems(o), ...(typeof resumed === "string" ? [resumed] : [])];
  if (wrong.length || typeof resumed === "string") return end("refused", wrong);
  const { walks, walker, signal } = o;
  const max = o.maxSteps ?? DEFAULT_STEPS;
  const look = (since: Where) => lookAt(walker, { walks, since, found: o.found, live: o.live, now: o.now });
  if (signal?.aborted) return end("aborted", ["aborted before setting out; nothing was asked of the world"]);

  // Set out from the world's own token, and look there against it: a still look, unless something moved you in between. Going
  // on from a stop is only good where that stop was looked at: same place, same revision (away and back is a new revision).
  const from = await whereNow(walker);
  if ("why" in from) return end(from.unknown ? "unknown" : "refused", [from.why]);
  if (resumed && !sameToken(from, resumed.where)) return end("refused", [stale(resumed.where, from)]);
  if (o.plannedFrom && !sameToken(from, o.plannedFrom))
    return end("refused", [`this way was planned from ${spotName(o.plannedFrom.at)} (revision ${o.plannedFrom.rev}), and ${movedYou(from, o.plannedFrom)} since; nothing was walked, so ask again from where you are`]);
  const first = await look(from);
  if ("why" in first) return end(first.unknown ? "unknown" : "refused", [`couldn't look where you are: ${first.why}`]);
  arrivals.push(first.arrival);
  if (!sameToken(first.token, from)) return end("refused", [`${movedYou(first.token, from)} as carry set out`, ...stops(first.arrival)]);
  let here = first;
  // What each look is weighed against by arrival's stopsSince: nothing, from a fresh start, so every look is strict; going on
  // from a stop, what that stop saw, and after that the look before.
  const going = resumed !== null || o.fromHere === true;
  let prev: StopContext | null = resumed ? resumed.seen : o.fromHere === true ? { ...stopContext(first.arrival), called: [] } : null;

  for (;;) {
    const why = stopsSince(prev, here.arrival, { voices: o.voices });
    if (signal?.aborted)
      return end("aborted", [`aborted at ${spotName(here.token.at)} ${steps ? `after ${count(steps)}` : "before the first step"}`, ...why]);
    if (why.length) return end("stopped", why, here);
    const label = route[taken];
    if (label === undefined) return end("complete", []);
    const left = route.length - taken;
    if (steps >= max)
      return end("budget", [`${count(steps)} taken, this carry's limit (maxSteps ${max}); ${left} way${left === 1 ? "" : "s"} left, from ${spotName(here.token.at)}`]);

    // Each step goes from where the world has you now, and that has to be where carry last looked.
    const cur = await whereNow(walker);
    if ("why" in cur) return end(cur.unknown ? "unknown" : "refused", [cur.why]);
    if (!sameToken(cur, here.token)) return end("refused", [`${movedYou(cur, here.token)} since carry last looked, and carry won't walk on from a place it didn't see`]);
    const to = wayOn(walks, cur.at, label);
    if (typeof to === "string") return end("refused", [to]);
    if (signal?.aborted) return end("aborted", [`aborted at ${spotName(cur.at)} before the step "${label}"`]);

    const unsure = `so whether it happened isn't known; it isn't tried again: look before walking on`;
    let answer: unknown;
    try { answer = await walker.step(cur, to, { quiet: o.quiet === true }); }
    catch (e) { return end("unknown", [`the step "${label}" to ${spotName(to)} failed (${said(e)}), ${unsure}`]); }
    const took = stepAnswer(answer);
    if (took === null) return end("unknown", [`the world's answer to the step "${label}" to ${spotName(to)} can't be read, ${unsure}`]);
    if (took !== true && took.unknown) return end("unknown", [`the step "${label}" to ${spotName(to)} came back unknown (${took.why}), ${unsure}`]);
    if (took !== true) return end("refused", [`the world didn't take the step "${label}" from ${spotName(cur.at)} to ${spotName(to)}: ${took.why}`]);
    steps++;
    taken++;

    // The world took it: look there, against the token the step was taken from, even if it's time to stop.
    const there = await look(cur);
    if ("why" in there) return end(there.unknown ? "unknown" : "refused", [`the world took the step "${label}" to ${spotName(to)}, but the look there failed: ${there.why}`]);
    arrivals.push(there.arrival);
    if (!same(there.token.at, to))
      return end("refused", [`the world took the step "${label}" to ${spotName(to)}, but the look there found you at ${spotName(there.token.at)}: something else moved you`, ...stops(there.arrival)]);
    prev = going ? stopContext(here.arrival) : null;
    here = there;
  }
}

type Look = { arrival: Arrival; token: Placed };
type ReadFailure = { why: string; unknown?: true };

/** arrive, and the token its look was taken at. Arrival asks the walker where you are; this notes the world's answer and adds
 *  nothing to it, so where you came from stays the world's to say. */
async function lookAt(walker: Walker, o: Omit<ArriveOptions, "walker">): Promise<Look | ReadFailure> {
  const seen: { token: unknown } = { token: undefined };
  const reads: Reads = {
    get verified() { return walker.verified; },
    where: async () => { const w = await walker.where(); seen.token = w; return w; },
    company: () => walker.company(),
  };
  // Preserve the world's atomic look through this adapter; it supplies the observation token too.
  if (walker.look) reads.look = async () => {
    const snapshot = await walker.look!();
    seen.token = snapshot.where;
    return snapshot;
  };
  if (walker.nearby) reads.nearby = () => walker.nearby!();
  if (walker.calls) reads.calls = () => walker.calls!();
  // And the engine's one read, which is the only one with the world's news in it: without it a carry's looks were never
  // told anything, and nothing was acked. Its look's where is the token, as above. Carry says no news itself:
  // it rides in the arrival, the place a carry ends on says it, and the door acks it once printed.
  if (walker.view) reads.view = async () => {
    const v = await walker.view!();
    seen.token = v?.look?.where;
    return v;
  };
  try {
    const a = await arrive({ ...o, walker: reads });
    if (!a.ok) return { why: a.why, ...(a.unknown ? { unknown: true as const } : {}) };
    return isWhere(seen.token) ? { arrival: a, token: seen.token } : { why: `the world's answer to where you are isn't a place and a revision: ${brief(seen.token)}`, unknown: true };
  } catch (e) { return { why: said(e), unknown: true }; }
}

/** The world's token for where you are now, or why there isn't one. */
async function whereNow(walker: Walker): Promise<Placed | ReadFailure> {
  let w: unknown;
  try { w = await walker.where(); } catch (e) { return { why: `the world couldn't say where you are: ${said(e)}`, unknown: true }; }
  if (w === null) return { why: "the world has no body for you, so carry cannot walk you" };
  return isWhere(w) ? w : { why: `the world's answer to where you are isn't a place and a revision: ${brief(w)}`, unknown: true };
}

/**
 * Where the way you named leads from the place the world has you, read from the walk the way the door's go reads it: the label
 * as written, or the one way that matches it but for case. Out of the walked world, or to a place no walk has, is refused
 * here; whether the step may be taken stays the world's (walker.step).
 */
function wayOn(walks: string, at: Spot, label: string): Spot | string {
  const here = spotName(at);
  if (!ROOM.test(at.room)) return `the world has you in "${at.room}", which isn't a walk carry can read`;
  try {
    const walk = readWalk(walks, at.room);
    const place = own(walk?.places, at.place);
    if (!isObject(place)) return `${here} isn't in the walks, so its ways can't be read`;
    const ways: Record<string, unknown> = isObject(place.ways) ? place.ways : {};
    const labels = Object.keys(ways);
    const loose = labels.filter((w) => w.toLowerCase() === label.toLowerCase());
    const way = Object.hasOwn(ways, label) ? label : loose.length === 1 ? loose[0] : undefined;
    if (way === undefined)
      return loose.length > 1 ? `"${label}" at ${here} could be ${loose.map((w) => `"${w}"`).join(" or ")}; name it exactly`
        : `no way "${label}" from ${here} (${labels.length ? `ways: ${labels.join(", ")}` : "no way on from here"})`;
    const to = ways[way];
    if (typeof to !== "string" || !to) return `the way "${way}" from ${here} doesn't say where it leads`;
    if (to === OUT || to.startsWith(OUT + ":")) return `"${way}" from ${here} leads out of the walked world, and carry doesn't step off it`;
    const m = to.match(ELSEWHERE);
    if (!m && to.includes("/")) return `the way "${way}" from ${here} leads to "${to}", which isn't a place here or in another walk`;
    const dest: Spot = m ? { room: m[1]!, place: m[2]! } : { room: at.room, place: to };
    const there = m ? readWalk(walks, dest.room) : walk;
    if (!isObject(own(there?.places, dest.place))) return `the way "${way}" from ${here} leads to ${spotName(dest)}, which isn't in the walks`;
    return dest;
  } catch (e) { return `the walks can't be read at ${here}: ${said(e)}`; }
}

/** What's wrong with the request itself, before anything is asked of the world. */
function problems(o: CarryOptions): string[] {
  const wrong: string[] = [];
  const w: unknown = o.walker;
  if (typeof o.walks !== "string" || !o.walks) wrong.push("walks has to be the walk files' directory");
  if (!isObject(w) || ![w.where, w.company, w.step].every((f) => typeof f === "function"))
    wrong.push("the walker has to say where you are and who's with you, and step: give the world's walker (openStandIn or openWorld)");
  if (!Array.isArray(o.ways)) wrong.push("ways has to be a list of way labels");
  else {
    const bad = o.ways.findIndex((l) => !isLabel(l));
    if (bad >= 0) wrong.push(`ways[${bad}] isn't a way label: ${brief(o.ways[bad])}`);
  }
  const n = o.maxSteps;
  if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= MAX_STEPS)) wrong.push(`maxSteps has to be a whole number from 1 to ${MAX_STEPS}, not ${brief(n)}`);
  if (o.quiet !== undefined && typeof o.quiet !== "boolean") wrong.push(`quiet has to be true or false, not ${brief(o.quiet)}`);
  if (o.plannedFrom !== undefined && !isWhere(o.plannedFrom)) wrong.push(`plannedFrom has to be a place and a revision, not ${brief(o.plannedFrom)}`);
  if (o.signal !== undefined && typeof (o.signal as unknown as { aborted?: unknown } | null)?.aborted !== "boolean") wrong.push("signal has to be an AbortSignal");
  return wrong;
}

function notResident(mode: unknown): string {
  if (mode === undefined) return 'no mode was given, and nothing walks by default: only "resident" carries the body';
  if (typeof mode === "string" && MODES.includes(mode)) return `mode "${mode}" doesn't walk the resident's body: only "resident" does`;
  return `${brief(mode)} isn't a mode carry knows (${MODES.join(", ")}): only "resident" walks`;
}

/** A continuation handed back, read whole or refused: a bad one is never read as "nothing seen" and never trusted in part, so it
 *  can't let a stop go by. What's kept is a plain copy, nothing of the caller's object. */
function readResume(c: unknown): Resume | string {
  const bad = (what: string) => `continueFrom isn't a continuation a stopped carry gave (${what}), so nothing was asked of the world and nothing moved`;
  if (!isObject(c) || !keysAre(c, ["seen", "v", "where"])) return bad("it has to be exactly { v, where, seen }");
  if (c.v !== 2) return bad(`its version is ${brief(c.v)}, not 2`);
  const { where: w, seen: s } = c;
  if (!isObject(w) || !keysAre(w, ["at", "rev"]) || !isObject(w.at) || !keysAre(w.at, ["place", "room"]) || !isSpot(w.at) || !Number.isInteger(w.rev))
    return bad("where has to be exactly { at: { room, place }, rev }, with a whole-number revision");
  if (!isObject(s) || !keysAre(s, ["awake", "called", "voiced"]) || !allStrings(s.awake, (n) => n !== "") || !allStrings(s.called, (n) => n !== "") || !allStrings(s.voiced, (k) => VOICED.test(k)))
    return bad('seen has to be exactly { awake: [names], called: [caller names], voiced: ["room/place"] }');
  return { v: 2, where: { at: { room: w.at.room, place: w.at.place }, rev: w.rev }, seen: { awake: [...s.awake], voiced: [...s.voiced], called: [...s.called] } };
}

/** The continuation for the look that stopped: the world's token it was taken at, and arrival's stopContext of it, as plain
 *  copies (no arrival, words or live lines, nothing shared with what carry returns besides). */
function resumeFrom(stopped: Look): Resume {
  const { at, rev } = stopped.token;
  const seen = stopContext(stopped.arrival);
  return { v: 2, where: { at: { room: at.room, place: at.place }, rev }, seen: { awake: [...seen.awake], voiced: [...seen.voiced], called: [...(seen.called ?? [])] } };
}

/** The world's answer to a step: true if it took it; why not if it didn't; unknown, in the world's words, if its answer was lost
 *  on the way back (Moved's `unknown`, which wins over `ok`: a lost answer is neither a refusal nor a step); null if unreadable. */
function stepAnswer(m: unknown): true | { unknown: boolean; why: string } | null {
  if (!isObject(m)) return null;
  const why = typeof m.why === "string" && m.why ? m.why : "no reason given";
  if (m.unknown === true) return { unknown: true, why };
  if (m.ok === true) return true;
  if (m.ok === false) return { unknown: false, why };
  return null;
}

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
const isLabel = (l: unknown): l is string => typeof l === "string" && l.trim() !== "";
const isRoute = (w: unknown): w is string[] => Array.isArray(w) && w.findIndex((l) => !isLabel(l)) < 0; // findIndex sees holes; every skips them
const isSpot = (s: unknown): s is Spot => isObject(s) && typeof s.room === "string" && typeof s.place === "string";
const isWhere = (w: unknown): w is Placed => isObject(w) && isSpot(w.at) && Number.isInteger(w.rev);
const same = (a: Spot, b: Spot) => a.room === b.room && a.place === b.place;
const sameToken = (a: Where, b: Where) => same(a.at, b.at) && a.rev === b.rev;
const spotName = (s: Spot) => `${s.room}/${s.place}`;
const count = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
const movedYou = (now: Where, then: Where) =>
  `the world has you at ${spotName(now.at)} (revision ${now.rev}), not ${spotName(then.at)} (revision ${then.rev}): something else moved you`;
const stale = (given: Where, now: Where) =>
  `this continuation is stale: it was given at ${spotName(given.at)} (revision ${given.rev}), and the world has you at ${spotName(now.at)} (revision ${now.rev}) now, so what it saw isn't what's here; nothing moved (look, or carry without it)`;
const keysAre = (o: Record<string, unknown>, keys: string[]) => { const k = Object.keys(o).sort(); return k.length === keys.length && k.every((x, i) => x === keys[i]); };
const allStrings = (a: unknown, ok: (s: string) => boolean): a is string[] => Array.isArray(a) && a.findIndex((x) => typeof x !== "string" || !ok(x)) < 0;
const VOICED = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/; // a voiced place, keyed as arrival keys it ("room/place")
const said = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : brief(e));

/** A value, short, for a reason. */
function brief(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
  if (typeof v === "number" || typeof v === "boolean" || v === null || v === undefined) return String(v);
  return typeof v === "object" ? (Array.isArray(v) ? "a list" : "an object") : `a ${typeof v}`;
}
