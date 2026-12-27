/**
 * Arriving frame renderer for the portable MCP agent door.
 *
 * Pure and deterministic: same state, same bytes. Produces BOTH:
 *   - `text`: crafted prose paragraph + nearest-first measured lines + ways on by plain name
 *   - `facts`: clean structured data (where, seen, distances, shared things, cards, company, heard, since, ways, clock)
 *
 * Only what this body perceives from where it stands.
 * Never reports an unseen room as empty, never leaks who is behind a shut door, and never
 * reveals noticeboard card text when the viewer is not standing at the board.
 */
import { quoted, type Arrival, type WayOn } from "../../interaction/arrival.ts";
import { companionLabelWithForm, mindFormById, type VisibleForm } from "../../interaction/mind-forms.ts";
import { resolveCloser } from "../../interaction/closer-name.ts";
import type { DoorWordsOut } from "../../interaction/door-words.ts";
import { farEyeLine, nearData, OVERHEAD_MIN_M, roomDistances, type Bearing, type Fix, type RoomDistances } from "../../interaction/room-distances.ts";
import { lookAtThing } from "../../interaction/thing-look.ts";
import { allThings, type Thing } from "../../interaction/things.ts";
import {
  extractKeptItems,
  formatKeptStamp,
  keptDoorLine,
  renderKeptAtPlace,
  renderKeptInHand,
  resolveKeptChoice,
  type KeptChoice,
  type KeptDoorLine,
  type KeptItemInHand,
} from "../../interaction/kept-door.ts";
import { wallDoorLine, type WallDoorLine, type WallPieceView, type WallSeen } from "../../interaction/wall-line.ts";
import type { SharedThing } from "../../interaction/world-open.ts";
import { actsSaid } from "../../interaction/acts-said.ts";
import type { WorldFrame } from "./world-bell.ts";
import { worldLine } from "./world-bell.ts";

export type PhysicalMeta = {
  kind?: string;
  door?: boolean;
  architecture?: boolean;
  size?: number[];
  face?: string;
  floor?: number;
  y?: number;
  look?: string;
  /** Any additional/upgradable properties defined on the object in base/things.json or a household's things.json. */
  extra?: Record<string, unknown>;
};

const KNOWN_THING_KEYS = new Set([
  "id", "kind", "room", "floor", "at", "y", "name", "detail", "from", "face", "size", "look", "ring", "pair",
  "architecture", "door", "lives_as", "for", "on", "part_of", "holds", "keeps", "reach", "states", "detail_by_season", "seasons",
]);
let cachedThingsRef: Thing[] | null = null;
/** What interaction/room-distances.ts says when a room has no measured positions at all. */
const UNMEASURED_PLACE = "this place has no measured position";

let cachedThingCatalog = new Map<string, { name?: string; detail?: string; lives_as?: string; physical: PhysicalMeta }>();

function loadThingCatalog(): Map<string, { name?: string; detail?: string; lives_as?: string; physical: PhysicalMeta }> {
  try {
    const loaded = allThings();
    if (loaded.things === cachedThingsRef) return cachedThingCatalog;
    const map = new Map<string, { name?: string; detail?: string; lives_as?: string; physical: PhysicalMeta }>();
    for (const raw of loaded.things) {
      const id = raw.id;
      if (!id) continue;
      const extra: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (!KNOWN_THING_KEYS.has(k) && v !== undefined) extra[k] = v;
      }
      const physical: PhysicalMeta = {
        ...(typeof raw.kind === "string" ? { kind: raw.kind } : {}),
        ...(typeof (raw as Record<string, unknown>).door === "boolean" ? { door: (raw as Record<string, unknown>).door as boolean } : {}),
        ...(typeof (raw as Record<string, unknown>).architecture === "boolean" ? { architecture: (raw as Record<string, unknown>).architecture as boolean } : {}),
        ...(Array.isArray(raw.size) ? { size: raw.size.filter((n): n is number => typeof n === "number") } : {}),
        ...(typeof raw.face === "string" ? { face: raw.face } : {}),
        ...(typeof raw.floor === "number" ? { floor: raw.floor } : {}),
        ...(typeof raw.y === "number" ? { y: raw.y } : {}),
        ...(typeof raw.look === "string" ? { look: raw.look } : {}),
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      };
      const entry = {
        name: typeof raw.name === "string" ? raw.name : undefined,
        detail: typeof raw.detail === "string" ? raw.detail : undefined,
        lives_as: typeof (raw as Record<string, unknown>).lives_as === "string" ? (raw as Record<string, unknown>).lives_as as string : undefined,
        physical,
      };
      map.set(id, entry);
      const shortId = id.includes("/") ? id.split("/").slice(1).join("/") : id;
      if (!map.has(shortId)) map.set(shortId, entry);
    }
    cachedThingsRef = loaded.things;
    cachedThingCatalog = map;
  } catch {
    // Catalog enrichment is additive; never fail a look if things cannot be read.
  }
  return cachedThingCatalog;
}

function lookupThingMeta(room: string, id: string): { name?: string; detail?: string; lives_as?: string; physical: PhysicalMeta } | null {
  const cat = loadThingCatalog();
  return cat.get(`${room}/${id}`) ?? cat.get(id) ?? null;
}

function matchSharedThing(room: string, id: string, _label: string, sharedThings: SharedThing[]): SharedThing | null {
  const idLow = id.toLowerCase();
  for (const st of sharedThings) {
    const sid = st.id.toLowerCase();
    const skind = st.kind.toLowerCase();
    if (sid === idLow || sid === `${room}-${idLow}` || sid === `${room}/${idLow}` || skind === idLow) return st;
  }
  return null;
}

export function sharedThingDisplayName(
  st: SharedThing,
  room: string,
  inView: Array<{ id: string; label: string }> = [],
): string {
  const viaView = inView.find((t) => matchSharedThing(room, t.id, t.label, [st]) !== null);
  if (viaView) return viaView.label.trim();
  const viaCat = lookupThingMeta(room, st.id);
  if (viaCat?.name) return viaCat.name;
  const fromState = typeof st.state?.name === "string" && st.state.name.trim() ? st.state.name.trim() : null;
  if (fromState) return fromState;
  if (st.kind === "fire") return "The hearth fire";
  if (st.kind === "noticeboard") return "The household noticeboard";
  if (st.kind === "wall") return "The room's wall";
  return cap(st.id.replace(/[-_]+/g, " "));
}

function formatPhysicalBrief(p?: PhysicalMeta): string | null {
  if (!p) return null;
  const bits: string[] = [];
  if (p.size && p.size.length >= 2) {
    bits.push(p.size.map((n) => `${Number(n.toFixed(2))}`).join("×") + " m");
  }
  if (p.face) bits.push(`facing ${p.face}`);
  if (p.extra) {
    for (const [k, v] of Object.entries(p.extra)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        bits.push(`${k}: ${v}`);
      }
    }
  }
  return bits.length ? bits.join(", ") : null;
}

export type FrameThing = {
  id: string;
  name: string;
  /** Real numeric range in metres from @you (Fix.range_m), or null when unplaced or a ring. */
  distance_m: number | null;
  /** Categorical spatial relation / role (beside, pair, ring, overhead, below, all-around, along). "along": it runs along where
   *  you stand (a wall round a garden), so it is beside you and has no fix; its keeper flagged it `along`. */
  relation: "beside" | "overhead" | "below" | "ring" | "all-around" | "along" | null;
  beside?: boolean;
  /** A reading, not a thing with a place (the rain at the trailhead): in view, never measured, never a gap in the plan. */
  reading?: boolean;
  ring?: boolean;
  anchor?: true;
  /** Far Eye fix from @you (range_m, bearing_deg, compass, dy_m). */
  fix: Fix | null;
  pair?: Fix | null;
  /** Viewpoint this bearing was computed from (Far Eye: every distance says from where). */
  from: string;
  bearing: Bearing | null;
  distance_text: string | null;
  /** Rendered Far Eye line ([Name · role] | <fix> | <meaning>). */
  far_eye_line: string;
  state: string | null;
  clock: string | null;
  provenance?: "measured" | "modeled" | "claimed";
  /** Innate, upgradable object metadata from base/things.json + live SharedThing state. */
  physical?: PhysicalMeta;
  live_state?: Record<string, unknown>;
  acts?: string[];
};

export type BoardCard = {
  id: string;
  slot: number;
  title: string;
  words: string;
  author?: string;
  authorLabel?: string;
  at: string;
  room: string;
  place: string;
  audience: string;
};

export type BoardKeptPiece = {
  title: string;
  words: string;
  by: string;
  at: string;
};

/** The step happens before the view, even on the brief walk through a room. */
export function stepOpening(name: string, view: string, footfall?: string): string {
  const head = footfall ? name + ". " + footfall : name + ".";
  return view ? head + (footfall ? "\n" : " ") + view : head;
}

export type FrameInput = {
  principal: string;
  role: "visitor" | "resident";
  arrival: Arrival;
  seen: { rev: number; acts: number };
  sharedThings: SharedThing[];
  /** Raw world frames since this reader's last acknowledged cursor (newest last). */
  newsFrames?: WorldFrame[];
  newsGap?: boolean;
  /** True when the reader has looked at the house at least once before (cold arrival gets no "since your last look" gap warning). */
  hasPriorLook?: boolean;
  /** True when the reader already saw this exact spot in this session/state (Rule 7: "Since, never again"). */
  visitedBefore?: boolean;
  /** True when the reader has stood anywhere in this room before (a wall's invitation is the room's, said once a room). */
  roomVisitedBefore?: boolean;
  /** Previous fixture/company/board signature at this spot so unchanged lines are not reprinted. */
  previousSig?: string | null;
  /** Previous rendered item lines at this spot so "As you left it, mostly." prints ONLY what changed. */
  previousItems?: string[] | null;
  /** What the walker just heard, when the preceding frame was in this same room. */
  previousRoomItems?: string[];
  /** "step" (from house.go): prose/delta + living/changed + company + ways on, no fixture list. "look" (standing still): living/actable/doors first, fixed architecture folded into one line. */
  mode?: "step" | "look";
  /** A sensation on this step alone, never part of the place's signature or the news. */
  footfall?: string;
  /** True when the reader already stood still and ran a full standing look at this spot. */
  lookedBefore?: boolean;
  /** Force full room prose & every fixture line expanded even on return. */
  full?: boolean;
  /** How the walker is here, said at the end of the opening: the agent door keeps it after a place act that stays, and gives the
   *  act's own "stays" line on every look while you stay. */
  posture?: string | null;
  /** The ways on, said by the caller when they aren't the walk's: inside one of Verdemere's hexes the body stands at the fog path and
   *  the ways are the island's own steps. */
  waysLine?: string;
  /** More ways, after the walk's own on the same line: at Verdemere's fog path, the island's steps and the fog to glimpse into. */
  waysAfter?: string;
  /** Door words chosen by `interaction/door-words.ts` (one glance card + held-state says lines). Never chosen here. */
  /** `living`: whether the world said what its living things hold for this look ("read"), or it is not known ("unread": the
   *  keepers' words for not knowing are then what `now` carries, where they wrote any). A fact for a client; it prints nothing. */
  doorWords?: (Pick<DoorWordsOut, "glance" | "now"> & { living?: "read" | "unread" }) | null;
  /** What this visitor last saw on this room's wall (per-room, for "new since you were last here"). */
  previousWall?: WallSeen | null;
  /** Opaque keys last seen at each keeping place id (for returning-visitor delta without promotion). */
  previousKeptKeys?: Record<string, string[]> | null;
  /** The words of base notices a look offered here: said whole, never folded away by a kind's de-duplication. */
  baseNotices?: string[];
  /** When this visitor was last shown this spot, any spot in this room, and anything at all (ms, the door's clock), read
   *  before the current look is written. null: never, or not kept. This is the ONE last-look record:
   *  the door fills it from its `shown_at` / `last_shown_at`, and the returns below wear its age. */
  previousLook?: PreviousLook | null;
  /** The season at this walker's last look anywhere in the house (the door's last_shown_at), for a return to the house after the
   *  season turned: said once, wherever they come back to, unless the spot's own return already says it. */
  seasonAtLastLook?: string | null;
  /** The season at this walker's last look at this spot (the door's shown_at for it, read by season.ts). Read only when the
   *  saved description is from a door that kept no season. */
  seasonAtSpotLook?: string | null;
  /** Optional room-level recent whisper/talk count summary (already audience-scoped by the daemon). */
  now?: number;
};

