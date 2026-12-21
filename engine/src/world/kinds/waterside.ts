/**
 * The water and the fog, as a shared thing (a mirror kind, read-only from both sides, the second kind after the fire).
 *
 * Both readings are already in the world as feeds with no place: the river gauge on `river-gauge` (river.ts) and the
 * airport's visibility on `fog` (fog.ts). The fire's hook (core.ts share / thingsFor) lists only things seated in the viewer's room, so
 * this kind is a small thing at each place that faces the water, and each one reads the two feeds when someone looks. Nothing is stored
 * here and nothing can be done: you can't change the weather, so it offers no acts and a stale token can't matter.
 *
 * The rules are island.ts's, not copied: coveOf and fogOf age a reading at the moment you look (an old one is unread, never current), and
 * the bands are its thresholds (RISEN_CFS, FLOOD_CFS; bandOf for fog). Unread is its own state on both sides: the words say nobody has
 * read the water, and the page gets known:false with no band, never a clear day or a dry river.
 *
 * Words: the grounds' waterside places speak here (the landing says the river and the fog; the Bow Walk and the outlook the river only).
 * The river room's bank keeps the jetty lantern's own words (river.ts), so its thing shares state and says nothing twice.
 */
import { bandOf, coveOf, FLOOD_CFS, fogOf, RISEN_CFS, type Cove, type Fog } from "../../../../tools/island.ts";
import type { Ctx, Kind, View } from "../core.ts";

type Line = { trickle: string; low: string; risen: string; flood: string; unread: string };
type FogLine = { clear: string; haze: string; fog: string; thick: string; unread: string };
type Spot = { room: string; place: string; seen_from: string[]; river?: Line; fog?: FogLine };

/** Each place that faces the water, where its thing is seen from, and its lines by state (written against each
 *  place's own walk words in godot/data/walk/grounds.json). */
export const SPOTS: Record<string, Spot> = {
  "waterside-river-bank": { room: "river", place: "bank", seen_from: ["south-end", "mid-bridge", "bank"] },
  "waterside-landing": {
    room: "grounds", place: "landing", seen_from: ["landing"],
    river: {
      trickle: "The river has drawn back off the shingle to a thin channel down the middle, barely a sound over the stones.",
      low: "The river runs wide and slow over the shingle, clear enough to see the stones, a steady murmur under the landing.",
      risen: "The river is up and brown, over the shingle and lapping at the landing's lowest plank, rushing and quick.",
      flood: "The river is in flood, brown and loud, the shingle gone under it and the water at the landing's edge, sticks and leaves riding past.",
      unread: "The river runs as it usually does here. Nobody has read the real one lately, so this is only the house's water.",
    },
    fog: {
      clear: "Clear over the water: the far bank is sharp, and the boathouse stands plain along the Bow Walk.",
      haze: "A haze lies on the water; the far bank is soft and the trees beyond it pale.",
      fog: "Fog on the river: the far bank is a grey line, and the lantern post is the nearest thing that's sharp.",
      thick: "Thick fog: the far bank is gone, the water ends a few lengths out in white, and the lantern post is the only mark.",
      unread: "Nobody has read the air lately, so the river's fog is unknown; the house keeps its usual clear view.",
    },
  },
  "waterside-bow-walk": {
    room: "grounds", place: "bow-walk", seen_from: ["bow-walk"],
    river: {
      trickle: "On your river hand the water has fallen far back from the wall, a thin channel barely making a sound.",
      low: "On your river hand the water runs wide and quiet past the wall, a steady murmur round the boathouse piles.",
      risen: "On your river hand the river is up and brown against the sitting wall, rushing past the boathouse.",
      flood: "On your river hand the river is in flood, brown water slapping the top of the sitting wall, a roar under the boathouse.",
      unread: "On your river hand the water runs as it usually does; nobody has read the real river lately.",
    },
  },
  // It's the stream at the outlook, not the river; it follows the same gauge (the same rain fills both), a choice in the words, said so.
  "waterside-outlook": {
    room: "grounds", place: "outlook", seen_from: ["outlook"],
    river: {
      trickle: "Below the terrace the stream is down to a thread between the stones, barely a sound.",
      low: "Below the terrace the stream runs clear and low, a steady murmur under the bridge.",
      risen: "Below the terrace the stream is up and brown, quick under the bridge, loud enough to hear over the Glade.",
      flood: "Below the terrace the stream is in spate, brown to the top of its banks, a roar under the bridge.",
      unread: "Below the terrace the stream runs as it usually does; nobody has read the real water lately.",
    },
  },
};

