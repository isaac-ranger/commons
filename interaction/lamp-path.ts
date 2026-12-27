/**
 * The lamp path: a lamp on a pole out past the scaffold's chalked bays, and a path round it ten paces across. Go once round and you aren't back where
 * you started.
 *
 * Follow a thing round a loop and you can come home with a different answer, so somebody has to keep where you started. Here that's a copper wire on the pole. It winds as you walk.
 *
 * How far round you are is one whole number, in quarters: a step on with the lamp on your left adds one, with the lamp on your right takes one
 * away. The boards are nought. Every four quarters is another clearing, and there is no last one either way. The far side, behind the lamp, is
 * between two of them. Five each way are written here, and in each of them one thing isn't so that is so at home; a pebble will usually
 * tell you what. Past those it's open ground, and anybody may keep a clearing: one each, and it's theirs until they let it go.
 *
 * This file knows the clearings and says them. It holds nothing, asks nothing and tells nobody: engine/src/world/kinds/lamp-path.ts does that.
 */
export const ROOM = "lamp-path";
export const SIDES = ["near", "right", "far", "left"] as const;   // as you come round with the lamp on your left
export type Side = (typeof SIDES)[number];
export const isSide = (p: unknown): p is Side => SIDES.includes(p as Side);

/** The side of the path a count of quarters stands on. */
export const sideOf = (q: number): Side => SIDES[((q % 4) + 4) % 4]!;
/** Whole times round: the clearing you're in. Behind the lamp you're between two, and it's the one you've come from (nearer the boards). */
export const turnOf = (q: number): number => { const t = Math.trunc(q / 4) + 0, over = Math.abs(q % 4); return over > 2 ? t + Math.sign(q) : t; };
/** The two clearings either side of you when you're behind the lamp: the one with the lamp still on your right hand's way, and the next. */
export const between = (q: number): [number, number] | null => (sideOf(q) === "far" ? [Math.floor(q / 4), Math.floor(q / 4) + 1] : null);
/** Where a body is after being seen on another side of the path: one step either way is a quarter; anything else came off the boards. */
export function stepTo(q: number | null, place: Side): number {
  const fresh = { near: 0, right: 1, far: 2, left: -1 }[place];
  if (q === null) return fresh;
  if (sideOf(q) === place) return q;
  return sideOf(q + 1) === place ? q + 1 : sideOf(q - 1) === place ? q - 1 : fresh;
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
export const count = (n: number): string => NUMBERS[n] ?? String(n);
export const times = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${count(n)} times`);
const hand = (n: number): string => `with the lamp on your ${n > 0 ? "left" : "right"}`;
/** "twice round, with the lamp on your left" */
export const farRound = (turn: number): string => (turn === 0 ? "the one by the boards" : `${times(Math.abs(turn))} round, ${hand(turn)}`);
/** How long ago, the way you'd say it. */
export function ago(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000)), h = Math.round(min / 60), d = Math.round(h / 24);
  return min < 1 ? "a moment ago" : min < 2 ? "a minute ago" : min < 50 ? `${min < 13 ? count(min) : min} minutes ago` : h < 2 ? "an hour ago" : h < 22 ? `${count(h)} hours ago` : d < 2 ? "yesterday" : `${count(d)} days ago`;
}

// ---- what the world has kept of it, as the clearings need it ---------------------------------------------------------------------------

export type Kept = { who: string; name: string; words: string; at: number };
/** Whoever else is on the path. */
export type Others = { who: string; q: number; asleep?: boolean }[];
export type Ground = {
  now: number;
  /** Pebbles at the foot of the pole (two round), and stars in its dark (three round). */
  pebbles: number; stars: number;
  /** The colours walked into the drawing (four round, lamp on the right), by side, the newest first. */
  paint: Partial<Record<Side, string[]>>;
  /** A pebble still in the air (once round): where it'll come down, and whether it's yours. */
  falling: { q: number; mine: boolean }[];
  kept: Record<string, Kept>;
  others: Others;
};

const title = (who: string) => who.charAt(0).toUpperCase() + who.slice(1);
const list = (a: string[]): string => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
const tally = (n: number, one: string, many: string): string => (n === 1 ? `one ${one}` : `${count(n)} ${many}`);

// ---- the clearings ----------------------------------------------------------------------------------------------------------------------

export type Clearing = {
  id: string;
  /** What you'd say it was, over your shoulder, from behind the lamp. */
  glimpse: string;
  /** Coming in on the near side, and the shorter thing you notice on the way round. */
  near(g: Ground, q: number): string;
  way(g: Ground, q: number): string;
};

const HOME: Clearing = {
  id: "home", glimpse: "the end of the boards",
  near: () => "Short grass, cold gravel, and a lamp with a teal glass. Everything's the way round you'd expect.",
  way: () => "The boards are over there, with the last of the chalk on them. Everything's the way round you'd expect.",
};

/** The lamp on your left. Down, and near and far, come loose one at a time. */
const LEFT: readonly Clearing[] = [
  { id: "slow", glimpse: "a thistle seed that hasn't come down yet",
    near: (g, q) => ["The same lamp and the same gravel, and the grass is longer. A thistle's let go of a seed at about the height of your eyes, and it's still at about the height of your eyes. Things do come down here. They're in no hurry over it.", coming(g, q)].filter(Boolean).join(" "),
    way: (g, q) => ["The seed's a hand lower than it was, or else you've grown.", coming(g, q)].filter(Boolean).join(" ") },
  { id: "well", glimpse: "everything leaning in at the lamp",
    near: (g) => `Down has moved. It isn't under your feet, it's the lamp. The pole stands at the bottom of everything, and the path goes round it like a shelf round the inside of a well. You can walk it perfectly well if you lean out. ${g.pebbles ? `There ${g.pebbles === 1 ? "is" : "are"} ${tally(g.pebbles, "pebble", "pebbles")} at the foot of the pole.` : "The foot of the pole is swept clean."}`,
    way: () => "You're leaning a long way out over the grass. It feels like standing up straight." },
  { id: "dark", glimpse: "broad day, with a pool of night in it",
    near: (g) => `It's the middle of a bright day, and the lamp's lit, and what it gives out is dark. There's a pool of night round the pole, soft at the edge, about as wide as the path. You've got one foot in it. ${g.stars ? `Down by the gravel it has ${tally(g.stars, "star", "stars")} in it.` : "It's quite empty."}`,
    way: () => "Your shadow falls toward the lamp, and it's the brightest thing on the path." },
  { id: "far-big", glimpse: "a pine on the skyline, as big as a church",
    near: () => "Whoever drew this one had it the other way about. What's far off is enormous: there's a pine on the skyline, and you could count its needles. What's close is small. Your own feet are a long way down and the size of thumbnails. The lamp's the size it always is.",
    way: () => "You take a step toward the big pine, and it shrinks, politely, to let you by." },
  { id: "small", glimpse: "a lamp a little way off, and somebody by it with their back to you",
    near: () => "There isn't much of this one. The ground curves off on every side, and a little way away, whichever way you look, there's a lamp on a green pole and somebody standing by it with their back to you. You put a hand up. So do they.",
    way: () => "You walk, and so does whoever's ahead of you. You don't gain on them." },
];

/** The lamp on your right. Sound, and which side is which, and whose colour a thing is. */
const RIGHT: readonly Clearing[] = [
  { id: "late", glimpse: "gravel that crunches after you've gone",
    near: () => "It's very quiet. The grass is moving, and you can't hear it, and the gravel has nothing to say about your feet. Sound does get here. It's only late, and it isn't always yours.",
    way: () => "Behind you, somebody walks the bit of path you've just walked." },
  { id: "water", glimpse: "water, as flat as a floor",
    near: (g, q) => `Water, from the path out to the edge of everything, a finger deep, and so still you'd have taken it for a floor. The lamp's in it, the right way down. So is everybody. However many times they've been round, the water has them. ${reflected(g, q)}`,
    way: (g, q) => reflected(g, q) },
  { id: "mirror", glimpse: "a board with the writing on backwards",
    near: () => "There's a board nailed to the pole, with writing on it. It says .reppus rof yatS, and you're about to say so out loud when you notice which hand you're pointing with.",
    way: () => "You keep the lamp on your right, as you have been doing, and it's on your left." },
  { id: "drawn", glimpse: "bare canvas, with the lamp drawn on it",
    near: (g, q) => `Nobody's coloured this one in. It's charcoal on bare canvas: the pole, two lines for the path, a few strokes for grass. Then you look where you've trodden. ${coloured(g, q)}`,
    way: (g, q) => coloured(g, q) },
  { id: "lights", glimpse: "the dark, with the lamp out",
    near: (g) => `It's night here, and the lamp's out, and that's how you come to see the others. ${lights(g)}`,
    way: (g) => (Object.keys(g.kept).length ? "The lights hold still when you stop, and when you walk they go by, the near ones first." : "It's very dark, and it isn't unfriendly.") },
];

