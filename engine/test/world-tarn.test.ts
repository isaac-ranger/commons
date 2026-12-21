/**
 * The tarn as a row of the world's waters. Its volume moves on its measured table (one area across three metres would be five lockfuls
 * out); the lake's count of what its Flight has drawn comes off it once, with the row's own `credited_m3` in the same revision; the
 * lake is told {volume_m3, credited_m3} from one revision of the row and spends against the volume less what isn't credited, so the
 * same level told twice gives no lockful twice. The first hand-over makes the row from the lake's own tarn, its clock from where the
 * lake's own rain last fell.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPython } from "../../interaction/python.ts";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { TARN } from "../src/world/waters-ground.ts";
import { advanceWaters, bandArea, lakeWaters, levelAt, monthTurns, rainBetween, TABLES, takeDraws, volumeAt, watersKind, WATERS_ID, type WatersHub } from "../src/world/kinds/waters.ts";
import { LAKE_ID, lakeKind } from "../src/world/kinds/lake.ts";

const rows = TABLES["the tarn"]!;
const T = Date.parse("2026-12-04T20:00:00Z");
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const folder = () => { const dir = mkdtempSync(join(tmpdir(), "world-tarn-")); made.push(dir); writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: { reed: "commons/porch" } })); mkdirSync(join(dir, "run")); return dir; };
const tarnOf = (h: WatersHub) => h.waters.find((w) => w.name === "the tarn");
/** What the lake may spend: the volume told less what the row hasn't credited of the lake's count. */
const spendable = (h: WatersHub, drawn: number) => { const t = tarnOf(h)!; return volumeAt(rows, t.level_m) - (drawn - t.credited_m3!); };
const seeded = (drawn = 276, m3 = 1000) => takeDraws({ ...lakeWaters(), asOf: T, attemptedAt: T }, { drawn_m3: drawn, m3, told: false, at_ms: T + 5_000, as_of_s: (T + 4_000) / 1000 });

test("the engine holds the measured table: 584 under the sluice, 3,435 to the crest, and a level goes to volume and back", () => {
  expect(TARN).not.toBeNull();
  expect(volumeAt(rows, 11.0)).toBe(0);
  expect(volumeAt(rows, TARN!.sluice_m)).toBeCloseTo(584.16, 1);          // from the table
  expect(volumeAt(rows, TARN!.crest_m)).toBeCloseTo(3435.1, 1);
  for (let i = 0; i <= 400; i++) { const l = 11 + 4 * i / 400; expect(levelAt(rows, volumeAt(rows, l))).toBeCloseTo(l, 9); }
  expect(bandArea(rows, 11.0)).toBeGreaterThan(500);                       // a flat floor: the first row is dry, the band above it isn't
  expect(TARN!.spill_width_m).toBeGreaterThan(5);
});

test("rain falls by the month at home, each month's figure spread over its days, as the lake's own tarn.py has it", () => {
  const jan = TARN!.rain_mm[0]!, feb = TARN!.rain_mm[1]!, dec = TARN!.rain_mm[11]!;
  // an hour on each side of midnight at home, when January gives way to February
  expect(rainBetween(Date.parse("2026-01-31T23:00:00Z"), Date.parse("2026-02-01T01:00:00Z"), TARN!.rain_mm)).toBeCloseTo(jan / 31 / 24 + feb / 28 / 24, 9);
  expect(rainBetween(Date.parse("2026-12-01T00:00:00Z"), Date.parse("2027-01-01T00:00:00Z"), TARN!.rain_mm)).toBeCloseTo(dec, 9);
});

test("the first hand-over: the row is made from the lake's own tarn as its checkpoint holds it, its count taken, its clock from the lake's last rain", () => {
  const h = seeded(), t = tarnOf(h)!;
  expect(volumeAt(rows, t.level_m)).toBeCloseTo(1000, 6);
  expect(t.credited_m3).toBe(276);
  expect(t.since_ms).toBe(T + 4_000);
  expect(t.to).toBe("the lake");
  expect(t.outlet).toEqual({ kind: "weir", crest_m: 15, width_m: TARN!.spill_width_m });
  expect(spendable(h, 276)).toBeCloseTo(1000, 6);
});

