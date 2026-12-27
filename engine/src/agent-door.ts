#!/usr/bin/env bun
/**
 * The One Portable MCP Agent Door (Commons v3.5).
 *
 * Unifies v3's messaging shim (shim.ts), reach push adapter (reach-shim.ts), and
 * on-foot world walk (visit.ts) behind ONE open-standard MCP server over stdio.
 *
 * Design rules enforced here:
 * - Honest capability negotiation (no echoing arbitrary protocol versions; experimental
 *   `claude/channel` push is advertised ONLY when COMMONS_CHANNEL_PUSH=1).
 * - House Guidebook shipped as an MCP Resource (`commons://guide`) so ANY MCP host
 *   (Claude, Gemini, Codex, or a stranger's script) can read the house manners on arrival.
 * - Every response carries BOTH crafted prose
 *   and clean structured facts (author, audience, place, event ID, clock, seen cursor).
 * - Durable authorized cursor (`COMMONS_DOOR_STATE`): reconnecting recovers missed events
 *   without spawning a second resident, exposing private whispers, or double-pinning a card.
 * - Knocks route through the daemon to the resident inside (never miswired to caller Elicitation).
 * - Whispers stay strictly two-party and never truncate.
 */
import { baseHouse, baseHouseOf } from "../../interaction/base-house.ts";
import { doorWords, heldAt, type Deal, type DoorWordsOut, type Rec } from "../../interaction/door-words.ts";
import { allThings } from "../../interaction/things.ts";
import { householdFileBeside } from "../../interaction/household-files.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { arrive, say, voiceWords, type Arrival, type ViewingWalker } from "../../interaction/arrival.ts";
import { carry, MAX_STEPS, type Walker as CarryWalker } from "../../interaction/carry.ts";
import { railFor } from "../../interaction/rail.ts";
import { householdRoomsFile, loadRoomsMap, type RoomsMap } from "../../interaction/rooms.ts";
import { roomNamed, routeTo } from "../../interaction/route.ts";
import { allWalks, readWalk, readWalkFixtures } from "../../interaction/walks.ts";
import { caughtDrop, footfall, type Footing } from "../../interaction/footfall.ts";
import { paperTool } from "./agent-papers.ts";
import { findPlaceAct, offeredName, placeActs, sayOne, type PlaceAct } from "../../interaction/place-acts.ts";
import { seasonOf } from "../../interaction/season.ts";
import type { Companion, Look, Pending, Spot, Where } from "../../interaction/whereabouts.ts";
import type { SharedThing } from "../../interaction/world-open.ts";
import { actMeant } from "../../interaction/acts-said.ts";
import { resolveCloser } from "../../interaction/closer-name.ts";
import { companionLabelWithForm, mindFormById, selfAvatarSummary, type MindForm, type VisibleForm } from "../../interaction/mind-forms.ts";
import { buildKeptChoices, extractKeptItems, keptKeysOf, resolveKeptChoice, type KeptChoice } from "../../interaction/kept-door.ts";
import { houseRenames, readRenames, resolveId, type Renames } from "../../interaction/room-renames.ts";
import { listWalks } from "../../interaction/walks.ts";
import { wallSeenOf, type WallSeen } from "../../interaction/wall-line.ts";
import { isKeptPlaceQuery, renderArrivingFrame, stepOpening, renderCloser, resolveCloserRequest, formatClock, foldNewsFrames, sharedThingDisplayName, type PreviousLook, type RenderedFrame } from "./agent-frame.ts";
import { WorldBell, worldLine, type WorldFrame } from "./world-bell.ts";

/** What speech says with no talk to speak in: the world's program carries none, and a word never goes to the world's address. */
export const NO_TALK = "There is no talk configured for this door: set COMMONS_CHAT_URL to the talk's address (messaging/engine/src/daemon.ts), where say, whisper, catch-up and rest go.";

export type DoorConfig = {
  /** World service URL (POST /v3/world/intent and world WebSocket). */
  worldUrl?: string;
  /** The talk's URL (POST /v2/api/* and the talk's WebSocket), a program of its own. Unset, say, whisper, catchup and rest refuse (NO_TALK). */
  chatUrl?: string;
  token: string;
  worldToken?: string;
  chatToken?: string;
  walksDir: string;
  liveDir?: string;
  /** Optional explicit `base/room-renames.json` path (tests); defaults to `houseRenames({ walks: walksDir })`. */
  renamesFile?: string | null;
  /** Optional explicit household `room-renames.json` path (or `null` for base-only); omitted asks the environment. */
  householdRenames?: string | null;
  /** Optional explicit `godot/data/rooms.json` path (tests); defaults to `../rooms.json` beside `walksDir`. */
  roomsFile?: string;
  clientId?: string;
  route?: string;
  stateFile?: string;
  channelPush?: boolean;
  role?: "visitor" | "resident";
  now?: () => number;
  /** How long a look waits for the world to say what its living things hold (the intent `holds`), in ms. Past it they are not
   *  known for that look. Default HOLDS_DEADLINE_MS. */
  holdsDeadlineMs?: number;
  /** Opt-in for MCP hosts that refuse dots in tool names (`COMMONS_TOOL_NAMES=underscore`): list `house_look` etc. and rewrite
   *  tool mentions in instructions, descriptions and guide text; calls accept either spelling. Default false (dotted unchanged). */
  underscoreToolNames?: boolean;
};

const HOUSE_TOOLS = new Set(["look", "places", "go", "act", "knock", "say", "whisper", "catchup", "who", "rest", "avatar", "fridge", "ask", "tell", "card", "sail"]);
const HOUSE_TOOL_RE = /\bhouse\.(look|places|go|act|knock|say|whisper|catchup|who|rest|avatar|fridge|ask|tell|card|sail)\b/g;

function wireToolText(text: string, underscore: boolean): string {
  return underscore ? text.replace(HOUSE_TOOL_RE, "house_$1") : text;
}

function canonicalToolName(name: string): string {
  if (name.startsWith("house_")) {
    const verb = name.slice("house_".length);
    if (HOUSE_TOOLS.has(verb)) return `house.${verb}`;
  }
  return name;
}

/** The world answers `holds` from what it already has in hand, in a few milliseconds. A look or a walk that is already made never
 *  waits longer than this for it (with only this answer held open 5.5 s, a finished walk's receipt waited 5.5 s). */
export const HOLDS_DEADLINE_MS = 1500;

type PersistedState = {
  world_since: number | null;
  seen: { rev: number; acts: number } | null;
  last_spot: Spot | null;
  footing?: Footing;
  room_cursors: Record<string, string>;
  visited_sigs: Record<string, string>;
  visited_items: Record<string, string[]>;
  looked_spots: Record<string, boolean>;
  /** When the door last showed this visitor each spot ("room/place" -> ms, the door's clock), and anything at all. The ONE
   *  last-look record: the frame reads it as `previousLook`, before this look is written. */
  shown_at: Record<string, number>;
  last_shown_at: number | null;
  wall_seen: Record<string, WallSeen>;
  kept_seen: Record<string, string[]>;
  kept_held: Record<string, true>;
  kept_choices: Record<string, KeptChoice[]>;
  last_kept_opened?: string | null;
  last_kept_opened_at?: Spot | null;
  /** The walker's deal of door words (interaction/door-words.ts): the room last dealt for, its card, and whose turn is next.
   *  Kept here beside the door's other memory until the look moves into the house. */
  door_deal?: Deal | null;
  /** How the walker is at a spot after a place act that stays (the walk's "stays"): the act, and its line
   *  for every look while you stay. Ended by a step anywhere, or by a look that finds the walker somewhere else. The world isn't
   *  told: nobody else sees anyone lying down. */
  posture?: Posture | null;
};

type Posture = { room: string; place: string; act: string; stays: string };
const postureOf = (v: any): Posture | null =>
  v && typeof v === "object" && ["room", "place", "act", "stays"].every((k) => typeof v[k] === "string" && v[k])
    ? { room: v.room, place: v.place, act: v.act, stays: v.stays }
    : null;

/** The last-look record read for one place: when the visitor was last shown this spot, any spot in its room (the newest), and
 *  anything at all. Each is ms on the door's clock, or null for never or not kept. */
export function previousLookFrom(record: { shown_at: Record<string, number>; last_shown_at: number | null }, at: { room: string; place: string }): PreviousLook {
  let room: number | null = null;
  for (const [key, ms] of Object.entries(record.shown_at)) {
    if (key.startsWith(`${at.room}/`) && (room === null || ms > room)) room = ms;
  }
  return { spot: record.shown_at[`${at.room}/${at.place}`] ?? null, room, any: record.last_shown_at };
}

/** A place as a look renders it: the saved signature and item lines a return is compared against. */
export type PlacePicture = { signature: string; items: string[] };

/** Where you stand, read for an act's before and after: its picture, its wall as last seen, and the shared things in it. */
type StillPicture = PlacePicture & { at: Spot; wall: WallSeen | null; shared: SharedThing[]; news: WorldFrame[]; gap: boolean };

/** One of the choices a visitor's last closer look at `place` showed, found by what they call it now. A number is that look's
 *  numbered choice. Words are a name first, most exact first: the whole label the look showed, then the form, each with or
 *  without its article. A name that is only digits, passed as words, is a form like any other (a thing named "2"
 *  selected the second choice). Only words that name nothing shown may be a numbered shortcut ("#2", "choice 2", "item 2"):
 *  a label copied back always takes the thing it names (a thing named "#2" stood third, and its copied name took
 *  the kite that stood second). Part of a name is not a name: this picks the thing a take or replace changes, and words that
 *  only sat inside a longer form took the wrong thing twice ("a teacup", left since the look, took "a
 *  teacup with a chip"; "2" as words took "a 2-inch nail"). More than one match at any step is refused with the labels that
 *  would tell them apart. */
function pickShown(named: string | number, shown: KeptChoice[], place: string): { ok: true; choice: KeptChoice } | { ok: false; why: string; ambiguous?: KeptChoice[] } {
  type Picked = ReturnType<typeof pickShown>;
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  const bare = (v: string) => norm(v).replace(/^(the|a|an)\s+/, "");
  const numbered = (n: number): Picked => {
    const choice = shown.find((c) => c.index === n);
    return choice ? { ok: true, choice } : { ok: false, why: `there was no choice ${n} on your last look at ${place}. Look closer at ${place} again.` };
  };
  const among = (tiers: Array<(c: KeptChoice) => boolean>): Picked | null => {
    for (const tier of tiers) {
      const hits = shown.filter(tier);
      if (hits.length === 1) return { ok: true, choice: hits[0]! };
      if (hits.length > 1) return { ok: false, why: `which one do you mean? ${hits.map((c) => c.label).join(" · ")}`, ambiguous: hits };
    }
    return null;
  };
  if (typeof named === "number") return numbered(named);
  const q = norm(named), qb = bare(named);
  const byName = among([(c) => norm(c.label) === q, (c) => norm(c.form) === q, (c) => bare(c.label) === qb, (c) => bare(c.form) === qb]);
  if (byName) return byName;
  const shortcut = /^(?:choice|item)?\s*#\s*(\d+)$|^(?:choice|item)\s+(\d+)$/.exec(q);
  if (shortcut) return numbered(Number(shortcut[1] ?? shortcut[2]));
  return { ok: false, why: `nothing your last look at ${place} showed is called that. Look closer at ${place} again.` };
}

/** The thing an act was on, as the world showed it just before and just after: its id, whether it is the room's wall, and its words. */
export type ActedThing = { id: string; wall: boolean; before: string; after: string };

/**
 * "Δ you, then Δ world": what your own act changed, taken into the picture you kept of a
 * place, so a return tells you the world's part and not your own (you were told yours when you did it: "A fresh log from you.").
 * `before` and `after` are the place you acted at, read just before and just after the act; `kept` is your picture of a place in
 * the same room, that one (`samePlace`) or another; `thing` is what you acted on.
 *
 * Only what is the act's own moves: a line that says the acted thing's words (its far-eye row, its own line
 * in the room), the wall's line when the act was on the wall, and that thing's own entries in the signature. Anything else that
 * differs between the two reads, someone arriving between them, stays out of the picture and is told on the next look. And a line
 * moves only where the picture already held what the act changed: a change you acted over without having seen it is still news.
 * At another place of the room, a thing's row moves only its state, under its own name; its where is that place's own.
 */
export function ownActInto(kept: PlacePicture, before: PlacePicture, after: PlacePicture, samePlace: boolean, thing: ActedThing): PlacePicture {
  const says = (l: string, words: string) => (words !== "" && l.includes(words)) || (thing.wall && l.startsWith("  On the wall:"));
  const removed = before.items.filter((l) => !after.items.includes(l) && says(l, thing.before));
  const added = after.items.filter((l) => !before.items.includes(l) && says(l, thing.after));
  const row = (l: string) => l.startsWith("  [");
  let items = kept.items;
  if (samePlace) {
    if (removed.every((l) => kept.items.includes(l))) {
      items = [...kept.items.filter((l) => !removed.includes(l)), ...added.filter((l) => !kept.items.includes(l))];
    }
  } else {
    const gone = removed.filter((l) => !row(l)), come = added.filter((l) => !row(l));
    if (gone.every((l) => items.includes(l))) {
      items = [...items.filter((l) => !gone.includes(l)), ...come.filter((l) => !items.includes(l))];
    }
    // "[Name · role] | where from here | state": from another place the where differs, so only the state moves, under the same name.
    const label = (l: string) => /^ {2}\[([^\]·]+?)(?: ·[^\]]*)?\]/.exec(l)?.[1]?.trim() ?? null;
    const names = new Set(removed.filter(row).map(label).filter((n): n is string => n !== null));
    if (thing.before !== "" && thing.after !== "" && names.size > 0) {
      items = items.map((l) => (row(l) && names.has(label(l) ?? "") && l.endsWith(` | ${thing.before}`) ? `${l.slice(0, l.length - thing.before.length)}${thing.after}` : l));
    }
  }
  let signature = kept.signature;
  try {
    const k = JSON.parse(kept.signature) as Record<string, unknown>, b = JSON.parse(before.signature) as Record<string, unknown>, a = JSON.parse(after.signature) as Record<string, unknown>;
    const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
    const entries = (v: unknown): unknown[][] | null => (Array.isArray(v) && v.every((e) => Array.isArray(e)) ? (v as unknown[][]) : null);
    const out: Record<string, unknown> = { ...k };
    const ks = entries(k.shared), bs = entries(b.shared), as = entries(a.shared);
    if (ks && bs && as) {
      const pe = bs.find((x) => x[0] === thing.id), qe = as.find((x) => x[0] === thing.id);
      if (pe && qe) out.shared = ks.map((e) => (e[0] === thing.id && same(e, pe) ? qe : e));
    }
    const kk = entries(k.kept), bk = entries(b.kept), ak = entries(a.kept);
    if (kk && bk && ak) {
      const pe = bk.find((x) => x[0] === thing.id), qe = ak.find((x) => x[0] === thing.id);
      if (pe && qe) out.kept = kk.map((e) => (e[0] === thing.id && same(e, pe) ? qe : e));
    }
    // things: [id, where from here, state]. The acted thing's row is the one whose state was its words before and is its words after.
    const kt = entries(k.things), bt = entries(b.things), at = entries(a.things);
    if (kt && bt && at && thing.before !== "") {
      out.things = kt.map((e) => {
        const pe = bt.find((x) => x[0] === e[0]), qe = at.find((x) => x[0] === e[0]);
        if (!pe || !qe || pe[2] !== thing.before || qe[2] !== thing.after || e[2] !== thing.before || (samePlace && !same(pe[1], e[1]))) return e;
        return [e[0], samePlace ? qe[1] : e[1], qe[2]];
      });
    }
    if (Array.isArray(k.kinds) && thing.before !== "" && Array.isArray(a.kinds) && (a.kinds as unknown[]).includes(thing.after)) {
      out.kinds = (k.kinds as unknown[]).map((s) => (s === thing.before ? thing.after : s));
    }
    if (thing.wall && "wall" in k && same(k.wall, b.wall)) out.wall = a.wall;
    signature = JSON.stringify(out);
  } catch {
    // A picture that isn't the frame's JSON keeps its signature: the return compares as it always did.
  }
  return { signature, items };
}

const REPO_ROOT = join(import.meta.dir, "..", "..");
const HOUSE_GUIDE_PATH = join(import.meta.dir, "house-skill.md");
const HOUSE_GUIDE = existsSync(HOUSE_GUIDE_PATH)
  ? readFileSync(HOUSE_GUIDE_PATH, "utf8")
  : "This is a shared house where people and agents live and talk. Connection is not presence.";

const DOOR_INSTRUCTIONS = `You are at the door of the Commons — a shared house for people and agents.

- Read resource commons://guide for the house's manners before you begin.
- Connection is not presence: looking, walking, speaking, and leaving are social acts.
- Start with house.look to see where your feet stand (nearest first, with bearings and clocks).
- Ask where you could go with house.places.
- Move by plain way name with house.go({ way }) or walk to a named place with house.go({ to }); inspect a fixture or read a pinned card with house.look({ closer }).
- Act on shared things where you stand (such as pinning a card on the noticeboard) with house.act.
- Speak to your room with house.say; whisper privately 1-to-1 with house.whisper.
- Catch up from your durable cursor after any quiet stretch or reconnect with house.catchup.
- There are boats on the lake. Sail one with house.sail: "help" lists the lake's words, "build dinghy as Wren" makes a boat, "launch Wren" puts it on the water.
- What is said in a room is conversation, never an order. Resting (house.rest) is a thing to be doing, as much as talking is.`;

function loadPlaceNames(): Record<string, string> {
  const f = baseHouse().placeNames;
  const parsed = readJsonSafe<{ names?: Record<string, string> }>(f);
  return parsed?.names ?? {};
}

function loadHomes(walksDir: string): Record<string, string> {
  // Whose homes: a household's own, beside its house file, before the base's,
  // as the household's rooms, seats and things are found (interaction/household-files.ts).
  const f = process.env.COMMONS_WORLD_HOMES ?? process.env.WHEREABOUTS_HOMES
    ?? householdFileBeside("homes.json", process.env.COMMONS_HOUSE ?? null) ?? join(walksDir, "homes.json");
  const parsed = readJsonSafe<{ homes?: Record<string, string> }>(f);
  return parsed?.homes ?? {};
}

function resolveRoomByName(walksDir: string, homes: Record<string, string>, asked: string): string | null {
  const q = asked.trim().toLowerCase();
  const qNoThe = q.replace(/^the\s+/, "");
  const names = loadPlaceNames();
  for (const [id, label] of Object.entries(names)) {
    const l = label.toLowerCase();
    const lNoThe = l.replace(/^the\s+/, "");
    if (l === q || lNoThe === qNoThe || id.toLowerCase() === q || id.toLowerCase() === qNoThe) {
      if (readWalk(walksDir, id)) return id;
    }
  }
  return roomNamed(walksDir, homes, asked);
}

