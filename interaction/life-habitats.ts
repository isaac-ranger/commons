/**
 * A host-owned batch of outdoor habitats. The common calendar owns the rules;
 * this layer owns elapsed time and retains its whole answer or none.
 */
import { callCalendar, calendarValidator, isCalendarRequest, LIFE_MAX_DAYS,
  type CalendarRequest, type CalendarResponse, type HabitatRequest, type LifeState } from "./life-calendar.ts";
import type { LifeCallResult } from "./life-call.ts";
import { INITIAL_LIFE_REQUEST_JSON, LIFE_PYTHON } from "./life-source.ts";
import { materialLayers, type MaterialEdge } from "./material-edges.ts";
import { carriedPython } from "./python.ts";
import * as seasonModule from "./season.ts";

export const LIFE_DAY_MS = 86_400_000;
export const LIFE_WAKE_MS = 6 * 3_600_000;
/** The carried calendar, run by whatever Python this machine has: its command and what goes to stdin ahead of a request. */
export const lifeRun = () => carriedPython(LIFE_PYTHON);
export type Habitat = Omit<HabitatRequest, "days" | "inputs" | "state"> & {
  state: LifeState;
  inputsPerDay: Record<string, number>;
  /** A habitat whose periods are told by the month at home, not by the house's step: month ("1" to "12") to the period's name.
   *  The lake's cove is one (its pike feeds by month, 59 days between meals in April only, and the house's spring
   *  runs March 20 to June 20). With one in the hub every span is cut at a month's edge as well as a step's. */
  periodByMonth?: Record<string, string>;
};
/** A habitat as it comes to a hub that is already running. `stateAsOf` is the instant its state was true (a save made somewhere
 *  else: the lake's cove). The hub owes it the time from then to the hub's own asOf, once, before it steps with the rest. Without
 *  it the state is taken as true at the hub's asOf, as it always was. Never kept in the hub's row. */
export type Joining = Habitat & { stateAsOf?: number };
export type LifeHub = {
  v: 1;
  /** Accounted-through wall instant. null until its first ordinary wake. */
  asOf: number | null;
  /** Scheduling is separate, so an error or a bounded catch-up never spins. */
  attemptedAt: number | null;
  habitats: Habitat[];
  /** Lifetime exports at each source port, including amounts delivered to another habitat. */
  exports: Record<string, Record<string, number>>;
  connections?: MaterialEdge[];
  /** Lifetime transfers into each recipient port, separate from external background supply. */
  received?: Record<string, Record<string, number>>;
  failure: string | null;
};
export type RunCalendar = (request: CalendarRequest) => LifeCallResult<CalendarResponse>;
export type PeriodAt = (utcMs: number) => string;
export type SeasonAct = { at: string; act: string; [key: string]: unknown };
export type SeasonHand = { acts: readonly SeasonAct[]; unread?: number };
export type CalendarSpan = { fromMs: number; toMs: number; days: number; period: string };
export type AdvanceLifeOptions = {
  periodAt?: PeriodAt;
  hand?: SeasonHand | readonly SeasonAct[];
  cutsMs?: readonly number[];
  probeMs?: number;
};

const number = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const defaultPeriodAt: PeriodAt = utcMs => seasonModule.seasonOf(utcMs).step;
const MONTHS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const monthsNamed = (v: unknown): v is Record<string, string> => object(v) && Object.keys(v).length === 12
  && MONTHS.every(m => typeof v[m] === "string" && v[m].length > 0);

function collectCuts(
  fromMs: number,
  toMs: number,
  hand?: SeasonHand | readonly SeasonAct[],
  extraCuts?: readonly number[],
): number[] {
  const acts = hand ? (Array.isArray(hand) ? hand : (hand as SeasonHand).acts) : [];
  const cuts: number[] = [];
  for (const a of acts) {
    const t = Date.parse(a.at);
    if (Number.isFinite(t) && t > fromMs && t < toMs) cuts.push(t);
  }
  if (extraCuts) {
    for (const t of extraCuts) {
      if (Number.isFinite(t) && t > fromMs && t < toMs) cuts.push(t);
    }
  }
  return cuts;
}

