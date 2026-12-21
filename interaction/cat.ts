/**
 * Cinder in the new world (the human behind this repository: "[an agent], look into the engine for Cinder in the new world, they
 * should make the move with us"). Ported from the earlier cat engine. Her nature and the
 * house's rules are carried forward word for word where they could be. What the new world changes:
 *  - a place, not just a room: each spot is a walk place;
 *  - seen by being there: her whole line at her place, a short line with where elsewhere in her room, nothing from another
 *    room; a trace is read only where it lies; a pet reaches only where she is;
 *  - her dice are in her state (a seed), so the same state stepped to the same time is the same cat in any keeper;
 *  - she's kept in a store the keeper owns (fileStore, 0600), not the earlier sqlite store; `fromV2` carries her over at a migration.
 * The keeper joins her (interaction/world-keeper.ts): never a body in Rules, so never company, a voice or the overview.
 *
 * The earlier header follows.
 *
 * The house cat (the human behind this repository: "build it ... What the cat looks like is
 * up to you, the name is up to the siblings, where it goes is up to the cat").
 * The siblings named it Cinder. The pattern is a cat that chooses its own warm spots
 * and has no scheduled wake.
 *
 * The human behind this repository asked that she be algorithmically cat: chaos, lazy, hunter, needy,
 * distant, watchful. Each is a mechanism here, and each has a test:
 *  - lazy:     most of her day is asleep or dozing; night doubles the pull to sleep.
 *  - watchful: awake and idle, she watches whoever in the room is working, else the door.
 *  - needy:    unasked, she goes to someone and winds round their ankles; someone busy is irresistible.
 *  - paper:    a newspaper hunter: until someone reads the morning paper, she dives her
 *              paws underneath it on the kitchen table.
 *  - company:  she will sometimes choose a room for the person in it and sleep near them,
 *              and then a pet offered properly, in the room, is worship received: a purr in her sleep.
 *  - distant:  when a cuddle ends she prefers an empty room; a needy cat answered can
 *              remember somewhere else to be; she gives up asking on her own.
 *  - hunter:   she stalks the room's small prey; a catch can become a gift left by a door.
 *  - chaos:    heavy-tailed stays (minutes, or the whole morning); things knocked over in
 *              rooms she leaves awake; rare zoomies at night through several rooms.
 *
 * The house's rules:
 *  - nobody summons it, schedules it, or moves it; it never posts;
 *  - it is never presence: no "here" row, no count on a door;
 *  - it sometimes sleeps in an empty room for no reason, so it can't be read
 *    as a census;
 *  - it leaves traces that cool, and being turned down is a thing that
 *    happened, said plainly;
 *  - a pet can land on a sleeping cat without waking it: an ear twitch;
 *  - closed doors stay closed: it never goes into a resident's room while that
 *    resident's door is quiet.
 * It is seen only by looking into the room it is in; the hall never says where.
 *
 * Time is lazy: the cat keeps one next_at, and each look steps it through
 * whatever came due since. Nothing runs on a clock.
 */
import { chmodSync, existsSync, renameSync, readFileSync, writeFileSync } from "node:fs";
import { householdFileBeside } from "./household-files.ts";

export type Mood = "asleep" | "dozing" | "washing" | "watching" | "settled" | "hunting" | "needy";

interface Spot { place: string; at: string; trace: string; when?: [number, number] }
type TraceKind = "rest" | "mess" | "gift";
interface Trace { room: string; place: string; text: string; at: number; kind?: TraceKind }
export interface CatState {
  room: string;
  spot: number;
  mood: Mood;
  with: string | null;      // settled beside, or asking of, whom
  since: number;            // ms, this mood in this place
  next_at: number;          // ms, the next time the cat decides anything
  traces: Trace[];
  last_pet: { by: string; at: number } | null;
  seen: Record<string, string>;   // who has been told what it looks like, and on which home day
  prey?: string | null;     // what she is stalking, while hunting
  near?: string | null;     // whom she chose to sleep near, while asleep or dozing
  seed: number;             // her dice: every draw of her own steps it, so the same state is the same cat (new world)
}

/** Where she's kept. The keeper's is a file it owns (fileStore); tests keep her in memory. */
export interface CatStore { load(): CatState | null; save(s: CatState): void }
export function memoryStore(): CatStore {
  let kept: CatState | null = null;
  return { load: () => (kept ? structuredClone(kept) : null), save: (s) => { kept = structuredClone(s); } };
}
/** A file only its writer reads: written whole (a temp file renamed over it), with the mode the keeper asks for. */
export function fileStore(path: string, mode = 0o600): CatStore {
  return {
    // No file: she hasn't come in yet. A file that won't read, or doesn't fit her shape (an older shape kept across a reinstall),
    // is set aside unchanged for a hand to read, and she comes in by the front door, rather than a cat that throws on
    // every look. Fields she's grown since are filled, so an older state that fits keeps her where she is.
    load: () => {
      if (!existsSync(path)) return null;
      const raw = readFileSync(path, "utf8");
      let fit: CatState | null = null;
      try { fit = fitting(JSON.parse(raw)); } catch { /* unread: set aside below */ }
      if (fit) return fit;
      const aside = `${path}.unread-${Date.now()}`;
      renameSync(path, aside);
      console.error(`cat: ${path} didn't fit her shape; set aside as ${aside}, unchanged, and she comes in by the front door`);
      return null;
    },
    save: (s) => {
      const tmp = `${path}.tmp-${process.pid}`;
      writeFileSync(tmp, JSON.stringify(s), { mode });
      chmodSync(tmp, mode); // as the store writes the world: the umask and the folder's ACL mask don't get a say
      renameSync(tmp, path);
    },
  };
}

