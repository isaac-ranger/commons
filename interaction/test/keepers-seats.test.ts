/**
 * In a keeper's own room, a place to sit is a seat. The page stood everyone on the floor there: somebody who sat
 * down was in the middle of the stool's legs, not on top of it. A small room here: a floor, a stool in its corner, and one eye chosen on it.
 */
import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BUILT = join(import.meta.dir, "../../home/web/built");
mock.module("three", () => require(join(BUILT, "vendor/three.module.min.js")));
const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { readParked } = await import(join(BUILT, "parked.js"));

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.position.set(x, y, z); return m; };
const eye = (x: number, z: number, more = {}) => ({ target: [x, 1.35, z + 2], az: 0, el: 0, dist: 2, pocket: "World_cab", ...more });

async function cab() {
  const root = new THREE.Group(); root.name = "World_cab";
  root.add(box(6, 0.2, 6, 0, -0.1, 0), box(0.43, 0.6, 0.43, 1, 0.3, -1));
  const scene = new THREE.Scene(); scene.add(root);
  const frames = { cab: { "cab/on-stool": eye(1, -1.3, { seats: [{ at: [1, -1], face: -36, h: 0.6 }] }), "cab/door": eye(-1, 1.5) } };
  const before = globalThis.fetch; globalThis.fetch = (async () => ({ json: async () => frames })) as any;
  try {
    const parked = await readParked({ scene, hasPocket: () => true }, "x");
    return parked.open("cab", { "cab/on-stool": { x: 9, z: 9, posture: "sit", seats: [{ at: [9, 9], face: 0, h: 0.5 }] }, "cab/door": { x: 8, z: 8 } });
  } finally { globalThis.fetch = before; }
}
const at = (name: string, place = "on-stool", asleep = false) => ({ name, at: { room: "cab", place }, asleep });

test("the one there sits on the stool, at its height in the room itself, facing the way it faces", async () => {
  const room = await cab(), [x, z, y, seat] = room.standAt(at("ash"), [at("ash")], "jo");
  expect([x, z]).toEqual([1, -1]); expect(y).toBeCloseTo(0, 5);
  expect(seat.h).toBe(0.6); expect(seat.face).toBeCloseTo((-36 * Math.PI) / 180, 6);
  expect(room.places["cab/on-stool"].seats[0].at).toEqual([1, -1]);   // the pointer aims at the stool too
});

test("a second visitor, a sleeper and a body that can't sit have the floor beside it, never the inside of the stool", async () => {
  const room = await cab(), both = [at("ash"), at("wren")], off = (p: number[]) => Math.hypot(p[0] - 1, p[1] + 1);
  expect(room.standAt(both[1], both, "wren")[3]).toBeTruthy();           // you, before anyone sharing it with you
  const second = room.standAt(both[0], both, "wren"), sleeper = room.standAt(at("ash", "on-stool", true), [at("ash", "on-stool", true)], "jo"), cannot = room.standAt(at("jo"), [at("jo")], "jo", () => false);
  for (const p of [second, sleeper, cannot]) { expect(p[3]).toBeUndefined(); expect(p[2]).toBeCloseTo(0, 5); expect(off(p)).toBeGreaterThan(0.4); }
});

test("the way to a seat ends by sitting down from its front, and the way out starts there", async () => {
  const room = await cab(), door = room.standAt(at("ash", "door"), [at("ash", "door")], "jo"), seat = { x: 1, y: 0, z: -1 }, from = new THREE.Vector3(door[0], door[2], door[1]);
  const inward = room.walk(from, seat), out = room.walk(seat, from), front = [1 + Math.sin((-36 * Math.PI) / 180) * 0.7, -1 + Math.cos((-36 * Math.PI) / 180) * 0.7];
  expect(inward.at(-1).toArray()).toEqual([1, 0, -1]);
  expect([inward.at(-2).x, inward.at(-2).z]).toEqual([expect.closeTo(front[0], 5), expect.closeTo(front[1], 5)]);
  expect([out[0].x, out[0].z]).toEqual([expect.closeTo(front[0], 5), expect.closeTo(front[1], 5)]);
  expect(out.at(-1).distanceTo(from)).toBeLessThan(1e-6);
});