/**
 * Split `[fromMs, toMs)` at every transition of `periodAt` (down to 1 ms) and
 * every explicit cut instant (e.g. dated manual season turns), coalescing
 * adjacent sub-spans with equal periods and never emitting empty spans.
 */
export function calendarSpans(
  fromMs: number,
  toMs: number,
  periodAt: PeriodAt = defaultPeriodAt,
  probeMs: number = LIFE_WAKE_MS,
  cutsMs: readonly number[] = [],
): CalendarSpan[] {
  if (!number(probeMs) || probeMs < 1) {
    throw new RangeError("calendarSpans probeMs must be finite and >= 1 ms");
  }
  if (!(toMs > fromMs)) return [];
  const cuts = cutsMs.filter(t => Number.isFinite(t) && t > fromMs && t < toMs).sort((a, b) => a - b);
  const bounds: number[] = [fromMs];
  for (const t of cuts) {
    if (t > bounds[bounds.length - 1]!) bounds.push(t);
  }
  bounds.push(toMs);

  const spans: CalendarSpan[] = [];
  const pushSpan = (startMs: number, endMs: number, period: string) => {
    if (!(endMs > startMs)) return;
    const prev = spans[spans.length - 1];
    if (prev && prev.period === period && prev.toMs === startMs) {
      prev.toMs = endMs;
      prev.days = (endMs - prev.fromMs) / LIFE_DAY_MS;
    } else {
      spans.push({ fromMs: startMs, toMs: endMs, days: (endMs - startMs) / LIFE_DAY_MS, period });
    }
  };

  for (let i = 0; i < bounds.length - 1; i++) {
    const segStart = bounds[i]!;
    const segEnd = bounds[i + 1]!;
    let spanStart = segStart;
    let spanPeriod = periodAt(spanStart);
    let cursor = segStart;
    while (cursor < segEnd) {
      const nextT = Math.min(cursor + probeMs, segEnd);
      if (!(nextT > cursor)) throw new RangeError("calendarSpans probe step failed to advance cursor");
      const nextP = periodAt(nextT);
      if (nextP === spanPeriod) {
        cursor = nextT;
        continue;
      }
      let lo = cursor;
      let hi = nextT;
      while (hi - lo > 1) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (!(mid > lo && mid < hi)) break;
        if (periodAt(mid) === spanPeriod) lo = mid;
        else hi = mid;
      }
      pushSpan(spanStart, hi, spanPeriod);
      spanStart = hi;
      spanPeriod = periodAt(hi);
      cursor = hi;
    }
    pushSpan(spanStart, segEnd, spanPeriod);
  }
  return spans;
}

/** A modeled settled year is initial state, not a fresh reseed on every wake. */
export function initialLife(request: CalendarRequest = JSON.parse(INITIAL_LIFE_REQUEST_JSON)): LifeHub {
  if (!isCalendarRequest(request)) throw new Error("invalid initial habitat batch");
  const habitats = request.habitats.map(h => {
    if (!h.state || !(h.days > 0)) throw new Error("initial habitat needs state and a positive supply span");
    const { days, inputs, period: _period, ...rest } = structuredClone(h);
    return { ...rest, state: rest.state!, inputsPerDay: Object.fromEntries(
      Object.entries(inputs ?? {}).map(([id, quantity]) => [id, quantity / days])) };
  });
  return { v: 1, asOf: null, attemptedAt: null, habitats, exports: {}, failure: null };
}

