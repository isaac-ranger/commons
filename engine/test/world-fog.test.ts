import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fogOf } from "../../tools/island.ts";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { airportReport } from "../src/world/kinds/airport.ts";
import fogAsShipped, { EVERY_MS, fogKind, RETRY_MS } from "../src/world/kinds/fog.ts";
import windAsShipped from "../src/world/kinds/wind.ts";

// The fog as a feed: the airport's visibility, from the same report as the wind, read on the world's own clock. The boat
// reads the entity "fog" through island.ts's fogOf (vehicle.ts), so these read it the same way she does. Until now nothing fed it.

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 4, 0, 0);
const MIN = 60_000, HOUR = 60 * MIN;
// A reader can have either feed turned on. Give each case the default, then return both settings.
const weather = { COMMONS_WORLD_FOG: process.env.COMMONS_WORLD_FOG, COMMONS_WORLD_WIND: process.env.COMMONS_WORLD_WIND };
beforeEach(() => { for (const name of Object.keys(weather)) delete process.env[name]; });
afterEach(() => {
  for (const [name, value] of Object.entries(weather)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});

const open: WorldCore[] = [];
const made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(kinds: Kind[]) {
  const dir = mkdtempSync(join(tmpdir(), "world-fog-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "river/bank" } }));
  let clock = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds, now: () => clock, log: () => {} });
  open.push(core);
  return {
    core,
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(30); },
    /** What the boat makes of it, as vehicle.ts reads the entity. */
    boat() { const f = core.entity("fog")?.data?.reading; return fogOf(f ? { properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } } : null, clock); },
  };
}
const report = (at: number, m: number | null) => ({ properties: { timestamp: new Date(at).toISOString(), visibility: { value: m }, windSpeed: { value: 9 } } });

test("off unless told: no row and no ask, and the boat reads the fog as unread", async () => {
  let asked = 0;
  const w = world([fogKind({ get: () => { asked++; return report(T0, 400); }, told: () => false })]);
  await w.advance(2 * HOUR);
  expect([asked, w.core.entity("fog")]).toEqual([0, null]);
  expect(w.boat().known).toBe(false);
});

test("told, it reads on its own clock and keeps only the visibility and the report's time; the boat sees the fog by it", async () => {
  let asked = 0;
  const w = world([fogKind({ get: () => { asked++; return report(T0 - 10 * MIN, 400); }, told: () => true, deadlineMs: 200 })]);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(asked).toBe(1);
  expect(w.core.entity("fog")!.data.reading).toEqual({ observed_at: new Date(T0 - 10 * MIN).toISOString(), visibility_m: 400 });
  expect(w.boat()).toMatchObject({ known: true, visibility_m: 400, lantern_seen: false });
  await w.advance(EVERY_MS);
  expect(asked).toBe(2);
});

test("an answer with no visibility, or from ahead of now, or a throw, keeps the last good reading; it ages out by the boat's own rule", async () => {
  let answer: () => unknown = () => report(T0, 3000);
  const w = world([fogKind({ get: () => answer(), told: () => true, deadlineMs: 200 })]);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.core.entity("fog")!.data.reading.visibility_m).toBe(3000);
  for (const bad of [() => report(T0, null), () => report(T0 + 5 * HOUR, 100), () => { throw new Error("weather.gov is down"); }]) {
    answer = bad;
    await w.advance(EVERY_MS); await w.advance(1);
    expect(w.core.entity("fog")!.data.reading.visibility_m).toBe(3000);
  }
  expect(w.boat().known).toBe(true);
  await w.advance(4 * HOUR);
  expect(w.boat().known).toBe(false); // old by fogOf's own staleness, never by a blank written over it
});

test("a report that hangs can't hold the world up: the read times out and the world goes on", async () => {
  const w = world([fogKind({ get: () => new Promise(() => {}), told: () => true, deadlineMs: 50 })]);
  await w.advance(RETRY_MS); await Bun.sleep(120); await w.advance(1);
  expect(w.core.entity("fog")!.data.reading).toBeUndefined();
  expect(w.boat().known).toBe(false);
});

test("the wind and the fog are one request: asked together they share it, and once it's answered or failed nothing is kept", async () => {
  const testUrl = "https://api.weather.gov/stations/KTEST/observations/latest";
  let asks = 0;
  let open_: (r: Response) => void = () => {};
  const held = (() => { asks++; return new Promise<Response>((res) => { open_ = res; }); }) as unknown as typeof fetch;
  const a = airportReport(held, testUrl), b = airportReport(held, testUrl); // the wind and the fog, due in one drain
  expect(asks).toBe(1);
  open_(new Response(JSON.stringify(report(T0, 800))));
  expect(await a).toEqual(await b);
  const ok = (async () => { asks++; return new Response(JSON.stringify(report(T0, 800))); }) as unknown as typeof fetch;
  await airportReport(ok, testUrl);
  expect(asks).toBe(2); // answered: the next ask goes out fresh
  const down = (async () => { asks++; return new Response("no", { status: 503 }); }) as unknown as typeof fetch;
  await expect(airportReport(down, testUrl)).rejects.toThrow("503");
  await airportReport(ok, testUrl);
  expect(asks).toBe(4); // a failure isn't kept either
});

