/**
 * A return says the light when the light has turned, and one degree of sun is not a change.
 *
 * Walking a test house, a visitor was on the lookout's north catwalk in the morning by daylight and came back in the evening after
 * dark. It said "As you left it 11 h ago, mostly" and nothing more, "though the stair head a step before had all three"
 * (the night, the wind, the lamps). The door keeps the light in what it compares a place with, so the place counted as
 * changed; but a return never printed the light, so the change was counted and never said. The same fault from the day
 * side: by day the light's sentence carries the sun's height in degrees, so twenty minutes later a place read "mostly"
 * for a degree or two of sun, with nothing under it.
 *
 * These walk the real door over the base house with the door's clock moved by the test.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";

const MORNING = Date.UTC(2026, 10, 29, 9, 0, 0); // nine in the morning at the house, the sun climbing
const NOON = Date.UTC(2026, 10, 29, 12, 0, 0);
const NIGHT = Date.UTC(2026, 10, 30, 0, 0, 0); // midnight at the house, twelve hours after NOON
const MIN = 60_000, HOUR = 60 * MIN;

afterEach(closeHouses);

const twoLooks = async (home: string, first: number, second: number) => {
  let clock = first;
  const { door } = doorHouse({ home, at: first, doorNow: () => clock });
  const a = await door.look();
  expect(a.ok).toBe(true);
  clock = second;
  const b = await door.look();
  return { first: a.text, second: b.text };
};

test("back after dark to a place left by day: the return says it is night", async () => {
  const { first, second } = await twoLooks("scaffold/doors", NOON, NIGHT);
  expect(first).toMatch(/Day outside/);
  expect(second.split("\n")[0]).toBe("Just inside the saloon doors. As you left it 12 h ago, mostly. Night outside, and the house's lamps are lit (the house's clock).");
});

test("back by day to a place left at night: the return says it is day", async () => {
  const { first, second } = await twoLooks("scaffold/doors", NIGHT, NIGHT + 12 * HOUR);
  expect(first).toMatch(/Night outside/);
  expect(second.split("\n")[0]).toMatch(/^Just inside the saloon doors\. As you left it 12 h ago, mostly\. Day outside, the sun \d+° up over the yard \(the house's clock\)\.$/);
});

test("back twenty minutes later by day: a degree or two of sun is not a change, and the light is not said again", async () => {
  const { first, second } = await twoLooks("lookout/catwalk", MORNING, MORNING + 20 * MIN);
  expect(first).toMatch(/Day outside, the sun \d+° up/);
  expect(second.split("\n")[0]).toBe("On the catwalk, north side. As you left it 20 min ago.");
  expect(second).not.toMatch(/outside/);
});

test("back in the same night: as you left it, and the night is not said again", async () => {
  const { first, second } = await twoLooks("lookout/catwalk", NIGHT, NIGHT + 5 * MIN);
  expect(first).toMatch(/Night outside/);
  expect(second.split("\n")[0]).toBe("On the catwalk, north side. As you left it 5 min ago.");
  expect(second).not.toMatch(/Night outside/);
});

test("a look saved by the older door by day, then this door twenty minutes later: still as you left it", async () => {
  // Upgrade case: a morning look saved with the old door, reopened in the same visitor's file twenty minutes later with this
  // one, and got "mostly". The old door saved the light whole, degrees and all, so its description never equalled a new one.
  let clock = MORNING;
  const { door, open, stateFile } = doorHouse({ home: "lookout/catwalk", at: MORNING, doorNow: () => clock });
  const first = await door.look();
  const whole = /Day outside, the sun \d+° up over the yard \(the house's clock\)\./.exec(first.text)?.[0];
  expect(whole).toBeDefined();
  // Put the place's saved description back the way the older door wrote it: the light's whole sentence, every other field as it is.
  const kept = JSON.parse(readFileSync(stateFile, "utf8")) as { visited_sigs: Record<string, string> };
  const places = Object.keys(kept.visited_sigs);
  expect(places.length).toBe(1);
  const saved = JSON.parse(kept.visited_sigs[places[0]!]!) as { light: string };
  expect(saved.light).not.toMatch(/\d/);
  kept.visited_sigs[places[0]!] = JSON.stringify({ ...saved, light: whole });
  writeFileSync(stateFile, JSON.stringify(kept));
  clock = MORNING + 20 * MIN;
  const second = await open().look();
  expect(second.text.split("\n")[0]).toBe("On the catwalk, north side. As you left it 20 min ago.");
});

test("a look saved by the older door by day, then this door after dark: the return says it is night, once", async () => {
  let clock = NOON;
  const { door, open, stateFile } = doorHouse({ home: "scaffold/doors", at: NOON, doorNow: () => clock });
  const first = await door.look();
  const whole = /Day outside, the sun \d+° up over the yard \(the house's clock\)\./.exec(first.text)?.[0];
  const kept = JSON.parse(readFileSync(stateFile, "utf8")) as { visited_sigs: Record<string, string> };
  const place = Object.keys(kept.visited_sigs)[0]!;
  kept.visited_sigs[place] = JSON.stringify({ ...(JSON.parse(kept.visited_sigs[place]!) as object), light: whole });
  writeFileSync(stateFile, JSON.stringify(kept));
  clock = NIGHT;
  const newer = open();
  const second = await newer.look();
  expect(second.text.split("\n")[0]).toBe("Just inside the saloon doors. As you left it 12 h ago, mostly. Night outside, and the house's lamps are lit (the house's clock).");
  clock = NIGHT + 5 * MIN;
  const third = await newer.look();
  expect(third.text).not.toMatch(/Night outside/);
});
