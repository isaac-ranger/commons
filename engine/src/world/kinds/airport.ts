/**
 * The configured weather station's latest report (weather.gov), asked once for everyone who wants it at the same moment. The wind
 * and the fog are two readings of one report, so they're one request: their feeds keep the same clock, come due in the same drain, and
 * the second one is handed the first one's request while it's still on its way. Once it's answered, or has failed, nothing is kept: the
 * next ask goes out fresh. Nothing here reads a clock, so it can't drift from the world's. Public and read-only; nothing of the house
 * goes out. When no weather station is configured in household.feeds.weather, no request goes out.
 */
import { houseFeeds } from "../../../../tools/island.ts";

let asking: Promise<unknown> | null = null;

export function airportReport(ask: typeof fetch = fetch, urlOverride?: string): Promise<unknown> {
  if (asking) return asking;
  const url = urlOverride ?? houseFeeds().weather.url;
  if (!url) return Promise.reject(new Error("no weather station configured"));
  const p = ask(url, { headers: { "User-Agent": "commons3d-world", Accept: "application/geo+json" }, signal: AbortSignal.timeout(20_000) })
    .then((r) => { if (!r.ok) throw new Error(`the airport's report answered ${r.status}`); return r.json(); });
  asking = p;
  const done = () => { if (asking === p) asking = null; };
  p.then(done, done);
  return p;
}
