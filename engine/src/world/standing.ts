/**
 * The guard, the standing record and the life lock: the three small files between the world and messaging
 * (decisions/2026-11-17-what-messaging-asks-the-world.md). There is no call between the two units. The world owns these
 * files in one folder messaging may read, and the kernel's file locks, taken by SQLite, give the order one process has:
 *
 *   guard.db     the lock. Messaging takes it shared around each handoff; the world takes it exclusive around any commit
 *                that changes a body's room for talk. So a handoff and a room change never overlap.
 *   standing.db  the record: one row per body, who and the room it is in for talk (null: in no room for talk), and one
 *                mark, ready or unavailable. No place, no time, no revision. The world is its only writer.
 *                A separate, replace-only deck_calls table holds just the current addressed bell per rider, never history.
 *   life.db      held by the world for as long as it owns the world. It is also what makes a second world lose.
 *
 * Each is its own SQLite file in rollback mode on its own connection. Never attached to the world's database and never
 * behind a trigger: both pull the guard into commits that change no room. A SQLite lock lasts one transaction, so the guard's transaction stays open, writing
 * nothing, while the record takes its own small commits inside it.
 *
 * Inside the guard the world goes: mark unavailable; commit its own database; write the new rows and mark ready. So the two
 * stores are never both readable and in disagreement, whatever instant a process dies at.
 */
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** How long the world waits for a handoff to let go before it refuses the crossing. */
export const GUARD_WAIT_MS = 250;
/** How long a handoff waits for a room change to finish before it comes back and says to ask again. Messaging has one thread,
 *  and the commons and DMs move on it too, so this is short: a handoff that meets a starting world is put down, not waited out.
 *  Long enough to sit out one ordinary crossing, which held the guard 5.3 ms at the median and 6.9 ms at most over 100
 *  crossings (btrfs on NVMe, where each of the record's two commits is synced; on tmpfs it was 0.2 ms). */
export const HANDOFF_WAIT_MS = 20;
export const DECK = "verdemere-deck";
export type DeckCall = { key: string; stroke: number; total: number }; // 0/0 is the helm bell
export type Standing = [who: string, room: string | null, call?: DeckCall][];
export const busy = (e: unknown) => /locked|busy/i.test((e as Error)?.message ?? "");
/** A start that found the guard held: a handoff in progress, or another world starting. Unlike a folder that can't be written,
 *  this can pass by itself, so whoever started the world may try again (the daemon exits 1 for it, which its unit restarts). */
export class GuardBusy extends Error {}

function open(file: string, readonly: boolean, waitMs: number): Database {
  const db = new Database(file, readonly ? { readonly: true } : { create: true });
  db.exec(`PRAGMA busy_timeout = ${waitMs}`);
  if (!readonly) {
    const mode = (db.query("PRAGMA journal_mode = DELETE").get() as { journal_mode: string }).journal_mode;
    if (mode !== "delete") throw new Error(`${file} must be in rollback mode to be a lock, and it is in ${mode}`);
  }
  return db;
}

