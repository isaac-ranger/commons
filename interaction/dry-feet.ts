/**
 * Nobody walks onto the world's water (the human behind this repository: "Lesson: Don't let people
 * walk onto thin ice"). The world moves a body only along authored ways, and until now nothing asked the ground where a way went
 * (a disposable walk to the 1.6 mm rim at (-40, 660) moved both page and agent bodies; a household's own walk,
 * laid over the base at run time, still did). One reader, so the build's check and the world's step can't disagree:
 *
 *   wetLegs   every footstep leg of a set of places and ways that meets a water the world draws, walked as the walker walks it
 *             (route.js routeOf: a way's bends, a seat's front; a cut, which no feet make, is left out, as a boat's legs are):
 *             crossing a shore ring exactly, segment against ring, so no strip is too narrow; for a water that fills
 *             (the sea) the ground's own answer every 25 cm; and standing in one.
 *   wetStep   the world's refusal of one step (whereabouts.ts Rules.step), from the house's own walks, its places on the plan and
 *             its ground (base/ground/world.json), read once for each load of the walks.
 *
 * Ice is never read, so it never grants a step. The only way across is a deck named in DECKS, at the walker's height; none today.
 * The page's own waters (drawn "page" in the ground: the garden's brook, rill, springs, basin and river) have their bridges and
 * stepping stones, which the page's footing carries; they are the page's, not this reader's.
 */
import { existsSync } from "node:fs";
import { loadGroundDoc } from "../engine/src/world/ground-file.ts";
import { groundOf, inRing, type GroundDoc, type XZ } from "../engine/src/world/ground.ts";
import { baseHouseOf } from "./base-house.ts";
import { placesOnPlan } from "./places.ts";
import { allWalks, type WalkOpts } from "./walks.ts";
import { wayGraph } from "./window-map.ts";
// @ts-expect-error a plain module of the page's, the same line the page walks
import { isCut, routeOf } from "../home/web/built/route.js";

/** Decks that carry a footstep over a world water: { name, why, legs: ["room/place -> room/place"] }. None yet. */
export const DECKS: { name: string; why: string; legs: string[] }[] = [];
const FILL_STEP = 0.25;

export type PlanSpot = { x: number; z: number; y?: number; bends?: unknown; outside?: true } | { none: string };
export type Wet = { leg: string; water: string; at: [number, number]; how: "crosses its edge" | "stands in it" };

export function wetLegs(doc: GroundDoc, spots: Record<string, PlanSpot>, graph: Record<string, { room: string; place: string }[]>): Wet[] {
  // a water with a bed of its own has a shore ring, met exactly; a water that fills (the sea) has its shore where the land falls under
  // its level, read off the ground along the line every FILL_STEP (its shores are broad: a beach, a coast)
  const world = doc.waters.filter((w) => w.drawn !== "page"), ground = groundOf(doc);
  const fills = new Set(world.filter((w) => w.bed.kind === "land").map((w) => w.name));
  const pieces = world.filter((w) => !fills.has(w.name)).flatMap((w) => [{ outline: w.outline, holes: w.holes ?? [] }, ...(w.parts ?? []).map((p) => ({ outline: p.outline, holes: p.holes ?? [] }))].map((p) => ({ w: w.name, ...p })));
  const rings = pieces.flatMap((p) => [p.outline, ...p.holes].map((r) => ({ w: p.w, r })));
  const inWater = (x: number, z: number) => pieces.find((p) => inRing(p.outline, x, z) && !p.holes.some((h) => inRing(h, x, z)))?.w ?? null;
  const filled = (x: number, z: number) => { const w = ground.water(x, z)?.name; return w && fills.has(w) ? w : null; };
  const side = (p: XZ, q: XZ, r: XZ) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const meets = (a: XZ, b: XZ, c: XZ, d: XZ) => side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
  const out: Wet[] = [], decked = new Set(DECKS.flatMap((d) => d.legs));
  for (const [from, tos] of Object.entries(graph)) for (const t of tos) {
    const to = `${t.room}/${t.place}`, a = spots[from], b = spots[to], leg = `${from} -> ${to}`;
    if (!a || !b || "none" in a || "none" in b || isCut(spots, from, to) || decked.has(leg)) continue;
    const line: { x: number; z: number }[] = [{ x: a.x, z: a.z }, ...routeOf({ places: spots, keys: [from, to], start: { x: a.x, y: a.y ?? NaN, z: a.z }, stops: [{ x: b.x, y: b.y ?? NaN, z: b.z }] })];
    for (const p of [line[0], line[line.length - 1]]) { const w = inWater(p.x, p.z) ?? filled(p.x, p.z); if (w) out.push({ leg, water: w, at: [p.x, p.z], how: "stands in it" }); }
    for (let i = 0; i + 1 < line.length; i++) {
      const p: XZ = [line[i].x, line[i].z], q: XZ = [line[i + 1].x, line[i + 1].z];
      const lo = [Math.min(p[0], q[0]), Math.min(p[1], q[1])], hi = [Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      let met = false;
      for (const { w, r } of rings) {
        for (let j = 0; j < r.length && !met; j++) {
          const c = r[j], d = r[(j + 1) % r.length];
          if (Math.max(c[0], d[0]) < lo[0] || Math.min(c[0], d[0]) > hi[0] || Math.max(c[1], d[1]) < lo[1] || Math.min(c[1], d[1]) > hi[1]) continue;
          if (meets(p, q, c, d)) { out.push({ leg, water: w, at: [p[0], p[1]], how: "crosses its edge" }); met = true; }
        }
        if (met) break;
      }
      const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / FILL_STEP);
      for (let k = 1; k < n; k++) {
        const x = p[0] + ((q[0] - p[0]) * k) / n, z = p[1] + ((q[1] - p[1]) * k) / n, w = filled(x, z);
        if (w) { out.push({ leg, water: w, at: [x, z], how: "crosses its edge" }); break; }
      }
    }
  }
  return out;
}

/** The house's ground beside its walks (base/ground/world.json), or null where a house has none. */
export function groundOfWalks(walks: string): GroundDoc | null {
  const file = baseHouseOf(walks).ground;
  return existsSync(file) ? loadGroundDoc(file) : null;
}

const seen = new WeakMap<object, Map<string, string>>();
/** Why the world refuses the step from `from` to `to` because it goes onto water, or null. Read once for each load of the walks. */
export function wetStep(walks: string, from: { room: string; place: string }, to: { room: string; place: string }, opts?: WalkOpts): string | null {
  const loaded = allWalks(walks, opts);
  let wet = seen.get(loaded);
  if (!wet) {
    wet = new Map();
    const doc = groundOfWalks(walks);
    if (doc) for (const w of wetLegs(doc, placesOnPlan(walks) as Record<string, PlanSpot>, wayGraph(walks))) {
      if (!wet.has(w.leg)) wet.set(w.leg, `that way goes onto ${w.water}: nobody walks onto the water, however still it looks or however it's frozen`);
    }
    seen.set(loaded, wet);
  }
  return wet.get(`${from.room}/${from.place} -> ${to.room}/${to.place}`) ?? null;
}
