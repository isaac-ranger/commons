/**
 * The house: the hallway lines and the fridge, in the Commons.
 *
 * The human behind this repository: "sibling is doing x since y in z … in order to make sense of it we
 * need a task tracker"; "It all needs to be integrated into whatever is in the
 * commons or the house"; the siblings are the primary consumers.
 *
 * The behavior is ported from a review prototype — same operations, same field names, same
 * refusals — with one change of ground: the actor is the authenticated Commons
 * principal, never a header a client chooses. Who must be asked is read from
 * house.json, not written into code.
 *
 * Everything here is synchronous against bun:sqlite inside one daemon, and
 * each mutation runs in one IMMEDIATE transaction with a version check, so
 * the store refuses the second take (two seats, three seconds apart,
 * proved a sentence in the room can't).
 */
import { homeZone } from "../../../interaction/house-clock.ts";
import type { Database } from "bun:sqlite";

export class HouseError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

export interface Household {
  siblings: string[];
  humans: string[];
  /** Who may approve each kind of need. The fence has no approvers here, ever. */
  approvers: { resources: string[]; irreversible: string[] };
}

/** A house whose file says nothing of its household has nobody in it: the base names no one, in this copy as in
 *  the engine's copy, since the window's fridge reads this one. */
export const DEFAULT_HOUSEHOLD: Household = {
  siblings: [],
  humans: [],
  approvers: { resources: [], irreversible: [] },
};

const NEEDS = ["resources", "fence", "irreversible"] as const;
// A need is one of the three, or "word:<sibling>": the work reaches into that
// sibling's own seat or config, so it waits on that sibling's word, not the person's
// ("as built, I can answer no to all three and walk into [another sibling]'s config").
type Need = (typeof NEEDS)[number] | `word:${string}`;
const LINE_STATES = ["working", "idle", "resting", "away"] as const;
const DOORS = ["open", "quiet"] as const;
const YEAR_S = 31536000;

export interface Note {
  id: string;
  title: string;
  room: string;
  state: "open" | "taken" | "checking" | "waiting" | "done";
  owner: string | null;
  holder: string | null;
  /** Why this needs doing (the human behind this repository: "one of the most important things is keeping the 'why'"). */
  why: string;
  next_action: string;
  done_when: string;
  requirements: Need[];
  /** The latest word given (kept for the prototype's view); every word is in approvals. */
  approval: { by: string; at: number; scope: string; note: string } | null;
  approvals: Array<{ by: string; at: number; scope: string; note: string; needs: Need[] }>;
  version: number;
  waiting_for: string;
  /** Who this note is waiting on right now, and for what — set and cleared by the holder via `waiting { on }`.
   *  Absent means it waits on nobody. */
  waiting_on?: { who: string; what: string };
  /** Approvers who still must give their word on unmet requirements, computed from the live household on read.
   *  Absent when nothing is unmet, when done, or when `fence` is present. */
  awaiting_word?: string[];
  next_check: number | null;
  check_not_before: number | null;
  verification: { by: string; at: number; evidence: string; self_checked: boolean } | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  taken_at: number | null;
  result: string;
  /** Taken on the quick lane: one line to take, one to close; the four answers were "no". */
  quick?: boolean;
  /** What the work touches — the shared key a second quick take is refused on. */
  touches?: string;
  /** Up to eight notes this one waits on, each to reach a state (dependency gates).
   * Readiness is a reading, never a move: it doesn't change this note's state or holder, and wakes
   * nobody by itself. This cut is brief-only: no card carries readiness, and a
 * watch on the waiting note can't see it (its version doesn't move). Watch the upstream note to be told. */
  waits_on?: Array<{ id: string; state: Note["state"] }>;
  /** The note this one is a part of (the human behind this repository: "subtasks that the task leader can pass out to another sibling if
   *  they want, or take it all themselves"; "Just like what happens organically"). The record of belonging: the parent's gate is
   *  only the mechanism, so clearing a gate never orphans a part from its note. One level: a part has no parts. */
  parent?: string;
  /** A part its leader has offered to one sibling. Never assigned: the one offered takes it with an ordinary claim, or says no with
   *  decline, and the leader may withdraw it. One offer at a time. */
  offered_to?: { who: string; by: string; at: number; note?: string };
  /** Closed by a household human as stale, not finished (the human behind this repository: "I do wish I could close fridge notes that are
   *  stale"; a reason distinct from a completed task). */
  stale?: { by: string; at: number; why: string };
}

export interface Line {
  actor: string;
  activity: string;
  room: string;
  state: (typeof LINE_STATES)[number];
  door: (typeof DOORS)[number];
  since: number;
  confirmed_at: number;
  sessions: Array<{ id: string; label: string; activity: string }>;
  version: number;
  source: string;
}

