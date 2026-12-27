/** Every place in the house can be asked for by name on the page. A new place outside is written into the page's list by hand, and one that isn't can't be asked for. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ARRIVE, OUTSIDE } from "../../home/web/shared/common.js";

const DATA = join(import.meta.dir, "..", "..", "godot", "data"), json = (f: string) => JSON.parse(readFileSync(join(DATA, f), "utf8"));
/** Left out on purpose. */
const NOT_ASKED_FOR: Record<string, string> = { halls: "you pass through them", theatre: "past the red curtain in the arcade" };

test("a place nobody can pick from the menu is left out on purpose, or it's a mistake", () => {
  const indoors = new Set(json("house_layout.json").rooms.map((r: { id: string }) => r.id));
  const places = readdirSync(join(DATA, "walk")).filter((f) => f.endsWith(".json") && !f.includes(".fixtures.") && !["homes.json", "spots.json"].includes(f)).map((f) => json(`walk/${f}`));
  expect(places.length).toBeGreaterThan(20);
  expect(places.map((p) => p.room).filter((r) => !indoors.has(r) && !(r in OUTSIDE) && !(r in NOT_ASKED_FOR))).toEqual([]);
  for (const id of Object.keys(OUTSIDE)) expect(`${id} starts at ${(ARRIVE as Record<string, string>)[id]! in (places.find((p) => p.room === id)?.places ?? {})}`).toBe(`${id} starts at true`);
});
