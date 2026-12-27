/** No heat is gained or lost in the instant a log goes on, even when the book drops a line. */
import { afterEach, expect, test } from "bun:test";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";
import fire, { EMBER_MIN, KEEP_LAYS, LOG_MIN, stateAt } from "../src/world/kinds/fire.ts";
import warmth, { CHILL, feltAt, stoneAt, STONE_UP, STONE_DOWN } from "../src/world/kinds/warmth.ts";

const start = Date.UTC(2026, 11, 23, 3), min = 60_000;
afterEach(closeHouses);

function grate() {
  const clock = { home: "living/circle", at: start, kinds: [fire, warmth] };
  const { core } = doorHouse(clock);
  const row = () => core.entity("living-fire")!;
  const heat = () => stoneAt(row(), clock.at);
  const lay = () => {
    const actor = core.entity("ellis")!;
    const result = core.apply("ellis", { op: "fire.lay", id: "living-fire" }, { seen: { rev: actor.rev, acts: actor.acts } });
    expect(result.ok).toBe(true);
  };
  return { row, heat, lay, at(m: number) { clock.at = start + m * min; core.advanceTo(clock.at); } };
}

test("thirteen logs in four minutes still leave the chimney cold", () => {
  const g = grate();
  for (let i = 0; i <= KEEP_LAYS; i++) {
    g.at(4 * i / KEEP_LAYS);
    const before = g.heat();
    g.lay();
    expect(g.heat()).toBeCloseTo(before, 10);
  }
  expect(g.row().data.lays).toHaveLength(KEEP_LAYS);
  expect(g.heat()).toBeLessThan(CHILL);
  expect(feltAt(g.row(), "north-door", start + 4 * min)).toMatch(/cold against your palm/);
  g.at(64);
  expect(g.heat()).toBeGreaterThan(0.65);
});

test("a warm hearth stays warm when early logs go out of the book, then cools", () => {
  const g = grate();
  g.lay(); g.lay();
  g.at(24.5);
  const warm = 1 - Math.exp(-24.5 / STONE_UP);
  expect(g.heat()).toBeCloseTo(warm, 10);
  for (let i = 0; i < KEEP_LAYS + 2; i++) g.lay();
  expect(g.heat()).toBeCloseTo(warm, 10);
  const saved = JSON.parse(JSON.stringify(g.row()));
  g.at(54.5);
  const later = 1 - Math.exp(-54.5 / STONE_UP);
  expect(g.heat()).toBeCloseTo(later, 10);
  expect(stoneAt(saved, start + 54.5 * min)).toBeCloseTo(later, 10);
  g.at((KEEP_LAYS + 4) * LOG_MIN + 1200);
  expect(g.heat()).toBeLessThan(0.001);
});

test("rows from before the change can be read from their times without writing them", () => {
  const g = grate();
  g.lay(); g.at(6.5); g.lay(); g.at(20);
  const { lays, laid, out } = g.row().data;
  const old = { ...g.row(), data: { lays, laid, out } };
  const before = JSON.stringify(old);
  expect(stoneAt(old, start + 20 * min)).toBeCloseTo(g.heat(), 10);
  expect(JSON.stringify(old)).toBe(before);
});

test("a log on the coals starts from the slab's warmth and a cold grate gives it back", () => {
  const g = grate();
  g.lay();
  g.at(LOG_MIN + 5);
  const coals = g.heat();
  expect(coals).toBeGreaterThan(CHILL);
  g.lay();
  expect(g.heat()).toBeCloseTo(coals, 10);
  const cold = 2 * LOG_MIN + 5 + EMBER_MIN;
  g.at(cold);
  const stored = g.heat();
  expect(stateAt(g.row(), start + cold * min).phase).toBe("cold");
  expect(stored).toBeGreaterThan(CHILL);
  g.at(cold + STONE_DOWN);
  expect(g.heat()).toBeCloseTo(stored / Math.E, 10);
});
