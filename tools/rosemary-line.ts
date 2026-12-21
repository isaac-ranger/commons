#!/usr/bin/env bun
/**
 * Rosemary at the trailhead's gap, in words: her own sensor's newest reading, as a live line where she grows.
 *
 *   bun tools/rosemary-line.ts            what the gap would say now
 *   bun tools/rosemary-line.ts --write    refused: her line at the gap is the engine's rosemary kind, so a
 *                                          file beside it would say her twice.
 *
 * It reads the house's own snapshot of her sensor (written on the hour by the
 * household's Home Assistant pull; ROSEMARY_FILE for tests), the same file the trailhead's Godot sky reads for her light.
 * A file read on shared ground, never a fetch: nothing goes out and nothing on the LAN is called.
 * Her device sleeps between hourly beats, so the reading's age is the beat's own stamp (last_reading_at), not the file's.
 * A reading too old still goes in with its time, so visit says "stale"; a file that won't read goes in with no time, so visit
 * says "unread". Nothing is dropped, so a quiet sensor is never mistaken for a plant with nothing to say. The line says only
 * what the sensor reads, never how she's doing: that's for whoever stands beside her to make of it. It
 * says it in the keeper's words, one phrase a band, with the numbers after (rosemaryPhrase).
 */
import { readFileSync } from "node:fs";

// The sensor's snapshot is a file the household names: ROSEMARY_FILE, or the one the world itself reads
// (COMMONS_WORLD_ROSEMARY). With neither there is no sensor to read, and the line says so.
const SNAPSHOT = process.env.ROSEMARY_FILE || process.env.COMMONS_WORLD_ROSEMARY || null;
export const SOURCE = "the rosemary's own sensor";
export const STALE_MIN = 180; // three missed beats, as the Godot sky's STALE_S
export const PLACES = ["gap"]; // where she grows (godot/data/walk/trailhead.json)

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** What her sensor read at one beat: the numbers it gave (null where it gave none) and the beat's own time. Nothing else of the
 *  snapshot (not the device, not its battery): the world keeps what she'd tell you standing beside her. */
export type RosemaryReading = { soil_pct: number | null; air_f: number | null; humidity_pct: number | null; lux: number | null; observed_at: string };

/** The snapshot's text -> her reading, or null when there's no beat time or nothing the sensor gave. */
export function rosemaryReading(text: string): RosemaryReading | null {
  let d: any;
  try { d = JSON.parse(text); } catch { d = null; }
  const at = typeof d?.last_reading_at === "string" && Number.isFinite(Date.parse(d.last_reading_at)) ? d.last_reading_at : "";
  const s = d && typeof d.sensors === "object" && d.sensors ? d.sensors : {};
  const r = { soil_pct: num(s.soil_moisture_pct), air_f: num(s.air_temperature_f), humidity_pct: num(s.air_humidity_pct), lux: num(s.light_lux), observed_at: at };
  return at && rosemaryWords(r) !== null ? r : null;
}

/**
 * Her reading in the keeper's words (the human behind this repository: "Write it tonight... put some of the best things into the
 * walls"; "Make them count"). Each band of a reading has one phrase, written ahead of time, and the reading picks it, so
 * nobody composes at the door and nothing is said that her sensor didn't give. The phrases say the soil, the
 * light and the air, never how she is: no thirst, no health, nothing of the device. The soil's bands are cut from her own record
 * (logs since spring: mostly 82% and 95%, the 0s and 2s when the sensor was out of the ground), so damp, wet and soaked are hers,
 * not a pot's. The numbers follow in brackets (rosemaryNumbers), because they are her sensor's and not the house's.
 */
const SOIL: [number, string][] = [[20, "dry as dust"], [45, "dry"], [70, "only just damp"], [88, "damp"], [95, "wet"], [Infinity, "soaked"]];
const AIR: [number, string][] = [[36, "near freezing"], [50, "cold"], [65, "cool"], [78, "mild"], [90, "warm"], [Infinity, "hot"]];
const band = (bands: [number, string][], v: number) => bands.find(([upTo]) => v < upTo)![1];
/** The light on her, by lux; at the turn of the day the house's clock says which end of it. */
function light(lux: number, hour: number | null): string {
  if (lux < 1) return "in the dark";
  if (lux < 25) return hour === null ? "in the half light" : hour < 12 ? "in the first light" : "in the last light";
  if (lux < 2000) return "in soft light";
  if (lux < 20000) return "in daylight";
  return "in full sun";
}

