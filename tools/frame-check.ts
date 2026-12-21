#!/usr/bin/env bun
/** Does a baked house stand where the plan says? (for the web house: Godot's house baked to glTF, the page
 *  draws it, and the page puts a walker at /api/house's spot: (x, floor × 3.6, z).) Inside, a ray goes straight down from 1 m above the
 *  spot's floor, and the first surface it meets says what's under the walker:
 *
 *    floor    within 0.2 m of floor × 3.6: the plan and the model agree
 *    raised   higher: furniture, a step or a dais under the spot (a geometry note, not a frame error)
 *    sunk     lower: no floor at that height, something below it (a stairwell, the wrong floor, a hole)
 *    none     nothing below at all: the spot is off the model
 *
 *  Outside, the ground can stand anywhere (the hill is 40 m up): the ground is the highest surface no more than 1 m above floor × 3.6
 *  (a deck under a porch roof), or, when there's none, the lowest surface above that (a hill, not the canopy over it):
 *
 *    ground   within 0.2 m of floor × 3.6
 *    terrain  higher or lower, by its offset: where the page would have to lift or lower the walker
 *    unbuilt  nothing above or below: the walk names a place nobody has built yet
 *
 *  Outside readings are heights, never the verdict: 7 km of ground holds a spot moved anywhere.
 *  The verdict is the inside spots asked about (--rooms, default all): none or sunk fails. It carries its own known negative: the same
 *  spots lifted half a storey must mostly not stand (a correct floor then reads sunk), or the model holds a floor at every height and
 *  the verdict is can't-tell. That proves storeys; sideways, the evidence is the spots named for furniture landing raised on it, printed
 *  beside the verdict with how many still do moved 1.5 m. Nothing tested, or a failure beside geometry that couldn't be read, is
 *  can't-tell too (exit 3), never a pass. --shift moves every spot, to walk a negative by hand.
 *
 *    bun tools/frame-check.ts <house.glb|house.gltf>... [--rooms living,commons] [--shift dx,dz] [--json]   (several files are one model)
 *    bun tools/frame-check.ts <house.glb|house.gltf>... --doors [--layout house_layout.json] [--rooms ...] [--json]   is anything standing
 *      in a doorway (see clearance below): its own verdict, its own negative, and the floors aren't asked
 *  exit 0 pass, 1 fail, 2 usage, 3 can't tell
 */
import { baseHouse, baseHouseOf } from "../interaction/base-house.ts";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { placesOnPlan, type OnPlan, type Spot } from "../interaction/places.ts";

export const FLOOR_HEIGHT = 3.6; // layout.floor_height ?? 3.6
export const START = 1.0;        // the ray starts this far above the spot's floor
export const TOLERANCE = 0.2;    // a rug or a threshold still reads as floor
const READ_EXTENSIONS = ["EXT_mesh_gpu_instancing", "KHR_node_visibility"]; // read here: instances placed, hidden nodes (and their children) left out
const SURFACE_ONLY = /^(KHR_texture_transform|KHR_texture_basisu|EXT_texture_webp|EXT_texture_avif|KHR_materials_[a-z_]+|KHR_lights_punctual)$/;

/** owner[k] is the index in names of the node triangle k came from, so what stands in a doorway can be named (--doors). */
export type Mesh = { tris: Float64Array; count: number; skipped: string[]; bounds: { min: number[]; max: number[] }; owner: Uint32Array; names: string[] };
export type Kind = "floor" | "raised" | "sunk" | "none" | "ground" | "terrain" | "unbuilt";
export type Reading = { key: string; spot: Spot; kind: Kind; at: number | null; offset: number | null };

type Gltf = { scene?: number; scenes?: { nodes?: number[] }[]; nodes?: any[]; meshes?: any[]; accessors?: any[]; bufferViews?: any[];
  buffers?: { uri?: string; byteLength: number }[]; extensionsUsed?: string[]; extensionsRequired?: string[] };

