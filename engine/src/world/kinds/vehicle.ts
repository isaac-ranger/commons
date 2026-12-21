/**
 * The vehicle kind, and the Verdemere (world server). Her laws are interaction/boat-laws.ts, unchanged; this holds her
 * in the world. The human behind this repository: "Just create the space elevator or some other method": a vehicle is a chart and a state, so this is written
 * for one and doesn't assume she's the last.
 *
 * Where she is: on her chart, in her data (`at`, `leg`). On the walks, her row's room and place: the ground she lies against (the chart's
 * `shore`) when she's alongside there, else `verdemere/<chart place>`, or `verdemere/<edge>` under way. So you can only board where she
 * really is, and the people aboard at the berth are seen from the bank.
 * Who's aboard: `carried_by` on their bodies and nowhere else. The laws' `people` is filled from it for each act, never saved.
 * What moves her with nobody acting: nextWake is the end of a sailed leg. A rowed leg has no clock: the crew moves her.
 * What's kept: her log names who only while a voyage is open. Tying up ends it: unsigned entries lose their name and her row forgets who
 * had the helm. Only what's signed on purpose keeps a name.
 * Wind and fog are read from what the feeds last wrote (entities `wind` and `fog`, `data.reading`). No feed yet means unread, and she's rowed.
 */
import { SEA_CHART as chart } from "../../../../interaction/base-house-built-in.ts";
import { fogOf } from "../../../../tools/island.ts";
import { agedWind, boatLaws, Refused, type Chart, type State } from "../../../../interaction/boat-laws.ts";
import { deckCall } from "../deck-call.ts";
import { atBlades, looked } from "./sea-way.ts";
import type { Ctx, Kind, Verb, View } from "../core.ts";

const CHART = chart as unknown as Chart;
const ID = "verdemere";
const ISLAND_ENTITY = "verdemere-island";
const ROOM = "island";
/** How long an empty Verdemere rests unmanned at Two Quills (with nobody awake ashore or aboard) before the tide brings her back to berth. */
export const EMPTY_BOAT_TIDE_MS = 10 * 60_000;

const lawsFor = (ctx: Ctx) => boatLaws({
  chart: CHART,
  now: () => ctx.now,
  wind: () => { const r = ctx.entity("wind").data?.reading; return r ? agedWind(r, ctx.now) : null; },
  fog: () => {
    const f = ctx.entity("fog").data?.reading;
    return fogOf(f ? { properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } } : null, ctx.now);
  },
});
const stateOf = (e: View, ctx: Ctx): State => ({ ...(e.data as State), people: Object.fromEntries(ctx.riders(e.id).map((n) => [n, "aboard" as const])) });
const shoreOf = (place: string | null) => {
  const [room, at] = (place ? CHART.places[place]?.shore : undefined)?.split("/") ?? [];
  return room && at ? { room, place: at } : null; // a shore that isn't "room/place" is no shore: she stays in her own room
};
/** Where she is on the walks. One rule, read after every act and wake. */
function spotOf(s: State): { room: string; place: string } {
  if (s.leg) return { room: ROOM, place: s.leg.edge };
  return (s.alongside ? shoreOf(s.at) : null) ?? { room: ROOM, place: s.at! };
}
function fresh(): Record<string, unknown> {
  return { version: 0, at: CHART.home, leg: null, tied: true, bridge: "lowered", alongside: true, bound_for: null, last: null };
}

/** Arrival stays in everybody's news. Only the current helm needs to make the next choice. */
function toldArrived(s: State, ctx: Ctx): void {
  for (const who of ctx.riders(ID)) {
    const call = deckCall(s, who);
    ctx.tell(who, { kind: "arrived", who: ID, place: s.at, deckBell: call?.key,
      words: `The Verdemere has come to ${CHART.places[s.at!]!.name}.` }, { ring: !!call });
  }
}
/** Write her down: data without `people`, and her row where she now is (riders follow, in the core). */
function keep(e: View, s: State, ctx: Ctx, own: boolean): void {
  const { people: _people, ...data } = s;
  const to = spotOf(s);
  if (to.room !== e.room || to.place !== e.place) ctx.move(e.id, to);
  if (own) ctx.set(data); else ctx.update(e.id, data);
}

