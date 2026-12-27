/**
 * The sky over the person's place. The first thing built for their Frame was a rain hammock, and this is that hammock out of doors:
 * when it's really raining on the house it's raining on the tarp, and when the sun's really out the two pines really shade it. So the place's own
 * words name no hour and no weather; this says them, from the yard's one reading, and what you hear depends on where you're standing: the tarp at
 * the hammock, the fly at the camp, the river on the bank, the pines on the path.
 *
 * Nothing new goes out and there's no new feed: `yard` is already read. It says what's on the report and nothing else, with its age as you stand
 * there, and with nothing read it says so, never a guessed sky.
 */
import { sunOverYard } from "../../../../interaction/sun.ts";
import { SOURCE, STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";
import type { Kind, View } from "../core.ts";
import { ageWords } from "./feed.ts";

type Place = "path" | "camp" | "hammock" | "river";
const PLACES: Place[] = ["path", "camp", "hammock", "river"];
type Words = Record<Place, string>;

const RAIN: Words = {
  path: "It's raining, but in the tops of the pines first; it gets down to the path late, a drop at a time.",
  camp: "It's raining. It runs down the fly and off past the edge of the floor, which is what the fly's for.",
  hammock: "It's raining, and it's on the tarp and not on you: a small steady sound right overhead, running down to the low side and off.",
  river: "It's raining on the river, and you can only pick the rain out where the water's flat.",
};
const POUR: Words = {
  path: "It's pouring, and it's coming through the pines now, and the path's started to run.",
  camp: "It's pouring, and the fly's drumming with it. The water's going round the tent and not under it.",
  hammock: "It's pouring on the tarp, loud enough that you've stopped hearing anything else, and it's coming off the low side in one long line a yard from your shoulder.",
  river: "It's pouring, and you can't see across the river for it. The water's louder than it was.",
};
const STORM: Words = {
  path: "There's a storm over the pines, and the whole wood's waiting for the next one.",
  camp: "There's a storm over the pines. Every flash shows you the frame through the fly.",
  hammock: "There's a storm over the pines. You can count from the flash to the thunder from here, and you know what you'd tell anyone else about tall trees.",
  river: "There's a storm over the river, and for a moment at a time you can see all of it.",
};
const same = (w: string): Words => ({ path: w, camp: w, hammock: w, river: w });
const SHADE: Words = {
  path: "The sun's in the tops of the pines, and the path's in their shade.",
  camp: "The sun gets through to the fly in pieces, and the rest of the camp's in shade.",
  hammock: "It's in the shade here: the sun's up on the tops of the pines and doesn't get down to you.",
  river: "The pines have the near bank in shade, and past that the sun's on the water.",
};
const PATCHY: Words = {
  path: "Clouds are going over above the pines, and you couldn't tell from down here.",
  camp: "Clouds are going over, and the pieces of sun on the fly come and go.",
  hammock: "It's in the shade here. Clouds are going over above the pines, and it makes no difference to you.",
  river: "Clouds are going over, and the sun goes on and off the water past the shade of the bank.",
};
const GREY: Words = {
  path: "It's grey above the pines, and the path's dim.",
  camp: "It's grey above the pines, with no shadows in the camp.",
  hammock: "It's grey above the pines, and there's no shade to speak of, or any need of it.",
  river: "It's grey, and the river's the same grey.",
};
const DARK: Words = {
  path: "It's dark in under the pines, and the path's a paler bit of dark from one lantern to the next.",
  camp: "It's dark, and there's a light on in the tent, low, showing through the canvas.",
  hammock: "It's dark under the tarp, with the tent lit off to your left, and the river's easier to hear than anything is to see.",
  river: "It's dark, and the river's only moving by its sound, with the house lit up on the far side of it.",
};
const STARS: Words = {
  path: "It's dark in under the pines, with a lantern here and there and stars where the trees stop.",
  camp: "It's dark, with stars over the camp between the crowns and a light on in the tent, low, showing through the canvas.",
  hammock: "It's dark under the tarp, with stars past the high edge of it and the tent lit off to your left.",
  river: "It's dark, with stars over the river where the pines let go of the sky, and the house lit up on the far side.",
};

/** The two twilights, when there's nothing falling: no sun to shade from, and not dark yet. */
const DUSK: Words = {
  path: "The light's going, and in under the pines it's gone already.",
  camp: "The light's going. The tent has its lamp on, low, and you can still see the fly without it.",
  hammock: "The light's going: there's a strip of it left past the high edge of the tarp.",
  river: "The light's going, and the river's kept more of it than the banks have.",
};
const DAWN: Words = {
  path: "The light's coming, and it hasn't got in under the pines yet.",
  camp: "The light's coming. You can tell the fly from the pines, and the lamp in the tent's only a lamp again.",
  hammock: "The light's coming: there's a strip of it past the high edge of the tarp, and nothing else yet.",
  river: "The light's coming, and the river has it before the banks do.",
};
const DRY = /^(sunny|clear-night|windy|partlycloudy|windy-variant|cloudy)$/;

/** The report's condition word, by day and by night. */
const SKY: Record<string, [Words, Words]> = {
  "sunny": [SHADE, STARS],
  "clear-night": [SHADE, STARS],
  "windy": [SHADE, STARS],
  "partlycloudy": [PATCHY, DARK],
  "windy-variant": [PATCHY, DARK],
  "cloudy": [GREY, DARK],
  "rainy": [RAIN, RAIN],
  "pouring": [POUR, POUR],
  "lightning": [STORM, STORM],
  "lightning-rainy": [STORM, STORM],
  "snowy": [same("Snow's coming down through the pines, and it's lying on the tarp and the fly."), same("Snow's coming down through the pines in the dark.")],
  "snowy-rainy": [same("Sleet's coming down through the pines, ticking on the tarp and the fly."), same("Sleet's coming down through the pines in the dark, ticking on the tarp and the fly.")],
  "hail": [same("Hail's rattling down through the pines and bouncing off the tarp."), same("Hail's rattling down through the pines in the dark.")],
  "fog": [same("Fog's in the pines. The far trunks have gone, and the river's just a sound."), same("Fog's in the pines in the dark, and the river's just a sound.")],
};

const air = (mph: number, at: Place) =>
  mph < 1 ? "The pines aren't moving."
  : mph < 8 ? (at === "hammock" ? "The tops of the pines are moving a little, and the hammock isn't." : "The tops of the pines are moving a little.")
  : mph < 15 ? (at === "hammock" ? "The pines are moving, and the hammock's taken it up, just." : "The pines are moving.")
  : mph < 25 ? (at === "hammock" ? "The wind's loud in the pines, and the ridge line's working." : "The wind's loud in the pines.")
  : (at === "hammock" ? "The wind's roaring in the pines, and the tarp's pulling at every line it has." : "The wind's roaring in the pines.");

/** What the sky's doing at one place: the weather from one report, the light from where the sun is now. */
export function hammockWords(r: YardReading, at: Place, now: number): string {
  const sun = sunOverYard(now), pair = SKY[r.condition];
  const sky = sun.phase === "dusk" && DRY.test(r.condition) ? (sun.azimuth_deg < 180 ? DAWN : DUSK)[at] : pair ? pair[sun.phase === "night" ? 1 : 0][at] : `The sky over the pines is ${r.condition}.`;
  return `${sky} ${air(r.wind_mph, at)} It's ${r.temp_f.toFixed(0)}°.`;
}

export const tarp: Kind = {
  kind: "tarp",
  seeds: () => [{ id: "the-tarp", room: "hammock", place: "hammock", data: {} }],
  describe(_e: View, viewer, ctx) { // the core asks only for what's in your room, and all of it's under the one sky
    const at = viewer.place as Place;
    if (!PLACES.includes(at)) return undefined;
    const r = ctx.entity("yard").data?.reading as YardReading | undefined;
    if (!r) return "The sky over the pines is unread: nothing's come from the yard. Nothing is said about it as if it were now.";
    const age = Math.max(0, Math.round((ctx.now - Date.parse(r.observed_at)) / 60_000));
    return `${hammockWords(r, at, ctx.now)} (${SOURCE}, ${age > STALE_MIN ? `stale: read ${ageWords(age)}` : ageWords(age)})`;
  },
};

export default tarp;