/** The visitor's own last look, three ways. Each is a time in ms, or null for never or not kept. */
export type PreviousLook = { spot: number | null; room: number | null; any: number | null };

export type FrameFacts = {
  principal: string;
  role: "visitor" | "resident";
  at: { room: string; place: string; name: string };
  /** Explicit viewpoint reference: when you walk, your viewpoint moved while fixed room objects stayed still. */
  viewpoint: {
    at: string;
    label: string;
    moved_from: string | null;
    reference_changed: boolean;
  };
  moved: Arrival["moved"];
  seen: { rev: number; acts: number };
  as_of: string;
  light: string | null;
  things: FrameThing[];
  anchor: { name: string; from: string; distance_m: number | null; relation: FrameThing["relation"]; distance_text: string; bearing: Bearing } | null;
  company: { name: string; display_name?: string; asleep: boolean; seated?: boolean; avatar?: string; form?: VisibleForm }[];
  heard: { toward: string; what: string }[];
  hearing: Arrival["hearing"];
  calling: Arrival["calling"];
  calls: Array<{ caller: string }>;
  changes: Arrival["changes"];
  distances: { state: "on" } | { state: "unknown"; why: string } | { state: "unread" };
  shared_things: Array<{ id: string; kind: string; acts: string[]; state: Record<string, unknown> }>;
  cards: BoardCard[];
  since: { events: Array<{ seq?: number; clock: string | null; words: string; kind?: string; card?: string; who?: string }>; gap: boolean };
  ways: Array<{ label: string; to: string; worn: number }>;
  door_words?: { glance: { id: string; words: string } | null; now: Array<{ id: string; state: string; words: string }>; living?: "read" | "unread" };
  wall?: WallDoorLine;
  kept?: KeptDoorLine[];
  verified: boolean;
};

export type RenderedFrame = {
  text: string;
  facts: FrameFacts;
  /** Stable content signature of this spot's state for Rule 7 ("Since, never again"). */
  signature: string;
  /** Rendered item lines for delta-only return diffs. */
  items: string[];
};

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function formatClock(ts: number | string | undefined, nowMs: number): string | null {
  if (ts === undefined || ts === null) return null;
  const d = typeof ts === "number" ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const ageSec = Math.round((nowMs - d.getTime()) / 1000);
  if (ageSec >= 0 && ageSec < 90) return ageSec <= 5 ? "just now" : `${ageSec} s ago`;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** How long, as a duration a reader can weigh: "a moment", "40 s", "12 min", "3 h", "3 days". Coarser as it grows, since a
 *  look three days old is not made truer by its minutes. A negative span is a clock fault, not an age: null. */
export function formatAge(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 5) return "a moment";
  if (s < 90) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

/** The age of a look, or null when it was never made, was not kept, or is dated after now. */
const lookAge = (at: number | null | undefined, nowMs: number): string | null =>
  typeof at === "number" ? formatAge(nowMs - at) : null;

/** Calendar date + clock for kept pieces: always shows the date (with year), never hour-only. */
export const formatKeptDate = formatKeptStamp;

export function formatBearing(b: Bearing): string {
  if (b.m === "beside") return "beside you";
  if (b.m === "overhead") return `${Math.abs(b.up ?? 2)} m above`;
  if (b.m === "below") return `${Math.abs(b.up ?? 2)} m below`;
  if (b.m === "ring") {
    if (!b.up) return "under your feet";
    return `all around, ${Math.abs(b.up)} m ${b.up > 0 ? "above" : "below"}`;
  }
  const base = `${b.m} m ${b.way}`;
  return b.up ? `${base}, ${Math.abs(b.up)} m ${b.up > 0 ? "up" : "down"}` : base;
}

function bearingOrder(b: Bearing | null): number {
  if (!b) return 10_000;
  if (b.m === "beside") return 0;
  if (typeof b.m === "number") return b.m;
  if (b.m === "overhead" || b.m === "below") return 500 + Math.abs(b.up ?? 0);
  return 1000;
}

/** A name as it reads in the middle of a sentence: "The Timshel Cabinet" is "the Timshel Cabinet", "A green lamp" is "a green
 *  lamp". Capitals a writer chose stay as written: a name wholly in capitals is what a sign says ("THE ARCADE", "I SPY",
 *  "A NIGHT TRAIN"), and so is a first word of two letters or more in capitals ("NASA telescope"). */
function normalizeName(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return trimmed;
  const inCapitals = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
  const first = trimmed.split(/\s+/, 1)[0]!;
  if (inCapitals(trimmed) || (first.length > 1 && inCapitals(first))) return trimmed;
  return trimmed[0]!.toLowerCase() + trimmed.slice(1);
}

function extractNoticeboard(sharedThings: SharedThing[]): {
  thing: SharedThing | null;
  pinned: number;
  blank: number;
  slots: number;
  cards: BoardCard[];
  kept: BoardKeptPiece[];
  atBoard: boolean;
} {
  const nb = sharedThings.find((t) => t.kind === "noticeboard" || t.id === "noticeboard") ?? null;
  if (!nb) return { thing: null, pinned: 0, blank: 0, slots: 0, cards: [], kept: [], atBoard: false };
  const st = (nb.state ?? {}) as Record<string, unknown>;
  const slots = typeof st.slots === "number" ? st.slots : 9;
  const pinned = typeof st.pinned === "number" ? st.pinned : 0;
  const blank = typeof st.blank === "number" ? st.blank : Math.max(0, slots - pinned);
  const cards = Array.isArray(st.cards) ? (st.cards as BoardCard[]) : [];
  const kept = Array.isArray(st.kept) ? (st.kept as BoardKeptPiece[]) : [];
  const atBoard = Array.isArray(st.cards);
  return { thing: nb, pinned, blank, slots, cards, kept, atBoard };
}

function boardSummaryState(nb: ReturnType<typeof extractNoticeboard>): string | null {
  if (!nb.thing) return null;
  if (nb.pinned === 0) return nb.atBoard ? `${nb.slots} blank cards · you can pin one` : `${nb.slots} blank cards`;
  const cardWord = nb.pinned === 1 ? "1 card carries ink" : `${nb.pinned} cards carry ink`;
  if (nb.atBoard) {
    return nb.blank > 0 ? `${cardWord} · ${nb.blank} blank` : `all ${nb.slots} cards carry ink`;
  }
  return `${cardWord} · read it at the board`;
}

/** The light's sentence with the sun's height taken out: what kind of light it is, for comparing one look with the next. */
const lightKind = (light: string | null | undefined): string | null => (typeof light === "string" ? light.replace(/\d+°\s*/g, "") : null);
/** The light a place was last seen in, read back out of the description saved for it; undefined when that can't be read. */
function lightOf(savedSig: string | null | undefined): string | null | undefined {
  if (typeof savedSig !== "string") return undefined;
  try {
    const saved = JSON.parse(savedSig) as { light?: unknown };
    return typeof saved?.light === "string" ? saved.light : saved?.light === null ? null : undefined;
  } catch { return undefined; }
}

/** One field of a saved description, read back out of it; undefined when it can't be read, or the door that saved it kept none. */
function savedField(savedSig: string | null | undefined, key: string): unknown {
  if (typeof savedSig !== "string") return undefined;
  try {
    const saved = JSON.parse(savedSig) as Record<string, unknown> | null;
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved[key] : undefined;
  } catch { return undefined; }
}

/** A short mark of a place's words (FNV-1a, 32 bits): enough to know the keepers' words for it are not the ones this reader was
 *  last given there, without keeping the words in every saved description. */
function wordsMark(words: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) { h ^= words.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** "It was late fall when you were last here. It's winter now." The season's name as a walker says it; `where` is "here" for the
 *  spot, "in the house" for a walker's last look anywhere. */
function seasonTurnLine(was: string, now: string, where: "here" | "in the house" = "here"): string {
  const said = (step: string) => step.replace(/-/g, " ");
  return `It was ${said(was)} when you were last ${where}. It's ${said(now)} now.`;
}

/** A saved description with its light reduced to its kind, every other field and their order as saved; one that can't be read,
 *  or needs no change, comes back as it is. A description saved before the season and the words' mark were kept takes the
 *  season the house's calendar gives the walker's last look here (`spotSeason`), else this look's: a door that kept neither
 *  can't say they changed, so it doesn't. When that calendar says the season
 *  has turned since, the words are taken as not the ones last given: the keepers wrote the new season's (a spot
 *  last seen two days before winter came back "As you left it 2 days ago, mostly." with none of winter). */
function comparableSig(savedSig: string | null | undefined, now: { season: unknown; words: string; spotSeason?: string | null }): string | null | undefined {
  if (typeof savedSig !== "string") return savedSig;
  try {
    const saved = JSON.parse(savedSig) as Record<string, unknown> | null;
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      let changed = false;
      const out: Record<string, unknown> = { ...saved };
      if (typeof saved.light === "string") {
        const kind = lightKind(saved.light);
        if (kind !== saved.light) { out.light = kind; changed = true; }
      }
      const spotSeason = typeof now.spotSeason === "string" ? now.spotSeason : null;
      if (!("season" in saved)) { out.season = spotSeason ?? now.season; changed = true; }
      if (!("words" in saved)) {
        const turned = !("season" in saved) && spotSeason !== null && spotSeason !== now.season;
        out.words = turned ? "unkept" : now.words;
        changed = true;
      }
      if (changed) return JSON.stringify(out);
    }
  } catch { /* compared as it is */ }
  return savedSig;
}

function splitLightLine(live: string[]): { light: string | null; rest: string[] } {
  let light: string | null = null;
  const rest: string[] = [];
  for (const line of live) {
    const trimmed = line.trim();
    if (!light && /^(Outside:|The light:|Day|Morning|Afternoon|Evening|Dusk|Dawn|Night|Twilight)/i.test(trimmed)) {
      light = trimmed.replace(/^(Outside:|The light:)\s*/i, "");
      if (light) light = light[0]!.toUpperCase() + light.slice(1);
    } else {
      rest.push(line);
    }
  }
  return { light, rest };
}

function cleanToward(toward: string): string {
  return toward
    .replace(/^sit\s+(down\s+)?(on|in|at|by)\s+/i, "")   // "a voice · near the bench", never "near sit on the bench"
    .replace(/^(back\s+to|back\s+out\s+to|on,\s*into|in,\s*through|left,\s*to|right,\s*to|ahead,\s*to|along\s+to|through)\s+/i, "")
    .trim();
}

function relationOf(b: Bearing | null, isAround = false, isAlong = false): FrameThing["relation"] {
  if (isAround) return "all-around";
  if (isAlong) return "along";
  if (!b) return null;
  if (b.m === "beside" || b.m === "overhead" || b.m === "below" || b.m === "ring") return b.m;
  return null;
}

function farEyeSpan(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)}km`;
  if (m >= 100) return `${Math.round(m)}m`;
  return `${m.toFixed(1)}m`;
}

function farEyeAt(f: Fix): string {
  return f.range_m < 0.15
    ? "0.0m @you"
    : `${farEyeSpan(f.range_m)} ${f.compass}@you brg${String(f.bearing_deg).padStart(3, "0")}`;
}

function farEyeHeight(f: Fix): string {
  return Math.abs(f.dy_m) >= OVERHEAD_MIN_M
    ? ` · ${farEyeSpan(Math.abs(f.dy_m))} ${f.dy_m > 0 ? "above" : "below"}`
    : "";
}

function buildThings(
  arrival: Arrival,
  nb: ReturnType<typeof extractNoticeboard>,
  sharedThings: SharedThing[],
  showAnchor: boolean,
): { things: FrameThing[]; anchor: FrameFacts["anchor"]; fireRows: Map<string, { head: string; words: string }> } {
  const fromRef = `${arrival.at.room}/${arrival.at.place}`;
  /** Each fire's own generated row, by its far-eye line: where fire news may be shown (line 4), and nowhere else. */
  const fireRows = new Map<string, { head: string; words: string }>();
  type DistEntry = { at: Bearing; fix?: Fix; pair?: Fix; ring?: true; beside?: true };
  const distMap = new Map<string, DistEntry>();
  const aroundSet = new Set<string>();
  const alongSet = new Set<string>();
  const readingSet = new Set<string>();
  let anchor: FrameFacts["anchor"] = null;
  let anchorFix: Fix | null = null;

  const d: RoomDistances | undefined = arrival.distances;
  const anchorId = d?.state === "on" ? d.anchor?.id : undefined;
  // What runs along here is said whether or not the place has been measured: it is a relation, not a range.
  for (const id of d?.along ?? []) alongSet.add(id);
  if (d && d.state === "on") {
    for (const item of d.things) distMap.set(item.id, item);
    for (const id of d.around ?? []) aroundSet.add(id);
    for (const id of d.readings ?? []) readingSet.add(id);
    if (d.anchor) {
      anchorFix = d.anchor.fix ?? null;
      anchor = {
        name: d.anchor.name,
        from: fromRef,
        distance_m: d.anchor.fix ? d.anchor.fix.range_m : (typeof d.anchor.at.m === "number" ? d.anchor.at.m : null),
        relation: relationOf(d.anchor.at),
        distance_text: d.anchor.fix ? `${farEyeAt(d.anchor.fix)}${farEyeHeight(d.anchor.fix)}` : formatBearing(d.anchor.at),
        bearing: d.anchor.at,
      };
    }
  }

  const beyond = (f: Fix): string =>
    anchor && anchorFix && anchorFix.range_m >= 0.15 && f.compass === anchorFix.compass &&
    f.range_m > anchorFix.range_m + 0.5 && Math.abs(f.dy_m) < OVERHEAD_MIN_M && Math.abs(anchorFix.dy_m) < OVERHEAD_MIN_M
      ? ` · beyond ${anchor.name}`
      : "";

  const things: FrameThing[] = [];

  for (const t of arrival.in_view) {
    const entry = distMap.get(t.id) ?? null;
    const b = entry?.at ?? null;
    const fix = entry?.fix ?? null;
    const pair = entry?.pair ?? null;
    const isRing = Boolean(entry?.ring);
    const isBeside = Boolean(entry?.beside || b?.m === "beside");
    const isAround = aroundSet.has(t.id);
    const isAlong = !isAround && alongSet.has(t.id);
    // A reading (the rain) is in view and has no place to ask after: no where-field, no row in the near list, and never counted
    // among what the plan doesn't place.
    const isReading = !isAround && readingSet.has(t.id);
    const isAnchor = t.id === anchorId;
    const isBoard = /noticeboard|notice-board|\bboard\b/i.test(t.id) || /noticeboard|cork\s*board/i.test(t.label);
    const liveMatch = isBoard ? nb.thing : matchSharedThing(arrival.at.room, t.id, t.label, sharedThings);
    const state = isBoard ? boardSummaryState(nb) : (liveMatch?.words?.trim() || null);
    const catalog = lookupThingMeta(arrival.at.room, t.id);

    // Skip the standing spot itself when listed at 0.0m beside you with no state (don't tell someone on the rug that "The middle of the floor" is 0.0m beside them)
    if (isBeside && fix && fix.range_m < 0.15 && !state && !(showAnchor && isAnchor)) continue;

    // Far Eye fixed 3-field order: [Name · role] | <fix> | <meaning>
    const roleText = [
      showAnchor && isAnchor ? "the room's anchor" : "", isBeside || isAlong ? "beside you" : "",
      pair ? "a pair" : "", isRing ? "a ring" : "",
    ].filter(Boolean).join(" · ");
    const nameField = `[${t.label.trim()}${roleText ? ` · ${roleText}` : ""}]`;
    let whereField: string;
    if (isRing && fix) {
      whereField = `— because it runs all round${farEyeHeight(fix)}`;
    } else if (isAround) {
      whereField = "— because it has no one position";
    } else if (isAlong) {
      // It runs along where you stand: beside you, and no one point to measure to (the same line as interaction's farEyeLine).
      whereField = "— because it runs along here";
    } else if (isReading) {
      whereField = "";
    } else if (fix && pair) {
      whereField = farEyeHeight(fix) === farEyeHeight(pair)
        ? `${farEyeAt(fix)} · ${farEyeAt(pair)}${farEyeHeight(fix)}`
        : `${farEyeAt(fix)}${farEyeHeight(fix)} · ${farEyeAt(pair)}${farEyeHeight(pair)}`;
    } else if (fix) {
      whereField = `${farEyeAt(fix)}${farEyeHeight(fix)}${beyond(fix)}`;
    } else if (b) {
      whereField = formatBearing(b);
    } else if (!d) {
      whereField = "? because distances unread";
    } else if (d.state === "unknown") {
      // When distances for the whole place are unknown (unmeasured room, or nothing in view measured), the group header already
      // states why (or stays silent for unmeasured places): never repeat "? because ..." on every row underneath it.
      whereField = "";
    } else {
      whereField = "? because unplaced in plan";
    }
    const farEyeLine = [nameField, whereField, state].filter(Boolean).join(" | ");
    if (liveMatch?.kind === "fire" && state) fireRows.set(farEyeLine, { head: `${nameField} | ${whereField} | `, words: liveMatch.words });

    things.push({
      id: t.id,
      // A name the household's own layer gave is printed as the household wrote it (arrival's `own_name`): e.g. "Ellis" stays.
      name: t.own_name ? t.label.trim() : normalizeName(t.label),
      // Real measured Fix.range_m from @you (never a synthetic 0 for beside; null for rings or unplaced items)
      distance_m: isRing ? null : (fix ? fix.range_m : (b && typeof b.m === "number" ? b.m : null)),
      relation: relationOf(b, isAround, isAlong),
      ...(isBeside || isAlong ? { beside: true } : {}),
      ...(isRing ? { ring: true } : {}),
      ...(isReading ? { reading: true } : {}),
      ...(isAnchor ? { anchor: true } : {}),
      fix,
      ...(pair ? { pair } : {}),
      from: fromRef,
      bearing: b,
      distance_text: whereField,
      far_eye_line: farEyeLine,
      state,
      clock: null,
      provenance: fix || b ? "modeled" : undefined,
      ...(catalog?.physical && Object.keys(catalog.physical).length > 0 ? { physical: catalog.physical } : {}),
      ...(liveMatch ? { live_state: liveMatch.state, acts: liveMatch.acts } : {}),
    });
  }

  // The plan reference is always in facts.anchor. A deliberate look also gives it its own row when the fixture is out of view.
  if (showAnchor && anchor && !things.some((t) => t.anchor)) {
    things.push({
      id: "anchor",
      name: normalizeName(anchor.name),
      anchor: true,
      distance_m: anchor.distance_m,
      relation: anchor.relation,
      fix: anchorFix,
      from: fromRef,
      bearing: anchor.bearing,
      distance_text: anchor.distance_text,
      far_eye_line: `[${cap(anchor.name)} · the room's anchor] | ${anchor.distance_text}`,
      state: null,
      clock: null,
      provenance: "modeled",
    });
  }

  // Deterministic nearest-first sort using real Fix.range_m when present (Rule 5: same state, same bytes)
  const sortKey = (t: FrameThing): number => {
    if (t.ring || t.relation === "all-around") return 1000;
    if (t.relation === "along") return 0;   // beside you: with the nearest
    if (t.fix) return Math.min(t.fix.range_m, t.pair?.range_m ?? Infinity);
    return bearingOrder(t.bearing);
  };
  things.sort((a, b) => sortKey(a) - sortKey(b) || a.name.localeCompare(b.name));
  return { things, anchor, fireRows };
}

