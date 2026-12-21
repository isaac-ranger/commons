/**
 * The person's window, from the engine: the routes and the page of interaction/window-api.ts, for whoever the token
 * names, through the world's own door like any client's. One window per body: what it last saw is its own (in memory, and a restart
 * only means the next look is whole). Under the root's rulers this is what makes the window's traffic count as served by the engine.
 *
 * The older house controls: world.intent's promise stops at this file. Those controls send no seen, so `seen` is filled here from the
 * row at the moment of asking and always looks fresh: a lost reply or a double click on call or knock is two. A step is held only by the
 * ways, since a second step from the new place to the same one isn't a way. Garden tending carries its actual seen token through unchanged,
 * and so do acts on shared things (/api/things: one route for all of them, whose read is the world's pure read and whose acts are each
 * thing's own kind's verbs); the older controls retain their established protocol.
 */
import { baseHouse } from "../../../interaction/base-house.ts";
import { join } from "node:path";
import { windowApi, type WindowBackend } from "../../../interaction/window-api.ts";
import type { WorldCore } from "./core.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");

export function windowRoute(core: WorldCore, route: (name: string, body: unknown) => Promise<any>, walks: string, live: string) {
  const windows = new Map<string, ReturnType<typeof windowApi>>();
  const backendFor = (name: string): WindowBackend => ({
    async ask(req) {
      const { op, seen: supplied, ...args } = req as { op: string; seen?: unknown; from?: { rev: number } };
      const me = core.entity(name);
      const seen = me ? { rev: me.rev, acts: me.acts } : undefined;
      try {
        // Garden acts carry what the browser actually saw. Never refresh a stale or uncertain submission here.
        if (op.startsWith("garden.")) return await route(name, { verb: op, args, seen: supplied, route: "window" });
        // Shared things, every one by the same two ops (the human behind this repository: "it's not the last one"), and they're the world door's own
        // verbs (intent.ts), so the person's page and an agent's word tool go through one rule. The read is the world's pure read, with the token
        // the body has now; an act carries the token the page read unchanged, as a garden act does: a stale or missing one is refused by
        // the verb, never refreshed here. Nothing here knows what any thing is.
        if (op === "things" || op === "things.act") return await route(name, { verb: op, args, seen: supplied, route: "window" });
        // A step is the door's `go`, checked on the rev of the Where it was asked from.
        const r = op === "step"
          ? await route(name, { verb: "go", args: { to: (args as any).to }, seen: seen && { rev: args.from?.rev ?? seen.rev, acts: seen.acts }, route: "window" })
          : await route(name, { verb: op, args, seen, route: "window" });
        const { seen: _seen, ...reply } = r ?? {};
        return reply;
      } catch (e) { return { ok: false, lost: true, why: (e as Error).message }; }
    },
    async view() {
      const r = await route(name, { verb: "look", route: "window" });
      if (!r?.ok) throw Object.assign(new Error(r?.why ?? "the world couldn't answer"), { unknown: true });
      return { look: r.look, found: { ok: true, marks: r.view.marks, ways: r.view.ways, ...((r.view.fallen ?? 0) > 0 ? { fallen: r.view.fallen } : {}) }, here: (r.view.here ?? []).map((k: { words: string }) => k.words) };
    },
    listen: (heard) => core.listen(name, (t) => heard(t.event.world)),
  });
  return (name: string, path: string, req: Request): Promise<Response> => {
    let w = windows.get(name);
    if (!w) {
      w = windowApi({ walks, live, layout: baseHouse().plan, web: join(ROOT, "web"), now: () => core.now(), backend: backendFor(name) });
      windows.set(name, w);
    }
    return w(path, req);
  };
}
