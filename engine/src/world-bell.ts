/**
 * The seat's side of the ring. The engine decides ring when it writes each outbox row, so the rule
 * lives in one place; a shim only obeys it. This is the obeying, for the Claude shim:
 *
 * - A row that rings becomes one channel notification, which is a turn, and turns are the person's allowance.
 * - A row that rides along is held, and handed over with the next ring: the newest whole, the rest counted (look to see them; a
 *   look's news has them all). Nothing that rides along is ever a turn of its own.
 * - A seat that's resting or away is woken by nothing: its rings ride along too (the card's rows).
 * - It keeps the cursor (the last seq it was handed), so a reconnect resumes; a gap frame (no cursor, or one the outbox no longer
 *   covers) is said with the next ring as "some may be missing", never read as quiet.
 *
 * Pure, so its rules are tested without a socket; the shim feeds it frames.
 */

import { avatarShiftLine } from "../../interaction/mind-forms.ts";

export type WorldFrame = {
  type: "world";
  seq?: number;
  /** When the world wrote it (epoch ms). */
  ts?: number;
  world?: Record<string, unknown>;
  at?: { room: string; place: string } | null;
  past?: boolean;
  ring?: boolean;
  gap?: boolean;
  why?: string;
};

/** How many ride-alongs are held between rings; past this the oldest go, and are counted. */
export const HELD_MAX = 50;
/** How long the world keeps a row for a look (core.ts OUTBOX_KEEP_MS; world-bell.test.ts holds them equal). A held row older than
 *  this isn't promised to a look: it's counted as gone. */
export const HELD_FOR_MS = 10 * 60_000;

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** One world event in a line, from the event's own words if it has them. Says nothing of who where the event doesn't. */
export function worldLine(f: WorldFrame): string {
  const w = f.world ?? {};
  // The house's own name for them when the world sent one (who_name), else the name it keys them by.
  const who = typeof w.who_name === "string" && w.who_name ? cap(w.who_name) : typeof w.who === "string" ? cap(w.who) : "";
  const kind = typeof w.kind === "string" ? w.kind : "";
  const line = typeof w.words === "string" && w.words.trim() ? w.words.trim()
    : kind === "arrived" ? `${who} came to where you are.` // your own place; "came into the room" is elsewhere in it
    : kind === "came-in" ? `${who} came into the room.` // somewhere else in your room, not your own place
    : kind === "stayed" ? `${who} is here.`
    : kind === "left" ? `${who} left.`
    : kind === "asleep" ? `${who} fell asleep.`
    : kind === "called" ? `${who} is calling you.`
    : kind === "knock" ? `${who} knocked at your door.`
    : kind === "marked" ? `Someone left a ${typeof w.mark === "string" ? w.mark : "mark"} here.`
    : kind === "avatar" ? avatarShiftLine(who, w)
    : `${kind || "Something happened"}${who ? `: ${who}` : ""}.`;
  return f.past && f.at ? `${line} (at ${f.at.room}/${f.at.place}, where you were)` : line;
}

export class WorldBell {
  private held: WorldFrame[] = [];
  private dropped = 0;
  private gap: string | null = null;
  private cursor: number | null = null;
  constructor(private o: { quiet: () => boolean; heldMax?: number; now?: () => number }) {}

  /** The last seq handed over, for world_since on a reconnect; null before any. */
  get since(): number | null { return this.cursor; }

  /** A frame from the socket. Returns the notification's words if this is a turn, or null if it waits for one. */
  take(f: WorldFrame): string | null {
    if (f.gap) { this.gap = f.why || "the world's news has a gap"; return null; }
    if (Number.isInteger(f.seq)) this.cursor = Math.max(this.cursor ?? 0, f.seq!);
    if (f.ring === true && !this.o.quiet()) {
      const words = [worldLine(f), ...this.flush()].join(" ");
      return words;
    }
    // An instruction to pull goes stale. It must never ride along on another turn.
    if (f.world?.deckBell) return null;
    this.held.push(f);
    const max = this.o.heldMax ?? HELD_MAX;
    while (this.held.length > max) { this.held.shift(); this.dropped++; }
    return null;
  }

  /** What's been held, said once: the newest whole, the rest counted; and a gap, if there was one. */
  private flush(): string[] {
    const out: string[] = [];
    const now = this.o.now?.() ?? Date.now();
    const fresh = this.held.filter((f) => typeof f.ts !== "number" || now - f.ts <= HELD_FOR_MS);
    const gone = this.held.length - fresh.length;
    const n = fresh.length + this.dropped;
    if (n) {
      const newest = fresh[fresh.length - 1];
      out.push(`Also, since: ${newest ? worldLine(newest) : "something"}${n > 1 ? ` (and ${n - 1} more; look to see them)` : ""}`);
    }
    if (gone) out.push(`${gone === 1 ? "One thing" : `${gone} things`} from more than ten minutes ago ${gone === 1 ? "is" : "are"} gone from the world's news.`);
    if (this.gap) out.push(`Some of the world's news may be missing (${this.gap}); look afresh.`);
    this.held = []; this.dropped = 0; this.gap = null;
    return out;
  }
}
