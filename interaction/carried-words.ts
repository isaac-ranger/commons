/**
 * What a carry comes to, in words, and how the door exits: every place you crossed, then why you've stopped and how to go on. A stop
 * isn't an error, nor is running out of steps. A refusal exits 2. Not knowing whether a step happened exits 3 and says so, the same
 * as any world that didn't answer: never "refused", and the ways left aren't offered to say again, because you may have taken one.
 */
import type { Arrival } from "./arrival.ts";
import type { Carried } from "./carry.ts";

export function carriedWords(r: Carried, say: (a: Extract<Arrival, { ok: true }>, passing: boolean) => string, stamp: string, opts: { goingOn?: boolean } = {}): { text: string; code: number } {
  // Going on from a stop, you've just read where you're standing. It's read again only if you've stopped there again.
  const shown = opts.goingOn && r.steps > 0 ? r.arrivals.slice(1) : r.arrivals;
  const last = shown.length - 1;
  const places = shown.map((a, n) => { // the stand-in says what it is once
    if (a.ok === false) return a.why;
    // a place crossed reads in passing; the place you stop or end on reads in full
    return n < last ? say(a, true).replace(`\n${stamp}`, "") : say(a, false);
  });
  const left = r.remaining.map((w) => JSON.stringify(w)).join(" ");
  const why = r.reasons.join("; ");
  const end =
    r.status === "complete" ? [] :
    r.status === "stopped" ? [`You've stopped here (${why}).`, `To go on: carry ${left || "<the ways you choose>"} --continue ${Buffer.from(JSON.stringify(r.resume)).toString("base64url")}`] :
    r.status === "budget" ? [`That's as far as one carry takes you, ${r.steps} steps.`, `To go on: carry ${left}`] :
    r.status === "unknown" ? [`Unknown: ${why}. Look where you are before you walk on.`] :
    [`Refused: ${why}.`, ...(left ? [`Ways not taken: ${left}`] : [])];
  return { text: [...places, ...end].join("\n\n"), code: r.status === "complete" || r.status === "stopped" || r.status === "budget" ? 0 : r.status === "unknown" ? 3 : 2 };
}
