/**
 * The way on foot from where you stand to a named room, read from the walk files: the ways to take, in order, for carry to
 * walk one real step at a time (the human behind this repository: "My acceptance of keeping the chat seperated is conditioned on the
 * walk-to-a-room requirement."; getting there is one call, so the room rule gets used and not worked
 * around). This only plans. It takes no step, asks the world nothing, and knows nothing of doors being open or shut: a closed
 * door is the world's to refuse when the step is asked, and the walk stops there and says so.
 *
 * Fewest steps, with one rule above that: it doesn't cut through a room that is someone else's own to save steps. A room is
 * someone's own when it is their home (homes.json) and they keep its walk (the walk file's owner). That is the world's own
 * rule for whose door it is (whereabouts.ts owns), narrowed by the keeper, so the Commons, where the person's body comes in, is
 * nobody's bedroom. Where a room of someone else's is the only way on foot, the plan ends at the last place before it and says
 * whose room is next (`before`); `through: true` plans on through it, when the walker has said to.
 *
 * Your own room and the room you're going to are never "someone else's" here: going into a room is what you asked for. And
 * only going into a room counts: walking on out of one you're already standing in is leaving it, not cutting through.
 */
import type { Spot } from "./whereabouts.ts";
import { listWalks, readWalk } from "./walks.ts";
import { keepersOf } from "./keepers.ts";

const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;
/** Entering someone else's own room costs more than any walk round it could: the house has under two hundred places. */
const THROUGH_COST = 10_000;

type WalkFile = { room?: string; owner?: string; start?: string; places?: Record<string, { name?: string; ways?: Record<string, string>; approach?: boolean }> };
export type Planned = {
  ok: true;
  /** The ways to take, by label, each read at the place the one before it reaches. Empty when you're already in the room. */
  ways: string[];
  /** The places those ways reach, in order; the last is where the plan ends. */
  places: Spot[];
  /** The room asked for, by its walk's name. */
  room: string;
  /** Set when the plan ends short of the room: the only way on goes into this room, which is this person's own. */
  before?: { room: string; owner: string };
  /** Rooms of someone else's own that the plan passes through (only with `through`). */
  through: { room: string; owner: string }[];
};
export type Route = Planned | { ok: false; why: string };

const key = (s: Spot) => `${s.room}/${s.place}`;

/** Every walk in the folder (base + household layer), by room. */
function walksIn(dir: string): Map<string, WalkFile> {
  const out = new Map<string, WalkFile>();
  for (const room of listWalks(dir)) {
    const w = readWalk(dir, room);
    if (w && typeof w === "object" && w.places && typeof w.places === "object") out.set(room, w);
  }
  return out;
}

/** The room a walker means: a walk's own name ("kitchen", "the kitchen"), or a person whose home it is ("ellis": the library).
 *  A person's name gives their room, never where they are. */
export function roomNamed(walks: string, homes: Record<string, string>, asked: string): string | null {
  const all = walksIn(walks);
  const said = asked.trim().toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, "-");
  if (all.has(said)) return said;
  const home = Object.hasOwn(homes, said) ? homes[said]!.split("/")[0]! : null;
  return home && all.has(home) ? home : null;
}

export function routeTo(o: { walks: string; from: Spot; room: string; walker: string; homes: Record<string, string>; through?: boolean }): Route {
  const all = walksIn(o.walks);
  if (!all.has(o.room)) return { ok: false, why: `there's no walk called "${o.room}". Walkable: ${[...all.keys()].join(", ") || "none"}.` };
  if (!all.get(o.from.room)?.places?.[o.from.place]) return { ok: false, why: `${key(o.from)} isn't a place in the walks, so there's no way on from it to plan` };
  // A named destination can have a walk-in approach. Keep taking real steps until the walker reaches it.
  const arrived = (spot: Spot) => spot.room === o.room && !all.get(spot.room)?.places?.[spot.place]?.approach;
  if (arrived(o.from)) return { ok: true, ways: [], places: [], room: o.room, through: [] };

  // Whose own room each room is, if anyone's but the walker's.
  const ownerOf = new Map<string, string>();
  for (const [name, home] of Object.entries(o.homes)) {
    const room = home.split("/")[0]!;
    // Whose own room: a keeper of it who lives there (the household's word, interaction/keepers.ts; never the base's).
    // A room the walker keeps too is no one else's to her (Wren and Zorblet both keep the den).
    const keeps = keepersOf(room, { walks: o.walks });
    if (name !== o.walker && keeps.includes(name) && !keeps.includes(o.walker)) ownerOf.set(room, name);
  }
  const others = (room: string) => (room !== o.room ? ownerOf.get(room) : undefined);

  // Fewest steps, after fewest rooms of someone else's entered. The house is small: a plain scan for the nearest is enough.
  type Node = { at: Spot; cost: number; via: string | null; label: string | null };
  const seen = new Map<string, Node>([[key(o.from), { at: o.from, cost: 0, via: null, label: null }]]);
  const done = new Set<string>();
  let end: Node | null = null;
  for (;;) {
    let cur: Node | null = null;
    for (const [k, n] of seen) if (!done.has(k) && (!cur || n.cost < cur.cost)) cur = n;
    if (!cur) break;
    done.add(key(cur.at));
    if (arrived(cur.at)) { end = cur; break; }
    const ways = all.get(cur.at.room)!.places![cur.at.place]?.ways ?? {};
    for (const [label, to] of Object.entries(ways)) {
      const far = to.match(ELSEWHERE);
      const next: Spot = far ? { room: far[1]!, place: far[2]! } : { room: cur.at.room, place: to };
      if (!all.get(next.room)?.places?.[next.place]) continue; // not a place: a way out of the walked world ("@out"), which nobody steps off, or a walk file's fault
      const entering = next.room !== cur.at.room && others(next.room) !== undefined;
      const cost = cur.cost + 1 + (entering ? THROUGH_COST : 0);
      const had = seen.get(key(next));
      if (!had || cost < had.cost) seen.set(key(next), { at: next, cost, via: key(cur.at), label });
    }
  }
  if (!end) return { ok: false, why: `there's no way on foot from ${key(o.from)} to ${o.room}` };

  const steps: { label: string; to: Spot; from: Spot }[] = [];
  for (let n: Node = end; n.via !== null; n = seen.get(n.via)!) steps.unshift({ label: n.label!, to: n.at, from: seen.get(n.via)!.at });
  const through: { room: string; owner: string }[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const owner = s.to.room !== s.from.room ? others(s.to.room) : undefined;
    if (owner === undefined) continue;
    // The only way on goes into someone else's own room. Without the walker's word the plan ends at its door.
    if (!o.through) return { ok: true, ways: steps.slice(0, i).map((x) => x.label), places: steps.slice(0, i).map((x) => x.to), room: o.room, before: { room: s.to.room, owner }, through: [] };
    through.push({ room: s.to.room, owner });
  }
  return { ok: true, ways: steps.map((x) => x.label), places: steps.map((x) => x.to), room: o.room, through };
}
