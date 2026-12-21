/**
 * Where the base house's files are: the one door (docs/house-as-data.md says what the files are).
 *
 * The house is data, and until this file every reader found that data for itself: sixty files spelled out godot/data, and twenty
 * places climbed out of a walks folder (walks/../../../base/things.json) to find the things, the plan and the rooms' table, so the
 * walks' position in a checkout was holding the layout up. Now a reader asks here for a thing by what it is,
 * and LAYOUT below is the only place that says which folder anything is in. Moving the data out of godot/ is an edit to LAYOUT
 * and to nothing else. test/base-house-door.test.ts holds the rest of the code to that, and lists what is still let through.
 *
 *   baseHouse()            the house this program runs
 *   baseHouseAt(folder)    a house in a folder: a test's made-up one, another checkout
 *   baseHouseOf(walks)     the house a walks folder is in, for a reader that was handed the walks and needs the rest
 *
 * Who reads a thing is found by its name here: search for `.placeBook`, `.plan`, `.rooms`, `.things`. A reader no longer has to
 * spell the file's name or a setting's, so a search for either can miss one that runs (looking for the place book's
 * setting and for importers of place-layers.ts missed room-distances.ts, which reads the book for every arrival).
 *
 * A shell or a python tool asks by running this file: `bun interaction/base-house.ts rooms` prints where the rooms' table is and
 * nothing else; with no name, every thing and its place, a line each; `--carried`, what an installer has to carry.
 *
 * One setting, COMMONS_BASE_HOUSE: the folder the base house is in. Unset, it is this checkout. The world's kinds are bundled into
 * a folder of their own before they load, where "this checkout" can't be found from the file, so the world sets it for them when
 * it opens (engine/src/world/daemon-world.ts). A household's own files are another door, laid over this one (household-files.ts).
 *
 * The eight settings that each moved one piece are refused, not ignored (RETIRED): a house that still set one would run on files
 * it didn't choose and never hear of it.
 *
 * This file imports no data, on purpose: the keeper's app has interaction/ and the walks and nothing else, and has to be able to
 * import it (test/keeper-app.test.ts). The three files that are built into the code (the sea's chart and way, the garden's catalog)
 * are in base-house-built-in.ts, which only the sea and the garden import.
 */
import { dirname, join, relative, resolve, sep } from "node:path";

export const BASE_HOUSE = "COMMONS_BASE_HOUSE";

/** What a base house holds, by what it is, and where each lies in its folder today. The only place that says. */
const LAYOUT = {
  /** the rooms' walks, <room>.json each: where you can stand, the ways between, the keepers' words */
  walks: "godot/data/walk",
  /** the world's one ground: its land, its waters and what covers it (tools/ground/make_world.py), which a step onto water is refused by */
  ground: "base/ground/world.json",
  /** the rooms' table: which walk is which room of the talk */
  rooms: "godot/data/rooms.json",
  /** the plan: rooms, halls, doors and floors, in metres */
  plan: "godot/data/house_layout.json",
  /** the place book: what each place is physically, measured from the built house */
  placeBook: "godot/data/place_layers.json",
  /** where you can sit */
  seats: "godot/data/seats.json",
  /** placed things as v3 wrote them, which tools/base-things.ts carries into the things */
  props: "godot/data/props.json",
  rugs: "godot/data/rugs.json",
  paintings: "godot/data/paintings.json",
  /** the sea's chart, for the tools that read it at run time */
  seaChart: "godot/data/sea/chart.json",
  /** each season's words for a place */
  seasonWords: "godot/data/season-words.json",
  /** the steps of the year in which the mountain is dusted */
  mountainDusting: "godot/data/mountain_dusting.json",
  /** the fixture our sun is held to (Godot's sun is held to the same one) */
  sunFixture: "godot/data/sun-fixture.json",
  /** everything placed in the house, one record each */
  things: "base/things.json",
  /** the books that come with the house, one file each (interaction/library.ts) */
  library: "base/library",
  /** rooms that have been renamed, and what they were */
  renames: "base/room-renames.json",
  /** what the rooms and places are called */
  placeNames: "base/place-names.json",
  /** the household file a checkout carries beside its base: ours, until house.json moves out of engine/ */
  household: "engine/house.json",
} as const;
type Thing = keyof typeof LAYOUT;

export type BaseHouse = { readonly [K in Thing]: string } & {
  /** The folder it is all in. */
  readonly folder: string;
  /** One room's walk. */
  walk(room: string): string;
};

