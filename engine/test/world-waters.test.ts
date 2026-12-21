/**
 * The world's waters, one network (the human behind this repository: "wind, water, ecology, etc. ... so the basic world can have
 * effects that make sense on things not built yet"). Each water is a row of the world's: its still level, what feeds it, its outlet
 * and the water it spills to. The world's clock steps them through the lake's own level rule (water.level_step, pinned), and
 * what goes over one outlet arrives at the next water down, once. Held to the hill-pond fixture: a declared supply raises
 * it by volume over area, a twin with none holds, and reopening at the same wall time changes nothing.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore } from "../src/world/core.ts";
import { watersKind, WATERS_ID, levelOf, type WatersHub } from "../src/world/kinds/waters.ts";
import { fileURLToPath } from "node:url";

const WALKS = baseHouse({}).walks;
const T0 = Date.parse("2026-12-01T20:00:00Z");
const dirs: string[] = [], open: WorldCore[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(hub: WatersHub, at: { now: number }, dir = mkdtempSync(join(tmpdir(), "world-waters-")), run?: Parameters<typeof watersKind>[0]["run"]) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [watersKind({ initial: hub, run })], now: () => at.now, realClock: false, log: () => {} });
  open.push(core); core.start();
  return { core, dir };
}
const pond = (supply: boolean): WatersHub => ({ v: 1, asOf: T0, attemptedAt: T0, failure: null, last: {}, waters: [
  { name: "p71", level_m: 0, area_m2: 1920, outlet: { kind: "closed" }, to: null, supply: supply ? [{ from_ms: T0, to_ms: T0 + 1_200_000, m3_s: 0.16 }] : [] },
] });

test("The pond: the supply raises it by volume over area, the twin with none holds, and reopening at the same time changes nothing", () => {
  const at = { now: T0 }, a = world(pond(true), at), b = world(pond(false), at);
  at.now = T0 + 1_200_000; a.core.tick(); b.core.tick();
  expect(levelOf(a.core, "p71")).toBeCloseTo(0.1, 6);
  expect(levelOf(b.core, "p71")).toBeCloseTo(0, 9);
  a.core.close(); open.splice(open.indexOf(a.core), 1);
  const again = world(pond(true), at, a.dir);                 // the same folder, the same wall time: what was written is what's read
  again.core.tick();
  expect(levelOf(again.core, "p71")).toBeCloseTo(0.1, 6);
});

test("a span is a span: one wake over 20 minutes, or the same 20 minutes in two wakes, gives the same level", () => {
  const at = { now: T0 }, one = world(pond(true), at), two = world(pond(true), at);
  at.now = T0 + 600_000; two.core.tick();
  at.now = T0 + 1_200_000; one.core.tick(); two.core.tick();
  expect(levelOf(two.core, "p71")).toBeCloseTo(levelOf(one.core, "p71")!, 9);
});

test("what goes over one water's weir arrives at the next water down, once, and the books balance", () => {
  const at = { now: T0 };
  const hub: WatersHub = { v: 1, asOf: T0, attemptedAt: T0, failure: null, last: {}, waters: [
    { name: "upper", level_m: 0.2, area_m2: 500, outlet: { kind: "weir", crest_m: 0, width_m: 2 }, to: "lower", supply: [] },
    { name: "lower", level_m: -1, area_m2: 4000, outlet: { kind: "closed" }, to: null, supply: [] },
  ] };
  const w = world(hub, at);
  at.now = T0 + 3_600_000; w.core.tick();
  const row = w.core.entity(WATERS_ID).data.waters as WatersHub;
  const over = row.total!.upper!.over_m3;                                    // the clock caught up in six wakes: the counters hold all six
  expect(over).toBeGreaterThan(50);                                         // 0.2 m over a 2 m weir, behind 500 m², drains most of 100 m³
  expect(levelOf(w.core, "upper")!).toBeLessThan(0.2);
  expect(row.total!.lower!.in_m3).toBeCloseTo(over, 5);                      // what left the upper is what came to the lower
  expect(levelOf(w.core, "lower")).toBeCloseTo(-1 + over / 4000, 5);
  expect(500 * (levelOf(w.core, "upper")! - 0.2)).toBeCloseTo(-over, 3);    // the upper's book: nothing in, `over` out
  expect(row.last.upper!.over_m3).toBeLessThan(over);
});

test("a failed step keeps the last good levels and says why; the next wake steps the whole span again", () => {
  const at = { now: T0 }, w = world(pond(true), at, undefined, () => ({ ok: false, reason: "process" }));
  at.now = T0 + 1_200_000; w.core.tick();
  const row = w.core.entity(WATERS_ID).data.waters as WatersHub;
  expect(row.failure).toBe("process");
  expect(row.asOf).toBe(T0);
  expect(levelOf(w.core, "p71")).toBe(0);
});

test("the lake as the house has it: fed by the river gauge's own reading through the Weir, the air taking its share by the season", async () => {
  const { lakeWaters, lakeInputs, LAKE } = await import("../src/world/kinds/waters.ts");
  const hub = lakeWaters();
  const lake = hub.waters.find((w) => w.name === LAKE)!;
  const fromFile = lakeWaters(fileURLToPath(new URL("../../base/ground/world.json", import.meta.url))).waters[0]!;   // what the engine was written holds to the ground
  expect(lake.area_m2).toBeCloseTo(fromFile.area_m2, 0); expect(lake.level_m).toBe(fromFile.level_m);
  expect(lake.area_m2).toBeGreaterThan(2.6e6); expect(lake.area_m2).toBeLessThan(2.8e6);      // its ring less the Stone, from the ground
  expect(lake.outlet).toEqual({ kind: "weir", crest_m: -0.33, width_m: 30, coef: 1.7 });
  const at = (cfs: number | null, iso: string) => ({ entity: (id: string) => (id === "river-gauge" && cfs !== null ? { data: { reading: { cfs, observed_at: iso } } } : { data: {} }), now: Date.parse(iso) });
  expect(lakeInputs(at(100, "2026-12-04T20:00:00Z") as any)[LAKE]!.in_m3_s).toBeCloseTo(100 * 0.0283168, 6);
  expect(lakeInputs(at(null, "2026-12-04T20:00:00Z") as any)[LAKE]!.in_m3_s).toBeCloseTo(10 * 0.0283168, 6);   // never read: 10 cfs
  expect(lakeInputs(at(10, "2026-12-04T20:00:00Z") as any)[LAKE]!.evap_mm_day).toBe(2);           // winter
  expect(lakeInputs(at(10, "2026-07-04T20:00:00Z") as any)[LAKE]!.evap_mm_day).toBe(6);           // summer
  expect(lakeInputs(at(10, "2026-12-04T20:00:00Z") as any)[LAKE]!.in_m3_s).toBeCloseTo(10 * 0.0283168, 6);
  // sixty days on a steady 10 cfs in winter: the lake settles where the Weir passes what the river brings less what the air takes,
  // a couple of centimetres over the crest (-0.31 was spring's and fall's air; winter's 2 mm a day leaves -0.3035)
  const T = Date.parse("2026-12-04T20:00:00Z");
  let h = { ...hub, asOf: T, attemptedAt: T };
  const { advanceWaters } = await import("../src/world/kinds/waters.ts");
  for (let d = 1; d <= 60; d++) h = advanceWaters(h, T + d * 86_400_000, undefined, lakeInputs(at(10, new Date(T + d * 86_400_000).toISOString()) as any));
  const net = 10 * 0.0283168 - (2 / 1000) * lake.area_m2 / 86_400, settled = -0.33 + (net / (1.7 * 30)) ** (2 / 3);
  expect(h.waters.find((w) => w.name === LAKE)!.level_m).toBeCloseTo(settled, 3);
  expect(settled - -0.33).toBeGreaterThan(0.02); expect(settled - -0.33).toBeLessThan(0.03);
}, 60_000);