function formatWay(w: WayOn): string {
  return w.label;
}

const MOVEMENT_KINDS = new Set(["came-in", "arrived", "stayed", "left"]);

export type FoldedNewsEvent = {
  seq?: number;
  clock: string | null;
  words: string;
  kind?: string;
  card?: string;
  who?: string;
};

/**
 * Fold comings and goings so someone who passed through is ONE line, never four.
 * Non-movement events (pins, fire, knocks, calls, marks) always stay intact and in order.
 */
export function foldNewsFrames(frames: WorldFrame[], nowMs: number): FoldedNewsEvent[] {
  type MoveGroup = {
    whoKey: string;
    whoLabel: string;
    past: boolean;
    sawEnter: boolean;
    sawArrived: boolean;
    sawLeft: boolean;
    lastSeq?: number;
    lastTs?: number;
  };

  const out: Array<FoldedNewsEvent | { __moveGroup: MoveGroup }> = [];
  const activeMove = new Map<string, MoveGroup>();

  for (const f of frames) {
    const w = (f.world ?? {}) as Record<string, unknown>;
    const kindKey = typeof w.kind === "string" ? w.kind : "";
    const whoKey = typeof w.who === "string" ? w.who : "";
    const whoLabel = typeof w.who_name === "string" && w.who_name
      ? cap(w.who_name)
      : whoKey
        ? cap(whoKey)
        : "";
    const isPast = Boolean(f.past);

    if (MOVEMENT_KINDS.has(kindKey) && whoKey) {
      const groupKey = `${whoKey}|${isPast}`;
      let g = activeMove.get(groupKey);
      if (!g) {
        g = {
          whoKey,
          whoLabel: whoLabel || cap(whoKey),
          past: isPast,
          sawEnter: false,
          sawArrived: false,
          sawLeft: false,
          lastSeq: f.seq,
          lastTs: f.ts,
        };
        activeMove.set(groupKey, g);
        out.push({ __moveGroup: g });
      }
      if (kindKey === "came-in" || kindKey === "stayed") g.sawEnter = true;
      if (kindKey === "arrived") { g.sawEnter = true; g.sawArrived = true; }
      if (kindKey === "left") g.sawLeft = true;
      if (f.seq !== undefined) g.lastSeq = f.seq;
      if (f.ts !== undefined) g.lastTs = f.ts;
      continue;
    }

    // A non-movement event (pin, fire, knock, mark, call) breaks any open movement fold for that actor so chronology stays exact.
    if (whoKey) {
      activeMove.delete(`${whoKey}|false`);
      activeMove.delete(`${whoKey}|true`);
    }
    const clock = formatClock(f.ts, nowMs);
    const rawWords = worldLine({ ...f, past: false });
    const base = rawWords ? rawWords[0]!.toUpperCase() + rawWords.slice(1) : rawWords;
    const words = isPast ? `${base} (where you were earlier)` : base;
    out.push({
      seq: f.seq,
      clock,
      words,
      kind: kindKey || undefined,
      card: typeof w.card === "string" ? w.card : undefined,
      who: whoKey || undefined,
    });
  }

  const final: FoldedNewsEvent[] = [];
  let lastKey = "";
  for (const item of out) {
    if ("__moveGroup" in item) {
      const g = item.__moveGroup;
      let base: string;
      let kind: string;
      if (g.sawEnter && g.sawLeft) {
        base = `${g.whoLabel} passed through.`;
        kind = "passed-through";
      } else if (g.sawArrived) {
        base = `${g.whoLabel} came to where you are.`;
        kind = "arrived";
      } else if (g.sawEnter) {
        base = `${g.whoLabel} came into the room.`;
        kind = "came-in";
      } else {
        base = `${g.whoLabel} left.`;
        kind = "left";
      }
      const words = g.past ? `${base} (where you were earlier)` : base;
      const dedupKey = `${words}|${g.whoKey}`;
      if (dedupKey === lastKey) continue;
      lastKey = dedupKey;
      final.push({
        seq: g.lastSeq,
        clock: formatClock(g.lastTs, nowMs),
        words,
        kind,
        who: g.whoKey,
      });
    } else {
      const dedupKey = `${item.words}|${item.who ?? ""}`;
      if (dedupKey === lastKey) continue;
      lastKey = dedupKey;
      final.push(item);
    }
  }
  return final;
}

