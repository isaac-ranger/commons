/**
 * A feed: something the world reads from outside itself on its own clock, so nobody's tick pumps it (world server, piece 4).
 * One row, no place, holding the last reading and when it was read. The read runs outside apply against its deadline (the core's
 * ask), so a network that hangs can't hold the world up. A read that fails keeps the last reading: what that's worth is for the
 * reader to work out from the reading's own time, so unknown stays unknown and nothing is guessed.
 *
 * Nothing goes out unless `told()` says so, and that door closes as well as opens: a feed that isn't told
 * gets no row, and one with a row from before has no wake and asks nothing, so unsetting the word and restarting is enough. Its last
 * reading stays, and ages. A strange answer is only unread: if `shape` throws, the last reading stands and the feed asks again, so a
 * bad answer can't end it. Which of Earth's readings stay is each owner's call (brief): this is only the shape, and a reading doesn't
 * have to come from Earth.
 */
import type { Kind } from "../core.ts";

export type FeedOpts = {
  /** The kind's name, and the row's id: what a reader asks ctx.entity for. */
  kind: string;
  /** Fetch the raw answer. Runs outside apply; may hang, throw or lie. */
  get(): unknown;
  /** Make a reading of the raw answer, as of now. Runs inside apply, so it does no I/O. */
  shape(raw: unknown, now: number): unknown;
  /** Has the engine been told this feed may run? */
  told(): boolean;
  everyMs: number;
  /** How soon to ask again after an ask that didn't answer, and how soon a new row first asks. */
  retryMs: number;
  deadlineMs: number;
};

/** What read answers when the feed isn't told: nothing fetched, and nothing to make a reading of. */
/** How old a reading is, in words. A reader works out the age as it speaks, so it's never stored. */
export const ageWords = (min: number) => (min < 1 ? "just now" : min === 1 ? "a minute ago" : min < 60 ? `${min} minutes ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`);

const NOT_TOLD = Symbol("not told");

export function feed(o: FeedOpts): Kind {
  return {
    kind: o.kind,
    deadlineMs: o.deadlineMs,
    seeds: () => (o.told() ? [{ id: o.kind, room: null, place: null, data: {} }] : []),
    // From its own last good read, so a restart or a reload doesn't push the next one back, and always ahead of now, so it can't spin.
    nextWake: (e, now) => (o.told() ? Math.max(now + o.retryMs, (e.data.read_at ?? 0) + o.everyMs) : null),
    read: () => (o.told() ? o.get() : NOT_TOLD), // a wake already in the row from before the word was taken back
    onRead(_e, raw, ctx) {
      if (raw === NOT_TOLD) return;
      let reading: unknown;
      try { reading = o.shape(raw, ctx.now); }
      catch (e) { console.error(`world: ${o.kind}: couldn't make a reading of what came back: ${(e as Error).message}`); return; }
      ctx.set({ reading, read_at: ctx.now });
    },
  };
}
