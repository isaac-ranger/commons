/**
 * The lake's cove on the world's calendar (the human behind this repository: "Make sure the engine the lake
 * runs on gets integrated into the world engine as a whole, as well as the ecology"). The cove joins outdoor-life from the lake's own
 * save, brought up to the hub's instant once; its year is told by the month at home; and the world writes what it keeps of it to a
 * file the lake reads (kinds/lake-kept.ts). The calendar here is the pinned one, life.py itself, except where a test counts the calls.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import type { CalendarRequest } from "../../interaction/life-calendar.ts";
import { COVE_ID, COVE_SAVED, COVE_SAVED_AT, coveAmounts, coveHabitat } from "../../interaction/cove-life.ts";
import { advanceLife, isLifeHub, joinHabitat, LIFE_DAY_MS, LIFE_WAKE_MS, type Habitat, type LifeHub, type RunCalendar } from "../../interaction/life-habitats.ts";
import { WorldCore } from "../src/world/core.ts";
import lifeHabitats, { LIFE_ID } from "../src/world/kinds/life-habitats.ts";
import { LAKE_KEPT, lakeKeptKind, LOOK_MS, type Kept } from "../src/world/kinds/lake-kept.ts";

const NO_HAND = { hand: [] as never[] };
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A calendar that only counts: every habitat comes back a span older, and what it was asked is kept. */
function counting() {
  const asked: CalendarRequest[] = [];
  const run: RunCalendar = (request) => { asked.push(structuredClone(request));
    return { ok: true, value: { v: 1, habitats: request.habitats.map((h) => ({ id: h.id, state: { ...h.state!, days: h.state!.days + h.days }, outputs: {}, log: [] })) } }; };
  return { asked, run };
}
const bed = (): Habitat => ({ id: "bed", desc: { kinds: { litter: { is: "store" } } }, state: { v: 1, days: 0, kinds: { litter: { amount: 1, unripe: 0 } } }, inputsPerDay: {} });
const joined = (at: number) => joinHabitat(coveHabitat(), at, undefined, NO_HAND)!;
const hubOf = (at: number, habitats: Habitat[]): LifeHub => ({ v: 1, asOf: at, attemptedAt: at, habitats, exports: {}, failure: null });

test("the cove joins a running hub from the lake's save: the days between are stepped once, and the mark is spent", () => {
  const hubAt = COVE_SAVED_AT + 3.25 * LIFE_DAY_MS;                                      // the hub stands 3.25 days after the lake shut
  const j = joined(hubAt);
  expect(j.habitat.state.days).toBeCloseTo(COVE_SAVED.days + 3.25, 6);
  expect(j.habitat.state.kinds.pike!.hunger).toBeCloseTo(COVE_SAVED.kinds.pike!.hunger + 3.25 / 25, 6);   // December: 25 days between meals
  expect(j.habitat.state.kinds.pike!.meals).toBe(1);
  expect("stateAsOf" in j.habitat).toBe(false);
  expect(isLifeHub(hubOf(hubAt, [j.habitat]))).toBe(true);
  // and from there it is stepped with the rest: joined at one instant and stepped on is the same cove as joined at the later one
  const on = advanceLife(hubOf(hubAt, [j.habitat]), hubAt + LIFE_WAKE_MS, undefined, NO_HAND);
  expect(on.failure).toBeNull();
  expect(on.habitats[0]!.state.kinds.pike!.hunger).toBeCloseTo(joined(hubAt + LIFE_WAKE_MS).habitat.state.kinds.pike!.hunger, 9);
});

test("a hub that stands before the save, or has no clock yet, or whose calendar fails, does not take the cove yet", () => {
  expect(joinHabitat(coveHabitat(), COVE_SAVED_AT - 1, undefined, NO_HAND)).toBeNull();   // it would step time the save already holds
  expect(joinHabitat(coveHabitat(), null, undefined, NO_HAND)).toBeNull();
  expect(joinHabitat(coveHabitat(), COVE_SAVED_AT + LIFE_DAY_MS, () => ({ ok: false, reason: "process" }), NO_HAND)).toBeNull();
  expect(joinHabitat(coveHabitat(), COVE_SAVED_AT, undefined, NO_HAND)!.habitat.state).toEqual(COVE_SAVED);   // at the save's own instant: as saved
  expect(joinHabitat(bed(), null)!.habitat).toEqual(bed());                              // a habitat with no instant of its own joins as it always did
});

