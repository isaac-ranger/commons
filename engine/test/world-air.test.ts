/**
 * The air over the world (the human behind this repository: "Wind, water, all fluid dynamics. It need not be complicated, but it
 * should be well crafted"). The world is told one wind (the airport's row). What that wind does at any one spot is the ground's doing:
 * still behind a hill, fresh over open water. The air kind asks the lake's own air
 * for a sheet of it over the world's ground whenever the wind it drew for no longer stands, and shares the sheet with pages.
 * Held here on a hill the engine has never seen: a 30 m cone on a flat plain.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { packOf, type GroundDoc } from "../src/world/ground.ts";
import { AIR_ID, airKind, CHECK_MS, RETRY_MS, runAir, sheetAt, sheetOf, type RunAir, type SheetSpec } from "../src/world/kinds/air.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.parse("2026-12-01T12:00:00Z");                       // noon by the house's clock
const SPEC: SheetSpec = { x0: -200, z0: -100, cell: 50, nx: 9, nz: 5, h: 2 };
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A hill nobody has named, baked the way the world's ground is baked. */
function hillPack(dir: string): string {
  const doc: GroundDoc = { v: 1, name: "a cone on a plain", note: "for the air's test", waters: [], pieces: [
    { kind: "plane", y: 0, name: "the plain", note: "" }, { kind: "cone", at: [0, 0], height: 30, foot: 90, name: "the cone", note: "" }] };
  const { header, data } = packOf(doc, { tiles: [{ x0: -400, z0: -300, cell: 10, nx: 81, nz: 61 }] });
  writeFileSync(join(dir, "hill.ground.json"), JSON.stringify(header));
  writeFileSync(join(dir, "hill.ground.bin"), new Uint8Array(data));
  return join(dir, "hill.ground.json");
}
const reading = (at: number, from: number | null, kn: number | null) => ({ source: "a test", observed_at: new Date(at).toISOString(), age_min: 0, from_deg: from, speed_kn: kn, gust_kn: null, known: kn !== null, words: "" });

function world(o: { pack?: boolean; run?: RunAir; wind?: () => unknown } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-air-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  let clock = T0, asked = 0;
  const pack = o.pack === false ? null : hillPack(dir);
  const run: RunAir = async (ask) => { asked++; return (o.run ?? runAir)(ask); };
  // the wind row, as kinds/wind.ts keeps it: a reading, renewed on its own clock
  const wind: Kind = { kind: "wind", seeds: () => [{ id: "wind", room: null, place: null, data: {} }], nextWake: (_e, now) => now + 60_000,
    onWake: (_e, ctx) => ctx.set({ reading: o.wind ? o.wind() : reading(ctx.now - 60_000, 270, 15.55) }) };
  const air = airKind({ pack: () => pack, run, sheet: SPEC });
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [wind, air], now: () => clock, log: () => {} });
  open.push(core);
  return {
    core, air, asked: () => asked,
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(20); },
    /** Go on a minute at a time until the row says what's wanted of it, or give up. */
    async until(want: (d: Record<string, any>) => boolean, tries = 40) {
      for (let i = 0; i < tries; i++) { const d = core.entity(AIR_ID)?.data; if (d && want(d)) return d; await this.advance(60_000); await Bun.sleep(150); }
      throw new Error("the air never came to it: " + JSON.stringify(core.entity(AIR_ID)?.data ?? null).slice(0, 300));
    },
    page() { return air.share!(core.entity(AIR_ID)!, { who: "jo", room: "grounds", place: "anywhere", page: true }, {} as never); },
  };
}

test("with no ground to stand on there is no air row, and nothing is asked", async () => {
  const w = world({ pack: false });
  await w.advance(3 * CHECK_MS);
  expect([w.asked(), w.core.entity(AIR_ID)]).toEqual([0, null]);
});

