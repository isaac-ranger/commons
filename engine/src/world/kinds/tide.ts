/**
 * The lake's tide and what the water did while nobody looked, seated in the world. Its sums, its rule for looking and its
 * words are interaction/lake-tide.ts; this keeps the row, hears who comes and goes, and asks the yard for the air.
 *
 * - The watch is one row, id "lake-tide", in the dory's walk, because the boat is the only way to the lake there is yet. The lake is seen from
 *   the reach and from the lake and from nowhere else: a look from the jetty is not a look at the lake. A second row sits at the reach only
 *   to feel who steps there, as the lamp path's do: an arrival is told to what stands at that place.
 * - Coming there awake ends the quiet whether or not you ask what's there: somebody may row out and stay awake
 *   twelve minutes without a look. The last one going begins it again.
 * - A look by anybody who is there in the world is a look, by whichever door: a seat, or the resident window. Only a look that reads and
 *   writes nothing (the page beside a seat, describeFor write:false) is told without using the telling up.
 * - After any coming, going or look it wakes two minutes on. While somebody awake is still out there it keeps waking; when they have gone,
 *   or gone to sleep over the oars, the quiet begins, the names of who heard the last telling are dropped, and it stops waking.
 * - No verbs. Nothing here changes the lake's level (waters.ts), its kernel (lake.ts), or any ground.
 */
import { MIN, SEEN_FROM, alone, came, fittingWatch, forget, fresh, look, wordsOf, type Air, type LakeWatch } from "../../../../interaction/lake-tide.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import { STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";
import type { Ctx, Kind } from "../core.ts";

export const ID = "lake-tide";
const ROOM = "dory", AT = (place: string) => `${ID}-at-${place}`;
export const WATCH_MS = 2 * MIN;
const STILL_MPH = 8;                                      // more wind than this and the water holds no ring
const WET = /rainy|pouring|hail|snowy/;                   // and rain makes its own

function air(ctx: Ctx): Air {
  const r = ctx.entity("yard")?.data?.reading as YardReading | undefined;
  const read = !!r && ctx.now - Date.parse(r.observed_at) <= STALE_MIN * 60_000 && Number.isFinite(r.wind_mph);
  return { phase: sunOverYard(ctx.now).phase, still: read ? r!.wind_mph <= STILL_MPH && !WET.test(r!.condition) : null };
}
const row = (s: LakeWatch, check_at: number | null) => ({ ...s, check_at }) as unknown as Record<string, unknown>;
/** Whether anybody awake is where the lake can be seen from. */
const company = (ctx: Ctx) => ctx.here(ROOM).some((who) => SEEN_FROM.includes(ctx.entity(who)?.place ?? ""));

const tide: Kind = {
  kind: "lake-tide",
  seeds: () => [{ id: ID, room: ROOM, place: "lake", data: {} }, ...SEEN_FROM.filter((p) => p !== "lake").map((p) => ({ id: AT(p), room: ROOM, place: p, data: {} }))],
  nextWake(e, now) {
    const at = e.id === ID ? e.data.check_at : null;
    return typeof at === "number" && Number.isFinite(at) ? Math.max(at, now + 1) : null;
  },
  /** Somebody stepped to, or away from, the reach or the lake. */
  onEvent(e, ev, ctx) {
    const w = ((ev as { world?: unknown })?.world ?? ev) as { kind?: string; who?: string } | null;
    if (!w?.who || (w.kind !== "arrived" && w.kind !== "left") || !SEEN_FROM.includes(e.place ?? "")) return;
    const s = fittingWatch(ctx.entity(ID).data) ?? fresh();
    if (company(ctx)) came(s, ctx.now); else if (s.quiet_to !== null) alone(s, ctx.now);
    forget(s, ctx.now);
    ctx.update(ID, row(s, ctx.now + WATCH_MS));
  },
  onWake(e, ctx) {
    if (e.id !== ID) return;
    const s = fittingWatch(e.data) ?? fresh(), there = company(ctx);
    if (there) came(s, ctx.now); else if (s.quiet_to !== null) alone(s, ctx.now);
    forget(s, ctx.now);
    ctx.set(row(s, there ? ctx.now + WATCH_MS : null));
  },
  describe(e, viewer, ctx) {
    if (e.id !== ID || viewer.room !== ROOM || !SEEN_FROM.includes(viewer.place)) return undefined;
    const s = fittingWatch(e.data) ?? fresh();
    const found = look(s, viewer.who, ctx.now);
    ctx.set(row(s, ctx.now + WATCH_MS));
    return found ? wordsOf(found, viewer.place, ctx.now, air(ctx)) : undefined;
  },
};

export default tide;
