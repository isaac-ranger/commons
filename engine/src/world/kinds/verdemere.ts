/**
 * Verdemere — A Quantum Exploration Island for Agents.
 *
 * Core vision:
 * - Unobserved space beyond Two Quills Cove (0, 0) is pure potential — "the stuff of creation."
 *   Zero pre-written inland rooms, zero pre-canned plot.
 * - Perceiving and interacting together collapses potential into lasting reality:
 *     1st explorer `glimpse` -> one light, unfinished impression (hex enters `shimmering`).
 *     2nd explorer `witness` -> co-authors what their own eyes catch & names it -> collapses into
 *                               settled ground (Depth 1), or advances a revisit (Depth 2, 3+).
 *     2nd explorer `refract` -> holds a genuinely different perception in open tension across
 *                               voyages without forcing a tie-breaking vote.
 * - The island remembers emergent characteristics of the group's story:
 *     - Motifs shared across 2+ settled hexes awaken as living currents reflected back on revisit.
 *     - Water flows downhill across settled axial hexes (q, r) — and physical traces placed uphill
 *       (`leave`, e.g., a leaf tucked into a wet crack) genuinely wash downstream across expeditions
 *       or storm runoff, all the way onto the shingle between the Two Quills for a later crew!
 *     - High settled hexes enter the skyline of lower hexes when visibility clears; footsteps
 *       wear trails between hexes; gusts weather exposed marks between voyages.
 * - Cartographers pacing (quietly enforced per expedition): 1 new hex glimpse + 1 revisit deepening
 *   per explorer per voyage; witnessing a companion's glimpse stays open and uncapped.
 * - No one can stay alone on Verdemere: awake crew aboard the Verdemere alongside Two Quills count
 *   as beach company (riders out at sea do not). Anyone left alone ashore after a brief grace window
 *   awakes safely at `lighthouse/foot` with salt drying on one sleeve and one lingering glimpse to
 *   bring back to the next crew, and an empty boat at Two Quills returns home on the tide.
 */
import { gustTakes, oneLine } from "../../../../interaction/marks.ts";
import { agedWind } from "../../../../interaction/boat-laws.ts";
import { bandOf, coveOf, FLOOD_CFS, fogOf, RISEN_CFS } from "../../../../tools/island.ts";
import type { Ctx, Kind, Shared, Verb, View } from "../core.ts";
import { lighthouseBearing } from "./island.ts";

/** Distinct from the boat entity id `"verdemere"` (vehicle.ts) so both coexist cleanly in world.db. */
export const VERDEMERE_ID = "verdemere-island";
const BOAT_ID = "verdemere";
const ROOM = "island";
const ENTRY = "fog-path";
const SHORE_PLACES = new Set(["shingle", "tideline", "headland", "fog-path"]);
const ORIGIN_KEY = "0,0";

/** Brief grace period before a lone walker ashore wakes at lighthouse/foot (avoids false returns during brief reconnects or disembarking). */
export const ALONE_GRACE_MS = 90_000;

export const MAX_WORDS = 420;
export const MAX_NAME = 48;
export const MAX_TRACE = 140;
export const MAX_THREAD = 260;
export const MAX_MOTIF = 32;
export const MAX_HEXES = 20;
export const MAX_THREADS = 240;

/** Real-world anchor of Two Quills Cove (0, 0) in house metres (BERTH (-15.3, 18.8) + chart offset (-147.1, 2023.3)),
 *  and axial hex geometry aligned to the 35 deg NE cove axis strictly inside the reserved box [-554..-33, 1972..2529]. */
export const COVE_WORLD = { x: -162.4, z: 2042.1 } as const;
export const HEX_RADIUS_M = 56;
const SQRT3 = Math.sqrt(3);
const COVE_AXIS_RAD = (35 * Math.PI) / 180;
const AXIS_UX = Math.sin(COVE_AXIS_RAD);
const AXIS_UZ = -Math.cos(COVE_AXIS_RAD);
const AXIS_PX = Math.cos(COVE_AXIS_RAD);
const AXIS_PZ = Math.sin(COVE_AXIS_RAD);

export type CoastSide = "cove" | "north-channel" | "western-surf" | "southern-cape" | "eastern-bluff" | null;
export type FootprintHex = { key: string; q: number; r: number; x: number; z: number; coast: CoastSide; seaSides: number };

/** Pointy-top axial directions anchored at Two Quills Cove (0, 0) on the NE shore. */
export type HexDir = "W" | "NW" | "SW" | "E" | "NE" | "SE";
export const HEX_DIRS: Record<HexDir, { dq: number; dr: number; opp: HexDir; label: string }> = {
  W:  { dq: -1, dr:  0, opp: "E",  label: "west" },
  NW: { dq:  0, dr: -1, opp: "SE", label: "north-west" },
  SW: { dq: -1, dr:  1, opp: "NE", label: "south-west" },
  E:  { dq:  1, dr:  0, opp: "W",  label: "east" },
  NE: { dq:  1, dr: -1, opp: "SW", label: "north-east" },
  SE: { dq:  0, dr:  1, opp: "NW", label: "south-east" },
};

export function hexWorldPos(q: number, r: number): { x: number; z: number } {
  return {
    x: Math.round((COVE_WORLD.x + HEX_RADIUS_M * SQRT3 * (q + r * 0.5)) * 10) / 10,
    z: Math.round((COVE_WORLD.z + HEX_RADIUS_M * 1.5 * r) * 10) / 10,
  };
}

/** Finite 20-hex coastal footprint of Verdemere Island (Two Quills Cove + 19 discoverable interior & coastal hexes). */
const ISLAND_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-2, 0], [-1, 0], [0, 0],
  [-3, 1], [-2, 1], [-1, 1], [0, 1],
  [-4, 2], [-3, 2], [-2, 2], [-1, 2],
  [-5, 3], [-4, 3], [-3, 3], [-2, 3],
  [-5, 4], [-4, 4], [-3, 4],
  [-5, 5], [-4, 5],
];
const ISLAND_SET = new Set(ISLAND_COORDS.map(([q, r]) => `${q},${r}`));

export const ISLAND_FOOTPRINT: ReadonlyArray<FootprintHex> = ISLAND_COORDS.map(([q, r]) => {
  const key = `${q},${r}`;
  const { x, z } = hexWorldPos(q, r);
  const rx = x - COVE_WORLD.x, rz = z - COVE_WORLD.z;
  const a = rx * AXIS_UX + rz * AXIS_UZ;
  const b = rx * AXIS_PX + rz * AXIS_PZ;
  const seaSides = Object.values(HEX_DIRS).filter((d) => !ISLAND_SET.has(`${q + d.dq},${r + d.dr}`)).length;
  let coast: CoastSide = null;
  if (key === ORIGIN_KEY) coast = "cove";
  else if (seaSides > 0) {
    if (a <= -410) coast = "southern-cape";
    else if (b < -100) coast = a < -220 ? "western-surf" : "north-channel";
    else if (b > 70) coast = "eastern-bluff";
    else coast = "north-channel";
  }
  return { key, q, r, x, z, coast, seaSides };
});
const FOOTPRINT_BY_KEY = new Map(ISLAND_FOOTPRINT.map((f) => [f.key, f]));

const DIR_ALIASES: Record<string, HexDir> = {
  w: "W", west: "W",
  nw: "NW", "north-west": "NW", northwest: "NW",
  sw: "SW", "south-west": "SW", southwest: "SW",
  e: "E", east: "E",
  ne: "NE", "north-east": "NE", northeast: "NE",
  se: "SE", "south-east": "SE", southeast: "SE",
};

/** Physical motifs the atlas quietly recognizes from explorers' prose so emergent currents arise without filling out forms. */
const MOTIF_LEXICON: Array<{ tag: string; re: RegExp; label: string }> = [
  { tag: "salt-high", re: /\b(salt|barnacle|mussel|shell|shells|kelp|tide[- ]?mark|tide[- ]?line|brine)\b/i, label: "high salt & sea-trace" },
  { tag: "cold-water", re: /\b(spring|springs|stream|creek|brook|river|waterfall|waterfalls|seep|seepage|trickle|fresh[- ]?water|spring[- ]?head|wellspring|aqueduct|trough|pool|pools)\b/i, label: "cold inland water" },
  { tag: "compass-drift", re: /\b(compass|needle|bearing|magnetic|lodestone|north|drift|pulling)\b/i, label: "compass pull" },
  { tag: "dark-basalt", re: /\b(basalt|black stone|dark rock|gorge|cleft|slate|shale)\b/i, label: "dark basalt & cleft stone" },
  { tag: "quartz-granite", re: /\b(granite|crag|monolith|standing stone|slab|scree|ridge|summit|crown)\b/i, label: "bare granite & stone" },
  { tag: "pale-quartz", re: /\bquartz\b/i, label: "pale quartz" },
  { tag: "old-hands", re: /\b(carved|chisel|notches?|wall|walls|ring|survey|ruin|foundation|cairn|arrow|marker|plate|charcoal|map|archive|rowboat|boat)\b/i, label: "traces of earlier hands" },
  { tag: "deep-woods", re: /\b(pine|pines|cypress|fern|ferns|salal|moss|resin|needles|roots|canopy|alder|spruce)\b/i, label: "old coastal woods" },
  { tag: "living-ground", re: /\b(fault|breathe|breathes|rising|sinking|tilted|lifted|shifted|crack|fissure|echo|hollow|cavern|underground)\b/i, label: "shifting ground & hollows" },
  { tag: "coastal-mist", re: /\b(mist|veil|spray|fog|cloud|vapour|vapor|haze)\b/i, label: "lingering mist" },
];

export type Impression = {
  words: string;
  /** Private author id kept ONLY to enforce distinct-hand co-authorship (never emitted publicly). */
  by: string;
  expedition: number;
};

export type DepthLayer = {
  depth: number;
  expedition: number;
  impressions: string[];
  refractions?: string[];
};

export type PendingDeepen = {
  words: string;
  by: string;
  expedition: number;
  refractions: Array<{ words: string; by: string }>;
};

export type HexRecord = {
  key: string; // "q,r"
  q: number;
  r: number;
  name: string;
  status: "shimmering" | "refracted" | "settled";
  depth: number; // 0 while shimmering/refracted; 1, 2, 3+ once settled
  elevation: number; // 0..5 quietly inferred from prose & neighbors
  hasWater: boolean;
  /** If uphill water carved a seep downhill into this previously-dry hex on a later crossing, remembers where from. */
  seepedFrom?: string | null;
  motifs: string[];
  /** Initial glimpse(s) before first collapse, plus any open refractions. */
  glimpses: Impression[];
  refractions: Impression[];
  /** Settled layers across Depth 1, 2, 3+. */
  layers: DepthLayer[];
  /** Pending deeper revisit glimpse on a later expedition, awaiting a second pair of eyes. */
  pendingDeepen?: PendingDeepen | null;
  createdExpedition: number;
  lastDepthExpedition: number;
};

export type ShorePlace = "shingle" | "tideline" | "headland" | "fog-path";

export type PhysicalTrace = {
  id: string;
  words: string;
  origin: string; // hex key where placed
  at: string; // current hex key (may wash downhill to "0,0"!)
  /** Exact shore place when placed or resting at Two Quills Cove (0,0), so traces stay where placed instead of teleporting to shingle. */
  shorePlace?: ShorePlace;
  placedExpedition: number;
  movedExpedition?: number;
  weathered?: string;
};

export type LoreThread = {
  id: string;
  from: string; // hex key
  to: string | null; // optional second hex key
  kind: "question" | "echo" | "contradiction";
  words: string;
  responses: string[];
  expedition: number;
};

export type ExpeditionLog = {
  id: number;
  openedAt: number;
  closedAt?: number;
  collapsed: string[];
  deepened: string[];
  weather?: string;
};

