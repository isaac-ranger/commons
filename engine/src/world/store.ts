/**
 * The world's own database, and the store the rules keep their state in (world server, piece 1).
 *
 * world.db is the world's alone, apart from chat's commons.db. It refuses to open where anyone else could write
 * its folder, or any folder above it (the keeper's folder rule, moved in). WAL, and secure_delete on this connection, so a
 * deleted row doesn't stay readable in the file (354 copies of a name were measured surviving without it).
 *
 * Tables are the root's names and no others: entities, timers, outbox, marks, stones_by, calls, doors, ships_log, meta; and the
 * room's wall, wall and wall_revisions (room memory, docs/room-memory.md: pieces in a table of their
 * own, never in an entity row that would grow without end, and nothing deleted, as v2's wall kept it). This
 * file makes the ones piece 1 uses. A player's row keeps where it is, its rev and acts, the place before (`data.from`), and its
 * when it falls asleep (`data.next_wake`; `wake_at` is the loop's schedule). Nothing else about where it's been.
 */
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IDLE_MIN, type Body, type Call, type State, type WorldStore } from "../../../interaction/whereabouts.ts";
import type { Mark, MarksState, MarksStore } from "../../../interaction/marks.ts";
import { unsafeToKeep } from "../../../interaction/whereabouts-service.ts";

export const WORLD_TABLES = ["entities", "timers", "outbox", "marks", "stones_by", "calls", "doors", "ships_log", "meta", "wall", "wall_revisions"] as const;
const IDLE_MS = IDLE_MIN * 60_000;

