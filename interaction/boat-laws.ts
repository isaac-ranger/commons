/**
 * The Verdemere's laws: how she sails, how the oars land, what she says of herself. They read no file,
 * hold no lock and know no process. Whoever keeps her hands in a chart, the time and what the wind and fog last said: `tools/boat.ts`
 * from its files, the engine from its rows. The laws themselves came out of `tools/boat.ts` whole, as `Rules` came away from its file.
 */
import { homeZone } from "./house-clock.ts";
import { sail as pointOfSail, type Wind as Reading } from "../tools/wind.ts";
import { legWords, type Fog, type FogBand } from "../tools/island.ts";

export type Place = { name: string; words?: string; berth?: boolean; landing?: boolean; shore?: string }; // shore: the ground she lies against, a walk place
export type Edge = { from: string; to: string; name: string; bearing?: number; metres: number; through_bridge?: boolean;
  oars?: boolean; fog_words?: Record<FogBand, string> }; // oars: a river or channel too narrow to sail; rowed whatever the wind
export type Chart = { version: number; home: string; places: Record<string, Place>; edges: Record<string, Edge> };
export type Wind = Reading | null; // null = no reading at all
export type Stroke = { of: number; done: number; pulled: string[]; shipped: string[]; last_ms: number | null;
  joined?: Record<string, number> }; // when a seat took its place on this leg mid-row (relieve, the helm): its own clock starts there
export type Leg = { edge: string; started_ms: number; speed_ms: number; wind: Wind; back?: boolean; rowed?: boolean; trimmed?: boolean; // trimmed: her wind was re-read under way (trim)
  rowing_why?: string | null; stroke?: Stroke }; // why she's at the oars on this leg, in words, so the next seat never has to guess
export type State = {
  version: number; at: string | null; leg: Leg | null; tied: boolean; bridge: "lowered" | "raised"; alongside: boolean;
  people: Record<string, "aboard" | "ashore">; bound_for: { place: string; by: string } | null;
  last: { by: string; t: string; act: string } | null;
  arrived?: { place: string; ms: number } | null; // came in on her own, at the end of a leg; cleared by the next move
  voyage?: { to: string; by: string; t: string } | null; // where the whole voyage is going, set by course-for; not the leg's end
  helm?: { by: string; since: string } | null; // who last steered her (course, return, sail), and since when
};
export type BoatEnv = { chart: Chart; now: () => number; wind: () => Wind; fog: () => Fog };
/** A move she refuses: the words say why, and nothing changed. */
export class Refused extends Error {}

const STROKE_M = 100; // one stroke of the whole crew on an oars leg: the channel is 1, the river reach 6
const RELIEVE_MIN = 15; // an oar that has held a stroke up this long may be relieved by any seat (long enough for a compaction, short enough for a person at a table)
const WIND_STALE_MIN = 120; // as the rain feed and wind.ts: older than two hours is unread
const MS_PER_KN = 0.514444;
/** Crossing law: only the Verdemere reaches the island; she requires at least 2 outbound and carries up to 6. */
export const VERDEMERE_MIN_CREW = 2;
export const VERDEMERE_MAX_CREW = 6;
const iso = (ms: number) => new Date(ms).toISOString();
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: homeZone() });

/** The wind as last read, with its age worked out now from the reading's own time (never the age it was saved with). */
export function agedWind(w: Reading, nowMs: number): Reading { // never null: it ages the reading it was given
  const t = w.observed_at ? Date.parse(w.observed_at) : NaN;
  const age = isNaN(t) ? null : Math.round((nowMs - t) / 60000);
  const known = w.known && age !== null && age <= WIND_STALE_MIN && w.speed_kn !== null;
  return { ...w, age_min: age, known };
}

