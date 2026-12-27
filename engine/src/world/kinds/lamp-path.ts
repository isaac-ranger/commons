/**
 * The lamp path, in the world: interaction/lamp-path.ts knows the clearings and what each one says; this knows how far
 * round everybody is, and keeps what they leave.
 *
 * The four sides of the path are ordinary places you walk between, so the world already says who comes and who goes. A row stands at each side
 * to feel it (`arrived`), and the lamp's own row holds the count: whoever's here, in quarters. Off the boards you start at nought, always.
 *
 *   round    the whole way round without stopping, either way, up to twelve times. You end where you stood, and somewhere else.
 *   throw    a pebble. What it does is the clearing's business.
 *   catch    one that's still coming down, if you're under it.
 *   keep     a clearing nobody has, past the written ones: a name and some words. One each. Keep it again to change them.
 *   release  the one you keep, from anywhere on the path.
 *
 * Nobody can be lost here: the boards come up to the near side in every clearing, and they only go home.
 */
import { oneLine } from "../../../../interaction/marks.ts";
import { CAUGHT, DOWN, RING, RING_ON_WATER, ROOM, SIDES, canKeep, farRound, hereWords, inkOf, isSide, openGround, clearingAt, roundWords, sideOf, stepTo, throughWords, throwWords, turnOf, wireWords, type Ground, type Kept, type Side } from "../../../../interaction/lamp-path.ts";
import type { Ctx, Kind, Verb, View } from "../core.ts";

export const LAMP = "lamp-path-lamp", NAME = "The lamp";
const sensor = (s: Side) => `lamp-path-${s}`;
/** How long a pebble takes to come down, once round. */
export const SLOW_MS = 3 * 60_000;
export const NAME_MAX = 48, WORDS_MAX = 420, TIMES_MAX = 12;
const LOST_STEP_MS = 5_000, COLOURS_MAX = 4, WALKERS_MAX = 200;

/** `off`: they've stepped off that side of the path. Until they do they're still there, awake or asleep, and the house only tells a kind who's awake. */
type Walker = { q: number; at: number; off?: boolean };
type Pebble = { by: string; q: number; due: number };
type Data = { walkers: Record<string, Walker>; pebbles: number; stars: number; paint: Partial<Record<Side, string[]>>; falling: Pebble[]; heard: { by: string; at: number } | null; rang: number | null; kept: Record<string, Kept> };
const read = (e: View): Data => ({
  walkers: e.data.walkers ?? {}, pebbles: e.data.pebbles ?? 0, stars: e.data.stars ?? 0, paint: e.data.paint ?? {}, falling: e.data.falling ?? [], heard: e.data.heard ?? null, rang: e.data.rang ?? null, kept: e.data.kept ?? {},
});

/** Where somebody standing at `place` is. The step they've just taken may still be on its way to the lamp's row, so it's worked out from the last one kept. */
const quarters = (d: Data, who: string, place: Side): number => stepTo(d.walkers[who]?.q ?? null, place);
const awakeHere = (ctx: Ctx): { who: string; place: Side }[] => SIDES.flatMap((place) => ctx.at(ROOM, place).map((who) => ({ who, place })));
/** Everybody else on the path: the awake where they stand, and whoever nodded off where they were. */
function company(d: Data, who: string, ctx: Ctx): Ground["others"] {
  const up = awakeHere(ctx).map((o) => ({ who: o.who, q: quarters(d, o.who, o.place) })), known = new Set(up.map((o) => o.who));
  const down = Object.entries(d.walkers).filter(([w, x]) => !x.off && !known.has(w) && !ctx.awake(w)).map(([w, x]) => ({ who: w, q: x.q, asleep: true }));
  return [...up, ...down].filter((o) => o.who !== who);
}
function ground(d: Data, who: string, ctx: Ctx): Ground {
  return {
    now: ctx.now, pebbles: d.pebbles, stars: d.stars, paint: d.paint, kept: d.kept,
    falling: d.falling.filter((f) => f.due > ctx.now).map((f) => ({ q: f.q, mine: f.by === who })),
    others: company(d, who, ctx),
  };
}
/** Treading on the drawing leaves your colour on that side, newest on top. */
function trodden(d: Data, who: string, q: number, ctx: Ctx): Partial<Record<Side, string[]>> {
  if (clearingAt(turnOf(q), d.kept).id !== "drawn" || sideOf(q) === "far") return d.paint;
  const side = sideOf(q), ink = inkOf(who, ctx.colours());
  return { ...d.paint, [side]: [ink, ...(d.paint[side] ?? []).filter((c) => c !== ink)].slice(0, COLOURS_MAX) };
}
/** The walkers kept: the newest, if there were ever that many. */
const trimmed = (w: Record<string, Walker>): Record<string, Walker> => {
  const all = Object.entries(w); return all.length <= WALKERS_MAX ? w : Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, WALKERS_MAX));
};

