/**
 * The world's waters, one network. The human behind this repository: "It's a pretty big lift. wind, water, ecology, etc. I'm
 * asking for craftsmanship too, so the basic world can have effects that make sense on things not built yet."
 *
 * One row holds every water's still level, what feeds it (a supply over a stretch of time, or a steady flow), its outlet (closed, or a
 * weir with a crest and a width) and the water it spills to. On the world's clock the levels are stepped, upstream first, through
 * the lake's own level rule (water.level_step, asked through the fluids bridge): what goes
 * over one water's outlet in a span is the next water's inflow for that same span, so it arrives once. Nothing here knows any pond,
 * brook or lake by name: a water joins by naming where it spills.
 *
 * The pattern is life-habitats': the row is the truth, the rule keeps nothing, one transaction commits every level and the clock. A
 * failed call keeps the last good levels, notes why, and the next wake steps the whole span again; the rule gives the same level for
 * one span or the same span cut in two, so a retry and an unbroken run agree.
 */
import type { Ctx, Kind, View } from "../core.ts";
import { callLife, type LifeCallResult } from "../../../../interaction/life-call.ts";
import { LAKE_FLUIDS_PYTHON } from "../../../../interaction/lake-fluids-source.ts";
import { carriedPython } from "../../../../interaction/python.ts";
import { homeDate } from "../../../../interaction/house-clock.ts";
import { seasonOf } from "../../../../interaction/season.ts";
import { readFileSync } from "node:fs";
import { LAKE_AREA_M2, LAKE_LEVEL_M, TARN } from "../waters-ground.ts";

export const WATERS_ID = "waters";
export const WATERS_KIND = "waters";
/** How often the levels are stepped when nothing else asks: a level answers to its river over hours, a pond to a pipe over minutes. */
export const WATERS_WAKE_MS = 10 * 60_000;

export type Outlet = { kind: "closed" } | { kind: "weir"; crest_m: number; width_m: number; coef?: number };
/** A stretch of time over which something flows in at a steady rate (a pipe opened, a storm's runoff). */
export type Supply = { from_ms: number; to_ms: number; m3_s: number };
export type WaterRow = {
  name: string;
  level_m: number;
  /** Its surface: its ring less its islands, as the ground has them (taken as the same at every level, as the rule does). */
  area_m2: number;
  outlet: Outlet;
  /** The water its outlet spills to, or null where it leaves the world's waters (the sea is not stepped: it fills). */
  to: string | null;
  supply?: Supply[];
  in_m3_s?: number;
  floor_m?: number;
  /** A water whose surface changes with its level (the tarn: 692 m2 at its sluice, 1,168 at its crest): the name of its rows of level,
   *  wet area and volume in TABLES. It is stepped by volume through the level rule's own table (water.level_step_table), and its
   *  area_m2 is only what its band holds per metre where it stands. */
  table?: string;
  /** How much of the lake's own count of what its Flight has drawn from this water this row has taken off its volume
   *  (a committed withdrawal). Moved only with the debit, in one revision of this row. */
  credited_m3?: number;
  /** A water that joined after the hub's clock: stepped from this instant the first time, not from the hub's last step
   *  (the tarn's rain starts where the lake's own stopped, so no stretch of it falls twice). Gone after its first step. */
  since_ms?: number;
  /** The ground it drains and the share that reaches it, and the authored rain by month (Jan..Dec, mm, each spread evenly over its
   *  month at home): the tarn's gully. */
  catchment?: { m2: number; share: number; rain_mm_by_month: readonly number[] };
  /** What the air takes off it when the world brings no figure of its own. */
  evap_mm_day?: number;
};
/** A water's rows of level (m), wet area (m2) and volume (m3), from its floor up. */
export type TableRows = readonly (readonly [number, number, number])[];
/** The tables the engine knows, by water: written into waters-ground.ts, as the lake's area is. */
export const TABLES: Record<string, TableRows> = TARN ? { [TARN.name]: TARN.rows } : {};
export type Book = { in_m3: number; rain_m3: number; over_m3: number; air_m3: number; draw_m3: number };
/** `last` is the book of the latest span; `total` every span's since the row began, so what one water sent and the next received can be
 *  read as counters (the world's clock catches up in wakes of WATERS_WAKE_MS, and a reader shouldn't have to have watched each). */
export type WatersHub = { v: 1; asOf: number | null; attemptedAt: number | null; failure: string | null; waters: WaterRow[]; last: Record<string, Book>; total?: Record<string, Book> };

