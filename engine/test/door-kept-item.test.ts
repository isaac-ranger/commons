/**
 * Taking or changing a kept thing by what it is called, through the door.
 *
 * The ruling keeps a kept thing's id behind the words: "never an id to type". So the door's act takes
 * `item`, the thing as the visitor's closer look named it. A change to the house is bound to what that visitor was shown.
 * A walk of the first cut found a wrong-object take: Ellis saw two thimbles, another door of his took the older and left
 * a third, and "the newer of the two" then took the thimble he had never seen. A thing named "2" picked the second choice. A
 * numbered choice worked from a door that had shown nothing. A shut tin's labels, copied back, were refused.
 *
 * These walk the real door over the base house. The second door is the same walker with a memory of its own.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { keepingPlacesFrom, keptKind } from "../src/world/kinds/kept.ts";
import { closeHouses, doorHouse, HOUSE } from "./helpers/door-house.ts";

const NOON = Date.UTC(2026, 10, 29, 20, 0, 0);
const SHELF = "the open cup shelves", KIT = "the kit";
afterEach(closeHouses);

type Item = { index: number; key: string; form: string; label: string };
type Door = ReturnType<typeof doorHouse>["door"];
const items = async (door: Door, place: string): Promise<Item[]> => {
  const look = await door.look({ closer: place });
  expect(look.ok).toBe(true);
  return ((look.facts as { items?: Item[] }).items ?? []).filter((i) => /^\d+$/.test(i.key)); // the keeper's own example aside
};
const leave = async (door: Door, place: string, form: string, words = "") => {
  const left = await door.act({ thing: place, act: "leave", input: { form, ...(words ? { words } : {}) } });
  expect(left.ok).toBe(true);
};
const house = (home: string) => {
  // The base house's own keeping places, as a real world has them; the test world has none unless given.
  const o = { home, at: NOON, kinds: [keptKind(keepingPlacesFrom(HOUSE.things, HOUSE.walks, null))] };
  const h = doorHouse(o);
  /** A minute passes in the world, so two alike things are an older and a newer one, as they are in a house. */
  const minute = () => { o.at += 60_000; };
  return { minute, first: h.door, second: h.open(join(h.stateFile, "..", "second-door.json")), fresh: () => h.open(join(h.stateFile, "..", `fresh-${Math.random().toString(36).slice(2)}.json`)) };
};

test("two alike, another door takes one and leaves a third: the label you were shown takes nothing, and both that remain stay", async () => {
  const { first, second, minute } = house("kitchen/north-door");
  await leave(first, SHELF, "a brass thimble", "one");
  minute();
  await leave(first, SHELF, "a brass thimble", "two");
  minute();
  const shown = await items(first, SHELF);
  expect(shown.map((i) => i.label)).toEqual(["a brass thimble (the older of the two)", "a brass thimble (the newer of the two)"]);
  const [older, newer] = shown as [Item, Item];
  // The second door looks for itself, takes the older by the label it was shown, and leaves a third.
  const seenBySecond = await items(second, SHELF);
  expect((await second.act({ thing: SHELF, act: "take", input: { item: seenBySecond.find((i) => i.key === older.key)!.label } })).ok).toBe(true);
  minute();
  await leave(second, SHELF, "a brass thimble", "three");
  // The first door still holds the list it was shown. Its label for the newer one no longer means what it meant.
  const taken = await first.act({ thing: SHELF, act: "take", input: { item: newer.label } });
  expect(taken.ok).toBe(false);
  expect(taken.text).toContain("has changed since you looked");
  const now = await items(second, SHELF);
  expect(now.map((i) => i.key).sort()).toEqual([newer.key, String(Number(newer.key) + 1)].sort());
  // After a fresh look the same walker can take the one they mean.
  const again = await items(first, SHELF);
  expect((await first.act({ thing: SHELF, act: "take", input: { item: again.find((i) => i.key === newer.key)!.label } })).ok).toBe(true);
  expect((await items(second, SHELF)).map((i) => i.key)).toEqual([String(Number(newer.key) + 1)]);
});

