/** The voyage's wind: the household's weather station's latest report, read when asked, and what it does to a boat. The station is
 *  the household's to name (household.feeds.weather: station, and wind_source, the words the house says for it); a house that names
 *  none reads no wind, and says so.
 *  `bun tools/wind.ts`                 the wind now, as JSON (known false when the report is missing or over two hours old)
 *  `bun tools/wind.ts sail <heading>`  the same, plus the boat's speed on that heading (degrees, the way the bow points)
 *  `--from <file>` reads a saved weather.gov observation instead of the network (tests, and a seat with no way out).
 *  Read-only, public, nothing from the house goes out. Rule in words: research/agent-layer/WIND.md. */
import { readFileSync } from "node:fs";
import { houseFile } from "../interaction/keepers.ts";

/** Where this house reads its wind: the household's station on weather.gov, and the words it says for the report; or none. */
export function windStation(env: Record<string, string | undefined> = process.env): { url: string | null; source: string | null } {
  let w: any = null;
  try { const f = houseFile({ env }); w = f ? JSON.parse(readFileSync(f, "utf8"))?.household?.feeds?.weather : null; } catch { w = null; }
  const station = typeof w?.station === "string" && /^[A-Z0-9]{3,6}$/.test(w.station) ? w.station : null;
  if (!station) return { url: null, source: null };
  const words = typeof w?.wind_source === "string" && w.wind_source.trim() ? w.wind_source.trim().slice(0, 80) : `the ${station} station's wind report`;
  return { url: `https://api.weather.gov/stations/${station}/observations/latest`, source: words };
}
const STALE_MIN = 120;
const KN_PER_KMH = 0.539957;
const HULL_KN = 6.0; // the Verdemere is a small skiff; no wind drives her past this
const CALM_KN = 2.0; // below this the sail hangs
const HARBOUR_KN = 30.0; // above this the harbour keeps her in
const ROW_KN = 2.0; // at the oars: an unread wind, or no wind, is rowed, never guessed (BOAT.md)

export type Wind = { known: boolean; source: string; observed_at: string | null; age_min: number | null;
  from_deg: number | null; speed_kn: number | null; gust_kn: number | null; words: string };

export function windOf(obs: any, nowMs: number, SOURCE: string | null = windStation().source): Wind {
  const p = obs?.properties ?? {};
  const at = typeof p.timestamp === "string" ? p.timestamp : null;
  const age = at ? Math.round((nowMs - Date.parse(at)) / 60000) : null;
  const kn = (v: any) => (typeof v?.value === "number" ? Math.round(v.value * KN_PER_KMH * 10) / 10 : null);
  const speed = kn(p.windSpeed), gust = kn(p.windGust);
  const from = typeof p.windDirection?.value === "number" && speed !== 0 ? p.windDirection.value : null; // a calm reports 0°, and comes from nowhere
  // No station names where to read it, and no report was handed in: unknown, and why. A report handed in (a saved one, a test's,
  // the world's feed) is read whoever named it.
  if (SOURCE === null && !obs) return { known: false, source: "no weather station", observed_at: null, age_min: null, from_deg: null, speed_kn: null, gust_kn: null,
    words: "The wind is unknown: this house names no weather station. No crossing should guess it." };
  SOURCE ??= "the weather report";
  const base = { source: SOURCE, observed_at: at, age_min: age, from_deg: from, speed_kn: speed, gust_kn: gust };
  if (age === null || !Number.isFinite(age) || age < -5 || age > STALE_MIN || speed === null)
    return { ...base, known: false, words: `The wind is unknown: ${SOURCE} is ${at && Number.isFinite(age) && age! >= -5 ? `${age} minutes old` : at ? "unreadable" : "missing"}. No crossing should guess it.` };
  const dir = from === null ? "variable" : `from the ${compass(from)}`;
  const g = gust ? `, gusting ${gust}` : "";
  const ago = age < 1 ? "just now" : age === 1 ? "1 minute ago" : `${age} minutes ago`; // a station's clock a little ahead is now
  return { ...base, known: true, words: speed === 0 ? `Calm, per ${SOURCE} ${ago}.` : `${speed} knots ${dir}${g}, per ${SOURCE} ${ago}.` };
}

/** The boat's speed in knots on a heading, from the wind. Angle off the wind decides the point of sail. */
export function sail(w: Wind, heading: number): { speed_kn: number; point: string; words: string } {
  if (!w.known || w.speed_kn === null) return { speed_kn: ROW_KN, point: "rowing", words: `The wind is unread, so she goes at the oars: about ${ROW_KN} knots.` };
  if (w.speed_kn > HARBOUR_KN) return { speed_kn: 0, point: "harboured", words: `${w.speed_kn} knots is too much for a skiff; the harbour keeps her in.` };
  if (w.speed_kn < CALM_KN) return { speed_kn: ROW_KN, point: "becalmed", words: `Hardly a breath of wind; the sail hangs, so she goes at the oars: about ${ROW_KN} knots.` };
  if (w.from_deg === null) return { speed_kn: Math.min(HULL_KN, w.speed_kn * 0.4), point: "fitful", words: "The wind keeps shifting; she makes slow, uneven way." };
  const off = Math.abs(((heading - w.from_deg + 540) % 360) - 180); // 0 = bow into the wind, 180 = wind dead astern
  const [point, k] = off < 45 ? ["in irons", 0] : off < 60 ? ["close-hauled", 0.45] : off < 110 ? ["reaching", 0.6]
    : off < 150 ? ["broad reach", 0.55] : ["running", 0.45];
  const speed = Math.round(Math.min(HULL_KN, w.speed_kn * k) * 10) / 10;
  const words = k === 0 ? `Heading ${heading}°, she points too close to the wind and stalls; bear away or tack.`
    : `Heading ${heading}°, ${point}: about ${speed} knots.`;
  return { speed_kn: speed, point, words };
}

export function compass(deg: number): string {
  const names = ["north", "north-northeast", "northeast", "east-northeast", "east", "east-southeast", "southeast", "south-southeast",
    "south", "south-southwest", "southwest", "west-southwest", "west", "west-northwest", "northwest", "north-northwest"];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const fi = args.indexOf("--from");
  let obs: any = null;
  const station = windStation();
  if (fi >= 0) obs = JSON.parse(readFileSync(args[fi + 1], "utf8"));
  else if (station.url) {
    try {
      const r = await fetch(station.url, { headers: { "User-Agent": "commons3d-wind", Accept: "application/geo+json" }, signal: AbortSignal.timeout(20000) });
      if (r.ok) obs = await r.json();
    } catch { /* unread is unknown, said so below */ }
  }
  const w = windOf(obs, Date.now(), station.source ?? (fi >= 0 ? "the saved report" : null));
  const si = args.indexOf("sail");
  if (si >= 0) {
    const h = Number(args[si + 1]);
    if (!Number.isFinite(h)) throw new Error("Usage: bun tools/wind.ts sail <heading in degrees>");
    console.log(JSON.stringify({ wind: w, boat: sail(w, ((h % 360) + 360) % 360) }));
  } else console.log(JSON.stringify(w));
}