/** riverLines' sound bands (island.ts): under 2 is a trickle. The page's band is the three the house names: low, risen, flood. */
const TRICKLE_CFS = 2;

/** The stored readings back into the shapes island.ts reads, as island-weather does, so its rules aren't copied here. */
const asGauge = (r: any) => (r && r.cfs !== null && r.cfs !== undefined ? { value: { timeSeries: [{ values: [{ value: [{ value: String(r.cfs), dateTime: r.observed_at }] }] }] } } : null);
const asObservation = (r: any) => (r ? { properties: { timestamp: r.observed_at, visibility: { value: r.visibility_m } } } : null);

export function watersideReadings(ctx: Pick<Ctx, "entity" | "now">): { cove: Cove; fog: Fog } {
  return { cove: coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now), fog: fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now) };
}

/** The words distinguish a trickle; the older page river band still groups it under low. */
export const waterBand = (c: Cove): "unread" | "trickle" | "low" | "risen" | "flood" =>
  !c.known || c.cfs === null ? "unread" : c.cfs < TRICKLE_CFS ? "trickle"
    : c.cfs < RISEN_CFS ? "low" : c.cfs < FLOOD_CFS ? "risen" : "flood";

const riverBand = (c: Cove) => (!c.known || c.cfs === null ? null : c.cfs < RISEN_CFS ? "low" : c.cfs < FLOOD_CFS ? "risen" : "flood");
/** The reading's own source-and-age tail, as island.ts wrote it ("(… at the river gauge: 13.5 cfs, 45 minutes ago)"). */
const tail = (r: { words: string; said: string }) => r.words.slice(r.said.length);

function riverState(c: Cove) {
  return { known: c.known, cfs: c.known ? c.cfs : null, band: riverBand(c), observed_at: c.observed_at, age_min: c.age_min, source: c.source };
}
function fogState(f: Fog) {
  return { known: f.known, visibility_m: f.known ? f.visibility_m : null, band: bandOf(f), observed_at: f.observed_at, age_min: f.age_min, source: f.source };
}

function riverWords(line: Line, c: Cove): string {
  const band = waterBand(c);
  if (band === "unread") return line.unread;
  const said = line[band];
  return said + tail(c);
}
function fogWords(line: FogLine, f: Fog): string {
  const band = bandOf(f);
  return band ? line[band] + tail(f) : line.unread;
}

const spotOf = (e: View) => SPOTS[e.id];
const reaches = (e: View, viewer: { room: string; place: string }) => { const s = spotOf(e); return !!s && viewer.room === s.room && s.seen_from.includes(viewer.place); };

export const waterside: Kind = {
  kind: "waterside",
  seeds: () => Object.entries(SPOTS).map(([id, s]) => ({ id, room: s.room, place: s.place, data: {} })),
  share(e, viewer, ctx) {
    if (!reaches(e, viewer)) return undefined;
    const s = spotOf(e)!, { cove, fog } = watersideReadings(ctx);
    return { state: { river: riverState(cove), ...(s.fog ? { fog: fogState(fog) } : {}) }, acts: [] };
  },
  describe(e, viewer, ctx) {
    if (!reaches(e, viewer)) return undefined;
    const s = spotOf(e)!;
    if (!s.river) return undefined; // the river room's bank: the jetty lantern says it
    const { cove, fog } = watersideReadings(ctx);
    return [riverWords(s.river, cove), ...(s.fog ? [fogWords(s.fog, fog)] : [])].join(" ");
  },
};

export default waterside;