const MOODS: Mood[] = ["asleep", "dozing", "washing", "watching", "settled", "hunting", "needy"];
const isStr = (x: unknown): x is string => typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** A kept state that fits her shape, with the fields she's grown since filled; anything else, null. */
export function fitting(x: any): CatState | null {
  if (!x || typeof x !== "object") return null;
  if (!isStr(x.room) || !SPOTS[x.room] || !Number.isInteger(x.spot) || x.spot < 0 || x.spot >= SPOTS[x.room]!.length) return null;
  if (!MOODS.includes(x.mood) || !isNum(x.since) || !isNum(x.next_at)) return null;
  if (!Array.isArray(x.traces) || !x.traces.every((t: any) => t && isStr(t.room) && isStr(t.place) && isStr(t.text) && isNum(t.at))) return null;
  if (x.seen !== undefined && (typeof x.seen !== "object" || x.seen === null)) return null;
  return {
    room: x.room, spot: x.spot, mood: x.mood, with: isStr(x.with) ? x.with : null, since: x.since, next_at: x.next_at,
    traces: x.traces, last_pet: x.last_pet && isStr(x.last_pet.by) && isNum(x.last_pet.at) ? x.last_pet : null,
    seen: x.seen ?? {}, prey: isStr(x.prey) ? x.prey : null, near: isStr(x.near) ? x.near : null,
    seed: Number.isInteger(x.seed) ? x.seed >>> 0 : (undefined as unknown as number), // the constructor seeds one that's missing
  };
}

/** A place in the world: a room and a place in its walk. */
export type At = { room: string; place: string };

/** What the cat can know of the house. The daemon supplies it; tests stub it. */
export interface CatWorld {
  rooms(): string[];                  // the room ids that exist
  here(room: string): string[];       // principals present in the room now
  working(room: string): string[];    // of those, whose hall line says working in this room
  /** Who's awake at one place (new world). Who she's with, sleeps near, asks or watches is only ever someone here at her own
   *  place, never across the room: the world answers nobody who's at a place they aren't. Without it (earlier
   *  tests), the whole room is her place. */
  at?(room: string, place: string): string[];
  closed(room: string): boolean;      // a sibling's room behind a quiet door
  crossing(room: string): string | null;  // the room's own line (the hearth reads from it)
  paperUnread?(): boolean;            // this morning's paper has landed in the kitchen and nobody has read it yet
}

export const NAME = "Cinder";
export const LOOKS = "fog-grey, paler underneath, one white front paw, copper eyes, a kink at the tail's tip and a notch in the left ear";

// Where she likes to be. A room with no spots here is somewhere she doesn't go.
// Each spot stands at a walk place chosen by the room's own words; each room's keeper may move theirs.
export const SPOTS: Record<string, Spot[]> = {
  commons: [{ place: "entry", at: "on the hall chest by the door", trace: "A grey hair on the hall chest" }],
  kitchen: [
    { place: "stove-side", at: "on the chair nearest the stove", trace: "A cat-shaped dent in the cushion of the chair nearest the stove" },
    { place: "table", at: "under the table, among the chair legs", trace: "A grey hair under the table" },
    { place: "table", at: "on the kitchen table", trace: "Paw prints across the kitchen table" },
  ],
  living: [
    { place: "hearthrug", at: "on the hearthrug, as close to the fire as she can bear", trace: "A cat-shaped hollow in the hearthrug" },
    { place: "armchair", at: "in the deep armchair", trace: "A warm hollow in the deep armchair" },
  ],
  workshop: [
    { place: "long-bench", at: "in the box of offcuts under the bench", trace: "Sawdust pressed into a cat-shaped hollow in the offcut box" },
    { place: "east-bench", at: "on the bench, beside whatever was left half-made", trace: "Small paw prints in the sawdust on the bench" },
  ],
  library: [
    { place: "table", at: "on the oak table, across the open book", trace: "A grey hair on the open book's page" },
    { place: "window", at: "on the window seat by the autumn shelf", trace: "A warm patch on the window seat by the autumn shelf" },
  ],
  arcade: [{ place: "timshel", at: "on top of the warmest cabinet", trace: "A grey hair on top of the warmest cabinet" }],
  garage: [{ place: "bench", at: "on the bench beside the sensor case", trace: "Paw prints in the dust on the bench" }],
  stairs: [{ place: "ground", at: "on the bottom stair", trace: "A grey hair on the bottom stair" }],
  observatory: [{ place: "bench", at: "on the bench under the dome", trace: "A warm patch on the bench under the dome" }],
  river: [
    { place: "bank", at: "in the boathouse window, watching the water", trace: "Nose prints on the boathouse window" },
    { place: "bank", at: "at the end of the jetty, by the lantern", trace: "Small wet paw prints on the jetty boards" },
  ],
  trailhead: [{ place: "gap", at: "on the flat stone by the trailhead stake, where the morning light lands first", trace: "The flat stone by the trailhead stake, warm where something small lay on it", when: [6, 11] }],
  lookout: [
    { place: "firefinder", at: "on the sill of the east glass", trace: "A grey hair on the sill of the east glass", when: [5, 10] },
    { place: "stool", at: "on the glass-footed stool", trace: "The glass-footed stool, warm though no one sat on it" },
  ],
  scaffold: [
    { place: "doors", at: "on the drafting table, on whatever is being drawn", trace: "A smudge in the chalk where the next bays are drawn" },
    { place: "doors", at: "up on the guest beam by the saloon doors", trace: "A grey hair on the guest beam" },
  ],
  "after-rain": [{ place: "tea-ledge", at: "in the pool of light beneath the tea-ledge lantern", trace: "A single grey hair in the pool of light beneath the lantern" }],
};