type Opts = { what?: string; rowIt?: boolean };
/** One move by someone: the door's checks, her laws, then what follows from them. */
function act(verb: string, actor: View, ctx: Ctx, o: Opts = {}, saw?: unknown): any {
  const e = ctx.entity(ID);
  if (!e.room) return { ok: false, why: "there's no boat in the world" };
  const aboard = actor.carried_by === e.id;
  if (verb === "aboard") {
    if (!aboard && (actor.room !== e.room || actor.place !== e.place)) return { ok: false, why: `she isn't where you are; she's at ${e.room}/${e.place}` };
  } else if (!aboard) return { ok: false, why: "you aren't aboard her" };

  const laws = lawsFor(ctx);
  const before = stateOf(e, ctx);
  const settled = laws.settle(before);
  const commutes = verb === "pull" || verb === "ship";
  if (saw !== undefined && !commutes && Number(saw) !== settled.version) return { ok: false, stale: true, why: `you saw her at v${saw}; it's v${settled.version} now. Read her again before you move her.`, version: settled.version };
  const label = o.what ? `${verb} ${o.what}` : verb;
  let moved: { s: State; said: string };
  try { moved = laws.move(before, settled, verb, o.what ?? "", { by: actor.id, rowIt: o.rowIt, act: label }); }
  catch (err) {
    if (err instanceof Refused) return { ok: false, why: err.message, version: settled.version };
    throw err;
  }
  const next = laws.settle(moved.s);

  // The bodies: only the actor's own, only through the core's two doors.
  if (verb === "aboard") { const r = ctx.board(e.id); if (!r.ok) return r; }
  if (verb === "ashore") {
    const r = ctx.alight(); // where her row is, and that's the shore when she's alongside: the kind doesn't get to say
    if (!r.ok) return r;
  }

  // Tying up ends the voyage: her row forgets who, and so does her log.
  const ended = verb === "tie";
  const written: State = ended ? { ...next, voyage: null, helm: null, last: null, bound_for: null }
    : next.tied && !next.voyage ? { ...next, helm: null, last: null, bound_for: null } : next;
  if (!settled.tied || written.voyage || !written.tied || ended) ctx.shipsLog.add({ who: actor.id, act: verb, at: laws.where(next), ms: ctx.now, words: o.what ?? null });
  if (ended) ctx.shipsLog.endVoyage();
  keep(e, written, ctx, false);

  // Tell once on opening the stroke, including before the first pull and after turning around.
  // Other people's pulls leave its token alone. The last pull is a landing, never another oar.
  if (before.leg && !settled.leg) toldArrived(settled, ctx);
  const was = settled.leg?.stroke, now = moved.s.leg?.stroke;
  if (was && now && now.done > was.done && verb !== "return") {
    for (const n of ctx.riders(ID)) ctx.tell(n, { kind: "stroke", by: actor.id, done: now.done, of: now.of, words: moved.said });
  }
  if (next.leg?.stroke) {
    for (const n of laws.waitingOn(next)) {
      const call = deckCall(next, n);
      if (call && deckCall(settled, n)?.key !== call.key) ctx.tell(n, {
        kind: "oar", done: call.stroke - 1, of: call.total, deckBell: call.key,
        words: `The stroke waits on your oar. Stroke ${call.stroke} of ${call.total}.`,
      }, { ring: true });
    }
  }
  if (settled.leg && !next.leg) toldArrived(next, ctx);
  // A new leg, or the same one on a new wind: the water on the way starts watching for its stretches (sea-way.ts). It's only a word to a row of the world's own.
  if (next.leg && (!settled.leg || settled.leg.edge !== next.leg.edge || settled.leg.speed_ms !== next.leg.speed_ms) && ctx.entity("afloat").kind === "sea-way") ctx.tell("afloat", { kind: "leg" });

  // Notify Verdemere island on expedition lifecycle & beach-company changes.
  if (ctx.entity(ISLAND_ENTITY).kind === "verdemere") {
    if (verb === "land" && written.at === "two-quills" && written.alongside) {
      ctx.tell(ISLAND_ENTITY, { kind: "expedition-open" });
    } else if (ended && written.at === CHART.home) {
      ctx.tell(ISLAND_ENTITY, { kind: "expedition-close" });
    } else if ((verb === "ashore" || verb === "aboard" || verb === "course") && (before.at === "two-quills" || written.at === "two-quills")) {
      ctx.tell(ISLAND_ENTITY, { kind: "company-changed" });
    }
  }

  const detail = atBlades(written);
  return { ok: true, said: moved.said, words: [laws.describe(written), detail].filter(Boolean).join("\n"), open: laws.open(written, actor.id), version: written.version };
}

/** Bring a wholly unmanned boat at Two Quills gently home on the tide if nobody is awake ashore or aboard. Anyone aboard stays in command. */
function maybeBringEmptyBoatHome(e: View, ctx: Ctx, own: boolean): boolean {
  const s = stateOf(e, ctx);
  if (s.leg || s.at !== "two-quills") return false;
  if (ctx.riders(ID).length > 0) return false; // anyone aboard always stays in command
  const awakeAshore = ctx.here(ROOM).filter((who) => ctx.entity(who).carried_by !== ID);
  if (awakeAshore.length > 0) return false;
  const home: State = {
    ...(fresh() as unknown as State),
    version: s.version + 1,
    people: {},
  };
  ctx.shipsLog.add({ who: ID, act: "tide-home", at: CHART.home, ms: ctx.now, words: "Empty at Two Quills; the tide brought her gently back to her berth." });
  ctx.shipsLog.endVoyage();
  keep(e, home, ctx, own);
  if (ctx.entity(ISLAND_ENTITY).kind === "verdemere") ctx.tell(ISLAND_ENTITY, { kind: "expedition-close" });
  return true;
}

