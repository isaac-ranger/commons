/** Verdemere's weather, as the island shows it: read when asked, each line saying its source and age, or "unread".
 *  `bun tools/island.ts`   the fog (configured airport visibility) and the cove's water (configured river gauge), in words
 *  `bun tools/island.ts --write`   the fog for the boat and the headset, and a NOTE line for each of the walk's two
 *                                  gauges that has stopped updating. The island's lines are the engine's island-weather kind,
 *                                  the walk's gauges its upriver kind (engine/src/world/kinds/island.ts, upriver.ts), so the
 *                                  person's page hears them too. The river room's gauge line is said at the lantern
 *                                  (engine/src/world/kinds/river.ts).
 *  `bun tools/island.ts --leg <edge>`   the fog's words for one open-water leg of the chart (godot/data/sea/chart.json, `fog_words`)
 *  `--obs <file>` / `--gauge <file>` / `--walk-gauges <file>` read a saved weather.gov observation / USGS reply instead of the network.
 *  `--write` also reads the two gauges on the walk up the river (the human behind this repository: "you can use them, but if you do, make it so you get
 *  a note if they don't update"), and prints a line starting NOTE: for each with no recent reading.
 *  Read-only, public, nothing from the house goes out. The fog decides what you can see, never where you can go. */
import { baseHouse } from "../interaction/base-house.ts";
import { houseFile } from "../interaction/keepers.ts";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type WalkGauge = { site: string; name: string; place: string; label?: string };
export type HouseFeeds = {
  weather: { station: string | null; url: string | null; source: string; visibility_source: string; wind_source: string };
  river: { site: string | null; url: string | null; source: string; walk: WalkGauge[]; walk_url: string | null };
};

const STATION_RE = /^[A-Z0-9]{3,6}$/;
const USGS_SITE_RE = /^\d{6,15}$/;
/** The latest observation for each series. Use station identifiers only, never the house coordinates. */
export function dischargeUrl(sites: readonly string[]): string | null {
  const unique = [...new Set(sites.filter(site => USGS_SITE_RE.test(site)))];
  if (!unique.length) return null;
  const ids = unique.map(site => `USGS-${site}`).join(",");
  return `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?monitoring_location_id=${ids}&parameter_code=00060&limit=100&f=json`;
}

const DEFAULT_OBS_SOURCE = "coastal visibility";
const DEFAULT_WIND_SOURCE = "coastal wind report";
const DEFAULT_GAUGE_SOURCE = "the river gauge";
const DEFAULT_WALK_GAUGES: readonly WalkGauge[] = [
  { site: "", name: "the creek gauge", place: "creek-mouth", label: "The tributary" },
  { site: "", name: "the bridge gauge", place: "gauge-bridge", label: "The upstream gauge" },
];

/** Read weather & river feed config strictly from `household.feeds` in the household file (via houseFile).
 *  Validates station (`^[A-Z0-9]{3,6}$`, matching tools/wind.ts) and USGS site ids (`^\d{6,15}$`) before
 *  forming any URL; unset or invalid ids keep URLs null (offline) and labels neutral. */