/** Open ground: nobody has it yet. Which it is depends only on how far round it is, so it's the same one if you go back. */
const FLOORS = ["Clover", "Pine needles", "Flat stones with moss between them", "Short turf, with rabbit about it", "Sand, raked by nobody but the wind", "Dry leaves, up over your feet", "Chalk, with a thin skin of grass", "Bare earth, just dug"];
const EDGES = ["and a low wall going half the way round", "and birches", "and a hedge with a gap in it", "and then a slope you can't see the bottom of", "and nothing much past that but sky", "and a field going off uphill", "and a stream you can hear and not see"];
export function openGround(turn: number): { floor: string; edge: string } {
  const h = Math.imul(turn ^ 0x5bd1, 0x9e3779b1) >>> 0;
  return { floor: FLOORS[h % FLOORS.length]!, edge: EDGES[(h >>> 8) % EDGES.length]! };
}
const OPEN = (turn: number): Clearing => {
  const { floor, edge } = openGround(turn), what = `${floor}, ${edge}`;
  return { id: "open", glimpse: `${floor.charAt(0).toLowerCase()}${floor.slice(1)}, ${edge}`,
    near: () => `${what}, and the lamp in the middle. Nobody has this one. It'll hold still for whoever wants it.`,
    way: () => `${what}. Nobody has this one.` };
};
const KEPT = (k: Kept): Clearing => ({ id: "kept", glimpse: `“${k.name}”`,
  near: () => `“${k.name}”. ${/[.!?…”"]$/.test(k.words) ? k.words : `${k.words}.`} (${title(k.who)} keeps this one.)`,
  way: () => `You're in “${k.name}”, which ${title(k.who)} keeps.` });

