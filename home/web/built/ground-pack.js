// The world's ground on the page: a reader of the pack the engine bakes (engine/src/world/ground.ts packOf), the same rule as the
// engine's own reference reader, line for line, held to the pack's shared points (engine/test/world-ground-page.test.ts). The page
// never makes the ground again; it reads it. Axes: house metres, x east, z south.

/** Even-odd crossing, as the pack's point_rule says. */
export function inRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < xi + ((z - zi) * (xj - xi)) / (zj - zi)) inside = !inside;
  }
  return inside;
}

/** The pack versions this reader was written for. */
export const READS = [5];

/** Fetch a pack (its .json header and .bin data) beside the page. */
export async function loadPack(base) {
  const [header, data] = await Promise.all([fetch(`${base}.json`).then((r) => r.json()), fetch(`${base}.bin`).then((r) => r.arrayBuffer())]);
  if (!READS.includes(header.v)) throw new Error(`ground pack v ${header.v}; this page reads ${READS.join(", ")}`);
  // a binary that isn't the header's own (each half from a different bake) is refused, not drawn
  if (header.bin_sha256 && globalThis.crypto?.subtle) {
    const got = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (got !== header.bin_sha256) throw new Error(`ground pack: ${base}.bin is not the binary its header was baked with (${got.slice(0, 12)}, header says ${header.bin_sha256.slice(0, 12)})`);
  }
  return { header, data, ...readPack(header, data) };
}

/** The reference reader: what any reader of a pack, in any language, must answer (the header's `read`, done). */
export function readPack(h, data) {
  const tiles = h.tiles.map((t, order) => ({ t, order, bed: new Float32Array(data, t.bed, t.nx * t.nz), water: new Uint8Array(data, t.water, t.nx * t.nz),
    cover: new Uint8Array(data, t.cover, t.nx * t.nz), shore: new Uint8Array(data, t.shore, (t.nx - 1) * (t.nz - 1)) }))
    .sort((a, b) => a.t.cell - b.t.cell || a.order - b.order);
  const rings = h.waters.map((w, n) => ({ id: n + 1, w, inside: (x, z) => [{ outline: w.outline, holes: w.holes }, ...(w.parts ?? [])]
    .some((pc) => inRing(pc.outline, x, z) && !pc.holes.some((ho) => inRing(ho, x, z))) }));
  /** Everything about the spot's cell: its four corners with their weights, the spot's water, and whether a shore runs through it. */
  function at(x, z) {
    const one = tiles.find(({ t }) => x >= t.x0 && z >= t.z0 && x <= t.x0 + (t.nx - 1) * t.cell && z <= t.z0 + (t.nz - 1) * t.cell);
    if (!one) return null;
    const { t } = one, u = (x - t.x0) / t.cell, v = (z - t.z0) / t.cell, i = Math.min(t.nx - 2, Math.floor(u)), k = Math.min(t.nz - 2, Math.floor(v)), fu = u - i, fv = v - k;
    const four = [[i, k, (1 - fu) * (1 - fv)], [i + 1, k, fu * (1 - fv)], [i, k + 1, (1 - fu) * fv], [i + 1, k + 1, fu * fv]]
      .map(([ci, ck, w]) => ({ at: ck * t.nx + ci, w, near: Math.hypot(ci - u, ck - v) }));
    const shore = one.shore[k * (t.nx - 1) + i] === 1;
    // a corner is on the spot's side when its bed comes from the same place: a water's own bed, or the land (dry, or a water that fills)
    const source = (id) => (id && !h.waters[id - 1].fills ? id : 0);
    const eased = (cs) => { const live = cs.filter((c) => c.w > 0), sum = live.reduce((s, c) => s + c.w, 0); return sum ? live.reduce((s, c) => s + one.bed[c.at] * c.w, 0) / sum : NaN; };
    const landSide = four.filter((c) => source(one.water[c.at]) === 0);
    const water = !shore ? one.water[four[0].at] : (rings.find((ring) => ring.inside(x, z) && (!ring.w.fills || eased(landSide) < ring.w.level))?.id ?? 0);
    const mine = four.filter((c) => !shore || source(one.water[c.at]) === source(water));
    return { one, four: mine, water, shore };
  }
  const bed = (x, z) => {
    const a = at(x, z); if (!a) return null;
    const live = a.four.filter((c) => c.w > 0), sum = live.reduce((s, c) => s + c.w, 0);
    if (!a.four.length) return null;
    if (sum === 0) return a.one.bed[a.four.reduce((m, c) => (c.near < m.near ? c : m)).at];
    return live.reduce((s, c) => s + a.one.bed[c.at] * c.w, 0) / sum;
  };
  const waterOf = (x, z) => { const a = at(x, z); return a && a.water ? h.waters[a.water - 1] : null; };
  return {
    at: (x, z) => { const a = at(x, z); return a && { shore: a.shore }; },
    bed,
    water(x, z) { const w = waterOf(x, z), b = bed(x, z); return w ? { name: w.name, level: w.level, depth: b === null ? null : Math.max(0, w.level - b) } : null; },
    top(x, z) { const b = bed(x, z); if (b === null) return null; const w = waterOf(x, z); return w ? Math.max(b, w.level) : b; },
    cover(x, z) {
      const a = at(x, z); if (!a || !a.four.length) return null;
      return h.covers[a.one.cover[a.four.reduce((m, c) => (c.near < m.near ? c : m)).at]] ?? null;
    },
  };
}
