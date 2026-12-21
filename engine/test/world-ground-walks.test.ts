/**
 * Nobody walks onto the world's water (the human behind this repository: "Lesson: Don't let people
 * walk onto thin ice"). The world moves a body only along authored ways (a disposable walk to the 1.6 mm rim at
 * (-40, 660) moved both page and agent bodies; nothing asked the ground). So every footstep leg of the house is walked here as the
 * walker walks it (route.js routeOf: a way's own bends, a seat's front; cuts, which no feet make, are left out, as a boat's legs are)
 * against the edges of every water the world draws, exactly, segment against ring, so no strip is too narrow to be met.
 * Standing in such a water is refused too. Ice never grants a step: thickness isn't read at all. The only way across is a deck
 * named in DECKS, at the walker's height; there are none today.
 *
 * The page's own waters (the garden's brook, rill, springs, basin and river: drawn "page" in base/ground) have their bridges and
 * stepping stones, which the page's footing carries and the clipping sweep walked; they are the page's, not this check's.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { loadGroundDoc } from "../src/world/ground-file.ts";
import type { GroundDoc } from "../src/world/ground.ts";
import { placesOnPlan } from "../../interaction/places.ts";
import { wayGraph } from "../../interaction/window-map.ts";
import { wetLegs, type PlanSpot as Spot } from "../../interaction/dry-feet.ts";

const ROOT = join(import.meta.dir, "..", "..");
const WALKS = join(ROOT, "godot", "data", "walk");

const doc = loadGroundDoc(join(ROOT, "base", "ground", "world.json"));

test("every footstep the house authors stays off the world's own waters: the lake, its mouth, the cut, the Weir's river, the sea, the river above the house, the summit pound, the lake's Cut, the tarn and its leat", () => {
  const spots = placesOnPlan(WALKS) as Record<string, Spot>, graph = wayGraph(WALKS);
  expect(Object.keys(graph).length).toBeGreaterThan(100);                 // the house's walks were read, not an empty set
  expect(doc.waters.filter((w) => w.drawn !== "page").map((w) => w.name).sort()).toEqual(["the Weir's river", "the cut", "the lake", "the lake's Cut", "the Cut's upper pound", "the river above the house", "the river's mouth", "the sea", "the summit pound", "the tarn", "the leat"].sort());
  expect(wetLegs(doc, spots, graph)).toEqual([]);
});

test("a walk onto the thin rim is refused, and so is a strip of water too narrow for any step to land in; a walk beside the lake is not", () => {
  // the 1.6 mm skin under the mountain, reached from the land 30 m west of it
  const rim = { "lake/bank": { x: -70, z: 660, outside: true as const }, "lake/rim": { x: -40, z: 660, outside: true as const } };
  const both = { "lake/bank": [{ room: "lake", place: "rim" }], "lake/rim": [{ room: "lake", place: "bank" }] };
  const wet = wetLegs(doc, rim, both);
  expect(wet.some((w) => w.water === "the lake" && w.how === "stands in it")).toBe(true);
  expect(wet.some((w) => w.water === "the lake" && w.how === "crosses its edge")).toBe(true);
  // a strip of water 30 cm wide across a 40 m leg: no sampled step need land in it, and the edges meet the line
  const strip: GroundDoc = { ...doc, waters: [{ name: "a ditch", note: "", outline: [[10, -5], [10.3, -5], [10.3, 5], [10, 5]], level: 0, bed: { kind: "flat", y: -0.5 } }] };
  const over = { "t/a": { x: -10, z: 0, outside: true as const }, "t/b": { x: 30, z: 0, outside: true as const } };
  expect(wetLegs(strip, over, { "t/a": [{ room: "t", place: "b" }] }).map((w) => w.water)).toContain("a ditch");
  // and along the north shore, beside the water and never in it
  const beside = { "t/a": { x: 650, z: 300, outside: true as const }, "t/b": { x: 950, z: 300, outside: true as const } };
  expect(wetLegs(doc, beside, { "t/a": [{ room: "t", place: "b" }] })).toEqual([]);
});
