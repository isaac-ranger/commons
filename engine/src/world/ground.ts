/**
 * One ground for the world. The human behind this repository: "It's a pretty big lift. wind, water, ecology, etc. I'm asking
 * for craftsmanship too, so the basic world can have effects that make sense on things not built yet." Before this the land was in
 * seven places that didn't know of each other: the garden's valley, the west hill and the theatre's cut (Godot), the mountain
 * (Blender), the flat country sheet (world.js), and the lake game's own hills. The wind, the water and the life
 * of the world need one answer to "how high is the land here, and is there water on it".
 *
 * So the ground is a document of declared pieces, made in order, and this is its one maker. A piece is a plane, a height grid or a
 * shape; a water is a named shore ring with a still level and a bed. Nothing here knows any hill or pond by name: a place the world
 * has never seen is described by its pieces and answers like any other. Readers in other languages (the page, the lake's Python air) don't make the ground again: they read a pack this
 * module bakes, and a file of shared points holds every reader to it.
 *
 * Axes: house metres, x east, z south, y up (north is -z).
 */

export type XZ = readonly [number, number];
/** How a piece meets what is already made under it: over replaces it, add raises it, max keeps the higher, min the lower. */
export type Op = "over" | "add" | "max" | "min";

interface Said { name: string; note: string }
/** `drawn: "page"`: the page draws this land itself from its own models (the garden, the mountain), so a page building land from
 *  the ground leaves it out where this piece is on top. `soft`, for max and min: within that many metres of each other the two are joined by a fillet, not a crease (a hill rising out of a
 *  plain meets it as hills do). Further apart than `soft` it is exactly the higher (or the lower). */
export type Piece = Said & { soft?: number; drawn?: "page" } & (
  | { kind: "plane"; y: number; outline?: readonly XZ[]; op?: Op }
  /** Heights at grid corners, row k (south from z0) then column i (east from x0); NaN where the grid has no land. Eased between corners. */
  | { kind: "grid"; x0: number; z0: number; cell: number; nx: number; nz: number; heights: ArrayLike<number>; op?: Op }
  /** A straight-sided cone standing on what is under it: `height` at `at`, nothing at `foot` metres out. */
  | { kind: "cone"; at: XZ; height: number; foot: number; op?: Op }
  /** A rounded hill (a Gaussian), as the lake's hills are written: `height` at `at`, falling off over `spread` metres east and south. */
  | { kind: "bump"; at: XZ; height: number; spread: XZ; op?: Op }
);

/** A water's bed: one depth everywhere, depths below its still level on a grid of corners (0 at the shore), or the land itself as
 *  the pieces made it. A water on the land fills only what lies below its level inside its ring: the sea is water off the coast and
 *  dry on a mountain's flank inside the same ring. */
export type Bed =
  | { kind: "flat"; y: number }
  /** A channel: `y` along its middle, rising to its still level at its edge over `banks` metres (a dug river, a cut). */
  | { kind: "channel"; y: number; banks: number }
  | { kind: "land" }
  | { kind: "depths"; x0: number; z0: number; cell: number; nx: number; nz: number; depths: ArrayLike<number> };

export interface Water extends Said {
  /** The shore ring, and any islands in it. A point is inside by the even-odd crossing rule (POINT_RULE). */
  outline: readonly XZ[];
  holes?: readonly (readonly XZ[])[];
  /** More pieces of the same water, each with its own islands: a brook the page draws in several pieces (under each bridge, round
   *  a weir) is one water. A spot is in the water when it is in any piece and none of that piece's holes. */
  parts?: readonly { outline: readonly XZ[]; holes?: readonly (readonly XZ[])[] }[];
  /** The still level, metres. The water network moves a level; the ground keeps where it stands when nothing moves it. */
  level: number;
  bed: Bed;
  salt?: boolean;
  /** "page": a water the page draws itself (the garden's brook, rill, springs, basin and river), with its own bridges and stepping
   *  stones, which the page's footing carries. Every other water is the world's to draw, and no footstep crosses it but on a deck. */
  drawn?: "page";
}

