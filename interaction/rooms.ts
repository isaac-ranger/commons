/**
 * One walk-to-channel table for the house (godot/data/rooms.json).
 *
 * The world speaks walk ids; messaging speaks channel ids. Every walk in godot/data/walk/<room>.json
 * maps to a channel id or null, with an injective inverse check so no two walks can claim one channel.
 *
 * The base's table addresses each room's talk by the room's own walk id, so a new house's talk is the river's, the trailhead's.
 * A household whose talk is older keeps its own addresses in a rooms.json beside its house file (household-files.ts):
 * its `walks` replace the base's one by one and its `outside_walks` add, so a walk the
 * base adds later still has its talk, and every old message id still resolves. Every reader of the table asks loadRoomsMap with
 * the household's file (householdRoomsFile), so a page, the door and the rail never disagree about which talk a room has.
 */
import { baseHouse } from "./base-house.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { householdFileBeside } from "./household-files.ts";
import { readWalk } from "./walks.ts";

const ID = /^[a-z][a-z0-9-]{0,63}$/;

export interface RoomsMap {
  about?: string;
  walks: Record<string, string | null>;
  outside_walks: Record<string, string>;
  inverse: Record<string, string>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function parseRoomsMap(input: unknown): RoomsMap {
  if (!isRecord(input) || !isRecord(input.walks)) {
    throw new Error("Invalid rooms map: missing walks object.");
  }
  const walks: Record<string, string | null> = Object.create(null);
  const inverse: Record<string, string> = Object.create(null);
  for (const [walk, channel] of Object.entries(input.walks)) {
    if (!ID.test(walk)) throw new Error(`Invalid walk id "${walk}" in rooms map.`);
    if (channel !== null) {
      if (typeof channel !== "string" || !ID.test(channel)) {
        throw new Error(`Invalid channel id ${JSON.stringify(channel)} for walk "${walk}".`);
      }
      if (Object.hasOwn(inverse, channel)) {
        throw new Error(`Duplicate channel "${channel}" in rooms map ("${inverse[channel]}" and "${walk}").`);
      }
      inverse[channel] = walk;
    }
    walks[walk] = channel;
  }
  const outside_walks: Record<string, string> = Object.create(null);
  if (input.outside_walks !== undefined) {
    if (!isRecord(input.outside_walks)) throw new Error("Invalid outside_walks in rooms map.");
    for (const [channel, why] of Object.entries(input.outside_walks)) {
      if (!ID.test(channel) || typeof why !== "string" || !why.trim()) {
        throw new Error(`Invalid outside_walks entry for "${channel}".`);
      }
      if (Object.hasOwn(inverse, channel)) {
        throw new Error(`Channel "${channel}" in outside_walks is already mapped to walk "${inverse[channel]}".`);
      }
      outside_walks[channel] = why.trim();
    }
  }
  return {
    ...(typeof input.about === "string" ? { about: input.about } : {}),
    walks,
    outside_walks,
    inverse,
  };
}

/** The household's own rooms table: rooms.json beside its house file (COMMONS_HOUSE), or beside its walk folder; null for none. */
export function householdRoomsFile(house: string | null, env: Record<string, string | undefined> = process.env): string | null {
  return householdFileBeside("rooms.json", house, env);
}

/** The table at `path` (the base's), with the household's file laid over it when one is named: its walks replace, its outside_walks
 *  add, and the result is checked whole (no two walks may claim one channel, after the overlay as before it). */
export function loadRoomsMap(path: string = baseHouse().rooms, household: string | null = null): RoomsMap {
  const base = JSON.parse(readFileSync(path, "utf8"));
  if (!household) return parseRoomsMap(base);
  const own = JSON.parse(readFileSync(household, "utf8"));
  if (!isRecord(own) || (own.walks !== undefined && !isRecord(own.walks)) || (own.outside_walks !== undefined && !isRecord(own.outside_walks)))
    throw new Error(`Invalid household rooms table at ${household}: walks and outside_walks are maps.`);
  if (!isRecord(base) || !isRecord(base.walks)) return parseRoomsMap(base);
  return parseRoomsMap({
    ...base,
    walks: { ...base.walks, ...((own.walks as Record<string, unknown>) ?? {}) },
    outside_walks: { ...(isRecord(base.outside_walks) ? base.outside_walks : {}), ...((own.outside_walks as Record<string, unknown>) ?? {}) },
  });
}

export function channelForWalk(map: RoomsMap, walk: string): string | null {
  return Object.hasOwn(map.walks, walk) ? map.walks[walk]! : null;
}

export function walkForChannel(map: RoomsMap, channel: string): string | null {
  return Object.hasOwn(map.inverse, channel) ? map.inverse[channel]! : null;
}

export function walkChannels(map: RoomsMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [walk, channel] of Object.entries(map.walks)) {
    if (channel !== null) out[walk] = channel;
  }
  return out;
}

/** Human-facing walk-to-channel map (the VR bridge and the person's browser chat): omits walks marked out_of_humans_way,
 *  and skips any walk whose file is missing, unreadable, or malformed with a warning so other rooms stay available. */
export function humanWalkChannels(
  map: RoomsMap,
  walksDir: string = baseHouse().walks,
  warn: (message: string) => void = (m) => console.error(m),
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [walk, channel] of Object.entries(map.walks)) {
    if (channel === null) continue;
    const walkFile = join(walksDir, `${walk}.json`);
    let doc: unknown = null;
    try {
      doc = readWalk(walksDir, walk);
    } catch {
      doc = null;
    }
    if (!isRecord(doc)) {
      warn(`rooms: walk "${walk}" is unreadable at ${walkFile}; leaving "${channel}" out of the human room map.`);
      continue;
    }
    if (doc.out_of_humans_way !== undefined && typeof doc.out_of_humans_way !== "boolean") {
      warn(`rooms: walk "${walk}" has malformed out_of_humans_way; leaving "${channel}" out of the human room map.`);
      continue;
    }
    if (doc.out_of_humans_way === true) continue;
    out[walk] = channel;
  }
  return out;
}
