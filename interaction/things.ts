/**
 * Everything placed in the house, as the house reads it (docs/things.md): the base's things, then a
 * household's own laid over them, as one list. Nothing else reads a things file directly, so a thing is known in one place.
 *
 *   the base        base/things.json in this checkout: what the house itself has
 *   a household's   COMMONS_THINGS (a file), or things.json beside the house file (COMMONS_HOUSE). It never ships with the base.
 *
 * A household record is a `house-thing/1` record (base/schema/house-thing-1.schema.json):
 *   - a new id adds a thing;
 *   - the id of one of the base's things is laid over it, field by field: say only what differs (move the noticeboard with `at`),
 *     and so not its kind. A field that holds fields of its own (`keeps`, `says`) is laid over one level down: write
 *     `keeps.example` and the place's cap, its words and everything else still follow the base through every update. Below that a
 *     value is one value: an example, a list or a band of words replaces the base's whole, so nothing of the kit's thing shows
 *     through a household's own. `null` is a value too (`"example": null`: ours begins empty), and not the same as saying nothing.
 *     Where a household writes a thing's plain `detail`, the base's seasonal detail is outranked and only the seasons the household
 *     wrote remain, in whatever order its rows come;
 *   - `"gone": true` takes one of the base's things out of this household's house;
 *   - an id the base retired into another record (base/plan-links.json: the garage's plan "shelves" is now its "shelves-west") is
 *     laid over the record it became, so a household saved before the link keeps its thing where it was.
 * A record that isn't a thing (no id, no kind) is left out and named in `problems`, and so is a file that can't be read. The
 * house still stands on what could be read: a household's typing mistake is said plainly and never empties a room.
 */
import { baseHouse, baseHouseOf } from "./base-house.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { householdFileBeside } from "./household-files.ts";
import { houseRenames, householdRenamesBeside, resolveId } from "./room-renames.ts";

const ROOT = join(import.meta.dir, "..");
export type Thing = { id: string; kind: string; room?: string | null; floor?: number; at?: [number, number]; y?: number; name?: string; detail?: string; from?: string; [more: string]: unknown };
/** `retired`: ids the base retired into another record (base/plan-links.json), each to the id it became, so a look or a saved
 *  relationship naming the old id still reaches the thing. */
/** A room's own record in the base's file ("thing zero": what the room says of itself, docs/door-words.md). */
export type RoomRecord = { id: string; glance?: string | string[]; says?: Record<string, unknown>; [more: string]: unknown };
export type Things = { things: Thing[]; rooms: Record<string, RoomRecord>; base: string; household: string | null; problems: string[]; retired: Record<string, string> };
/** The schema's relationship fields: a saved one naming a retired id is read as the id it became (the paint tin
 *  still on garage/shelves). Prose is never touched. */
const RELATIONS = ["on", "part_of", "holds"] as const;
/** A field and the field that holds its words by season. */
const SEASONAL: Record<string, string> = { detail: "detail_by_season" };

/** Where a household's things are, if it has any: the file it names, else things.json by the one rule (household-files.ts: beside
 *  its house file, else beside its walk folder). */
export function householdThingsFile(env: Record<string, string | undefined> = process.env): string | null {
  if (env.COMMONS_THINGS) return env.COMMONS_THINGS;
  return householdFileBeside("things.json", env.COMMONS_HOUSE ?? null, env);
}

const cache = new Map<string, { stamp: string; value: Things }>();
const stampOf = (f: string | null) => { if (!f) return "-"; try { const s = statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "missing"; } };

/** household: a file, null for none, or left out to ask the environment. Read again only when a file it read has changed.
 *  renames: the household's map of renamed rooms as it was chosen where the world was opened (a file, or null for none). A reader in
 *  a world passes it (core.householdRenames), so one world reads one map. Left out, the map is found by the one rule every reader
 *  uses (room-renames.ts householdRenamesBeside). */