export function houseFeeds(env: Record<string, string | undefined> = process.env): HouseFeeds {
  let feeds: any = null;
  try {
    const f = houseFile({ env });
    feeds = f && existsSync(f) ? JSON.parse(readFileSync(f, "utf8"))?.household?.feeds : null;
  } catch { feeds = null; }

  const station = typeof feeds?.weather?.station === "string" && STATION_RE.test(feeds.weather.station) ? feeds.weather.station : null;
  const weatherSource = (typeof feeds?.weather?.source === "string" && feeds.weather.source.trim()) || "weather.gov";
  const visibilitySource = (typeof feeds?.weather?.visibility_source === "string" && feeds.weather.visibility_source.trim())
    || (station ? `${station} visibility` : DEFAULT_OBS_SOURCE);
  const windSource = (typeof feeds?.weather?.wind_source === "string" && feeds.weather.wind_source.trim())
    || (station ? `${station} wind report` : DEFAULT_WIND_SOURCE);

  const riverSite = typeof feeds?.river?.site === "string" && USGS_SITE_RE.test(feeds.river.site) ? feeds.river.site : null;
  const riverSource = (typeof feeds?.river?.source === "string" && feeds.river.source.trim()) || DEFAULT_GAUGE_SOURCE;
  const rawWalk = Array.isArray(feeds?.river?.walk) && feeds.river.walk.length ? feeds.river.walk : DEFAULT_WALK_GAUGES;
  const walk: WalkGauge[] = rawWalk.map((g: any) => ({
    site: typeof g?.site === "string" && USGS_SITE_RE.test(g.site) ? g.site : "",
    name: typeof g?.name === "string" && g.name.trim() ? g.name.trim() : "the river gauge",
    place: typeof g?.place === "string" ? g.place.trim() : "",
    ...(typeof g?.label === "string" && g.label.trim() ? { label: g.label.trim() } : {}),
  }));
  const walkSites = walk.map((g) => g.site).filter(Boolean);

  return {
    weather: {
      station,
      url: station ? `https://api.weather.gov/stations/${station}/observations/latest` : null,
      source: weatherSource,
      visibility_source: visibilitySource,
      wind_source: windSource,
    },
    river: {
      site: riverSite,
      url: riverSite ? dischargeUrl([riverSite]) : null,
      source: riverSource,
      walk,
      walk_url: dischargeUrl(walkSites),
    },
  };
}

export const WALK_GAUGES: readonly WalkGauge[] = DEFAULT_WALK_GAUGES;
export const GAUGE_SOURCE = DEFAULT_GAUGE_SOURCE;
export const GAUGE_URL = "";
export const walkGauges = (env = process.env): WalkGauge[] => houseFeeds(env).river.walk;
export const gaugeSource = (env = process.env): string => houseFeeds(env).river.source;
export const gaugeUrl = (env = process.env): string | null => houseFeeds(env).river.url;

const OBS_STALE_MIN = 120; // as wind.ts and the rain feed
export const GAUGE_STALE_MIN = 180; // as the gauge watch: USGS posts in batches, up to an hour late
const LANTERN_M = 2000; // the headland to the house's lantern (chart.json: the cove lies ~2 km from the berth)
// The tower's light outlasts the lantern though it stands as far off (1.97 km). Allard's law, night threshold
// 2e-7 lux (IALA E-200): a small 10-nautical-mile harbour light (about 1400 cd) reaches 1.97 km down to about 790 m of
// visibility, about 850 m through its best pane, the transmission assumed, not measured. Airport reports step 805 m, then
// 1207 m, so anything between reads alike, and the old 1000 m band edge serves: no new band.
const LAMP_M = 1000;
const HAZE_M = 8000; // fog on the heights and drifting; above this the island is called clear
export const RISEN_CFS = 30; // the river room's own "risen"
export const FLOOD_CFS = 300;
const FOG_USUAL = "The usual white bank on the island's heights.";
const COVE_USUAL = "The cove's usual clear green.";
// The fog reading itself (not its words) for the boat: boat.ts ages it with fogOf, so one rule.
const WORLD = process.env.ISLAND_WORLD ?? join(import.meta.dir, "..", "world");

export type Reading = { known: boolean; source: string; observed_at: string | null; age_min: number | null; words: string; said: string };
export type Fog = Reading & { visibility_m: number | null; lantern_seen: boolean | null; lamp_seen: boolean | null };
export type FogBand = "clear" | "haze" | "fog" | "thick";
export type Cove = Reading & { cfs: number | null };

const ageOf = (at: string | null, nowMs: number) => (at && !isNaN(Date.parse(at)) ? Math.round((nowMs - Date.parse(at)) / 60000) : null);

