/**
 * The walk up the river's two gauges, from the engine: the river kind asks for the main gauge and both walk gauges in one
 * request, and the upriver kind says each at its own stop. Pinned: one request carries all three; the lantern still reads the main gauge
 * whichever order USGS lists the sites in; each gauge speaks only at its own place; a gauge that's absent, old or from ahead of now says
 * "nothing recent", never its last good number; nothing outside the walk hears it. Red first against the single-site river kind.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { lantern, riverKind, RETRY_MS, EVERY_MS } from "../src/world/kinds/river.ts";
import { upriverGauges } from "../src/world/kinds/upriver.ts";
import kinds from "../src/world/kinds/index.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 17, 0, 0);
const MIN = 60_000, HOUR = 60 * MIN;
const open: WorldCore[] = [];
const made: string[] = [];
const prevHouse = process.env.COMMONS_HOUSE;
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  if (prevHouse === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = prevHouse;
});

/** One USGS series, as waterservices writes it in a multi-site reply: the site in sourceInfo. */
const series = (site: string, at: number, cfs: number) => ({ sourceInfo: { siteCode: [{ value: site }] }, values: [{ value: [{ value: String(cfs), dateTime: new Date(at).toISOString() }] }] });
const reply = (...s: ReturnType<typeof series>[]) => ({ value: { timeSeries: s } });
const ALL = (at = T0) => reply(series("90001001", at, 0.4), series("90001002", at, 8.59), series("90001000", at, 29.6));

function configureTestRiver() {
  const dir = mkdtempSync(join(tmpdir(), "world-upriver-house-")); made.push(dir);
  const path = join(dir, "house.json");
  writeFileSync(path, JSON.stringify({
    household: {
      feeds: {
        river: {
          site: "90001000",
          source: "the valley river gauge",
          walk: [
            { site: "90001001", name: "Mill Creek near Town", label: "Mill Creek", place: "creek-mouth" },
            { site: "90001002", name: "the valley river at Stone Bridge", label: "Stone Bridge", place: "gauge-bridge" },
          ],
        },
      },
    },
  }));
  process.env.COMMONS_HOUSE = path;
}

function world(get: () => unknown, extra: Kind[] = []) {
  configureTestRiver();
  const dir = mkdtempSync(join(tmpdir(), "world-upriver-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  let clock = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [riverKind({ get, told: () => true, deadlineMs: 200 }), lantern, upriverGauges, ...extra], now: () => clock, log: () => {} });
  open.push(core);
  return {
    core,
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(30); },
    at(room: string, place: string, kind = "upriver-gauges") { return core.describeFor("jo", { room, place }).filter((d) => d.kind === kind).map((d) => d.words).join(" "); },
  };
}

test("it's in the house's mudlib, so the live unit has it", () => {
  expect(kinds.map((k) => k.kind)).toContain("upriver-gauges");
});

test("each gauge at its own stop, in the walk's own words with source and age; the lantern still reads primary gauge, listed last", async () => {
  const w = world(() => ALL());
  await w.advance(RETRY_MS); await w.advance(1);
  const creek = w.at("upriver", "creek-mouth"), box = w.at("upriver", "gauge-bridge");
  expect(creek).toBe("Mill Creek is running 0.4 cubic feet a second. (USGS 90001001, Mill Creek near Town, 5 minutes ago)");
  expect(box).toBe("The window in the box reads 8.59 cubic feet a second. (USGS 90001002, the valley river at Stone Bridge, 5 minutes ago)");
  expect(w.at("river", "bank", "lantern")).toContain("29.6 cubic feet a second");
  expect(w.at("river", "bank", "lantern")).not.toContain("8.59");
});

test("the old single-site reply (no site names) is still primary's, and the walk's gauges read nothing recent from it", async () => {
  const w = world(() => ({ value: { timeSeries: [{ values: [{ value: [{ value: "12", dateTime: new Date(T0).toISOString() }] }] }] } }));
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.at("river", "bank", "lantern")).toContain("12 cubic feet a second");
  expect(w.at("upriver", "gauge-bridge")).toBe("The window in the box shows nothing recent.");
});

test("a gauge that's absent, old or from ahead of now says nothing recent, never its last good number", async () => {
  let r: unknown = ALL();
  const w = world(() => r);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.at("upriver", "gauge-bridge")).toContain("8.59");
  r = reply(series("90001001", T0, 0.4), series("90001000", T0, 29.6)); // upstream bridge said nothing this time
  await w.advance(EVERY_MS); await w.advance(1);
  expect(w.at("upriver", "gauge-bridge")).toBe("The window in the box shows nothing recent.");
  expect(w.at("upriver", "creek-mouth")).toContain("0.4");
  await w.advance(10 * HOUR); // everything goes old where it stands
  expect(w.at("upriver", "creek-mouth")).toBe("Mill Creek's gauge has no recent reading.");
  const ahead = world(() => reply(series("90001002", T0 + 5 * HOUR, 40), series("90001000", T0, 29.6)));
  await ahead.advance(RETRY_MS); await ahead.advance(1);
  expect(ahead.at("upriver", "gauge-bridge")).toBe("The window in the box shows nothing recent.");
});

test("nothing outside the walk's two stops hears it", async () => {
  const w = world(() => ALL());
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.at("river", "bank")).toBe("");
  expect(w.at("island", "shingle")).toBe("");
  for (const place of ["gorge", "old-dam", "upper-dam", "gorge-crossing"]) expect(w.at("upriver", place)).toBe("");
});

test("one request asks all three sites", async () => {
  configureTestRiver();
  const seen: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: any) => { seen.push(String(u)); return new Response(JSON.stringify(ALL()), { status: 200 }); }) as any;
  const was = process.env.COMMONS_WORLD_RIVER;
  process.env.COMMONS_WORLD_RIVER = "live"; // told, as the unit is
  try {
    const mod = await import("../src/world/kinds/river.ts");
    await (mod.default as any).read();
  } finally { globalThis.fetch = real; if (was === undefined) delete process.env.COMMONS_WORLD_RIVER; else process.env.COMMONS_WORLD_RIVER = was; }
  expect(seen.length).toBe(1);
  expect(seen[0]).toContain("sites=90001000,90001001,90001002");
});