export function allThings(o: { base?: string; household?: string | null; env?: Record<string, string | undefined>; renames?: string | null } = {}): Things {
  const base = o.base ?? baseHouse().things;
  const household = o.household === undefined ? householdThingsFile(o.env) : o.household;
  // The house's renames, through the one door (interaction/room-renames.ts): the base's map, found from the walks beside this
  // base, with the household's laid over it. Which file is the household's is one rule for every reader (a rule of
  // this reader's own, "beside the things file", missed the map the variable names while the store moved by it). So: the caller's
  // choice if it holds one; with no household named, the environment's; with a things file named, the rule asked with that file
  // standing where the house file stands (they sit in one folder), so the variable outranks it here as everywhere. No household
  // at all reads no household's map. The finder's hash is part of the stamp: a map that arrives or changes is seen next read.
  const ourMap = o.renames !== undefined ? o.renames : o.household === undefined ? undefined : household === null ? null : householdRenamesBeside(household, o.env ?? process.env);
  const renames = houseRenames({ walks: baseHouseOf(base, "things").walks, ...(ourMap === undefined ? { env: o.env } : { household: ourMap }) });
  const key = `${base}\n${household ?? ""}`, stamp = `${stampOf(base)}|${stampOf(household)}|${stampOf(join(dirname(base), "plan-links.json"))}|${renames.hash}|${renames.files.join(",")}`, had = cache.get(key);
  if (had?.stamp === stamp) return had.value;
  const problems: string[] = [];
  /** A things file, read and parsed once; undefined (and the problem said) if it can't be. Never null for that: a file may hold
   *  JSON's own null, which parsed, and is a file with no things list. */
  const doc = (f: string, whose: string): any => {
    try { return JSON.parse(readFileSync(f, "utf8")); }
    catch (e) { problems.push(`${whose} things file ${f} couldn't be read: ${(e as Error).message}`); return undefined; }
  };
  const listOf = (j: any, f: string, whose: string): unknown[] => {
    if (j === undefined) return [];
    if (Array.isArray(j?.things)) return j.things;
    problems.push(`${whose} things file ${f} has no "things" list`);
    return [];
  };
  const read = (f: string, whose: string): unknown[] => listOf(doc(f, whose), f, whose);
  // The base's file holds the things and the rooms' own records: one read, one parse, both.
  const baseDoc = doc(base, "the base's");
  const isThing = (t: any): t is Thing => !!t && typeof t === "object" && typeof t.id === "string" && t.id !== "" && typeof t.kind === "string" && t.kind !== "";
  const hasId = (t: any): t is { id: string; [more: string]: unknown } => !!t && typeof t === "object" && typeof t.id === "string" && t.id !== "";
  const fields = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const byId = new Map<string, Thing>();
  for (const t of listOf(baseDoc, base, "the base's")) if (isThing(t)) byId.set(t.id, t);
  const linksFile = join(dirname(base), "plan-links.json");
  let links: Record<string, string> = {};
  try { if (existsSync(linksFile)) links = JSON.parse(readFileSync(linksFile, "utf8")).links ?? {}; } catch (e) { problems.push(`the base's plan links ${linksFile} couldn't be read: ${(e as Error).message}`); }
  // A household's file is read through the house's renamed rooms (the base's map and its own), never rewritten: den/window-seat is library/window-seat,
  // a thing of its own in room den is in library, and on: den/window-seat lays it on the window seat it always stood on.
  // Only a thing id with a room in it ("den/window-seat") is an address the map can move; a bare id ("ellis", a household journal) is
  // a thing's own name and stays as written, and a `room` field is a room (or the journal collapses into a cup).
  const rid = (v: unknown) => (typeof v === "string" && v.includes("/") ? resolveId(v, renames) : v);
  const roomId = (v: unknown) => (typeof v === "string" && v !== "" && !v.includes("/") ? resolveId(v, renames) : v);
  if (household) for (const raw of read(household, "the household's") as any[]) {
    let t = hasId(raw) && !byId.has(raw.id) && rid(raw.id) !== raw.id ? { ...raw, id: rid(raw.id) as string } : raw;
    if (hasId(t) && typeof t.room === "string" && roomId(t.room) !== t.room) t = { ...t, room: roomId(t.room) };
    const became = hasId(t) && !byId.has(t.id) && typeof links[t.id] === "string" && byId.has(links[t.id]!) ? links[t.id]! : null;
    // A record laid over one of the base's things says only what differs, so it needn't say its kind; a new thing has to. A kind
    // that is said and isn't a word is a mistake either way, and never wipes the base's (`"kind": null`).
    if (hasId(t) && "kind" in t && !(typeof t.kind === "string" && t.kind !== "")) { problems.push(`a household record was left out: ${t.id}'s kind is not a word. Say what it is in one word${became !== null || byId.has(t.id) ? ", or leave kind out to keep the base's" : ""}`); continue; }
    if (!isThing(t) && !(hasId(t) && (became !== null || byId.has(t.id)))) { problems.push(`a household record was left out: ${!t || typeof t !== "object" ? "it isn't a record" : typeof t.id !== "string" || !t.id ? "no id" : `${t.id} has no kind`}`); continue; }
    const id = became ?? t.id;
    if (t.gone === true) { byId.delete(id); continue; }
    const under = byId.get(id);
    const own: Record<string, unknown> = { ...t };
    for (const f of RELATIONS) {
      const v = own[f], to = (s0: unknown) => { const s = typeof s0 === "string" && !byId.has(s0) ? rid(s0) : s0; return typeof s === "string" && !byId.has(s) && typeof links[s] === "string" ? links[s] : s; };
      if (typeof v === "string") own[f] = to(v); else if (Array.isArray(v)) own[f] = v.map(to);
    }
    // Which fields are the household's own word (its name for the thing above all), so a look reads them as its keeper's: a
    // household is its own house's keeper (the saved "Paint shelf" must stay discoverable once its duplicate is gone).
    const wrote = Object.keys(t).filter((k) => !["id", "kind", "from", "gone"].includes(k));
    // One level down: where the base's field and the household's both hold fields, the household's are laid over the base's one by
    // one, and each is named as its own (`keeps.example`), so a later reader can tell what an update may still reach.
    // A path is named the first time the household writes it, whether or not the base has that field yet (says.winter).
    for (const f of [...wrote]) {
      const below = under?.[f], mine = own[f];
      if (!fields(mine)) continue;
      wrote.push(...Object.keys(mine).map((k) => `${f}.${k}`));
      if (fields(below)) own[f] = { ...below, ...mine };
    }
    // Authorship folds: what an earlier household record wrote on this thing (under its old id, say) stays the household's.
    const authored = [...new Set([...(Array.isArray(under?.household) ? (under!.household as string[]) : []), ...wrote])];
    // A household's plain word outranks the base's seasonal one for that field (the rule the walk reader holds too):
    // rewrite a thing's detail and it reads as yours all year. Its own seasons stay, whichever of its rows came
    // first (a winter star saved under the shelf's old id, the plain detail under its new one). So where the
    // household wrote the plain word, the seasons that remain are exactly the ones it wrote.
    const laid: Record<string, unknown> = { ...(under ?? {}), ...own };
    if (under) for (const [plainWord, bySeason] of Object.entries(SEASONAL)) {
      const seasons = laid[bySeason];
      if (!authored.includes(plainWord) || !fields(seasons)) continue;
      const mine = Object.fromEntries(Object.entries(seasons).filter(([k]) => authored.includes(`${bySeason}.${k}`)));
      if (Object.keys(mine).length) laid[bySeason] = mine; else delete laid[bySeason];
    }
    const fromNow = !under ? "household" : String(under.from ?? "the base").includes("household") ? String(under.from) : `${under.from ?? "the base"} + household`;
    // The list is kept on a thing that is wholly the household's too, so every reader can tell its words are its keeper's (with
    // no list, a household fixture naming the thing outranked the thing's own record).
    byId.set(id, { ...laid, id, household: authored, from: became && !fromNow.includes(`saved as ${t.id}`) && under ? `${fromNow} (saved as ${t.id})` : fromNow } as Thing);
  }
  const retired = Object.fromEntries(Object.entries(links).filter(([from, to]) => !byId.has(from) && byId.has(to)));
  // The rooms' own records, from the base's file. A household's own words for a room's record are not laid over yet: owed.
  const rooms: Record<string, RoomRecord> = fields(baseDoc?.rooms) ? (baseDoc.rooms as Record<string, RoomRecord>) : {};
  const value: Things = { things: [...byId.values()], rooms, base, household: household ?? null, problems, retired };
  cache.set(key, { stamp, value });
  return value;
}