export function fogOf(obs: any, nowMs: number, source = houseFeeds().weather.visibility_source): Fog {
  const p = obs?.properties ?? {};
  const at = typeof p.timestamp === "string" ? p.timestamp : null;
  const age = ageOf(at, nowMs);
  const m = typeof p.visibility?.value === "number" ? p.visibility.value : null;
  const base = { source, observed_at: at, age_min: age, visibility_m: m };
  if (age === null || age > OBS_STALE_MIN || m === null)
    return { ...base, known: false, lantern_seen: null, lamp_seen: null, said: FOG_USUAL, words: `The fog is unread (${source} is ${age === null ? "missing" : `${age} minutes old`}); the island keeps its usual white bank on the heights.` };
  const tail = ` (${source}: ${(m / 1609.34).toFixed(1)} miles, ${age} minutes ago)`;
  const words = m < LAMP_M ? "Thick fog: from the shingle the quills are grey shapes, and from the headland both lights are lost, the house's lantern and the tower's. No bearing home by eye."
    : m < LANTERN_M ? "Fog down over the cove. From the headland the house's lantern shows only now and then, too faint to steer by, while to the north-east across the channel the tower's light still comes through."
    : m < HAZE_M ? "Fog on the island's heights and drifting over the water; from the headland the house's lantern is plain, and the tower's light turns to the north-east across the channel."
    : "Clear: the fog has drawn back to the island's crown, and the house's lantern is sharp across the water, with the tower's light turning to the north-east on the outer point.";
  return { ...base, known: true, lantern_seen: m >= LANTERN_M, lamp_seen: m >= LAMP_M, said: words, words: words + tail };
}

export function bandOf(fog: Fog): FogBand | null {
  const m = fog.visibility_m;
  if (!fog.known || m === null) return null;
  return m < LAMP_M ? "thick" : m < LANTERN_M ? "fog" : m < HAZE_M ? "haze" : "clear";
}

/** What one open-water leg looks like in this fog: the chart's `fog_words`, the same reading that speaks ashore, so a clear
 *  crossing and a fog crossing are different trips over the same water. A leg with no such words (the river, the channel)
 *  answers null. An unread fog is said so, never drawn as clear. boat.ts says it at cast-off, from world/fog.json. */
export function legWords(edge: { name: string; bearing?: number; fog_words?: Record<FogBand, string> } | undefined, fog: Fog): string | null {
  if (!edge?.fog_words) return null;
  const band = bandOf(fog);
  return band ? edge.fog_words[band] : `The fog is unread, so this is only the chart: ${edge.name}, ${edge.bearing}°.`;
}

/** Today's USGS replies are GeoJSON. Older saved replies and the house's own stored readings
 * still use timeSeries. A missing primary must never borrow the first upstream gauge. */
function discharge(raw: any, site: string | null, nowMs: number, primary: boolean): { cfs: number | null; at: string | null } {
  let newest = -Infinity, cfs: number | null = null, at: string | null = null;
  function consider(value: unknown, time: unknown) {
    if (typeof time !== "string" || (typeof value !== "number" && (typeof value !== "string" || !value.trim()))) return;
    const n = Number(value), ms = Date.parse(time);
    if (!Number.isFinite(n) || n < 0 || !Number.isFinite(ms) || ms <= newest || ms > nowMs + 5 * 60_000) return;
    newest = ms; cfs = n; at = time;
  }
  if (Array.isArray(raw?.features)) {
    for (const f of raw.features) {
      const p = f?.properties;
      if (!site || p?.monitoring_location_id !== `USGS-${site}` || p.parameter_code !== "00060" || p.unit_of_measure !== "ft^3/s") continue;
      consider(p.value, p.time);
    }
  } else if (Array.isArray(raw?.value?.timeSeries)) {
    const series: any[] = raw.value.timeSeries;
    const anonymous = primary && series.length === 1 && series[0]?.sourceInfo?.siteCode?.[0]?.value === undefined;
    for (const s of series) {
      if (!anonymous && (!site || s?.sourceInfo?.siteCode?.[0]?.value !== site)) continue;
      const values = s?.values?.[0]?.value;
      if (Array.isArray(values)) for (const v of values) consider(v?.value, v?.dateTime);
    }
  }
  return { cfs, at };
}

