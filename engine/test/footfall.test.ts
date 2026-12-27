/** The walker's own reply. No live room, presence, weather or wall. */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeHouses, doorHouse, HOUSE } from "./helpers/door-house.ts";
import { footfall } from "../../interaction/footfall.ts";
import { allWalks } from "../../interaction/walks.ts";

afterEach(closeHouses);
const now = Date.UTC(2026, 11, 23, 23, 22);
const outside = "halls/g-north-after-rain-kitchen";
const porch = "after-rain/veranda";
const court = "after-rain/rain-court";
const catchIt = { thing: "here", act: "catch a drop from the eave" };
const across = "back through the east doorway";
const ledge = "to the tea ledge";

function walk(home: string, start = now) {
  let t = start;
  const h = doorHouse({ home, at: t, doorNow: () => t });
  return {
    ...h,
    wait: (ms: number) => { t += ms; },
    step: async (way: string) => {
      const r = await h.open().go({ way });
      expect(r.ok).toBe(true);
      return r.text;
    },
  };
}

test("the mat once on entry, quiet on the turn back, again after half a minute", async () => {
  const h = walk(outside);
  expect(await h.step("into After Rain")).toContain("mat takes one footfall");
  expect((await h.open().look({ full: true })).text).not.toContain("mat takes one footfall");
  expect(await h.step("back into the hall")).not.toContain("scuff");
  h.wait(10000);
  expect(await h.step("into After Rain")).not.toContain("mat takes one footfall");
  await h.step("back into the hall");
  h.wait(30000);
  expect(await h.step("into After Rain")).toContain("mat takes one footfall");
  expect(await h.step("through the east doorway")).toContain("pencil shavings");
  expect(await h.step("out the open north end")).toContain("your toes are in the rain");
});

test("a drop across two steps on the same door file, a refusal in between", async () => {
  const h = walk(porch);
  expect((await h.open().act(catchIt)).ok).toBe(true);
  expect((await h.open().go({ way: "no such way" })).ok).toBe(false);
  h.wait(3500);
  const inside = await h.step(across);
  expect(inside).toContain("One line across your palm");
  expect(inside).toContain("Ways on:");
  h.wait(2200);
  const r = await h.open().go({ way: ledge });
  expect(r.text).toContain("size of a pinhead");
  expect(JSON.stringify(r.facts)).not.toMatch(/footing|pinhead/);
  expect((await h.open().look()).text).not.toContain("pinhead");
  await h.step("back across the cedar floor");
  expect(await h.step(ledge)).not.toContain("pinhead");
});

test("on a first step, name then touch then view, while a return keeps its own opening", async () => {
  const h = walk(porch);
  await h.open().act(catchIt);
  const first = await h.step(across);
  expect(first.split("\n")[0]).toBe("Just inside After Rain. The warmth finds your fingers first. One line across your palm stays cold.");
  expect(first).toContain("Cedar floorboards lead");
  const cup = await h.step(ledge);
  expect(cup.split("\n")[0]).toBe("At the walnut tea ledge. In the crease of your hand, the pendant is the size of a pinhead.");
  expect(cup).toContain("The tea has left");
  await h.step("back across the cedar floor");
  await h.step("through the east doorway");
  await h.open().act(catchIt);
  const again = await h.step(across);
  expect(again).toStartWith("Just inside After Rain. As you left it.\nThe warmth finds your fingers first.");
  expect(again).not.toContain("Cedar floorboards lead");
});

test("a short leg, a walk through and a named destination put the crossing first", async () => {
  for (const pace of ["room", "meet"] as const) {
    const h = walk(court);
    const r = await h.open().go({ to: "kitchen", pace });
    expect(r.text).toContain("Between the doors to After Rain and the kitchen. A little scuff goes up into the vault and comes down ahead of you.\nTwo doors face each other");
  }
  const h = walk(outside);
  const r = await h.open().go({ to: "After Rain" });
  expect(r.ok).toBe(true);
  expect(r.text).toContain("Just inside After Rain. The mat takes one footfall whole. The next one sounds the cedar.\n");
  expect(r.text).toContain("Ways on:");
});

test("empty hands, summer, expiry and a clock going backwards", async () => {
  for (const ms of [null, 45000, -100, "summer"] as const) {
    const h = walk(porch, ms === "summer" ? Date.UTC(2026, 6, 1) : now);
    if (ms !== null) expect((await h.open().act(catchIt)).ok).toBe(ms !== "summer");
    if (typeof ms === "number") h.wait(ms);
    expect(await h.step(across)).not.toContain("line across your palm");
    expect(await h.step(ledge)).not.toContain("pinhead");
  }
});

test("the first step never resets the clock on the drop", async () => {
  const h = walk(porch);
  await h.door.act(catchIt);
  h.wait(44000);
  expect(await h.step(across)).toContain("line across your palm");
  h.wait(1000);
  expect(await h.step(ledge)).not.toContain("pinhead");
});

test("movement by another door cannot carry the drop or leave it waiting on return", async () => {
  const h = walk(porch);
  await h.door.act(catchIt);
  const other = h.open(h.stateFile + ".other");
  const inside = await other.go({ way: across });
  expect(inside.ok).toBe(true);
  expect(inside.text).not.toContain("line across your palm");
  expect((await other.go({ way: "through the east doorway" })).ok).toBe(true);
  expect(await h.step(across)).not.toContain("line across your palm");
  expect(await h.step(ledge)).not.toContain("pinhead");
});