test("a west wind over a hill it has never seen: the page is handed a sheet that is still in the lee and untouched to windward", async () => {
  const w = world();
  const d = await w.until((x) => !!x.sheet);
  expect(d.failure).toBeNull();
  expect(d.for.wind).toEqual({ from_deg: 270, speed_m_s: 8 });
  const lee = sheetAt(d.sheet, 100, 0)!, windward = sheetAt(d.sheet, -100, 0)!, clear = sheetAt(d.sheet, -100, -100)!;
  expect(windward.speed_m_s).toBeCloseTo(clear.speed_m_s, 1);                 // the hill does nothing upwind of itself
  expect(windward.speed_m_s).toBeGreaterThan(5);
  expect(lee.speed_m_s).toBeLessThan(0.6 * windward.speed_m_s);               // and takes most of the wind behind
  expect(Math.abs(windward.from_deg - 270)).toBeLessThan(3);
  const shown = w.page()!.state.air as Record<string, any>;
  expect([shown.known, shown.told, shown.stale]).toEqual([true, true, false]);
  expect(shown.sheet).toEqual(d.sheet);
  expect(w.air.share!(w.core.entity(AIR_ID)!, { who: "wren", room: "river", place: "bank" }, {} as never)).toBeUndefined();   // a walker's look is as it was
});

test("it asks once for a wind, and again only when the wind it drew for no longer stands; then the lee is on the other side", async () => {
  let from = 270;
  const w = world({ wind: () => reading(T0, from, 15.55) });
  await w.until((x) => !!x.sheet);
  await w.advance(2 * CHECK_MS); await w.advance(CHECK_MS);
  expect(w.asked()).toBe(1);
  from = 90;
  const d = await w.until((x) => x.for?.wind?.from_deg === 90);
  expect(w.asked()).toBe(2);
  expect(sheetAt(d.sheet, -100, 0)!.speed_m_s).toBeLessThan(0.6 * sheetAt(d.sheet, 100, 0)!.speed_m_s);
});

test("with the wind unread the air makes its own by the hour, and says it was not told", async () => {
  const w = world({ wind: () => reading(T0 - 9 * 3_600_000, 270, 15.55) });   // nine hours old: unknown to the boat, and to the air
  const d = await w.until((x) => !!x.sheet);
  expect(d.for.wind).toBeNull();
  expect((w.page()!.state.air as Record<string, any>).told).toBe(false);
  expect(sheetAt(d.sheet, -100, -100)!.speed_m_s).toBeGreaterThan(0.5);        // a sea breeze at noon, not a calm
});

test("an ask that fails keeps the last sheet and says why; it asks again, and not at once", async () => {
  let fail = false, from = 270;
  const w = world({ wind: () => reading(T0, from, 15.55), run: async (ask) => (fail ? { ok: false, reason: "process" } : runAir(ask)) });
  const first = await w.until((x) => !!x.sheet);
  fail = true; from = 90;
  const d = await w.until((x) => x.failure !== null);
  expect(d.failure).toBe("process");
  expect(d.sheet).toEqual(first.sheet);
  expect((w.page()!.state.air as Record<string, any>).stale).toBe(true);        // the page is told the sheet is for an older wind
  const asks = w.asked();
  await w.advance(RETRY_MS / 4);
  expect(w.asked()).toBe(asks);
  fail = false;
  expect((await w.until((x) => x.failure === null && x.for?.wind?.from_deg === 90)).for.wind.from_deg).toBe(90);
});

test("a spot the ground can't answer for is no answer, never a calm; a true calm stays a calm", async () => {
  // a sheet that straddles the pack's east edge (the pack ends at x = 400): two spots on it, one off
  const got = await runAir({ v: 1, pack: hillPack((() => { const d = mkdtempSync(join(tmpdir(), "world-air-")); made.push(d); return d; })()), sky: { hour: 12.25, wind: { from_deg: 270, speed_m_s: 0 } }, sheet: { x0: 300, z0: 0, cell: 100, nx: 3, nz: 1, h: 2 } });
  expect(got.ok).toBe(true);
  if (!got.ok) return;
  expect(got.value.sheet.east[2]).toBeNull();
  const s = sheetOf(got.value.sheet);
  expect(sheetAt(s, 500, 0)).toBeNull();                                       // off the ground: no answer
  expect(sheetAt(s, 300, 0)).toEqual({ speed_m_s: 0, from_deg: expect.any(Number) });   // told a calm: a calm
});