export function coveOf(usgs: any, nowMs: number, source?: string): Cove {
  const river = houseFeeds().river;
  source ??= river.source;
  const { cfs, at } = discharge(usgs, river.site, nowMs, true);
  const age = ageOf(at, nowMs);
  const base = { source, observed_at: at, age_min: age, cfs };
  if (cfs === null || age === null || age > GAUGE_STALE_MIN)
    return { ...base, known: false, said: COVE_USUAL, words: `The cove's water is unread (${source} is ${age === null ? "missing" : `${age} minutes old`}); it shows its usual clear green.` };
  const tail = ` (${source}: ${cfs} cfs, ${age} minutes ago)`;
  const words = cfs < RISEN_CFS ? "The cove is clear green over sand; the river is low, and none of it reaches this far."
    : cfs < FLOOD_CFS ? "A brown tongue of river water has come out past the bar and into the cove, edged sharp against the green."
    : "The whole cove runs brown with the river, sticks and leaves riding it, and the bar behind you is breaking.";
  return { ...base, known: true, said: words, words: words + tail };
}

/** visit's live lines (tools/visit.ts): the words without their source tail, since visit adds the source and the age it
 *  works out itself. A reading with a time but too old goes in with that time, so visit says "stale"; one with no time
 *  goes in with none, so visit says "unread". Nothing is dropped, so a quiet file is never mistaken for a clear sky. */
export function liveLines(fog: Fog, cove: Cove) {
  return [
    { words: fog.said, source: fog.source, observed_at: fog.observed_at ?? "", places: ["shingle", "headland", "fog-path"], stale_min: OBS_STALE_MIN },
    { words: cove.said, source: cove.source, observed_at: cove.observed_at ?? "", places: ["shingle", "tideline", "headland"], stale_min: GAUGE_STALE_MIN },
  ];
}

/** Where indigo stops carrying to the island, on guessed transmissions: a guess, not a measurement. The engine's lamp kind reads it. */
export const INDIGO_M = 1300;

/** The river room's one window, in its own words: the same gauge reading,
 *  for visit, where you can see the water and the jetty lantern. The headset reads the gauge itself every 15 minutes;
 *  this is the walk's copy, aged by visit like any line. A gauge with no reading goes in timeless, so visit says
 *  "unread" and never draws a dry river or a full one from nothing. */
export function riverLines(cove: Cove) {
  const sound = (cfs: number) => cfs < 2 ? "barely a sound over the stones" : cfs < RISEN_CFS ? "a steady murmur"
    : cfs < FLOOD_CFS ? "a rushing, brown and quick" : "a roar under the planks";
  const words = cove.known && cove.cfs !== null
    ? `The jetty lantern burns warm: the water under the bridge is the real river's, ${cove.cfs} cubic feet a second. It sounds like ${sound(cove.cfs)}.`
    : "The jetty lantern burns cool and dim: the room has no recent reading, so the water isn't the real river.";
  return [{ words, source: cove.source, observed_at: cove.known ? cove.observed_at ?? "" : "", places: ["south-end", "mid-bridge", "bank"], stale_min: GAUGE_STALE_MIN }];
}

export type Flow = { site: string; name: string; place: string; label?: string; known: boolean; cfs: number | null; observed_at: string | null; age_min: number | null };