/** A .glb (one file) or a .gltf with its buffers beside it. */
export function readGltf(path: string): { json: Gltf; buffers: Uint8Array[] } {
  const bytes = new Uint8Array(readFileSync(path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 12 && view.getUint32(0, true) === 0x46546c67) {
    if (view.getUint32(4, true) !== 2) throw new Error(`${path}: glTF version ${view.getUint32(4, true)}, only 2 is read`);
    let json: Gltf | null = null, bin: Uint8Array | null = null;
    for (let o = 12; o + 8 <= bytes.length;) {
      const len = view.getUint32(o, true), type = view.getUint32(o + 4, true), body = bytes.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
      else if (type === 0x004e4942) bin = body;
      o += 8 + len;
    }
    if (!json) throw new Error(`${path}: a .glb with no JSON chunk`);
    return { json, buffers: (json.buffers ?? []).map((b, i) => (i === 0 && !b.uri ? bin : load(b.uri!, path)) ?? new Uint8Array()) };
  }
  const json = JSON.parse(new TextDecoder().decode(bytes)) as Gltf;
  return { json, buffers: (json.buffers ?? []).map((b) => (b.uri ? load(b.uri, path) : new Uint8Array())) };
}
function load(uri: string, from: string): Uint8Array {
  if (uri.startsWith("data:")) return new Uint8Array(Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64"));
  return new Uint8Array(readFileSync(resolve(dirname(from), decodeURIComponent(uri))));
}

const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
/** One accessor as plain numbers (normalized integers scaled as the spec says), or null when it can't be read honestly. */
function accessor(g: { json: Gltf; buffers: Uint8Array[] }, i: number): { n: number; w: number; v: Float64Array } | null {
  const a = g.json.accessors?.[i];
  if (!a || a.sparse || a.bufferView === undefined) return null;
  const bv = g.json.bufferViews![a.bufferView], buf = g.buffers[bv.buffer];
  const w = WIDTH[a.type], size = SIZE[a.componentType];
  if (!w || !size || !buf) return null;
  const stride = bv.byteStride ?? w * size, base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), v = new Float64Array(a.count * w);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < w; c++) {
    const o = base + k * stride + c * size;
    let x: number;
    switch (a.componentType) {
      case 5126: x = dv.getFloat32(o, true); break;
      case 5125: x = dv.getUint32(o, true); break;
      case 5123: x = dv.getUint16(o, true); if (a.normalized) x /= 65535; break;
      case 5122: x = dv.getInt16(o, true); if (a.normalized) x = Math.max(x / 32767, -1); break;
      case 5121: x = dv.getUint8(o); if (a.normalized) x /= 255; break;
      default: x = dv.getInt8(o); if (a.normalized) x = Math.max(x / 127, -1);
    }
    v[k * w + c] = x;
  }
  return { n: a.count, w, v };
}

