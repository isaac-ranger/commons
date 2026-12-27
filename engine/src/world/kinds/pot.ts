/**
 * The two pots at the living room's fire. A blue enamel coffee pot on the hearth slab, and the brown teapot on the tea table. Neither is ever on by
 * itself, and neither is the usual one: there's only what somebody made.
 *
 *   brew   wants a fire, or its embers, to boil on. Six cups.
 *   pour   a cup for whoever pours it, and what it's like depends on how long it has stood.
 *
 * What you get of it without going near is the smell, by how long ago it was made and by where you are: coffee goes through the whole
 * room, round the chimney to the north doorway, and for its first quarter hour out into the two halls; tea stays with the circle. It
 * never speaks, it rings nobody, and it says there's coffee and never who made it: whoever did can say so.
 */
import type { Kind, Verb, View } from "../core.ts";
import { HEARTHS, phaseAt } from "./fire.ts";

const MIN = 60_000, FIRE = "living-fire", ROOM = "living";
export const CUPS = 6;
type Drink = "coffee" | "tea";
/** By minutes since it was put on: coming up, just made, settled, stood too long, cold; and washed up by the next day. */
type Stage = "on" | "fresh" | "good" | "stood" | "cold";
const STAGES: readonly (readonly [number, Stage])[] = [[5, "on"], [18, "fresh"], [50, "good"], [130, "stood"], [10 * 60, "cold"]];
const POTS: Record<string, { drink: Drink; name: string }> = {
  "living-coffee": { drink: "coffee", name: "The coffee pot" },
  "living-tea": { drink: "tea", name: "The teapot" },
};

/** What reaches a seat at the fire. */
const SMELL: Record<Drink, Record<Stage, string>> = {
  coffee: {
    on: "The blue pot's on the slab, ticking as it heats. All it smells of yet is hot enamel.",
    fresh: "Coffee. It boiled over the lip a little and caught on the stone, dark and just burnt at the edge, and it gets to you before the rest of the room does.",
    good: "Warm coffee settled into the oak smoke, rich and toasted, the room smelling like somebody stayed up to keep the pot going.",
    stood: "The coffee's sat on the slab too long, cooked down sharp and tarry at the rim, bitter enough to read from the door.",
    cold: "The blue pot's gone cold on the slab, with an inch of black in the bottom.",
  },
  tea: {
    on: "The kettle's over the heat, muttering, with the lid starting to lift.",
    fresh: "Tea, close to: steam off the spout, malt and a little hay.",
    good: "The tea has drawn. There's a warm, papery smell over the table, like the inside of the caddy.",
    stood: "The tea's stewed by now, dark as the table it's on.",
    cold: "There's cold tea in the pot, with a skin on it.",
  },
};
/** Coffee from further off: the way in, the chimney's back, and the halls outside both doors. */
const FAR: Partial<Record<Stage, string>> = { fresh: "Dark roast, nutty and sharp, from round the fire.", good: "Somebody's had coffee on." };
const HALLS = ["halls/g-north-living", "halls/g-south-living-garage"];
const DOORS = ["north-door", "south-door"];

const POUR: Record<Drink, Record<Exclude<Stage, "on">, string>> = {
  coffee: {
    fresh: "You pour a mug, black and steaming, too hot for your tongue yet, so you wrap both hands round it and take the heat through your palms first.",
    good: "You pour a cup right at drinking heat: dark, clean, a trace of woodsmoke riding the steam, the kind you finish without noticing while talking.",
    stood: "You pour it anyway: thick enough to hold a spoon up, biting the back of your jaw and waking you right back up.",
    cold: "You pour the cold dark inch left at the bottom and drink it standing up. Sharp, flat, and somehow still better than switching to tea.",
  },
  tea: {
    fresh: "You pour a cup, pale still, and the steam comes up in your face. It wants another minute, and you don't give it one.",
    good: "You pour a cup, the colour of the table with the light on it. It's hot all the way down.",
    stood: "You pour a cup, brown as a boot. Milk might save it.",
    cold: "You pour a cup of it cold. It's not nothing.",
  },
};
const LAST: Record<Drink, string> = { coffee: "That's the last of it, grounds and all.", tea: "That's the last of it, leaves and all." };

const madeAt = (e: View): number | null => (typeof e.data.at === "number" && Number.isFinite(e.data.at) ? e.data.at : null);
const cupsIn = (e: View): number => (Number.isInteger(e.data.cups) ? Math.max(0, e.data.cups as number) : 0);
/** Where it has got to, or null for an empty, clean pot. */
export function stageAt(e: View, now: number): Stage | null {
  const at = madeAt(e);
  if (at === null || cupsIn(e) < 1 || now < at) return null;
  return STAGES.find(([min]) => now - at < min * MIN)?.[1] ?? null;
}
const atFire = (place: string | null | undefined): boolean => !!place && !!HEARTHS.find((h) => h.id === FIRE)?.faces.includes(place);
const near = (place: string | null | undefined): boolean => atFire(place) && !DOORS.includes(place!);

