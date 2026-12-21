/**
 * The door's one line for a room's wall (docs/room-memory.md, ruling 5):
 * lives in the arrival (not door-words, since a piece's title is a visitor's words, not a keeper's chosen phrase).
 * Says how many pieces hang, the newest piece's title and its clock, and what is new since you were last here —
 * never who hung it (who hung a piece is on the closer look, where a piece is signed).
 */
import { homeFormat } from "./house-clock.ts";
import { quoted } from "./arrival.ts";
import type { SharedThing } from "./world-open.ts";

export type WallPieceView = {
  id: number;
  title: string | null;
  words: string;
  by: string;
  at: number;
};

export type WallSeen = {
  hanging: number;
  newestAt: number | null;
  newestTitle: string | null;
};

export type WallDoorLine = {
  line: string;
  /** Same line without the transient "new since you were last here" / "came down" delta tag, for stable diff baselines across re-looks. */
  baseline_line: string;
  hanging: number;
  newest: { title: string | null; at: string; clock: string } | null;
  new_since_last: boolean;
  came_down?: number;
};

const dateParts = homeFormat({
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function partsAtHome(ms: number): { year: string; month: string; day: string; hour: string; minute: string } | null {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const out = { year: "", month: "", day: "", hour: "", minute: "" };
  for (const p of dateParts().formatToParts(d)) {
    if (p.type in out) (out as Record<string, string>)[p.type] = p.value;
  }
  return out;
}

/** On the same day at home, use HH:MM. Otherwise use "Mon D, HH:MM" or "Mon D, YYYY, HH:MM". */
export function formatWallClock(ts: number | string | undefined, nowMs: number): string | null {
  if (ts === undefined || ts === null) return null;
  const ms = typeof ts === "number" ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return null;
  const p = partsAtHome(ms);
  const nowP = partsAtHome(nowMs);
  if (!p) return null;
  const hm = `${p.hour}:${p.minute}`;
  if (nowP && p.year === nowP.year && p.month === nowP.month && p.day === nowP.day) return hm;
  if (nowP && p.year === nowP.year) return `${p.month} ${p.day}, ${hm}`;
  return `${p.month} ${p.day}, ${p.year}, ${hm}`;
}

function parseNewest(raw: unknown): { title: string | null; preview: string | null; at: number } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const at = typeof r.at === "number" ? r.at : typeof r.at === "string" ? Date.parse(r.at) : NaN;
  if (!Number.isFinite(at)) return null;
  const rawTitle = typeof r.title === "string" ? quoted(r.title) : "";
  const rawPreview = typeof r.preview === "string" ? quoted(r.preview) : "";
  return { title: rawTitle || null, preview: rawPreview || null, at };
}

function wallLabelOf(wall: SharedThing | null | undefined): string | null {
  const st = (wall?.state ?? {}) as Record<string, unknown>;
  return typeof st.name === "string" && st.name.trim() ? st.name.trim() : null;
}

/** Snapshot of a room's wall for per-room memory between visits (never stores author or full words). */
export function wallSeenOf(wall: SharedThing | null | undefined): WallSeen | null {
  if (!wall || (wall.kind !== "wall" && wall.id !== "wall")) return null;
  const st = (wall.state ?? {}) as Record<string, unknown>;
  const hanging = typeof st.hanging === "number" && Number.isFinite(st.hanging) ? Math.max(0, Math.floor(st.hanging)) : 0;
  const newest = parseNewest(st.newest);
  return {
    hanging,
    newestAt: newest ? newest.at : null,
    newestTitle: newest ? (newest.title ?? newest.preview) : null,
  };
}

/** Format the one arrival door line for a room's wall, or null when nothing hangs (and nothing just came down). Never reads or names who hung a piece. */
export function wallDoorLine(o: {
  wall: SharedThing | null | undefined;
  lastSeen?: WallSeen | null;
  nowMs: number;
}): WallDoorLine | null {
  const seen = wallSeenOf(o.wall);
  if (!seen) return null;

  const last = o.lastSeen ?? null;
  // Returning visitor when the wall was cleared while away: name the removal once.
  if (seen.hanging <= 0) {
    if (last && last.hanging > 0) {
      const n = last.hanging;
      return {
        line: `On the wall: ${n === 1 ? "1 piece came down" : `${n} pieces came down`} since you were last here (the wall is clear).`,
        baseline_line: "",
        hanging: 0,
        newest: null,
        new_since_last: false,
        came_down: n,
      };
    }
    return null;
  }

  const newestClock = seen.newestAt !== null ? formatWallClock(seen.newestAt, o.nowMs) : null;
  const newestIso = seen.newestAt !== null ? new Date(seen.newestAt).toISOString() : null;

  // Only a newer clock, a piece on a previously blank wall, or a higher hanging count proves new writing;
  // a different surviving title at the same clock can come from taking one of two same-ms pieces down.
  const newSinceLast = Boolean(
    last !== null &&
      (last.newestAt === null
        ? seen.hanging > 0
        : seen.newestAt !== null &&
          (seen.newestAt > last.newestAt || seen.hanging > last.hanging)),
  );

  const customLabel = wallLabelOf(o.wall);
  const placeLead = customLabel ? `At ${customLabel.toLowerCase()}` : "On the wall";
  const lookAtLabel = customLabel ? customLabel.toLowerCase() : "the wall";

  const countText = seen.hanging === 1 ? "1 piece hangs" : `${seen.hanging} pieces hang`;
  const titleText = seen.newestTitle ? `“${seen.newestTitle}”` : "untitled";
  const newestPart =
    seen.hanging === 1
      ? `${titleText}${newestClock ? `, ${newestClock}` : ""}`
      : `newest ${titleText}${newestClock ? `, ${newestClock}` : ""}`;

  const baseline_line = `${placeLead}: ${countText} — ${newestPart}. Look closer at ${lookAtLabel} to read.`;

  // Returning visitor when pieces came down and nothing new arrived: name the removal, never promote a surviving piece as "newest".
  if (!newSinceLast && last !== null && seen.hanging < last.hanging) {
    const cameDown = last.hanging - seen.hanging;
    const stillText = seen.hanging === 1 ? "1 still hangs" : `${seen.hanging} still hang`;
    return {
      line: `${placeLead}: ${cameDown === 1 ? "1 piece came down" : `${cameDown} pieces came down`} since you were last here (${stillText}). Look closer at ${lookAtLabel} to read.`,
      baseline_line,
      hanging: seen.hanging,
      newest: newestIso && newestClock ? { title: seen.newestTitle, at: newestIso, clock: newestClock } : null,
      new_since_last: false,
      came_down: cameDown,
    };
  }

  const newTag = !newSinceLast
    ? ""
    : last && last.hanging === 0 && seen.hanging > 1
      ? ` (${seen.hanging} new since you were last here)`
      : " (new since you were last here)";

  const line = `${placeLead}: ${countText} — ${newestPart}${newTag}. Look closer at ${lookAtLabel} to read.`;

  return {
    line,
    baseline_line,
    hanging: seen.hanging,
    newest: newestIso && newestClock ? { title: seen.newestTitle, at: newestIso, clock: newestClock } : null,
    new_since_last: newSinceLast,
  };
}
