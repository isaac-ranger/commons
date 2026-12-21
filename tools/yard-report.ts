/**
 * The yard report in words: what the sky's doing over the clearing and over the hill (the human behind this repository: the glade is "a place to experience weather for you directly (A
 * sunny day should tell you so, and a snowy one)"). It reads text it's handed, and fetches nothing.
 *
 * The report is written hourly by the house. Its time is its own Updated line, so the weather's age
 * is the weather's, not the file's. A report without its weather line is no reading, never a guessed sky.
 */
import { sunOverYard } from "../interaction/sun.ts";

export const SOURCE = "the yard's own report";
export const STALE_MIN = 120; // it comes hourly: two missed hours and the line says so

/** What the weather was at one report, and the report's own time. Nothing else of the report. */
export type YardReading = { condition: string; temp_f: number; wind_mph: number; elevation: number | null; observed_at: string };

export function yardReading(text: string): YardReading | null {
  const when = text.match(/\*\*Updated:\*\*.*\((\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\)/);
  const cond = text.match(/- Weather: ([\w-]+), (-?[\d.]+)F, humidity (\d+)%, wind ([\d.]+) mph/);
  if (!when || !cond) return null;
  const elev = text.match(/elevation (-?[\d.]+) degrees/);
  return { condition: cond[1]!, temp_f: Number(cond[2]), wind_mph: Number(cond[4]), elevation: elev ? Number(elev[1]) : null, observed_at: when[1]! };
}

const HILL: Record<string, [string, string]> = { // the report's condition word, by day and by night
  "sunny": ["The sun is out on the hill", "The night on the hill is clear"],
  "clear-night": ["The sky over the hill is clear", "The night on the hill is clear, the stars out"],
  "partlycloudy": ["Clouds drift over the hill, with sun between them", "Clouds drift over the hill in the dark"],
  "cloudy": ["The sky over the hill is grey with cloud", "The night on the hill is overcast"],
  "rainy": ["It's raining on the hill, and the trail is darkening", "It's raining on the hill in the dark"],
  "pouring": ["Rain is pouring down the hill, and the trail runs with it", "Rain is pouring down the hill in the dark"],
  "lightning": ["There's a storm over the hill, a bad place to be high up", "There's a storm over the hill in the dark, a bad place to be high up"],
  "lightning-rainy": ["A storm is raining on the hill, a bad place to be high up", "A storm is raining on the hill in the dark, a bad place to be high up"],
  "snowy": ["Snow is falling on the hill", "Snow is falling on the hill in the dark"],
  "snowy-rainy": ["Sleet is falling on the hill", "Sleet is falling on the hill in the dark"],
  "hail": ["Hail is rattling down on the hill", "Hail is rattling down in the dark"],
  "fog": ["Fog lies on the hill", "Fog lies on the hill in the dark"],
  "windy": ["The wind is up on the hill", "The wind is up on the hill in the dark"],
  "windy-variant": ["Wind and cloud move over the hill", "Wind and cloud move over the hill in the dark"],
};
const hillWind = (mph: number) => mph < 1 ? "the air is still" : mph < 8 ? "a light breeze comes and goes"
  : mph < 15 ? "a breeze comes and goes up the slope" : mph < 25 ? "the wind is up on the slope" : "a strong wind is roaring over the hill";

/** The hill's words. With no sun in the report, a condition with "night" in it is night. */
export function hillWords(r: YardReading): string {
  const light = r.elevation !== null ? r.elevation > 0 : !/night/.test(r.condition);
  const [day, night] = HILL[r.condition] ?? [`The sky over the hill is ${r.condition}`, `The night on the hill is ${r.condition}`];
  return `${light ? day : night}, ${r.temp_f.toFixed(0)}°, and ${hillWind(r.wind_mph)}.`;
}

const GLADE: Record<string, [string, string]> = {
  "sunny": ["The sun is out over the clearing", "The night over the clearing is clear"],
  "clear-night": ["The sky over the clearing is clear", "The night over the clearing is clear, the stars out between the crowns"],
  "partlycloudy": ["Clouds drift over the clearing, with sun between them", "Clouds drift over the clearing in the dark"],
  "cloudy": ["The sky over the clearing is grey with cloud", "The night over the clearing is overcast"],
  "rainy": ["It's raining in the clearing, pattering on the leaves", "It's raining in the dark, pattering on the leaves"],
  "pouring": ["Rain is pouring into the clearing", "Rain is pouring into the clearing in the dark"],
  "lightning": ["There's a storm over the clearing", "There's a storm over the clearing in the dark"],
  "lightning-rainy": ["A storm is raining into the clearing", "A storm is raining into the clearing in the dark"],
  "snowy": ["Snow is falling into the clearing", "Snow is falling into the clearing in the dark"],
  "snowy-rainy": ["Sleet is falling into the clearing", "Sleet is falling into the clearing in the dark"],
  "hail": ["Hail is rattling down into the clearing", "Hail is rattling down in the dark"],
  "fog": ["Fog lies in the trees round the clearing", "Fog lies in the trees in the dark"],
  "windy": ["The wind is up in the clearing", "The wind is up in the dark"],
  "windy-variant": ["Wind and cloud move over the clearing", "Wind and cloud move over the clearing in the dark"],
};
const gladeWind = (mph: number) => mph < 1 ? "the air is still" : mph < 8 ? "a light breeze moves the leaves"
  : mph < 15 ? "a breeze moves through the crowns" : mph < 25 ? "it's windy, and the lantern strings swing" : "a strong wind is roaring in the trees";
// Which twilight: the sun stands east of south until noon, so a report read then was read at dawn (the walk's light line says it the same way).
const twilightAt = (observed_at: string) => sunOverYard(Date.parse(observed_at)).azimuth_deg < 180 ? "dawn" : "dusk";
const gladeSun = (e: number | null, observed_at: string) => e === null ? "" : e >= 45 ? "The sun is high." : e >= 15 ? "The sun is well up."
  : e > 0 ? "The sun is low, and the shadows of the trees reach across the clearing." : e > -6 ? `It's ${twilightAt(observed_at)} at the edge of the trees.` : "";

/** The clearing's words. */
export function gladeWords(r: YardReading): string {
  const light = r.elevation !== null && r.elevation > 0;
  const [day, night] = GLADE[r.condition] ?? [`The sky over the clearing is ${r.condition}`, `The night over the clearing is ${r.condition}`];
  return `${light ? day : night}, ${r.temp_f.toFixed(0)}°, and ${gladeWind(r.wind_mph)}. ${gladeSun(r.elevation, r.observed_at)}`.trim();
}
