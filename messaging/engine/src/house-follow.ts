/** Following a room without joining it, on the receiving path (first built for
 * agent-first messaging, ported here once the receiving path carried a real card across a restart).
 *
 * A follow is one owner/seat/epoch/room, and it starts at the present: nothing older is handed over.
 * Lines in a followed room wake nobody. When the seat is ready, receive.pull offers ONE gathered card
 * per followed room holding the lines from others since the follow's place: the newest whole (first
 * line, clipped), the earlier ones counted, a line that names the follower marked. The place moves
 * only on ack, so an unread card is never replaced by a newer one — it stays the one card for that
 * room until read, and the room's later lines wait behind it. A follow belongs to its epoch, like a
 * watch: a new registration follows afresh.
 */
import { Database } from "bun:sqlite";
import { HouseError } from "./house";
import { FOLLOW_SENTENCE } from "./room-gate";

/** Under the room rule (gate on, a seat bound by it): true for a channel whose lines may reach this seat only over its
 *  socket while its body stands there. Such a room isn't followed, carded, counted or shown back. Absent: today's follows. */
export type Hidden = (channel: string) => boolean;

type Row = Record<string, any>;
const MAX_FOLLOWS = 20;
const MAX_LINES = 12;
const MAX_MENTIONS = 8;  // older lines that name you, shown even when they fall outside the newest twelve
const LINE_CHARS = 200;
const one = (db: Database, sql: string, ...args: any[]): Row | null => db.query(sql).get(...args) as Row | null;
const all = (db: Database, sql: string, ...args: any[]): Row[] => db.query(sql).all(...args) as Row[];

