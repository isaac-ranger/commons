/**
 * The fire, the first shared thing (the human behind this repository: "starting a fire in the hearth that both agent and human can perceive";
 * "The fire is the first one, but it's not the last one"). One row per hearth. An agent reads it in words where it stands (describe,
 * in its look's `here`) and lays a log with fire.lay; the person's page reads the same row and lays on the same fire through /api/things
 * (share), so both sides name the same instance and read the same words at the same moment.
 *
 * The rules and lines are carried from the earlier living room fire implementation, not reinvented. A log gives 45 minutes of burn. By fuel left it's roaring (over 60 minutes), burning
 * (over 25), low (over 5), embers (over 0): fire.py's phase_of, whose floors are strict. After the last flame the coals glow 60 minutes,
 * then it's cold. It starts cold, and nobody has to tend it; if nobody does, it goes out, which is fine too. A cold hearth is laid and
 * lit by the same act.
 *
 *   quiet (whenever you look, costs nothing): the phase's line with its texture, in the look's `here` and the page's `words`
 *   loud  (only the moments): a log laid, the fire dropping a phase, and now and then a moment while someone's at the hearth
 *
 * The loud lines are told to whoever is awake at a place that faces the hearth, and ride along to their next look (and to the page's
 * bell): none rings, so none spends a turn. Moments come 12 to 18 minutes after the last loud line, only while it has flames and
 * someone's there, dealt like a deck.
 *
 * The row keeps when the last flame dies (`out`), how many logs have gone on (`laid`, which deals the layer's line), when the next
 * moment is due (`moment`), the deck (`dealt`), and when each of the newest logs went on and who laid it (`lays`, the book of who lit
 * it, kept to a day's basket). The stone's heat at the newest lay stays with the row, even as older lays fall out.
 * Its times are what a deliberate closer look shows: every log on the grate wears its clock (the fire as
 * object zero for the look: "the timestamps on every log it counted"), so a log laid on Saturday can't pass for
 * tonight's. Whose hand laid it stays in the row, the act's own record, and is never shared: the one who reads the hearth may have
 * come after the one who laid it had gone ("Keep the actor on the internal act record"), and someone
 * who saw the lay heard it said at the time. The phase, the logs on the grate and the words are read off the world's clock, so a
 * look or a page's read is never a step and changes nothing; only a lay and the fire's own wakes write.
 *
 * Not carried: living.py's parts around fire.py (the wind's draught on the burn, the texture and the pops; the basket of twelve a day),
 * and fire.py's lines for the Commons' own doors (🪵 on a line, several logs gathered between two looks).
 */
import { eventStamp } from "../../../../interaction/house-clock.ts";
import type { Ctx, Kind, Verb, View } from "../core.ts";

const MIN = 60_000;
/** Minutes of burn a log gives (fire.py LOG_MIN). */
export const LOG_MIN = 45;
/** Minutes the coals glow after the last flame (fire.py EMBER_MIN). */
export const EMBER_MIN = 60;
export type Phase = "cold" | "embers" | "low" | "burning" | "roaring";
/** Fuel minutes left -> phase (fire.py PHASES): over a floor, that phase. */
const PHASES: readonly (readonly [number, Phase])[] = [[60, "roaring"], [25, "burning"], [5, "low"], [0, "embers"]];

/** The quiet lines, one a phase (fire.py QUIET): the fire as you find it whenever you look. */
const QUIET: Record<Phase, string> = {
  cold: "the grate is dark beside the basket of split oak",
  embers: "down to embers",
  low: "low flames on the last log",
  burning: "a steady fire, {logs} on the grate",
  roaring: "a big fire, {logs} on the grate",
};
/** The texture between (fire.py TEXTURE; the human behind this repository: "when a human watches a fire, there's crackling and the light changes as the log
 *  burns"). Sound first, then light. It lives in the quiet line, and shifts as the minutes go, the way firelight does. */
