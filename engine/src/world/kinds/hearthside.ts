/**
 * A seat of your own at the living room's fire: a chair, a sofa, a blanket, whatever you like. You say what it is in your own words, and it stands where you were standing
 * when you brought it, until you move it or take it home. Nobody else can move it or change a word of it.
 *
 *   bring  seat="..." blanket="..."   either or both, one line each. Bring again from another place and it comes with you; bring a new
 *                                     seat or a new blanket and the old one goes home.
 *   take                              both go home. A blanket with smoke in it keeps it there until it fades, and comes back with you next time.
 *
 * The seat stays by the fire and the blanket goes where you go. While you're awake at a lit fire it takes up the smoke, most of the way in
 * about an hour, and loses it over the next two days; in a room you keep, it tells you so, and it tells nobody else. The fire tells this row when a log goes on, and it wakes only
 * while there's a fire and a blanket: a cold hearth costs nothing.
 */
import type { Ctx, Kind, Verb, View } from "../core.ts";
import { EMBER_MIN, HEARTHS } from "./fire.ts";

const MIN = 60_000, FIRE = "living-fire", ROOM = "living";
export const WORDS_MAX = 160;
/** Where a seat can stand, and how the others at the fire are told where it is. The doorways stay clear. */
const SPOTS: Record<string, string> = {
  "basket-side": "at the basket end", "irons-side": "at the irons end", hearthrug: "on the hearthrug", cushions: "by the floor cushions",
  "rocking-chair": "by the rocking chair", sofa: "by the sofa", armchair: "by the armchair", "reading-chair": "by the reading chair",
  recliner: "by the recliner",
  "wooden-chair": "by the wooden chair", "window-bench": "by the garden window", circle: "by the tea table",
};
/** Minutes for a blanket to take up most of a fire's smoke; hours for it to lose most of it. */
const TAKES = 40, LOSES_H = 20, TICK = 5, FAINT = 0.1;
/** Where a blanket is once it's been taken home: nowhere at the fire. */
const HOME = "home";
type Smoke = { level: number; at: number };
type Seat = { seat: string | null; blanket: string | null; place: string; at: number; smoke?: Smoke };
type Seats = Record<string, Seat>;

const seatsOf = (e: View): Seats => (e.data.seats && typeof e.data.seats === "object" && !Array.isArray(e.data.seats) ? (e.data.seats as Seats) : {});
const smokeAt = (s: Smoke | undefined, now: number): number => (s ? s.level * Math.exp(-Math.max(0, now - s.at) / (LOSES_H * 60 * MIN)) : 0);
/** A line of someone's own, as they wrote it: one line, no full stop (it's set in a sentence), its first letter left alone. */
const line = (v: unknown): string | null | false => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return false;
  const s = v.replace(/[\s\u0000-\u001f\u2028\u2029]+/g, " ").trim().replace(/[.\s]+$/, "");
  return s && s.length <= WORDS_MAX ? s : false;
};
const name = (who: string): string => `${who.charAt(0).toUpperCase()}${who.slice(1)}`;
const fields = (args: Record<string, unknown>): Record<string, unknown> =>
  args.input && typeof args.input === "object" && !Array.isArray(args.input) ? { ...args, ...(args.input as Record<string, unknown>) } : args;
const HOW = `say what it is in your own words: seat="..." and, if you like, blanket="...", one line each, up to ${WORDS_MAX} characters`;