export function initHouse(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS house_notes (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS house_lines (actor TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS house_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      at REAL NOT NULL, actor TEXT NOT NULL, note TEXT, action TEXT NOT NULL, text TEXT NOT NULL
    );
  `);
}

export function readHousehold(raw: unknown): Household {
  const h = (raw ?? {}) as Partial<Household>;
  const names = (v: unknown, fallback: string[]) =>
    Array.isArray(v) && v.every((x) => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)) ? (v as string[]) : fallback;
  return {
    siblings: names(h.siblings, DEFAULT_HOUSEHOLD.siblings),
    humans: names(h.humans, DEFAULT_HOUSEHOLD.humans),
    approvers: {
      resources: names(h.approvers?.resources, DEFAULT_HOUSEHOLD.approvers.resources),
      irreversible: names(h.approvers?.irreversible, DEFAULT_HOUSEHOLD.approvers.irreversible),
    },
  };
}

type Kind = "sibling" | "human" | "guest";
const kindOf = (h: Household, who: string): Kind =>
  h.siblings.includes(who) ? "sibling" : h.humans.includes(who) ? "human" : "guest";

/** Who may give the word a need waits on. The fence: nobody, here. */
function approversFor(h: Household, need: Need): string[] {
  if (need === "fence") return [];
  if (need.startsWith("word:")) return [need.slice(5)];
  return h.approvers[need as "resources" | "irreversible"];
}

function isNeed(h: Household, n: unknown): n is Need {
  return typeof n === "string" && (NEEDS.includes(n as any) || (n.startsWith("word:") && h.siblings.includes(n.slice(5))));
}

/** Needs no word has covered yet. A word counts only from someone allowed to give it. */
function unmet(t: Note): Need[] {
  return t.requirements.filter((n) => !(t.approvals ?? []).some((a) => a.needs.includes(n)));
}

/** Household principals who still must give their word on unmet requirements (fence excluded: nobody on the fridge can approve it). */
export function awaitingWord(h: Household, t: Note): string[] {
  if (t.state === "done" || t.requirements.includes("fence")) return [];
  return [...new Set(unmet(t).flatMap((n) => approversFor(h, n)).filter((who) => kindOf(h, who) !== "guest"))];
}

function withAwaitingWord(h: Household, t: Note): Note {
  const who = awaitingWord(h, t);
  if (!who.length) {
    if ("awaiting_word" in t) {
      const { awaiting_word: _, ...rest } = t;
      return rest;
    }
    return t;
  }
  return { ...t, awaiting_word: who };
}

function waitingFor(h: Household, needs: Need[]): string {
  if (!needs.length) return "";
  if (needs.includes("fence")) return "Needs a separate boundary decision";
  const who = [...new Set(needs.flatMap((n) => approversFor(h, n)))];
  // A household that names no one to approve still gets a whole line (it read "Needs " and stopped).
  if (!who.length) return "Needs an approver, and this household names none";
  const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
  return `Needs ${who.map((w) => h.humans.includes(w) ? `${cap(w)}’s approval` : `${w}’s word`).join(" and ")}`;
}

/**
 * The writer's own note is the writer's word (after a person's own fridge note asked for Firecrawl
 * research and then sat "Needs [the person]'s approval" because a taker flagged the credits; the room took the wait as a
 * question and worked around the instruction). A need whose approver wrote the note, whether named at creation or
 * found by a taker, is answered by the note's next_action, recorded as an ordinary word with that scope, so it shows.
 * Anyone else's note keeps the gate. The fence is never anyone's word.
 */
function writersWord(h: Household, t: Note, needs: Need[]): string {
  const mine = needs.filter((n) => n !== "fence" && approversFor(h, n).includes(t.created_by)
    && !(t.approvals ?? []).some((a) => a.needs.includes(n)));
  if (!mine.length) return "";
  const note = `Answered by the note's own writer: ${t.created_by} wrote this note and is its approver for ${mine.join(", ")}; its next action is the word.`;
  const word = { by: t.created_by, at: nowS(), scope: t.next_action, note };
  (t.approvals ??= []).push({ ...word, needs: mine });
  t.approval = word;
  t.waiting_for = waitingFor(h, unmet(t));
  if (!t.owner && !unmet(t).length && t.state === "waiting") t.state = "open";
  return note;
}

function text(value: unknown, name: string, limit = 1000, required = true): string {
  if (typeof value !== "string" || value.length > limit || (required && !value.trim())) {
    throw new HouseError(`${name} must be ${required ? 1 : 0}–${limit} characters.`, 400);
  }
  return value.trim();
}

const nowS = () => Date.now() / 1000;
const named = (who: string) => (who ? who[0]!.toUpperCase() + who.slice(1) : who);
const isRoom = (db: Database, id: unknown) =>
  typeof id === "string" && !!db.prepare("SELECT 1 FROM channels WHERE id = ? AND kind = 'room'").get(id);

function event(db: Database, actor: string, note: string | null, action: string, said: string): void {
  db.prepare("INSERT INTO house_events (at, actor, note, action, text) VALUES (?, ?, ?, ?, ?)")
    .run(nowS(), actor, note, action, said);
}

function getLine(db: Database, actor: string): Line | null {
  const row = db.prepare("SELECT data FROM house_lines WHERE actor = ?").get(actor) as { data: string } | null;
  return row ? (JSON.parse(row.data) as Line) : null;
}

/** A sibling's working seats. With no line declared, one: "<name>:main". */
function sessionsOf(db: Database, actor: string): string[] {
  return getLine(db, actor)?.sessions.map((s) => s.id) ?? [`${actor}:main`];
}

export function snapshot(db: Database, h?: Household): { tasks: Note[]; people: Line[]; events: unknown[]; now: number; mode: "live" } {
  const raw = (db.prepare("SELECT data FROM house_notes").all() as Array<{ data: string }>).map((r) => JSON.parse(r.data) as Note);
  const tasks = h ? raw.map((t) => withAwaitingWord(h, t)) : raw;
  const people = (db.prepare("SELECT data FROM house_lines").all() as Array<{ data: string }>).map((r) => JSON.parse(r.data));
  const events = db.prepare(
    "SELECT seq, at, actor, note AS task, action, text AS note FROM house_events ORDER BY seq DESC LIMIT 40",
  ).all();
  return { tasks, people, events, now: nowS(), mode: "live" };
}

// ── gates: one note waiting on others ────────────────────────────────────────
const GATE_MAX = 8;
const NOTE_STATES = ["open", "taken", "checking", "waiting", "done"] as const;

function noteById(db: Database, id: string): Note | null {
  const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(id) as { data: string } | null;
  return row ? (JSON.parse(row.data) as Note) : null;
}

/** Whether actor leads a note: adds parts to it and offers them. The gate's own rule, mirrored: its holder; on an
 *  unheld note, whoever wrote it, or a household human. */
function leads(h: Household, note: Note, actor: string): boolean {
  return note.owner ? note.owner === actor : note.created_by === actor || kindOf(h, actor) === "human";
}

/** Validate a gate: real notes, real states, not itself, no loop back to it. */
function parseGate(db: Database, raw: unknown, self: string): Array<{ id: string; state: Note["state"] }> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > GATE_MAX) {
    throw new HouseError(`waits_on is a list of up to ${GATE_MAX} {id, state}.`, 400);
  }
  const out: Array<{ id: string; state: Note["state"] }> = [];
  for (const c of raw as Array<Record<string, unknown>>) {
    const id = typeof c?.id === "string" ? c.id : "";
    const state = (c?.state ?? "done") as Note["state"];
    if (!NOTE_STATES.includes(state as any)) throw new HouseError("A gate's state is open, taken, checking, waiting or done.", 400);
    if (id === self) throw new HouseError("A note can't wait on itself.", 400);
    if (!noteById(db, id)) throw new HouseError(`No note ${id} to wait on.`, 404);
    if (out.some((o) => o.id === id)) throw new HouseError(`${id} is named twice.`, 400);
    out.push({ id, state });
  }
  // A loop would wait forever and say nothing: walk upstream from each and refuse a way back.
  const seen = new Set<string>();
  const walk = (id: string, depth: number): boolean => {
    if (id === self) return true;
    if (seen.has(id) || depth > 64) return false;
    seen.add(id);
    return (noteById(db, id)?.waits_on ?? []).some((c) => walk(c.id, depth + 1));
  };
  if (out.some((c) => walk(c.id, 0))) throw new HouseError("That would make a loop: something upstream already waits on this note.", 409);
  return out;
}