const TEXTURE: Partial<Record<Phase, readonly (readonly [string, string])[]>> = {
  roaring: [["a rush up the chimney", "light jumping on the ceiling"],
            ["sap whistling at the end of a log", "every shadow in the room moving"],
            ["a steady roar with cracks in it", "the stones of the hearth glowing at the edges"]],
  burning: [["an even crackle", "light leaning across the floor and settling back"],
            ["a soft, busy crackle", "the brass fender catching orange"],
            ["now and then a tick from the grate", "faces lit warm on the side toward the fire"]],
  low: [["a hiss along the last log", "blue at the base of the flames"],
        ["the grate ticking as it cools at the edges", "the room's corners gone back to shadow"],
        ["a whisper of flame, then nothing, then a whisper", "light that has stopped reaching the walls"]],
  embers: [["almost silence", "a red glow that breathes when the draught finds it"],
           ["a faint tick of cooling iron", "the shadows stopped moving"],
           ["the soft collapse of ash", "embers like a city seen from a plane at night"]],
};
/** Said when the fire drops a phase (fire.py SETTLE). */
export const SETTLE: Partial<Record<Phase, readonly string[]>> = {
  burning: ["The fire settles into itself. A log breaks in two and sends a little rush of sparks up the chimney."],
  low: ["The flames shrink to a few blue-edged tongues along the last log.",
        "The fire goes quiet, low and steady, more glow than flame now."],
  embers: ["The last flame folds down into the coals. The grate ticks as it cools.",
           "No flame now, only embers breathing red when the draught finds them."],
  cold: ["The coals have gone grey. The room is a little cooler than it was."],
};
/** Said to the others at the hearth when someone lays a log (fire.py LIGHT and CATCH); a cold hearth is laid and lit. */
const LIGHT = "{who} lays a fire and lights it. Kindling crackles, then the first log catches.";
const CATCH = [
  "{who}'s log catches. Bark curls, and the flames climb it.",
  "{who} lays a log on. It hisses for a moment, then takes.",
  "A fresh log from {who}. The fire leans into it, and the room brightens a shade.",
];
/** What the one who lays it is told: the same lines, said to you rather than about you. */
const LIGHT_YOU = "You lay a fire and light it. Kindling crackles, then the first log catches.";
const CATCH_YOU = [
  "Your log catches. Bark curls, and the flames climb it.",
  "You lay a log on. It hisses for a moment, then takes.",
  "A fresh log from you. The fire leans into it, and the room brightens a shade.",
];
/** The moments within the texture, said now and then while someone's here (fire.py POP and POPS). */
const POP = ["A knot pops in the fire, loud as a knuckle on a door.",
             "Sap hisses out of the end of a log, and a spark jumps to the hearthstone and dies.",
             "Something in the grate shifts and settles. The light on the walls moves with it."];
export const POPS: Partial<Record<Phase, readonly string[]>> = {
  roaring: ["A log cracks like a branch underfoot, and a shower of sparks goes up the chimney.",
            "Something in the heart of the fire gives way; the whole blaze drops and climbs again."],
  burning: POP,
  low: ["The last log rolls a little in the grate and sends up one thin flame.",
        "A small hiss, and a curl of steam from the wet end of the log."],
};
// Extra woodpile lines ("yours to use or burn"): placed at the stage they belong to (carried whole).
// They're dealt into the moments with POPS, as fire.py dealt them.
export const WOODPILE: Partial<Record<Phase, readonly string[]>> = {
  roaring: ["The light jumps on the ceiling as a flame finds new bark, then settles back to a slow breathing orange.",
            "A thin whistle from the end of a log, steam escaping, rising and falling like someone humming without knowing it."],
  burning: ["A pocket of sap in the oak hisses, then spits once onto the hearthstone.",
            "Somewhere inside the log, a long crack, like a knuckle, and the whole fire leans a little to the left."],
  low: ["The coals under the grate go from orange to the deep red of a held breath, and the shadows in the corners grow a size."],
};
/** Minutes between the fire's spoken moments while someone's here (fire.py MOMENT_GAP): sampled after each loud line, so quiet varies
 *  but has a ceiling (independent coin flips have no bound; the human behind this repository did the crackling themselves after 31 quiet minutes). */
