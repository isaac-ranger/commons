/**
 * Where each walked place stands on the house's plan (the person walks continuously, we walk place to
 * place, so every place needs a spot). One reader for every way a spot is kept:
 *
 *   - the place's own walk file, in any of the four fields it's kept in today: `at` [x, z, floor] (halls), `position` [x, y, z]
 *     (grounds, on the ground), `plan` [x, y, z] (the ridge, on the ground), `at_m` [x, z] (library: metres from its room's corner);
 *   - else `godot/data/walk/spots.json`, `"room/place": [x, z, floor]`, `{ "at": [x, z, floor], "outside": why }` or
 *     `{ "none": why }`: placeholders written for owners to move, each line its room owner's to change.
 *     The walk file's own field always wins, and an `outside` declared here still holds over it. A walk the plan doesn't reach yet is said once, under `none`: `"upriver": why`,
 *     so a place added to it later needs no line of its own.
 *
 * A walk or place with usePlanHeight stands at its authored y in metres, including on a deck or below the stage.
 * Other outdoor spots follow the drawn terrain.
 *
 * Coordinates are house_layout.json's: metres, x east, z south, a room's x, z its north-west corner. A spot outside its own
 * room's box says so (`outside: true`), and only by being declared, with a reason, as the porch is: it's never inferred, so a
 * spot that wandered out of its room can't pass for one that's meant to be out. A walk with no box on the plan (the grounds,
 * the ridge) is outside throughout. The halls are their own boxes on the plan (`layout.halls`), and inside. A walk the plan
 * doesn't reach yet says why, with `none` (the brief allows upriver, verdemere and the lighthouse).
 */
import { baseHouseOf } from "./base-house.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listWalks, readSpots, readWalk } from "./walks.ts";

/**
 * `floor` is the storey the plan draws and walks you on: always whole. A place between storeys (the Stair's half-landings,
 * at[2] 0.5 / 1.5) stands on the plan at the storey below, and keeps its true height in `level`, in storeys,
 * for whoever draws a body in height (the drawer reads at[2] x 3.6 m). Only a half storey carries `level` (so the page's
 * whole-floor rule stays one rule).
 */
export type Spot = { name?: string; x: number; z: number; floor: number; y?: number; level?: number; outside?: true; posture?: Posture; seats?: Seat[]; stands?: Seat[]; bends?: Bends };
/** The points a way out of a place passes on the plan, by the way's target as its walk file writes it: [x, z] or [x, z, y] in
 *  metres, y only where the height isn't the floor or the land (a flight of stairs). The page walks them (home/web/built/route.js), so a
 *  body goes up the flight, round the open door, not through the divider. Walked back, reversed.
 *  "cut" instead of points: a way no body can be watched going (a hatch, rungs the house hasn't got); the page leaves and arrives. */
export type Bends = Record<string, ([number, number] | [number, number, number])[] | "cut">;
/** Where someone sits at a place that says "sit": the seat's middle on the plan, and the way a sitter faces (degrees, 0 toward +z,
 *  90 toward +x), and how high it is (h, metres; 0.45 when not said). Read off the room's own build, like the place's point; the
 *  first to arrive takes the first. `exact: true` says h is where the wood is, and the body is to rest right on it (bodies.js): the older
 *  seats' heights were set by eye against a body that sits a few centimetres into them, and stay as they were. `from: [x, z]` is where you come to it from,
 *  for a seat with something in front of it: a bench at a table is climbed into from behind, a chair from its side. */
export type Seat = { at: [number, number]; face: number; h?: number; top?: number; exact?: boolean; from?: [number, number]; lean?: { back: number; legs: number; thighs?: number } };
/** How a body rests at a place, when the place's walk file says (a chair's place "sit", the hammock "lie"): house content, like the
 *  place's point, for the page's bodies. The world never tracks it; a place without one is "stand". */
export type Posture = "sit" | "lie" | "crouch" | "stand";
const POSTURES = new Set(["sit", "lie", "crouch", "stand"]);
const onStorey = (x: number, z: number, level: number): Spot =>
  Number.isInteger(level) ? { x, z, floor: level } : { x, z, floor: Math.floor(level), level };
export type OnPlan = Spot | { none: string };
type Box = { id?: string; x: number; z: number; w: number; d: number; floor: number; floors?: number[] };

export const EDGE = 0.5; // a threshold sits on the wall line
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export function inBox(s: { x: number; z: number }, b: Box, edge = EDGE): boolean {
  return s.x >= b.x - edge && s.x <= b.x + b.w + edge && s.z >= b.z - edge && s.z <= b.z + b.d + edge;
}

