/**
 * The world's door: what POST /v3/world/intent does with one request, once the daemon has said who
 * is asking (v2's bearer token, a principal, the same as a post; a name inside the request is never read).
 *
 *   { verb, args?, seen?: { rev, acts }, route? }  ->  { ok, ..., seen: { rev, acts } }
 *
 * Verbs are the keeper's ops (where, look, step, notice, mark, call, answer, close, open, knock, found, overview, come_in, ...), a
 * kind's own (pet, boat.raise), and five the door adds: `go` {to: "room/place"}, a step from where you are, `look` as a view, with
 * the news this route hasn't acknowledged, `ack` {view, rev}, which says that view's news was seen (news.ts; reads only), and the person's
 * page's two for shared things: `things`, what reaches you where you stand, and `things.act` {id, act}, one of them doing what it offers.
 * An act carries seen, what you last saw of yourself: a move is checked on rev, any other act on acts, so a reply that was lost
 * can't make the act twice and a client that never looked can't act. Every answer carries the body's seen as it now stands.
 *
 * With test flags only (the daemon's --world-test), the test verbs exist: test.spawn, test.move (by ways, as you), test.advance, test.clock,
 * test.fault, test.reload, test.checkpoint. Without them, there's no such verb for anyone (root: "with no test flags, spawn, move,
 * advance and fault don't exist for any client").
 */
import { neighbours, type Spot } from "../../../interaction/whereabouts.ts";
import type { FaultPoint, Seen, WorldCore } from "./core.ts";
import { DECK } from "./standing.ts";
import { News, newsOf } from "./news.ts";
import { baseNoticesOf } from "./base-notices.ts";

export type TestHooks = {
  advance(ms: number): void;
  /** Set the test clock to a time: forward drains what comes due on the way; back only moves the hands (v8 sets it per run). */
  setClock(at: number): void;
  fault(point: FaultPoint): void;
  reload(entry: string): Promise<{ ok: boolean; why?: string }>;
};
export type IntentBody = { verb?: unknown; args?: unknown; seen?: unknown; route?: unknown };

const isSeen = (s: any): s is Seen => s && Number.isInteger(s.rev) && Number.isInteger(s.acts);
const spotOf = (to: unknown): Spot | null => {
  if (typeof to === "string") { const m = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/.exec(to); return m ? { room: m[1]!, place: m[2]! } : null; } // both groups are there when it matches
  const s = to as any;
  return s && typeof s.room === "string" && typeof s.place === "string" ? { room: s.room, place: s.place } : null;
};
/** The routes a look comes by. Only a seat's own look keeps the body awake; a second client's (the person's page, a browser) only reads. */
const KEEPS_AWAKE = (route: unknown) => route === undefined || route === "seat";
/** Whose look counts as the body's own for what a kind remembers (a line said once a day): a seat's, the person's page, which is their resident
 *  client, and a seat's own tools (visit --as, on its own token), or the cat says her whole line at every visit.
 *  Any other client of the body only reads. Neither the person's page nor a tool keeps the body awake: that's an act's, or a seat's. */
const RESIDENT = (route: unknown) => KEEPS_AWAKE(route) || route === "window" || route === "tool";

export async function intent(core: WorldCore, name: string, body: IntentBody, test: TestHooks | null): Promise<any> {
  const reply = await answerIntent(core, name, body ?? {}, test);
  const e = core.entity(name);
  return e && e.kind === "player" && reply && typeof reply === "object" ? { ...reply, seen: { rev: e.rev, acts: e.acts } } : reply;
}