type LevelAnswer = { v: 1; level: ({ water: string | null; level_m: number; area_m2: number } & Book)[] };
export type RunLevels = (ask: { v: 1; level: unknown[] }) => LifeCallResult<LevelAnswer>;

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isAnswer = (n: number) => (v: unknown): v is LevelAnswer => {
  const a = v as LevelAnswer;
  return !!a && a.v === 1 && Array.isArray(a.level) && a.level.length === n
    && a.level.every((l) => finite(l.level_m) && finite(l.in_m3) && finite(l.rain_m3) && finite(l.over_m3) && finite(l.air_m3) && finite(l.draw_m3));
};
export const runLevels: RunLevels = (ask) => callLife(ask, { ...carriedPython(LAKE_FLUIDS_PYTHON), validate: isAnswer(ask.level.length), timeoutMs: 5000 });

// --- a water by its table: straight between two rows, and over the top row at the top row's area (water standing on the weir) ---
export function volumeAt(rows: TableRows, level: number): number {
  if (level <= rows[0]![0]) return 0;
  for (let i = 1; i < rows.length; i++) {
    const [l0, , v0] = rows[i - 1]!, [l1, , v1] = rows[i]!;
    if (level <= l1) return v0 + (v1 - v0) * (level - l0) / (l1 - l0);
  }
  const [lN, aN, vN] = rows[rows.length - 1]!;
  return vN + aN * (level - lN);
}
export function levelAt(rows: TableRows, volume: number): number {
  if (volume <= 0) return rows[0]![0];
  for (let i = 1; i < rows.length; i++) {
    const [l0, , v0] = rows[i - 1]!, [l1, , v1] = rows[i]!;
    if (volume <= v1 && v1 > v0) return l0 + (l1 - l0) * (volume - v0) / (v1 - v0);
  }
  const [lN, aN, vN] = rows[rows.length - 1]!;
  return lN + (volume - vN) / aN;
}
/** What the band it stands in holds per metre of rise: its surface as the level rule's book counts it, never 0 (on a flat floor the
 *  first row's area is 0 and the band above it is not). */
export function bandArea(rows: TableRows, level: number): number {
  for (let i = 1; i < rows.length; i++) {
    const [l0, , v0] = rows[i - 1]!, [l1, , v1] = rows[i]!;
    if (level < l1) return (v1 - v0) / (l1 - l0);
  }
  return rows[rows.length - 1]![1];
}

/** The share of each month's rain due over this span, in mm. Keep the
 *  daily rate on the elapsed clock and change rates at local month turns. */
export function rainBetween(fromMs: number, toMs: number, byMonth: readonly number[]): number {
  if (!(toMs > fromMs)) return 0;
  let mm = 0, start = fromMs;
  for (const end of [...monthTurns(fromMs, toMs), toMs]) {
    const { y, m } = homeDate(start);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    mm += (byMonth[m - 1] ?? 0) / days * (end - start) / 86_400_000;
    start = end;
  }
  return mm;
}

/** The lake's count of what its Flight has drawn from the tarn, as the lake's row holds it with its committed checkpoint (lake.ts
 *  checkpoint_tarn: the step's own `tarn` answer, saved in the same revision, and the instant it stood at). */
export type TarnSnapshot = { drawn_m3: number; m3: number; told: boolean; at_ms: number; as_of_s?: number };

/** The tarn's draws, taken into its row (a committed withdrawal). The first time, the row is
 *  made from the lake's own tarn as its checkpoint holds it: its level by the table, its count already taken, its clock from that
 *  instant. After that, what the lake has drawn and the row hasn't taken comes off its volume once, with `credited_m3` in the same row.
 *  The lake spends against the volume told less what isn't credited, so a debit taken now or a wake later tells it the same water. */