/** Column-major 4x4, as glTF writes them. */
type M4 = Float64Array;
const identity = (): M4 => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function mul(a: M4, b: M4): M4 {
  const r = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
    r[c * 4 + row] = s;
  }
  return r;
}
export function trs(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]): M4 {
  const [x, y, z, w] = q, [sx, sy, sz] = s;
  return new Float64Array([
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t[0], t[1], t[2], 1]);
}
const local = (n: any): M4 => (n.matrix ? new Float64Array(n.matrix) : trs(n.translation, n.rotation, n.scale));
const apply = (m: M4, x: number, y: number, z: number) =>
  [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/** Every triangle of the default scene in world space. What it can't read is named in skipped, never dropped quietly. */
export function triangles(path: string): Mesh {
  const g = readGltf(path), skipped: string[] = [], out: number[] = [], owner: number[] = [], names: string[] = [];
  // Extensions that only change how a surface looks can't move a triangle; anything else required might (draco, meshopt, quantization, or one
  // nobody here knows), so it's named, and a failure beside it is can't-tell. Godot requires KHR_texture_transform on its exports.
  for (const e of g.json.extensionsRequired ?? []) if (!READ_EXTENSIONS.includes(e) && !SURFACE_ONLY.test(e)) skipped.push(`required extension ${e}`);
  const nodes = g.json.nodes ?? [];
  const roots = g.json.scenes?.[g.json.scene ?? 0]?.nodes
    ?? nodes.map((_, i) => i).filter((i) => !nodes.some((n) => (n.children ?? []).includes(i)));
  const prim = (p: any, m: M4, where: string, who: number) => {
    if ((p.mode ?? 4) !== 4) return void skipped.push(`${where}: primitive mode ${p.mode} (only triangles are read)`);
    const pos = p.attributes?.POSITION === undefined ? null : accessor(g, p.attributes.POSITION);
    if (!pos || pos.w !== 3) return void skipped.push(`${where}: positions unreadable`);
    const idx = p.indices === undefined ? null : accessor(g, p.indices);
    if (p.indices !== undefined && !idx) return void skipped.push(`${where}: indices unreadable`);
    const n = idx ? idx.n : pos.n;
    for (let k = 0; k + 2 < n; k += 3) {
      for (let c = 0; c < 3; c++) {
        const i = idx ? idx.v[k + c] : k + c;
        out.push(...apply(m, pos.v[i * 3], pos.v[i * 3 + 1], pos.v[i * 3 + 2]));
      }
      owner.push(who);
    }
  };
  const walk = (i: number, parent: M4, depth: number, path = "") => {
    const n = nodes[i];
    const here = path ? `${path}/${n?.name ?? `node ${i}`}` : `${n?.name ?? `node ${i}`}`; // a leaf's name repeats across pieces; its path from the root doesn't
    if (!n || depth > 256) return void skipped.push(`node ${i}: missing or too deep`);
    if (n.extensions?.KHR_node_visibility?.visible === false) return; // not drawn, and neither is anything under it
    const m = mul(parent, local(n));
    if (n.mesh !== undefined) {
      const mesh = g.json.meshes?.[n.mesh], inst = n.extensions?.EXT_mesh_gpu_instancing?.attributes;
      const each: M4[] = [];
      if (inst) {
        const t = inst.TRANSLATION === undefined ? null : accessor(g, inst.TRANSLATION);
        const r = inst.ROTATION === undefined ? null : accessor(g, inst.ROTATION);
        const s = inst.SCALE === undefined ? null : accessor(g, inst.SCALE);
        const count = (t ?? r ?? s)?.n ?? 0;
        if (!count) skipped.push(`node ${i}: instancing unreadable`);
        for (let k = 0; k < count; k++) each.push(mul(m, trs(t ? [...t.v.subarray(k * 3, k * 3 + 3)] : undefined,
          r ? [...r.v.subarray(k * 4, k * 4 + 4)] : undefined, s ? [...s.v.subarray(k * 3, k * 3 + 3)] : undefined)));
      } else each.push(m);
      const who = names.push(here) - 1;
      for (const em of each) (mesh?.primitives ?? []).forEach((p: any, pi: number) => prim(p, em, `${n.name ?? `node ${i}`} primitive ${pi}`, who));
    }
    for (const c of n.children ?? []) walk(c, m, depth + 1, here);
  };
  for (const r of roots) walk(r, identity(), 0);
  const tris = new Float64Array(out), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < tris.length; k++) { const c = k % 3; if (tris[k] < min[c]) min[c] = tris[k]; if (tris[k] > max[c]) max[c] = tris[k]; }
  return { tris, count: tris.length / 9, skipped, bounds: { min, max }, owner: new Uint32Array(owner), names };
}

/** Several files as one model: their triangles end to end, what each couldn't read named with its file. */
export function merge(meshes: Mesh[]): Mesh {
  if (meshes.length === 1) return meshes[0];
  const tris = new Float64Array(meshes.reduce((n, m) => n + m.tris.length, 0)), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const owner = new Uint32Array(meshes.reduce((n, m) => n + m.count, 0)), names: string[] = [];
  let o = 0, k = 0;
  for (const m of meshes) {
    tris.set(m.tris, o); o += m.tris.length;
    const base = names.length; names.push(...m.names); for (let t = 0; t < m.count; t++) owner[k++] = m.owner[t] + base;
    for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], m.bounds.min[c]); max[c] = Math.max(max[c], m.bounds.max[c]); }
  }
  return { tris, count: tris.length / 9, skipped: meshes.flatMap((m) => m.skipped), bounds: { min, max }, owner, names };
}