/** A thing standing on the ground that the wind has to go round or through: a rock with a pine, a wall, a clump of trees. */
export interface Break extends Said { at: XZ; to?: XZ; width: number; height: number; porous: number }
/** What covers the ground inside a ring (grass, plough, sand, rock, wood, scrub, paved). Water covers itself. */
export interface Cover extends Said { outline: readonly XZ[]; cover: string }

/** A place's own coordinates, said in house metres, so whatever reports in them (the lake's boats, in the lake's game metres) is put
 *  on the ground by one sum: house x = origin x + east * its x, house z = origin z + south * its y. */
export interface Frame extends Said { origin: XZ; east: 1 | -1; south: 1 | -1 }

export interface GroundDoc extends Said {
  v: 1;
  /** Other coordinates that name places on this ground (the lake's game metres), by name. */
  frames?: readonly Frame[];
  /** In the order they are made. The first must be a plane with no outline: the floor under everything. */
  pieces: readonly Piece[];
  /** In order: where two rings overlap, the first one is the water there. */
  waters: readonly Water[];
  breaks?: readonly Break[];
  cover?: readonly Cover[];
  /** The cover where no ring says otherwise. */
  ground?: string;
}

export interface WaterHere { name: string; level: number; depth: number }
export interface Ground {
  doc: GroundDoc;
  /** The top of the solid ground: the land, or the bed under a water. */
  bed(x: number, z: number): number;
  /** The water at a spot, or null on dry land. */
  water(x: number, z: number): WaterHere | null;
  /** What the air meets: the water's surface over water, the land elsewhere. */
  top(x: number, z: number): number;
  /** What covers the ground here: a cover ring's word, "water", or the doc's ground. */
  cover(x: number, z: number): string;
}

/** Said once, so every reader in every language counts a point on a ring's edge the same way. */
export const POINT_RULE = "even-odd crossing: walk the ring's edges (i, j = i - 1); an edge counts when (zi > z) != (zj > z) and x < xi + (z - zi) * (xj - xi) / (zj - zi); inside when the count is odd";

export function inRing(ring: readonly XZ[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < xi + ((z - zi) * (xj - xi)) / (zj - zi)) inside = !inside;
  }
  return inside;
}

/** A ring with its bounding box, so a point far outside it costs four comparisons. */
function ringOf(pts: readonly XZ[]) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && inRing(pts, x, z);
}

/** Eased between the four corners round a spot; NaN if the spot is off the grid or any of the four is NaN. */
export function corners(g: { x0: number; z0: number; cell: number; nx: number; nz: number }, values: ArrayLike<number>, x: number, z: number): number {
  const u = (x - g.x0) / g.cell, v = (z - g.z0) / g.cell;
  if (!(u >= 0 && v >= 0 && u <= g.nx - 1 && v <= g.nz - 1)) return NaN;
  const i = Math.min(g.nx - 2, Math.floor(u)), k = Math.min(g.nz - 2, Math.floor(v)), fu = u - i, fv = v - k;
  if (g.nx === 1 || g.nz === 1) return values[Math.round(v) * g.nx + Math.round(u)] ?? NaN;
  // a corner that carries no weight at this spot (the spot is on the far edge or corner of the cell) says nothing, even if it is NaN
  let sum = 0;
  for (const [at, w] of [[k * g.nx + i, (1 - fu) * (1 - fv)], [k * g.nx + i + 1, fu * (1 - fv)], [(k + 1) * g.nx + i, (1 - fu) * fv], [(k + 1) * g.nx + i + 1, fu * fv]] as const) {
    if (w === 0) continue;
    sum += values[at]! * w;
  }
  return sum;
}