/**
 * How the plant is spoken of. The bands above say what the sensor read; these say whose it is. The base's voice names nobody: a
 * rosemary bush with a sensor beside it, and "it". A household that has named its plant lays its own over `says.voice` on
 * trailhead/rosemary in its things file (ours: Rosemary, and "her"), and the engine's kinds read it from there, so an update to the
 * base never takes her name back. base/hand/trailhead.json carries these same words. `sky` takes <lux> and <what>.
 */
export type RosemaryVoice = { name: string; soil: string; sensor: string; unread: string; sky: string; shaded: string };
export const BASE_VOICE: RosemaryVoice = {
  name: "The rosemary",
  soil: "its soil",
  sensor: "its own sensor",
  unread: "A rosemary bush grows here, a sensor staked in its soil. The sensor has nothing that can be read.",
  sky: "The sky over the trailhead follows the light sensor staked beside the rosemary, which reads <lux> lux: <what>.",
  shaded: "the sun is up over the yard but hasn't reached it yet, so the cairn is still in the dark",
};
/** A voice as a things record gave it, filled from the base's word by word: a word left out, or one that isn't words, is the base's. */
export function rosemaryVoice(given: unknown): RosemaryVoice {
  const g = given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(BASE_VOICE).map(([k, base]) => [k, typeof g[k] === "string" && g[k] !== "" ? g[k] : base])) as RosemaryVoice;
}

/** "The rosemary, in the dark: its soil damp, the air cool." Each reading the sensor gave picks its phrase; one it didn't give is
 *  left out, never guessed. Null if it gave none. */
export function rosemaryPhrase(r: Omit<RosemaryReading, "observed_at">, hour: number | null = null, voice: RosemaryVoice = BASE_VOICE): string | null {
  const body = [
    r.soil_pct !== null ? `${voice.soil} ${band(SOIL, r.soil_pct)}` : null,
    r.air_f !== null ? `the air ${band(AIR, r.air_f)}${r.humidity_pct === null ? "" : r.humidity_pct >= 85 ? " and close" : r.humidity_pct <= 30 ? " and dry" : ""}` : null,
  ].filter((p): p is string => p !== null);
  const head = `${voice.name}${r.lux !== null ? `, ${light(r.lux, hour)}` : ""}`;
  if (!body.length && r.lux === null) return null;
  return body.length ? `${head}: ${body.join(", ")}.` : `${head}.`;
}

/** What her sensor read, as numbers, for the brackets: "soil 87%, 58°F at 82% humidity, 0 lux". */
export function rosemaryNumbers(r: Omit<RosemaryReading, "observed_at">): string | null {
  const parts = [
    r.soil_pct !== null ? `soil ${Math.round(r.soil_pct)}%` : null,
    r.air_f !== null ? `${Math.round(r.air_f)}°F${r.humidity_pct !== null ? ` at ${Math.round(r.humidity_pct)}% humidity` : ""}` : null,
    r.lux !== null ? `${Math.round(r.lux)} lux` : null,
  ].filter((p): p is string => p !== null);
  return parts.length ? parts.join(", ") : null;
}

/** Her phrase with its numbers: what the gap says of her. */
export function rosemaryWords(r: Omit<RosemaryReading, "observed_at">, hour: number | null = null): string | null {
  const p = rosemaryPhrase(r, hour), n = rosemaryNumbers(r);
  return p && n ? `${p.slice(0, -1)} (${n}).` : null;
}

/** The snapshot's text -> the gap's line. */
export function rosemaryLine(text: string) {
  const line = (words: string, observed_at: string) => ({ words, source: SOURCE, observed_at, places: PLACES, stale_min: STALE_MIN, layers: ["walk"] });
  const r = rosemaryReading(text);
  return r ? line(rosemaryWords(r, new Date(r.observed_at).getHours())!, r.observed_at) : line("The sensor has nothing that can be read.", "");
}

if (import.meta.main) {
  let text = "";
  try { if (SNAPSHOT) text = readFileSync(SNAPSHOT, "utf8"); } catch { /* unread: said as such */ }
  const l = rosemaryLine(text);
  console.log(`${l.words} (${l.source}${l.observed_at ? `, read ${l.observed_at}` : ", unread"})`);
  if (process.argv.includes("--write")) {
    // The engine's rosemary kind says her at the gap; world/live/trailhead.json would be a second voice.
    console.error("Refused: her line at the gap is the engine's rosemary kind now (engine/src/world/kinds/rosemary.ts); nothing is written.");
    process.exit(2);
  }
}