export function isLifeHub(value: unknown): value is LifeHub {
  if (!object(value) || value.v !== 1 || !Array.isArray(value.habitats) || !object(value.exports)
      || !(value.asOf === null || number(value.asOf)) || !(value.attemptedAt === null || number(value.attemptedAt))
      || !(value.failure === null || typeof value.failure === "string")) return false;
  if (value.asOf === null ? value.attemptedAt !== null
      : value.attemptedAt === null || value.attemptedAt < value.asOf) return false;
  const requests = [];
  for (const h of value.habitats) {
    if (!object(h) || h.state === null || !object(h.inputsPerDay)
        || !Object.values(h.inputsPerDay).every(number)) return false;
    if (h.periodByMonth !== undefined && !monthsNamed(h.periodByMonth)) return false;
    if (h.stateAsOf !== undefined) return false;   // a joining mark is spent at joining, never persisted
    const { inputsPerDay, periodByMonth: _months, ...rest } = h;
    requests.push({ ...rest, days: 0, inputs: inputsPerDay });
  }
  if (!isCalendarRequest({ v: 1, habitats: requests })) return false;
  const ids = new Set(value.habitats.map(h => h.id));
  if (value.connections !== undefined) {
    if (!Array.isArray(value.connections)) return false;
    try { materialLayers(value.habitats, value.connections); } catch { return false; }
  }
  if (value.received !== undefined && (!object(value.received) || !Object.entries(value.received).every(
    ([id, ports]) => ids.has(id) && object(ports) && Object.values(ports).every(number)))) return false;
  return Object.entries(value.exports).every(([id, edges]) => ids.has(id) && object(edges)
    && Object.values(edges).every(number));
}

const runPinned: RunCalendar = request => callCalendar(request, lifeRun());

/**
 * Pure host transition. The world writes this one value in its transaction.
 * Elapsed time is partitioned at host calendar boundaries so seasonal `period`
 * holds uniformly within each span. A failed process/reply keeps every
 * biological state, output total and asOf across all spans and updates only
 * failure/scheduling metadata so an ordinary later wake retries. At most 400
 * days are computed per batch; remaining elapsed time stays owed.
 */