test("a thing whose name is only a digit is taken by that name; the number alone is the look's choice", async () => {
  const { first, second } = house("kitchen/north-door");
  await leave(first, SHELF, "a paper kite");
  await leave(first, SHELF, "2");
  const shown = await items(first, SHELF);
  const kite = shown.find((i) => i.form === "a paper kite")!, two = shown.find((i) => i.form === "2")!;
  expect(kite.index).toBe(2); // the keeper's example is the first choice, so the kite is choice 2 and the thing named "2" is choice 3
  expect((await first.act({ thing: SHELF, act: "take", input: { item: "2" } })).ok).toBe(true);
  expect((await items(second, SHELF)).map((i) => i.key)).toEqual([kite.key]);
  expect(two.key).not.toBe(kite.key);
  // And the number, as a number, is the choice the look showed.
  await items(first, SHELF);
  expect((await first.act({ thing: SHELF, act: "take", input: { item: 2 } })).ok).toBe(true);
  expect(await items(second, SHELF)).toEqual([]);
});

// On a shelf: the keeper's mug, then a paper kite, then a thing literally named "#2". Copying the third thing's
// displayed name into take removed the kite. The same happened with things named "choice 2" and "item 2".
for (const name of ["#2", "choice 2", "item 2"]) {
  test(`a thing named like a shortcut (${name}) is taken by that name; the shortcut means a numbered choice only when no name claims it`, async () => {
    const { first, second } = house("kitchen/north-door");
    await leave(first, SHELF, "a paper kite");
    await leave(first, SHELF, name);
    const shown = await items(first, SHELF);
    const kite = shown.find((i) => i.form === "a paper kite")!, named = shown.find((i) => i.form === name)!;
    expect([kite.index, named.index]).toEqual([2, 3]);
    expect((await first.act({ thing: SHELF, act: "take", input: { item: named.label } })).ok).toBe(true);
    expect((await items(second, SHELF)).map((i) => i.key)).toEqual([kite.key]);
    // With no thing of that name left, the same words are the look's second choice again.
    await items(first, SHELF);
    expect((await first.act({ thing: SHELF, act: "take", input: { item: name } })).ok).toBe(true);
    expect(await items(second, SHELF)).toEqual([]);
  });
}

// Ellis looked once, took "#2", and repeated exactly that take with no look between. The first call took "#2" and
// the second took the kite. Plain words did it too: "a teacup" twice took "a teacup with a chip" the second time. The door had
// been striking the taken thing from the list the look saved, so the same words found something else in what was left.
for (const [name, other] of [["#2", "a paper kite"], ["a teacup", "a teacup with a chip"]] as const) {
  test(`the same take said twice with no look between (${name}): the second takes nothing, and what stood beside it stays`, async () => {
    const { first, second } = house("kitchen/north-door");
    await leave(first, SHELF, other);
    await leave(first, SHELF, name);
    const shown = await items(first, SHELF);
    const beside = shown.find((i) => i.form === other)!, named = shown.find((i) => i.form === name)!;
    expect((await first.act({ thing: SHELF, act: "take", input: { item: name } })).ok).toBe(true);
    expect((await items(second, SHELF)).map((i) => i.key)).toEqual([beside.key]);
    const again = await first.act({ thing: SHELF, act: "take", input: { item: name } });
    expect(again.ok).toBe(false);
    expect(again.text).toContain("has changed since you looked");
    // The look's number for it is as spent as its name.
    expect((await first.act({ thing: SHELF, act: "take", input: { item: named.index } })).ok).toBe(false);
    expect((await items(second, SHELF)).map((i) => i.key)).toEqual([beside.key]);
    // What the look showed beside it can still be taken by the name that look gave it.
    expect((await first.act({ thing: SHELF, act: "take", input: { item: other } })).ok).toBe(true);
    expect(await items(second, SHELF)).toEqual([]);
  });
}

// Found walking one door on from the teacups above. A take is a change, so words must be the whole name the look
// gave, with or without its article. Words that were only part of a name used to pick the one thing containing them.
test("a thing left since the look takes nothing by its name, though a longer name the look showed contains the words", async () => {
  const { first, second } = house("kitchen/north-door");
  await leave(first, SHELF, "a teacup with a chip");
  const [chipped] = await items(first, SHELF) as [Item];
  await leave(first, SHELF, "a teacup"); // and no look after it
  const taken = await first.act({ thing: SHELF, act: "take", input: { item: "a teacup" } });
  expect(taken.ok).toBe(false);
  expect(taken.text).toContain("is called that");
  expect((await items(second, SHELF)).length).toBe(2);
  // After a look of their own, the name takes the one it names.
  await items(first, SHELF);
  expect((await first.act({ thing: SHELF, act: "take", input: { item: "a teacup" } })).ok).toBe(true);
  expect((await items(second, SHELF)).map((i) => i.key)).toEqual([chipped.key]);
});

