/**
 * The house's map of renamed rooms and places:
 * one reader that everyone calls, so a walk overlay, a things file, the told-once receipt and the store all agree on what an
 * old id is now.
 *
 *   base/room-renames.json   { "about": "...", "renames": { "den": "library", "upriver/mast-road": "upriver/gauge-bridge" } }
 *
 * A key without "/" is a room: every "old/<place>" becomes "new/<place>". A key with "/" is one place, written in its room's
 * id as it was when the line was added. Append-only, so chains are normal over the years ("den" -> "library", later
 * "library" -> something else): an id is resolved to the end of its chain. A cycle can't be resolved, so its entries are
 * left out and named in `problems`. A name once given is never reused for something else. No file, no renames.
 * A map that breaks these rules is said plainly in `problems`, and the broken entries are left out; it never throws.
 */
import { baseHouse, baseHouseOf } from "./base-house.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { householdFileBeside } from "./household-files.ts";

export type Renames = { rooms: Record<string, string>; places: Record<string, string>; problems: string[] };
const EMPTY: Renames = { rooms: {}, places: {}, problems: [] };
const ROOM = /^[a-z0-9][a-z0-9-]{0,63}$/, PLACE = /^[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9-]{0,63}$/;
export const RENAMES_FILE = join(import.meta.dir, "..", "base", "room-renames.json");

const cache = new Map<string, { stamp: string; value: Renames }>();

/** The map, from `file` (default this checkout's base/room-renames.json). Read again only when the file changes. */
export function readRenames(file: string = RENAMES_FILE): Renames {
  if (!existsSync(file)) return EMPTY;
  const s = statSync(file), stamp = `${s.mtimeMs}:${s.size}`, had = cache.get(file);
  if (had && had.stamp === stamp) return had.value;
  const problems: string[] = [];
  const value = build(entriesOf(file, "the renames file", problems), problems);
  cache.set(file, { stamp, value });
  return value;
}

/** A map file's lines as written, in file order; a file that can't be read or isn't a map is said in `problems` and gives none. */
function entriesOf(file: string, whose: string, problems: string[]): [string, unknown][] {
  let raw: any;
  try { raw = JSON.parse(readFileSync(file, "utf8"))?.renames; } catch (e) { problems.push(`${whose} can't be read: ${(e as Error).message}`); }
  if (raw !== undefined && (typeof raw !== "object" || raw === null || Array.isArray(raw))) { problems.push(`${whose}: \`renames\` isn't a map of old id to new id`); raw = {}; }
  return Object.entries<unknown>(raw ?? {});
}

/** Lines to a map: each sorted into rooms or places, then every circle cut (within a map, then through both). */
function build(entries: [string, unknown][], problems: string[]): Renames {
  const rooms: Record<string, string> = {}, places: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string") { problems.push(`${k}: its new id isn't a string`); continue; }
    if (ROOM.test(k) && ROOM.test(v)) rooms[k] = v;
    else if (PLACE.test(k) && PLACE.test(v)) places[k] = v;
    else problems.push(`${k} -> ${v}: a room renames to a room, a room/place to a room/place`);
  }
  // A cycle (a -> b -> a) has no end to resolve to: leave out every entry on it, and say so.
  // Only the circle itself is left out (pump -> tap, tap -> spout, spout -> tap lost the valid pump -> tap when
  // pump was listed first). A rename that only leads into a circle is kept.
  for (const m of [rooms, places]) for (const start of Object.keys(m)) {
    if (m[start] === undefined) continue;
    const path: string[] = [start]; let at = m[start];
    while (at !== undefined && !path.includes(at)) { path.push(at); at = m[at]; }
    if (at === undefined) continue;
    const circle = path.slice(path.indexOf(at));
    problems.push(`${circle.join(" -> ")} -> ${at}: these renames go round in a circle, so they are left out`);
    for (const k of circle) delete m[k];
  }
  // A loop that runs through both maps (dock -> wharf, then wharf/tap -> dock/tap) is no cycle in either alone. Any
  // such loop takes at least one place step, so resolving from each place key finds them all. Only the loop itself is cut: of the
  // place redirects on it, the newest in the file (append-only, so the one that closed it) is left out and named. A redirect that
  // only led into the loop (dock/pump -> dock/tap) is kept, and the room renames keep working everywhere.
  const order = Object.keys(places);
  for (let changed = true; changed;) {
    changed = false;
    for (const start of Object.keys(places)) {
      const path: string[] = [], seen = new Map<string, number>(); let at = start;
      while (!seen.has(at)) { seen.set(at, path.length); path.push(at); const next = stepOnce(at, rooms, places); if (next === at) break; at = next; }
      if (!seen.has(at) || stepOnce(at, rooms, places) === at) continue;
      const loop = path.slice(seen.get(at)!), onLoop = loop.filter((x) => places[x] !== undefined);
      const cut = onLoop.sort((x, y) => order.indexOf(y) - order.indexOf(x))[0]!;
      problems.push(`${cut} -> ${places[cut]}: with the room renames it leads back round (${[...loop, at].join(" -> ")}), so this place redirect is left out`);
      delete places[cut]; changed = true; break;
    }
  }
  return { rooms, places, problems };
}

