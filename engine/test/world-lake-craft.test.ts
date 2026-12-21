/**
 * The lake's craft on the world (the human behind this repository: "an overhead view of the lake where
 * I can see the ships and vehicles you all drive as you drive them"). The lake writes a file of fixes; the kind "lake-craft" looks at
 * it every two seconds and shares it with pages in house metres. Held here on a file the test writes, the way games/lake/fixes.py does.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore } from "../src/world/core.ts";
import type { Frame } from "../src/world/ground.ts";
import { carried, freshFor, LAKE_CRAFT, lakeCraftKind, lakeFrame, LOOK_MS, readingOf, type Fix, type Reading } from "../src/world/kinds/lake-craft.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.parse("2026-12-04T21:00:00Z");
const FRAME: Frame = { name: "the lake", note: "", origin: [1100, 1000], east: 1, south: -1 };
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** One craft as fixes.py tells her, in the lake's own metres. */
const dinghy = (at_ms: number, over: Record<string, unknown> = {}) => ({ id: "wren/dinghy", name: "Dinghy", owner: "wren", kind: "sailing boat", length_m: 4.2, span_m: null, where: "water",
  anchored: false, lamp: false, at: at_ms / 1000, lake_t: 120, why: "off", x: -100, y: 200, z: 0, hdg: 30, east_m_s: 1.5, north_m_s: -2, up_m_s: 0, turn_deg_s: 6, speed_m_s: 5, ...over });
const fixes = (at_ms: number, craft: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, observed_at: new Date(at_ms).toISOString(), open: true, seq: 1, rate: 0.5, hour: 13,
  frame: "lake metres", holds_for: { off_m: 3, climb_m: 2, swing_deg: 15, beat_s: 30 }, works: { "the Cut": { lock_m: 1.2, pound_m: 2.4, state: "filling, 1.2 m to go" } }, craft, ...over });

/** A world with the kind in it, reading a file the test holds in its hand: its time and its text. */
function world(o: { named?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-craft-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  let clock = T0, reads = 0, looks = 0;
  const held: { ms: number | null; text: string } = { ms: null, text: "" };
  const kind = lakeCraftKind({ file: () => (o.named === false ? null : "the lake's file"), frame: () => FRAME,
    look: async () => { looks++; return held.ms; }, read: async () => { reads++; return held.text; } });
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [kind], now: () => clock, log: () => {} });
  open.push(core);
  return {
    core, reads: () => reads, looks: () => looks, now: () => clock,
    /** The lake writes: the file's time moves and its text is new. */
    lake(text: string) { held.ms = (held.ms ?? 0) + 1; held.text = text; },
    async advance(ms: number) { for (let left = ms; left > 0; left -= 500) { const to = clock + Math.min(500, left); core.advanceTo(to); clock = to; await Bun.sleep(8); } },
    row() { return core.entity(LAKE_CRAFT)?.data as Record<string, any> | undefined; },
    page(at = clock) { return kind.share!(core.entity(LAKE_CRAFT)!, { who: "jo", room: "grounds", place: "anywhere", page: true }, { now: at } as never)!.state.lake_craft as Record<string, any>; },
  };
}

test("with no file named there is no row", async () => {
  const w = world({ named: false });
  await w.advance(6_000);
  expect(w.core.entity(LAKE_CRAFT)).toBeFalsy();
  expect(w.looks()).toBe(0);
});

test("a lake that has never told is not known, which is not an empty lake", async () => {
  const w = world();
  await w.advance(6_000);
  expect(w.looks()).toBeGreaterThan(0);
  expect(w.reads()).toBe(0);
  expect(w.page()).toEqual({ known: false });
});

test("a fix the lake writes is in the row within three seconds, in house metres", async () => {
  const w = world();
  await w.advance(4_000);
  const wrote = w.now();
  w.lake(fixes(wrote, [dinghy(wrote)]));
  await w.advance(3_000);
  const r = w.row()!.reading as Reading;
  expect(w.row()!.read_at - wrote).toBeLessThanOrEqual(3_000);
  expect(r.craft).toHaveLength(1);
  const f = r.craft[0]!;
  // lake (-100 east, 200 north) of a centre at house (1100, 1000): 100 m west of it and 200 m north, and north is -z
  expect([f.x, f.z]).toEqual([1000, 800]);
  // going 1.5 east and 2 south a second, head on 030
  expect([f.east_m_s, f.south_m_s, f.heading_deg]).toEqual([1.5, 2, 30]);
  expect(f.at_ms).toBe(wrote);
  // and her head swinging 6 degrees a second to starboard: ten seconds on she has gone 15 m east and 20 south, and points 090
  expect(f.turn_deg_s).toBe(6);
  expect(carried(f, wrote + 10_000)).toEqual({ x: 1015, z: 820, up: 0, heading_deg: 90 });
  const p = w.page();
  expect(p.known && p.open && p.carry).toBe(true);
  expect(p.craft[0].name).toBe("Dinghy");
  // and how the locks stand comes with them, as the lake told it: heights over the lake's still level
  expect(p.works["the Cut"]).toEqual({ lock_m: 1.2, pound_m: 2.4, state: "filling, 1.2 m to go" });
});

