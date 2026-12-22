/**
 * The fog, as a feed: the airport's visibility, from the same report as the wind (airport.ts, one
 * request for both). The boat reads the entity "fog" (vehicle.ts) through island.ts's own fogOf, so ashore and afloat it's one rule,
 * and a reading too old is unread to her by that rule, not by this file. Until now nothing fed it, so she always read the fog as unread.
 *
 * First call (the human behind this repository: "make some executive decisions"): the real fog first, as a window onto their world, because
 * that's what the boat reads today from the tick's fog file. The world's own weather, further from the house (the human behind this repository: "not
 * on earth"), is a choice for later, made on purpose. Off unless COMMONS_WORLD_FOG=live.
 */
import { bandOf, fogOf, houseFeeds } from "../../../../tools/island.ts";
import type { Kind } from "../core.ts";
import { airportReport } from "./airport.ts";
import { feed } from "./feed.ts";

/** The wind's clock, so the two come due together and share one answer. */
export const EVERY_MS = 30 * 60_000;
export const RETRY_MS = 5 * 60_000;
const DEADLINE_MS = 25_000;

export type FogReading = { observed_at?: string | null; visibility_m?: number | null };

/** Map the live fog entity's stored airport visibility into door-words `held.states` via `tools/island.ts` fogOf/bandOf.
 *  Missing, stale (> OBS_STALE_MIN), or future-skewed (> 5 min ahead) readings resolve to "unread" on island records and
 *  are omitted on `lighthouse/island-far` (which has no `unread` or `haze` words, so unknown says nothing). */
export function fogBandStates(reading: FogReading | null | undefined, nowMs: number): Record<string, string> {
  const obs = reading && reading.observed_at && typeof reading.visibility_m === "number"
    ? { properties: { timestamp: reading.observed_at, visibility: { value: reading.visibility_m } } }
    : null;
  const f = fogOf(obs, nowMs);
  const band = f.age_min !== null && f.age_min < -5 ? null : bandOf(f);
  const key = band ?? "unread";
  const states: Record<string, string> = {
    island: key,
    "island/fog": key,
    "island/house-lantern": key,
    "island/tower-light": key,
  };
  if (band === "clear") states["lighthouse/island-far"] = "clear";
  else if (band === "fog" || band === "thick") states["lighthouse/island-far"] = "fog";
  return states;
}

export function fogKind(o: { get(): unknown; told(): boolean; deadlineMs?: number }): Kind {
  return {
    ...fogFeed(o),
    // The person's page draws the fog when the house says there is some, on the condition: "the page should
    // carry observed_at and treat a reading older than about two hours as "not known", drawn plain, never as clear or as the last
    // haze held". So the page is told by fogOf, the boat's and the island's own rule, and a reading it doesn't trust carries no
    // visibility at all. Only a page: the fog has no describe, so a walker's look and things are as they were.
    beyondItsRoom: true,
    holds: (e, _viewer, ctx) => fogBandStates(e.data.reading as FogReading | null | undefined, ctx.now),
    share: (e, viewer, ctx) => {
      if (!viewer.page) return undefined;
      const r = e.data.reading;
      const f = fogOf(r ? { properties: { timestamp: r.observed_at, visibility: { value: r.visibility_m } } } : null, ctx.now);
      return { state: { fog: { visibility_m: f.known ? f.visibility_m : null, known: f.known, observed_at: f.observed_at } }, acts: [] };
    },
  };
}

function fogFeed(o: { get(): unknown; told(): boolean; deadlineMs?: number }): Kind {
  return feed({
    kind: "fog", source: () => houseFeeds().weather.station ?? "", get: o.get, told: o.told, everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? DEADLINE_MS,
    // Only the visibility and the report's own time. An answer with no visibility, or from ahead of now, is no reading: throwing keeps
    // the last good one (feed.ts), which ages out by fogOf's rule rather than being written over with a blank.
    shape: (raw, now) => {
      const p = (raw as any)?.properties ?? {};
      const at = typeof p.timestamp === "string" ? Date.parse(p.timestamp) : NaN;
      const m = p.visibility?.value;
      if (!Number.isFinite(at)) throw new Error("the airport's report had no time in it");
      if (typeof m !== "number" || !Number.isFinite(m) || m < 0) throw new Error("the airport's report had no visibility in it");
      if (at - now > 5 * 60_000) throw new Error("the airport's report is from ahead of now");
      return { observed_at: new Date(at).toISOString(), visibility_m: m };
    },
  });
}

export default fogKind({ get: () => airportReport(), told: () => process.env.COMMONS_WORLD_FOG === "live" });
