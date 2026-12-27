/**
 * The world's own sky (world server). The human behind this repository: "Do not be entirely limited to my world. Anything you can create can be
 * in there. If you want purple swirling skies, so be it. If you want 2 stars and 3 moons, fine. The commonsv3 is not on earth, it is
 * somewhere else"; "The house remains stable. Anything outside? Well anything goes"; "In my mind, the further away from
 * the house, the more interesting it can get, not tethered to the standard." Those are ideas, not law.
 *
 * In the house and the garden the sky is home's: the yard's weather, and the far eye's window at the telescope. Go out and there's more of it.
 * - From the top of the hill and the lighthouse, at night: one small steady light over the sea, and it isn't a star.
 * - At sea, past the bar: a second, paler. Now and then the two stand almost together.
 * - On the island: a third thing, and it isn't a light.
 * - Over the hill, on the far side's open ground: the two lights, as at sea; and at the end of the paper, the third.
 * Cloud over the hill and fog at sea hide it, each by the rule the place's own words go by; the lighthouse's point has both.
 *
 * It's the clock's and nobody's: no feed, no row of its own, no wake. A body's height and bearing are worked out from the time, on periods
 * that aren't a day's, so nothing here says what it does; someone with a firefinder and a logbook can find that out by watching. I wrote the
 * numbers. The rest is for whoever goes up there at night. It's words first: Godot doesn't draw it.
 */
import { sunOverYard } from "../../../../interaction/sun.ts";
import { bandOf, fogOf } from "../../../../tools/island.ts";
import { compass } from "../../../../tools/wind.ts";
import { STALE_MIN as YARD_STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";
import type { Ctx, Kind } from "../core.ts";

/** The epoch: the first night the house stood with walls. As good a first night as any. */
const EPOCH = Date.UTC(2026, 9, 19, 4, 23);
const HOUR = 3_600_000;

const BODIES = [
  { id: "low-light", periodH: 23.19, turn: 0.11, alt: [6, 14], az: [175, 50] },
  { id: "pale-light", periodH: 27.7, turn: 0.53, alt: [12, 18], az: [200, 70] },
  { id: "no-stars", periodH: 61.3, turn: 0.29, alt: [30, 25], az: [140, 100] },
] as const;

/** Where each is at a time: height in degrees (at or under 0 is down) and bearing. */
export function skyAt(ms: number): { id: string; alt: number; az: number }[] {
  return BODIES.map((b) => {
    const t = 2 * Math.PI * ((ms - EPOCH) / (b.periodH * HOUR) + b.turn);
    return { id: b.id, alt: b.alt[0] + b.alt[1] * Math.sin(t), az: (b.az[0] + b.az[1] * Math.cos(t) + 360) % 360 };
  });
}

const up = (b: { alt: number; az: number }) => `${Math.round(b.alt)}° up in the ${compass(b.az)}`;
const LINES: Record<string, (b: { alt: number; az: number }) => string> = {
  "low-light": (b) => `A small steady light stands ${up(b)}, and it isn't a star.`,
  "pale-light": (b) => `A second light, paler, ${up(b)}.`,
  "no-stars": (b) => `${up(b)[0]!.toUpperCase()}${up(b).slice(1)}, there's a place about a hand wide where there are no stars.`,
};

/** How much can be seen from where: 1 from the hill's top and the point, 2 at sea past the bar, 3 ashore on the island. */
const HILL = ["saddle", "false-top", "catwalk"]; // where the walk has the sea in view; the sea first shows at the saddle, and the shoulder keeps home's sky
const POINT = ["foot", "gallery"];
const SEA = ["through-the-cut", "in-through-the-cut", "river-bar", "out-to-sea", "home-to-the-bar", "fog-edge", "into-the-cove", "out-of-the-cove"]; // salt sea past the sea gate; alongside at the cove she's at the shingle
const ISLAND = ["shingle", "tideline", "headland", "fog-path"];
const FAR_OPEN = ["flat", "white-lake", "far-catwalk"]; // the far side, where nothing's overhead
const reach = (room: string, place: string) => (room === "ridge" && HILL.includes(place)) || (room === "lighthouse" && POINT.includes(place)) ? 1
  : (room === "island" && SEA.includes(place)) || (room === "farside" && FAR_OPEN.includes(place)) ? 2
  : (room === "island" && ISLAND.includes(place)) || (room === "farside" && place === "paper") ? 3 : 0;

/** The yard's weather reaches the hill and the point, as the hill's own line says it does. A report past its stale line is unread, and unread
 *  changes nothing, so a dead feed can't freeze the sky. Partly cloudy has gaps. */
const CLOUD = /^(cloudy|rainy|pouring|lightning|lightning-rainy|snowy|snowy-rainy|hail|fog)$/;
export const clouded = (ctx: Ctx) => {
  const r = ctx.entity("yard").data?.reading as YardReading | undefined;
  return !!r && (ctx.now - Date.parse(r.observed_at)) / 60_000 <= YARD_STALE_MIN && CLOUD.test(r.condition);
};
/** The airport's visibility hides it from the point and past the bar: what the boat, the island's words and the gallery's beam all go by, read by
 *  the boat's own rule. Haze leaves it, and an unread fog changes nothing. */
export const fogged = (ctx: Ctx) => {
  const f = ctx.entity("fog").data?.reading;
  const band = f ? bandOf(fogOf({ properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } }, ctx.now)) : null;
  return band === "thick" || band === "fog";
};

export const sky: Kind = {
  kind: "sky",
  seeds: () => [
    { id: "sky-hill", room: "ridge", place: "catwalk", data: {} },
    { id: "sky-point", room: "lighthouse", place: "gallery", data: {} },
    { id: "sky-out", room: "island", place: "headland", data: {} },
    { id: "sky-far", room: "farside", place: "flat", data: {} },
  ],
  describe(_e, viewer, ctx) {
    const far = reach(viewer.room, viewer.place);
    if (!far || sunOverYard(ctx.now).phase !== "night") return undefined;
    // The far side has no weather: the yard's stops at the crest, and the airport's never gets there.
    if ((viewer.room === "ridge" || viewer.room === "lighthouse") && clouded(ctx)) return undefined; // the hill and the point
    if ((viewer.room === "lighthouse" || viewer.room === "island") && fogged(ctx)) return undefined; // the point, the sea and the island
    const bodies = skyAt(ctx.now).slice(0, far).filter((b) => b.alt > 0);
    if (!bodies.length) return undefined;
    const lines = bodies.map((b) => LINES[b.id]!(b));
    const [a, b] = bodies;
    if (a?.id === "low-light" && b?.id === "pale-light" && Math.abs(a.alt - b.alt) < 3 && Math.abs(a.az - b.az) < 3) lines.push("The two of them stand almost touching.");
    return lines.join(" ");
  },
};

export default sky;
