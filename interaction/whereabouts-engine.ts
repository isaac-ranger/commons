/**
 * The world in the engine, from a walker's side (world server, piece 1 step 4): a World over POST /v3/world/intent, the same shape
 * as the keeper's ServiceWhereabouts, so tools/visit.ts and tools/trail.ts stay thin clients and don't change. Who you are is the
 * token's (the engine's principals), never a name in a request: walker() asks whoami, and naming someone else is refused here.
 *
 * Each call is one short question through world-ask.ts, which keeps the walker synchronous. An act carries seen, what this client
 * last saw of its body ({rev, acts}, which every answer carries): a step's rev is the Where it was asked from, and before a first
 * act with nothing seen yet the client looks, as any client would. A read that gets no answer throws, so an unread room never
 * reads as an empty one; an act whose answer was lost is unknown, not refused.
 */
import { join } from "node:path";
import { worldLine } from "../engine/src/world-bell.ts";
import type { Told } from "./arrival.ts";
import type { Called, Companion, Look, Moved, Pending, Spot, StepOpts, Walker, Where, World } from "./whereabouts.ts";

const ASK = join(import.meta.dir, "world-ask.ts");
type Seen = { rev: number; acts: number };

export class EngineWhereabouts implements World {
  private seen: Seen | null = null;
  constructor(readonly url: string, private token: string) {}

  /** One intent: the engine's answer, or { ok: false, lost: true } when it gave none. */
  ask(verb: string, args: Record<string, unknown> = {}, opts: { seen?: Seen; route?: string } = {}): any {
    const body = { verb, args, seen: opts.seen, route: opts.route ?? "tool" }; // a tool's look only reads; a seat's own keeps it awake
    const r = Bun.spawnSync(["bun", ASK], { stdin: Buffer.from(JSON.stringify({ url: this.url, token: this.token, body })) });
    const out = r.stdout.toString().trim();
    let reply: any;
    try { reply = JSON.parse(out); } catch { return { ok: false, lost: true, why: `the world gave no answer${out ? `: ${out}` : ""}` }; }
    if (r.exitCode !== 0) return { ...reply, ok: false, lost: true };
    if (reply && reply.seen && Number.isInteger(reply.seen.rev) && Number.isInteger(reply.seen.acts)) this.seen = reply.seen;
    return reply;
  }
  /** What this client last saw of its body, looking first if it hasn't yet. */
  seenNow(): Seen | undefined {
    if (!this.seen) this.ask("where");
    return this.seen ?? undefined;
  }
  /** A read: the world's answer, or a loud failure, never an empty stand-in for one. */
  read(verb: string, field: string | null): any {
    const r = this.ask(verb);
    if (!r.ok) throw Object.assign(new Error(`the world couldn't answer "${verb}": ${r.why}`), { unknown: !!r.lost });
    return field === null ? r : r[field];
  }
  /** An act, with seen: the world's answer, or, if the answer was lost, an honest unknown. */
  act(verb: string, args: Record<string, unknown>, seen?: Seen): any {
    const r = this.ask(verb, args, { seen: seen ?? this.seenNow() });
    return r.lost ? { ok: false, unknown: true, at: null, why: `the world didn't answer, so whether that happened is unknown: ask where you are before acting again (${r.why})` } : r;
  }
  walker(name?: string): Walker {
    const me = this.ask("whoami");
    if (!me.ok) throw Object.assign(new Error(me.why), { unknown: !!me.lost });
    if (name && name !== me.name) throw new Error(`here you're ${me.name}, not ${name}: the world knows who's asking`);
    return new EngineWalker(me.name, me.verified !== false, this);
  }
  awake(): string[] { return this.read("awake", "names"); }
}

class EngineWalker implements Walker {
  constructor(readonly name: string, readonly verified: boolean, private w: EngineWhereabouts) {}
  where(): Where | null { return this.w.read("where", "where"); }
  here(): Spot | null { return this.where()?.at ?? null; }
  company(): Companion[] { return this.w.read("company", "company"); }
  nearby(): { spot: Spot; awake: number }[] { return this.w.read("nearby", "nearby"); }
  calls(): Pending[] { return this.w.read("calls", "calls"); }
  look(): Look { return this.w.read("look", "look"); } // one request, one read of the world
  /** The look and the marks where you stand from one read: the engine's view carries both, so an arrival is one ask, not three,
   *  and nothing in it can straddle a move (piece 2; arrival.ts reads it when it's offered). */
  view(): { look: Look; found: { ok: true; marks: unknown[]; ways: { to: Spot; worn: number }[]; fallen?: number }; here: string[]; told: Told } {
    const r = this.w.read("look", null);
    if (!r.view) throw Object.assign(new Error("the world's look came back without its view"), { unknown: true }); // never "no marks" by default
    if (!Array.isArray(r.view.news)) throw Object.assign(new Error("the world's view came back without its news"), { unknown: true }); // unread is never "nothing was told"
    // What's been told you and not acked on this route, in the bell's own words (world-bell.ts), so a ring and a look can't word one
    // event two ways. Acked only once it's been shown: ack(), after the caller has printed it (piece 2).
    const told: Told = { lines: r.view.news.map((f: any) => worldLine(f)), gap: !!r.view.gap, view: typeof r.view.id === "string" ? { id: r.view.id, rev: r.view.rev } : null };
    return { look: r.look, found: { ok: true, marks: r.view.marks ?? [], ways: r.view.ways ?? [], ...((r.view.fallen ?? 0) > 0 ? { fallen: r.view.fallen } : {}) }, here: (r.view.here ?? []).map((h: { words: string }) => h.words), told };
  }
  /** That view's news has been shown, on this tool's route: what it told isn't told again here. False if the world refused (you
   *  moved since, or it restarted): then the next look shows it again, which is the safe way round. */
  ack(view: { id: string; rev: number }): boolean { return !!this.w.ask("ack", { view: view.id, rev: view.rev }).ok; }
  /** A step is `go` from where the world says you are, checked on the rev of the Where it was asked from. */
  step(from: Where, to: Spot, opts: StepOpts = {}): Moved {
    const acts = this.w.seenNow()?.acts ?? 0;
    return this.w.act("go", { to, quiet: !!opts.quiet }, { rev: from.rev, acts });
  }
  notice(from: Where): Moved { return this.w.act("notice", { from }); }
  call(name: string, opts: { ttlMin?: number } = {}): Called { return this.w.act("call", { name, ...opts }); }
  answer(id: string): Moved { return this.w.act("answer", { id }); }
  close(from: Where): Moved { return this.w.act("close", { from }); }
  open(from: Where): Moved { return this.w.act("open", { from }); }
  knock(from: Where): any { return this.w.act("knock", { from }); }
}
