import { callLife, type LifeCallResult } from "./life-call.ts";

type Row = Record<string, any>;
export type LifeDescription = { kinds: Record<string, Row>; [key: string]: unknown };
export type LifeState = { v: 1; days: number; kinds: Record<string, Row> };
export type HabitatRequest = {
  id: string; desc: LifeDescription; state: LifeState | null; days: number;
  inputs?: Record<string, number>; room?: number; light?: number; period?: string;
};
export type CalendarRequest = { v: 1; habitats: HabitatRequest[] };
export type HabitatResponse = {
  id: string; state: LifeState; outputs: Record<string, number>;
  log: [number, string, string][];
};
export type CalendarResponse = { v: 1; habitats: HabitatResponse[] };
export const LIFE_PROTOCOL = 1;
export const LIFE_MAX_DAYS = 400;

const object = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const nonnegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const named = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const sameNames = (a: Row, b: Row) => Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(k => Object.hasOwn(b, k));
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(b));

function stateFor(value: unknown, desc: LifeDescription): value is LifeState {
  if (!object(value) || value.v !== 1 || !nonnegative(value.days) || !object(value.kinds)
      || !sameNames(value.kinds, desc.kinds)) return false;
  for (const [name, k] of Object.entries(desc.kinds)) {
    const s = value.kinds[name];
    if (!object(s)) return false;
    if (k.is === "store") {
      if (!nonnegative(s.amount) || !nonnegative(s.unripe)) return false;
    } else if (k.is === "band") {
      if (!nonnegative(s.n) || !nonnegative(s.fed) || s.fed > 1 || typeof s.gone !== "boolean") return false;
      if (s.gone && s.n !== 0) return false;
    } else if (k.is === "individual") {
      if (typeof s.alive !== "boolean" || !nonnegative(s.hunger) || !nonnegative(s.unfed_days)
          || !Number.isSafeInteger(s.meals) || s.meals < 0) return false;
    } else return false;
  }
  return true;
}

export function isCalendarRequest(value: unknown): value is CalendarRequest {
  if (!object(value) || value.v !== 1 || !Array.isArray(value.habitats)) return false;
  const ids = new Set<string>();
  for (const h of value.habitats) {
    if (!object(h) || !named(h.id) || ids.has(h.id) || !object(h.desc) || !object(h.desc.kinds)
        || !nonnegative(h.days) || h.days > LIFE_MAX_DAYS) return false;
    ids.add(h.id);
    for (const [name, k] of Object.entries(h.desc.kinds)) {
      if (!named(name) || !object(k) || !["store", "band", "individual"].includes(k.is)) return false;
    }
    if (h.state !== null && !stateFor(h.state, h.desc as LifeDescription)) return false;
    if (h.room !== undefined && !nonnegative(h.room)) return false;
    if (h.light !== undefined && !nonnegative(h.light)) return false;
    if (h.period !== undefined && !named(h.period)) return false;
    if (h.inputs !== undefined && (!object(h.inputs)
        || !Object.entries(h.inputs).every(([key, amount]) => named(key) && nonnegative(amount)))) return false;
  }
  return true;
}

export function declaredEdges(desc: LifeDescription): Set<string> {
  const edges = new Set<string>();
  for (const kind of Object.values(desc.kinds)) {
    for (const to of [kind.loses_to, ...(Array.isArray(kind.gives) ? kind.gives.map((g: any) => g?.to) : [])])
      if (typeof to === "string" && to.startsWith("edge:") && to.length > 5) edges.add(to.slice(5));
  }
  return edges;
}

export function calendarValidator(request: CalendarRequest): (value: unknown) => value is CalendarResponse {
  const expected = new Map(request.habitats.map(h => [h.id, h]));
  return (value: unknown): value is CalendarResponse => {
    if (!object(value) || value.v !== 1 || !Array.isArray(value.habitats)
        || value.habitats.length !== expected.size) return false;
    const seen = new Set<string>();
    for (const h of value.habitats) {
      if (!object(h) || !named(h.id) || seen.has(h.id)) return false;
      const wanted = expected.get(h.id);
      if (!wanted || !stateFor(h.state, wanted.desc)
          || !close(h.state.days, (wanted.state?.days ?? 0) + wanted.days)
          || !object(h.outputs) || !Array.isArray(h.log)) return false;
      seen.add(h.id);
      const edges = declaredEdges(wanted.desc);
      if (!Object.entries(h.outputs).every(([key, amount]) => edges.has(key) && nonnegative(amount))) return false;
      if (!h.log.every((entry: unknown) => Array.isArray(entry) && entry.length === 3
          && nonnegative(entry[0]) && entry[0] <= h.state.days + 0.001
          && typeof entry[1] === "string" && typeof entry[2] === "string")) return false;
    }
    return true;
  };
}

export function callCalendar(request: unknown, options: {
  command: readonly string[]; timeoutMs?: number; maxBytes?: number;
}): LifeCallResult<CalendarResponse> {
  if (!isCalendarRequest(request)) return { ok: false, reason: "input" };
  return callLife(request, { ...options, validate: calendarValidator(request) });
}