/** The world's side. `steps` is for the proof only: it is called at each point inside a crossing, by name. */
export class WorldGuard {
  private guard: Database; private record!: Database; private life!: Database;
  private depth = 0;
  /** Opening touches the guard file only. The life lock and the record are opened in start(), inside the guard, so a second
   *  world finds out it has lost before it has touched either. */
  constructor(private dir: string, private opts: { waitMs?: number; steps?: (at: string) => void } = {}) {
    // Nothing for anyone else (point 6 of the decision): anyone who can open the guard can hold it and refuse every crossing in
    // the house. An install makes the folder first, with its one access entry for messaging's account, and files made in it
    // take that entry; here the folder is made only where there is none, as in a test. SQLite gives a journal its file's mode.
    // The modes are set outright after making, so they are these whatever umask the process inherited (under 077 a made
    // folder came out 0700). What already exists is left as it is.
    if (!existsSync(dir)) { mkdirSync(dir, { recursive: true, mode: 0o750 }); chmodSync(dir, 0o750); }
    for (const f of ["guard.db", "standing.db", "life.db"]) if (!existsSync(join(dir, f))) { writeFileSync(join(dir, f), "", { mode: 0o640, flag: "wx" }); chmodSync(join(dir, f), 0o640); }
    this.guard = open(join(dir, "guard.db"), false, opts.waitMs ?? GUARD_WAIT_MS);
    this.guard.exec("CREATE TABLE IF NOT EXISTS g (x INTEGER)");
  }
  /** Start: the guard exclusive; then the life lock, and if another world holds it, nothing has been touched; then the record
   *  unavailable. The caller opens its database only after this, publishes every row, and lets go. */
  start(): void {
    if (!this.take()) throw new GuardBusy("the guard is held: a handoff is in progress, or another world is starting");
    try {
      this.life = open(join(this.dir, "life.db"), false, 100);
      this.life.exec("CREATE TABLE IF NOT EXISTS l (x INTEGER)");
      this.life.exec("BEGIN EXCLUSIVE");
    } catch (e) {
      try { this.life?.close(); } catch {}
      this.release();
      throw new Error(busy(e) ? "another world holds the life lock, so this one touches nothing" : (e as Error).message);
    }
    try {
      this.record = open(join(this.dir, "standing.db"), false, this.opts.waitMs ?? GUARD_WAIT_MS);
      this.record.exec("CREATE TABLE IF NOT EXISTS mark (one INTEGER PRIMARY KEY CHECK (one = 1), state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS bodies (who TEXT PRIMARY KEY, room TEXT)");
      this.record.exec("CREATE TABLE IF NOT EXISTS deck_calls (who TEXT PRIMARY KEY, token TEXT NOT NULL, stroke INTEGER NOT NULL, total INTEGER NOT NULL)");
      this.unavailable();
    } catch (e) {
      // A start that fails with the life lock already held lets both locks go, whether or not the process then exits: a
      // caller that catches this and stays up must not sit on a house nobody else can start.
      try { this.record?.close(); } catch {}
      this.record = undefined as unknown as Database;
      try { this.life.exec("ROLLBACK"); } catch {}
      try { this.life.close(); } catch {}
      this.release();
      throw e;
    }
  }
  /** Take the guard exclusive. False when a handoff held it for the whole wait: the caller rolls back and refuses. */
  take(): boolean {
    if (this.depth > 0) { this.depth++; return true; }
    try { this.guard.exec("BEGIN EXCLUSIVE"); } catch (e) { if (busy(e)) return false; throw e; }
    this.depth = 1; this.opts.steps?.("held");
    return true;
  }
  get held(): boolean { return this.depth > 0; }
  unavailable(): void {
    this.must();
    this.write("INSERT INTO mark (one, state) VALUES (1, 'unavailable') ON CONFLICT(one) DO UPDATE SET state = 'unavailable'");
    this.opts.steps?.("unavailable");
  }
  /** The rows as they now are, and ready, in one commit of the record. */
  publish(rows: Standing): void {
    this.must();
    this.record.exec("BEGIN IMMEDIATE");
    try {
      this.record.exec("DELETE FROM bodies");
      const put = this.record.query("INSERT INTO bodies (who, room) VALUES (?, ?)");
      this.record.exec("DELETE FROM deck_calls");
      const ring = this.record.query("INSERT INTO deck_calls VALUES (?, ?, ?, ?)");
      for (const [who, room, call] of rows) {
        put.run(who, room);
        if (room === DECK && call) ring.run(who, call.key, call.stroke, call.total);
      }
      this.record.exec("INSERT INTO mark (one, state) VALUES (1, 'ready') ON CONFLICT(one) DO UPDATE SET state = 'ready'");
      this.record.exec("COMMIT");
    } catch (e) { try { this.record.exec("ROLLBACK"); } catch {} throw e; }
    this.opts.steps?.("ready");
  }
  /** The record as it stood, ready again: only for a commit that is known to have rolled back. */
  readyAgain(): void {
    this.must();
    this.write("UPDATE mark SET state = 'ready' WHERE one = 1");
    this.opts.steps?.("ready-again");
  }
  release(): void {
    if (this.depth === 0) return;
    if (--this.depth > 0) return;
    this.guard.exec("ROLLBACK");
    this.opts.steps?.("released");
  }
  /** Stop: the guard exclusive, the record unavailable, the life lock let go, the guard let go. */
  stop(): void {
    try {
      if (this.record && this.take()) { try { this.unavailable(); } finally { try { this.life.exec("ROLLBACK"); } catch {} this.depth = 1; this.release(); } }
    } finally { for (const db of [this.guard, this.record, this.life]) { try { db?.close(); } catch {} } }
  }
  private must(): void { if (this.depth === 0) throw new Error("the standing record is written only inside the guard"); }
  /** One small commit of the record. A commit that fails is rolled back, so the connection is never left inside a transaction:
   *  something outside the contract reading the record with no guard can refuse a write, and the next write must still be able to start. */
  private write(sql: string): void {
    this.record.exec("BEGIN IMMEDIATE");
    try { this.record.exec(sql); this.record.exec("COMMIT"); }
    catch (e) { try { this.record.exec("ROLLBACK"); } catch {} throw e; }
  }
}

