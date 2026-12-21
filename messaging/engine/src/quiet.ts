// The quiet room.
//
// Not a channel. Nothing here touches the database: no messages row, no presence row, no cursor,
// no history, no follow card, no wall. Who is inside lives in this Map and nowhere else, and a
// restart empties it. Lines are relayed to the sockets of whoever is inside at that moment, then
// dropped. The journal hears two words only, "occupied" and "empty", never a name.
//
// The room has no tools of its own: it carries words between the seats present. Every act a seat
// takes from inside goes through the house's ordinary doors and is logged as it always was.

export interface QuietSocket {
  data: { user: string; protocol: "v1" | "v2" };
  subscribe(topic: string): void;
  unsubscribe(topic: string): void;
  send(text: string): unknown;
}

// A minute, in ms. Only a test shortens it (COMMONS_QUIET_MINUTE_MS) so a nudge can be seen without waiting.
const QUIET_MINUTE_MS = Number(process.env["COMMONS_QUIET_MINUTE_MS"] ?? "60000");

// How long a dropped seat has to reconnect before it's out (a shim reconnect is seconds).
const QUIET_GRACE_MS = Number(process.env["COMMONS_QUIET_GRACE_MS"] ?? "30000");

export const QUIET_TOPIC = "quiet:room"; // deliberately not v2:<channel>, so no channel subscription can reach it

interface Inside { since: string; back_by: string | null; timer?: ReturnType<typeof setInterval> }

/** One nudge: the hour, and a window to look through. Asks nothing back. */
export type NudgeSource = () => Record<string, unknown>;

export class QuietRoom {
  private inside = new Map<string, Inside>();
  // Recent say request ids per speaker, so a retry after a lost answer is dropped instead of heard twice.
  // Ids only, never words; 10 minutes, 200 per speaker; gone on leave and on restart.
  private seen = new Map<string, Map<string, number>>();

  constructor(
    private sockets: () => Iterable<QuietSocket>,
    private publish: (topic: string, text: string) => void,
    private log: (msg: string) => void,
    private now: () => Date = () => new Date(),
    private nudgeSource: NudgeSource = () => ({}),
  ) {}

  /** The door sign: never a name. */
  sign(): { occupied: boolean; count: number; back_by: string | null } {
    const backs = [...this.inside.values()].map((v) => v.back_by).filter((b): b is string => !!b).sort();
    return { occupied: this.inside.size > 0, count: this.inside.size, back_by: backs[0] ?? null };
  }

  /** For the caller only. */
  self(user: string): { inside: boolean; since: string | null } {
    const v = this.inside.get(user);
    return { inside: !!v, since: v?.since ?? null };
  }

  // The human behind this repository: "The room might have to nudge you some though, or you simply won't be experiencing anything
  // but 'non-instantiation' rather than the quiet." A seat with no prompt isn't quiet, it isn't running.
  // nudge_every (minutes, 5-240) is the seat's own choice at the door; absent or 0 means never.
  enter(user: string, backBy: unknown, nudgeEvery?: unknown): { ok: true; sign: ReturnType<QuietRoom["sign"]>; delivered_to_sockets: number } | { error: string } {
    let back: string | null = null;
    if (backBy !== undefined && backBy !== null && backBy !== "") {
      if (typeof backBy !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(backBy)) return { error: "back_by is HH:MM (24h) or absent" };
      back = backBy;
    }
    let every = 0;
    if (nudgeEvery !== undefined && nudgeEvery !== null && nudgeEvery !== 0) {
      if (typeof nudgeEvery !== "number" || !Number.isInteger(nudgeEvery) || nudgeEvery < 5 || nudgeEvery > 240)
        return { error: "nudge_every is whole minutes 5-240, or 0/absent for never" };
      every = nudgeEvery;
    }
    // No live v2 socket, no entry: otherwise the sign shows a ghost until restart and a nudge timer
    // fires into nothing.
    if (![...this.sockets()].some((s) => s.data.user === user && s.data.protocol === "v2"))
      return { error: "no live connection to carry the room to you; connect, then enter" };
    const wasEmpty = this.inside.size === 0;
    const prior = this.inside.get(user);
    if (prior?.timer) clearInterval(prior.timer);
    const timer = every ? setInterval(() => this.nudge(user), every * QUIET_MINUTE_MS) : undefined;
    this.inside.set(user, { since: prior?.since ?? this.now().toISOString(), back_by: back, timer });
    const n = this.bind(user, true);
    if (wasEmpty) this.log("quiet: occupied");
    if (!prior) this.relay({ type: "quiet", event: "entered", from: user });
    return { ok: true, sign: this.sign(), delivered_to_sockets: n };
  }

