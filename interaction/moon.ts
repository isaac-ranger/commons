/**
 * The real moon over the house, and what she does to the place you're standing in.
 *
 * - Where she stands is worked out from the clock when it's read, as the sun is (sun.ts): the larger terms of the moon's motion (Meeus,
 *   ch. 47), good to about a tenth of a degree, brought down from the earth's middle to the yard, because she's near enough for that to matter.
 * - What's between you and her is the place's. In the trees she's up for an hour
 *   or two before she's up for you, and the first you know of it is the tops of the trees on the far side.
 * - Whether she can be seen at all is the weather's, and that's the caller's to say. Unread weather says nothing about her.
 */
import { homePlace, sunOverYard, type Place } from "./sun.ts";
import { compass } from "../tools/wind.ts";

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Height and bearing over the yard, how much of her is lit (0 to 1), and her age round from new: 0 new, 180 full. */
export type Moon = { alt: number; az: number; lit: number; round: number };

export function moonOverYard(utcMs: number, at: Place = homePlace()): Moon {
  const d = utcMs / 86_400_000 + 2440587.5 - 2451545.0, T = d / 36525;
  const L = 218.3164477 + 481267.88123421 * T, D = rad(mod(297.8501921 + 445267.1114034 * T, 360));
  const M = rad(mod(357.5291092 + 35999.0502909 * T, 360)), m = rad(mod(134.9633964 + 477198.8675055 * T, 360));
  const F = rad(mod(93.272095 + 483202.0175233 * T, 360)), s = Math.sin, c = Math.cos;
  const lon = L + 6.288774 * s(m) + 1.274027 * s(2 * D - m) + 0.658314 * s(2 * D) + 0.213618 * s(2 * m) - 0.185116 * s(M) - 0.114332 * s(2 * F)
    + 0.058793 * s(2 * D - 2 * m) + 0.057066 * s(2 * D - M - m) + 0.053322 * s(2 * D + m) + 0.045758 * s(2 * D - M) - 0.040923 * s(M - m)
    - 0.03472 * s(D) - 0.030383 * s(M + m) + 0.015327 * s(2 * D - 2 * F);
  const lat = 5.128122 * s(F) + 0.280602 * s(m + F) + 0.277693 * s(m - F) + 0.173237 * s(2 * D - F) + 0.055413 * s(2 * D - m + F)
    + 0.046271 * s(2 * D - m - F) + 0.032573 * s(2 * D + F) + 0.017198 * s(2 * m + F);
  const km = 385000.56 - 20905.355 * c(m) - 3699.111 * c(2 * D - m) - 2955.968 * c(2 * D) - 569.925 * c(2 * m) + 48.888 * c(M);
  const sun = 280.46646 + 36000.76983 * T + 1.914602 * s(M) + 0.019993 * s(2 * M);
  const l = rad(lon), b = rad(lat), e = rad(23.439291 - 0.0130042 * T);
  const ra = Math.atan2(s(l) * c(e) - Math.tan(b) * s(e), c(l)), dec = Math.asin(s(b) * c(e) + c(b) * s(e) * s(l));
  const H = rad(mod(280.46061837 + 360.98564736629 * d + at.lon, 360)) - ra, p = rad(at.lat);
  const high = Math.asin(s(p) * s(dec) + c(p) * c(dec) * c(H));
  const az = mod(deg(Math.atan2(s(H), c(H) * s(p) - Math.tan(dec) * c(p))) + 180, 360);
  return { alt: deg(high - Math.asin((6378.14 / km) * c(high))), az, lit: (1 - c(b) * c(rad(lon - sun))) / 2, round: mod(lon - sun, 360) };
}

const DAYS = ["", "a day", "two days", "three days", "four days"];
/** What she is tonight: "full", "a day short of full", "half", "a thin new moon". Undefined when she's too near the sun to be seen. */
export function moonIs(m: Moon): string | undefined {
  const off = (m.round - 180) / 12.19, n = Math.round(Math.abs(off)); // days past full; before it is less than nothing
  if (m.lit < 0.02) return undefined;
  if (n === 0) return "The moon's full";
  if (n < DAYS.length) return `The moon's ${DAYS[n]} ${off < 0 ? "short of" : "past"} full`;
  if (m.lit > 0.6) return `The moon's ${off < 0 ? "well past half and growing" : "past full and going"}`;
  if (m.lit > 0.42) return "There's half a moon";
  if (m.lit > 0.22) return off < 0 ? "There's a moon not yet half" : "There's less than half a moon left";
  return off < 0 ? "There's a thin new moon" : "There's a thin old moon";
}

