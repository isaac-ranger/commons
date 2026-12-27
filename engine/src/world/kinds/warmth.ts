/**
 * What the living room's fire is like from where you are: how warm, and what it smells of, by where you sit. It reads the fire's own row (kinds/fire.ts) and keeps none.
 *
 * Two heats, because a hearth has two. The flame reaches you as soon as it's lit. The stone comes up slowly and goes down more slowly
 * still, so a new fire has a cold hearth, and a dead one is still
 * warm to a palm. The smells go by the same clock: oak doesn't smell the same going on as it does an hour later.
 *
 * Every line is written for one seat and one state of the fire. None gives a number, a name or a log's time. At the north doorway, behind
 * the chimney, you have the back of the stone and nothing else of the fire: no flame, no smell, not whether it's lit now.
 * It never speaks: it's there when you look, it tells nobody, and a look changes nothing.
 */
import type { Kind, View } from "../core.ts";
import { LOG_MIN, phaseAt, stoneAt, type Lay } from "./fire.ts";
export { STONE_UP, STONE_DOWN, stoneAt } from "./fire.ts";

const MIN = 60_000;
/** Above CHILL the stone is warm to a palm; above THROUGH it's giving heat of its own; above DEEP it has been a long evening. */
export const CHILL = 0.12, THROUGH = 0.22, DEEP = 0.5;

const laysOf = (e: View): Lay[] =>
  (Array.isArray(e.data.lays) ? e.data.lays : []).filter((l: any): l is Lay => !!l && Number.isFinite(l.at)).sort((a: Lay, b: Lay) => a.at - b.at);
const outOf = (e: View): number | null => (typeof e.data.out === "number" && Number.isFinite(e.data.out) ? e.data.out : null);