export function takeDraws(old: WatersHub, snap: unknown): WatersHub {
  const s = snap as TarnSnapshot | null | undefined;
  if (!TARN || !s || !finite(s.drawn_m3) || !finite(s.m3) || !finite(s.at_ms)) return old;
  const rows = TABLES[TARN.name]!, i = old.waters.findIndex((w) => w.name === TARN!.name);
  if (i < 0) {
    const level = levelAt(rows, s.m3);
    const row: WaterRow = { name: TARN.name, level_m: level, area_m2: bandArea(rows, level), outlet: { kind: "weir", crest_m: TARN.crest_m, width_m: TARN.spill_width_m },
      to: old.waters.some((w) => w.name === TARN!.to) ? TARN.to : null, table: TARN.name, credited_m3: s.drawn_m3,
      since_ms: finite(s.as_of_s) ? s.as_of_s * 1000 : s.at_ms,             // where the lake's own calendar last rained on it
      catchment: { m2: TARN.catchment_m2, share: TARN.runoff_share, rain_mm_by_month: [...TARN.rain_mm] }, evap_mm_day: TARN.evap_mm_day };
    return { ...structuredClone(old), waters: [...structuredClone(old.waters), row] };
  }
  const w = old.waters[i]!, owed = s.drawn_m3 - (w.credited_m3 ?? 0);
  if (!(owed > 1e-9)) return old;                       // nothing new; a lake count behind the row's is the kernel's to refuse, in its words
  const level = levelAt(rows, Math.max(0, volumeAt(rows, w.level_m) - owed));
  const out = structuredClone(old);
  out.waters[i] = { ...out.waters[i]!, level_m: level, area_m2: bandArea(rows, level), credited_m3: s.drawn_m3 };
  const t = out.total?.[TARN.name] ?? { in_m3: 0, rain_m3: 0, over_m3: 0, air_m3: 0, draw_m3: 0 };
  out.total = { ...(out.total ?? {}), [TARN.name]: { ...t, draw_m3: t.draw_m3 + owed } };
  return out;
}

export function isWatersHub(v: unknown): v is WatersHub {
  const h = v as WatersHub;
  if (!h || h.v !== 1 || !Array.isArray(h.waters) || typeof h.last !== "object" || h.last === null) return false;
  if (!(h.asOf === null || finite(h.asOf)) || !(h.attemptedAt === null || finite(h.attemptedAt)) || !(h.failure === null || typeof h.failure === "string")) return false;
  const names = new Set(h.waters.map((w) => w.name));
  return names.size === h.waters.length && h.waters.every((w) => typeof w.name === "string" && finite(w.level_m) && finite(w.area_m2) && w.area_m2 > 0
    && (w.to === null || (names.has(w.to) && w.to !== w.name)) && (w.outlet?.kind === "closed" || (w.outlet?.kind === "weir" && finite(w.outlet.crest_m) && finite(w.outlet.width_m))));
}

/** Upstream first: a water comes after every water that spills to it. Refuses a loop (water can't spill back up to itself). */
export function upstreamFirst(waters: readonly WaterRow[]): WaterRow[] {
  const byName = new Map(waters.map((w) => [w.name, w])), done = new Set<string>(), out: WaterRow[] = [];
  const feeds = (name: string) => waters.filter((w) => w.to === name);
  const visit = (w: WaterRow, path: Set<string>) => {
    if (done.has(w.name)) return;
    if (path.has(w.name)) throw new Error(`the waters spill in a loop through ${w.name}`);
    path.add(w.name);
    for (const up of feeds(w.name)) visit(up, path);
    path.delete(w.name); done.add(w.name); out.push(byName.get(w.name)!);
  };
  for (const w of waters) visit(w, new Set());
  return out;
}

/** What a list of supplies brings in between two moments, in m³. */
export function supplied(supply: readonly Supply[] | undefined, fromMs: number, toMs: number): number {
  let m3 = 0;
  for (const s of supply ?? []) m3 += Math.max(0, Math.min(toMs, s.to_ms) - Math.max(fromMs, s.from_ms)) / 1000 * s.m3_s;
  return m3;
}

/** What the world brings each water at a wake, beside its own supply: a river's flow, the air's take, the rain on it. */
export type Inputs = Record<string, { in_m3_s?: number; evap_mm_day?: number; rain_mm?: number }>;

/** First instant of each new month strictly inside the interval. Search by
 *  local calendar date around the nominal UTC first. This handles fractional
 *  offsets and places where a clock change skips midnight altogether. */
export function monthTurns(fromMs: number, toMs: number): number[] {
  const out: number[] = [];
  if (!(toMs > fromMs)) return out;
  const first = homeDate(fromMs), last = homeDate(toMs);
  for (let index = 12 * first.y + first.m; index < 12 * last.y + last.m; index++) {
    const utc = Date.UTC(Math.floor(index / 12), index % 12, 1);
    let lo = utc - 86_400_000, hi = utc + 86_400_000;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const { y, m } = homeDate(mid);
      if (12 * y + m <= index) lo = mid;
      else hi = mid;
    }
    if (hi > fromMs && hi < toMs) out.push(hi);
  }
  return out;
}

/** Step every water from the hub's clock to `now`, upstream first, each spilling into the next. Whole or not at all. A span that crosses
 *  the turn of a month at home is stepped a month at a time, every water in each piece, so a wet month is followed by a dry one in order
 *  and not averaged with it (a full tarn caught up from May 15 to July 15 in one span spilled 14.83 m3 where two steps
 *  spilled 61.02). The book of the wake (`last`) is its pieces' together. */
