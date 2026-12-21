/**
 * The trailhead plant in the world: its sensor as a feed, and its place at the trailhead's gap.
 * What's pinned: nothing is read from the house until the engine's told which file; standing at the gap you're told what her sensor
 * reads with its age as you look, in the words her line has always had; nowhere else are you told anything of her; a reading goes
 * stale by its own time and a beat hours ahead is no reading; a snapshot with nothing in it doesn't blank a good one; and the world
 * keeps the numbers and the beat's time, nothing of the device.
 */
import { baseHouse, baseHouseOf } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { sensorKind as realSensor } from "../src/world/kinds/rosemary.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { rosemary, sensorKind, RETRY_MS } from "../src/world/kinds/rosemary.ts";
import { rosemaryLine } from "../../tools/rosemary-line.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const MIN = 60_000;
const open: WorldCore[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });

/** Her snapshot as Home Assistant's pull writes it: the sensors, the device and its battery, and the beat's own time. */
const snapshot = (beat: number, s: Record<string, number | null> = { soil_moisture_pct: 88.55, air_temperature_f: 61.2, air_humidity_pct: 83, light_lux: 0.008 }) =>
  JSON.stringify({ timestamp: new Date(beat).toISOString(), status: "ok", device: "apollo_plt_1b_278ed8", sensors: s, device_health: { battery_level_pct: 84.3, battery_voltage: 4.06 }, last_reading_at: new Date(beat).toISOString() });

function world(o: { file?: string | null; text?: () => string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-rosemary-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ellis: "trailhead/gap", wren: "river/bank" } }));
  const reads: string[] = [];
  const sensor = sensorKind({ file: () => (o.file === undefined ? "/the/house/rosemary.json" : o.file), read: (p) => { reads.push(p); return o.text?.() ?? ""; } });
  let clock = T0;
  const logged: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [sensor, rosemary] as Kind[], now: () => clock, log: (l) => logged.push(l) });
  open.push(core);
  core.start();
  return {
    core, reads, logged,
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(20); }, // a read answers off the loop
    at: (place: string, room = "trailhead") => core.describeFor("ellis", { room, place }).filter((d) => d.id === "rosemary").map((d) => d.words),
  };
}

test("not told which file, the world reads nothing of the house, and at the gap she says her sensor can't be read", async () => {
  const w = world({ file: null, text: () => snapshot(T0) });
  await w.advance(3 * 60 * MIN);
  expect(w.reads).toEqual([]);
  expect(w.core.entity("rosemary-sensor")).toBeNull();
  expect(w.at("gap")).toEqual(["A rosemary bush grows here, a sensor staked in its soil. The sensor has nothing that can be read."]);
});

test("told, standing at the gap you're told what her sensor reads, in her line's own words, with its age as you look", async () => {
  const w = world({ text: () => snapshot(T0) });
  await w.advance(RETRY_MS + MIN);
  expect(w.reads).toEqual(["/the/house/rosemary.json"]);
  const words = rosemaryLine(snapshot(T0)).words;
  expect(words).toBe("The rosemary, in the dark: its soil wet, the air cool (soil 89%, 61°F at 83% humidity, 0 lux)."); // the keeper's phrase for each band, then the numbers
  expect(w.at("gap")).toEqual(["The rosemary, in the dark: its soil wet, the air cool (its own sensor, 6 minutes ago: soil 89%, 61°F at 83% humidity, 0 lux)."]);
});

test("nowhere but the gap are you told anything of her: not at the register, not out at the cairn, not from another room", async () => {
  const w = world({ text: () => snapshot(T0) });
  await w.advance(RETRY_MS + MIN);
  expect(w.at("register")).toEqual([]);
  expect(w.at("cairn")).toEqual([]);
  expect(w.core.describeFor("wren", { room: "river", place: "bank" }).filter((d) => d.id === "rosemary")).toEqual([]);
});