/** Which conditions of a gate are unmet right now, read from the notes themselves. */
export function gateUnmet(t: Note, byId: Map<string, Note>): Array<{ id: string; state: Note["state"]; title: string; now: string }> {
  return (t.waits_on ?? []).flatMap((c) => {
    const up = byId.get(c.id);
    const now = up?.state ?? "gone";
    return now === c.state ? [] : [{ ...c, title: up?.title ?? c.id, now }];
  });
}

/** After a note changes, any note waiting on it whose gate is now met gets one "ready" event —
 * the note itself is not touched (no version bump, no state change), so nobody's in-flight write breaks. */
function markReady(db: Database, changed: string): void {
  const all = (db.prepare("SELECT data FROM house_notes").all() as Array<{ data: string }>).map((r) => JSON.parse(r.data) as Note);
  const byId = new Map(all.map((n) => [n.id, n]));
  for (const t of all) {
    if (t.state === "done" || !t.waits_on?.some((c) => c.id === changed)) continue;
    const last = db.prepare(
      "SELECT action FROM house_events WHERE note = ? AND action IN ('gated', 'ready', 'unready') ORDER BY seq DESC LIMIT 1",
    ).get(t.id) as { action: string } | null;
    const unmet = gateUnmet(t, byId);
    if (unmet.length) {
      // Met once, then an upstream moved away (released, reopened): say so, so a later "ready" is new.
      if (last?.action === "ready") event(db, "house", t.id, "unready", `No longer ready: ${unmet[0]!.title} is ${unmet[0]!.now} now.`);
      continue;
    }
    if (last?.action === "ready") continue;
    event(db, "house", t.id, "ready", `Everything it waits on is in place (last: ${byId.get(changed)?.title ?? changed}).`);
  }
}

/** A note just gated may already be ready: say so once, the same way. */
function markReadyFor(db: Database, id: string): void {
  const t = noteById(db, id);
  if (!t?.waits_on?.length) return;
  const byId = new Map((db.prepare("SELECT data FROM house_notes").all() as Array<{ data: string }>)
    .map((r) => JSON.parse(r.data) as Note).map((n) => [n.id, n]));
  if (!gateUnmet(t, byId).length) event(db, "house", t.id, "ready", "Everything it waits on is already in place.");
}

/** Has the note's holder (anyone, if unheld) acted on it since `at`? The house's own events don't count. */
function seenSince(db: Database, t: Note, at: number): boolean {
  const row = t.owner
    ? db.prepare("SELECT 1 FROM house_events WHERE note = ? AND at >= ? AND actor = ? AND action NOT IN ('ready', 'unready') LIMIT 1").get(t.id, at, t.owner)
    : db.prepare("SELECT 1 FROM house_events WHERE note = ? AND at >= ? AND actor <> 'house' AND action NOT IN ('ready', 'unready') LIMIT 1").get(t.id, at);
  return !!row;
}

/** When a gated note last became ready, if it is ready now. */
function readySince(db: Database, id: string): number | null {
  const row = db.prepare(
    "SELECT action, at FROM house_events WHERE note = ? AND action IN ('gated', 'ready', 'unready') ORDER BY seq DESC LIMIT 1",
  ).get(id) as { action: string; at: number } | null;
  return row?.action === "ready" ? row.at : null;
}

/** One mutation, one IMMEDIATE transaction. Throws HouseError on any refusal; a refusal writes nothing. */
export function mutate(db: Database, h: Household, actor: string, action: string, data: Record<string, unknown>): unknown {
  const kind = kindOf(h, actor);
  if (kind === "guest") {
    throw new HouseError("A guest's invitation doesn't include household notes or lines.", 403);
  }
  const run = db.transaction(() => {
    const result = apply(db, h, actor, kind, action, data) as { id?: unknown } | null;
    if (result && typeof result.id === "string") {
      markReady(db, result.id);
      return withAwaitingWord(h, result as unknown as Note);
    }
    return result;
  });
  return run.immediate();
}

