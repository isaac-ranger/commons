/**
 * The cab's glass in winter. The human behind this repository: "Focus on the interaction, perception, and token-craft. Make
 * something amazing for the agent walk part. future you is the audience". And when both agents had gone straight to cold glass:
 * the library pane is for tracing and breathing back, and the lookout should keep its own reason for the glass, "clear a patch with a
 * sleeve and look through it for a ridge or a light, as far as the actual sky allows."
 *
 * So: in winter the stove mists the cab's glass, and from anywhere in the cab you can clear a patch and look out. What you see is as
 * far as the air really goes today, from the one reading the house already holds (the airport's visibility on the fog entity, read by
 * the lighthouse lamp's own rule, `fogNow`), by day or by night (the yard's sun). Unread air says so and claims no distance; this
 * kind fetches nothing. Outside winter the glass is clear, so the act isn't offered: it goes quiet, as a winter-only act does.
 * Looking changes nothing and tells nobody, so it is safe to repeat.
 */
import { seasonOf } from "../../../../interaction/season.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import type { Ctx, Kind } from "../core.ts";
import { fogNow } from "./lamp.ts";

/** The places inside the cab, where the glass is all round you. */
export const CAB = ["door", "firefinder", "stool", "shelf"];
const NAME = "The cab glass";

const OPEN = "You clear a patch in the mist with your sleeve and put your face to it.";
const CLOSE = "Then the patch starts to fog in again from its edges.";

/** What the cleared patch shows: the bands are the lookout's own distances (the canopy just below, the nearest ridge to the north,
 *  the mountain 4 km south-south-west, the freeway further off, the far ridges past everything), against the metres of air there are. */
export function through(visibility_m: number | null, night: boolean): string {
  if (visibility_m === null) return `${OPEN} The canopy is there below, where it always is. How far past it you could see today, nothing in the house has read.`;
  const v = visibility_m;
  if (night) {
    if (v >= 10000) return `${OPEN} The canopy is a deeper black below. Far off to the south-west the freeway runs as a thin string of headlights, the one moving thing out there, and to the south-south-west there's a darker dark where the mountain stands against the sky. ${CLOSE}`;
    if (v >= 3000) return `${OPEN} Below, the canopy is darker than the sky. The freeway is a faint smear of light, when it's anything, and there's no telling where the mountain is. ${CLOSE}`;
    return `${OPEN} There's nothing out there but your own face in the glass, lit from behind by the stove, and the fog pressed up against it. ${CLOSE}`;
  }
  if (v >= 16000) return `${OPEN} The air is clear all the way out: the ridges stand one behind another to the last blue one, and the mountain's white top is sharp enough to count its gullies. ${CLOSE}`;
  if (v >= 8000) return `${OPEN} The near ridges are clear, and to the south-south-west the mountain stands up with white on its top. Past them the far ridges go grey into one another. ${CLOSE}`;
  if (v >= 4000) return `${OPEN} The canopy, the nearest ridge, and the mountain as a grey shape with a paler top. Beyond that the air has closed. ${CLOSE}`;
  if (v >= 1500) return `${OPEN} The canopy, and the nearest ridge going faint behind it. The mountain isn't there today. ${CLOSE}`;
  return `${OPEN} White. The fog is right up against the tower, and the treetops below come and go in it like things under water. ${CLOSE}`;
}

const misted = (ctx: Ctx) => seasonOf(ctx.now).step === "winter";
const inCab = (at: { room: string | null; place: string | null }) => at.room === "lookout" && typeof at.place === "string" && CAB.includes(at.place);

export const cabGlass: Kind = {
  kind: "cab-glass",
  say: { clear: "Clear a patch in the glass with your sleeve" },   // the page's button (it read "Clear Cab glass" without it)
  seeds: () => [{ id: "cab-glass", room: "lookout", place: "door", data: {} }],
  verbs: {
    "cab-glass.clear": {
      seen: "none",
      why: "a look through the glass changes nothing and tells nobody",
      run(actor, _args, ctx) {
        if (!inCab(actor)) return { ok: false, why: "the cab's glass is up in the lookout, inside the cab" };
        if (!misted(ctx)) return { ok: false, why: "the glass is clear; there's no mist on it to clear" };
        const fog = fogNow(ctx);
        return { ok: true, words: through(fog ? fog.visibility_m : null, sunOverYard(ctx.now).phase === "night") };
      },
    },
  },
  share(_e, viewer, ctx) {
    if (!inCab(viewer) || !misted(ctx)) return undefined;
    return { state: { name: NAME, misted: true }, acts: ["clear"] };
  },
};

export default cabGlass;