/** What one piece says at a spot: a height, or NaN where it says nothing. */
function sayer(p: Piece): (x: number, z: number) => number {
  switch (p.kind) {
    case "plane": { const inside = p.outline ? ringOf(p.outline) : null; return (x, z) => (!inside || inside(x, z) ? p.y : NaN); }
    case "grid": return (x, z) => corners(p, p.heights, x, z);
    case "cone": return (x, z) => { const d = Math.hypot(x - p.at[0], z - p.at[1]); return d <= p.foot ? p.height * (1 - d / p.foot) : NaN; };
    case "bump": return (x, z) => p.height * Math.exp(-(((x - p.at[0]) / p.spread[0]) ** 2) - (((z - p.at[1]) / p.spread[1]) ** 2));
  }
}
const OP_OF: Record<Piece["kind"], Op> = { plane: "over", grid: "over", cone: "add", bump: "add" };

export function groundOf(doc: GroundDoc): Ground {
  const first = doc.pieces[0];
  if (!first || first.kind !== "plane" || first.outline) throw new Error(`ground "${doc.name}": the first piece must be a plane with no outline, the floor under everything`);
  const pieces = doc.pieces.map((p) => ({ say: sayer(p), op: p.op ?? OP_OF[p.kind], soft: p.soft ?? 0 }));
  const waters = doc.waters.map((w) => {
    const pieces = [{ outline: w.outline, holes: w.holes ?? [] }, ...(w.parts ?? [])].map((pc) => ({ outer: ringOf(pc.outline), holes: (pc.holes ?? []).map(ringOf) }));
    const b = w.bed, fills = b.kind === "land";
    const edges = [w.outline, ...(w.holes ?? []), ...(w.parts ?? []).flatMap((pc) => [pc.outline, ...(pc.holes ?? [])])];
    const toEdge = (x: number, z: number) => { let best = Infinity; for (const ring of edges) for (let i = 0; i < ring.length; i++) {
      const [xa, za] = ring[i]!, [xb, zb] = ring[(i + 1) % ring.length]!, dx = xb - xa, dz = zb - za, t = Math.max(0, Math.min(1, ((x - xa) * dx + (z - za) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - xa - t * dx, z - za - t * dz)); } return best; };
    const bedAt = b.kind === "flat" ? () => b.y : b.kind === "land" ? (x: number, z: number) => land(x, z)
      : b.kind === "channel" ? (x: number, z: number) => { const t = Math.min(1, toEdge(x, z) / b.banks); return w.level - (w.level - b.y) * t * t * (3 - 2 * t); }
      : (x: number, z: number) => {
      const d = corners(b, b.depths, x, z);
      return w.level - (Number.isFinite(d) ? Math.max(0, d) : 0);
    };
    return { w, inside: (x: number, z: number) => pieces.some((pc) => pc.outer(x, z) && !pc.holes.some((h) => h(x, z))) && (!fills || land(x, z) < w.level), bedAt };
  });
  const covers = (doc.cover ?? []).map((c) => ({ c, inside: ringOf(c.outline) }));

  function land(x: number, z: number): number {
    let h = NaN;
    for (const { say, op, soft } of pieces) {
      const v = say(x, z);
      if (v !== v) continue;
      const fillet = soft > 0 ? Math.max(soft - Math.abs(h - v), 0) ** 2 / (4 * soft) : 0;
      h = h !== h ? v : op === "over" ? v : op === "add" ? h + v : op === "max" ? Math.max(h, v) + fillet : Math.min(h, v) - fillet;
    }
    return h;
  }
  const wetAt = (x: number, z: number) => { for (const one of waters) if (one.inside(x, z)) return one; return null; };
  const bed = (x: number, z: number) => { const l = land(x, z), one = wetAt(x, z); return one ? Math.min(l, one.bedAt(x, z)) : l; };
  return {
    doc,
    bed,
    water(x, z) { const one = wetAt(x, z); if (!one) return null; return { name: one.w.name, level: one.w.level, depth: Math.max(0, one.w.level - bed(x, z)) }; },
    top(x, z) { const b = bed(x, z), one = wetAt(x, z); return one ? Math.max(b, one.w.level) : b; },
    cover(x, z) { if (wetAt(x, z)) return "water"; for (const { c, inside } of covers) if (inside(x, z)) return c.cover; return doc.ground ?? "grass"; },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The pack: the ground baked for readers outside the engine. A JSON header and one block of little-endian numbers, as glTF keeps
// them. Each tile holds, at its corners, the bed (float32, metres), the water there (uint8: 0 dry, k the k-th water of the header)
// and the cover (uint8, an index into covers); and for each cell a shore mark (uint8, 1 where a shore runs through the cell or its
// corners disagree). Away from shores a reader eases between the four corners. In a shore cell it names the water by the rings
// themselves and eases only between the corners on the spot's own side, so a bank's step is never smoothed into a slope; where no
// corner is on the spot's side (an island or a spit smaller than a cell) the pack can't tell, and says null. Off every tile, null.
// The first cut eased across a bank and lost an island inside a cell; this is the second.

export interface TileSpec { x0: number; z0: number; cell: number; nx: number; nz: number }
export interface PackTile extends TileSpec { bed: number; water: number; cover: number; shore: number }
export interface PackPoint { x: number; z: number; bed: number | null; top: number | null; water: string | null; cover: string | null; truth: number; shore: boolean }
export interface PackHeader {
  /** Raised whenever `read` changes, so a reader can refuse a pack it wasn't written for. 1: corners only.
   *  2: shore marks per cell, same-side easing, null where the pack can't tell.
   *  3: a water may fill (the sea): in a shore cell it is there only where the land eased over all four corners is below its level.
   *  4: in a shore cell, a filling water and dry ground share one side (their bed is the land), so only a bank is kept sharp; a filling
   *     water is there when the land's side, eased, is below its level.
   *  5: a water may have more pieces (parts), each with its own holes. */
  v: 5;
  what: string;
  from: { name: string; note: string };
  axes: string;
  point_rule: string;
  read: string;
  tiles: PackTile[];
  waters: { name: string; note: string; level: number; salt: boolean; fills: boolean; outline: readonly XZ[]; holes: readonly (readonly XZ[])[]; parts: readonly { outline: readonly XZ[]; holes: readonly (readonly XZ[])[] }[] }[];
  covers: string[];
  breaks: readonly Break[];
  /** Spots every reader must answer as this module's reader does: bed and top to 0.1 mm (or null), water and cover by name. `truth`
   *  is the maker's own height there, so the pack's error is on the page; `shore` marks a spot in a shore cell. */
  points: PackPoint[];
  /** The largest |bed - truth| over the points, away from shore cells and in them, and how many points the pack couldn't answer. */
  error: { bed_max_m: number; shore_bed_max_m: number; unanswered: number };
}

const READ = "Take the tile with the smallest cell that holds the spot (the first of equals); off every tile the answer is null. The spot's cell is (i, k) = (floor((x - x0) / cell), floor((z - z0) / cell)), clamped to nx - 2 and nz - 2. If the cell's shore mark is 0, the four corners agree on the water: water is theirs (0 dry, k the header's k-th water), bed is eased between the four corners, cover is the nearest corner's. If the shore mark is 1: water is the first of the header's waters (in order) with a piece (its outline and holes, or one of its parts) whose outline holds the spot and none of whose holes do, by point_rule, and, for a water that fills (fills: true), only if the bed eased between the corners on the land's side (see below) is below its level; else dry; bed is eased between only those corners on the spot's side of a bank, their weights divided by their sum, and is null if there are none: a corner is on the spot's side when its bed comes from the same place, which is the water itself for a water with a bed of its own (fills: false), and the land for dry ground and for a water that fills (so where the sea only fills the land, the land is eased across the shoreline as it is everywhere else); cover is the nearest of those corners'. top is the water's level where there is water and the level stands above the bed, else the bed (null when bed is null). Easing: corner weights (1 - fu)(1 - fv), fu(1 - fv), (1 - fu)fv, fu fv for the corners (i, k), (i + 1, k), (i, k + 1), (i + 1, k + 1), with fu and fv the spot's place in the cell; a corner of weight 0 is left out.";

/** Every cell a ring's edges pass through, found by walking each edge cell to cell (a grid traversal, not samples along it:
 *  a narrow diagonal cut clipped a coarse cell's corner between samples and the cell read dry), and the cells round any end
 *  of an edge that lies on a grid line, so a ring smaller than a cell, or one laid along the grid, still marks its cells. */
function shoreCells(t: TileSpec, rings: readonly (readonly XZ[])[], mark: Uint8Array) {
  const cx = t.nx - 1, cz = t.nz - 1;
  const put = (i: number, k: number) => { if (i >= 0 && k >= 0 && i < cx && k < cz) mark[k * cx + i] = 1; };
  const around = (u: number, v: number) => { for (const i of [Math.floor(u), Math.ceil(u) - 1]) for (const k of [Math.floor(v), Math.ceil(v) - 1]) put(i, k); };
  for (const ring of rings) for (let a = 0; a < ring.length; a++) {
    const [xa, za] = ring[a]!, [xb, zb] = ring[(a + 1) % ring.length]!;
    const ua = (xa - t.x0) / t.cell, va = (za - t.z0) / t.cell, ub = (xb - t.x0) / t.cell, vb = (zb - t.z0) / t.cell;
    around(ua, va); around(ub, vb);
    const du = ub - ua, dv = vb - va, si = Math.sign(du), sk = Math.sign(dv);
    let i = Math.floor(ua), k = Math.floor(va);
    const tdu = du ? Math.abs(1 / du) : Infinity, tdv = dv ? Math.abs(1 / dv) : Infinity;
    let tu = du > 0 ? (i + 1 - ua) * tdu : du < 0 ? (ua - i) * tdu : Infinity, tv = dv > 0 ? (k + 1 - va) * tdv : dv < 0 ? (va - k) * tdv : Infinity;
    put(i, k);
    while (Math.min(tu, tv) <= 1) {
      if (Math.abs(tu - tv) < 1e-12) { put(i + si, k); put(i, k + sk); i += si; k += sk; tu += tdu; tv += tdv; }   // through a corner: both neighbours too
      else if (tu < tv) { i += si; tu += tdu; }
      else { k += sk; tv += tdv; }
      put(i, k);
    }
  }
}

export function packOf(doc: GroundDoc, o: { tiles: TileSpec[]; points?: XZ[] }): { header: PackHeader; data: ArrayBuffer } {
  const g = groundOf(doc), covers = ["water", doc.ground ?? "grass", ...new Set((doc.cover ?? []).map((c) => c.cover))].filter((c, i, a) => a.indexOf(c) === i);
  const names = doc.waters.map((w) => w.name), rings = doc.waters.flatMap((w) => [w.outline, ...(w.holes ?? []), ...(w.parts ?? []).flatMap((pc) => [pc.outline, ...(pc.holes ?? [])])]);
  let size = 0;
  const tiles: PackTile[] = o.tiles.map((t) => {
    const n = t.nx * t.nz, bed = size; size += n * 4; const water = size; size += n; const cover = size; size += n; const shore = size; size += (t.nx - 1) * (t.nz - 1);
    size = (size + 3) & ~3;
    return { ...t, bed, water, cover, shore };
  });
  const data = new ArrayBuffer(size);
  for (const t of tiles) {
    const n = t.nx * t.nz, bed = new Float32Array(data, t.bed, n), water = new Uint8Array(data, t.water, n), cover = new Uint8Array(data, t.cover, n);
    const shore = new Uint8Array(data, t.shore, (t.nx - 1) * (t.nz - 1));
    for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) {
      const x = t.x0 + i * t.cell, z = t.z0 + k * t.cell, at = k * t.nx + i, w = g.water(x, z);
      bed[at] = g.bed(x, z); water[at] = w ? names.indexOf(w.name) + 1 : 0; cover[at] = covers.indexOf(g.cover(x, z));
    }
    shoreCells(t, rings, shore);
    for (let k = 0; k < t.nz - 1; k++) for (let i = 0; i < t.nx - 1; i++) {
      const a = water[k * t.nx + i];
      if (a !== water[k * t.nx + i + 1] || a !== water[(k + 1) * t.nx + i] || a !== water[(k + 1) * t.nx + i + 1]) shore[k * (t.nx - 1) + i] = 1;
    }
  }
  const header: PackHeader = {
    v: 5, what: "The world's ground, baked for readers outside the engine (engine/src/world/ground.ts packOf).", from: { name: doc.name, note: doc.note },
    axes: "house metres: x east, z south (north is -z), y up", point_rule: POINT_RULE, read: READ,
    tiles, covers, breaks: doc.breaks ?? [],
    waters: doc.waters.map((w) => ({ name: w.name, note: w.note, level: w.level, salt: !!w.salt, fills: w.bed.kind === "land", outline: w.outline, holes: w.holes ?? [], parts: (w.parts ?? []).map((pc) => ({ outline: pc.outline, holes: pc.holes ?? [] })) })),
    points: [], error: { bed_max_m: 0, shore_bed_max_m: 0, unanswered: 0 },
  };
  const r = readPack(header, data), spots: XZ[] = [...(o.points ?? [])];
  // a lattice over each tile, off the corners so the easing is exercised, and spots either side of every shore at a fifth of a cell
  for (const t of o.tiles) for (let a = 0; a < 7; a++) for (let b = 0; b < 7; b++) spots.push([t.x0 + ((a + 0.37) / 7) * (t.nx - 1) * t.cell, t.z0 + ((b + 0.61) / 7) * (t.nz - 1) * t.cell]);
  const finest = Math.min(...o.tiles.map((t) => t.cell));
  for (const ring of rings) for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 12))) {
    const [xa, za] = ring[i]!, [xb, zb] = ring[(i + 1) % ring.length]!, mx = (xa + xb) / 2, mz = (za + zb) / 2, len = Math.hypot(xb - xa, zb - za) || 1;
    for (const s of [-0.2, 0.2]) spots.push([mx + (s * finest * (zb - za)) / len, mz - (s * finest * (xb - xa)) / len]);
  }
  for (const [x0, z0] of spots) {
    const x = +x0.toFixed(3), z = +z0.toFixed(3);
    if (r.bed(x, z) === null && r.at(x, z) === null) continue;
    const p: PackPoint = { x, z, bed: r.bed(x, z), top: r.top(x, z), water: r.water(x, z)?.name ?? null, cover: r.cover(x, z), truth: g.bed(x, z), shore: r.at(x, z)!.shore };
    if (p.bed === null) header.error.unanswered++;
    else if (p.shore) header.error.shore_bed_max_m = Math.max(header.error.shore_bed_max_m, Math.abs(p.bed - p.truth));
    else header.error.bed_max_m = Math.max(header.error.bed_max_m, Math.abs(p.bed - p.truth));
    header.points.push(p);
  }
  header.error.bed_max_m = +header.error.bed_max_m.toFixed(4);
  header.error.shore_bed_max_m = +header.error.shore_bed_max_m.toFixed(4);
  return { header, data };
}