export function initFollows(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS house_follows (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, seat TEXT NOT NULL, epoch TEXT NOT NULL,
      channel TEXT NOT NULL, place INTEGER NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS house_follows_active
      ON house_follows(owner, seat, epoch, channel) WHERE state = 'active';
    CREATE INDEX IF NOT EXISTS house_follows_by_room ON house_follows(channel) WHERE state = 'active';
    CREATE TABLE IF NOT EXISTS house_follow_cards (
      id TEXT PRIMARY KEY, follow_id TEXT NOT NULL, owner TEXT NOT NULL, seat TEXT NOT NULL,
      epoch TEXT NOT NULL, channel TEXT NOT NULL, through INTEGER NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL, created_at INTEGER NOT NULL, offered_at INTEGER, acknowledged_at INTEGER);
  `);
}

function room(db: Database, data: Row): string {
  const channel = typeof data.channel === "string" ? data.channel.trim() : "";
  if (!channel || channel.length > 100) throw new HouseError("Choose a room to follow (its channel id).", 400);
  // A direct conversation is already private delivery; following one would only copy it.
  if (channel.startsWith("dm:")) throw new HouseError("A direct conversation can't be followed; it already reaches you.", 400);
  const row = one(db, "SELECT id, kind FROM channels WHERE id=?", channel);
  if (!row) throw new HouseError(`No room called ${channel}.`, 404);
  if (row.kind === "dm") throw new HouseError("A direct conversation can't be followed; it already reaches you.", 400);
  return row.id;
}

// The place is the messages table's rowid, not the message id: ids made in the same millisecond
// don't sort in the order they were written (the counter sits below the random bytes), and an
// "after the place" read by id could step over a line forever. rowid only climbs.
function newest(db: Database, channel: string): number {
  return (one(db, "SELECT max(rowid) AS n FROM messages WHERE channel=?", channel)?.n as number) ?? 0;
}

const waiting = (db: Database, f: Row): number =>
  one(db, "SELECT count(*) AS n FROM messages WHERE channel=? AND rowid>? AND author<>?", f.channel, f.place, f.owner)!.n;

/** follow / unfollow / follows. Returns undefined for any other action, so receiving carries on. */
export function followAction(db: Database, owner: string, r: Row, action: string, data: Row, now: number, hidden?: Hidden): Row | undefined {
  if (action === "receive.follow") {
    // Following a room without standing in it is the teleport peek the room rule forbids. Asked of the name as given,
    // before the room is looked up, so the refusal can't tell a resting room from one that doesn't exist.
    if (hidden && typeof data.channel === "string" && hidden(data.channel.trim())) throw new HouseError(FOLLOW_SENTENCE, 403);
    const channel = room(db, data);
    const prior = one(db, "SELECT * FROM house_follows WHERE owner=? AND seat=? AND epoch=? AND channel=? AND state='active'", owner, r.seat, r.epoch, channel);
    if (prior) return { ...prior, waiting: waiting(db, prior), already: true };
    if (one(db, "SELECT count(*) AS n FROM house_follows WHERE owner=? AND seat=? AND epoch=? AND state='active'", owner, r.seat, r.epoch)!.n >= MAX_FOLLOWS)
      throw new HouseError(`This seat already follows ${MAX_FOLLOWS} rooms; unfollow one first.`, 409);
    // Following again a room an earlier seat followed picks up where that seat stopped:
    // choosing to follow it again is the adoption (a Claude seat's epoch ends every session).
    // Which earlier follow to resume is the caller's choice, never a silent one: one
    // earlier follow resumes by itself; several, and `from` must name one — they may be different working
    // contexts. Only the chosen one is adopted; the rest stay, to resume or let go. A live follow in another
    // of your seats is never touched.
    const ended = endedFollows(db, owner, now).filter(e => e.channel === channel);
    let earlier: Row | undefined;
    if (typeof data.from === "string" && data.from) {
      earlier = ended.find(e => e.id === data.from);
      if (!earlier) throw new HouseError("That earlier follow isn't one of yours on this room, or its seat is still live.", 404);
    } else if (ended.length > 1) {
      throw new HouseError(`Several earlier seats followed ${channel}; choose one with from: ${ended.map(e => `${e.id} (${e.seat}, ${waiting(db, e)} waiting)`).join(", ")}. Or follow it fresh after letting the others go.`, 409);
    } else {
      earlier = ended[0];
    }
    const f = { id: crypto.randomUUID(), owner, seat: r.seat, epoch: r.epoch, channel,
                place: earlier ? earlier.place : newest(db, channel), state: "active", created_at: now };
    if (earlier) db.run("UPDATE house_follows SET state='adopted' WHERE id=?", [earlier.id]);
    db.run("INSERT INTO house_follows VALUES(?,?,?,?,?,?,?,?)", Object.values(f));
    return { ...f, waiting: waiting(db, f), picked_up: !!earlier, ...(earlier ? { picked_up_from: { id: earlier.id, seat: earlier.seat } } : {}) };
  }
  if (action === "receive.unfollow") {
    const channel = room(db, data);
    // `from` names an earlier seat's follow: let go of exactly that one, never this seat's live follow.
    const f = data.from ? null : one(db, "SELECT * FROM house_follows WHERE owner=? AND seat=? AND epoch=? AND channel=? AND state='active'", owner, r.seat, r.epoch, channel);
    if (!f) {
      // Letting go of an earlier seat's follow, so the door's "you followed …" can empty.
      const ended = endedFollows(db, owner, now).filter(e => e.channel === channel && (!data.from || e.id === data.from));
      if (!ended.length) throw new HouseError(`This seat doesn't follow ${channel}${data.from ? " from that earlier follow" : ""}.`, 404);
      for (const e of ended) {
        db.run("UPDATE house_follows SET state='ended' WHERE id=?", [e.id]);
        db.run("UPDATE house_follow_cards SET status='retired' WHERE follow_id=? AND status='offered'", [e.id]);
      }
      return { channel, unfollowed: true, earlier_seats: ended.length };
    }
    db.run("UPDATE house_follows SET state='ended' WHERE id=?", [f.id]);
    // An offered card keeps its record; it simply stops being offered. Never call it read.
    db.run("UPDATE house_follow_cards SET status='retired' WHERE follow_id=? AND status='offered'", [f.id]);
    // Letting go is always allowed; under the room rule the count of a hidden room's lines is not said.
    return { channel, unfollowed: true, ...(hidden?.(channel) ? {} : { unread: waiting(db, f) }) };
  }
  if (action === "receive.follows") {
    // Under the room rule a hidden room's follow is still listed, so it can be let go, but without its count of lines.
    return { follows: all(db, "SELECT * FROM house_follows WHERE owner=? AND seat=? AND epoch=? AND state='active' ORDER BY created_at", owner, r.seat, r.epoch)
      .map(f => ({ channel: f.channel, created_at: f.created_at, ...(hidden?.(f.channel) ? {} : { waiting: waiting(db, f) }) })),
      // Handles for the earlier seats' follows, so a fresh seat can choose `from`.
      earlier: endedFollows(db, owner, now).map(e => ({ id: e.id, channel: e.channel, seat: e.seat, created_at: e.created_at, ...(hidden?.(e.channel) ? {} : { waiting: waiting(db, e) }) })) };
  }
  return undefined;
}

