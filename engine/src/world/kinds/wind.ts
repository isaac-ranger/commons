/**
 * The wind, as a feed (world server): the airport's latest report, the same reading and the same rule as
 * tools/wind.ts. The boat reads the entity "wind", and a reading over two hours old is unread to her.
 * A chosen window onto the person's world, not what the world is made of. It asks one public address and sends nothing of the
 * house. Off unless COMMONS_WORLD_WIND=live, which belongs in the live unit and its ask: api.weather.gov.
 */
import { agedWind } from "../../../../interaction/boat-laws.ts";
import { houseFeeds } from "../../../../tools/island.ts";
import { windOf } from "../../../../tools/wind.ts";
import type { Kind } from "../core.ts";
import { airportReport } from "./airport.ts";
import { feed } from "./feed.ts";

/** The report changes about hourly: twice an hour is enough to catch it, and small enough never to matter to anyone's server. */
export const EVERY_MS = 30 * 60_000;
export const RETRY_MS = 5 * 60_000;
const DEADLINE_MS = 25_000;

/** The airport's report, shared with the fog (airport.ts: one request for both). */
const latestReport = () => airportReport();

/** What a page knows of the wind before there's a reading, or with none it can trust. */
const UNREAD = { from_deg: null, speed_kn: null, gust_kn: null, known: false, observed_at: null };

export function windKind(o: { get(): unknown; seed(): boolean; deadlineMs?: number }): Kind {
  return {
    ...feed({ kind: "wind", source: () => houseFeeds().weather.station ?? "", get: o.get, shape: (raw, now) => windOf(raw, now), told: o.seed, everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? DEADLINE_MS }),
    // The person's page leans its smoke and trees with it, wherever it stands. Only a page: the wind has no
    // describe, so a walker's look and things are as they were. Aged as the boat ages it (agedWind), so a reading the airport stopped
    // renewing goes unknown here at the same minute it does to her, and keeps its last numbers for whoever wants to see them.
    beyondItsRoom: true,
    share: (e, viewer, ctx) => {
      if (!viewer.page) return undefined;
      const r = e.data.reading;
      if (!r) return { state: { wind: { ...UNREAD } }, acts: [] };
      const w = agedWind(r, ctx.now);
      return { state: { wind: { from_deg: w.from_deg, speed_kn: w.speed_kn, gust_kn: w.gust_kn, known: w.known, observed_at: w.observed_at } }, acts: [] };
    },
  };
}

export default windKind({ get: latestReport, seed: () => process.env.COMMONS_WORLD_WIND === "live" });
