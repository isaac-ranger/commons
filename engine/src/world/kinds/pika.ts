/**
 * The pika who lives in the trailhead's cairn, as a kind in the world. Its rules are interaction/pika.ts; this only
 * seats it, as cat.ts seats Cinder:
 *
 * - One row, id "pika", at the trailhead's cairn, and it never leaves the clearing.
 * - It's seen only by being there. A look is also how it hears you: somebody it isn't used to looks round the clearing, and if it was out
 *   it has squeaked and gone in before they've read a word. A look never steps it otherwise; the loop does that when it's due.
 * - No verbs. There's nothing to do to it, and nothing it tells anybody.
 */
import { sunOverYard } from "../../../../interaction/sun.ts";
import { advance, fittingPika, fresh, notice, wake, wordsAt, type PikaState, type PikaWorld } from "../../../../interaction/pika.ts";
import type { Ctx, Kind } from "../core.ts";
import { ID as CAT } from "./cat.ts";

export const ID = "pika";
const ROOM = "trailhead";

const worldOf = (ctx: Ctx): PikaWorld => ({
  here: () => ctx.here(ROOM),
  still: (who) => ctx.entity(who)?.room === ROOM,
  cat: () => ctx.entity(CAT)?.room === ROOM,
  phase: (at) => sunOverYard(at).phase,
});
const data = (s: PikaState) => s as unknown as Record<string, unknown>;

const pika: Kind = {
  kind: "pika",
  seeds: () => [{ id: ID, room: ROOM, place: "cairn", data: {} }],
  nextWake(e, now) {
    const s = fittingPika(e.data);
    return Math.max(s ? wake(s, now) : now, now + 1);
  },
  onWake(e, ctx) {
    const s = fittingPika(e.data) ?? fresh(ctx.now);
    advance(s, worldOf(ctx), ctx.now);
    ctx.set(data(s));
  },
  describe(e, viewer, ctx) {
    const s = fittingPika(e.data);
    if (!s || viewer.room !== ROOM) return undefined;
    const w = worldOf(ctx);
    notice(s, w, ctx.now, viewer.who);
    ctx.set(data(s));
    return wordsAt(s, w, viewer.place, ctx.now);
  },
};

export default pika;
