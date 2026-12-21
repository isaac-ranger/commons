/**
 * The real world, from a walker's side: a World over the keeper's socket (whereabouts-service.ts). Who you are comes from the
 * kernel at the other end, so walker() takes no name; naming someone else is refused. Each call is one short question through
 * whereabouts-ask.ts, which keeps the walker synchronous, the same shape as the stand-in.
 *
 * `as` is who the walker says it is, and it rides on every request as a claim, nothing more: the real keeper never reads it (the
 * kernel names you), and a test-only keeper (test/keeper-named-by-request.ts) names you by it and says so (verified: false).
 *
 * When the world doesn't answer, nothing here pretends it did: a read that fails throws,
 * so an unread room never reads as an empty one, and an act whose answer was lost comes back unknown, not refused, because
 * whether it happened can't be told from here.
 */
import { join } from "node:path";
import type { Called, Companion, Look, Moved, Pending, Spot, StepOpts, Walker, Where, World } from "./whereabouts.ts";

const ASK = join(import.meta.dir, "whereabouts-ask.ts");

export class ServiceWhereabouts implements World {
  constructor(readonly socket: string, private opts: { as?: string } = {}) {}
  ask(req: object): any {
    const r = Bun.spawnSync(["bun", ASK, this.socket, JSON.stringify(this.opts.as === undefined ? req : { ...req, as: this.opts.as })]);
    const out = r.stdout.toString().trim();
    let reply: any;
    try { reply = JSON.parse(out); } catch { return { ok: false, lost: true, why: `the world gave no answer${out ? `: ${out}` : ""}` }; }
    return r.exitCode === 0 ? reply : { ...reply, ok: false, lost: true };
  }
  /** A read: the world's answer, or a loud failure, never an empty stand-in for one. */
  read(op: string, field: string): any {
    const r = this.ask({ op });
    if (!r.ok) throw Object.assign(new Error(`the world couldn't answer "${op}": ${r.why}`), { unknown: !!r.lost });
    return r[field];
  }
  /** An act: the world's answer, or, if the answer was lost, an honest unknown. */
  act(req: object): any {
    const r = this.ask(req);
    return r.lost ? { ok: false, unknown: true, at: null, why: `the world didn't answer, so whether that happened is unknown: ask where you are before acting again (${r.why})` } : r;
  }
  walker(name?: string): Walker {
    const me = this.ask({ op: "whoami" });
    if (!me.ok) throw Object.assign(new Error(me.why), { unknown: !!me.lost }); // unknown: no answer, as against a refusal
    if (name && name !== me.name) throw new Error(`here you're ${me.name}, not ${name}: the world knows who's asking`);
    return new ServiceWalker(me.name, me.verified !== false, this);
  }
  awake(): string[] { return this.read("awake", "names"); }
}

class ServiceWalker implements Walker {
  constructor(readonly name: string, readonly verified: boolean, private w: ServiceWhereabouts) {}
  where(): Where | null { return this.w.read("where", "where"); } // null only when the world says you have no body
  here(): Spot | null { return this.where()?.at ?? null; }
  company(): Companion[] { return this.w.read("company", "company"); }
  nearby(): { spot: Spot; awake: number }[] { return this.w.read("nearby", "nearby"); }
  calls(): Pending[] { return this.w.read("calls", "calls"); }
  look(): Look { return this.w.read("look", "look"); } // one request, one read of the world
  step(from: Where, to: Spot, opts: StepOpts = {}): Moved { return this.w.act({ op: "step", from, to, quiet: !!opts.quiet }); }
  notice(from: Where): Moved { return this.w.act({ op: "notice", from }); }
  call(name: string, opts: { ttlMin?: number } = {}): Called { return this.w.act({ op: "call", name, ...opts }); }
  answer(id: string): Moved { return this.w.act({ op: "answer", id }); }
  close(from: Where): Moved { return this.w.act({ op: "close", from }); }
  open(from: Where): Moved { return this.w.act({ op: "open", from }); }
}