test("a lockful drawn comes off the row once: the same count again takes nothing, a count behind the row's takes nothing, and the lake is told the same water before and after", () => {
  const h = seeded(), drawn = 276 + 138;
  const before = spendable(h, drawn);                                      // the debit not yet taken: the lake already spends without it
  const h1 = takeDraws(h, { drawn_m3: drawn, m3: 862, told: true, at_ms: T + 9_000 });
  expect(tarnOf(h1)!.credited_m3).toBe(drawn);
  expect(volumeAt(rows, tarnOf(h1)!.level_m)).toBeCloseTo(1000 - 138, 6);
  expect(spendable(h1, drawn)).toBeCloseTo(before, 6);
  expect(h1.total?.["the tarn"]?.draw_m3).toBeCloseTo(138, 9);
  expect(takeDraws(h1, { drawn_m3: drawn, m3: 862, told: true, at_ms: T + 12_000 })).toEqual(h1);
  expect(takeDraws(h1, { drawn_m3: 276, m3: 1000, told: true, at_ms: T + 12_000 })).toEqual(h1);
});

test("the threshold through the pinned level rule: 2 m3 over the sluice and 134 in leaves 136, short of a lockful", () => {
  const start = volumeAt(rows, TARN!.sluice_m) + 2;
  const hub: WatersHub = { v: 1, asOf: T, attemptedAt: T, failure: null, last: {}, waters: [
    { name: "the tarn", level_m: levelAt(rows, start), area_m2: bandArea(rows, levelAt(rows, start)), outlet: { kind: "weir", crest_m: 15, width_m: TARN!.spill_width_m }, to: null, table: "the tarn",
      credited_m3: 0, supply: [{ from_ms: T, to_ms: T + 3_600_000, m3_s: 134 / 3600 }] },
  ] };
  const h = advanceWaters(hub, T + 3_600_000);
  expect(h.failure).toBeNull();
  const spare = volumeAt(rows, tarnOf(h)!.level_m) - volumeAt(rows, TARN!.sluice_m);
  expect(spare).toBeCloseTo(136, 2);
  expect(spare).toBeLessThan(138);
});

test("a failed level call keeps the debit and its credit together; the retry steps the whole span and takes nothing twice", () => {
  const h = seeded(), drawn = 276 + 138, snap = { drawn_m3: drawn, m3: 862, told: true, at_ms: T + 9_000 };
  const failed = advanceWaters(takeDraws(h, snap), T + 600_000, () => ({ ok: false, reason: "the level rule didn't answer" }) as never);
  expect(failed.failure).toBe("the level rule didn't answer");
  expect(failed.asOf).toBe(T);                                             // the clock didn't move
  expect(tarnOf(failed)!.credited_m3).toBe(drawn);                         // and the debit stands with its credit
  expect(spendable(failed, drawn)).toBeCloseTo(spendable(h, drawn), 6);
  const retried = advanceWaters(takeDraws(failed, snap), T + 1_200_000);
  expect(retried.failure).toBeNull();
  expect(retried.asOf).toBe(T + 1_200_000);
  expect(tarnOf(retried)!.credited_m3).toBe(drawn);
  expect(retried.total?.["the tarn"]?.draw_m3).toBeCloseTo(138, 9);
  expect(tarnOf(retried)!.since_ms).toBeUndefined();                       // its own clock has joined the hub's
});