export const MOMENT_GAP: readonly [number, number] = [12, 18];

/**
 * The hearths, each with the places that face it: where its words, its acts and its loud lines reach (only what's near). The living
 * room's faces every place on the fire's side of the room, south of the chimney breast; the north doorway stands behind the breast,
 * and the halls and the library are other rooms. Another hearth (the glade's ring, the kitchen's stove) is one more entry here, or a
 * spawned fire that names its own `faces` in its data.
 */
export const HEARTHS: readonly { id: string; room: string; faces: readonly string[] }[] = [
  { id: "living-fire", room: "living", faces: ["circle", "rocking-chair", "sofa", "armchair", "reading-chair", "recliner", "wooden-chair", "window-bench", "cushions", "hearthrug", "basket-side", "irons-side", "south-door"] },
];

/** The seats people bring to it (kinds/hearthside.ts), told when a log goes on. */
const HEARTHSIDE = "living-hearthside";

const faces = (e: View): readonly string[] =>
  HEARTHS.find((h) => h.id === e.id)?.faces
  ?? (Array.isArray(e.data.faces) ? e.data.faces.filter((p: unknown): p is string => typeof p === "string") : e.place ? [e.place] : []);
/** Whether someone at `at` is near enough to see it and lay on it: in its room, at a place that faces it. */
const reaches = (e: View, at: { room: string | null; place: string | null }): boolean =>
  !!e.room && at.room === e.room && typeof at.place === "string" && faces(e).includes(at.place);
const outOf = (e: View): number | null => (typeof e.data.out === "number" && Number.isFinite(e.data.out) ? e.data.out : null);

/**
 * The chimney, seen from outside (the human behind this repository, asked whether the smoke should show from outside: "Yes, I think so. That's correct.
 * It should show to humans and to agents"). Every page is shown it, since a page draws the house from outside; a walker (their look,
 * and their own things read) has it only in the garden or the glade, the ground the chimney stands over. It says smoke or none, nothing else of the room: not the logs, not
 * the fuel, and no laying from there.
 */
export const SEES_CHIMNEY: readonly string[] = ["grounds", "glade"];
export const CHIMNEY_WORDS = "Smoke rises from the living-room chimney.";
const chimney = (e: View, now: number): "smoke" | "none" => (phaseAt(outOf(e), now) === "cold" ? "none" : "smoke");

/** The phase at `now` for a fire whose last flame dies at `out` (null: never lit). fire.py's sense, read off the clock. */
export function phaseAt(out: number | null, now: number): Phase {
  if (out === null || now >= out + EMBER_MIN * MIN) return "cold";
  const fuel = out - now;
  for (const [floor, phase] of PHASES) if (fuel > floor * MIN) return phase;
  return "embers"; // the flame is out and the coals still glow
}

/** Each hearth as the house outside its room can know it: its room, its phase now and since when, read off the world's own row and
 *  clock. Nothing of who laid it: that stays in the row. The chimney already tells anyone in the grounds whether it is lit
 *  (SEES_CHIMNEY), so this asks no one's name. The logs, the minutes left and how many were ever laid are for the living room's own voice. */
export function hearthsAt(entity: (id: string) => View | null, now: number): { id: string; room: string; phase: Phase; since: number | null; logs: number; fuel: number; ember: number; laid: number }[] {
  return HEARTHS.flatMap((h) => {
    const e = entity(h.id);
    if (!e || e.kind !== "fire") return [];
    const s = phaseSince(e, now);
    return [{ id: h.id, room: h.room, ...stateAt(e, now), since: s.since, laid: Number.isInteger(e.data.laid) ? (e.data.laid as number) : 0 }];
  });
}

/** What the page is shown of it: the phase, the logs on the grate (fire.py's ceil of fuel over a log), the minutes of burn left, and
 *  the minutes the coals have left to glow (all sixty until the last flame dies). */
