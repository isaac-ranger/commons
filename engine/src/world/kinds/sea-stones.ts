/**
 * The crossing with no chart: stones on the sea floor. From "The crossing": "Each boat drops one stone where it was surest of the way;
 * visible only in the reflection, a line of cairns on the sea floor. Each crossing easier; nobody told who set which."
 *
 * - One stone a crossing, for the whole boat, not one each: the crew decides together where they were surest. So nothing here ever needs
 *   a name, not even for a moment: a crossing is known by when her leg began, and that's all that's kept of it.
 * - Only on the open sea: the four sailed legs, which are two stretches of water each crossed both ways. A stone is kept by the stretch
 *   and how far along it from the land side, in tenths, so stones dropped near each other stack.
 * - Seen only in the reflection: when the wind kind's reading says still (under STILL_KN) and it's day. A breeze breaks the surface, and
 *   night has no sky to hold. Unread wind says nothing at all about them ("never call it calm when they don't know").
 * - Each crossing easier, in words only: under fog, still water shows the line running on ahead.
 * - Kept: nothing removes a stone. Her log never hears of one ("the boat's log mustn't keep the name either").
 */
import { SEA_CHART as chart } from "../../../../interaction/base-house-built-in.ts";
import { agedWind, boatLaws, type Chart, type State } from "../../../../interaction/boat-laws.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import { fogOf } from "../../../../tools/island.ts";
import type { Ctx, Kind } from "../core.ts";

const CHART = chart as unknown as Chart;
const BOAT = "verdemere";
const ID = "sea-stones";
/** Under this the surface is still enough to see down through: Beaufort Force 1, "ripples without crests", runs to 3 kn, and Force 2's
 *  wavelets begin at 4, so under 4 is the last water you can see down through. */
export const STILL_KN = 4;
/** Each open leg, the stretch of water it crosses, and whether it runs from the far side back toward land. */
export const WATERS: Record<string, { water: string; back: boolean }> = {
  "out-to-sea": { water: "out-to-sea", back: false },
  "home-to-the-bar": { water: "out-to-sea", back: true },
  "into-the-cove": { water: "into-the-cove", back: false },
  "out-of-the-cove": { water: "into-the-cove", back: true },
};
type Stacks = Record<string, Record<string, number>>; // water -> tenth from the land side -> stones

const lawsFor = (ctx: Ctx) => boatLaws({ chart: CHART, now: () => ctx.now, wind: () => null, fog: () => fogOf(null, ctx.now) });
const boat = (ctx: Ctx) => ctx.entity(BOAT) as unknown as { data: State } | null;
const stacksOf = (ctx: Ctx): Stacks => (ctx.entity(ID)?.data?.stacks as Stacks) ?? {};
/** How far along the leg she is, 0..1, from her progress (the crew's strokes or the clock, the laws' own rule). */
const along = (s: State, ctx: Ctx) => lawsFor(ctx).progress({ ...s, people: {} }).fraction;
const tenth = (f: number) => (Math.round(Math.min(1, Math.max(0, f)) * 10) / 10).toFixed(1);

function stillness(ctx: Ctx): "still" | "broken" | "dark" | null {
  const r = ctx.entity("wind")?.data?.reading;
  const w = r ? agedWind(r, ctx.now) : null;
  if (!w || !w.known || w.speed_kn === null) return null; // unread: say nothing
  if (sunOverYard(ctx.now).elevation_deg <= 0) return "dark";
  return w.speed_kn < STILL_KN ? "still" : "broken";
}

function fogDown(ctx: Ctx): boolean {
  const f = ctx.entity("fog")?.data?.reading;
  const fog = f ? fogOf({ properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } }, ctx.now) : null;
  return !!fog?.known && fog.lamp_seen === false;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const seaStones: Kind = {
  kind: "sea-stones",
  seeds: () => [{ id: ID, room: "island", place: "shingle", data: { stacks: {}, last_crossing: null } }], // in her room, so a look there asks it (describe is asked only of the viewer's room)
  verbs: {
    "sea.drop-stone": {
      seen: "none",
      why: "one stone a crossing, for the whole boat: a second is refused, and nobody is ever told who dropped one",
      run(actor, _args, ctx) {
        if (actor.carried_by !== BOAT) return { ok: false, why: "the stones are aboard the Verdemere" };
        const s = boat(ctx)?.data;
        const leg = s?.leg;
        const w = leg ? WATERS[leg.edge] : undefined;
        if (!s || !leg || !w) return { ok: false, why: "a stone goes down only out on the open sea, under way" };
        if (leg.back) return { ok: false, why: "she's turning back: a stone is for the way on" };
        const f = along(s, ctx);
        if (f >= 1) return { ok: false, why: "she's come in: drop it on the way, where you were surest" };
        const me = ctx.entity(ID)!;
        if (me.data?.last_crossing === leg.started_ms) return { ok: false, why: "this crossing's stone is already down" };
        const at = tenth(w.back ? 1 - f : f);
        const stacks = stacksOf(ctx);
        const water = { ...(stacks[w.water] ?? {}) };
        water[at] = (water[at] ?? 0) + 1;
        ctx.update(ID, { stacks: { ...stacks, [w.water]: water }, last_crossing: leg.started_ms });
        return { ok: true, said: "A stone goes over the side and down through the water, and settles on the sand below." };
      },
    },
  },
  // No describe: the stones are said in one voice, by sea-way's "over the side", which calls stonesSaid ("one look, not a
  // second voice beside it").
};

/** What the stones say to someone looking down from `place` (a leg, under way): the words, or undefined when there's nothing to say
 *  (not an open leg, or the wind unread). Exported for sea-way's "over the side". */
export function stonesSaid(place: string, ctx: Ctx): string | undefined {
  const w = WATERS[place];
  if (!w) return undefined;
  const how = stillness(ctx);
  if (how === null) return undefined;
  if (how === "dark") return "It's too dark to see down into the water.";
  if (how === "broken") return "The wind has the surface broken; you can't see down into the water.";
  const s = boat(ctx)?.data;
  const metres = CHART.edges[place]?.metres ?? 0;
  const here = s?.leg?.edge === place && !s.leg.back ? along(s, ctx) : null;
  const local = Object.entries(stacksOf(ctx)[w.water] ?? {}).map(([t, n]) => ({ at: w.back ? 1 - Number(t) : Number(t), n }));
  // Seen in the reflection, never through clear water to the bottom: the middle of the crossing is its deepest (a walk caught
  // "you can see the sand" under "the deepest of the crossing": "visible only in the reflection").
  if (!local.length) return "The water is still enough to hold the sky, and nothing shows in it along this way yet.";
  const stones = local.reduce((a, b) => a + b.n, 0);
  const ahead = here === null ? [] : local.filter((x) => x.at > here + 1e-9).sort((a, b) => a.at - b.at);
  const line = `The water is still enough to hold the sky, and in the reflection, down on the sea floor, ${plural(local.length, "stack of stones stands", "stacks of stones stand")} along this way, ${plural(stones, "stone", "stones")} in all.`;
  if (here === null) return line; // turning back, or not her leg: where she is along it is unknown, so nothing about ahead
  if (!ahead.length) return `${line} None lie ahead of her now.`;
  const near = Math.round(((ahead[0]!.at - here!) * metres) / 10) * 10;
  const next = `The nearest ahead is about ${near} m on.`;
  return fogDown(ctx) ? `${line} The fog is down, but under her the line runs on ahead, and you can steer by it. ${next}` : `${line} ${next}`;
}

export default seaStones;
