/**
 * The island's weather ashore: the fog at Two Quills Cove and the river's colour in the cove, said to whoever
 * stands where each can be seen, in the island's own words (tools/island.ts fogOf / coveOf / liveLines' places). Previously these came
 * from the tick writing a live island file, which only keyboard walkers in a checkout read; the person's page reads the engine.
 * This kind fetches nothing: both readings are already in the world, the airport's visibility on the fog entity
 * (fog.ts) and the river gauge on the river's (river.ts). Ages are worked out at the moment you look, by island.ts's own rules,
 * so a reading too old reads as unread and never as current, and an unread one says so rather than drawing a clear day.
 */
import lighthouseWalk from "../../../../godot/data/walk/lighthouse.json";
import { agedWind } from "../../../../interaction/boat-laws.ts";
import { seasonOf } from "../../../../interaction/season.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import { bandOf, coveOf, FLOOD_CFS, fogOf, liveLines, RISEN_CFS } from "../../../../tools/island.ts";
import type { Ctx, Kind } from "../core.ts";

const COVE_XZ: readonly [number, number] = [-162.4, 2042.1];
const HOUSE_XZ: readonly [number, number] = [-9.6, -0.6]; // the house's roof lantern (world.js)
const DEFAULT_TOWER_XZ: readonly [number, number] = [575.585, 212.989];

function bearingDeg(from: readonly [number, number], to: readonly [number, number]): number {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  return Math.round(((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360) % 360;
}

/** Live compass bearings from Verdemere's headland to the house's roof lantern and the lighthouse's own site
 *  (godot/data/walk/lighthouse.json `site`, decoupled from chart.json). True both before
 *  and after the tower moves out to the sea cut's outer point (120, 1872). */
export function lighthouseBearing(siteOverride?: readonly [number, number]) {
  const raw = (lighthouseWalk as { site?: unknown }).site;
  const site: readonly [number, number] = siteOverride
    ?? (Array.isArray(raw) && raw.length >= 2 && typeof raw[0] === "number" && typeof raw[1] === "number"
      ? [raw[0], raw[1]]
      : DEFAULT_TOWER_XZ);
  const houseDeg = bearingDeg(COVE_XZ, HOUSE_XZ);
  const towerDeg = bearingDeg(COVE_XZ, site);
  const towerDistM = Math.round(Math.hypot(site[0] - COVE_XZ[0], site[1] - COVE_XZ[1]));
  const atOuterPoint = towerDistM < 800;
  return {
    houseDeg,
    towerDeg,
    towerDistM,
    atOuterPoint,
    label: `${houseDeg}° House lantern · ${towerDeg}° Lighthouse`,
  };
}

/** Where each line can be seen from, as the walk has always had them (liveLines' places), so ashore it's one rule. */
const [FOG_LINE, COVE_LINE] = liveLines(fogOf(null, 0), coveOf(null, 0));
const FOG_AT = new Set(FOG_LINE!.places);
const COVE_AT = new Set(COVE_LINE!.places);

/** The stored readings back into the shapes island.ts reads, so its rules (staleness, bands, words) aren't copied here. */
const asObservation = (r: { observed_at?: string; visibility_m?: number } | undefined) =>
  r ? { properties: { timestamp: r.observed_at, visibility: { value: r.visibility_m } } } : null;
const asGauge = (r: { observed_at?: string; cfs?: number | null } | undefined) =>
  r && r.cfs !== null && r.cfs !== undefined ? { value: { timeSeries: [{ values: [{ value: [{ value: String(r.cfs), dateTime: r.observed_at }] }] }] } } : null;

export const islandWeather: Kind = {
  kind: "island-weather",
  seeds: () => [{ id: "island-weather", room: "island", place: "shingle", data: {} }],
  holds(_e, viewer, ctx) {
    if (viewer.room !== "island") return undefined;
    const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
    const fogKey = bandOf(fog) ?? "unread";
    const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
    const coveKey = !cove.known || cove.cfs === null
      ? "unread"
      : cove.cfs >= FLOOD_CFS ? "flood" : cove.cfs >= RISEN_CFS ? "risen" : "low";
    return {
      island: fogKey,
      "island/fog": fogKey,
      "island/house-lantern": fogKey,
      "island/tower-light": fogKey,
      "island/cove-water": coveKey,
    };
  },
  describe(_e, viewer, ctx) {
    if (viewer.room !== "island") return undefined;
    const said: string[] = [];
    if (FOG_AT.has(viewer.place)) said.push(fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now).words);
    if (COVE_AT.has(viewer.place)) said.push(coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now).words);
    return said.length ? said.join(" ") : undefined;
  },
};

