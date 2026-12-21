/**
 * A room's live file, world/live/<room>.json, read the one way both views read it: the headset's arrival
 * (place-layers.ts) and the walk (tools/visit.ts).
 *
 * `room-state` is the file's only writer for the rooms it publishes; this never writes, never fetches, and judges age at
 * the moment of reading, because a quiet room sends no event that could expire anything: an active record whose lease
 * has run out (or that names none) reads "unknown", and reading renews nothing. Only the contract's public fields leave
 * here; anything else a record carries stays behind. A missing or broken file, or a broken record, is no lines and no
 * activities, never an invented one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ActivityStatus = "active" | "finished" | "failed" | "unknown";
export type ParticipantState = "engaged" | "invited" | "resting" | "unknown";
export interface Activity {
  id: string;
  generation: number;
  room?: string;
  kind?: string;
  actor?: string;
  participants: Array<{ name: string; state: ParticipantState }>;
  object?: { kind?: string; id: string; label?: string };
  anchor?: string;
  since?: string;
  observed_at?: string;
  lease_until?: string;
  status: ActivityStatus;
  source?: string;
  public_state: { summary: string | null; waiting_on: string | null };
}
/** `invalid` is room-state's count of log lines it couldn't read (activities_invalid), carried so it isn't lost. */
export interface LiveSnapshot { lines: unknown[]; activities: unknown[]; invalid?: number }

const STATUSES = new Set(["active", "finished", "failed", "unknown"]);
const STATES = new Set(["engaged", "invited", "resting", "unknown"]);
const TEXT = ["room", "kind", "actor", "anchor", "since", "observed_at", "lease_until", "source"] as const;

function record(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, max = 400): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
}

/** The file as it is, or nothing; a room name that isn't one reads nothing. */
export function readLiveSnapshot(liveDir: string, room: string): LiveSnapshot {
  if (!liveDir || !/^[a-z][a-z0-9-]{0,63}$/.test(room)) return { lines: [], activities: [] };
  let data: unknown;
  try { data = JSON.parse(readFileSync(join(liveDir, `${room}.json`), "utf8")); } catch { return { lines: [], activities: [] }; }
  return readLiveSnapshotFrom(data);
}

/** The same, from a file's parsed contents. */
export function readLiveSnapshotFrom(data: unknown): LiveSnapshot {
  if (!record(data)) return { lines: [], activities: [] };
  const invalid = Number.isSafeInteger(data.activities_invalid) && data.activities_invalid > 0 ? data.activities_invalid : 0;
  return { lines: Array.isArray(data.lines) ? data.lines : [], activities: Array.isArray(data.activities) ? data.activities : [],
    ...(invalid ? { invalid } : {}) };
}

/**
 * Records that couldn't be read: the log lines room-state counted, and the file's records this reader dropped. Never
 * read as an empty room (a log of one torn start read as nothing happening).
 */
export function activityUnreadable(snapshot: LiveSnapshot): number {
  return (snapshot.invalid ?? 0) + snapshot.activities.filter(a => normalizeActivity(a) === null).length;
}

/** One record, public fields only, its lease judged now; null if it can't be told apart from noise. */
export function normalizeActivity(raw: unknown, now = Date.now()): Activity | null {
  if (!record(raw) || !text(raw.id, 200) || !Number.isSafeInteger(raw.generation) || raw.generation < 1) return null;
  const out: Activity = {
    id: raw.id, generation: raw.generation, participants: [],
    status: STATUSES.has(raw.status) ? raw.status : "unknown",
    public_state: { summary: null, waiting_on: null },
  };
  for (const key of TEXT) if (text(raw[key])) (out as any)[key] = raw[key];
  if (Array.isArray(raw.participants)) {
    out.participants = raw.participants.filter(p => record(p) && text(p.name, 80)).slice(0, 16)
      .map((p: any) => ({ name: p.name, state: STATES.has(p.state) ? p.state : "unknown" }));
  }
  if (record(raw.object) && text(raw.object.id)) {
    out.object = {
      ...(text(raw.object.kind) ? { kind: raw.object.kind } : {}), id: raw.object.id,
      ...(text(raw.object.label) ? { label: raw.object.label } : {}),
    };
  }
  if (record(raw.public_state)) {
    if (text(raw.public_state.summary)) out.public_state.summary = raw.public_state.summary;
    if (text(raw.public_state.waiting_on, 80)) out.public_state.waiting_on = raw.public_state.waiting_on;
  }
  if (out.status === "active") {
    const until = out.lease_until ? Date.parse(out.lease_until) : NaN;
    if (!Number.isFinite(until) || until <= now) out.status = "unknown";
  }
  return out;
}

