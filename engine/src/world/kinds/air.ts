/**
 * The air over the world. The human behind this repository: "Wind, water, all fluid dynamics. It need not be complicated, but it
 * should be well crafted". And: "so the basic world can have effects that make sense on things not built yet."
 *
 * The world is told one wind: the airport's reading, the row "wind" (kinds/wind.ts). What that wind does at any one spot is
 * the ground's doing: still in the lee of a hill, fresh over open water, bent by a lake's own breeze. That rule is the lake's air
 * (the lake's air module, asked through its bridge) standing on the world's one ground
 * (ground.ts, read by the lake from the baked ground pack). This kind is only the asking: one row, "air", that keeps
 * a sheet of the wind 2 m over the ground for the weather it was last drawn for, and shares it with pages beside the wind row they
 * already get. Nothing here knows a hill or a water by name.
 *
 * It asks when the wind it drew for no longer stands: the reading changed, or went unread, or the half hour turned (a broad water's
 * breeze follows the sun). The ask runs outside apply, as a feed's read does, so a slow answer can't hold the world up; a failed one
 * keeps the last sheet, says why, and is asked again later. With the wind unread the lake's air makes its own sea breeze by the
 * hour, and the sheet says it was not told: the page should keep that distinction.
 *
 * Off unless there is a ground to stand on: no pack, no row. COMMONS_WORLD_GROUND_PACK names the pack's header (x.ground.json).
 */
import { homeFormat } from "../../../../interaction/house-clock.ts";
import { existsSync } from "node:fs";
import type { Ctx, Kind, View } from "../core.ts";
import { agedWind } from "../../../../interaction/boat-laws.ts";
import { LAKE_FLUIDS_PYTHON } from "../../../../interaction/lake-fluids-source.ts";
import { carriedPython, withLead } from "../../../../interaction/python.ts";

export const AIR_ID = "air";
export const AIR_KIND = "air";
/** How often it looks whether the weather it drew for still stands. Looking costs nothing; only a changed weather is asked for. */
export const CHECK_MS = 5 * 60_000;
/** How soon it asks once it knows what to ask for, and how long it waits after an ask that failed. */
export const SOON_MS = 2_000, RETRY_MS = 4 * 60_000;
export const DEADLINE_MS = 30_000;
const KN = 0.514444;

/** A grid at one height over the ground, rows going south: the corner (x0, z0) is the north-west one. House metres. */
export type SheetSpec = { x0: number; z0: number; cell: number; nx: number; nz: number; h: number };
/** The world as the page's far views see it: the house, the mountain, the lake, the cut and the near sea, a spot every 50 m. */
export const WORLD_SHEET: SheetSpec = { x0: -1000, z0: -400, cell: 50, nx: 75, nz: 57, h: 2 };

/** The weather a sheet is drawn for. wind is null when the world's reading is unread, and the air then makes its own. */
export type Want = { key: string; hour: number; wind: { from_deg: number; speed_m_s: number } | null };
/** The sheet as it is kept and shared: a byte a spot, twice, in base64. speed is decimetres a second, 0 to 25.4 m/s; from is where
 *  the air comes from in 256ths of a turn clockwise from north (64 is east, 192 west). A speed byte of 255 is NO ANSWER: the ground
 *  can't say what stands at that spot, which is not the same as a calm. A reader must not draw it as still air. */
export const NO_ANSWER = 255;
export type Sheet = SheetSpec & { order: "row k (south from z0) then column i (east from x0)"; speed_dm_s: string; from_256: string };

type Answer = { v: 1; weather: { hour: number; told: boolean; low: { from_deg: number; speed_m_s: number } }; sheet: SheetSpec & { east: (number | null)[]; south: (number | null)[] } };
export type AirResult = { ok: true; value: Answer } | { ok: false; reason: "process" | "reply" | "deadline" };
export type RunAir = (ask: Record<string, unknown>) => Promise<AirResult>;

const isAnswer = (v: unknown, n: number): v is Answer => {
  const a = v as Answer, num = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
  return !!a && a.v === 1 && !!a.sheet && Array.isArray(a.sheet.east) && Array.isArray(a.sheet.south) && a.sheet.east.length === n && a.sheet.south.length === n
    && a.sheet.east.every(num) && a.sheet.south.every(num) && typeof a.weather?.told === "boolean";
};

/** One ask of the lake's air, in its own process and off the world's thread: an answer, or why there is none. Never throws. */
export const runAir: RunAir = async (ask) => {
  const spec = ask.sheet as SheetSpec;
  let proc: ReturnType<typeof Bun.spawn>;
  const fluids = carriedPython(LAKE_FLUIDS_PYTHON);
  try { proc = Bun.spawn([...fluids.command], { stdin: withLead(fluids.lead, new TextEncoder().encode(JSON.stringify(ask))), stdout: "pipe", stderr: "ignore" }); }
  catch { return { ok: false, reason: "process" }; }
  let late = false;
  const timer = setTimeout(() => { late = true; proc.kill(); }, DEADLINE_MS);
  try {
    const [text, code] = await Promise.all([new Response(proc.stdout as ReadableStream).text(), proc.exited]);
    if (late) return { ok: false, reason: "deadline" };
    if (code !== 0) return { ok: false, reason: "process" };
    const value: unknown = JSON.parse(text);
    return isAnswer(value, spec.nx * spec.nz) ? { ok: true, value } : { ok: false, reason: "reply" };
  } catch { return { ok: false, reason: late ? "deadline" : "reply" }; }
  finally { clearTimeout(timer); }
};

