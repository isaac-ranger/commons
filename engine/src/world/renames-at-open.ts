/**
 * Lane 6's id cut, the store's half (step 2; three conditions below). At world open, before anything reads or seeds the store, one transaction moves every address the base has renamed
 * (the house's map: base/room-renames.json with the household's laid over it, read by the one door, interaction/room-renames.ts
 * houseRenames) to its newest id. Rewrite at open, not resolve
 * at read: the store has no single reader for a room, and one query that forgot to ask under an old name is a letter kept and
 * not findable.
 *
 * What is an address here, and nothing else is touched:
 *   entities.room/place, calls.room/place, timers.room/place, doors.room, wall.room   a room, or a room and a place together
 *   marks.place, stones_by.place                                                        "room/place"
 *   a player's data.from                                                                where it stood before, { room, place }
 *   a keeping place's entity id, "<room>-<thing>" (kind "kept", kept.ts)                 and every row naming that id:
 *                                                                                       entities.carried_by, timers.entity
 * Not touched: an entity whose id is a thing's own name (the boat `verdemere` is a vehicle on the river, not the room); the
 * outbox (events already said, in the words they were said in, and pruned); open base notices in meta (lane 5 moves those
 * with their room on its own pass); every other column of every row, byte for byte.
 *
 * Conditions:
 *   1. It keeps what each row said: meta `room-renames-applied` holds the map file's hash and, per table, each row that moved,
 *      from which id to which, so a wrong map can be walked back.
 *   2. Addresses only (above).
 *   3. It refuses to merge. If the household already has a room of its own by a new name (a walk file of that name beside its
 *      house file), or the store already has rows the household made (bodies, doors, the wall, calls, timers, marks) under both the old and the new name, it moves nothing at
 *      all, keeps the reasons and the rooms they're about in meta `room-renames-refused` ({hash, why[], rooms[]}) for lane 5 to
 *      tell those rooms' keepers, and says so in the log. The base's own seeded rows don't count as the household's: a keeping
 *      place's empty entity seeded under its new id by a refused open gives way to the old one, which carries the history.
 * A second open finds nothing left under an old id and writes nothing.
 */
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readRenames, resolveId, type HouseRenames, type Renames } from "../../../interaction/room-renames.ts";

export type Move = { table: string; key: string; column: string; from: string; to: string };
export type RenameOutcome =
  | { kind: "none" }
  | { kind: "applied"; hash: string; moves: Move[] }
  | { kind: "refused"; hash: string; why: string[] };

const has = (m: Renames) => Object.keys(m.rooms).length + Object.keys(m.places).length > 0;
const roomOf = (id: string, r: Renames) => resolveId(id, r);
/** A place's newest id, as room and place: "upriver/mast-road" -> ["upriver", "gauge-bridge"]; a room rename carries its places. */
function spotOf(room: string, place: string, r: Renames): [string, string] {
  const to = resolveId(`${room}/${place}`, r), i = to.indexOf("/");
  return i < 0 ? [to, place] : [to.slice(0, i), to.slice(i + 1)];
}

/** Apply a map to the store in `db`: the house's (`renames`, from houseRenames: the base's with the household's laid over it, as
 *  core.ts opens a world), or one file's (`file`, as the tests of this module give it). `householdWalks` is the household's own walk
 *  folder (null for none). The hash kept is the map's: houseRenames' own, or the file's bytes. */