/** Every walked place's spot, keyed "room/place". */
export function placesOnPlan(walks: string, layoutFile = baseHouseOf(walks).plan): Record<string, OnPlan> {
  const layout = JSON.parse(readFileSync(layoutFile, "utf8"));
  const boxes = new Map<string, Box>((layout.rooms as Box[]).map((r) => [r.id!, r]));
  const data = readSpots(walks);
  const filled: Record<string, unknown> = data.spots;
  const notYet: Record<string, unknown> = data.none;
  const out: Record<string, OnPlan> = {};
  for (const roomName of listWalks(walks)) {
    const w = readWalk(walks, roomName);
    if (!w) continue;
    const room: string = w.room ?? roomName;
    const box = boxes.get(room);
    for (const [id, p] of Object.entries<any>(w.places ?? {})) {
      const key = `${room}/${id}`;
      const why = notYet[room];
      // The walk's own point wins; a declaration that it stands outside its room (with its reason, in spots.json) still holds
      // when the walk gives the point (the porch's point moved, its reason didn't).
      const mine = own(p, box, (p.usePlanHeight ?? w.usePlanHeight) === true), fill = fromFill(filled[key]);
      const spot = (mine && fill && "outside" in fill ? { ...mine, outside: true as const } : mine) ?? fill ?? (typeof why === "string" && why ? { none: why } : null);
      if (!spot) continue; // no spot and no reason: the test names it
      const placed: OnPlan = "none" in spot || box || room === "halls" ? spot : { ...spot, outside: true };
      const seats = Array.isArray(p.seats) ? p.seats.filter((t: any) => Array.isArray(t?.at) && t.at.length === 2 && t.at.every(Number.isFinite) && Number.isFinite(t.face)).map((t: any) => ({ at: [t.at[0], t.at[1]] as [number, number], face: t.face, ...(Number.isFinite(t.h) ? { h: t.h } : {}), ...(Number.isFinite(t.top) ? { top: t.top } : {}), ...(t.exact === true ? { exact: true } : {}), ...(Array.isArray(t.from) && t.from.length === 2 && t.from.every(Number.isFinite) ? { from: [t.from[0], t.from[1]] as [number, number] } : {}), ...(Number.isFinite(t.lean?.back) && Number.isFinite(t.lean?.legs) ? { lean: { back: t.lean.back, legs: t.lean.legs, ...(Number.isFinite(t.lean.thighs) ? { thighs: t.lean.thighs } : {}) } } : {}) })) : [];
      // a marked place to stand (either end of the hearth), or a fallback at a seat for a body that cannot sit
      const stands = Array.isArray(p.stands) ? p.stands.filter((t: any) => Array.isArray(t?.at) && t.at.length === 2 && t.at.every(Number.isFinite) && Number.isFinite(t.face)).map((t: any) => ({ at: [t.at[0], t.at[1]] as [number, number], face: t.face })) : [];
      const bends = bendsOf(p.bends);
      const posed = !("none" in placed) && POSTURES.has(p.posture) ? { ...placed, posture: p.posture, ...(seats.length ? { seats } : {}), ...(stands.length ? { stands } : {}) } : placed;
      const at = bends && !("none" in posed) ? { ...posed, bends } : posed;
      out[key] = typeof p.name === "string" && p.name && !("none" in at) ? { ...at, name: p.name } : at; // its own name, for a page that offers it
    }
  }
  return out;
}

/** A place's bends, kept only where every point is two or three finite numbers. */
function bendsOf(b: unknown): Bends | null {
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const out: Bends = {};
  for (const [to, pts] of Object.entries(b as Record<string, unknown>))
    if (pts === "cut" || (Array.isArray(pts) && pts.length && pts.every((q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(num)))) out[to] = pts as Bends[string];
  return Object.keys(out).length ? out : null;
}

/** A spot from the place's own walk file, in whichever of the four fields it's kept. */
function own(p: any, box: Box | undefined, usePlanHeight: boolean): Spot | null {
  const v = (a: unknown): a is number[] => Array.isArray(a) && a.every(num);
  if (v(p.at) && p.at.length === 3) return onStorey(p.at[0], p.at[1], p.at[2]);
  if (v(p.position) && p.position.length === 3) return { x: p.position[0], z: p.position[2], floor: 0, ...(usePlanHeight ? { y: p.position[1] } : {}) };
  if (v(p.plan) && p.plan.length === 3) return { x: p.plan[0], z: p.plan[2], floor: 0, ...(usePlanHeight ? { y: p.plan[1] } : {}) };
  if (v(p.at_m) && p.at_m.length === 2 && box) return { x: box.x + p.at_m[0], z: box.z + p.at_m[1], floor: box.floor };
  return null;
}

function fromFill(v: unknown): Spot | { none: string } | null {
  const at = (a: unknown): a is [number, number, number] => Array.isArray(a) && a.length === 3 && a.every(num);
  if (at(v)) return onStorey(v[0], v[1], v[2]);
  if (v && typeof v === "object" && at((v as any).at) && typeof (v as any).outside === "string" && (v as any).outside)
    return { ...onStorey((v as any).at[0], (v as any).at[1], (v as any).at[2]), outside: true };
  if (v && typeof v === "object" && typeof (v as any).none === "string") return { none: (v as any).none };
  return null;
}

/**
 * The fill's placement heuristic, not the page's rule and not a check: straight lines and no walls. walkTo says where walking
 * the straight line from `from` toward `to` leaves you, comparing only the places the current place's ways name. The page's own
 * rule is nextStep with crossingStep, and the check that spots walk true walks through the page's walls: one ruler, the page's.
 * MARGIN is kept equal to the page's STEP_MARGIN.
 */
export const MARGIN = 0.25;
export function walkTo(spot: (k: string) => Spot | null, next: (k: string) => string[], from: string, to: string, steps = 40): string {
  const a = spot(from)!, b = spot(to)!;
  let cur = from;
  for (let i = 0; i <= steps + 5; i++) {
    const t = Math.min(1, i / steps);
    const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    const d = (k: string) => { const s = spot(k)!; return Math.hypot(s.x - p.x, s.z - p.z); };
    const near = next(cur).filter((k) => spot(k)?.floor === a.floor).sort((x, y) => d(x) - d(y))[0];
    if (near && d(near) + MARGIN < d(cur)) cur = near;
  }
  return cur;
}
