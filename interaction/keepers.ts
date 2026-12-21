/**
 * Who keeps each room, as the house reads it: the household's word, never the base's.
 * Earlier, every base walk file stamped an `owner`, so a stranger's house was kept
 * by us. Now the base names nobody; a household names its rooms' keepers in its house file:
 *
 *   { "household": { ..., "rooms": { "kitchen": { "keeper": ["ellis", "wren"] }, ... } } }
 *
 * inside the household block, because a top-level `rooms` in that file is the daemon's list of chat rooms (daemon.ts
 * seedHouseRooms). A room may have several keepers; a room nobody names is kept by nobody, which is the normal case in a new house.
 *
 * The house file: the running household's (COMMONS_HOUSE); else engine/house.json beside the walks' tree, as a checkout keeps it;
 * else, only when no walks are named, this checkout's own. A copy of the walks with no house beside it has no household, so it is
 * kept by nobody: a made-up or stranger's house never borrows ours. Read again only when that file changes.
 *
 * A room the base has renamed (base/room-renames.json) is read through the map: a house file written before the
 * rename still says `den`, and its keepers keep `library`. The household's own file is never rewritten for it. Asked by an old
 * id, the answer is the room's under its newest one.
 */
import { baseHouseOf } from "./base-house.ts";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { householdRenamesBeside, houseRenames, resolveId } from "./room-renames.ts";

const OWN = join(import.meta.dir, "..", "engine", "house.json");
const NAME = /^[a-z0-9-]{1,40}$/;

/** The house file a running house reads its household from. `house` is the file a world was opened with, which comes first
 *  (a world given its house in its own env, not the process's, must keep by that house); null means it was
 *  opened with none named, so the environment isn't asked. */
export type HouseFrom = { walks?: string; env?: Record<string, string | undefined>; house?: string | null;
  /** The household's renames file, as the world chose it (core.householdRenames), or null for none; left out: by the rule. */
  renames?: string | null };
export function houseFile(o: HouseFrom = {}): string | null {
  if (typeof o.house === "string" && o.house) return o.house;
  const env = o.house === null ? {} : (o.env ?? process.env);
  if (env.COMMONS_HOUSE) return env.COMMONS_HOUSE;
  if (o.walks) { const near = baseHouseOf(o.walks).household; try { statSync(near); return near; } catch { return null; } }
  return OWN;
}

const cache = new Map<string, { stamp: string; rooms: Record<string, string[]> }>();

/** The house's renames: the base's for the walks' own tree (base/ beside godot/data/walk, or this checkout's), with the household's
 *  beside the house file laid over it (interaction/room-renames.ts houseRenames). No house file, no household map. */
const renamesFor = (o: HouseFrom) => {
  return houseRenames({ ...(o.walks ? { walks: o.walks } : {}), household: o.renames !== undefined ? o.renames : householdRenamesBeside(houseFile(o), o.house === null ? {} : (o.env ?? process.env)) });
};

/** Every room the household keeps, each to its keepers (names only; anything else in the file is left alone and said nothing of),
 *  keyed by each room's newest id. A file naming a room under both its old and new ids keeps everyone either names. */
export function keptRooms(o: HouseFrom = {}): Record<string, string[]> {
  const written = writtenRooms(o), r = renamesFor(o), out: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(written)) {
    const now = resolveId(id, r);
    out[now] = [...new Set([...(out[now] ?? []), ...list])];
  }
  return out;
}

/** The rooms as the house file writes them, by the ids it was written with. */
function writtenRooms(o: HouseFrom): Record<string, string[]> {
  const f = houseFile(o);
  if (!f) return {};
  let stamp = "";
  try { const s = statSync(f); stamp = `${s.mtimeMs}:${s.size}`; } catch { return {}; }
  const had = cache.get(f);
  if (had && had.stamp === stamp) return had.rooms;
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(f, "utf8"))?.household?.rooms; } catch { raw = undefined; }
  const rooms: Record<string, string[]> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [id, r] of Object.entries(raw as Record<string, any>)) {
      const k = r?.keeper;
      const list = (Array.isArray(k) ? k : typeof k === "string" ? [k] : []).filter((n: unknown): n is string => typeof n === "string" && NAME.test(n));
      if (list.length) rooms[id] = list;
    }
  }
  cache.set(f, { stamp, rooms });
  return rooms;
}

/** Who keeps one room: the household's list, or none. */
export function keepersOf(room: string, o: HouseFrom = {}): string[] {
  return keptRooms(o)[resolveId(room, renamesFor(o))] ?? [];
}
