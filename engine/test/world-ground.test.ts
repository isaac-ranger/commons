/**
 * One ground for the world (the human behind this repository: "I'm asking for craftsmanship too, so the basic world can have
 * effects that make sense on things not built yet"). Held to a hill-and-pond fixture: a place the world has never seen, described only
 * by its pieces, answers its heights, its bed and its water with no line of code about that hill or that pond; and the same place moved
 * and renamed answers the same. Then the pack: what the engine bakes for readers in other languages (the page, the lake's Python) gives
 * the same answers at the shared points.
 */
import { expect, test } from "bun:test";
import { groundOf, packOf, readPack, type GroundDoc } from "../src/world/ground.ts";
import { fileURLToPath } from "node:url";

/** A hill-and-pond fixture, as its words say it, turned into pieces by nothing but those words. */
function hillAndPond(shift: [number, number] = [0, 0], names = ["g12", "p71"], hill = true): GroundDoc {
  const [dx, dz] = shift, at = (x: number, z: number): [number, number] => [x + dx, z + dz];
  const [cx, cz] = at(1500, 1000), hl = 80, hw = 6;
  return {
    v: 1, name: "hill and pond", note: "Birch's fixture",
    pieces: [
      { kind: "plane", name: "the flat", note: "horizontal terrain", y: 0 },
      ...(hill ? [{ kind: "cone" as const, name: names[0]!, note: "linear cone", at: at(0, 0), height: 30, foot: 90 }] : []),
    ],
    waters: [{ name: names[1]!, note: "vertical banks", outline: [[cx - hl, cz - hw], [cx + hl, cz - hw], [cx + hl, cz + hw], [cx - hl, cz + hw]], level: 0, bed: { kind: "flat", y: -2 } }],
  };
}

for (const [label, shift, names] of [["original", [0, 0], ["g12", "p71"]], ["translated", [417, -231], ["f51", "j94"]]] as const) {
  test(`${label}: the cone's crest, half-radius and foot, flattened, and the pond's bed, read from pieces alone`, () => {
    const g = groundOf(hillAndPond([...shift], [...names])), flat = groundOf(hillAndPond([...shift], [...names], false));
    const [hx, hz] = [shift[0], shift[1]], [px, pz] = [1500 + shift[0], 1000 + shift[1]];
    expect(g.bed(hx, hz)).toBeCloseTo(30, 6);
    expect(g.bed(hx + 45, hz)).toBeCloseTo(15, 6);
    expect(g.bed(hx + 90, hz)).toBeCloseTo(0, 6);
    expect(flat.bed(hx, hz)).toBeCloseTo(0, 6);
    expect(g.bed(px, pz)).toBeCloseTo(-2, 6);
    expect(g.top(px, pz)).toBeCloseTo(0, 6);
    expect(g.water(px, pz)).toEqual({ name: names[1], level: 0, depth: 2 });
    // just inside and just outside the 12 m width, and past the end: the pond or dry land, never a guess between
    expect(g.water(px, pz + 5.9)?.name).toBe(names[1]);
    expect(g.water(px, pz + 6.1)).toBeNull();
    expect(g.water(px + 80.1, pz)).toBeNull();
    expect(g.bed(px, pz + 6.1)).toBeCloseTo(0, 6);
    expect(g.top(hx + 45, hz)).toBeCloseTo(15, 6);
  });
}

test("the order of pieces is the order of making: over replaces, add raises, max and min keep the higher and the lower", () => {
  const g = groundOf({ v: 1, name: "t", note: "", pieces: [
    { kind: "plane", name: "floor", note: "", y: -10 },
    { kind: "plane", name: "plate", note: "", y: 2, outline: [[0, 0], [100, 0], [100, 100], [0, 100]] },
    { kind: "bump", name: "b", note: "", at: [50, 50], height: 5, spread: [10, 10] },
    { kind: "plane", name: "cap", note: "", y: 4, outline: [[40, 40], [60, 40], [60, 60], [40, 60]], op: "min" },
    { kind: "grid", name: "g", note: "", x0: 200, z0: 0, cell: 10, nx: 2, nz: 2, heights: [1, 3, 5, NaN], op: "max" },
  ], waters: [] });
  expect(g.bed(-50, -50)).toBeCloseTo(-10, 6);          // the floor where nothing else is
  expect(g.bed(10, 10)).toBeCloseTo(2 + 5 * Math.exp(-32), 6);
  expect(g.bed(50, 50)).toBeCloseTo(4, 6);              // the bump (7) held down by the cap
  expect(g.bed(205, 0)).toBeCloseTo(2, 6);              // between 1 and 3, above the floor
  expect(g.bed(209, 9)).toBeCloseTo(-10, 6);            // a corner with no land: the grid says nothing there
});