function house(place: (inside: string) => string): BaseHouse {
  const things = Object.fromEntries((Object.keys(LAYOUT) as Thing[]).map((k) => [k, place(LAYOUT[k])])) as { [K in Thing]: string };
  return { ...things, folder: place("."), walk: (room) => join(things.walks, room + ".json") };
}

/** This checkout, as this file finds it. In a bundle that is the bundle's folder, which is why the world sets the setting. */
const SHIPPED = join(import.meta.dir, "..");

/** A base house in a folder. */
export function baseHouseAt(folder: string): BaseHouse {
  return house((inside) => join(folder, inside));
}

/** The base house a path is in, given what the path is (the walks, unless said): for a reader that was handed one thing and needs
 *  another. The other is found by where the two lie from each other, so a bare folder of walks still has its plan beside it and
 *  its things three folders up, as the climbs this replaces had it. */
export function baseHouseOf(path: string, what: Thing = "walks"): BaseHouse {
  return house((inside) => join(path, relative(LAYOUT[what], inside)));
}

/** The base house this program runs: COMMONS_BASE_HOUSE's folder, or this checkout. Throws on a retired setting, saying the new one. */
export function baseHouse(env: Record<string, string | undefined> = process.env): BaseHouse {
  const told = retiredSetting(env);
  if (told) throw new Error(told);
  return baseHouseAt(env[BASE_HOUSE]?.trim() || SHIPPED);
}

/** What an installer has to carry so that every thing in the table is there, as paths inside the house's folder: the folder each
 *  thing is in, and the household file by itself, since it sits among code. No path inside another. An installer's own list is
 *  held to this by a test (engine/test/engine-app.test.ts); the installers don't run this file, which would be the repository's
 *  code run as root on the way to an install. */
export function carried(): string[] {
  const h = baseHouseAt("");
  const paths = (Object.keys(LAYOUT) as Thing[]).map((k) => (k === "walks" || k === "household" ? h[k] : dirname(h[k])));
  return [...new Set<string>(paths)].filter((p, _, all) => !all.some((q) => q !== p && p.startsWith(q + sep))).sort();
}

/** The settings that used to move one piece of the house each, and the piece. */
export const RETIRED: Record<string, (h: BaseHouse) => string> = {
  COMMONS_WORLD_WALKS: (h) => h.walks, COMMONS_WALK_DIR: (h) => h.walks, VISIT_DIR: (h) => h.walks, PLACES_WALKS: (h) => h.walks,
  TRAIL_WALK: (h) => h.walk("ridge"), BOAT_CHART: (h) => h.seaChart, PLACE_LAYERS: (h) => h.placeBook, HOUSE_LAYOUT: (h) => h.plan,
};

/** What to tell a house that still sets one: the new setting, and what to put in it where the old value shows that. Or null. */
export function retiredSetting(env: Record<string, string | undefined> = process.env): string | null {
  for (const [name, piece] of Object.entries(RETIRED)) {
    const was = env[name]?.trim();
    if (!was) continue;
    const inside = piece(baseHouseAt("")), full = resolve(was);
    const folder = full.endsWith(sep + inside) ? full.slice(0, -(inside.length + 1)) || sep : null;
    const next = folder === null ? "A base house keeps that at <its folder>" + sep + inside + ": put it there, and set " + BASE_HOUSE + " to the folder."
      : folder === resolve(env[BASE_HOUSE]?.trim() || SHIPPED) ? "It named what this house reads anyway (" + was + "), so take the line out."
      : "Set " + BASE_HOUSE + "=" + folder + " instead.";
    return name + " is retired: the base house has one setting now, " + BASE_HOUSE + ", the folder it is in. " + next;
  }
  return null;
}

if (import.meta.main) {
  const told = retiredSetting(), name = process.argv[2];
  if (told) { console.error(told); process.exit(2); }
  if (name === "--carried") { for (const p of carried()) console.log(p); process.exit(0); }
  const here = baseHouse() as unknown as Record<string, string>, names = ["folder", ...Object.keys(LAYOUT)];
  if (name === undefined) for (const k of names) console.log(k + "\t" + here[k]);
  else if (names.includes(name)) console.log(here[name]);
  else { console.error('base-house: it has nothing called "' + name + '". It has: ' + names.join(", ")); process.exit(2); }
}