export function advanceWaters(old: WatersHub, now: number, run: RunLevels = runLevels, inputs: Inputs = {}): WatersHub {
  if (old.asOf === null) return { ...structuredClone(old), asOf: now, attemptedAt: now, failure: null };
  if (now - old.asOf <= 0) return { ...structuredClone(old), attemptedAt: now };
  // where each water's own clock starts: the hub's, or for a water that joined since, when it joined, before or after the hub's last
  // step (a tarn whose lake last rained on it six hours before the hub's last wake is owed those six hours)
  const startOf = new Map(old.waters.map((w) => [w.name, finite(w.since_ms) ? Math.min(now, w.since_ms) : old.asOf!]));
  let waters = structuredClone(old.waters), from = Math.min(old.asOf, ...startOf.values());
  const last: Record<string, Book> = {}, carried = new Map<string, number>();   // spilled into a water in a piece before its own start
  for (const to of [...monthTurns(from, now), now]) {
    const coming = new Map<string, number>(), levels = new Map<string, number>();
    for (const w of upstreamFirst(waters)) {
      // each water from its own start, in the pieces after it (what spills into a joining water is the hub's piece's: no water that joins
      // this way has one upstream yet)
      const begin = Math.max(from, startOf.get(w.name)!);
      if (begin >= to) {                                                  // not yet its time: what was spilled into it waits for its first piece
        levels.set(w.name, w.level_m); carried.set(w.name, (carried.get(w.name) ?? 0) + (coming.get(w.name) ?? 0)); continue;
      }
      const span_w = Math.max(1e-3, (to - begin) / 1000), brought = inputs[w.name] ?? {};
      const rows = w.table === undefined ? null : TABLES[w.table];
      if (rows === undefined) return { ...structuredClone(old), attemptedAt: now, failure: `the engine has no table called ${w.table}` };
      const rain_m3 = w.catchment ? rainBetween(begin, to, w.catchment.rain_mm_by_month) / 1000 * w.catchment.m2 * w.catchment.share : 0;
      const in_m3 = supplied(w.supply, begin, to) + ((w.in_m3_s ?? 0) + (brought.in_m3_s ?? 0)) * span_w + (coming.get(w.name) ?? 0) + (carried.get(w.name) ?? 0) + rain_m3;
      carried.delete(w.name);
      const evap = brought.evap_mm_day ?? w.evap_mm_day;
      const result = run({ v: 1, level: [{ water: w.name, ...(rows ? { table: rows } : { area_m2: w.area_m2 }), level_m: w.level_m, span_s: span_w, in_m3_s: in_m3 / span_w, outlet: w.outlet,
        ...(evap ? { evap_mm_day: evap } : {}), ...(brought.rain_mm ? { rain_mm: brought.rain_mm } : {}), ...(w.floor_m === undefined || rows ? {} : { floor_m: w.floor_m }) }] });
      if (!result.ok) return { ...structuredClone(old), attemptedAt: now, failure: result.reason };
      const answer = result.value.level[0]!, b = last[w.name] ?? { in_m3: 0, rain_m3: 0, over_m3: 0, air_m3: 0, draw_m3: 0 };
      levels.set(w.name, answer.level_m);
      last[w.name] = { in_m3: b.in_m3 + answer.in_m3, rain_m3: b.rain_m3 + answer.rain_m3, over_m3: b.over_m3 + answer.over_m3, air_m3: b.air_m3 + answer.air_m3, draw_m3: b.draw_m3 + answer.draw_m3 };
      if (w.to) coming.set(w.to, (coming.get(w.to) ?? 0) + answer.over_m3);
    }
    waters = waters.map((w) => {
      const level_m = levels.get(w.name)!, rows = w.table === undefined ? null : TABLES[w.table];
      return { ...w, level_m, ...(rows ? { area_m2: bandArea(rows, level_m) } : {}) };
    });
    from = to;
  }
  waters = waters.map(({ since_ms: _joined, ...w }) => w);              // every water's clock is the hub's from here
  const total: Record<string, Book> = structuredClone(old.total ?? {});
  for (const [name, b] of Object.entries(last)) {
    const t = total[name] ?? { in_m3: 0, rain_m3: 0, over_m3: 0, air_m3: 0, draw_m3: 0 };
    total[name] = { in_m3: t.in_m3 + b.in_m3, rain_m3: t.rain_m3 + b.rain_m3, over_m3: t.over_m3 + b.over_m3, air_m3: t.air_m3 + b.air_m3, draw_m3: t.draw_m3 + b.draw_m3 };
  }
  return { v: 1, asOf: now, attemptedAt: now, failure: null, last, total, waters };
}