export function advanceLife(
  old: LifeHub,
  now: number,
  run: RunCalendar = runPinned,
  options: AdvanceLifeOptions = {},
): LifeHub {
  if (!isLifeHub(old) || !number(now)) throw new Error("invalid persisted habitat state or host time");
  const next = structuredClone(old);
  if (old.asOf === null) return { ...next, asOf: now, attemptedAt: now, failure: null };
  if (now <= old.asOf) return next;
  const spanMs = Math.min(now - old.asOf, LIFE_MAX_DAYS * LIFE_DAY_MS);
  const endMs = old.asOf + spanMs;
  const readSeason = seasonModule as unknown as {
    loadHand?: () => SeasonHand;
    seasonOf: (utcMs: number, hand?: SeasonHand | readonly SeasonAct[]) => { step: string };
  };
  const hand = options.hand ?? (typeof readSeason.loadHand === "function" ? readSeason.loadHand() : undefined);
  const periodAt = options.periodAt ?? (hand !== undefined
    ? (utcMs: number) => readSeason.seasonOf(utcMs, hand).step
    : defaultPeriodAt);
  const cuts = collectCuts(old.asOf, endMs, hand, options.cutsMs);
  const connections = next.connections ?? [];
  const layers = materialLayers(next.habitats, connections);
  // A newly installed edge starts at its recorded instant, even during bounded catch-up.
  const activations = [...new Set(connections.map(e => e.since).filter((t): t is number =>
    t !== undefined && t > old.asOf! && t < endMs))].sort((a,b) => a-b);
  const boundaries = [old.asOf, ...activations, endMs];
  // A habitat told by the month: every span is then one step AND one month at home, so each habitat is handed its own name for it.
  // With none in the hub the spans are exactly what they were.
  const byMonth = next.habitats.some(h => h.periodByMonth);
  const spanName: PeriodAt = byMonth ? utcMs => `${periodAt(utcMs)}\n${seasonModule.homeMonth(utcMs)}` : periodAt;
  const spans = boundaries.slice(1).flatMap((end, i) =>
    calendarSpans(boundaries[i]!, end, spanName, options.probeMs ?? LIFE_WAKE_MS, cuts));
  const totals = (book: Record<string, Record<string, number>>) => new Map(Object.entries(book)
    .map(([id, ports]) => [id, new Map(Object.entries(ports))] as const));
  const exports = totals(next.exports), received = totals(next.received ?? {});
  const credit = (book: typeof exports, id: string, port: string, amount: number) => {
    const ports = book.get(id) ?? new Map<string, number>();
    const sum = (ports.get(port) ?? 0) + amount;
    ports.set(port, sum);
    book.set(id, ports);
    return number(sum);
  };
  for (const span of spans) {
    const incoming: typeof received = new Map();
    const [step, month] = byMonth ? span.period.split("\n") as [string, string] : [span.period, ""];
    for (const layer of layers) {
      const request: CalendarRequest = { v: 1, habitats: layer.map(h => {
        const { inputsPerDay, periodByMonth, ...rest } = structuredClone(h);
        const inputs = new Map(Object.entries(inputsPerDay).map(([k,v]) => [k, v * span.days]));
        for (const [port, amount] of incoming.get(h.id) ?? [])
          inputs.set(port,(inputs.get(port) ?? 0) + amount);
        return { ...rest, period: periodByMonth ? periodByMonth[month]! : step, days: span.days, inputs: Object.fromEntries(inputs) };
      }) };
      let result: LifeCallResult<CalendarResponse>;
      try { result = run(request); } catch { result = { ok: false, reason: "process" }; }
      if (!result.ok) return { ...structuredClone(old), attemptedAt: now, failure: result.reason };
      if (!calendarValidator(request)(result.value)) return { ...structuredClone(old), attemptedAt: now, failure: "reply" };
      const answers = new Map(result.value.habitats.map(h => [h.id, h]));
      for (const habitat of layer) {
        const answer = answers.get(habitat.id)!;
        habitat.state = structuredClone(answer.state);
        if (!exports.has(habitat.id)) exports.set(habitat.id,new Map());
        for (const [port, amount] of Object.entries(answer.outputs)) {
          if (!credit(exports, habitat.id, port, amount)) return { ...structuredClone(old), attemptedAt: now, failure: "reply" };
        }
      }
      for (const edge of connections) {
        if (edge.since !== undefined && edge.since > span.fromMs) continue;
        const amount = answers.get(edge.from)?.outputs[edge.output];
        if (amount === undefined) continue;
        if (!credit(incoming,edge.to,edge.input,amount) || !credit(received,edge.to,edge.input,amount))
          return { ...structuredClone(old), attemptedAt: now, failure: "reply" };
      }
    }
  }
  const record = (book: typeof exports) => Object.fromEntries([...book].map(([id,ports]) => [id,Object.fromEntries(ports)]));
  next.exports = record(exports);
  if (connections.length || next.received) next.received = record(received);
  next.attemptedAt = now;
  next.asOf = endMs;
  next.failure = null;
  return next;
}

/**
 * One habitat brought up to a running hub's instant, alone, by the same pure transition ("Seed against the save's
 * own as_of, too, so the hub can't step time already included in the save"). null means not yet: the hub has no clock, or stands
 * before the state does, or the calendar failed. The caller then leaves the habitat out and asks again at its next wake, so no
 * time is stepped twice and none is skipped. What it exported on the way is its own lifetime book, delivered to nobody.
 */
export function joinHabitat(
  joining: Joining,
  hubAsOf: number | null,
  run?: RunCalendar,
  options: AdvanceLifeOptions = {},
): { habitat: Habitat; exports: Record<string, number> } | null {
  const { stateAsOf, ...habitat } = structuredClone(joining);
  if (stateAsOf === undefined) return { habitat, exports: {} };
  if (hubAsOf === null || !number(stateAsOf) || stateAsOf > hubAsOf) return null;
  let solo: LifeHub = { v: 1, asOf: stateAsOf, attemptedAt: stateAsOf, habitats: [habitat], exports: {}, failure: null };
  for (let turn = 0; turn < 8 && solo.asOf! < hubAsOf; turn++) {   // a call accounts at most 400 days
    solo = advanceLife(solo, hubAsOf, run, options);
    if (solo.failure !== null) return null;
  }
  if (solo.asOf !== hubAsOf) return null;
  return { habitat: solo.habitats[0]!, exports: solo.exports[habitat.id] ?? {} };
}