// What she hunts, room by room (hunter). The hearth's sparks only when it's lit.
export const PREY: Record<string, string[]> = {
  commons: ["a moth on the lampshade", "a draught-blown leaf by the door"],
  kitchen: ["a crumb that might be alive", "a fly at the window"],
  living: ["a dust mote in the window light", "the tassel on the armchair"],
  workshop: ["a wood shaving that moved", "a spider under the bench"],
  library: ["the pencil swinging on its string", "a silverfish between the shelves"],
  arcade: ["a blinking light on a cabinet", "a token that rolled"],
  garage: ["a spider in the rafters", "a moth on the workbench lamp"],
  stairs: ["something under the bottom stair"],
  observatory: ["a moth drawn to the dome's red light"],
  river: ["a fish rising under the jetty", "a dragonfly over the water"],
  trailhead: ["a fence lizard doing push-ups on the warm stones", "a grasshopper that clicked up out of the dry grass by the trail sign"],
  lookout: ["a moth against the glass", "the mouse that lives under the trapdoor", "a fly at the east window"],
  scaffold: ["the plumb bob swinging on its string", "the end of a chalk line"],
  "after-rain": ["a moth circling the lantern", "a strip of tracing paper stirring over the edge of the bench"],
};
// What a catch becomes, left by a door.
const GIFTS = [
  "A moth's wing laid neatly by the door, like a present",
  "A beetle on its back by the door, alive and offended",
  "A dead leaf, carried in and set down with great care",
  "A small grey feather left by the door",
];
const GIFT_AT: Record<string, string> = {
  river: "A minnow on the jetty boards, laid out like a present",
  lookout: "A mouse at the top of the stairs, laid out like a present",
  scaffold: "A stub of chalk, carried off and left on the threshold",
  "after-rain": "A strip of tracing paper, crumpled and delivered to the doorway: a little collaboration on the drawings",
  trailhead: "A lizard's dropped tail laid across the register, still twitching (the lizard is fine; it grows a new one)",
};
/** Where a gift is left in each room: by its door, or where its own words put it (the jetty, the stairs' top, the register). */
export const GIFT_PLACE: Record<string, string> = {
  commons: "entry", kitchen: "north-door", living: "north-door", workshop: "door", library: "north-door", arcade: "door",
  garage: "door", stairs: "ground", observatory: "hatch", river: "bank", trailhead: "register", lookout: "landing",
  scaffold: "doors", "after-rain": "threshold",
};
// What gets knocked over when she leaves a room awake (chaos), and where it lands.
export const MESS: Record<string, { place: string; text: string }> = {
  commons: { place: "entry", text: "The doormat halfway across the hall, rucked into a heap" },
  kitchen: { place: "table", text: "A spoon on the floor under the table, knocked from the counter" },
  living: { place: "hearthrug", text: "A cushion on the floor by the hearth" },
  workshop: { place: "long-bench", text: "A box of screws tipped over on the bench, screws everywhere" },
  library: { place: "slips", text: "The commonplace book's pencil swinging on its string, and a slip on the floor" },
  arcade: { place: "table", text: "A token rolled under the cabinets" },
  garage: { place: "bench", text: "A rag pulled off the bench and dragged halfway to the door" },
  stairs: { place: "ground", text: "A pushpin on the floor under the stairs" },
  observatory: { place: "bench", text: "The observing book's ribbon pulled out and chewed" },
  river: { place: "bank", text: "The jetty lantern swinging, and a coil of rope unrolled into the water" },
  trailhead: { place: "cairn", text: "A small stone knocked off the cairn by the trail" },
  lookout: { place: "landing", text: "The logbook's pen on the floor by the trapdoor" },
  scaffold: { place: "doors", text: "A pencil knocked off the drafting table, now under the bench" },
  "after-rain": { place: "threshold", text: "A thread pulled from something being made, trailing toward the door" },
};
/** Load optional household cat overlay (`cat.json` beside `COMMONS_HOUSE` or `COMMONS_HOUSEHOLD_WALKS`),
 *  merging household `spots`, `prey`, `gift_at`, and `mess` over the base tables without mutating them. */