/** Open (or make) the world's database in `folder`, refusing a folder others could write. */
export function openWorldDb(folder: string): Database {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, "world.db");
  const refuse = () => { const why = unsafeToKeep(file); if (why) throw new Error(`the world won't keep its state in this folder: ${why}`); };
  refuse(); // the folder first, so a refusal leaves no file behind (the root wants world.db absent after it)
  // Made 0600 before SQLite opens it: SQLite gives its -wal and -shm files the database file's own permissions, so they follow.
  if (!existsSync(file)) writeFileSync(file, "", { mode: 0o600, flag: "wx" });
  refuse(); // and the file itself, now that there is one
  const db = new Database(file, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA secure_delete = ON;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, room TEXT, place TEXT, carried_by TEXT,
      rev INTEGER NOT NULL DEFAULT 0, acts INTEGER NOT NULL DEFAULT 0, wake_at INTEGER, data TEXT NOT NULL DEFAULT '{}');
    CREATE INDEX IF NOT EXISTS entities_wake ON entities(wake_at) WHERE wake_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY, caller TEXT NOT NULL, recipient TEXT NOT NULL, room TEXT NOT NULL, place TEXT NOT NULL,
      rev INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS doors (room TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, recipient TEXT NOT NULL, event TEXT NOT NULL, ring INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS timers (entity TEXT PRIMARY KEY, kind TEXT NOT NULL, due INTEGER NOT NULL, room TEXT NOT NULL, place TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS marks (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, place TEXT, words TEXT, signed TEXT, way TEXT, steps INTEGER);
    CREATE TABLE IF NOT EXISTS stones_by (name TEXT NOT NULL, place TEXT NOT NULL, PRIMARY KEY (name, place));
    CREATE TABLE IF NOT EXISTS ships_log (id INTEGER PRIMARY KEY, who TEXT, act TEXT NOT NULL, at TEXT, ms INTEGER NOT NULL, words TEXT, signed INTEGER NOT NULL DEFAULT 0, voyage_open INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS wall (id INTEGER PRIMARY KEY, room TEXT NOT NULL, slot INTEGER, by TEXT NOT NULL, at INTEGER NOT NULL, title TEXT, words TEXT NOT NULL, taken_at INTEGER, form TEXT, place TEXT, first_at INTEGER);
    CREATE INDEX IF NOT EXISTS wall_room ON wall(room, taken_at);
    CREATE TABLE IF NOT EXISTS wall_revisions (piece INTEGER NOT NULL REFERENCES wall(id), at INTEGER NOT NULL, by TEXT NOT NULL, title TEXT, words TEXT NOT NULL, form TEXT);
  `);
  // Kept things came after the wall (docs/kept-things.md, 11-25): a world written before gains form, place and first_at, and each
  // piece was first left at its oldest writing (its first revision's time, or its own when it was never replaced).
  // One transaction, and each column on its own check, so an interrupted open neither leaves first_at empty nor fails the next open
  // on a column already there.
  const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  db.transaction(() => {
    const wall = cols("wall");
    for (const [c, type] of [["form", "TEXT"], ["place", "TEXT"], ["first_at", "INTEGER"]] as const) if (!wall.includes(c)) db.exec(`ALTER TABLE wall ADD COLUMN ${c} ${type}`);
    db.exec("UPDATE wall SET first_at = COALESCE((SELECT MIN(r.at) FROM wall_revisions r WHERE r.piece = wall.id), at) WHERE first_at IS NULL");
    if (!cols("wall_revisions").includes("form")) db.exec("ALTER TABLE wall_revisions ADD COLUMN form TEXT");
  })();
  // ring came with piece 2: a world written before it gains the column, and its old rows ride along.
  if (!(db.query("PRAGMA table_info(outbox)").all() as { name: string }[]).some((c) => c.name === "ring")) db.exec("ALTER TABLE outbox ADD COLUMN ring INTEGER NOT NULL DEFAULT 0");
  return db;
}

/** One piece on a room's wall. `slot` is where a drawing shows it (the Commons' board's nine pins); `taken_at` says it came down,
 *  and it stays: nothing on a wall is deleted. A replaced piece's earlier words are its revisions. A piece and a revision are signed
 *  by whoever wrote them (hanging is signing, as a signed mark or ship's-log line is): `by` is its author and never changes, since only
 *  the author may replace its words (the keeper and a human take, never rewrite, so the
 *  author's rights never move, as v2 kept them); `at` is when its words were last written. Who took one down is not kept, since that
 *  would be a name, a room and a time that nobody chose to sign (the root's "who went where", engine.acceptance.test.ts).
 *  A kept thing (docs/kept-things.md, 11-25) is a piece with a `form` (what it is, in its maker's words) and a `place` (the keeping
 *  place in its room it rests in); a wall piece has neither. `first_at` is when it was first left, which a replace never moves. */
export type WallPiece = { id: number; room: string; slot: number | null; by: string; at: number; title: string | null; words: string; taken_at: number | null; rev: number; form: string | null; place: string | null; first_at: number };
export type WallStore = {
  /** What hangs on a room's wall now, oldest first (taken pieces are kept and not shown; kept things are not wall pieces). */
  read(room: string): WallPiece[];
  /** What rests in one keeping place of a room now, oldest first. */
  kept(room: string, place: string): WallPiece[];
  piece(id: number): WallPiece | null;
  /** A wall piece, or with a form and a place together a kept thing; one without the other is refused. */
  hang(p: { room: string; by: string; at: number; title: string | null; words: string; slot?: number | null; form?: string | null; place?: string | null }): number;
  /** The piece's words (and a kept thing's form) now, written by its author at `at`; what it said before goes to wall_revisions. */
  replace(id: number, p: { by: string; at: number; title: string | null; words: string; form?: string | null }): void;
  take(id: number, p: { at: number }): void;
};
/** `rev` counts the piece's writings: 1 as hung, one more for each replacement (its revisions plus the words now). */
const WALL_COLS = "id, room, slot, by, at, title, words, taken_at, form, place, first_at, (SELECT COUNT(*) FROM wall_revisions r WHERE r.piece = wall.id) + 1 AS rev";
export function wallStore(db: Database): WallStore {
  return {
    read: (room) => db.query(`SELECT ${WALL_COLS} FROM wall WHERE room = ? AND place IS NULL AND taken_at IS NULL ORDER BY at, id`).all(room) as WallPiece[],
    kept: (room, place) => db.query(`SELECT ${WALL_COLS} FROM wall WHERE room = ? AND place = ? AND taken_at IS NULL ORDER BY first_at, id`).all(room, place) as WallPiece[],
    piece: (id) => (db.query(`SELECT ${WALL_COLS} FROM wall WHERE id = ?`).get(id) as WallPiece | null) ?? null,
    hang: (p) => {
      const form = p.form ?? null, place = p.place ?? null;
      if (form !== null && place === null) throw new Error("a kept thing rests somewhere: give it the keeping place it's left in");
      if (place !== null && form === null) throw new Error("a thing left in a keeping place needs what it is (its form)");
      return (db.query("INSERT INTO wall (room, slot, by, at, title, words, form, place, first_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
        .get(p.room, p.slot ?? null, p.by, p.at, p.title, p.words, form, place, p.at) as { id: number }).id;
    },
    replace: (id, p) => {
      const was = db.query("SELECT by, form FROM wall WHERE id = ?").get(id) as { by: string; form: string | null } | null;
      if (!was || was.by !== p.by) return; // the author's alone
      db.run("INSERT INTO wall_revisions (piece, at, by, title, words, form) SELECT id, at, by, title, words, form FROM wall WHERE id = ?", [id]);
      // A kept thing keeps a form (a replace may change it, never clear it); a wall piece never gains one.
      const form = was.form === null ? null : (p.form ?? was.form);
      db.run("UPDATE wall SET at = ?, title = ?, words = ?, form = ? WHERE id = ? AND by = ?", [p.at, p.title, p.words, form, id, p.by]);
    },
    take: (id, p) => { db.run("UPDATE wall SET taken_at = ? WHERE id = ? AND taken_at IS NULL", [p.at, id]); },
  };
}

type EntityRow = { id: string; kind: string; room: string | null; place: string | null; rev: number; acts: number; wake_at: number | null; data: string };
type CallRow = { id: string; caller: string; recipient: string; room: string; place: string; rev: number; expires: number };

/**
 * The rules' State as rows. Inside apply, apply's one transaction is the lock (SQLite's write lock). A body's `last` is its wake less the idle time, so "asleep" means the same thing it does
 * today, and `since` isn't kept, since no rule reads it.
 */
export class EngineStore implements WorldStore {
  readonly file: string;
  constructor(private db: Database) { this.file = db.filename; }

  read(): State {
    const at: Record<string, Body> = Object.create(null), calls: Record<string, Call> = Object.create(null), closed: Record<string, true> = Object.create(null);
    for (const r of this.db.query("SELECT id, kind, room, place, rev, acts, wake_at, data FROM entities WHERE kind = 'player'").all() as EntityRow[]) {
      if (r.room === null || r.place === null) continue;
      const data = JSON.parse(r.data);
      // When it falls asleep is the body's own (data.next_wake); wake_at is only the loop's schedule, emptied once the sleep is told.
      const sleepsAt = typeof data.next_wake === "number" ? data.next_wake : null;
      at[r.id] = { room: r.room, place: r.place, since: null, last: sleepsAt === null ? null : new Date(sleepsAt - IDLE_MS).toISOString(), rev: r.rev, prev: data.from ?? null,
        ...(typeof data.left === "number" ? { left: new Date(data.left).toISOString() } : {}) };
    }
    for (const c of this.db.query("SELECT * FROM calls").all() as CallRow[]) {
      calls[c.id] = { caller: c.caller, recipient: c.recipient, at: { room: c.room, place: c.place }, rev: c.rev, expires: new Date(c.expires).toISOString() };
    }
    for (const { room } of this.db.query("SELECT room FROM doors").all() as { room: string }[]) closed[room] = true;
    return { authority: "engine", at, calls, closed };
  }

  write(state: State): void {
    // Anything that moves a body bumps its acts with its rev (seen {rev, acts}: a step checks rev, any other act checks acts), so
    // whatever moved you, your next act is refused until you've looked. Here, the one place every move is written.
    // The loop's schedule moves only when the body's own sleep time does: a write of everyone's state (someone else's act) mustn't
    // re-arm a sleep already told.
    const upsert = this.db.query(`INSERT INTO entities (id, kind, room, place, rev, acts, wake_at, data) VALUES ($id, 'player', $room, $place, $rev, $rev, $wake, $data)
      ON CONFLICT(id) DO UPDATE SET room = excluded.room, place = excluded.place, rev = excluded.rev, data = excluded.data,
        wake_at = CASE WHEN json_extract(entities.data, '$.next_wake') IS json_extract(excluded.data, '$.next_wake') THEN entities.wake_at ELSE excluded.wake_at END,
        acts = entities.acts + (excluded.rev <> entities.rev)`);
    for (const [id, b] of Object.entries(state.at)) {
      const wake = b.last === null ? null : Date.parse(b.last) + IDLE_MS;
      upsert.run({ id, room: b.room, place: b.place, rev: b.rev, wake, data: JSON.stringify({ from: b.prev ?? null, next_wake: wake, ...(b.left ? { left: Date.parse(b.left) } : {}) }) });
    }
    this.db.run("DELETE FROM calls");
    const call = this.db.query("INSERT INTO calls (id, caller, recipient, room, place, rev, expires) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const [id, c] of Object.entries(state.calls)) call.run(id, c.caller, c.recipient, c.at.room, c.at.place, c.rev, Date.parse(c.expires));
    this.db.run("DELETE FROM doors");
    const door = this.db.query("INSERT INTO doors (room) VALUES (?)");
    for (const room of Object.keys(state.closed)) door.run(room);
  }

  /** Inside apply, apply's transaction is the lock and its rollback the undo. Anywhere else, one of its own: a read-decide-write
   *  that throws partway leaves nothing. One connection in one thread, so nothing else can come between. */
  lock(): (finished?: boolean) => void {
    if (this.db.inTransaction) return () => {};
    this.db.exec("BEGIN IMMEDIATE");
    return (finished = false) => this.db.exec(finished ? "COMMIT" : "ROLLBACK");
  }
}

type MarkRow = { kind: string; place: string | null; words: string | null; signed: string | null; way: string | null; steps: number | null };

/**
 * Marks as rows of the root's two tables (StandInMarks keeps the laws). `marks` holds what's left at a place, in the order it was
 * left, and wear as kind "wear" rows: a way and a count, never a name or a time (wear lives in marks, as marks.ts says: both held
 * by the place). A signed note's row names its signer in `signed`, and only a signed row names anyone. `stones_by` is a name and a
 * place, for the one-stone-each rule alone. Stones the weather took down are kind "fallen" rows: a place and a count in `steps`,
 * like wear, never a name or a time. An engine older than that reads past them and its next write
 * drops them, and stones_by still names their setters, so after a rollback the ward breaks at that place: its setters can neither
 * set nor tend a stone there again. The repair, by hand after a rollback: per place, fallen = setters - standing
 * stones. Deriving it on every read would need no field, but found would then read the who-store, so the count is kept. Inside apply its lock is apply's transaction; anywhere else, one of its own.
 */
export class EngineMarks implements MarksStore {
  constructor(private db: Database) {}

  read(): MarksState {
    const marks: Record<string, Mark[]> = Object.create(null), ways: Record<string, number> = Object.create(null), stonesBy: Record<string, string[]> = Object.create(null);
    const fallen: Record<string, number> = Object.create(null);
    for (const r of this.db.query("SELECT kind, place, words, signed, way, steps FROM marks ORDER BY id").all() as MarkRow[]) {
      if (r.kind === "wear" && r.way) ways[r.way] = r.steps ?? 0;
      else if (r.kind === "fallen" && r.place && (r.steps ?? 0) > 0) fallen[r.place] = r.steps!;
      else if (r.place && r.kind === "stone") (marks[r.place] ??= []).push({ kind: "stone" });
      else if (r.place && r.kind === "note") (marks[r.place] ??= []).push(r.signed ? { kind: "note", words: r.words ?? "", by: r.signed } : { kind: "note", words: r.words ?? "" });
    }
    for (const { name, place } of this.db.query("SELECT name, place FROM stones_by ORDER BY rowid").all() as { name: string; place: string }[]) (stonesBy[place] ??= []).push(name);
    return Object.keys(fallen).length ? { authority: "engine", marks, ways, stonesBy, fallen } : { authority: "engine", marks, ways, stonesBy };
  }

  write(s: MarksState): void {
    this.db.run("DELETE FROM marks");
    const mark = this.db.query("INSERT INTO marks (kind, place, words, signed, way, steps) VALUES (?, ?, ?, ?, ?, ?)");
    for (const [place, list] of Object.entries(s.marks)) for (const m of list) {
      if (m.kind === "stone") mark.run("stone", place, null, null, null, null);
      else mark.run("note", place, m.words, m.by ?? null, null, null);
    }
    for (const [way, steps] of Object.entries(s.ways)) mark.run("wear", null, null, null, way, steps);
    for (const [place, down] of Object.entries(s.fallen ?? {})) if (down > 0) mark.run("fallen", place, null, null, null, down);
    this.db.run("DELETE FROM stones_by");
    const by = this.db.query("INSERT INTO stones_by (name, place) VALUES (?, ?)");
    for (const [place, names] of Object.entries(s.stonesBy ?? {})) for (const name of names) by.run(name, place);
  }

  lock(): (finished?: boolean) => void {
    if (this.db.inTransaction) return () => {};
    this.db.exec("BEGIN IMMEDIATE");
    return (finished = false) => this.db.exec(finished ? "COMMIT" : "ROLLBACK");
  }
}
