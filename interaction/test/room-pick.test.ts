/** A click into an open room should reach the same floor as the picture. From above
 *  the living room the library used to take the click meant for a downstairs chair. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { baseHouseAt } from "../base-house.ts";
import { placesOnPlan } from "../places.ts";
// @ts-expect-error The page's own projection and picking modules.
import { Box3, PerspectiveCamera, Ray, Raycaster, Vector3 } from "../../home/web/built/vendor/three.module.min.js";
// @ts-expect-error Plain JS, the same picker on hover and click.
import { clearName, nameFromSeat, roomUnderRay, spotUnderRay, targetsIn } from "../../home/web/built/room-pick.js";

const base = baseHouseAt(import.meta.dir + "/../..");
const layout = JSON.parse(readFileSync(base.plan, "utf8"));
const rooms = layout.rooms;
const floor = layout.floor_height;
const boxOf = (r: any) => {
  const levels = r.floors ?? [r.floor];
  return new Box3(new Vector3(r.x, Math.min(...levels) * floor, r.z),
    new Vector3(r.x + r.w, (Math.max(...levels) + 1) * floor, r.z + r.d));
};
const pick = (eye: number[], target: number[], open: string | null) => {
  const a = new Vector3(...eye);
  const ray = new Ray(a, new Vector3(...target).sub(a).normalize());
  return roomUnderRay(ray, rooms, open, boxOf, new Vector3())?.id;
};

test("through the lifted roof the living room gets its seats and both ends of the hearth", () => {
  const targets: number[][] = [];
  for (const [key, p] of Object.entries(placesOnPlan(base.walks))) {
    if (!key.startsWith("living/") || !("x" in p)) continue;
    const y = p.y ?? (p.level ?? p.floor) * floor;
    if (p.seats?.length) {
      for (const s of p.seats) targets.push([s.at[0], y + (s.h ?? 0.45), s.at[1]]);
    } else targets.push([p.x, y + 0.15, p.z]);
  }
  expect(targets.length).toBeGreaterThanOrEqual(14);
  for (const eye of [[-0.6, 40, -0.3], [8, 28, -7], [-9, 28, 5], [-0.6, 1.65, 2.4]]) {
    for (const target of targets) expect(pick(eye, target, "living")).toBe("living");
  }
});

test("when the house closes the upstairs room can be picked, and a miss still misses", () => {
  const eye = [-2, 30, 0], floorBelow = [-2, 0, 0];
  expect(pick(eye, floorBelow, "living")).toBe("living");
  expect(pick(eye, floorBelow, null)).toBe("library");
  expect(pick(eye, floorBelow, "kitchen")).toBe("library");
  expect(pick(eye, [60, 10, 50], "living")).toBeUndefined();
});

test("at eye level a door nearly beside you cannot take a click in front of you", () => {
  const places = placesOnPlan(base.walks);
  const camera = new PerspectiveCamera(62, 1280 / 740, 0.08, 6000);
  camera.position.set(-2.3, 1.78, -1.055); // basket end, a quarter turn from its usual bearing
  const az = 65 * Math.PI / 180, tilt = -0.06;
  camera.lookAt(camera.position.clone().add(new Vector3(-Math.sin(az) * Math.cos(tilt), Math.sin(tilt), Math.cos(az) * Math.cos(tilt))));
  camera.updateMatrixWorld();
  const project = (x: number, y: number, z: number) => {
    const p = new Vector3(x, y, z).project(camera);
    return { x: (1 + p.x) * 640, y: (1 - p.y) * 370, front: p.z < 1 };
  };
  const center = () => {
    const caster = new Raycaster();
    caster.setFromCamera({ x: 0, y: 0 }, camera);
    return spotUnderRay(caster.ray, new Vector3(), { places, room: "living", floor, project }, 640, 370);
  };
  expect(center()).toBeNull();
  camera.lookAt(-0.6, 0.15, 2.4);
  camera.updateMatrixWorld();
  expect(center()?.place).toBe("south-door");
  camera.lookAt(-3.282, 0.45, 1.25);
  camera.updateMatrixWorld();
  expect(center()).toMatchObject({ place: "sofa", sit: true });
});

test("the seat already taken never offers itself or the next seat over", () => {
  const places = { "living/chair": { x: 0, z: 0, floor: 0 }, "living/next": { x: 0.5, z: 0, floor: 0 } };
  const ray = new Ray(new Vector3(0, 30, 0), new Vector3(0, -1, 0));
  const project = (x: number) => ({ x: x * 20, y: 0, front: true });
  const point = new Vector3();
  const pickHere = (room: string, place: string, x = 0) =>
    spotUnderRay(ray, point, { places, room: "living", floor, project, at: { room, place } }, x, 0);
  expect(pickHere("living", "chair")).toBeNull();
  expect(pickHere("library", "chair")?.place).toBe("chair");
  expect(pickHere("living", "chair", 10)?.place).toBe("next");
});

test("names stay clear of the armchair and all three sofa cushions as people walk", () => {
  const marks = targetsIn(placesOnPlan(base.walks), "living", floor);
  expect(marks.filter((m: any) => m.spot.place === "sofa")).toHaveLength(3);
  // From the 1280 x 800 walk. A name centred at (474, 332) sat on two of the cushions.
  const centres = [[417, 305], [450, 313], [469, 323], [487, 332]] as const;
  const seats = centres.map(([x, y]) => ({ l: x - 12, r: x + 12, t: y - 12, b: y + 12 }));
  for (let x = 380; x <= 530; x += 5) {
    const occupied = [...seats];
    for (const cx of [x, 474, 417]) {
      const y = clearName(cx, 343, 64, 22, occupied, 800);
      expect(y).not.toBeNull();
      for (const [px, py] of centres) {
        expect(Math.abs(cx - px) > 44 || y < py - 12 || y - 22 > py + 12).toBe(true);
      }
    }
  }
});

test("a name blocked by the controls can go below a seat, never on top of it", () => {
  const blocks = [{ l: 0, r: 280, t: 0, b: 120 }, { l: 90, r: 120, t: 130, b: 160 }];
  expect(clearName(100, 152, 70, 22, [...blocks], 450)).toBeGreaterThan(182);
  expect(clearName(100, 152, 70, 22, [...blocks], 175)).toBeNull();
});

test("from the sofa a sleeper's name sits just above the coat and away from the upright visitor", () => {
  const camera = new PerspectiveCamera(62, 815 / 720, 0.08, 6000);
  const places = placesOnPlan(base.walks), sofa = places["living/sofa"];
  if (!sofa || !("x" in sofa) || !sofa.seats?.[0]) throw new Error("expected a seat on the living-room sofa");
  const seat = sofa.seats[0];
  const az = -seat.face * Math.PI / 180, tilt = -0.06;
  camera.position.set(seat.at[0], 1.19, seat.at[1]);
  camera.lookAt(camera.position.clone().add(new Vector3(-Math.sin(az) * Math.cos(tilt), Math.sin(tilt), Math.cos(az) * Math.cos(tilt))));
  camera.updateMatrixWorld();
  const project = (x: number, y: number, z: number) => {
    const p = new Vector3(x, y, z).project(camera);
    return { x: (1 + p.x) * 407.5, y: (1 - p.y) * 360 };
  };
  const body = { root: { position: new Vector3(-1.4, 0, -0.24), rotation: { y: Math.PI / 2 } }, height: 1.86,
    rig: { kind: "skeletal", clips: ["idle", "lie"] }, moving: false };
  const q = nameFromSeat(project, body, "lie");
  const occupied = [{ l: 16, r: 314, t: 0, b: 169 }];
  for (const t of targetsIn(places, "living", floor)) {
    const { x, y } = project(t.x, t.y, t.z);
    if (x > 0 && x < 815 && y > 0 && y < 720) occupied.push({ l: x - 12, r: x + 12, t: y - 12, b: y + 12 });
  }
  const bottom = clearName(q.x, q.y - 6, 100, 22, occupied, 720);
  expect(q.x - 50).toBeGreaterThan(135);
  expect(q.x + 50).toBeLessThan(260);
  expect(bottom).toBeGreaterThan(425);
  expect(bottom).toBeLessThan(470);
  const standing = nameFromSeat(project, body, "stand");
  expect(nameFromSeat(project, { ...body, moving: true }, "lie")).toEqual(standing);
  expect(nameFromSeat(project, { ...body, rig: { kind: "procedural" } }, "lie")).toEqual(standing);
  expect(nameFromSeat(project, { ...body, rig: { kind: "peg" } }, "lie").y).toBeGreaterThan(425);
});
