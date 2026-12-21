/**
 * News, and saying you've seen it (world server, piece 2; from the brief's "what you've been told is an explicit
 * acknowledgment, not a history").
 *
 * A look carries `news`: what the outbox still holds for you that this route hasn't acknowledged, each framed as the ear frames it,
 * so an event about a place you've since left reads as past. Making a view, writing it to a socket, a host taking it and a seat
 * reading it are four different events, so a look never uses anything up. Only `ack` does, naming the view it saw and the rev it
 * saw it at. A second client's look (his page, a browser) can't use up the seat's news, because acks are per route.
 *
 * Acks live in memory, per body and route, as the brief says: a restart brings news back, which is fine, and the world keeps no
 * record of what anyone has read. A view is remembered only so it can be acked: whose, by which route, at what rev, and the last
 * seq it showed. An ack refuses if its view wasn't presented by this process to this body on this route, or if the body has moved
 * since (its rev), and then the answer is to look again. If the window has taken something told to this body past the route's
 * mark, or the route has no mark and anything of the body's may have been taken, its next look says `gap`: the view
 * is a fresh snapshot, and news may be missing, never "nothing happened". Only the body's own: others' news ageing out is no gap.
 */
import { deckCall } from "./deck-call.ts";
import type { State } from "../../../interaction/boat-laws.ts";
import type { Told, WorldCore } from "./core.ts";

/** World events are typed apart from speech: never commons.event/v2, never an author. */
export const WORLD_PROTOCOL = "commons.world/v1";
/** How many presented views are remembered for acking, newest kept. A view past this is acked by looking again. */
export const VIEWS_KEPT = 256;
/** How many body-and-route marks are kept. Losing one only brings that route's news back. */
export const MARKS_KEPT = 1024;
const ROUTE = /^[a-z][a-z0-9-]{0,31}$/;

/** One told event as a client sees it, on the ear and in a look alike. */
export function frameOf(core: WorldCore, name: string, t: Told) {
  const me = core.entity(name);
  const at = t.event.at;
  // What's owed is fixed when written: an event about a place you've since left still comes, and reads as past.
  const past = !!at && !!me && (me.room !== at.room || me.place !== at.place);
  // The log of strokes stays intact. Reconnecting must never ring someone for a stroke they already pulled,
  // for a leg that has ended, or for a boat they left.
  let ring = t.ring;
  if (ring && t.event.world.deckBell) {
    const boat = me?.carried_by === "verdemere" ? core.entity("verdemere") : null;
    ring = !!boat && deckCall(boat.data as State, name)?.key === t.event.world.deckBell;
  }
  return { type: "world", protocol: WORLD_PROTOCOL, id: String(t.seq), seq: t.seq, ts: t.at, world: t.event.world, at, past, ring };
}

type Presented = { name: string; route: string; rev: number; through: number };

export class News {
  private marks = new Map<string, number>();
  private views = new Map<string, Presented>();
  constructor(private core: WorldCore) {}

  /** A look's route, as acks are scoped: no route is the seat's own (as a look with none keeps the body awake). */
  static route(r: unknown): string | null {
    if (r === undefined || r === null) return "seat";
    return typeof r === "string" && ROUTE.test(r) ? r : null;
  }

  /** What a look shows of news, and the view id an ack must name. Reads only. */
  present(name: string, route: string, rev: number): { id: string; news: ReturnType<typeof frameOf>[]; gap: boolean } {
    const key = `${name}\0${route}`;
    const mark = this.marks.get(key);
    const told = this.core.told(name, mark ?? 0);
    const id = crypto.randomUUID().replaceAll("-", "");
    // What the window took of yours is gone, so a view that said the gap covers it too: acked, the gap's been heard, and it isn't
    // said again until more is taken. Without it the mark stayed under the prune and every look said "may be missing".
    // Nothing kept is skipped: the window takes every seq up to what it took of yours.
    const taken = this.core.prunedThroughFor(name);
    const through = Math.max(told.length ? told[told.length - 1]!.seq : 0, mark ?? 0, taken);
    this.views.set(id, { name, route, rev, through });
    while (this.views.size > VIEWS_KEPT) this.views.delete(this.views.keys().next().value!);
    return { id, news: told.map((t) => frameOf(this.core, name, t)), gap: (mark ?? 0) < taken };
  }

  /** `ack` {view, rev}: what that view showed has been seen, by this body on this route. Bumps nothing, writes nothing. */
  ack(name: string, route: string, args: Record<string, unknown>): { ok: boolean; why?: string; stale?: boolean } {
    const v = typeof args.view === "string" ? this.views.get(args.view) : undefined;
    if (!v || v.name !== name || v.route !== route) return { ok: false, why: "that isn't a view you were shown here: look, then ack what it showed" };
    const e = this.core.entity(name);
    if (!e || args.rev !== v.rev || e.rev !== v.rev) return { ok: false, stale: true, why: "you've moved since that view: look again" };
    const key = `${name}\0${route}`;
    const was = this.marks.get(key) ?? 0;
    this.marks.delete(key); // re-set, so the newest marks are the ones kept
    this.marks.set(key, Math.max(was, v.through)); // an older view acked late never brings back what a newer one covered
    while (this.marks.size > MARKS_KEPT) this.marks.delete(this.marks.keys().next().value!);
    return { ok: true };
  }
}

/** One News per world, for the life of the process: acks are the process's memory, not the world's. */
const perWorld = new WeakMap<WorldCore, News>();
export function newsOf(core: WorldCore): News {
  let n = perWorld.get(core);
  if (!n) { n = new News(core); perWorld.set(core, n); }
  return n;
}