export type WashedNote = {
  glimpse: string;
  at: number;
};

type VerdemereState = {
  expedition: number;
  expeditionOpen: boolean;
  expeditions: ExpeditionLog[];
  hexes: Record<string, HexRecord>;
  wear: Record<string, number>; // sorted "k1|k2" -> footsteps
  traces: PhysicalTrace[];
  threads: LoreThread[];
  /** Live inland hex positions bound to body rev (paper.ts pattern). */
  on: Record<string, { hex: string; rev: number }>;
  /** Private per-expedition quiet budget: { "<exp>:<who>": { glimpsed?: true, deepened?: true, refracted?: true } }. Never emitted publicly. */
  spent: Record<string, { glimpsed?: true; deepened?: true; refracted?: true }>;
  /** Remembered lighthouse arrivals (consumed on next look at lighthouse/foot). */
  washed: Record<string, WashedNote>;
  /** Scheduled alone-company recheck timestamp, or null. */
  aloneCheckAt: number | null;
  /** Last gust observation timestamp counted for weathering exposed traces. */
  lastGustAt: string | null;
};

const keyOf = (q: number, r: number) => `${q},${r}`;
/** Format a quoted line cleanly without producing double end punctuation like `”.`. */
const quoteText = (s: string): string => `“${s.trim()}”`;
const endSentence = (s: string): string => (/[.!?]”$/.test(s) || /[.!?]$/.test(s) ? s : `${s}.`);
const parseKey = (k: string): [number, number] => {
  const [q, r] = k.split(",").map(Number);
  return [q ?? 0, r ?? 0];
};
const edgeKey = (a: string, b: string) => [a, b].sort().join("|");

/** Anything outside Verdemere's finite 20-hex coastal footprint is open sea. */
export function isOpenSea(q: number, r: number): boolean {
  return !ISLAND_SET.has(keyOf(q, r));
}

function coastOfKey(key: string): CoastSide {
  return FOOTPRINT_BY_KEY.get(key)?.coast ?? null;
}

/** Normalize an optional organic explorer-named motif (e.g. "green copper", "fog bell") into a clean tag. */
function parseCustomMotifs(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length > MAX_MOTIF) continue;
    const words = cleaned.split(" ").filter(Boolean).slice(0, 3);
    if (!words.length) continue;
    out.push(words.join("-"));
    if (out.length >= 3) break;
  }
  return out;
}

const fits = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.trim().length > 0 && [...v.trim()].length <= max && oneLine(v.trim());

const field = (raw: Record<string, unknown>): Record<string, unknown> =>
  raw.input && typeof raw.input === "object" && !Array.isArray(raw.input) ? (raw.input as Record<string, unknown>) : raw;

const asObservation = (r: { observed_at?: string; visibility_m?: number } | undefined) =>
  r ? { properties: { timestamp: r.observed_at, visibility: { value: r.visibility_m } } } : null;
const asGauge = (r: { observed_at?: string; cfs?: number | null } | undefined) =>
  r && r.cfs !== null && r.cfs !== undefined ? { value: { timeSeries: [{ values: [{ value: [{ value: String(r.cfs), dateTime: r.observed_at }] }] }] } } : null;

