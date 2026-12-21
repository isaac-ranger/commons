/**
 * The picture shown while the 3D house loads (home/web/built/stall.js): when it comes up, what its line says,
 * and that a person lands on the plate's own pixel, as Thin puts them there.
 */
import { expect, test } from "bun:test";
import { blankFrame, onPlate, pickStill, pinPlace, stillLine } from "../../home/web/built/stall.js";

const waiting = { stages: [{ step: "webgl", at_ms: 100, ok: true }, { step: "pieces", at_ms: 4000, ok: true, detail: "112 of 277 pieces loaded" }], done: false };

test("the very first available picture shows while the drawing code and models arrive", () => {
  const one = { day: "day" };
  expect(pickStill(undefined, false, one, "night")).toBe("day");
  expect(pickStill(waiting, false, one, "night")).toBe("day");
  expect(pickStill(waiting, true, { ...one, night: "night" }, "night")).toBe("night"); // ready may precede the first frame
  expect(pickStill(waiting, false, {}, "day")).toBeUndefined();
});

test("a late picture cannot cover a real frame or a ready page without a report", () => {
  expect(pickStill({ ...waiting, done: true }, true, { day: "day" }, "day")).toBeUndefined();
  expect(pickStill(undefined, true, { day: "day" }, "day")).toBeUndefined();
});

test("a person can keep the picture after a frame and can get back to the same 3D view", () => {
  const loaded = { ...waiting, done: true }, available = { day: "day", night: "night" };
  expect(pickStill(loaded, true, available, "night", true)).toBe("night");
  expect(pickStill(loaded, true, available, "night", false)).toBeUndefined();
  expect(pickStill(loaded, true, {}, "night", true)).toBeUndefined();
});

test("the line is short, in the report's own count", () => {
  expect(stillLine(waiting)).toBe("Still picture · Loading 3D (112 of 277)");
  expect(stillLine({ stages: [{ step: "pieces", ok: true, detail: "0 of 32 pieces loaded." }] })).toBe("Still picture · Loading 3D (0 of 32)");
  expect(stillLine(undefined)).toBe("Still picture · Loading 3D");
  expect(stillLine({ stages: [{ step: "modules", ok: false }] })).toBe("Still picture · 3D interrupted");
  expect(stillLine({ stages: [{ step: "models", ok: true }] })).toContain("Drawing the first frame");
});

test("every piece arrived and the frame came back blank: the still goes up at once", () => {
  const black = { stages: [...waiting.stages, { step: "pieces", ok: true, at_ms: 9000, detail: "32 of 32 pieces loaded." }, { step: "pixels", ok: false, at_ms: 9500 }], done: false };
  expect(blankFrame(black)).toBe(true);
  expect(pickStill(black, true, { day: "day" }, "day")).toBe("day");
  expect(stillLine(black)).toBe("Still picture · 3D returned a blank frame");
  expect(blankFrame(waiting)).toBe(false);
});

test("a point lands where the plate's camera puts it", () => {
  // An orthographic camera looking down -z with a 20 m square view: x and y map straight across a 1000 px plate.
  const plate = { w: 1000, h: 1000, viewProj: [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, -0.1, 0, 0, 0, 0, 1] };
  expect(onPlate(plate, 0, 0, 0)).toEqual({ x: 500, y: 500, front: true });
  expect(onPlate(plate, 5, 5, 0)).toEqual({ x: 750, y: 250, front: true });
});

test("six people sharing a spot keep separate names clear of the controls", () => {
  const bounds = { width: 455, height: 277 }, used: { top: number, left: number, width: number }[] = [];
  for (const width of [42, 46, 43, 39, 48, 53]) {
    const box = pinPlace(279, 156, width, bounds, used)!;
    expect(box).toBeDefined();
    expect(box.top + 20).toBeLessThan(bounds.height - 88);
    expect(box.left).toBeGreaterThan(0);
    expect(box.left + box.width).toBeLessThan(bounds.width);
    for (const other of used)
      expect(Math.abs(box.top - other.top) >= 20 || box.left >= other.left + other.width || other.left >= box.left + box.width).toBe(true);
    used.push(box);
  }
});