async function answerIntent(core: WorldCore, name: string, body: IntentBody, test: TestHooks | null): Promise<any> {
  const verb = typeof body.verb === "string" ? body.verb : "";
  const args: Record<string, unknown> = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? { ...(body.args as object) } : {};
  const seen = isSeen(body.seen) ? { rev: body.seen.rev, acts: body.seen.acts } : undefined;
  if (!verb) return { ok: false, why: "which verb?" };
  delete args.op; // the verb is the verb

  if (verb.startsWith("test.")) {
    if (!test) return { ok: false, why: `there's no "${verb}" here` };
    return testVerb(core, name, verb, args, test);
  }

  if (verb === "look" || verb === "ack") {
    const route = News.route(body.route);
    if (route === null) return { ok: false, why: "which route? a plain name, like seat or page" };
    if (verb === "ack") {
      return newsOf(core).ack(name, route, args);
    }
  }

  if (verb === "look") {
    const look = core.apply(name, { op: "look" });
    if (!look.ok) return look;
    const found = core.apply(name, { op: "found" });
    const where = look.look.where;
    if (where && KEEPS_AWAKE(body.route)) core.apply(name, { op: "notice", from: where }); // a seat's look keeps it awake, and bumps nothing
    const e = core.entity(name);
    // What's been told you and not acked on this route: a look shows it and uses none of it up (news.ts).
    const told = newsOf(core).present(name, News.route(body.route)!, e?.rev ?? 0);
    const view = {
      ...(e?.carried_by === "verdemere" ? { talk: DECK } : {}),
      id: told.id, news: told.news, gap: told.gap,
      at: where?.at ?? null, from: where?.from ?? null, rev: e?.rev ?? 0, acts: e?.acts ?? 0,
      asleep: e?.asleep ?? true,
      company: look.look.company, nearby: look.look.nearby, calls: look.look.calls,
      marks: found.ok ? found.marks : [], ways: found.ok ? found.ways : [],
      // Stones the weather took down where you stand (marks.ts): an arrival is this one look, so they ride it, or nobody is told.
      ...(found.ok && (found.fallen ?? 0) > 0 ? { fallen: found.fallen } : {}),
      // What else is in your room and says how it looks from where you stand: the cat, the boat at her berth.
      // Only the body's resident client's look may write: a second client's (a browser) only reads.
      here: where ? core.describeFor(name, where.at, { write: RESIDENT(body.route) }) : [],
    };
    // What the base did here since the house last opened, said once to whoever keeps the room, on the body's own route.
    // It rides `here`, so every client that draws a look (the agent's door, the person's window) says it, and none marks it heard unshown.
    const base = where && RESIDENT(body.route) ? baseNoticesOf(core)?.offer(name, where.at.room) ?? [] : [];
    if (base.length) view.here = [...view.here, ...base.map((b) => ({ id: "base/notice", kind: "base-notice", words: b.words, key: b.key }))];
    return { ok: true, view, look: look.look };
  }

  // The page of what the base did: every notice in the house, open or heard; `read` closes one for the household.
  if (verb === "notices") {
    const n = baseNoticesOf(core);
    if (!n) return { ok: false, why: "this world keeps no record of the base it was built on" };
    if (typeof args.read === "string") return n.read(args.read) ? { ok: true } : { ok: false, why: `no notice by that key: ${args.read}` };
    // A client gave this body a reply carrying a notice's words: it was shown, so it closes. Only a notice offered to this body.
    if (typeof args.shown === "string") return n.shown(name, args.shown) ? { ok: true } : { ok: false, why: "that notice wasn't offered to you" };
    return { ok: true, notices: n.page() };
  }

  if (verb === "go") {
    const to = spotOf(args.to);
    if (!to) return { ok: false, why: "go where? (to: room/place)" };
    if (!seen) return needsSeen();
    const here = core.rules.where(name);
    if (!here) return { ok: false, why: "you have no body to walk with" };
    return core.apply(name, { op: "step", from: { at: here.at, rev: seen.rev }, to, quiet: !!args.quiet }, { seen });
  }


  // A step in the keeper's own shape carries its seen.rev in `from`.
  if (verb === "step") {
    const from = args.from as any;
    if (!from || !Number.isInteger(from.rev)) return { ok: false, why: "a step needs from (a where) and to (a place)" };
    return core.apply(name, { op: "step", ...args }, { seen: seen ?? undefined });
  }

  // Shared things (the human behind this repository: "The fire is the first one, but it's not the last one"), by the two verbs the person's page has, so an
  // agent's word tool and the person's window go through one rule ("so an agent can do what [the person] can"). `things` is the world's
  // pure read of what reaches you where you stand (core.thingsFor: no row written, no body noticed). `things.act` {id, act} is that
  // thing's own kind's verb, named only by what the world says it offers you there, carrying your seen as you sent it: a stale or
  // missing one is the verb's to refuse. Nothing here knows what any thing is.
  // `closer: "<name>"` is a deliberate look at one named thing (the page's /api/thing, the agent's look { closer }), so that thing's
  // kind may add what it keeps for inspection; an ordinary read leaves it out, and nothing reads everything closely at once.
  if (verb === "things") return core.entity(name) ? { ok: true, things: core.thingsFor(name, { page: body.route === "window", closer: typeof args.closer === "string" && args.closer.trim() ? args.closer : undefined, item: typeof args.item === "string" && args.item.trim() ? args.item.trim() : undefined }) } : { ok: false, why: "you have no body to see anything with" };
  // What the house's living things hold where you stand (docs/door-words.md): record id to the keeper's key for the state held,
  // for your own room's record and what is in view from your place, and nothing else (core.holdsFor). The door's words choose a
  // keeper's line by it. A pure read, like `things`: no row written, no body noticed, and nothing for a name with no body.
  if (verb === "holds") return core.entity(name) ? { ok: true, states: core.holdsFor(name) } : { ok: false, why: "you have no body to see anything with" };
  if (verb === "things.act") {
    const thing = typeof args.id === "string" ? core.thingsFor(name, { page: body.route === "window" }).find((t) => t.id === args.id) : undefined;
    if (!thing) return { ok: false, why: "there's nothing like that where you are: look again" };
    // A thing out of reach may say where you'd have to stand (state.reach, the walk's own words: the keeping places).
    // A keeping place that has been put away says so, in its own words, to a hand that would leave something (state.retired).
    if (typeof args.act !== "string" || !thing.acts.includes(args.act)) return { ok: false, why: typeof thing.state?.reach === "string" && !thing.acts.length ? `You'd have to be ${thing.state.reach} to reach it.` : args.act === "leave" && typeof thing.state?.retired === "string" ? thing.state.retired : "that isn't something you can do with it from here" };
    const op = `${thing.kind}.${args.act}`; // applied here, never routed back through this door: a kind named "things" can't loop it
    if (core.needs(op) && !seen) return needsSeen();
    return core.apply(name, { op, id: thing.id, input: args.input }, { seen });
  }

  const needs = core.needs(verb);
  // A guest who hasn't come in yet has nothing to have seen: no body, so no look. Their coming in is the one act that needs no seen,
  // and it can't happen twice (awake, coming in moves nothing).
  if (needs && !seen && !(verb === "come_in" && core.arriving(name))) return needsSeen();
  return core.apply(name, { ...args, op: verb }, { seen });
}