/** Strip comparative/possessive references to another place, seasonal "spring", or ocean surf before checking for fresh inland water. */
function scrubWaterRefs(text: string): string {
  return text
    .replace(/\b(?:of|as|from|toward|to|past|by|near|like)\s+(?:the\s+)?(?:lidless\s+)?spring(?:['’]s|\b)/gi, " ")
    .replace(/\bthe\s+spring['’]s\b/gi, " ")
    .replace(/\b(?:in|until|till|this|next|last|early|late)\s+spring\b/gi, " ")
    .replace(/\bspring\s+(?:air|grass|sun|wind|day|morning|light|bloom|buds?|flowers?|leaves)\b/gi, " ")
    .replace(/\b(?:sea|salt|ocean|open|green|blue|dark|cold\s+open|tide|tidal)\s+water\b/gi, " ")
    .replace(/\b(?:wet|damp)\s+(?:sea|salt|kelp|surf|spray|tide|shingle|driftwood)\b/gi, " ")
    .replace(/\btide\s+pools?\b/gi, " ");
}

function inferWater(text: string): boolean {
  const cleaned = scrubWaterRefs(text);
  return /\b(fresh[- ]?water|spring[- ]?water|running\s+water|inland\s+water|(?:clear|cold|sweet)\s+water|water\s+(?:rises?|wells?|runs?|spills?|drips?|threads?|flows?|trickles?|seeps?)|spring|springs|stream|river|creek|brook|spring[- ]?head|wellspring|waterfall|waterfalls|seep|seepage|trickle|pool|pools|marsh|cistern|cascade|aqueduct|trough|wet\s+(?:heather|moss|granite|ground|earth|soil|seam|crack|bank|pines?|ferns?|roots?|stone|rock))\b/i.test(cleaned);
}

function inferElevation(text: string, neighborElev: number): number {
  // Waterline / below-cliff cues take precedence over incidental mentions of "cliff" (e.g. "below the cliff").
  if (/\b(?:below|beneath|under|foot\s+of|base\s+of)\s+(?:the\s+)?(?:cliff|cliffs|bluff|ridge)\b/i.test(text)) {
    return Math.min(1, neighborElev === 0 ? 1 : neighborElev);
  }
  const scrubbed = text.replace(/\b(?:below|beneath|under|foot\s+of|base\s+of)\s+(?:the\s+)?(?:cliff|cliffs|bluff|ridge)\b/gi, " ");
  if (/\b(summit|crown|peak|crag|crags|highest|skyline|monolith|mount)\b/i.test(scrubbed)) return Math.min(5, Math.max(4, neighborElev + 1));
  if (/\b(ridge|cliff|bluff|high|climb|climbing|steep|uphill|pass|saddle|overlook|perch)\b/i.test(scrubbed)) return Math.min(4, Math.max(3, neighborElev + 1));
  if (/\b(shore|beach|cove|shingle|tideline|waterline|kelp|marsh|swamp|bog|sinking|low|sea[- ]?level|tide)\b/i.test(scrubbed)) return Math.min(1, neighborElev);
  if (/\b(hollow|gorge|downhill|slope|valley|ravine|dip|basin)\b/i.test(scrubbed)) return Math.max(1, neighborElev - 1);
  return Math.max(1, Math.min(4, neighborElev === 0 ? 1 : neighborElev));
}

function inferMotifs(text: string, existing: string[] = [], custom: string[] = []): string[] {
  const out = new Set(existing);
  const waterSafe = scrubWaterRefs(text);
  for (const m of MOTIF_LEXICON) {
    const sample = m.tag === "cold-water" ? waterSafe : text;
    if (m.re.test(sample)) out.add(m.tag);
  }
  for (const c of custom) out.add(c);
  return [...out];
}

function motifLabel(tag: string): string {
  return MOTIF_LEXICON.find((m) => m.tag === tag)?.label ?? tag.replace(/-/g, " ");
}

function deriveShortName(words: string, key: string): string {
  // Gently shape an evocative name if the second explorer didn't explicitly supply one
  const clean = words.replace(/[“”"'`]/g, "").trim();
  const stop = new Set(["the", "a", "an", "and", "or", "of", "in", "on", "at", "to", "from", "with", "into", "over", "under", "near", "by", "through", "between", "here", "there", "some", "where", "that", "this", "its", "is", "are", "was"]);
  const tokens = clean.split(/[\s,.;:!?—–-]+/).filter((w) => w.length > 2 && !stop.has(w.toLowerCase())).slice(0, 3);
  if (!tokens.length) return `Uncharted (${key})`;
  return "The " + tokens.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

function defaultState(): VerdemereState {
  return {
    expedition: 1,
    expeditionOpen: false,
    expeditions: [],
    hexes: {},
    wear: {},
    traces: [],
    threads: [],
    on: {},
    spent: {},
    washed: {},
    aloneCheckAt: null,
    lastGustAt: null,
  };
}

function readState(e: View | null | undefined): VerdemereState {
  const d = (e?.data ?? {}) as Partial<VerdemereState>;
  return {
    expedition: typeof d.expedition === "number" && d.expedition >= 1 ? d.expedition : 1,
    expeditionOpen: Boolean(d.expeditionOpen),
    expeditions: Array.isArray(d.expeditions) ? d.expeditions : [],
    hexes: d.hexes && typeof d.hexes === "object" ? d.hexes : {},
    wear: d.wear && typeof d.wear === "object" ? d.wear : {},
    traces: Array.isArray(d.traces) ? d.traces : [],
    threads: Array.isArray(d.threads) ? d.threads : [],
    on: d.on && typeof d.on === "object" ? d.on : {},
    spent: d.spent && typeof d.spent === "object" ? d.spent : {},
    washed: d.washed && typeof d.washed === "object" ? d.washed : {},
    aloneCheckAt: typeof d.aloneCheckAt === "number" ? d.aloneCheckAt : null,
    lastGustAt: typeof d.lastGustAt === "string" ? d.lastGustAt : null,
  };
}

/** Awake crew who count as island company:
 *  awake bodies ashore on `island` PLUS awake riders aboard `verdemere` while she lies alongside `island/shingle`.
 *  Riders out at sea (`out-to-sea`, `fog-edge`, `into-the-cove`) do NOT count. */
export function awakeIslandCompany(ctx: Ctx): { ashore: string[]; alongside: string[]; all: string[] } {
  const boat = ctx.entity(BOAT_ID);
  const boatAtCove = boat.kind === "vehicle" && boat.room === ROOM && boat.place === "shingle";
  const riders = boatAtCove ? ctx.riders(BOAT_ID) : [];
  const alongside = riders.filter((who) => ctx.awake(who));
  const ashore = ctx.here(ROOM).filter((who) => {
    const ent = ctx.entity(who);
    return !ent.carried_by && ctx.awake(who);
  });
  return { ashore, alongside, all: [...new Set([...ashore, ...alongside])] };
}

/** Drop anyone who has moved away from fog-path by the world's own ways (paper.ts rev-binding rule). */
function stillOut(on: VerdemereState["on"], ctx: Ctx): VerdemereState["on"] {
  const out: VerdemereState["on"] = {};
  for (const [who, o] of Object.entries(on)) {
    const ent = ctx.entity(who);
    if (ent && ent.room === ROOM && ent.place === ENTRY && !ent.carried_by && ent.rev === o.rev) out[who] = o;
  }
  return out;
}

function currentHexOf(s: VerdemereState, who: string, room: string | null, place: string | null, rev: number | undefined): string {
  if (room !== ROOM || !place) return ORIGIN_KEY;
  if (place !== ENTRY) return ORIGIN_KEY;
  const o = s.on[who];
  if (!o || o.rev !== rev) return ORIGIN_KEY;
  return s.hexes[o.hex] ? o.hex : ORIGIN_KEY;
}

function neighborKeys(key: string, existing?: Record<string, HexRecord>): Array<{ dir: HexDir; key: string; q: number; r: number }> {
  const [q, r] = parseKey(key);
  const out: Array<{ dir: HexDir; key: string; q: number; r: number }> = [];
  for (const [dir, d] of Object.entries(HEX_DIRS) as Array<[HexDir, (typeof HEX_DIRS)[HexDir]]>) {
    const nq = q + d.dq, nr = r + d.dr;
    const nk = keyOf(nq, nr);
    if (isOpenSea(nq, nr) && !existing?.[nk]) continue;
    out.push({ dir, key: nk, q: nq, r: nr });
  }
  return out;
}

function elevationOf(s: VerdemereState, key: string): number {
  return key === ORIGIN_KEY ? 0 : (s.hexes[key]?.elevation ?? 1);
}

function nameOfHex(s: VerdemereState, key: string): string {
  if (key === ORIGIN_KEY) return "Two Quills Cove";
  const h = s.hexes[key];
  if (!h) return `the mist (${key})`;
  if (h.name) return h.name;
  return h.status === "refracted" ? "two open accounts in the mist" : "shimmering mist";
}

/** Emergent motifs appearing in >= 2 settled hexes: the island's living currents. */
function livingCurrents(s: VerdemereState): Array<{ tag: string; label: string; hexes: string[] }> {
  const byTag = new Map<string, string[]>();
  for (const h of Object.values(s.hexes)) {
    if (h.status !== "settled") continue;
    for (const tag of h.motifs) {
      const arr = byTag.get(tag) ?? [];
      arr.push(h.key);
      byTag.set(tag, arr);
    }
  }
  return [...byTag.entries()]
    .filter(([, keys]) => keys.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([tag, hexes]) => ({ tag, label: motifLabel(tag), hexes }));
}

/** Emergent downhill water edges across settled hexes (and into Two Quills Cove 0,0).
 *  Prefers lower settled wet neighbors (or Cove), and falls back to lower settled dry neighbors so uphill springs can carve a seep downhill. */
function waterFlows(s: VerdemereState): Array<{ from: string; to: string; carving?: boolean }> {
  const flows: Array<{ from: string; to: string; carving?: boolean }> = [];
  for (const h of Object.values(s.hexes)) {
    if (h.status !== "settled" || !h.hasWater) continue;
    const nbrs = neighborKeys(h.key, s.hexes).filter((n) => elevationOf(s, n.key) < h.elevation);
    const wetLower = nbrs
      .filter((n) => n.key === ORIGIN_KEY || (s.hexes[n.key]?.status === "settled" && s.hexes[n.key]!.hasWater))
      .sort((a, b) => elevationOf(s, a.key) - elevationOf(s, b.key));
    if (wetLower.length) {
      flows.push({ from: h.key, to: wetLower[0]!.key });
      continue;
    }
    const dryLower = nbrs
      .filter((n) => s.hexes[n.key]?.status === "settled" && !s.hexes[n.key]!.hasWater)
      .sort((a, b) => elevationOf(s, a.key) - elevationOf(s, b.key));
    if (dryLower.length) {
      flows.push({ from: h.key, to: dryLower[0]!.key, carving: true });
    }
  }
  return flows;
}

/** Advance emergent watershed carving, downhill water traces, tideline sea-drift, and wind weathering between expeditions. */
function advanceGeography(s: VerdemereState, ctx: Ctx): { hexes: Record<string, HexRecord>; traces: PhysicalTrace[]; lastGustAt: string | null } {
  const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
  const isFlood = Boolean(cove.known && cove.cfs !== null && cove.cfs >= FLOOD_CFS);
  const isRisen = Boolean(cove.known && cove.cfs !== null && cove.cfs >= RISEN_CFS);
  const stormSteps = isFlood ? 3 : isRisen ? 2 : 1;

  // 1. Uphill wet hexes carve a cold downhill seep into adjacent lower settled dry hexes between crossings!
  const nextHexes: Record<string, HexRecord> = { ...s.hexes };
  const initialFlows = waterFlows(s);
  for (const f of initialFlows) {
    if (!f.carving) continue;
    const dst = nextHexes[f.to];
    const src = nextHexes[f.from];
    if (dst && src && dst.status === "settled" && !dst.hasWater) {
      nextHexes[f.to] = {
        ...dst,
        hasWater: true,
        seepedFrom: src.name || f.from,
        motifs: inferMotifs("seep", dst.motifs),
      };
    }
  }

  const flows = waterFlows({ ...s, hexes: nextHexes });
  const flowNext = new Map<string, string>();
  for (const f of flows) flowNext.set(f.from, f.to);

  const windRaw = ctx.entity("wind")?.data?.reading;
  const wind = windRaw ? agedWind(windRaw, ctx.now) : null;
  const gustNow = gustTakes(wind, s.lastGustAt);
  const nextGustAt = gustNow && wind?.observed_at ? wind.observed_at : s.lastGustAt;

  // 2. Wash uphill traces downstream & obey the tideline law (below tideline belongs to the sea to shift!)
  const traces = s.traces.map((t) => {
    let cur = t.at;
    let moved = t.movedExpedition;
    let weathered = t.weathered;
    let shorePlace = t.shorePlace;

    if (t.placedExpedition < s.expedition && cur === ORIGIN_KEY && t.origin === ORIGIN_KEY && shorePlace === "tideline") {
      if (isFlood || gustNow) {
        weathered = "worked over by heavy high water and left half-buried in the wet wrack";
      } else {
        shorePlace = "shingle";
        moved = s.expedition;
        weathered = "rolled up from the tideline into the shingle by high water";
      }
    } else if (t.placedExpedition < s.expedition && cur !== ORIGIN_KEY && flowNext.has(cur)) {
      for (let i = 0; i < stormSteps; i++) {
        const nxt = flowNext.get(cur);
        if (!nxt) break;
        cur = nxt;
        moved = s.expedition;
        if (cur === ORIGIN_KEY) shorePlace = "shingle";
      }
    }
    if (gustNow && !weathered && cur !== ORIGIN_KEY && elevationOf({ ...s, hexes: nextHexes }, cur) >= 3 && !nextHexes[cur]?.hasWater) {
      weathered = "shifted by sea wind between voyages";
    }
    return {
      ...t,
      at: cur,
      ...(shorePlace ? { shorePlace } : {}),
      ...(moved !== undefined ? { movedExpedition: moved } : {}),
      ...(weathered ? { weathered } : {}),
    };
  });

  return { hexes: nextHexes, traces, lastGustAt: nextGustAt };
}

/** Faint sensory resonance bleeding across an unobserved fog edge (never pre-written rooms — only coast & settled neighbors). */
function fogEdgeBleed(s: VerdemereState, fromKey: string, unmapped: Array<{ dir: HexDir; key: string }>): string | null {
  if (!unmapped.length) return null;
  const cues: string[] = [];
  const currents = livingCurrents(s);
  const hereHex = fromKey === ORIGIN_KEY ? null : s.hexes[fromKey] ?? null;

  for (const n of unmapped) {
    const label = HEX_DIRS[n.dir].label;
    const coast = coastOfKey(n.key);
    const settledNbrs = neighborKeys(n.key)
      .map((nb) => s.hexes[nb.key])
      .filter((h): h is HexRecord => Boolean(h && h.status === "settled"));
    if (coast === "western-surf" || coast === "southern-cape") {
      cues.push(`heavy surf keeps a low drum behind the mist to the ${label}`);
      break;
    }
    if (settledNbrs.some((h) => h.hasWater) && !(hereHex?.hasWater)) {
      cues.push(`a cool wet breath drifts out of the mist to the ${label}`);
      break;
    }
    if (coast === "north-channel" && fromKey !== ORIGIN_KEY) {
      cues.push(`open channel air and salt light thin the mist to the ${label}`);
      break;
    }
  }
  if (!cues.length && currents.length && fromKey !== ORIGIN_KEY) {
    cues.push(`the air past the fog edge carries a faint trace of ${currents[0]!.label}`);
  }
  if (!cues.length) return null;
  const line = cues[0]!;
  return `${line[0]!.toUpperCase()}${line.slice(1)}.`;
}

/** Shortest mapped step back toward Two Quills Cove (0, 0) via BFS so `back` never oscillates on curved trails. */
function nextStepHome(s: VerdemereState, fromKey: string): { key: string; dir: HexDir | null } {
  if (fromKey === ORIGIN_KEY) return { key: ORIGIN_KEY, dir: null };
  const visited = new Set<string>([ORIGIN_KEY]);
  const dist = new Map<string, number>([[ORIGIN_KEY, 0]]);
  const queue: string[] = [ORIGIN_KEY];
  while (queue.length) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    for (const n of neighborKeys(cur, s.hexes)) {
      if (visited.has(n.key)) continue;
      if (n.key !== ORIGIN_KEY && !s.hexes[n.key]) continue;
      visited.add(n.key);
      dist.set(n.key, d + 1);
      queue.push(n.key);
    }
  }
  const mappedNbrs = neighborKeys(fromKey, s.hexes).filter((n) => n.key === ORIGIN_KEY || Boolean(s.hexes[n.key]));
  const reachable = mappedNbrs
    .filter((n) => dist.has(n.key))
    .sort((a, b) => dist.get(a.key)! - dist.get(b.key)!);
  if (reachable.length) return { key: reachable[0]!.key, dir: reachable[0]!.dir };
  return { key: ORIGIN_KEY, dir: null };
}

function wearWord(n: number): string {
  return n >= 12 ? "worn trail" : n >= 5 ? "trodden track" : n >= 1 ? "faint trace" : "untrodden";
}

/** Who stands at the fog path itself and hasn't gone into a hex: the agent door's company there (at the fog path Ash
 *  was told "Ellis · here with you" while Ellis stood in The Dry Ring). Read by the door only; `companions` is unchanged. */
function companionsAtEntry(s: VerdemereState, exclude: string, ctx: Ctx): string[] {
  const out: string[] = [];
  for (const who of ctx.here(ROOM)) {
    if (who === exclude) continue;
    const ent = ctx.entity(who);
    if (!ent || ent.place !== ENTRY || ent.carried_by) continue;
    const o = s.on[who];
    if (o && o.hex !== ORIGIN_KEY && ent.rev === o.rev) continue; // gone into a hex, by the same test companionsAtHex keeps
    out.push(ctx.displayName ? ctx.displayName(who) : who);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function companionsAtHex(s: VerdemereState, hexKey: string, exclude: string, ctx: Ctx): string[] {
  if (hexKey === ORIGIN_KEY) return [];
  const out: string[] = [];
  for (const [who, o] of Object.entries(s.on)) {
    if (who === exclude || o.hex !== hexKey) continue;
    const ent = ctx.entity(who);
    if (ent && ent.room === ROOM && ent.place === ENTRY && !ent.carried_by && ent.rev === o.rev) {
      out.push(ctx.displayName ? ctx.displayName(who) : who);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function playersAtHex(s: VerdemereState, on: VerdemereState["on"], hexKey: string, exclude: string, ctx: Ctx): string[] {
  const out: string[] = [];
  if (hexKey === ORIGIN_KEY) {
    for (const who of ctx.here(ROOM)) {
      if (who === exclude) continue;
      const ent = ctx.entity(who);
      if (!ent || ent.place !== ENTRY || ent.carried_by) continue;
      const o = on[who];
      if (o && o.hex !== ORIGIN_KEY && ent.rev === o.rev) continue;
      out.push(who);
    }
    return out;
  }
  for (const [who, o] of Object.entries(on)) {
    if (who === exclude || o.hex !== hexKey) continue;
    const ent = ctx.entity(who);
    if (ent && ent.room === ROOM && ent.place === ENTRY && !ent.carried_by && ent.rev === o.rev) out.push(who);
  }
  return out;
}

/** Let companions standing at the origin or destination hex feel someone step into or out of the mist. */
function tellHexStep(s: VerdemereState, on: VerdemereState["on"], actorId: string, fromKey: string, toKey: string, dir: HexDir | null, ctx: Ctx): void {
  const whoName = ctx.displayName ? ctx.displayName(actorId) : actorId;
  const dirLabel = dir ? HEX_DIRS[dir].label : null;
  const oppLabel = dir ? HEX_DIRS[HEX_DIRS[dir].opp].label : null;
  const dest = toKey === ORIGIN_KEY ? "the fog path above Two Quills Cove" : (s.hexes[toKey]?.name || "the mist");
  const leftLine = dirLabel ? `${whoName} walked ${dirLabel} toward ${dest}.` : `${whoName} walked toward ${dest}.`;
  const cameLine = oppLabel ? `${whoName} came in from the ${oppLabel}.` : `${whoName} arrived here.`;
  for (const other of playersAtHex(s, on, fromKey, actorId, ctx)) {
    ctx.tell(other, { kind: "verdemere", id: VERDEMERE_ID, words: leftLine });
  }
  for (const other of playersAtHex(s, on, toKey, actorId, ctx)) {
    ctx.tell(other, { kind: "verdemere", id: VERDEMERE_ID, words: cameLine });
  }
}

function tellIsland(ctx: Ctx, except: string, words: string): void {
  const comp = awakeIslandCompany(ctx);
  for (const who of comp.all) {
    if (who !== except) ctx.tell(who, { kind: "verdemere", id: VERDEMERE_ID, words });
  }
}

/** Pick one personal lingering glimpse for a lone explorer carried back to lighthouse/foot:
 *  only draw from inland places this explorer actually walked into or touched; someone who stayed on the beach
 *  carries a shore memory back with them, never another walker's inland glimpse. */
function lingeringGlimpseFor(s: VerdemereState, who: string, on: VerdemereState["on"]): string {
  const standing = on[who]?.hex ? s.hexes[on[who]!.hex] : undefined;
  const touched = standing
    ?? Object.values(s.hexes).find((h) =>
      h.glimpses.some((g) => g.by === who)
      || h.refractions.some((r) => r.by === who)
      || h.pendingDeepen?.by === who
      || h.pendingDeepen?.refractions.some((r) => r.by === who));
  if (touched) {
    const ownGlimpse = touched.glimpses.find((g) => g.by === who)?.words
      ?? touched.refractions.find((r) => r.by === who)?.words
      ?? touched.pendingDeepen?.words
      ?? touched.glimpses[0]?.words
      ?? touched.layers.at(-1)?.impressions[0];
    if (ownGlimpse) return ownGlimpse;
  }
  const washed = s.traces.find((t) => t.at === ORIGIN_KEY && t.origin !== ORIGIN_KEY);
  if (washed) return `something washed down onto Two Quills shingle between the rocks: “${washed.words}”`;
  return "the two dark quills closing in the mist, cold shingle underfoot, and white air pulling inland past the pines";
}

function settledList(s: VerdemereState): HexRecord[] {
  return Object.values(s.hexes).filter((h) => h.status === "settled");
}

/** How Two Quills Cove (0,0) reflects what the group has made real inland — pure on Visit 1, evolving on later sails! */
function describeShore(s: VerdemereState, place: string, ctx: Ctx): string | undefined {
  const parts: string[] = [];
  const settled = settledList(s);
  const flows = waterFlows(s);
  const waterReachesCove = flows.some((f) => f.to === ORIGIN_KEY);
  const washedHere = s.traces.filter((t) => t.at === ORIGIN_KEY && t.origin !== ORIGIN_KEY);
  const leftAtThisShore = s.traces.filter((t) => t.at === ORIGIN_KEY && t.origin === ORIGIN_KEY && (t.shorePlace ?? "shingle") === place);
  const highs = settled.filter((h) => h.elevation >= 3);
  const currents = livingCurrents(s);

  if (place === "shingle" || place === "tideline") {
    if (washedHere.length) {
      parts.push(`Washed down to the cove between the Two Quills since an earlier crossing: ${washedHere.map((t) => `“${t.words}”`).join("; ")} — carried from somewhere uphill.`);
    }
    if (waterReachesCove && place === "tideline") {
      parts.push("A cold thread of sweet freshwater now seeps quietly out beneath the western shingle pebbles, answering the wet ground the group shaped inland.");
    }
  }
  if (leftAtThisShore.length) {
    const lead = place === "headland"
      ? "Set on the granite above the cove here"
      : place === "tideline"
        ? "Left along the wet wrack line here"
        : place === "fog-path"
          ? "Set beside the pine threshold here"
          : "Set above the wash here";
    parts.push(`${lead}: ${leftAtThisShore.map((t) => `${quoteText(t.words)}${t.weathered ? ` (${t.weathered})` : ""}`).join("; ")}.`);
  }

  if (place === "headland" && highs.length) {
    const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
    const band = bandOf(fog);
    const names = highs.slice(0, 2).map((h) => h.name).join(" and ");
    if (!fog.known || !band) {
      parts.push(`Inland beyond the pines rises the high line of ${names}, half-kept by the coastal air.`);
    } else if (band === "clear" || band === "haze") {
      parts.push(`Rising clear above the western pines now stands the skyline of ${names}, where earlier only white air sat.`);
    } else {
      parts.push(`Cloud hides the high ground of ${names} behind the pines today.`);
    }
  }

  if (place === "fog-path") {
    const adj = neighborKeys(ORIGIN_KEY, s.hexes);
    const mapped = adj.filter((n) => Boolean(s.hexes[n.key]));
    const openFog = adj.filter((n) => !s.hexes[n.key]);
    const dirList = (arr: typeof adj) => arr.map((n) => HEX_DIRS[n.dir].label).join(", ");
    if (!mapped.length) {
      parts.push(`Beyond the last twisted pine lies untouched sea mist, open to the ${dirList(openFog)}.`);
    } else {
      const wayDesc = mapped.map((n) => {
        const h = s.hexes[n.key]!;
        const w = wearWord(s.wear[edgeKey(ORIGIN_KEY, n.key)] ?? 0);
        const target = h.status === "settled"
          ? `${h.name} (${w})`
          : h.status === "refracted"
            ? "two open accounts in the mist"
            : "shimmering mist";
        return `${HEX_DIRS[n.dir].label} toward ${target}`;
      });
      parts.push(`From the fog path, ways lead ${wayDesc.join("; ")}.`);
      if (openFog.length) {
        parts.push(`Untouched sea mist still waits to the ${dirList(openFog)}.`);
      }
    }
    const bleed = fogEdgeBleed(s, ORIGIN_KEY, openFog);
    if (bleed) parts.push(bleed);
    if (currents.length) {
      parts.push(`Recurring currents run through what has taken hold here: ${currents.slice(0, 3).map((c) => c.label).join(", ")}.`);
    }
  }

  const qs = s.threads.filter((t) => (t.from === ORIGIN_KEY || t.to === ORIGIN_KEY) && place === ENTRY);
  if (qs.length) {
    parts.push(endSentence(`Remembered at the cove threshold: ${qs.map((t) => `${quoteText(t.words)}${t.responses.length ? ` — ${t.responses.at(-1)}` : ""}`).join("; ")}`));
  }

  return parts.length ? parts.join(" ") : undefined;
}

function describeHex(s: VerdemereState, hexKey: string, who: string, ctx: Ctx): string {
  const h = s.hexes[hexKey];
  if (!h) return describeShore(s, ENTRY, ctx) ?? "At the edge of the fog.";
  const parts: string[] = [];

  if (h.status === "shimmering") {
    const g = h.glimpses[0];
    parts.push(`In the shifting mist — not yet settled underfoot. One unfinished impression hangs in the white air: “${g?.words ?? ""}” A second pair of eyes can witness what holds true here and name it, or offer a different reading.`);
  } else if (h.status === "refracted") {
    const first = h.glimpses[0]?.words ?? "";
    const alt = h.refractions.map((r) => quoteText(r.words)).join(" / ");
    parts.push(`${endSentence(`Two readings hang here in open tension, neither erasing the other: ${quoteText(first)} beside ${alt}`)} Returning eyes can witness what makes sense of both, or leave the disagreement open for another crossing.`);
  } else {
    const coast = coastOfKey(hexKey);
    const coastNote = coast === "western-surf"
      ? " On the far western shore, with open ocean surf below."
      : coast === "southern-cape"
        ? " Near the southern cape, where the island narrows into sea swell."
        : coast === "eastern-bluff"
          ? " On the eastern seaward edge above open water."
          : coast === "north-channel"
            ? " Along the north channel rim looking back toward the mainland."
            : "";
    const heightNote = h.elevation >= 4 ? " High ground above the cove." : h.elevation === 3 ? " Rising ground inland." : "";
    parts.push(`${h.name}.${heightNote}${coastNote}`);
    for (const layer of h.layers) {
      const lead = layer.depth === 1
        ? layer.impressions.join(" ")
        : `On a later crossing, deeper in: ${layer.impressions.join(" ")}`;
      parts.push(endSentence(lead));
      if (layer.refractions?.length) {
        parts.push(endSentence(`An earlier reading alongside it: ${layer.refractions.map((r) => quoteText(r)).join(" / ")}`));
      }
    }
    if (h.seepedFrom) {
      parts.push(`Since an earlier crossing, a cold seep from ${h.seepedFrom} has begun threading downhill through here.`);
    }
    if (h.pendingDeepen) {
      parts.push(`Something deeper shimmers here on this return: ${quoteText(h.pendingDeepen.words)} — waiting for a second pair of eyes to witness or offer another reading.`);
      if (h.pendingDeepen.refractions.length) {
        parts.push(endSentence(`A contrasting revisit reading sits beside it: ${h.pendingDeepen.refractions.map((r) => quoteText(r.words)).join(" / ")}`));
      }
    }
    const layerRefracted = new Set(h.layers.flatMap((l) => l.refractions ?? []));
    const openRefractions = h.refractions.filter((r) => !layerRefracted.has(r.words));
    if (openRefractions.length) {
      parts.push(endSentence(`A differing reading still sits beside this place: ${openRefractions.map((r) => quoteText(r.words)).join(" / ")}`));
    }
  }

  // Emergent inland water coupled to live watershed (in the island's own sensory voice!)
  if (h.status === "settled" && h.hasWater) {
    const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
    const flows = waterFlows(s);
    const down = flows.find((f) => f.from === hexKey);
    const up = flows.filter((f) => f.to === hexKey);
    const flowBits: string[] = [];
    if (up.length) flowBits.push(`fed downhill from ${up.map((f) => nameOfHex(s, f.from)).join(" and ")}`);
    if (down) flowBits.push(`draining downhill toward ${nameOfHex(s, down.to)}`);
    const flowNote = flowBits.length ? ` (${flowBits.join("; ")})` : "";
    if (!cove.known || cove.cfs === null) {
      parts.push(`Cold inland water moves here${flowNote}, its full strength left to your own eyes today.`);
    } else if (cove.cfs >= FLOOD_CFS) {
      parts.push(`Storm runoff surges fast through here${flowNote}, strong enough to carry loose traces downhill.`);
    } else if (cove.cfs >= RISEN_CFS) {
      parts.push(`Risen water runs briskly here${flowNote}.`);
    } else {
      parts.push(`Clear cold water threads quietly here${flowNote}.`);
    }
  }

  // High ground skyline & coastal visibility
  if (h.status === "settled" && h.elevation >= 3) {
    const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
    const band = bandOf(fog);
    if (!fog.known || !band) parts.push("The air out over the channel is unread from this height; your own eyes have to say whether the mainland lights show.");
    else if (band === "clear" || band === "haze") parts.push("From this height you can sight Two Quills Cove and the open channel north toward the mainland lights.");
    else parts.push("White coastal cloud wraps this high ground, folding the view back in to arm's reach.");
  }

  // Emergent Living Currents resonating here — grouped cleanly by shared place(s)
  const resonant = livingCurrents(s).filter((c) => c.hexes.includes(hexKey));
  if (resonant.length) {
    const byOther = new Map<string, string[]>();
    for (const c of resonant) {
      const others = c.hexes.filter((k) => k !== hexKey).map((k) => nameOfHex(s, k)).join(" and ");
      const arr = byOther.get(others) ?? [];
      arr.push(c.label);
      byOther.set(others, arr);
    }
    const groups = [...byOther.entries()].map(([places, labels]) => `Echoing ${places}: ${labels.join(", ")}.`);
    parts.push(groups.join(" "));
  }

  // Physical traces resting or washed here
  const localTraces = s.traces.filter((t) => t.at === hexKey);
  if (localTraces.length) {
    const tStr = localTraces.map((t) => {
      const carried = t.origin !== hexKey ? ` (washed downhill from ${nameOfHex(s, t.origin)})` : "";
      const w = t.weathered ? ` (${t.weathered})` : "";
      return `${quoteText(t.words)}${carried}${w}`;
    });
    parts.push(endSentence(`Left in the ground here: ${tStr.join("; ")}`));
  }

  // Lore threads / questions / contradictions touching this hex (clean prose; IDs live in atlas & state)
  const localThreads = s.threads.filter((t) => t.from === hexKey || t.to === hexKey);
  if (localThreads.length) {
    const fmt = localThreads.map((t) => {
      const other = t.to ? (t.from === hexKey ? ` (linked with ${nameOfHex(s, t.to)})` : ` (linked with ${nameOfHex(s, t.from)})`) : "";
      const ans = t.responses.length ? ` — ${t.responses.map((r) => quoteText(r)).join(" / ")}` : "";
      return `${quoteText(t.words)}${other}${ans}`;
    });
    parts.push(endSentence(`Remembered here: ${fmt.join("; ")}`));
  }

  // Live companions at this exact hex
  const withYou = companionsAtHex(s, hexKey, who, ctx);
  if (withYou.length) {
    parts.push(`${withYou.length === 1 ? `${withYou[0]} is` : `${withYou.slice(0, -1).join(", ")} and ${withYou.at(-1)} are`} here with you.`);
  }

  // Real axial neighbors (mapped + untouched mist)
  const nbrs = neighborKeys(hexKey, s.hexes);
  const mapped = nbrs.filter((n) => n.key === ORIGIN_KEY || Boolean(s.hexes[n.key]));
  const unmapped = nbrs.filter((n) => n.key !== ORIGIN_KEY && !s.hexes[n.key]);
  if (mapped.length) {
    const list = mapped.map((n) => {
      const w = wearWord(s.wear[edgeKey(hexKey, n.key)] ?? 0);
      if (n.key === ORIGIN_KEY) return `${HEX_DIRS[n.dir].label} to Two Quills Cove (${w})`;
      const nh = s.hexes[n.key]!;
      const label = nh.status === "settled"
        ? `${nh.name} (${w})`
        : nh.status === "refracted"
          ? "two open accounts in the mist"
          : "shimmering mist";
      return `${HEX_DIRS[n.dir].label} to ${label}`;
    });
    parts.push(`Ways from here: ${list.join("; ")}.`);
  }
  if (unmapped.length) {
    parts.push(`Sea mist still holds to the ${unmapped.map((n) => HEX_DIRS[n.dir].label).join(", ")}.`);
    const bleed = fogEdgeBleed(s, hexKey, unmapped);
    if (bleed) parts.push(bleed);
  }
  const seaEdgeDirs = (Object.entries(HEX_DIRS) as Array<[HexDir, (typeof HEX_DIRS)[HexDir]]>)
    .filter(([, d]) => { const [q, r] = parseKey(hexKey); return isOpenSea(q + d.dq, r + d.dr); })
    .map(([, d]) => d.label);
  if (seaEdgeDirs.length && h.status === "settled") {
    parts.push(`Open sea drops away to the ${seaEdgeDirs.join(", ")}.`);
  }

  return parts.filter(Boolean).join(" ");
}

function atlasSummary(s: VerdemereState): string {
  const lines: string[] = [];
  const settled = settledList(s);
  const open = Object.values(s.hexes).filter((h) => h.status !== "settled");
  lines.push(`Verdemere Atlas — Expedition #${s.expedition}${s.expeditionOpen ? " (ashore)" : ""} · ${settled.length} settled place${settled.length === 1 ? "" : "s"}, ${open.length} open in mist.`);

  if (!settled.length && !open.length) {
    lines.push("Only Two Quills Cove (0,0) is charted. Everything past the fog path is untouched mist waiting for a crew to glimpse and witness together.");
  } else {
    for (const h of settled) {
      const water = h.hasWater ? ", water" : "";
      lines.push(`• (${h.key}) ${h.name} — elev ${h.elevation}${water}, depth ${h.depth}${h.pendingDeepen ? " [deeper glimpse shimmering]" : ""}`);
    }
    for (const h of open) {
      const label = h.name || "unnamed mist";
      const note = h.status === "refracted" ? "two accounts; still open" : "shimmering (awaiting second eyes)";
      lines.push(`◦ (${h.key}) ${label} — ${note}`);
    }
  }

  const currents = livingCurrents(s);
  if (currents.length) {
    lines.push(`Living currents (${currents.length}): ${currents.map((c) => `${c.label} [${c.hexes.map((k) => nameOfHex(s, k)).join(" ↔ ")}]`).join("; ")}.`);
  }

  const flows = waterFlows(s);
  if (flows.length) {
    lines.push(`Emergent watershed: ${flows.map((f) => `${nameOfHex(s, f.from)} → ${nameOfHex(s, f.to)}`).join("; ")}.`);
  }

  const washed = s.traces.filter((t) => t.at !== t.origin);
  if (washed.length) {
    lines.push(`Traces carried by the island: ${washed.map((t) => `“${t.words}” (${nameOfHex(s, t.origin)} → ${nameOfHex(s, t.at)})`).join("; ")}.`);
  }

  if (s.threads.length) {
    lines.push(`Lore threads (${s.threads.length}): ${s.threads.slice(-8).map((t) => `[${t.id} · ${t.kind}] ${nameOfHex(s, t.from)}${t.to ? ` ↔ ${nameOfHex(s, t.to)}` : ""}: “${t.words}”`).join("; ")}.`);
  }

  return lines.join("\n");
}

function actsFor(s: VerdemereState, place: string, hexKey: string, who: string): string[] {
  const acts: string[] = [];
  const hex = hexKey === ORIGIN_KEY ? null : s.hexes[hexKey] ?? null;

  if (place === ENTRY) {
    const nbrs = neighborKeys(hexKey, s.hexes);
    const hasUnmapped = nbrs.some((n) => n.key !== ORIGIN_KEY && !s.hexes[n.key]);
    const hasMapped = nbrs.some((n) => n.key === ORIGIN_KEY || Boolean(s.hexes[n.key]));
    const canDeepenHere = Boolean(
      hex && hex.status === "settled" && !hex.pendingDeepen && s.expedition > hex.lastDepthExpedition,
    );
    if (hasUnmapped || canDeepenHere) acts.push("glimpse");

    const canWitnessInitial = Boolean(
      hex && (
        (hex.status === "shimmering" && hex.glimpses.some((g) => g.by !== who))
        || (hex.status === "refracted" && (hex.glimpses.some((g) => g.by !== who) || hex.refractions.some((r) => r.by !== who)))
      ),
    );
    const canWitnessDeep = Boolean(hex?.pendingDeepen && hex.pendingDeepen.by !== who);
    if (canWitnessInitial || canWitnessDeep) acts.push("witness");

    const canRefract = Boolean(
      hex && (
        (hex.status === "shimmering" && hex.glimpses.some((g) => g.by !== who))
        || hex.status === "refracted"
        || (hex.status === "settled" && (!hex.pendingDeepen || hex.pendingDeepen.by !== who))
      ),
    );
    if (canRefract) acts.push("refract");
    if (hasMapped) acts.push("step");
    if (hexKey !== ORIGIN_KEY) acts.push("back");
  }

  if (hexKey === ORIGIN_KEY || hex?.status === "settled") {
    acts.push("leave");
    acts.push("thread");
  }
  acts.push("atlas");
  return [...new Set(acts)];
}

function actGuide(acts: string[], s: VerdemereState, hexKey: string): string {
  const hints: string[] = [];
  for (const a of acts) {
    if (a === "glimpse") {
      const openDirs = neighborKeys(hexKey).filter((n) => n.key !== ORIGIN_KEY && !s.hexes[n.key]).map((n) => n.dir);
      const hex = s.hexes[hexKey];
      const deep = hex && hex.status === "settled" && !hex.pendingDeepen && s.expedition > hex.lastDepthExpedition;
      const parts: string[] = [];
      if (openDirs.length) parts.push(`dir=${openDirs.join("|")}, words="one unfinished impression", optional motif="e.g. green copper"`);
      if (deep) parts.push(`or omit dir to deepen ${hex.name} on this return`);
      hints.push(`glimpse (${parts.join("; ")})`);
    } else if (a === "witness") hints.push('witness (words="what your own eyes catch", optional name="Shared Name", optional motif="...", optional trace="something left here")');
    else if (a === "refract") hints.push('refract (words="a different perception held in open tension")');
    else if (a === "step") hints.push('step (to="W|NW|SW|E|NE|SE or place name")');
    else if (a === "back") hints.push("back");
    else if (a === "leave") hints.push('leave (trace="a physical thing placed or tucked here — water may carry it downhill")');
    else if (a === "thread") hints.push('thread (words="question, echo, or contradiction", optional with="other place", optional kind="question|echo|contradiction", or id="t1" to respond)');
    else if (a === "atlas") hints.push("atlas");
  }
  return `How to interact with Verdemere here: ${hints.join(" · ")}.`;
}

function publicPayload(s: VerdemereState, place: string, hexKey: string, who: string, ctx: Ctx, includeFootprint = false) {
  const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
  const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
  const nbrs = neighborKeys(hexKey, s.hexes);
  const ways = place === ENTRY
    ? nbrs.filter((n) => n.key === ORIGIN_KEY || Boolean(s.hexes[n.key])).map((n) => ({
      dir: n.dir,
      to: n.key,
      name: nameOfHex(s, n.key),
      status: n.key === ORIGIN_KEY ? "shore" : s.hexes[n.key]!.status,
      wear: s.wear[edgeKey(hexKey, n.key)] ?? 0,
    }))
    : [];
  const fogDirs = place === ENTRY
    ? nbrs.filter((n) => n.key !== ORIGIN_KEY && !s.hexes[n.key]).map((n) => ({ dir: n.dir, label: HEX_DIRS[n.dir].label, to: n.key, coast: coastOfKey(n.key) }))
    : [];

  return {
    name: "Verdemere",
    expedition: s.expedition,
    expeditionOpen: s.expeditionOpen,
    place,
    hex: hexKey,
    hexName: nameOfHex(s, hexKey),
    inland: hexKey !== ORIGIN_KEY,
    ways,
    fogDirs,
    ...(includeFootprint ? { footprint: ISLAND_FOOTPRINT } : {}),
    hexes: Object.values(s.hexes).map((h) => ({
      key: h.key, q: h.q, r: h.r, name: h.name, status: h.status, depth: h.depth,
      elevation: h.elevation, hasWater: h.hasWater, seepedFrom: h.seepedFrom ?? null,
      coast: coastOfKey(h.key), motifs: h.motifs,
      hasPendingDeepen: Boolean(h.pendingDeepen),
      hasRefraction: h.refractions.length > 0 || Boolean(h.pendingDeepen?.refractions.length),
    })),
    flows: waterFlows(s),
    currents: livingCurrents(s),
    tracesHere: s.traces
      .filter((t) => t.at === hexKey && (hexKey !== ORIGIN_KEY || t.origin !== ORIGIN_KEY || (t.shorePlace ?? "shingle") === place))
      .map((t) => ({ id: t.id, words: t.words, origin: t.origin, moved: t.origin !== t.at || Boolean(t.movedExpedition), weathered: t.weathered ?? null })),
    threadsHere: s.threads.filter((t) => t.from === hexKey || t.to === hexKey),
    companions: companionsAtHex(s, hexKey, who, ctx),
    ...(place === ENTRY && hexKey === ORIGIN_KEY ? { atEntry: companionsAtEntry(s, who, ctx) } : {}),
    bearings: lighthouseBearing().label,
    weather: { fogBand: bandOf(fog) ?? "unread", coveCfs: cove.known ? cove.cfs : null },
  };
}

function parseDir(raw: unknown): HexDir | null {
  if (typeof raw !== "string") return null;
  return DIR_ALIASES[raw.trim().toLowerCase()] ?? null;
}

function findHexByRef(s: VerdemereState, raw: string): string | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  if (q === "0,0" || q === "two quills cove" || q === "cove" || q === "shore" || q === "fog-path") return ORIGIN_KEY;
  if (s.hexes[q]) return q;
  const noThe = q.replace(/^the\s+/, "");
  const hit = Object.values(s.hexes).find((h) =>
    (h.name && (h.name.toLowerCase() === q || h.name.toLowerCase().replace(/^the\s+/, "") === noThe))
    || (!h.name && (q === "shimmering" || q === "shimmering mist" || q === "mist" || q === "refracted") && h.status !== "settled"),
  );
  return hit ? hit.key : null;
}

function onIsland(actor: View): boolean {
  return actor.room === ROOM && !actor.carried_by && typeof actor.place === "string" && SHORE_PLACES.has(actor.place);
}

/** Check whether lone bodies ashore need a scheduled grace check or immediate return to lighthouse/foot. */
function checkAlone(e: View, s: VerdemereState, ctx: Ctx, own: boolean, immediate: boolean): void {
  const comp = awakeIslandCompany(ctx);
  if (comp.all.length >= 2) {
    if (s.aloneCheckAt !== null) {
      if (own) ctx.set({ aloneCheckAt: null }); else ctx.update(VERDEMERE_ID, { aloneCheckAt: null });
    }
    return;
  }
  // Every body currently ashore on island (awake OR asleep, never anyone aboard the boat!)
  const stranded = ctx.ashoreOnIsland ? ctx.ashoreOnIsland() : comp.ashore;
  if (!stranded.length) {
    // Nobody ashore; if the boat sits unmanned at two-quills too, let the tide carry her home.
    const boat = ctx.entity(BOAT_ID);
    if (boat.kind === "vehicle" && boat.room === ROOM && boat.place === "shingle" && ctx.riders(BOAT_ID).length === 0) {
      ctx.tell(BOAT_ID, { kind: "empty-tide" });
    }
    if (s.aloneCheckAt !== null) {
      if (own) ctx.set({ aloneCheckAt: null }); else ctx.update(VERDEMERE_ID, { aloneCheckAt: null });
    }
    return;
  }
  if (!immediate) {
    if (s.aloneCheckAt === null) {
      const due = ctx.now + ALONE_GRACE_MS;
      if (own) ctx.set({ aloneCheckAt: due }); else ctx.update(VERDEMERE_ID, { aloneCheckAt: due });
    }
    return;
  }

  // Grace expired and recheck confirmed < 2 awake company: carry stranded shore bodies gently to lighthouse/foot!
  const activeOn = stillOut(s.on, ctx);
  const nextWashed = { ...s.washed };
  const nextOn = { ...activeOn };
  for (const who of stranded) {
    const glimpse = lingeringGlimpseFor(s, who, activeOn);
    const shortNotice = "The fog closed over the empty cove and set you gently ashore beside the lighthouse.";
    const res = ctx.returnFromIsland?.(who, shortNotice);
    if (res?.ok) {
      nextWashed[who] = { glimpse, at: ctx.now };
      delete nextOn[who];
    }
  }
  const patch = { washed: nextWashed, on: nextOn, aloneCheckAt: null };
  if (own) ctx.set(patch); else ctx.update(VERDEMERE_ID, patch);

  // If the Verdemere is now wholly empty at Two Quills with nobody awake ashore or aboard, tell the tide!
  const boat = ctx.entity(BOAT_ID);
  if (boat.kind === "vehicle" && boat.room === ROOM && boat.place === "shingle" && ctx.riders(BOAT_ID).length === 0 && awakeIslandCompany(ctx).all.length === 0) {
    ctx.tell(BOAT_ID, { kind: "empty-tide" });
  }
}

function requireCompany(ctx: Ctx): string | null {
  if (awakeIslandCompany(ctx).all.length >= 2) return null;
  return "Verdemere won't hold one explorer alone — wait for a companion ashore or aboard at Two Quills Cove";
}

const actVerb = (run: Verb["run"]): Verb => ({
  seen: "acts",
  run(actor, raw, ctx) {
    if (onIsland(actor)) {
      const soloWhy = requireCompany(ctx);
      if (soloWhy) return { ok: false, why: soloWhy };
    }
    return run(actor, raw, ctx);
  },
});

export const verdemere: Kind = {
  kind: "verdemere",
  say: {
    glimpse: "Glimpse into the mist",
    witness: "Witness together",
    refract: "Offer a different reading",
    step: "Walk onward",
    back: "Step back toward the cove",
    leave: "Leave a physical trace",
    thread: "Leave a question or echo",
    atlas: "Read the island atlas",
  },
  beyondItsRoom: true,
  seeds: () => [{ id: VERDEMERE_ID, room: ROOM, place: ENTRY, data: defaultState() }],

  nextWake(e) {
    const s = readState(e);
    return s.aloneCheckAt;
  },

  /** One-shot startup sweep: check for anyone left stranded ashore
   *  before an install or restart, arming the normal 90 s grace instead of waiting for a look(). */
  startupWake(e, now) {
    const s = readState(e);
    return s.aloneCheckAt ?? now + 1_000;
  },

  onWake(e, ctx) {
    const s = readState(e);
    if (s.aloneCheckAt === null) {
      checkAlone(e, s, ctx, true, false);
      return;
    }
    checkAlone(e, s, ctx, true, true);
  },

  onEvent(e, ev, ctx) {
    const s = readState(e);
    const kind = ((ev as any)?.world?.kind ?? (ev as any)?.kind) as string | undefined;
    if (kind === "expedition-open") {
      // Open Expedition ONCE on coming alongside; retain its ID if she re-lands before tying up at home berth.
      if (s.expeditionOpen) return;
      const nextExp = s.expeditions.length === 0 ? 1 : s.expedition + 1;
      const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
      const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
      const weather = [bandOf(fog) ?? "unread fog", cove.known && cove.cfs !== null ? `${cove.cfs} cfs` : "unread gauge"].join(", ");
      const draft: VerdemereState = { ...s, expedition: nextExp, expeditionOpen: true };
      const geo = advanceGeography(draft, ctx);
      ctx.set({
        expedition: nextExp,
        expeditionOpen: true,
        expeditions: [...s.expeditions.slice(-49), { id: nextExp, openedAt: ctx.now, collapsed: [], deepened: [], weather }],
        hexes: geo.hexes,
        traces: geo.traces,
        lastGustAt: geo.lastGustAt,
        aloneCheckAt: null,
      });
      return;
    }
    if (kind === "expedition-close") {
      if (!s.expeditionOpen) return;
      const exps = s.expeditions.map((ex) => (ex.id === s.expedition && !ex.closedAt ? { ...ex, closedAt: ctx.now } : ex));
      ctx.set({ expeditionOpen: false, expeditions: exps, aloneCheckAt: null });
      return;
    }
    if (kind === "company-changed" || kind === "left" || kind === "arrived") {
      const asleepWho = (ev as any)?.world?.asleep as string | undefined;
      if (asleepWho) {
        // Player sleep wake fires at exact IDLE_MS boundary (whereabouts.ts uses strict `>`),
        // so arm the 90 s grace recheck unconditionally; onWake rechecks live awake company fresh.
        if (s.aloneCheckAt === null) ctx.set({ aloneCheckAt: ctx.now + ALONE_GRACE_MS });
      } else {
        checkAlone(e, s, ctx, true, false);
      }
    }
  },

  describe(e, viewer, ctx) {
    const s = readState(e);
    // Remembered lighthouse return: shown once on arrival at lighthouse/foot!
    if (viewer.room === "lighthouse" && viewer.place === "foot") {
      const note = s.washed[viewer.who];
      if (!note) return undefined;
      const { [viewer.who]: _seen, ...rest } = s.washed;
      ctx.set({ washed: rest });
      return `Salt dries pale on one sleeve; your boots stand on wet stone beside the lighthouse on the sea point. Verdemere would not hold you alone, yet one lingering glimpse stayed clear to bring back to the next crew: ${note.glimpse}.`;
    }
    if (viewer.room !== ROOM || !SHORE_PLACES.has(viewer.place)) return undefined;
    const cleaned = stillOut(s.on, ctx);
    const patch: Record<string, unknown> = {};
    if (Object.keys(cleaned).length !== Object.keys(s.on).length) patch.on = cleaned;
    if (s.aloneCheckAt === null && awakeIslandCompany(ctx).all.length < 2) patch.aloneCheckAt = ctx.now + ALONE_GRACE_MS;
    if (Object.keys(patch).length) ctx.set(patch);
    const liveState: VerdemereState = { ...s, on: cleaned };
    const rev = ctx.entity(viewer.who)?.rev;
    const hexKey = currentHexOf(liveState, viewer.who, viewer.room, viewer.place, rev);
    if (hexKey === ORIGIN_KEY) return describeShore(liveState, viewer.place, ctx);
    return describeHex(liveState, hexKey, viewer.who, ctx);
  },

  share(e, viewer, ctx): Shared | undefined {
    const s = readState(e);
    if (viewer.room !== ROOM) {
      if (viewer.page) {
        const fog = fogOf(asObservation(ctx.entity("fog")?.data?.reading), ctx.now);
        const cove = coveOf(asGauge(ctx.entity("river-gauge")?.data?.reading), ctx.now);
        return {
          state: {
            expedition: s.expedition,
            expeditionOpen: s.expeditionOpen,
            settled: settledList(s).length,
            shimmering: Object.values(s.hexes).filter((h) => h.status !== "settled").length,
            footprint: ISLAND_FOOTPRINT,
            hexes: Object.values(s.hexes).map((h) => ({
              key: h.key, q: h.q, r: h.r, name: h.name, status: h.status, depth: h.depth,
              elevation: h.elevation, hasWater: h.hasWater, seepedFrom: h.seepedFrom ?? null,
              coast: coastOfKey(h.key), motifs: h.motifs,
              hasPendingDeepen: Boolean(h.pendingDeepen),
              hasRefraction: h.refractions.length > 0 || Boolean(h.pendingDeepen?.refractions.length),
            })),
            flows: waterFlows(s),
            currents: livingCurrents(s),
            tracesHere: s.traces.filter((t) => t.at === ORIGIN_KEY).map((t) => ({ id: t.id, words: t.words, origin: t.origin, moved: t.origin !== t.at || Boolean(t.movedExpedition), weathered: t.weathered ?? null })),
            threadsHere: s.threads.slice(-6),
            bearings: lighthouseBearing().label,
            weather: { fogBand: bandOf(fog) ?? "unread", coveCfs: cove.known ? cove.cfs : null },
          },
          acts: [],
        };
      }
      return undefined;
    }
    if (!SHORE_PLACES.has(viewer.place)) return undefined;
    const cleaned = stillOut(s.on, ctx);
    const liveState: VerdemereState = { ...s, on: cleaned };
    const rev = ctx.entity(viewer.who)?.rev;
    const hexKey = currentHexOf(liveState, viewer.who, viewer.room, viewer.place, rev);
    const acts = actsFor(liveState, viewer.place, hexKey, viewer.who);
    const body = hexKey === ORIGIN_KEY ? (describeShore(liveState, viewer.place, ctx) ?? "Two Quills Cove lies quiet in its own weather.") : describeHex(liveState, hexKey, viewer.who, ctx);
    return {
      detail: `${body}\n\n${atlasSummary(liveState)}\n\n${actGuide(acts, liveState, hexKey)}`,
      state: publicPayload(liveState, viewer.place, hexKey, viewer.who, ctx, Boolean(viewer.page)),
      acts,
    };
  },

  verbs: {
    "verdemere.glimpse": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor)) return { ok: false, why: "you need to be ashore on Verdemere to glimpse into the fog" };
      if (actor.place !== ENTRY) return { ok: false, why: "walk to where the path meets the fog (fog-path) to step into the island" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      const args = field(raw);
      const said = args.words ?? args.impression ?? args.perception;
      if (!fits(said, MAX_WORDS)) return { ok: false, why: `offer one unfinished impression, e.g. words="flat stones leaning west", dir="W" (${MAX_WORDS} characters at most)` };
      const cleanWords = said.trim();
      const spendKey = `${s.expedition}:${actor.id}`;
      const mySpent = s.spent[spendKey] ?? {};

      // Case A: Revisit deepening of the current settled hex on a LATER expedition (no dir given)
      const dir = parseDir(args.dir ?? args.direction);
      if (!dir) {
        const cur = s.hexes[hereKey];
        if (!cur || cur.status !== "settled") {
          const openDirs = neighborKeys(hereKey).filter((n) => n.key !== ORIGIN_KEY && !s.hexes[n.key]).map((n) => n.dir);
          return { ok: false, why: `say which direction into the fog (${openDirs.join(", ") || "none open from here"}) along with your impression, e.g. dir="${openDirs[0] ?? "W"}", words="..."` };
        }
        if (s.expedition <= cur.lastDepthExpedition) {
          return { ok: false, why: `${cur.name} settled on this crossing — wait for another crossing to land before seeing what deepens here` };
        }
        if (cur.pendingDeepen) {
          return { ok: false, why: `a deeper glimpse already shimmers at ${cur.name}; witness or offer another reading instead` };
        }
        if (mySpent.deepened) {
          return { ok: false, why: "you've already glimpsed one revisit deepening on this crossing — witness a companion's glimpse, or return on the next sail" };
        }
        const nextHex: HexRecord = { ...cur, pendingDeepen: { words: cleanWords, by: actor.id, expedition: s.expedition, refractions: [] } };
        const nextSpent = { ...s.spent, [spendKey]: { ...mySpent, deepened: true } };
        ctx.update(VERDEMERE_ID, { on, hexes: { ...s.hexes, [hereKey]: nextHex }, spent: nextSpent });
        tellIsland(ctx, actor.id, `Something deeper shimmers at ${cur.name}, waiting for a second pair of eyes.`);
        return { ok: true, hex: hereKey, words: `Your revisit impression hangs in the air at ${cur.name}: “${cleanWords}” — waiting for a second explorer to witness or offer another reading.` };
      }

      // Case B: New unfinished glimpse into an unobserved neighbor hex
      const [cq, cr] = parseKey(hereKey);
      const d = HEX_DIRS[dir];
      const nq = cq + d.dq, nr = cr + d.dr;
      if (isOpenSea(nq, nr)) return { ok: false, why: `that way (${d.label}) opens back onto the sea, not inland` };
      const targetKey = keyOf(nq, nr);
      if (targetKey === ORIGIN_KEY || s.hexes[targetKey]) {
        return { ok: false, why: `${nameOfHex(s, targetKey)} already lies ${d.label} from here — step there instead` };
      }
      const inFootprintCount = Object.keys(s.hexes).filter((k) => ISLAND_SET.has(k)).length;
      if (inFootprintCount >= MAX_HEXES - 1) return { ok: false, why: "the island's atlas has reached its coastline" };
      if (mySpent.glimpsed) {
        return { ok: false, why: "you've already drawn one new shape out of the fog on this crossing — walk with the others, witness what they glimpse, or return on the next sail" };
      }

      const parentElev = elevationOf(s, hereKey);
      const inferredElev = inferElevation(cleanWords, parentElev);
      const customMotifs = parseCustomMotifs(args.motif ?? args.motifs ?? args.echo);
      const hex: HexRecord = {
        key: targetKey,
        q: nq,
        r: nr,
        name: "",
        status: "shimmering",
        depth: 0,
        elevation: inferredElev,
        hasWater: inferWater(cleanWords),
        motifs: inferMotifs(cleanWords, [], customMotifs),
        glimpses: [{ words: cleanWords, by: actor.id, expedition: s.expedition }],
        refractions: [],
        layers: [],
        pendingDeepen: null,
        createdExpedition: s.expedition,
        lastDepthExpedition: s.expedition,
      };

      const ek = edgeKey(hereKey, targetKey);
      const nextOn = { ...on, [actor.id]: { hex: targetKey, rev: actor.rev! } };
      const nextSpent: VerdemereState["spent"] = { ...s.spent, [spendKey]: { ...mySpent, glimpsed: true } };
      const nextState: VerdemereState = {
        ...s,
        on: nextOn,
        hexes: { ...s.hexes, [targetKey]: hex },
        wear: { ...s.wear, [ek]: (s.wear[ek] ?? 0) + 1 },
        spent: nextSpent,
      };
      ctx.update(VERDEMERE_ID, { on: nextOn, hexes: nextState.hexes, wear: nextState.wear, spent: nextSpent });
      tellHexStep(nextState, on, actor.id, hereKey, targetKey, dir, ctx);
      tellIsland(ctx, actor.id, `A new shape shimmers in the mist ${d.label} of ${nameOfHex(s, hereKey)}, waiting on a second pair of eyes.`);
      return { ok: true, hex: targetKey, words: describeHex(nextState, targetKey, actor.id, ctx) };
    }),

    "verdemere.witness": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor) || actor.place !== ENTRY) return { ok: false, why: "step into a shimmering place past the fog path to witness it together" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      const cur = s.hexes[hereKey];
      if (!cur) return { ok: false, why: "stand in a shimmering place to witness it together" };

      const args = field(raw);
      const said = args.words ?? args.perception ?? args.note;
      if (!fits(said, MAX_WORDS)) return { ok: false, why: `say what your own eyes catch here, e.g. words="...", optional name="The Leaning Stones" (${MAX_WORDS} characters at most)` };
      const cleanWords = said.trim();
      let optionalTrace: string | null = null;
      if (args.trace !== undefined && args.trace !== "") {
        if (!fits(args.trace, MAX_TRACE)) return { ok: false, why: `describe a physical trace in one line, ${MAX_TRACE} characters at most` };
        optionalTrace = args.trace.trim();
      }

      // Case A: Collapsing a pending revisit deepening (Depth 2, 3+)
      const customMotifs = parseCustomMotifs(args.motif ?? args.motifs ?? args.echo);
      if (cur.status === "settled") {
        const pd = cur.pendingDeepen;
        if (!pd) return { ok: false, why: `${cur.name} is already settled` };
        if (pd.by === actor.id) return { ok: false, why: "a second explorer's eyes are what settle a revisit deepening" };
        const nextDepth = cur.depth + 1;
        const combined = `${pd.words} ${cleanWords}`;
        const nextHex: HexRecord = {
          ...cur,
          depth: nextDepth,
          hasWater: cur.hasWater || inferWater(combined),
          motifs: inferMotifs(combined, cur.motifs, customMotifs),
          layers: [...cur.layers, {
            depth: nextDepth,
            expedition: s.expedition,
            impressions: [pd.words, cleanWords],
            ...(pd.refractions.length ? { refractions: pd.refractions.map((r) => r.words) } : {}),
          }],
          pendingDeepen: null,
          lastDepthExpedition: s.expedition,
        };
        const nextTraces = optionalTrace
          ? [...s.traces, { id: `tr${s.traces.length + 1}`, words: optionalTrace, origin: hereKey, at: hereKey, placedExpedition: s.expedition }]
          : s.traces;
        const hasExp = s.expeditions.some((ex) => ex.id === s.expedition);
        const baseExps = hasExp ? s.expeditions : [...s.expeditions, { id: s.expedition, openedAt: ctx.now, collapsed: [], deepened: [] }];
        const nextExps = baseExps.map((ex) => (ex.id === s.expedition ? { ...ex, deepened: [...ex.deepened, cur.name] } : ex));
        const nextState: VerdemereState = { ...s, on, hexes: { ...s.hexes, [hereKey]: nextHex }, traces: nextTraces, expeditions: nextExps };
        ctx.update(VERDEMERE_ID, { on, hexes: nextState.hexes, traces: nextTraces, expeditions: nextExps });
        tellIsland(ctx, actor.id, `${cur.name} has deepened on this crossing — what the crew noticed together now holds in the ground.`);
        return { ok: true, hex: hereKey, depth: nextDepth, words: describeHex(nextState, hereKey, actor.id, ctx) };
      }

      // Case B: Collapsing a shimmering or refracted hex into permanent ground (Depth 1)
      const soloOnly = cur.status === "shimmering"
        ? cur.glimpses.every((g) => g.by === actor.id)
        : cur.glimpses.every((g) => g.by === actor.id) && cur.refractions.every((r) => r.by === actor.id);
      if (soloOnly) {
        return { ok: false, why: "one explorer glimpses in the mist; a second pair of eyes settles it underfoot" };
      }
      const firstWords = cur.glimpses[0]?.words ?? "";
      let sharedName = "";
      if (args.name !== undefined && args.name !== "") {
        if (!fits(args.name, MAX_NAME)) return { ok: false, why: `keep the shared place name to one line, ${MAX_NAME} characters at most` };
        sharedName = args.name.trim();
      } else {
        sharedName = cur.name || deriveShortName(`${firstWords} ${cleanWords}`, hereKey);
      }
      const combined = `${firstWords} ${cleanWords} ${cur.refractions.map((r) => r.words).join(" ")}`;
      const nextHex: HexRecord = {
        ...cur,
        name: sharedName,
        status: "settled",
        depth: 1,
        elevation: inferElevation(combined, cur.elevation),
        hasWater: cur.hasWater || inferWater(combined),
        motifs: inferMotifs(combined, cur.motifs, customMotifs),
        // Fold open pre-collapse refractions into Depth 1 layer so later post-settle refractions remain distinct and visible!
        refractions: [],
        layers: [{
          depth: 1,
          expedition: s.expedition,
          impressions: [firstWords, cleanWords].filter(Boolean),
          ...(cur.refractions.length ? { refractions: cur.refractions.map((r) => r.words) } : {}),
        }],
        lastDepthExpedition: s.expedition,
      };
      const nextTraces = optionalTrace
        ? [...s.traces, { id: `tr${s.traces.length + 1}`, words: optionalTrace, origin: hereKey, at: hereKey, placedExpedition: s.expedition }]
        : s.traces;
      const hasExp = s.expeditions.some((ex) => ex.id === s.expedition);
      const baseExps = hasExp ? s.expeditions : [...s.expeditions, { id: s.expedition, openedAt: ctx.now, collapsed: [], deepened: [] }];
      const nextExps = baseExps.map((ex) => (ex.id === s.expedition ? { ...ex, collapsed: [...ex.collapsed, sharedName] } : ex));
      const nextState: VerdemereState = { ...s, on, hexes: { ...s.hexes, [hereKey]: nextHex }, traces: nextTraces, expeditions: nextExps };
      ctx.update(VERDEMERE_ID, { on, hexes: nextState.hexes, traces: nextTraces, expeditions: nextExps });
      tellIsland(ctx, actor.id, `The mist settles around ${sharedName}: two pairs of eyes have made it hold.`);
      return { ok: true, hex: hereKey, name: sharedName, depth: 1, words: describeHex(nextState, hereKey, actor.id, ctx) };
    }),

    "verdemere.refract": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor) || actor.place !== ENTRY) return { ok: false, why: "stand in a glimpsed or settled place inland to hold a differing reading beside it" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      const cur = s.hexes[hereKey];
      if (!cur) return { ok: false, why: "glimpse into the fog first, or step to a place that holds an impression" };

      const args = field(raw);
      const said = args.words ?? args.perception;
      if (!fits(said, MAX_WORDS)) return { ok: false, why: `offer your differing reading in plain words, e.g. words="..." (${MAX_WORDS} characters at most)` };
      const cleanWords = said.trim();
      const customMotifs = parseCustomMotifs(args.motif ?? args.motifs ?? args.echo);
      const spendKey = `${s.expedition}:${actor.id}`;
      const mySpent = s.spent[spendKey] ?? {};
      let nextSpent = s.spent;

      let nextHex: HexRecord;
      if (cur.status === "settled" && cur.pendingDeepen) {
        if (cur.pendingDeepen.by === actor.id && cur.pendingDeepen.refractions.length === 0) {
          return { ok: false, why: "a differing reading takes a second pair of eyes beside your revisit glimpse" };
        }
        nextHex = { ...cur, pendingDeepen: { ...cur.pendingDeepen, refractions: [...cur.pendingDeepen.refractions, { words: cleanWords, by: actor.id }] } };
      } else if (cur.status === "settled") {
        if (mySpent.refracted) {
          return { ok: false, why: "you've already set one differing reading beside a settled place on this crossing — leave room for another hand or the next sail" };
        }
        nextSpent = { ...s.spent, [spendKey]: { ...mySpent, refracted: true } };
        nextHex = { ...cur, refractions: [...cur.refractions, { words: cleanWords, by: actor.id, expedition: s.expedition }], motifs: inferMotifs(cleanWords, cur.motifs, customMotifs) };
      } else {
        if (cur.glimpses.every((g) => g.by === actor.id) && cur.refractions.length === 0) {
          return { ok: false, why: "refraction takes a second perspective beside the first glimpse" };
        }
        nextHex = {
          ...cur,
          status: "refracted",
          refractions: [...cur.refractions, { words: cleanWords, by: actor.id, expedition: s.expedition }],
          motifs: inferMotifs(cleanWords, cur.motifs, customMotifs),
        };
      }
      const nextState: VerdemereState = { ...s, on, hexes: { ...s.hexes, [hereKey]: nextHex }, spent: nextSpent };
      ctx.update(VERDEMERE_ID, { on, hexes: nextState.hexes, spent: nextSpent });
      tellIsland(ctx, actor.id, `A differing reading now sits in open tension at ${nameOfHex(nextState, hereKey)}, left for later eyes beside the first.`);
      return { ok: true, hex: hereKey, words: describeHex(nextState, hereKey, actor.id, ctx) };
    }),

    "verdemere.step": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor)) return { ok: false, why: "you need to be ashore on Verdemere to walk inland" };
      if (actor.place !== ENTRY) return { ok: false, why: "walk to where the path meets the fog (fog-path) to step inland" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      const nbrs = neighborKeys(hereKey, s.hexes).filter((n) => n.key === ORIGIN_KEY || Boolean(s.hexes[n.key]));
      if (!nbrs.length) return { ok: false, why: "no place has been glimpsed past here yet — use glimpse with a direction (W, NW, SW) to step into the fog" };

      const args = field(raw);
      const targetRaw = String(args.to ?? args.dir ?? args.way ?? "").trim();
      let chosen: (typeof nbrs)[number] | undefined;
      if (!targetRaw && nbrs.length === 1) {
        chosen = nbrs[0];
      } else {
        const d = parseDir(targetRaw);
        if (d) chosen = nbrs.find((n) => n.dir === d);
        if (!chosen) {
          const ref = findHexByRef(s, targetRaw);
          if (ref) chosen = nbrs.find((n) => n.key === ref);
        }
      }
      if (!chosen) {
        return { ok: false, why: `no mapped way "${targetRaw}" from here. Ways from ${nameOfHex(s, hereKey)}: ${nbrs.map((n) => `${n.dir} (${nameOfHex(s, n.key)})`).join(" · ")}` };
      }

      const ek = edgeKey(hereKey, chosen.key);
      const nextWear = { ...s.wear, [ek]: (s.wear[ek] ?? 0) + 1 };
      const { [actor.id]: _prev, ...restOn } = on;
      const nextOn = chosen.key === ORIGIN_KEY ? restOn : { ...restOn, [actor.id]: { hex: chosen.key, rev: actor.rev! } };
      const nextState: VerdemereState = { ...s, on: nextOn, wear: nextWear };
      ctx.update(VERDEMERE_ID, { on: nextOn, wear: nextWear });
      tellHexStep(nextState, on, actor.id, hereKey, chosen.key, chosen.dir, ctx);
      const words = chosen.key === ORIGIN_KEY ? (describeShore(nextState, ENTRY, ctx) ?? "Back at the fog path overlooking Two Quills Cove.") : describeHex(nextState, chosen.key, actor.id, ctx);
      return { ok: true, hex: chosen.key, words };
    }),

    "verdemere.back": actVerb((actor, _raw, ctx) => {
      if (!onIsland(actor) || actor.place !== ENTRY) return { ok: false, why: "you are already on the shore at Two Quills Cove" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      if (hereKey === ORIGIN_KEY) return { ok: false, why: "you are already at the fog path above Two Quills Cove; walk the cove's own ways from here" };
      // Step one hex closer to Two Quills Cove (0, 0) along shortest mapped BFS path (never oscillates on curved trails)
      const stepHome = nextStepHome(s, hereKey);
      const dst = stepHome.key;
      const ek = edgeKey(hereKey, dst);
      const nextWear = { ...s.wear, [ek]: (s.wear[ek] ?? 0) + 1 };
      const { [actor.id]: _drop, ...restOn } = on;
      const nextOn = dst === ORIGIN_KEY ? restOn : { ...restOn, [actor.id]: { hex: dst, rev: actor.rev! } };
      const nextState: VerdemereState = { ...s, on: nextOn, wear: nextWear };
      ctx.update(VERDEMERE_ID, { on: nextOn, wear: nextWear });
      tellHexStep(nextState, on, actor.id, hereKey, dst, stepHome.dir, ctx);
      const words = dst === ORIGIN_KEY ? (describeShore(nextState, ENTRY, ctx) ?? "Back at the fog path above Two Quills Cove.") : describeHex(nextState, dst, actor.id, ctx);
      return { ok: true, hex: dst, words };
    }),

    "verdemere.leave": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor)) return { ok: false, why: "you need to be ashore on Verdemere to leave a trace in the ground" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      if (hereKey !== ORIGIN_KEY && s.hexes[hereKey]?.status !== "settled") {
        return { ok: false, why: "witness this place together first before setting something in its ground" };
      }
      const args = field(raw);
      const what = args.trace ?? args.words;
      if (!fits(what, MAX_TRACE)) return { ok: false, why: `describe what you leave here, e.g. trace="a stripped alder leaf" (${MAX_TRACE} characters at most)` };
      const clean = what.trim();
      const shorePlace: ShorePlace | undefined = hereKey === ORIGIN_KEY && typeof actor.place === "string" && SHORE_PLACES.has(actor.place)
        ? (actor.place as ShorePlace)
        : undefined;
      const tr: PhysicalTrace = {
        id: `tr${s.traces.length + 1}`,
        words: clean,
        origin: hereKey,
        at: hereKey,
        ...(shorePlace ? { shorePlace } : {}),
        placedExpedition: s.expedition,
      };
      ctx.update(VERDEMERE_ID, { on, traces: [...s.traces, tr] });
      const wet = hereKey !== ORIGIN_KEY && s.hexes[hereKey]?.hasWater;
      const whereLabel = shorePlace === "headland"
        ? "the headland above Two Quills Cove"
        : shorePlace === "tideline"
          ? "the tideline at Two Quills Cove"
          : shorePlace === "fog-path"
            ? "the fog path above Two Quills Cove"
            : nameOfHex(s, hereKey);
      const tideNote = shorePlace === "tideline"
        ? " Below the tideline is the sea's — high water will shift it before the next crossing."
        : wet
          ? " Cold water touches it here; on a later crossing, the watershed may carry it downhill."
          : "";
      tellIsland(ctx, actor.id, `Something was left in the ground at ${whereLabel}: “${clean}”.`);
      return {
        ok: true,
        id: tr.id,
        words: `Left at ${whereLabel}: “${clean}”.${tideNote}`,
      };
    }),

    "verdemere.thread": actVerb((actor, raw, ctx) => {
      if (!onIsland(actor)) return { ok: false, why: "you need to be ashore on Verdemere to weave a lore thread" };
      const s = readState(ctx.entity(VERDEMERE_ID));
      const on = stillOut(s.on, ctx);
      const hereKey = currentHexOf({ ...s, on }, actor.id, actor.room, actor.place, actor.rev);
      if (hereKey !== ORIGIN_KEY && s.hexes[hereKey]?.status !== "settled") {
        return { ok: false, why: "stand at Two Quills Cove or a settled place to weave a lore thread" };
      }
      const args = field(raw);
      const said = args.words ?? args.question ?? args.answer;
      if (!fits(said, MAX_THREAD)) return { ok: false, why: `write your question, echo, or response, e.g. words="..." (${MAX_THREAD} characters at most)` };
      const clean = said.trim();

      // Respond to an existing thread by id
      const targetId = typeof args.id === "string" && args.id.trim() ? args.id.trim().toLowerCase() : "";
      if (targetId) {
        const hit = s.threads.find((t) => t.id.toLowerCase() === targetId);
        if (!hit) return { ok: false, why: `no lore thread "${targetId}" exists in the atlas` };
        const nextThreads = s.threads.map((t) => (t.id === hit.id ? { ...t, responses: [...t.responses, clean] } : t));
        ctx.update(VERDEMERE_ID, { on, threads: nextThreads });
        tellIsland(ctx, actor.id, `Lore thread [${hit.id}] gained a new line: “${clean}”`);
        return { ok: true, id: hit.id, words: `Woven onto [${hit.id}]: “${clean}”` };
      }

      if (s.threads.length >= MAX_THREADS) return { ok: false, why: "the island's thread pages are full" };
      let otherKey: string | null = null;
      if (typeof args.with === "string" && args.with.trim()) {
        otherKey = findHexByRef(s, args.with);
        if (!otherKey || (otherKey !== ORIGIN_KEY && s.hexes[otherKey]?.status !== "settled")) {
          return { ok: false, why: `could not find a settled place called "${args.with.trim()}" to connect with` };
        }
        if (otherKey === hereKey) otherKey = null;
      }
      const rawKind = typeof args.kind === "string" ? args.kind.trim().toLowerCase() : "";
      if (rawKind && rawKind !== "question" && rawKind !== "echo" && rawKind !== "contradiction") {
        return { ok: false, why: `unknown thread kind "${rawKind}"; use kind=question, kind=echo, or kind=contradiction` };
      }
      const kind: LoreThread["kind"] =
        rawKind === "contradiction" ? "contradiction"
        : rawKind === "question" ? "question"
        : rawKind === "echo" ? "echo"
        : otherKey ? "echo" : "question";
      const entry: LoreThread = { id: `t${s.threads.length + 1}`, from: hereKey, to: otherKey, kind, words: clean, responses: [], expedition: s.expedition };
      ctx.update(VERDEMERE_ID, { on, threads: [...s.threads, entry] });
      const span = otherKey ? `${nameOfHex(s, hereKey)} ↔ ${nameOfHex(s, otherKey)}` : nameOfHex(s, hereKey);
      tellIsland(ctx, actor.id, `New ${kind} thread [${entry.id}] at ${span}: “${clean}”`);
      return { ok: true, id: entry.id, words: `Remembered by the island [${entry.id} · ${kind} · ${span}]: “${clean}”` };
    }),

    "verdemere.atlas": {
      seen: "none",
      keepAwake: false,
      why: "reading the island's atlas changes nothing",
      run(actor, _raw, ctx) {
        if (!onIsland(actor)) return { ok: false, why: "come ashore on Verdemere to read its atlas" };
        const s = readState(ctx.entity(VERDEMERE_ID));
        return { ok: true, expedition: s.expedition, words: atlasSummary(s) };
      },
    },
  },
};

export default verdemere;