test("when your eye takes the stool, the companion sharing the spot stays beside you", async () => {
  const room = await cab(), companion = at("ann");
  const beside = room.besideVisitor(at("zoe").at, "zoe", [companion]);
  const [x, z, y, seat] = beside(companion);
  expect(seat).toBeUndefined();
  expect(y).toBeCloseTo(0, 5);
  expect(Math.hypot(x - 1, z + 1)).toBeGreaterThan(0.5);
});

async function rainBench() {
  const { parkedFrom } = await import(join(BUILT, "parked.js"));
  const { readFileSync } = await import("node:fs");
  const file = JSON.parse(readFileSync(join(BUILT, "approach-frames.json"), "utf8"));
  const room = "after-rain", place = "window-seat", key = room + "/" + place;
  const here = { room, place }, root = new THREE.Group(), scene = new THREE.Scene();
  root.name = "World_after-rain";
  // Local room coordinates in the baked piece. Tea ledge at the west end, window behind the bench.
  root.add(box(7.5, 0.08, 5.5, 2000, 0.02, -0.1), box(3.7, 0.41, 0.79, 1998.39, 0.25, -2.27),
    box(4.5, 3, 0.16, 1998.45, 1.5, -2.91), box(1.12, 0.11, 1.44, 1996.88, 0.7, -0.76));
  for (const x of [1997.2, 1998.39, 1999.58]) root.add(box(1.13, 0.18, 0.7, x, 0.52, -2.22));
  scene.add(root);
  const parked = parkedFrom({ scene, hasPocket: () => true }, file);
  const bench = parked.open(room, { [key]: { x: 7, z: -11, posture: "sit" } });
  return { parked, bench, key, here };
}

test("the window bench reserves the middle cushion on either page and keeps company inside", async () => {
  const { parked, bench, key, here } = await rainBench();
  const eye = parked.frames.get(key);
  expect(eye.x).toBeCloseTo(1998.39, 4);
  expect(eye.z).toBeCloseTo(-2.03, 4);
  expect(bench.eyeAt(here).up).toBeCloseTo(1.29, 3);
  const other = ["a", "b", "c", "d", "e"].map(name => ({ name, at: here }));
  const viewer = { name: "z", at: here }, everyone = [viewer, ...other];
  const positions = everyone.map(w => bench.standAt(w, everyone, viewer.name));
  const beside = bench.besideVisitor(here, viewer.name, other);
  expect(other.map(beside)).toEqual(positions.slice(1));
  expect(positions.slice(0, 3).map(p => p[0])).toEqual([1998.39, 1997.60, 1999.58]);
  for (const p of positions.slice(0, 3)) {
    expect(p[2] + p[3].top).toBeCloseTo(0.61, 4);
    // The seat is deep. Hips must be near the front or the seated shin comes through the cedar base.
    expect(-1.875 - p[1]).toBeGreaterThan(0.1);
    expect(-1.875 - p[1]).toBeLessThan(0.18);
    const front = p[0] + 0.7 * Math.sin(p[3].face);
    expect(front - 1997.44).toBeGreaterThan(0.25); // a stride clear of the tea ledge
  }
  const standing = bench.besideVisitor(here, viewer.name, other, () => false);
  for (const group of [positions.slice(3), other.map(standing)]) {
    for (const [i, p] of group.entries()) {
      expect(p[3]).toBeUndefined();
      expect(p[1]).toBeGreaterThan(-1.87);
      expect(p[2]).toBeCloseTo(0.06, 4);
      for (const q of group.slice(i + 1)) expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeGreaterThan(0.65);
    }
  }
});

