// The page's rule for the lake's craft (home/web/built/lake-craft.js): carried on by a fix, eased to the next, never run on by a
// fix nobody is renewing.
import { expect, test } from "bun:test";
import { carrying, easeTo, EASE_S, frame, poseOf, SNAP_M, turnTo } from "../../home/web/built/lake-craft.js";

const T0 = 1_796_400_000_000;
const fix = (over = {}) => ({ id: "wren/dinghy", name: "Dinghy", owner: "wren", kind: "sailing boat", length_m: 4.2, span_m: null, where: "water", anchored: false, lamp: false,
  at_ms: T0, x: 1000, z: 800, up: 0, heading_deg: 30, east_m_s: 1.5, south_m_s: 2, up_m_s: 0, turn_deg_s: 6, speed_m_s: 5, ...over });
const lake = (craft, over = {}) => ({ known: true, open: true, observed_at: new Date(T0).toISOString(), fresh_until_ms: T0 + 25_000, carry: true, hour: 13, rate: 0.5, craft, works: {}, ...over });

test("while the lake is telling she is carried on by her way and her turn", () => {
  const lc = lake([fix()]);
  expect(carrying(lc, T0 + 10_000)).toBe(true);
  expect(poseOf(lc.craft[0], lc, T0 + 10_000)).toEqual({ x: 1015, z: 820, up: 0, heading_deg: 90 });
});

test("when the lake goes quiet she stops where she had been carried to, and is not run on", () => {
  const lc = lake([fix()]);
  const atQuiet = poseOf(lc.craft[0], lc, T0 + 25_000);
  expect(atQuiet).toEqual({ x: 1037.5, z: 850, up: 0, heading_deg: 180 });
  expect(carrying(lc, T0 + 25_001)).toBe(false);
  expect(poseOf(lc.craft[0], lc, T0 + 600_000)).toEqual(atQuiet);
  const drawn = frame(new Map(), lc, T0 + 600_000, 0.016);
  expect(drawn[0].last_known).toBe(true);
});

test("with the lake shut she lies where her last fix left her", () => {
  const lc = lake([fix({ east_m_s: 0, south_m_s: 0, turn_deg_s: 0 })], { open: false });
  expect(poseOf(lc.craft[0], lc, T0 + 3_600_000)).toEqual({ x: 1000, z: 800, up: 0, heading_deg: 30 });
  expect(frame(new Map(), lc, T0 + 3_600_000, 0.016)[0].last_known).toBe(true);
});

test("a new fix a boat's length off is eased to, not jumped to, and a far one is a move", () => {
  const drawn = { x: 1000, z: 800, up: 0, heading_deg: 350 };
  const near = easeTo(drawn, { x: 1003, z: 800, up: 0, heading_deg: 10 }, 0.1);
  expect(near.x).toBeGreaterThan(1000); expect(near.x).toBeLessThan(1001);
  expect(turnTo(350, 10)).toBe(20);
  expect(near.heading_deg > 350 || near.heading_deg < 10).toBe(true);          // the short way, through north
  // after a few ease times she is all but there
  let p = drawn; for (let i = 0; i < 60; i++) p = easeTo(p, { x: 1003, z: 800, up: 0, heading_deg: 10 }, EASE_S / 10);
  expect(Math.abs(p.x - 1003)).toBeLessThan(0.02);
  expect(easeTo(drawn, { x: 1000 + SNAP_M + 1, z: 800, up: 0, heading_deg: 10 }, 0.016).x).toBe(1000 + SNAP_M + 1);
});

test("a frame keeps who is out, drops who has gone ashore, and an unknown lake keeps nothing", () => {
  const shown = new Map();
  let out = frame(shown, lake([fix(), fix({ id: "ellis/lantern", name: "Lantern", kind: "submersible", up: -3 })]), T0, 0.016);
  expect(out.map((c) => c.id)).toEqual(["wren/dinghy", "ellis/lantern"]);
  expect(out[1].up).toBe(-3);
  out = frame(shown, lake([fix()]), T0 + 2_000, 0.016);
  expect([...shown.keys()]).toEqual(["wren/dinghy"]);
  expect(out[0].last_known).toBe(false);
  expect(frame(shown, { known: false }, T0 + 4_000, 0.016)).toEqual([]);
  expect(shown.size).toBe(0);
});

test("a fix from before the lake told her rate of turn carries her straight", () => {
  const old = fix(); delete old.turn_deg_s;
  expect(poseOf(old, lake([old]), T0 + 10_000).heading_deg).toBe(30);
});

test("the overhead can tell a turn, a climb and a moving hull from a still picture", () => {
  const lc = lake([fix({up_m_s: 3, deck: {hands: {helm: 'a hand'}}})]);
  const moving = frame(new Map(), lc, T0, 0.1)[0];
  expect(moving).toMatchObject({east_m_s: 1.5, south_m_s: 2, up_m_s: 3, turn_deg_s: 6});
  expect(moving).not.toHaveProperty("deck");
  expect(frame(new Map(), lc, T0+26000, 0.1)[0]).toMatchObject({east_m_s: 0, south_m_s: 0, up_m_s: 0, turn_deg_s: 0});
});
