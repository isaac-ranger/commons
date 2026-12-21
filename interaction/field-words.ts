/**
 * Pure perception words for the eastern field (`interaction/field-words.ts`).
 * Combines the `east-field` habitat snapshot, `sunOverYard` solar hour, and `yard`
 * weather ("unseen is not none": never invents flock activity in darkness, gale, or stale state).
 */
import { sunOverYard, type Phase } from "./sun.ts";
import { STALE_MIN as YARD_STALE_MIN, type YardReading } from "../tools/yard-report.ts";

export const FIELD_PLACES = ["woods-path", "wall", "meadow", "wood-edge"] as const;
export type FieldPlace = (typeof FIELD_PLACES)[number];

export type SkyMoment = {
  phase: Phase;
  moment: "dawn" | "day" | "dusk" | "night";
  elevation_deg: number;
  azimuth_deg: number;
  /** 0 before evening dusk begins, rises smoothly to 1 as sun approaches -8 deg. */
  roostProgress: number;
};

export type FieldCounts = {
  meadow: number;
  insects: number;
  starlings: number;
  gone: boolean;
};

export type FieldView = {
  words?: string;
  moment: SkyMoment["moment"];
  kitchenLight: "lit" | "day";
  flock: "wheeling" | "roosting" | "foraging" | "sheltered" | "quiet" | "gone" | "unseen";
  shelter: boolean;
};

const STORM_OR_HEAVY = /^(pouring|lightning|lightning-rainy|hail|snowy|snowy-rainy)$/;

export function skyMomentOf(nowMs: number): SkyMoment {
  const sun = sunOverYard(nowMs);
  const evening = sun.azimuth_deg >= 180;
  const moment: SkyMoment["moment"] = sun.phase === "dusk" ? (evening ? "dusk" : "dawn") : sun.phase;
  const roostProgress = moment === "dusk"
    ? Math.max(0, Math.min(1, -sun.elevation_deg / 8))
    : moment === "night" ? 1 : 0;
  return { phase: sun.phase, moment, elevation_deg: sun.elevation_deg, azimuth_deg: sun.azimuth_deg, roostProgress };
}

export function isShelteredWeather(yard: YardReading | null | undefined, nowMs: number): boolean {
  if (!yard) return false;
  const ageMin = (nowMs - Date.parse(yard.observed_at)) / 60_000;
  if (!Number.isFinite(ageMin) || ageMin < 0 || ageMin > YARD_STALE_MIN) return false;
  if (STORM_OR_HEAVY.test(yard.condition)) return true;
  if (typeof yard.wind_mph === "number" && yard.wind_mph >= 22) return true;
  return false;
}

