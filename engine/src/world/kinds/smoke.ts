/**
 * The fire on the far side of the hill. The human behind this repository: "the further away from the house, the more interesting it can get, not
 * tethered to the standard." Someone camps out past the hill and is never met. One tower gives a line and two give a place: the firefinder in
 * the cab has one number, the log in the far tower has the other, and the chart that makes them a place is pinned up beside the log. So it's
 * a walk, over the hill and back, and being there is the only way to know anything: the ashes are warm or they aren't.
 *
 * It's the clock's and nobody's, like the sky: no feed, no row data, no wake. Words first; Godot doesn't draw it.
 */
import { homeZone } from "../../../../interaction/house-clock.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import type { Ctx, Kind } from "../core.ts";
import { clouded } from "./sky.ts";

/** The epoch, as the sky counts from. */
const EPOCH = Date.UTC(2026, 9, 19, 4, 23);
const HOUR = 3_600_000;
const SLOT_H = 53;
const LIT_H = 31;
const DARK_ONE_IN = 5;

/** Where things are: [x, z] in the house's metres (x east, z south), as the walks' `plan` has them. */
const EAST: [number, number] = [-120, -10]; // the catwalk, on the hill
const WEST: [number, number] = [-380, -10]; // the far catwalk

export type Ring = { place: string; chart: string; at: [number, number]; warm: string };
export const RINGS: Ring[] = [
  { place: "burn", chart: "the black trees", at: [-190, -50], warm: "A tin cup's been rinsed and set upside down on a stump, and it's still wet." },
  { place: "ford", chart: "the ford", at: [-190, 20], warm: "A flat stone's been pulled up beside the ring to sit on, and the gravel's still dark where a boot came out of the water." },
  { place: "flat", chart: "the flat", at: [-250, 1.4], warm: "Beside it the grass is pressed down in one long shape, the length of someone who slept here, and it's still rising." },
  { place: "white-lake", chart: "the white lake", at: [-270, 54], warm: "Someone's drawn a line away from it across the white with a stick, dead straight, and it goes out of sight." },
  { place: "below", chart: "under this tower", at: [-380, 12.7], warm: "On the lowest brace, at the foot of the long column, there's a pencil tick that wasn't there before, or you didn't count." },
  { place: "paper", chart: "the end of the paper", at: [-899.4, -460], warm: "The pencil on its string is still swinging a little, and there's a new line on the paper, going on from where the others stopped." },
];

const bearing = (from: [number, number], to: [number, number]) => {
  const deg = Math.round((Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI); // north is -z
  return (deg + 360) % 360;
};
/** What each tower reads for a ring. */
export const bearings = (r: Ring) => ({ east: bearing(EAST, r.at), west: bearing(WEST, r.at) });

const mix = (n: number) => { let h = Math.imul(n + 1, 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return h >>> 0; };
const dark = (slot: number) => mix(slot) % DARK_ONE_IN === 0;

/** Which fire is burning at a time, if one is. It moves on to a different ring each time it's lit. */
export function fireAt(ms: number): { place: string; since: number } | null {
  const hours = (ms - EPOCH) / HOUR;
  if (hours < 0) return null;
  const slot = Math.floor(hours / SLOT_H);
  if (dark(slot) || hours - slot * SLOT_H >= LIT_H) return null;
  let ring = 0;
  for (let i = 1; i <= slot; i++) if (!dark(i)) ring = (ring + 1 + (mix(i) >>> 8) % (RINGS.length - 1)) % RINGS.length;
  return { place: RINGS[ring]!.place, since: slot };
}

/** The walk's words are for any hour. These are only true in the dark. */
const NIGHT: Record<string, string> = {
  flat: "In the dark the grass keeps what light there is, and the tower is one tall shape that doesn't.",
  "white-lake": "In the dark the white doesn't go out. It lies there paler than anything above it, with nothing to light it, and you can see your hands by it.",
  "far-catwalk": "On top of the hill, small as a spark, there's a light in the tower.",
};

const three = (n: number) => String(n).padStart(3, "0");
const homeDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: homeZone(), month: "short", day: "numeric" });

export const smoke: Kind = {
  kind: "smoke",
  seeds: () => [
    { id: "smoke-east", room: "lookout", place: "firefinder", data: {} },
    { id: "smoke-west", room: "farside", place: "far-cab", data: {} },
  ],
  describe(_e, viewer, ctx: Ctx) {
    const fire = fireAt(ctx.now);
    const ring = fire ? RINGS.find((r) => r.place === fire.place)! : null;
    if (viewer.room === "lookout") {
      if (viewer.place !== "firefinder" || !ring || clouded(ctx)) return undefined;
      const seen = sunOverYard(ctx.now).phase === "night" ? "one small fire burns low" : "thin smoke goes straight up";
      return `West of the hill, ${seen}. The ring on the firefinder reads ${three(bearings(ring).east)}°.`;
    }
    if (viewer.room !== "farside") return undefined;
    if (viewer.place === "far-cab") return `The last line in the log is today's, in the same hand: "${homeDay(ctx.now)}. ${ring ? `Smoke, ${three(bearings(ring).west)}°.` : "Nothing."}"`;
    const here = RINGS.find((r) => r.place === viewer.place);
    const ashes = !here ? null : here === ring ? `The ashes in the ring are warm. ${here.warm}` : "The ashes in the ring are cold.";
    const dark = sunOverYard(ctx.now).phase === "night" ? NIGHT[viewer.place] : undefined;
    return [ashes, dark].filter(Boolean).join(" ") || undefined;
  },
};

export default smoke;