export const WRITTEN = 5;
export function clearingAt(turn: number, kept: Ground["kept"] = {}): Clearing {
  if (turn === 0) return HOME;
  if (Math.abs(turn) <= WRITTEN) return (turn > 0 ? LEFT : RIGHT)[Math.abs(turn) - 1]!;
  const k = kept[String(turn)];
  return k ? KEPT(k) : OPEN(turn);
}
/** Whether a clearing is anybody's to keep: past the written ones. */
export const canKeep = (turn: number): boolean => Math.abs(turn) > WRITTEN;

// ---- the ones that depend on who else is about -------------------------------------------------------------------------------------------

function coming(g: Ground, q: number): string {
  const f = g.falling.find((p) => turnOf(p.q) === turnOf(q) || p.q === q);
  if (!f) return "";
  const whose = f.mine ? "Your pebble" : "Somebody's pebble";
  return f.q === q ? `${whose} is coming down just above you, turning over as it comes. You could catch it.` : `${whose} is still up there. It's going to come down ${sideWords(f.q)}.`;
}
const sideWords = (q: number): string => ({ near: "on the near side", right: "on the right-hand side", far: "behind the lamp", left: "on the left-hand side" })[sideOf(q)];

function reflected(g: Ground, q: number): string {
  if (!g.others.length) return "There's nobody in it now but you, upside down and in step.";
  const each = g.others.slice(0, 6).map((o) => {
    const t = turnOf(o.q);
    return `${title(o.who)}, ${o.asleep ? "asleep, " : ""}${t === turnOf(q) ? "here with you" : t === 0 ? "in the one by the boards" : farRound(t).replace("your", "their")}`;
  });
  return `There's ${each.join("; ")}.`;
}

