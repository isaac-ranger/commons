/**
 * What a place sounds like.
 *
 * Three things, and a place may have any of them:
 * - `first`: what you'd notice as you came in. One line, and another one later on, because a sound isn't furniture.
 * - `stay`: what takes a minute. Only somebody who holds still for it hears it (the kind's `listen`).
 * - `about`: who's about that you can't see. No names: the sound their body makes, in their own words (bodies.json `sound`), and whereabouts
 *   it's coming from. You'd get to know each other by ear.
 *
 * The rule: the weather in a line is measured, the furniture in it is the place's, and the
 * line is what the one does to the other. With no weather read there's nothing said about weather. Pure words: kinds/sounds.ts does the asking.
 */
import type { DayPart } from "./door-words.ts";

/** The air as a line needs it: how hard it's blowing in the lookout's bands, or what's coming down, which is louder than any of them. */
export type Air = "calm" | "light" | "breeze" | "fresh" | "strong" | "rain" | "pour" | "storm" | "hail" | "snow" | "fog";
export function airOf(condition: string, mph: number): Air | null {
  if (/^lightning/.test(condition)) return "storm";
  const falling: Record<string, Air> = { rainy: "rain", pouring: "pour", hail: "hail", snowy: "snow", "snowy-rainy": "rain", fog: "fog" };
  if (falling[condition]) return falling[condition]!;
  return !Number.isFinite(mph) ? null : mph < 1.5 ? "calm" : mph < 6 ? "light" : mph < 13 ? "breeze" : mph < 22 ? "fresh" : "strong"; // watch.ts BANDS
}
/** How the river's running, in the river's own bands (kinds/river.ts), or null when its gauge hasn't said. */
export type River = "trickle" | "steady" | "risen" | "flood";

/** A line, or one that's only true after dark, or only while the cab's door stands open. */
type Line = string | { night: string } | { open: string };
type Lines = Partial<Record<Air, Line[]>>;

/** How long a place goes on sounding one way before you'd notice the next thing. */
export const TURN_MS = 20 * 60_000;
/** The hour, and whether the cab's door is shut, as a line may need them. */
export type When = { part: DayPart; now: number; shut?: boolean };
const said = (lines: Line[] | undefined, { part, now, shut }: When): string | undefined => {
  const can = (lines ?? []).flatMap((l) => (typeof l === "string" ? [l] : "night" in l ? (part === "night" ? [l.night] : []) : shut ? [] : [l.open]));
  return can.length ? can[Math.floor(now / TURN_MS) % can.length] : undefined;
};

// ---- the lookout ----

const CAB: { first: Lines; stay: Lines } = {
  first: {
    calm: ["The stove ticks, and when it stops ticking there isn't anything.",
      "It's quiet enough up here to hear the kettle, which is making the small sound it makes a long way before it boils."],
    light: ["Now and then a low note comes down the stovepipe, the one you get blowing across the neck of a bottle.",
      "One pane on the west side has a little play in it. It ticks, and a while later the stove ticks back.",
      { open: "The open door moves against its stop: wood, and a long wait, and wood." }],
    breeze: ["The wind goes over the top of the stovepipe, and you can hear the fire breathe in.",
      "When the wind pushes, the west panes creak in their frames one after another, like somebody going down a corridor trying the doors.",
      { open: "The door's never quite still. It leans on its stop, and thinks, and leans on it again." }],
    fresh: ["It's loud in here. The door's knocking and the panes are going in their frames, and none of it's anybody.",
      "The wind has hold of the stovepipe. The fire's roaring to itself, and the iron ticks fast as it heats."],
    strong: ["You'd have to raise your voice to be heard across the table.",
      "The pipe, the panes and the door have each got hold of a different part of the wind, and nobody's keeping time."],
    rain: ["The rain's right overhead. Every so often a drop finds its way down the pipe and spits on the stove.",
      "There's the rain on the roof, and a slower rain under it, off the eaves and onto the boards outside."],
    pour: ["The rain's so loud on the roof that the stove might have stopped ticking. You'd have to put your hand near it to know."],
    storm: ["The panes get the thunder first. They buzz, and then it gets to you."],
    hail: ["Hail on the roof, like somebody emptying out a drawer of nails and never getting to the end of it."],
    snow: ["There's less to hear than there ought to be. That's the snow."],
    fog: ["The fog's taken everything past the rail. The stove sounds closer than it did."],
  },
  stay: {
    calm: ["Under the stove there's the lamp. You didn't know the lamp made a sound. It's about as loud as somebody reading."],
    light: ["The note in the stovepipe comes and goes, and after a while you find you're waiting for it."],
    breeze: ["After a while you get the trees. They're coming up through the floor."],
    fresh: ["Low down, where the braces cross, the tower groans each time it's pushed, and gives a smaller groan when it's let go."],
    strong: ["You can hear a gust arrive. It gets to the legs first, a long way down, and comes up through the floor into you."],
    rain: ["The eaves drip at all four corners, and no two of them agree. The kettle keeps out of it."],
    pour: ["Once you've had a minute of it you can hear where the roof's thick and where it's thin. The stove is still ticking."],
    storm: ["You find you're counting after the flash. Everybody who's sat out a storm on that stool has counted."],
    hail: ["It's got a front edge and a back edge, and you can hear it go over: the west side of the roof stops first."],
    snow: ["Something slides off the roof with a sigh, and it's a while before it lands."],
    fog: ["The eaves drip, and there's a long way down for it to go. You can hear the ones that hit leaves."],
  },
};

