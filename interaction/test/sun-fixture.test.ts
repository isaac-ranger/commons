/**
 * The walk's sun is held to godot/data/sun-fixture.json, NOAA's formula run a third time in Python (tools/sun/make_fixture.py),
 * within half a degree and on the phase. The fixture stands at a made-up place, open sea south of the equator and west of
 * Greenwich, so a copy that loses a sign or the longitude can't pass; and the same rows come back when a household file
 * names that place, which is how a house tells the walk where it stands.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../base-house.ts";
import { GREENWICH, homePlace, sunOverYard } from "../sun.ts";

type Row = { local: string; utc: string; elevation_deg: number; phase: "day" | "dusk" | "night" };
const fx: { lat: number; lon: number; rows: Row[] } = JSON.parse(readFileSync(baseHouse({}).sunFixture, "utf8"));
const place = { lat: fx.lat, lon: fx.lon };

const saved = process.env.COMMONS_HOUSE;
const dirs: string[] = [];
afterEach(() => {
  if (saved === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = saved;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function heldTo(sun: (ms: number) => { elevation_deg: number; phase: string }): string[] {
  const misses: string[] = [];
  for (const r of fx.rows) {
    const s = sun(Date.parse(r.utc));
    if (Math.abs(s.elevation_deg - r.elevation_deg) > 0.5 || s.phase !== r.phase)
      misses.push(`${r.local}: the walk says ${s.elevation_deg.toFixed(2)}° ${s.phase}, the fixture ${r.elevation_deg}° ${r.phase}`);
  }
  return misses;
}

test("the fixture is a made-up place with every phase in it, morning and evening", () => {
  expect(fx.lat).toBeLessThan(0);
  expect(fx.lon).toBeLessThan(0);
  expect(new Set(fx.rows.map((r) => r.phase))).toEqual(new Set(["day", "dusk", "night"]));
  const duskHours = fx.rows.filter((r) => r.phase === "dusk").map((r) => Number(r.local.slice(11, 13)));
  expect(duskHours.some((h) => h < 12) && duskHours.some((h) => h >= 12)).toBe(true);
});

test("handed the fixture's place, the walk's sun agrees with every row", () => {
  expect(heldTo((ms) => sunOverYard(ms, undefined, place))).toEqual([]);
});

test("a household file that names the place gives the same rows, with nothing handed in", () => {
  const dir = mkdtempSync(join(tmpdir(), "sun-fixture-")); dirs.push(dir);
  writeFileSync(join(dir, "house.json"), JSON.stringify({ rooms: {}, household: { place } }));
  process.env.COMMONS_HOUSE = join(dir, "house.json");
  expect(homePlace()).toEqual(place);
  expect(heldTo((ms) => sunOverYard(ms))).toEqual([]);
});

test("the sun never says where the house stands more closely than a tenth of a degree", () => {
  // A height and a bearing with every decimal can be worked back to the spot they were worked out from, and visitors are sent both.
  const sunAt = (lat: number, lon: number) => {
    const dir = mkdtempSync(join(tmpdir(), "sun-fixture-")); dirs.push(dir);
    writeFileSync(join(dir, "house.json"), JSON.stringify({ rooms: {}, household: { place: { lat, lon } } }));
    process.env.COMMONS_HOUSE = join(dir, "house.json");
    return { place: homePlace(), sun: sunOverYard(Date.UTC(2026, 5, 21, 9, 30)) };
  };
  const one = sunAt(-38.5123, -24.4871), other = sunAt(-38.4688, -24.5212);
  expect(one.place).toEqual({ lat: -38.5, lon: -24.5 });
  expect(other).toEqual(one);
});

test("the place matters: the same moments at the unset place are another sky", () => {
  expect(heldTo((ms) => sunOverYard(ms, undefined, GREENWICH)).length).toBeGreaterThan(fx.rows.length / 2);
});