test("a reading goes stale by its own time, three missed beats on; a beat hours ahead of now is no reading", async () => {
  const stale = world({ text: () => snapshot(T0 - 3 * 60 * MIN) });
  await stale.advance(RETRY_MS + MIN);
  expect(stale.at("gap")[0]).toMatch(/\(its own sensor, stale: read 3 h 6 min ago: soil 89%, 61°F at 83% humidity, 0 lux\)\.$/);
  const ahead = world({ text: () => snapshot(T0 + 2 * 60 * MIN) });
  await ahead.advance(RETRY_MS + MIN);
  expect(ahead.at("gap")).toEqual(["A rosemary bush grows here, a sensor staked in its soil. The sensor has nothing that can be read."]);
});

test("a snapshot with nothing readable doesn't blank a good reading; the next good one replaces it", async () => {
  let text = snapshot(T0);
  const w = world({ text: () => text });
  await w.advance(RETRY_MS + MIN);
  const good = w.core.entity("rosemary-sensor")!.data.reading;
  text = "{ not json";
  await w.advance(15 * MIN);
  expect(w.core.entity("rosemary-sensor")!.data.reading).toEqual(good);
  text = snapshot(T0 + 20 * MIN, { soil_moisture_pct: 70, air_temperature_f: null, air_humidity_pct: null, light_lux: 1200 });
  await w.advance(15 * MIN);
  expect(w.at("gap")[0]).toMatch(/^The rosemary, in soft light: its soil damp \(its own sensor, .*: soil 70%, 1200 lux\)\.$/);
});

test("the world keeps the numbers her sensor gave and the beat's time, and nothing of the device", async () => {
  const w = world({ text: () => snapshot(T0) });
  await w.advance(RETRY_MS + MIN);
  const row = w.core.entity("rosemary-sensor")!;
  expect(Object.keys(row.data.reading).sort()).toEqual(["air_f", "humidity_pct", "lux", "observed_at", "soil_pct"]);
  expect(JSON.stringify(row)).not.toMatch(/apollo|battery|voltage/);
  expect(w.core.entity("rosemary")).toMatchObject({ kind: "plant", room: "trailhead", place: "gap", data: {} });
});

// POSIX named pipes (mkfifo) do not exist on Windows.
test.skipIf(process.platform === "win32")("a read that never answers (a pipe at her path) is cut off at its deadline, and the loop keeps beating", async () => {
  const dir = mkdtempSync(join(tmpdir(), "world-rosemary-fifo-"));
  const fifo = join(dir, "rosemary.json");
  expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ellis: "trailhead/gap", wren: "river/bank" } }));
  let clock = T0;
  const logged: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [realSensor({ file: () => fifo, deadlineMs: 50 }), rosemary] as Kind[], now: () => clock, log: (l) => logged.push(l) });
  open.push(core);
  core.start();
  core.advanceTo(clock + RETRY_MS + MIN); clock += RETRY_MS + MIN; // she's asked, and the pipe never answers
  expect(core.apply("wren", { op: "look" }).ok).toBe(true); // the world answers meanwhile: nothing waited on her read
  await Bun.sleep(150);
  expect(logged.some((l) => l.includes("rosemary-sensor") && l.includes("didn't answer in 50 ms"))).toBe(true);
  Bun.spawnSync(["sh", "-c", `exec 3>"${fifo}"; exec 3>&-`]); // let the pipe's reader go, so the test ends
});

test("a beat from ahead of now doesn't replace a good reading; a minute old says so in words", async () => {
  let text = snapshot(T0);
  const w = world({ text: () => text });
  await w.advance(RETRY_MS + MIN);
  const good = w.core.entity("rosemary-sensor")!.data.reading;
  text = snapshot(T0 + 5 * 60 * MIN);
  await w.advance(15 * MIN);
  expect(w.core.entity("rosemary-sensor")!.data.reading).toEqual(good);
  text = snapshot(T0 + 21 * MIN - MIN);
  await w.advance(15 * MIN); // now T0 + 36: the beat at T0 + 20 is read, 16 minutes old
  expect(w.core.entity("rosemary-sensor")!.data.reading.observed_at).toBe(new Date(T0 + 20 * MIN).toISOString());
});