test("part of a name takes nothing: a digit passed as words is not the nail with a 2 in it, and \"kite\" is not yet a name", async () => {
  const { first, second } = house("kitchen/north-door");
  await leave(first, SHELF, "a 2-inch nail");
  await leave(first, SHELF, "a paper kite");
  const shown = await items(first, SHELF);
  for (const item of ["2", "kite"]) {
    const taken = await first.act({ thing: SHELF, act: "take", input: { item } });
    expect(taken.ok).toBe(false);
    expect(taken.text).toContain("is called that");
  }
  expect((await items(second, SHELF)).length).toBe(2);
  // The whole name without its article is still the name.
  expect((await first.act({ thing: SHELF, act: "take", input: { item: "paper kite" } })).ok).toBe(true);
  expect((await items(second, SHELF)).map((i) => i.key)).toEqual([shown.find((i) => i.form === "a 2-inch nail")!.key]);
});

test("a choice the look never showed is refused in whole words, the place named both times", async () => {
  const { first } = house("kitchen/north-door");
  await leave(first, SHELF, "a wooden spoon");
  await items(first, SHELF);
  for (const item of [9, "choice 9", "a silver ladle"]) {
    const taken = await first.act({ thing: SHELF, act: "take", input: { item } });
    expect(taken.ok).toBe(false);
    expect(taken.text).not.toContain("{");
    expect(taken.text).toContain("Look closer at open cup shelves again");
  }
  expect((await items(first, SHELF)).length).toBe(1);
});

test("a door that has shown nothing takes nothing, by number or by words", async () => {
  const { first, fresh } = house("kitchen/north-door");
  await leave(first, SHELF, "a wooden spoon");
  for (const item of [2, "a wooden spoon"]) {
    const taken = await fresh().act({ thing: SHELF, act: "take", input: { item } });
    expect(taken.ok).toBe(false);
    expect(taken.text).toContain("look closer at open cup shelves first");
  }
  expect((await items(first, SHELF)).length).toBe(1);
});

test("named plainly when two are alike: refused, with the labels that tell them apart", async () => {
  const { first } = house("kitchen/north-door");
  await leave(first, SHELF, "a grey pebble", "one");
  await leave(first, SHELF, "a grey pebble", "two");
  const shown = await items(first, SHELF);
  const taken = await first.act({ thing: SHELF, act: "take", input: { item: "the grey pebble" } });
  expect(taken.ok).toBe(false);
  expect(taken.text).toContain(shown[0]!.label);
  expect(taken.text).toContain(shown[1]!.label);
  expect((await items(first, SHELF)).length).toBe(2);
});

test("a shut tin: opened by the act, its labels copied back take the one they name", async () => {
  const { first, second, minute } = house("workshop/kit");
  await leave(first, KIT, "a spool of waxed thread", "one");
  minute();
  await leave(first, KIT, "a spool of waxed thread", "two");
  minute();
  const opened = await first.act({ thing: KIT, act: "open" });
  expect(opened.ok).toBe(true);
  const shown = ((opened.facts as { items?: Item[] }).items ?? []).filter((i) => /^\d+$/.test(i.key));
  expect(shown.length).toBe(2);
  const [older, newer] = shown as [Item, Item];
  expect(newer.label).toBe("a spool of waxed thread (the newer of the two)");
  expect((await first.act({ thing: KIT, act: "take", input: { item: newer.label } })).ok).toBe(true);
  expect((await items(second, KIT)).map((i) => i.key)).toEqual([older.key]);
});

test("a caller that holds the id still sends piece, and replace by words changes the one named", async () => {
  const { first, second } = house("kitchen/north-door");
  await leave(first, SHELF, "a wooden spoon", "burnt");
  await leave(first, SHELF, "a tin whistle", "bent");
  const shown = await items(first, SHELF);
  const spoon = shown.find((i) => i.form === "a wooden spoon")!, whistle = shown.find((i) => i.form === "a tin whistle")!;
  expect((await first.act({ thing: SHELF, act: "replace", input: { item: "the tin whistle", words: "bent, and it still plays" } })).ok).toBe(true);
  expect((await second.look({ closer: "the tin whistle" })).text).toContain("bent, and it still plays");
  expect((await first.act({ thing: SHELF, act: "take", input: { piece: Number(spoon.key) } })).ok).toBe(true);
  expect((await items(second, SHELF)).map((i) => i.key)).toEqual([whistle.key]);
});
