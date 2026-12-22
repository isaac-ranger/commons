/**
 * The fire and quake watch. The far eye (far-eye.ts) reads the fire and quake lists with the rest of the sky, and `pencil` says
 * them here. A house may have a watch of its own instead: `watch` is that feed, a file of lines COMMONS_WORLD_WATCH names.
 *
 * Only someone standing there hears it: the map's line at the firefinder, the water's at the firefinder and the stool. With nothing read it says
 * so, never that there's no fire. The age is the file's own, so a stopped timer reads stale however often the world looks.
 */
import type { Kind, View } from "../core.ts";
import { watchedFrom } from "./far-eye.ts";
import { ageWords, feed } from "./feed.ts";
import { STALE_MIN as YARD_STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";

export const EVERY_MS = 10 * 60_000; // the room's timer's own pace; a file read costs nothing
export const RETRY_MS = 5 * 60_000;
export const STALE_MIN = 30;
const FAR_EYE_STALE_MIN = 4 * 60; // the hot spots are asked for every three hours
const SOURCE = "the lookout's own watch: the USGS list of earthquakes, and heat seen from orbit";
const FUTURE_MS = 5 * 60_000;

type Line = { words: string; places: string[] };
type Reading = { observed_at: string; lines: Line[]; holds?: Record<string, string> };

export function watchKind(o: { file(): string | null; read?: (path: string) => string | Promise<string>; deadlineMs?: number }): Kind {
  const read = o.read ?? ((path: string) => Bun.file(path).text()); // never a sync read: speech shares this process
  return feed({
    kind: "watch",
    told: () => o.file() !== null,
    get: () => read(o.file()!),
    // feed.ts keeps the last good reading when this throws.
    shape: (raw, now): Reading => {
      const lines = JSON.parse(String(raw)).lines;
      if (!Array.isArray(lines) || !lines.length) throw new Error("the watch's file has no lines");
      for (const l of lines) if (typeof l?.words !== "string" || !Array.isArray(l?.places) || Number.isNaN(Date.parse(l?.observed_at))) throw new Error("the watch has a line it can't say");
      const observed_at = lines[0].observed_at as string;
      if (Date.parse(observed_at) - now > FUTURE_MS) throw new Error("the watch's time is from ahead of now");
      // what the lookout's own things hold (the glass shivering while a new quake near home is news), only for the lookout's records
      const held = JSON.parse(String(raw)).holds;
      const holds = held && typeof held === "object" ? Object.fromEntries(Object.entries(held).filter(([k, v]) => k.startsWith("lookout/") && typeof v === "string")) as Record<string, string> : undefined;
      return { observed_at, lines: lines.map((l: Line) => ({ words: l.words, places: l.places })), ...(holds && Object.keys(holds).length ? { holds } : {}) };
    },
    everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? 5_000,
  });
}

const PLACES = ["firefinder", "stool"];
/** The catwalk's wind in the room's own bands (mph), read from the yard's station as the room's air
 *  reads it, so what the catwalk says and what the room says aloud are one reading. */
const BANDS: [number, string][] = [[1.5, "calm"], [6, "light"], [13, "breeze"], [22, "fresh"], [Infinity, "strong"]];
const RAIN = /^(rainy|pouring|lightning-rainy|snowy-rainy|hail)$/;

export const pencil: Kind = {
  kind: "pencil",
  seeds: () => [{ id: "lookout-watch", room: "lookout", place: "firefinder", data: {} }],
  /** What the lookout holds for its keeper's lines (door words): the wind on the catwalk, rain on the roof, and the glass
   *  of water shivering while the room's own watch says a new quake near home is news.
   *  A reading past its stale line holds nothing, so the catwalk says nothing rather than a wind that has gone. */
  holds(_e: View, _viewer, ctx) {
    const out: Record<string, string> = {};
    const w = ctx.entity("watch")?.data?.reading as Reading | undefined;
    if (w?.holds && (ctx.now - Date.parse(w.observed_at)) / 60_000 <= STALE_MIN) Object.assign(out, w.holds);
    const y = ctx.entity("yard").data?.reading as YardReading | undefined;
    if (!y || !((ctx.now - Date.parse(y.observed_at)) / 60_000 <= YARD_STALE_MIN)) return out;
    if (Number.isFinite(y.wind_mph)) out["lookout/catwalk"] = BANDS.find(([top]) => y.wind_mph < top)![1];
    // Only the report's heavy words get the loud roof (drizzle read as a downpour, 0.047 in that hour).
    if (RAIN.test(y.condition)) out["lookout/roof"] = /^(pouring|hail)$/.test(y.condition) ? "pouring" : "raining";
    return out;
  },
  describe(_e: View, viewer, ctx) {
    if (!PLACES.includes(viewer.place)) return undefined;
    // The far eye's own lines, each with its own age: the two lists are asked at different times.
    const seen = watchedFrom(ctx);
    if (seen.length) {
      const said = seen.filter((l) => l.places.includes(viewer.place)).map((l) => {
        const min = Math.max(0, Math.round((ctx.now - Date.parse(l.observed_at)) / 60_000));
        return `${l.words} (${min > FAR_EYE_STALE_MIN ? "stale: " : ""}read ${ageWords(min)})`;
      });
      return said.length ? `${said.join(" ")} (${SOURCE})` : undefined;
    }
    const r = ctx.entity("watch")?.data?.reading as Reading | undefined;
    if (!r) return "The watch is unread: nothing's come from the earthquake or fire lists. Nothing is marked on the map as if it were known.";
    const here = r.lines.filter((l) => l.places.includes(viewer.place)).map((l) => l.words);
    if (!here.length) return undefined;
    const age = Math.max(0, Math.round((ctx.now - Date.parse(r.observed_at)) / 60_000));
    return `${here.join(" ")} (${SOURCE}, ${age > STALE_MIN ? `stale: read ${ageWords(age)}` : ageWords(age)})`;
  },
};

export default watchKind({ file: () => process.env.COMMONS_WORLD_WATCH || null });