function isDoorOrWayThing(t: FrameThing): boolean {
  if (t.id === "anchor") return true;
  // Declared fields win when present (door/architecture flags in base/things.hand.json; "declared, never inferred").
  if (t.physical?.door === true || t.physical?.kind === "door") return true;
  if (t.physical?.door === false || t.physical?.architecture === true) return false;
  // Temporary fallback until base/things.json carries explicit `door: true` declarations on v35.
  if (/\b(bench|benches|roundel|rug|chest|rack|table|chair|sofa|cushion|lantern|lamp|clock|mantel|shelf|cup|pan|pot|fridge|stove|sink)\b/i.test(`${t.id} ${t.name}`)) return false;
  return /\b(door|doors|doorway|arch|gate|lychgate|bridge|footbridge|porch|stair|stairs|steps|threshold|hatch|landing)\b/i.test(`${t.id} ${t.name}`);
}

function isLivingOrActableThing(t: FrameThing): boolean {
  return Boolean(t.state || (t.acts && t.acts.length > 0));
}

function isPlaceNotThing(t: FrameThing): boolean {
  // Declared kind wins when present; speaking-place is the Commons' open floor spot ("Nothing marks it but the rug"),
  // a standing place rather than an object to list under "Also here:".
  if (t.physical?.kind === "place") return true;
  return t.id === "speaking-place";
}

/** A world that doesn't wait. A fire that changed phase after the visitor last looked at this
 *  spot says how long it has been like this: the fire's clock gives the phase's start (fire.ts phaseSince, `state.since`, told only
 *  when `state.sure`), the last-look record gives the last look here (`previousLook.spot`), and the opening already dates the visit ("As
 *  you left it 30 min ago"), so "for 12 min" is the whole news. For that one look it takes the place of the line's texture, so the
 *  first look doesn't grow. It is presentation only: the signature and items are built from the
 *  fire's own words, so a re-look a moment later is "As you left it.". Returns [canonical, shown] pairs. */
function fireNews(things: SharedThing[], lastHere: number | null | undefined, nowMs: number): [string, string][] {
  if (typeof lastHere !== "number") return [];
  const out: [string, string][] = [];
  for (const t of things) {
    if (t.kind !== "fire" || !t.words) continue;
    const since = t.state?.since, sure = t.state?.sure === true;
    if (!sure || typeof since !== "number" || since <= lastHere || since > nowMs) continue;
    const age = formatAge(nowMs - since), head = t.words.split(":")[0]?.trim().replace(/\.$/, "");
    if (age && head) out.push([t.words, `${head}, for ${age}.`]);
  }
  return out;
}

