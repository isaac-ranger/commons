/**
 * The one way the door's tools open the world (tools/visit.ts and tools/trail.ts). With
 * WHEREABOUTS_SOCKET set, the world is the keeper at that socket (whereabouts-service.ts with world-keeper.ts attached), and it's
 * the only world there is: if it doesn't answer, the tools say so and act on nothing. They never fall back to the stand-in's
 * files, which would put where you are back on your own word without saying so. Without it, the stand-in (world.ts openStandIn).
 *
 *   const me = openFromEnv({ root, walks, now }).as(name)   ->  { walker, stamp, mark(where, m), found(), knock(where) }
 *
 * The acts beyond walking have one shape on both: leaving a mark keeps you awake; a knock tells the owners who are home and
 * gives the knocker only whose door it is. Through the keeper they're its ops (world-keeper.ts), done in its process for the
 * name it gives; on the stand-in, done here the same way. `stamp` is what to print beside anything resting on an unverified
 * name: the stand-in's, or a test keeper that names by request. A real keeper's naming is the kernel's, and needs none.
 */
import { STAMP, openStandIn } from "./world.ts";
import { ServiceWhereabouts } from "./whereabouts-client.ts";
import { EngineWhereabouts } from "./whereabouts-engine.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Walker, Where } from "./whereabouts.ts";
import type { Found, Left } from "./marks.ts";

/** tend: put back a stone the weather took down where you stand (marks.ts); it rides mark so every world routes it the same way. */
export type MarkAsk = { kind: "stone" } | { kind: "note"; words: string; signed?: boolean } | { kind: "tend" };
export type Knock = { ok: true; room: string } | { ok: false; why: string; unknown?: true };
export type Body = {
  walker: Walker;
  stamp: string;
  mark(where: Where, m: MarkAsk): Left | { ok: false; why: string; unknown: true };
  found(): Found;
  knock(where: Where): Knock;
  /** A kind's verb, by name: only a world that has kinds has this. */
  verb?(name: string, args?: Record<string, unknown>): any;
  /** The shared things that reach you where you stand, each with what it offers you there (the engine's `things`, his page's read too):
   *  only a world that has kinds has this. A world that didn't answer is unknown, never "nothing here". */
  things?(): { ok: true; things: SharedThing[] } | { ok: false; why: string; unknown?: true };
};
/** One shared thing as it reaches you (the engine's Thing): its acts are what `things.act` will take from you there. */
export type SharedThing = { detail?: string; keeps?: string; id: string; kind: string; words: string; acts: string[]; hint?: Record<string, string>; state: Record<string, unknown> };
export type Opened = { kind: "standin" | "keeper" | "engine"; as(name: string): Body };

/** Where the world is since step 6, when nothing says otherwise. A scratch world has to say so (COMMONS_WORLD_STANDIN=1, and every test does,
 *  tools/test-world.ts), and a keeper by its socket, until the keeper's path goes. Nothing falls back: if this doesn't answer, the world's down, and tools say that. */
export const ENGINE_URL = "http://127.0.0.1:18899";
export function worldUrl(): string | undefined {
  if (process.env.COMMONS_WORLD_URL) return process.env.COMMONS_WORLD_URL;
  return process.env.WHEREABOUTS_SOCKET || process.env.COMMONS_WORLD_STANDIN ? undefined : ENGINE_URL;
}

export function openFromEnv(opts: { root: string; walks: string; now?: () => number }): Opened {
  // The world in the engine (world server, piece 1): worldUrl(), and the token that names you there. A seat has its own
  // (COMMONS_WORLD_TOKEN); a test world hands each of its walkers one (COMMONS_WORLD_TOKENS, a file of name -> token).
  const url = worldUrl();
  if (url) return { kind: "engine", as: (name) => throughEngine(url, tokenFor(name), name) };
  const socket = process.env.WHEREABOUTS_SOCKET;
  if (socket) return { kind: "keeper", as: (name) => throughKeeper(socket, name) };
  let standIn: ReturnType<typeof openStandIn> | undefined;
  return {
    kind: "standin",
    as(name) {
      const { world, marks, reach } = (standIn ??= openStandIn(opts));
      const walker = world.walker(name);
      return {
        walker, stamp: STAMP,
        mark(where, m) { const r = m.kind === "tend" ? marks.tend(walker) : marks.leave(walker, m); if (r.ok) walker.notice(where); return r; },
        found: () => marks.found(walker),
        knock(where) {
          const r = walker.knock(where);
          if (!r.ok) return r;
          for (const owner of r.owners) reach.tell(owner, { kind: "knock", who: walker.name });
          return { ok: true, room: r.room }; // never who's home: that's theirs to answer
        },
      };
    },
  };
}

/** The keeper's answer to an op, or, if the answer was lost, a loud failure for a read and an honest unknown for an act. */
function throughKeeper(socket: string, name: string): Body {
  const w = new ServiceWhereabouts(socket, { as: name });
  const walker = w.walker(name); // throws if the world isn't answering, or names you otherwise
  return {
    walker, stamp: walker.verified ? "" : STAMP,
    mark: (_where, m) => w.act({ op: "mark", ...m }),
    found() {
      const r = w.ask({ op: "found" });
      if (r.lost) throw new Error(`the world couldn't answer "found": ${r.why}`);
      return r;
    },
    knock: (where) => w.act({ op: "knock", from: where }),
  };
}

export function tokenFor(name: string): string {
  if (process.env.COMMONS_WORLD_TOKEN) return process.env.COMMONS_WORLD_TOKEN;
  const file = process.env.COMMONS_WORLD_TOKENS;
  let t = file ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)[name] : undefined;
  // The token each of us already holds for the Commons: the engine's registry is the same names and the same hashes (step 6).
  if (!t && !file) { const own = join(homedir(), ".commons", `${name}.commons-token`); if (existsSync(own)) t = readFileSync(own, "utf8").trim(); }
  if (!t) throw new Error(`there's no token here for ${name}, so the world can't tell who you are`);
  return t;
}

/** The engine's answer to an intent, or, if the answer was lost, a loud failure for a read and an honest unknown for an act. */
function throughEngine(url: string, token: string, name: string): Body {
  const w = new EngineWhereabouts(url, token);
  const walker = w.walker(name); // throws if the world isn't answering, or names you otherwise
  return {
    walker, stamp: walker.verified ? "" : STAMP,
    mark: (_where, m) => w.act("mark", { ...m }),
    found() {
      const r = w.ask("found");
      if (r.lost) throw Object.assign(new Error(`the world couldn't answer "found": ${r.why}`), { unknown: true });
      return r;
    },
    knock: (where) => w.act("knock", { from: where }),
    verb: (name, args = {}) => w.act(name, args),
    things() {
      const r = w.ask("things");
      if (r.lost) return { ok: false, unknown: true, why: `the world didn't answer, so what's here to act on is unknown (${r.why})` };
      return r.ok && Array.isArray(r.things) ? r : { ok: false, why: r.why ?? "this world can't say what's here to act on" };
    },
  };
}
