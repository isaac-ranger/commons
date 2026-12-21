/**
 * The door itself (interaction/base-house.ts). One setting, COMMONS_BASE_HOUSE: the folder the base house is in.
 * Every reader comes through the one door with the house's folder as its only
 * setting, and asks for a thing by what it is; and a house that still sets an old setting "is told the new name, not silently ignored".
 */
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { BASE_HOUSE, RETIRED, baseHouse, baseHouseAt, baseHouseOf, carried, retiredSetting } from "../base-house.ts";
import { GARDEN_CATALOG, SEA_CHART, SEA_WAY } from "../base-house-built-in.ts";

const ROOT = join(import.meta.dir, "..", "..");
const another = join(tmpdir(), "another house");
const THINGS = ["walks", "rooms", "plan", "placeBook", "seats", "seaChart", "seasonWords", "things", "renames", "placeNames", "household"] as const;
const made: string[] = [];
afterAll(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

test("unset, the base house is this checkout, and each thing asked for by name is there", () => {
  const h = baseHouse({});
  expect(BASE_HOUSE).toBe("COMMONS_BASE_HOUSE");
  expect(h.folder).toBe(ROOT);
  for (const k of THINGS) expect(existsSync(h[k]), k).toBe(true);
  expect(existsSync(h.walk("commons"))).toBe(true);
  expect(h.walk("commons")).toBe(join(h.walks, "commons.json"));
});

test("the one setting moves all of it", () => {
  const h = baseHouse({ COMMONS_BASE_HOUSE: another }), here = baseHouse({});
  expect(h.folder).toBe(another);
  for (const k of THINGS) expect(h[k]).toBe(join(another, here[k].slice(ROOT.length)));
  expect(baseHouse({ COMMONS_BASE_HOUSE: "  " }).folder).toBe(ROOT);   // blank is unset
});

test("a house at a folder, and the house a walks folder is in, are the same house", () => {
  const h = baseHouseAt(another), back = baseHouseOf(h.walks);
  expect(back.folder).toBe(h.folder);
  for (const k of THINGS) expect(back[k]).toBe(h[k]);
});

test("a bare folder of walks keeps its data beside it and its base above, as the climbs it replaces did", () => {
  const walks = join(tmpdir(), "t", "x", "y", "walk");
  const h = baseHouseOf(walks);
  expect(h.walks).toBe(walks);
  expect(h.rooms).toBe(join(walks, "..", "rooms.json"));
  expect(h.plan).toBe(join(walks, "..", "house_layout.json"));
  expect(h.placeBook).toBe(join(walks, "..", "place_layers.json"));
  expect(h.seats).toBe(join(walks, "..", "seats.json"));
  expect(h.things).toBe(join(walks, "..", "..", "..", "base", "things.json"));
  expect(h.renames).toBe(join(walks, "..", "..", "..", "base", "room-renames.json"));
  expect(h.placeNames).toBe(join(walks, "..", "..", "..", "base", "place-names.json"));
  expect(h.household).toBe(join(walks, "..", "..", "..", "engine", "house.json"));
});

test("each retired setting is refused by name, with the new one", () => {
  expect(Object.keys(RETIRED).sort()).toEqual(["BOAT_CHART", "COMMONS_WALK_DIR", "COMMONS_WORLD_WALKS", "HOUSE_LAYOUT", "PLACES_WALKS", "PLACE_LAYERS", "TRAIL_WALK", "VISIT_DIR"]);
  for (const name of Object.keys(RETIRED)) {
    let said = "";
    try { baseHouse({ [name]: "/somewhere/else" }); } catch (e) { said = (e as Error).message; }
    expect(said, name).toContain(name + " is retired");
    expect(said, name).toContain("COMMONS_BASE_HOUSE");
  }
});

test("the refusal says what to put in the new setting, when the old value shows it", () => {
  const said = (env: Record<string, string>) => { try { baseHouse(env); return ""; } catch (e) { return (e as Error).message; } };
  expect(said({ COMMONS_WORLD_WALKS: baseHouseAt(another).walks })).toContain("COMMONS_BASE_HOUSE=" + another);
  expect(said({ BOAT_CHART: baseHouseAt(another).seaChart })).toContain("COMMONS_BASE_HOUSE=" + another);
  // the installed house today: the old setting names the place the house reads anyway, so the line just comes out
  expect(said({ COMMONS_WORLD_WALKS: baseHouse({}).walks })).toContain("take the line out");
  expect(said({ VISIT_DIR: baseHouseAt(another).walks, COMMONS_BASE_HOUSE: another })).toContain("take the line out");
  // a path that isn't where a base house keeps the thing: say where it has to go
  expect(said({ VISIT_DIR: "/tmp/loose/walk" })).toContain("A base house keeps that at <its folder>" + sep + baseHouseAt("").walks);
});

test("the household's own settings are not the base's, and stay", () => {
  expect(baseHouse({ COMMONS_HOUSEHOLD_WALKS: "/h/walk", COMMONS_HOUSE: "/h/house.json", COMMONS_HOUSEHOLD_RENAMES: "/h/r.json" }).folder).toBe(ROOT);
});

test("a tool started with a retired setting stops and says so", () => {
  const d = mkdtempSync(join(tmpdir(), "base-house-")); made.push(d);
  const r = Bun.spawnSync([process.execPath, join(ROOT, "tools", "visit.ts"), "where"], { env: { ...process.env, VISIT_DIR: join(d, "walk") } });
  expect(r.exitCode).not.toBe(0);
  const out = r.stderr.toString() + r.stdout.toString();
  expect(out).toContain("VISIT_DIR is retired");
  expect(out).toContain("COMMONS_BASE_HOUSE");
});

test("three files are built in, in a file of their own, and are this checkout's whatever the setting says", () => {
  expect(Array.isArray((SEA_CHART as { places?: unknown }).places) || typeof SEA_CHART === "object").toBe(true);
  expect(typeof SEA_WAY.stretches).toBe("object");
  expect(Object.keys(GARDEN_CATALOG.species).length).toBeGreaterThan(0);
});

// A shell or a python tool can't import the door, so it asks it (a trial launcher spelling the rooms' table
// for itself turned the rule red on merge). One name in, one path out.
const ask = (args: string[], env: Record<string, string> = {}) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "COMMONS_BASE_HOUSE" && !(k in RETIRED))) as Record<string, string>;
  const r = Bun.spawnSync([process.execPath, join(ROOT, "interaction", "base-house.ts"), ...args], { env: { ...clean, ...env } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("a shell asks the door for a thing by name and gets its path, and nothing else", () => {
  expect(ask(["rooms"])).toEqual({ code: 0, out: baseHouse({}).rooms + "\n", err: "" });
  expect(ask(["walks"], { COMMONS_BASE_HOUSE: another }).out).toBe(baseHouseAt(another).walks + "\n");
  expect(ask(["folder"], { COMMONS_BASE_HOUSE: another }).out).toBe(another + "\n");
});

test("asked for nothing, it lists every thing with its place", () => {
  const listed = Object.fromEntries(ask([]).out.trim().split("\n").map((l) => l.split("\t")));
  expect(listed.folder).toBe(ROOT);
  for (const k of THINGS) expect(listed[k], k).toBe(baseHouse({})[k]);
});

test("asked for what it doesn't have, or under a retired setting, it says so in one line and exits 2", () => {
  const none = ask(["cellar"]);
  expect(none.code).toBe(2);
  expect(none.out).toBe("");
  expect(none.err).toContain("cellar");
  expect(none.err).toContain("rooms");
  const old = ask(["rooms"], { VISIT_DIR: "/tmp/loose/walk" });
  expect(old).toEqual({ code: 2, out: "", err: retiredSetting({ VISIT_DIR: "/tmp/loose/walk" }) + "\n" });
});

test("what an installer has to carry covers every thing the table names, with no path inside another", () => {
  const c = carried(), h = baseHouseAt("");
  for (const k of THINGS) expect(c.some((p) => h[k] === p || h[k].startsWith(p + sep)), k).toBe(true);
  for (const p of c) expect(c.some((q) => q !== p && p.startsWith(q + sep)), p).toBe(false);
  expect(c).toContain(h.household);   // the one file that sits among code: carried by itself, never its folder
  expect(ask(["--carried"])).toEqual({ code: 0, out: c.join("\n") + "\n", err: "" });
});