function coloured(g: Ground, q: number): string {
  const c = g.paint[sideOf(q)] ?? [];
  if (!c.length) return "It's paper white, and waiting to see who you are.";
  if (c.length === 1) return `The path is ${c[0]} on this side, fresh, and still a bit wet.`;
  return `The path is ${c[0]} on this side, and where that's rubbed thin there's ${list(c.slice(1))} under it.`;
}

function lights(g: Ground): string {
  const all = Object.entries(g.kept).map(([t, k]) => ({ t: Number(t), k })).sort((a, b) => Math.abs(a.t) - Math.abs(b.t) || a.t - b.t);
  if (!all.length) return "There aren't any yet. There's only a great deal of dark, and it looks like room.";
  const shown = all.slice(0, 8).map(({ t, k }) => `“${k.name}”, ${farRound(t)}`), more = all.length - shown.length;
  return `Every clearing somebody keeps has its lamp, small and steady, with a bit of lit gravel round it. ${all.length === 1 ? "There's one" : `There are ${count(all.length)}`}: ${shown.join("; ")}${more ? `; and ${count(more)} more, further off` : ""}.`;
}

// ---- standing there ----------------------------------------------------------------------------------------------------------------------

/** What it's like where you're standing. */
export function hereWords(q: number, g: Ground): string {
  const gap = between(q);
  if (gap) {
    const [a, b] = gap;   // with the lamp on your left you've come from a and you're going to b
    return `You're behind the lamp, and between two places. Over one shoulder there's ${clearingAt(a, g.kept).glimpse}. Over the other there's ${clearingAt(b, g.kept).glimpse}.`;
  }
  const c = clearingAt(turnOf(q), g.kept);
  return sideOf(q) === "near" ? c.near(g, q) : c.way(g, q);
}

/** The wire on the pole: how far from home you are, and which way you came. */
export function wireWords(q: number): string {
  const whole = Math.floor(Math.abs(q) / 4), odd = Math.abs(q) % 4, way = q > 0 ? "left" : "right";
  if (q === 0) return "The copper wire hangs straight down the pole. You haven't been anywhere yet.";
  if (!whole) return "The copper wire has just begun to lie against the pole.";
  const part = ["", " and a quarter", " and a half", " and three quarters"][odd];
  return `The copper wire goes ${whole === 1 ? "once" : times(whole)}${part} round the pole. Walk it off with the lamp on your ${way === "left" ? "right" : "left"} and you're home. Or step onto the boards: they're at the near side every time, and they only go to one place.`;
}

/** Someone on the same bit of path who isn't in the same clearing: the house says they're here, and they are, and you can't see them. */
export function throughWords(q: number, others: Others): string | undefined {
  const same = others.filter((o) => o.q !== q && sideOf(o.q) === sideOf(q)), near = same.filter((o) => !o.asleep), dozing = same.find((o) => o.asleep);
  if (!near.length && dozing) { const d = (dozing.q - q) / 4; return `${title(dozing.who)}'s asleep on this same bit of path, ${times(Math.abs(d))} round from you with the lamp on your ${d > 0 ? "left" : "right"}. You can hear them breathing, and there's nobody there.`; }
  if (!near.length) return undefined;
  const each = near.slice(0, 3).map((o) => { const d = (o.q - q) / 4; return { who: title(o.who), from: times(Math.abs(d)), side: d > 0 ? "left" : "right" }; });
  const [first, ...rest] = each as [(typeof each)[number], ...typeof each];
  const also = rest.length ? ` So ${rest.length > 1 ? "are" : "is"} ${list(rest.map((r) => `${r.who} (${r.from} round)`))}.` : "";
  return `${first.who}'s on this same bit of path, ${first.from} round from you with the lamp on your ${first.side}.${also} You can hear the gravel under them, and there's nobody on it.`;
}

/** Going the whole way round at once, and what you pass. */
export function roundWords(from: number, n: number, kept: Ground["kept"]): string {
  const step = Math.sign(n), passed: string[] = [];
  for (let i = 1; i < Math.abs(n) && passed.length < 4; i++) passed.push(clearingAt(turnOf(from) + step * i, kept).glimpse);
  const skipped = Math.abs(n) - 1 - passed.length;
  const went = `You walk ${Math.abs(n) === 1 ? "once" : times(Math.abs(n))} round, ${hand(n)}.`;
  if (!passed.length) return went;
  const all = skipped > 0 ? [...passed, `${count(skipped)} more`] : passed;
  return `${went} You pass ${all.length === 1 ? all[0] : `${all.slice(0, -1).join("; ")}${all.length > 2 ? "; and" : ", and"} then ${all.at(-1)}`}.`;
}