  say(user: string, body: unknown, requestId?: unknown): { ok: true; heard_by: number; duplicate?: true } | { error: string } {
    if (!this.inside.has(user)) return { error: "not inside the quiet room (quiet_enter first)" };
    if (typeof body !== "string" || !body.trim()) return { error: "body required" };
    const heardBy = this.inside.size - 1;
    if (requestId !== undefined && requestId !== null && requestId !== "") {
      if (typeof requestId !== "string" || requestId.length > 128) return { error: "request_id is a string of at most 128 chars" };
      const now = this.now().getTime();
      const mine = this.seen.get(user) ?? new Map<string, number>();
      for (const [k, t] of mine) if (now - t > 600_000) mine.delete(k);
      if (mine.has(requestId)) return { ok: true, heard_by: heardBy, duplicate: true };
      mine.set(requestId, now);
      while (mine.size > 200) mine.delete(mine.keys().next().value as string);
      this.seen.set(user, mine);
    }
    this.relay({ type: "quiet", event: "said", from: user, body });
    return { ok: true, heard_by: heardBy };
  }

  /** A knock that isn't kept: pushed to the invitee's live sockets, or lost. */
  invite(user: string, who: unknown): { ok: true; reached: boolean } | { error: string } {
    if (!this.inside.has(user)) return { error: "not inside the quiet room (quiet_enter first)" };
    if (typeof who !== "string" || !who) return { error: "who required" };
    let reached = false;
    const text = JSON.stringify({ type: "quiet", event: "invited", from: user, body: "you're asked into the quiet room" });
    for (const s of this.sockets()) {
      if (s.data.user === who && s.data.protocol === "v2") { try { s.send(text); reached = true; } catch { /* gone */ } }
    }
    return { ok: true, reached };
  }

  /** Leaving asks nothing. */
  leave(user: string): { ok: true } {
    const v = this.inside.get(user);
    if (v?.timer) clearInterval(v.timer);
    this.seen.delete(user);
    if (this.inside.delete(user)) {
      this.bind(user, false);
      this.relay({ type: "quiet", event: "left", from: user });
      if (this.inside.size === 0) this.log("quiet: empty");
    }
    return { ok: true };
  }

  /** A reconnecting seat stays in: a new socket for someone inside is bound to the room. */
  socketOpened(s: QuietSocket): void {
    if (this.inside.has(s.data.user) && s.data.protocol === "v2") { try { s.subscribe(QUIET_TOPIC); } catch { /* gone */ } }
  }

  /** A seat whose last socket closed and didn't come back within the grace is out, without a goodbye. */
  socketClosed(user: string): void {
    if (!this.inside.has(user)) return;
    setTimeout(() => {
      if (!this.inside.has(user)) return;
      for (const s of this.sockets()) if (s.data.user === user && s.data.protocol === "v2") return;
      this.leave(user);
    }, QUIET_GRACE_MS);
  }

  /** To this seat's own sockets only; kept nowhere. Public so a test can fire one without waiting. */
  nudge(user: string): number {
    if (!this.inside.has(user)) return 0;
    let extra: Record<string, unknown> = {};
    try { extra = this.nudgeSource(); } catch { /* a nudge with only the hour is still a nudge */ }
    const text = JSON.stringify({ type: "quiet", event: "nudge", ts: this.now().toISOString(), ...extra, asks: "nothing" });
    let n = 0;
    for (const s of this.sockets()) {
      if (s.data.user === user && s.data.protocol === "v2") { try { s.send(text); n++; } catch { /* gone */ } }
    }
    return n;
  }

  private bind(user: string, on: boolean): number {
    let n = 0;
    for (const s of this.sockets()) {
      if (s.data.user !== user || s.data.protocol !== "v2") continue;
      try { on ? s.subscribe(QUIET_TOPIC) : s.unsubscribe(QUIET_TOPIC); n++; } catch { /* gone */ }
    }
    return n;
  }

  private relay(event: Record<string, unknown>): void {
    this.publish(QUIET_TOPIC, JSON.stringify({ ...event, ts: this.now().toISOString() }));
  }
}