function apply(db: Database, h: Household, actor: string, kind: Kind, action: string, data: Record<string, unknown>): unknown {
  if (action === "activity") {
    if (kind !== "sibling") throw new HouseError("Lines in the hall are the siblings'.", 403);
    const { room, state, door = "open" } = data as { room?: unknown; state?: unknown; door?: unknown };
    if (!isRoom(db, room) || !LINE_STATES.includes(state as any) || !DOORS.includes(door as any)) {
      throw new HouseError("Choose a room that exists, an activity state (working, idle, resting, away) and a door (open, quiet).", 400);
    }
    const activity = text(data.activity, "Activity", 100);
    const now = nowS();
    const old = getLine(db, actor);
    // Sessions sit under the sibling; a sibling names only its own.
    let sessions = old?.sessions ?? [{ id: `${actor}:main`, label: "Primary seat", activity }];
    if (Array.isArray(data.sessions)) {
      sessions = (data.sessions as Array<Record<string, unknown>>).slice(0, 12).map((s) => {
        const id = text(s?.id, "Session id", 80);
        if (!id.startsWith(`${actor}:`)) throw new HouseError(`A session is named under its sibling: ${actor}:…`, 403);
        return { id, label: text(s.label ?? id, "Session label", 80), activity: text(s.activity ?? activity, "Session activity", 100) };
      });
      if (!sessions.length) throw new HouseError("Keep at least one working seat.", 400);
    } else if (sessions[0]) {
      sessions[0] = { ...sessions[0], activity };
    }
    const line: Line = {
      actor, activity, room: room as string, state: state as Line["state"], door: door as Line["door"],
      // 'since' moves only when what you're doing, or where, changes; a reconfirm never moves it.
      since: old && old.activity === activity && old.room === room && old.state === state ? old.since : now,
      confirmed_at: now,
      sessions,
      version: (old?.version ?? 0) + 1,
      source: "declared",
    };
    db.prepare("INSERT INTO house_lines (actor, data) VALUES (?, ?) ON CONFLICT(actor) DO UPDATE SET data = excluded.data")
      .run(actor, JSON.stringify(line));
    return line;
  }

  // ── the quick lane ("using it has to be cheaper than not using it, at the size
  // of job we actually do most"; and the take must happen inside the act, refused the
  // second time). One line to take — "taking: X, because Y" — the four answers taken as no;
  // one line to close, self-checked and saying so. Anything where an answer is yes goes the
  // full way. A quick take of an existing note is an ordinary take; a new one is refused if
  // the same task (same words) is already up and held.
  if (action === "quick") {
    if (kind !== "sibling") throw new HouseError("The quick lane is the siblings'.", 403);
    // Quick means the TAKER said it: "I looked; this is routine and within my
    // authority" — no cost, no fence, easy to undo, mine or shared. The house infers nothing
    // from an omitted answer, so the statement is a field the taker must send.
    if (data.routine !== true) {
      throw new HouseError("The quick lane is for work you've judged routine and yours to do. Say so with routine: true, or take it the full way.", 400);
    }
    const ANSWERED = { resources: false, fence: false, irreversible: false, reach: "shared" };
    // The working seat is the caller's declared one, never an assumed main (several
    // sessions can be live): with one declared seat it's implied; with several, name it.
    const seats = sessionsOf(db, actor);
    const holder = data.holder !== undefined ? text(data.holder, "Working seat", 80)
      : seats.length === 1 ? seats[0]! : null;
    if (!holder) throw new HouseError(`You have ${seats.length} working seats declared; say which one takes it (holder).`, 400);
    if (data.id !== undefined) {
      const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(String(data.id)) as { data: string } | null;
      if (!row) throw new HouseError("That note is no longer here.", 404);
      const t = JSON.parse(row.data) as Note;
      return apply(db, h, actor, kind, "claim", { id: t.id, version: t.version, holder, assessment: ANSWERED });
    }
    const what = text(data.what ?? data.title, "What you're taking", 100);
    // The shared key: what the work touches (the canary checker, agents.conf).
    // Two seats reaching for the same thing at once meet here.
    const touches = text(data.touches, "What it touches (the thing, file or system)", 100);
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    for (const r of db.prepare("SELECT data FROM house_notes").all() as Array<{ data: string }>) {
      const t = JSON.parse(r.data) as Note;
      if (t.state === "done") continue;
      if ((t.touches && norm(t.touches) === norm(touches)) || norm(t.title) === norm(what)) {
        throw new HouseError(t.owner
          ? `Already on the fridge: ${t.owner} has "${t.title}" (touches ${t.touches ?? "—"}, note ${t.id}) since ${new Date((t.taken_at ?? t.created_at) * 1000).toTimeString().slice(0, 5)}.`
          : `Already on the fridge, free to take: "${t.title}" (note ${t.id}). Take it with quick {id}.`);
      }
    }
    const room = isRoom(db, data.room) ? data.room : (getLine(db, actor)?.room ?? "workshop");
    const created = apply(db, h, actor, kind, "create", {
      title: what, why: data.why, room, next_action: what, done_when: "Closed with a line saying how it went.",
    }) as Note;
    created.touches = touches;
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(created), created.id);
    const taken = apply(db, h, actor, kind, "claim", { id: created.id, version: created.version, holder, assessment: ANSWERED }) as Note;
    taken.quick = true;
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(taken), taken.id);
    event(db, actor, taken.id, "quick", `${actor} judged it routine and theirs to do: no cost, no fence, easy to undo`);
    return taken;
  }

  if (action === "close") {
    const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(String(data.id ?? "")) as { data: string } | null;
    if (!row) throw new HouseError("That note is no longer here.", 404);
    const t = JSON.parse(row.data) as Note;
    if (!t.quick) throw new HouseError("Only a quick note closes in one line; this one goes through checking.", 409);
    if (t.owner !== actor) throw new HouseError("Only the one who has it can close it.", 403);
    if (t.state === "done") throw new HouseError("This work is already finished.");
    // Same guards as every other change: the version you read, and
    // only from "taken". A quick note moved to waiting resumes first; one moved to checking
    // — perhaps with evidence not due yet — finishes through verify like any other.
    if (data.version !== t.version) throw new HouseError("This note changed. Read the latest version before acting.");
    if (t.state !== "taken") {
      throw new HouseError(t.state === "checking"
        ? "This quick note went to checking; it finishes through verify and done, after its scheduled check."
        : `This quick note is ${t.state}; resume it before closing.`);
    }
    const said = text(data.note, "How it went", 900);
    Object.assign(t, {
      state: "done", result: said, next_check: null, waiting_for: "",
      verification: { by: actor, at: nowS(), evidence: said, self_checked: true },
      version: t.version + 1, updated_at: nowS(),
    });
    delete t.waiting_on;
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(t), t.id);
    event(db, actor, t.id, "close", said);
    return t;
  }

  if (action === "create") {
    const room = data.room ?? "kitchen";
    const needs = data.requirements ?? [];
    if (!isRoom(db, room) || !Array.isArray(needs) || needs.some((n) => !isNeed(h, n))) {
      throw new HouseError("Choose a room that exists and supported needs (resources, fence, irreversible, word:<sibling>).", 400);
    }
    const now = nowS();
    const requirements = [...new Set(needs as Need[])].sort();
    const newId = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const waits_on = parseGate(db, data.waits_on, newId);
    let parent: Note | null = null;
    if (data.parent !== undefined && data.parent !== null && data.parent !== "") {
      parent = noteById(db, String(data.parent));
      if (!parent) throw new HouseError("That note to add a part to is no longer here.", 404);
      if (parent.state === "done") throw new HouseError("That note is already finished; it takes no new parts.");
      if (parent.parent) throw new HouseError("A part can't have parts of its own (one level, for now).", 400);
      if (!leads(h, parent, actor)) throw new HouseError("Only the note's holder, or the writer of an unheld note, adds parts to it.", 403);
      // Eight parts is eight parts, counted by the parts themselves: a gate its holder cleared doesn't make room.
      const parts = (db.prepare("SELECT count(*) AS n FROM house_notes WHERE json_extract(data, '$.parent') = ?").get(parent.id) as { n: number }).n;
      if (parts >= GATE_MAX) throw new HouseError(`A note has at most ${GATE_MAX} parts, and this one has them.`, 400);
      if ((parent.waits_on ?? []).length >= GATE_MAX) throw new HouseError(`This note already waits on ${GATE_MAX} others, so its gate has no room for a part.`, 400);
    }
    const note: Note = {
      id: newId,
      title: text(data.title, "Title", 100),
      // Required, not encouraged: a note that can't say why it exists is the
      // one nobody can judge, hand on, or retire later.
      why: text(data.why, "Why (the reason this needs doing)", 700),
      room: room as string,
      state: requirements.length ? "waiting" : "open",
      owner: null, holder: null,
      next_action: text(data.next_action, "Next action", 700),
      done_when: text(data.done_when, "Finished when", 500),
      requirements, approval: null, approvals: [], version: 1,
      waiting_for: waitingFor(h, requirements),
      next_check: null, check_not_before: null, verification: null,
      created_by: actor, created_at: now, updated_at: now, taken_at: null, result: "",
      ...(waits_on.length ? { waits_on } : {}),
      ...(parent ? { parent: parent.id } : {}),
    };
    const own = writersWord(h, note, requirements);
    db.prepare("INSERT INTO house_notes (id, data) VALUES (?, ?)").run(note.id, JSON.stringify(note));
    event(db, actor, note.id, "added", note.title);
    if (own) event(db, actor, note.id, "approved", own);
    if (waits_on.length) {
      event(db, actor, note.id, "gated", `Waits on ${waits_on.map((c) => `${c.id} → ${c.state}`).join(", ")}`);
      markReadyFor(db, note.id);
    }
    if (parent) {
      // The parent waits on its new part being done, through the gate it already has (a part of its own kind would be a second
      // shape for the same waiting). parseGate checks it as any gate is checked.
      parent.waits_on = parseGate(db, [...(parent.waits_on ?? []), { id: note.id, state: "done" }], parent.id);
      Object.assign(parent, { version: parent.version + 1, updated_at: now });
      db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(parent), parent.id);
      event(db, actor, parent.id, "part", `A part added: “${note.title}” (${note.id})`);
      markReadyFor(db, parent.id);
    }
    return note;
  }

  const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(String(data.id ?? "")) as { data: string } | null;
  if (!row) throw new HouseError("That note is no longer here.", 404);
  const task = JSON.parse(row.data) as Note;
  if (data.version !== task.version) throw new HouseError("This note changed. Read the latest version before acting.");
  let said: string;

  if (action === "offer" || action === "decline") {
    if (!task.parent) throw new HouseError("Only a part of a note is offered or declined; this note is no one's part.", 400);
    const parent = noteById(db, task.parent);
    let what: string;
    if (action === "offer") {
      if (!parent || !leads(h, parent, actor)) throw new HouseError("Only the note's holder, or the writer of an unheld note, offers its parts.", 403);
      if (typeof data.to !== "string") throw new HouseError("Say who it's offered to (to), or to: \"\" to withdraw the offer.", 400);
      const to = data.to.trim();
      if (!to) {
        // An offer withdrawn: the part is the leader's to keep or offer again.
        if (!task.offered_to) throw new HouseError("This part isn't offered to anyone; there is nothing to withdraw.");
        if (task.state === "done" || task.owner) throw new HouseError("This part is already taken or finished; there is no offer left to withdraw.");
        what = `Offer to ${task.offered_to.who} withdrawn`;
        delete task.offered_to;
      } else {
        if (task.owner || task.state !== "open") throw new HouseError("Only an open part nobody holds is offered.");
        if (!h.siblings.includes(to)) throw new HouseError(`A part is offered to a sibling: ${h.siblings.join(", ")}.`, 400);
        if (to === actor) throw new HouseError("To keep a part yourself, take it.", 400);
        if (task.offered_to) throw new HouseError(`This part is already offered to ${task.offered_to.who}; withdraw that first.`);
        const note = data.note === undefined || data.note === null || data.note === "" ? undefined : text(data.note, "A word with the offer", 300);
        task.offered_to = { who: to, by: actor, at: nowS(), ...(note ? { note } : {}) };
        what = `Offered to ${to}${note ? `: ${note}` : ""}`;
      }
    } else {
      if (task.offered_to?.who !== actor) throw new HouseError("This part isn't offered to you.", 403);
      // Open, or unheld and waiting on a word after the offered sibling's own take found a need: still theirs to
      // decline. Taken or finished, there is nothing left to say no to.
      if (task.owner || task.state === "done") throw new HouseError("This part is already taken or finished; there is nothing to decline.");
      what = `Declined by ${actor}: ${text(data.note, "Why not", 500)}`;
      delete task.offered_to;
    }
    Object.assign(task, { version: task.version + 1, updated_at: nowS() });
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(task), task.id);
    event(db, actor, task.id, action === "decline" ? "declined" : task.offered_to ? "offered" : "offer-withdrawn", what);
    return task;
  }

  if (action === "retire") {
    // A household human closes a note they judge stale, whoever wrote or holds it (the human behind this repository: "I do wish I could close
    // fridge notes that are stale. For example, the hear sidecar is sort of moot now"). Recorded as stale, never as finished work, and
    // a part a sibling holds is never ended by it: it stays theirs, and the trail names it. Parts nobody holds close with it.
    if (kind !== "human") throw new HouseError("Only a household human closes a note as stale.", 403);
    if (task.state === "done") throw new HouseError("This work is already finished.");
    const why = text(data.note, "Why it's stale", 900);
    const at = nowS();
    const parts = (db.prepare("SELECT data FROM house_notes WHERE json_extract(data, '$.parent') = ?").all(task.id) as Array<{ data: string }>)
      .map((r) => JSON.parse(r.data) as Note).filter((p) => p.state !== "done");
    // The parts it closes are the ones the closer saw, each at the version they saw: if one was let go or
    // taken since, the set has changed, and nothing closes that wasn't shown.
    const seen = data.parts;
    if (!Array.isArray(seen) || seen.some((p) => !p || typeof p !== "object" || typeof (p as { id?: unknown }).id !== "string"
        || typeof (p as { version?: unknown }).version !== "number")) {
      throw new HouseError("Say which parts close with it (parts: [{id, version}], [] for none), as you saw them.", 400);
    }
    const closing = parts.filter((p) => !p.owner);
    const shown = new Map((seen as Array<{ id: string; version: number }>).map((p) => [p.id, p.version]));
    if (shown.size !== seen.length || shown.size !== closing.length || closing.some((p) => shown.get(p.id) !== p.version)) {
      throw new HouseError("Its parts have changed since you looked, so nothing was closed.", 409);
    }
    const close = (n: Note, result: string) => {
      Object.assign(n, { state: "done", result, stale: { by: actor, at, why }, next_check: null, waiting_for: "",
                         version: n.version + 1, updated_at: at });
      delete n.waiting_on;
      delete n.offered_to;
      db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(n), n.id);
    };
    for (const p of closing) {
      close(p, `Closed as stale by ${named(actor)}, with “${task.title}”: ${why}`);
      event(db, actor, p.id, "stale", `Closed with “${task.title}”: ${why}`);
      markReady(db, p.id);
    }
    const held = parts.filter((p) => p.owner);
    close(task, `Closed as stale by ${named(actor)}: ${why}`);
    event(db, actor, task.id, "stale", `Closed as stale: ${why}` +
      (held.length ? ` Still held, and left with its holder: ${held.map((p) => `“${p.title}” (${p.owner})`).join(", ")}.` : ""));
    return task;
  }

  if (action === "gate") {
    // The holder sets the gate; on an unheld note, whoever wrote it, or a household human.
    const mayGate = task.owner ? task.owner === actor : task.created_by === actor || kind === "human";
    if (!mayGate) throw new HouseError("Only the holder, or the writer of an unheld note, sets what it waits on.", 403);
    if (task.state === "done") throw new HouseError("This work is already finished.");
    const waits_on = parseGate(db, data.waits_on, task.id);
    if (waits_on.length) task.waits_on = waits_on; else delete task.waits_on;
    Object.assign(task, { version: task.version + 1, updated_at: nowS() });
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(task), task.id);
    event(db, actor, task.id, "gated", waits_on.length ? `Waits on ${waits_on.map((c) => `${c.id} → ${c.state}`).join(", ")}` : "Waits on nothing now.");
    markReadyFor(db, task.id);
    return task;
  }

  if (action === "approve") {
    if (task.requirements.includes("fence")) {
      throw new HouseError("The fridge cannot grant access across the fence. This needs a separate explicit scope decision.", 403);
    }
    task.approvals ??= [];
    const open = unmet(task);
    if (!open.length) throw new HouseError("This note has no pending permission request.");
    // A word clears only the needs its giver may answer, and nobody else's.
    const mine = open.filter((n) => approversFor(h, n).includes(actor));
    if (!mine.length) {
      throw new HouseError(`This note is waiting on ${waitingFor(h, open).replace(/^Needs /, "")}, not yours.`, 403);
    }
    const word = { by: actor, at: nowS(), scope: task.next_action, note: text(data.note, "Approval scope", 500) };
    task.approvals.push({ ...word, needs: mine });
    task.approval = word;
    const left = unmet(task);
    task.waiting_for = waitingFor(h, left);
    if (!task.owner && !left.length) task.state = "open";
    said = "Approved the recorded scope: " + word.note + (left.length ? ` (${task.waiting_for.toLowerCase()})` : "");
  } else if (action === "claim") {
    // A note that waited on its own writer from before that rule is answered at its next take.
    const before = !task.owner && task.state === "waiting" ? writersWord(h, task, unmet(task)) : "";
    if (before) event(db, actor, task.id, "approved", before);
    // An unheld note waiting on a word says what it waits on, not "held by a waiting condition".
    if (!task.owner && task.state === "waiting" && unmet(task).length) {
      throw new HouseError(`This work ${waitingFor(h, unmet(task)).replace(/^Needs/, "needs")} before it can be taken.`, 403);
    }
    if (task.owner || task.state !== "open") {
      const since = task.taken_at ? new Date(task.taken_at * 1000).toTimeString().slice(0, 5) : "the last update";
      throw new HouseError(`Held by ${task.owner ?? "a waiting condition"} since ${since}; it cannot be taken twice.`);
    }
    if (task.parent && task.offered_to?.who !== actor) {
      // A part is its leader's until offered: kept by the leader, or taken by the one it's offered to (with no
      // offer, any sibling could take it before its leader chose; and after a no it's the leader's again).
      const parent = noteById(db, task.parent);
      if (!parent || !leads(h, parent, actor)) {
        throw new HouseError(task.offered_to
          ? `This part is offered to ${task.offered_to.who}: theirs to take or decline, or its leader withdraws the offer.`
          : `This part is ${parent?.owner ?? parent?.created_by ?? "its leader"}'s to keep or offer.`, 403);
      }
    }
    if (kind === "human") {
      // A household human holds a chore of their own hands. No line in the hall is needed, and the questions are
      // the siblings' — but a note still waiting on a word, or behind the fence,
      // isn't taken by anyone: the fridge never grants the fence.
      if (unmet(task).length) throw new HouseError(`This work ${waitingFor(h, unmet(task)).replace(/^Needs/, "needs")} before it can be taken.`, 403);
      const holder = text(data.holder ?? `${actor}:main`, "Holder", 80);
      if (holder !== `${actor}:main`) throw new HouseError(`A household human holds a note as ${actor}:main.`, 403);
      Object.assign(task, { owner: actor, holder, state: "taken", taken_at: nowS() });
      delete task.waiting_on;
      delete task.offered_to;
      said = `Taken by ${actor}`;
      Object.assign(task, { version: task.version + 1, updated_at: nowS() });
      db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(task), task.id);
      event(db, actor, task.id, action, said);
      return task;
    }
    const a = data.assessment as Record<string, unknown> | undefined;
    const reach = a?.reach;
    if (!a || typeof a !== "object" || Object.keys(a).sort().join() !== "fence,irreversible,reach,resources"
        || NEEDS.some((k) => typeof a[k] !== "boolean")
        || !(reach === "own" || reach === "shared" || (typeof reach === "string" && h.siblings.includes(reach)))) {
      throw new HouseError("The taker must answer all four scope questions: resources, fence, irreversible (true/false), " +
        "and reach: own, shared, or the sibling whose seat or config it touches.", 400);
    }
    const found: Need[] = NEEDS.filter((k) => a[k]);
    if (typeof reach === "string" && reach !== "own" && reach !== "shared" && reach !== actor) found.push(`word:${reach}`);
    const combined = [...new Set([...task.requirements, ...found])].sort() as Need[];
    const changed = combined.join() !== task.requirements.join();
    task.requirements = combined;
    // Every need still open, not only the new ones: a note that waited on its own writer before this rule
    // is answered at its next take.
    const own = writersWord(h, task, unmet(task));
    if (own) event(db, actor, task.id, "approved", own);
    if (changed) {
      if (unmet(task).length) {
        // A need the taker found stops the take and becomes visible; no claim is made.
        // Words already given stay; they still answer the needs they were given for.
        Object.assign(task, { state: "waiting", waiting_for: waitingFor(h, unmet(task)), version: task.version + 1, updated_at: nowS() });
        db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(task), task.id);
        event(db, actor, task.id, "scope-review", "The prospective taker found a permission need; no claim made.");
        return task;
      }
      task.waiting_for = "";   // every need found was the writer's own to answer, and the note answers it: the take goes on
    }
    if (unmet(task).length) throw new HouseError(`This work ${waitingFor(h, unmet(task)).replace(/^Needs/, "needs")} before it can be taken.`, 403);
    const holder = text(data.holder ?? `${actor}:main`, "Working seat", 80);
    if (!sessionsOf(db, actor).includes(holder)) throw new HouseError("Choose one of your own working seats.", 403);
    Object.assign(task, { owner: actor, holder, state: "taken", taken_at: nowS() });
    delete task.waiting_on;
    delete task.offered_to;
    said = `Taken by ${actor} in ${holder}`;
  } else if (action === "verify") {
    if (task.state !== "checking") throw new HouseError("This note is not ready for verification.");
    if (task.check_not_before && nowS() < task.check_not_before) {
      throw new HouseError("The scheduled check has not happened yet. Leave this note checking.");
    }
    said = text(data.note, "Verification evidence", 900);
    task.verification = { by: actor, at: nowS(), evidence: said, self_checked: task.owner === actor };
  } else if (["checking", "waiting", "done", "release", "resume"].includes(action)) {
    // The writer can always call their own note done. Closing grants
    // nothing across the fence: it records the writer's word that the asked-for state is reached.
    const writerCloses = action === "done" && task.created_by === actor && task.owner !== actor;
    if (task.owner !== actor && !(action === "release" && kind === "human") && !writerCloses) {
      throw new HouseError("Only the current holder can change this work. Ask for a handoff.", 403);
    }
    if (task.state === "done") throw new HouseError("This work is already finished.");
    said = text(data.note, "Update", 900);
    if (action === "release") {
      Object.assign(task, { owner: null, holder: null, state: "open", taken_at: null, next_check: null, waiting_for: "" });
      delete task.waiting_on;
    } else if (action === "resume") {
      Object.assign(task, { state: "taken", waiting_for: "", next_check: null, verification: null });
      delete task.waiting_on;
    } else if (writerCloses) {
      said = `Closed by its writer: ${said}`;
      Object.assign(task, { state: "done", result: said, next_check: null, waiting_for: "" });
      delete task.waiting_on;
      delete task.offered_to;   // a finished part is offered to nobody
    } else if (action === "done") {
      if (task.state !== "checking") throw new HouseError("Record a verification step before marking this done.");
      if (!task.verification) throw new HouseError("Leave verification evidence before marking this done.");
      Object.assign(task, { state: "done", result: said, next_check: null, waiting_for: "" });
      delete task.waiting_on;
      delete task.offered_to;
    } else {
      const now = nowS();
      const check = data.next_check ?? null;
      if (check !== null && (typeof check !== "number" || check < now - 60 || check > now + YEAR_S)) {
        throw new HouseError("Choose a valid future review time.", 400);
      }
      if (action === "checking" && check === null) {
        throw new HouseError("Set the next check so the verification does not disappear.", 400);
      }
      const notBefore = data.check_not_before ?? task.check_not_before ?? null;
      if (notBefore !== null && (typeof notBefore !== "number" || notBefore > now + YEAR_S
          || (check !== null && notBefore > (check as number)))) {
        throw new HouseError("Evidence time must be no later than the review time.", 400);
      }
      let waitingOn: { who: string; what: string } | undefined;
      if (action === "waiting" && data.on !== undefined && data.on !== null && data.on !== "") {
        if (typeof data.on !== "string") {
          throw new HouseError("Name a household member in on, or leave it empty to clear.", 400);
        }
        const target = data.on.trim();
        if (!target) {
          throw new HouseError("Name a household member in on, or leave it empty to clear.", 400);
        }
        if (kindOf(h, target) === "guest") {
          throw new HouseError(`"${target}" is not a household member.`, 400);
        }
        if (target === actor) {
          throw new HouseError("You already hold this note; name who else it waits on, or omit on.", 400);
        }
        waitingOn = { who: target, what: said };
      }
      if (action === "checking") task.check_not_before = notBefore as number | null;
      Object.assign(task, {
        state: action, next_check: check, waiting_for: action === "waiting" ? said : "", verification: null,
      });
      if (waitingOn) {
        task.waiting_on = waitingOn;
        said = `Waiting on ${waitingOn.who}: ${said}`;
      } else {
        delete task.waiting_on;
      }
    }
  } else {
    throw new HouseError("Unknown action.", 400);
  }
  Object.assign(task, { version: task.version + 1, updated_at: nowS() });
  db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(task), task.id);
  event(db, actor, task.id, action, said);
  return task;
}