test("a water with an island in it: the hole is dry land, the ring round it is water, and a depth grid makes the bed", () => {
  const g = groundOf({ v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: 3 }],
    waters: [{ name: "w", note: "", outline: [[0, 0], [100, 0], [100, 100], [0, 100]], holes: [[[40, 40], [60, 40], [60, 60], [40, 60]]], level: 1,
      bed: { kind: "depths", x0: 0, z0: 0, cell: 50, nx: 3, nz: 3, depths: [0, 0, 0, 0, 8, 0, 0, 0, 0] } }] });
  expect(g.water(50, 50)).toBeNull();
  expect(g.bed(50, 50)).toBeCloseTo(3, 6);
  expect(g.water(25, 25)).toEqual({ name: "w", level: 1, depth: 2 });
  expect(g.bed(25, 25)).toBeCloseTo(-1, 6);
  expect(g.top(25, 25)).toBeCloseTo(1, 6);
});

test("the pack gives the same answers as the maker at the shared points, and says where it can't", () => {
  const doc = hillAndPond([417, -231], ["f51", "j94"]), g = groundOf(doc);
  const pack = packOf(doc, { tiles: [{ x0: -200, z0: -400, cell: 1, nx: 2400, nz: 1700 }] });
  const r = readPack(pack.header, pack.data);
  expect(pack.header.v).toBe(5);
  expect(pack.header.points.length).toBeGreaterThan(20);
  for (const p of pack.header.points) {
    expect(r.bed(p.x, p.z) ?? NaN).toBeCloseTo(p.bed ?? NaN, 4);
    expect(r.water(p.x, p.z)?.name ?? null).toBe(p.water);
    expect(r.cover(p.x, p.z)).toBe(p.cover);
    expect(p.truth).toBeCloseTo(g.bed(p.x, p.z), 6);
  }
  expect(pack.header.error.bed_max_m).toBeLessThan(0.1);    // on a 1 m grid, away from shores: the cone's foot is the worst of it
  expect(pack.header.error.shore_bed_max_m).toBeLessThan(0.1);
  expect(pack.header.points.some((p) => p.shore && p.water === "j94")).toBe(true);
  expect(pack.header.points.some((p) => p.shore && p.water === null)).toBe(true);
  expect(r.bed(-5000, -5000)).toBeNull();                 // off every tile: unknown, not zero
});

test("three at a bank: each side keeps its own height and cover, and an island inside one cell is can't-tell, not pond", () => {
  const doc = hillAndPond(), g = groundOf(doc), [px, pz] = [1500, 1000];
  const tile = { x0: 1300, z0: 900, cell: 1, nx: 401, nz: 201 }, r = readPack(...(({ header, data }) => [header, data] as const)(packOf(doc, { tiles: [tile] })));
  for (const [x, z] of [[px, 993.9], [px, 1005.9], [px, 994.1], [px, 1006.1], [1420.05, pz], [1579.95, pz], [1419.95, pz]] as const) {
    expect(r.water(x, z)?.name ?? null).toBe(g.water(x, z)?.name ?? null);
    expect(r.bed(x, z)!).toBeCloseTo(g.bed(x, z), 4);
    expect(r.top(x, z)!).toBeCloseTo(g.top(x, z), 4);
    expect(r.cover(x, z)).toBe(g.cover(x, z));
  }
  const isle: GroundDoc = { ...doc, waters: [{ ...doc.waters[0]!, holes: [[[1500.2, 1000.2], [1500.8, 1000.2], [1500.8, 1000.8], [1500.2, 1000.8]]] }] };
  const ri = readPack(...(({ header, data }) => [header, data] as const)(packOf(isle, { tiles: [tile] })));
  expect(ri.water(1500.5, 1000.5)).toBeNull();
  expect(ri.bed(1500.5, 1000.5)).toBeNull();
  expect(ri.bed(1499.5, 1000.5)!).toBeCloseTo(-2, 6);
});

test("a narrow diagonal cut that clips a coarse cell's corner marks that cell: wet stays wet", () => {
  const doc: GroundDoc = { v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: 0 }],
    waters: [{ name: "channel", note: "", outline: [[-210, 404], [390, -196], [390, -192], [-210, 408]], level: 0, bed: { kind: "flat", y: -2 } }] };
  const g = groundOf(doc), r = readPack(...(({ header, data }) => [header, data] as const)(packOf(doc, { tiles: [{ x0: -300, z0: -300, cell: 100, nx: 8, nz: 8 }] })));
  expect(g.water(98, 98)?.name).toBe("channel");
  expect(r.water(98, 98)?.name).toBe("channel");
  expect(r.at(98, 98)?.shore).toBe(true);
  for (let x = -200; x <= 380; x += 7.3) for (const off of [-1.5, 0, 1.5, 3]) {
    const z = 200 - x + off;
    expect(r.water(x, z)?.name ?? null).toBe(g.water(x, z)?.name ?? null);
  }
});