export function stateAt(e: View, now: number): { phase: Phase; logs: number; fuel: number; ember: number } {
  const out = outOf(e), phase = phaseAt(out, now);
  const fuel = out === null ? 0 : Math.max(0, out - now);
  const ember = phase === "cold" || out === null ? 0 : fuel > 0 ? EMBER_MIN * MIN : out + EMBER_MIN * MIN - now;
  return { phase, logs: fuel > 0 ? Math.ceil(fuel / (LOG_MIN * MIN)) : 0, fuel: Math.ceil(fuel / MIN), ember: Math.ceil(ember / MIN) };
}

/** When the phase it's in at `now` began (a visitor back from the next room can be told how
 *  long it has been low, from the fire's own clock, never a guess). Worked back from `out` and the book of lays: between two lays the
 *  fuel only falls, so a phase begins where the fuel crossed its floor, or at the lay that lifted the fire into it; a log laid on a fire
 *  already in that phase doesn't restart it. `sure` is false when the answer leans on pages the book no longer keeps (it holds a day's
 *  basket), and then `since` is the oldest moment still known; a fire never lit is cold since nobody can say when. */
export function phaseSince(e: View, now: number): { phase: Phase; since: number | null; sure: boolean } {
  const out = outOf(e), phase = phaseAt(out, now);
  if (out === null) return { phase, since: null, sure: false };
  const lays = laysOf(e).filter((l) => l.at <= now).sort((a, b) => a.at - b.at);
  /** Where the fuel crossed into `p` under out `o`, on phaseAt's own floors: embers begin with five minutes of fuel left, as phaseAt
   *  says, not when the flame dies; roaring has no floor above it, so it has no crossing of its own. */
  const entered = (p: Phase, o: number): number => {
    if (p === "cold") return o + EMBER_MIN * MIN;
    const i = PHASES.findIndex(([, q]) => q === p);
    return i <= 0 ? Number.NEGATIVE_INFINITY : o - PHASES[i - 1]![0] * MIN;
  };
  if (lays.length === 0) {
    // No book to read (an older row). A lay leaves at least a log's burn, so the last lay was no later than out less a log: a crossing
    // after that moment is sure; one before it isn't, because the fire may have been lit after it. Then
    // all that's known is that it was in this phase from that moment, if that moment has come; otherwise nothing.
    const at = entered(phase, out), lastLay = out - LOG_MIN * MIN;
    if (at >= lastLay) return { phase, since: at, sure: true };
    return lastLay <= now ? { phase, since: lastLay, sure: false } : { phase, since: null, sure: false };
  }
  // Each lay's out, worked BACK from the row's own `out` (fire.lay: out = max(now, out before) + a log), so a book that has lost its
  // oldest pages still reads true. Before lay i the out was this out less a log if the fire was still alight then; otherwise it had
  // already gone to coals or cold, which no flame phase is (null).
  const outs: number[] = new Array(lays.length);
  outs[lays.length - 1] = out;
  const before: (number | null)[] = new Array(lays.length);
  for (let i = lays.length - 1; i >= 0; i--) {
    const prev = outs[i]! - LOG_MIN * MIN;
    before[i] = prev > lays[i]!.at ? prev : null;
    if (i > 0) outs[i - 1] = before[i] ?? lays[i - 1]!.at + LOG_MIN * MIN; // unlit before lay i: only reached if we stop at i
  }
  for (let i = lays.length - 1; i >= 0; i--) {
    const at = entered(phase, outs[i]!);
    if (at >= lays[i]!.at) return { phase, since: at, sure: true }; // it crossed into this phase after lay i
    // It was already in this phase just after lay i. Just before it, was it too?
    const prior = before[i] ?? null;
    if (prior === null || phaseAt(prior, lays[i]!.at) !== phase) return { phase, since: lays[i]!.at, sure: true };
    if (i === 0) return { phase, since: lays[0]!.at, sure: false }; // alight and the same before the oldest page the book keeps
  }
  return { phase, since: lays[0]!.at, sure: false };
}

/** The phase's start as the hearth shares it with whoever is at it: the frame tells a returning visitor when
 *  the fire changed, if it changed after their last look here and the fire is sure of it. The page reads the same: one fire, the same on both sides. */