/** One walk gauge out of a USGS reply that may hold several. Old, empty or missing is not known, by the same rule as the cove. */
export function flowOf(usgs: any, g: WalkGauge, nowMs: number): Flow {
  if (!g.site) return { ...g, known: false, cfs: null, observed_at: null, age_min: null };
  const { cfs, at } = discharge(usgs, g.site, nowMs, false);
  const age = ageOf(at, nowMs);
  return { ...g, known: cfs !== null && age !== null && age <= GAUGE_STALE_MIN, cfs, observed_at: at, age_min: age };
}

/** The walk's live lines. A gauge with no recent reading goes in timeless, so visit says "unread" and never draws a number from nothing. */
export function upriverLines(flows: Flow[]) {
  return flows.map((f) => {
    const trib = f.label ?? "The tributary";
    return {
      words: f.known
        ? f.place === "gauge-bridge" ? `The window in the box reads ${f.cfs} cubic feet a second.` : `${trib} is running ${f.cfs} cubic feet a second.`
        : f.place === "gauge-bridge" ? "The window in the box shows nothing recent." : `${trib}'s gauge has no recent reading.`,
      source: f.site ? `USGS ${f.site}, ${f.name}` : f.name, observed_at: f.known ? f.observed_at ?? "" : "", places: [f.place], stale_min: GAUGE_STALE_MIN,
    };
  });
}

/** A note if configured gauges stop updating. One line per gauge with no recent reading, printed at every --write, so it
 *  stays in front of the tick until the gauge comes back. */
export function gaugeNotes(flows: Flow[]) {
  return flows.filter((f) => f.site && !f.known).map((f) =>
    `NOTE: ${f.name} (USGS ${f.site}) isn't updating: ${f.age_min === null ? "no reading came back" : `its last reading is ${f.age_min} minutes old`}. The walk says unread there.`);
}

async function get(url: string | null, accept: string): Promise<any> {
  if (!url) return null;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "commons3d-island", Accept: accept }, signal: AbortSignal.timeout(20000) });
    return r.ok ? await r.json() : null;
  } catch { return null; } // unread is said so, never guessed
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const feeds = houseFeeds();
  const load = async (flag: string, url: string | null, accept: string) => {
    const i = args.indexOf(flag);
    if (i < 0) return get(url, accept);
    const path = args[i + 1];
    if (!path || path.startsWith("--")) throw new Error(`${flag} needs a saved reply file`);
    return JSON.parse(readFileSync(path, "utf8"));
  };
  const obs = await load("--obs", feeds.weather.url, "application/geo+json");
  const gauge = await load("--gauge", feeds.river.url, "application/json");
  const now = Date.now();
  const fog = fogOf(obs, now), cove = coveOf(gauge, now);
  const leg = args.indexOf("--leg");
  if (leg >= 0) {
    const chart = JSON.parse(readFileSync(baseHouse().seaChart, "utf8"));
    const name = args[leg + 1];
    if (!name || name.startsWith("--")) throw new Error("--leg needs a leg name");
    console.log(legWords(chart.edges[name], fog) ?? `${name} has no words for the fog.`);
    process.exit(0);
  }
  for (const r of [fog, cove]) console.log(r.words);
  if (args.includes("--write")) {
    // The walk's two gauges are the engine's upriver kind now (engine/src/world/kinds/upriver.ts); they're still asked here
    // to print a NOTE line if a configured gauge stops updating, so nothing is written for visit any more.
    const walkReply = await load("--walk-gauges", feeds.river.walk_url, "application/json");
    const flows = feeds.river.walk.map((g) => flowOf(walkReply, g, now));
    for (const note of gaugeNotes(flows)) console.log(note);
    const fogPath = join(WORLD, "fog.json"), fogTmp = `${fogPath}.${process.pid}.tmp`;
    writeFileSync(fogTmp, JSON.stringify({ source: fog.source, observed_at: fog.observed_at, visibility_m: fog.visibility_m }, null, "\t") + "\n");
    renameSync(fogTmp, fogPath);
    console.log(`(written for the boat: ${fogPath})`);
  }
}
