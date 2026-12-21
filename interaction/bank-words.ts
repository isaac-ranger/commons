/**
 * What a walker is told about the life in the house brook, from where they stand. Pure: numbers in, a sentence out.
 *
 * The human behind this repository: "Try to make it only a few layers deep when you start and then add on. We want life, not excessive
 * chores for you all once it's operational". So three layers and no more: can you see the bed (the gauge's band and the light, both
 * already the house's), leaves on it, shrimp moving in them.
 *
 * Nothing calls this yet. The north run (leaves and shrimp) runs on paper; when a host holds the reach,
 * the kind that speaks for it hands in the reach's numbers and the two things waterside.ts and sun.ts already know.
 *
 * Unseen is not none (Far Eye's fifth principle): `shrimp: "unseen"` is "a walker standing here can't tell", and it is what the deck
 * returns for few and for none alike. "none" is said only at the rim, by day, in clear water, where it could be seen.
 */
import type { Phase } from "./sun.ts";

/** The river's band as waterside.ts speaks it. `unread` is the gauge unread; the brook's life is still told (it is the house's own). */
export type Band = "trickle" | "low" | "risen" | "flood" | "unread";
/** The two places on the north run: at the spring basin's rim, and over the water on the front footbridge. */
export type BankPlace = "spring" | "front-footbridge";
/** One reach, as its habitat holds it: grams of leaf on the bed, shrimp, and the bed's area. `leaf_g` is ALL the leaf a walker
 *  would see: ripe plus unripe. In the habitat model that is `amounts(desc, state).leaves` (ripe only) + `state.kinds.leaves.unripe`
 *  (a settled reach is about 1.0 kg ripe and 1.3 kg unripe). The area is the caller's (40 m2). */
export type Reach = { leaf_g: number; shrimp: number; area_m2: number };

export type Leaves = "bare" | "some" | "deep";
export type Shrimp = "none" | "some" | "thick" | "unseen";
export type BankView = { words: string; bed: "seen" | "unseen"; why?: "brown" | "dark"; leaves?: Leaves; shrimp: Shrimp };

// Thresholds: guess, per square metre of bed. Read off the brook model itself (ripe + unripe): under an even supply a settled
// year holds 59.2 g/m2 of leaf with shrimp at 497 per m2, and its shrimp-less twin 138.3 g/m2, so DEEP sits between them. Under
// an autumn pulse (the year's leaves in Oct-Dec; a guess shape) the sound bed is itself deep from October to March (120 to 310 g/m2),
// some from April to June, and bare from July to September with 38 to 226 shrimp per m2 still on it. So in a real autumn "deep" does
// not tell the twin: "Nothing moves among them" does. Change them freely.
export const BARE_G_M2 = 2;
export const DEEP_G_M2 = 80;
export const THICK_M2 = 300;

const leavesOf = (g_m2: number): Leaves => (g_m2 < BARE_G_M2 ? "bare" : g_m2 < DEEP_G_M2 ? "some" : "deep");
const shrimpOf = (per_m2: number): "none" | "some" | "thick" => (per_m2 < 1 ? "none" : per_m2 < THICK_M2 ? "some" : "thick");

const HIDDEN: Record<BankPlace, { brown: string; dark: string }> = {
  "spring": {
    brown: "Below the weir the brook is up and brown; whatever lies on its bed is out of sight.",
    dark: "Below the weir the water is too dark to see into.",
  },
  "front-footbridge": {
    brown: "Under the bridge the brook is up and brown, and the bed is out of sight.",
    dark: "Under the bridge the water is too dark to see into.",
  },
};

const BED: Record<BankPlace, Record<Leaves, string>> = {
  "spring": {
    bare: "Below the weir the bed is clean cobble under clear water, no leaves caught in it.",
    some: "Leaves lie caught among the cobbles below the weir.",
    deep: "The bed below the weir is deep in leaves from bank to bank.",
  },
  "front-footbridge": {
    bare: "Straight down from the deck the bed is clean cobble under clear water.",
    some: "Straight down from the deck leaves lie caught among the cobbles.",
    deep: "Straight down from the deck the bed is covered in leaves, the cobbles hidden.",
  },
};

/** At the rim, a pace from the water, shrimp can be told from no shrimp. On a clean bed they are among the stones, not "them". */
function rimShrimp(leaves: Leaves, shrimp: "none" | "some" | "thick"): string {
  if (shrimp === "none") return leaves === "bare" ? "" : "Nothing moves among them.";
  if (shrimp === "some") return `Small grey shrimp move among ${leaves === "bare" ? "the stones" : "them"}, sideways, one or two in sight at a time.`;
  return `${leaves === "bare" ? "The stones" : "They"} are alive with small grey shrimp; every gap between the stones has one moving in it.`;
}

const finite = (n: number) => typeof n === "number" && Number.isFinite(n);

export function bankWords(place: BankPlace, band: Band, phase: Phase, reach: Reach): BankView {
  if (!finite(reach.leaf_g) || reach.leaf_g < 0 || !finite(reach.shrimp) || reach.shrimp < 0 || !finite(reach.area_m2) || reach.area_m2 <= 0)
    throw new Error(`bankWords: a reach is grams, heads and square metres, got ${JSON.stringify(reach)}`);
  // Layer one: can you see the bed? Brown water hides it whatever the light; the river's own line already says how high it is.
  if (band === "risen" || band === "flood") return { words: HIDDEN[place].brown, bed: "unseen", why: "brown", shrimp: "unseen" };
  if (phase !== "day") return { words: HIDDEN[place].dark, bed: "unseen", why: "dark", shrimp: "unseen" };
  // Layers two and three.
  const leaves = leavesOf(reach.leaf_g / reach.area_m2);
  const there = shrimpOf(reach.shrimp / reach.area_m2);
  if (place === "spring") {
    const moving = rimShrimp(leaves, there);
    return { words: moving ? `${BED.spring[leaves]} ${moving}` : BED.spring[leaves], bed: "seen", leaves, shrimp: there };
  }
  // From the deck a few animals a centimetre long can't be told from none: only a thick bed of them shows.
  if (there !== "thick") return { words: BED["front-footbridge"][leaves], bed: "seen", leaves, shrimp: "unseen" };
  const between = leaves === "bare" ? "Small grey shapes flick across the open cobble, too many to count."
    : "Small grey shapes flick across the open cobble between the leaves, too many to count.";
  return { words: `${BED["front-footbridge"][leaves]} ${between}`, bed: "seen", leaves, shrimp: "thick" };
}