export function renderArrivingFrame(input: FrameInput): RenderedFrame {
  const nowMs = input.now ?? Date.now();
  const { arrival, sharedThings, role, principal, seen } = input;
  const { light, rest: liveRest } = splitLightLine(arrival.live);
  const nb = extractNoticeboard(sharedThings);
  const wallThing = sharedThings.find((t) => t.kind === "wall" || t.id === "wall") ?? null;
  const wallLine = wallDoorLine({ wall: wallThing, lastSeen: input.previousWall ?? null, nowMs });
  const arrivalKinds = arrival.kinds ?? [];
  const consumedKinds = new Set<string>();
  const keptSights = new Map<string, string>();
  const keptLines = sharedThings
    .filter((t) => t.kind === "kept")
    .map((t) => {
      const itemsHere = extractKeptItems(t);
      const ownWords = t.words?.trim() ?? "";
      const sight =
        itemsHere.length > 0
          ? arrivalKinds.find(
              (k) =>
                (ownWords !== "" && k.trim() === ownWords) ||
                itemsHere.every((i) => k.includes(i.form)),
            ) ?? null
          : null;
      if (sight) {
        consumedKinds.add(sight);
        keptSights.set(t.id, sight);
      }
      const describedHere = Boolean(t.words?.trim()) || sight !== null;
      return keptDoorLine({ thing: t, prevKeys: input.previousKeptKeys?.[t.id] ?? null, nowMs, describedHere });
    })
    .filter((k): k is KeptDoorLine => k !== null);
  const mode = input.mode ?? "look";
  const includeAnchor = input.full === true || (mode === "look" && input.visitedBefore === true && !input.lookedBefore);
  const plain = buildThings(arrival, nb, sharedThings, false);
  const { things, anchor } = plain;
  // A standing look after the step can deepen the view without changing the saved description of the spot.
  const detailed = includeAnchor && anchor ? buildThings(arrival, nb, sharedThings, true) : null;
  const detailedThings = detailed ? detailed.things : things;
  // Fire news (line 4) goes on the fire's row in whichever view the visitor asked for; the signature keeps the ordinary one.
  const fireRows = detailed ? detailed.fireRows : plain.fireRows;
  const doorWords: (Pick<DoorWordsOut, "glance" | "now"> & { living?: "read" | "unread" }) | null = input.doorWords ?? (arrival as { door_words?: Pick<DoorWordsOut, "glance" | "now"> | null }).door_words ?? null;

  const lines: string[] = [];

  // Stable signature of the spot's state (things, living kinds, shared things, company, heard, cards, wall, kept, marks, door_words) for Rule 7 ("Since, never again")
  // The light is compared by its kind (day, dawn, dusk, night), with the sun's height taken out: by day the sentence carries
  // degrees, and a degree or two of sun made every return after a few minutes "mostly" with nothing under it. A night
  // sentence has no number in it, so a place last seen at night by an older door still compares equal.
  const placeWordsMark = wordsMark(arrival.words ?? "");
  const signature = JSON.stringify({
    at: arrival.at,
    light: lightKind(light),
    things: things.map((t) => [t.id, t.distance_text, t.state]),
    kinds: arrival.kinds ?? [],
    shared: sharedThings.map((t) => [t.id, t.words, t.detail ?? null, t.acts, t.state]),
    company: arrival.here.map((c) => [c.name, c.asleep, c.visible_form?.id ?? null]),
    heard: arrival.heard.map((h) => [h.toward, h.what]),
    hearing: arrival.hearing,
    calling: arrival.calling,
    changes: arrival.moved === "stepped" ? arrival.changes : "on",
    distances_state: arrival.distances
      ? (arrival.distances.state === "unknown" ? ["unknown", arrival.distances.why] : ["on"])
      : ["unread"],
    cards: nb.cards.map((c) => [c.id, c.slot, c.title, c.author ?? null]),
    wall: wallLine ? [wallLine.hanging, wallLine.newest?.title ?? null, wallLine.newest?.at ?? null] : null,
    kept: keptLines.map((k) => [k.id, k.held, k.keys]),
    marks: arrival.marks,
    fallen: arrival.fallen ?? 0,
    // What the house holds now is the place's state, and is in the signature. The glance is not: it is the keepers' card dealt to
    // this walker, in turn, so a room that is as you left it says so and still shows you its next card. A room
    // that says nothing at this hour is kept as null, which is what every door before the door words kept: a walker's file from
    // an older door still finds its room unchanged.
    door_words: doorWords && doorWords.now.length > 0 ? { now: doorWords.now.map((n) => [n.id, n.state, n.words]) } : null,
    // The season and the place's words are the place's state too. A reader who left the scaffold in late fall and comes back in
    // winter was told "As you left it", and the keepers' winter words reached only a first visit.
    season: arrival.season ?? null,
    words: placeWordsMark,
  });

  const hasNews = Boolean((input.newsFrames && input.newsFrames.length > 0) || arrival.told?.lines?.length);
  // Only warn about missing world news to someone who has looked before (not a cold arrival)
  const hasGap = Boolean(input.hasPriorLook && (input.newsGap || arrival.told?.gap));
  // A description saved by an older door carries the light whole, degrees and all, and would never equal this one: the same
  // morning twenty minutes on read "mostly". Its light is reduced to its kind before the two are
  // compared; every other field is compared as it was saved.
  const previousSig = comparableSig(input.previousSig, { season: arrival.season ?? null, words: placeWordsMark, spotSeason: input.seasonAtSpotLook ?? null });
  const sameState = Boolean(input.visitedBefore && !input.full && previousSig === signature);
  const returningChanged = Boolean(input.visitedBefore && !input.full && previousSig !== signature);
  // Standing still and calling house.look after only stepping in still shows the standing list once
  const firstStandingLook = mode === "look" && !input.lookedBefore && !input.full;

  // A return wears the age of the reader's own last look here, inside the sentence it already prints: unchanged after an hour is
  // thin news, after three days a finding. Under a minute the reader's own last look is still a few lines up, so nothing is added;
  // nor when the time was not kept or is dated after now. The first look of a place is untouched (the human behind this repository: "it's
  // important not to smash a context window with information, but give crafted information to whoever enters").
  const sinceHere = typeof input.previousLook?.spot === "number" ? nowMs - input.previousLook.spot : null;
  const hereAge = sinceHere !== null && sinceHere >= 60_000 ? formatAge(sinceHere) : null;
  const leftIt = hereAge ? `As you left it ${hereAge} ago` : "As you left it";
  const anyAge = lookAge(input.previousLook?.any, nowMs);

  // 1. Opening paragraph (Rule 4 & 7: keepers' prose once with care; "Since, never again" on return)
  // What a reader back at a place is told of its season and its own words: the keepers wrote them to be read, and a return was the
  // one look that never printed them. They are given again only when they are not the words this reader was last given here, and
  // the season only when it turned since.
  // Read from the comparable description: an older door's, with the season its last look here had by the calendar (above).
  const wasSeason = savedField(previousSig, "season");
  // Said once to a walker: when their last look anywhere is already in this season, they were told at that look, and a spot left
  // before the turn says only what changed.
  const toldSinceTurn = typeof input.seasonAtLastLook === "string" && input.seasonAtLastLook === arrival.season;
  const seasonTurned = Boolean(input.visitedBefore && !input.full) && previousSig !== signature && !toldSinceTurn &&
    typeof wasSeason === "string" && typeof arrival.season === "string" && wasSeason !== arrival.season;
  const wasWords = savedField(previousSig, "words");
  const wordsChanged = Boolean(input.visitedBefore && !input.full) && previousSig !== signature &&
    typeof wasWords === "string" && wasWords !== placeWordsMark && Boolean(arrival.words?.trim());
  // A walker back in the house after the season turned, somewhere this spot's own return doesn't cover (a place never seen, or seen
  // in this season already), is told once: the door's last look anywhere is then in the new season, and it isn't said again.
  const houseTurned = !seasonTurned && !input.full && typeof input.seasonAtLastLook === "string" &&
    typeof arrival.season === "string" && input.seasonAtLastLook !== arrival.season;
  const turnedLine = seasonTurned
    ? ` ${seasonTurnLine(wasSeason as string, arrival.season as string)}`
    : houseTurned ? ` ${seasonTurnLine(input.seasonAtLastLook as string, arrival.season as string, "in the house")}` : "";
  const foot = mode === "step" ? input.footfall : undefined;
  const freshWords = wordsChanged ? ` ${arrival.words.trim()}` : "";
  if (firstStandingLook && input.visitedBefore) {
    // First standing look right after stepping in: prose already heard on step, but you haven't left yet. Unless
    // the season turned between the step and this look, or the words changed: then they weren't heard (e.g. Ellis's walk: in
    // at the scaffold on one day, a look the next day gave the light and none of winter).
    lines.push(sameState ? `${arrival.name}.` : `${arrival.name}.${turnedLine}${light ? ` ${light}` : ""}${freshWords}`);
  } else if (sameState && !hasNews && !hasGap) {
    lines.push(`${arrival.name}. ${leftIt}.`);
  } else if (sameState || returningChanged) {
    // When what changed is the light, say it: a return never printed the light, so a place left by day and found after dark
    // read "mostly" and then nothing. The same light is not
    // said again. The season and the place's words the same way (above).
    const lightTurned = Boolean(light) && returningChanged && lightKind(lightOf(input.previousSig)) !== lightKind(light);
    lines.push(`${arrival.name}. ${leftIt}, mostly.${turnedLine}${lightTurned ? ` ${light}` : ""}${freshWords}`);
  } else {
    const view = `${turnedLine}${light ? ` ${light}` : ""} ${arrival.words}`.trim();
    lines.push(stepOpening(arrival.name, view, foot));
  }

  // Lying in the hammock is how you are here, said at the end of the opening, after what the place is like
  // (until then the next look said "At the hammock." and nothing of lying in it, and offered lying down again). The act's paragraph
  // is never said here: "The paragraph belongs to the act alone.".
  const posture = input.posture?.trim();
  if (posture) lines.push(`${lines.pop() ?? ""} ${posture}`.trim());
  if (foot && (sameState || returningChanged)) lines.push(foot);

  if (role === "visitor" && (input.full || (!input.visitedBefore && input.previousLook?.any == null))) {
    lines.push("You're a visitor. Nobody asks anything of you here.");
  }

  // An invitation a thing here offers (a blank wall, a blank board), said once, on a
  // first visit to the place; a return doesn't repeat it.
  // A wall is the room's, so its invitation goes by the room; anything else's,
  // the board's included, by its own place.
  {
    const hasKeptPlace = sharedThings.some((t) => t.kind === "kept");
    const firstHere = (t: { kind?: string }) =>
      t.kind === "wall"
        ? !hasKeptPlace && !(input.roomVisitedBefore ?? input.visitedBefore)
        : t.kind === "kept"
          ? !(input.roomVisitedBefore ?? input.visitedBefore)
          : !input.visitedBefore;
    const invites = [...new Set(sharedThings.filter((t) => firstHere(t as { kind?: string })).map((t) => (t as { state?: Record<string, unknown> }).state?.invitation).filter((v): v is string => typeof v === "string" && !!v.trim()))];
    for (const words of invites) lines.push(words);
  }

  // Any remaining live lines for this spot (measured weather/activities)
  if (!sameState) {
    for (const l of liveRest) {
      lines.push(`  ${l}`);
    }
  }

  // Door words (glance + held-state says from interaction/door-words.ts): printed right under the opening paragraph on
  // arrival, and on any return diffed line by line against what this reader was last shown here, so only a newly dealt
  // glance or the words for a changed state print; a re-look that deals nothing new prints none.
  const shownStates = new Set(things.map((t) => t.state?.trim()).filter((s): s is string => Boolean(s)));
  const doorLines: string[] = [];
  const shownDoorText = new Set<string>();
  if (doorWords) {
    const pushDoorLine = (raw: string | undefined) => {
      const trimmed = raw?.trim();
      if (!trimmed || shownStates.has(trimmed) || shownDoorText.has(trimmed)) return;
      shownDoorText.add(trimmed);
      doorLines.push(`  ${trimmed}`);
    };
    if (doorWords.glance?.words) pushDoorLine(doorWords.glance.words);
    for (const n of doorWords.now) pushDoorLine(n.words);
  }
  if (doorLines.length > 0) {
    // The porch, entry and rug share a room. Let its words carry across the steps between them.
    const returning = sameState || returningChanged || (firstStandingLook && input.visitedBefore);
    // Heard at the last place in this room, and, on a return, here: a card is shown only where its thing is in view (door-words.ts),
    // so the step back to the tributary from the gorge would tell again what the walker was told there three minutes before.
    const roomHeard = input.full ? undefined : input.previousRoomItems;
    const hereHeard = !input.full && returning ? input.previousItems ?? undefined : undefined;
    const heard = roomHeard || hereHeard ? [...(roomHeard ?? []), ...(hereHeard ?? [])] : null;
    if (Array.isArray(heard)) lines.push(...doorLines.filter(line => !heard.includes(line)));
    else if (!sameState) lines.push(...doorLines);
  }

  // 2. What changed since last look (Far Eye Δ tense + folded comings and goings)
  const sinceEvents: FrameFacts["since"]["events"] = [];
  if (input.newsFrames && input.newsFrames.length > 0) {
    for (const ev of foldNewsFrames(input.newsFrames, nowMs)) {
      sinceEvents.push(ev);
      lines.push(`Δ ${ev.clock ?? "since"} · ${ev.words}`);
    }
  } else if (arrival.told?.lines?.length) {
    for (const words of arrival.told.lines) {
      sinceEvents.push({ clock: null, words });
      lines.push(`Δ since · ${words}`);
    }
  }
  if (hasGap) {
    lines.push(`⋯ some world news may be missing since your last look${anyAge ? `, ${anyAge} ago` : ""}; this frame is how it stands now`);
  }

  // 3. Build item list according to mode:
  //    - "step": alive/actable things, company, heard, calls, cards, marks (NO passive fixture list)
  //    - "look": living/actable & doors measured nearest-first; fixed architecture folded into one line of names
  //    - a standing look after a step adds the anchor; full: true expands every visible fixture
  const fromLabel = arrival.name;
  const fromRef = `${arrival.at.room}/${arrival.at.place}`;
  const movedFromRef = arrival.came_from ? `${arrival.came_from.room}/${arrival.came_from.place}` : null;
  const referenceChanged = arrival.moved === "stepped";

  const buildThingItems = (viewMode: "step" | "look", expandFull: boolean, withMoveNote: boolean, readAnchor = false): string[] => {
    const out: string[] = [];
    const shown = readAnchor ? detailedThings : things;
    const isProminent = (t: FrameThing) => isLivingOrActableThing(t) || isDoorOrWayThing(t) || (readAnchor && t.anchor);
    if (viewMode === "step" && !expandFull) {
      for (const t of shown) {
        if (isLivingOrActableThing(t)) out.push(`  ${t.far_eye_line}`);
      }
      return out;
    }
    if ((!arrival.distances || arrival.distances.state === "unknown") && arrival.in_view.length > 0) {
      if (!(arrival.distances?.state === "unknown" && arrival.distances.why === UNMEASURED_PLACE)) out.push(
        arrival.distances?.state === "unknown"
          ? `Near you: ? because ${arrival.distances.why}`
          : "Near you: distances unread",
      );
      if (expandFull) {
        for (const t of shown) out.push(`  ${t.far_eye_line}`);
      } else {
        const prominent = shown.filter(isProminent);
        const fixed = shown.filter((t) => !isProminent(t) && !isPlaceNotThing(t));
        for (const t of prominent) out.push(`  ${t.far_eye_line}`);
        if (fixed.length > 0) out.push(`  Also here: ${fixed.map((t) => t.name).join(", ")}`);
      }
      return out;
    }
    if (shown.length > 0) {
      const moveNote = withMoveNote ? "; your viewpoint moved, fixed objects stayed still" : "";
      const placed: FrameThing[] = [];
      const unplaced: FrameThing[] = [];
      for (const t of shown) {
        if (t.reading) continue;   // in view, with no place to ask after: neither listed here nor counted as unplaced
        if (t.fix || t.bearing || t.ring || t.relation === "all-around" || t.relation === "along") placed.push(t);
        else unplaced.push(t);
      }
      if (expandFull) {
        out.push(`Near you, nearest first (from your feet, @you, ${fromLabel}; MODELED from the house's plan, not seen${moveNote}):`);
        for (const t of placed) out.push(`  ${t.far_eye_line}`);
      } else {
        const prominent = placed.filter(isProminent);
        const fixed = placed.filter((t) => !isProminent(t) && !isPlaceNotThing(t));
        if (prominent.length > 0) {
          out.push(`Near you, nearest first (from your feet, @you, ${fromLabel}; MODELED from the house's plan, not seen${moveNote}):`);
          for (const t of prominent) out.push(`  ${t.far_eye_line}`);
        }
        if (fixed.length > 0) {
          out.push(`  Also here: ${fixed.map((t) => t.name).join(", ")}`);
        }
      }
      if (unplaced.length > 0) {
        const names = unplaced.map((u) => u.name).join(", ");
        out.push(`  … ${unplaced.length} more, not placed on the house's plan: ${names}`);
      }
    }
    return out;
  };

  const sharedTailItems: string[] = [];
  for (const c of arrival.here) {
    const state = c.asleep ? "asleep here" : "here with you";
    const rawWho = (c as { displayName?: string }).displayName ?? cap(c.name);
    const form = c.visible_form ?? null;
    const who = companionLabelWithForm(rawWho, form);
    if (form?.look && mode !== "step") {
      sharedTailItems.push(`  ${who} · ${state} — ${form.look}`);
    } else {
      sharedTailItems.push(`  ${who} · ${state}`);
    }
  }
  for (const v of arrival.heard) {
    sharedTailItems.push(`  ${v.what} · near ${cleanToward(v.toward)}`);
  }
  const unreadTailLines: string[] = [];
  if (arrival.hearing === "unread") {
    unreadTailLines.push("  (hearing beyond this spot: unread)");
  }
  for (const call of arrival.calls) {
    sharedTailItems.push(`  ${cap(call.caller)} · calling you`);
  }
  if (arrival.calling === "unread") {
    unreadTailLines.push("  (calling: unread)");
  }
  if (arrival.moved === "stepped" && arrival.changes === "unread") {
    unreadTailLines.push("  (what changed since your last place: unread)");
  }
  sharedTailItems.push(...unreadTailLines);

  if (nb.atBoard && nb.cards.length > 0) {
    for (const card of nb.cards) {
      const clock = formatClock(card.at, nowMs);
      const by = card.authorLabel ?? (card.author ? cap(card.author) : null);
      sharedTailItems.push(`  card #${card.slot}: "${card.title}"${by ? ` · by ${by}` : ""}${clock ? ` · ${clock}` : ""} · look closer to read it`);
    }
  }
  const unreadSet = new Set(unreadTailLines);
  const canonicalTailPrefix = sharedTailItems.filter((line) => !unreadSet.has(line));
  if (wallLine) {
    sharedTailItems.push(`  ${wallLine.line}`);
    if (wallLine.baseline_line) canonicalTailPrefix.push(`  ${wallLine.baseline_line}`);
  }
  for (const kl of keptLines) {
    const sight = keptSights.get(kl.id);
    if (sight && !shownStates.has(sight.trim())) {
      sharedTailItems.push(`  ${sight}`);
      canonicalTailPrefix.push(`  ${sight}`);
    }
    sharedTailItems.push(`  ${kl.line}`);
    if (kl.baseline_line) canonicalTailPrefix.push(`  ${kl.baseline_line}`);
  }
  const tailAfterWall: string[] = [];
  for (const k of arrivalKinds) {
    if (consumedKinds.has(k)) continue;
    if (nb.thing && !input.baseNotices?.includes(k) && /cards?\s+(sit|carr(?:y|ies)|catch)|noticeboard/i.test(k)) continue;
    if (shownStates.has(k.trim()) || shownDoorText.has(k.trim())) continue;
    tailAfterWall.push(`  ${k}`);
  }

  const stones = (arrival.marks as Array<Record<string, unknown>>).filter((m) => m?.kind === "stone").length;
  if (stones === 1) tailAfterWall.push("  a stone · set down here");
  else if (stones > 1) tailAfterWall.push(`  a small stack · here · ${stones} stones`);
  if ((arrival.fallen ?? 0) > 0) {
    tailAfterWall.push(`  fallen stone${arrival.fallen === 1 ? "" : "s"} · at the foot of the stack`);
  }
  for (const m of arrival.marks as Array<Record<string, unknown>>) {
    if (m?.kind === "note" && typeof m.words === "string") {
      tailAfterWall.push(`  a note left here · "${m.words}"${typeof m.by === "string" && m.by ? ` · signed ${m.by}` : ""}`);
    }
  }
  sharedTailItems.push(...tailAfterWall);
  const canonicalSharedTailItems = [...canonicalTailPrefix, ...tailAfterWall];

  const lookDistanceStatusLine =
    arrival.in_view.length > 0 && (!arrival.distances || arrival.distances.state === "unknown") && !(arrival.distances?.state === "unknown" && arrival.distances.why === UNMEASURED_PLACE)
      ? (arrival.distances?.state === "unknown"
        ? `Near you: ? because ${arrival.distances.why}`
        : "Near you: distances unread")
      : null;
  const distanceStatusLine = mode !== "step" || input.full === true ? lookDistanceStatusLine : null;

  const allItems = [...buildThingItems(mode, input.full === true, referenceChanged, includeAnchor), ...sharedTailItems];
  // Always persist the canonical look-mode item list (including doorLines, without transient movement note, wall "new since" tag,
  // or unread/unknown distance status lines that must stay visible on every return while unresolved)
  // so mixed mode="step" / mode="look" sequences diff against the same baseline and never print unchanged lines as news.
  const canonicalThingItems = buildThingItems("look", false, false).filter((line) => line !== lookDistanceStatusLine);
  const canonicalLookItems = [...doorLines, ...canonicalThingItems, ...canonicalSharedTailItems];

  // Rule 7 ("Since, never again"): on return to a spot whose state changed slightly, show ONLY the changed lines;
  // on the first standing look after stepping in, show the full standing list once.
  const normalizeHeader = (line: string) => line.replace("; your viewpoint moved, fixed objects stayed still", "");
  let itemLines: string[];
  if (firstStandingLook) {
    itemLines = allItems;
  } else if (sameState) {
    itemLines = [
      ...(distanceStatusLine ? [distanceStatusLine] : []),
      ...arrival.calls.map((call) => `  ${cap(call.caller)} · calling you`),
      ...unreadTailLines,
    ];
  } else if (returningChanged && Array.isArray(input.previousItems)) {
    const prevSet = new Set(input.previousItems.map(normalizeHeader));
    const changed = allItems.filter((line) => !prevSet.has(normalizeHeader(line)));
    // Never print a dangling "Near you, nearest first (...):" header if only the header's movement note changed
    itemLines = changed.length === 1 && /^Near you, nearest first/.test(changed[0]!) ? [] : changed;
  } else {
    itemLines = allItems;
  }

  if (itemLines.length > 0) {
    lines.push("");
    lines.push(...itemLines);
  }

  // 6. Plain-name ways on — always kept (one line, what the next move needs)
  lines.push("");
  if (input.waysLine) {
    lines.push(input.waysLine);
  } else if (arrival.ways.length > 0) {
    lines.push(`Ways on: ${arrival.ways.map(formatWay).join(" · ")}${input.waysAfter ? ` · ${input.waysAfter}` : ""}${input.waysAfter && !/[.!?]$/.test(input.waysAfter) ? "." : ""}`);
  } else if (input.waysAfter) {
    lines.push(`Ways on: ${input.waysAfter}.`);
  } else {
    lines.push("Ways on: none from here.");
  }

  const actHints = sharedThings
    .filter((t) => t.acts.length > 0)
    .map((t) => `${sharedThingDisplayName(t, arrival.at.room, arrival.in_view)}: ${actsSaid(t)}`);
  if (actHints.length > 0) {
    lines.push(`Here you can act on: ${actHints.join(" · ")}`);
  }
  // The place's own acts and buttons, as this season offers them (arrival.ts, interaction/place-acts.ts), done with house.act.
  const placeOffers = [...(arrival.acts ?? []), ...(arrival.buttons ?? []).map((b) => `press ${b}`)];
  if (placeOffers.length > 0) lines.push(`Here you could: ${placeOffers.join(" · ")}`);

  const facts: FrameFacts = {
    principal,
    role,
    at: { room: arrival.at.room, place: arrival.at.place, name: arrival.name },
    viewpoint: {
      at: fromRef,
      label: fromLabel,
      moved_from: movedFromRef,
      reference_changed: referenceChanged,
    },
    moved: arrival.moved,
    seen,
    as_of: new Date(nowMs).toISOString(),
    light,
    things: detailedThings,
    anchor,
    company: arrival.here.map((c) => {
      const visForm = c.visible_form;
      const shownAvatar = visForm ? visForm.id : (c.avatar && !mindFormById(c.avatar) ? c.avatar : undefined);
      return {
        name: c.name,
        display_name: (c as { displayName?: string }).displayName,
        asleep: c.asleep,
        ...(c.seated ? { seated: true } : {}),
        ...(shownAvatar ? { avatar: shownAvatar } : {}),
        ...(visForm ? { form: visForm } : {}),
      };
    }),
    heard: arrival.heard.map((h) => ({ toward: h.toward, what: h.what })),
    hearing: arrival.hearing,
    calling: arrival.calling,
    calls: arrival.calls.map((c) => ({ caller: c.caller })),
    changes: arrival.changes,
    distances: arrival.distances
      ? (arrival.distances.state === "unknown"
        ? { state: "unknown", why: arrival.distances.why }
        : { state: "on" })
      : { state: "unread" },
    shared_things: sharedThings.map((t) => ({ id: t.id, kind: t.kind, acts: t.acts, state: t.state })),
    cards: nb.cards,
    since: { events: sinceEvents, gap: hasGap },
    ways: arrival.ways.map((w) => ({ label: w.label, to: w.to, worn: w.worn })),
    ...(doorWords ? { door_words: { glance: doorWords.glance, now: doorWords.now, ...(doorWords.living ? { living: doorWords.living } : {}) } } : {}),
    ...(wallLine ? { wall: wallLine } : {}),
    ...(keptLines.length ? { kept: keptLines } : {}),
    verified: arrival.verified,
  };

  // Fire news goes on the fire's own generated row only: a visitor's note quoting the fire keeps its words.
  const news = new Map(fireNews(sharedThings, input.previousLook?.spot, nowMs));
  const shownLines = news.size === 0 ? lines : lines.map((line) => {
    const row = fireRows.get(line.trim());
    const shown = row ? news.get(row.words) : undefined;
    return row && shown ? line.replace(line.trim(), `${row.head}${shown}`) : line;
  });
  return { text: shownLines.join("\n"), facts, signature, items: canonicalLookItems };
}