test("the sea fills only what lies below its level: off the coast it is sea, on a mountain's flank in the same ring it is dry", () => {
  const doc: GroundDoc = { v: 1, name: "t", note: "", pieces: [
    { kind: "plane", name: "sea floor", note: "", y: -10 },
    { kind: "cone", name: "a peak", note: "", at: [0, 0], height: 60, foot: 300 },
  ], waters: [{ name: "the sea", note: "", outline: [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]], level: -1.4, bed: { kind: "land" }, salt: true }] };
  const g = groundOf(doc);
  expect(g.water(0, 0)).toBeNull();
  expect(g.bed(0, 0)).toBeCloseTo(50, 6);
  expect(g.water(500, 0)).toEqual({ name: "the sea", level: -1.4, depth: 8.6 });
  const shoreline = 300 * (1 - 8.6 / 60);              // where the cone's flank crosses -1.4
  expect(g.water(shoreline - 0.5, 0)).toBeNull();
  expect(g.water(shoreline + 0.5, 0)?.name).toBe("the sea");
  const pack = packOf(doc, { tiles: [{ x0: -400, z0: -400, cell: 5, nx: 161, nz: 161 }] }), r = readPack(pack.header, pack.data);
  for (let x = 200; x < 300; x += 1.7) expect(r.water(x, 3)?.name ?? null).toBe(g.water(x, 3)?.name ?? null);
  expect(pack.header.waters[0]!.fills).toBe(true);
  // where the sea only fills the land there is no bank: the land is eased across the shoreline, not held to one side of it
  expect(pack.header.error.shore_bed_max_m).toBeLessThan(0.5);
  // three things in one cell: a water that fills, a water with its own bed beside it, and dry land; the reader names the one the maker does
  const three: GroundDoc = { v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: 0 }, { kind: "cone", name: "bank", note: "", at: [0, 0], height: 6, foot: 30 }],
    waters: [{ name: "drawn", note: "", outline: [[-20, -20], [20, -20], [20, 20], [-20, 20]], level: -0.3, bed: { kind: "land" } },
             { name: "dug", note: "", outline: [[5, -20], [20, -20], [20, 20], [5, 20]], level: -0.3, bed: { kind: "flat", y: -1.5 } }] };
  const g3 = groundOf(three), r3 = readPack(...(({ header, data }) => [header, data] as const)(packOf(three, { tiles: [{ x0: -40, z0: -40, cell: 10, nx: 9, nz: 9 }] })));
  for (const [x, z] of [[6, 1], [8, -3], [12, 2], [-3, 4]] as const) {
    expect(r3.water(x, z)?.name ?? null).toBe(g3.water(x, z)?.name ?? null);
    if (r3.bed(x, z) !== null && g3.water(x, z)?.name === "dug") expect(r3.bed(x, z)!).toBeCloseTo(g3.bed(x, z), 4);
  }
  for (let x = 240; x < 280; x += 1.3) expect(Math.abs(r.bed(x, 3)! - g.bed(x, 3))).toBeLessThan(0.5);
});

test("a soft max joins a hill to the plain with a fillet within `soft` metres, and is exactly the higher beyond it", () => {
  const doc = (soft?: number): GroundDoc => ({ v: 1, name: "t", note: "", pieces: [
    { kind: "plane", name: "plain", note: "", y: 10 },
    { kind: "cone", name: "hill", note: "", at: [0, 0], height: 40, foot: 400, op: "max", soft },
  ], waters: [] });
  const hard = groundOf(doc()), soft = groundOf(doc(8));
  expect(hard.bed(300, 0)).toBeCloseTo(10, 6);               // the cone is 10 there: a crease
  expect(soft.bed(300, 0)).toBeCloseTo(12, 6);               // the fillet's top: soft / 4 above
  expect(soft.bed(0, 0)).toBeCloseTo(40, 6);                 // far apart: exactly the higher
  expect(soft.bed(390, 0)).toBeCloseTo(10, 6);
  for (let x = 250; x < 350; x += 1) expect(soft.bed(x, 0)).toBeGreaterThanOrEqual(hard.bed(x, 0) - 1e-9);
});