/** The map a house reads, with what it was made from: `hash` names its content (the store keeps it in meta), `files` the files read. */
export type HouseRenames = Renames & { hash: string; files: string[] };

/** The household's own map file, by one rule for every reader
 *  (core beside the house and notices by the variable once put Ellis in two rooms): asked on the process's env while a world is open, that
 *  world's choice (holdHouseholdRenames); else the one COMMONS_HOUSEHOLD_RENAMES names, else
 *  room-renames.json beside the house file, else beside the household's walk folder (COMMONS_HOUSEHOLD_WALKS; the walk reader asks the same), else none. */
/** The open world's choice of household map, held for as long as it is open (daemon-world), or null with no world holding one.
 *  A reader loaded with no core in hand (the kept kind, agent-frame's allThings) asks the process's own env, and hears this first,
 *  a map or none. Never written into process.env: a variable outlives its world, and leaked between files. */
/* Kept on globalThis under a registered symbol, not in this module: kinds are bundled at boot (core.ts loadKinds, Bun.build with
 * no externals), each with its own copy of this file, and every copy must hear the one open world. */
const HELD = Symbol.for("commons.world.household-renames");
const heldNow = (): { file: string | null } | null => ((globalThis as any)[HELD] as { file: string | null } | undefined) ?? null;
export function holdHouseholdRenames(file: string | null): () => void {
  const mine = { file };
  (globalThis as any)[HELD] = mine;
  return () => { if ((globalThis as any)[HELD] === mine) delete (globalThis as any)[HELD]; };
}

export function householdRenamesBeside(house: string | null, env: Record<string, string | undefined> = process.env): string | null {
  // A reader on the process's own env, while a world is open, reads that world's choice: a map or none.
  const held = env === process.env ? heldNow() : null;
  if (held) return held.file;
  if (env.COMMONS_HOUSEHOLD_RENAMES) return env.COMMONS_HOUSEHOLD_RENAMES;
  return householdFileBeside("room-renames.json", house, env);
}

/** The household's map for a reader that asks the environment: the same rule, with COMMONS_HOUSE as the house file. */
export function householdRenamesFile(env: Record<string, string | undefined> = process.env): string | null {
  return householdRenamesBeside(env.COMMONS_HOUSE ?? null, env);
}

const stampOf = (f: string | null) => { if (!f) return "-"; try { const s = statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "missing"; } };
const houseCache = new Map<string, { stamp: string; value: HouseRenames }>();

/** The ids the base's walks have now: every room with a walk file, and every room/place in one. A rename may not start from any of
 *  them ("den" -> "library" beside a live room `den` hands the den library's walk, and nothing says so). */
function liveIds(walks: string): Set<string> {
  const live = new Set<string>();
  let files: string[] = [];
  try { files = readdirSync(walks).filter((f) => f.endsWith(".json") && !f.endsWith(".fixtures.json")); } catch { return live; }
  for (const f of files) {
    let j: any; try { j = JSON.parse(readFileSync(join(walks, f), "utf8")); } catch { continue; }
    if (!j || typeof j !== "object" || !j.places || typeof j.places !== "object") continue;
    const room = f.slice(0, -".json".length);
    live.add(room);
    for (const p of Object.keys(j.places)) live.add(`${room}/${p}`);
  }
  return live;
}

/** The map a house reads: the base's (base/room-renames.json, found from the walks the world opened, as core.ts finds it) with the
 *  household's laid over it. One door for every reader (seven readers, five finding the file by hand).
 *  - household: its room-renames.json, null for none (a base-only read: a stamp of what ships), or left out to ask the environment
 *    (householdRenamesFile: COMMONS_HOUSEHOLD_RENAMES, else beside COMMONS_HOUSE, else beside COMMONS_HOUSEHOLD_WALKS's folder).
 *  - The base wins a key both maps write, and the household's line is named in `problems`.
 *  - A line whose old id is a live room or room/place in the base's walks is left out and named, in either map.
 *    Only the base's walks are asked: a household's own walk files may still carry an old id, and are read through the map.
 *  - Circles are cut over the merged map, so a household line can't close a loop against a base line.
 *  - hash: with no household file, the base file's own (what renames-at-open keeps); with one, both files' bytes. */