/** A water's still level as the world holds it, or null when the world has no such water. */
export function levelOf(world: { entity(id: string): { data: Record<string, any> } | null } | Pick<Ctx, "entity">, name: string): number | null {
  const e = (world as { entity(id: string): { data: Record<string, any> } | null }).entity(WATERS_ID);
  const hub = e?.data?.waters;
  return isWatersHub(hub) ? hub.waters.find((w) => w.name === name)?.level_m ?? null : null;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The lake, as the house has it. Its surface is its ring less the Stone in the world's ground (base/ground); its still level -0.30
// (the river's mouth as drawn); its outlet the Weir, a crest of -0.33 m 30 m wide. It is fed by the house's own
// river: the gauge's reading in cfs x 0.0283, its last reading when unread, 10 cfs when never read; and the air takes 2 mm a day in
// winter, 4 in spring and fall, 6 in summer. On a steady 10 cfs it stands two centimetres over the crest and the Weir runs.

export const LAKE = "the lake";
const CFS = 0.0283168;
const ringArea = (ring: readonly (readonly [number, number])[]) => Math.abs(ring.reduce((s, [x, z], i) => { const [x2, z2] = ring[(i + 1) % ring.length]!; return s + x * z2 - x2 * z; }, 0)) / 2;

/** The lake's surface and still level as the world's ground has them: from its file when given one, else as written
 *  into the engine (waters-ground.ts), since the house's kinds are built into a folder of their own and can't find base/ground. */
export function lakeWaters(groundPath?: string): WatersHub {
  let area = LAKE_AREA_M2, level = LAKE_LEVEL_M;
  if (groundPath) {
    const doc = JSON.parse(readFileSync(groundPath, "utf8")) as { waters: { name: string; outline: [number, number][]; holes?: [number, number][][]; level: number }[] };
    const lake = doc.waters.find((w) => w.name === LAKE);
    if (!lake) throw new Error(`the world's ground has no water called ${LAKE}`);
    area = ringArea(lake.outline) - (lake.holes ?? []).reduce((s, h) => s + ringArea(h), 0); level = lake.level;
  }
  return { v: 1, asOf: null, attemptedAt: null, failure: null, last: {}, total: {}, waters: [
    { name: LAKE, level_m: level, area_m2: area, outlet: { kind: "weir", crest_m: -0.33, width_m: 30, coef: 1.7 }, to: null },
  ] };
}

const AIR_MM_DAY: Record<string, number> = { winter: 2, spring: 4, fall: 4, "late-fall": 4, summer: 6 };
export function lakeInputs(ctx: Pick<Ctx, "entity" | "now">): Inputs {
  const r = ctx.entity("river-gauge")?.data?.reading as { cfs?: number | null } | undefined;
  const cfs = r && typeof r.cfs === "number" && Number.isFinite(r.cfs) ? r.cfs : 10;
  return { [LAKE]: { in_m3_s: cfs * CFS, evap_mm_day: AIR_MM_DAY[seasonOf(ctx.now).step] ?? 4 } };
}

export function watersKind(options: { initial: WatersHub; run?: RunLevels; inputs?: (ctx: Ctx) => Inputs }): Kind {
  return {
    kind: WATERS_KIND,
    seeds: () => [{ id: WATERS_ID, room: "grounds", place: null, data: { waters: structuredClone(options.initial) } }],
    nextWake(e: View, now: number) {
      const hub = e.data.waters;
      if (!isWatersHub(hub)) throw new Error("invalid persisted waters");
      return hub.attemptedAt === null ? now : hub.attemptedAt + WATERS_WAKE_MS;
    },
    onWake(e: View, ctx: Ctx) {
      // the tarn's draws first (the lake's count as its committed checkpoint holds it), then every level and the clock: one transaction,
      // so a failed level call keeps the debit and its credit together, and the next wake steps the whole span again
      let snap: unknown = null;
      try { snap = ctx.entity("lake")?.data?.checkpoint_tarn ?? null; } catch { /* no lake row */ }
      ctx.set({ waters: advanceWaters(takeDraws(e.data.waters, snap), ctx.now, options.run, options.inputs?.(ctx) ?? {}) });
    },
  } as Kind;
}

/** The house's waters, in its world: the lake, fed by the river, through the Weir. */
export default watersKind({ initial: lakeWaters(), inputs: lakeInputs });
