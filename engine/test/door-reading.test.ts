/**
 * A reading in view is never reported as a gap in the plan.
 *
 * The rain at the trailhead and at the lookout is a reading, not a thing with a place: "never measured, never named here"
 * (interaction/room-distances.ts). The plan's reader dropped it as told. The frame then found it in view with no
 * position and said "[Rain] | ? because unplaced in plan", and "… 1 more, not placed on the house's plan: rain". So the house
 * said it did not know where the rain was, about a thing that has no where.
 *
 * Both keepers said the same: follow the ruling. A reading gets no row in the near list and is not counted
 * among what the plan doesn't place. Neither wanted it named as all around. The trailhead's record says of its rain "No rain is
 * drawn over the trailhead, but that isn't a reading of dry", and one keeper noted: "an "all around" row on a dry day would claim more than
 * that." The other: "the weather lines already say the rain when there is rain". A keeper who does want theirs named adds
 * `everywhere` beside `reading`, which wins, as it did before.
 *
 * Through the real door over this checkout's house, copied, with a reading of the test's own set in the grounds
 * (helpers/own-things.ts). The keepers' rain is theirs to mark as they like; nothing here reads it.
 */
import { afterEach, expect, test } from "bun:test";
import type { BaseHouse } from "../../interaction/base-house.ts";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";
import { measuredPlaces, ownHouse } from "./helpers/own-things.ts";

const NOON = Date.UTC(2026, 10, 29, 20, 0, 0);
afterEach(closeHouses);

const ROOM = "grounds";
const HERE = measuredPlaces(ROOM, 1)[0]!;
const gauge = (fields: Record<string, unknown> = {}) => ({ id: `${ROOM}/t-rain`, kind: "fixture", room: ROOM, floor: 0, name: "A test reading", detail: "What the test's rain gauge says, which isn't a reading of dry.", reading: true, ...fields });
const post = { id: "t-post", name: "A test post", detail: "A post the test drove in and never put on the plan." };
/** The grounds with the test's reading in view where you stand, and beside it whatever else the case adds. */
const withReading = (fields: Record<string, unknown> = {}, more: Array<{ id: string; name: string; detail: string }> = []) => {
  const g = gauge(fields);
  return ownHouse(ROOM, { records: [g], fixtures: [{ id: "t-rain", name: g.name, detail: g.detail }, ...more], see: { [HERE.id]: ["t-rain", ...more.map((f) => f.id)] } });
};

type Row = { id: string; far_eye_line: string; fix: unknown; relation: string | null };
async function lookAt(house: BaseHouse) {
  const look = await doorHouse({ home: `${ROOM}/${HERE.id}`, at: NOON, house }).door.look({ full: true });
  const things = ((look.facts as { things?: Row[] }).things ?? []);
  return { text: look.text, reading: things.find((t) => t.id === "t-rain"), things };
}

test("a reading in view is still there to look at, and the door neither asks where it is nor counts it as unplaced", async () => {
  const { text, reading, things } = await lookAt(withReading());
  expect(reading).toBeDefined();                               // still in view
  expect(reading!.far_eye_line).toBe("[A test reading]");      // no where, and no question about one
  expect(reading!.fix).toBeNull();
  expect(text).not.toContain("[A test reading]");              // no row of its own in the near list
  expect(text).not.toMatch(/not placed on the house's plan: [^\n]*a test reading/i);
  // Nothing else in view there changed its row for having a reading beside it.
  const without = await lookAt(ownHouse(ROOM));
  expect(things.filter((t) => t.id !== "t-rain").map((t) => t.far_eye_line)).toEqual(without.things.map((t) => t.far_eye_line));
});

test("a closer look at a reading says what it is, with no question about where", async () => {
  const closer = await doorHouse({ home: `${ROOM}/${HERE.id}`, at: NOON, house: withReading() }).door.look({ closer: "a test reading" });
  expect(closer.ok).toBe(true);
  expect(closer.text.split("\n")[0]).toBe(gauge().detail);   // it opens with what the thing is: no row at its head
  expect(closer.text).not.toContain("[A test reading] | ?");
});

test("a keeper who wants a reading named as all around says so with everywhere, and it is", async () => {
  const { text, reading } = await lookAt(withReading({ everywhere: true }));
  expect(reading!.far_eye_line).toBe("[A test reading] | — because it has no one position");
  expect(text).toContain("[A test reading] | — because it has no one position");
});

test("something the plan truly does not place is still said, beside a reading that is not", async () => {
  const { text } = await lookAt(withReading({}, [post]));
  expect(text).toMatch(/not placed on the house's plan: [^\n]*a test post/i);
  expect(text).not.toMatch(/not placed on the house's plan: [^\n]*a test reading/i);
});