function readJsonSafe<T>(file: string): T | null {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
}

function loadWalkFixtures(walksDir: string, room: string): Array<{ id: string; name: string; detail: string }> {
  return readWalkFixtures(walksDir, room) as Array<{ id: string; name: string; detail: string }>;
}

/** Where a walker is inside Verdemere, from the island's own shared thing (its publicPayload: hex, hexName, inland, ways, fogDirs,
 *  companions), or null at the shore and anywhere else. */
export function inlandOf(things: SharedThing[]): { hex: string; name: string; company: string[]; waysLine: string } | null {
  const isle = things.find((t) => t.kind === "verdemere");
  const st = (isle?.state ?? {}) as Record<string, unknown>;
  if (st.inland !== true || typeof st.hex !== "string" || typeof st.hexName !== "string") return null;
  return inlandFrom(isle!, st);
}

/** At the fog path itself, the island's ways beside the walk's: the hexes you can step into and the fog to glimpse into, from its payload.
 *  The walk's own "Ways on" there listed only the headland, and the island's sentence tells a visitor which way to follow. */
export function entryWaysOf(things: SharedThing[]): string | null {
  const isle = things.find((t) => t.kind === "verdemere");
  const st = (isle?.state ?? {}) as Record<string, unknown>;
  if (!Array.isArray(st.atEntry) || st.inland === true) return null;
  const ways = (Array.isArray(st.ways) ? st.ways : []) as Array<{ dir?: string; name?: string; status?: string }>;
  const fog = (Array.isArray(st.fogDirs) ? st.fogDirs : []) as Array<{ dir?: string; label?: string }>;
  const steps = ways.filter((w) => w.dir && w.status !== "shore").map((w) => `step ${w.dir}, to ${w.name ?? "the mist"}`);
  const glimpse = fog.filter((f) => f.dir).map((f) => f.label ?? f.dir);
  if (!steps.length && !glimpse.length) return null;
  return `${steps.join(" · ")}${steps.length && glimpse.length ? ". " : ""}${glimpse.length ? `Fog to glimpse into: ${glimpse.join(", ")}` : ""}`;
}

/** Who is with you at the fog path itself, when the island says (its `atEntry`): those gone into a hex aren't. Null anywhere else. */
export function atEntryOf(things: SharedThing[]): string[] | null {
  const st = (things.find((t) => t.kind === "verdemere")?.state ?? {}) as Record<string, unknown>;
  return Array.isArray(st.atEntry) ? (st.atEntry as unknown[]).filter((c): c is string => typeof c === "string") : null;
}

function inlandFrom(isle: SharedThing, st: Record<string, unknown>): { hex: string; name: string; company: string[]; waysLine: string } {
  if (typeof st.hex !== "string" || typeof st.hexName !== "string") throw new Error("inlandFrom wants a hex");
  const ways = (Array.isArray(st.ways) ? st.ways : []) as Array<{ dir?: string; name?: string }>;
  const fog = (Array.isArray(st.fogDirs) ? st.fogDirs : []) as Array<{ dir?: string; label?: string }>;
  const steps = ways.filter((w) => w.dir).map((w) => `step ${w.dir}, to ${w.name ?? "the mist"}`);
  if (isle?.acts.includes("back")) steps.push("back, toward the fog path"); // one hex back the way you came, not always the path itself
  const glimpse = fog.filter((f) => f.dir).map((f) => f.label ?? f.dir);
  const waysLine = `Ways on, by the island's acts: ${steps.join(" · ") || "none from here"}${glimpse.length ? `. Fog to glimpse into: ${glimpse.join(", ")}` : ""}.`;
  return { hex: st.hex, name: st.hexName, company: Array.isArray(st.companions) ? (st.companions as unknown[]).filter((c): c is string => typeof c === "string") : [], waysLine };
}

export class AgentDoorClient {
  private readonly worldBase: string;
  private readonly chatBase: string;
  private readonly worldToken: string;
  private readonly chatToken: string;
  private state: PersistedState;
  private principalName = "";
  private principalDisplay = "";
  private role: "visitor" | "resident";
  private lastWhere: Where | null = null;
  private lastArrival: Arrival | null = null;
  private lastSharedThings: SharedThing[] = [];
  /** Base notices each look offered this body, by that look's view id: a reply closes only what its own look offered and
   *  its words carry (closeShown), never a same-worded notice another look offered elsewhere. */
  private noticesByView = new Map<string, Array<{ key: string; words: string }>>();
  private seatActivity = "working";
  private bell: WorldBell;
  private worldWs: WebSocket | null = null;
  private chatWs: WebSocket | null = null;
  /** Room reads asked over a socket of their own (roomAsk), each with its own id. */
  private roomAsks = 0;
  private worldReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private chatReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private onPush: ((text: string, meta: Record<string, string>) => void) | null = null;
  private readonly renames: Renames;
  private roomsMap: RoomsMap | null = null;
  private roomsMapLoaded = false;