/** Heights of every surface straight under or over (x, z): each triangle whose footprint holds the point. Walls have no footprint. */
export function heightsAt(mesh: Mesh, x: number, z: number, grid = gridOf(mesh)): number[] {
  const hits: number[] = [], t = mesh.tris;
  for (const k of grid.cell(x, z)) {
    const o = k * 9, ax = t[o], az = t[o + 2], bx = t[o + 3], bz = t[o + 5], cx = t[o + 6], cz = t[o + 8];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
    if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
    hits.push(u * t[o + 1] + v * t[o + 4] + w * t[o + 7]);
  }
  return hits;
}
const CELL = 2, BIG = 4096; // a triangle wider than BIG cells (the sea, a 7 km ground) goes on a short list every query reads
const gridCache = new WeakMap<Mesh, { cell(x: number, z: number): number[] }>();
function gridOf(mesh: Mesh) {
  const had = gridCache.get(mesh);
  if (had) return had;
  const cells = new Map<string, number[]>(), big: number[] = [], t = mesh.tris;
  for (let k = 0; k < mesh.count; k++) {
    const o = k * 9, xs = [t[o], t[o + 3], t[o + 6]], zs = [t[o + 2], t[o + 5], t[o + 8]];
    const i0 = Math.floor(Math.min(...xs) / CELL), i1 = Math.floor(Math.max(...xs) / CELL), j0 = Math.floor(Math.min(...zs) / CELL), j1 = Math.floor(Math.max(...zs) / CELL);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > BIG) { big.push(k); continue; }
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = `${i},${j}`;
      (cells.get(key) ?? cells.set(key, []).get(key)!).push(k);
    }
  }
  const g = { cell: (x: number, z: number) => { const c = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []; return big.length ? c.concat(big) : c; } };
  gridCache.set(mesh, g);
  return g;
}

export function classify(mesh: Mesh, spots: Record<string, OnPlan>, o: { rooms?: string[]; shift?: [number, number]; lift?: number } = {}): Reading[] {
  const [dx, dz] = o.shift ?? [0, 0], out: Reading[] = [], grid = gridOf(mesh);
  for (const [key, s] of Object.entries(spots)) {
    if ("none" in s) continue;
    if (o.rooms && !o.rooms.includes(key.split("/")[0])) continue;
    const spot = { ...s, x: s.x + dx, z: s.z + dz }, y0 = spot.floor * FLOOR_HEIGHT + (o.lift ?? 0), all = heightsAt(mesh, spot.x, spot.z, grid);
    const low = all.filter((h) => h <= y0 + START), high = all.filter((h) => h > y0 + START);
    const at = low.length ? Math.max(...low) : spot.outside && high.length ? Math.min(...high) : null, offset = at === null ? null : +(at - y0).toFixed(3);
    const near = offset !== null && Math.abs(offset) <= TOLERANCE;
    const kind: Kind = spot.outside ? (at === null ? "unbuilt" : near ? "ground" : "terrain")
      : at === null ? "none" : near ? "floor" : offset! > 0 ? "raised" : "sunk";
    out.push({ key, spot, kind, at: at === null ? null : +at.toFixed(3), offset });
  }
  return out;
}

/**
 * The clearance check (--doors; the human behind this repository: "a huge pole in the middle of the commons doorway into
 * the hallway"): is anything standing in a doorway? Each doorway is where the builder puts it: centred on its
 * room's side unless centre_map_u says where (map units, 0.6 m each: x east on a north or south wall, y north on an east or west one),
 * width_m across, on its floor; the nook's door is never carved (SKIPPED_ROOMS). Lines at a walker's heights run through the
 * opening, square to the wall, from `inset` inside the room to `inset` beyond the wall (0.9 m:
 * the Commons' south arch has a 0.6 m passage behind it): one down the middle and one each side where a shoulder goes (`edge` in from
 * the jambs). Heights stay under the arch: it springs at DOOR_HEIGHT (2.2 m) less half
 * the width, so the lowest it reaches over a line EDGE from the jamb is still above 1.6 m. Anything a line crosses is in the way.
 */
