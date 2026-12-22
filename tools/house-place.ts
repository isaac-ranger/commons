/**
 * Where a house stands, found from one plain answer ("Portland, OR" or "45.52, -122.68"):
 *   - coordinates and time zone -> household.place { lat, lon, tz } (for the sun, clock, and sky anywhere on Earth)
 *   - in the US: nearest weather.gov observation station -> household.feeds.weather { station, source, visibility_source, wind_source }
 *   - in the US: nearest active USGS streamflow gauge (parameter_code=00060 via api.waterdata.usgs.gov OGC API) -> household.feeds.river { site, source }
 *
 * Called once during first `./house` start when the person chooses to answer; Enter skips everything and makes no
 * network calls. Read-only, public APIs, no keys required; only the place text or coordinates go out.
 */

import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GAUGE_STALE_MIN } from "./island.ts";

export type PlaceSpec = { lat: number; lon: number; tz: string };

export type HouseFeedsPatch = {
  weather?: { station: string; source: string; visibility_source: string; wind_source: string };
  river?: { site: string; source: string };
};

export type HousePlacePatch = {
  place: PlaceSpec;
  feeds?: HouseFeedsPatch;
};

export type HousePlaceLookup = {
  patch: HousePlacePatch;
  label: string;
  liveFeeds: Array<"wind" | "fog" | "river">;
  notes: string[];
};

const STATION_RE = /^[A-Z0-9]{3,6}$/;
const USGS_LOC_RE = /^USGS-(\d{6,15})$/;
const FRESH_MS = GAUGE_STALE_MIN * 60_000;
const UA = "commons-house-setup";
const TIMEOUT_MS = 12_000;

/** Round a coordinate to a tenth of a degree (~11 km), matching interaction/sun.ts, before storage or a coordinate lookup. City searches send the text as typed. */
export const roundTenth = (d: number): number => Math.round(d * 10) / 10 || 0;

const normalizeCoordText = (raw: string) => raw.trim().replace(/[\u2212\u2013\u2014]/g, "-");

/** Parse "lat, lon" (accepting leading +, Unicode minus, degree signs, N/S/E/W, or comma/semicolon/space) into
 *  coordinates rounded to a tenth of a degree, or null if invalid or not a coordinate pair. */
export function parseLatLon(raw: string): { lat: number; lon: number } | null {
  const s = normalizeCoordText(raw);
  const m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*([NnSs])?\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([EeWw])?$/);
  if (!m) return null;
  let lat = Number(m[1]), lon = Number(m[3]);
  const ns = m[2]?.toUpperCase(), ew = m[4]?.toUpperCase();
  if ((ns && (m[1]!.startsWith("-") || m[1]!.startsWith("+"))) || (ew && (m[3]!.startsWith("-") || m[3]!.startsWith("+")))) return null;
  if (ns === "S") lat = -lat;
  if (ew === "W") lon = -lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: roundTenth(lat), lon: roundTenth(lon) };
}

