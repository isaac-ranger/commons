/**
 * A refusal says what is at your feet. On a cold visit by an agent seat, the
 * visitor walked the house cold by come-in. Just inside the Lookout's cab door he read "out the door to the catwalk on the hill"
 * among the ways on, walked over to the shelf, then asked for it. From the shelf that is not a way, and it is not a place, so `go`
 * said "There's no place called ..." and listed every far place in the house, and none of the three ways on from where he stood.
 * It was the only step in his whole walk that refused him.
 *
 * So the refusal names the ways on from here first, in the door's own words for them, then the places. It walks the real door
 * over the house's own base (a made-up walker, ellis), and it does not say which ways a stop has: it reads them from the refusal's
 * facts and holds the sentence to them.
 */
import { afterEach, expect, test } from "bun:test";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";

const NOON = Date.UTC(2026, 10, 29, 20, 0, 0);

afterEach(closeHouses);

test("asked for words that are neither a place nor a way from here, the door says so and names the ways on from here, then the places", async () => {
  const { door } = doorHouse({ home: "commons/middle", at: NOON });
  await door.look();
  const refused = await door.go({ to: "out the door to the catwalk on the hill" });
  expect(refused.ok).toBe(false);
  const facts = refused.facts as { asked?: string; ways?: string[]; places?: { room: string; label: string }[] };
  expect(facts.asked).toBe("out the door to the catwalk on the hill");
  expect(Array.isArray(facts.ways)).toBe(true);
  expect(facts.ways!.length).toBeGreaterThan(0); // the middle of the Commons has ways on; a stop with none would say no ways line
  expect(refused.text).toContain("no way on by that name from where you stand");
  expect(refused.text).toContain("Ways on from here: ");
  for (const way of facts.ways!) expect(refused.text).toContain(way);
  expect(refused.text.indexOf("Ways on from here: ")).toBeLessThan(refused.text.indexOf("Places you can walk to: "));
  expect(facts.places!.length).toBeGreaterThan(0);
});

test("a way the door has just named is still taken by its own words, whole", async () => {
  const { door } = doorHouse({ home: "commons/middle", at: NOON });
  await door.look();
  const refused = await door.go({ to: "nowhere at all" });
  const first = (refused.facts as { ways: string[] }).ways[0]!;
  const taken = await door.go({ to: first });
  expect(taken.ok).toBe(true);
});

test("a way with a comma in it is taken by the words before the comma, and a word that only starts one isn't", async () => {
  const { door } = doorHouse({ home: "lookout/stool", at: NOON });
  await door.look();
  expect((await door.go({ to: "sit on the stool" })).ok).toBe(true); // its one way off is "get up, back beside the stool"
  expect((await door.go({ to: "get" })).ok).toBe(false);
  expect((await door.go({ to: "get up" })).ok).toBe(true);
});