test("as shipped it's off: with no COMMONS_WORLD_FOG the engine's own fog asks nothing and keeps no row", async () => {
  expect(process.env.COMMONS_WORLD_FOG).toBeUndefined();
  const w = world([fogAsShipped]);
  await w.advance(2 * HOUR);
  expect(w.core.entity("fog")).toBeNull();
});

test("as shipped and told, the wind and the fog come due together and ask the airport once between them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "world-fog-house-")); made.push(dir);
  const housePath = join(dir, "house.json");
  writeFileSync(housePath, JSON.stringify({ household: { feeds: { weather: { station: "KTEST", wind_source: "test wind" } } } }));
  const was = globalThis.fetch;
  const prevHouse = process.env.COMMONS_HOUSE;
  let asks = 0;
  globalThis.fetch = (async () => { asks++; await Bun.sleep(5); return Response.json(report(T0 - 5 * MIN, 1200)); }) as any;
  process.env.COMMONS_WORLD_FOG = "live"; process.env.COMMONS_WORLD_WIND = "live"; process.env.COMMONS_HOUSE = housePath;
  try {
    const w = world([windAsShipped, fogAsShipped]);
    await w.advance(RETRY_MS); await Bun.sleep(60); await w.advance(1);
    expect(asks).toBe(1);
    expect(w.core.entity("fog")!.data.reading.visibility_m).toBe(1200);
    expect(w.core.entity("wind")!.data.reading).toMatchObject({ known: true });
  } finally {
    globalThis.fetch = was;
    if (prevHouse !== undefined) process.env.COMMONS_HOUSE = prevHouse; else delete process.env.COMMONS_HOUSE;
  }
});

test("with no valid household weather station configured, airportReport makes zero requests", async () => {
  const dir = mkdtempSync(join(tmpdir(), "world-fog-off-")); made.push(dir);
  const prevHouse = process.env.COMMONS_HOUSE;
  let asks = 0;
  const spy = (async () => { asks++; return Response.json({}); }) as unknown as typeof fetch;
  try {
    // 1. Unset COMMONS_HOUSE (falls back to base house.json with no feeds)
    delete process.env.COMMONS_HOUSE;
    await expect(airportReport(spy)).rejects.toThrow("no weather station configured");
    // 2. Top-level feeds (outside household) are ignored
    const topLevel = join(dir, "top.json");
    writeFileSync(topLevel, JSON.stringify({ feeds: { weather: { station: "KTEST" } } }));
    process.env.COMMONS_HOUSE = topLevel;
    await expect(airportReport(spy)).rejects.toThrow("no weather station configured");
    // 3. Invalid station id is rejected before any fetch
    const badId = join(dir, "bad.json");
    writeFileSync(badId, JSON.stringify({ household: { feeds: { weather: { station: "bad/id" } } } }));
    process.env.COMMONS_HOUSE = badId;
    await expect(airportReport(spy)).rejects.toThrow("no weather station configured");
    expect(asks).toBe(0);
  } finally {
    if (prevHouse !== undefined) process.env.COMMONS_HOUSE = prevHouse; else delete process.env.COMMONS_HOUSE;
  }
});

// The person's page draws the fog when the house says there is some ("the page should
// carry observed_at and treat a reading older than about two hours as "not known", drawn plain, never as clear or as the last haze held").
const onPage = (w: ReturnType<typeof world>, page = true) => w.core.thingsFor("wren", { page }).find((t) => t.kind === "fog");

test("a page gets the visibility by fogOf's rule; a walker gets nothing new", async () => {
  const w = world([fogKind({ get: () => report(T0, 400), told: () => true, deadlineMs: 200 })]);
  await w.advance(RETRY_MS + 1000);
  expect(onPage(w)).toMatchObject({ id: "fog", acts: [], words: "" });
  expect(onPage(w)!.state).toEqual({ fog: { visibility_m: 400, known: true, observed_at: new Date(T0).toISOString() } });
  expect(onPage(w, false)).toBeUndefined();
});

test("a reading over two hours old is not known and carries no haze; before any reading, the same", async () => {
  let down = false;
  const w = world([fogKind({ get: () => { if (down) throw new Error("no answer"); return report(T0, 400); }, told: () => true, deadlineMs: 200 })]);
  expect(onPage(w)!.state).toEqual({ fog: { visibility_m: null, known: false, observed_at: null } });
  await w.advance(RETRY_MS + 1000);
  expect((onPage(w)!.state.fog as any).known).toBe(true);
  down = true; // the last reading stands (feed.ts); only its age unreads it
  await w.advance(121 * MIN);
  expect(onPage(w)!.state).toEqual({ fog: { visibility_m: null, known: false, observed_at: new Date(T0).toISOString() } });
  expect(w.boat().known).toBe(false); // the same minute the boat stops trusting it
});

test("an engine not told the fog has none to show a page", () => {
  const w = world([fogKind({ get: () => report(T0, 400), told: () => false })]);
  expect(onPage(w)).toBeUndefined();
});