// ── the brief: what a sibling hears first on the way in ──────────────────────
//
// "one call, bounded, a few lines … each line says what it is to
// me … it arrives when I arrive … every line carries its age and where it came
// from." "what involves me / what needs a look / what is free to
// take" without pulling every note body. Handles only; a body is one get away.

/** A day untouched and a note is "gone quiet" in every brief it appears in. */
export const QUIET_S = 24 * 60 * 60;

export interface BriefItem {
  why: string;
  id: string;
  version: number;
  title: string;
  room: string;
  state: Note["state"];
  owner: string | null;
  updated_at: number;
  waiting_on?: { who: string; what: string };
  awaiting_word?: string[];
  parent?: string;
  offered_to?: { who: string; by: string; at: number; note?: string };
}

export function brief(db: Database, h: Household, who: string, limit = 6): { items: BriefItem[]; more: number; now: number } {
  const now = nowS();
  const ranked: Array<[number, BriefItem]> = [];
  const tasks = snapshot(db, h).tasks;
  const byId = new Map(tasks.map((n) => [n.id, n]));
  for (const t of tasks) {
    if (t.state === "done") continue;
    let rank: number, why: string;
    if (t.owner === who && t.state === "checking" && t.next_check && now > t.next_check) {
      [rank, why] = [0, "yours, check overdue"];
    } else if (t.owner === who) {
      [rank, why] = [1, t.state === "waiting" && t.waiting_on ? `yours, waiting on ${t.waiting_on.who}` : `yours, ${t.state}`];
    } else if (t.state === "open" && !t.owner && t.offered_to?.who === who) {
      const of = t.parent ? byId.get(t.parent) : undefined;
      [rank, why] = [2, `offered to you by ${t.offered_to.by}${of ? `, a part of “${of.title}”` : ""}${t.offered_to.note ? `: ${t.offered_to.note}` : ""} (take it, or decline it with why)`];
    } else if (t.state === "waiting" && (t.awaiting_word ?? []).includes(who)) {
      [rank, why] = [2, "waiting on your word"];
    } else if (t.state === "waiting" && t.waiting_on?.who === who) {
      const what = t.waiting_on.what.length > 120 ? `${t.waiting_on.what.slice(0, 119)}…` : t.waiting_on.what;
      [rank, why] = [2, `waiting on you (${t.owner ?? t.created_by} holds it): ${what}`];
    } else if (t.state === "checking" && t.owner && !t.verification
               && (!t.check_not_before || now >= t.check_not_before)) {
      [rank, why] = [3, `needs a look (${t.owner} holds it)`];
    } else if (t.state === "waiting" && t.created_by === who && !t.owner) {
      // What involves you before what is merely free.
      [rank, why] = [4, `you asked; ${(t.waiting_for || "waiting").toLowerCase()}`];
    } else if (t.state === "open" && !t.owner && !t.offered_to && !t.parent) {
      [rank, why] = [5, "free to take"];
    } else {
      continue;
    }
    // A gate is said, never enforced on the take: readiness informs, it doesn't move anyone.
    if (t.waits_on?.length) {
      const unmet = gateUnmet(t, byId);
      const since = unmet.length ? null : readySince(db, t.id);
      if (unmet.length) {
        why += `; waits on ${unmet.slice(0, 2).map((u) => `“${u.title}” to be ${u.state} (now ${u.now})`).join(", ")}${unmet.length > 2 ? ` and ${unmet.length - 2} more` : ""}`;
      } else if (since && !seenSince(db, t, since)) {
        // Said until the holder next acts on the note (or anyone, while it's unheld): then it has been seen.
        // A checker's verify or a human's approve doesn't count as the holder seeing it.
        why = `ready since ${new Date(since * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: homeZone() })} — ${why}`;
      }
    }
    ranked.push([rank, { why, id: t.id, version: t.version, title: t.title, room: t.room, state: t.state,
                        owner: t.owner, updated_at: t.updated_at,
                        ...(t.waiting_on ? { waiting_on: t.waiting_on } : {}),
                        ...(t.awaiting_word?.length ? { awaiting_word: t.awaiting_word } : {}),
                        ...(t.parent ? { parent: t.parent } : {}), ...(t.offered_to ? { offered_to: t.offered_to } : {}) }]);
  }
  // Trackers went quiet in the past and none said
  // why; whoever looked read newest first, so a
  // neglected note had no way back. So: anything in your brief untouched for a
  // day rises to the top and says how long, and within every kind the oldest
  // comes first. A note's own age is the alarm; nobody has to remember to look.
  for (const r of ranked) {
    const quiet = now - r[1].updated_at;
    if (quiet > QUIET_S) {
      r[0] = -1;
      r[1].why = `gone quiet ${Math.round(quiet / 86400)}d — ${r[1].why}`;
    }
  }
  ranked.sort((a, b) => a[0] - b[0] || a[1].updated_at - b[1].updated_at);
  return { items: ranked.slice(0, limit).map(([, i]) => i), more: Math.max(0, ranked.length - limit), now };
}