/** Generate honest, place-specific sightlines for the eastern field. */
export function fieldWords(opts: {
  place: FieldPlace;
  nowMs: number;
  counts: FieldCounts | null;
  yard?: YardReading | null;
}): FieldView {
  const sky = skyMomentOf(opts.nowMs);
  const shelter = isShelteredWeather(opts.yard, opts.nowMs);
  const kitchenLit = sky.phase !== "day";
  const kitchenLight: FieldView["kitchenLight"] = kitchenLit ? "lit" : "day";

  const returnLightLine = opts.place === "wall" || opts.place === "woods-path"
    ? " Back west down the woods-path, a warm amber square from the kitchen's herb-bay window glimmers between the trunks beyond the woods-gate."
    : "";

  if (!opts.counts) {
    if (kitchenLit && returnLightLine) {
      return {
        moment: sky.moment,
        kitchenLight,
        flock: "unseen",
        shelter,
        words: `The woods-path and field lie quiet in the ${sky.moment}.${returnLightLine}`,
      };
    }
    return { moment: sky.moment, kitchenLight, flock: "unseen", shelter };
  }

  const { starlings, gone } = opts.counts;
  if (gone || starlings < 2) {
    const line = sky.moment === "night"
      ? `The meadow grass is dark and still; no starlings stir in the far wood.${returnLightLine}`
      : `The grass stands open under the sky, with no starlings moving over it just now.${returnLightLine}`;
    return { moment: sky.moment, kitchenLight, flock: "gone", shelter, words: line };
  }

  if (shelter) {
    const shelterWords: Record<FieldPlace, string> = {
      "woods-path": `Gusty weather bends the outer branches; nothing crosses the open sky ahead while the starlings hold low in the far wood.${returnLightLine}`,
      wall: `Heavy air sweeps the bentgrass; the starlings keep out of the open sky and pack low inside the lee of the far wood.${returnLightLine}`,
      meadow: `Wind and weather flatten the seedheads; the sky overhead is bare while the flock shelters down inside the eastern wood.`,
      "wood-edge": `Inside the lee of the oaks, starlings tuck tight among the inner boughs out of the weather, chattering low above the moss.`,
    };
    return { moment: sky.moment, kitchenLight, flock: "sheltered", shelter: true, words: shelterWords[opts.place] };
  }

  if (sky.moment === "dusk") {
    const settling = sky.roostProgress >= 0.72;
    const duskWords: Record<FieldPlace, string> = settling
      ? {
          "woods-path": `Through the eastern gap of the trees, dark ribbons of starlings tilt downward into the oaks of the far wood as last light fades.${returnLightLine}`,
          wall: `Over the darkening meadow, the murmuration draws tight in one swirling funnel and pours wave by wave into the crowns of the far wood to roost.${returnLightLine}`,
          meadow: `Wings hiss overhead as the flock folds inward out of the dusk sky, banking low across the seedheads and pitching into the eastern oaks.`,
          "wood-edge": `Starlings rain down into the oak tops straight overhead in brisk dark waves, settling through the twigs with a dry cascade of wingbeats and roost-chatter.`,
        }
      : {
          "woods-path": `Between the last trunks ahead, starlings wheel high over the eastern meadow in dark turning ribbons against the amber sky.${returnLightLine}`,
          wall: `High over the open field, a live cloud of starlings stretches, folds, and wheels together—dark wings catching the last dusk light—before curving toward the far wood.${returnLightLine}`,
          meadow: `Overhead across the grass, the murmuration banks and turns as one creature, thinning into a ribbon and swelling back above the wood-edge.`,
          "wood-edge": `Above the oak crowns, dusk starlings gather in widening arcs over the meadow, making one last sweeping pass before dropping to roost.`,
        };
    return {
      moment: "dusk",
      kitchenLight,
      flock: settling ? "roosting" : "wheeling",
      shelter: false,
      words: duskWords[opts.place],
    };
  }

  if (sky.moment === "dawn") {
    const dawnWords: Record<FieldPlace, string> = {
      "woods-path": `First light edges the clearing ahead; distant starling chatter carries from the oaks at the far side of the meadow.${returnLightLine}`,
      wall: `Out across the dew-grey grass, starlings lift from the far wood in loose chattering strings into the pale eastern sky.${returnLightLine}`,
      meadow: `Morning chill holds in the tall stems while small parties of starlings break off from the far oaks to work the meadow.`,
      "wood-edge": `The oaks overhead stir awake—starlings spilling out along the higher branches and dropping in small groups onto the eastern grass.`,
    };
    return { moment: "dawn", kitchenLight, flock: "foraging", shelter: false, words: dawnWords[opts.place] };
  }

  if (sky.moment === "day") {
    const dayWords: Record<FieldPlace, string> = {
      "woods-path": `Daylight falls across the mossy path; through the trees ahead the meadow opens under a wide sky.`,
      wall: `From the stone sitting wall, small bands of starlings walk and probe between the grass stems rather than wheeling aloft.`,
      meadow: `Small bright-billed groups of starlings work low among the grass tufts and seedheads, lifting only a few yards when a shadow passes.`,
      "wood-edge": `The oaks hold their broad crowns over the field's east rim while starlings forage out among the grass stems.`,
    };
    return { moment: "day", kitchenLight, flock: "foraging", shelter: false, words: dayWords[opts.place] };
  }

  // Night
  const nightWords: Record<FieldPlace, string> = {
    "woods-path": `The woods-path is quiet in the dark, with only an occasional rustle from the oaks farther east.${returnLightLine}`,
    wall: `Night settles over the meadow and the empty grass; from time to time a quiet shifting stirs high in the far wood.${returnLightLine}`,
    meadow: `Under the dark sky the bentgrass whispers at your knees; the flock is long settled out of sight inside the eastern oaks.`,
    "wood-edge": `From somewhere deep in the dark oak crowns comes a faint, sleepy rustle of roosted starlings, close overhead yet unseen.`,
  };
  return { moment: "night", kitchenLight, flock: "quiet", shelter: false, words: nightWords[opts.place] };
}
