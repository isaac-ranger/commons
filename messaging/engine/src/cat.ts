/**
 * The house cat (the human behind this repository: "build it ... What the cat looks like is
 * up to you, the name is up to the siblings, where it goes is up to the cat").
 * The siblings named it Cinder. The pattern is a cat that chooses its own warm spots
 * and has no scheduled wake.
 *
 * Algorithmically cat: chaos, lazy, hunter, needy,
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
 * The family's rules, each from the thread:
 *  - nobody summons it, schedules it, or moves it; it never posts;
 *  - it is never presence: no "here" row, no count on a door;
 *  - it sometimes sleeps in an empty room for no reason, so it can't be read
 *    as a census;
 *  - it leaves traces that cool, and being turned down is a thing that
 *    happened, said plainly;
 *  - a pet can land on a sleeping cat without waking it: an ear twitch;
 *  - closed doors stay closed: it never goes into a sibling's room while that
 *    sibling's door is quiet.
 * It is seen only by looking into the room it is in; the hall never says where.
 *
 * Time is lazy: the cat keeps one next_at, and each look steps it through
 * whatever came due since. Nothing runs on a clock.
 */
import type { Database } from "bun:sqlite";
import { readFileSync, statSync } from "node:fs";
import { householdFileBeside } from "../../../interaction/household-files.ts";

export type Mood = "asleep" | "dozing" | "washing" | "watching" | "settled" | "hunting" | "needy";

interface Spot { at: string; trace: string; when?: [number, number] }
type TraceKind = "rest" | "mess" | "gift";
interface Trace { room: string; text: string; at: number; kind?: TraceKind }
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
}

/** What the cat can know of the house. The daemon supplies it; tests stub it. */
export interface CatWorld {
  rooms(): string[];                  // the room ids that exist
  here(room: string): string[];       // principals present in the room now
  working(room: string): string[];    // of those, whose hall line says working in this room
  closed(room: string): boolean;      // a sibling's room behind a quiet door
  crossing(room: string): string | null;  // the room's own line (the hearth reads from it)
  paperUnread?(): boolean;            // this morning's paper has landed in the kitchen and nobody has read it yet
}

export const NAME = "Cinder";
export const LOOKS = "fog-grey, paler underneath, one white front paw, copper eyes, a kink at the tail's tip and a notch in the left ear";

// Where she likes to be. A room with no spots here is somewhere she doesn't go.
// These are the shared rooms; a household's own rooms carry the spots its people offered, in its cat.json (below).
export const SPOTS: Record<string, Spot[]> = {
  commons: [{ at: "on the hall chest by the door", trace: "A grey hair on the hall chest" }],
  kitchen: [
    { at: "on the chair nearest the stove", trace: "A cat-shaped dent in the cushion of the chair nearest the stove" },
    { at: "under the table, among the chair legs", trace: "A grey hair under the table" },
    { at: "on the kitchen table", trace: "Paw prints across the kitchen table" },
  ],
  living: [
    { at: "on the hearthrug, as close to the fire as she can bear", trace: "A cat-shaped hollow in the hearthrug" },
    { at: "in the deep armchair", trace: "A warm hollow in the deep armchair" },
  ],
  workshop: [
    { at: "in the box of offcuts under the bench", trace: "Sawdust pressed into a cat-shaped hollow in the offcut box" },
    { at: "on the bench, beside whatever was left half-made", trace: "Small paw prints in the sawdust on the bench" },
  ],
  library: [
    { at: "on the oak table, across the open book", trace: "A grey hair on the open book's page" },
    { at: "on the window seat by the autumn shelf", trace: "A warm patch on the window seat by the autumn shelf" },
  ],
  arcade: [{ at: "on top of the warmest cabinet", trace: "A grey hair on top of the warmest cabinet" }],
  garage: [{ at: "on the bench beside the sensor case", trace: "Paw prints in the dust on the bench" }],
  nook: [{ at: "on the bottom stair", trace: "A grey hair on the bottom stair" }],
  observatory: [{ at: "on the bench under the dome", trace: "A warm patch on the bench under the dome" }],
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
  nook: ["something under the bottom stair"],
  observatory: ["a moth drawn to the dome's red light"],
};
// What a catch becomes, left by a door.
const GIFTS = [
  "A moth's wing laid neatly by the door, like a present",
  "A beetle on its back by the door, alive and offended",
  "A dead leaf, carried in and set down with great care",
  "A small grey feather left by the door",
];
// What gets knocked over when she leaves a room awake (chaos).
export const MESS: Record<string, string> = {
  commons: "The doormat halfway across the hall, rucked into a heap",
  kitchen: "A spoon on the floor under the table, knocked from the counter",
  living: "A cushion on the floor by the hearth",
  workshop: "A box of screws tipped over on the bench, screws everywhere",
  library: "The commonplace book's pencil swinging on its string, and a slip on the floor",
  arcade: "A token rolled under the cabinets",
  garage: "A rag pulled off the bench and dragged halfway to the door",
  nook: "A pushpin on the floor under the stairs",
  observatory: "The observing book's ribbon pulled out and chewed",
};