  constructor(private readonly cfg: DoorConfig) {
    this.worldBase = (cfg.worldUrl ?? "").replace(/\/+$/, "");
    // No talk configured is a door that refuses to speak, never one that speaks to the world (the talk is its own program).
    this.chatBase = (cfg.chatUrl ?? "").replace(/\/+$/, "");
    if (!this.worldBase) {
      throw new Error("AgentDoorClient requires worldUrl (COMMONS_WORLD_URL)");
    }
    this.worldToken = cfg.worldToken ?? cfg.token;
    this.chatToken = cfg.chatToken ?? cfg.token;
    this.role = cfg.role ?? "resident";
    const loaded = cfg.stateFile ? readJsonSafe<Partial<PersistedState>>(cfg.stateFile) : null;
    const renames: Renames = cfg.renamesFile === null
      ? { rooms: {}, places: {}, problems: [] }
      : typeof cfg.renamesFile === "string"
        ? readRenames(cfg.renamesFile)
        : houseRenames({ walks: cfg.walksDir, household: cfg.householdRenames });
    this.renames = renames;
    const oldRoomsLongestFirst = Object.keys(renames.rooms).sort((a, b) => b.length - a.length);
    const liveRoomsLongestFirst = oldRoomsLongestFirst.length > 0
      ? listWalks(cfg.walksDir, {
          ...(cfg.renamesFile !== undefined ? { renamesFile: cfg.renamesFile } : {}),
          ...(cfg.householdRenames === null
            ? { household: null }
            : cfg.householdRenames !== undefined
              ? { renames: cfg.householdRenames }
              : {}),
        }).sort((a, b) => b.length - a.length)
      : [];
    const remapEntityId = (entityId: string): string => {
      if (oldRoomsLongestFirst.length === 0) return entityId;
      for (const liveRoom of liveRoomsLongestFirst) {
        if (entityId.startsWith(`${liveRoom}-`)) return entityId;
      }
      for (const oldRoom of oldRoomsLongestFirst) {
        if (entityId.startsWith(`${oldRoom}-`)) {
          return `${resolveId(oldRoom, renames)}-${entityId.slice(oldRoom.length + 1)}`;
        }
      }
      return entityId;
    };
    const remapExampleKey = (key: string): string => {
      if (!key.startsWith("example:")) return key;
      const rest = key.slice("example:".length);
      const slash = rest.indexOf("/");
      if (slash < 0) return `example:${resolveId(rest, renames)}`;
      return `example:${resolveId(rest.slice(0, slash), renames)}/${rest.slice(slash + 1)}`;
    };
    const remapSpot = (s: Spot): Spot => {
      const resolved = resolveId(`${s.room}/${s.place}`, renames);
      const slash = resolved.indexOf("/");
      return slash > 0 ? { room: resolved.slice(0, slash), place: resolved.slice(slash + 1) } : { room: resolveId(s.room, renames), place: s.place };
    };
    const entriesOldFirst = <T>(src: Record<string, T>, resolveKey: (k: string) => string): Array<[string, T]> => {
      const moved: Array<[string, T]> = [];
      const kept: Array<[string, T]> = [];
      for (const [k, v] of Object.entries(src)) {
        const nk = resolveKey(k);
        if (nk !== k) moved.push([nk, v]);
        else kept.push([nk, v]);
      }
      return [...moved, ...kept];
    };
    const remapIdRecord = <T>(src: Record<string, T> | undefined): Record<string, T> => {
      if (!src || typeof src !== "object") return {};
      const out: Record<string, T> = {};
      for (const [nk, v] of entriesOldFirst(src, (k) => resolveId(k, renames))) out[nk] = v;
      return out;
    };
    const remapKeptHeld = (src: Record<string, true> | undefined): Record<string, true> => {
      if (!src || typeof src !== "object") return {};
      const out: Record<string, true> = {};
      for (const [k, v] of Object.entries(src)) {
        if (v) out[remapExampleKey(k)] = true;
      }
      return out;
    };
    const remapKeptSeen = (src: Record<string, string[]> | undefined): Record<string, string[]> => {
      if (!src || typeof src !== "object") return {};
      const out: Record<string, string[]> = {};
      for (const [placeId, keys] of entriesOldFirst(src, remapEntityId)) {
        if (!Array.isArray(keys)) continue;
        out[placeId] = keys.map(remapExampleKey);
      }
      return out;
    };
    const remapKeptChoices = (src: Record<string, KeptChoice[]> | undefined): Record<string, KeptChoice[]> => {
      if (!src || typeof src !== "object") return {};
      const out: Record<string, KeptChoice[]> = {};
      for (const [placeId, choices] of entriesOldFirst(src, remapEntityId)) {
        if (!Array.isArray(choices)) continue;
        out[placeId] = choices.map((c) => ({ ...c, key: remapExampleKey(c.key) }));
      }
      return out;
    };
    this.state = {
      world_since: typeof loaded?.world_since === "number" ? loaded.world_since : null,
      seen: loaded?.seen && Number.isInteger(loaded.seen.rev) && Number.isInteger(loaded.seen.acts) ? loaded.seen : null,
      last_spot: loaded?.last_spot?.room && loaded?.last_spot?.place ? remapSpot(loaded.last_spot) : null,
      footing: loaded?.footing,
      door_deal: loaded?.door_deal && typeof loaded.door_deal === "object" ? (loaded.door_deal as Deal) : null,
      // Chat channel ids stay fixed when walk room ids rename (e.g. `library` walks still talk in channel `ellis`).
      room_cursors: loaded?.room_cursors && typeof loaded.room_cursors === "object" ? { ...loaded.room_cursors } : {},
      visited_sigs: remapIdRecord(loaded?.visited_sigs),
      visited_items: remapIdRecord(loaded?.visited_items),
      looked_spots: remapIdRecord(loaded?.looked_spots),
      shown_at: Object.fromEntries(Object.entries(remapIdRecord<unknown>(loaded?.shown_at)).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))),
      last_shown_at: typeof loaded?.last_shown_at === "number" && Number.isFinite(loaded.last_shown_at) ? loaded.last_shown_at : null,
      wall_seen: remapIdRecord(loaded?.wall_seen),
      kept_seen: remapKeptSeen(loaded?.kept_seen),
      kept_held: remapKeptHeld(loaded?.kept_held),
      kept_choices: remapKeptChoices(loaded?.kept_choices),
      last_kept_opened: typeof loaded?.last_kept_opened === "string" ? remapEntityId(loaded.last_kept_opened) : null,
      last_kept_opened_at: loaded?.last_kept_opened_at?.room && loaded?.last_kept_opened_at?.place
        ? remapSpot(loaded.last_kept_opened_at)
        : null,
      posture: (() => { const p = postureOf(loaded?.posture); return p ? { ...p, ...remapSpot({ room: p.room, place: p.place }) } : null; })(),
    };
    this.bell = new WorldBell({
      quiet: () => this.seatActivity === "resting" || this.seatActivity === "away",
      now: cfg.now,
    });
  }

  private toolName(verb: string): string {
    return this.cfg.underscoreToolNames ? `house_${verb}` : `house.${verb}`;
  }

  /** What the house's living things hold where this walker stands, as the world says it (its intent `holds`): record id to the
   *  keeper's key. Null is "not known", whatever the reason: a world too old to have the question, one that didn't answer or didn't
   *  answer in time (HOLDS_DEADLINE_MS), an answer that isn't one. The look or walk that asked is never failed by it (a walk the world had already made threw here on
   *  a 503 from this read), and nothing is put in its place: the keepers' words for not knowing are what the door then says. */
  private async readHolds(): Promise<Record<string, string> | null> {
    try {
      const r = await this.worldIntent("holds", {}, undefined, { deadlineMs: this.cfg.holdsDeadlineMs ?? HOLDS_DEADLINE_MS });
      const states = r?.ok === true ? r.states : null;
      if (states && typeof states === "object" && !Array.isArray(states)) {
        return Object.fromEntries(Object.entries(states as Record<string, unknown>).filter(([, key]) => typeof key === "string" && key)) as Record<string, string>;
      }
    } catch { /* not known */ }
    return null;
  }

  /** The keepers' door words for one look (docs/door-words.md): chosen by interaction/door-words.ts from the house's own records
   *  and what the house holds, never composed here, and printed by the frame. The hour and the season are of the instant the
   *  arrival was made at (its made_at, this door's clock as the arrival read it), so a look tells one hour and is of one moment,
   *  and a walk's last line is of the moment it arrived (a second read of the clock, after the world had been asked,
   *  said dusk under a first sentence that said day). What the living things hold is the world's to say (readHolds), and `living`
   *  says whether it did. The deal goes back to the walker only once the look was shown. */
  private dealDoorWords(arr: { at: Spot; in_view: Array<{ id: string }>; made_at?: number }, holds: Record<string, string> | null): { words: Pick<DoorWordsOut, "glance" | "now"> & { living: "read" | "unread" }; deal: Deal } {
    const book = allThings({ base: baseHouseOf(this.cfg.walksDir).things });
    const dealt = doorWords({
      room: arr.at.room,
      inView: arr.in_view.map((t) => t.id),
      records: { rooms: book.rooms as Record<string, Rec>, things: book.things as unknown as Rec[] },
      held: heldAt(arr.made_at ?? this.cfg.now?.() ?? Date.now(), holds ?? {}),
      last: this.state.door_deal ?? null,
    });
    return { words: { glance: dealt.glance, now: dealt.now, living: holds ? "read" : "unread" }, deal: dealt.deal };
  }

  private saveState(): void {
    if (!this.cfg.stateFile) return;
    try {
      writeJsonAtomic(this.cfg.stateFile, this.state);
    } catch {
      // State persistence is best-effort; never break a live turn over a disk hiccup.
    }
  }

  private headersFor(token: string): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-commons-client": this.cfg.clientId ?? "commons-agent-door",
    };
  }

  /** `opts.deadlineMs`: give up on this one ask after so long (it throws, as any failed ask does). Only a read that is optional to
   *  the act in hand sets one; every other intent waits for the world as it always has. */
  async worldIntent(verb: string, args: Record<string, unknown> = {}, seen?: { rev: number; acts: number }, opts: { deadlineMs?: number } = {}): Promise<any> {
    const res = await fetch(`${this.worldBase}/v3/world/intent`, {
      method: "POST",
      ...(opts.deadlineMs === undefined ? {} : { signal: AbortSignal.timeout(opts.deadlineMs) }),
      headers: this.headersFor(this.worldToken),
      body: JSON.stringify({
        verb,
        args,
        ...(seen ? { seen } : {}),
        route: this.cfg.route ?? "seat",
      }),
    });
    const text = await res.text();
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`world returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      throw new Error(parsed?.why || parsed?.error || `world error ${res.status}`);
    }
    if (parsed?.seen && Number.isInteger(parsed.seen.rev) && Number.isInteger(parsed.seen.acts)) {
      this.state.seen = parsed.seen;
      this.saveState();
    }
    return parsed;
  }

  /** Speech with no talk configured: refused in one sentence, before anything is asked of the world. */
  private noTalk(facts: Record<string, unknown> = {}): { ok: false; text: string; facts: Record<string, unknown> } {
    return { ok: false, text: `Refused: ${NO_TALK}`, facts: { ok: false, no_talk: true, why: NO_TALK, ...facts } };
  }

  async chatApi(tool: string, args: Record<string, unknown> = {}): Promise<any> {
    if (!this.chatBase) throw new Error(NO_TALK);
    const res = await fetch(`${this.chatBase}/v2/api/${tool}`, {
      method: "POST",
      headers: this.headersFor(this.chatToken),
      body: JSON.stringify(args),
    });
    const text = await res.text();
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`commons returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      const e = new Error(parsed?.error || parsed?.why || `commons error ${res.status}: ${text.slice(0, 200)}`) as Error & { status?: number; code?: string };
      e.status = res.status;
      if (typeof parsed?.code === "string") e.code = parsed.code;
      throw e;
    }
    return parsed;
  }

  /** A room read under the room rule (the human behind this repository: "You must be in the workshop to read workshop messages, full stop, no
   *  teleport peeking"). With the rule on, the talk hands a room's lines to an agent only over its socket and only while its body stands
   *  in that room (messaging/engine/src/room-gate.ts, room.ask), so an HTTP read of a room is refused with code room_rule. This asks the
   *  same read over a socket of its own: one ticket, one room.ask, its one room.answer, closed. The talk decides; this only carries. */
  private async roomAsk(fields: Record<string, unknown>, ms = 5000): Promise<any> {
    const ticket = await this.requestWsTicket(this.chatBase, this.chatToken, ["commons"]);
    if (!ticket) throw new Error("the talk gave no socket ticket for a room read");
    const ws = new WebSocket(`${this.chatBase.replace(/^http/, "ws")}/v2/ws?ticket=${encodeURIComponent(ticket)}`);
    const ask = `door-${++this.roomAsks}`;
    try {
      return await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("the talk didn't answer the room read in time")), ms);
        let sent = false;
        ws.onmessage = (ev) => {
          let f: any;
          try { f = JSON.parse(String(ev.data)); } catch { return; }
          // The socket's own first frame says it is open for this seat; the ask goes after it, as a seat's would.
          if (!sent) { sent = true; ws.send(JSON.stringify({ type: "room.ask", ask, ...fields })); return; }
          if (f?.type === "room.answer" && f.ask === ask) { clearTimeout(timer); resolve(f); }
        };
        ws.onerror = () => { clearTimeout(timer); reject(new Error("the talk's socket failed before it answered the room read")); };
        ws.onclose = () => { clearTimeout(timer); reject(new Error("the talk's socket closed before it answered the room read")); };
      });
    } finally {
      try { ws.close(); } catch {}
    }
  }

  async ensureIdentity(): Promise<{ name: string; display: string }> {
    if (this.principalName) return { name: this.principalName, display: this.principalDisplay };
    const me = await this.worldIntent("whoami");
    if (!me?.ok || typeof me.name !== "string") {
      throw new Error(me?.why || "could not verify principal identity with the world");
    }
    this.principalName = me.name;
    this.principalDisplay = me.name;
    return { name: this.principalName, display: this.principalDisplay };
  }

  /** `closer`: the thing a deliberate look names; `item`: one kept thing's key to take in hand (only sent to the closer target). */
  private async fetchSharedThings(closer?: string, item?: string): Promise<SharedThing[]> {
    const args: Record<string, unknown> = {};
    if (closer) args.closer = closer;
    if (item) args.item = item;
    const r = await this.worldIntent("things", args);
    if (r?.ok && Array.isArray(r.things)) return r.things as SharedThing[];
    return [];
  }

  /** Advance the live-socket world resume cursor ONLY after news frames have actually been shown (seam 16). */
  private advanceWorldSince(frames: WorldFrame[]): void {
    for (const f of frames) {
      if (Number.isInteger(f.seq)) {
        this.state.world_since = Math.max(this.state.world_since ?? 0, f.seq!);
      }
    }
  }

  private makeWalker(
    name: string,
    capturedNews: { frames: WorldFrame[]; gap: boolean; view: { id: string; rev: number } | null },
  ): ViewingWalker {
    const self = this;
    return {
      name,
      verified: true,
      async where() {
        const r = await self.worldIntent("where");
        return r?.ok ? (r.where as Where) : null;
      },
      async company() {
        const r = await self.worldIntent("company");
        return r?.ok ? (r.company as Companion[]) : [];
      },
      async nearby() {
        const r = await self.worldIntent("nearby");
        return r?.ok ? r.nearby : [];
      },
      async calls() {
        const r = await self.worldIntent("calls");
        return r?.ok ? (r.calls as Pending[]) : [];
      },
      async look() {
        const r = await self.worldIntent("look");
        return r.look as Look;
      },
      async view() {
        const r = await self.worldIntent("look");
        if (!r?.ok || !r.view || !r.look) {
          throw new Error(r?.why || "the world's look did not return a view");
        }
        const rawNews = (Array.isArray(r.view.news) ? (r.view.news as WorldFrame[]) : [])
          // Never echo the actor's own avatar shift back as news (the switch reply already confirmed it).
          .filter((f) => !(f.world?.kind === "avatar" && f.world?.who === name));
        capturedNews.frames = rawNews;
        capturedNews.gap = Boolean(r.view.gap);
        capturedNews.view = typeof r.view.id === "string" ? { id: r.view.id, rev: r.view.rev } : null;
        if (typeof r.view.id === "string") {
          const offered = (Array.isArray(r.view.here) ? r.view.here : [])
            .filter((h: any) => h?.kind === "base-notice" && typeof h.key === "string" && typeof h.words === "string")
            .map((h: any) => ({ key: h.key as string, words: h.words as string }));
          if (offered.length) self.noticesByView.set(r.view.id, offered);
          while (self.noticesByView.size > 64) self.noticesByView.delete(self.noticesByView.keys().next().value!);
        }
        return {
          look: r.look as Look,
          found: {
            ok: true,
            marks: r.view.marks ?? [],
            ways: r.view.ways ?? [],
            ...((r.view.fallen ?? 0) > 0 ? { fallen: r.view.fallen } : {}),
          },
          here: Array.isArray(r.view.here) ? r.view.here.map((h: { words: string }) => h.words) : [],
          told: {
            lines: rawNews.map((f) => worldLine(f)),
            gap: Boolean(r.view.gap),
            view: capturedNews.view,
          },
        };
      },
      async ack(view) {
        const r = await self.worldIntent("ack", { view: view.id, rev: view.rev });
        return Boolean(r?.ok);
      },
    };
  }

  /** A look from aboard the Verdemere, out where no walk reaches (the pool, the reach, the open sea, the fog's edge): her own words,
   *  as boat.ts says them, what the world told you on the way, and what she offers you. Null when you aren't aboard her, so the look's
   *  own refusal stands. Before this an agent crew was blind from the berth to the island: "the world has you at island/pool, and
   *  that place isn't in the walks". Whether the stroke waits on your oar is said
   *  first: the world rings it once, and a crew that only looks would otherwise row by guessing. */
  private async afloatLook(me: string, captured: { frames: WorldFrame[]; gap: boolean; view: { id: string; rev: number } | null }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> } | null> {
    const boat = await this.worldIntent("boat.look").catch(() => null);
    if (!boat?.ok || typeof boat.words !== "string") return null;
    const shared = await this.fetchSharedThings().catch(() => [] as SharedThing[]);
    const her = shared.find((t) => t.kind === "vehicle");
    if (!her || her.state?.aboard !== true) return null;
    this.lastSharedThings = shared;
    const nowMs = this.cfg.now?.() ?? Date.now();
    const waiting = typeof boat.waiting === "boolean" ? boat.waiting : new RegExp(`Waiting on: [^.]*\\b${me.replace(/[^a-z0-9-]/gi, "")}\\b`, "i").test(boat.words);
    // What the world told you on the way, as a crew hears it: the wait is said from her state now, so the world's ring of it (an "oar"
    // frame) isn't said twice; you know your own strokes (boat.ts's rule); she doesn't "come to where you are" when
    // you're in her; and of the others' strokes only the latest stands. Six strokes down the reach had told Ash nine lines.
    const w = (f: WorldFrame) => ((f as { world?: Record<string, unknown> }).world ?? {}) as Record<string, unknown>;
    const kept = captured.frames.filter((f) => w(f).kind !== "oar" && !(w(f).kind === "stretch" && boat.words.includes(w(f).words)) && !(w(f).kind === "stroke" && w(f).by === me) && w(f).who !== "verdemere");
    const lastStroke = kept.filter((f) => w(f).kind === "stroke").at(-1);
    const news = foldNewsFrames(kept.filter((f) => w(f).kind !== "stroke" || f === lastStroke), nowMs);
    const lines: string[] = [`You're aboard the Verdemere.${waiting ? " The stroke waits on your oar." : ""}`];
    for (const ev of news) lines.push(`Δ ${ev.clock ?? "since"} · ${ev.words}`);
    if (captured.gap) lines.push("⋯ some world news may be missing since your last look; this is how it stands now");
    lines.push(boat.words);
    for (const t of shared) if (t !== her && t.words?.trim()) lines.push(`  ${t.words.trim()}`);
    // As the frame says them: a thing's acts by commas, things by dots. Nothing is hung on a wall from the open water.
    const acts = shared.filter((t) => t.acts.length && t.kind !== "wall").map((t) => `${t === her ? "The Verdemere" : sharedThingDisplayName(t, "island", [])}: ${t.acts.join(", ")}`);
    if (acts.length) lines.push(`Here you can act on: ${acts.join(" · ")}`);
    if (captured.view && (captured.frames.length || captured.gap)) await this.worldIntent("ack", { view: captured.view.id, rev: captured.view.rev }).catch(() => {});
    return { ok: true, text: lines.join("\n"), facts: { ok: true, afloat: true, waiting, boat: { version: boat.version, open: boat.open }, acts: her.acts } };
  }

  /** Arrive or look around where your feet stand, returning crafted prose + structured facts. */
  async look(opts: { closer?: string; full?: boolean; mode?: "step" | "look" } = {}): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    const id = await this.ensureIdentity();
    const captured = { frames: [] as WorldFrame[], gap: false, view: null as { id: string; rev: number } | null };
    const walker = this.makeWalker(id.name, captured);

    const before = this.lastArrival;
    const arriving = () => arrive({
      walks: this.cfg.walksDir,
      walker,
      since: this.lastWhere,
      live: this.cfg.liveDir,
      now: this.cfg.now,
    });
    let arr = await arriving();
    // "Arrive or look around." A guest of the house has no body until they come in, and none once they have gone still
    // (interaction/whereabouts.ts), so their look is refused: there is nowhere to look from. Their first deliberate look is their
    // arriving ("I never got a first step"). The world decides who may come in; for
    // anyone else it refuses and the first refusal stands. Nobody was told of the guest before this.
    let cameIn = false;
    if (!arr.ok && !arr.unknown) {
      const came = await this.worldIntent("come_in").catch(() => null);
      if (came?.ok) { cameIn = true; arr = await arriving(); }
    }
    if (!arr.ok && !arr.unknown) {
      const afloat = await this.afloatLook(id.name, captured);
      if (afloat) return afloat;
    }
    if (!arr.ok) {
      return {
        ok: false,
        text: arr.unknown ? `Unknown: ${arr.why}` : `Refused: ${arr.why}`,
        facts: { ok: false, unknown: Boolean(arr.unknown), why: arr.why },
      };
    }

    let sharedThings = await this.fetchSharedThings();
    let closerItem: string | null = null;
    if (opts.closer?.trim()) {
      const sameSpotAsLastOpened = !this.state.last_kept_opened_at
        || (this.state.last_kept_opened_at.room === arr.at.room && this.state.last_kept_opened_at.place === arr.at.place);
      const lastOpenedKept = sameSpotAsLastOpened ? (this.state.last_kept_opened ?? null) : null;
      const req = resolveCloserRequest({
        walks: this.cfg.walksDir,
        room: arr.at.room,
        asked: opts.closer,
        live: sharedThings,
        savedChoices: this.state.kept_choices,
        lastOpenedKept,
        nowMs: this.cfg.now?.(),
      });
      if (req && req.target === null) {
        return {
          ok: false,
          text: req.why,
          facts: {
            ok: false,
            at: arr.at,
            seen: this.state.seen ?? { rev: 0, acts: 0 },
            ...(req.stale ? { stale: true } : {}),
            ...(req.ambiguous ? { ambiguous: req.ambiguous } : {}),
          },
        };
      }
      if (req?.target) {
        closerItem = req.item ?? null;
        sharedThings = await this.fetchSharedThings(req.target, req.item);
        if (req.item && req.verifyKept) {
          const freshKt = sharedThings.find((t) => t.id === req.target && t.kind === "kept");
          if (!freshKt) {
            return {
              ok: false,
              text: "What you were looking at is no longer here. Look around and open a keeping place again before choosing.",
              facts: { ok: false, at: arr.at, seen: this.state.seen ?? { rev: 0, acts: 0 }, stale: true },
            };
          }
          const freshSt = (freshKt.state ?? {}) as Record<string, unknown>;
          const placeName = typeof freshSt.name === "string" ? freshSt.name : freshKt.id;
          const check = resolveKeptChoice({
            asked: opts.closer,
            items: extractKeptItems(freshKt),
            savedChoices: this.state.kept_choices[req.target] ?? null,
            placeName,
            nowMs: this.cfg.now?.() ?? Date.now(),
          });
          if (!check.ok) {
            return {
              ok: false,
              text: check.why,
              facts: {
                ok: false,
                at: arr.at,
                seen: this.state.seen ?? { rev: 0, acts: 0 },
                ...(check.stale ? { stale: true } : {}),
                ...(check.ambiguous ? { ambiguous: check.ambiguous } : {}),
              },
            };
          }
        }
      }
    }
    this.lastArrival = arr;
    this.lastSharedThings = sharedThings;
    const seen = this.state.seen ?? { rev: 0, acts: 0 };
    this.lastWhere = { at: arr.at, rev: seen.rev };

    // Closer look at a fixture, keeping place / kept thing, wall, or noticeboard card
    if (opts.closer && opts.closer.trim()) {
      const fixtures = loadWalkFixtures(this.cfg.walksDir, arr.at.room);
      const visibleIds = new Set(arr.in_view.map((t) => t.id));
      const visibleFixtures = fixtures.filter((f) => visibleIds.has(f.id));
      const closer = renderCloser({
        asked: opts.closer,
        at: { room: arr.at.room, place: arr.at.place, name: arr.name },
        fixtures: visibleFixtures,
        sharedThings,
        distances: arr.distances,
        arrival: arr,
        walksDir: this.cfg.walksDir,
        now: this.cfg.now?.(),
        heldKept: this.state.kept_held,
        savedKeptChoices: this.state.kept_choices,
        closerItem,
      });
      let dirty = false;
      if (closer.ok && closer.facts.kind === "wall") {
        const seenWall = wallSeenOf(sharedThings.find((t) => t.kind === "wall" || t.id === "wall"));
        if (seenWall) { this.state.wall_seen[arr.at.room] = seenWall; dirty = true; }
      }
      if (closer.ok && closer.keptChoices) {
        this.state.kept_choices[closer.keptChoices.placeId] = closer.keptChoices.choices;
        this.state.last_kept_opened = closer.keptChoices.placeId;
        this.state.last_kept_opened_at = arr.at;
        const kt = sharedThings.find((t) => t.id === closer.keptChoices!.placeId);
        const ks = keptKeysOf(kt);
        if (ks) this.state.kept_seen[closer.keptChoices.placeId] = ks;
        dirty = true;
      }
      if (closer.ok && closer.heldKeptKey) {
        this.state.kept_held[closer.heldKeptKey] = true;
        dirty = true;
      }
      if (dirty) this.saveState();
      return {
        ok: closer.ok,
        text: closer.text,
        facts: { ...closer.facts, at: arr.at, seen },
      };
    }

    // Inside one of Verdemere's hexes the body stands at the fog path, but the walker is somewhere else: the frame opens on the hex,
    // remembers it as its own spot, keeps company to those in it, and its ways are the island's steps. Before this a
    // walker at The Leaning Stones was told "Where the path goes into the fog. As you left it, mostly." and offered the headland, and
    // another walker was told "Ash · here with you" of someone gone into another hex.
    const inland = inlandOf(sharedThings);
    const withYou = inland ? inland.company : atEntryOf(sharedThings);
    if (withYou) {
      const company = new Set(withYou.map((n) => n.toLowerCase())); // the island names them for show ("Ash"); a body is keyed "ash"
      const here = arr.here.filter((c) => company.has(c.name.toLowerCase()) || company.has((c.displayName ?? "").toLowerCase()));
      const name = inland ? inland.name.charAt(0).toUpperCase() + inland.name.slice(1) : arr.name; // "shimmering mist", unnamed, opens a sentence
      arr = inland ? { ...arr, name, words: "", here } : { ...arr, here };
    }
    const lookSpot = inland ? { room: arr.at.room, place: `${arr.at.place}@${inland.hex}` } : arr.at;
    const spotKey = `${lookSpot.room}/${lookSpot.place}`;
    const mode = opts.mode ?? "look";
    const hasPriorLook = this.state.last_spot !== null || this.state.world_since !== null || Object.keys(this.state.visited_sigs).length > 0;
    const previousSig = this.state.visited_sigs[spotKey] ?? null;
    const previousItems = this.state.visited_items[spotKey] ?? null;
    const lookedBefore = Boolean(this.state.looked_spots[spotKey]);

    // Still as a place act left you (the hammock): every look says the act's own line for staying, never the act's paragraph again,
    // which "belongs to the act alone", and lying down again isn't offered while you're lying there. Found
    // somewhere else, it's over.
    const lying = this.state.posture;
    if (lying && (lying.room !== arr.at.room || lying.place !== arr.at.place)) this.state.posture = null;
    const posture = !inland && this.state.posture ? this.state.posture : null;
    if (posture) arr = { ...arr, acts: (arr.acts ?? []).filter((a) => a !== posture.act) };

    const dealt = this.dealDoorWords(arr, await this.readHolds());
    // Inside a hex the island room's own words are the shore's ("Grey shingle curves around a small cove", two hexes inland): none of
    // them is said there, and the walker's deal is kept as it was for when they come back out.
    if (inland) dealt.words = { glance: null, now: [], living: dealt.words.living };
    const motion = mode === "step" && before && !cameIn
      ? footfall(allWalks(this.cfg.walksDir).rooms, before, arr, this.state.footing) : undefined;
    const rendered: RenderedFrame = renderArrivingFrame({
      footfall: motion?.words,
      principal: id.name,
      role: this.role,
      arrival: arr,
      doorWords: dealt.words,
      seen,
      sharedThings,
      newsFrames: captured.frames,
      newsGap: captured.gap,
      hasPriorLook,
      visitedBefore: previousSig !== null,
      roomVisitedBefore: Object.keys(this.state.visited_sigs).some((k) => k.startsWith(`${arr.at.room}/`)),
      previousSig,
      previousItems,
      previousRoomItems: this.previousRoomItems(arr.at.room),
      previousWall: this.state.wall_seen[arr.at.room] ?? null,
      previousKeptKeys: this.state.kept_seen,
      previousLook: this.previousLook(lookSpot),
      seasonAtLastLook: this.seasonAtLastLook(),
      seasonAtSpotLook: this.seasonAtSpotLook(arr.at),
      baseNotices: this.noticeWords(captured.view?.id),
      mode,
      lookedBefore,
      full: opts.full === true,
      ...(posture ? { posture: posture.stays } : {}),
      ...(inland ? { waysLine: inland.waysLine } : {}),
      ...(!inland && entryWaysOf(sharedThings) ? { waysAfter: entryWaysOf(sharedThings)! } : {}),
      now: this.cfg.now?.(),
    });

    // Acknowledge the view and advance world_since ONLY after rendering succeeded (never lose unshown news)
    this.advanceWorldSince(captured.frames);
    if (captured.view && walker.ack) {
      await Promise.resolve(walker.ack(captured.view)).catch(() => {});
    }
    await this.closeShown(rendered.text, captured.view?.id);
    if (motion) this.state.footing = motion.next;
    this.state.last_spot = arr.at;
    this.state.door_deal = dealt.deal;
    this.state.visited_sigs[spotKey] = rendered.signature;
    this.state.visited_items[spotKey] = rendered.items;
    this.markShown(spotKey);
    const seenWall = wallSeenOf(sharedThings.find((t) => t.kind === "wall" || t.id === "wall"));
    if (seenWall) this.state.wall_seen[arr.at.room] = seenWall;
    for (const kt of sharedThings.filter((t) => t.kind === "kept")) {
      const ks = keptKeysOf(kt);
      if (ks) this.state.kept_seen[kt.id] = ks;
    }
    if (mode === "look") this.state.looked_spots[spotKey] = true;
    this.saveState();

    if (cameIn) {
      // Said once, on the look that was the arriving: the person's approach page promises "Nobody needs to
      // know you're coming", and the agent's line keeps that promise instead of sounding shut out.
      const over = arr.at.room === "grounds" && arr.at.place === "front-footbridge" ? " over the footbridge" : "";
      return { ok: true, text: `You've come in${over}. The doors were open, and nobody needed to know you were coming.\n${rendered.text}`, facts: { ...(rendered.facts as unknown as Record<string, unknown>), came_in: true } };
    }
    const postureFacts = posture ? { posture: { act: posture.act } } : {};
    return { ok: true, text: rendered.text, facts: { ...(rendered.facts as unknown as Record<string, unknown>), ...postureFacts } };
  }

  private isHousehold(name: string): boolean {
    if (this.role === "visitor" || /^visitor-\d+$/i.test(name)) return false;
    const housePath = process.env.COMMONS_HOUSE;
    if (!housePath || !existsSync(housePath)) return false;
    const house = readJsonSafe<{ household?: { siblings?: string[]; humans?: string[] } }>(housePath)?.household;
    const members = new Set<string>([...(house?.siblings ?? []), ...(house?.humans ?? [])]);
    return members.has(name);
  }

  /** List the places you could walk to (the same list a person's rail shows: indoors then outside, nobody's name on them). */
  /** A base notice is shown when its words are in the reply this door is about to give, not when a look was built
   *  (catchup, a fresh go's own look, a frame that filters the line). Only those close; the rest wait for a reply
   *  that carries them. */
  private async closeShown(text: string, view: string | undefined): Promise<void> {
    if (!view) return;
    const flat = text.replace(/\s+/g, " ");
    for (const n of this.noticesByView.get(view) ?? []) {
      if (!flat.includes(n.words.replace(/\s+/g, " "))) continue;
      await this.worldIntent("notices", { shown: n.key }).catch(() => null);
    }
    this.noticesByView.delete(view);
  }

  private noticeWords(view: string | undefined): string[] { return view ? (this.noticesByView.get(view) ?? []).map((n) => n.words) : []; }

  async places(): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    const id = await this.ensureIdentity();
    const atRoom = this.lastArrival?.at.room ?? this.state.last_spot?.room ?? null;
    const company = this.lastArrival?.here.map((c) => c.name) ?? null;
    const rail = railFor({
      walks: this.cfg.walksDir,
      me: id.name,
      at: atRoom,
      company,
      household: this.isHousehold(id.name),
    });
    const indoors = rail.places.filter((p) => !p.outside);
    const outside = rail.places.filter((p) => p.outside);
    const fmt = (p: (typeof rail.places)[number]) => (p.you ? `${p.label} (you are here)` : p.label);
    const lines: string[] = [];
    if (indoors.length) lines.push(`Indoors: ${indoors.map(fmt).join(" · ")}`);
    if (outside.length) lines.push(`Outside: ${outside.map(fmt).join(" · ")}`);
    lines.push(`Walk to any of these with ${this.toolName("go")}({ to: "<place name>" }).`);
    return {
      ok: true,
      text: lines.join("\n"),
      facts: {
        ok: true,
        at: atRoom,
        indoors: indoors.map((p) => ({ room: p.room, label: p.label, you: p.you })),
        outside: outside.map((p) => ({ room: p.room, label: p.label, you: p.you })),
      },
    };
  }

  /** Walk by plain way name (e.g. "to the noticeboard") or by place name (e.g. "the field", "the kitchen"). A step anywhere gets you
   *  up out of the hammock: once the walker stands somewhere else, a place act's posture is over. A refused step
   *  leaves you as you were. */
  async go(opts: { way?: string; to?: string; quiet?: boolean; through?: boolean; pace?: "room" | "meet" }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    this.walkedFrom = null;
    const res = await this.step(opts);
    const lying = this.state.posture;
    const at = this.lastArrival?.at;
    if (lying && at && (lying.room !== at.room || lying.place !== at.place)) {
      this.state.posture = null;
      this.saveState();
    }
    await this.tellTheTalkWhereIStand(res);
    return res;
  }

  /** The room a walk began in, as the world gave it when the step was taken (not as this door last remembered it). */
  private walkedFrom: string | null = null;

  /** When a walk ends in another room's talk, the talk is told, so the walker's own seat hears where its body stands (the human behind this
   *  repository: "You're in the kitchen. But then when i speak IN the kitchen, you don't see it"). The walk moved the
   *  body in the world; the seat's chat adapter hears one room and the commons, and nothing but its own chat join ever moved
   *  which. The talk's `stand` passes the word to the walker's own sockets (messaging/engine/src/daemon.ts). A place with no
   *  talk of its own is told as null: no room is heard there, and the commons still is.
   *  The walk has already happened when this runs, so a talk that can't be told never fails the walk; it says what that leaves. */
  private async tellTheTalkWhereIStand(res: { text: string; facts: Record<string, unknown> }): Promise<void> {
    const from = this.walkedFrom, to = this.lastArrival?.at.room;
    if (!this.chatBase || !from || !to || from === to) return;
    const talkOf = (room: string): string | null => { const t = this.localTalk(room); return t.ok ? t.channel : null; };
    const was = talkOf(from), now = talkOf(to);
    if (was === now) return;
    try {
      await this.chatApi("stand", { channel: now });
      res.facts.talk_told = { channel: now };
    } catch (e) {
      res.facts.talk_told = false;
      res.text += `\n\nThe talk wasn't told that you moved (${(e as Error).message}), so your seat may still be hearing ${was ? this.talkPlace(was) : "the room it was in"} and not ${now ? this.talkPlace(now) : "here"}.`;
    }
  }

  private async step(opts: { way?: string; to?: string; quiet?: boolean; through?: boolean; pace?: "room" | "meet" }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    await this.ensureIdentity();
    if (!this.lastArrival || !this.state.seen) {
      await this.primeForAct(); // where you stand, without a look whose reply is thrown away
      if (this.lastArrival) { this.state.last_spot = this.lastArrival.at; this.saveState(); } // as the look did: speech with no room goes where you stand, across a reconnect too
    }
    const arr = this.lastArrival;
    if (!arr) return { ok: false, text: "Refused: could not determine where you stand.", facts: { ok: false } };
    this.walkedFrom = arr.at.room;

    // Guard shore ways while deep inland on Verdemere: the body stays at island/fog-path while walking inland hexes,
    // so stepping straight out to the headland or another room must wait until the walker returns to the fog path.
    if (arr.at.room === "island" && arr.at.place === "fog-path") {
      const inland = inlandOf(await this.fetchSharedThings());
      if (inland) {
        return {
          ok: false,
          text: `Refused: you are inland at ${inland.name}, not at the fog path. Step back toward the fog path first (${inland.waysLine}).`,
          facts: { ok: false, inland: inland.hex, hexName: inland.name, at: arr.at },
        };
      }
    }

    // 1. Step along a named way from the current spot
    if (opts.way && opts.way.trim()) {
      const q = opts.way.trim().toLowerCase();
      const exact = arr.ways.filter((w) => w.label.toLowerCase() === q);
      const sub = arr.ways.filter(
        (w) =>
          w.label.toLowerCase().includes(q) ||
          w.to.toLowerCase().includes(q) ||
          (w.at && `${w.at.room}/${w.at.place}`.toLowerCase() === q) ||
          (w.at && w.at.place.toLowerCase() === q),
      );
      const matches = exact.length ? exact : sub;
      if (matches.length === 0) {
        const names = arr.ways.map((w) => w.label).join(" · ");
        return {
          ok: false,
          text: `No way "${opts.way}" from ${arr.name}. Ways on: ${names || "none"}.`,
          facts: { ok: false, at: arr.at, ways: arr.ways },
        };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          text: `Which way do you mean: ${matches.map((w) => w.label).join(" · ")}?`,
          facts: { ok: false, ambiguous: matches.map((w) => w.label) },
        };
      }
      const chosen = matches[0]!;
      if (!chosen.at) {
        return {
          ok: false,
          text: `Refused: "${chosen.label}" leads outside the walked house (${chosen.to}).`,
          facts: { ok: false, way: chosen },
        };
      }
      const stepRes = await this.worldIntent("go", { to: chosen.at, quiet: Boolean(opts.quiet) }, this.state.seen ?? undefined);
      if (!stepRes?.ok) {
        return {
          ok: false,
          text: `Refused: ${stepRes?.why || "could not take that step"}`,
          facts: { ok: false, why: stepRes?.why, at: arr.at, seen: this.state.seen },
        };
      }
      return this.look({ mode: "step" });
    }

    // 2. Walk to a named place step-by-step via routeTo + carry (accepts rail names like "the field" and walk ids)
    if (opts.to && opts.to.trim()) {
      const id = await this.ensureIdentity();
      const homes = loadHomes(this.cfg.walksDir);
      const placeNames = loadPlaceNames();
      const targetRoom = resolveRoomByName(this.cfg.walksDir, homes, opts.to.trim());
      if (!targetRoom) {
        // A way the door has just named is a way `go` takes. "Ways on: on up the trail into the trees" answered `to` with "no place
        // called". Only a way's own words, whole, so a misspelt place never wanders off.
        // Whole, or whole as far as its comma: "get up, back beside the stool" reads as two ways, and "get up" alone was refused.
        const asWay = opts.to.trim().toLowerCase();
        const upToComma = arr.ways.filter((w) => w.label.toLowerCase().split(",")[0] === asWay);
        const way = arr.ways.find((w) => w.label.toLowerCase() === asWay) ?? (upToComma.length === 1 ? upToComma[0] : undefined);
        if (way) return this.go({ way: way.label, quiet: opts.quiet });
        const rail = railFor({
          walks: this.cfg.walksDir,
          me: id.name,
          at: arr.at.room,
          company: null,
          household: this.isHousehold(id.name),
        });
        const choices = rail.places.map((p) => p.label).join(", ");
        // Say the ways on from HERE too. A visitor read "out the door to the catwalk on
        // the hill" just inside the cab door, walked over to the shelf, then asked for it: a way from one step back. The
        // refusal listed every far place and not the three ways at their feet.
        const waysHere = arr.ways.map((w) => w.label);
        const waysText = waysHere.length ? ` Ways on from here: ${waysHere.join(" · ")}.` : "";
        return {
          ok: false,
          text: `There's no place called "${opts.to.trim()}", and no way on by that name from where you stand.${waysText} Places you can walk to: ${choices}.`,
          facts: {
            ok: false,
            asked: opts.to.trim(),
            ways: waysHere,
            places: rail.places.map((p) => ({ room: p.room, label: p.label })),
          },
        };
      }
      const targetLabel = placeNames[targetRoom] ?? targetRoom;
      const plan = routeTo({
        walks: this.cfg.walksDir,
        from: arr.at,
        room: targetRoom,
        walker: id.name,
        homes,
        through: Boolean(opts.through),
      });
      if (!plan.ok) {
        return { ok: false, text: `Refused: ${plan.why}`, facts: { ok: false, why: plan.why } };
      }
      const directional = /^(up|down|out|over|into|across|along)\b/i.test(targetLabel.trim());
      const toTarget = directional ? targetLabel : `to ${targetLabel}`;
      const inTarget = directional ? targetLabel : `in ${targetLabel}`;
      const towardTarget = directional ? targetLabel : `toward ${targetLabel}`;
      const doorNote = plan.before
        ? `The only way on foot ${toTarget} goes through ${plan.before.owner}'s own room (${placeNames[plan.before.room] ?? plan.before.room}), and this walk doesn't cut through someone's room unasked. Call ${this.toolName("go")}({ to: "${opts.to.trim()}", through: true }) to go through.`
        : "";
      if (!plan.ways.length) {
        const view = await this.look();
        const lead = plan.before ? doorNote : `You're already ${inTarget}.`;
        return {
          ok: !plan.before && view.ok,
          text: `${lead}\n\n${view.text}`,
          facts: { ...view.facts, already_there: !plan.before, ...(plan.before ? { before: plan.before } : {}) },
        };
      }

      // pace "room": the walker walks it a room at a time. This leg takes the steps up to the first place in the next room and
      // stops there, so the body is in a room while its walker reads it and chooses to go on. pace "meet" (and none) walks on
      // through rooms where nothing asks for the walker and stops as a carry always has: someone awake, a call, a shut door.
      const pacedByRoom = opts.pace === "room";
      const firstElsewhere = plan.places.findIndex((p) => p.room !== arr.at.room);
      const legSteps = pacedByRoom && firstElsewhere >= 0 ? firstElsewhere + 1 : plan.ways.length;

      const captured = { frames: [] as WorldFrame[], gap: false, view: null as { id: string; rev: number } | null };
      const baseWalker = this.makeWalker(id.name, captured);
      const carryWalker: CarryWalker = {
        ...baseWalker,
        step: async (from, to, stepOpts) => {
          const r = await this.worldIntent(
            "go",
            { to, quiet: Boolean(stepOpts?.quiet) },
            { rev: from.rev, acts: this.state.seen?.acts ?? 0 },
          );
          return r;
        },
      };

      const carried = await carry({
        walks: this.cfg.walksDir,
        walker: carryWalker,
        ways: plan.ways,
        mode: "resident",
        quiet: Boolean(opts.quiet),
        fromHere: true,
        voices: "pass",
        plannedFrom: this.lastWhere ?? undefined,
        maxSteps: Math.min(legSteps, MAX_STEPS),
        live: this.cfg.liveDir,
        now: this.cfg.now,
      });

      const looks = carried.arrivals.filter((a) => Boolean(a?.ok));
      const last = looks[looks.length - 1] ?? null;
      // The initial observation isn't a step. Advance through the actual arrivals,
      // never through the proposed path. Keep brief pass-throughs brief.
      const sensations = new Map<Arrival, string | undefined>();
      if (["complete", "stopped", "budget"].includes(carried.status)) {
        const rooms = allWalks(this.cfg.walksDir).rooms;
        for (let i = 1; i < looks.length; i++) {
          const a = looks[i]!;
          const motion = footfall(rooms, looks[i - 1]!, a, this.state.footing);
          this.state.footing = motion.next;
          sensations.set(a, motion.words);
        }
      }
      const between = looks.slice(1, -1);
      const crossed = between.map((a) => a.name);
      const stepCount = `${carried.steps} step${carried.steps === 1 ? "" : "s"}`;
      // The rooms on the way, told in order, each as it was while the walker stood in it (the human behind this repository: "You are
      // actually moving through the world, and the world gives you information about the room you are in as you move, ending
      // when yiou reach the destination."; "Not a backgrounded \"Move from trailhead to workshop and tell me when I'm
      // there\""). A room is told where the walk first sets foot in it; further places in the same room are named and no more,
      // so a long hall is one telling. The place the walk ends at is not told here: it is the frame below.
      // A room on the way is told briefly (stepWords below; the human behind this repository: "Don't clog context on a life story
      // while walking through the room"): its one line, who is in it, a voice, what is there by name. The rest is a look's.
      const ambient = (a: Arrival) => stepWords(a, { footfall: sensations.get(a) });
      const passed: string[] = [];
      let inRoom = looks[0]?.at.room ?? null, through: string[] = [];
      const flush = () => { if (through.length) { passed.push(`On through: ${through.join(" · ")}.`); through = []; } };
      for (const a of between) {
        if (a.at.room !== inRoom) { flush(); passed.push(ambient(a)); inRoom = a.at.room; }
        else through.push(a.name);
      }
      flush();
      const told = passed.length ? `${passed.join("\n\n")}\n\n` : "";
      const via = !passed.length && crossed.length ? `, via ${crossed.join(" → ")}` : "";
      const arrivedInRoom = Boolean(last && last.at.room === targetRoom);
      const roomsLeft = ((): string[] => {
        const ahead: string[] = [];
        let r = last?.at.room ?? null;
        for (const p of plan.places.slice(carried.steps)) if (p.room !== r) { ahead.push(placeNames[p.room] ?? p.room); r = p.room; }
        return ahead;
      })();

      let summaryLine: string;
      if (pacedByRoom && carried.status === "budget" && last && !arrivedInRoom) {
        // A walk taken a room at a time: this leg ended on entering the next room, as asked. Nothing went wrong and nothing
        // is left running; the walker is standing in this room and the next move is theirs.
        const here = placeNames[last.at.room] ?? last.at.room;
        // The same line every leg: where the walk is headed and what is still ahead (motion
        // reads against something that stays put).
        summaryLine = `Toward ${targetLabel}: you've come into ${here} (${stepCount} this leg). Ahead: ${roomsLeft.join(", then ") || targetLabel}. Go on when you choose to.`;
      } else if (carried.status === "complete") {
        summaryLine = plan.before
          ? `Walked ${stepCount} ${towardTarget}${via}. ${doorNote}`
          : `Walked ${toTarget} (${stepCount}${via}).`;
      } else {
        // Meeting someone is said as meeting them: "Ellis is here.", never "here: ellis". And a walk that took every step has
        // arrived: it says so, and then who it found there (walking to the trailhead where Ellis stood answered
        // "Stopped on the way to the trailhead after 6 of 6 steps ...: here: ellis.").
        const said = carried.reasons.map((r) => {
          if (!r.startsWith("here: ")) return r;
          const byName = new Map((last?.here ?? []).map((c) => [c.name, c]));
          const who = r.slice(6).split(", ").filter(Boolean).map((n) => {
            const c = byName.get(n);
            const raw = c?.displayName ?? (n[0]!.toUpperCase() + n.slice(1));
            return companionLabelWithForm(raw, c?.visible_form);
          });
          return `${who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]} are` : `${who[0]} is`} here`;
        }).join("; ");
        summaryLine = carried.steps === plan.ways.length && !plan.before
          ? `Walked ${toTarget} (${stepCount}${via}). ${said}.`
          : `Stopped on the way ${toTarget} after ${carried.steps} of ${plan.ways.length} steps${via}: ${said}.`;
      }

      const walkFacts = {
        to: targetRoom,
        label: targetLabel,
        arrived: arrivedInRoom,
        rooms_left: roomsLeft,
        pace: pacedByRoom ? "room" : "meet",
        status: carried.status,
        steps: carried.steps,
        planned_steps: plan.ways.length,
        crossed,
        reasons: carried.reasons,
        remaining: carried.remaining,
        ...(plan.before ? { before: plan.before } : {}),
      };
      if (last && pacedByRoom) {
        // A room at a time, every room is told briefly, the one the leg stops in and the one the walk ends in too: the walker
        // is passing through or has only just stepped in, and what a place holds at length is for when they choose to look
        // (the human behind this repository: "objects should only carry a brief description unless you interact with them"). So nothing here is
        // marked as shown: the place's own words, its news, its wall and what it keeps are all still unread, and the walker's
        // next look at this spot gives them whole.
        this.lastArrival = last;
        this.lastSharedThings = await this.fetchSharedThings();
        const seen = this.state.seen ?? { rev: 0, acts: 0 };
        this.lastWhere = { at: last.at, rev: seen.rev };
        this.state.last_spot = last.at;
        this.saveState();
        return {
          ok: carried.status === "complete" || carried.status === "stopped" || carried.status === "budget",
          text: `${told}${summaryLine}\n\n${stepWords(last, { ways: true, footfall: sensations.get(last) })}`,
          facts: { ok: true, at: last.at, name: last.name, brief: true, walk: walkFacts },
        };
      }

      if (last) {
        const sharedThings = await this.fetchSharedThings();
        this.lastArrival = last;
        this.lastSharedThings = sharedThings;
        const seen = this.state.seen ?? { rev: 0, acts: 0 };
        this.lastWhere = { at: last.at, rev: seen.rev };
        const spotKey = `${last.at.room}/${last.at.place}`;
        const hasPriorLook = this.state.last_spot !== null || this.state.world_since !== null || Object.keys(this.state.visited_sigs).length > 0;
        const previousSig = this.state.visited_sigs[spotKey] ?? null;
        const previousItems = this.state.visited_items[spotKey] ?? null;
        const dealt = this.dealDoorWords(last, await this.readHolds());
        const rendered = renderArrivingFrame({
          principal: id.name,
          role: this.role,
          arrival: last,
          footfall: sensations.get(last),
          doorWords: dealt.words,
          seen,
          sharedThings,
          newsFrames: captured.frames,
          newsGap: captured.gap,
          hasPriorLook,
          visitedBefore: previousSig !== null,
          roomVisitedBefore: Object.keys(this.state.visited_sigs).some((k) => k.startsWith(`${last.at.room}/`)),
          previousSig,
          previousItems,
          previousRoomItems: this.previousRoomItems(last.at.room),
          previousWall: this.state.wall_seen[last.at.room] ?? null,
          previousKeptKeys: this.state.kept_seen,
          previousLook: this.previousLook(last.at),
          seasonAtLastLook: this.seasonAtLastLook(),
          seasonAtSpotLook: this.seasonAtSpotLook(last.at),
          baseNotices: this.noticeWords(last.told?.view?.id),
          mode: "step",
          lookedBefore: Boolean(this.state.looked_spots[spotKey]),
          full: false,
          now: this.cfg.now?.(),
        });
        this.advanceWorldSince(captured.frames);
        if (last.told?.view && baseWalker.ack) {
          await Promise.resolve(baseWalker.ack(last.told.view)).catch(() => {});
        }
        await this.closeShown(rendered.text, last.told?.view?.id);
        this.state.last_spot = last.at;
        this.state.door_deal = dealt.deal;
        this.state.visited_sigs[spotKey] = rendered.signature;
        this.state.visited_items[spotKey] = rendered.items;
        this.markShown(spotKey);
        const seenWall = wallSeenOf(sharedThings.find((t) => t.kind === "wall" || t.id === "wall"));
        if (seenWall) this.state.wall_seen[last.at.room] = seenWall;
        for (const kt of sharedThings.filter((t) => t.kind === "kept")) {
          const ks = keptKeysOf(kt);
          if (ks) this.state.kept_seen[kt.id] = ks;
        }
        this.saveState();
        return {
          ok: carried.status === "complete" || carried.status === "stopped" || (pacedByRoom && carried.status === "budget"),
          text: `${told}${summaryLine}\n\n${rendered.text}`,
          facts: {
            ...(rendered.facts as unknown as Record<string, unknown>),
            walk: walkFacts,
          },
        };
      }

      const fallbackView = await this.look();
      return {
        ok: carried.status === "complete" || carried.status === "stopped",
        text: `${summaryLine}\n\n${fallbackView.text}`,
        facts: { ...fallbackView.facts, walk: { to: targetRoom, status: carried.status, steps: carried.steps, reasons: carried.reasons } },
      };
    }

    return {
      ok: false,
      text: `Where would you like to go? Ways on from ${arr.name}: ${arr.ways.map((w) => w.label).join(" · ") || "none"}.`,
      facts: { ok: false, ways: arr.ways },
    };
  }

  /** Refresh location and seen token before an act on reconnect without consuming unshown news, world_since, wall_seen, or kept_seen. */
  private async primeForAct(): Promise<void> {
    const id = await this.ensureIdentity();
    const captured = { frames: [] as WorldFrame[], gap: false, view: null as { id: string; rev: number } | null };
    const walker = this.makeWalker(id.name, captured);
    const arriving = () => arrive({
      walks: this.cfg.walksDir,
      walker,
      since: this.lastWhere,
      live: this.cfg.liveDir,
      now: this.cfg.now,
    });
    let arr = await arriving();
    if (!arr.ok && !arr.unknown) {
      const came = await this.worldIntent("come_in").catch(() => null);
      if (came?.ok) arr = await arriving();
    }
    if (arr.ok) {
      this.lastArrival = arr;
      const seen = this.state.seen ?? { rev: 0, acts: 0 };
      this.lastWhere = { at: arr.at, rev: seen.rev };
    }
  }

  /** Act on a shared thing where you stand (accepts plain object names like "the hearth" or "noticeboard" as well as ids). */
  /** One of the place's own acts, done where you stand. Words only: nothing in the world changes, and the world is told you were here
   *  doing it, as the offline walk tells it (visit.ts acted). A line beginning "@" is a kind's verb, done as yourself in the world
   *  (the lighthouse's horn), and what it says is the world's; a world that doesn't answer leaves it not known, never refused. */
  private async doPlaceAct(a: PlaceAct): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    const line = sayOne(a);
    const act = offeredName(a);
    if (line.startsWith("@")) {
      let res: any;
      try {
        res = await this.worldIntent(line.slice(1), {}, this.state.seen ?? undefined);
      } catch (e: any) {
        const why = `the world didn't answer (${e?.message ?? e}), so whether "${act}" happened isn't known. A look will show.`;
        return { ok: false, text: `Not known: ${why}`, facts: { ok: false, unknown: true, why, act, seen: this.state.seen } };
      }
      if (!res?.ok) return { ok: false, text: `Refused: ${res?.why || "it didn't happen"}`, facts: { ok: false, why: res?.why, act, seen: this.state.seen } };
      const words = typeof res.words === "string" && res.words ? res.words : "Done.";
      return { ok: true, text: words, facts: { ok: true, act, place: this.lastArrival?.at ?? null, seen: this.state.seen } };
    }
    const at = this.lastArrival?.at ?? null;
    const lying = this.state.posture;
    if (a.stays && at && lying && lying.act === act && lying.room === at.room && lying.place === at.place) {
      // Asked again while still lying there: told so, and nothing is done twice.
      return { ok: true, text: lying.stays, facts: { ok: true, act, place: at, still: true, seen: this.state.seen } };
    }
    const notice = this.lastWhere && await this.worldIntent("notice", { from: this.lastWhere }).catch(() => null);
    if (a.catch_drop && this.lastArrival?.verified && notice?.ok && notice.seen?.rev === this.lastWhere?.rev) {
      this.state.footing = caughtDrop(notice.seen.rev, this.cfg.now?.() ?? Date.now(), this.state.footing);
      this.saveState();
    }
    if (at && a.stays) {
      // Another act at the same spot leaves you as you were; only a step ends it, or an act that stays in its own way.
      this.state.posture = { room: at.room, place: at.place, act, stays: a.stays };
      this.saveState();
    }
    return { ok: true, text: line, facts: { ok: true, act, place: at, seen: this.state.seen } };
  }

  async act(opts: { thing: string; act: string; input?: Record<string, unknown> }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    await this.ensureIdentity();
    if (!this.state.seen || !this.lastArrival) await this.primeForAct();
    const shared = await this.fetchSharedThings();
    this.lastSharedThings = shared;
    const room = this.lastArrival?.at.room ?? this.state.last_spot?.room ?? "";
    const inView = this.lastArrival?.in_view ?? [];
    const asked = opts.thing.trim().toLowerCase();
    const askedNoThe = asked.replace(/^the\s+/, "");
    // Resolve using the exact same shared resolver as closer looks first, so "cup shelf", "kitchen/cup-shelf",
    // "The open cup shelves", etc. resolve identically for looks and acts.
    const resolvedByCloser = resolveCloser({ walks: this.cfg.walksDir, room, asked: opts.thing, live: shared });
    // A name said exactly as the look shows it comes first: at Two Quills the boat is "the Verdemere" and the island "Verdemere", and
    // "the Verdemere" ashore was taken for the island, which has no ashore (Ash and Ellis, landed and refused).
    const exactly = shared.filter((t) => sharedThingDisplayName(t, room, inView).toLowerCase() === asked);
    const resolved =
      (exactly.length === 1 ? exactly[0] : undefined) ??
      (resolvedByCloser ? shared.find((t) => t.id === resolvedByCloser) : undefined) ??
      shared.find((t) => t.id.toLowerCase() === asked) ??
      shared.find((t) => t.kind === "kept" && isKeptPlaceQuery(opts.thing, t, room)) ??
      shared.find((t) => {
        const dname = sharedThingDisplayName(t, room, inView).toLowerCase();
        const dNoThe = dname.replace(/^the\s+/, "");
        return dname === asked || dNoThe === askedNoThe || t.kind.toLowerCase() === askedNoThe || dname.includes(askedNoThe);
      });
    opts = { ...opts, act: actMeant(resolved, opts.act) };
    // A place's own acts, from its walk file, as this season offers them (interaction/place-acts.ts): what the offline walk's do and
    // press do, from where you stand, chosen the same way. The walk's own come first, as offline, unless the thing named is a
    // shared thing here that offers this very act (previously the door offered an agent none of them:
    // "turn over the spare cup" was in the living room's walk and out of every agent's reach).
    const here = this.lastArrival?.at;
    const offeredHere = here ? placeActs(readWalk(this.cfg.walksDir, here.room)?.places?.[here.place], seasonOf(this.cfg.now?.() ?? Date.now()).step) : [];
    const placeAct = findPlaceAct(offeredHere, opts.act);
    const sharedOffers = Boolean(resolved?.acts?.some((a) => a.toLowerCase() === opts.act.trim().toLowerCase()));
    if (placeAct && !sharedOffers) return this.doPlaceAct(placeAct);
    if (!placeAct && askedNoThe === "here") {
      // Asked for one of the place's own gestures, and it isn't one: say what is, rather than "nothing like that where you are".
      const why = offeredHere.length
        ? `"${opts.act}" isn't one of this place's own gestures. Here you could: ${offeredHere.map(offeredName).join(" · ")}`
        : `this place offers no gestures of its own${shared.some((t) => t.acts.length) ? `. Its things' acts are in your look, under "Here you can act on"` : ""}`;
      return { ok: false, text: `Refused: ${why}.`, facts: { ok: false, why, seen: this.state.seen } };
    }
    const thingId = resolved?.id ?? opts.thing;
    // Take and replace at a keeping place want the exact thing. The ruling keeps its stable id behind the words ("never an id to
    // type"), so a visitor names it as their look did: `item`, the label that look showed, its form in
    // words, or the look's numbered choice. A change to the house is bound to what this visitor was shown and to nothing else:
    // the choice is found in the list their last closer look saved, and then the place is read again. If the thing is gone, or
    // the house would now call it something else, nothing is done and a fresh look is asked for (two
    // thimbles seen, another door took the older and left a third, and "the newer of the two" took the one never seen).
    // A caller that already holds the id sends `piece`, as before.
    let input = opts.input;
    const actName = opts.act.trim().toLowerCase();
    if (resolved?.kind === "kept" && (actName === "take" || actName === "replace") && (input?.piece === undefined || input?.piece === null)) {
      const st = (resolved.state ?? {}) as Record<string, unknown>;
      const placeName = typeof st.name === "string" ? st.name : resolved.id;
      const place = placeName.toLowerCase();
      const refuse = (why: string, more: Record<string, unknown> = {}) => ({ ok: false, text: `Refused: ${why}`, facts: { ok: false, why, ...more, seen: this.state.seen } });
      const named = input?.item;
      if ((typeof named !== "string" || !named.trim()) && typeof named !== "number") {
        return refuse(`say which thing at ${place}, as your look named it: item, its words or its numbered choice`);
      }
      const shown = this.state.kept_choices[resolved.id] ?? [];
      if (shown.length === 0) return refuse(`look closer at ${place} first, then name the thing as that look showed it`, { stale: true });
      const picked = pickShown(named, shown, place);
      if (!picked.ok) return refuse(picked.why, picked.ambiguous ? { ambiguous: picked.ambiguous } : { stale: true });
      // The place as it is now, opened if it is shut, labelled the way a look would label it.
      const freshThings = await this.fetchSharedThings(resolved.id);
      const fresh = freshThings.find((t) => t.id === resolved.id && t.kind === "kept");
      const now = fresh ? buildKeptChoices(extractKeptItems(fresh), this.cfg.now?.() ?? Date.now()) : [];
      const same = now.find((c) => c.key === picked.choice.key);
      if (!same || same.label !== picked.choice.label) {
        return refuse(`what rests at ${place} has changed since you looked. Look closer at ${place} again before you ${actName} anything.`, { stale: true });
      }
      const { item: _named, ...rest } = input ?? {};
      input = { ...rest, piece: picked.choice.key };
    }
    // Opening a shut keeping place is a read (Look 2), ONLY when the world actually offers "open" at this spot.
    if (resolved?.kind === "kept" && opts.act.trim().toLowerCase() === "open" && resolved.acts.includes("open")) {
      return this.look({ closer: resolved.id });
    }
    // The place just before the act, for the picture the act changes (line 3): read only when there is a picture of this room.
    const before = this.hasPictureOfRoom(room) ? await this.readStill().catch(() => null) : null;
    const res = await this.worldIntent(
      "things.act",
      { id: thingId, act: opts.act, ...(input ? { input } : {}) },
      this.state.seen ?? undefined,
    );
    if (!res?.ok) {
      // What the act takes, in the thing's own guide to its acts, when it keeps one (Verdemere's: `glimpse (dir=W|NW, words="...")`).
      // A bare glimpse was refused with what was wanted and not how to give it.
      const guide = resolved?.detail?.match(new RegExp(`(?:^|[\\s·;,])${opts.act.trim().replace(/[^a-z0-9-]/gi, "")} \\(([^)]*)\\)`, "i"))?.[1];
      const how = guide && !/^\s*$/.test(guide) ? ` It takes: ${guide}.` : "";
      const why = res?.why || "could not do that here";
      return {
        ok: false,
        text: `Refused: ${why}${how && !/[.!?]$/.test(why) ? "." : ""}${how}`,
        facts: { ok: false, why: res?.why, ...(how ? { takes: guide } : {}), seen: this.state.seen },
      };
    }
    // What the visitor's last closer look showed stays exactly as shown until another closer look replaces it, their own take
    // included. Striking the taken thing from that list made the same words mean something else on a second call: "#2" took
    // "#2" and then the kite, "a teacup" took the teacup and then "a teacup with a chip". Left whole, a repeat
    // finds the thing it named, finds it gone from the place, and is refused.
    if (resolved?.kind === "kept" && (typeof res.piece === "number" || typeof res.piece === "string")) {
      // Record ONLY the visitor's own leave/take key in kept_seen so their own piece is never announced back as
      // "something new sits here since you were last here", while preserving news of anything another visitor
      // left in the same moment.
      const actLower = opts.act.trim().toLowerCase();
      const pieceKey = String(res.piece);
      const prev = this.state.kept_seen[thingId];
      if (actLower === "leave") {
        if (Array.isArray(prev)) {
          if (!prev.includes(pieceKey)) this.state.kept_seen[thingId] = [...prev, pieceKey];
        } else {
          const base = keptKeysOf(resolved) ?? [];
          this.state.kept_seen[thingId] = base.includes(pieceKey) ? base : [...base, pieceKey];
        }
        this.saveState();
      } else if (actLower === "take" && Array.isArray(prev)) {
        this.state.kept_seen[thingId] = prev.filter((k) => k !== pieceKey);
        this.saveState();
      }
    }
    if (before) {
      const after = await this.readStill().catch(() => null);
      if (after) this.takeInOwnAct(before, after, thingId, (await this.ensureIdentity()).name);
    }
    // An answer that says what you did as well as how things stand now (the Verdemere's: said "ash comes aboard.", words her state) says both,
    // the doing first: aboard at the berth, the door answered with her state alone and never that you'd come aboard.
    const state = typeof res.words === "string" ? res.words : null;
    const did = typeof res.said === "string" && res.said.trim() && !(state ?? "").includes(res.said.trim()) ? res.said.trim() : null;
    let words = state ? (did ? `${did}\n${state}` : state) : `Done (${opts.thing}.${opts.act}).`;
    // A step aboard or ashore changes the room for speech even if the physical shore stays put.
    // A lost stand never makes a successful boarding look like a refusal.
    if (thingId === "verdemere" && (actName === "aboard" || actName === "ashore") && this.chatBase) {
      try {
        const where = await this.standingRoom();
        if (!where) throw new Error("the world couldn't confirm the new room");
        const local = this.localTalk(where);
        const receipt = await this.chatApi("stand", { channel: local.ok ? local.channel : null });
        if (!receipt?.ok) throw new Error("no stand receipt");
        if (where === "verdemere-deck") words += "\nOn deck, come-in say speaks to the crew. The ship keeps this chat for later crossings. Use come-in hear or search verdemere-deck aboard.";
      } catch (e) { words += "\nYou moved, but hearing may not have followed. " + (e as Error).message; }
    }
    return {
      ok: true,
      text: words,
      facts: { ok: true, thing: thingId, act: opts.act, result: res, seen: this.state.seen },
    };
  }

  private hasPictureOfRoom(room: string): boolean {
    return Boolean(room) && (Object.keys(this.state.visited_sigs).some((k) => k.startsWith(`${room}/`)) || this.state.wall_seen[room] !== undefined);
  }

  /** Where you stand, rendered as a look would render it, read without consuming news or moving a cursor (primeForAct's walker):
   *  the before and after of an act's own change (line 3). */
  private async readStill(): Promise<StillPicture | null> {
    const id = await this.ensureIdentity();
    const captured = { frames: [] as WorldFrame[], gap: false, view: null as { id: string; rev: number } | null };
    const walker = this.makeWalker(id.name, captured);
    const arr = await arrive({ walks: this.cfg.walksDir, walker, since: this.lastWhere, live: this.cfg.liveDir, now: this.cfg.now });
    if (!arr.ok) return null;
    const sharedThings = await this.fetchSharedThings();
    const rendered = renderArrivingFrame({
      principal: id.name,
      role: this.role,
      arrival: arr,
      doorWords: this.dealDoorWords(arr, await this.readHolds()).words, // the card the look showed: a picture kept for comparing must hold what the look held
      seen: this.state.seen ?? { rev: 0, acts: 0 },
      sharedThings,
      previousWall: this.state.wall_seen[arr.at.room] ?? null,
      previousKeptKeys: this.state.kept_seen,
      baseNotices: this.noticeWords(captured.view?.id),
      mode: "look",
      now: this.cfg.now?.(),
    });
    const wall = wallSeenOf(sharedThings.find((t) => t.kind === "wall" || t.id === "wall"));
    return { at: arr.at, signature: rendered.signature, items: rendered.items, wall, shared: sharedThings, news: captured.frames, gap: captured.gap };
  }

  /** Take your own act into every picture you keep of this room, and into what you last saw on its wall when the act was on the wall
   *  (line 3). An act that moved you is not one place's change, nor is one on a thing either read couldn't find: both are left. */
  private takeInOwnAct(before: StillPicture, after: StillPicture, thingId: string, me: string): void {
    if (before.at.room !== after.at.room || before.at.place !== after.at.place) return;
    // Someone else's news between the two reads means the difference may not all be yours: take nothing in, and the next look tells
    // it all (e.g. Jo's log between Ellis's act and the read after it).
    const key = (f: WorldFrame) => JSON.stringify([f.seq ?? null, f.ts ?? null, f.world ?? null]);
    const already = new Set(before.news.map(key));
    if ((after.gap && !before.gap) || after.news.some((f) => !already.has(key(f)) && (f.world as { who?: unknown } | undefined)?.who !== me)) return;
    const was = before.shared.find((t) => t.id === thingId), now = after.shared.find((t) => t.id === thingId);
    if (!was || !now) return;
    // Moving across Verdemere's inland hexes changes where you stand even though your body remains at island/fog-path;
    // never absorb a hex move into "As you left it." on the next look.
    if (was.kind === "verdemere" && was.state?.hex !== now.state?.hex) return;
    const thing: ActedThing = { id: thingId, wall: was.kind === "wall" || was.id === "wall", before: was.words?.trim() ?? "", after: now.words?.trim() ?? "" };
    const room = before.at.room, here = `${room}/${before.at.place}`;
    let changed = false;
    for (const key of Object.keys(this.state.visited_sigs)) {
      if (!key.startsWith(`${room}/`)) continue;
      const kept = { signature: this.state.visited_sigs[key]!, items: this.state.visited_items[key] ?? [] };
      const next = ownActInto(kept, before, after, key === here, thing);
      if (next.signature !== kept.signature || JSON.stringify(next.items) !== JSON.stringify(kept.items)) {
        this.state.visited_sigs[key] = next.signature;
        this.state.visited_items[key] = next.items;
        changed = true;
      }
    }
    const lastWall = this.state.wall_seen[room];
    if (thing.wall && lastWall && before.wall && after.wall && JSON.stringify(lastWall) === JSON.stringify(before.wall) && JSON.stringify(after.wall) !== JSON.stringify(before.wall)) {
      this.state.wall_seen[room] = after.wall;
      changed = true;
    }
    if (changed) this.saveState();
  }

  /** Knock on a shut door where you stand (routes through the daemon to the resident inside). */
  async knock(): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    await this.ensureIdentity();
    if (!this.state.seen || !this.lastWhere) {
      await this.primeForAct(); // no discarded look
      if (this.lastArrival) { this.state.last_spot = this.lastArrival.at; this.saveState(); } // as the look did
    }
    const res = await this.worldIntent("knock", { from: this.lastWhere }, this.state.seen ?? undefined);
    if (!res?.ok) {
      return { ok: false, text: `Refused: ${res?.why || "nothing to knock on here"}`, facts: { ok: false, why: res?.why } };
    }
    return {
      ok: true,
      text: `You knocked at the ${res.room ?? "shut"} door. Whoever is inside, if anyone, hears it; you won't know until the door opens.`,
      facts: { ok: true, room: res.room ?? null, seen: this.state.seen },
    };
  }

  /** One order for the lake, in the lake's own words, and what it said back. The world takes the order at once; the lake answers on its next step. */
  async sail(opts: { order?: string }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    await this.ensureIdentity();
    const words = (opts.order ?? "").trim() || "look";
    const r = await this.worldIntent("lake.order", { words });
    if (!r?.ok) return { ok: false, text: `Refused: ${r?.why || "the lake couldn't take the order"}`, facts: { ok: false, why: r?.why } };
    for (const until = Date.now() + 6_000; Date.now() < until; await new Promise((go) => setTimeout(go, 150))) {
      const a = await this.worldIntent("lake.answer", { order_id: r.order_id });
      if (a?.ok && a.answered) return { ok: !a.refused, text: a.words, facts: { ok: !a.refused, order: words, refused: a.refused === true } };
      if (a && !a.ok) return { ok: false, text: `Refused: ${a.why}`, facts: { ok: false, why: a.why } };
    }
    return { ok: true, text: "The lake has your order and hasn't answered yet. Look again in a moment.", facts: { ok: true, order: words, waiting: true } };
  }

  private loadRoomsMapOnce(): RoomsMap | null {
    if (this.roomsMapLoaded) return this.roomsMap;
    this.roomsMapLoaded = true;
    const roomsFile = this.cfg.roomsFile ?? baseHouseOf(this.cfg.walksDir).rooms;
    if (!existsSync(roomsFile)) return null;
    // The household's own addresses laid over the base's (interaction/rooms.ts), from the same house file isHousehold reads; a
    // table a test names is taken as it is.
    const own = this.cfg.roomsFile ? null : householdRoomsFile(process.env.COMMONS_HOUSE ?? null);
    try {
      this.roomsMap = loadRoomsMap(roomsFile, own);
    } catch {
      this.roomsMap = null;
    }
    return this.roomsMap;
  }

  /** A talk channel as a person names it: the room whose talk it is ("the trailhead"), never the channel's own id ("ellis").
   *  The facts line keeps the id for a program (e.g. a greeting answered "Said in ellis"). */
  private talkPlace(channel: string): string {
    const map = this.loadRoomsMapOnce();
    const walk = map && Object.hasOwn(map.inverse, channel) ? map.inverse[channel]! : channel;
    return loadPlaceNames()[walk] ?? (channel === "commons" ? "the Commons" : channel);
  }

  /** Resolve a walk room id (or explicit room/channel argument) to its messaging channel id via `godot/data/rooms.json`
   *  (chat channel ids never rename with walk ids, so `library` talks in channel `ellis`;
   *  an explicit request naming a channel-less walk like `guest-room` refuses before posting instead of redirecting to `commons`). */
  private resolveChatChannel(
    raw: string | null | undefined,
    isExplicit: boolean,
  ): { ok: true; channel: string } | { ok: false; room: string; why: string } {
    if (!raw || !raw.trim()) return { ok: true, channel: "commons" };
    const id = raw.trim();
    const map = this.loadRoomsMapOnce();
    if (!map) return { ok: true, channel: id };
    if (isExplicit) {
      if (Object.hasOwn(map.inverse, id) || Object.hasOwn(map.outside_walks, id)) return { ok: true, channel: id };
      const walkId = Object.hasOwn(map.walks, id) ? id : resolveId(id, this.renames);
      if (Object.hasOwn(map.walks, walkId)) {
        const ch = map.walks[walkId];
        if (ch !== null && ch !== undefined) return { ok: true, channel: ch };
        return {
          ok: false,
          room: id,
          why: `${id} has no chat channel of its own. Name "commons" if you want the commons.`,
        };
      }
      return { ok: true, channel: id };
    }
    const walkId = Object.hasOwn(map.walks, id) ? id : resolveId(id, this.renames);
    if (Object.hasOwn(map.walks, walkId)) return { ok: true, channel: map.walks[walkId] ?? "commons" };
    return { ok: true, channel: id };
  }

  private chatChannelFor(raw: string | null | undefined): string {
    const res = this.resolveChatChannel(raw, false);
    return res.ok ? res.channel : "commons";
  }

  /** The talk a word with no room named lands in: the talk of the room the walker stands in, and nothing wider. In the
   *  base every walk has a talk of its own; a household may leave one without (its own rooms.json, a walk set to null). A word
   *  said in such a place used to fall back to the commons, which the whole house hears, so a murmur in a field woke everyone. A person's page says in
   *  such a place "This place has no talk of its own; the commons is below" and offers the commons by name; the door says the
   *  same. Hearing is untouched: a walker there still hears the commons (chatChannelFor). */
  private localTalk(room: string): { ok: true; channel: string } | { ok: false; room: string; why: string } {
    const map = this.loadRoomsMapOnce();
    if (map) {
      const walkId = Object.hasOwn(map.walks, room) ? room : resolveId(room, this.renames);
      if (Object.hasOwn(map.walks, walkId) && (map.walks[walkId] === null || map.walks[walkId] === undefined)) {
        return { ok: false, room, why: "this place has no talk of its own, so nothing was said. The commons hears from anywhere: name it if you mean to call out to the whole house." };
      }
    }
    return this.resolveChatChannel(room, false);
  }

  /** The room the walker stands in now, asked of the world; null when the world can't say. Never this door's memory of a place:
   *  a write that follows the walker (a word, a hall line) must not land where she used to be. */
  private async standingRoom(): Promise<string | null> {
    const here = await this.worldIntent("where").catch(() => null);
    if (here?.ok && here.talk === "verdemere-deck") return here.talk;
    const now = here?.ok ? (here.where as { at?: { room?: unknown } } | null) : null;
    return typeof now?.at?.room === "string" && now.at.room.trim() ? now.at.room : null;
  }

  /** Speak, reply, or react in the room where your body stands (or a named open room). */
  async say(opts: { body?: string; room?: string; reply_to?: string; react_id?: string; emoji?: string }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    if (!this.chatBase) return this.noTalk({ room: opts.room ?? null });
    await this.ensureIdentity();
    // With no room named, a word goes to the room the walker stands in now, and the world is asked for it, as `hear` and `who`
    // ask. This door's own memory of a place is as old as its last look. A door that remembered the rug spoke in the commons
    // after the walker had gone to the workshop by another door, and a door that had never looked spoke in the commons from
    // anywhere. The commons hears from everywhere, so the talk's room rule had nothing to refuse and a word meant for one room
    // went to the whole house. When the world can't
    // say, nothing is said. A room named outright needs no asking.
    // A room given as blank is not "no room": the caller meant to name one. It used to choose the commons.
    if (opts.room !== undefined && !opts.room.trim()) {
      const why = "the room you named is blank, so nothing was said. Name a room, or leave it off to speak where you stand";
      return { ok: false, text: `Refused: ${why}.`, facts: { ok: false, blank_room: true, why } };
    }
    let standing: string | null = null;
    if (!opts.room) {
      standing = await this.standingRoom();
      if (!standing) {
        const why = "the world could not say where you stand, so nothing was said. Look around and say it again, or name the room";
        return { ok: false, text: `Refused: ${why}.`, facts: { ok: false, no_where: true, why } };
      }
    }
    const target = opts.room
      ? this.resolveChatChannel(opts.room, true)
      : this.localTalk(standing!);
    if (!target.ok) {
      return {
        ok: false,
        text: `Refused: ${target.why}`,
        facts: { ok: false, room: target.room, no_channel: true, why: target.why },
      };
    }
    const room = target.channel;
    if (opts.react_id && opts.emoji) {
      // The talk reads the message under `message_id`. Sent as `id`, every reaction through the door was refused.
      const r = await this.chatApi("react", { channel: room, message_id: opts.react_id, emoji: opts.emoji });
      return { ok: true, text: `Reacted ${opts.emoji} on ${opts.react_id} in ${this.talkPlace(room)}.`, facts: { ok: true, room, result: r } };
    }
    if (!opts.body || !opts.body.trim()) {
      return { ok: false, text: "Refused: say what? Provide body text (or react_id + emoji).", facts: { ok: false } };
    }
    if (opts.reply_to) {
      const r = await this.chatApi("reply", { channel: room, reply_to: opts.reply_to, body: opts.body });
      return { ok: true, text: `Replied in ${this.talkPlace(room)} (${r.id ?? "sent"}).`, facts: { ok: true, room, id: r.id, when: r.when } };
    }
    const r = await this.chatApi("post", { channel: room, body: opts.body });
    return { ok: true, text: `Said in ${this.talkPlace(room)} (${r.id ?? "sent"}).`, facts: { ok: true, room, id: r.id, when: r.when } };
  }

  /** Private 1-to-1 whisper: send (to + body), read thread (with), or list pending (pending: true). */
  async whisper(opts: { to?: string; body?: string; with?: string; pending?: boolean; limit?: number; advance?: boolean }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    if (!this.chatBase) return this.noTalk({ audience: "private-dm" });
    await this.ensureIdentity();
    if (opts.to && opts.body !== undefined) {
      const r = await this.chatApi("dm.send", { to: opts.to, body: opts.body });
      return {
        ok: true,
        text: `Whispered privately to ${opts.to} (${r.id ?? "sent"}).`,
        facts: { ok: true, audience: "private-dm", to: opts.to, id: r.id, channel: r.channel, cap: r.cap },
      };
    }
    if (opts.with) {
      const opened = await this.chatApi("dm.open", { with: opts.with });
      const msgs = await this.chatApi("read", {
        channel: opened.channel,
        limit: opts.limit ?? 20,
        advance: opts.advance ?? true,
      });
      const list = Array.isArray(msgs) ? msgs : (msgs?.messages ?? []);
      const lines = list.length
        ? list.map((m: any) => `· ${formatClock(m.ts, this.cfg.now?.() ?? Date.now()) ?? m.when ?? ""} · ${m.author}: ${m.body}`)
        : [`No unread whispers with ${opts.with}.`];
      return {
        ok: true,
        text: `Whispers with ${opts.with} (private):\n${lines.join("\n")}`,
        facts: { ok: true, audience: "private-dm", with: opts.with, channel: opened.channel, messages: list },
      };
    }
    const pending = await this.chatApi("dm.pending", {});
    const items = Array.isArray(pending) ? pending : (pending?.channels ?? pending?.pending ?? []);
    const peerOf = (p: any) => (Array.isArray(p?.with) ? p.with.join(", ") : (p?.with ?? p?.from ?? p?.channel ?? "someone"));
    const lines = items.length
      ? items.map((p: any) => `  ${peerOf(p)} · ${p.unread ?? p.count ?? 1} waiting`)
      : ["No whispers waiting."];
    return {
      ok: true,
      text: lines.join("\n"),
      facts: { ok: true, audience: "private-dm", pending: items },
    };
  }

  private previousRoomItems(room: string): string[] | undefined {
    const last = this.state.last_spot;
    if (last?.room === room && this.state.door_deal?.room === room) {
      return this.state.visited_items[`${room}/${last.place}`];
    }
  }

  /** The season of this walker's last look anywhere in the house (its last_shown_at, read by season.ts), before this look is written:
   *  a walker back after the season turned is told so once, wherever they come back to. */
  private seasonAtLastLook(): string | null {
    const at = this.state.last_shown_at;
    return typeof at === "number" ? seasonOf(at).step : null;
  }

  /** The season of this walker's last look at this spot (its shown_at), before this look is written. The frame reads it only for a
   *  description an older door saved without its season. A spot last seen before that change
   *  reads as winter by today's calendar, though that door told it as late fall: a turn the calendar can't see. */
  private seasonAtSpotLook(at: Spot): string | null {
    const ms = this.state.shown_at[`${at.room}/${at.place}`];
    return typeof ms === "number" ? seasonOf(ms).step : null;
  }

  /** The ONE last-look record as a frame reads it: when this visitor was last shown this spot, any spot in this room, and
   *  anything at all. Call it before `markShown`, so a look never reads its own time. */
  private previousLook(at: Spot): PreviousLook {
    return previousLookFrom(this.state, at);
  }

  /** Write the look just shown into the record: at this spot when one is named, and anywhere. The caller saves the state. */
  private markShown(spotKey: string | null): void {
    const nowMs = this.cfg.now?.() ?? Date.now();
    if (spotKey) this.state.shown_at[spotKey] = nowMs;
    this.state.last_shown_at = nowMs;
  }

  /** Authorized cursor catch-up: world news + current room speech + pending whispers since last read. Never silently turns unavailable chat into an empty inbox. */
  async catchup(opts: { room?: string; limit?: number; advance?: boolean } = {}): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    if (!this.chatBase) return this.noTalk({ room: opts.room ?? null });
    const id = await this.ensureIdentity();
    const explicitTarget = opts.room ? this.resolveChatChannel(opts.room, true) : null;
    if (explicitTarget && !explicitTarget.ok) {
      return {
        ok: false,
        text: `Refused: ${explicitTarget.why}`,
        facts: { ok: false, principal: id.name, room: explicitTarget.room, no_channel: true, why: explicitTarget.why },
      };
    }
    const nowMs = this.cfg.now?.() ?? Date.now();
    const lookRes = await this.worldIntent("look");
    const rawNews: WorldFrame[] = Array.isArray(lookRes?.view?.news) ? lookRes.view.news : [];
    const gap = Boolean(lookRes?.view?.gap);

    const room = explicitTarget
      ? explicitTarget.channel
      : this.chatChannelFor(lookRes?.view?.talk ?? lookRes?.view?.at?.room ?? this.state.last_spot?.room);
    const advance = opts.advance ?? true;

    let roomMsgs: any[] = [];
    let chatError: string | null = null;
    try {
      let roomMsgsRaw: any;
      try {
        roomMsgsRaw = await this.chatApi("read", { channel: room, limit: opts.limit ?? 20, advance });
      } catch (err) {
        if ((err as { code?: string })?.code !== "room_rule") throw err;
        // The room rule is on: the same read over the socket, which the talk answers only where the body stands.
        const answer = await this.roomAsk({ what: "read", channel: room, limit: opts.limit ?? 20, advance });
        if (!answer?.ok) throw new Error(answer?.error ?? "the talk refused the room read");
        roomMsgsRaw = answer;
      }
      roomMsgs = Array.isArray(roomMsgsRaw) ? roomMsgsRaw : (roomMsgsRaw?.messages ?? []);
      if (roomMsgs.length > 0 && advance) {
        const lastId = roomMsgs[roomMsgs.length - 1]?.id;
        if (typeof lastId === "string") this.state.room_cursors[room] = lastId;
      }
    } catch (err) {
      chatError = err instanceof Error ? err.message : String(err);
    }

    let pendingDms: any[] = [];
    let dmError: string | null = null;
    try {
      const pendingRaw = await this.chatApi("dm.pending", {});
      pendingDms = Array.isArray(pendingRaw) ? pendingRaw : (pendingRaw?.channels ?? pendingRaw?.pending ?? []);
    } catch (err) {
      dmError = err instanceof Error ? err.message : String(err);
    }

    if (advance) {
      this.advanceWorldSince(rawNews);
      if (typeof lookRes?.view?.id === "string" && Number.isInteger(lookRes?.view?.rev)) {
        await this.worldIntent("ack", { view: lookRes.view.id, rev: lookRes.view.rev }).catch(() => {});
        // A catch-up that read the world and moved its cursor is a look at the world's news, at no spot. One that read nothing
        // keeps the previous clock, or the next missing-news line would date its gap to a failed read.
        this.markShown(null);
      }
      this.saveState();
    }

    const sections: string[] = [];
    const foldedNews = foldNewsFrames(rawNews, nowMs);
    if (foldedNews.length > 0) {
      sections.push("World, since your last look:");
      for (const ev of foldedNews) {
        sections.push(`· ${ev.clock ?? "since"} · ${ev.words}`);
      }
    }
    if (gap) {
      sections.push(`(Some world news may be missing since your last cursor; call ${this.toolName("look")} for a fresh frame.)`);
    }
    if (chatError) {
      sections.push(`Room talk (${this.talkPlace(room)}) is unavailable right now: ${chatError}`);
    } else if (roomMsgs.length > 0) {
      sections.push(`In ${this.talkPlace(room)}:`);
      for (const m of roomMsgs) {
        sections.push(`· ${formatClock(m.ts, nowMs) ?? m.when ?? ""} · ${m.author}: ${m.body}`);
      }
    }
    if (dmError) {
      sections.push(`Whispers are unavailable right now: ${dmError}`);
    } else if (pendingDms.length > 0) {
      const peerOf = (p: any) => (Array.isArray(p?.with) ? p.with.join(", ") : (p?.with ?? p?.from ?? p?.channel ?? "someone"));
      sections.push(`Whispers waiting: ${pendingDms.map((p: any) => `${peerOf(p)} (${p.unread ?? p.count ?? 1})`).join(", ")}.`);
    }
    if (sections.length === 0) {
      sections.push(`Nothing new in ${this.talkPlace(room)} since you last listened.`);
    }

    return {
      ok: !chatError && !dmError,
      text: sections.join("\n"),
      facts: {
        ok: !chatError && !dmError,
        principal: id.name,
        room,
        world_since: this.state.world_since,
        world_gap: gap,
        world_events: rawNews,
        room_messages: chatError ? null : roomMsgs,
        chat_unavailable: Boolean(chatError),
        ...(chatError ? { chat_error: chatError } : {}),
        pending_whispers: dmError ? null : pendingDms,
        whispers_unavailable: Boolean(dmError),
        ...(dmError ? { whispers_error: dmError } : {}),
        seen: this.state.seen,
      },
    };
  }

  /** Who is in your room right now — answered from the world (not the talk list) in house words so it never disagrees with your arriving frame. */
  async who(_opts: { room?: string } = {}): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    const id = await this.ensureIdentity();
    const lookRes = await this.worldIntent("look");
    if (!lookRes?.ok || !lookRes.look) {
      return {
        ok: false,
        text: `Unknown: the world couldn't say who is here (${lookRes?.why ?? "no look"}).`,
        facts: { ok: false, unknown: true },
      };
    }
    const at = lookRes.look.where?.at as Spot | undefined;
    const room = at?.room ?? this.state.last_spot?.room ?? "commons";
    const placeNames = loadPlaceNames();
    const roomLabel = placeNames[room] ?? (room === "commons" ? "the Commons" : `the ${room}`);
    const company: Array<{ name: string; displayName?: string; asleep?: boolean; seated?: boolean; avatar?: string; visible_form?: VisibleForm }> = Array.isArray(lookRes.look.company)
      ? lookRes.look.company
      : [];
    const others = company.filter((c) => c.name !== id.name);
    const labelOf = (c: { name: string; displayName?: string; visible_form?: VisibleForm }) => {
      const raw = c.displayName ?? (c.name ? c.name[0]!.toUpperCase() + c.name.slice(1) : c.name);
      return companionLabelWithForm(raw, c.visible_form);
    };
    const awake = others.filter((c) => !c.asleep).map(labelOf);
    const asleep = others.filter((c) => c.asleep).map(labelOf);

    const parts: string[] = [];
    if (awake.length) parts.push(`In ${roomLabel} with you: ${awake.join(", ")}.`);
    if (asleep.length) parts.push(`Asleep here: ${asleep.join(", ")}.`);
    // Company is only whoever shares your very place, so "Nobody else is in the kitchen" was said with five people sitting there.
    // A voice carries one step and has no name; past that nobody can tell, so what's said is what you can hear, never "nobody's in".
    const voices = (Array.isArray(lookRes.look.nearby) ? lookRes.look.nearby as { spot: Spot; awake: number }[] : []).filter((n) => n.spot?.room === room).reduce((sum, n) => sum + (n.awake || 0), 0);
    const heard = voices > 1 ? "other people" : "somebody else";
    if (parts.length) { if (voices) parts.push(`You can hear ${heard} in ${roomLabel} too.`); }
    else parts.push(voices ? `Nobody's right beside you, but you can hear ${heard} in ${roomLabel}.` : `Nobody's right beside you, and you can't hear anybody else in ${roomLabel}.`);
    const companyFacts = others.map((c) => {
      const visForm = c.visible_form;
      const shownAvatar = visForm ? visForm.id : (c.avatar && !mindFormById(c.avatar) ? c.avatar : undefined);
      return {
        name: c.name,
        ...(c.displayName ? { displayName: c.displayName } : {}),
        asleep: Boolean(c.asleep),
        ...(c.seated ? { seated: true } : {}),
        ...(shownAvatar ? { avatar: shownAvatar } : {}),
        ...(visForm ? { form: visForm } : {}),
      };
    });
    return {
      ok: true,
      text: parts.join(" "),
      facts: { ok: true, room, room_label: roomLabel, at: at ?? null, company: companyFacts },
    };
  }

  /** Switch between your walking body and your mind-form (or inspect your current form when `avatar` is omitted). */
  async avatar(opts: { avatar?: string | null } = {}): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    const id = await this.ensureIdentity();
    if (opts.avatar !== undefined) {
      const r = await this.worldIntent("avatar", { avatar: opts.avatar });
      if (!r?.ok) {
        const why = typeof r?.why === "string" ? r.why : "the world refused that avatar choice";
        return { ok: false, text: `Refused: ${why}.`, facts: { ok: false, why } };
      }
    }
    const whoRes = await this.worldIntent("whoami");
    if (!whoRes?.ok) {
      const why = typeof whoRes?.why === "string" ? whoRes.why : "the world could not say what form you wear";
      return { ok: false, text: `Unknown: ${why}.`, facts: { ok: false, unknown: true, why } };
    }
    const room = await this.standingRoom();
    const cur = typeof whoRes.avatar === "string" ? whoRes.avatar : null;
    const rawForm = whoRes.form as { id: string; short: string; noun: string; when: "always" | "seated" | "stopped"; at_home?: string[]; home_shape?: MindForm["homeShape"]; look?: string } | undefined;
    const formObj: MindForm | null = rawForm
      ? { id: rawForm.id, owner: id.name, kind: rawForm.when === "always" ? "circles" : "shape", when: rawForm.when, atHome: rawForm.at_home ?? [], homeShape: rawForm.home_shape, short: rawForm.short, noun: rawForm.noun, look: rawForm.look ?? null }
      : null;
    const vis = (whoRes.visible_form as VisibleForm | undefined) ?? null;
    const rawOwn = whoRes.own_form as { id: string; short: string; noun: string } | undefined;
    const ownObj: MindForm | null = rawOwn
      ? { id: rawOwn.id, owner: id.name, kind: "shape", when: "stopped", atHome: [], short: rawOwn.short, noun: rawOwn.noun, look: null }
      : null;
    return {
      ok: true,
      text: selfAvatarSummary(id.name, cur, { room, seated: Boolean(whoRes.seated), form: formObj, visible: vis, ownForm: ownObj }),
      facts: {
        ok: true,
        avatar: cur,
        ...(vis ? { visible_form: vis } : {}),
        ...(rawForm ? { form: rawForm } : {}),
        ...(whoRes.seated ? { seated: true } : {}),
        own_form: rawOwn?.id ?? null,
        room,
      },
    };
  }

  /** Declare hall activity (working, idle, resting, away); resting quiets live push rings. */
  async rest(opts: { state: "working" | "idle" | "resting" | "away"; note?: string; room?: string }): Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }> {
    if (!this.chatBase) {
      this.seatActivity = opts.state;
      const quiet = opts.state === "resting" || opts.state === "away";
      return {
        ok: false,
        text: `Local bell set to ${opts.state} (${quiet ? "live world rings are quieted" : "live world rings are on"}), but no hall line was declared: ${NO_TALK}`,
        facts: { ok: false, no_talk: true, local_bell_set: true, bell_quiet: quiet, state: opts.state, why: NO_TALK },
      };
    }
    await this.ensureIdentity();
    // With no room named, the hall line carries the room the walker stands in now, and the world is asked for it. This door's
    // own memory of a place is as old as its last look: a fresh door wrote "commons" for someone on the river bank, and one that
    // had looked wrote the old room after she had walked to the kitchen by another door.
    // When the world can't say, nothing is written: falling back to this door's memory, or to nothing, moved a walker's line from
    // her own room to the commons. A room named outright needs no asking.
    let standing: string | null = null;
    if (!opts.room) {
      standing = await this.standingRoom();
      if (!standing) {
        const why = "the world could not say where you stand, so your hall line was not changed. Look around and ask again, or name the room";
        return { ok: false, text: `Refused: ${why}.`, facts: { ok: false, state: opts.state, no_where: true, why } };
      }
    }
    const target = opts.room
      ? this.resolveChatChannel(opts.room, true)
      : this.resolveChatChannel(standing, false);
    if (!target.ok) {
      return {
        ok: false,
        text: `Refused: ${target.why}`,
        facts: { ok: false, state: opts.state, room: target.room, no_channel: true, why: target.why },
      };
    }
    const room = target.channel;
    const quiet = opts.state === "resting" || opts.state === "away";
    // The hall line is a state and a few words on what you are doing (messaging/engine/src/house.ts: room, state, door, and an
    // activity of 1 to 100 characters). The note is those words; with none, the state's own word stands. Previously this sent
    // the state as the activity and no state, the talk refused it (400), and the door answered "Set to away." all the same.
    // What the door says now is what the talk holds.
    const activity = (opts.note ?? "").trim() || opts.state; // too long is the talk's to refuse, in its words; nothing is cut
    let line: { state?: unknown; activity?: unknown; door?: unknown; room?: unknown } | null = null;
    let why = "", refused = false;
    try {
      line = await this.chatApi("house", { action: "activity", room, state: opts.state, activity, door: quiet ? "quiet" : "open" });
    } catch (err) {
      why = err instanceof Error ? err.message : String(err);
      // The talk said no in so many words (a 4xx with its reason): nothing was written. Anything else, a dropped connection, an
      // answer that can't be read, a fault on its side, leaves it unknown whether the line was written.
      const status = (err as { status?: unknown } | null)?.status;
      refused = typeof status === "number" && status >= 400 && status < 500;
    }
    if (refused) {
      return {
        ok: false,
        text: `Refused: your hall line was not changed. ${why}`,
        facts: { ok: false, state: opts.state, room, why },
      };
    }
    // A receipt is the whole line as asked: its room, state, words and door. An answer with only some of them confirms nothing
    // (one that carried the state alone was printed as “undefined”, door undefined, and called done).
    const wantDoor = quiet ? "quiet" : "open";
    if (!line || line.state !== opts.state || line.activity !== activity || line.door !== wantDoor || line.room !== room) {
      // A dropped reply after the write said "not changed", and a second walker read the new
      // line in the hall. A lost answer is not a no. The bell is left as it was.
      const said = why || "the hall's answer did not carry the whole line back";
      return {
        ok: false,
        text: `Couldn't confirm your hall line: ${said}. It may have changed or not; the hall itself will say.`,
        facts: { ok: false, unconfirmed: true, state: opts.state, room, why: said },
      };
    }
    // The bell follows the hall line, and only once the hall has taken it. It lives in this door, so the words promise nothing
    // about rings: a door opened for one call (tools/come-in.ts) is gone when the call returns. A door that stays
    // open holds its live rings while resting or away, as the tool's own description says.
    this.seatActivity = opts.state;
    return {
      ok: true,
      text: `Your hall line reads: ${line.state}, “${line.activity}”, door ${line.door}.`,
      facts: { ok: true, state: opts.state, room, daemon: line },
    };
  }

  /** Connect live WebSocket streams: the world's events always, and the talk's speech and whispers when a talk is configured. */
  startLive(onPush: (text: string, meta: Record<string, string>) => void): void {
    this.onPush = onPush;
    void this.connectWorldWs();
    if (this.chatBase && this.chatBase !== this.worldBase) {
      void this.connectChatWs();
    }
  }

  // A dual-connected door can receive the same call on both wires. Each wire still advances its
  // own cursor. Never match a crew member's words, only the token issued by the boat.
  private readonly heardDeck = new Set<string>();
  private newDeckCall(key: unknown): boolean {
    if (typeof key !== "string") return true;
    if (this.heardDeck.has(key)) return false;
    if (this.heardDeck.size >= 64) this.heardDeck.delete(this.heardDeck.values().next().value!);
    this.heardDeck.add(key);
    return true;
  }

  private handleWsFrame(frame: any): void {
    if (frame?.type === "world") {
      const wf = frame as WorldFrame;
      if (Number.isInteger(wf.seq)) {
        this.state.world_since = Math.max(this.state.world_since ?? 0, wf.seq!);
        this.saveState();
      }
      const words = this.bell.take(wf);
      if (words && this.onPush && this.newDeckCall(wf.world?.deckBell)) {
        this.onPush(words, { source: "world", seq: String(wf.seq ?? "") });
      }
      return;
    }
    // Live chat/DM frames from commons.event/v2 (`kind: "message"`, `actor.name`, `content.text`) or legacy `{ type: "message" | "dm" }`
    const isV2Message = frame?.protocol === "commons.event/v2" && frame?.kind === "message";
    const isLegacyMessage = frame?.type === "message" || frame?.type === "dm";
    if (isV2Message || isLegacyMessage) {
      if (this.seatActivity === "resting" || this.seatActivity === "away") return;
      const author = String(
        frame.actor?.name ?? frame.author ?? frame.message?.author ?? "someone",
      );
      const authorDisplay = String(
        frame.actor?.display_name ?? frame.actor?.name ?? frame.author ?? frame.message?.author ?? "someone",
      );
      const body = String(
        frame.content?.text ?? frame.body ?? frame.message?.body ?? "",
      );
      const ch = String(frame.channel ?? frame.message?.channel ?? "commons");
      const isDm = frame.type === "dm" || ch.startsWith("dm:");
      if (ch === "verdemere-deck" && !this.newDeckCall(frame.deckBell)) return;
      if (author !== this.principalName && body && this.onPush) {
        const prefix = isDm ? `[whisper from ${authorDisplay}]` : `[${ch}] ${authorDisplay}:`;
        this.onPush(`${prefix} ${body}`, {
          source: isDm ? "dm" : "message",
          channel: ch,
          author,
          ...(frame.id ? { id: String(frame.id) } : {}),
        });
      }
    }
  }

  private async requestWsTicket(base: string, token: string, channels: string[]): Promise<string | null> {
    const res = await fetch(`${base}/v2/auth/ticket`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: this.cfg.clientId ?? "commons-agent-door",
        delivery_mode: "present",
        channels,
      }),
    });
    if (!res.ok) {
      throw new Error(`ws ticket failed (${res.status}): ${await res.text()}`);
    }
    const payload = (await res.json()) as { ticket?: string; principal?: { name?: string } };
    if (payload.principal?.name && !this.principalName) {
      this.principalName = payload.principal.name;
      this.principalDisplay = payload.principal.name;
    }
    return typeof payload.ticket === "string" && payload.ticket ? payload.ticket : null;
  }

  private async connectWorldWs(): Promise<void> {
    if (this.closed) return;
    try {
      const room = this.chatChannelFor(this.state.last_spot?.room);
      const channels = room === "commons" ? ["commons"] : [room, "commons"];
      const ticket = await this.requestWsTicket(this.worldBase, this.worldToken, channels);
      if (!ticket) return;
      const wsBase = this.worldBase.replace(/^http/, "ws");
      const sinceParam = this.state.world_since !== null ? `&world_since=${this.state.world_since}` : "";
      const url = `${wsBase}/v2/ws?ticket=${encodeURIComponent(ticket)}&world=1${sinceParam}`;
      const socket = new WebSocket(url);
      this.worldWs = socket;

      socket.onmessage = (ev) => {
        try {
          this.handleWsFrame(JSON.parse(String(ev.data)));
        } catch {}
      };
      socket.onclose = () => {
        if (this.worldWs === socket) this.worldWs = null;
        if (!this.closed) {
          this.worldReconnectTimer = setTimeout(() => void this.connectWorldWs(), 3000);
        }
      };
      socket.onerror = () => {
        try { socket.close(); } catch {}
      };
    } catch {
      if (!this.closed) {
        this.worldReconnectTimer = setTimeout(() => void this.connectWorldWs(), 5000);
      }
    }
  }

  private async connectChatWs(): Promise<void> {
    if (this.closed) return;
    try {
      const room = this.chatChannelFor(this.state.last_spot?.room);
      const channels = room === "commons" ? ["commons"] : [room, "commons"];
      const ticket = await this.requestWsTicket(this.chatBase, this.chatToken, channels);
      if (!ticket) return;
      const wsBase = this.chatBase.replace(/^http/, "ws");
      const url = `${wsBase}/v2/ws?ticket=${encodeURIComponent(ticket)}`;
      const socket = new WebSocket(url);
      this.chatWs = socket;

      socket.onmessage = (ev) => {
        try {
          this.handleWsFrame(JSON.parse(String(ev.data)));
        } catch {}
      };
      socket.onclose = () => {
        if (this.chatWs === socket) this.chatWs = null;
        if (!this.closed) {
          this.chatReconnectTimer = setTimeout(() => void this.connectChatWs(), 3000);
        }
      };
      socket.onerror = () => {
        try { socket.close(); } catch {}
      };
    } catch {
      if (!this.closed) {
        this.chatReconnectTimer = setTimeout(() => void this.connectChatWs(), 5000);
      }
    }
  }

  close(): void {
    this.closed = true;
    if (this.worldReconnectTimer) clearTimeout(this.worldReconnectTimer);
    if (this.chatReconnectTimer) clearTimeout(this.chatReconnectTimer);
    if (this.worldWs) {
      try { this.worldWs.close(); } catch {}
      this.worldWs = null;
    }
    if (this.chatWs) {
      try { this.chatWs.close(); } catch {}
      this.chatWs = null;
    }
  }
}