export type CloserInput = {
  asked: string;
  at: { room: string; place: string; name: string };
  fixtures: Array<{ id: string; name: string; detail: string }>;
  sharedThings: SharedThing[];
  distances?: RoomDistances;
  /** When provided, closer look delegates to the shared lookAtThing() so base/hand, household, and walk things all answer identically across page and door. */
  arrival?: Arrival;
  walksDir?: string;
  thingsFile?: string;
  now?: number;
  /** Visitor-side "once" set (keyed by item key alone, never rev). */
  heldKept?: Record<string, true> | null;
  /** Numbered Look 2 choices saved per keeping-place id for Look 3 disambiguation & stale-choice checks. */
  savedKeptChoices?: Record<string, KeptChoice[]> | null;
  /** Specific item key requested on a Look 3 ("in hand") call, when resolved before calling renderCloser. */
  closerItem?: string | null;
};

export type CloserResult = {
  ok: boolean;
  text: string;
  facts: Record<string, unknown>;
  /** Populated on Look 2 at a keeping place so the door can retain numbered choices for Look 3. */
  keptChoices?: { placeId: string; choices: KeptChoice[] };
  /** Populated on Look 3 ("in hand") so the door can persist the visitor-side `once` flag keyed by item key alone. */
  heldKeptKey?: string;
};

export type CloserRequest =
  | { target: string; item?: string; verifyKept?: true }
  | { target: null; stale?: true; ambiguous?: KeptChoice[]; why: string };

export function isKeptPlaceQuery(asked: string, kt: SharedThing, room?: string): boolean {
  const bare = asked.trim().toLowerCase().replace(/^the\s+/, "").replace(/[\s_/-]+/g, "-");
  const st = (kt.state ?? {}) as Record<string, unknown>;
  const keeping = typeof st.keeping === "string" ? st.keeping.toLowerCase().replace(/^the\s+/, "").replace(/[\s_/-]+/g, "-") : "";
  const name = typeof st.name === "string" ? st.name.toLowerCase().replace(/^the\s+/, "").replace(/[\s_/-]+/g, "-") : "";
  const roomKey = room && keeping ? `${room.toLowerCase()}-${keeping}` : "";
  return bare === kt.id.toLowerCase() || (Boolean(keeping) && bare === keeping) || (Boolean(roomKey) && bare === roomKey) || (Boolean(name) && bare === name);
}