test("sleepers get the length of the boards, including beside visitors who cannot sit", async () => {
  const { bench, here } = await rainBench();
  const able = (name: string) => !name.startsWith("standing");
  for (let asleep = 1; asleep <= 6; asleep++) {
    for (let standing = 0; standing <= 6 - asleep; standing++) {
      const group = Array.from({ length: 6 }, (_, i) => ({
        name: (i < asleep ? "asleep" : i < asleep + standing ? "standing" : "awake") + i,
        at: here, asleep: i < asleep,
      }));
      const positions = group.map(w => bench.standAt(w, group, "other", able));
      for (let i = 0; i < asleep; i++) {
        const [x, z, y, spot] = positions[i];
        expect(spot.face).toBeCloseTo(Math.PI / 2, 6);
        expect(z - 0.35).toBeGreaterThan(-1.87); // front of the bench
        expect(y).toBeCloseTo(0.06, 4);
        for (let j = i + 1; j < positions.length; j++) {
          const [ox, oz] = positions[j];
          // 90 cm to a hood, 110 cm to the tips of the boots.
          const dx = j < asleep ? Math.abs(x - ox) - 2 : Math.max(x - 0.9 - ox, ox - x - 1.1);
          expect(Math.hypot(Math.max(0, dx), z - oz)).toBeGreaterThan(0.62);
        }
      }
    }
  }
});

test("the viewer keeps the middle cushion when a companion falls asleep", async () => {
  const { bench, here } = await rainBench();
  const a = { at: here, name: "ann", asleep: true };
  const b = { at: here, name: "bob" };
  const where = bench.besideVisitor(here, "zoe", [a, b]);
  expect(where(a)[3].face).toBeCloseTo(Math.PI / 2, 6);
  expect(where(a)[1]).toBeGreaterThan(-1);
  expect(where(b)[0]).toBeCloseTo(1997.60, 3);
  a.asleep = false;
  expect(where(a)[0]).toBeCloseTo(1997.60, 3);
  expect(where(b)[0]).toBeCloseTo(1999.58, 3);
});

test("on the den's sofa somebody who nods off stays in their own seat, nobody else moves, and nobody who can't sit is stood where another is", async () => {
  const frames = { den: JSON.parse(readFileSync(join(BUILT, "approach-frames.json"), "utf8")).den }, root = new THREE.Group(), scene = new THREE.Scene();
  root.name = "World_den"; root.position.set(3000, 0, 9000); root.add(box(3.6, 0.2, 6, 0, -0.49, -0.6)); scene.add(root);
  const before = globalThis.fetch; globalThis.fetch = (async () => ({ json: async () => frames })) as any;
  try {
    const parked = await readParked({ scene, hasPocket: () => true }, "x"), places = Object.fromEntries(Object.keys(frames.den).map((k) => [k, { x: 0, z: 0 }]));
    const room = parked.open("den", places), on = (name: string, place = "sofa", asleep = false) => ({ name, at: { room: "den", place }, asleep });
    const spot = (w: any, all: any[], canSit?: any) => room.standAt(w, all, "jo", canSit).slice(0, 2);
    const awake = [on("ellis"), on("jo")], dozing = [on("ellis", "sofa", true), on("jo")];
    for (const i of [0, 1]) { expect(spot(dozing[i], dozing)).toEqual(spot(awake[i], awake)); expect(room.standAt(dozing[i], dozing, "jo")[3].h).toBeGreaterThan(0.3); }
    const four = [on("ann", "sofa", true), on("ed"), on("jo"), on("wren")];   // one too many: whoever's asleep gives up the seat
    expect(four.map((w) => !!room.standAt(w, four, "jo")[3]?.h)).toEqual([false, true, true, true]);
    const stones = ["sofa", "round-chair", "loveseat", "wooden-chair"].map((p, i) => on(`stone-${i}`, p)), stood = stones.map((w) => spot(w, stones, () => false));
    for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) expect(Math.hypot(stood[i][0] - stood[j][0], stood[i][1] - stood[j][1])).toBeGreaterThan(0.7);
  } finally { globalThis.fetch = before; }
});

test("a chair that tips says how it lays its sitter, and all of it reaches the page, a nought too", async () => {
  const { baseHouse } = await import("../base-house.ts"), { placesOnPlan } = await import("../places.ts"), { walks } = baseHouse({});
  const said = JSON.parse(readFileSync(join(walks, "living.json"), "utf8")).places.recliner.seats[0].lean;
  expect(said.thighs).toBe(0); expect((placesOnPlan(walks)["living/recliner"] as any).seats[0].lean).toEqual(said);
});
