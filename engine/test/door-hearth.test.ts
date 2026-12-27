/** The grate and the stone keep different time. Check the words the walker actually gets
 *  on a winter evening, including the walk's own prose and the return after a phase change. */
import { afterEach, expect, test } from "bun:test";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";
import kinds from "../src/world/kinds/index.ts";
import { LOG_MIN, EMBER_MIN } from "../src/world/kinds/fire.ts";

const START = Date.UTC(2026, 11, 22, 19); // 19:00 on December 22, in a house that has named no zone
afterEach(closeHouses);

async function evening() {
  const clock = { home: "living/circle", at: START, kinds };
  const { door, core } = doorHouse(clock);
  await door.look();
  expect((await door.act({ thing: "The fire", act: "lay" })).ok).toBe(true);
  return { door, at(minutes: number) { clock.at = START + minutes * 60_000; core.advanceTo(clock.at); } };
}

test("on the north side the stone starts cold even with a fire, and stays warm after it", async () => {
  const { door, at } = await evening();
  at(2);
  const first = await door.go({ way: "round the chimney, to the north doorway" });
  expect(first.ok).toBe(true);
  expect(first.text).toMatch(/cold against your palm/);
  expect(first.text).not.toContain("warmest wall");
  at(LOG_MIN + EMBER_MIN);
  const after = await door.look({ full: true });
  expect(after.text).toMatch(/warm|chill off/i);
  for (const look of [first, after]) {
    expect(look.text).not.toMatch(/coldest while|\[The fire\]|The fire: lay|log on the grate|struck match/i);
  }
});

test("on the rug a dark grate and a warm slab can be true together", async () => {
  const { door, at } = await evening();
  expect((await door.go({ way: "sit on the hearthrug, by the fire" })).ok).toBe(true);
  at(LOG_MIN + EMBER_MIN + 1);
  const after = await door.look();
  expect(after.text).toContain("The grate is dark");
  expect(after.text).toContain("palm on the slab");
  expect(after.text).not.toContain("The hearth is cold");
  const close = await door.look({ closer: "The fire" });
  expect(close.text).toContain("The grate is dark");
  expect(close.text).toContain("19:00");
});
