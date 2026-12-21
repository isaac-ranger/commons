/**
 * The rail: the places a caller could walk to, as the page lists them down its side (v3.5 slice 1).
 *
 * "The rail is the hall board, bounded by doors." A visitor is shown the open shared places and the land, with nobody's name on
 * them. Someone of the household is also shown the rooms that are somebody's own. Who is in a place is said only where this caller
 * stands (the world tells that as company). Elsewhere `here` is null, which means not told, never nobody: the world has no answer
 * yet for "who is in the open rooms" that it will give to anyone but the owner's overview, and unread marks are the talk's to count.
 * Both are named in `not_yet` so a page can say so, and neither is ever guessed.
 *
 *   GET /api/rail -> { ok, me: { name, household }, places: [{ room, label, arrive, outside, own, you, here }], not_yet: [...] }
 *
 * What it reads: the walks (which places exist, where each is entered), rooms.json (which talk each place has), the plan (what is
 * indoors), the house file (who is household; COMMONS_HOUSE as the engines read it), base/place-names.json (what each is called).
 * Whose room is whose comes from that same house file: a room is somebody's when its talk is addressed by one of its household's
 * names, which only a household whose talk is older does (its own rooms.json, interaction/rooms.ts). That is the household seam's
 * next stitch (docs/household-seam.md) and is marked below.
 */
import { baseHouse, baseHouseOf } from "./base-house.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { householdRoomsFile, loadRoomsMap } from "./rooms.ts";
import { isHouseholdOnlyWalk, listWalks, readWalk } from "./walks.ts";

const ROOT = join(import.meta.dir, "..");
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
/** Places you pass through, never somewhere you go to: on no rail. */
const PASSING = new Set(["halls", "stairs"]);
/** The nook under the stairs is found on foot and never listed, for anyone: v3's own page keeps it off its names and its
 *  click targets (home/web/built/life.js, app.js), and the rail keeps that. */
const UNLISTED = new Set(["nook"]);

export type RailPlace = { room: string; label: string; arrive: string | null; outside: boolean; own: boolean; you: boolean; here: string[] | null };

/** layout: the plan (default: the checkout's). household: say it outright when the caller already knows (the agent's door knows
 *  its own role and holds no house file); left out, it is read from the house file as the engines read it. */
export function railFor(o: { walks: string; layout?: string; me: string; at: string | null; company: string[] | null; household?: boolean; env?: Record<string, string | undefined> }) {
  const env = o.env ?? process.env;
  const talk: Record<string, string | null> = loadRoomsMap(baseHouseOf(o.walks).rooms, householdRoomsFile(env.COMMONS_HOUSE ?? null, env)).walks;
  const indoors = new Set<string>(json(o.layout ?? baseHouse().plan).rooms.map((r: { id: string }) => r.id));
  const namesFile = baseHouse().placeNames;
  const namesData = existsSync(namesFile) ? json(namesFile) : {};
  const names: Record<string, string> = namesData.names ?? {};
  const ownPlaces = new Set<string>(namesData.own ?? []);   // a household's own beyond the rooms that are somebody's (the keepers' list)
  const house = json(env.COMMONS_HOUSE || join(ROOT, "engine", "house.json")).household ?? {};
  const household = new Set<string>([...(house.siblings ?? []), ...(house.humans ?? [])]);
  // SEAM (slice 3): a room is somebody's own when its talk is addressed by a person's name, one of the same household's (not the
  // checkout's: a trial house's cast is its own). It becomes the household's `rooms: { <place>: { residents } }`.
  const persons = new Set<string>(house.siblings ?? []);
  const ofHouse = o.household ?? household.has(o.me);
  const walks = listWalks(o.walks, { env });
  const places: RailPlace[] = [];
  for (const room of walks) {
    const householdOnly = isHouseholdOnlyWalk(o.walks, room, { env });
    if (PASSING.has(room) || UNLISTED.has(room) || (!householdOnly && !Object.hasOwn(talk, room))) continue;       // a walk the house's map doesn't name is no place to offer
    const own = householdOnly || ownPlaces.has(room) || (talk[room] !== null && persons.has(talk[room]!));
    if (own && !ofHouse) continue;                            // a visitor is not shown the rooms that are somebody's
    const you = o.at === room;
    const walk = readWalk(o.walks, room, { env });
    // An authored indoor room on the agent walk may have no Godot floor plan, and an outdoor room (glade, river, trailhead, scaffold) may have one.
    places.push({ room, label: names[room] ?? room, arrive: walk?.start ?? null, outside: walk?.outside === true || (!indoors.has(room) && walk?.indoors !== true), own, you, here: you && o.company ? o.company : null });
  }
  // Where you are first is not the order: the house's own order is, indoors before the land, so the list holds still as you walk.
  places.sort((a, b) => Number(a.outside) - Number(b.outside) || a.label.replace(/^the /i, "").localeCompare(b.label.replace(/^the /i, "")));
  return { ok: true, me: { name: o.me, household: ofHouse }, places,
    not_yet: ["who is in the open places you are not standing in (here is null there: not told, never nobody)", "unread marks (the talk counts those)"] };
}
