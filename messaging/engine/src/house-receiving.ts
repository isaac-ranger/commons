/** Chosen task updates on the Commons connection. No runner and no automatic wake.
 * A registration is one owner/seat/epoch. Watches are explicit and one-shot.
 * An offered card is NOT a host/read acknowledgment. Reconnect may replay its ID;
 * the transport deduplicates, and the receiving seat explicitly acknowledges it.
 */
import { Database } from "bun:sqlite";
import { HouseError, type Household, type Note } from "./house";
import { initFollows, followAction, followCards, followAck, followBrief, followReceipt, type Hidden } from "./house-follow";

type Row = Record<string, any>;
export class ReceivingRouteEnded extends HouseError {
  readonly code = "receiving_ended";
}
const LEASE_MS = 300_000;
const text = (x: unknown, name: string, max = 100): string => {
  if (typeof x !== "string" || !x.trim() || x.length > max) throw new HouseError(`Choose ${name} (1–${max} characters).`, 400);
  return x.trim();
};
const one = (db: Database, sql: string, ...args: any[]): Row | null => db.query(sql).get(...args) as Row | null;
const all = (db: Database, sql: string, ...args: any[]): Row[] => db.query(sql).all(...args) as Row[];

export function initReceiving(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS house_receivers (
      seat TEXT PRIMARY KEY, owner TEXT NOT NULL, epoch TEXT NOT NULL,
      registration_key TEXT NOT NULL, readiness TEXT NOT NULL, paused INTEGER NOT NULL,
      withdrawn INTEGER NOT NULL, expires_at INTEGER NOT NULL, confirmed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS house_receiver_keys (
      owner TEXT NOT NULL, seat TEXT NOT NULL, registration_key TEXT NOT NULL, epoch TEXT NOT NULL,
      PRIMARY KEY(owner,seat,registration_key));
    CREATE TABLE IF NOT EXISTS house_receiver_controls (
      seat TEXT NOT NULL, epoch TEXT NOT NULL, owner_paused INTEGER NOT NULL,
      control_version INTEGER NOT NULL, changed_at INTEGER NOT NULL,
      PRIMARY KEY(seat,epoch));
    CREATE TABLE IF NOT EXISTS house_watches (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, seat TEXT NOT NULL, epoch TEXT NOT NULL,
      request_key TEXT NOT NULL, note_id TEXT NOT NULL, baseline INTEGER NOT NULL,
      state TEXT NOT NULL, created_at INTEGER NOT NULL,
      UNIQUE(owner,seat,epoch,request_key));
    CREATE TABLE IF NOT EXISTS house_timed_watches (
      watch_id TEXT PRIMARY KEY, due_at INTEGER NOT NULL, baseline_state TEXT NOT NULL,
      checked_at INTEGER, outcome TEXT NOT NULL DEFAULT 'pending');
    CREATE INDEX IF NOT EXISTS house_timed_due ON house_timed_watches(outcome,due_at);
    CREATE TABLE IF NOT EXISTS house_receipts (
      id TEXT PRIMARY KEY, watch_id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL,
      seat TEXT NOT NULL, epoch TEXT NOT NULL, note_id TEXT NOT NULL,
      payload TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      offered_at INTEGER, acknowledged_at INTEGER);
    CREATE TABLE IF NOT EXISTS house_watch_adoptions (
      source_id TEXT PRIMARY KEY, owner TEXT NOT NULL, seat TEXT NOT NULL,
      epoch TEXT NOT NULL, watch_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS house_watch_declines (
      watch_id TEXT PRIMARY KEY, owner TEXT NOT NULL, declined_at INTEGER NOT NULL);
  `);
  const timedColumns = all(db, "PRAGMA table_info(house_timed_watches)");
  if (!timedColumns.some(c => c.name === "mode")) db.exec("ALTER TABLE house_timed_watches ADD COLUMN mode TEXT NOT NULL DEFAULT 'change'");
  initFollows(db);
}

export function receiver(db: Database, owner: string, data: Row): Row {
  const seat = text(data.seat, "your working seat");
  const r = one(db, "SELECT * FROM house_receivers WHERE seat=? AND owner=?", seat, owner);
  if (!r) throw new ReceivingRouteEnded("No receiving registration for your seat.", 404);
  if (r.epoch !== data.epoch) throw new ReceivingRouteEnded("That receiving epoch has ended; do not retarget its deliveries.", 409);
  if (r.withdrawn || r.expires_at <= Date.now()) throw new ReceivingRouteEnded("This receiving registration is withdrawn or expired.", 409);
  return { ...r, ...control(db, r) };
}

// Owner intent is independent of transport reports. Version every decision,
// including another pause, so a delayed resume cannot clear a newer pause.
function control(db: Database, r: Row): Row {
  return one(db, "SELECT owner_paused,control_version FROM house_receiver_controls WHERE seat=? AND epoch=?", r.seat, r.epoch)
    ?? { owner_paused: 0, control_version: 0 };
}

function retire(db: Database, r: Row): void {
  db.run("UPDATE house_watches SET state='parked' WHERE seat=? AND epoch=? AND state='pending'", [r.seat, r.epoch]);
  // Keep payload and prior offered_at evidence. Never call uncertain delivery acknowledged.
  db.run("UPDATE house_receipts SET status='retired' WHERE seat=? AND epoch=? AND status IN ('queued','offered')", [r.seat, r.epoch]);
}

function pendingChoices(db: Database, owner: string): Row {
  const rows = all(db, `SELECT w.id,w.note_id,w.seat,w.epoch,w.baseline,w.state,
    d.id AS delivery_id,d.status AS delivery_status,t.due_at,t.outcome,t.mode FROM house_watches w
    LEFT JOIN house_timed_watches t ON t.watch_id=w.id
    LEFT JOIN house_receipts d ON d.watch_id=w.id
    LEFT JOIN house_receivers r ON r.seat=w.seat AND r.epoch=w.epoch
    WHERE w.owner=? AND w.state IN ('pending','parked','fired')
    AND (r.seat IS NULL OR r.withdrawn=1 OR r.expires_at<=?)
    AND (d.id IS NULL OR d.status IN ('queued','offered','missed','retired')) ORDER BY w.created_at`, owner, Date.now());
  return { total: rows.length, choices: rows.slice(0, 100), omitted: Math.max(0, rows.length - 100) };
}

export function receivingBrief(db: Database, owner: string): string[] {
  const pending = pendingChoices(db, owner);
  const offered = one(db, `SELECT count(*) AS n FROM house_receipts d JOIN house_receivers r
    ON r.seat=d.seat AND r.epoch=d.epoch WHERE d.owner=? AND d.status='offered'
    AND r.withdrawn=0 AND r.expires_at>?`, owner, Date.now())!.n;
  return [
    ...(offered ? [`${offered} task card(s) offered without acknowledgment. Read or reconcile them before receive.ack; ten unacknowledged cards fill the receiving window.`] : []),
    ...(pending.total ? [`From your earlier seats: ${pending.total} unfinished attention choice(s). Read commons.house {action: "receive.pending"}; adoption is your choice.`] : []),
    ...followBrief(db, owner),
  ];
}

// Public receiving timestamps are ISO UTC; internal lease arithmetic stays ms.
function wire(value: any, key = ""): any {
  if (typeof value === "number" && ["created_at", "confirmed_at", "expires_at", "offered_at", "acknowledged_at", "declined_at", "due_at", "checked_at"].includes(key)) return new Date(value).toISOString();
  if (Array.isArray(value)) return value.map(v => wire(v));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wire(v, k)]));
  return value;
}

function status(db: Database, r: Row): Row {
  const c = control(db, r);
  const pending = one(db, "SELECT count(*) AS n FROM house_receipts WHERE seat=? AND epoch=? AND status IN ('queued','offered')", r.seat, r.epoch)!.n;
  return { seat: r.seat, epoch: r.epoch, owner: r.owner, readiness: r.readiness,
    paused: !!r.paused || !!c.owner_paused, transport_paused: !!r.paused,
    owner_paused: !!c.owner_paused, control_version: c.control_version,
    withdrawn: !!r.withdrawn, expires_at: r.expires_at,
    confirmed_at: r.confirmed_at, pending, readiness_source: "declared", host_receiving: "unverified" };
}

/** opts.hidden: the room rule's rooms for this seat (gate on), which its follows leave out (house-follow.ts). */
export function receiveAction(db: Database, h: Household, owner: string, action: string, data: Row, opts?: { hidden?: Hidden }): unknown {
  const hidden = opts?.hidden;
  if (!h.siblings.includes(owner)) throw new HouseError("Receiving seats belong to household siblings.", 403);
  return wire(db.transaction(() => {
    const now = Date.now();
    if (action === "receive.register") {
      const seat = text(data.seat, "your declared working seat"), key = text(data.registration_key, "a registration retry key");
      const line = one(db, "SELECT data FROM house_lines WHERE actor=?", owner);
      // house_lines uses sibling identity as its primary key, not a transport assertion.
      if (!seat.startsWith(`${owner}:`)) throw new HouseError("Choose your own working seat.", 403);
      const declared = line ? JSON.parse(line.data).sessions : [];
      if (!declared?.some((s: Row) => s.id === seat)) throw new HouseError("Declare this working seat in your activity line first.", 409);
      const old = one(db, "SELECT * FROM house_receivers WHERE seat=?", seat);
      if (old && old.owner !== owner) throw new HouseError("Choose your own working seat.", 403);
      const used = one(db, "SELECT epoch FROM house_receiver_keys WHERE owner=? AND seat=? AND registration_key=?", owner, seat, key);
      if (used && used.epoch !== old?.epoch) throw new HouseError("That registration retry key belongs to an ended epoch.", 409);
      if (old?.registration_key === key) {
        if (old.withdrawn || old.expires_at <= now) throw new HouseError("That registration ended; choose a new retry key.", 409);
        return { ...status(db, old), attention: pendingChoices(db, owner) };
      }
      if (old && !old.withdrawn && old.expires_at > now && data.replace_epoch !== old.epoch)
        throw new HouseError("A live epoch already holds this seat. Replace it explicitly, or use another declared seat.", 409);
      const retired = old ? {
        epoch: old.epoch,
        watches: one(db, "SELECT count(*) AS n FROM house_watches WHERE seat=? AND epoch=? AND state='pending'", seat, old.epoch)!.n,
        deliveries: one(db, "SELECT count(*) AS n FROM house_receipts WHERE seat=? AND epoch=? AND status IN ('queued','offered')", seat, old.epoch)!.n,
      } : null;
      if (old) retire(db, old);
      db.run("INSERT OR REPLACE INTO house_receivers VALUES(?,?,?,?,'busy',0,0,?,?)",
        [seat, owner, crypto.randomUUID(), key, now + LEASE_MS, now]);
      const fresh = one(db, "SELECT * FROM house_receivers WHERE seat=?", seat)!;
      db.run("INSERT INTO house_receiver_keys VALUES(?,?,?,?)", [owner, seat, key, fresh.epoch]);
      return { ...status(db, fresh), retired_previous: retired, attention: pendingChoices(db, owner) };
    }
    if (action === "receive.pending") return pendingChoices(db, owner);
    if (action === "receive.decline") {
      const w = one(db, "SELECT * FROM house_watches WHERE id=? AND owner=?", text(data.watch_id, "a prior watch"), owner);
      if (!w) throw new HouseError("Prior watch not found.", 404);
      const prior = one(db, "SELECT * FROM house_watch_declines WHERE watch_id=? AND owner=?", w.id, owner);
      if (prior) return prior;
      const oldRoute = one(db, "SELECT * FROM house_receivers WHERE seat=? AND epoch=?", w.seat, w.epoch);
      if (oldRoute && !oldRoute.withdrawn && oldRoute.expires_at > now) throw new HouseError("That route is still live; cancel its watch there.", 409);
      const d = one(db, "SELECT status FROM house_receipts WHERE watch_id=?", w.id);
      if (!["pending", "parked", "fired"].includes(w.state) || (d && !["queued", "offered", "missed", "retired"].includes(d.status)))
        throw new HouseError("That choice is already settled.", 409);
      db.run("UPDATE house_watches SET state='declined' WHERE id=?", [w.id]);
      db.run("UPDATE house_timed_watches SET outcome='declined' WHERE watch_id=? AND outcome='pending'", [w.id]);
      db.run("INSERT INTO house_watch_declines VALUES(?,?,?)", [w.id, owner, now]);
      return { watch_id: w.id, owner, declined_at: now };
    }
    // History belongs to the owner even after an epoch ends. Reading its receipt
    // does not revive a route, acknowledge a card, or reveal another owner's mail.
    if (action === "receive.receipt") {
      const d = one(db, "SELECT * FROM house_receipts WHERE id=? AND owner=? AND seat=? AND epoch=?",
        text(data.delivery_id, "delivery id"), owner, text(data.seat, "seat"), text(data.epoch, "epoch"));
      if (!d) {
        const card = followReceipt(db, owner, data.delivery_id.trim(), data.seat.trim(), data.epoch.trim(), hidden);
        if (card) return card;
      }
      if (!d) throw new HouseError("Delivery not found for this seat and epoch.", 404);
      return { id: d.id, status: d.status, offered_at: d.offered_at, acknowledged_at: d.acknowledged_at, update: JSON.parse(d.payload) };
    }
    if (action === "receive.choice") {
      const w = one(db, "SELECT * FROM house_watches WHERE id=? AND owner=?", text(data.watch_id, "your watch"), owner);
      if (!w) throw new HouseError("Watch not found.", 404);
      return { ...w, timed: one(db, "SELECT due_at,baseline_state,checked_at,outcome,mode FROM house_timed_watches WHERE watch_id=?", w.id),
        receipt: one(db, "SELECT id,status FROM house_receipts WHERE watch_id=?", w.id) };
    }
    const r = receiver(db, owner, data);
    if (["receive.heartbeat", "receive.pull"].includes(action)) evaluateTimedRevisits(db);
    const followed = followAction(db, owner, r, action, data, now, hidden);  // follow / unfollow / follows
    if (followed !== undefined) return followed;
    if (action === "receive.status") return status(db, r);
    if (action === "receive.pause" || action === "receive.resume") {
      if (!Number.isSafeInteger(data.control_version) || data.control_version !== r.control_version)
        throw new HouseError("The receiving control changed. Read receive.status before choosing pause or resume.", 409);
      db.run(`INSERT INTO house_receiver_controls VALUES(?,?,?,?,?)
        ON CONFLICT(seat,epoch) DO UPDATE SET owner_paused=excluded.owner_paused,
        control_version=excluded.control_version,changed_at=excluded.changed_at`,
        [r.seat, r.epoch, +(action === "receive.pause"), r.control_version + 1, now]);
      return status(db, r);
    }
    if (action === "receive.heartbeat") {
      db.run("UPDATE house_receivers SET expires_at=?,confirmed_at=? WHERE seat=?", [now + LEASE_MS, now, r.seat]);
      return status(db, { ...r, expires_at: now + LEASE_MS, confirmed_at: now });
    }
    if (action === "receive.state") {
      if (!["ready", "busy", "resting", "unknown"].includes(data.readiness) || typeof data.paused !== "boolean")
        throw new HouseError("Declare readiness and paused explicitly.", 400);
      db.run("UPDATE house_receivers SET readiness=?,paused=?,confirmed_at=? WHERE seat=?", [data.readiness, +data.paused, now, r.seat]);
      return status(db, { ...r, readiness: data.readiness, paused: +data.paused, confirmed_at: now });
    }
    if (action === "receive.withdraw") {
      retire(db, r);
      db.run("UPDATE house_receivers SET withdrawn=1,readiness='unknown' WHERE seat=?", [r.seat]);
      return status(db, { ...r, withdrawn: 1, readiness: "unknown" });
    }
    if (["receive.watch", "receive.revisit", "receive.checkin"].includes(action)) {
      const key = text(data.request_key, "a watch retry key"), id = text(data.id, "a task id");
      const timed = action !== "receive.watch";
      const mode = action === "receive.checkin" ? "checkin" : "change";
      const due = timed && typeof data.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(data.at) ? Date.parse(data.at) : NaN;
      if (timed && (!Number.isFinite(due) || ![data.at, String(data.at).replace("Z", ".000Z")].includes(new Date(due).toISOString()))) throw new HouseError("Choose at as an ISO UTC time ending in Z.", 400);
      const prior = one(db, "SELECT * FROM house_watches WHERE owner=? AND seat=? AND epoch=? AND request_key=?", owner, r.seat, r.epoch, key);
      if (prior) {
        const priorTime = one(db, "SELECT due_at,mode FROM house_timed_watches WHERE watch_id=?", prior.id);
        if (!!priorTime !== timed || (timed && (priorTime!.due_at !== due || priorTime!.mode !== mode)) || prior.note_id !== id || prior.baseline !== data.version) throw new HouseError("That watch key was already used for another choice.", 409);
        return prior;
      }
      if (timed && (due <= now || due > now + 365*86400_000)) throw new HouseError("Choose a future revisit within one year.", 400);
      const row = one(db, "SELECT data FROM house_notes WHERE id=?", id);
      if (!row) throw new HouseError("Task not found.", 404);
      const task = JSON.parse(row.data) as Note;
      if (data.version !== task.version) throw new HouseError("Read the changed task before choosing a watch.", 409);
      if (task.state === "done") throw new HouseError("Choose unfinished work to watch.", 409);
      if (timed) {
        // A fresh intent replaces this route's pending timed choice for the same task.
        // Retrying its old key above never restores the superseded choice.
        db.run(`UPDATE house_watches SET state='superseded' WHERE owner=? AND seat=? AND epoch=? AND note_id=?
          AND state='pending' AND id IN(SELECT watch_id FROM house_timed_watches)`, [owner,r.seat,r.epoch,id]);
        db.run(`UPDATE house_timed_watches SET outcome='superseded' WHERE outcome='pending' AND watch_id IN
          (SELECT id FROM house_watches WHERE owner=? AND seat=? AND epoch=? AND note_id=? AND state='superseded')`, [owner,r.seat,r.epoch,id]);
      }
      if (one(db, "SELECT count(*) AS n FROM house_watches WHERE seat=? AND epoch=? AND state='pending'", r.seat, r.epoch)!.n >= 100)
        throw new HouseError("This seat already has 100 pending watches; cancel one first.", 409);
      const watch = { id: crypto.randomUUID(), owner, seat: r.seat, epoch: r.epoch, request_key: key, note_id: id, baseline: task.version, state: "pending", created_at: now };
      db.run("INSERT INTO house_watches VALUES(?,?,?,?,?,?,?,?,?)", Object.values(watch));
      if (timed) db.run("INSERT INTO house_timed_watches(watch_id,due_at,baseline_state,mode) VALUES(?,?,?,?)",[watch.id,due,task.state,mode]);
      return { ...watch, ...(timed ? {due_at:due,baseline_state:task.state,mode} : {}) };
    }
    if (action === "receive.adopt") {
      const old = one(db, "SELECT * FROM house_watches WHERE id=? AND owner=?", text(data.watch_id, "a prior watch"), owner);
      if (!old) throw new HouseError("Prior watch not found.", 404);
      const prior = one(db, "SELECT * FROM house_watch_adoptions WHERE source_id=? AND owner=?", old.id, owner);
      if (prior) {
        if (prior.seat !== r.seat || prior.epoch !== r.epoch) throw new HouseError("That choice was already adopted by another epoch.", 409);
        return one(db, "SELECT * FROM house_watches WHERE id=?", prior.watch_id);
      }
      const oldRoute = one(db, "SELECT * FROM house_receivers WHERE seat=? AND epoch=?", old.seat, old.epoch);
      if (oldRoute && !oldRoute.withdrawn && oldRoute.expires_at > now) throw new HouseError("The old epoch is still live; don't take its choices.", 409);
      const delivery = one(db, "SELECT * FROM house_receipts WHERE watch_id=?", old.id);
      if (!["pending", "parked", "fired"].includes(old.state) || (delivery && !["queued", "offered", "missed", "retired"].includes(delivery.status)))
        throw new HouseError("That choice is already settled.", 409);
      const row = one(db, "SELECT data FROM house_notes WHERE id=?", old.note_id);
      if (!row) throw new HouseError("The task is unavailable; keep the original receipt.", 404);
      const w = { id: crypto.randomUUID(), owner, seat: r.seat, epoch: r.epoch, request_key: `adopt:${old.id}`, note_id: old.note_id, baseline: old.baseline, state: "pending", created_at: now };
      db.run("INSERT INTO house_watches VALUES(?,?,?,?,?,?,?,?,?)", Object.values(w));
      db.run("INSERT INTO house_watch_adoptions VALUES(?,?,?,?,?)", [old.id, owner, r.seat, r.epoch, w.id]);
      db.run("UPDATE house_watches SET state='adopted' WHERE id=?", [old.id]);
      db.run("UPDATE house_timed_watches SET outcome='adopted' WHERE watch_id=? AND outcome='pending'", [old.id]);
      if (delivery && ["queued", "offered"].includes(delivery.status)) db.run("UPDATE house_receipts SET status='retired' WHERE id=?", [delivery.id]);
      // Explicit choice: current task version catches up; original missed/offered
      // receipt remains readable. Never manufacture acknowledgment of the old card.
      const timed = one(db, "SELECT * FROM house_timed_watches WHERE watch_id=?", old.id);
      if (timed) {
        db.run("INSERT INTO house_timed_watches(watch_id,due_at,baseline_state,mode) VALUES(?,?,?,?)",[w.id,timed.due_at,timed.baseline_state,timed.mode]);
        evaluateTimedRevisits(db);
      } else observeTaskChange(db, JSON.parse(row.data), owner, "adopt");
      return one(db, "SELECT * FROM house_watches WHERE id=?", w.id);
    }
    if (action === "receive.cancel") {
      const w = one(db, "SELECT * FROM house_watches WHERE id=? AND owner=? AND seat=? AND epoch=?", text(data.watch_id, "watch id"), owner, r.seat, r.epoch);
      if (!w) throw new HouseError("Watch not found for this seat.", 404);
      db.run("UPDATE house_watches SET state='cancelled' WHERE id=? AND state='pending'", [w.id]);
      db.run("UPDATE house_timed_watches SET outcome='cancelled' WHERE watch_id=? AND outcome='pending'", [w.id]);
      db.run("UPDATE house_receipts SET status='cancelled' WHERE watch_id=? AND status IN ('queued','offered')", [w.id]);
      return { watch_id: w.id, cancelled: true, already_offered: !!one(db, "SELECT id FROM house_receipts WHERE watch_id=? AND offered_at IS NOT NULL", w.id) };
    }
    if (action === "receive.pull") {
      if (r.owner_paused || r.paused || r.readiness !== "ready") return { deliveries: [], held: true,
        reason: r.owner_paused ? "owner-paused" : r.paused ? "paused" : r.readiness };
      const rows = all(db, "SELECT * FROM house_receipts WHERE owner=? AND seat=? AND epoch=? AND status IN ('queued','offered') ORDER BY rowid LIMIT 10", owner, r.seat, r.epoch);
      for (const d of rows) db.run("UPDATE house_receipts SET status='offered',offered_at=COALESCE(offered_at,?) WHERE id=?", [now, d.id]);
      const tasks = rows.map(d => ({ id: d.id, watch_id: d.watch_id, status: "offered", created_at: d.created_at, ...JSON.parse(d.payload) }));
      return { held: false, deliveries: [...tasks, ...followCards(db, owner, r, now, hidden)] };
    }
    if (action === "receive.ack") {
      const id = text(data.delivery_id, "delivery id");
      const card = followAck(db, owner, r, id, now);
      if (card) return card;
      let d = one(db, "SELECT * FROM house_receipts WHERE id=? AND owner=? AND seat=? AND epoch=?", id, owner, r.seat, r.epoch);
      if (!d) throw new HouseError("Delivery not found for this seat and epoch.", 404);
      if (!["offered", "acknowledged"].includes(d.status)) throw new HouseError("Only an offered delivery can be acknowledged.", 409);
      db.run("UPDATE house_receipts SET status='acknowledged',acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=?", [now, id]);
      d = one(db, "SELECT * FROM house_receipts WHERE id=?", id)!;
      return { id: d.id, status: d.status, offered_at: d.offered_at, acknowledged_at: d.acknowledged_at };
    }
    throw new HouseError("Unknown receiving action.", 400);
  }).immediate());
}

/** Run inside the same transaction as the note change: record and queue or neither. */
export function observeTaskChange(db: Database, task: Note, actor: string, action: string): void {
  const now = Date.now();
  for (const w of all(db, "SELECT * FROM house_watches WHERE note_id=? AND state IN ('pending','parked') AND baseline<? AND id NOT IN(SELECT watch_id FROM house_timed_watches)", task.id, task.version)) {
    const r = one(db, "SELECT * FROM house_receivers WHERE owner=? AND seat=? AND epoch=?", w.owner, w.seat, w.epoch);
    const status = !r || r.withdrawn || r.expires_at <= now ? "missed" : "queued";
    const payload = { task_id: task.id, version: task.version, title: task.title, state: task.state, actor, action };
    db.run("INSERT INTO house_receipts VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)",
      [crypto.randomUUID(), w.id, w.owner, w.seat, w.epoch, task.id, JSON.stringify(payload), status, now]);
    db.run("UPDATE house_watches SET state='fired' WHERE id=?", [w.id]);
  }
}

/** One chosen later look at net task state. No new runner, no repeat reminders.
 * Daemon's existing maintenance pass calls this; heartbeat/pull can also catch up.
 * A version-only/progress change, or a change that returned to baseline, is quiet.
 */
export function evaluateTimedRevisits(db: Database, now = Date.now()): number {
  return db.transaction(() => {
    let fired=0;
    const due=all(db, `SELECT w.*,t.baseline_state,t.mode FROM house_timed_watches t
      JOIN house_watches w ON w.id=t.watch_id WHERE t.outcome='pending' AND t.due_at<=?
      AND w.state IN ('pending','parked') ORDER BY t.due_at,w.created_at,w.id LIMIT 100`, now);
    for (const w of due) {
      const row=one(db,"SELECT data FROM house_notes WHERE id=?",w.note_id);
      const task=row ? JSON.parse(row.data) as Note : null;
      const outcome=!task ? 'unavailable' : w.mode==='checkin' ? 'fired' : task.state===w.baseline_state ? 'quiet' : 'fired';
      if (outcome==='fired' && task) {
        const r=one(db,"SELECT * FROM house_receivers WHERE owner=? AND seat=? AND epoch=?",w.owner,w.seat,w.epoch);
        const status=!r || r.withdrawn || r.expires_at<=now ? 'missed' : 'queued';
        const payload={task_id:task.id,version:task.version,title:task.title,state:task.state,actor:w.owner,action:w.mode==='checkin' ? 'checkin' : 'revisit', ...(w.mode==='checkin' ? {unchanged:task.state===w.baseline_state} : {})};
        db.run("INSERT INTO house_receipts VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)",
          [crypto.randomUUID(),w.id,w.owner,w.seat,w.epoch,w.note_id,JSON.stringify(payload),status,now]);
        fired++;
      }
      db.run("UPDATE house_watches SET state=? WHERE id=?",[outcome,w.id]);
      db.run("UPDATE house_timed_watches SET checked_at=?,outcome=? WHERE watch_id=?",[now,outcome,w.id]);
    }
    return fired;
  }).immediate();
}