export const DOOR = { heights: [0.5, 1.0, 1.6], edge: 0.3, inset: 0.9, skipped: ["nook"] }; // inset: matches the Godot doorway test, one ruler for both
export type Doorway = { room: string; side: string; floor: number; width: number; at: [number, number]; out: [number, number]; along: [number, number] };
/** A hit's `from_wall`: metres from the wall line, negative inside the room, positive beyond it (the passage, then the next space). */
export type Crossing = { door: Doorway; hits: { node: string; at: [number, number, number]; from_wall: number }[] };

/** Every carved doorway in a house_layout.json, at its wall: `at` its middle (x, z), `out` the way out of the room, `along` the wall. */
export function doorways(layout: any): Doorway[] {
  const rooms = new Map<string, any>((layout.rooms ?? []).map((r: any) => [r.id, r])), scale = layout.scale_m_per_unit ?? 0.6, out: Doorway[] = [];
  for (const d of layout.doors ?? []) {
    const r = rooms.get(d.room);
    if (!r || DOOR.skipped.includes(d.room)) continue;
    const horizontal = d.side === "north" || d.side === "south";
    const centre = d.centre_map_u == null ? (horizontal ? r.x + r.w / 2 : r.z + r.d / 2) : (horizontal ? d.centre_map_u * scale : -d.centre_map_u * scale);
    const wall = d.side === "north" ? r.z : d.side === "south" ? r.z + r.d : d.side === "west" ? r.x : r.x + r.w;
    const o: [number, number] = d.side === "north" ? [0, -1] : d.side === "south" ? [0, 1] : d.side === "west" ? [-1, 0] : [1, 0];
    out.push({ room: d.room, side: d.side, floor: Number(d.floor ?? 0), width: Number(d.width_m), at: horizontal ? [centre, wall] : [wall, centre], out: o, along: horizontal ? [1, 0] : [0, 1] });
  }
  return out;
}

/** The first point where the segment p + s·dir (s in 0..1) meets triangle k, or null. */
function crossing(t: Float64Array, k: number, p: number[], dir: number[]): number | null {
  const o = k * 9, e1 = [t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]], e2 = [t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]];
  const h = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
  const a = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (Math.abs(a) < 1e-12) return null;
  const f = 1 / a, q0 = [p[0] - t[o], p[1] - t[o + 1], p[2] - t[o + 2]];
  const u = f * (q0[0] * h[0] + q0[1] * h[1] + q0[2] * h[2]);
  if (u < 0 || u > 1) return null;
  const q = [q0[1] * e1[2] - q0[2] * e1[1], q0[2] * e1[0] - q0[0] * e1[2], q0[0] * e1[1] - q0[1] * e1[0]];
  const v = f * (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]);
  if (v < 0 || u + v > 1) return null;
  const s = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]);
  return s >= 0 && s <= 1 ? s : null;
}