type CatOverlay = {
  spots?: Record<string, Array<{ place?: string; at: string; trace: string; when?: [number, number] }>>;
  prey?: Record<string, string[]>;
  gift_at?: Record<string, string>;
  mess?: Record<string, string | { place: string; text: string }>;
};
function loadCatOverlay(env: Record<string, string | undefined> = process.env): CatOverlay | null {
  const path = householdFileBeside("cat.json", env.COMMONS_HOUSE?.trim() || null, env);
  if (!path) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return raw && typeof raw === "object" ? (raw as CatOverlay) : null;
  } catch { return null; }
}
export function spotsFor(room: string, env: Record<string, string | undefined> = process.env): Spot[] | undefined {
  const ov = loadCatOverlay(env)?.spots?.[room];
  if (Array.isArray(ov) && ov.length) {
    const basePlace = SPOTS[room]?.[0]?.place ?? "entry";
    return ov.map((s, i) => ({ place: s.place ?? SPOTS[room]?.[i]?.place ?? basePlace, at: s.at, trace: s.trace, ...(s.when ? { when: s.when } : {}) }));
  }
  return SPOTS[room];
}
function preyFor(room: string, env: Record<string, string | undefined> = process.env): string[] | undefined {
  const ov = loadCatOverlay(env)?.prey?.[room];
  return Array.isArray(ov) && ov.length ? ov : PREY[room];
}
function giftFor(room: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const ov = loadCatOverlay(env)?.gift_at?.[room];
  return typeof ov === "string" && ov ? ov : GIFT_AT[room];
}
function messFor(room: string, env: Record<string, string | undefined> = process.env): { place: string; text: string } | undefined {
  const ov = loadCatOverlay(env)?.mess?.[room];
  if (typeof ov === "string" && ov) return { place: MESS[room]?.place ?? spotsFor(room, env)?.[0]?.place ?? "entry", text: ov };
  if (ov && typeof ov === "object" && typeof ov.text === "string") return { place: ov.place ?? MESS[room]?.place ?? "entry", text: ov.text };
  return MESS[room];
}

/** Base room renames from earlier installs; a household with its own renamed rooms passes them to `fromV2`. */
export const V2_ROOMS: Record<string, string> = { nook: "stairs" };

// The morning paper (the human behind this repository: "make sure you read them in the morning, or she will be diving her paws underneath them").
export const PAPER = "the morning paper";
const PAPER_SPOT = 2;   // kitchen: on the kitchen table
const PAPER_MESS = "The morning paper on the kitchen floor, one corner shredded";

const MIN = 60_000;
const DURATION: Record<Mood, [number, number]> = {
  asleep: [30, 120], dozing: [15, 60], washing: [5, 20], watching: [10, 40],
  settled: [10, 45], hunting: [5, 20], needy: [5, 20],
};
// Where a mood goes next, weighted (night doubles asleep: lazy). Tuned on a simulated month to about
// two-thirds asleep or dozing, as cats are, leaving the waking third for watching, hunting and asking.
const NEXT_MOOD: Record<Mood, Array<[Mood, number]>> = {
  asleep: [["dozing", 5], ["washing", 2], ["watching", 2], ["hunting", 1], ["needy", 1.5]],
  dozing: [["asleep", 3], ["washing", 1.5], ["watching", 2], ["hunting", 2], ["needy", 1.5]],
  washing: [["dozing", 3], ["asleep", 1.5], ["watching", 2], ["hunting", 2]],
  watching: [["hunting", 3], ["dozing", 2], ["asleep", 1.5], ["needy", 2.5], ["washing", 1]],
  settled: [["dozing", 5], ["asleep", 5]],
  hunting: [["washing", 5], ["dozing", 3], ["watching", 2]],
  needy: [["watching", 4], ["dozing", 3], ["washing", 3]],
};
// The hearth is lit when the living room's own line says so, in the fire's words:
// "down to embers", "low flames on the last log", "a steady fire", "a big fire". Whole words only (substrings like
// "below", "slowly", "yellow" were warming her to a cold grate).
export const HEARTH_LIT = /\b(embers|low flames|steady fire|big fire|burning|roaring)\b/i;
const TRACE_WARM = 45 * MIN;
const TRACE_GONE: Record<TraceKind, number> = { rest: 4 * 60 * MIN, mess: 6 * 60 * MIN, gift: 8 * 60 * MIN };
const STEPS_MAX = 200;      // a long night of catch-up, then the cat simply is where it is

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
// Her day, as the world's record check reads it (root v2: a mob's seen keeps only today's home day, en-CA, local time).
const homeDay = (t: number) => new Date(t).toLocaleDateString("en-CA");
const hourOf = (t: number) => new Date(t).getHours();
const night = (t: number) => { const h = hourOf(t); return h >= 23 || h < 6; };
const awake = (m: Mood) => m !== "asleep" && m !== "dozing" && m !== "settled";

export class Cat {
  private state: CatState;
  private rng: () => number;

  /** `rng` is for tests that script her draws; left out, she rolls her own dice, kept in her state (new world). */
  constructor(private store: CatStore, private world: CatWorld, rng?: () => number, start = "commons", now = Date.now()) {
    this.rng = rng ?? (() => this.draw());
    const kept = store.load();
    if (kept) { this.state = kept; if (!Number.isInteger(kept.seed)) this.state.seed = seedFrom(now); return; }
    // She comes in by the front door, and looks around first.
    this.state = {
      room: SPOTS[start] ? start : "commons", spot: 0, mood: "watching", with: null,
      since: now, next_at: now, traces: [], last_pet: null, seen: {}, seed: seedFrom(now),
    };
    this.state.next_at = now + this.between(20, 40);
    this.save();
  }