test("the world's waters make the tarn's row from the lake's committed count at their wake, and rain on it from there", () => {
  const dir = folder(), at = { now: T };
  const lakeStub: Kind = { kind: "lake", seeds: () => [{ id: LAKE_ID, room: null, place: null, data: { checkpoint_tarn: { drawn_m3: 276, m3: 1000, told: false, at_ms: T + 300_000, as_of_s: (T + 300_000) / 1000 } } }] } as Kind;
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: () => at.now, realClock: false,
    kinds: [watersKind({ initial: { ...lakeWaters(), asOf: T, attemptedAt: T } }), lakeStub], log: () => {} });
  open.push(core); core.start();
  at.now = T + 600_000; core.tick();
  const h = core.entity(WATERS_ID)!.data.waters as WatersHub, t = tarnOf(h)!;
  expect(h.failure).toBeNull();
  expect(t.credited_m3).toBe(276);
  // the five minutes since the lake's own rain last fell (not the hub's ten) of December's rain on its gully (40 mm a month, half of
  // 88,000 m2), less what the air takes off ~700 m2
  const rain = 40 / 31 / 288 / 1000 * 88_000 * 0.5;
  expect(volumeAt(rows, t.level_m)).toBeCloseTo(1000 + rain - 3 / 1000 * bandArea(rows, levelAt(rows, 1000)) / 288, 1);
});

test("the lake is told the tarn as the world's row holds it, and a lockful drawn is saved with the checkpoint that holds it", async () => {
  const dir = folder(), level = levelAt(rows, 1000);
  const hub: WatersHub = { ...lakeWaters(), asOf: Date.now(), attemptedAt: Date.now(), waters: [...lakeWaters().waters,
    { name: "the tarn", level_m: level, area_m2: bandArea(rows, level), outlet: { kind: "weir", crest_m: 15, width_m: TARN!.spill_width_m }, to: "the lake", table: "the tarn", credited_m3: 0 }] };
  const watersStub: Kind = { kind: "waters", seeds: () => [{ id: WATERS_ID, room: "grounds", place: null, data: { waters: hub } }] } as Kind;
  const STANDIN = [...findPython()!, "-I", join(import.meta.dir, "fixtures", "lake-kernel-standin.py")];
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: Date.now, realClock: true,
    kinds: [lakeKind({ command: () => STANDIN, runDir: () => join(dir, "run"), log: () => {} }), watersStub], log: () => {} });
  open.push(core); core.start();
  await sleep(1500);
  const first = core.entity(LAKE_ID)!.data;
  expect(first.checkpoint_tarn?.told).toBe(false);                         // the first step, before the row was read: the lake's own tarn
  expect(first.want?.tarn).toEqual({ volume_m3: expect.closeTo(1000, 6), credited_m3: 0 });
  expect(core.apply("reed", { op: "lake.order", words: "draw tarn" }).ok).toBe(true);
  await sleep(1500);
  const d = core.entity(LAKE_ID)!.data;
  expect(d.answered.at(-1).words).toBe("the summit paddle draws a lockful");
  expect(d.checkpoint_tarn.drawn_m3).toBe(138);                            // the count beside the checkpoint that holds it
  expect(d.checkpoint.tarn.drawn_m3).toBe(138);
  expect(d.checkpoint_tarn.told).toBe(true);                               // told the row's water, and it spends against 1000 - (138 - 0)
  expect(d.checkpoint_tarn.m3).toBeCloseTo(862, 6);
}, 20_000);

test("a lockful the Flight draws by itself in a step, with nothing else moving, is saved with the checkpoint that holds it", async () => {
  const dir = folder();
  const STANDIN = [...findPython()!, "-I", join(import.meta.dir, "fixtures", "lake-kernel-standin.py")];
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: Date.now, realClock: true,
    kinds: [lakeKind({ command: () => STANDIN, runDir: () => join(dir, "run"), log: () => {} })], log: () => {} });
  open.push(core); core.start();
  await sleep(1500);
  expect(core.apply("reed", { op: "lake.order", words: "draw tarn later" }).ok).toBe(true);
  await sleep(2000);
  const d = core.entity(LAKE_ID)!.data;
  expect(d.checkpoint.tarn.drawn_m3).toBe(138);                            // saved at the step that drew it, not a minute on
  expect(d.checkpoint_tarn.drawn_m3).toBe(138);
}, 20_000);