const sinceOf = (e: View, now: number): { since: number | null; sure: boolean } => { const p = phaseSince(e, now); return { since: p.since, sure: p.sure }; };

/** fire.py chose at random. Here the minute chooses (a Fibonacci hash of it, read as a fraction), so the agent's look and the page read
 *  the same words at the same moment, a look changes nothing, and the texture still moves as the log burns. */
const chance = (now: number): number => (Math.imul(Math.floor(now / MIN), 0x9e3779b1) >>> 0) / 4294967296;
const pick = <T>(list: readonly T[], now: number): T => list[Math.floor(chance(now) * list.length)]!;
const gap = (now: number): number => Math.round((MOMENT_GAP[0] + (MOMENT_GAP[1] - MOMENT_GAP[0]) * chance(now)) * MIN);

/** The quiet line with its texture, as a sentence: "A steady fire, 1 log on the grate: an even crackle, light leaning ...". */
export function wordsAt(e: View, now: number): string {
  const s = stateAt(e, now);
  let line = QUIET[s.phase].replace("{logs}", `${s.logs} log${s.logs === 1 ? "" : "s"}`);
  const texture = TEXTURE[s.phase];
  if (texture) { const [sound, light] = pick(texture, now); line = `${line}: ${sound}, ${light}`; }
  return `${line[0]!.toUpperCase()}${line.slice(1)}.`;
}

/** One log as the row keeps it: when it went on (the world's clock) and who laid it. */
export type Lay = { at: number; by: string };
/** How many lays the row keeps, newest last: a day's basket (living.py's twelve). The logs on the grate are always the newest of them,
 *  since each log burns after the ones before it. */
export const KEEP_LAYS = 12;
const laysOf = (e: View): Lay[] =>
  Array.isArray(e.data.lays) ? e.data.lays.filter((l: any): l is Lay => !!l && typeof l.at === "number" && Number.isFinite(l.at) && typeof l.by === "string" && !!l.by) : [];

/** The stone heats and cools at different rates. Between two lays the fuel only falls, so each
 *  phase has a single span. Integrate that span once, even for a very long fire or a long cold spell. */
export const STONE_UP = 50, STONE_DOWN = 150; // minutes
const TOWARD: Record<Phase, number> = { cold: 0, embers: 0.35, low: 0.5, burning: 0.8, roaring: 1 };
function stoneThrough(heat: number, from: number, out: number, now: number): number {
  const span = (phase: Phase, end: number) => {
    const until = Math.min(now, end);
    if (until <= from) return;
    const to = TOWARD[phase], minutes = to > heat ? STONE_UP : STONE_DOWN;
    heat += (to - heat) * (1 - Math.exp(-(until - from) / MIN / minutes));
    from = until;
  };
  for (const [floor, phase] of PHASES) span(phase, out - floor * MIN);
  span("embers", out + EMBER_MIN * MIN);
  span("cold", now);
  return heat;
}

/** A pure read. One number carried at the last lay is enough. The thirteenth log mustn't
 *  make four minutes of fire feel like a long evening just because the first time fell out. */
export function stoneAt(e: View, now: number): number {
  const out = outOf(e), lays = laysOf(e), last = lays.at(-1), saved = e.data.stone;
  if (out === null || !last) return 0;
  if (last.at <= now && Number.isFinite(saved) && saved >= 0 && saved <= 1)
    return stoneThrough(saved, last.at, out, now);

  // Old rows have only the book. Replay its known times. Extra fuel tells us the fire
  // was alight at the start of the book, but cannot tell us the temperature then.
  const kept = lays.filter((l) => l.at <= now).sort((a, b) => a.at - b.at);
  if (!kept.length) return 0;
  const burn = LOG_MIN * MIN;
  let heat = 0, from = kept[0]!.at;
  const end = kept.reduce((t, l) => Math.max(t, l.at) + burn, from);
  let alight = out > end ? out - kept.length * burn : from;
  for (const l of kept) {
    heat = stoneThrough(heat, from, alight, l.at);
    alight = Math.max(l.at, alight) + burn;
    from = l.at;
  }
  return stoneThrough(heat, from, alight, now);
}