/** What each doorway's lines cross. `shift` moves every line along the wall by that many door widths (1: into the wall beside it). */
export function clearance(mesh: Mesh, doors: Doorway[], o: { shift?: number } = {}): Crossing[] {
  const grid = gridOf(mesh), t = mesh.tris;
  return doors.map((door) => {
    const half = door.width / 2, base = door.floor * FLOOR_HEIGHT, shift = (o.shift ?? 0) * door.width, hits = new Map<string, [number, number, number]>();
    for (const off of [0, -(half - DOOR.edge), half - DOOR.edge]) for (const y of DOOR.heights) {
      const cx = door.at[0] + door.along[0] * (off + shift), cz = door.at[1] + door.along[1] * (off + shift);
      const p = [cx - door.out[0] * DOOR.inset, base + y, cz - door.out[1] * DOOR.inset], dir = [door.out[0] * 2 * DOOR.inset, 0, door.out[1] * 2 * DOOR.inset];
      const seen = new Set<number>();
      for (let i = Math.floor(Math.min(p[0], p[0] + dir[0]) / CELL); i <= Math.floor(Math.max(p[0], p[0] + dir[0]) / CELL); i++)
        for (let j = Math.floor(Math.min(p[2], p[2] + dir[2]) / CELL); j <= Math.floor(Math.max(p[2], p[2] + dir[2]) / CELL); j++)
          for (const k of grid.cell((i + 0.5) * CELL, (j + 0.5) * CELL)) {
            if (seen.has(k)) continue;
            seen.add(k);
            const s = crossing(t, k, p, dir);
            const node = mesh.names[mesh.owner[k]] ?? `triangle ${k}`;
            if (s !== null && !hits.has(node)) hits.set(node, [+(p[0] + s * dir[0]).toFixed(2), +(p[1]).toFixed(2), +(p[2] + s * dir[2]).toFixed(2)]);
          }
    }
    return { door, hits: [...hits].map(([node, at]) => ({ node, at, from_wall: +((at[0] - door.at[0]) * door.out[0] + (at[2] - door.at[1]) * door.out[1]).toFixed(2) })) };
  });
}

/** The doors' verdict: any doorway with something in it fails; but only if the same lines moved into the wall beside each door meet it. */
export function doorVerdict(found: Crossing[], beside: Crossing[], skipped: string[]): { code: 0 | 1 | 3; word: string; negative: string } {
  const walled = beside.filter((c) => c.hits.length).length;
  const negative = `moved along the wall by its width, ${walled} of ${beside.length} doorways meet the wall beside them`;
  if (!found.length) return { code: 3, word: "can't tell: no doorway was tested", negative };
  if (walled < beside.length * 0.75) return { code: 3, word: `can't tell: ${negative}, so this model's walls don't read where the plan puts them`, negative };
  const blocked = found.filter((c) => c.hits.length);
  if (blocked.length) return skipped.length ? { code: 3, word: `can't tell: ${blocked.length} doorways have something in them, and some geometry couldn't be read`, negative }
    : { code: 1, word: `fail: ${blocked.length} of ${found.length} doorways have something standing in them`, negative };
  return { code: 0, word: `pass: ${found.length} doorways clear at a walker's height`, negative };
}

const INSIDE: Kind[] = ["floor", "raised", "sunk", "none"];
export function verdict(readings: Reading[], skipped: string[], lifted?: Reading[]): { code: 0 | 1 | 3; word: string } {
  const inside = readings.filter((r) => INSIDE.includes(r.kind));
  if (!inside.length) return { code: 3, word: `can't tell: no inside spot was tested${readings.length ? ` (${readings.length} outside, read as heights)` : ""}` };
  const bad = inside.filter((r) => r.kind === "none" || r.kind === "sunk");
  if (bad.length) return skipped.length ? { code: 3, word: `can't tell: ${bad.length} spots failed, and some geometry couldn't be read` }
    : { code: 1, word: `fail: ${bad.length} of ${inside.length} inside spots have no floor where the plan puts them` };
  if (lifted) {
    const held = lifted.filter((r) => r.kind === "floor").length;
    if (held > inside.length * 0.1) return { code: 3, word: `can't tell: lifted half a storey, ${held} of ${inside.length} inside spots still stand on a floor, so the model has one at every height` };
    return { code: 0, word: `pass: ${inside.length} inside spots stand on their storey's floor, and lifted half a storey ${held} do` };
  }
  return { code: 0, word: `pass: ${inside.length} inside spots stand on the model (no negative run: --shift was given)` };
}