const SHOWN = 16;
const RANK: Record<ActivityStatus, number> = { active: 0, unknown: 1, finished: 2, failed: 2 };
function ranked(snapshot: LiveSnapshot, now: number): Activity[] {
  const time = (a: Activity) => { const t = a.observed_at ? Date.parse(a.observed_at) : NaN; return Number.isFinite(t) ? t : -Infinity; };
  return snapshot.activities.map(a => normalizeActivity(a, now)).filter((a): a is Activity => a !== null)
    .map((a, i) => ({ a, i })).sort((x, y) => RANK[x.a.status] - RANK[y.a.status] || time(y.a) - time(x.a) || x.i - y.i).map(x => x.a);
}

/**
 * The records worth showing, at most 16: work still going first, then work whose lease ran out (whether it's going is
 * the open question), then what has ended, newest first. History never crowds out work.
 */
export function liveActivities(snapshot: LiveSnapshot, now = Date.now()): Activity[] {
  return ranked(snapshot, now).slice(0, SHOWN);
}

/** How many readable records `liveActivities` leaves out, so the views can say so rather than hide it. */
export function liveActivityOmissions(snapshot: LiveSnapshot, now = Date.now()): number {
  return Math.max(0, ranked(snapshot, now).length - SHOWN);
}

/** The room's activities in words, the left-out ones counted. */
export function activityLines(snapshot: LiveSnapshot, now = Date.now()): string[] {
  const omitted = liveActivityOmissions(snapshot, now);
  const unreadable = activityUnreadable(snapshot);
  return [...liveActivities(snapshot, now).map(a => activityWords(a, now)),
    ...(omitted ? [`(${omitted} older records not shown: the ones that ended longest ago.)`] : []),
    ...(unreadable ? [`(${unreadable} activity record${unreadable > 1 ? "s" : ""} couldn't be read, so the room may be doing more than this says.)`] : [])];
}

function ago(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

/**
 * The room's prose lines that belong at this place and on this layer ("headset" or "walk"), with their source and age;
 * a line older than its feed's stale_min (default 120) says it's stale, and a line with no time is unread, never current.
 * `at` is the place the reader stands at; null means the reader has no place, so only lines that name none apply.
 */
export function liveLineWords(snapshot: LiveSnapshot, at: string | null, layer: string, now = Date.now()): string[] {
  return snapshot.lines.filter(l => record(l) && text(l.words, 700) && text(l.source, 200) &&
      (!Array.isArray(l.places) || (at !== null && l.places.includes(at))) &&
      (l.layers == null || [l.layers].flat().includes(layer))).slice(0, 8).map((l: any) => {
    // Only a string is a time, and only a finite, non-negative stale_min is a feed's own:
    // an object here would throw out of the arrival, and 1e309 parses as Infinity and would keep any age current.
    const t = typeof l.observed_at === "string" ? Date.parse(l.observed_at) : NaN;
    if (isNaN(t)) return `Now (unread): ${l.source} gave no time for this, so it isn't a reading.`;
    const staleMin = typeof l.stale_min === "number" && Number.isFinite(l.stale_min) && l.stale_min >= 0 ? l.stale_min : 120;
    return Math.max(0, Math.round((now - t) / 60000)) > staleMin
      ? `Now (stale): ${l.source} last said this ${ago(now - t)}, too old to count: ${l.words}`
      : `Now: ${l.words} (${l.source}, ${ago(now - t)})`;
  });
}

/** One activity in words: what is being done, to what, where, by whom, and whether it's still going, from the same record. */
export function activityWords(a: Activity, now = Date.now()): string {
  const who = a.actor ?? "someone";
  const what = a.kind ?? "activity";
  const object = a.object ? ` of ${a.object.label ?? a.object.id}` : "";
  const where = a.anchor ? ` at the ${a.anchor.replace(/-/g, " ")}` : "";
  const by = a.source ? ` (${a.source})` : "";
  const since = a.since && Number.isFinite(Date.parse(a.since)) ? `, started ${ago(now - Date.parse(a.since))}` : "";
  const summary = a.public_state.summary ? ` ${a.public_state.summary}.` : "";
  const waiting = a.public_state.waiting_on ? ` Waiting on ${a.public_state.waiting_on}.` : "";
  const others = a.participants.filter(p => p.name !== a.actor && p.state !== "unknown").map(p => `${p.name} ${p.state}`);
  const with_ = others.length ? ` With: ${others.join(", ")}.` : "";
  switch (a.status) {
    // The job and its actor, never a body: the record says who runs it, not who is standing there.
    case "active": return `Now: ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}${object} is running${where}, by ${who}${by}${since}.${summary}${waiting}${with_}`;
    case "finished": return `Done: ${who}'s ${what}${object}${where} finished${by}.${summary}`;
    case "failed": return `Done: ${who}'s ${what}${object}${where} failed${by}.${summary}`;
    default: {
      const lease = a.lease_until && Number.isFinite(Date.parse(a.lease_until)) ? `its lease ran out ${ago(now - Date.parse(a.lease_until))}` : "it named no lease";
      return `Unknown: ${who}'s ${what}${object}${where}${by}: ${lease} with no word since, so whether it's still going is unknown.`;
    }
  }
}
