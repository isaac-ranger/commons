/**
 * The island's weather ashore, from the engine: said by a kind so the person's page
 * hears it too. Pinned: each line only where the walk has always had it; the words are island.ts's own (one rule ashore and afloat);
 * a reading too old, missing or empty says unread and never a clear day; nothing outside the island hears it. Red first against a kind
 * that says nothing.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { islandBearing, islandWeather, lighthouseBearing } from "../src/world/kinds/island.ts";
import kinds from "../src/world/kinds/index.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 18);
const open: WorldCore[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });
const stubs: Kind[] = [{ kind: "fog" }, { kind: "river-gauge" }];
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();

function world(o: { fogM?: number; fogAge?: number; cfs?: number | null; gaugeAge?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-island-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [islandWeather, ...stubs], now: () => T0, log: () => {} });
  open.push(core);
  core.start();
  if (o.fogM !== undefined) expect(core.spawn("fog", "fog", "lighthouse/foot", { reading: { observed_at: ago(o.fogAge ?? 20), visibility_m: o.fogM } }).ok).toBe(true);
  if (o.cfs !== undefined) expect(core.spawn("river-gauge", "river-gauge", "river/bank", { reading: { observed_at: ago(o.gaugeAge ?? 20), cfs: o.cfs } }).ok).toBe(true);
  return (room: string, place: string) => core.describeFor("jo", { room, place }).filter((d) => d.kind === "island-weather").map((d) => d.words).join(" ");
}

test("it's in the house's mudlib, so the live unit has it", () => {
  expect(kinds.map((k) => k.kind)).toContain("island-weather");
});

test("the fog and the cove, each where the walk has always had them, in island.ts's own words with source and age", () => {
  const at = world({ fogM: 1500, cfs: 45 });
  const shingle = at("island", "shingle");
  expect(shingle).toContain("Fog down over the cove");
  expect(shingle).toContain("0.9 miles, 20 minutes ago");
  expect(shingle).toContain("A brown tongue of river water");
  expect(shingle).toContain("45 cfs, 20 minutes ago");
  expect(at("island", "fog-path")).toContain("Fog down over the cove");
  expect(at("island", "fog-path")).not.toContain("cove's water");
  expect(at("island", "fog-path")).not.toContain("river water");
  expect(at("island", "tideline")).toContain("river water");
  expect(at("island", "tideline")).not.toMatch(/fog/i);
});

test("the cove's colour follows the gauge, and the fog's bands follow the visibility", () => {
  expect(world({ cfs: 4 })("island", "tideline")).toContain("clear green over sand");
  expect(world({ cfs: 900 })("island", "tideline")).toContain("runs brown");
  expect(world({ fogM: 200 })("island", "headland")).toContain("Thick fog");
  expect(world({ fogM: 16000 })("island", "headland")).toContain("Clear");
});

test("old, missing or empty readings say unread, never a clear day", () => {
  for (const said of [world()("island", "headland"), world({ fogM: 16000, fogAge: 600, cfs: 4, gaugeAge: 6000 })("island", "headland"), world({ cfs: null })("island", "headland")]) {
    expect(said).toContain("The fog is unread");
    expect(said).toContain("The cove's water is unread");
    expect(said).not.toContain("Clear");
    expect(said).not.toContain("clear green over sand");
  }
});

test("nothing outside the island hears it: not the river room, not the lighthouse, not the water", () => {
  const at = world({ fogM: 900, cfs: 29.6 });
  expect(at("river", "bank")).toBe("");
  expect(at("lighthouse", "gallery")).toBe("");
  expect(at("island", "home-to-the-bar")).toBe("");
});

test("islandBearing: sighting home from the headland joins live visibility, river bar flow, wind and winter air", () => {
  const WINTER = Date.UTC(2026, 11, 25, 20, 0, 0);
  const dir = mkdtempSync(join(tmpdir(), "world-bearing-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "island/headland", ellis: "island/shingle" } }));
  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [islandWeather, islandBearing, { kind: "fog" }, { kind: "river-gauge" }, { kind: "wind" }],
    now: () => WINTER,
    log: () => {},
  });
  open.push(core);
  core.start();
  expect(core.apply("wren", { op: "look" }).ok).toBe(true);
  expect(core.apply("ellis", { op: "look" }).ok).toBe(true);

  // Refused down on the shingle; offered on the headland
  expect(core.apply("ellis", { op: "bearing.sight" }).ok).toBe(false);
  expect(core.thingsFor("wren").some((t) => t.id === "island-bearing" && t.acts.includes("sight"))).toBe(true);

  // Unread confesses honestly
  const unread = core.apply("wren", { op: "bearing.sight" });
  expect(unread.ok).toBe(true);
  expect(unread.words).toContain("Visibility hasn't been read lately");
  expect(unread.words).toContain("4°");
  expect(unread.words).toContain("57°");

  // Clear winter air + flooded mainland river + fresh wind
  const obs = new Date(WINTER - 15 * 60_000).toISOString();
  expect(core.spawn("fog", "fog", "lighthouse/foot", { reading: { observed_at: obs, visibility_m: 16000 } }).ok).toBe(true);
  expect(core.spawn("river-gauge", "river-gauge", "river/bank", { reading: { observed_at: obs, cfs: 420 } }).ok).toBe(true);
  expect(core.spawn("wind", "wind", "lighthouse/foot", { reading: { observed_at: obs, speed_kn: 14, from_deg: 270, gust_kn: null, known: true } }).ok).toBe(true);

  const clear = core.apply("wren", { op: "bearing.sight" });
  expect(clear.ok).toBe(true);
  expect(clear.words).toContain("Clear winter air");
  expect(clear.words).toContain("420 cfs");
  expect(clear.words).toContain("14 kn");
});

test("lighthouseBearing: reads lighthouse.json site dynamically so bearings stay true before and after the tower moves to the outer point", () => {
  const current = lighthouseBearing();
  expect(current.houseDeg).toBe(4);
  expect(current.towerDeg).toBe(57); // the tower went out to the sea point
  expect(current.atOuterPoint).toBe(true);
  expect(current.label).toBe("4° House lantern · 57° Lighthouse");

  const outer = lighthouseBearing([120, 1872]);
  expect(outer.houseDeg).toBe(4);
  expect(outer.towerDeg).toBe(59);
  expect(outer.towerDistM).toBeGreaterThan(300);
  expect(outer.towerDistM).toBeLessThan(360);
  expect(outer.atOuterPoint).toBe(true);
  expect(outer.label).toBe("4° House lantern · 59° Lighthouse");
});