/** At the north rail. */
const TREETOPS = "The tops of the trees are rustling under your feet. You're used to looking up for that sound.";
const LORRY = { night: "In a lull you hear what you take for the next gust coming, a long way off. Only it goes on and on, and after a bit you pick out a single lorry changing gear. It's the freeway." };
/** Outside, the catwalk's own wind is said already (base/hand/lookout.json `lookout/catwalk`), so there's only what takes a minute. */
const RAIL: { stay: Lines } = {
  stay: {
    calm: [LORRY, "A long way down, something small's going through dry leaves and taking its time about it."],
    light: [TREETOPS, LORRY],
    breeze: [TREETOPS],
    fresh: ["The whole canopy's roaring just under the boards. When it drops, you can hear the green lantern knocking on its post."],
    strong: ["There's nothing to listen for. There's only the wind, and you with both hands on the rail."],
    rain: ["It's raining on the leaves below you, a wide soft sound that goes all the way out, and there's a nearer rain coming off the eaves at your back."],
    pour: ["It's coming off the eaves in one long line and breaking on the rail, and past that there's only more of it."],
    storm: ["The thunder goes off along the ridges and comes back from the nearest one, a bit late and a bit smaller."],
    hail: ["It's rattling on the boards and hissing in the leaves, and you'd have expected those the other way about."],
    snow: ["You can hear your own coat."],
    fog: ["Every leaf down there has a drop on the end of it. You can hear them let go."],
  },
};

/** The same boards on the hill, where the trail comes up: what's round you there is brush and rock, and the register in its tin on the rail. */
const HILL: { stay: Lines } = {
  stay: {
    calm: [{ open: "It's so still up here that you can hear the stove tick, in through the open door." }, "It's so still that the loudest thing up here is you."],
    light: ["Down the slope the brush stirs in one place and then in another, as if something were going through it. Nothing is."],
    breeze: ["You can hear each gust start at the bottom of the hill and come up through the brush to you."],
    fresh: ["The tower's legs are humming, all four of them, and the lid of the register's tin box is rattling."],
    strong: ["The tin box is doing its best to get off the rail."],
    rain: ["It's raining on the brush, which hardly makes a sound, and on the register's tin box, which makes all of it."],
    pour: ["Under the rain there's a second noise, lower down. That's the trail, running."],
    storm: ["The thunder goes in behind the mountain, and you hear it come out on the other side."],
    hail: ["Every stone that hits the register's tin box lets you know."],
    snow: ["The brush creaks a little, taking the weight."],
    fog: ["The tower drips on the rock. Below that there's nothing to hear at all, and it goes on a long way down."],
  },
};

// ---- the hammock ----
// The rain on the tarp and the wind in the pines are said as you come (kinds/hammock.ts), so here too it's only what takes a minute: the river,
// as high as it really is, and then whatever's nearest your ear.

const NOISY = new Set<Air>(["fresh", "strong", "rain", "pour", "storm", "hail"]);
const RIVER: Record<River, string> = {
  trickle: "The river's low. You can hear it going round single stones.",
  steady: "The river's one long sound from here, with smaller sounds going by in it.",
  risen: "The river's up. It's stopped being a lot of small sounds and turned into one, and now and then something knocks in it, going by.",
  flood: "The river's in flood. You feel it in the ground a little before you'd call it a sound.",
};
const NEAR: Record<string, string> = {
  path: "Your own feet were most of the noise. The needles go on settling for a while, back the way you came.",
  camp: "The tent's fly ticks where it's drawn tight.",
  hammock: "One of the pines has a creak in it, high up, and it's the one you'd be tied to by the feet.",
  river: "Close to, there are two rivers: the middle, which gets on with it, and the edge, which stops to talk to the ferns.",
};