if (import.meta.main) {
  const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const json = args.includes("--json") ? (args.splice(args.indexOf("--json"), 1), true) : false;
  const rooms = opt("--rooms")?.split(",").filter(Boolean), shiftArg = opt("--shift");
  const shift = shiftArg ? (shiftArg.split(",").map(Number) as [number, number]) : undefined;
  const walks = opt("--walks") ?? baseHouse().walks;
  const doorsAsked = args.includes("--doors") ? (args.splice(args.indexOf("--doors"), 1), true) : false;
  const layoutFile = opt("--layout") ?? baseHouseOf(walks).plan;
  if (!args.length || (shift && (shift.length !== 2 || shift.some((n) => !Number.isFinite(n))))) {
    console.log("bun tools/frame-check.ts <house.glb|house.gltf>... [--rooms a,b] [--shift dx,dz] [--json]\n      or ... --doors [--layout house_layout.json] [--rooms a,b] [--json]");
    process.exit(2);
  }
  const named = (mesh: Mesh) => `${args.length === 1 ? args[0] : `${args.length} files`}: ${mesh.count} triangles, x ${mesh.bounds.min[0].toFixed(1)}..${mesh.bounds.max[0].toFixed(1)}, y ${mesh.bounds.min[1].toFixed(1)}..${mesh.bounds.max[1].toFixed(1)}, z ${mesh.bounds.min[2].toFixed(1)}..${mesh.bounds.max[2].toFixed(1)}`;
  if (doorsAsked) {
    const mesh = merge(args.map((a) => triangles(a))), all = doorways(JSON.parse(readFileSync(layoutFile, "utf8")));
    const doors = rooms ? all.filter((d) => rooms.includes(d.room)) : all;
    const found = clearance(mesh, doors), beside = clearance(mesh, doors, { shift: 1 }), v = doorVerdict(found, beside, mesh.skipped);
    if (json) console.log(JSON.stringify({ verdict: v, triangles: mesh.count, skipped: mesh.skipped, doors: found }, null, 1));
    else {
      console.log(named(mesh));
      for (const s of mesh.skipped) console.log(`  not read: ${s}`);
      const blocked = found.filter((c) => c.hits.length);
      console.log(`doors: ${found.length} doorways, ${blocked.length} with something in them`);
      const where = (m: number) => Math.abs(m) < 0.05 ? "in the opening" : m < 0 ? `${-m} m inside` : `${m} m beyond the wall`;
      for (const c of blocked) console.log(`  blocked: ${c.door.room} ${c.door.side}, floor ${c.door.floor}: ${c.hits.map((h) => `${h.node} at (${h.at.join(", ")}), ${where(h.from_wall)}`).join("; ")}`);
      console.log(v.negative);
      console.log(v.word);
    }
    process.exit(v.code);
  }
  const mesh = merge(args.map((a) => triangles(a))), plan = placesOnPlan(walks), readings = classify(mesh, plan, { rooms, shift });
  const v = verdict(readings, mesh.skipped, shift ? undefined : classify(mesh, plan, { rooms, lift: FLOOR_HEIGHT / 2 }));
  const seats = readings.filter((r) => r.kind === "raised").map((r) => r.key), moved = new Set(classify(mesh, plan, { rooms, shift: [1.5, 0] }).filter((r) => r.kind === "raised").map((r) => r.key));
  const sideways = `sideways: ${seats.length} spots stand raised (on what they're named for, if the plan and the model agree); moved 1.5 m east, ${seats.filter((k) => moved.has(k)).length} of them still do`;
  if (json) console.log(JSON.stringify({ verdict: v, sideways, triangles: mesh.count, bounds: mesh.bounds, skipped: mesh.skipped, readings }, null, 1));
  else {
    console.log(named(mesh));
    for (const s of mesh.skipped) console.log(`  not read: ${s}`);
    const by = new Map<Kind, Reading[]>();
    for (const r of readings) (by.get(r.kind) ?? by.set(r.kind, []).get(r.kind)!).push(r);
    for (const [k, rs] of by) console.log(`  ${k} ${rs.length}${k === "floor" ? "" : ": " + rs.slice(0, 12).map((r) => `${r.key}${r.offset === null ? "" : ` (${r.offset > 0 ? "+" : ""}${r.offset} m)`}`).join(", ") + (rs.length > 12 ? ", …" : "")}`);
    console.log(sideways);
    console.log(v.word);
  }
  process.exit(v.code);
}
