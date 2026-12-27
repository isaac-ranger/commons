/**
 * The real moon, in the world: said where home's sky can be seen from, by what's in the way there. Her sums and her words
 * are interaction/moon.ts; this asks the yard's one reading whether there's cloud. No feed, no row that changes, no wake: she's the clock's.
 * With the yard unread or stale it says nothing, because she may be behind anything; and the same for a weather word it doesn't know
 * ("exceptional" could be smoke).
 *
 * A keeper who wants her adds their own place to PLACES, in their own words.
 */
import { PLACES, moonWords, type Cover } from "../../../../interaction/moon.ts";
import { STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";
import type { Ctx, Kind } from "../core.ts";
import { fogged } from "./sky.ts";

const CLEAR = /^(sunny|clear-night|windy)$/, GAPS = /^(partlycloudy|windy-variant)$/, COVERED = /^(cloudy|rainy|pouring|lightning|lightning-rainy|snowy|snowy-rainy|hail|fog)$/;
function cover(ctx: Ctx): Cover | null {
  const r = ctx.entity("yard")?.data?.reading as YardReading | undefined;
  if (!r || !(ctx.now - Date.parse(r.observed_at) <= STALE_MIN * 60_000)) return null; // said so that a date that can't be read is no reading
  return CLEAR.test(r.condition) ? "clear" : GAPS.test(r.condition) ? "broken" : COVERED.test(r.condition) ? "cloud" : null;
}

const moon: Kind = {
  kind: "moon",
  seeds: () => Object.entries(PLACES).map(([room, places]) => ({ id: `moon-${room}`, room, place: Object.keys(places)[0]!, data: {} })),
  describe(_e, viewer, ctx) {
    const c = viewer.room === "lighthouse" && fogged(ctx) ? null : cover(ctx); // the point has the airport's fog too, as the world's own lights do (sky.ts)
    return c ? moonWords(viewer.room, viewer.place, c, ctx.now) : undefined;
  },
};

export default moon;