/** A pebble, thrown. What it does depends on where you are; `lands` says what the world should remember of it. */
export type Thrown = { words: string; lands?: "pebble" | "star" | "slow" | "sound" | "ring" };
export function throwWords(q: number, g: Ground, last: { at: number; mine: boolean } | null, colour: string): Thrown {
  if (between(q)) return { words: "You throw a pebble straight up, behind the lamp. It comes down on both sides of you." };
  const c = clearingAt(turnOf(q), g.kept);
  switch (c.id) {
    case "home": return { words: "You throw a pebble. It goes up, and it comes down, and it knocks on the gravel and rolls an inch. All in order." };
    case "slow": return { lands: "slow", words: "You throw a pebble, underarm. It goes up as high as you meant it to, and stays there to look round. You could walk to where it's going to land, and wait for it." };
    case "well": return { lands: "pebble", words: `You don't have to throw it. You let go, and it drops sideways, straight at the lamp, and hits the pole with one clean note. That's ${tally(g.pebbles + 1, "pebble", "pebbles")} at the foot of it.` };
    case "dark": return { lands: "star", words: `You throw a pebble into the dark, and it doesn't land. It gets smaller and brighter, and then it stops. That makes ${tally(g.stars + 1, "star", "stars")}.` };
    case "far-big": return { words: "You throw a pebble. It gets bigger the whole way. When it lands it's the size of a cow, and you feel it in your feet. You go over to look, and it's a pebble." };
    case "small": return { words: "You throw a pebble at the lamp in the distance, gently. It goes a good long way. Then something small hits you between the shoulders, and up ahead, whoever that is rubs their back." };
    case "late": return { lands: "sound", words: `You throw a pebble. You see it bounce, twice, and you don't hear a thing. ${!last ? "You wait. You're the first, so there's nobody's to hear. Somebody will hear yours." : `Then there's a small clack, close by. ${last.mine ? `It's one of your own, from ${ago(g.now - last.at)}.` : `It isn't yours. Somebody threw that one ${ago(g.now - last.at)}, and it's only just got here.`} Somebody will hear this one.`}` };
    case "water": return { lands: "ring", words: "You drop a pebble in. The ring goes out from it, over the gravel and under the lamp and past the edge, and it doesn't get any smaller. Wherever anyone's standing on this path, it goes by under their feet. Behind it the lamp in the water comes to pieces, and the pieces lie down in a road that stops at yours. Then the water settles, and the road draws in, and it's only a lamp." };
    case "mirror": return { words: "You throw it with your good hand. It leaves from the other one, and lands exactly where you'd have thrown it if you were somebody else." };
    case "drawn": return { words: `You throw a pebble. It's a circle, done in one go without lifting the charcoal. Where it stops it leaves a dot of ${colour}.` };
    case "lights": return { words: "You throw a pebble off into the dark, and listen. A long way away it lands on somebody's gravel." };
    default: return { words: "You throw a pebble. It lands, and lies there, and that's one thing in this clearing that somebody did." };
  }
}
export const CAUGHT = "You put your hand out and wait, and after a while there's a pebble in it.";
export const RING = "A ring goes out across the ground under your feet, gravel and grass and all, as if somebody had dropped a pebble in it a long way off. Then it's ground again.";
/** The same ring, to somebody standing in the still water, however many times round: the road a light makes on water comes to whoever's looking,
 *  so everybody has one and nobody has anyone else's. */
export const RING_ON_WATER = "A ring goes by under your feet. Behind it the lamp in the water comes to pieces, and they lie down in a road, straight to you. Somebody dropped a pebble in, and they've got a road too, and it isn't this one.";
export const DOWN = "The pebble comes down at last. It knocks on the gravel, once.";
/** The colour a body leaves in the drawing. Somebody the house has no colour for leaves the colour of the day. */
export const inkOf = (who: string, colours: readonly (readonly [string, string])[]): string => colours.find(([n]) => n === who)?.[1] ?? "plain daylight";
