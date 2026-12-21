/**
 * Messaging's reader of the world's standing record: the chat daemon's side of the three small files between the two
 * units (decisions/2026-11-17-what-messaging-asks-the-world.md, sections 1 to 3). The world writes them; this only reads
 * them, on read-only connections, and never creates, writes or replaces a file in that folder.
 *
 * It follows the world's own reader step for step (engine/src/world/standing.ts, StandingReader.handoff). It is a copy on
 * purpose, not an import: messaging is its own unit. The room gate's acceptance test drives this side with the world's own
 * writer, which is the check that the two copies agree.
 *
 *   take the guard shared     a read transaction on guard.db. The world takes it exclusive around a room change, so busy
 *                             here means a change is in progress: "again", ask once more in a moment.
 *   the record ready          SELECT state FROM mark WHERE one = 1 must be 'ready'.
 *   the world alive           a read of life.db must be refused as busy: the world holds it exclusive for its whole life.
 *   the rows                  SELECT room FROM bodies WHERE who = ?. No row, or null: in no room for talk.
 *   hand off                  release(rooms) runs inside the hold and must hand the bytes to the transport before it returns.
 *   let the guard go
 *
 * Two differences from the world's copy, in shape, not in order. One hold reads every body a fan-out needs, so the whole
 * fan-out of one line is one handoff (the spec allows one hold per line). And when the world is down the reason says so,
 * although a stopped world also leaves the record unavailable (WorldGuard.stop marks it): "the world isn't running" is the
 * sentence a seat should get then. Every step still has to pass.
 *
 * Nothing is kept from one handoff to the next except the open files: SQLite reads a changed file afresh at each new read
 * transaction. Any failure other than "again" closes them, so the next handoff opens the folder anew (a world that starts
 * after messaging, or a folder that wasn't there yet).
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";

/** How long one try waits for a room change to let the guard go. The world's own number for this side (HANDOFF_WAIT_MS in
 *  engine/src/world/standing.ts): short, because the commons and DMs move on this same thread. */
export const HANDOFF_WAIT_MS = 20;

/** `again`: the guard was busy with a room change or a start, so the same handoff may simply be asked again in a moment. */
export type Handoff<T> = { ok: true; value: T } | { ok: false; unknown: true; why: string; again?: true };

const busy = (e: unknown): boolean => /locked|busy/i.test((e as Error)?.message ?? "");
const said = (e: unknown): string => (e as Error)?.message ?? String(e);

function readOnly(file: string, waitMs: number): Database {
  const db = new Database(file, { readonly: true });   // readonly never creates: a missing file throws, and that is unknown
  db.exec(`PRAGMA busy_timeout = ${waitMs}`);
  return db;
}

export const DECK = "verdemere-deck";
export type DeckCall = { token: string; stroke: number; total: number };

export class StandingReader {
  private guard: Database | null = null;
  private record: Database | null = null;
  private life: Database | null = null;

  constructor(private readonly dir: string, private readonly waitMs: number = HANDOFF_WAIT_MS) {}

  /** One handoff: everything from taking the guard to letting it go is one synchronous stretch, so nothing can come between
   *  the read of a body's room and the sends that rely on it. `rooms` answers only for `names`, and only inside `release`. */
  handoff<T>(names: readonly string[], release: (rooms: ReadonlyMap<string, string | null>) => T): Handoff<T> {
    if (!this.guard || !this.record || !this.life) {
      try {
        this.guard = readOnly(join(this.dir, "guard.db"), this.waitMs);
        this.record = readOnly(join(this.dir, "standing.db"), 0);
        this.life = readOnly(join(this.dir, "life.db"), 0);
      } catch (e) {
        this.close();
        return { ok: false, unknown: true, why: `the standing record can't be opened (${said(e)}), so room talk waits` };
      }
    }
    const guard = this.guard, record = this.record, life = this.life;
    try { guard.exec("BEGIN"); guard.query("SELECT count(*) FROM g").get(); }   // the read is what takes the shared lock
    catch (e) {
      try { guard.exec("ROLLBACK"); } catch {}
      if (busy(e)) return { ok: false, unknown: true, again: true, why: "a room change is in progress, so room talk waits a moment" };
      this.close();
      return { ok: false, unknown: true, why: `the guard can't be read (${said(e)}), so room talk waits` };
    }
    let out: Handoff<T>;
    try {
      out = ((): Handoff<T> => {
        const unknown = (why: string): Handoff<T> => ({ ok: false, unknown: true, why });
        let state: unknown;
        try { state = (record.query("SELECT state FROM mark WHERE one = 1").get() as { state?: unknown } | null)?.state; }
        catch (e) { return unknown(`the standing record can't be read (${said(e)}), so room talk waits`); }
        // The world holds the life lock exclusive for its whole life, so a read of it is refused while the world lives.
        let alive = false;
        try { life.query("SELECT count(*) FROM l").get(); }
        catch (e) { if (busy(e)) alive = true; else return unknown(`the life lock can't be read (${said(e)}), so room talk waits`); }
        if (!alive) return unknown("the world isn't running, so room talk waits; the commons and DMs work");
        if (state !== "ready") return unknown("the standing record isn't ready, so room talk waits");
        // A row that can't be read is unknown, as a mark that can't be read is. Every row is read before any send.
        const rooms = new Map<string, string | null>();
        try {
          for (const who of names) {
            const row = record.query("SELECT room FROM bodies WHERE who = ?").get(who) as { room?: unknown } | null;
            rooms.set(who, typeof row?.room === "string" ? row.room : null);
          }
        } catch (e) { return unknown(`the standing record can't be read (${said(e)}), so room talk waits`); }
        // The handoff itself stays outside every try above: a send that throws is the caller's, never "unknown".
        return { ok: true, value: release(rooms) };
      })();
    } finally {
      try { guard.exec("ROLLBACK"); } catch {}
    }
    if (!out.ok && !out.again) this.close();
    return out;
  }

  /** Only a rider's current bell, under the same hold as their room. No cache, route or message history.
   * A world from before the deck has no deck bodies, so its older schema is never queried. */
  deck(names: readonly string[], release: (calls: ReadonlyMap<string, DeckCall>) => void): Handoff<void> {
    return this.handoff(names, rooms => {
      const calls = new Map<string, DeckCall>();
      for (const [name, room] of rooms) {
        if (room !== DECK) continue;
        const call = this.record!.query("SELECT token, stroke, total FROM deck_calls WHERE who = ?").get(name) as DeckCall | null;
        if (call) calls.set(name, call);
      }
      release(calls);
    });
  }

  close(): void {
    for (const db of [this.guard, this.record, this.life]) { try { db?.close(); } catch {} }
    this.guard = this.record = this.life = null;
  }
}