export function boatLaws(env: BoatEnv) {
  const { chart, now, wind, fog: fogNow } = env;
  const isEnd = (id: string) => !!(chart.places[id]?.berth || chart.places[id]?.landing); // marks are passed, ends are reached
  /** The first edge of the shortest way (by metres) from `from` to `to`, or null. */
  function nextLeg(from: string, to: string): string | null {
    if (from === to) return null;
    const dist: Record<string, number> = { [from]: 0 }, first: Record<string, string> = {};
    const todo = new Set([from]);
    while (todo.size) {
      const u = [...todo].reduce((a, b) => (dist[a] <= dist[b] ? a : b));
      todo.delete(u);
      if (u === to) return first[u] ?? null;
      for (const [id, e] of Object.entries(chart.edges)) {
        if (e.from !== u || e.to === u) continue;
        const d = dist[u] + e.metres;
        if (dist[e.to] === undefined || d < dist[e.to]) { dist[e.to] = d; first[e.to] = u === from ? id : first[u]; todo.add(e.to); }
      }
    }
    return null;
  }
  /** The whole way from `from` to `to`, edge by edge, by following nextLeg. */
  function route(from: string, to: string): string[] {
    const legs: string[] = [];
    let at = from;
    while (at !== to && legs.length < 50) { const n = nextLeg(at, to); if (!n) break; legs.push(n); at = chart.edges[n].to; }
    return legs;
  }
  /** Where she'll be when this leg ends (or is now). */
  const placeNowOrNext = (s: State) => (s.leg ? legEnd(s.leg) : s.at!);
  function done(s: State): boolean {
    if (!s.voyage || s.leg || s.at !== s.voyage.to) return false;
    return chart.places[s.at].berth ? s.tied : s.alongside;
  }

  function fresh(): State {
    return { version: 0, at: chart.home, leg: null, tied: true, bridge: "lowered", alongside: true, people: {},
      bound_for: null, last: null };
  }

  const windWords = (w: Wind) => !w ? "no wind reading (she's rowed)"
    : !w.known ? `${w.source} too old or missing (she's rowed)`
    : `${w.speed_kn === 0 ? "calm" : `${w.speed_kn} kn from ${w.from_deg ?? "a shifting direction"}${w.from_deg === null ? "" : "°"}`}, ${w.source}, read ${ago(Date.parse(w.observed_at!))}`;
  const unread: Reading = { known: false, source: "no wind reading", observed_at: null, age_min: null, from_deg: null, speed_kn: null, gust_kn: null, words: "" };
  /** Point of sail (wind.ts): speed in m/s on this edge, and its words. An oars edge is rowed, as unread wind is. */
  function speedOn(w: Wind, e: Edge) {
    if (e.oars) { const r = pointOfSail(unread, 0); return { ms: r.speed_kn * MS_PER_KN, point: "rowing", words: `${e.name[0].toUpperCase()}${e.name.slice(1)} is too narrow to sail, so she's rowed: about ${r.speed_kn} knots.` }; }
    const p = pointOfSail(w ?? unread, e.bearing ?? 0);
    return { ms: p.speed_kn * MS_PER_KN, point: p.point, words: p.words };
  }
  function ago(ms: number): string {
    const m = Math.round((now() - ms) / 60000);
    return m <= 0 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
  }

  /** Where the leg has got to, now: worked out from when it began, never stored. */
  function progress(s: State): { fraction: number; arrived_ms: number | null } {
    if (!s.leg) return { fraction: 0, arrived_ms: null };
    const k = s.leg.stroke;
    if (k) return { fraction: Math.min(1, k.done / k.of), arrived_ms: k.done >= k.of ? k.last_ms : null }; // the crew, not the clock
    const e = chart.edges[s.leg.edge];
    const end = s.leg.started_ms + (e.metres / s.leg.speed_ms) * 1000;
    if (now() >= end) return { fraction: 1, arrived_ms: end }; // by the clock, the same sum her wake is the ceiling of: worked through the fraction, a turned-back leg came to a hair under 1 at its own wake, and she slept on the water
    const done = ((now() - s.leg.started_ms) / 1000) * s.leg.speed_ms;
    return { fraction: Math.min(1, done / e.metres), arrived_ms: null };
  }
  /** Where a leg ends: its far end, or where it began if she turned back. */
  const legEnd = (l: Leg) => (l.back ? chart.edges[l.edge].from : chart.edges[l.edge].to);
  /** Who this stroke waits on: everyone aboard with an oar out. */
  const crew = (s: State) => Object.entries(s.people).filter(([n, v]) => v === "aboard" && !s.leg?.stroke?.shipped.includes(n)).map(([n]) => n);
  const waitingOn = (s: State) => crew(s).filter((n) => !s.leg!.stroke!.pulled.includes(n));
  /** A stroke lands when every oar out has pulled; it carries her 100 m, and the last one brings her in. */
  function landStroke(s: State): { s: State; landed: boolean } {
    const k = s.leg!.stroke!;
    if (!k.pulled.length || waitingOn(s).length) return { s, landed: false };
    return { s: { ...s, leg: { ...s.leg!, stroke: { ...k, done: k.done + 1, pulled: [], last_ms: now() } } }, landed: true };
  }

  function where(s: State): string {
    if (!s.leg) return s.at!;
    const p = progress(s);
    return p.arrived_ms ? legEnd(s.leg) : `${s.leg.edge}@${(s.leg.back ? 1 - p.fraction : p.fraction).toFixed(2)}`;
  }
  function sighted(s: State): string[] {
    const here = s.leg ? [chart.edges[s.leg.edge].from, chart.edges[s.leg.edge].to] : [s.at!];
    return [...new Set(here)].map((id) => chart.places[id].name);
  }
  /** Settle a finished leg into "at the far end", so moves see where she really is. */
  function settle(s: State): State {
    const p = progress(s);
    if (s.leg && p.arrived_ms) return { ...s, at: legEnd(s.leg), leg: null, alongside: false, arrived: { place: legEnd(s.leg), ms: p.arrived_ms } };
    return s;
  }

  function entry(s: State, act: string, outcome: object, by: string, version: number, why: string | null = null) {
    const w = s.leg?.wind ?? wind();
    return { t: iso(now()), version, where: where(s), heading: s.leg ? chart.edges[s.leg.edge].bearing ?? null : null,
      sail: s.leg ? (s.leg.wind?.known && !chart.edges[s.leg.edge].oars && !s.leg.rowed && !s.leg.rowing_why ? "set" : "furled, rowing") : "furled",
      wind: w && w.known ? { speed_kn: w.speed_kn, from_deg: w.from_deg, source: w.source, observed_at: w.observed_at,
        age_min: Math.round((now() - Date.parse(w.observed_at!)) / 60000) } : "unread",
      rowing: s.leg?.rowing_why ?? null, act, by, why, outcome, sighted: sighted(s), bound_for: s.bound_for,
      voyage_to: s.voyage ? { place: s.voyage.to, by: s.voyage.by, t: s.voyage.t } : null,
      next_leg: s.voyage ? nextLeg(placeNowOrNext(s), s.voyage.to) : null, helm: s.helm ?? null, chart: chart.version };
  }

  /** Trim is offered only when it would change something: she's sailing an open leg, and the wind now would move her differently from the
   *  wind she's on (or she's rowed by choice and the wind would serve). So the choice turns up when the breeze does. */
  function trimmable(s: State): boolean {
    if (!s.leg || s.leg.stroke || progress(s).arrived_ms) return false;
    const e = chart.edges[s.leg.edge];
    if (e.oars) return false;
    const sp = speedOn(wind(), { ...e, bearing: s.leg.back ? (e.bearing! + 180) % 360 : e.bearing! });
    if (sp.point === "harboured" || sp.ms <= 0) return false;
    return !!s.leg.rowed || Math.abs(sp.ms - s.leg.speed_ms) >= 0.05 * s.leg.speed_ms;
  }

  function open(s: State, who: string | null): string[] {
    const v: string[] = ["course-for <end>"];
    if (!s.leg) {
      const atBerth = chart.places[s.at!].berth;
      if (atBerth) v.push(s.bridge === "lowered" ? "raise" : "lower");
      if (s.tied) v.push("untie"); else if (atBerth || (chart.places[s.at!].landing && s.alongside)) v.push("tie");
      if (!s.tied) for (const [id, e] of Object.entries(chart.edges)) if (e.from === s.at) v.push(`course ${id}`);
      if (!s.tied && atBerth) v.push("sail");
      if (chart.places[s.at!].landing && !s.alongside) v.push("land");
      // Someone who has never come aboard is not aboard: the bank was offered "ashore".
      if (s.alongside) v.push(who ? (s.people[who] === "aboard" ? "ashore" : "aboard") : "ashore / aboard (with --by)");
    } else { v.push("return"); if (s.leg.stroke && !progress(s).arrived_ms) v.push("pull", "ship", "relieve <seat>"); else if (trimmable(s)) v.push("trim"); }
    return v;
  }

  function describe(s: State): string {
    const lines: string[] = [];
    const w = wind();
    if (s.leg) {
      const e = chart.edges[s.leg.edge], p = progress(s);
      const target = chart.places[legEnd(s.leg)].name;
      const left = Math.round(e.metres * (1 - p.fraction));
      lines.push(p.arrived_ms ? `The Verdemere has come to ${target}, at ${clock(p.arrived_ms)} (${ago(p.arrived_ms)}); she's not alongside yet.`
        : s.leg.stroke ? `The Verdemere is ${s.leg.back ? "turning back along" : "out on"} ${e.name}, about ${left} m short of ${target}, at the oars: stroke ${s.leg.stroke.done + 1} of ${s.leg.stroke.of}. ${s.leg.stroke.pulled.length ? `Pulled: ${s.leg.stroke.pulled.join(", ")}. ` : ""}${waitingOn(s).length ? `Waiting on: ${waitingOn(s).join(", ")}.` : "Every oar is shipped: she drifts until someone pulls."}${s.leg.stroke.shipped.length ? ` Oars shipped: ${s.leg.stroke.shipped.join(", ")}.` : ""}`
        : `The Verdemere is ${s.leg.back ? "turning back along" : "out on"} ${e.name}, about ${left} m short of ${target}, making ${(s.leg.speed_ms / MS_PER_KN).toFixed(1)} kn${s.leg.rowing_why ? ` at the oars (${s.leg.rowing_why})` : ` under sail, on the wind as read ${s.leg.trimmed ? "at the last trim" : "at casting off"}: ${windWords(s.leg.wind)}`}.`);
    } else {
      const p = chart.places[s.at!];
      const ways = Object.entries(chart.edges).filter(([, e]) => e.from === s.at).map(([id]) => id).join(", ");
      const came = s.arrived && s.arrived.place === s.at ? `, came in at ${clock(s.arrived.ms)} (${ago(s.arrived.ms)})` : "";
      lines.push(!isEnd(s.at!) ? `The Verdemere is at ${p.name}${came}: a mark you pass, with nothing to come alongside. Ways on: ${ways}.`
        : p.berth ? `The Verdemere is at ${p.name}${came}, ${s.tied ? "tied up" : "in her berth, lines off (tie her to bring her in)"}. The footbridge is ${s.bridge}.`
        : `The Verdemere is at ${p.name}${came}, ${s.tied ? "tied up" : s.alongside ? "alongside, lines off" : "lying off (land to come alongside)"}.`);
    }
    const aboard = Object.entries(s.people).filter(([, v]) => v === "aboard").map(([k]) => k);
    const ashore = Object.entries(s.people).filter(([, v]) => v === "ashore").map(([k]) => k);
    if (aboard.length) lines.push(`Aboard: ${aboard.join(", ")}.`);
    if (ashore.length) lines.push(`Ashore: ${ashore.join(", ")}.`);
    if (s.voyage) {
      const nl = nextLeg(placeNowOrNext(s), s.voyage.to);
      const to = chart.places[s.voyage.to].name;
      lines.push(done(s) ? `Voyage done: she's ${chart.places[s.voyage.to].berth ? "tied up at" : "alongside at"} ${to}.`
        : `The voyage is bound for ${to}, set by ${s.voyage.by} at ${clock(Date.parse(s.voyage.t))} (${ago(Date.parse(s.voyage.t))}).`
          + (s.leg && !progress(s).arrived_ms ? ` This leg ends at ${chart.places[legEnd(s.leg)].name}.` : "")
          + (nl ? ` Next leg ${s.leg && !progress(s).arrived_ms ? "after that" : "from here"}: ${nl} (${chart.edges[nl].name}).`
            + (() => { const r = route(placeNowOrNext(s), s.voyage!.to); const m = r.reduce((a, id) => a + chart.edges[id].metres, 0);
                return r.length > 1 ? ` The way on: ${r.join(" → ")}, ${(m / 1000).toFixed(1)} km.` : ""; })()
            : s.at === s.voyage.to || (s.leg && legEnd(s.leg) === s.voyage.to) ? ` ${chart.places[s.voyage.to].berth ? "Tie her" : "Land"} there to finish.` : " No way there from here on the chart."));
    } else lines.push("No voyage set: course-for <end> says where she's going (an end: " + Object.keys(chart.places).filter(isEnd).join(" or ") + ").");
    if (s.helm) {
      const aboard = s.people[s.helm.by] === "aboard";
      lines.push(`At the helm: ${s.helm.by}, since ${clock(Date.parse(s.helm.since))} (${ago(Date.parse(s.helm.since))})${aboard ? "" : `; ${s.helm.by} isn't aboard`}. A helm is only the last hand that steered; read the time, not a promise anyone's still there.`);
    }
    if (s.last) lines.push(`Last moved by ${s.last.by}: ${s.last.act}, at ${clock(Date.parse(s.last.t))} (${ago(Date.parse(s.last.t))}).`);
    lines.push(`Wind now: ${windWords(w)}.`);
    return lines.join("\n");
  }

  /** One move on her settled state; `before` is her state as it was read. Returns her next state and what's said, or throws Refused. */
  function move(before: State, settled: State, verb: string, what: string, o: { by: string; rowIt?: boolean; act: string }): { s: State; said: string } {
    let s = settled;
    const { by, rowIt } = o;
    const nope = (why: string): never => { throw new Refused(why); };
    const atBerth = !s.leg && chart.places[s.at!].berth;
    let said = "";
    switch (verb) {
      case "course-for": {
        const id = Object.keys(chart.places).find((k) => k === what || chart.places[k].name.toLowerCase() === what.toLowerCase());
        if (!id) nope(`no place "${what}" on the chart. Ends: ${Object.keys(chart.places).filter(isEnd).join(", ")}`);
        if (!isEnd(id!)) nope(`${chart.places[id!].name} is a mark you pass, not somewhere a voyage ends. Ends: ${Object.keys(chart.places).filter(isEnd).join(", ")}`);
        if (!nextLeg(placeNowOrNext(s), id!) && placeNowOrNext(s) !== id) nope(`there's no way from here to ${chart.places[id!].name} on the chart`);
        s = { ...s, voyage: { to: id!, by, t: iso(now()) } };
        const nl = nextLeg(placeNowOrNext(s), id!);
        const aboardCount = Object.values(s.people).filter((v) => v === "aboard").length;
        const crewNote = id === "two-quills" && aboardCount < VERDEMERE_MIN_CREW
          ? ` She takes at least ${VERDEMERE_MIN_CREW} hands aboard to cross to the island (up to ${VERDEMERE_MAX_CREW}).`
          : "";
        said = `The voyage is bound for ${chart.places[id!].name}.${nl ? ` Next leg: ${nl}.` : ""}${crewNote}`; break;
      }
      case "raise":
        if (!atBerth) nope("there's no footbridge here; it's at the berth");
        if (s.bridge === "raised") nope("the footbridge is already raised");
        s = { ...s, bridge: "raised" }; said = "The footbridge goes up; the waterway is open."; break;
      case "lower":
        if (!atBerth) nope("there's no footbridge here; it's at the berth");
        if (s.bridge === "lowered") nope("the footbridge is already down");
        s = { ...s, bridge: "lowered" }; said = "The footbridge comes down; the footpath is open."; break;
      case "untie":
        if (s.leg) nope("she's underway; there are no lines to untie");
        if (!s.tied) nope("she's already untied");
        s = { ...s, tied: false }; said = "Lines off. She's loose."; break;
      case "tie":
        if (s.leg) nope("she's underway; you can't tie up at sea");
        if (s.tied) nope("she's already tied up");
        if (!isEnd(s.at!)) nope(`${chart.places[s.at!].name} is a mark; there's nothing to tie her to`);
        if (!s.alongside && !chart.places[s.at!].berth) nope("bring her alongside first (land)");
        s = { ...s, tied: true, alongside: true }; said = "Lines on. She's tied up."; break;
      case "course":
      case "sail": {
        if (s.leg) nope("she's already underway; return first, or wait until she comes in");
        if (s.tied) nope("she's tied up; untie her first");
        const id = verb === "sail" ? Object.keys(chart.edges).find((k) => chart.edges[k].from === s.at && chart.edges[k].to === s.at) : what;
        if (!id) nope(verb === "sail" ? "there's no harbour circuit from here" : "course which way? name an edge out of here");
        const e = chart.edges[id!];
        if (!e || e.from !== s.at) nope(`no way "${id}" out of ${chart.places[s.at!].name}. Out of here: ${Object.keys(chart.edges).filter((k) => chart.edges[k].from === s.at).join(", ") || "none"}`);
        if (e.through_bridge && s.bridge !== "raised") nope("the footbridge is down across the channel; raise it first");
        const outboundToIsland = e.to === "two-quills"
          || (e.from === "sea-gate" && e.to === "river-bar")
          || (e.from === "river-bar" && e.to === "fog-edge")
          || (e.from === chart.home && s.voyage?.to === "two-quills");
        if (outboundToIsland) {
          const aboardCount = Object.values(s.people).filter((v) => v === "aboard").length;
          if (aboardCount < VERDEMERE_MIN_CREW) {
            nope(`the Verdemere won't cross to the island alone — she takes at least ${VERDEMERE_MIN_CREW} hands aboard, and carries up to ${VERDEMERE_MAX_CREW}`);
          }
        }
        const w = wind();
        const sailing = speedOn(w, e); // what the wind alone would do on this edge
        const sp = rowIt ? { ...speedOn(null, { ...e, oars: true }), words: `She's rowed by choice: about 2 knots.` } : sailing;
        if (sp.point === "harboured") nope(`${sp.words}`);
        if (sp.ms <= 0) nope(`${sp.words} The wind is ${windWords(w)}; ${e.name} heads ${e.bearing}°. To row it instead: course ${id} --oars`);
        const asRead = (w: Wind) => windWords(w).replace(/, read (.+)$/, ", read $1 when she set out");
        const rowing_why = rowIt ? `rowed by choice; under sail she'd be ${sailing.point} (${asRead(w)}, heading ${e.bearing}°)`
          : sp.point === "rowing" ? (e.oars ? `${e.name} is too narrow to sail` : `the wind is unread: ${asRead(w)}`)
          : sp.point === "becalmed" ? "becalmed: too little wind to fill the sail" : null;
        const stroke: Stroke | undefined = e.oars ? { of: Math.max(1, Math.ceil(e.metres / STROKE_M)), done: 0, pulled: [], shipped: [], last_ms: null } : undefined;
        s = { ...s, leg: { edge: id!, started_ms: now(), speed_ms: sp.ms, wind: w, rowing_why, ...(rowIt ? { rowed: true } : {}), ...(stroke ? { stroke } : {}) }, at: null, alongside: false,
          bound_for: { place: e.to, by }, helm: { by, since: iso(now()) } };
        const mins = Math.round(e.metres / sp.ms / 60);
        if (stroke) { said = `She pushes off on ${e.name} for ${chart.places[e.to].name}, ${e.metres} m. ${e.name[0].toUpperCase()}${e.name.slice(1)} is too narrow to sail, so she's rowed: ${stroke.of} stroke${stroke.of > 1 ? "s" : ""}, and each one lands only when everyone aboard has pulled (pull; ship to lay your oar in).`; break; }
        const seen = legWords(e, fogNow()); // an open leg's look in this fog (the chart's fog_words); the river legs have none
        said = `She casts off on ${e.name} for ${chart.places[e.to].name}, ${e.metres} m. ${sp.words} About ${mins} min, on ${windWords(w)}.${seen ? ` ${seen}` : ""}`; break;
      }
      case "trim": {
        // The wind came up, or went, since she set out ("the breeze comes up, and you can ship the oars and set
        // the sail, or not"; the human behind this repository: "a few ambient choices"). Trim reads the wind now and she sails on that from here: where she is
        // along the leg stays, and only her speed and the wind she's on change. On a leg too narrow to sail there's nothing to trim.
        if (!s.leg) nope("she isn't underway; there's nothing to trim");
        const e = chart.edges[s.leg.edge], p = progress(s);
        if (e.oars) nope(`${e.name} is too narrow to sail; she's rowed`);
        if (p.arrived_ms) nope("she's come in; there's nothing left of this leg to trim for");
        const w = wind();
        const heading = s.leg.back ? (e.bearing! + 180) % 360 : e.bearing!;
        const sp = speedOn(w, { ...e, bearing: heading });
        if (sp.point === "harboured") nope(`${sp.words}`);
        if (sp.ms <= 0) nope(`${sp.words} The wind is ${windWords(w)}; she's heading ${heading}°, so there's no trimming for it: return, or wait.`);
        const was = s.leg.speed_ms;
        if (!s.leg.rowed && Math.abs(sp.ms - was) < 0.05 * was) nope(`the wind's as it was when she set out (${windWords(w)}); the sail's already trimmed for it`);
        const left = e.metres * (1 - p.fraction);
        const startedNow = now() - ((e.metres - left) / sp.ms) * 1000; // the same place along the leg, at the new speed
        const rowing_why = sp.point === "rowing" ? `the wind is unread: ${windWords(w)}` : sp.point === "becalmed" ? "becalmed: too little wind to fill the sail" : null;
        const { rowed: _rowed, ...leg } = s.leg;
        s = { ...s, leg: { ...leg, started_ms: startedNow, speed_ms: sp.ms, wind: w, rowing_why, trimmed: true }, helm: { by, since: iso(now()) } };
        const mins = Math.round(left / sp.ms / 60);
        said = `${rowing_why ? "She stays at the oars" : was < sp.ms ? "The sail fills and she picks up" : "She eases"}: ${sp.words} About ${Math.round(left)} m and ${mins} min to ${chart.places[legEnd(s.leg!)].name}, on ${windWords(w)}.`; break;
      }
      case "return": {
        if (!s.leg) nope("she isn't underway; there's nothing to return from");
        if (s.leg.back) nope("she's already turning back");
        const e = chart.edges[s.leg.edge], f = progress(s).fraction;
        // turned back: the way home is the part already sailed
        const backMetres = e.metres * f;
        const startedBack = now() - ((e.metres - backMetres) / s.leg.speed_ms) * 1000;
        const k = s.leg.stroke; // the strokes rowed are the way back; with none rowed she never left, so she's back at once
        const strokeBack = k ? { ...k, done: k.of - k.done, pulled: [], last_ms: k.done === 0 ? now() : k.last_ms } : undefined;
        s = { ...s, leg: { ...s.leg, back: true, started_ms: startedBack, ...(strokeBack ? { stroke: strokeBack } : {}) }, bound_for: { place: e.from, by }, helm: { by, since: iso(now()) } };
        said = k && k.done === 0 ? `She comes about on ${e.name}; no stroke had landed, so she's back at ${chart.places[e.from].name}.`
          : `She comes about on ${e.name} and heads back to ${chart.places[e.from].name}, about ${Math.round(backMetres)} m.`; break;
      }
      case "land":
        if (s.leg) nope(`she's still ${Math.round(chart.edges[s.leg.edge].metres * (1 - progress(s).fraction))} m short`);
        if (chart.places[s.at!].berth) nope("she's in her berth; tie her to bring her in");
        if (!chart.places[s.at!].landing) nope(`${chart.places[s.at!].name} is a mark you pass; there's nowhere to come alongside`);
        if (s.alongside) nope("she's already alongside");
        s = { ...s, alongside: true }; said = `She comes alongside at ${chart.places[s.at!].name}.`; break;
      case "ashore":
        if (s.leg || !s.alongside) nope("she's not alongside anywhere; there's only water to step onto");
        if (s.people[by] === "ashore") nope("you're already ashore");
        s = { ...s, people: { ...s.people, [by]: "ashore" } }; said = `${by} steps ashore at ${chart.places[s.at!].name}.`; break;
      case "aboard": {
        if (s.leg || !s.alongside) nope("she's not alongside; you can't reach her from here");
        if (s.people[by] === "aboard") nope("you're already aboard");
        const aboardCount = Object.values(s.people).filter((v) => v === "aboard").length;
        if (aboardCount >= VERDEMERE_MAX_CREW) nope(`the Verdemere carries ${VERDEMERE_MAX_CREW} at most; wait for the next sail`);
        s = { ...s, people: { ...s.people, [by]: "aboard" } }; said = `${by} comes aboard.`; break;
      }
      case "pull":
      case "ship": {
        if (!s.leg?.stroke) nope(s.leg ? `${chart.edges[s.leg.edge].name} isn't rowed stroke by stroke` : "she isn't underway; there's nothing to row");
        if (progress(s).arrived_ms) nope("she's already in; the oars can come in");
        if (s.people[by] !== "aboard") nope(`${by} isn't aboard; only the crew pulls`);
        const k = s.leg!.stroke!;
        if (verb === "ship") {
          if (k.shipped.includes(by)) nope("your oar is already in; pull to take it back");
          s = { ...s, leg: { ...s.leg!, stroke: { ...k, shipped: [...k.shipped, by], pulled: k.pulled.filter((n) => n !== by) } } };
          said = `${by} ships an oar: this stroke no longer waits on ${by}.`;
        } else {
          if (k.pulled.includes(by)) nope(`you've pulled this stroke; it waits on ${waitingOn(s).join(", ")}`);
          s = { ...s, leg: { ...s.leg!, stroke: { ...k, shipped: k.shipped.filter((n) => n !== by), pulled: [...k.pulled, by] } } };
          said = `${by} pulls.`;
        }
        const r = landStroke(s);
        s = r.s;
        if (r.landed) {
          const n = s.leg!.stroke!;
          said += n.done >= n.of ? ` The last stroke lands: she comes to ${chart.places[legEnd(s.leg!)].name}.`
            : ` The stroke lands: ${n.done} of ${n.of}, about ${Math.round(chart.edges[s.leg!.edge].metres * (1 - n.done / n.of))} m to go.`;
        } else if (waitingOn(s).length) said += ` Waiting on: ${waitingOn(s).join(", ")}.`;
        break;
      }
      case "relieve": {
        const who = what.trim();
        if (!s.leg?.stroke || progress(s).arrived_ms) nope("there's no stroke being rowed to relieve anyone from");
        if (!who) nope("relieve whom? name the seat whose oar is holding the stroke up");
        if (who === by) nope("that's your own oar: ship it instead");
        if (!waitingOn(s).includes(who)) nope(`${who} isn't holding this stroke up${s.people[who] !== "aboard" ? ` (${who} isn't aboard)` : s.leg!.stroke!.shipped.includes(who) ? ` (${who}'s oar is already in)` : ` (${who} has pulled it)`}`);
        const k = s.leg!.stroke!, since = Math.max(k.last_ms ?? s.leg!.started_ms, k.joined?.[who] ?? 0), held = (now() - since) / 60000; // a late-seated oar is timed from its seating
        if (held < RELIEVE_MIN) nope(`${who}'s oar has held this stroke up ${Math.floor(held)} min; it can be relieved after ${RELIEVE_MIN}, in ${Math.ceil(RELIEVE_MIN - held)} min`);
        const seated = s.people[by] !== "aboard";
        s = { ...s, people: { ...s.people, [by]: "aboard" }, leg: { ...s.leg!, stroke: { ...k, shipped: [...k.shipped, who], ...(seated ? { joined: { ...k.joined, [by]: now() } } : {}) } } };
        said = `${by} relieves ${who}: ${who}'s oar has held the stroke up ${Math.floor(held)} min, so it's shipped${seated ? `, and ${by} takes the place` : ""}. ${who}'s next pull takes it back.`;
        const r = landStroke(s);
        s = r.s;
        if (r.landed) said += ` That was the last oar out: the stroke lands, ${s.leg!.stroke!.done} of ${s.leg!.stroke!.of}.`;
        else if (waitingOn(s).length) said += ` Waiting on: ${waitingOn(s).join(", ")}.`;
        break;
      }
      default: nope(`"${verb}" isn't something she does. Open now: ${open(s, by).join(" · ")}`);
    }
    if (verb !== "ashore" && verb !== "aboard") s = { ...s, arrived: s.leg ? null : s.arrived && verb !== "land" ? s.arrived : null };
    // You can't steer her from the shore: whoever casts off, steers or brings her in is aboard ("the boat sails empty").
    if (["untie", "tie", "course", "sail", "return", "land"].includes(verb) && s.people[by] !== "aboard") {
      s = { ...s, people: { ...s.people, [by]: "aboard" } };
      if (s.leg?.stroke) s = { ...s, leg: { ...s.leg, stroke: { ...s.leg.stroke, joined: { ...s.leg.stroke.joined, [by]: now() } } } }; // seated mid-row
      said = `${by} ${s.leg ? "takes the helm" : "comes aboard"}. ${said}`;
    }
    if (done(s) && !done(before)) said += ` Voyage done: ${chart.places[s.voyage!.to].name}, by ${by}.`;
    s = { ...s, version: s.version + 1, last: { by, t: iso(now()), act: o.act } };
    return { s, said };
  }

  return { isEnd, nextLeg, route, done, fresh, windWords, progress, legEnd, crew, waitingOn, where, sighted, settle, entry, open, describe, move };
}