/** Her open verbs as act names: "course-for <end>" is the act course-for, every "course <edge>" is the one act course, "relieve <seat>"
 *  is relieve. What each takes is said in the open list itself, and in a refusal. */
export function actsFrom(open: string[]): string[] {
  const out: string[] = [];
  for (const o of open) {
    const name = o.split(" ")[0]!;
    if (name && !name.includes("/") && !out.includes(name)) out.push(name);
  }
  return out;
}

/** The shared-thing forms of her verbs (`things.act` applies `vehicle.<act>`), the input as a door sends it: `end` for course-for, `edge`
 *  (and `oars`) for course, `seat` for relieve. Each is the very move boat.ts makes, through `act` above. */
function shareVerbs(): Record<string, Verb> {
  const input = (raw: Record<string, unknown>) => (raw.input && typeof raw.input === "object" && !Array.isArray(raw.input) ? raw.input as Record<string, unknown> : raw);
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const v: Record<string, Verb> = {
    "vehicle.aboard": { seen: "rev", run: (a, _r, ctx) => act("aboard", a, ctx) },
    "vehicle.ashore": { seen: "rev", run: (a, _r, ctx) => act("ashore", a, ctx) },
    "vehicle.pull": { seen: "none", why: stroke, run: (a, _r, ctx) => act("pull", a, ctx) },
    "vehicle.ship": { seen: "none", why: "laying your oar in twice is refused, and it stops no stroke but your own", run: (a, _r, ctx) => act("ship", a, ctx) },
    "vehicle.relieve": { seen: "acts", run: (a, r, ctx) => act("relieve", a, ctx, { what: text(input(r).seat) }) },
    "vehicle.course-for": { seen: "acts", run: (a, r, ctx) => { const end = text(input(r).end ?? input(r).to); return end ? act("course-for", a, ctx, { what: end }) : { ok: false, why: "say where: end=two-quills (the island) or end=berth (home)" }; } },
    "vehicle.course": { seen: "acts", run: (a, r, ctx) => { const edge = text(input(r).edge ?? input(r).way); return edge ? act("course", a, ctx, { what: edge, rowIt: !!input(r).oars }) : { ok: false, why: "say which way: edge=<a way out of here>, as her look names them (course <edge>)" }; } },
  };
  for (const name of ["raise", "lower", "untie", "tie", "sail", "return", "trim", "land"]) v[`vehicle.${name}`] = { seen: "acts", run: (a, _r, ctx) => act(name, a, ctx) };
  return v;
}

const stroke = "a pull retried on the same stroke does nothing, and after it landed it's the next stroke's, which waits on the crew and stops at the leg's end (boat-laws.test.ts)";
const plain = (verb: string) => ({ seen: "acts" as const, run: (a: View, args: Record<string, unknown>, ctx: Ctx) => act(verb, a, ctx, {}, args.saw) });

