import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore } from "../src/world/core.ts";
import kinds from "../src/world/kinds/index.ts";
import { HOME_ROOMS, lamp } from "../src/world/kinds/lamp.ts";
import lifeHabitats, { LIFE_ID, lifeHabitatKind } from "../src/world/kinds/life-habitats.ts";
import eastField from "../src/world/kinds/field.ts";
import { reportKind } from "../src/world/kinds/yard.ts";
import { INFLOW_ID } from "../../interaction/inflow-life.ts";
import { EAST_FIELD_HABITAT_ID } from "../../interaction/field-life.ts";
import { LIFE_WAKE_MS, type LifeHub } from "../../interaction/life-habitats.ts";
import { sunOverYard } from "../../interaction/sun.ts";
import { intent } from "../src/world/intent.ts";

const WALKS = baseHouse({}).walks;
const HOMES = {
  reed: "scaffold/doors",
  ellis: "trailhead/gap",
  ash: "lookout/landing",
  wren: "river/south-end",
  birch: "after-rain/threshold",
};

function findEveningDuskUtc(): number {
  const base = Date.UTC(2026, 10, 12, 15, 0, 0);
  for (let min = 0; min < 360; min += 5) {
    const ms = base + min * 60_000;
    const s = sunOverYard(ms);
    if (s.phase === "dusk" && s.azimuth_deg >= 180) return ms;
  }
  throw new Error("no evening dusk timestamp found");
}

const open: WorldCore[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const c of open.splice(0)) try { c.close(); } catch {}
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function spawnWorld(nowInit: number, moved: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-field-"));
  dirs.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ...HOMES, ...moved } }));
  // This world's cast is five agents, so its household is too: the checkout's house file (Jo and Ellis), whose
  // one pane would say nothing about whether a step into the field shuts all five.
  const house = join(dir, "house.json");
  writeFileSync(house, JSON.stringify({ rooms: [], household: {
    siblings: Object.keys(HOMES), humans: ["jo"],
    colours: { ellis: "amber", ash: "green", wren: "indigo", reed: "teal", birch: "soft rose" },
  } }));
  let now = nowInit;
  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    house,
    kinds,
    now: () => now,
    realClock: false,
    log: () => {},
  });
  core.start();
  open.push(core);
  return { core, advance: (ms: number) => { now += ms; core.tick(); } };
}

