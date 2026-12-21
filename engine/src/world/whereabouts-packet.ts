/**
 * Where each of us stands, for the headset to draw (the on-foot engine half). The rule is verbatim (the human behind this repository):
 * "it doesn't hurt to SEE where each sibling is. Just not what they're doing. If they're in their room, I should have to enter to
 * see what's going on, that's the point of knock."
 *
 * So a row is who and where and nothing else: `{actor, room, place}`, the engine's own Spot, since a place id is only unique within
 * its room. No asleep flag, no times, no rev, never a place's words. Someone in a room whose door is shut is shown at that door's outside spot with `behind: <room>`,
 * never the spot inside; a room with two doors gives the lowest label, so which door they're near says nothing either. A shut room
 * with no way out shows nobody, rather than the inside. A name the engine holds no body for has no row, whatever a channel says.
 * A row in the open may also carry the way that body took (trails.ts: `steps`, a count, and `trail`, the last spots it
 * stood on), still who and where and no times; a row behind a door never does.
 *
 * The file (`WhereaboutsFile`) is the transport: written whole, tmp then rename, only when the walkers changed, with `version` up
 * one each write and carried on from the file across a restart. daemon-world writes it after every commit and once at start when
 * COMMONS_WORLD_WHEREABOUTS names it; unset, there's no file. Reading the snapshot moves no one and writes nothing.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { neighbours, readWalk, type Rules, type Spot } from "../../../interaction/whereabouts.ts";
import type { Trails } from "./trails.ts";

/** `steps` and `trail` (trails.ts) are on a row in the open when the writer was handed the trails; never on a row behind a door. */
export type WalkerRow = { actor: string; room: string; place: string; behind?: string; steps?: number; trail?: Spot[] };
export type WhereaboutsSnapshot = { type: "whereabouts"; walkers: WalkerRow[] };
export type WhereaboutsPacket = WhereaboutsSnapshot & { version: number };
type Seen = Pick<Rules, "everyone" | "isClosed" | "walks">;

const label = (s: Spot) => `${s.room}/${s.place}`;

/** The walk that is the house's own halls: a room's door into the house opens onto it. */
const HALLS = "halls";

/** A room's door, from the outside: the lowest-labelled spot outside it that a place inside it leads to, a hall's before any other.
 *  A room may also open onto the water or the grounds (the river onto the dory, the trailhead onto the west gate); a body behind
 *  its closed door stands in the house, where the headset can draw it. Null if the room leads nowhere. */
export function doorOutside(walks: string, room: string): Spot | null {
  const places = Object.keys(readWalk(walks, room)?.places ?? {});
  const out = places.flatMap((p) => neighbours(walks, { room, place: p })).filter((n) => n.room !== room);
  const hallFirst = (s: Spot) => (s.room === HALLS ? 0 : 1);
  out.sort((a, b) => hallFirst(a) - hallFirst(b) || (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0));
  return out[0] ?? null;
}

export function walkersOf(rules: Seen, walks: string = rules.walks, trails?: Trails): WalkerRow[] {
  const doors = new Map<string, Spot | null>();
  const rows: WalkerRow[] = [];
  for (const { name, at } of rules.everyone()) {
    if (!rules.isClosed(at.room)) { rows.push({ actor: name, room: at.room, place: at.place, ...(trails ? trails.of(name) : {}) }); continue; }
    if (!doors.has(at.room)) doors.set(at.room, doorOutside(walks, at.room));
    const door = doors.get(at.room);
    if (door) rows.push({ actor: name, room: door.room, place: door.place, behind: at.room });
  }
  return rows; // everyone() is sorted by name
}

export function whereaboutsSnapshot(rules: Seen): WhereaboutsSnapshot {
  return { type: "whereabouts", walkers: walkersOf(rules) };
}

export class WhereaboutsFile {
  private last: string | null = null;
  private version = 0;
  constructor(readonly file: string) {
    try {
      if (existsSync(file)) {
        const p = JSON.parse(readFileSync(file, "utf8"));
        if (Number.isInteger(p?.version) && p.version > 0) this.version = p.version;
        if (Array.isArray(p?.walkers)) this.last = JSON.stringify(p.walkers);
      }
    } catch { /* a broken file is rewritten at the next publish, from version 1 or whatever it held */ }
  }
  /** Write the file if the walkers changed. True if it wrote. */
  publish(rules: Seen, trails?: Trails): boolean {
    const walkers = walkersOf(rules, rules.walks, trails);
    const key = JSON.stringify(walkers);
    if (key === this.last) return false;
    const packet: WhereaboutsPacket = { type: "whereabouts", version: this.version + 1, walkers };
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(packet, null, 1) + "\n", { mode: 0o644 });
    renameSync(tmp, this.file);
    this.version = packet.version;
    this.last = key;
    return true;
  }
}