test("a catch-up across months steps them in order: one wake from May 15 to July 15 is the same as stepping at each month's turn", () => {
  const May15 = Date.parse("2026-05-14T23:00:00Z"), Jun1 = Date.parse("2026-05-31T23:00:00Z"), Jul1 = Date.parse("2026-06-30T23:00:00Z"), Jul15 = Date.parse("2026-07-14T23:00:00Z");
  expect(monthTurns(May15, Jul15)).toEqual([Jun1, Jul1]);                  // midnight at home, in summer time
  expect(monthTurns(Date.parse("2026-12-01T00:00:00Z"), Date.parse("2027-01-01T00:00:00Z"))).toEqual([]);   // a span from one turn to the next has none inside
  const hub: WatersHub = { v: 1, asOf: May15, attemptedAt: May15, failure: null, last: {}, waters: [
    { name: "the tarn", level_m: 15, area_m2: bandArea(rows, 15), outlet: { kind: "weir", crest_m: 15, width_m: TARN!.spill_width_m }, to: null, table: "the tarn", credited_m3: 0,
      catchment: { m2: TARN!.catchment_m2, share: TARN!.runoff_share, rain_mm_by_month: [...TARN!.rain_mm] }, evap_mm_day: TARN!.evap_mm_day },
  ] };
  const one = advanceWaters(hub, Jul15), steps = advanceWaters(advanceWaters(advanceWaters(hub, Jun1), Jul1), Jul15);
  expect(one.failure).toBeNull();
  expect(tarnOf(one)!.level_m).toBeCloseTo(tarnOf(steps)!.level_m, 9);
  expect(one.total!["the tarn"]!.over_m3).toBeCloseTo(steps.total!["the tarn"]!.over_m3, 6);
  expect(one.total!["the tarn"]!.rain_m3 + one.total!["the tarn"]!.in_m3).toBeCloseTo(steps.total!["the tarn"]!.rain_m3 + steps.total!["the tarn"]!.in_m3, 6);
  expect(one.last["the tarn"]!.over_m3).toBeCloseTo(one.total!["the tarn"]!.over_m3, 9);   // the wake's book is its pieces' together
});

test("a tarn whose lake last rained on it before the hub's last wake is owed that rain: its first span starts at its own clock", () => {
  const sixBefore = T - 6 * 3_600_000;
  const h = takeDraws({ ...lakeWaters(), asOf: T, attemptedAt: T }, { drawn_m3: 0, m3: 1000, told: false, at_ms: T + 1_000, as_of_s: sixBefore / 1000 });
  const after = advanceWaters(h, T + 600_000, undefined, { "the lake": { in_m3_s: 1 } });
  const owed = rainBetween(sixBefore, T + 600_000, TARN!.rain_mm) / 1000 * TARN!.catchment_m2 * TARN!.runoff_share;
  expect(after.last["the tarn"]!.in_m3).toBeCloseTo(owed, 6);
  expect(owed).toBeGreaterThan(10);                                         // six hours and ten minutes of December on the gully
  expect(after.last["the lake"]!.in_m3).toBeCloseTo(600, 6);             // and the lake from the hub's own clock, as before: ten minutes, not six hours
  expect(tarnOf(after)!.since_ms).toBeUndefined();
});

test("what a joining tarn spills before the lake's own start reaches the lake in its first piece, and the lake's own inflow still runs only its span", () => {
  const dec1 = Date.parse("2026-12-01T00:00:00Z"), nov30 = dec1 - 20 * 3_600_000;
  const h = takeDraws({ ...lakeWaters(), asOf: dec1, attemptedAt: dec1 }, { drawn_m3: 0, m3: volumeAt(rows, 15), told: false, at_ms: dec1, as_of_s: nov30 / 1000 });
  const after = advanceWaters(h, dec1 + 600_000, undefined, { "the lake": { in_m3_s: 1 } });
  const spilled = after.last["the tarn"]!.over_m3;
  expect(spilled).toBeGreaterThan(1);                                       // a full tarn, twenty hours of November's rain on its gully
  expect(after.last["the lake"]!.in_m3).toBeCloseTo(600 + spilled, 6);      // all of it arrives, and the lake's own inflow is ten minutes'
});
