/**
 * The water on the way (the human behind this repository: "Imagine being on a boat, falling asleep, and waking at the destination. That's what you
 * have now. ... Don't steal the joy of being on the water on the way."). Words: godot/data/sea/way.json.
 *
 * - Stretches: each open leg has three (leaving, the middle, coming up), in the chart's four fog bands and a night line, so a look under
 *   way says where on the water she is. A back leg reads its partner's stretches (the same water the other way), by her real position.
 * - The day in it: the wind she cast off on (the reading her speed uses, so words and knots agree), and the real light. A rowed leg's
 *   words take no wind. Unread fog says no stretch at all, never a clear day.
 * - Small things to do aboard, which change nothing and still answer: trail a hand, watch the wake, over the side, look back. Over the side
 *   is the sea stones when they have something to say (stonesSaid, one voice); a stone never comes back with a name.
 * - Now and then, something: at most one a crossing, picked from when she cast off, so everyone aboard sees the same one, and only in its
 *   stretch. Most crossings have none. Nothing here changes her course or speed: the laws are boat-laws.ts, untouched.
 * The row is named `afloat` so it sorts ahead of the lamp's (describeFor goes by id): where you are comes first.
 */
import { SEA_CHART as chart, SEA_WAY as way } from "../../../../interaction/base-house-built-in.ts";
import { boatLaws, type Chart, type State } from "../../../../interaction/boat-laws.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import { bandOf, fogOf, type FogBand } from "../../../../tools/island.ts";
import type { Ctx, Kind, View } from "../core.ts";
import { stonesSaid } from "./sea-stones.ts";
import { panesShown } from "./lamp.ts";

const CHART = chart as unknown as Chart;
const BOAT = "verdemere";
const ID = "afloat";
type Stretch = { at: string; words: Record<FogBand, string>; night: string };
const STRETCHES = way.stretches as Record<string, Stretch[]>;
/** The same water the other way: a back leg on one reads the other's stretches. */
export const PARTNER: Record<string, string> = {
  "out-to-sea": "home-to-the-bar", "home-to-the-bar": "out-to-sea",
  "into-the-cove": "out-of-the-cove", "out-of-the-cove": "into-the-cove",
  "down-the-reach": "up-the-reach", "up-the-reach": "down-the-reach",
  "across-the-lake": "up-the-lake", "up-the-lake": "across-the-lake",
  "through-the-cut": "in-through-the-cut", "in-through-the-cut": "through-the-cut",
};
const SEA = new Set(["through-the-cut", "in-through-the-cut", "out-to-sea", "home-to-the-bar", "into-the-cove", "out-of-the-cove"]);
const RIVER = new Set(["down-the-reach", "up-the-reach", "across-the-lake", "up-the-lake"]); // freshwater river & lake legs
const TOWARD_ISLAND = new Set(["across-the-lake", "through-the-cut", "out-to-sea", "into-the-cove"]);
const NEAR_BAR: Record<string, number> = { "out-to-sea": 0, "home-to-the-bar": 2 }; // the stretch by the bar, where the river's in the water
/** Beaufort, as the sea stones use it: under 4 kn is Force 1 and below, ripples; 17 kn and up is Force 5, spray. */
export const CALM_KN = 4, FRESH_KN = 17;
const RISEN_CFS = 30, FLOOD_CFS = 300; // the cove's and the river room's own "risen" and flood

const lawsFor = (ctx: Ctx) => boatLaws({ chart: CHART, now: () => ctx.now, wind: () => null as any, fog: () => fogOf(null, ctx.now) });

/** Where she is on the open water, or null when she isn't out on it. */
export function whereOnTheWater(ctx: Ctx): { leg: string; water: string; f: number; stretch: number; s: State } | null {
  const row = ctx.entity(BOAT) as unknown as { data: State } | null;
  if (!row?.data?.leg) return null;
  const laws = lawsFor(ctx);
  const s = laws.settle(row.data);
  if (!s.leg) return null;
  const p = laws.progress(s);
  if (p.arrived_ms) return null;
  const water = s.leg.back ? PARTNER[s.leg.edge] : s.leg.edge; // turning back: the partner's water, the way she's really going
  if (!water || !STRETCHES[water]) return null;
  const f = Math.min(0.999, Math.max(0, p.fraction));
  return { leg: s.leg.edge, water, f, stretch: f < 1 / 3 ? 0 : f < 2 / 3 ? 1 : 2, s };
}