const clockParts = homeFormat({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
/** The hour by the house's clock, 0 to 24, as the boat's clock reads it. */
export function houseHour(ms: number): number {
  const p = clockParts().formatToParts(ms);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return n("hour") + n("minute") / 60 + n("second") / 3600;
}

/** What weather the air should be drawn for now: the world's wind as the boat would read it this minute, and the half hour. */
export function wantOf(reading: unknown, now: number): Want {
  const half = Math.floor(houseHour(now) * 2) / 2 + 0.25;                       // the middle of the half hour it is in
  const r = reading && typeof reading === "object" ? agedWind(reading as never, now) as { known: boolean; from_deg: number | null; speed_kn: number | null } : null;
  const wind = r && r.known && r.speed_kn !== null ? { from_deg: r.from_deg ?? 0, speed_m_s: Math.round(r.speed_kn * KN * 100) / 100 } : null;   // a calm comes from nowhere
  return { key: (wind ? wind.from_deg + "/" + wind.speed_m_s : "made") + "@" + half, hour: half, wind };
}

/** The lake's answer made small: where each spot's air comes from and how fast, a byte each. */
export function sheetOf(a: Answer["sheet"]): Sheet {
  const n = a.nx * a.nz, speed = new Uint8Array(n), from = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const e = a.east[i], s = a.south[i];
    if (e === null || s === null || e === undefined || s === undefined) { speed[i] = NO_ANSWER; continue; }
    speed[i] = Math.min(NO_ANSWER - 1, Math.round(Math.hypot(e, s) * 10));
    from[i] = Math.round((((Math.atan2(-e, s) * 180) / Math.PI + 360) % 360) / 360 * 256) & 255;     // it comes from behind where it goes
  }
  return { x0: a.x0, z0: a.z0, cell: a.cell, nx: a.nx, nz: a.nz, h: a.h, order: "row k (south from z0) then column i (east from x0)",
    speed_dm_s: Buffer.from(speed).toString("base64"), from_256: Buffer.from(from).toString("base64") };
}

/** The air at the sheet's nearest spot to (x, z); null off the sheet and where the sheet has no answer. For a reader that wants one
 *  spot, and for the tests. */
export function sheetAt(s: Sheet, x: number, z: number): { speed_m_s: number; from_deg: number } | null {
  const i = Math.round((x - s.x0) / s.cell), k = Math.round((z - s.z0) / s.cell);
  if (i < 0 || k < 0 || i >= s.nx || k >= s.nz) return null;
  const at = k * s.nx + i, dm = Buffer.from(s.speed_dm_s, "base64")[at]!;
  if (dm === NO_ANSWER) return null;
  return { speed_m_s: dm / 10, from_deg: (Buffer.from(s.from_256, "base64")[at]! / 256) * 360 };
}

const NOTHING = Symbol("nothing to ask");
type Read = typeof NOTHING | { want: Want; result: AirResult };

export function airKind(o: { pack(): string | null; run?: RunAir; sheet?: SheetSpec }): Kind {
  const run = o.run ?? runAir, spec = o.sheet ?? WORLD_SHEET;
  let asking = false;                 // one ask at a time: a wake that comes while the lake's air is still answering asks nothing
  return {
    kind: AIR_KIND,
    deadlineMs: DEADLINE_MS + 5_000,
    seeds: () => (o.pack() ? [{ id: AIR_ID, room: null, place: null, data: {} }] : []),
    // Always ahead of now, so it can't spin: soon when there is something to ask, later after a failure, else at the next look.
    nextWake(e: View, now: number) {
      if (!o.pack()) return null;
      const d = e.data;
      if (!d.want) return now + SOON_MS;
      if (d.want.key === d.for?.key && d.sheet) return now + CHECK_MS;
      return d.tried?.key === d.want.key && d.failure ? Math.max(now + SOON_MS, d.tried.at + RETRY_MS) : now + SOON_MS;
    },
    // Outside apply. It can see only its own row, so it asks for the weather the row was told to want at its last look.
    async read(e: View): Promise<Read> {
      const want = e.data.want as Want | undefined, pack = o.pack();
      if (asking || !want || !pack || (want.key === e.data.for?.key && e.data.sheet)) return NOTHING;
      asking = true;
      try { return { want, result: await run({ v: 1, pack, sky: { hour: want.hour, ...(want.wind ? { wind: want.wind } : {}) }, sheet: spec }) }; }
      finally { asking = false; }
    },
    onRead(e: View, value: unknown, ctx: Ctx) {
      const got = value as Read;
      let reading: unknown = null;
      try { reading = ctx.entity("wind")?.data?.reading ?? null; } catch { /* no wind row: the air makes its own */ }
      const next = { want: wantOf(reading, ctx.now), looked_at: ctx.now };
      if (got === NOTHING) { ctx.set(next); return; }
      const tried = { key: got.want.key, at: ctx.now };
      if (!got.result.ok) { ctx.set({ ...next, tried, failure: got.result.reason }); return; }
      ctx.set({ ...next, tried, failure: null, for: got.want, made_at: ctx.now, told: got.result.value.weather.told, sheet: sheetOf(got.result.value.sheet) });
    },
    // Only a page: the air has no describe, so a walker's look is as it was. Seen from every room, as the wind is.
    beyondItsRoom: true,
    share(e: View, viewer: { page?: boolean }) {
      if (!viewer.page) return undefined;
      const d = e.data;
      if (!d.sheet) return { state: { air: { known: false } }, acts: [] };
      return { state: { air: { known: true, told: d.told === true, for: d.for, made_at: d.made_at, stale: d.want?.key !== d.for?.key, sheet: d.sheet } }, acts: [] };
    },
  } as Kind;
}

/** The pack the world's ground was baked to, if anyone has said where it is. */
export const packFromEnv = (): string | null => {
  const p = process.env.COMMONS_WORLD_GROUND_PACK;
  return p && existsSync(p) ? p : null;
};

export default airKind({ pack: packFromEnv });