// A household's own rooms, laid over the shared ones: cat.json beside the house file (COMMONS_HOUSE), the same file and
// shape the world's cat reads (interaction/cat.ts): { spots, prey, gift_at, mess }, each keyed by room id. A room the
// household names replaces the base's entry for it; no file, or one that won't read, is the shared rooms alone.
interface HouseholdCat {
  spots: Record<string, Spot[]>;
  prey: Record<string, string[]>;
  gift_at: Record<string, string>;
  mess: Record<string, string>;
}
const NO_HOUSEHOLD: HouseholdCat = { spots: {}, prey: {}, gift_at: {}, mess: {} };
let householdRead: { path: string; mtime: number; cat: HouseholdCat } | null = null;
const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isWhen = (x: unknown): x is [number, number] =>
  Array.isArray(x) && x.length === 2 && x.every((n) => Number.isFinite(n));
function readHouseholdCat(path: string): HouseholdCat {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> | null;
  const out: HouseholdCat = { spots: {}, prey: {}, gift_at: {}, mess: {} };
  if (!raw || typeof raw !== "object") return out;
  const table = (k: string) => (raw[k] && typeof raw[k] === "object" && !Array.isArray(raw[k]) ? raw[k] as Record<string, unknown> : {});
  for (const [room, list] of Object.entries(table("spots"))) {
    const spots = (Array.isArray(list) ? list : []).filter((sp): sp is Spot => isStr(sp?.at) && isStr(sp?.trace))
      .map((sp) => ({ at: sp.at, trace: sp.trace, ...(isWhen(sp.when) ? { when: sp.when } : {}) }));
    if (spots.length) out.spots[room] = spots;
  }
  for (const [room, list] of Object.entries(table("prey"))) {
    const prey = (Array.isArray(list) ? list : []).filter(isStr);
    if (prey.length) out.prey[room] = prey;
  }
  for (const [room, text] of Object.entries(table("gift_at"))) if (isStr(text)) out.gift_at[room] = text;
  for (const [room, m] of Object.entries(table("mess"))) {
    const text = isStr(m) ? m : isStr((m as { text?: unknown } | null)?.text) ? (m as { text: string }).text : null;
    if (text) out.mess[room] = text;
  }
  return out;
}
/** The household's cat file as it stands: read again when it changes, never on every look. */
export function householdCat(env: Record<string, string | undefined> = process.env): HouseholdCat {
  const path = householdFileBeside("cat.json", env.COMMONS_HOUSE?.trim() || null, env);
  if (!path) return NO_HOUSEHOLD;
  let mtime: number;
  try { mtime = statSync(path).mtimeMs; } catch { return NO_HOUSEHOLD; }
  if (householdRead?.path === path && householdRead.mtime === mtime) return householdRead.cat;
  let cat = NO_HOUSEHOLD;
  try { cat = readHouseholdCat(path); } catch { /* a file that won't read: the shared rooms alone */ }
  householdRead = { path, mtime, cat };
  return cat;
}
const spotsIn = (room: string): Spot[] | undefined => householdCat().spots[room] ?? SPOTS[room];
const preyOf = (room: string): string[] | undefined => householdCat().prey[room] ?? PREY[room];
const giftAt = (room: string): string | undefined => householdCat().gift_at[room];
const messIn = (room: string): string | undefined => householdCat().mess[room] ?? MESS[room];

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
// "down to embers", "low flames on the last log", "a steady fire", "a big fire". Whole words only:
// "below", "slowly", "yellow" were warming her to a cold grate.
export const HEARTH_LIT = /\b(embers|low flames|steady fire|big fire|burning|roaring)\b/i;
const TRACE_WARM = 45 * MIN;
const TRACE_GONE: Record<TraceKind, number> = { rest: 4 * 60 * MIN, mess: 6 * 60 * MIN, gift: 8 * 60 * MIN };
const STEPS_MAX = 200;      // a long night of catch-up, then the cat simply is where it is

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const homeDay = (t: number) => new Date(t).toDateString();
const hourOf = (t: number) => new Date(t).getHours();
const night = (t: number) => { const h = hourOf(t); return h >= 23 || h < 6; };
const awake = (m: Mood) => m !== "asleep" && m !== "dozing" && m !== "settled";