type Band = "lit" | "warm" | "deep" | "hot" | "embers";
/** By seat: a new fire on cold stone, a fire that has warmed the hearth, one that has been in all evening, a big one, and the glow after. */
const SEATS: Record<string, Record<Band, string> & { after?: string }> = {
  hearthrug: {
    lit: "Heat on your face and none under your hand: the flames are new, and the slab is still as cold as a doorstep.",
    warm: "The slab has taken it up. It's warm through the rug and warm on your shins, and your back belongs to the rest of the room.",
    deep: "There's an evening's worth in the slab now. You could turn your back to the fire and be warm from underneath.",
    hot: "Too close for long. Your face is tight with it, and the brass fender is too hot to touch.",
    embers: "The fire has stopped pushing. It's the slab that warms you now, like sitting beside a loaf just out of the oven.",
    after: "Put a palm on the slab. The fire has gone out of the grate and not out of the stone.",
  },
  cushions: {
    lit: "The soles of your feet have found the fire already. The rest of you is waiting for the stones.",
    warm: "Your feet are the warmest part of you. It climbs to the knee and thins out there, and the floor keeps the rest of you cool.",
    deep: "It's got past your knees. The floor under the cushion is warm, and you've stopped moving your feet.",
    hot: "Your shins are too hot. You could turn your feet over, or shuffle back a hand's width and miss it in ten minutes.",
    embers: "It has let go of your shins. Your feet still know which way the hearth is.",
    after: "Stretch your toes to the edge of the slab: still warm, with nothing burning.",
  },
  "rocking-chair": {
    lit: "Nearest the hearth, so you have it first: a thin heat on your left side, and nothing yet from the stone.",
    warm: "Your left knee is warmer than your right. Rock forward and it comes up your face; rock back and the room has you again.",
    deep: "Forward or back, it makes no odds now: the stones reach as far as you rock.",
    hot: "The left arm of the chair is hot under your hand, and rocking forward is like bending to an oven.",
    embers: "A low, even warmth, the same whether you rock forward or back. That's the stones.",
    after: "The left arm of the chair has kept a little of the evening.",
  },
  // one warm shoulder, one cold, and the stone at your back still giving
  "basket-side": {
    lit: "The shoulder toward the fire has found it. The other hasn't, and the stones at your back are cold enough that you sit a little forward of them.",
    warm: "One shoulder is warm and one isn't. The stones at your back have begun to give.",
    deep: "It comes through the stones now, slow and even, right down your back. The cold shoulder has stopped complaining.",
    hot: "The end of the hearth is the place for a fire this size: the worst of it goes past your face. Your near sleeve is hot to the touch.",
    embers: "The fire's nearly nothing, and your back doesn't know it. The stones are still giving.",
    after: "The grate's dark, and the stones at your back are as warm as something asleep.",
  },
  // warm knees, and a cool draught at the ankle when someone walks in
  "irons-side": {
    lit: "Light on one side of you and the way in on the other. Your knees have the start of it, and your ankles have the draught.",
    warm: "Warm knees. When somebody comes round the chimney the hall's air comes with them, low, across your ankles.",
    deep: "Warm to the lap, and the iron tools are warm on their stand. The draught's still there at your ankles, and you've stopped minding it.",
    hot: "Your knees are too hot, and for once the draught is a kindness.",
    embers: "Your knees still have it. The draught has the rest of you.",
    after: "The tools have gone cold on their stand. The stone beside them hasn't.",
  },
  sofa: {
    lit: "The light gets to you before the heat does.",
    warm: "It comes across the tea table and settles in your lap. The plum cloth is warm where it faces the fire and cool down behind the cushions.",
    deep: "The whole sofa's warm, the cool side of the cushions too. Somebody could fall asleep here and nobody would blame them.",
    hot: "Even from here it's on your face, and the cushions have started giving back what they took.",
    embers: "Warm where you've been sitting, and cooler each time you move.",
  },
  armchair: {
    lit: "From the back of the circle it's only light so far. Your hands are no warmer for it.",
    warm: "Everyone else gets it first, and what comes through is even: warm all down the front of you, nothing sharp in it.",
    deep: "It has filled the circle and come round behind you. The back of your neck is warm.",
    hot: "This is the place to be for a fire this size. You're warm to the collar and needn't move.",
    embers: "The warmth has gone forward with the light. You'd have to lean to find it.",
  },
  recliner: {
    lit: "The leather's cool through your shirt. The fire's a long way off yet, down past your feet.",
    warm: "It gets to your feet first, that far out, and works its way up. The leather's starting to give.",
    deep: "Your feet are done on one side. The leather has gone as warm as you are, and you couldn't say where the chair stops.",
    hot: "The soles of your feet are too hot, and to do anything about it you'd have to sit up.",
    embers: "Your feet have noticed before the rest of you. The leather's still warm underneath, and that'll do for a while.",
  },
  "reading-chair": {
    lit: "The high back keeps the draught off you. The fire hasn't got this far.",
    warm: "The chair holds it round you: warm on your face, warm along the wings, and the paper of a page just warm to the thumb.",
    deep: "You could take a layer off, and you haven't. The page is warm and the lamp is warm, and you've read that line twice.",
    hot: "The wings have caught the heat and won't let it go. The cheek toward the fire is hot, and the other isn't.",
    embers: "The chair has kept more than the grate has. You're warm from the back forward.",
  },
  "wooden-chair": {
    lit: "It's all light and no heat from here yet, and the way in is behind you.",
    warm: "Your knees are warm and your back isn't. The hall's air comes in behind you.",
    deep: "Even your back has come round. The hall is only a coolness at your heels.",
    hot: "Hot in front, and cold between the shoulder blades. You could turn the chair round and have it the other way.",
    embers: "The cool from the door has caught up with the front of you.",
  },
  // under the garden window, the furthest seat from the fire
  "window-bench": {
    lit: "It's all light from over here, and the window's cool at your back.",
    warm: "It's got as far as the rug, and hasn't got as far as you.",
    deep: "Warm on your face now, and the glass still cool behind you. You could stay like this a long time.",
    hot: "They've all begun to shift their chairs back. It's just right over here.",
    embers: "The cool comes down off the glass and finds the back of your neck. You'd want a blanket.",
  },
  circle: {
    lit: "On your feet, you get light on your hands and a little heat at the shins, no higher.",
    warm: "It's warm to about your belt. Sitting down would put the rest of you in it.",
    deep: "It's warm standing up, and warmer the lower you hold your hand.",
    hot: "It meets you standing up, and the tea table is warm along the edge toward the fire.",
    embers: "What heat there is lies low. You'd find it sitting down.",
  },
  "south-door": {
    lit: "You can see the fire and not feel it, with the hall at your back.",
    warm: "Two rooms at once: the hall's cool on your back, and the first of the warm on your face.",
    deep: "The warm meets you in the doorway now, and the light a moment after.",
    hot: "It reaches you in the doorway, right across the room. Your back is still in the hall.",
    embers: "The room's a little warmer than the hall. You notice it on the way in, and then you don't.",
  },
};
const COLD = "There's no heat in here but your own.";
const AFTER = "The room's a shade warmer than the hall. The river stones would tell you why, if you put a hand to them.";
/** The back of the chimney, at the north doorway, by the stone alone. The heat has the whole breast to come through, so it asks more of the stone. */
const BACK = (stone: number): string =>
  stone > 0.75 ? "The chimney's back is hot enough that you take your hand away, and then put it back."
  : stone > 0.35 ? "The chimney's back is warm all over, an even warmth you could lean on."
  : stone > CHILL ? "The stone in front of you has the chill off it, and no more."
  : "The chimney's back is cold against your palm.";