/** True when an unparsed input looks like numeric coordinates (so it must never be sent raw to city search). */
export function looksLikeCoordinates(raw: string): boolean {
  const s = normalizeCoordText(raw);
  if (!s) return false;
  if (s.includes("°") || /\d\.\d/.test(s)) return true;
  const nums = s.match(/[+-]?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return false;
  if (nums.some((n) => n.startsWith("+") || n.startsWith("-"))) return true;
  return /^[\s\d.+-,;:'"NSEWnsew]+$/.test(s);
}

/** Refuse recognizable addresses locally, before either city search (including a retry with the whole line).
 *  Address formats vary worldwide. Tell people what a search sends even with this check. */
export function placeProblem(raw: string): string | null {
  if (parseLatLon(raw)) return null;
  const s = normalizeCoordText(raw.normalize("NFKC"));
  // UK, Canadian and Dutch full postcodes can identify a street or less. A five-digit US ZIP is still a place.
  if (/\b(?:[a-z]{1,2}\d[\da-z]?\s*\d[a-z]{2}|gir\s*0aa|[a-z]\d[a-z][\s-]*\d[a-z]\d|\d{4}\s*[a-z]{2}|\d{5}-\d{4})\b/i.test(s)) {
    return "That looks like a full postcode. Please give a city or a pair of coordinates.";
  }
  if (looksLikeCoordinates(s)) return "Those look like coordinates, but I can't read them. Try 45.5, -122.7 or a city's name.";

  // Check whole components, so even a recognized town before or after an address stays local.
  // A number alone would also catch towns such as 29 Palms and 100 Mile House.
  const street = /\b(?:street|st|ave|avenue|rd|road|lane|ln|dr|drive|way|ct|court|pl|place|square|sq|blvd|boulevard|crescent|cres|terrace|ter|parkway|pkwy|hwy|highway|trail|trl|broadway|circle|cir|close|loop|row|alley|plaza|mews|run|rue|chemin|allée|impasse|via|calle|avenida|rua)\b|(?:straße|strasse|straat|weg)\b/i;
  const parts = s.split(/[,;\n]/).map((part) => part.trim().replace(/^(?:st|ste)\b\.?\s*(?=\p{L})/iu, ""));   // St. Paul 55101 is a town
  // Much of the world writes the house number last (Hauptstr. 5, Plaza Mayor 3): no list of street words reaches it, a short last number does.
  const houseNumber = /^\d{1,4}[a-z]?$/i;
  const numberedStreet = /\b(?:grove|gardens|hill|platz|piazza|gasse|allee|str)\b|(?:gasse|allee|platz|str|gata|gatan)\b/i;
  if (/\b(?:p\.?\s*o\.?\s*box|apt|apartment|flat|suite|unit)\.?\s*#?\s*\d|#\s*\d/i.test(s)
      || parts.some((part) => /\p{L}/u.test(part) && /\s\d{1,3}\s?[a-z]?$/i.test(part))
      || parts.some((part) => /\d/.test(part) && (numberedStreet.test(part) || /^\d+\s+\d+(?:st|nd|rd|th)\b/i.test(part)))
      || parts.some((part, i) => street.test(part) && (/\d/.test(part) || houseNumber.test(parts[i - 1] ?? "") || houseNumber.test(parts[i + 1] ?? "")))) {
    return "That looks like a street address. Please give a city or a pair of coordinates.";
  }
  return null;
}

/** Great-circle distance in km between two WGS84 points. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function validTz(tz: unknown): string | null {
  if (typeof tz !== "string" || !tz.trim()) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() });
    return tz.trim();
  } catch {
    return null;
  }
}

function cleanLabel(s: string, max = 72): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

/** Make an ALL-CAPS USGS site name readable ("WILLAMETTE RIVER AT PORTLAND, OR" -> "Willamette River at Portland, OR"). */
export function readableSiteName(raw: string): string {
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return "the river gauge";
  if (trimmed !== trimmed.toUpperCase()) return cleanLabel(trimmed, 64);
  const small = new Set(["at", "near", "nr", "abv", "blw", "above", "below", "of", "in", "on", "to", "by", "and"]);
  const words = trimmed.split(" ");
  const out = words.map((w, i) => {
    const lower = w.toLowerCase();
    if (i > 0 && small.has(lower)) return lower;
    const clean = w.replace(/[^A-Za-z]/g, "");
    if (clean.length === 2 && /^[A-Z]{2}$/.test(clean) && i === words.length - 1) return w; // keep trailing US state code (OR, CA, NY)
    return lower.replace(/(^|[-/(])([a-z])/g, (_, pre, ch) => pre + ch.toUpperCase());
  });
  return cleanLabel(out.join(" "), 64);
}

async function fetchJson(fetchImpl: typeof fetch, url: string, accept: string): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const r = await fetchImpl(url, {
      headers: { "User-Agent": UA, Accept: accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return { ok: false, status: r.status, data: null };
    return { ok: true, status: r.status, data: await r.json() };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/** Pick the nearest fresh USGS OGC API `latest-continuous` feature with a valid non-negative discharge reading. */
export function pickNearestGauge(ogc: any, lat: number, lon: number, nowMs: number = Date.now()): { site: string; km: number } | null {
  const list: any[] = Array.isArray(ogc?.features) ? ogc.features : [];
  let best: { site: string; km: number } | null = null;
  for (const feat of list) {
    const props = feat?.properties;
    const locId = props?.monitoring_location_id;
    const m = typeof locId === "string" ? locId.match(USGS_LOC_RE) : null;
    if (!m) continue;
    if (props?.parameter_code !== "00060" || props?.unit_of_measure !== "ft^3/s") continue;
    const coords = feat?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const gLon = Number(coords[0]), gLat = Number(coords[1]);
    if (!Number.isFinite(gLat) || !Number.isFinite(gLon)) continue;
    const rawVal = props?.value;
    if (typeof rawVal !== "number" && (typeof rawVal !== "string" || !rawVal.trim())) continue;
    const val = Number(rawVal);
    const t = typeof props?.time === "string" ? Date.parse(props.time) : NaN;
    if (!Number.isFinite(val) || val < 0 || !Number.isFinite(t)) continue;
    if (nowMs - t > FRESH_MS || t - nowMs > 5 * 60_000) continue;
    const km = distanceKm(lat, lon, gLat, gLon);
    if (!best || km < best.km) best = { site: m[1]!, km };
  }
  return best;
}

const US_STATES: Record<string, string> = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut",
  DE: "delaware", DC: "district of columbia", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois",
  IN: "indiana", IA: "iowa", KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts",
  MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada",
  NH: "new hampshire", NJ: "new jersey", NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota",
  OH: "ohio", OK: "oklahoma", OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota",
  TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont", VA: "virginia", WA: "washington", WV: "west virginia",
  WI: "wisconsin", WY: "wyoming", PR: "puerto rico",
};

function matchesQualifier(hit: any, qual: string): boolean {
  const q = qual.trim().toLowerCase();
  if (!q) return true;
  const expanded = US_STATES[q.toUpperCase()];
  const fields = [hit?.admin1, hit?.admin2, hit?.country, hit?.country_code]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.toLowerCase());
  return fields.some((f) => f === q || (expanded && f === expanded) || f.startsWith(q));
}

async function geocodePlace(input: string, fetchImpl: typeof fetch): Promise<any | null> {
  const parts = input.split(",").map((s) => s.trim()).filter(Boolean);
  const base = parts[0] ?? input;
  const quals = parts.slice(1);
  // When the person wrote "City, State" or "City, Country", search the city name directly and filter by the qualifier:
  // Open-Meteo's geocoder returns empty on many comma-qualified strings (e.g. "Washington, DC", "Portland, ME").
  if (quals.length) {
    const geo = await fetchJson(
      fetchImpl,
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(base)}&count=10&language=en&format=json`,
      "application/json",
    );
    const results: any[] = Array.isArray(geo.data?.results) ? geo.data.results : [];
    const matched = results.find((r) => quals.every((q) => matchesQualifier(r, q)));
    if (matched) return matched;
  }
  const geo = await fetchJson(
    fetchImpl,
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(input)}&count=5&language=en&format=json`,
    "application/json",
  );
  return Array.isArray(geo.data?.results) ? geo.data.results[0] ?? null : null;
}

/** Resolve a place name or "lat,lon" to { place, feeds } using Open-Meteo (when needed), weather.gov, and api.waterdata.usgs.gov.
 *  Returns null only if the input could not be resolved to coordinates at all. */
export async function lookupHousePlace(rawInput: string, fetchImpl: typeof fetch = fetch, nowMs: number = Date.now()): Promise<HousePlaceLookup | null> {
  const input = rawInput.trim();
  if (!input) return null;

  let lat: number, lon: number, tz: string | null = null, label = "", countryCode: string | null = null;
  const coords = parseLatLon(input);
  if (coords) {
    lat = coords.lat;
    lon = coords.lon;
    label = `${lat}, ${lon}`;
  } else if (placeProblem(input)) {
    return null;
  } else {
    const hit = await geocodePlace(input, fetchImpl);
    if (!hit || !Number.isFinite(hit.latitude) || !Number.isFinite(hit.longitude)) return null;
    lat = roundTenth(Number(hit.latitude));
    lon = roundTenth(Number(hit.longitude));
    tz = validTz(hit.timezone);
    countryCode = typeof hit.country_code === "string" ? hit.country_code.toUpperCase() : null;
    label = [hit.name, hit.admin1, hit.country].filter((x) => typeof x === "string" && x.trim()).join(", ") || `${lat}, ${lon}`;
  }

  const notes: string[] = [];
  const feeds: HouseFeedsPatch = {};
  const liveFeeds: Array<"wind" | "fog" | "river"> = [];

  // 1. US weather station via api.weather.gov/points/LAT,LON (rounded to a tenth of a degree; also supplies timeZone for US lat,lon)
  const points = await fetchJson(
    fetchImpl,
    `https://api.weather.gov/points/${lat.toFixed(1)},${lon.toFixed(1)}`,
    "application/geo+json",
  );
  const inUs = points.ok && !!points.data?.properties;
  if (inUs) {
    tz = tz ?? validTz(points.data.properties.timeZone);
    const stationsUrl = points.data.properties.observationStations;
    if (typeof stationsUrl === "string" && stationsUrl.startsWith("https://")) {
      const st = await fetchJson(fetchImpl, stationsUrl, "application/geo+json");
      const features: any[] = Array.isArray(st.data?.features) ? st.data.features : [];
      const first = features.find((f) => typeof f?.properties?.stationIdentifier === "string" && STATION_RE.test(f.properties.stationIdentifier));
      if (first) {
        const id: string = first.properties.stationIdentifier;
        const name = typeof first.properties.name === "string" && first.properties.name.trim() ? cleanLabel(first.properties.name, 56) : id;
        const srcLabel = name === id ? id : `${id} (${name})`;
        feeds.weather = {
          station: id,
          source: "weather.gov",
          visibility_source: cleanLabel(`${srcLabel} visibility`, 80),
          wind_source: cleanLabel(`${srcLabel} wind report`, 80),
        };
        liveFeeds.push("wind", "fog");
        notes.push(`Weather: ${srcLabel}`);
      } else {
        notes.push("No nearby weather.gov observation station answered; wind and fog stay unknown.");
      }
    }

    // 2. Nearest active USGS streamflow gauge (00060 via OGC API): try ±0.4° (~45 km), widen once to ±1.0° (~110 km)
    let gauge: { site: string; km: number } | null = null;
    for (const span of [0.4, 1.0]) {
      const w = Math.max(-180, lon - span).toFixed(1);
      const s = Math.max(-90, lat - span).toFixed(1);
      const e = Math.min(180, lon + span).toFixed(1);
      const n = Math.min(90, lat + span).toFixed(1);
      const u = await fetchJson(
        fetchImpl,
        `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?bbox=${w},${s},${e},${n}&parameter_code=00060&limit=200&f=json`,
        "application/geo+json, application/json",
      );
      if (u.ok) {
        gauge = pickNearestGauge(u.data, lat, lon, nowMs);
        if (gauge) break;
      }
    }
    if (gauge) {
      const loc = await fetchJson(
        fetchImpl,
        `https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items?id=USGS-${gauge.site}&f=json`,
        "application/geo+json, application/json",
      );
      const rawName = loc.data?.features?.[0]?.properties?.monitoring_location_name;
      const name = typeof rawName === "string" && rawName.trim() ? readableSiteName(rawName) : `USGS ${gauge.site}`;
      const source = name === `USGS ${gauge.site}` ? name : cleanLabel(`${name} (USGS ${gauge.site})`, 80);
      feeds.river = { site: gauge.site, source };
      liveFeeds.push("river");
      notes.push(`River: ${name} (USGS ${gauge.site}, ~${Math.round(gauge.km)} km away)`);
    } else {
      notes.push("No active USGS river gauge was found nearby; the river stays unread.");
    }
  } else {
    // Non-US (or weather.gov unreachable): still resolve timezone for raw lat,lon so sun/clock/sky work anywhere
    if (!tz) {
      const om = await fetchJson(
        fetchImpl,
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(1)}&longitude=${lon.toFixed(1)}&timezone=auto`,
        "application/json",
      );
      tz = validTz(om.data?.timezone);
    }
    if (points.status === 404 || (countryCode && countryCode !== "US")) {
      notes.push("Weather stations and river gauges are US-only for now; sun and sky are set, and wind and river stay unknown.");
    } else {
      notes.push("weather.gov didn't answer just now; sun and sky are set, and wind and river stay unknown.");
    }
  }

  const finalTz = tz ?? validTz(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";
  const patch: HousePlacePatch = {
    place: { lat, lon, tz: finalTz },
    ...(feeds.weather || feeds.river ? { feeds } : {}),
  };
  return { patch, label, liveFeeds, notes };
}

/** Parse a `feeds=wind,fog,river` (or legacy `feeds=live`) line from house.conf into env vars for the world service. */
export function feedEnvFromConf(confText: string | null): Record<string, string> {
  const m = confText?.match(/^feeds=([a-z,]+)$/m);
  if (!m) return {};
  const tokens = new Set(m[1]!.split(",").filter(Boolean));
  const out: Record<string, string> = {};
  if (tokens.has("live") || tokens.has("wind")) out.COMMONS_WORLD_WIND = "live";
  if (tokens.has("live") || tokens.has("fog")) out.COMMONS_WORLD_FOG = "live";
  if (tokens.has("live") || tokens.has("river")) out.COMMONS_WORLD_RIVER = "live";
  return out;
}

/** Write (or, with null, forget) household.place and household.feeds.{weather,river} in DIR/world/house.json atomically. */
export function applyHousePlace(dir: string, patch: HousePlacePatch | null): void {
  const file = join(dir, "world", "house.json");
  const house = JSON.parse(readFileSync(file, "utf8"));
  const hh = (house.household ??= {});
  if (patch === null) {
    delete hh.place;
    if (hh.feeds && typeof hh.feeds === "object") {
      delete hh.feeds.weather;
      delete hh.feeds.river;
      if (Object.keys(hh.feeds).length === 0) delete hh.feeds;
    }
  } else {
    hh.place = { lat: roundTenth(patch.place.lat), lon: roundTenth(patch.place.lon), tz: patch.place.tz };
    const prevFeeds = hh.feeds && typeof hh.feeds === "object" ? { ...hh.feeds } : {};
    if (patch.feeds?.weather) prevFeeds.weather = patch.feeds.weather; else delete prevFeeds.weather;
    if (patch.feeds?.river) prevFeeds.river = patch.feeds.river; else delete prevFeeds.river;
    if (Object.keys(prevFeeds).length) hh.feeds = prevFeeds; else delete hh.feeds;
  }
  const mode = existsSync(file) ? statSync(file).mode & 0o777 : 0o644;
  const tmp = `${file}.new-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(house, null, 1), { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, file);
}
