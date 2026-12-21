import { seasonOf } from "../../../../interaction/season.ts";
import type { Kind, Verb, View } from "../core.ts";

const PANE = "winter-pane";
const MIST_MS = 90_000;
const PRINT_MS = 12 * 60 * 60_000;
const atPane = (v: { room: string | null; place: string | null }) => v.room === "library" && v.place === "window";
const winter = (now: number) => seasonOf(now).step === "winter";

function surface(pane: View, now: number) {
  const age = now - pane.data.breathed;
  const mist = age >= 0 && age < MIST_MS;
  const printAge = now - pane.data.traced;
  const mark = printAge >= 0 && printAge < PRINT_MS && typeof pane.data.mark === "string" ? pane.data.mark : "";
  return { mist, mark };
}

function touch(action: "breathe" | "trace" | "wipe"): Verb {
  return { seen: "acts", run(actor, raw, ctx) {
    if (!atPane(actor) || actor.carried_by) return { ok: false, why: "The west pane is within reach of the window seat." };
    if (!winter(ctx.now)) return { ok: false, why: "The glass is too warm to hold your breath." };
    const { mist, mark } = surface(ctx.entity(PANE), ctx.now);
    if (action === "breathe") {
      ctx.update(PANE, { breathed: ctx.now });
      return { ok: true, words: mark
        ? `A pale oval spreads on the glass. One line stays clear. It comes back entire: ${mark}.`
        : "Your breath clouds a patch the size of your hand. The little bubbles in the old glass show black through the silver. There’s room to trace something." };
    }
    if (action === "wipe") {
      ctx.update(PANE, { mark: "", breathed: -MIST_MS, traced: -PRINT_MS });
      return { ok: true, words: "The linen squeaks once. The pane is clear right to the putty." };
    }
    if (!mist) return { ok: false, why: "Your fingertip meets clear glass. Breathe on it first." };
    const input = (raw.input ?? raw) as Record<string, unknown>;
    const shape = input.shape === undefined ? "a crescent with one blunt tip" : input.shape;
    if (typeof shape !== "string" || !shape.trim() || [...shape.trim()].length > 64 || /[\u0000-\u001f\u007f]/u.test(shape)) {
      return { ok: false, why: "Say what you draw in a few words, on one line (shape, up to 64 characters)." };
    }
    ctx.update(PANE, { mark: shape.trim(), traced: ctx.now });
    return { ok: true, words: `Under your finger a clear line opens in the mist: ${shape.trim()}. A drop gathers at the place you lifted your hand.` };
  } };
}

const glass: Kind = {
  kind: "window-glass",
  say: { breathe: "Breathe on the pane", trace: "Trace a shape", wipe: "Wipe the glass" },
  seeds: () => [{ id: PANE, room: "library", place: "window", data: {} }],
  describe(e, viewer, ctx) {
    if (!winter(ctx.now) || !atPane(viewer)) return;
    const { mist, mark } = surface(e, ctx.now);
    if (mist) return mark ? `In the mist on the pane: ${mark}.` : "A hand-sized oval of mist stands on the west pane.";
  },
  share(e, viewer, ctx) {
    if (!winter(ctx.now) || !atPane(viewer)) return;
    const { mist, mark } = surface(e, ctx.now);
    return {
      state: { name: "The cold pane", mist, ...(mist && mark ? { mark } : {}) },
      detail: mist ? (mark ? `The glass is clear along the finger line: ${mark}.` : 'Trace with one finger. You can name the shape you leave, for example shape="two ears above the grass".')
        : "Your cheek catches the cold an inch before the glass. There’s a square of old linen tucked into the sash.",
      acts: mist ? ["trace", "breathe", "wipe"] : ["breathe", "wipe"],
    };
  },
  verbs: { "window-glass.breathe": touch("breathe"), "window-glass.trace": touch("trace"), "window-glass.wipe": touch("wipe") },
};
export default glass;