test("the world's own ground (base/ground) holds together: the garden as drawn, the river into the lake, the Stone dry, the sea off the barrier", async () => {
  const { loadGroundDoc } = await import("../src/world/ground-file.ts");
  const g = groundOf(loadGroundDoc(fileURLToPath(new URL("../../base/ground/world.json", import.meta.url))));
  expect(Math.abs(g.bed(0, 0))).toBeLessThan(0.5);                       // the house stands on the garden's drawn ground
  expect(g.water(300, 150)?.name).toBe("the river");                     // the reach, by the page's drawing
  expect(g.water(523, 330)?.name).toBe("the river's mouth");              // round from the reach's end to the Inflow
  expect(g.water(400, 376)?.name).toBe("the river's mouth");              // the lake's Inflow, where the river comes in
  expect(g.water(2000, 1449.6)?.name).toBe("the lake");                   // over the Weir's sill, the lake until it falls
  expect(g.bed(2000, 1449.6)).toBeLessThan(g.doc.waters.find((w) => w.name === "the lake")!.level);
  expect(g.water(2300, 1640)?.name).toBe("the Weir's river");             // cut through to the sea, not across 819 m of dry land
  expect(g.water(-9.6, -13)?.name).toBe("the brook");                     // under the front bridge, and the west
  expect(g.water(-23.4, -0.6)?.name).toBe("the brook");
  expect(g.water(18.4, -26.8)?.name).toBe("the brook");                   // its tail, under a metre wide
  expect(g.water(20.05, -3.72)?.name).toBe("the courtyard rill");         // the Glade's threshold rill, drawn untagged
  expect(g.water(15.2, -0.2)?.name).toBe("the courtyard spring");
  expect(g.water(3, 3)).toBeNull();                                       // the house's floor: its indoor pools are the house's
  expect(g.water(1100, 1000)?.name).toBe("the lake");
  expect(g.water(1100, 1000)!.depth).toBeGreaterThan(10);
  expect(g.water(1250, 780)).toBeNull();                                 // the Stone
  expect(g.water(1100, 2400)?.name).toBe("the sea");
  expect(g.water(1100, 1900)).toBeNull();                                // the barrier between them
  expect(g.top(-650, 1126)).toBeGreaterThan(470);                        // the mountain's summit
  // the lake is nowhere deeper than its own deepest (14 m by its depth()): a maker that sank its west end to 22 m failed here
  for (let x = -200; x <= 2400; x += 20) for (let z = 320; z <= 1760; z += 20) { const w = g.water(x, z); if (w?.name === "the lake") expect(w.depth).toBeLessThanOrEqual(14.01); }
  // nowhere round the lake's ring is the land lower than its level, but at the river's mouth and the cut, which are water
  const ring = g.doc.waters.find((w) => w.name === "the lake")!, level = ring.level;
  for (let a = 0; a < ring.outline.length; a += 6) {
    const [x, z] = ring.outline[a]!, [cx, cz] = [1100, 1000], d = Math.hypot(x - cx, z - cz), [ox, oz] = [x + ((x - cx) / d) * 30, z + ((z - cz) / d) * 30];
    if (g.water(ox, oz)) continue;
    expect(g.bed(ox, oz)).toBeGreaterThan(level);
  }
});

test("a water in pieces is one water: a brook passing under a bridge is the brook on both sides and under it", () => {
  const doc: GroundDoc = { v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: 0.5 }],
    waters: [{ name: "the brook", note: "", outline: [[0, 0], [10, 0], [10, 3], [0, 3]], parts: [{ outline: [[12, 0], [22, 0], [22, 3], [12, 3]], holes: [[[15, 1], [16, 1], [16, 2], [15, 2]]] }], level: -0.1, bed: { kind: "flat", y: -0.6 } }] };
  const g = groundOf(doc), r = readPack(...(({ header, data }) => [header, data] as const)(packOf(doc, { tiles: [{ x0: -5, z0: -5, cell: 1, nx: 33, nz: 14 }] })));
  for (const [x, z, want] of [[5, 1.5, "the brook"], [18, 2.5, "the brook"], [15.5, 1.5, null], [11, 1.5, null]] as const) {
    expect(g.water(x, z)?.name ?? null).toBe(want);
    expect(r.water(x, z)?.name ?? null).toBe(want);
  }
});

test("a channel's bed is deepest along its middle and rises to its level at the edge over its banks", () => {
  const g = groundOf({ v: 1, name: "t", note: "", pieces: [{ kind: "plane", name: "floor", note: "", y: 2 }],
    waters: [{ name: "c", note: "", outline: [[0, 0], [100, 0], [100, 30], [0, 30]], level: -0.3, bed: { kind: "channel", y: -1.5, banks: 8 } }] });
  expect(g.bed(50, 15)).toBeCloseTo(-1.5, 6);
  expect(g.bed(50, 0.5)).toBeGreaterThan(-0.4);
  expect(g.bed(50, 4)).toBeCloseTo(-0.3 - 1.2 * 0.5, 6);
  expect(g.water(50, 0.5)?.depth).toBeLessThan(0.1);
});