export class Cat {
  private state: CatState;

  constructor(private db: Database, private world: CatWorld, private rng: () => number = Math.random,
              start = "commons", now = Date.now()) {
    db.exec("CREATE TABLE IF NOT EXISTS house_cat (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)");
    const row = db.prepare("SELECT data FROM house_cat WHERE id = 1").get() as { data: string } | null;
    this.state = row ? JSON.parse(row.data) as CatState : {
      // She comes in by the front door, and looks around first.
      room: spotsIn(start) ? start : "commons", spot: 0, mood: "watching", with: null,
      since: now, next_at: now + this.between(20, 40), traces: [], last_pet: null, seen: {},
    };
    if (!row) this.save();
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

  /** What someone looking into `room` sees of the cat, or null. Marks the viewer as told her looks today. */
  lineFor(room: string, viewer: string, now = Date.now()): string | null {
    this.advance(now);
    const s = this.state;
    if (s.room !== room) return this.traceLine(room, now);
    const day = homeDay(now);
    const first = s.seen[viewer] !== day;
    if (first) { s.seen[viewer] = day; this.save(); }
    const who = first ? `${NAME}, the house cat (${LOOKS}),` : NAME;
    const spot = this.spot().at;
    const name = (p: string) => (p === viewer ? "you" : cap(p));
    const gift = s.traces.find((t) => t.room === room && t.kind === "gift");
    const also = gift ? ` ${gift.text}.` : "";
    switch (s.mood) {
      case "asleep": return `${who} is asleep ${spot}${this.nearBy(room, viewer)}, curled nose to tail.${also}`;
      case "dozing": return `${who} is curled ${spot}${this.nearBy(room, viewer)}, eyes half shut.${also}`;
      case "washing": return `${who} is ${spot}, washing the white paw.${also}`;
      case "hunting":
        if (s.prey === PAPER) return `${who} is on the kitchen table with both front paws under the morning paper, hunting whatever moves when she does.`;
        return `${who} is crouched ${spot}, tail twitching, stalking ${s.prey ?? "something only she can see"}.`;
      case "watching": {
        const busy = this.world.working(room);
        const w = busy.includes(viewer) ? viewer : busy[0];
        return `${who} sits ${spot}, watching ${w ? `${name(w)} work` : "the door"}.${also}`;
      }
      case "needy": {
        if (!s.with || !this.world.here(room).includes(s.with)) return `${who} sits ${spot}, watching the door.${also}`;
        return `${who} has come to ${name(s.with)}, winding round ${s.with === viewer ? "your" : `${cap(s.with)}'s`} ankles and asking for something she won't name.`;
      }
      case "settled": {
        if (!s.with || !this.world.here(room).includes(s.with)) return `${who} is curled ${spot}, eyes half shut.${also}`;
        return `${who} has settled ${spot}, against ${name(s.with)}, purring.`;
      }
    }
  }

  /** A pet. The cat decides; every outcome is an answer, none is an error. */
  pet(by: string, room: string, now = Date.now()): { here: boolean; text: string; mood?: Mood } {
    this.advance(now);
    const s = this.state;
    if (s.room !== room) {
      const trace = this.traceLine(room, now);
      return { here: false, text: trace ? `${NAME} isn't here. ${trace}` : `${NAME} isn't here.` };
    }
    // Whoever she settled against (or was asking) has gone: she's only curled up now, for the pet as for the look.
    if ((s.mood === "settled" || s.mood === "needy") && (!s.with || !this.world.here(room).includes(s.with))) { s.mood = "dozing"; s.with = null; }
    const crowded = s.last_pet !== null && now - s.last_pet.at < 3 * MIN && s.last_pet.by !== by;
    const inRoom = this.world.here(room).includes(by);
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

  private traceLine(room: string, now: number): string | null {
    const mine = this.state.traces.filter((x) => x.room === room).sort((a, b) => b.at - a.at);
    const t = mine.find((x) => x.kind === "gift") ?? mine[0];
    if (!t) return null;
    if ((t.kind ?? "rest") !== "rest") return `${t.text}.`;
    return `${t.text}, ${now - t.at < TRACE_WARM ? "still warm" : "cold now"}.`;
  }

  private spot(): Spot { return (spotsIn(this.state.room) ?? SPOTS.commons!)[this.state.spot] ?? SPOTS.commons![0]!; }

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

  private trace(room: string, text: string, at: number, kind: TraceKind): void {
    const s = this.state;
    s.traces = [...s.traces.filter((x) => !(x.room === room && (x.kind ?? "rest") === kind)), { room, text, at, kind }].slice(-12);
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
    const here = this.world.here(s.room);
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
      this.trace("kitchen", PAPER_MESS, t, "mess");
      s.prey = null;
    } else if (s.mood === "hunting") {
      if (this.rng() < 0.35) {
        const company = this.world.rooms().filter((r) => spotsIn(r) && !this.world.closed(r) && this.world.here(r).length);
        const to = company.length && this.rng() < 0.5 ? company[Math.floor(this.rng() * company.length)]! : s.room;
        this.trace(to, giftAt(to) ?? GIFTS[Math.floor(this.rng() * GIFTS.length)]!, t, "gift");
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
      const target = this.world.working(s.room)[0] ?? here[0];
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

  private nearBy(room: string, viewer: string): string {
    const n = this.state.near;
    if (!n || !this.world.here(room).includes(n)) return "";
    return n === viewer ? ", near you" : `, near ${cap(n)}`;
  }

  private huntPaper(t: number): boolean {
    const s = this.state;
    if (s.room !== "kitchen") {
      if (this.world.closed("kitchen") || !this.world.rooms().includes("kitchen")) return false;
      this.trace(s.room, this.spot().trace, t, "rest");
      s.room = "kitchen";
    }
    s.spot = PAPER_SPOT;
    this.settleInto("hunting", t, PAPER);
    return true;
  }

  private preyIn(room: string): string | null {
    const options = [...(preyOf(room) ?? [])];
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
      this.trace(from, messIn(from) ?? "Something knocked over", at, "mess");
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
    const open = this.world.rooms().filter((r) => r !== s.room && spotsIn(r) && !this.world.closed(r));
    const pool = why === "needy" || why === "company" ? open.filter((r) => this.world.here(r).length) : open;
    if (!pool.length) return false;
    const weight = (r: string) => {
      const company = this.world.here(r).length > 0;
      let w = why === "away" ? (company ? 0.3 : 2) : 1;
      if (why === "wander" && company) w += 1.5;
      if (why === "needy" && this.world.working(r).length) w += 2;
      if (r === "living" && HEARTH_LIT.test(this.world.crossing(r) ?? "")) w += 2;            // the hearth
      if (spotsIn(r)!.some((sp) => sp.when && h >= sp.when[0] && h < sp.when[1])) w += 1;     // morning light
      return w;
    };
    const to = this.pick(pool.map((r) => [r, weight(r)] as [string, number]));
    // Leaving awake, she sometimes knocks something over on the way out (chaos).
    if (awake(s.mood) && this.rng() < (night(t) ? 0.3 : 0.12)) this.trace(s.room, messIn(s.room) ?? "Something knocked over", t, "mess");
    this.trace(s.room, this.spot().trace, t, "rest");
    const spots = spotsIn(to)!;
    const timely = spots.map((sp, k) => (sp.when && h >= sp.when[0] && h < sp.when[1] ? k : -1)).filter((k) => k >= 0);
    s.room = to;
    s.spot = timely.length && this.rng() < 0.7 ? timely[0]! : Math.floor(this.rng() * spots.length);
    if (why === "needy") {
      s.with = this.world.working(to)[0] ?? this.world.here(to)[0] ?? null;
      this.settleInto("needy", t);
    } else if (why === "company") {
      const people = this.world.here(to);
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

  private save(): void {
    this.db.prepare("INSERT INTO house_cat (id, data) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data")
      .run(JSON.stringify(this.state));
  }
}