test("the file is read only when its time has changed, however often it is looked at", async () => {
  const w = world();
  w.lake(fixes(T0, [dinghy(T0)]));
  await w.advance(20_000);
  expect(w.reads()).toBe(1);
  expect(w.looks()).toBeGreaterThanOrEqual(8);
  const read_at = w.row()!.read_at;
  await w.advance(6_000);
  expect(w.row()!.read_at).toBe(read_at);                 // the row was not written again
  w.lake(fixes(w.now(), [dinghy(w.now(), { x: -60, why: "swing" })]));
  await w.advance(3_000);
  expect(w.reads()).toBe(2);
  expect((w.row()!.reading as Reading).craft[0]!.x).toBe(1040);
});

test("a file from ahead of now is refused, once, and the last reading stands", async () => {
  const w = world();
  w.lake(fixes(T0, [dinghy(T0)]));
  await w.advance(3_000);
  w.lake(fixes(w.now() + 60_000, []));
  await w.advance(8_000);
  expect(w.row()!.refused).toContain("ahead of now");
  expect((w.row()!.reading as Reading).craft).toHaveLength(1);
  expect(w.reads()).toBe(2);                               // not read again every two seconds
});

test("a page carries her on only while the lake is open and still telling", async () => {
  const w = world();
  w.lake(fixes(T0, [dinghy(T0)]));
  await w.advance(3_000);
  const fresh_until = T0 + freshFor(30);
  expect(w.page().fresh_until_ms).toBe(fresh_until);
  expect(w.page(fresh_until).carry).toBe(true);
  expect(w.page(fresh_until + 1).carry).toBe(false);       // gone quiet: she is drawn where her fix left her
  expect(w.page(fresh_until + 1).craft).toHaveLength(1);   // and is still there, as last known
  const shut = w.now();
  w.lake(fixes(shut, [dinghy(shut, { east_m_s: 0, north_m_s: 0, why: "the lake closed" })], { open: false }));
  await w.advance(3_000);
  const p = w.page();
  expect([p.known, p.open, p.carry]).toEqual([true, false, false]);
  expect(p.craft[0].why).toBe("the lake closed");
});

test("the frame is the ground's, and a mirrored one turns her head with it", () => {
  expect(lakeFrame()).toMatchObject({ name: "the lake", origin: [1100, 1000], east: 1, south: -1 });
  const flipped: Frame = { name: "the lake", note: "", origin: [0, 0], east: -1, south: -1 };
  const f = readingOf(fixes(T0, [dinghy(T0)]), flipped, T0).craft[0] as Fix;
  expect([f.x, f.z, f.east_m_s, f.south_m_s, f.heading_deg, f.turn_deg_s]).toEqual([100, -200, -1.5, 2, 330, -6]);
  // a file from before the lake told her rate of turn has her steady, not unread
  const old = JSON.parse(fixes(T0, [dinghy(T0)])); delete old.craft[0].turn_deg_s;
  expect(readingOf(JSON.stringify(old), FRAME, T0).craft[0]!.turn_deg_s).toBe(0);
});

test("a file that is not the lake's is refused in words", () => {
  expect(() => readingOf(JSON.stringify({ v: 2 }), FRAME, T0)).toThrow("version 1");
  expect(() => readingOf(fixes(T0, [dinghy(T0, { x: "west" })]), FRAME, T0)).toThrow("x is not a number");
  expect(() => readingOf(fixes(T0, [dinghy(T0)], { holds_for: {} }), FRAME, T0)).toThrow("beat_s");
});

test("it reads a real file by its own time", async () => {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-craft-file-")); made.push(dir);
  const homes = join(dir, "homes.json"), path = join(dir, "fixes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  let clock = Date.now();
  writeFileSync(path, fixes(clock, [dinghy(clock)]));
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [lakeCraftKind({ file: () => path })], now: () => clock, log: () => {} });
  open.push(core);
  for (let i = 0; i < 8 && !core.entity(LAKE_CRAFT)?.data?.reading; i++) { clock += 1000; core.advanceTo(clock); await Bun.sleep(40); }
  expect((core.entity(LAKE_CRAFT)!.data.reading as Reading).craft[0]!.x).toBe(1000);
});
