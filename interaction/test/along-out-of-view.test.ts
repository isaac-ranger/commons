/**
 * Running along is true only where a place lists the thing in view; and a person's page shows it.
 *
 * On the first cut of `along`: from the front footbridge, where the wall is not in view, the agent's door rightly said it
 * could not be seen, and the page's look at the same thing said it ran beside you. And at a gate the page had the wall first in
 * its near data and then dropped it, because the page leaves out every row that is "beside you" (the spot you stand on), and its
 * sort put a thing with no range last.
 *
 * The wall and the post here are the test's own, laid over the grounds as a household would lay them. The garden wall itself is
 * its keeper's to mark and to name, and nothing here reads it.
 */
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { baseHouseAt } from "../base-house.ts";
import { nearData, roomDistances } from "../room-distances.ts";
import { lookAtThing } from "../thing-look.ts";
import { nearForPage } from "../../home/web/shared/near.js";

const ROOT = join(import.meta.dir, "..", "..");
const walks = baseHouseAt(ROOT).walks;
const ROOM = "grounds";
/** Two measured places of the grounds: one the test's wall runs past, and one it does not. */
const [HERE, AWAY] = Object.entries((JSON.parse(readFileSync(join(walks, `${ROOM}.json`), "utf8")) as { places: Record<string, { position?: number[] }> }).places)
  .filter(([, p]) => Array.isArray(p.position) && p.position.length === 3).map(([id, p]) => ({ id, x: p.position![0]!, z: p.position![2]! })) as [{ id: string; x: number; z: number }, { id: string; x: number; z: number }];
const NAMES: Record<string, string> = { "t-wall": "A test wall", "t-post": "A test post" };
const label = (id: string) => NAMES[id] ?? id;
const at = (place: string) => ({ room: ROOM, place });

mkdirSync(join(homedir(), ".cache"), { recursive: true });
const layers: string[] = [];
/** A household's own layer over the grounds: the test's wall, flagged or not, and a post four metres from where you stand. */
function layer(wall: Record<string, unknown>): string {
  const dir = mkdtempSync(join(homedir(), ".cache", "v35-along-layer-"));
  writeFileSync(join(dir, `${ROOM}.fixtures.json`), JSON.stringify({ fixtures: {
    "t-wall": { name: NAMES["t-wall"], detail: "A wall the test built.", ...wall },
    "t-post": { name: NAMES["t-post"], detail: "A post the test drove in.", at: [HERE.x + 4, 0, HERE.z] },
  } }));
  layers.push(dir);
  return dir;
}
const ALONG = layer({ along: true }), PLAIN = layer({});
afterAll(() => { for (const dir of layers) rmSync(dir, { recursive: true, force: true }); });

/** With a household layer laid over; the tools read it from the environment. */
function withLayer<T>(dir: string, run: () => T): T {
  const before = process.env.COMMONS_HOUSEHOLD_WALKS;
  process.env.COMMONS_HOUSEHOLD_WALKS = dir;
  try { return run(); } finally { if (before === undefined) delete process.env.COMMONS_HOUSEHOLD_WALKS; else process.env.COMMONS_HOUSEHOLD_WALKS = before; }
}
const SEE = [HERE.id, "t-wall", "t-post"];

test("from a place that does not list the wall in view, a look at the wall does not say it runs beside you", () => {
  const look = withLayer(ALONG, () => lookAtThing({ walks, arrival: { at: at(AWAY.id), in_view: [{ id: "t-post", label: NAMES["t-post"]! }] }, id: "t-wall" }));
  expect(look.ok).toBe(true);
  if (!look.ok) return;
  expect("range" in look.from_you && look.from_you.range).toBe("?");
  expect(JSON.stringify(look.from_you)).not.toContain("beside you");
  expect(look.words.join("\n")).not.toContain("runs along here");
  // The positive beside it: at the place that lists it, the same look says it does.
  const there = withLayer(ALONG, () => lookAtThing({ walks, arrival: { at: at(HERE.id), in_view: [{ id: "t-wall", label: NAMES["t-wall"]! }] }, id: "t-wall" }));
  expect(there.ok && there.words[0]).toContain("[A test wall · beside you] | — because it runs along here");
});

test("the page's near list keeps what runs along, first, in plain words and with no range", () => {
  const near = withLayer(ALONG, () => nearData(roomDistances({ walks, at: at(HERE.id), ids: SEE }), label, SEE));
  const page = nearForPage(near)!;
  expect(page.things[0]).toEqual({ id: "t-wall", what: "A test wall", also: "", far: "beside you, running along here" });
  expect(page.things.map((t: { what: string }) => t.what)).toContain("A test post");
  for (const t of page.things.slice(1)) expect(t.far).not.toContain("NaN");
  // What a person stands on is still left out, as it was: nothing else in the list is "beside you".
  expect(page.things.filter((t: { far: string }) => /beside you/.test(t.far)).length).toBe(1);
});

test("the page's near list is as it was for a wall its keeper has not marked", () => {
  const near = withLayer(PLAIN, () => nearData(roomDistances({ walks, at: at(HERE.id), ids: SEE }), label, SEE));
  const page = nearForPage(near)!;
  expect(page.things.map((t: { what: string }) => t.what)).not.toContain("A test wall");
  expect(page.things.map((t: { what: string }) => t.what)).toContain("A test post");
  expect(page.unplaced).toContain("A test wall");   // among what the plan doesn't place, by name
});