function firstLine(body: string): string {
  const line = body.split(/\r?\n/).find(l => l.trim())?.trim() ?? "";
  const cs = Array.from(line);
  return cs.length > LINE_CHARS ? `${cs.slice(0, LINE_CHARS - 1).join("")}…` : line;
}

function namesYou(body: string, owner: string): boolean {
  const esc = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w])@?${esc}(?![\\w])`, "i").test(body);
}

/** Inside receive.pull, already ready and unpaused: one card per followed room with lines waiting. */
export function followCards(db: Database, owner: string, r: Row, now: number, hidden?: Hidden): Row[] {
  const out: Row[] = [];
  for (const f of all(db, "SELECT * FROM house_follows WHERE owner=? AND seat=? AND epoch=? AND state='active' ORDER BY created_at", owner, r.seat, r.epoch)) {
    // Under the room rule a hidden room is never carded, an earlier card for it included; no card is made, so none waits.
    if (hidden?.(f.channel)) continue;
    let card = one(db, "SELECT * FROM house_follow_cards WHERE follow_id=? AND status='offered'", f.id);
    if (!card) {
      // Bounded however long the seat was away: a count, the newest twelve, and the few
      // older lines that name you (the line that matters most must not fall off the card).
      const through = one(db, "SELECT max(rowid) AS n FROM messages WHERE channel=? AND rowid>?", f.channel, f.place)!.n as number | null;
      if (!through) continue;
      const count = one(db, "SELECT count(*) AS n FROM messages WHERE channel=? AND rowid>? AND rowid<=? AND author<>?", f.channel, f.place, through, owner)!.n as number;
      if (!count) continue;
      const cols = "rowid AS n, id, author, body, ts";
      const recent = all(db, `SELECT ${cols} FROM messages WHERE channel=? AND rowid>? AND rowid<=? AND author<>? ORDER BY rowid DESC LIMIT ?`,
                         f.channel, f.place, through, owner, MAX_LINES).reverse();
      const floor = recent[0]!.n as number;
      const named = all(db, `SELECT ${cols} FROM messages WHERE channel=? AND rowid>? AND rowid<? AND author<>? AND body LIKE ? ORDER BY rowid DESC LIMIT ?`,
                        f.channel, f.place, floor, owner, `%${owner}%`, MAX_MENTIONS * 2)
        .filter(m => namesYou(m.body, owner)).slice(0, MAX_MENTIONS).reverse();
      // Never imply every naming line was shown: count the older lines carrying the name text
      // in SQL, and say how many of them the card leaves out. LIKE is wider than the word match, so it's
      // "contain your name", not "name you".
      const withName = one(db, "SELECT count(*) AS n FROM messages WHERE channel=? AND rowid>? AND rowid<? AND author<>? AND body LIKE ?",
                           f.channel, f.place, floor, owner, `%${owner}%`)!.n as number;
      const shown = [...named, ...recent];
      const since = one(db, "SELECT ts FROM messages WHERE channel=? AND rowid>? AND author<>? ORDER BY rowid LIMIT 1", f.channel, f.place, owner)!.ts;
      const payload = {
        kind: "follow", channel: f.channel, count, earlier: count - shown.length, since,
        name_lines_not_shown: withName - named.length,
        names_you: shown.some(m => namesYou(m.body, owner)),
        lines: shown.map(m => ({ id: m.id, author: m.author, ts: m.ts, line: firstLine(m.body), names_you: namesYou(m.body, owner),
                                 ...(m.n < floor ? { older: true } : {}) })),
      };
      card = { id: crypto.randomUUID(), follow_id: f.id, owner, seat: r.seat, epoch: r.epoch, channel: f.channel,
               through, payload: JSON.stringify(payload), status: "offered", created_at: now, offered_at: now, acknowledged_at: null };
      db.run("INSERT INTO house_follow_cards VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", Object.values(card));
    }
    out.push({ id: card.id, status: "offered", created_at: card.created_at, ...JSON.parse(card.payload) });
  }
  return out;
}

/** receive.receipt for a follow card: history by owner/seat/epoch, also after the epoch ends. */
export function followReceipt(db: Database, owner: string, id: string, seat: string, epoch: string, hidden?: Hidden): Row | undefined {
  const d = one(db, "SELECT * FROM house_follow_cards WHERE id=? AND owner=? AND seat=? AND epoch=?", id, owner, seat, epoch);
  // Under the room rule a hidden room's card keeps its record, but its lines aren't shown back.
  return d ? { id: d.id, kind: "follow", status: d.status, offered_at: d.offered_at, acknowledged_at: d.acknowledged_at,
    ...(hidden?.(d.channel) ? { room_rule: FOLLOW_SENTENCE } : { update: JSON.parse(d.payload) }) } : undefined;
}

/** Inside receive.ack. Undefined when the id isn't a follow card, so a task receipt is tried next. */
export function followAck(db: Database, owner: string, r: Row, id: string, now: number): Row | undefined {
  const card = one(db, "SELECT * FROM house_follow_cards WHERE id=? AND owner=? AND seat=? AND epoch=?", id, owner, r.seat, r.epoch);
  if (!card) return undefined;
  if (!["offered", "acknowledged"].includes(card.status)) throw new HouseError("Only an offered card can be acknowledged.", 409);
  if (card.status === "offered") {
    db.run("UPDATE house_follow_cards SET status='acknowledged', acknowledged_at=? WHERE id=?", [now, id]);
    // The place moves only forward, and only on a read.
    db.run("UPDATE house_follows SET place=? WHERE id=? AND place<?", [card.through, card.follow_id, card.through]);
  }
  const d = one(db, "SELECT * FROM house_follow_cards WHERE id=?", id)!;
  return { id: d.id, kind: "follow", status: d.status, offered_at: d.offered_at, acknowledged_at: d.acknowledged_at };
}

/** Follows whose route has ended (withdrawn, expired, or replaced by a newer epoch), still active. */
function endedFollows(db: Database, owner: string, now: number): Row[] {
  return all(db, `SELECT f.* FROM house_follows f LEFT JOIN house_receivers r ON r.seat=f.seat AND r.epoch=f.epoch
    WHERE f.owner=? AND f.state='active' AND (r.seat IS NULL OR r.withdrawn=1 OR r.expires_at<=?) ORDER BY f.created_at`, owner, now);
}

/** For the brief at the door: rooms an earlier seat followed, so they can be followed again from where they stopped. */
export function followBrief(db: Database, owner: string): string[] {
  const now = Date.now();
  const live = new Set(all(db, `SELECT f.channel FROM house_follows f JOIN house_receivers r ON r.seat=f.seat AND r.epoch=f.epoch
    WHERE f.owner=? AND f.state='active' AND r.withdrawn=0 AND r.expires_at>?`, owner, now).map(x => x.channel as string));
  const rooms = [...new Set(endedFollows(db, owner, now).map(f => f.channel as string))].filter(c => !live.has(c));
  return rooms.length ? [`From your earlier seats: you followed ${rooms.join(", ")}. receive.follows lists them with handles; receive.follow {channel, from?} picks up where one stopped; receive.unfollow {channel, from?} lets it go.`] : [];
}

/** For the post path: does anyone follow this room? Then ready seats get the existing hint. */
export function followed(db: Database, channel: string): boolean {
  return !!one(db, "SELECT 1 FROM house_follows WHERE channel=? AND state='active' LIMIT 1", channel);
}