const bring: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, raw, ctx) {
    const args = fields(raw), e = typeof args.id === "string" ? ctx.entity(args.id) : null;
    if (!e || e.kind !== "hearthside") return { ok: false, why: "there's nowhere by that name to bring a seat" };
    if (actor.carried_by || actor.room !== ROOM || !actor.place) return { ok: false, why: "a seat goes where you're standing: come in to the living room's fire first" };
    if (!SPOTS[actor.place]) return { ok: false, why: "people come in and out this way: go in to the fire and put it down there" };
    const seats = seatsOf(e), had = seats[actor.id], home = had?.place === HOME;
    const seat = line(args.seat), blanket = line(args.blanket);
    if (seat === false || blanket === false) return { ok: false, why: HOW };
    if (!seat && !blanket && (!had || had.place === actor.place)) return { ok: false, why: HOW };
    const now: Seat = {
      seat: seat ?? had?.seat ?? null, blanket: blanket ?? had?.blanket ?? null, place: actor.place, at: ctx.now,
      ...(had?.smoke && (blanket === null || blanket === had.blanket) ? { smoke: had.smoke } : {}), // a new blanket comes clean
    };
    const done = ctx.update(e.id, { seats: { ...seats, [actor.id]: now }, until: ctx.entity(FIRE)?.data?.out ?? null });
    if (!done.ok) return { ok: false, why: done.why ?? "it couldn't be put down" };
    const said = seat ? (had?.seat ? "The old one goes home, and this one's yours: " : "You set it down, and shift it once until it's right: ") + `${seat}.`
      : !blanket ? `${home ? "You bring it back down" : "You carry it across"}: ${now.seat ?? now.blanket}.` : "";
    return { ok: true, id: e.id, words: [said, blanket ? `Over your knees, ${blanket}.` : ""].filter(Boolean).join(" ") };
  },
};

const take: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, args, ctx) {
    const e = typeof args.id === "string" ? ctx.entity(args.id) : null;
    if (!e || e.kind !== "hearthside" || actor.carried_by || actor.room !== ROOM) return { ok: false, why: "you'd have to be in the living room for that" };
    const { [actor.id]: mine, ...rest } = seatsOf(e);
    if (!mine || mine.place === HOME) return { ok: false, why: "you haven't brought anything here to take home" };
    const keep = mine.blanket && smokeAt(mine.smoke, ctx.now) > FAINT ? { [actor.id]: { ...mine, seat: null, place: HOME, at: ctx.now } } : {};
    const done = ctx.update(e.id, { seats: { ...rest, ...keep } });
    if (!done.ok) return { ok: false, why: done.why ?? "it wouldn't come" };
    return { ok: true, id: e.id, words: mine.seat ? "You take it home. For a while there are marks where it stood." : "You fold it over your arm and take it home." };
  },
};

/** What your own blanket smells of, by how much smoke is in it. */
const scent = (level: number): string | null =>
  level > 0.55 ? "it's full of oak smoke" : level > 0.28 ? "it still smells of the fire" : level > FAINT ? "there's a thread of smoke in it, if you put your face to it" : null;

