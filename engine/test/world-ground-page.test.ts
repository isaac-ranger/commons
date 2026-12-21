/** The page's reader of the ground (home/web/built/ground-pack.js) answers every shared point of a pack as the engine's own reader does. */
import { expect, test } from "bun:test";
import { groundOf, packOf, readPack as engineRead, type GroundDoc } from "../src/world/ground.ts";
// @ts-expect-error a plain module of the page's
import { readPack as pageRead, READS } from "../../home/web/built/ground-pack.js";
import { fileURLToPath } from "node:url";

test("the page reads a pack as the engine does, point for point: banks, a filling sea, a water in pieces, an island too small", () => {
  const doc: GroundDoc = { v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: -10 }, { kind: "cone", name: "peak", note: "", at: [0, 0], height: 60, foot: 300 }],
    waters: [
      { name: "pond", note: "", outline: [[100, -40], [160, -40], [160, -28], [100, -28]], parts: [{ outline: [[100, -20], [160, -20], [160, -8], [100, -8]] }], holes: [[[120.2, -35.2], [120.8, -35.2], [120.8, -34.6], [120.2, -34.6]]], level: 30, bed: { kind: "flat", y: 25 } },
      { name: "the sea", note: "", outline: [[-500, -500], [500, -500], [500, 500], [-500, 500]], level: -1.4, bed: { kind: "land" }, salt: true }] };
  const { header, data } = packOf(doc, { tiles: [{ x0: -400, z0: -400, cell: 5, nx: 161, nz: 161 }, { x0: 90, z0: -50, cell: 1, nx: 81, nz: 51 }] });
  expect(READS).toContain(header.v);
  const e = engineRead(header, data), p = pageRead(header, data);
  expect(header.points.length).toBeGreaterThan(50);
  for (const pt of header.points) {
    expect(p.bed(pt.x, pt.z)).toBe(e.bed(pt.x, pt.z));
    expect(p.top(pt.x, pt.z)).toBe(e.top(pt.x, pt.z));
    expect(p.water(pt.x, pt.z)?.name ?? null).toBe(pt.water);
    expect(p.cover(pt.x, pt.z)).toBe(pt.cover);
  }
  void groundOf;
});

test("the seam at the mountain's foot that the page draws finer is the pack's own: every cell with corners both the mountain's and the land's, its corners the pack's heights, its binary its header's", async () => {
  const base = fileURLToPath(new URL("../../home/web/built/world-ground/world.ground", import.meta.url));
  const h = JSON.parse(await Bun.file(`${base}.seam.json`).text()), bin = new Uint8Array(await Bun.file(`${base}.seam.bin`).arrayBuffer());
  const pack = JSON.parse(await Bun.file(`${base}.json`).text()), data = await Bun.file(`${base}.bin`).arrayBuffer();
  const drawn = new Uint8Array(await Bun.file(`${base}.drawn.u8`).arrayBuffer()), t = pack.tiles[0], bed = new Float32Array(data, t.bed, t.nx * t.nz);
  expect(new Bun.CryptoHasher("sha256").update(bin).digest("hex")).toBe(h.bin_sha256);
  const flipped = bin.slice(); flipped[17] ^= 1;
  expect(new Bun.CryptoHasher("sha256").update(flipped).digest("hex")).not.toBe(h.bin_sha256);   // the page's check can refuse one byte
  expect(h.tile).toEqual({ x0: t.x0, z0: t.z0, cell: t.cell });
  const want: string[] = [];
  for (let k = 0; k < t.nz - 1; k++) for (let i = 0; i < t.nx - 1; i++) {
    const c = [drawn[k * t.nx + i], drawn[k * t.nx + i + 1], drawn[(k + 1) * t.nx + i], drawn[(k + 1) * t.nx + i + 1]];
    if (c.some((d) => d === 2) && c.some((d) => d === 0)) want.push(`${i},${k}`);
  }
  expect(h.cells.map(([i, k]: [number, number]) => `${i},${k}`)).toEqual(want);
  expect(want.length).toBeGreaterThan(500);
  const S = h.sub, per = (S + 1) * (S + 1), heights = new Float32Array(bin.buffer, h.heights, h.cells.length * per);
  h.cells.forEach(([i, k]: [number, number], m: number) => {
    for (const [si, sk] of [[0, 0], [S, 0], [0, S], [S, S]]) expect(heights[m * per + sk * (S + 1) + si]).toBeCloseTo(bed[(k + sk / S) * t.nx + i + si / S]!, 3);
  });
});

test("the page draws a seam only with the pack it was made with: the real pair loads, another pack's or a flipped byte is refused", async () => {
  // @ts-expect-error a plain module of the page's
  const { loadSeam } = await import("../../home/web/built/land.js");
  const dir = fileURLToPath(new URL("../../home/web/built/world-ground/", import.meta.url)), base = "world-ground/world.ground";
  const files: Record<string, Uint8Array> = {};
  for (const ext of ["seam.json", "seam.bin"]) files[`${base}.${ext}`] = new Uint8Array(await Bun.file(`${dir}world.ground.${ext}`).arrayBuffer());
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => (files[url] ? new Response(files[url]) : new Response(null, { status: 404 }))) as typeof fetch;
  try {
    const header = JSON.parse(await Bun.file(`${dir}world.ground.json`).text());
    const seam = await loadSeam(base, { header });
    expect(seam.h.cells.length).toBeGreaterThan(500);
    await expect(loadSeam(base, { header: { ...header, bin_sha256: "0".repeat(64) } })).rejects.toThrow(/another pack/);
    files[`${base}.seam.bin`]![17] ^= 1;
    await expect(loadSeam(base, { header })).rejects.toThrow(/isn't the one its header was made with/);
  } finally { globalThis.fetch = real; }
});