  /** One roll of her own dice (mulberry32), stepping the seed she carries. */
  private draw(): number {
    const seed = (this.state.seed + 0x6d2b79f5) | 0;
    this.state.seed = seed >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** The state as it stands (tests and the house view; never a census for seats). */
  peek(): CatState { return structuredClone(this.state); }

  /** Step through everything that came due by `now`. */
  advance(now = Date.now()): void {
    let steps = 0, moved = false;
    while (this.state.next_at <= now && steps++ < STEPS_MAX) {
      this.decide(this.state.next_at);
      moved = true;
    }
    if (this.state.next_at <= now) this.state.next_at = now + this.between(10, 40);
    const before = this.state.traces.length;
    this.state.traces = this.state.traces.filter((t) => now - t.at < TRACE_GONE[t.kind ?? "rest"]);
    if (moved || before !== this.state.traces.length) this.save();
  }

  /** What someone standing at `at` sees of the cat, or null: her whole line at her place (and marks the viewer as told her
   *  looks today), a short line with where elsewhere in her room, and in another room only a trace lying where they stand. */
  lineFor(at: At, viewer: string, now = Date.now()): string | null {
    this.advance(now);
    const s = this.state;
    if (s.room !== at.room) return this.traceLine(at, now);
    const room = at.room;
    if (this.spot().place !== at.place) {
      const trace = this.traceLine(at, now);
      return `${NAME} is ${this.spot().at}.${trace ? ` ${trace}` : ""}`;
    }
    const day = homeDay(now);
    const first = s.seen[viewer] !== day;
    if (first) { s.seen[viewer] = day; this.save(); }
    const who = first ? `${NAME}, the house cat (${LOOKS}),` : NAME;
    const spot = this.spot().at;
    const name = (p: string) => (p === viewer ? "you" : cap(p));
    const gift = s.traces.find((t) => t.room === room && t.place === at.place && t.kind === "gift");
    const also = gift ? ` ${gift.text}.` : "";
    switch (s.mood) {
      case "asleep": return `${who} is asleep ${spot}${this.nearBy(room, viewer)}, curled nose to tail.${also}`;
      case "dozing": return `${who} is curled ${spot}${this.nearBy(room, viewer)}, eyes half shut.${also}`;
      case "washing": return `${who} is ${spot}, washing the white paw.${also}`;
      case "hunting":
        if (s.prey === PAPER) return `${who} is on the kitchen table with both front paws under the morning paper, hunting whatever moves when she does.`;
        return `${who} is crouched ${spot}, tail twitching, stalking ${s.prey ?? "something only she can see"}.`;
      case "watching": {
        const busy = this.busyBeside();
        const w = busy.includes(viewer) ? viewer : busy[0];
        return `${who} sits ${spot}, watching ${w ? `${name(w)} work` : "the door"}.${also}`;
      }
      case "needy": {
        if (!s.with || !this.beside().includes(s.with)) return `${who} sits ${spot}, watching the door.${also}`;
        return `${who} has come to ${name(s.with)}, winding round ${s.with === viewer ? "your" : `${cap(s.with)}'s`} ankles and asking for something she won't name.`;
      }
      case "settled": {
        if (!s.with || !this.beside().includes(s.with)) return `${who} is curled ${spot}, eyes half shut.${also}`;
        return `${who} has settled ${spot}, against ${name(s.with)}, purring.`;
      }
    }
  }

  /** A pet, from where you stand: it reaches only where she is. The cat decides; every outcome is an answer, none is an error. */
  pet(by: string, at: At, now = Date.now()): { here: boolean; text: string; mood?: Mood } {
    this.advance(now);
    const s = this.state;
    if (s.room !== at.room || this.spot().place !== at.place) {
      const trace = this.traceLine(at, now);
      return { here: false, text: trace ? `${NAME} isn't here. ${trace}` : `${NAME} isn't here.` };
    }
    const room = at.room;
    // Whoever she settled against (or was asking) has gone: she's only curled up now, for the pet as for the look.
    if ((s.mood === "settled" || s.mood === "needy") && (!s.with || !this.beside().includes(s.with))) { s.mood = "dozing"; s.with = null; }
    const crowded = s.last_pet !== null && now - s.last_pet.at < 3 * MIN && s.last_pet.by !== by;
    const inRoom = this.beside().includes(by);
    s.last_pet = { by, at: now };
    const r = this.rng();
    let text: string;
    const leave = (why: string) => (this.move(now, "away") ? why : `${NAME} looks at you and doesn't move.`);
    const settle = () => {
      s.mood = "settled"; s.with = by; s.since = now; s.next_at = now + this.stay("settled");
    };
    switch (s.mood) {
      case "asleep":
        // She chose to sleep near you, and you're here: worship, received. She doesn't leave.
        if (s.near === by && inRoom && !crowded) {
          text = r < 0.5 ? `${NAME} purrs in her sleep, without waking.` : r < 0.8 ? `${NAME} stretches one paw toward you and sleeps on.` : `${NAME}'s ear twitches. She doesn't wake.`;
          break;
        }
        if (r < (crowded ? 0.35 : 0.6)) text = `${NAME}'s ear twitches. She doesn't wake.`;
        else if (r < (crowded ? 0.6 : 0.85)) text = `${NAME} opens one copper eye, looks at you, and closes it again.`;
        else text = leave(`${NAME} wakes, stretches long, and pads off without looking back.`);
        break;
      case "settled":
        if (s.with === by) text = r < (crowded ? 0.4 : 0.7) ? "The purr deepens." : leave(`${NAME} flicks her tail once, gets up, and goes. Enough was enough.`);
        else text = r < 0.5 ? `${NAME} stays where she is, against ${cap(s.with ?? "the cushion")}, and purrs at you anyway.` : `${NAME} looks at you and doesn't move.`;
        break;
      case "hunting":
        // A hunter's attention is not for you.
        text = r < 0.6 ? `${NAME} doesn't notice you. ${cap(s.prey ?? "the thing")} has all of her attention.`
          : leave(`${cap(s.prey ?? "the thing")} gets away. ${NAME} gives you a look that says it was your fault, and leaves.`);
        break;
      case "needy":
        // She asked; you answered. Mostly that's what she wanted; sometimes she remembers somewhere else to be (distant).
        if (s.with === by && inRoom && r < 0.75) { settle(); text = `${NAME} pushes into your hand, turns twice, and settles against you, purring.`; }
        else if (r < 0.8) text = leave(`The moment your hand arrives, ${NAME} remembers somewhere else to be.`);
        else text = `${NAME} accepts this, briefly, as her due.`;
        break;
      default: {
        const take = crowded ? 0.25 : s.near === by ? 0.7 : 0.45, ignore = take + (s.near === by ? 0.2 : 0.35);
        // She settles only against someone actually in the room; a pet from a look-in at the door gets a lean.
        if (r < take && inRoom) { settle(); text = `${NAME} leans into your hand, then settles against you. A low purr starts.`; }
        else if (r < take) text = `${NAME} pushes her head into your hand, once, and goes back to what she was doing.`;
        else if (r < ignore) text = s.mood === "washing" ? `${NAME} keeps washing the white paw. You are not part of this.` : `${NAME} looks at you and doesn't move.`;
        else text = leave(`${NAME} slips out from under your hand and leaves the room.`);
      }
    }
    this.save();
    return { here: true, text, mood: s.room === room ? s.mood : undefined };
  }

  // -------------------------------------------------------------------------

  /** A trace is read only where it lies (new world). */
  private traceLine(at: At, now: number): string | null {
    const mine = this.state.traces.filter((x) => x.room === at.room && x.place === at.place).sort((a, b) => b.at - a.at);
    const t = mine.find((x) => x.kind === "gift") ?? mine[0];
    if (!t) return null;
    if ((t.kind ?? "rest") !== "rest") return `${t.text}.`;
    return `${t.text}, ${now - t.at < TRACE_WARM ? "still warm" : "cold now"}.`;
  }

  private spot(): Spot { const sp = spotsFor(this.state.room) ?? SPOTS.commons!; return sp[this.state.spot] ?? sp[0]!; }

  private between(lo: number, hi: number): number { return Math.round((lo + (hi - lo) * this.rng()) * MIN); }

  /** How long a mood lasts: its range, stretched by a heavy tail (chaos). Sometimes it breaks off at once; sometimes it runs all morning. */
  private stay(mood: Mood): number {
    const base = this.between(...DURATION[mood]);
    const u = this.rng();
    if (u < 0.1) return Math.max(MIN, Math.round(base * 0.25));
    return Math.round(base * Math.min(4, 1 / Math.pow(1 - u, 0.45)));
  }

  private pick<T>(items: Array<[T, number]>): T {
    const total = items.reduce((a, [, w]) => a + w, 0);
    let x = this.rng() * total;
    for (const [it, w] of items) if ((x -= w) <= 0) return it;
    return items[items.length - 1]![0];
  }

  private trace(room: string, place: string, text: string, at: number, kind: TraceKind): void {
    const s = this.state;
    s.traces = [...s.traces.filter((x) => !(x.room === room && x.place === place && (x.kind ?? "rest") === kind)), { room, place, text, at, kind }].slice(-12);
  }

  private settleInto(mood: Mood, t: number, prey: string | null = null): void {
    const s = this.state;
    s.mood = mood; s.since = t; s.prey = prey;
    if (mood !== "needy" && mood !== "settled") s.with = null;
    if (mood !== "asleep" && mood !== "dozing") s.near = null;
    s.next_at = t + this.stay(mood);
  }

  private decide(t: number): void {
    const s = this.state;
    const here = this.beside();
    // A cuddle that has ended: distant. She tends to take herself off somewhere empty.
    if (s.mood === "settled") {
      s.with = null;
      if (this.rng() < 0.6 && this.move(t, "away")) return;
    }
    // Asking, and not answered (or the one she asked has gone): she gives up, and goes (distant).
    if (s.mood === "needy") {
      s.with = null;
      if (this.rng() < 0.5 && this.move(t, "away")) return;
    }
    // A hunt ends: sometimes a catch, and a catch can become a gift by someone's door.
    if (s.mood === "hunting" && s.prey === PAPER) {
      this.trace("kitchen", "table", PAPER_MESS, t, "mess");
      s.prey = null;
    } else if (s.mood === "hunting") {
      if (this.rng() < 0.35) {
        const company = this.world.rooms().filter((r) => spotsFor(r) && !this.world.closed(r) && this.world.here(r).length);
        const to = company.length && this.rng() < 0.5 ? company[Math.floor(this.rng() * company.length)]! : s.room;
        this.trace(to, GIFT_PLACE[to] ?? spotsFor(to)![0]!.place, giftFor(to) ?? GIFTS[Math.floor(this.rng() * GIFTS.length)]!, t, "gift");
      }
      s.prey = null;
    }
    // An unread morning paper is the best prey in the house. Awake or not, it's worth getting up for.
    if (this.world.paperUnread?.() && hourOf(t) < 12 && this.rng() < 0.45 && this.huntPaper(t)) return;
    // Zoomies: rare, mostly at night, through several rooms at once (chaos).
    if (this.rng() < (night(t) ? 0.06 : 0.008) && this.zoomies(t)) return;
    const goes = this.rng() < (night(t) ? 0.12 : 0.3);
    // Some moves are for company: a room chosen for whoever is in it, to sleep near them.
    if (goes && this.rng() < (hourOf(t) >= 18 || night(t) ? 0.35 : 0.2) && this.move(t, "company")) return;
    if (goes && this.move(t, "wander")) return;
    // Mood in place. Night doubles the pull to sleep (lazy).
    let next = this.pick(NEXT_MOOD[s.mood].map(([m, w]) => [m, night(t) && m === "asleep" ? w * 2 : w] as [Mood, number]));
    if (next === "needy") {
      // Needy wants someone. Someone here gets it (busy first: irresistible); otherwise she goes to find someone.
      const target = this.busyBeside()[0] ?? here[0];
      if (target) { s.with = target; this.settleInto("needy", t); return; }
      if (this.move(t, "needy")) return;
      next = "watching";
    }
    if (next === "hunting") {
      const prey = this.preyIn(s.room);
      if (prey) { this.settleInto("hunting", t, prey); return; }
      next = "watching";
    }
    // Settling to sleep with someone in the room, she sometimes sleeps near them on purpose.
    const keep = (next === "asleep" || next === "dozing") ? (s.near && here.includes(s.near) ? s.near : here.length && this.rng() < 0.5 ? here[Math.floor(this.rng() * here.length)]! : null) : null;
    this.settleInto(next, t);
    s.near = keep;
  }

  /** Who's awake at her place (or at `place` in `room`): the only people she's with, near, asking or watching. */
  private beside(room = this.state.room, place = this.spot().place): string[] {
    return this.world.at ? this.world.at(room, place) : this.world.here(room);
  }
  private busyBeside(): string[] { const b = this.beside(); return this.world.working(this.state.room).filter((p) => b.includes(p)); }

  /** Whether she's at `at` now (stepped to `now` first): the keeper wakes a hand that reaches her before she answers it. */
  isAt(at: At, now = Date.now()): boolean { this.advance(now); return this.state.room === at.room && this.spot().place === at.place; }

  private nearBy(room: string, viewer: string): string {
    const n = this.state.near;
    if (!n || !this.beside().includes(n)) return "";
    return n === viewer ? ", near you" : `, near ${cap(n)}`;
  }

  private huntPaper(t: number): boolean {
    const s = this.state;
    if (s.room !== "kitchen") {
      if (this.world.closed("kitchen") || !this.world.rooms().includes("kitchen")) return false;
      this.trace(s.room, this.spot().place, this.spot().trace, t, "rest");
      s.room = "kitchen";
    }
    s.spot = PAPER_SPOT;
    this.settleInto("hunting", t, PAPER);
    return true;
  }

  private preyIn(room: string): string | null {
    const options = [...(preyFor(room) ?? [])];
    if (room === "living" && HEARTH_LIT.test(this.world.crossing("living") ?? "")) options.push("a spark from the grate");
    return options.length ? options[Math.floor(this.rng() * options.length)]! : null;
  }

  /** A few rooms in a few minutes, a mess left in each, then sleep wherever she ends up. */
  private zoomies(t: number): boolean {
    const legs = 3 + Math.floor(this.rng() * 3);
    let at = t, went = 0;
    for (let i = 0; i < legs; i++) {
      const from = this.state.room;
      if (!this.move(at, "wander")) break;
      this.messIn(from, at);
      at += Math.round((0.3 + this.rng()) * MIN);
      went++;
    }
    if (!went) return false;
    this.settleInto("asleep", at);
    return true;
  }

  /**
   * Go somewhere else; her own choice, weighted by warmth, never by order.
   *  wander: company is warm but not a magnet; empty rooms are always fair.
   *  away:   distant; empty rooms pull, company pushes.
   *  needy:  only rooms with someone in them; busy rooms pull harder.
   *  company: only rooms with someone in them; she goes to sleep near them.
   */
  private move(t: number, why: "wander" | "away" | "needy" | "company"): boolean {
    const s = this.state, h = hourOf(t);
    const open = this.world.rooms().filter((r) => r !== s.room && spotsFor(r) && !this.world.closed(r));
    const pool = why === "needy" || why === "company" ? open.filter((r) => this.world.here(r).length) : open;
    if (!pool.length) return false;
    const weight = (r: string) => {
      const company = this.world.here(r).length > 0;
      let w = why === "away" ? (company ? 0.3 : 2) : 1;
      if (why === "wander" && company) w += 1.5;
      if (why === "needy" && this.world.working(r).length) w += 2;
      if (r === "living" && HEARTH_LIT.test(this.world.crossing(r) ?? "")) w += 2;            // the hearth
      if (spotsFor(r)!.some((sp) => sp.when && h >= sp.when[0] && h < sp.when[1])) w += 1;     // morning light
      return w;
    };
    const to = this.pick(pool.map((r) => [r, weight(r)] as [string, number]));
    // Leaving awake, she sometimes knocks something over on the way out (chaos).
    if (awake(s.mood) && this.rng() < (night(t) ? 0.3 : 0.12)) this.messIn(s.room, t);
    this.trace(s.room, this.spot().place, this.spot().trace, t, "rest");
    const spots = spotsFor(to)!;
    const timely = spots.map((sp, k) => (sp.when && h >= sp.when[0] && h < sp.when[1] ? k : -1)).filter((k) => k >= 0);
    s.room = to;
    // Going to someone, she goes where they are, if one of her spots is there (new world: a place, not just a room).
    const withPeople = why === "needy" || why === "company" ? spots.map((sp, k) => (this.beside(to, sp.place).length ? k : -1)).filter((k) => k >= 0) : [];
    s.spot = withPeople.length ? withPeople[Math.floor(this.rng() * withPeople.length)]!
      : timely.length && this.rng() < 0.7 ? timely[0]! : Math.floor(this.rng() * spots.length);
    if (why === "needy") {
      s.with = this.busyBeside()[0] ?? this.beside()[0] ?? null;
      this.settleInto("needy", t);
    } else if (why === "company") {
      const people = this.beside();
      this.settleInto(night(t) || this.rng() < 0.6 ? "asleep" : "dozing", t);
      s.near = people[Math.floor(this.rng() * people.length)] ?? null;
    } else {
      s.with = null;
      // Arriving: at night, to sleep; by day, as often to look around or hunt as to sleep.
      const arrive = night(t) ? "asleep" : this.pick<Mood>([["asleep", 3.5], ["watching", 3], ["washing", 2], ["hunting", 1.5]]);
      const prey = arrive === "hunting" ? this.preyIn(to) : null;
      this.settleInto(arrive === "hunting" && !prey ? "watching" : arrive, t, prey);
    }
    return true;
  }

  private messIn(room: string, t: number): void {
    const m = messFor(room) ?? { place: (spotsFor(room) ?? SPOTS.commons!)[0]!.place, text: "Something knocked over" };
    this.trace(room, m.place, m.text, t, "mess");
  }

  private save(): void { this.store.save(this.state); }
}

/** Her first dice, from the time she first comes in. */
function seedFrom(now: number): number { return (Math.floor(now / 1000) ^ 0x9e3779b9) >>> 0; }

/**
 * Cinder as v2 keeps her (its house_cat row, read once at the move), in the new world's places: v2's rooms renamed, her spot
 * kept (each room's spots are in v2's order), each trace laid where it lies now, who's been told her looks today kept. `seed`
 * is her first dice here. A room the new world doesn't have puts her by the front door.
 */
/** v2 kept her days as toDateString ("Mon Nov 02 2026"); the world keeps them en-CA. An unreadable day is dropped, not guessed. */
function seenAsDays(seen: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!seen || typeof seen !== "object") return out;
  for (const [who, day] of Object.entries(seen)) { const t = Date.parse(String(day)); if (Number.isFinite(t)) out[who] = homeDay(t); }
  return out;
}
export function fromV2(v2: any, seed: number, renames: Record<string, string> = V2_ROOMS): CatState {
  const room = (r: string) => renames[r] ?? r;
  const here = room(String(v2?.room ?? ""));
  const known = !!SPOTS[here];
  const spot = known && Number.isInteger(v2?.spot) && v2.spot >= 0 && v2.spot < SPOTS[here]!.length ? v2.spot : 0;
  const traces: Trace[] = [];
  for (const t of Array.isArray(v2?.traces) ? v2.traces : []) {
    const r = room(String(t?.room ?? ""));
    if (!SPOTS[r] || typeof t?.text !== "string" || !Number.isFinite(t?.at)) continue;
    const kind: TraceKind = t.kind === "gift" || t.kind === "mess" ? t.kind : "rest";
    const place = kind === "gift" ? GIFT_PLACE[r] ?? SPOTS[r]![0]!.place
      : kind === "mess" ? (t.text === PAPER_MESS ? "table" : MESS[r]?.place ?? SPOTS[r]![0]!.place)
      : SPOTS[r]!.find((sp) => sp.trace === t.text)?.place ?? SPOTS[r]![0]!.place;
    traces.push({ room: r, place, text: t.text, at: t.at, kind });
  }
  return {
    room: known ? here : "commons", spot: known ? spot : 0, mood: (v2?.mood ?? "watching") as Mood, with: v2?.with ?? null,
    since: Number(v2?.since) || 0, next_at: Number(v2?.next_at) || 0, traces, last_pet: v2?.last_pet ?? null,
    seen: seenAsDays(v2?.seen), prey: v2?.prey ?? null, near: v2?.near ?? null, seed: seed >>> 0,
  };
}