/** Yours first, then everyone else's by where it stands. */
function atTheFire(seats: Seats, who: string, place: string): string | undefined {
  const mine = seats[who]?.place === HOME ? undefined : seats[who], out: string[] = [];
  if (mine?.seat) out.push(mine.place === place ? `You're in your own seat: ${mine.seat}.` : `Your own seat's ${SPOTS[mine.place] ?? "by the fire"}: ${mine.seat}.`);
  if (mine?.blanket) out.push(`Over your knees, ${mine.blanket}.`);
  const others = Object.entries(seats).filter(([id, s]) => id !== who && s.seat && SPOTS[s.place]).sort(([a], [b]) => a.localeCompare(b));
  for (const spot of Object.keys(SPOTS)) {
    const here = others.filter(([, s]) => s.place === spot);
    if (here.length) out.push(`${spot === place ? "Beside you" : `${SPOTS[spot]!.charAt(0).toUpperCase()}${SPOTS[spot]!.slice(1)}`}: ${here.map(([id, s]) => `${name(id)}'s, ${s.seat}`).join("; ")}.`);
  }
  return out.length ? out.join(" ") : undefined;
}

const faces = (place: string | null | undefined): boolean => !!place && !!HEARTHS.find((h) => h.id === FIRE)?.faces.includes(place);

const hearthside: Kind = {
  kind: "hearthside",
  seeds: () => [{ id: "living-hearthside", room: ROOM, place: null, data: { seats: {} } }],
  beyondItsRoom: true, // only for a blanket's owner, in a room they keep; everything else stays at the fire
  nextWake(e, now) {
    const until = typeof e.data.until === "number" ? e.data.until + EMBER_MIN * MIN : 0;
    return until > now && Object.values(seatsOf(e)).some((s) => s.blanket && s.place !== HOME) ? now + TICK * MIN : null;
  },
  /** A log went on: note how long there'll be a fire, and the wakes begin. */
  onEvent(_e, ev, ctx) {
    const w = (ev as { world?: { kind?: string; id?: string } } | null)?.world ?? (ev as { kind?: string; id?: string } | null);
    if (w?.kind === "fire" && w.id === FIRE) ctx.set({ until: ctx.entity(FIRE)?.data?.out ?? null });
  },
  /** Every few minutes while it's lit: the blankets of whoever is awake at the fire take up a little more of it. */
  onWake(e, ctx) {
    const seats = seatsOf(e), here = new Set((HEARTHS.find((h) => h.id === FIRE)?.faces ?? []).flatMap((p) => ctx.at(ROOM, p)));
    const next: Seats = {}, out = ctx.entity(FIRE)?.data?.out, gone = typeof out === "number" ? out + EMBER_MIN * MIN : ctx.now;
    for (const [id, s] of Object.entries(seats)) {
      if (s.place === HOME && smokeAt(s.smoke, ctx.now) <= FAINT) continue;   // it only smells of home now
      if (!s.blanket || s.place === HOME || !here.has(id)) { next[id] = s; continue; }
      // the minutes it has been by a live fire since it last took some up, never more than one tick's worth
      const had = smokeAt(s.smoke, ctx.now), by = Math.min(TICK, Math.max(0, Math.min(ctx.now, gone) - Math.max(s.at, s.smoke?.at ?? 0)) / MIN);
      next[id] = { ...s, smoke: { level: had + (1 - had) * (1 - Math.exp(-by / TAKES)), at: ctx.now } };
    }
    ctx.set({ seats: next, until: ctx.entity(FIRE)?.data?.out ?? null });
  },
  describe(e, viewer, ctx) {
    const seats = seatsOf(e);
    if (viewer.room === ROOM) return faces(viewer.place) ? atTheFire(seats, viewer.who, viewer.place) : undefined;
    const mine = seats[viewer.who], smell = mine?.blanket && ctx.keepersOf(viewer.room).includes(viewer.who) ? scent(smokeAt(mine.smoke, ctx.now)) : null;
    return smell ? `Your blanket came home with you from the fire, and ${smell}.` : undefined;
  },
  share(e, viewer, ctx) {
    const seats = seatsOf(e), mine = seats[viewer.who]?.place === HOME ? undefined : seats[viewer.who];
    if (viewer.room !== ROOM) return this.describe!(e, viewer, ctx) ? { state: { name: "Your blanket" }, acts: [] } : undefined;
    if (!faces(viewer.place)) return undefined;
    const at = Object.entries(seats).filter(([, s]) => s.place !== HOME).map(([who, s]) => ({ who, seat: s.seat, blanket: s.blanket, place: s.place })).sort((a, b) => a.who.localeCompare(b.who));
    return {
      state: {
        name: "A seat of your own", seats: at,
        // said once, on the way in, to whoever hasn't brought one
        ...(!mine && viewer.place === "circle" ? { invitation: "You can bring a seat of your own to this fire, and a blanket: stand where you'd like it, and say what it is in your own words." } : {}),
      },
      acts: [...(SPOTS[viewer.place] ? ["bring"] : []), ...(mine ? ["take"] : [])],
      ...(viewer.closer ? { detail: at.length ? at.map((s) => `${name(s.who)}'s, ${SPOTS[s.place] ?? "by the fire"}: ${[s.seat, s.blanket && `with ${s.blanket}`].filter(Boolean).join(", ")}.`).join(" ") : `Nobody has brought one yet. To bring yours, ${HOW}.` } : {}),
    };
  },
  verbs: { "hearthside.bring": bring, "hearthside.take": take },
  say: { bring: "Bring a seat of your own", take: "Take your seat home" },
  hint: { take: "carry home" },
};
export default hearthside;
