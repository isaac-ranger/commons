/**
 * Entrance Transition (112). A place can answer a particular step, once, in the
 * walker's own reply. Both ends opt in through the walk files. No house ids,
 * weather reads, sounds from the other room, or new writes to the world.
 */
import type { Arrival } from "./arrival.ts";
import type { LoadedWalks } from "./walks.ts";

type Step = Pick<Arrival, "at" | "came_from" | "moved" | "verified" | "made_at" | "season" | "told">;
type Rooms = LoadedWalks["rooms"];
export type Footing = { rev: number; palm?: number; sole?: number; left?: number };

function line(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const s = value.trim();
  return s && s.length <= 160 && !/[\r\n]/.test(s) ? s : undefined;
}

/** Only the door that walked the last step can carry anything on. Even away
 * and back between two looks changes the body's revision. Never renew a trace. */
function traces(last: Footing | undefined, rev: number, now: number): Footing {
  const kept: Footing = { rev };
  if (last?.rev === rev) {
    for (const [k, age] of [["palm", 45000], ["sole", 60000], ["left", 30000]] as const) {
      const t = last[k];
      if (typeof t === "number" && t > 0 && t <= now && now - t < age) kept[k] = t;
    }
  }
  return kept;
}

/** Called only for an offered local act after the world confirms the walker is still there. */
export function caughtDrop(rev: number, now: number, last?: Footing): Footing | undefined {
  if (!Number.isSafeInteger(rev) || !Number.isFinite(now)) return;
  return { ...traces(last, rev, now), palm: now };
}

export function footfall(rooms: Rooms, before: Step, a: Step, last?: Footing): { next?: Footing; words?: string } {
  const now = a.made_at, rev = a.told?.view?.rev;
  if (!now || !Number.isFinite(now) || !before.verified || !a.verified || a.moved !== "stepped" ||
      a.came_from?.room !== before.at.room || a.came_from.place !== before.at.place ||
      rev === undefined || !Number.isSafeInteger(rev) || rev <= 0 || before.told?.view?.rev !== rev - 1) return {};
  const source = rooms.get(before.at.room)?.places?.[before.at.place]?.footfall;
  const dest = rooms.get(a.at.room)?.places?.[a.at.place]?.footfall;
  const mark = line(source?.mark);
  if (!mark || !line(dest?.mark) || !dest.from || !Object.hasOwn(dest.from, mark)) return {};
  const rule = dest.from[mark];
  if (!rule || typeof rule !== "object") return {};

  const trace = traces(last, rev - 1, now);
  // A drop stays inside its room. The sole may sound on the far side of a door.
  const inside = before.at.room === a.at.room;
  if (!inside || a.season !== "winter") delete trace.palm;
  if (rule.entering === true && trace.left) return {};
  const words = (trace.palm ? line(rule.with_drop) : undefined)
    ?? (trace.sole ? line(rule.with_wet_sole) : undefined) ?? line(rule.says);
  if (rule.leaving === true) return { words, next: { rev, left: now } };
  if (rule.wets_sole === true) return { words, next: { rev, sole: now } };
  if (inside && rule.carry === true && (trace.palm || trace.sole)) {
    return { words, next: { rev, palm: trace.palm, sole: trace.sole } };
  }
  return { words };
}