export function houseRenames(o: { walks?: string; household?: string | null; env?: Record<string, string | undefined> } = {}): HouseRenames {
  const walks = o.walks ?? baseHouse().walks;
  const base = baseHouseOf(walks).renames;
  const household = o.household === undefined ? householdRenamesFile(o.env) : o.household;
  const ours = household && existsSync(household) ? household : null;
  const key = `${walks}\n${base}\n${ours ?? ""}`;
  // The guard reads every base walk file, so the stamp is each one's (a walk edited in place to add a rename's source
  // left the cached rename live while the folder's own stamp stood still).
  let walkFiles: string[] = [];
  try { walkFiles = readdirSync(walks).filter((f) => f.endsWith(".json") && !f.endsWith(".fixtures.json")).sort(); } catch {}
  const stamp = `${stampOf(base)}|${stampOf(ours)}|${walkFiles.map((f) => `${f}:${stampOf(join(walks, f))}`).join(",")}`, had = houseCache.get(key);
  if (had?.stamp === stamp) return had.value;
  const problems: string[] = [], files: string[] = [];
  const baseLines = existsSync(base) ? (files.push(base), entriesOf(base, "the base's renames file", problems)) : [];
  const ourLines = ours ? (files.push(ours), entriesOf(ours, "the household's renames file", problems)) : [];
  const live = liveIds(walks), merged: [string, unknown][] = [], taken = new Set<string>();
  const lay = (lines: [string, unknown][], whose: string) => {
    for (const [k, v] of lines) {
      if (live.has(k)) { problems.push(`${k} -> ${String(v)} (${whose}): ${k} is a live ${k.includes("/") ? "place" : "room"} in the base's walks, so this rename is left out`); continue; }
      if (taken.has(k)) { problems.push(`${k} -> ${String(v)} (${whose}): the base already renames ${k}, and the base's line is kept`); continue; }
      taken.add(k); merged.push([k, v]);
    }
  };
  lay(baseLines, "the base's"); lay(ourLines, "the household's");
  const map = build(merged, problems);
  const h = createHash("sha256");
  if (existsSync(base)) h.update(readFileSync(base));
  if (ours) h.update("\0household\0").update(readFileSync(ours));
  const value: HouseRenames = { ...map, hash: h.digest("hex").slice(0, 16), files };
  houseCache.set(key, { stamp, value });
  return value;
}

/** One step: the place's own rename if it has one, else its room's (a bare room id: the room's). */
function stepOnce(now: string, rooms: Record<string, string>, places: Record<string, string>): string {
  const slash = now.indexOf("/");
  if (slash < 0) return rooms[now] ?? now;
  if (places[now] !== undefined) return places[now]!;
  const room = now.slice(0, slash);
  return `${rooms[room] ?? room}/${now.slice(slash + 1)}`;
}

/** An id as it is now: a room ("den" -> "library"), or a room/place or room/thing id ("den/window-seat" ->
 *  "library/window-seat"; "upriver/mast-road" -> "upriver/gauge-bridge"). An id the map doesn't name comes back as it was. */
export function resolveId(id: string, r: Renames = readRenames()): string {
  // Each step tries the place's own rename first (its key is written in the room's id as it was then), then the room's; until
  // nothing changes, which is the end of the chain (dock/tap -> dock/spout, later dock -> wharf, is wharf/spout).
  // Cycles were left out at read, so this ends; the bound only guards a map changed under it, and it allows every entry once.
  let now = id;
  const bound = Object.keys(r.rooms).length + Object.keys(r.places).length + 1;
  for (let i = 0; i <= bound; i++) {
    const next = stepOnce(now, r.rooms, r.places);
    if (next === now) return now;
    now = next;
  }
  return now;
}

/** Every id the base has had for this one, other than its newest: what a receipt or a save written before a rename holds. Asked
 *  with an old id, the answer is about its newest, so it includes the id asked. */
export function oldIdsOf(id: string, r: Renames = readRenames()): string[] {
  const now = resolveId(id, r), found = new Set<string>([now]), todo = [now];
  // Walk the map backwards from the newest id: rooms renamed into this one's room, places renamed into this one, to the start.
  while (todo.length) {
    const x = todo.pop()!, slash = x.indexOf("/");
    const room = slash < 0 ? x : x.slice(0, slash), tail = slash < 0 ? null : x.slice(slash + 1);
    for (const [k, v] of Object.entries(r.rooms)) if (v === room) { const y = tail === null ? k : `${k}/${tail}`; if (!found.has(y)) { found.add(y); todo.push(y); } }
    if (tail !== null) for (const [k, v] of Object.entries(r.places)) if (v === x && !found.has(k)) { found.add(k); todo.push(k); }
  }
  found.delete(now);
  return [...found].filter((x) => resolveId(x, r) === now).sort();
}