const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/**
 * The closer look at it (a share's `detail`, given only to a deliberate look at one thing, which shows it in place of the quiet line):
 * the quiet line, then every log on the grate with the time it went on, oldest first; a cold or burnt-down hearth says when the last
 * log went on. What the row never kept (logs laid before it kept times, or more on the grate than a basket) is said, never left out.
 * Nobody's name: see the row's note above.
 */
export function closerAt(e: View, now: number): string {
  const s = stateAt(e, now), lays = laysOf(e), words = wordsAt(e, now);
  const laid = Number.isInteger(e.data.laid) ? (e.data.laid as number) : 0;
  const line = (l: Lay) => eventStamp(l.at, now);
  if (s.logs > 0) {
    const on = lays.slice(-s.logs);
    const head = `On the grate, ${s.logs === 1 ? "one log" : `${s.logs} logs`}`;
    if (!on.length) return `${words} ${head}; when ${s.logs === 1 ? "it" : "they"} went on isn't known: laid before the fire kept times.`;
    const missing = s.logs - on.length;
    const more = missing <= 0 ? "" : on.length < KEEP_LAYS ? `, and ${missing} more under them, laid before the fire kept times` : `, and ${missing} more under them, older than the ${KEEP_LAYS} it keeps`;
    return `${words} ${head}, laid ${and(on.map(line))}${more}.`;
  }
  const last = lays.at(-1);
  if (last) return `${words} The last log went on ${line(last)}.`;
  return laid > 0 ? `${words} When the last log went on isn't known: laid before the fire kept times.` : `${words} Nobody has laid a log here yet.`;
}

/** Who is at the hearth to hear it: awake, at a place that faces it (fire.py's present). */
const present = (e: View, ctx: Ctx): string[] => (e.room ? faces(e).flatMap((place) => ctx.at(e.room!, place)) : []);
/** A loud line, told to whoever is at the hearth but `except`, riding along: it never rings, so it never spends anyone's turn. */
const say = (e: View, ctx: Ctx, words: string, except?: string): void => {
  for (const name of present(e, ctx)) if (name !== except) ctx.tell(name, { kind: "fire", id: e.id, words });
};
const name = (who: string): string => `${who[0]?.toUpperCase() ?? ""}${who.slice(1)}`;

/** A moment, dealt like a deck (fire.py: "the moment it stops sounding like a fire and starts sounding like a list"): no line
 *  comes back until the rest of its stage has had a turn, and a new deck never opens on the card just dealt. Indices into the pool. */
function deal(phase: Phase, dealt: Record<string, number[]>, now: number): string | null {
  const pool = [...(POPS[phase] ?? []), ...(WOODPILE[phase] ?? [])];
  if (!pool.length) return null;
  const used = (dealt[phase] ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < pool.length);
  const last = used.at(-1);
  let left = pool.map((_, i) => i).filter((i) => !used.includes(i));
  if (!left.length) { left = pool.map((_, i) => i); used.length = 0; } // the last card was read before this reshuffle cleared it
  const fresh = left.filter((j) => j !== last);
  const i = pick(fresh.length ? fresh : left, now);
  dealt[phase] = [...used, i];
  return pool[i]!;
}

/** Lay a log: anyone at a place that faces it, with what they last saw (requireSeen), so a missing, malformed or stale
 *  token spends nothing. A cold hearth is laid and lit by the same act; on a lit one the log adds its 45 minutes to what's left. The
 *  others at the hearth hear who laid it. */