const needsSeen = () => ({ ok: false, why: "an act carries seen {rev, acts}, what you last saw of yourself, so a lost reply can't make it twice: look, then act" });

async function testVerb(core: WorldCore, name: string, verb: string, args: Record<string, unknown>, test: TestHooks): Promise<any> {
  switch (verb) {
    case "test.spawn": {
      const data = args.data && typeof args.data === "object" ? (args.data as Record<string, unknown>) : {};
      return core.spawn(String(args.id ?? ""), String(args.kind ?? ""), String(args.at ?? ""), data);
    }
    case "test.advance": {
      const ms = Number(args.ms);
      if (!Number.isFinite(ms) || ms < 0) return { ok: false, why: "advance by how many ms?" };
      test.advance(ms);
      return { ok: true, now: core.now() };
    }
    case "test.clock": {
      const at = Number(args.at);
      if (!Number.isFinite(at)) return { ok: false, why: "set the clock to when?" };
      test.setClock(at);
      return { ok: true, now: core.now() };
    }
    case "test.fault": {
      const point = args.point === "after-commit" || args.point === "after-send" ? args.point : null;
      if (!point) return { ok: false, why: "fault where? after-commit or after-send" };
      test.fault(point);
      return { ok: true };
    }
    case "test.reload": return test.reload(String(args.entry ?? ""));
    case "test.checkpoint": core.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); return { ok: true };
    case "test.move": return moveByWays(core, String(args.who ?? name), spotOf(args.to));
    default: return { ok: false, why: `there's no "${verb}" here` };
  }
}

/** Walk `who` to `to` by ways only, one step at a time through apply, as they would: the shortest way there, or a refusal. */
function moveByWays(core: WorldCore, who: string, to: Spot | null): any {
  if (!to) return { ok: false, why: "move to where? (room/place)" };
  const start = core.rules.where(who);
  if (!start) return { ok: false, why: `${who} has no body` };
  const key = (s: Spot) => `${s.room}/${s.place}`;
  const prev = new Map<string, Spot | null>([[key(start.at), null]]);
  const queue: Spot[] = [start.at];
  while (queue.length && !prev.has(key(to))) {
    const at = queue.shift()!;
    for (const n of neighbours(core.rules.walks, at)) if (!prev.has(key(n))) { prev.set(key(n), at); queue.push(n); }
  }
  if (!prev.has(key(to))) return { ok: false, why: `there's no way from ${key(start.at)} to ${key(to)}` };
  const path: Spot[] = [];
  for (let s: Spot | null = to; s && key(s) !== key(start.at); s = prev.get(key(s)) ?? null) path.unshift(s);
  for (const step of path) {
    const w = core.rules.where(who)!;
    const r = core.apply(who, { op: "step", from: w, to: step });
    if (!r.ok) return r;
  }
  return { ok: true, at: to, steps: path.length };
}