const vehicle: Kind = {
  kind: "vehicle",
  seeds: () => [{ id: ID, room: "river", place: "bank", data: fresh() }],
  nextWake(e, now) {
    const s = e.data as State & { empty_check_at?: number };
    const l = s.leg;
    if (l) {
      if (l.stroke) return null; // the crew moves her, not the clock
      return Math.ceil(l.started_ms + (CHART.edges[l.edge]!.metres / l.speed_ms) * 1000);
    }
    if (s.at === "two-quills" && typeof s.empty_check_at === "number") return s.empty_check_at;
    return null;
  },
  onWake(e, ctx) {
    const laws = lawsFor(ctx);
    const before = stateOf(e, ctx);
    if (!before.leg) {
      // Clear empty_check_at first so we never spin, then bring her home if unmanned and beach is empty.
      if ((e.data as any).empty_check_at !== undefined) ctx.set({ empty_check_at: null });
      maybeBringEmptyBoatHome(e, ctx, true);
      return;
    }
    const s = laws.settle(before);
    if (s.leg) return;
    keep(e, s, ctx, true);
    toldArrived(s, ctx);
    if (s.voyage) ctx.shipsLog.add({ who: ID, act: "came in", at: s.at, ms: ctx.now });
  },
  onEvent(e, ev, ctx) {
    const kind = ((ev as any)?.world?.kind ?? (ev as any)?.kind) as string | undefined;
    if (kind === "empty-tide") {
      if (!maybeBringEmptyBoatHome(e, ctx, true)) {
        // Not empty yet; schedule one calm follow-up check if still sitting at two-quills.
        const s = e.data as State;
        if (!s.leg && s.at === "two-quills") ctx.set({ empty_check_at: ctx.now + EMPTY_BOAT_TIDE_MS });
      }
    }
  },
  /** Beside her, her first line; from anywhere else, nothing. Who's aboard is for those aboard to read. */
  describe(e, viewer, ctx) {
    if (viewer.room !== e.room || viewer.place !== e.place) return undefined;
    const laws = lawsFor(ctx);
    const first = laws.describe(laws.settle(stateOf(e, ctx))).split("\n")[0];
    // Aboard at a berth or a landing, the look is the shore's, so it says whose deck you're on (at the berth: "The north
    // bank, by the boathouse" and its footpaths, and not a word that she was under them).
    return ctx.entity(viewer.who)?.carried_by === ID ? `You're aboard her. ${first}` : first;
  },
  /** Beside her or aboard: what she offers this reader, so the agent's door and the page can act on her as on any shared thing (the
   *  door had no way aboard; earlier crossings used tools/boat.ts). Someone on the bank
   *  is offered only to come aboard; the rest are hers to do from aboard. Each is a `vehicle.<act>` below, the same move as boat.ts. */
  share(e, viewer, ctx) {
    const aboard = ctx.entity(viewer.who)?.carried_by === ID;
    if (!aboard && (viewer.room !== e.room || viewer.place !== e.place)) return undefined;
    const laws = lawsFor(ctx), s = laws.settle(stateOf(e, ctx));
    const acts = actsFrom(laws.open(s, viewer.who)).filter((a) => (aboard ? a !== "aboard" : a === "aboard"));
    return { state: { name: "the Verdemere", aboard, version: s.version }, detail: laws.describe(s), acts };
  },
  verbs: {
    ...shareVerbs(),
    aboard: { seen: "rev", run: (a, _args, ctx) => act("aboard", a, ctx) },
    ashore: { seen: "rev", run: (a, _args, ctx) => act("ashore", a, ctx) },
    pull: { seen: "none", why: stroke, run: (a, _args, ctx) => act("pull", a, ctx) },
    ship: { seen: "none", why: "laying your oar in twice is refused, and it stops no stroke but your own", run: (a, _args, ctx) => act("ship", a, ctx) },
    relieve: { seen: "acts", run: (a, args, ctx) => act("relieve", a, ctx, { what: String(args.seat ?? "") }, args.saw) },
    "boat.raise": plain("raise"),
    "boat.lower": plain("lower"),
    "boat.untie": plain("untie"),
    "boat.tie": plain("tie"),
    "boat.sail": plain("sail"),
    "boat.return": plain("return"),
    "boat.trim": plain("trim"), // the wind as it is now, from where she is
    "boat.land": plain("land"),
    "boat.course-for": { seen: "acts", run: (a, args, ctx) => act("course-for", a, ctx, { what: String(args.end ?? "") }, args.saw) },
    "boat.course": { seen: "acts", run: (a, args, ctx) => act("course", a, ctx, { what: String(args.edge ?? ""), rowIt: !!args.oars }, args.saw) },
    "boat.sign-log": {
      seen: "acts",
      run(a, args, ctx) {
        const words = typeof args.words === "string" ? args.words.trim() : "";
        if (a.carried_by !== ID) return { ok: false, why: "the log's aboard her" };
        if (!words) return { ok: false, why: "sign it with what? (words)" };
        const e = ctx.entity(ID), laws = lawsFor(ctx);
        ctx.shipsLog.add({ who: a.id, act: "signed", at: laws.where(stateOf(e, ctx)), ms: ctx.now, words, signed: true });
        return { ok: true, said: `${a.id} signs the log.` };
      },
    },
    "boat.look": {
      seen: "none", why: "it only reads",
      run(a, _args, ctx) {
        const e = ctx.entity(ID);
        if (a.carried_by !== ID && (a.room !== e.room || a.place !== e.place)) return { ok: false, why: "she isn't where you are" };
        const laws = lawsFor(ctx), s = laws.settle(stateOf(e, ctx));
        // This is a standing view. Reading or acknowledging the news cannot consume the horizon.
        const words = [laws.describe(s), atBlades(s), looked(ctx)].filter(Boolean).join("\n");
        return { ok: true, words, waiting: !!s.leg?.stroke && laws.waitingOn(s).includes(a.id), open: laws.open(s, a.id), version: s.version };
      },
    },
    "boat.log": {
      seen: "none", why: "it only reads",
      run(a, args, ctx) {
        if (a.carried_by !== ID) return { ok: false, why: "the log's aboard her" };
        const n = Number(args.n ?? 20);
        return { ok: true, log: ctx.shipsLog.read(Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 20) };
      },
    },
  },
};

export default vehicle;