/** Resolve a closer look to a world target (and optional `item` key for Look 3 in hand at a keeping place). */
export function resolveCloserRequest(o: {
  walks: string;
  room: string;
  asked: string;
  live: SharedThing[];
  savedChoices?: Record<string, KeptChoice[]> | null;
  lastOpenedKept?: string | null;
  nowMs?: number;
}): CloserRequest | null {
  const nowMs = o.nowMs ?? Date.now();
  const direct = resolveCloserTarget({ walks: o.walks, room: o.room, asked: o.asked, live: o.live });
  if (direct) return { target: direct };

  // Exact Look 2 alias match against any live keeping place (e.g. "cup shelf", "kitchen/cup-shelf", "The open cup shelves")
  const keptThings = o.live.filter((t) => t.kind === "kept");
  for (const kt of keptThings) {
    if (isKeptPlaceQuery(o.asked, kt, o.room)) return { target: kt.id };
  }

  // Look 3 ("in hand"): evaluate keeping places at this seat without letting one place's stale result mask another,
  // while keeping numbered requests strictly bound to the list actually shown — even if that place has disappeared.
  const normForm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/^the\s+/, "");
  const qNum = normForm(o.asked);
  const bareNum = /^(?:choice\s*#?\s*|item\s*#?\s*|#)?(\d+)$/.exec(qNum);
  const labelledNum = !bareNum
    ? /^(.*?)\s*(?:\(\s*(?:choice|item)\s*#?\s*(\d+)\s*\)|(?:choice|item)\s*#?\s*(\d+))$/.exec(qNum)
    : null;
  const isNumbered = Boolean(bareNum || labelledNum);
  const numPrefix = labelledNum ? labelledNum[1]!.replace(/^the\s+/, "").trim() : null;

  const evalPlace = (kt: SharedThing) => {
    const st = (kt.state ?? {}) as Record<string, unknown>;
    const liveItems = extractKeptItems(kt);
    const saved = o.savedChoices?.[kt.id] ?? null;
    // For a shut place that was just opened, live ordinary read omits `things`, so saved Look 2 choices let Look 3 resolve it;
    // caller verifies against the fresh scoped read via `verifyKept: true`.
    const fromSavedOnly = liveItems.length === 0 && st.shut === true && Boolean(saved && saved.length > 0);
    const items = liveItems.length > 0
      ? liveItems
      : (fromSavedOnly && saved ? saved.map((c) => ({ key: c.key, form: c.form })) : []);
    const placeName = typeof st.name === "string" ? st.name : kt.id;
    return { kt, st, liveItems, saved, fromSavedOnly, items, placeName };
  };

  if (isNumbered && o.lastOpenedKept) {
    const savedLast = o.savedChoices?.[o.lastOpenedKept] ?? null;
    const lastMatchesLabel = Boolean(numPrefix && savedLast?.some((c) => normForm(c.form).includes(numPrefix)));
    if (bareNum || lastMatchesLabel) {
      const lastKt = keptThings.find((t) => t.id === o.lastOpenedKept);
      if (!lastKt) {
        return {
          target: null,
          stale: true,
          why: "What you were looking at is no longer here. Look around and open a keeping place again before choosing.",
        };
      }
      const p = evalPlace(lastKt);
      if (p.items.length === 0) {
        return {
          target: null,
          stale: true,
          why: `What sits at ${p.placeName.toLowerCase()} has changed since you last looked. Look closer at ${p.placeName.toLowerCase()} again before choosing.`,
        };
      }
      const res = resolveKeptChoice({ asked: o.asked, items: p.items, savedChoices: p.saved, placeName: p.placeName, nowMs });
      if (res.ok) return { target: p.kt.id, item: res.key, verifyKept: true };
      return { target: null, stale: true, why: res.why };
    }
  }

  const hits: Array<{ target: string; item: string; form: string; placeName: string; hasSaved: boolean; verifyKept: boolean }> = [];
  const stales: Array<{ target: string; why: string }> = [];
  const ambigs: Array<{ target: string; ambiguous: KeptChoice[]; why: string }> = [];
  const savedLivePlaces = keptThings.filter((kt) => Boolean(o.savedChoices?.[kt.id]?.length));
  const candidates = bareNum && savedLivePlaces.length > 0 ? savedLivePlaces : keptThings;
  for (const kt of candidates) {
    const p = evalPlace(kt);
    if (p.items.length === 0) continue;
    const res = resolveKeptChoice({ asked: o.asked, items: p.items, savedChoices: p.saved, placeName: p.placeName, nowMs });
    if (res.ok) {
      const form = p.items.find((i) => i.key === res.key)?.form ?? res.key;
      hits.push({
        target: kt.id,
        item: res.key,
        form,
        placeName: p.placeName,
        hasSaved: Boolean(p.saved && p.saved.length > 0),
        verifyKept: isNumbered || p.fromSavedOnly,
      });
    }
    else if (res.stale) stales.push({ target: kt.id, why: res.why });
    else if (res.ambiguous) ambigs.push({ target: kt.id, ambiguous: res.ambiguous, why: res.why });
  }
  if (hits.length === 1) {
    const h = hits[0]!;
    return h.verifyKept ? { target: h.target, item: h.item, verifyKept: true } : { target: h.target, item: h.item };
  }
  if (hits.length > 1) {
    const fromLast = o.lastOpenedKept ? hits.find((h) => h.target === o.lastOpenedKept) : undefined;
    if (fromLast) return fromLast.verifyKept ? { target: fromLast.target, item: fromLast.item, verifyKept: true } : { target: fromLast.target, item: fromLast.item };
    const savedOnly = hits.filter((h) => h.hasSaved);
    if (savedOnly.length === 1) {
      const h = savedOnly[0]!;
      return h.verifyKept ? { target: h.target, item: h.item, verifyKept: true } : { target: h.target, item: h.item };
    }
    return {
      target: null,
      ambiguous: hits.map((h, i) => ({
        index: i + 1,
        key: h.item,
        form: h.form,
        distinction: h.placeName,
        label: `${h.form} (${h.placeName})`,
        numbered: false,
      })),
      why: `That could mean more than one keeping place here (${hits.map((h) => h.placeName).join(", ")}). Open the one you mean first.`,
    };
  }
  if (labelledNum && numPrefix && o.savedChoices) {
    const liveIds = new Set(keptThings.map((kt) => kt.id));
    for (const [placeId, saved] of Object.entries(o.savedChoices)) {
      if (!liveIds.has(placeId) && saved.some((c) => normForm(c.form).includes(numPrefix))) {
        return {
          target: null,
          stale: true,
          why: "What you were looking at is no longer here. Look around and open a keeping place again before choosing.",
        };
      }
    }
  }
  if (ambigs.length > 0) {
    const pick = (o.lastOpenedKept && ambigs.find((a) => a.target === o.lastOpenedKept)) || ambigs[0]!;
    return { target: null, ambiguous: pick.ambiguous, why: pick.why };
  }
  if (stales.length > 0) {
    const pick = (o.lastOpenedKept && stales.find((s) => s.target === o.lastOpenedKept)) || stales[0]!;
    return { target: null, stale: true, why: pick.why };
  }

  // Partial Look 2 fallback against a live keeping place (e.g. "shelves", "cup shelves", "tin") only when no item matched
  const qNorm = o.asked.trim().toLowerCase().replace(/^the\s+/, "");
  if (qNorm.length >= 2) {
    const partialKept = keptThings.filter((kt) => {
      const st = (kt.state ?? {}) as Record<string, unknown>;
      const name = typeof st.name === "string" ? st.name.toLowerCase() : "";
      const keeping = typeof st.keeping === "string" ? st.keeping.toLowerCase().replace(/[-_]+/g, " ") : "";
      return (name && name.includes(qNorm)) || (keeping && keeping.includes(qNorm));
    });
    if (partialKept.length === 1) return { target: partialKept[0]!.id };
  }

  return null;
}

function isWallQuery(asked: string, room: string, wallThing?: SharedThing | null): boolean {
  const bare = asked.trim().toLowerCase().replace(/^the\s+/, "");
  const r = room.trim().toLowerCase();
  if (bare === "wall" || bare === "room wall" || bare === "room's wall" || bare === `${r} wall` || bare === `${r}'s wall`) return true;
  const custom = typeof wallThing?.state?.name === "string" ? wallThing.state.name.trim().toLowerCase().replace(/^the\s+/, "") : "";
  if (custom && (bare === custom || (custom.includes(" ") && bare === custom.split(/\s+/).at(-1)))) return true;
  return false;
}

/** Resolve a closer look's target to one live entity id via the shared `interaction/closer-name.ts` resolver,
 *  falling back to the room's wall aliases or noticeboard card slot/title when standing at the board. */
export function resolveCloserTarget(o: { walks: string; room: string; asked: string; live: SharedThing[] }): string | null {
  const direct = resolveCloser({ walks: o.walks, room: o.room, asked: o.asked, live: o.live });
  if (direct) return direct;
  const wallThing = o.live.find((t) => t.kind === "wall" || t.id === "wall");
  if (wallThing && isWallQuery(o.asked, o.room, wallThing)) return wallThing.id;
  const nb = extractNoticeboard(o.live);
  if (!nb.thing || !nb.atBoard) return null;
  const q = o.asked.trim().toLowerCase();
  if (!q) return null;
  if (/^(?:card\s*#?\s*|slot\s*#?\s*|#)?\d+$/.test(q)) return nb.thing.id;
  if (nb.cards.some((c) => c.id.toLowerCase() === q || c.title.toLowerCase() === q || c.title.toLowerCase().includes(q))) {
    return nb.thing.id;
  }
  return null;
}

/** Inspect a visible fixture, keeping place / kept thing, room wall, OR pinned noticeboard card. */
export function renderCloser(input: CloserInput): CloserResult {
  const nowMs = input.now ?? Date.now();
  const q = input.asked.trim().toLowerCase();
  const nb = extractNoticeboard(input.sharedThings);

  const board = nb.thing;
  if (board) {
    const fixture = input.fixtures.find(f => f.id === board.id);
    const namedBoard = ["board", "noticeboard", "household noticeboard", "cork board", fixture?.name.toLowerCase()].some(
      name => name && name.replace(/^the /, "") === q.replace(/^the /, ""),
    );
    const number = /^(?:card\s*#?\s*|slot\s*#?\s*|#)?(\d+)$/.exec(q);
    const slot = number ? Number(number[1]) : null;
    const dist = input.distances?.state === "on"
      ? input.distances.things.find(t => t.id === board.id)
      : undefined;
    // The server projects this state separately at each spot. From the rug it gives the marks on the cards.
    const facts = {
      ...board.state, kind: board.kind, id: board.id, at_board: nb.atBoard,
      name: fixture?.name ?? "The noticeboard", detail: fixture?.detail, acts: board.acts,
      ...(board.keeps ? { keeps: board.keeps } : {}),
      ...(dist ? { fix: dist.fix, from: "you", provenance: "modeled" } : {}),
    };
    if (namedBoard || (!nb.atBoard && (slot !== null || /^(card|slot|noticeboard)\b/.test(q)))) {
      const head = dist?.fix ? `[${facts.name}] | ${farEyeAt(dist.fix)}` : facts.name;
      if (!nb.atBoard) return {
        ok: true, facts,
        text: [head, fixture?.detail, board.words, board.keeps, nb.pinned === 0 ? "Walk over to leave a card." : ""].filter(Boolean).join("\n"),
      };
      const cards = nb.cards.map(c => {
        const time = formatClock(c.at, nowMs);
        const by = c.authorLabel ?? (c.author ? cap(c.author) : null);
        const meta = by ? ` — ${by}${time ? `, ${time}` : ""}` : (time ? ` · ${time}` : "");
        return `  #${c.slot} “${c.title}”${meta}\n    ${c.words}`;
      });
      if (nb.kept.length > 0) {
        cards.push("Kept off the board:");
        for (const k of nb.kept) {
          const when = formatKeptDate(k.at);
          const label = k.title ? `“${k.title}”` : "(untitled)";
          const by = k.by ? cap(k.by) : null;
          const meta = by ? ` — ${by}${when ? `, ${when}` : ""}` : (when ? ` · ${when}` : "");
          cards.push(`  ${label}${meta}\n    ${k.words}`);
        }
      }
      const count = nb.pinned === 0 ? `All ${nb.slots} cards are blank under brass pins.`
        : `${nb.pinned} of ${nb.slots} ${nb.pinned === 1 ? "carries" : "carry"} handwriting.`;
      if (board.acts.includes("pin")) cards.push("You can leave a card here for the next person.");
      return { ok: true, facts, text: [head, fixture?.detail, count, board.keeps, ...cards].filter(Boolean).join("\n") };
    }
    if (nb.atBoard) {
      const exact = nb.cards.find(c => c.slot === slot || c.id.toLowerCase() === q || c.title.toLowerCase() === q);
      const matches = exact ? [exact] : nb.cards.filter(c => q && c.title.toLowerCase().includes(q));
      if (matches.length > 1) return {
        ok: false, text: "Which card? " + matches.map(c => `#${c.slot} “${c.title}”`).join(", "),
        facts: { slots: matches.map(c => c.slot) },
      };
      const card = matches[0];
      if (card) {
        const clock = formatClock(card.at, nowMs);
        const by = card.authorLabel ?? (card.author ? cap(card.author) : null);
        const sig = by ? `— ${by}${clock ? `, ${clock}` : ""}` : (clock ?? "");
        return {
          ok: true, facts: { kind: "card", card, keeps: board.keeps },
          text: [`${card.title} (card #${card.slot}, pinned on the noticeboard)`, card.words,
            sig,
            "Anyone who comes to the board can read it."].filter(Boolean).join("\n"),
        };
      }
      if (slot !== null && slot >= 1 && slot <= nb.slots) return {
        ok: true, text: `Card #${slot} is blank under its pin.`, facts: { kind: "card", slot, blank: true },
      };
    }
  }

  // 1b. Every room's wall: signed and dated pieces on a deliberate closer look, never on an ordinary read.
  const wallThing = input.sharedThings.find((t) => t.kind === "wall" || t.id === "wall") ?? null;
  if (wallThing && isWallQuery(input.asked, input.at.room, wallThing)) {
    const st = (wallThing.state ?? {}) as Record<string, unknown>;
    const hanging = typeof st.hanging === "number" ? st.hanging : 0;
    const pieces = Array.isArray(st.pieces) ? (st.pieces as WallPieceView[]) : null;
    const invitation = typeof st.invitation === "string" && st.invitation.trim() ? st.invitation.trim() : null;
    const customName = typeof st.name === "string" && st.name.trim() ? st.name.trim() : null;
    const head = customName ?? `The ${input.at.room}'s wall`;
    const countLine =
      hanging === 0
        ? (customName ? `Nothing rests in ${customName.toLowerCase()} yet.` : "Nothing hangs on this wall yet.")
        : hanging === 1
          ? (customName ? `1 piece rests in ${customName.toLowerCase()}.` : "1 piece hangs on this wall.")
          : (customName ? `${hanging} pieces rest in ${customName.toLowerCase()}.` : `${hanging} pieces hang on this wall.`);
    const keeps = "Nothing on a wall is deleted; taken pieces keep their record, and replaced pieces keep their revisions.";
    const pieceLines: string[] = [];
    if (pieces && pieces.length > 0) {
      for (const p of pieces) {
        const previewLine = p.words.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
        const previewShort = [...previewLine].length > 64 ? `${[...previewLine].slice(0, 63).join("").trimEnd()}…` : previewLine;
        const label = p.title ? `“${quoted(p.title)}”` : previewShort ? `“${quoted(previewShort)}”` : "(untitled)";
        const when = formatKeptDate(p.at);
        const by = p.by ? cap(p.by) : null;
        const meta = by ? ` — ${by}${when ? `, ${when}` : ""}` : (when ? ` · ${when}` : "");
        pieceLines.push(`  #${p.id} ${label}${meta}\n    ${p.words}`);
      }
    } else if (hanging > 0) {
      const summary = wallDoorLine({ wall: wallThing, lastSeen: null, nowMs });
      if (summary) pieceLines.push(`  ${summary.baseline_line}`);
    }
    const actLine = wallThing.acts.length ? `Here you can: ${wallThing.acts.join(", ")}.` : "";
    return {
      ok: true,
      text: [head, countLine, ...(hanging === 0 && invitation ? [invitation] : []), keeps, ...pieceLines, actLine].filter(Boolean).join("\n"),
      facts: {
        ...st,
        kind: wallThing.kind,
        id: wallThing.id,
        room: input.at.room,
        acts: wallThing.acts,
        keeps,
      },
    };
  }

  // 1c. Keeping places & kept things: Look 3 (in hand, once per visitor key) and Look 2 (at the place, unsigned forms).
  const keptThings = input.sharedThings.filter((t) => t.kind === "kept");
  for (const kt of keptThings) {
    const st = (kt.state ?? {}) as Record<string, unknown>;
    const rawItem = st.item;
    if (rawItem && typeof rawItem === "object" && !Array.isArray(rawItem)) {
      const it = rawItem as KeptItemInHand;
      const key = typeof it.key === "string" ? it.key : input.closerItem ?? "";
      if (key && typeof it.form === "string") {
        const placeName = typeof st.name === "string" ? st.name : kt.id;
        const alreadyHeld = Boolean(input.heldKept?.[key]);
        const inHand = renderKeptInHand({ item: { ...it, key }, alreadyHeld, placeName });
        return {
          ok: true,
          text: inHand.text,
          facts: { ...inHand.facts, place_id: kt.id },
          heldKeptKey: key,
        };
      }
    }
  }
  // Where a keeping place is from you, as every other closer look's first row says it: the
  // measured row with the place's own name, or why it can't be said. A closer look is one look deeper than arriving, which is where
  // a number may go. Distances read here as thing-look.ts reads them, so the two rows never disagree.
  const keptPlaceRow = (id: string, label: string): string | null => {
    if (!id) return null;
    let d = input.distances;
    if ((!d || (d.state === "on" && !d.things.some((t) => t.id === id))) && input.arrival && input.walksDir) {
      d = roomDistances({ walks: input.walksDir, at: input.arrival.at, ids: [id], ...(input.thingsFile ? { things: input.thingsFile } : {}) });
    }
    if (!d) return `[${label}] | ? because distances unread`;
    const near = nearData(d, (x) => (x === id ? label : x), [id]);
    // A keeping place that runs along where you stand says so at its head, measured place or not, as the near list does. This
    // row is built only for a place that has the thing in view: from anywhere else the door has already said it can't be seen.
    const mine = near.state === "on" ? near.things.find((t) => t.id === id) : near.along?.find((t) => t.id === id);
    if (mine) return `${farEyeLine(mine)}   (from your feet, @you; MODELED from the house's plan, not seen)`;
    if (near.state === "unknown" && near.why === UNMEASURED_PLACE) return `[${label}]`;
    return `[${label}] | ? because ${near.state === "unknown" ? near.why : "the house's plan doesn't place it"}`;
  };
  const renderMatchedKept = (kt: SharedThing): CloserResult => {
    const st = (kt.state ?? {}) as Record<string, unknown>;
    const keeping = typeof st.keeping === "string" ? st.keeping : "";
    const fixture = input.fixtures.find((f) => f.id === keeping || `${input.at.room}-${f.id}` === kt.id);
    const head = keptPlaceRow(fixture?.id ?? keeping, typeof st.name === "string" && st.name.trim() ? st.name.trim() : fixture?.name ?? kt.id);
    if (Array.isArray(st.things)) {
      const atPlace = renderKeptAtPlace({ thing: kt, nowMs, fixtureDetail: fixture?.detail ?? null, head });
      return {
        ok: true,
        text: atPlace.text,
        facts: atPlace.facts,
        keptChoices: { placeId: kt.id, choices: atPlace.choices },
      };
    }
    // Across the room (not standing at the keeping place): show the across-the-room cue and invite walking closer.
    const name = typeof st.name === "string" ? st.name : fixture?.name ?? kt.id;
    const tell = typeof st.tell === "string" && st.tell.trim() ? st.tell.trim() : null;
    const acrossText = [
      head ?? name,
      fixture?.detail,
      tell ? `${cap(tell)}.` : st.held ? "Something sits there." : "Nothing catches the eye from across the room.",
      `Come closer to ${name.toLowerCase()} to see what is there.`,
    ].filter(Boolean).join("\n");
    return {
      ok: true,
      text: acrossText,
      facts: { kind: "kept-place-afar", id: kt.id, keeping, name, held: Boolean(st.held), ...(tell ? { tell } : {}) },
    };
  };

  const resolvedKeptId = input.walksDir && keptThings.length > 0
    ? resolveCloser({ walks: input.walksDir, room: input.at.room, asked: input.asked, live: keptThings })
    : null;
  const matchedKept = keptThings.find((kt) => kt.id === resolvedKeptId || isKeptPlaceQuery(input.asked, kt, input.at.room));
  if (matchedKept) return renderMatchedKept(matchedKept);

  // 2. When arrival + walksDir are present, match against everything in view (base/hand, household, and walk fixtures)
  //    and answer through the shared lookAtThing() so the door and the page never disagree.
  if (input.arrival && input.walksDir) {
    const arr = input.arrival;
    const room = arr.at.room;
    const qBare = q.replace(/^the\s+/, "");
    const inView = arr.in_view;

    const matchView = (pred: (t: { id: string; name: string; label: string }) => boolean) => inView.filter(pred);
    const byId = matchView((t) => t.id.toLowerCase() === q || `${room}/${t.id}`.toLowerCase() === q);
    const byExact = matchView((t) => {
      const lbl = t.label.toLowerCase();
      const nm = t.name.toLowerCase();
      return lbl === q || nm === q || lbl.replace(/^the\s+/, "") === qBare || nm.replace(/^the\s+/, "") === qBare;
    });
    const bySub = matchView((t) => {
      const lbl = t.label.toLowerCase();
      const nm = t.name.toLowerCase();
      const idLow = t.id.toLowerCase();
      return (q.length > 0 && (lbl.includes(q) || nm.includes(q) || idLow.includes(q)))
        || (qBare.length > 0 && (lbl.includes(qBare) || nm.includes(qBare) || idLow.includes(qBare)));
    });
    const viewMatches = byId.length ? byId : byExact.length ? byExact : bySub;

    if (viewMatches.length > 1) {
      return {
        ok: false,
        text: `Which one do you mean: ${viewMatches.map((m) => m.label).join(", ")}?`,
        facts: { ambiguous: viewMatches.map((m) => ({ id: m.id, name: m.label })) },
      };
    }

    let targetId: string | null = viewMatches[0]?.id ?? null;
    if (!targetId) {
      const stMatch = input.sharedThings.find((t) => {
        if (t.kind === "noticeboard" || t.id === "noticeboard") return false;
        const dname = sharedThingDisplayName(t, room, inView).toLowerCase();
        return t.id.toLowerCase() === q || t.kind.toLowerCase() === q || dname === q
          || dname.replace(/^the\s+/, "") === qBare || (qBare.length > 0 && dname.includes(qBare));
      });
      if (stMatch) targetId = stMatch.id;
    }

    if (targetId) {
      // Route by the matched keeping-place record even when reached by partial name (e.g. "shelves", "cup shelves").
      const matchedByTarget = keptThings.find((kt) => {
        const keeping = typeof (kt.state as Record<string, unknown> | undefined)?.keeping === "string"
          ? String((kt.state as Record<string, unknown>).keeping)
          : "";
        return kt.id === targetId || kt.id === `${room}-${targetId}` || (Boolean(keeping) && keeping === targetId);
      });
      if (matchedByTarget) return renderMatchedKept(matchedByTarget);

      const look = lookAtThing({
        walks: input.walksDir,
        arrival: arr,
        id: targetId,
        live: input.sharedThings,
        ...(input.thingsFile ? { things: input.thingsFile } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      if (look.ok) {
        // Keep authoring-only `keeps` objects (holding example.words / shake bands) out of generic visitor facts.
        const safeThing = look.thing && typeof look.thing.keeps === "object" && look.thing.keeps !== null
          ? (({ keeps: _k, ...rest }) => rest)(look.thing as Record<string, unknown>)
          : look.thing;
        return {
          ok: true,
          text: look.words.join("\n"),
          facts: {
            kind: look.now ? "shared-thing" : "thing",
            id: look.id,
            name: look.name,
            detail: look.detail,
            said_by: look.said_by,
            thing: safeThing,
            from_you: look.from_you,
            now: look.now,
            acts: look.acts,
            keeps: look.keeps,
            unknown: look.unknown,
          },
        };
      }
    }

    const names = inView.map((t) => t.label).join(", ");
    return {
      ok: false,
      text: `You don't see "${input.asked}" from here.${names ? ` Visible here: ${names}.` : ""}`,
      facts: { visible: inView.map((t) => ({ id: t.id, name: t.label })) },
    };
  }

  // 3. Fallback when called without arrival/walksDir: match provided fixtures list directly
  const byId = input.fixtures.filter((f) => f.id.toLowerCase() === q);
  const byName = input.fixtures.filter((f) => f.name.toLowerCase() === q);
  const bySub = input.fixtures.filter((f) => f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q));
  const matches = byId.length ? byId : byName.length ? byName : bySub;

  if (matches.length === 0) {
    // Also check non-noticeboard live SharedThings directly by id, kind, or display name (e.g. "fire", "hearth", "living-fire")
    const stMatch = input.sharedThings.find((t) => {
      if (t.kind === "noticeboard" || t.id === "noticeboard") return false;
      const dname = sharedThingDisplayName(t, input.at.room).toLowerCase();
      return t.id.toLowerCase() === q || t.kind.toLowerCase() === q || dname === q || dname.includes(q);
    });
    if (stMatch) {
      const dname = sharedThingDisplayName(stMatch, input.at.room);
      const catalog = lookupThingMeta(input.at.room, stMatch.id);
      const physBrief = formatPhysicalBrief(catalog?.physical);
      const liveText = stMatch.detail?.trim() || stMatch.words.trim();
      const actLine = stMatch.acts.length ? `\nHere you can: ${actsSaid(stMatch)}.` : "";
      const text = `${dname}${physBrief ? ` (${physBrief})` : ""}. ${liveText}${actLine}`;
      return {
        ok: true,
        text,
        facts: {
          kind: "shared-thing",
          id: stMatch.id,
          name: dname,
          thing_kind: stMatch.kind,
          detail: liveText,
          live_state: stMatch.state,
          acts: stMatch.acts,
          ...(catalog?.physical && Object.keys(catalog.physical).length > 0 ? { physical: catalog.physical } : {}),
        },
      };
    }
    const names = input.fixtures.map((f) => f.name).join(", ");
    return {
      ok: false,
      text: `You don't see "${input.asked}" from here.${names ? ` Visible here: ${names}.` : ""}`,
      facts: { visible: input.fixtures.map((f) => ({ id: f.id, name: f.name })) },
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      text: `Which one do you mean: ${matches.map((m) => m.name).join(", ")}?`,
      facts: { ambiguous: matches.map((m) => ({ id: m.id, name: m.name })) },
    };
  }
  const f = matches[0]!;
  const bearing = input.distances?.state === "on"
    ? input.distances.things.find((t) => t.id === f.id)?.at ?? null
    : null;
  const liveMatch = matchSharedThing(input.at.room, f.id, f.name, input.sharedThings);
  const catalog = lookupThingMeta(input.at.room, f.id);
  const physBrief = formatPhysicalBrief(catalog?.physical);
  const liveDetail = liveMatch?.detail?.trim() || liveMatch?.words?.trim() || null;
  const detailText = liveDetail ? `${liveDetail} (${f.detail})` : f.detail;
  const actLine = liveMatch?.acts.length ? `\nHere you can: ${actsSaid(liveMatch)}.` : "";
  const distPrefix = bearing ? `${f.name}, ${formatBearing(bearing)}${physBrief ? ` (${physBrief})` : ""}. ` : `${f.name}${physBrief ? ` (${physBrief})` : ""}. `;
  return {
    ok: true,
    text: `${distPrefix}${detailText}${actLine}`,
    facts: {
      kind: liveMatch ? "shared-thing" : "fixture",
      id: f.id,
      name: f.name,
      detail: liveDetail ?? f.detail,
      static_detail: f.detail,
      bearing,
      ...(catalog?.physical && Object.keys(catalog.physical).length > 0 ? { physical: catalog.physical } : {}),
      ...(liveMatch ? { shared_id: liveMatch.id, thing_kind: liveMatch.kind, live_state: liveMatch.state, acts: liveMatch.acts } : {}),
    },
  };
}