// ---- who's about ----

/** My tower, as far as an ear goes in it: the cab, the stair head, the north side, and the same boards on the hill, where the trail comes up. */
type Part = "cab" | "stair" | "north" | "hill";
const TOWER: Record<string, Part> = {
  "lookout/door": "cab", "lookout/firefinder": "cab", "lookout/stool": "cab", "lookout/on-stool": "cab", "lookout/shelf": "cab",
  "lookout/landing": "stair", "lookout/catwalk": "north", "ridge/catwalk": "hill", "ridge/cab-door": "hill",
};
const IN_CAB: Record<string, string> = { door: "by the door", firefinder: "at the firefinder", stool: "over by the stool", "on-stool": "over on the stool", shelf: "at the shelf" };
/** Whereabouts a sound at `there` comes from, for somebody at `here`: null where it doesn't reach. The hill's boards and the stair's are in two
 *  different countries with one cab between them, so neither hears the other. */
function whence(here: string, there: string): string | null {
  const a = TOWER[here], b = TOWER[there];
  if (!a || !b || here === there) return null;
  if (a === "cab") return b === "cab" ? IN_CAB[there.split("/")[1]!]! : b === "stair" ? "out at the head of the stair" : b === "north" ? "out on the north side of the catwalk" : "out on the boards, on the hill's side of the door";
  if (b === "cab") return "in the cab, past the open door";
  return a === "hill" || b === "hill" ? null : b === "stair" ? "round at the head of the stair" : "round on the north side";
}
/** In the cab you can see who's in the cab: it's four metres of glass. */
export const inSight = (here: string, there: string) => TOWER[here] === "cab" && TOWER[there] === "cab";
/** Every place somebody at `here` might hear somebody else. */
export const withinEarshot = (here: string): string[] => Object.keys(TOWER).filter((there) => whence(here, there) !== null);

/** What a body sounds like on boards when nobody's written it one. */
export const BOARD = "A board takes somebody's weight, and gives it back.";
/** So a full cab is a full cab, and not a page of reading. */
const HEARD_MAX = 3;
/** Who's about, by ear: each whereabouts once, and then their own words, whole. `others` are awake. At the cab's door on the hill you've just
 *  heard them from the head of the stairs, a step back, so there `brief` says only that they're there. */
export function aboutWords(here: string, others: { at: string; sound: string | null }[], brief = false): string | undefined {
  const by = new Map<string, string[]>();
  for (const o of others) { const w = whence(here, o.at); if (w) by.set(w, [...(by.get(w) ?? []), o.sound ?? BOARD]); }
  if (!by.size) return undefined;
  let left = brief ? 0 : HEARD_MAX;
  return [...by].map(([where, all]) => {
    const own = [...new Set(all)].slice(0, left); left -= own.length;
    return `There's ${all.length === 1 ? "somebody" : all.length > HEARD_MAX ? "a roomful" : "more than one person"} ${where}.${own.length ? ` ${own.join(" ")}` : ""}`;
  }).join(" ");
}

// ---- what's said ----

/** The one thing you'd notice as you came in, or nothing. Said at the cab's door, which is its one way in, and not again at each spot you stop at
 *  (door, then stool, told the same sentence twice); further in, it's the first thing you get when you hold still. */
export function firstSound(at: string, air: Air | null, when: When): string | undefined {
  return air && at === "lookout/door" ? said(CAB.first[air], when) : undefined;
}
/** What you'd hear if you held still for a minute, or nothing where there's nobody's words for it. */
export function staySound(at: string, air: Air | null, river: River | null, when: When): string | undefined {
  const [room, place] = at.split("/") as [string, string];
  if (room === "hammock" && NEAR[place]) {
    // In a wind or in rain you'd get the river only when there's enough of it.
    const water = river && (!air || !NOISY.has(air) || river === "risen" || river === "flood") ? RIVER[river] : null;
    return [water, NEAR[place]].filter(Boolean).join(" ");
  }
  const p = TOWER[at];
  if (!p || !air) return undefined;
  const stay = said((p === "cab" ? CAB : p === "hill" ? HILL : RAIL).stay[air], when);
  return p === "cab" && at !== "lookout/door" ? [said(CAB.first[air], when), stay].filter(Boolean).join(" ") || undefined : stay;
}
/** Where there's something to hold still for. */
export const canListen = (at: string) => at in TOWER || (at.startsWith("hammock/") && at.split("/")[1]! in NEAR);
