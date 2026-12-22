/**
 * The Sun over the yard, from a UTC time: NOAA's solar position formula. It is held to godot/data/sun-fixture.json, the same
 * formula run separately in Python (tools/sun/make_fixture.py), within half a degree at the fixture's made-up place
 * (interaction/test/sun-fixture.test.ts). Phase: day at or above 0°, dusk from -8° to 0° (morning and evening both), night below.
 * The house's hour: the walk works the light out when it reads, like a lease; nothing writes it anywhere.
 */
import { readFileSync } from "node:fs";

/** Where the house stands: `household.place` { lat, lon } in the file COMMONS_HOUSE names (the zone beside them is season.ts's),
 *  else Greenwich's, as an unset place is. Read once for each file named, and handed out to a tenth of a degree (about 11 km) and never
 *  closer: the sun's height and bearing go to every page, a visitor's too, and with every decimal they can be worked back to the spot. */
export type Place = { lat: number; lon: number };
export const GREENWICH: Place = { lat: 51.48, lon: 0.0 };
const tenth = (d: number) => Math.round(d * 10) / 10;
let placeRead: { file: string; place: Place } | null = null;
export function homePlace(env: Record<string, string | undefined> = process.env): Place {
  const file = env.COMMONS_HOUSE?.trim() ?? "";
  if (placeRead?.file === file) return placeRead.place;
  let place = GREENWICH;
  if (file) {
    try {
      const p = JSON.parse(readFileSync(file, "utf8"))?.household?.place;
      const lat = p?.lat, lon = p?.lon;
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) place = { lat: tenth(lat), lon: tenth(lon) };
    } catch { /* no household file, or no place in it: Greenwich */ }
  }
  placeRead = { file, place };
  return place;
}
const DUSK_BELOW = 0;
const NIGHT_BELOW = -8;
export type Phase = "day" | "dusk" | "night";

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** How much daylight, 1 by day to 0 at night, for anything that draws the sky: the same two lines phaseOf reads. */
export function daylightOf(elevation_deg: number): number {
  return Math.max(0, Math.min(1, (elevation_deg - NIGHT_BELOW) / (DUSK_BELOW - NIGHT_BELOW)));
}

export function phaseOf(elevation_deg: number): Phase {
  if (elevation_deg >= DUSK_BELOW) return "day";
  return elevation_deg >= NIGHT_BELOW ? "dusk" : "night";
}

/** Elevation and azimuth (from north, clockwise) for a time in ms; `elevationOverride` is for threshold tests only. */
export function sunOverYard(utcMs: number, elevationOverride?: number, at: Place = homePlace()): { elevation_deg: number; azimuth_deg: number; phase: Phase } {
  const unix = utcMs / 1000;
  const jd = unix / 86400 + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;
  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mr = rad(M);
  const C = (1.914602 - T * (0.004817 + 0.000014 * T)) * Math.sin(Mr) + (0.019993 - 0.000101 * T) * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
  const omega = 125.04 - 1934.136 * T;
  const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const eps0 = 23.0 + (26.0 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60.0) / 60.0;
  const eps = eps0 + 0.00256 * Math.cos(rad(omega));
  const decl = Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lam)));
  const y2 = Math.tan(rad(eps / 2)) ** 2;
  const L0r = rad(L0);
  const eqt = 4 * deg(y2 * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * y2 * Math.sin(Mr) * Math.cos(2 * L0r)
    - 0.5 * y2 * y2 * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
  const minutes = mod(unix, 86400) / 60;
  const tst = mod(minutes + eqt + 4 * at.lon, 1440);
  const ha = tst / 4 >= 0 ? tst / 4 - 180 : tst / 4 + 180;
  const lat = rad(at.lat);
  const zen = Math.acos(Math.min(1, Math.max(-1, Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(rad(ha)))));
  const elevation = elevationOverride ?? 90 - deg(zen);
  let az = 0;
  if (Math.abs(Math.sin(zen)) > 1e-6) {
    az = deg(Math.acos(Math.min(1, Math.max(-1, (Math.sin(lat) * Math.cos(zen) - Math.sin(decl)) / (Math.cos(lat) * Math.sin(zen))))));
    az = ha > 0 ? mod(az + 180, 360) : mod(540 - az, 360);
  }
  return { elevation_deg: elevation, azimuth_deg: az, phase: phaseOf(elevation) };
}

/** The light outside in one line, for the walk: the phase, where the sun stands, and whether the house's lamps burn. */
export function lightWords(utcMs: number, opts: { beyondTheLamps?: boolean } = {}): string {
  const sun = sunOverYard(utcMs);
  const e = Math.round(Math.abs(sun.elevation_deg));
  // A walk past where the house can be seen says so in its file (beyond_the_lamps): the same clock, without the yard or the lamps.
  // The phase has one name for both twilights (the lamps and the page's sky want no more). The words say which: before
  // noon the sun stands east of south and is coming up, so it's dawn.
  const twilight = sun.azimuth_deg < 180 ? "dawn" : "dusk";
  if (opts.beyondTheLamps) return `The light: ${sun.phase === "night" ? "dark" : sun.phase === "dusk" ? twilight : sun.phase} (the house's clock).`;
  switch (sun.phase) {
    case "day": return `The light: day outside, the sun ${e}° up over the yard (the house's clock).`;
    case "dusk": return `The light: ${twilight} outside, the sun ${e}° under the yard's horizon, and the house's lamps are lit (the house's clock).`;
    default: return `The light: night outside, and the house's lamps are lit (the house's clock).`;
  }
}