test("the cove's year is told by the month at home and the others' by the house's step, in the same wake", () => {
  const from = Date.UTC(2027, 2, 31, 19), to = from + 8 * 3_600_000;                     // 20:00 on 31 March at home (summer time), across midnight into April
  const { asked, run } = counting();
  const cove = joined(COVE_SAVED_AT).habitat;
  const after = advanceLife(hubOf(from, [bed(), cove]), to, run, NO_HAND);
  expect(after.failure).toBeNull();
  expect(asked.map((r) => r.habitats.map((h) => [h.id, h.period, Math.round(h.days * 24)]))).toEqual([
    [["bed", "spring", 4], [COVE_ID, "winter", 4]],                                      // to midnight: March is the pike's winter
    [["bed", "spring", 4], [COVE_ID, "april", 4]],                                       // from midnight: April, when it hardly feeds
  ]);
  expect(asked.every((r) => r.habitats.every((h) => !("periodByMonth" in h) && !("stateAsOf" in h)))).toBe(true);   // the calendar is asked as it always was
  // the person's hand on the season moves the garden's step and not the pike's month
  const held = counting();
  advanceLife(hubOf(from, [bed(), cove]), from + 3_600_000, held.run, { periodAt: () => "summer" });
  expect(held.asked[0]!.habitats.map((h) => h.period)).toEqual(["summer", "winter"]);
});

test("with no month-told habitat in the hub its spans are what they were", () => {
  const from = Date.UTC(2027, 2, 31, 19), to = from + 8 * 3_600_000;
  const { asked, run } = counting();
  advanceLife(hubOf(from, [bed()]), to, run, NO_HAND);
  expect(asked.map((r) => r.habitats.map((h) => [h.id, h.period, Math.round(h.days * 24)]))).toEqual([[["bed", "spring", 8]]]);
});

test("a month map with a hole, or a joining mark left in a row, is not a hub", () => {
  const cove = joined(COVE_SAVED_AT).habitat;
  expect(isLifeHub(hubOf(COVE_SAVED_AT, [cove]))).toBe(true);
  const { "4": _april, ...holed } = cove.periodByMonth!;
  expect(isLifeHub(hubOf(COVE_SAVED_AT, [{ ...cove, periodByMonth: holed }]))).toBe(false);
  expect(isLifeHub(hubOf(COVE_SAVED_AT, [{ ...cove, stateAsOf: COVE_SAVED_AT } as Habitat]))).toBe(false);
});

test("a year and a month of the cove on the world's calendar, by life.py: everyone is still there, and April is the pike's fast", () => {
  const cove = joined(COVE_SAVED_AT).habitat;
  const to = (y: number, m: number) => advanceLife(hubOf(COVE_SAVED_AT, [cove]), Date.UTC(y, m - 1, 1, 0), undefined, NO_HAND);   // midnight at home, in winter time
  const april = to(2027, 4), may = to(2027, 5), year = to(2028, 1);                      // 2027-04-01 is in summer time: an hour into April
  for (const h of [april, may, year]) expect(h.failure).toBeNull();
  const meals = (h: LifeHub) => h.habitats[0]!.state.kinds.pike!.meals;
  expect(meals(may) - meals(april)).toBeLessThanOrEqual(1);                              // 30 days at 59 days a meal
  expect(meals(year) - meals(may)).toBeGreaterThan(60);                                  // 184 days at 2.75, then the winter's few
  expect(meals(year)).toBeLessThan(85);
  const end = coveAmounts(year.habitats[0]!.state);
  expect(end.pike.alive).toBe(true);
  expect(end.roach).toBeGreaterThan(150);
  expect(end.weed_m).toBeGreaterThan(1.2);
  expect(end.snails).toBeGreaterThan(0.5);
  expect(end.shoal).toBeCloseTo(end.roach * 0.4, 9);
});