/** The reference reader: what any reader of a pack, in any language, must answer (the header's `read`, done). */
export function readPack(h: Pick<PackHeader, "tiles" | "waters" | "covers">, data: ArrayBuffer) {
  const tiles = h.tiles.map((t, order) => ({ t, order, bed: new Float32Array(data, t.bed, t.nx * t.nz), water: new Uint8Array(data, t.water, t.nx * t.nz),
    cover: new Uint8Array(data, t.cover, t.nx * t.nz), shore: new Uint8Array(data, t.shore, (t.nx - 1) * (t.nz - 1)) }))
    .sort((a, b) => a.t.cell - b.t.cell || a.order - b.order);
  const rings = h.waters.map((w, n) => ({ id: n + 1, w, inside: (x: number, z: number) => [{ outline: w.outline, holes: w.holes }, ...(w.parts ?? [])]
    .some((pc) => inRing(pc.outline, x, z) && !pc.holes.some((ho) => inRing(ho, x, z))) }));
  /** Everything about the spot's cell: its four corners with their weights, the spot's water, and whether a shore runs through it. */
  function at(x: number, z: number) {
    const one = tiles.find(({ t }) => x >= t.x0 && z >= t.z0 && x <= t.x0 + (t.nx - 1) * t.cell && z <= t.z0 + (t.nz - 1) * t.cell);
    if (!one) return null;
    const { t } = one, u = (x - t.x0) / t.cell, v = (z - t.z0) / t.cell, i = Math.min(t.nx - 2, Math.floor(u)), k = Math.min(t.nz - 2, Math.floor(v)), fu = u - i, fv = v - k;
    const four = ([[i, k, (1 - fu) * (1 - fv)], [i + 1, k, fu * (1 - fv)], [i, k + 1, (1 - fu) * fv], [i + 1, k + 1, fu * fv]] as const)
      .map(([ci, ck, w]) => ({ at: ck * t.nx + ci, w, near: Math.hypot(ci - u, ck - v) }));
    const shore = one.shore[k * (t.nx - 1) + i] === 1;
    // a corner is on the spot's side when its bed comes from the same place: a water's own bed, or the land (dry, or a water that fills)
    const source = (id: number) => (id && !h.waters[id - 1]!.fills ? id : 0);
    const eased = (cs: typeof four) => { const live = cs.filter((c) => c.w > 0), sum = live.reduce((s, c) => s + c.w, 0); return sum ? live.reduce((s, c) => s + one.bed[c.at]! * c.w, 0) / sum : NaN; };
    const landSide = four.filter((c) => source(one.water[c.at]!) === 0);
    const water = !shore ? one.water[four[0]!.at]! : (rings.find((ring) => ring.inside(x, z) && (!ring.w.fills || eased(landSide) < ring.w.level))?.id ?? 0);
    const mine = four.filter((c) => !shore || source(one.water[c.at]!) === source(water));
    return { one, four: mine, water, shore };
  }
  const bed = (x: number, z: number) => {
    const a = at(x, z); if (!a) return null;
    const live = a.four.filter((c) => c.w > 0), sum = live.reduce((s, c) => s + c.w, 0);
    if (!a.four.length) return null;
    if (sum === 0) return a.one.bed[a.four.reduce((m, c) => (c.near < m.near ? c : m)).at]!;
    return live.reduce((s, c) => s + a.one.bed[c.at]! * c.w, 0) / sum;
  };
  const waterOf = (x: number, z: number) => { const a = at(x, z); return a && a.water ? h.waters[a.water - 1]! : null; };
  return {
    at: (x: number, z: number) => { const a = at(x, z); return a && { shore: a.shore }; },
    bed,
    water(x: number, z: number) { const w = waterOf(x, z), b = bed(x, z); return w ? { name: w.name, level: w.level, depth: b === null ? null : Math.max(0, w.level - b) } : null; },
    top(x: number, z: number) { const b = bed(x, z); if (b === null) return null; const w = waterOf(x, z); return w ? Math.max(b, w.level) : b; },
    cover(x: number, z: number) {
      const a = at(x, z); if (!a || !a.four.length) return null;
      return h.covers[a.one.cover[a.four.reduce((m, c) => (c.near < m.near ? c : m)).at]!] ?? null;
    },
  };
}