const FRESH = 10 * MIN, KINDLED = 12 * MIN;
/** What it smells of, by how long the wood has been burning and how far the stone has come. */
export function smellAt(e: View, now: number): string {
  const phase = phaseAt(outOf(e), now), stone = stoneAt(e, now), lays = laysOf(e).filter((l) => l.at <= now), last = lays.at(-1);
  if (phase === "cold") return stone > CHILL ? "Smoke has stayed in the wool and the cushions." : "Old ash and soot, and the oak in the basket, dry, a little sweet at the split ends.";
  if (phase === "embers") return "Char and warm ash, and the iron of the grate cooling.";
  // Kindled: the last log went on a hearth with no fire in it (its own burn is all there is). Fresh: one laid on a fire already going.
  const alone = !!last && (outOf(e) ?? 0) - last.at <= LOG_MIN * MIN;
  if (last && alone && stone < THROUGH && now - last.at < KINDLED) return "A struck match, hot shavings, and a little smoke that got into the room before the chimney had hold of it.";
  if (last && now - last.at < FRESH) return "Bark scorching, sharp at the back of the nose. Under it, where the split face has caught, something close to vanilla, like the inside of a barrel.";
  if (stone > DEEP) return "Hot iron, and the mortar between the stones, dry and chalky, like a pavement after a day of sun. The oak has gone in behind it.";
  if (stone >= THROUGH) return "Dry oak, nearly sweet. Under it there's dust warming along the mantel, and the first of the mortar.";
  return "Oak smoke, thin and sweet, with a bit of clove at the edge of it.";
}

/** What it's like at `place`: the heat there, then the smell. Undefined where the fire doesn't reach. */
export function feltAt(e: View, place: string, now: number): string | undefined {
  const stone = stoneAt(e, now);
  if (place === "north-door") return BACK(stone);
  const seat = SEATS[place];
  if (!seat) return undefined;
  const phase = phaseAt(outOf(e), now);
  const heat = phase === "cold" ? (stone > CHILL ? (seat.after ?? AFTER) : COLD)
    : phase === "embers" ? seat.embers : stone < THROUGH ? seat.lit : phase === "roaring" ? seat.hot : stone > DEEP ? seat.deep : seat.warm;
  return `${heat} ${smellAt(e, now)}`;
}

const FIRE = "living-fire";
const warmth: Kind = {
  kind: "warmth",
  seeds: () => [{ id: "living-warmth", room: "living", place: null, data: {} }],
  describe(e, viewer, ctx) {
    const fire = viewer.room === e.room ? ctx.entity(FIRE) : null;
    return fire && viewer.place ? feltAt(fire, viewer.place, ctx.now) : undefined;
  },
  share(e, viewer, ctx) {
    const fire = viewer.room === e.room ? ctx.entity(FIRE) : null;
    return fire && viewer.place && feltAt(fire, viewer.place, ctx.now) ? { state: {}, acts: [] } : undefined;
  },
};
export default warmth;
