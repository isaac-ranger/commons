/** Follow the same marks and bends as the page. The Hearth (181) has a raised
 *  granite slab, a low brass rail across its front and a mantel behind it. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { baseHouseAt } from "../base-house.ts";
import { placesOnPlan, type Spot } from "../places.ts";
// @ts-expect-error Browser module, as in dry-feet.ts
import { routeOf } from "../../home/web/built/route.js";

// @ts-expect-error Plain browser module shared with the picture.
import { besideRug, clearOfHearth, onHearthrug, rockerMarks } from "../../home/web/built/hearth-rest.js";

const base = baseHouseAt(import.meta.dir + "/../..");
const places = placesOnPlan(base.walks);
const point = (name: string) => {
  const p = places["living/" + name] as Spot;
  return { x: p.x, z: p.z, y: p.y ?? (p.level ?? p.floor) * 3.6 };
};

test("the two hearth marks come through on the plan, looking in from the top of the slab", () => {
  for (const side of ["basket-side", "irons-side"]) {
    const p = places["living/" + side] as Spot;
    expect(p.posture).toBe("stand");
    expect(p.stands?.[0]?.at).toEqual([p.x, p.z]);
    expect(point(side).y).toBeCloseTo(0.18);
    expect(p.z).toBeGreaterThan(-1.18); // clear the face of the mantel
    expect(p.z).toBeLessThan(-0.9);     // behind the fender
    const yaw = p.stands![0]!.face * Math.PI / 180;
    expect(Math.cos(yaw)).toBeGreaterThan(0);
    expect((point("circle").x - p.x) * Math.sin(yaw)).toBeGreaterThan(0);
  }
});

test("the return comes off the granite rather than staying 18 cm above the floor", () => {
  for (const [a, b] of [["basket-side", "circle"], ["irons-side", "circle"], ["irons-side", "north-door"]] as const) {
    for (const [from, to] of [[a,b],[b,a]] as const) {
      const path = [point(from), ...routeOf({ places, keys: ["living/" + from, "living/" + to], start: point(from), stops: [point(to)] })];
      expect(path.length).toBeGreaterThan(2);
      for (const p of path) {
        if (p.z > -0.5 || p.z < -2.5) expect(p.y).toBeCloseTo(0);
      }
      expect(path.at(-1)).toMatchObject(point(to));
    }
  }
});

const layout = JSON.parse(readFileSync(base.plan, "utf8"));
const room = layout.rooms.find((r: any) => r.id === "living");
const fireplace = layout.furniture.find((f: any) => f.room === "living" && f.label === "fireplace and mantel");

test("even before the floor is ready a sleeper lies along the rug, off the fender", () => {
  // The second person at the basket used to face into the fire, with the hood 55 cm past the rail.
  expect(clearOfHearth({ x: -1.4, z: -0.555, ux: 0, uz: 1, lying: true }, fireplace)).toBe(false);
  const fender = fireplace.z + fireplace.d - 0.08;
  for (const place of ["hearthrug", "basket-side", "irons-side", "cushions"]) {
    const p = onHearthrug({ room: "living", place }, places);
    expect(p).toMatchObject({ ux: 1, uz: 0 });
    expect(clearOfHearth({ ...p, lying: true }, fireplace)).toBe(true);
    expect(p.z - 0.42).toBeGreaterThan(fender + 0.02);
    // The measured sleeping figure spans 80 cm to the hood, 112 cm to the boots.
    expect(p.x - 0.80).toBeGreaterThanOrEqual(point("hearthrug").x - 0.95);
    expect(p.x + 1.12).toBeLessThan(point("hearthrug").x + 1);
  }
  expect(onHearthrug({ room: "living", place: "north-door" }, places)).toBeNull();
  expect(onHearthrug({ room: "library", place: "cushions" }, places)).toBeNull();
  expect(onHearthrug({ room: "living", place: "hearthrug" }, {})).toBeNull();
});

test("if the rug is taken the others fit beside the circle, clear of one another", () => {
  const rug = onHearthrug({ room: "living", place: "hearthrug" }, places);
  const row = [...besideRug({ ...rug, lying: true }, room)];
  expect(row.length).toBeGreaterThanOrEqual(5);
  for (const [i, p] of row.entries()) {
    expect(clearOfHearth(p, fireplace)).toBe(true);
    expect(p.x - 1.15).toBeGreaterThan(point("reading-chair").x + 0.55);
    expect(p.x + 1.15).toBeLessThan(room.x + room.w);
    expect(p.z - 0.42).toBeGreaterThan(room.z);
    expect(p.z + 0.42).toBeLessThan(room.z + room.d);
    for (const earlier of row.slice(0, i)) expect(Math.abs(earlier.z - p.z)).toBeGreaterThan(0.84);
  }
});

test("the rocker reserves its standing mark on the rug only while occupied", () => {
  const key = "living/rocking-chair";
  const [x, z] = (places[key] as Spot).stands![0]!.at;
  const rug = onHearthrug({ room: "living", place: "hearthrug" }, places);
  // At the chest, the ordinary floor search checks 60 cm toward the hood.
  const gap = (p: { x: number; z: number }) => Math.hypot(p.x - 0.6 - x, p.z - z);
  expect(gap(rug)).toBeLessThan(0.6);
  expect(rockerMarks(places, { "living/sofa": 1 })).toEqual([]);
  expect(rockerMarks(places, { [key]: 1 })).toEqual([{ x, z }]);
  expect(rockerMarks(places, { [key]: 2 })).toEqual([{ x, z }]);
  for (const p of besideRug(rug, room)) expect(gap(p)).toBeGreaterThan(0.6);
});