const where = (m: Moon) => m.alt > 70 ? "nearly overhead" : m.alt > 45 ? `high in the ${compass(m.az)}` : m.alt > 15 ? `up in the ${compass(m.az)}` : `low in the ${compass(m.az)}`;
const BRIGHT = 0.6; // enough of her to throw a shadow by
const side = (az: number) => ["north", "east", "south", "west"][Math.round(az / 90) % 4]!;
const far = (az: number) => side(mod(az + 180, 360));

/** A place: how high she has to be before you can see her from it (and how low she can go in the west, where that side's different), and what's
 *  said while she's under that, and over it. */
type Place = { over: number; setting?: number; hidden?: (m: Moon) => string; shows?: (m: Moon) => string };
const OPEN_HILL = 1, HILLSIDE = 10, CROWNS = 30, PINES = 35;

const inTheTrees = (over: number, tops: string, shows: string): Place => ({ over, hidden: (m) => m.az < 180 ? `The moon's up, but not for you yet: the tops of ${tops} on the ${far(m.az)} side have her, and nothing down here does.`
  : `The moon's gone behind ${tops}. The tops on the ${far(m.az)} side have her still, and nothing down here does.`, shows: () => shows });
const hill = (over: number): Place => ({ over, shows: () => "The trail's a pale line on the hill, and you've a shadow to walk with." });
const cab = (add?: (m: Moon) => string): Place => ({
  over: OPEN_HILL,
  shows: (m) => m.alt > 60 ? "She's too high for the glass. She's on the catwalk boards, with the rail's shadow laid across them." : `She's in the ${side(m.az)} glass${add ? `, and ${add(m)}` : ""}.`,
});

const river = (over: number, shows: string): Place => ({
  over, shows: () => shows,
  hidden: (m) => m.az < 180 ? "The moon's up, but not over the bank trees yet: the sycamore tops downstream have her, and down on the water it's only the jetty lantern."
    : "The moon's slipped behind the bank trees. The sycamore tops upstream still hold her, and down on the water it's only the jetty lantern.",
});
const BRIDGE = river(20, "She's clear of the bank trees, and the moving water breaks her into bright pieces that keep sliding west.");

