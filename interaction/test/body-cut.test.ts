/**
 * A body put somewhere stays there. A cut is a short fade, and a step out of a keeper's room can come before the fade is
 * over: the fade then took the body back to the parked room, and the next step walked it home over six kilometres of sea.
 */
import { expect, mock, test } from "bun:test";
import { join } from "node:path";

const BUILT = join(import.meta.dir, "../../home/web/built");
mock.module("three", () => require(join(BUILT, "vendor/three.module.min.js")));

test("put somewhere in the middle of a fade, a body stays where it was put, whole, and has nowhere left to go", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { makeBody } = await import(join(BUILT, "bodies.js"));
  const b = makeBody("jo", "#ffffff", { peg: true }), landing = new THREE.Vector3(6003, 0, -2), hall = new THREE.Vector3(5, 7.2, 4.5);
  b.place(new THREE.Vector3(6001, 0, -5));
  b.move([landing], { unseen: true });
  b.idle(0, 0.2);
  b.place(hall);
  for (let i = 1; i < 12; i++) b.idle(0.2 * i, 0.2);
  expect(b.root.position.toArray()).toEqual(hall.toArray());
  expect(b.root.scale.x).toBe(1);
  expect(b.bound).toBeNull();
});

test("dozing on a bench changes the pose at the cut, then wakes on the cushion", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { makeBody } = await import(join(BUILT, "bodies.js"));
  const b = makeBody("jo", "#ffffff", { peg: true });
  const seat = new THREE.Vector3(2, 0.06, -2), rug = new THREE.Vector3(1, 0.079, 0);
  const advance = (dt: number) => b.idle(1, dt);
  b.place(seat);
  b.settle("sit", 0, 0.55);
  b.move([rug], { unseen: true, settleAtCut: true });
  b.settle("lie", Math.PI / 2);
  advance(0.2);
  expect(b.root.position.z).toBe(seat.z);
  expect(b.root.position.y).toBeGreaterThan(seat.y + 0.3);
  expect(b.root.rotation.y).toBe(0);
  advance(0.2);
  expect(b.root.position.toArray()).toEqual(rug.toArray());
  expect(b.root.rotation.y).toBeCloseTo(Math.PI / 2, 6);
  advance(0.2); advance(0.2);
  expect(b.moving).toBe(false);
  b.move([seat], { unseen: true, settleAtCut: true });
  b.settle("sit", 0, 0.55);
  advance(0.2); advance(0.2);
  expect(b.root.position.y).toBeGreaterThan(0.55);
  expect(b.root.rotation.y).toBe(0);
  advance(0.2); advance(0.2);
  expect(b.root.position.toArray()).toEqual(seat.toArray());
  expect(b.moving).toBe(false);
  b.move([rug], { unseen: true, settleAtCut: true }); advance(0.1);
  b.place(seat); advance(0.4);
  expect(b.root.position.toArray()).toEqual(seat.toArray());
  b.dispose();
});