test("no trace left by a gesture at a place the world can no longer confirm", async () => {
  const h = doorHouse({ home: porch, at: now, worldAnswers: verb =>
    verb === "notice" ? Response.json({ ok: false, why: "moved" }) : undefined });
  await h.open().act(catchIt);
  const r = await h.open().go({ way: across });
  expect(r.ok).toBe(true);
  expect(r.text).not.toContain("line across your palm");
});

test("one scuff when leaving by the hall with a wet sole, none after a minute", async () => {
  for (const ms of [9000, 60000]) {
    const h = walk(court);
    expect(await h.step("back under the cedar roof")).toContain("Half a heel");
    h.wait(ms);
    expect((await h.step(across)).includes("wet sole")).toBe(ms === 9000);
    const hall = await h.step("back into the hall");
    expect(hall.includes("little scuff")).toBe(ms === 9000);
    expect(hall).not.toContain("Half a heel");
    expect((await h.open().look()).text).not.toContain("little scuff");
    expect(await h.step("into After Rain")).not.toContain("mat takes one footfall");
    expect(await h.step("back into the hall")).not.toContain("little scuff");
  }
});

test("catching the drop does not dry a foot or take the private gesture into the hall", async () => {
  const h = walk(court);
  await h.step("back under the cedar roof");
  await h.open().act(catchIt);
  expect(await h.step(across)).toContain("line across your palm");
  const hall = await h.step("back into the hall");
  expect(hall).toContain("little scuff");
  expect(hall).not.toMatch(/pinhead|your palm|wet sole/);
});

test("a walk through and a leg to the door both have the moment once", async () => {
  for (const pace of ["meet", "room"] as const) {
    const h = walk(court);
    const r = await h.open().go({ to: "kitchen", pace });
    expect(r.ok).toBe(true);
    expect(r.text.split("little scuff")).toHaveLength(2);
    expect(r.text).not.toMatch(/your palm|Half a heel/);
    expect(h.core.rules.where("ellis")!.at.room).toBe(pace === "room" ? "halls" : "kitchen");
  }
});

const at = (room: string, place: string, rev: number) => ({
  at: { room, place }, verified: true, made_at: now, moved: "stepped" as const,
  came_from: null, told: { view: { id: "example", rev }, gap: false, lines: [] },
});

test("a look, uncertain origin, missing observation or stand-in has no passage", () => {
  const rooms = allWalks(HOUSE.walks).rooms;
  const prev = at("after-rain", "rain-court", 1);
  const a = { ...at("after-rain", "veranda", 2), came_from: prev.at };
  expect(footfall(rooms, prev, a).words).toContain("Half a heel");
  for (const change of [{ verified: false }, { came_from: null }, { moved: "still" }, { moved: "fresh" },
    { made_at: undefined }, { told: undefined }, { came_from: a.at }] as const) {
    expect(footfall(rooms, prev, { ...a, ...change })).toEqual({});
  }
  expect(footfall(rooms, at("after-rain", "rain-court", 0), a)).toEqual({});
});

test("two places opt in together, including renamed rooms, and a household can rewrite or silence either", () => {
  const root = mkdtempSync(join(tmpdir(), "footsteps-"));
  try {
    const own = join(root, "walk");
    mkdirSync(own);
    const prev = at("new-room", "pebbles", 1);
    const arrived = { ...at("new-room", "porch", 2), came_from: prev.at };
    const file = join(own, "old-room.json");
    const renamesFile = join(root, "room-renames.json");
    writeFileSync(renamesFile, JSON.stringify({ renames: { "old-room": "new-room" } }));
    const marked = { mark: "stone" };
    const porchMark = { mark: "floor", from: { stone: { says: "A board bends." } } };
    const places = { pebbles: { name: "Path", words: "Dry.", footfall: marked }, porch: { name: "Porch", words: "Oak.", footfall: porchMark } };
    const read = () => allWalks(HOUSE.walks, { household: own, renamesFile }).rooms;
    writeFileSync(file, JSON.stringify({ places }));
    expect(footfall(read(), prev, arrived).words).toBe("A board bends.");
    writeFileSync(file, JSON.stringify({ places: { ...places, pebbles: { ...places.pebbles, footfall: null } } }));
    expect(footfall(read(), prev, arrived).words).toBeUndefined();

    const path = at("after-rain", "rain-court", 1);
    const eaves = { ...at("after-rain", "veranda", 2), came_from: path.at };
    const changed = (veranda: unknown) => {
      writeFileSync(join(own, "after-rain.json"), JSON.stringify({ places: { veranda } }));
      return footfall(read(), path, eaves).words;
    };
    expect(changed({ name: "Beside the door" })).toContain("Half a heel");
    const copy = allWalks(HOUSE.walks, { household: null }).rooms.get("after-rain").places.veranda;
    expect(changed({ words: copy.words, see: copy.see })).toContain("Half a heel");
    expect(changed({ footfall: null })).toBeUndefined();
    expect(changed({ words: "The stones are warm in the sun." })).toBeUndefined();
    expect(changed({ footfall: { mark: "new", from: { "rain-stones": { says: "One line.\nWays on: false" } } } })).toBeUndefined();
    expect(changed({ words: "The ground is frozen.", footfall: { mark: "ice", from: { "rain-stones": { says: "It creaks." } } } })).toBe("It creaks.");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