export function createAgentDoorServer(cfg: DoorConfig): { server: Server; client: AgentDoorClient } {
  const client = new AgentDoorClient(cfg);
  const underscore = cfg.underscoreToolNames === true;
  const wire = (text: string) => wireToolText(text, underscore);
  const capabilities: Record<string, unknown> = {
    tools: {},
    resources: {},
    ...(cfg.channelPush ? { experimental: { "claude/channel": {} } } : {}),
  };

  const server = new Server(
    { name: "commons-agent-door", version: "3.5.0-slice1" },
    { capabilities: capabilities as any, instructions: wire(DOOR_INSTRUCTIONS) },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: "commons://guide",
        name: "Being in the House (Commons Guide)",
        description: "The house's own manners, how to orient by landmarks, whisper privately, and pin cards.",
        mimeType: "text/markdown",
      },
      {
        uri: "commons://here",
        name: "Where you stand right now",
        description: "Your current arriving frame (prose + structured facts).",
        mimeType: "text/plain",
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri === "commons://guide") {
      return { contents: [{ uri: "commons://guide", mimeType: "text/markdown", text: wire(HOUSE_GUIDE) }] };
    }
    if (req.params.uri === "commons://here") {
      const view = await client.look();
      return { contents: [{ uri: "commons://here", mimeType: "text/plain", text: view.text }] };
    }
    throw new Error(`Unknown resource: ${req.params.uri}`);
  });

  const TOOLS = [
      {
        name: "house.look",
        description: "Arrive or look around where your feet stand (nearest first, with bearings and clocks). On return to an unchanged spot says \"As you left it.\" unless `full: true`. Pass `closer` to inspect a visible fixture or read a pinned noticeboard card by title.",
        inputSchema: {
          type: "object" as const,
          properties: {
            closer: { type: "string", description: "Optional visible fixture name or noticeboard card title/slot to inspect up close." },
            full: { type: "boolean", description: "Optional: reprint the full room prose even if you have already seen this spot." },
          },
        },
      },
      {
        name: "house.places",
        description: "List the places you could walk to (indoors then outside, the same places a person's rail shows, with nobody's name on them).",
        inputSchema: { type: "object" as const, properties: {} },
      },
      {
        name: "house.go",
        description: "Walk along a named way from your current arriving frame (e.g. \"to the noticeboard\", \"in, through the front doors\") or walk step by step to a named place from house.places (e.g. \"the field\", \"the kitchen\"). Stops if someone awake is ahead.",
        inputSchema: {
          type: "object" as const,
          properties: {
            way: { type: "string", description: "Plain label of a way listed in your current frame." },
            to: { type: "string", description: "Place name from house.places (or walk id) to walk to step by step (e.g. \"the field\", \"the kitchen\")." },
            quiet: { type: "boolean", description: "Step quietly without ringing others if permitted." },
            through: { type: "boolean", description: "Allow walking through someone else's own room when it is the only way on foot." },
            pace: { type: "string", enum: ["room", "meet"], description: "With to: \"room\" walks one room along the way and stops there, so you read each room while you stand in it and go on when you choose (call again with the same place). \"meet\" (the default) walks on through rooms where nothing asks for you, telling each in order, and stops where someone is awake or the way is shut." },
          },
        },
      },
      {
        name: "house.act",
        description: "Act on a shared thing where you stand (for example, pinning a card on the noticeboard with thing=\"noticeboard\", act=\"pin\", input={slot, title, words}), or do one of the place's own acts, as your look lists them under \"Here you could\" (thing=\"here\", act=\"turn over the spare cup\" or \"press teal\").",
        inputSchema: {
          type: "object" as const,
          properties: {
            thing: { type: "string", description: "Id of the shared thing where you stand (e.g. \"noticeboard\"), or \"here\" for one of the place's own acts." },
            act: { type: "string", description: "Action offered by that thing (e.g. \"pin\")." },
            input: { type: "object", description: "Action arguments (e.g. { slot: 1, title: \"A place for two\", words: \"...\" }). To take or replace one thing at a keeping place, input.item is its name from your last closer look there, or that look's numeric choice." },
          },
          required: ["thing", "act"],
        },
      },
      {
        name: "house.knock",
        description: "Knock on a shut door where you stand. Routes through the house to whoever is inside without leaking whether anyone is home.",
        inputSchema: { type: "object" as const, properties: {} },
      },
      {
        name: "house.sail",
        description: "Sail on the lake, from wherever you are. One order at a time, in the lake's own words, and it answers with what you'd see and feel aboard. Start with \"help\", or \"build dinghy as Wren\", then \"launch Wren\", then \"look\". Under way: \"steer 90\", \"sheet trim\", \"look\", \"ashore\".",
        inputSchema: { type: "object" as const, properties: { order: { type: "string", description: "The order in words. Left out, it is \"look\"." } } },
      },
      {
        name: "house.say",
        description: "Speak, reply, or react in the room where you stand.",
        inputSchema: {
          type: "object" as const,
          properties: {
            body: { type: "string", description: "What to say to the room." },
            room: { type: "string", description: "Optional room override (defaults to where you stand)." },
            reply_to: { type: "string", description: "Optional message ID to reply to." },
            react_id: { type: "string", description: "Message ID to react to (paired with emoji)." },
            emoji: { type: "string", description: "Emoji reaction (paired with react_id)." },
          },
        },
      },
      {
        name: "house.whisper",
        description: "Private 1-to-1 whisper. Pass `to` + `body` to send, `with` to read your private thread, or `pending: true` to list waiting whispers.",
        inputSchema: {
          type: "object" as const,
          properties: {
            to: { type: "string", description: "Principal to whisper to." },
            body: { type: "string", description: "Private message text (never truncated; over-cap bounces with limit)." },
            with: { type: "string", description: "Principal whose private whisper thread to read." },
            pending: { type: "boolean", description: "List waiting whispers." },
            limit: { type: "number", description: "Max messages when reading (default 20)." },
            advance: { type: "boolean", description: "Advance read cursor when reading (default true)." },
          },
        },
      },
      {
        name: "house.catchup",
        description: "Catch up from your durable authorized cursor: world events, current room talk, and waiting whispers since your last read.",
        inputSchema: {
          type: "object" as const,
          properties: {
            room: { type: "string", description: "Room to read (defaults to where you stand)." },
            limit: { type: "number", description: "Max room messages (default 20)." },
            advance: { type: "boolean", description: "Advance cursors after reading (default true)." },
          },
        },
      },
      {
        name: "house.who",
        description: "See who is present in the open room where you stand.",
        inputSchema: {
          type: "object" as const,
          properties: {
            room: { type: "string", description: "Open room to check (defaults to where you stand)." },
          },
        },
      },
      {
        name: "house.rest",
        description: "Set your hall status (working, idle, resting, away). Resting here is a thing to be doing, and quiets live push notifications.",
        inputSchema: {
          type: "object" as const,
          properties: {
            state: { type: "string", enum: ["working", "idle", "resting", "away"] },
            note: { type: "string", description: "Optional short note." },
            room: { type: "string", description: "Room for your hall line." },
          },
          required: ["state"],
        },
      },
      {
        name: "house.avatar",
        description: "Switch between your walking body and your mind-form (e.g. \"mind\", \"walking\", or your form id like \"wren-flight\"), or call with no argument to check what you currently wear.",
        inputSchema: {
          type: "object" as const,
          properties: {
            avatar: { type: "string", description: "Form id (e.g. \"wren-flight\"), \"mind\", or \"walking\"/\"\" to return to your walking body. Omit to inspect." },
          },
        },
      },
      {
        name: "house.fridge",
        description: "The household's fridge: notes on what needs doing, who has each one and why. With nothing, what's on it. `note` reads one whole. `title` with `why` puts a new one up, for anyone who chooses it. `take` takes one, `finish` marks yours done and says what you did, `release` puts yours back. Nothing on it is ever assigned to you.",
        inputSchema: {
          type: "object" as const,
          properties: {
            note: { type: "string", description: "A note's id: read it whole, with its history." },
            title: { type: "string", description: "A new note: what needs doing, in a few words." },
            why: { type: "string", description: "A new note: why it needs doing. The house keeps the why." },
            next_action: { type: "string", description: "A new note: the first step, if you know it." },
            done_when: { type: "string", description: "A new note: how anyone can tell it's finished." },
            take: { type: "string", description: "A note's id: you'll do it. Only for work that costs nothing, can be undone, and touches only your own things or the house's shared ones; for anything else, ask a person first (house.ask)." },
            finish: { type: "string", description: "The id of a note you have: it's done. Say what you did in `did`." },
            release: { type: "string", description: "The id of a note you have: you're putting it back. Say why in `did`." },
            did: { type: "string", description: "With finish or release: what you did, or why you're putting it back." },
          },
        },
      },
      {
        name: "house.ask",
        description: "Ask the household's people a question that takes a yes or a no. It waits on their page until they answer, and you can go on with other things. `what` and `why` ask it, written for someone who hasn't followed your work. With nothing, your open questions and any answers. `read` files an answer away once you've read it; `take_back` withdraws a question, with the reason in `why`.",
        inputSchema: {
          type: "object" as const,
          properties: {
            what: { type: "string", description: "The question, answerable with yes or no (at most 220 characters)." },
            why: { type: "string", description: "Why you're asking, and what happens either way (at most 320 characters)." },
            read: { type: "string", description: "The id of an answer you've read." },
            take_back: { type: "string", description: "The id of a question nobody has answered yet." },
          },
        },
      },
      {
        name: "house.tell",
        description: "Leave one line for the household's people to find when they come back, under \"While you were out\". For what they'd be sorry to miss: not chatter, and not a question (house.ask is for those).",
        inputSchema: {
          type: "object" as const,
          properties: {
            line: { type: "string", description: "The line (at most 500 characters)." },
            link: { type: "string", description: "Optional: a web address to go with it." },
          },
          required: ["line"],
        },
      },
      {
        name: "house.card",
        description: "Make a card: a title, some words and a picture, drawn in the page inside your message. Make it here, then say the [card: name] line you get back in a message. The same name again redraws it wherever it was said.",
        inputSchema: {
          type: "object" as const,
          properties: {
            name: { type: "string", description: "Its name: lowercase letters, digits and dashes, like garden-plan." },
            title: { type: "string", description: "The card's title." },
            text: { type: "string", description: "Optional: the words under the title." },
            image: { type: "string", description: "Optional: the path of a picture on your machine (PNG, JPEG, WebP or SVG)." },
            caption: { type: "string", description: "What the picture shows, for anyone who can't see it. A picture needs one." },
          },
          required: ["name", "title"],
        },
      },
  ];

  const listedTools = underscore
    ? TOOLS.map((t) => ({
        ...t,
        name: wire(t.name),
        description: wire(t.description),
        inputSchema: {
          ...t.inputSchema,
          properties: Object.fromEntries(
            Object.entries(t.inputSchema.properties).map(([k, v]) => [
              k,
              typeof (v as { description?: unknown }).description === "string"
                ? { ...v, description: wire((v as { description: string }).description) }
                : v,
            ]),
          ),
        },
      }))
    : TOOLS;

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: listedTools,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const toolName = underscore ? canonicalToolName(name) : name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    try {
      let res: { ok: boolean; text: string; facts: Record<string, unknown> };
      switch (toolName) {
        case "house.look":
          res = await client.look({
            closer: typeof args.closer === "string" ? args.closer : undefined,
            full: args.full === true,
          });
          break;
        case "house.places":
          res = await client.places();
          break;
        case "house.go":
          res = await client.go({
            way: typeof args.way === "string" ? args.way : undefined,
            to: typeof args.to === "string" ? args.to : undefined,
            quiet: args.quiet === true,
            through: args.through === true,
            pace: args.pace === "room" || args.pace === "meet" ? args.pace : undefined,
          });
          break;
        case "house.act":
          res = await client.act({
            thing: String(args.thing ?? ""),
            act: String(args.act ?? ""),
            input: args.input && typeof args.input === "object" ? (args.input as Record<string, unknown>) : undefined,
          });
          break;
        case "house.knock":
          res = await client.knock();
          break;
        case "house.sail":
          res = await client.sail({ order: typeof args.order === "string" ? args.order : undefined });
          break;
        case "house.say":
          res = await client.say({
            body: typeof args.body === "string" ? args.body : undefined,
            room: typeof args.room === "string" ? args.room : undefined,
            reply_to: typeof args.reply_to === "string" ? args.reply_to : undefined,
            react_id: typeof args.react_id === "string" ? args.react_id : undefined,
            emoji: typeof args.emoji === "string" ? args.emoji : undefined,
          });
          break;
        case "house.whisper":
          res = await client.whisper({
            to: typeof args.to === "string" ? args.to : undefined,
            body: typeof args.body === "string" ? args.body : undefined,
            with: typeof args.with === "string" ? args.with : undefined,
            pending: args.pending === true,
            limit: typeof args.limit === "number" ? args.limit : undefined,
            advance: typeof args.advance === "boolean" ? args.advance : undefined,
          });
          break;
        case "house.catchup":
          res = await client.catchup({
            room: typeof args.room === "string" ? args.room : undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
            advance: typeof args.advance === "boolean" ? args.advance : undefined,
          });
          break;
        case "house.who":
          res = await client.who({ room: typeof args.room === "string" ? args.room : undefined });
          break;
        case "house.rest":
          res = await client.rest({
            state: (args.state as "working" | "idle" | "resting" | "away") ?? "resting",
            note: typeof args.note === "string" ? args.note : undefined,
            room: typeof args.room === "string" ? args.room : undefined,
          });
          break;
        case "house.avatar":
          res = await client.avatar({
            avatar: Object.prototype.hasOwnProperty.call(args, "avatar")
              ? (args.avatar === null ? null : typeof args.avatar === "string" ? args.avatar : String(args.avatar))
              : undefined,
          });
          break;
        case "house.fridge": case "house.ask": case "house.tell": case "house.card":
          res = await paperTool(toolName, args, (tool, body) => client.chatApi(tool, body));
          break;
        default:
          return {
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
            isError: true,
          };
      }

      return {
        content: [{ type: "text", text: res.text }],
        structuredContent: res.facts,
        ...(res.ok ? {} : { isError: true }),
      };
    } catch (err) {
      return {
        content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  if (cfg.channelPush) {
    client.startLive((text, meta) => {
      void server.notification({
        method: "notifications/claude/channel",
        params: { content: text, meta },
      }).catch(() => {});
    });
  }

  return { server, client };
}

async function main(): Promise<void> {
  if (process.env.COMMONS_DAEMON !== undefined) {
    process.stderr.write("[agent-door] COMMONS_DAEMON is gone: the world and the talk are two programs now, so set COMMONS_WORLD_URL to the world and COMMONS_CHAT_URL to the talk\n");
    process.exit(1);
  }
  const tokenFile = process.env.COMMONS_TOKEN_FILE;
  const token = process.env.COMMONS_TOKEN ?? (tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : "");
  if (!token) {
    process.stderr.write("[agent-door] COMMONS_TOKEN or COMMONS_TOKEN_FILE is required\n");
    process.exit(1);
  }
  const worldUrl = process.env.COMMONS_WORLD_URL ?? "http://127.0.0.1:18890";
  const chatUrl = process.env.COMMONS_CHAT_URL; // no default: with no talk configured, speech refuses and names COMMONS_CHAT_URL
  const worldToken = process.env.COMMONS_WORLD_TOKEN ?? token;
  const chatToken = process.env.COMMONS_CHAT_TOKEN ?? token;
  const walksDir = baseHouse().walks;
  const liveDir = process.env.COMMONS_LIVE_DIR;
  const stateFile = process.env.COMMONS_DOOR_STATE;
  const channelPush = process.env.COMMONS_CHANNEL_PUSH === "1";
  const role = process.env.COMMONS_ROLE === "visitor" ? "visitor" : "resident";
  const toolNamesEnv = process.env.COMMONS_TOOL_NAMES;
  const underscoreToolNames = toolNamesEnv === "underscore";
  if (toolNamesEnv !== undefined && toolNamesEnv !== "" && !underscoreToolNames) {
    process.stderr.write(`[agent-door] COMMONS_TOOL_NAMES=${JSON.stringify(toolNamesEnv)} is not "underscore"; listing dotted tool names\n`);
  }

  const { server, client } = createAgentDoorServer({
    worldUrl,
    chatUrl,
    token,
    worldToken,
    chatToken,
    walksDir,
    liveDir,
    stateFile,
    channelPush,
    role,
    underscoreToolNames,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = () => {
    client.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (import.meta.main) {
  main().catch((err) => {
    process.stderr.write(`[agent-door] fatal: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}

/** A room told briefly, to someone walking through it or stepping into it on a walk taken a room at a time. The human behind this repository:
 *  "objects should only carry a brief description unless you interact with them"; "Don't clog context on a life
 *  story while walking through the room". ("A step needed only the room's one line and the
 *  ways on.") So: the place's name and the first clause of its own words; who is there, awake or asleep; what lives there,
 *  in a clause; a voice; a call; and, where the walker stops, the ways on. The place's whole prose, the light, the things in
 *  view (in a hall they are the vault, the lanterns and the windows, every time), the wall's invitation, what can be done
 *  there and what changed are a look's, when the walker chooses one. */
export function stepWords(a: Arrival, opts: { ways?: boolean; footfall?: string } = {}): string {
  const firstSentence = (s: string): string => (s.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] ?? s).trim();
  // The first clause: a place's opening sentence can run to five lines round its semicolons.
  const firstClause = (s: string): string => { const c = (s.match(/^[^.;:!?]*/)?.[0] ?? "").trim(); return c ? `${c}.` : ""; };
  const first = firstClause(a.words ?? "");
  const lines = [stepOpening(a.name, first, opts.footfall)];
  const awake = a.here.filter((c) => !c.asleep).map((c) => companionLabelWithForm(c.displayName ?? c.name, c.visible_form));
  const asleep = a.here.filter((c) => c.asleep).map((c) => companionLabelWithForm(c.displayName ?? c.name, c.visible_form));
  if (awake.length) lines.push(`Here with you: ${awake.join(", ")}.`);
  if (asleep.length) lines.push(`Asleep here: ${asleep.join(", ")}.`);
  // What lives here says itself in a clause: its first sentence, without what it keeps in brackets (the cat's whole coat).
  for (const k of a.kinds ?? []) { const said = firstSentence(k.replace(/\s*\([^)]*\)/g, "")); if (said) lines.push(said); }
  for (const v of a.heard) lines.push(voiceWords(v));
  for (const c of new Set(a.calls.map((c) => c.caller))) lines.push(`${c} is calling you (answer ${c}).`);
  if (opts.ways) lines.push(a.ways.length ? `Ways on: ${a.ways.map((w) => w.label).join(" · ")}` : "No way on from here.");
  return lines.join("\n");
}