export function renameAtOpen(db: Database, o: { file?: string; renames?: HouseRenames; householdWalks: string | null; log?: (line: string) => void }): RenameOutcome {
  if (!o.renames && (!o.file || !existsSync(o.file))) return { kind: "none" };
  const r: Renames = o.renames ?? readRenames(o.file!);
  for (const p of r.problems) o.log?.(`room renames: ${p}`);
  if (!has(r)) return { kind: "none" };
  const hash = o.renames ? o.renames.hash : createHash("sha256").update(readFileSync(o.file!)).digest("hex").slice(0, 16);

  const moves: Move[] = [];
  const add = (table: string, key: string, column: string, from: string, to: string) => { if (from !== to) moves.push({ table, key, column, from, to }); };
  const keptIds = new Map<string, string>(); // a keeping place's old entity id -> its new one

  // What would move, read before anything is written.
  type Ent = { id: string; kind: string; room: string | null; place: string | null; carried_by: string | null; rev: number; acts: number; data: string };
  const ents = db.query("SELECT id, kind, room, place, carried_by, rev, acts, data FROM entities").all() as Ent[];
  for (const e of ents) {
    if (e.room !== null) {
      const [room, place] = e.place !== null ? spotOf(e.room, e.place, r) : [roomOf(e.room, r), null];
      add("entities", e.id, "room", e.room, room);
      if (e.place !== null && place !== null) add("entities", e.id, "place", e.place, place);
      if (e.kind === "kept" && e.id.startsWith(`${e.room}-`) && room !== e.room) {
        const to = `${room}-${e.id.slice(e.room.length + 1)}`;
        keptIds.set(e.id, to); add("entities", e.id, "id", e.id, to);
      }
    }
    if (e.kind === "player") {
      let d: any; try { d = JSON.parse(e.data); } catch { d = null; }
      const f = d?.from;
      if (f && typeof f.room === "string" && typeof f.place === "string") {
        const [room, place] = spotOf(f.room, f.place, r);
        add("entities", e.id, "data.from", `${f.room}/${f.place}`, `${room}/${place}`);
      }
    }
  }
  for (const e of ents) if (e.carried_by && keptIds.has(e.carried_by)) add("entities", e.id, "carried_by", e.carried_by, keptIds.get(e.carried_by)!);
  for (const t of ["calls", "timers"] as const) {
    const keyCol = t === "calls" ? "id" : "entity";
    for (const row of db.query(`SELECT ${keyCol} AS k, room, place FROM ${t}`).all() as { k: string; room: string; place: string }[]) {
      const [room, place] = spotOf(row.room, row.place, r);
      add(t, row.k, "room", row.room, room); add(t, row.k, "place", row.place, place);
      if (t === "timers" && keptIds.has(row.k)) add(t, row.k, "entity", row.k, keptIds.get(row.k)!);
    }
  }
  for (const { room } of db.query("SELECT room FROM doors").all() as { room: string }[]) add("doors", room, "room", room, roomOf(room, r));
  for (const { id, room } of db.query("SELECT id, room FROM wall").all() as { id: number; room: string }[]) add("wall", String(id), "room", room, roomOf(room, r));
  const spotKey = (k: string) => { const i = k.indexOf("/"); return i < 0 ? k : spotOf(k.slice(0, i), k.slice(i + 1), r).join("/"); };
  for (const { id, place } of db.query("SELECT id, place FROM marks WHERE place IS NOT NULL").all() as { id: number; place: string }[]) add("marks", String(id), "place", place, spotKey(place));
  for (const { rowid, place } of db.query("SELECT rowid, place FROM stones_by").all() as { rowid: number; place: string }[]) add("stones_by", String(rowid), "place", place, spotKey(place));
  // Wear on a way is kept as its two ends, sorted ("a|b", marks.ts edge): each end moves, and the pair is sorted again.
  const wearEnds = (way: string) => way.split("|");
  const wearKey = (way: string) => wearEnds(way).map(spotKey).sort().join("|");
  const wear = db.query("SELECT id, way FROM marks WHERE kind = 'wear' AND way IS NOT NULL").all() as { id: number; way: string }[];
  for (const { id, way } of wear) add("marks", String(id), "way", way, wearKey(way));

  if (!moves.length) return { kind: "none" };

  // Condition 3: refuse to merge. Rooms and places this store would move into, checked against what is already there.
  // Each reason names the room it's about, so lane 5 tells that room's keeper and no other.
  const why: string[] = [], conflicted = new Set<string>();
  const say = (room: string, line: string) => { why.push(line); conflicted.add(room); };
  const roomPart = (spot: string) => spot.split("/")[0] ?? spot;
  const newRooms = new Set<string>(), oldRooms = new Set<string>();
  // Only a room renamed whole is checked as a room: a place moved across rooms into an empty spot of a room the household uses
  // elsewhere is no merge, and the place-grain check below reads it.
  for (const m of moves) if (m.column === "room" && roomOf(m.from, r) === m.to) { newRooms.add(m.to); oldRooms.add(m.from); }
  for (const room of newRooms) {
    if (o.householdWalks && (existsSync(join(o.householdWalks, `${room}.json`)) || existsSync(join(o.householdWalks, `${room}.fixtures.json`))))
      say(room, `this household already has a room of its own called ${room}, so the base's rename into it would merge two rooms`);
  }
  // Only what the household made counts as being there: bodies, shut doors, the wall and what's kept, calls, timers, marks. The
  // base's own seeded rows don't: an open that was refused still seeds the new base's things (a kept place's empty entity under its
  // new id), and counting those would refuse every later open, even once the keeper has cleared the way.
  const held = (sql: string) => new Set((db.query(sql).all() as { v: string }[]).map((x) => x.v));
  const roomsNow = new Set([
    ...held("SELECT DISTINCT room AS v FROM entities WHERE kind = 'player' AND room IS NOT NULL"),
    ...held("SELECT DISTINCT room AS v FROM doors"), ...held("SELECT DISTINCT room AS v FROM wall"),
    ...held("SELECT DISTINCT room AS v FROM calls"), ...held("SELECT DISTINCT room AS v FROM timers"),
    // A mark or a stone left in a room is the household's too (Jo's signed mark, left there during a refused open).
    ...held("SELECT DISTINCT substr(place, 1, instr(place, '/') - 1) AS v FROM marks WHERE instr(place, '/') > 0"),
    ...held("SELECT DISTINCT substr(place, 1, instr(place, '/') - 1) AS v FROM stones_by WHERE instr(place, '/') > 0"),
    ...wear.flatMap((w) => wearEnds(w.way).map(roomPart)),
  ]);
  for (const room of newRooms) if (roomsNow.has(room) && !oldRooms.has(room)) say(room, `the store already has rows in ${room} as well as under its old name`);
  // A keeping place's entity holds nothing of its own (what rests in it is on the wall, by room and place), so a twin under the new
  // id is the base's seed and gives way to the old row; anything else already under the new id is a merge.
  const byId = new Map(ents.map((e) => [e.id, e]));
  const seededTwins: string[] = [];
  for (const [from, to] of keptIds) {
    const twin = byId.get(to);
    if (!twin) continue;
    // Untouched means as seeded: never moved by a placement or a start (rev 0), never acted on, holding nothing (a twin
    // moved to the tea ledge and back is rev 2 with data {} still, and is the household's).
    if (twin.kind === "kept" && twin.carried_by === null && twin.data === "{}" && twin.rev === 0 && twin.acts === 0) seededTwins.push(to);
    else say(twin.room ?? to, `the store already has ${to} as well as ${from}`);
  }
  // The same at the grain of a place: a place renamed within its room (upriver/mast-road -> upriver/gauge-bridge) moves no room, so
  // the room checks above can't see it. Every spot the household's rows stand at is mapped; one landing on a spot the household
  // already holds, which isn't itself moving away, is two places' records merged (Ash's wear at both ends of the dam).
  const spotsHeld = new Set<string>([
    ...(db.query("SELECT room || '/' || place AS v FROM entities WHERE kind = 'player' AND room IS NOT NULL AND place IS NOT NULL").all() as { v: string }[]).map((x) => x.v),
    ...(db.query("SELECT room || '/' || place AS v FROM calls UNION SELECT room || '/' || place FROM timers").all() as { v: string }[]).map((x) => x.v),
    ...held("SELECT DISTINCT place AS v FROM marks WHERE place IS NOT NULL"), ...held("SELECT DISTINCT place AS v FROM stones_by"),
    ...wear.flatMap((w) => wearEnds(w.way)),
  ]);
  // Grouped by each spot's fully resolved address: more than one original landing together is a merge, whether the destination
  // was held already (it is one of the group) or empty, as when a chain of renames brings two places to one
  // (mast-road -> gauge-bridge -> final-bridge, with notes at mast-road and at the household's gauge-bridge).
  const landing = new Map<string, string[]>();
  for (const at of spotsHeld) landing.set(spotKey(at), [...(landing.get(spotKey(at)) ?? []), at]);
  for (const [to, from] of landing) if (from.length > 1) say(roomPart(to), `the store has rows at ${from.sort().join(" and at ")}, and the renames would bring them together at ${to}`);
  // And every keyed row still has a key of its own once mapped: a way's wear, and who set a stone where (its primary key). The key is
  // internal: what's kept and told is only the place and the room it moved into, never a setter's name (stones_by keeps the setter
  // apart from the mark), and never the room at a way's end that didn't move.
  type Keyed = { key: string; where: string; into: string[] };
  const once = (what: string, rows: Keyed[]) => {
    const seen = new Map<string, Keyed[]>();
    for (const k of rows) seen.set(k.key, [...(seen.get(k.key) ?? []), k]);
    for (const group of seen.values()) {
      const into = [...new Set(group.flatMap((k) => k.into))];
      if (group.length > 1 && into.length) for (const room of into) say(room, `two ${what} would become one at ${group[0]!.where}`);
    }
  };
  once("ways' wear", wear.map((w) => ({ key: wearKey(w.way), where: wearKey(w.way),
    into: wearEnds(w.way).filter((e) => spotKey(e) !== e).map((e) => roomPart(spotKey(e))) })));
  once("stones' setters", (db.query("SELECT name, place FROM stones_by").all() as { name: string; place: string }[]).map((x) => ({
    key: `${x.name}\u0000${spotKey(x.place)}`, where: spotKey(x.place), into: spotKey(x.place) !== x.place ? [roomPart(spotKey(x.place))] : [] })));
  const spotsNow = new Set([...held("SELECT DISTINCT place AS v FROM marks WHERE place IS NOT NULL"), ...held("SELECT DISTINCT place AS v FROM stones_by")]);
  for (const m of moves) if ((m.table === "marks" || m.table === "stones_by") && spotsNow.has(m.to) && m.to !== m.from) say(roomPart(m.to), `marks are kept at ${m.to} as well as at ${m.from}`);
  if (why.length) {
    const refused = [...new Set(why)];
    db.query("INSERT INTO meta (key, value) VALUES ('room-renames-refused', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ hash, why: refused, rooms: [...conflicted] }));
    for (const w of refused) o.log?.(`room renames refused, nothing moved: ${w}`);
    return { kind: "refused", hash, why: refused };
  }

  // Conditions 1 and 2: one transaction, addresses only, and the record of every row that moved.
  db.transaction(() => {
    const ent = db.query("UPDATE entities SET room = ?, place = ? WHERE id = ?");
    for (const e of ents) {
      if (e.room === null) continue;
      const [room, place] = e.place !== null ? spotOf(e.room, e.place, r) : [roomOf(e.room, r), null];
      if (room !== e.room || place !== e.place) ent.run(room, place, e.id);
      if (e.kind === "player") {
        // data.from is rewritten in place: only the two address values change, every other byte of the JSON stays as it was.
        let d: any; try { d = JSON.parse(e.data); } catch { continue; }
        const f = d?.from;
        if (f && typeof f.room === "string" && typeof f.place === "string") {
          const [fr, fp] = spotOf(f.room, f.place, r);
          if (fr !== f.room || fp !== f.place) { d.from = { ...f, room: fr, place: fp }; db.run("UPDATE entities SET data = ? WHERE id = ?", [JSON.stringify(d), e.id]); }
        }
      }
    }
    for (const id of seededTwins) { db.run("DELETE FROM entities WHERE id = ?", [id]); moves.push({ table: "entities", key: id, column: "seeded twin, given way", from: id, to: "" }); }
    for (const [from, to] of keptIds) {
      db.run("UPDATE entities SET id = ? WHERE id = ?", [to, from]);
      db.run("UPDATE entities SET carried_by = ? WHERE carried_by = ?", [to, from]);
      db.run("UPDATE timers SET entity = ? WHERE entity = ?", [to, from]);
    }
    for (const t of ["calls", "timers"] as const) {
      const keyCol = t === "calls" ? "id" : "entity";
      for (const row of db.query(`SELECT ${keyCol} AS k, room, place FROM ${t}`).all() as { k: string; room: string; place: string }[]) {
        const [room, place] = spotOf(row.room, row.place, r);
        if (room !== row.room || place !== row.place) db.run(`UPDATE ${t} SET room = ?, place = ? WHERE ${keyCol} = ?`, [room, place, row.k]);
      }
    }
    for (const m of moves) {
      if (m.table === "doors") db.run("UPDATE doors SET room = ? WHERE room = ?", [m.to, m.from]);
      else if (m.table === "wall") db.run("UPDATE wall SET room = ? WHERE id = ?", [m.to, Number(m.key)]);
      else if (m.table === "marks" && m.column === "way") db.run("UPDATE marks SET way = ? WHERE id = ?", [m.to, Number(m.key)]);
      else if (m.table === "marks") db.run("UPDATE marks SET place = ? WHERE id = ?", [m.to, Number(m.key)]);
      else if (m.table === "stones_by") db.run("UPDATE stones_by SET place = ? WHERE rowid = ?", [m.to, Number(m.key)]);
    }
    db.run("DELETE FROM meta WHERE key = 'room-renames-refused'");
    // Each run is added to the record, never written over: a later map's moves sit after this one's (append-only, as the map is).
    const was = (db.query("SELECT value FROM meta WHERE key = 'room-renames-applied'").get() as { value: string } | null)?.value;
    let runs: unknown[] = []; try { const v = was ? JSON.parse(was) : []; runs = Array.isArray(v) ? v : []; } catch {}
    db.query("INSERT INTO meta (key, value) VALUES ('room-renames-applied', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify([...runs, { hash, moves }]));
  })();
  o.log?.(`room renames applied (map ${hash}): ${moves.length} address${moves.length === 1 ? "" : "es"} moved`);
  return { kind: "applied", hash, moves };
}