const pots = (args: Record<string, unknown>, actor: View, ctx: Parameters<Verb["run"]>[2]) => {
  const e = typeof args.id === "string" ? ctx.entity(args.id) : null, pot = e ? POTS[e.id] : undefined;
  return e && e.kind === "pot" && pot && !actor.carried_by && actor.room === ROOM && near(actor.place) ? { e, pot } : null;
};
const NEAR = "you'd have to be in by the fire for that";

const brew: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, args, ctx) {
    const p = pots(args, actor, ctx);
    if (!p) return { ok: false, why: NEAR };
    const stage = stageAt(p.e, ctx.now), { drink } = p.pot, out = ctx.entity(FIRE)?.data?.out;
    if (stage && stage !== "stood" && stage !== "cold") return { ok: false, why: `there's ${drink} ${stage === "on" ? "on already: give it a few minutes" : "in it, and it's hot: pour some"}` };
    if (phaseAt(typeof out === "number" ? out : null, ctx.now) === "cold") return { ok: false, why: "there's nothing to boil it on: the grate's dark. Lay a log first" };
    const done = ctx.update(p.e.id, { at: ctx.now, cups: CUPS });
    if (!done.ok) return { ok: false, why: done.why ?? "the pot wouldn't fill" };
    const rinsed = stage ? "You tip out what was left and rinse it. " : "";
    return { ok: true, id: p.e.id, words: rinsed + (drink === "coffee"
      ? "You put the coffee on: cold water, more grounds than you'd admit to, and the blue pot down on the slab where the heat is. Give it five minutes."
      : "You swing the kettle over the heat and spoon the leaves into the brown pot, one each and one for the pot. Give it five minutes.") };
  },
};

const pour: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, args, ctx) {
    const p = pots(args, actor, ctx);
    if (!p) return { ok: false, why: NEAR };
    const stage = stageAt(p.e, ctx.now), { drink } = p.pot;
    if (!stage) return { ok: false, why: "it's empty, and clean: somebody would have to make some" };
    if (stage === "on") return { ok: false, why: "it isn't ready: a few minutes yet" };
    const cups = cupsIn(p.e) - 1, done = ctx.update(p.e.id, { cups });
    if (!done.ok) return { ok: false, why: done.why ?? "it wouldn't pour" };
    return { ok: true, id: p.e.id, cups, words: `${POUR[drink][stage]}${cups ? "" : ` ${LAST[drink]}`}` };
  },
};

const pot: Kind = {
  kind: "pot",
  seeds: () => Object.keys(POTS).map((id) => ({ id, room: ROOM, place: null, data: { at: null, cups: 0 } })),
  beyondItsRoom: true, // coffee, in the two halls, for its first quarter hour
  describe(e, viewer, ctx) {
    const p = POTS[e.id], stage = stageAt(e, ctx.now);
    if (!p || !stage || !viewer.room) return undefined;
    if (viewer.room !== ROOM) return p.drink === "coffee" && stage === "fresh" && HALLS.includes(`${viewer.room}/${viewer.place}`) ? "Somebody's made coffee in the living room." : undefined;
    if (near(viewer.place)) return SMELL[p.drink][stage];
    return p.drink === "coffee" && DOORS.includes(viewer.place) ? FAR[stage] : undefined;
  },
  share(e, viewer, ctx) {
    const p = POTS[e.id], stage = stageAt(e, ctx.now);
    if (!p) return undefined;
    if (viewer.room === ROOM && near(viewer.place)) return {
      state: { name: p.name, ...(p.drink === "tea" ? { fixture: "tea-table" } : {}), drink: p.drink, stage: stage ?? "empty", cups: stage ? cupsIn(e) : 0 },
      acts: !stage ? ["brew"] : stage === "on" ? [] : stage === "stood" || stage === "cold" ? ["pour", "brew"] : ["pour"],
      ...(viewer.closer ? { detail: `${stage ? `${SMELL[p.drink][stage]} ${stage === "on" ? "" : `There ${cupsIn(e) === 1 ? "is one cup" : `are ${cupsIn(e)} cups`} left in it.`}`.trim() : "Empty, and clean, and upside down."}` } : {}),
    };
    return this.describe!(e, viewer, ctx) ? { state: { name: p.name }, acts: [] } : undefined;
  },
  verbs: { "pot.brew": brew, "pot.pour": pour },
  say: { brew: "Put {name} on", pour: "Pour a cup from {name}" },
};
export default pot;