const light = (now: number) => {
  const s = sunOverYard(now);
  return s.phase === "night" ? "night" : s.elevation_deg > 0 && s.elevation_deg < 10 ? "low" : "day";
};
const fogBand = (ctx: Ctx): FogBand | null => {
  const f = ctx.entity("fog")?.data?.reading;
  return bandOf(fogOf(f ? { properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } } : null, ctx.now));
};
const rowed = (s: State) => !!(s.leg?.stroke || s.leg?.rowed || s.leg?.rowing_why);
/** The wind she cast off on, in three: the same reading her speed was worked from, so the words never disagree with the knots. */
function windClass(s: State): "calm" | "breeze" | "fresh" | "rowed" | null {
  if (rowed(s)) return "rowed";
  const kn = s.leg?.wind?.speed_kn;
  if (!s.leg?.wind?.known || typeof kn !== "number") return null;
  return kn < CALM_KN ? "calm" : kn < FRESH_KN ? "breeze" : "fresh";
}

/** A small number from the crossing's start, the same for everyone aboard and every look. */
const pick = (seed: number, salt: number) => {
  let x = (Math.floor(seed) ^ (salt * 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 2 ** 32;
};
type Something = { id: string; light: string[]; bands: string[]; legs?: string[]; words: string };
/** This crossing's something, if it has one and this is its stretch and its weather; at most one a crossing. */
export function somethingNow(w: NonNullable<ReturnType<typeof whereOnTheWater>>, band: FogBand | null, lit: string): Something | null {
  const seed = w.s.leg!.started_ms;
  if (pick(seed, 1) >= way.somethings.chance) return null;
  const list = way.somethings.list as Something[];
  const one = list[Math.floor(pick(seed, 2) * list.length)]!;
  const at = Math.floor(pick(seed, 3) * 3);
  if (at !== w.stretch || !band) return null;
  if (!one.bands.includes(band) || !one.light.includes(lit === "low" ? "day" : lit) || !(one.legs ? one.legs.includes(w.water) : SEA.has(w.water))) return null;
  return one;
}

/** One near sound or touch per stroke, even in unread fog. A turn puts us on the partner's water. */
export function atBlades(s: State): string | undefined {
  const l = s.leg, k = l?.stroke;
  if (!l || !k) return;
  const water = l.back ? PARTNER[l.edge] ?? l.edge : l.edge;
  const detail = (way.strokes as Record<string, string[]>)[water]?.[k.done];
  return detail ? "At the blades · " + detail : undefined;
}

export function looked(ctx: Ctx): string | undefined {
  const w = whereOnTheWater(ctx);
  if (!w) return undefined;
  const band = fogBand(ctx);
  if (!band) return undefined; // unread fog: no stretch, never a clear day drawn from nothing
  const lit = light(ctx.now);
  const st = STRETCHES[w.water]![w.stretch]!;
  const words = [lit === "night" && (band === "clear" || band === "haze") ? st.night : st.words[band]];
  const wc = windClass(w.s);
  if (wc && wc !== "rowed") words.push(way.wind[wc]);
  if (lit === "low" && (band === "clear" || band === "haze")) words.push(way.light.low);
  const thing = somethingNow(w, band, lit);
  if (thing) words.push(thing.words);
  return words.join(" ");
}

const CHECK_MS = 20_000;
const aboard = (actor: View) => actor.carried_by === BOAT;
const notOut = { ok: false, why: "she isn't out on the open water: this is for under way, between the bar and the island" };

function act(ctx: Ctx, actor: View, what: "trail a hand" | "watch the wake" | "over the side" | "look back") {
  if (!aboard(actor)) return { ok: false, why: "this is for aboard the Verdemere" };
  const w = whereOnTheWater(ctx);
  if (!w) return notOut;
  const lit = light(ctx.now), wc = windClass(w.s) ?? "breeze", band = fogBand(ctx);
  const a = way.acts as any;
  let said: string;
  const along = (a[what].along?.[w.water]?.[w.stretch] as string | undefined) || ""; // where on the water you are (an agent: "the second time you can see the list")
  const cfs = (ctx.entity("river-gauge")?.data?.reading as any)?.cfs;
  if (what === "trail a hand") said = a[what][wc];
  else if (what === "watch the wake") said = lit === "night" ? `${a[what][wc]} ${a[what].night}` : a[what][wc];
  else if (what === "over the side") {
    if (RIVER.has(w.water)) {
      const r = a[what]["on the river"]; // the real river under her: the gauge's level, as the river room reads it
      said = lit === "night" ? a[what].night : typeof cfs !== "number" ? r.unread : cfs >= FLOOD_CFS ? r.flood : cfs >= RISEN_CFS ? r.risen : r.low;
    } else {
      const stones = stonesSaid(w.leg, ctx); // sea stones: still water by day shows the stacks, and it says why when it can't see down
      said = stones ?? (lit === "night" ? a[what].night : a[what][wc === "rowed" ? "calm" : wc]);
      if (NEAR_BAR[w.water] === w.stretch && typeof cfs === "number" && cfs >= RISEN_CFS) said += ` ${a[what].river}`;
    }
  } else {
    const toward = RIVER.has(w.water) ? "on the river" : TOWARD_ISLAND.has(w.water) ? "toward the island" : "toward home";
    said = band ? a[what][toward][band] : "Astern, the water you've come over. The fog's unread, so how far you can see back is too.";
    // Looking back at the tower, close enough to tell the panes apart: the lamp's own panesShown, so it's the lamp's voice, said nearer.
    if (toward === "toward the island" && (band === "clear" || band === "haze")) {
      const panes = panesShown(ctx);
      said += panes.length ? ` Its panes go round: ${panes.length < 2 ? panes[0] : `${panes.slice(0, -1).join(", ")} and ${panes.at(-1)}`}.` : " It turns plain white: nobody's home.";
    }
    if (band !== "clear" && band !== "haze") return { ok: true, said }; // how far back looks is for when you can see back
  }
  if (along && !(what === "look back" && lit === "night")) said += ` ${along}`;
  return { ok: true, said };
}

const verb = (what: Parameters<typeof act>[2]) => ({ seen: "none" as const, why: "looking and touching change nothing aboard", run: (actor: View, _a: unknown, ctx: Ctx) => act(ctx, actor, what) });

export const seaWay: Kind = {
  kind: "sea-way",
  seeds: () => [{ id: ID, room: "island", place: "shingle", data: {} }], // in her room, so a look there asks it
  // The bell, while she's out (a stretch changing is her coming in at a mark, softer). She tells this row when a leg starts. While she's under sail
  // it checks every 20 s and rings whoever's aboard when the stretch changes: twice a leg. A rowed leg's crew has its strokes, and unread fog has no stretch to say.
  nextWake: (e) => (typeof e.data?.check_at === "number" ? e.data.check_at : null),
  onEvent(_e, ev, ctx) {
    if ((ev as any)?.world?.kind !== "leg" && (ev as any)?.kind !== "leg") return;
    const w = whereOnTheWater(ctx);
    ctx.set(w && !rowed(w.s) ? { stretch: `${w.leg}/${w.stretch}`, check_at: ctx.now + CHECK_MS } : { stretch: null, check_at: null });
  },
  onWake(e, ctx) {
    const w = whereOnTheWater(ctx);
    if (!w || rowed(w.s)) { ctx.set({ stretch: null, check_at: null }); return; }
    const key = `${w.leg}/${w.stretch}`;
    if (key !== e.data?.stretch) {
      const words = looked(ctx);
      if (words) for (const who of ctx.riders(BOAT)) ctx.tell(who, { kind: "stretch", words }, { ring: true });
    }
    ctx.set({ stretch: key, check_at: ctx.now + CHECK_MS });
  },
  describe(_e, viewer, ctx) {
    if (viewer.room !== "island") return undefined;
    const w = whereOnTheWater(ctx);
    if (!w || viewer.place !== w.leg) return undefined; // only to someone out there on her leg
    return looked(ctx);
  },
  verbs: {
    "sea.trail-hand": verb("trail a hand"),
    "sea.watch-wake": verb("watch the wake"),
    "sea.over-the-side": verb("over the side"),
    "sea.look-back": verb("look back"),
  },
};

export default seaWay;