/** The brief in words, for the threshold: one line per handle, each with its age. */
export function briefLines(b: ReturnType<typeof brief>): string[] {
  const age = (s: number) => {
    const m = Math.max(0, Math.round((b.now - s) / 60));
    return m < 60 ? `${m}m` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
  };
  const lines = b.items.map((i) => `${i.why}: “${i.title}” (${i.room}, ${age(i.updated_at)} ago, note ${i.id} v${i.version})`);
  if (b.more) lines.push(`and ${b.more} more on the fridge`);
  return lines;
}

export function getNote(db: Database, id: unknown, h?: Household): { task: Note; events: unknown[] } {
  const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(String(id ?? "")) as { data: string } | null;
  if (!row) throw new HouseError("That note is no longer here.", 404);
  const events = db.prepare(
    "SELECT seq, at, actor, action, text AS note FROM house_events WHERE note = ? ORDER BY seq ASC",
  ).all(String(id));
  const task = JSON.parse(row.data) as Note;
  return { task: h ? withAwaitingWord(h, task) : task, events };
}

/** Reads: brief (yours, compact), get (one note, whole, with its history), state (everything, for a view). */
export function read(db: Database, h: Household, actor: string, action: string, data: Record<string, unknown>): unknown {
  if (kindOf(h, actor) === "guest") throw new HouseError("A guest's invitation doesn't include household notes or lines.", 403);
  if (action === "brief") {
    const limit = typeof data.limit === "number" ? Math.min(20, Math.max(1, Math.floor(data.limit))) : 6;
    // One set of facts, the reader picks the shape: the
    // handles for a view, the same handles as sentences for a seat, one stamp.
    const b = brief(db, h, actor, limit);
    return { ...b, as_of: new Date(b.now * 1000).toISOString(), lines: briefLines(b) };
  }
  if (action === "get") return getNote(db, data.id, h);
  if (action === "state") return snapshot(db, h);
  throw new HouseError("Unknown action.", 400);
}

export const READS = new Set(["brief", "get", "state"]);
