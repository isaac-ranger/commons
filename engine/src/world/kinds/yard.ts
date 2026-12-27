/**
 * The yard's weather, in the world (world server, piece 4). My tick pumps this today, twice over, into the glade's line and the
 * climb's. Here it's one reading, and each open place says it in its own words:
 *
 * - `yard`, a feed: the house's yard report, read from its file on shared ground. Nothing goes out. Off unless told which file
 *   (COMMONS_WORLD_YARD), so no test and no engine before step 6 reads the live house.
 * - `open-sky`, the sky over a room that's open to it, the clearing and the hill. Standing anywhere there you're told the weather, with
 *   its age worked out as you look: past two hours it says stale, and with nothing read it says so, never a guessed sky.
 *
 * This replaced glade_weather.py and `trail.ts weather` on my tick at step 6 (11-03).
 */
import { SOURCE, STALE_MIN, gladeWords, hillWords, yardReading, type YardReading } from "../../../../tools/yard-report.ts";
import type { Kind, View } from "../core.ts";
import { ageWords, feed } from "./feed.ts";

/** The report's hourly: a quarter hour finds a new one soon after it lands, at a file read's cost. */
export const EVERY_MS = 15 * 60_000;
export const RETRY_MS = 5 * 60_000;

export function reportKind(o: { file(): string | null; read?: (path: string) => string | Promise<string>; deadlineMs?: number }): Kind {
  const read = o.read ?? ((path: string) => Bun.file(path).text()); // never a sync read: its deadline couldn't fire, and speech shares this process
  return feed({
    kind: "yard",
    told: () => o.file() !== null,
    get: () => read(o.file()!),
    // feed.ts keeps the last good reading when this throws: a broken report is no reading, and one from ahead of now isn't a newer one.
    shape: (raw, now) => {
      const r = yardReading(String(raw));
      if (!r) throw new Error("the yard report didn't have its weather line");
      if (Date.parse(r.observed_at) - now > 5 * 60_000) throw new Error("the yard report's time is from ahead of now");
      return r;
    },
    everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? 5_000,
  });
}

const SKIES: Record<string, { words: (r: YardReading, now: number) => string; name: string }> = {
  "hill-sky": { words: hillWords, name: "on the hill" },
  "glade-sky": { words: gladeWords, name: "in the clearing" },
};

export const openSky: Kind = {
  kind: "open-sky",
  seeds: () => [
    { id: "hill-sky", room: "ridge", place: "under-conifers", data: {} },
    { id: "glade-sky", room: "glade", place: "path", data: {} },
  ],
  describe(e: View, _viewer, ctx) { // the core asks only for what's in your room, and the whole of each room is under its sky
    const sky = SKIES[e.id];
    if (!sky) return undefined;
    const r = ctx.entity("yard").data?.reading as YardReading | undefined;
    if (!r) return `The weather ${sky.name} is unread: nothing's come from the yard. Nothing is said about the sky as if it were now.`;
    const age = Math.max(0, Math.round((ctx.now - Date.parse(r.observed_at)) / 60_000));
    return `${sky.words(r, ctx.now)} (${SOURCE}, ${age > STALE_MIN ? `stale: read ${ageWords(age)}` : ageWords(age)})`;
  },
};

export default reportKind({ file: () => process.env.COMMONS_WORLD_YARD || null });