export const PLACES: Record<string, Record<string, Place>> = {
  ridge: {
    "scrub-line": hill(HILLSIDE), shoulder: hill(HILLSIDE), slab: hill(HILLSIDE), "false-top": hill(OPEN_HILL), saddle: hill(OPEN_HILL), "last-switchback": hill(OPEN_HILL),
    catwalk: { over: OPEN_HILL, shows: () => "The whole hill's lit, and the canopy, and every ridge has an edge to it." }, "cab-door": { over: OPEN_HILL },
  },
  lookout: {
    catwalk: { over: OPEN_HILL, shows: () => "The boards are pale with her, and the rail's shadow goes along beside you." }, landing: { over: OPEN_HILL },
    door: cab(), stool: cab(), "on-stool": cab(), shelf: cab(), firefinder: cab((m) => `on the ring she stands at ${String(Math.round(m.az) % 360).padStart(3, "0")}`),
  },
  river: {
    "south-end": BRIDGE, "mid-bridge": BRIDGE, "north-end": BRIDGE,
    bank: river(28, "She's clear of the sycamores; the boathouse roof is pale with her, and the channel catches her in moving pieces past the jetty."),
  },
  field: { // the roost oaks stand to the east of it, and lower trees by the gate to the west
    "woods-path": { over: PINES, setting: 35, shows: () => "A little light gets down between the trunks. It skips a stone or two." },
    wall: { over: 22, setting: 35, shows: () => "Of the two capstones, the one worn smooth has a little sky on it." },
    meadow: { over: 35, setting: 22, shows: () => "Where a blade of grass bends, a little silver elbow." },
    "wood-edge": { over: 68, setting: 15, shows: (m) => m.az < 180 ? "The forks of the oak lie across the grass at your feet." : "At the edge of the wood your shadow goes in ahead of you." },
  },
  glade: Object.fromEntries(["path", "fire", "mark", "table"].map((p) => [p, inTheTrees(CROWNS, "the trees", "She's over the crowns, and past the reach of the fire the clearing's white.")])),
  hammock: {
    path: inTheTrees(PINES, "the pines", "She's over the pines, and she gets down to the path a patch at a time."),
    camp: inTheTrees(PINES, "the pines", "She's over the camp, and the fly has the shadow of a branch across it."),
    hammock: inTheTrees(PINES, "the pines", "She's behind the tarp from where you lie, and it's lit right through, with the shadows of the needles on it."),
    river: inTheTrees(PINES, "the pines", "She's clear of the pines, and the river has her in pieces."),
  },
  trailhead: {
    gap: inTheTrees(CROWNS, "the firs", "She's over the firs, and the clearing's pale right up to the foot of the wall."),
    "step-stone": inTheTrees(CROWNS, "the firs", "She's over the firs. The trail's white as far as the trees, and then you'd have to take its word for it."),
    register: inTheTrees(CROWNS, "the firs", "She's over the firs, and for once the lantern's the smaller light."),
    cairn: { ...inTheTrees(CROWNS, "the firs", ""), shows: (m) => m.alt > 70 ? "The stones have pulled their shadows in under them." : "She's over the firs, and every stone has a light side and a dark side." },
    trees: inTheTrees(CROWNS, "the firs", "In under the branches she comes down in scraps, and none of them stays where it was."),
  },
  // The tower's out in open water, so she's up there as soon as she's anywhere; at its foot it's the tower that's in the way. And
  // the scaffold has never had a roof: "the sky keeps the real hour", it said, and nobody had told it there was a moon.
  lighthouse: {
    "bank-path": { over: 3, shows: () => "You could do this path without a light tonight. The one out on the point goes round regardless." },
    bench: { over: 3, shows: () => "She's bright enough to read the plank by, if anybody had signed it." },
    "old-footing": { over: 3, shows: () => "There's light in the ring of stones again, and nobody had to climb a stair for it." },
    foot: { over: OPEN_HILL, shows: (m) => m.alt > 70 ? "The tower's hardly got a shadow to stand in, and the rock's white all the way round it." : side(m.az) === "south" ? "She's round the back of the tower from the door, so you're standing in its shadow, with the rock white on both sides of you."
      : `The tower's shadow goes ${far(m.az)} across the rock${m.alt < 25 ? " and out over the water" : ""}, and the beam goes round above it.` },
    "lamp-room": { over: OPEN_HILL, shows: (m) => m.alt > 60 ? "She's over the roof, too high for the glass. Out on the gallery the iron's white with her."
      : `She's in the ${side(m.az)} glass till the lamp comes round, and then she isn't, and then she is again.` },
    gallery: { over: OPEN_HILL, shows: () => "She has the whole sea, out to where it stops, and the beam borrows it back a colour at a time." },
  },
  scaffold: {
    doors: { over: 5, shows: () => "The frame's shadow lies on the ground ahead of you, beam by beam, like a ladder somebody left out." },
    "bay-0": { over: 5, shows: () => "Every post has laid its shadow down beside it, and there's nothing standing in the bays to get in the way." },
    chalk: { over: 5, shows: () => "Three bays with nothing standing in them yet, and the light's moved in already." },
  },
};

export type Cover = "clear" | "broken" | "cloud"; // the weather's part: open sky, cloud with gaps, or cloud

/** What's said of her where you stand; undefined when she's down, or too thin, or it's a place that has no sky of home's. */
export function moonWords(room: string, place: string, cover: Cover, nowMs: number): string | undefined {
  const at = PLACES[room]?.[place], m = moonOverYard(nowMs), is = moonIs(m);
  if (!at || !is || m.alt < OPEN_HILL) return undefined;
  const over = m.az >= 180 ? at.setting ?? at.over : at.over;
  const phase = sunOverYard(nowMs).phase, bright = m.lit > BRIGHT && m.alt > 6 && phase === "night";
  if (cover === "cloud") return bright && m.alt > Math.max(over, 20) ? `There's a paler place in the cloud, ${where(m)}, where the moon is.` : undefined;
  if (m.alt < over) return bright && cover === "clear" ? at.hidden?.(m) : undefined;
  if (phase === "day") return `${is.replace(/^The moon's/, "The moon's out in the daylight,")}, white and thin as a scrap of cloud, ${where(m)}.`;
  if (cover === "broken") return `${is}, ${where(m)}, in and out of the cloud.`;
  return `${is}, ${where(m)}.${bright && at.shows ? ` ${at.shows(m)}` : ""}`;
}
