/**
 * The walk up the river's two gauges, from the engine: each said at its own stop in the walk's own words
 * (tools/island.ts upriverLines), with the reading's age worked out as you look. This kind fetches nothing:
 * the river kind asks for all configured sites in its one request to USGS (river.ts) and keeps each gauge's
 * last value, or null when it said nothing. A gauge too old or absent says "nothing recent", never a number
 * drawn from nothing.
 * The human behind this repository: "make it so you get a note if they don't update" — island.ts --write still asks
 * configured gauges and prints a NOTE line when one goes old.
 */
import { flowOf, upriverLines, WALK_GAUGES, walkGauges } from "../../../../tools/island.ts";
import type { Kind } from "../core.ts";
import { ageWords } from "./feed.ts";

/** One gauge's kept reading back into the USGS shape flowOf reads, so the staleness rule is island.ts's, not a copy. */
const asReply = (site: string, r: { cfs: number; observed_at: string } | null | undefined) =>
  r ? { value: { timeSeries: [{ sourceInfo: { siteCode: [{ value: site }] }, values: [{ value: [{ value: String(r.cfs), dateTime: r.observed_at }] }] }] } } : null;

export const upriverGauges: Kind = {
  kind: "upriver-gauges",
  seeds: () => [{ id: "upriver-gauges", room: "upriver", place: WALK_GAUGES[0]!.place, data: {} }],
  describe(_e, viewer, ctx) {
    if (viewer.room !== "upriver") return undefined;
    const g = walkGauges().find((w) => w.place === viewer.place);
    if (!g) return undefined;
    const kept = (ctx.entity("river-gauge")?.data?.reading as any)?.walk?.[g.site];
    const f = flowOf(asReply(g.site, kept), g, ctx.now);
    // A reading from well ahead of now is a broken report, not a fresh one.
    const flow = f.age_min !== null && f.age_min < -5 ? { ...f, known: false } : f;
    const [line] = upriverLines([flow]);
    return flow.known ? `${line!.words} (${line!.source}, ${ageWords(Math.max(0, flow.age_min!))})` : line!.words;
  },
};

export default upriverGauges;