test("a reading a minute old says \"a minute ago\", not \"1 minutes ago\"", async () => {
  const w = world({ text: () => snapshot(T0 + 5 * MIN) });
  await w.advance(RETRY_MS + MIN);
  expect(w.at("gap")[0]).toMatch(/\(its own sensor, a minute ago: soil 89%/);
});

/** A household's own things file for one test, named to the house the way a running one is (COMMONS_THINGS). */
function household(things: unknown[]) {
  const f = join(mkdtempSync(join(tmpdir(), "rosemary-voice-")), "things.json");
  writeFileSync(f, JSON.stringify({ things }));
  const was = process.env.COMMONS_THINGS; process.env.COMMONS_THINGS = f;
  return () => { if (was === undefined) delete process.env.COMMONS_THINGS; else process.env.COMMONS_THINGS = was; };
}

test("the base names nobody; a household that calls her Rosemary lays its own voice over the plant, and the gap speaks in it", async () => {
  const back = household([{ id: "trailhead/rosemary", says: { voice: { name: "Rosemary", soil: "her soil", sensor: "her own sensor", unread: "Rosemary grows here at her stake. Her sensor has nothing that can be read.", sky: "The sky over the trailhead follows Rosemary's light sensor, which reads <lux> lux at her stake: <what>.", shaded: "the sun is up over the yard but hasn't reached her yet, so the cairn is still in the dark" } } }]);
  try {
    const none = world({ file: null, text: () => snapshot(T0) });
    await none.advance(RETRY_MS + MIN);
    expect(none.at("gap")).toEqual(["Rosemary grows here at her stake. Her sensor has nothing that can be read."]);
    const w = world({ text: () => snapshot(T0 - 5 * MIN) });
    await w.advance(RETRY_MS + MIN);
    expect(w.at("gap")[0]).toMatch(/^Rosemary, in the dark: her soil wet, the air cool \(her own sensor, \d+ minutes ago: soil 89%, 61°F at 83% humidity, 0 lux\)\.$/);
  } finally { back(); }
});

test("a household that writes only her name keeps the base's other words: a voice is filled from the base, word by word", async () => {
  const back = household([{ id: "trailhead/rosemary", says: { voice: { name: "Rosemary", soil: 7 } } }]);
  try {
    const w = world({ text: () => snapshot(T0 - 5 * MIN) });
    await w.advance(RETRY_MS + MIN);
    expect(w.at("gap")[0]).toMatch(/^Rosemary, in the dark: its soil wet, the air cool \(its own sensor, /);
  } finally { back(); }
});

test("in a house as it runs, where the kinds are built into a folder of their own before they load, the household's voice is still heard at the gap", async () => {
  const { openWorldFromEnv } = await import("../src/world/daemon-world.ts");
  const back = household([{ id: "trailhead/rosemary", says: { voice: { name: "Rosemary", unread: "Rosemary grows here at her stake. Her sensor has nothing that can be read." } } }]);
  const dir = mkdtempSync(join(tmpdir(), "world-rosemary-runs-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ellis: "trailhead/gap" } }));
  const walksWas = process.env.COMMONS_BASE_HOUSE, errWas = console.error; console.error = () => {};
  let w: Awaited<ReturnType<typeof openWorldFromEnv>> = null;
  try {
    w = await openWorldFromEnv({ COMMONS_WORLD_DB: join(dir, "world", "world.db"), COMMONS_BASE_HOUSE: baseHouseOf(WALKS).folder, COMMONS_WORLD_HOMES: homes }, []);
    const said = w!.core.describeFor("ellis", { room: "trailhead", place: "gap" }).filter((d) => d.id === "rosemary").map((d) => d.words);
    expect(said).toEqual(["Rosemary grows here at her stake. Her sensor has nothing that can be read."]);
  } finally {
    console.error = errWas; w?.close(); back();
    if (walksWas === undefined) delete process.env.COMMONS_BASE_HOUSE; else process.env.COMMONS_BASE_HOUSE = walksWas;
  }
});
