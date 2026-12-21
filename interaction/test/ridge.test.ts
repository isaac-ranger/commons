import { test, expect } from "bun:test";
import { baseHouseAt } from "../base-house.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The climb's words held to its plan. The trail has no scene yet, so the plan in ridge.json is
// what stands in for the ground: the compass points and distances the words give are worked out from it and from
// the sea chart, and the trail keeps the two promises it makes (it's unmarked, and a wrong turn comes back).
const root = join(import.meta.dir, "..", "..");
const HOUSE = baseHouseAt(root);
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const walk = read(HOUSE.walk("ridge"));
const grounds = read(HOUSE.walk("grounds"));
const trailhead = read(HOUSE.walk("trailhead"));
const lighthouse = read(HOUSE.walk("lighthouse"));
const chart = read(HOUSE.seaChart);

type XZ = [number, number]; // house metres: x east, z south
const rad = (d: number) => (d * Math.PI) / 180;
const POINTS = ["north", "north-north-east", "north-east", "east-north-east", "east", "east-south-east", "south-east",
  "south-south-east", "south", "south-south-west", "south-west", "west-south-west", "west", "west-north-west", "north-west",
  "north-north-west"];
const point = (deg: number) => POINTS[Math.round(deg / 22.5) % 16];
const look = (a: XZ, b: XZ) => {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return { point: point(((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360), m: Math.hypot(dx, dz) };
};
const plan = (id: string): XZ => [walk.places[id].plan[0], walk.places[id].plan[2]];
const height = (id: string): number => walk.places[id].plan[1];
const words = (id: string) => walk.places[id].words as string;

// The chart's southern water toward the sea gate in house metres, laid out from the berth, which sits by the Bow Walk.
function seaLine(): XZ {
  const bow = grounds.places["bow-walk"].position;
  let at: XZ = [bow[0], bow[2]];
  for (const leg of ["out-to-the-pool", "down-the-reach", "across-the-lake"]) {
    const e = chart.edges[leg];
    at = [at[0] + e.metres * Math.sin(rad(e.bearing)), at[1] - e.metres * Math.cos(rad(e.bearing))];
  }
  return at;
}

// The way up, without the two wrong turns.
const CLIMB = ["under-conifers", "first-turn", "wash", "scrub-line", "shoulder", "slab", "saddle", "last-switchback"];
const WRONG: Record<string, string> = { "wash-head": "wash", "false-top": "slab" };

test("the climb only goes up, and stops short of the summit", () => {
  for (let i = 1; i < CLIMB.length; i++) expect(height(CLIMB[i])).toBeGreaterThan(height(CLIMB[i - 1]));
  expect(height(CLIMB[CLIMB.length - 1])).toBeLessThan(walk.plan_summit[1]);
  for (let i = 1; i < CLIMB.length; i++)
    expect(Object.values(walk.places[CLIMB[i - 1]].ways)).toContain(CLIMB[i]);
});

test("every way on the climb comes back", () => {
  for (const [id, place] of Object.entries<any>(walk.places))
    for (const to of Object.values<string>(place.ways)) {
      if (to.includes("/")) continue;
      expect(Object.values(walk.places[to].ways)).toContain(id);
    }
});

test("each wrong turn leads nowhere but back", () => {
  for (const [id, back] of Object.entries(WRONG)) expect(Object.values(walk.places[id].ways)).toEqual([back]);
});

test("the trail is unmarked: past the first place no words name a blaze or a stack", () => {
  const marker = /\b(blaze|cairn|stack|marker|signpost)/i;
  for (const id of Object.keys(walk.places)) if (id !== walk.start) expect(words(id)).not.toMatch(marker);
  for (const f of walk.fixtures) expect(f.detail).not.toMatch(marker);
});

test("the words claim no one's been here: anyone may leave a stone, and the place would then contradict it", () => {
  for (const id of Object.keys(walk.places)) expect(words(id)).not.toMatch(/nobody else|no one else|last mark|never been/i);
});

test("the words name no hour and no weather", () => {
  const passing = /\b(dusk|dawn|morning|evening|night|sunset|sunrise|rain|fog|lit\b|hot\b|cold\b)/i;
  for (const id of Object.keys(walk.places)) expect(words(id)).not.toMatch(passing);
});

test("the shoulder's house is where it says", () => {
  const b = look(plan("shoulder"), [0, -3]);
  expect(b.point).toBe("east");
  expect(Math.abs(b.m - 100)).toBeLessThan(15);
  expect(words("shoulder")).toContain("East, about a hundred metres off");
});

test("the knob's tower is where it says", () => {
  const b = look(plan("false-top"), [walk.plan_summit[0], walk.plan_summit[2]]);
  expect(b.point).toBe("south-west");
  expect(words("false-top")).toContain("south-west");
});

test("the saddle's sea is where it says", () => {
  const b = look(plan("saddle"), seaLine());
  expect(b.point).toBe("south-south-east");
  expect(words("saddle")).toContain("South-south-east");
  expect(walk.fixtures.find((f: any) => f.id === "sea-line").detail).toContain("south-south-east");
});

test("the climb leaves from the blaze post, and the way back lands there", () => {
  expect(Object.values(trailhead.places.trees.ways)).toContain("ridge/" + walk.start);
  expect(Object.values(walk.places[walk.start].ways)).toContain("trailhead/trees");
  expect(trailhead.places.trees.words).not.toContain("chalk");
});

test("the grounds and the lighthouse meet at the stone by the south river, both ways", () => {
  expect(Object.values(grounds.places["south-gate"].ways)).toContain("lighthouse/bank-path");
  expect(Object.values(lighthouse.places["bank-path"].ways)).toContain("grounds/south-gate");
});

// The top: the catwalk on the summit sees the made world; the cab door is the seam into the
// lookout's own cab, whose glass keeps its own view. Both hold to the plan and to the chart, like the climb.
const lookout = read(HOUSE.walk("lookout"));
function along(from: XZ, legs: string[]): XZ {
  let at = from;
  for (const leg of legs) {
    const e = chart.edges[leg];
    at = [at[0] + e.metres * Math.sin(rad(e.bearing)), at[1] - e.metres * Math.cos(rad(e.bearing))];
  }
  return at;
}
const berth = (): XZ => { const b = grounds.places["bow-walk"].position; return [b[0], b[2]]; };

test("the top stands on the summit, above the last switchback, and the stairs go both ways", () => {
  // On the lookout's deck over the summit, at its south-east corner where the stair arrives, between the cab's glass (2.1 m out)
  // and its rail (3.2 m), moved off the summit's centre rather than standing at it.
  const [px, pz] = plan("catwalk"), out = Math.max(Math.abs(px - walk.plan_summit[0]), Math.abs(pz - walk.plan_summit[2]));
  expect(out).toBeGreaterThan(2.1);
  expect(out).toBeLessThan(3.2);
  expect(height("catwalk")).toBeGreaterThan(walk.plan_summit[1]);
  expect(Object.values(walk.places["last-switchback"].ways)).toContain("catwalk");
  expect(Object.values(walk.places.catwalk.ways)).toContain("last-switchback");
});

test("the catwalk's house, lighthouse and island are where it says", () => {
  const house = look(plan("catwalk"), [0, -3]);
  expect(house.point).toBe("east");
  expect(Math.abs(house.m - 120)).toBeLessThan(15);
  expect(words("catwalk")).toContain("East, about a hundred and twenty metres off");
  const bar = look(plan("catwalk"), lighthouse.site ?? along(berth(), ["out-to-the-pool", "down-the-reach"]));
  expect(bar.point).toBe("south");
  expect(Math.abs(bar.m - 1860)).toBeLessThan(75);
  expect(words("catwalk")).toContain("just this side of it and a little to the left, on the sea point where the cut goes out");
  const cove = look(plan("catwalk"), along(berth(), ["out-to-the-pool", "down-the-reach", "across-the-lake", "through-the-cut", "out-to-sea", "into-the-cove"]));
  expect(cove.point).toBe("south");
  expect(Math.abs(cove.m - 2000)).toBeLessThan(200);
  expect(words("catwalk")).toContain("South, about two kilometres");
});

test("the cab door is the seam, both ways, and the cab keeps its own glass", () => {
  expect(Object.values(walk.places["cab-door"].ways)).toContain("lookout/door");
  expect(Object.values(lookout.places.door.ways)).toContain("ridge/cab-door");
  const cabSees = lookout.places.firefinder.see as string[];
  for (const made of ["sea", "house", "verdemere", "lighthouse"]) expect(cabSees.join(" ")).not.toContain(made);
  expect(words("cab-door")).toContain("not this country");
});

// The public ways past the trailhead and the boathouse:
// a walker reaches the ridge and the creek without stepping through either keeper's door, and comes back the same way.
const visit = (...args: string[]) => Bun.spawnSync(["bun", join(import.meta.dir, "..", "..", "tools", "visit.ts"), ...args], { env: { ...process.env } });
test("the west gate goes round the trailhead onto the ridge, and the ridge comes back down to the gate", () => {
  expect(grounds.places["west-gate"].ways["round the trailhead's edge, onto the ridge trail"]).toBe("ridge/under-conifers");
  expect(walk.places["under-conifers"].ways["down the footpath round the trailhead, to the garden's west gate"]).toBe("grounds/west-gate");
  expect(grounds.places["west-gate"].words).toContain("doesn't need his door");
  const up = visit("grounds", "--at", "west-gate", "go", "round the trailhead's edge, onto the ridge trail");
  expect(up.exitCode).toBe(0);
  expect(up.stdout.toString()).toContain("Under the conifers");
  const down = visit("ridge", "--at", "under-conifers", "go", "down the footpath round the trailhead, to the garden's west gate");
  expect(down.exitCode).toBe(0);
  expect(down.stdout.toString()).toContain("At the West Trailhead Way-Gate");
});
test("the south gate goes round the boathouse trees to the creek mouth, matching Wren's way back", () => {
  expect(grounds.places["south-gate"].ways["west round the boathouse trees, up the river"]).toBe("upriver/creek-mouth");
  expect(grounds.places["south-gate"].words).toContain("round the outside of the boathouse trees");
  const out = visit("grounds", "--at", "south-gate", "go", "west round the boathouse trees, up the river");
  expect(out.exitCode).toBe(0);
  expect(out.stdout.toString()).toContain("Where the tributary comes in");
});
test("the landing goes down into the dory tied at the stage, and the stage comes back up onto the landing", () => {
  expect(grounds.places["landing"].ways["down into the dory tied at the stage"]).toBe("dory/stage");
  expect(grounds.places["landing"].words).toContain("A dory lies tied");
  const out = visit("grounds", "--at", "landing", "go", "down into the dory tied at the stage");
  expect(out.exitCode).toBe(0);
  expect(out.stdout.toString()).toContain("At the landing stage");
  const up = visit("dory", "--at", "stage", "go", "up onto the landing");
  expect(up.exitCode).toBe(0);
  expect(up.stdout.toString()).toContain("On the riverbank landing");
});
