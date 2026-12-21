/**
 * The far eye, in the world. The tick pumps this today. It's a window onto home, chosen and kept (the brief:
 * "chosen windows onto [the person's] world, with a source, a read time and a staleness rule, not as what the world is"): the telescope looks
 * back at the real sky over the house. The world's own sky is another thing, and not this one.
 *
 * - `far-eye`, a feed: the observatory sky tool with --print, which asks the far eye (never fetches) and says what's up, in words. Off unless
 *   told which tool (COMMONS_WORLD_FAR_EYE, the path, because a bundled kind has no repo to find it from). It runs for a moment on
 *   this kind's clock and is stopped at its deadline: it's no process of the house's, only a read that takes one.
 * - `dome`, in the observatory: each place says what can be seen from there, with its age as you stand there. Stale past an hour, because
 *   the wanderers move about 15 degrees an hour. With nothing read it says so, never a made sky.
 *
 * This replaced the observatory sky tool's words on the tick. The Godot observatory room still reads that tool's numbers from the live world folder,
 * so the tick still writes those until the headset reads the engine.
 */
import { spawn } from "node:child_process";
import type { Kind } from "../core.ts";
import { ageWords, feed } from "./feed.ts";

export const EVERY_MS = 30 * 60_000;
export const RETRY_MS = 5 * 60_000;
export const STALE_MIN = 60;
const SOURCE = "the far eye";
const ROOM = "observatory";
const UNDER_THE_SLIT = ["hatch", "telescope", "orrery", "bench"]; // the observatory walk, and the tool's own list

type Line = { words: string; places: string[]; observed_at: string };

/** Run the tool once, as its own process group, and stop the whole group at its deadline: the tool has a child of its own (far-view), and
 *  killing only the tool would leave that running (measured). A far eye that hangs can't linger after the core has given up on it. */
function ask(path: string, deadlineMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(path, ["--print"], { stdio: ["ignore", "pipe", "ignore"], detached: true });
    let out = "";
    p.stdout!.on("data", (d) => { out += d; });
    const stop = setTimeout(() => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* it's gone */ } }, deadlineMs);
    p.on("error", (e) => { clearTimeout(stop); reject(e); });
    p.on("close", () => { clearTimeout(stop); resolve(out); });
  });
}

export function eyeKind(o: { tool(): string | null; run?: (path: string) => string | Promise<string>; deadlineMs?: number }): Kind {
  const deadlineMs = o.deadlineMs ?? 90_000; // the tool gives the far eye 60 s itself
  const run = o.run ?? ((path: string) => ask(path, deadlineMs));
  return feed({
    kind: "far-eye",
    told: () => o.tool() !== null,
    get: () => run(o.tool()!),
    // feed.ts keeps the last good reading when this throws. The tool saying the sky's unread is a good answer: its words stand.
    shape: (raw, now) => {
      const said = JSON.parse(String(raw));
      if (!Array.isArray(said?.lines) || !said.lines.length) throw new Error("the far eye's tool said no lines");
      const lines: Line[] = said.lines.map((l: any) => {
        const at = Date.parse(l?.observed_at);
        if (typeof l?.words !== "string" || !Array.isArray(l?.places) || !Number.isFinite(at)) throw new Error("the far eye's tool said a line that can't be read");
        if (at - now > 5 * 60_000) throw new Error("the far eye's look is from ahead of now");
        return { words: l.words, places: l.places.filter((p: unknown): p is string => typeof p === "string"), observed_at: l.observed_at };
      });
      return { lines };
    },
    everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs,
  });
}

export const dome: Kind = {
  kind: "dome",
  seeds: () => [{ id: "dome", room: ROOM, place: "hatch", data: {} }],
  describe(_e, viewer, ctx) {
    const r = ctx.entity("far-eye").data?.reading as { lines: Line[] } | undefined;
    if (!r) return UNDER_THE_SLIT.includes(viewer.place) ? "The sky in the slit is unread: nothing's come from the far eye. Nothing is drawn there as tonight's." : undefined;
    const seen = r.lines.filter((l) => l.places.includes(viewer.place));
    if (!seen.length) return undefined;
    const age = Math.max(0, Math.round((ctx.now - Date.parse(seen[0]!.observed_at)) / 60_000));
    return `${seen.map((l) => l.words).join(" ")} (${SOURCE}, ${age > STALE_MIN ? `stale: read ${ageWords(age)}` : ageWords(age)})`;
  },
};

export default eyeKind({ tool: () => process.env.COMMONS_WORLD_FAR_EYE || null });
