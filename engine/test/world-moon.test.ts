import { atSea, home as at } from "../../interaction/test/at-sea.ts";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLACES, moonIs, moonOverYard, moonWords } from "../../interaction/moon.ts";
import { gladeWords, hillWords } from "../../tools/yard-report.ts";
import { hammockWords } from "../src/world/kinds/hammock.ts";
import moon from "../src/world/kinds/moon.ts";

atSea();

// The moon's promises, and the hour's: she stands where the real one does, she's told by what's in the way where you are,
// and no line says the sun's out after it has set, however lately the report was read.

const home = (day: number, h: number, m = 0) => at(12, day, h, m);

test("she's where JPL has her from the same water, and full at the minute she was", () => {
  const m = moonOverYard(Date.UTC(2026, 11, 22, 21, 36)); // JPL Horizons, 33 N 45 W, that minute: 35.89° up, bearing 78.69°, 97.98% lit
  expect(Math.abs(m.alt - 35.89)).toBeLessThan(0.2); expect(Math.abs(m.az - 78.69)).toBeLessThan(0.2); expect(Math.abs(m.lit * 100 - 97.98)).toBeLessThan(0.5);
  expect(Math.abs(moonOverYard(Date.UTC(2026, 11, 24, 1, 28)).round - 180)).toBeLessThan(0.15); // full at 01:28Z
  expect([22, 23, 24, 28, 30].map((d) => moonIs(moonOverYard(home(d, 18))))).toEqual(
    ["The moon's a day short of full", "The moon's full", "The moon's a day past full", "The moon's past full and going", "There's half a moon"]);
});

test("up on the hill before she's up in the trees; gone behind them before she's down; and never seen through cloud or from a room without home's sky", () => {
  expect(moonWords("lookout", "stool", "clear", home(23, 17, 40))).toContain("in the east glass");
  expect(moonWords("glade", "fire", "clear", home(23, 17, 40))).toContain("not for you yet");
  expect(moonWords("glade", "fire", "clear", home(23, 20, 15))).toContain("over the crowns");
  expect(moonWords("glade", "fire", "clear", home(24, 5))).toContain("gone behind");
  expect(moonWords("field", "wood-edge", "clear", home(23, 21))).toBeUndefined(); // the roost oaks have her
  expect(moonWords("field", "wood-edge", "clear", home(24, 3))).toContain("your shadow goes in ahead of you"); // and in the west nothing has
  expect(moonWords("river", "mid-bridge", "clear", home(23, 20, 15))).toContain("sliding west");
  expect(moonWords("ridge", "saddle", "cloud", home(23, 20, 15))).toContain("a paler place in the cloud");
  expect(moonWords("ridge", "saddle", "clear", home(23, 12))).toBeUndefined();
  expect(moonWords("farside", "flat", "clear", home(23, 20, 15))).toBeUndefined();
});

test("the trailhead's in the firs: up over the hill by dusk, and not over the cairn till she's cleared them", () => {
  expect(moonWords("trailhead", "cairn", "clear", home(23, 17, 40))).toContain("not for you yet: the tops of the firs on the west side");
  expect(moonWords("trailhead", "cairn", "clear", home(23, 20, 15))).toContain("a light side and a dark side");
  expect(moonWords("trailhead", "cairn", "clear", home(23, 12))).toBeUndefined();
});

test("a report read in daylight doesn't keep the sun up", () => {
  const r = { condition: "sunny", temp_f: 61, wind_mph: 4, elevation: 6, observed_at: new Date(home(23, 16, 15)).toISOString() };
  for (const at of [home(23, 17, 1), home(23, 17, 50)]) for (const w of [hillWords(r, at), gladeWords(r, at), hammockWords(r, "river", at)]) expect(w).not.toMatch(/sun/i);
  expect(gladeWords(r, home(23, 17, 50))).not.toContain("dusk");
  expect(hammockWords(r, "river", home(23, 17, 1))).not.toMatch(/star|It's dark/);
  expect(hillWords(r, home(23, 16, 20))).toContain("The sun is out");
});

test("the weather decides whether she's seen: unread, stale, or a word the house doesn't know, and nothing's said", () => {
  const now = home(23, 20, 15), viewer = { room: "lookout", place: "stool" };
  const at = (condition: string | null, minutes = 20, observed_at = new Date(now - minutes * 60_000).toISOString()) => moon.describe!({} as never, viewer as never, { now, entity: () => ({ data: condition ? { reading: { condition, observed_at } } : {} }) } as never);
  expect(at("clear-night")).toContain("The moon's full"); expect(at("partlycloudy")).toContain("in and out of the cloud");
  for (const said of [at(null), at("clear-night", 121), at("exceptional"), at("clear-night", 0, "2026-21-23T00:15:00Z")]) expect(said).toBeUndefined();
});

test("everywhere she's told of is somewhere you can stand", () => { // a place spelt wrong would only ever be a place that never mentions her
  for (const [room, places] of Object.entries(PLACES)) {
    const walk = Object.keys(JSON.parse(readFileSync(join(import.meta.dir, `../../godot/data/walk/${room}.json`), "utf8")).places);
    for (const p of Object.keys(places)) expect(walk, `${room}/${p}`).toContain(p);
  }
});