type Args = Record<string, unknown>;
const verb = (run: (at: { who: string; q: number; d: Data; g: Ground }, args: Args, ctx: Ctx) => any): Verb => ({
  seen: "acts", requireSeen: true,
  run(actor, args, ctx) {
    const e = args.id === LAMP ? ctx.entity(LAMP) : null;
    if (!e || actor.carried_by || actor.room !== ROOM || !isSide(actor.place)) return { ok: false, why: "you'd have to be on the path round the lamp for that" };
    const d = read(e), q = quarters(d, actor.id, actor.place);
    return run({ who: actor.id, q, d, g: ground(d, actor.id, ctx) }, args, ctx);
  },
});
const done = (r: { ok: boolean; why?: string }, words: string) => (r.ok ? { ok: true, id: LAMP, words } : { ok: false, why: r.why ?? "it wouldn't" });
/** What they typed, from either door: an act's own words come nested in `input`. */
const said = (args: Args, k: string): unknown => (args[k] ?? (args.input as Args | undefined)?.[k]);
const text = (v: unknown): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

const lampPath: Kind = {
  kind: "lamp-path",
  seeds: () => [{ id: LAMP, room: ROOM, place: null, data: {} }, ...SIDES.map((s) => ({ id: sensor(s), room: ROOM, place: s, data: {} }))],
  /** Somebody stepped onto, or off, one side of the path. */
  onEvent(e, ev, ctx) {
    const w = ((ev as any)?.world ?? ev) as { kind?: string; who?: string } | null, place = e.place;
    if (e.id === LAMP || !w?.who || !isSide(place) || (w.kind !== "arrived" && w.kind !== "left")) return;
    const d = read(ctx.entity(LAMP)), was = d.walkers[w.who];
    if (w.kind === "left") { if (was) ctx.update(LAMP, { walkers: { ...d.walkers, [w.who]: { ...was, at: ctx.now, off: true } } }); return; }
    // Straight on from the side next door is a step round. Anything else is somebody who's been away, and they start from the boards again.
    const onward = was && ctx.now - was.at <= LOST_STEP_MS && sideOf(was.q) !== place;
    const q = stepTo(onward ? was.q : null, place);
    ctx.update(LAMP, { walkers: trimmed({ ...d.walkers, [w.who]: { q, at: ctx.now } }), paint: trodden(d, w.who, q, ctx) });
  },
  nextWake(e) { return e.id === LAMP && read(e).falling.length ? Math.min(...read(e).falling.map((f) => f.due)) : null; },
  /** A pebble comes down, where somebody might be. */
  onWake(e, ctx) {
    if (e.id !== LAMP) return;
    const d = read(e), down = d.falling.filter((f) => f.due <= ctx.now);
    ctx.set({ falling: d.falling.filter((f) => f.due > ctx.now) });
    for (const o of awakeHere(ctx)) if (down.some((f) => turnOf(f.q) === turnOf(quarters(d, o.who, o.place)))) ctx.tell(o.who, { kind: "lamp-path", id: LAMP, words: DOWN });
  },
  describe(e, viewer, ctx) {
    if (e.id !== LAMP || viewer.room !== ROOM || !isSide(viewer.place)) return undefined;
    const d = read(e), q = quarters(d, viewer.who, viewer.place), g = ground(d, viewer.who, ctx);
    return [hereWords(q, g), throughWords(q, g.others)].filter(Boolean).join(" ");
  },
  share(e, viewer, ctx) {
    if (e.id !== LAMP || viewer.room !== ROOM || !isSide(viewer.place)) return undefined;
    const d = read(e), q = quarters(d, viewer.who, viewer.place), g = ground(d, viewer.who, ctx), turn = turnOf(q), c = clearingAt(turn, d.kept);
    const mine = Object.entries(d.kept).find(([, k]) => k.who === viewer.who), theirs = d.kept[String(turn)], free = sideOf(q) !== "far" && canKeep(turn) && (!theirs || theirs.who === viewer.who);
    return {
      state: {
        name: NAME, quarters: q, turn, round: farRound(turn), clearing: c.id, title: theirs?.name ?? null, ground: canKeep(turn) ? openGround(turn).floor : null,
        pebbles: d.pebbles, stars: d.stars, paint: d.paint, rang: d.rang,
        falling: d.falling.filter((f) => f.due > ctx.now).map((f) => ({ q: f.q, mine: f.by === viewer.who, left: Math.round((f.due - ctx.now) / 1000) })), others: g.others.map((o) => ({ ...o, ink: inkOf(o.who, ctx.colours()) })), kept: Object.entries(d.kept).map(([t, k]) => ({ turn: Number(t), name: k.name })), yours: mine ? Number(mine[0]) : null,
      },
      acts: ["round", "throw", ...(g.falling.some((f) => f.q === q) ? ["catch"] : []), ...(free ? ["keep"] : []), ...(mine ? ["release"] : [])],
      detail: wireWords(q),
    };
  },
  verbs: {
    "lamp-path.round": verb(({ who, q, d }, args, ctx) => {
      const way = text(said(args, "way")).toLowerCase(), n = Number(said(args, "times") ?? 1);
      if (way !== "left" && way !== "right") return { ok: false, why: 'say which hand the lamp\'s to be on: way="left" or way="right", and times="3" if you want to go round more than once' };
      if (!Number.isInteger(n) || n < 1 || n > TIMES_MAX) return { ok: false, why: `once to ${TIMES_MAX} times at a go` };
      const by = way === "left" ? n : -n, to = q + by * 4, walkers = { ...d.walkers, [who]: { q: to, at: ctx.now } }, paint = trodden(d, who, to, ctx), after = { ...d, walkers, paint };
      return done(ctx.update(LAMP, { walkers: trimmed(walkers), paint }), `${roundWords(q, by, d.kept)} ${hereWords(to, ground(after, who, ctx))}`);
    }),
    "lamp-path.throw": verb(({ who, q, d, g }, _args, ctx) => {
      const t = throwWords(q, g, d.heard && { at: d.heard.at, mine: d.heard.by === who }, inkOf(who, ctx.colours())), change: Partial<Data> = {};
      if (t.lands === "pebble") change.pebbles = d.pebbles + 1;
      if (t.lands === "star") change.stars = d.stars + 1;
      if (t.lands === "sound") change.heard = { by: who, at: ctx.now };
      if (t.lands === "ring") change.rang = ctx.now;
      // It comes down a step on, the lamp on your left, and never behind the lamp, where it'd be two pebbles.
      if (t.lands === "slow") change.falling = [...d.falling, { by: who, q: sideOf(q + 1) === "far" ? q - 1 : q + 1, due: ctx.now + SLOW_MS }].slice(-5);
      const r = Object.keys(change).length ? ctx.update(LAMP, change) : { ok: true };
      if (r.ok && t.lands === "ring") for (const o of g.others) if (!o.asleep) ctx.tell(o.who, { kind: "lamp-path", id: LAMP, words: clearingAt(turnOf(o.q), d.kept).id === "water" ? RING_ON_WATER : RING });
      return done(r, t.words);
    }),
    "lamp-path.catch": verb(({ who, q, d }, _args, ctx) => {
      const f = d.falling.find((p) => p.q === q && p.due > ctx.now);
      if (!f) return { ok: false, why: "there's nothing coming down just here" };
      const r = ctx.update(LAMP, { falling: d.falling.filter((p) => p !== f) });
      if (r.ok && f.by !== who && awakeHere(ctx).some((o) => o.who === f.by)) ctx.tell(f.by, { kind: "lamp-path", id: LAMP, words: "Somebody's caught your pebble." });
      return done(r, f.by === who ? CAUGHT : `${CAUGHT} It isn't one you threw.`);
    }),
    "lamp-path.keep": verb(({ who, q, d }, args, ctx) => {
      const turn = turnOf(q), had = d.kept[String(turn)], name = text(said(args, "name")), words = text(said(args, "words"));
      if (sideOf(q) === "far") return { ok: false, why: "behind the lamp you're between two of them: step round to one or the other" };
      if (!canKeep(turn)) return { ok: false, why: "this one's always here, for everybody. Go more than five times round, either way, and it's open ground" };
      if (had && had.who !== who) return { ok: false, why: `this one's kept already: “${had.name}”. There are plenty more` };
      if (!name || !words) return { ok: false, why: 'it wants a name and some words of yours: name="..." and words="what somebody finds here"' };
      if (name.length > NAME_MAX || words.length > WORDS_MAX || !oneLine(name) || !oneLine(words)) return { ok: false, why: `a name of ${NAME_MAX} characters at most, and ${WORDS_MAX} for the words` };
      const other = Object.entries(d.kept).find(([t, k]) => k.who === who && t !== String(turn));
      if (other) return { ok: false, why: `you keep one already: “${other[1].name}”, ${farRound(Number(other[0]))}. It's one each, so there's room. Release that one first if you'd sooner have this` };
      return done(ctx.update(LAMP, { kept: { ...d.kept, [String(turn)]: { who, name, words, at: had?.at ?? ctx.now } } }), had ? `You put it the way you want it. It's still “${name}”, and it's still yours.` : `It's yours: “${name}”, ${farRound(turn)}. The lamp burns up a little, the way a lamp does when somebody shuts the door behind them.`);
    }),
    "lamp-path.release": verb(({ who, d }, _args, ctx) => {
      const mine = Object.entries(d.kept).find(([, k]) => k.who === who);
      if (!mine) return { ok: false, why: "you haven't got one" };
      const { [mine[0]]: _gone, ...rest } = d.kept;
      return done(ctx.update(LAMP, { kept: rest }), `You let “${mine[1].name}” go. It'll be open ground when you next go by, and there won't be a mark on it.`);
    }),
  },
  say: { round: "Go the whole way round", throw: "Throw a pebble", catch: "Catch the pebble", keep: "Keep this clearing", release: "Let your clearing go" },
};
export default lampPath;