/** `again`: the guard was busy with a room change or a start, so this same handoff should simply be asked again in a moment. */
export type Handoff<T> = { ok: true; value: T } | { ok: false; why: string; unknown: true; again?: true };
/** Messaging's side: one handoff of room content to one body. Takes the guard shared; sees the record ready and the life lock
 *  held; reads the body's room fresh; calls `release(room)`, which must hand the content to the transport before it returns;
 *  lets go. Nothing is kept from one handoff to the next. Anything it can't establish is unknown, and room talk waits. */
export class StandingReader {
  private guard: Database; private record: Database; private life: Database;
  constructor(dir: string, opts: { waitMs?: number } = {}) {
    this.guard = open(join(dir, "guard.db"), true, opts.waitMs ?? HANDOFF_WAIT_MS);
    this.record = open(join(dir, "standing.db"), true, 0);
    this.life = open(join(dir, "life.db"), true, 0);
  }
  handoff<T>(who: string, release: (room: string | null) => T): Handoff<T> {
    const no = (why: string): Handoff<T> => ({ ok: false, unknown: true, why });
    try { this.guard.exec("BEGIN"); this.guard.query("SELECT count(*) FROM g").get(); } // the read is what takes the lock
    catch (e) {
      try { this.guard.exec("ROLLBACK"); } catch {}
      return busy(e) ? { ok: false, unknown: true, again: true, why: "a room change is in progress, so room talk waits a moment" } : no(`the guard can't be read (${(e as Error).message})`);
    }
    try {
      let state: string | undefined;
      try { state = (this.record.query("SELECT state FROM mark WHERE one = 1").get() as { state: string } | null)?.state; }
      catch (e) { return no(`the standing record can't be read (${(e as Error).message}), so room talk waits`); }
      if (state !== "ready") return no("the standing record isn't ready, so room talk waits");
      // The world holds the life lock exclusive for its whole life, so a read of it is refused while the world lives.
      let alive = false;
      try { this.life.query("SELECT count(*) FROM l").get(); } catch (e) { if (busy(e)) alive = true; else return no(`the life lock can't be read (${(e as Error).message})`); }
      if (!alive) return no("the world isn't running, so room talk waits; the commons and DMs work");
      // A row that can't be read is unknown, as a mark that can't be read is. The handoff itself stays outside this try.
      let row: { room: string | null } | null;
      try { row = this.record.query("SELECT room FROM bodies WHERE who = ?").get(who) as { room: string | null } | null; }
      catch (e) { return no(`the standing record can't be read (${(e as Error).message}), so room talk waits`); }
      return { ok: true, value: release(row ? row.room : null) };
    } finally { try { this.guard.exec("ROLLBACK"); } catch {} }
  }
  close(): void { for (const db of [this.guard, this.record, this.life]) { try { db.close(); } catch {} } }
}