/** A world with the house's own outdoor life (the pinned calendar) and the lake-kept kind writing to a file in a temp folder. */
function world(o: { named?: boolean; write?: (path: string, text: string) => void; exists?: (path: string) => boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-cove-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  const file = join(dir, "told", "kept.json");
  let clock = Date.UTC(2026, 11, 4, 20);                                                 // 20:00 at home, three days after the lake's save
  let writes = 0;
  const kept = lakeKeptKind({ file: () => (o.named === false ? null : file), ...(o.write ? { write: o.write } : {}), ...(o.exists ? { exists: o.exists } : {}) });
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes, kinds: [lifeHabitats, kept], now: () => clock, log: () => {} });
  open.push(core);
  return { core, file, now: () => clock, writes: () => writes,
    advance(ms: number, step = LOOK_MS) { for (let left = ms; left > 0; left -= step) { clock += Math.min(step, left); core.advanceTo(clock); } },
    hub() { return core.entity(LIFE_ID)!.data.life as LifeHub; },
    told(): Kept | null { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Kept : null; } };
}

test("in the world: the cove joins at the hub's second wake, and the lake is told what the world keeps, once a step", () => {
  const w = world();
  w.advance(5 * 60_000);
  expect(w.hub().asOf).not.toBeNull();                                                   // the hub's first wake set its clock
  expect(w.hub().habitats.some((h) => h.id === COVE_ID)).toBe(false);                    // and the cove waits for a hub that has one
  expect(w.told()).toBeNull();                                                           // so there is nothing to tell the lake yet
  w.advance(LIFE_WAKE_MS);
  const hub = w.hub(), cove = hub.habitats.find((h) => h.id === COVE_ID)!;
  expect(hub.failure).toBeNull();
  expect(cove.state.days).toBeCloseTo(COVE_SAVED.days + (hub.asOf! - COVE_SAVED_AT) / LIFE_DAY_MS, 6);   // every hour since the lake's save, once
  expect(hub.habitats.map((h) => h.id)).toContain("brook-north-run");                    // beside the ones that were there
  const told = w.told()!;
  expect(told.v).toBe(1);
  expect(told.cove).toEqual({ id: COVE_ID, as_of_ms: hub.asOf!, failure: null, state: cove.state });
  expect(Number.isInteger(told.cove.state.kinds.pike!.meals)).toBe(true);
  const row = w.core.entity(LAKE_KEPT)!.data;
  expect(row.wrote_as_of).toBe(hub.asOf);
  const first = readFileSync(w.file, "utf8");
  w.advance(3 * 3_600_000);
  expect(readFileSync(w.file, "utf8")).toBe(first);                                      // three hours of looks and no step: the file is not touched
  w.advance(3 * 3_600_000 + 2 * LOOK_MS);
  expect(w.told()!.cove.as_of_ms).toBe(w.hub().asOf!);                                   // the hub stepped: the lake is told within the look
  expect(w.told()!.cove.as_of_ms).toBeGreaterThan(told.cove.as_of_ms);
  expect(w.told()!.cove.state.days).toBeCloseTo(told.cove.state.days + 0.25, 3);
  // the file is lost: the same state is told again at the next look, and then left alone
  const again = w.told()!;
  rmSync(w.file);
  w.advance(LOOK_MS);
  expect(w.told()!.cove).toEqual(again.cove);
  const stamp = statSync(w.file).mtimeMs;
  w.advance(5 * LOOK_MS);
  expect(statSync(w.file).mtimeMs).toBe(stamp);
});

test("not named, the kind is asleep and has no row; a write that fails is said once and tried again", () => {
  const off = world({ named: false });
  off.advance(LIFE_WAKE_MS + 10 * 60_000);
  expect(off.core.entity(LAKE_KEPT)).toBeNull();
  expect(off.hub().habitats.some((h) => h.id === COVE_ID)).toBe(true);                   // the cove lives on the world's calendar whoever is told
  let fail = true, tried = 0, wrote = "";
  const w = world({ write: (_p, text) => { tried++; if (fail) throw new Error("the lake's folder can't be written"); wrote = text; }, exists: () => wrote !== "" });
  w.advance(LIFE_WAKE_MS + 10 * 60_000);
  expect(tried).toBeGreaterThan(2);
  expect(w.core.entity(LAKE_KEPT)!.data).toMatchObject({ failed: "the lake's folder can't be written" });
  expect(w.core.entity(LAKE_KEPT)!.data.wrote_as_of).toBeUndefined();
  fail = false;
  w.advance(2 * LOOK_MS);
  expect((JSON.parse(wrote) as Kept).cove.as_of_ms).toBe(w.hub().asOf!);
  expect(w.core.entity(LAKE_KEPT)!.data).toMatchObject({ failed: null, wrote_as_of: w.hub().asOf });
});