export default islandWeather;

const BEARING_ID = "island-bearing";

function sightBearing(ctx: Ctx): string {
  const step = seasonOf(ctx.now).step;
  const dark = sunOverYard(ctx.now).elevation_deg <= 0;
  const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
  const band = bandOf(fog);
  const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
  const windRaw = ctx.entity("wind")?.data?.reading;
  const wind = windRaw ? agedWind(windRaw, ctx.now) : null;
  const brg = lighthouseBearing();
  const towerSpot = brg.atOuterPoint ? "the outer point across the salt channel" : "the bar";

  const lines: string[] = [];
  if (!fog.known || !band) {
    lines.push(`Visibility hasn't been read lately; the chart's bearings stay ${brg.houseDeg}° north to the house's roof lantern and ${brg.towerDeg}° east of north to the lighthouse on ${towerSpot}, and your own eyes have to say whether either answers.`);
  } else if (band === "clear") {
    lines.push(step === "winter"
      ? `Clear winter air across two kilometres of ${dark ? "dark" : "cold"} open water: bearing ${brg.houseDeg}° north finds the house's yellow roof lantern sharp and steady, and ${brg.towerDeg}° east of north holds the lighthouse turning cleanly on ${towerSpot}.`
      : `Clear across two kilometres of open water: bearing ${brg.houseDeg}° north finds the house's yellow roof lantern, and ${brg.towerDeg}° east of north holds the lighthouse turning on ${towerSpot}.`);
  } else if (band === "haze") {
    lines.push(`Through coastal haze, bearing ${brg.houseDeg}° north still holds the house's roof lantern soft across the channel, with the stronger lighthouse beam turning plain at ${brg.towerDeg}°.`);
  } else if (band === "fog") {
    lines.push(`The house's roof lantern at ${brg.houseDeg}° is lost in the fog, yet the stronger lighthouse beam still breaks through at ${brg.towerDeg}° east of north — steer on the tower until you hear the bar.`);
  } else {
    lines.push(`Thick white over the channel: neither ${brg.houseDeg}° nor ${brg.towerDeg}° answers through the fog. Crossing home means holding the compass line by hand and trusting the surf and the stones on the sea floor.`);
  }

  if (cove.known && cove.cfs !== null) {
    if (cove.cfs >= FLOOD_CFS) lines.push(`The mainland river is in flood (${cove.cfs} cfs), pushing brown water all the way into the cove — expect heavy breaking water at the bar.`);
    else if (cove.cfs >= RISEN_CFS) lines.push(`The mainland river is up (${cove.cfs} cfs), sending a brown tongue past the bar.`);
    else lines.push(`The cove lies clear green (${cove.cfs} cfs on the mainland gauge), so the bar is running clean.`);
  } else {
    lines.push("The river gauge is unread, so the state of the river bar is unknown from here.");
  }

  if (wind?.known && wind.speed_kn !== null) {
    const kn = Math.round(wind.speed_kn);
    const a = kn === 8 || kn === 11 || kn === 18 || (kn >= 80 && kn <= 89) ? "An" : "A";
    lines.push(wind.speed_kn < 4
      ? `Air nearly still (${kn} kn): the channel holds its reflection cleanly.`
      : wind.speed_kn < 12
        ? `${a} ${kn} kn breeze combs the headland grass and puts light chop across the crossing.`
        : `A brisk ${kn} kn wind pulls across the headland — the two-kilometre pull home will ask for steady oars.`);
  }
  return lines.join(" ");
}

/** Taking a real bearing home from Verdemere Island's headland: joins live coastal visibility, mainland river bar flow,
 *  wind and season into one honest navigator's sight at 4° (house) and 22° (lighthouse). */
export const islandBearing: Kind = {
  kind: "bearing",
  seeds: () => [{ id: BEARING_ID, room: "island", place: "headland", data: {} }],
  share(_e, viewer) {
    if (viewer.page || viewer.room !== "island" || viewer.place !== "headland") return undefined;
    return { state: { name: "The headland sight" }, acts: ["sight"] };
  },
  verbs: {
    "bearing.sight": {
      seen: "none",
      keepAwake: false,
      why: "taking a bearing across the channel changes nothing",
      run(actor, _args, ctx) {
        if (actor.room !== "island" || actor.place !== "headland" || actor.carried_by) {
          return { ok: false, why: "climb to the headland above the cove to take a bearing home" };
        }
        return { ok: true, words: sightBearing(ctx) };
      },
    },
  },
};