test("field is a home room on the lighthouse lamp and batches east-field cleanly inside outdoor-life", () => {
  expect(HOME_ROOMS).toContain("field");
  const t0 = findEveningDuskUtc();
  const { core } = spawnWorld(t0, { birch: "field/wall", reed: "field/wall" });

  const life = core.entity(LIFE_ID)!.data.life as LifeHub;
  expect(life.habitats.map(h => h.id)).toEqual(["brook-north-run", EAST_FIELD_HABITAT_ID, INFLOW_ID]);
  const outdoorBefore = structuredClone(core.entity(LIFE_ID));
  const gardenBefore = structuredClone(core.entity("grounds-garden"));

  // Stepping into the field keeps all five lighthouse panes open
  const lampWords = core.describeFor("jo", { room: "lighthouse", place: "lamp-room" })
    .find(d => d.kind === "lamp")?.words ?? "";
  expect(lampWords).toMatch(/all five panes/i);

  // Reading the field does not mutate outdoor-life or grounds-garden
  const wallDesc = core.describeFor("birch", { room: "field", place: "wall" })
    .find(d => d.kind === "east-field")?.words ?? "";
  expect(wallDesc).toMatch(/starling/i);
  expect(wallDesc).toMatch(/kitchen's herb-bay window/i);
  expect(core.entity(LIFE_ID)).toEqual(outdoorBefore);
  expect(core.entity("grounds-garden")).toEqual(gardenBefore);

  // Direct tending on east-field is refused (zero-chore meadow)
  const act = core.apply("birch", { op: "east-field.tend" });
  expect(act.ok).toBe(false);
});

test("existing brook-only persisted world adopts east-field cleanly on restart and advances both in one wake", async () => {
  const t0 = findEveningDuskUtc();
  const dir = mkdtempSync(join(tmpdir(), "world-field-up-"));
  dirs.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ...HOMES, birch: "field/wall" } }));

  // 1. Persisted world created before east-field (brook-only outdoor-life, stepped once to day 365.25)
  let now = t0;
  const first = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [lamp, lifeHabitatKind()],
    now: () => now,
    realClock: false,
    log: () => {},
  });
  first.start();
  now += LIFE_WAKE_MS;
  first.tick();
  const beforeAsOf = (first.entity(LIFE_ID)!.data.life as LifeHub).asOf;
  expect((first.entity(LIFE_ID)!.data.life as LifeHub).habitats).toHaveLength(1);
  expect((first.entity(LIFE_ID)!.data.life as LifeHub).habitats[0]!.state.days).toBeCloseTo(365.25, 6);
  first.close();

  // 2. Restart mid-wake (+2h) with updated default outdoor-life + eastField:
  //    east-field joins immediately at startup without stepping brook-north-run early!
  now += 2 * 3_600_000;
  const second = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [lamp, lifeHabitats, eastField],
    now: () => now,
    realClock: false,
    log: () => {},
  });
  second.start();
  open.push(second);

  const joined = second.entity(LIFE_ID)!.data.life as LifeHub;
  expect(joined.failure).toBeNull();
  expect(joined.asOf).toBe(beforeAsOf);
  expect(joined.habitats.map(h => h.id)).toEqual(["brook-north-run", EAST_FIELD_HABITAT_ID, INFLOW_ID]);
  expect(joined.habitats[0]!.state.days).toBeCloseTo(365.25, 6);
  expect(joined.habitats[1]!.state.days).toBeCloseTo(365.0, 6);

  // 3. Advance remaining 4h to the scheduled 6-hour wake: both habitats step together in one batch
  now += 4 * 3_600_000;
  second.tick();
  const stepped = second.entity(LIFE_ID)!.data.life as LifeHub;
  expect(stepped.failure).toBeNull();
  expect(stepped.habitats[0]!.state.days).toBeCloseTo(365.5, 5);
  expect(stepped.habitats[1]!.state.days).toBeCloseTo(365.25, 4);

  // 4. Intent route returns things cleanly for field/wall without exposing acts
  const res = await intent(second, "birch", { verb: "things", route: "window" }, null);
  expect(res.ok).toBe(true);
  const fieldThing = res.things.find((t: any) => t.kind === "east-field");
  expect(fieldThing).toBeTruthy();
  expect(fieldThing.acts).toEqual([]);
  expect(fieldThing.state.kitchenLight).toBe("lit");
});

test("yard feed dry gale (>= 22 mph) shelters dusk starlings through the real yard -> east-field seam", async () => {
  const t0 = findEveningDuskUtc();
  const dir = mkdtempSync(join(tmpdir(), "world-field-wind-"));
  dirs.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ...HOMES, birch: "field/wall" } }));
  const stamp = new Date(t0 - 5 * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
  const yardText = `**Updated:** now (${stamp})\n- Weather: windy, 63F, humidity 35%, wind 24 mph\n`;
  let clock = t0 - 6 * 60_000;

  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [lamp, lifeHabitats, reportKind({ file: () => "today.md", read: () => yardText }), eastField],
    now: () => clock,
    log: () => {},
  });
  core.start();
  open.push(core);

  core.advanceTo(t0);
  clock = t0;
  await Bun.sleep(25);
  expect(core.entity("yard")?.data.reading).toBeTruthy();
  const sheltered = core.describeFor("birch", { room: "field", place: "wall" })
    .find(d => d.kind === "east-field")?.words ?? "";
  expect(sheltered).toMatch(/lee of the far wood/i);

  const res = await intent(core, "birch", { verb: "things", route: "window" }, null);
  expect(res.ok).toBe(true);
  expect(res.things.find((t: any) => t.kind === "east-field")?.state.flock).toBe("sheltered");
});