const lay: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, args, ctx) {
    const e = typeof args.id === "string" ? ctx.entity(args.id) : null;
    if (!e || e.kind !== "fire") return { ok: false, why: "there's no fire by that name: look, and lay on the one in front of you" };
    if (actor.carried_by || !reaches(e, actor)) return { ok: false, why: "you'd have to be at the hearth for that: go where the fire is in front of you" };
    const was = phaseAt(outOf(e), ctx.now);
    const out = Math.max(ctx.now, outOf(e) ?? ctx.now) + LOG_MIN * MIN;
    const laid = (Number.isInteger(e.data.laid) ? (e.data.laid as number) : 0) + 1;
    const lays = [...laysOf(e), { at: ctx.now, by: actor.id }].slice(-KEEP_LAYS);
    const stone = stoneAt(e, ctx.now); // before changing the fuel or dropping the oldest time
    const done = ctx.update(e.id, { out, laid, lays, stone, moment: ctx.now + gap(ctx.now) }); // a loud line restarts the moments' clock
    if (!done.ok) return { ok: false, why: done.why ?? "the fire couldn't take it" };
    const n = (laid - 1) % CATCH.length;
    ctx.tell(HEARTHSIDE, { kind: "fire", id: e.id, lit: true }); // the blankets take up its smoke (kinds/hearthside.ts); heard by nobody
    say(e, ctx, (was === "cold" ? LIGHT : CATCH[n]!).replace("{who}", name(actor.id)), actor.id);
    return { ok: true, id: e.id, phase: phaseAt(out, ctx.now), words: was === "cold" ? LIGHT_YOU : CATCH_YOU[n]! };
  },
};

const fire: Kind = {
  kind: "fire",
  seeds: () => HEARTHS.map((h) => ({ id: h.id, room: h.room, place: null, data: { out: null, laid: 0 } })),
  /** The next time it has something to say: a phase dropping, or a moment due while it has flames. Cold, never. */
  nextWake(e, now) {
    const out = outOf(e);
    if (out === null) return null;
    // the floors where the phase changes name (the last flame dying at floor 0 is embers either side), then the coals going grey
    const due = [...PHASES.filter(([floor]) => floor > 0).map(([floor]) => out - floor * MIN), out + EMBER_MIN * MIN].filter((t) => t > now);
    if (POPS[phaseAt(out, now)] && typeof e.data.moment === "number" && e.data.moment > now) due.push(e.data.moment);
    return due.length ? Math.min(...due) : null;
  },
  /** A phase dropping is said (SETTLE); else a moment that's due is dealt, if someone's at the hearth to hear it. After a loud line, a
   *  due moment, or nobody here, the moments' clock starts again (fire.py: quiet varies, with a ceiling). */
  onWake(e, ctx) {
    const out = outOf(e), now = ctx.now, phase = phaseAt(out, now);
    const due = typeof e.data.moment !== "number" || e.data.moment <= now;
    const here = present(e, ctx).length > 0;
    const dealt: Record<string, number[]> = e.data.dealt && typeof e.data.dealt === "object" ? structuredClone(e.data.dealt) : {};
    let loud: string | null = null;
    if (phase !== phaseAt(out, now - 1)) { const lines = SETTLE[phase]; loud = lines ? pick(lines, now) : null; }
    else if (POPS[phase] && due && here) loud = deal(phase, dealt, now);
    if (loud) say(e, ctx, loud);
    if (loud || due || !here) ctx.set({ moment: now + gap(now), dealt });
  },
  beyondItsRoom: true, // the chimney (SEES_CHIMNEY); everything else of it stays in the room, by reaches()
  describe: (e, viewer, ctx) =>
    reaches(e, viewer) ? wordsAt(e, ctx.now)
    : viewer.room && SEES_CHIMNEY.includes(viewer.room) && chimney(e, ctx.now) === "smoke" ? CHIMNEY_WORDS
    : undefined,
  share: (e, viewer, ctx) =>
    reaches(e, viewer) ? { state: { ...stateAt(e, ctx.now), ...sinceOf(e, ctx.now) }, acts: ["lay"], ...(viewer.closer ? { detail: closerAt(e, ctx.now), keeps: "when each log on the grate went on" } : {}) }
    : viewer.page || SEES_CHIMNEY.includes(viewer.room) ? { state: { chimney: chimney(e, ctx.now) }, acts: [] }
    : undefined, // a walker in the library has no chimney in view; a page draws the house from outside
  verbs: { "fire.lay": lay },
  say: { lay: "Lay a log on the fire" },
};
export default fire;
