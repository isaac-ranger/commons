import { atSea, home as hour } from "../../interaction/test/at-sea.ts";
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { advance, fresh, LOOK_UP_MS, MIN, notice, wake, wordsAt, type PikaState, type PikaWorld } from "../../interaction/pika.ts";
import { sunOverYard } from "../../interaction/sun.ts";
import { WorldCore } from "../src/world/core.ts";
import pika, { ID } from "../src/world/kinds/pika.ts";

atSea();

// The pika's promises: it hears somebody new and hides, comes out for somebody who keeps still, never comes out for the
// cat or in the dark, puts up hay only by carrying it, eats at night in winter, and keeps nobody's name once they've gone.

const T0 = hour(12, 23, 11); // 11 in the morning over the yard
const HOUR = 60 * MIN;
const world = (o: Partial<{ here: string[]; cat: boolean; phase: "day" | "dusk" | "night" }> = {}): PikaWorld => ({ here: () => o.here ?? [], still: (n) => (o.here ?? []).includes(n), cat: () => o.cat ?? false, phase: () => o.phase ?? "day" });
/** Step it as the loop does, at each due time, calling `each` after every step. */
function run(s: PikaState, w: PikaWorld, from: number, ms: number, each: (s: PikaState, at: number) => void = () => {}) {
  for (let at = Math.max(from, s.next_at); at <= from + ms; at = Math.max(at + 1, wake(s, at))) { advance(s, w, at); each(s, at); }
}

test("alone by day it goes about its business: out, home with something, and sometimes only sitting; each mouthful is one trip", () => {
  const s = fresh(T0), did = new Set<string>();
  let trips = 0, was: string = s.doing;
  const before = s.hay;
  run(s, world(), T0, 5 * HOUR, (n) => { did.add(n.doing); if (was === "carrying" && n.doing === "in") trips++; was = n.doing; });
  expect([...did].sort()).toEqual(["carrying", "in", "out", "sitting"]);
  expect(trips).toBeGreaterThan(5);
  expect(s.hay - before).toBe(trips);
});

test("somebody new: one squeak if it was out, none if it was in, and it stays in at least six minutes; keep still and it comes back out", () => {
  const s = fresh(T0);
  run(s, world(), T0, HOUR);
  s.doing = "out"; const t = T0 + 2 * HOUR; s.next_at = t + 5 * MIN;
  notice(s, world(), t, "ash");
  expect(wordsAt(s, world(), "gap", t)).toContain("One sharp squeak");
  expect(wordsAt(s, world(), "gap", t + 2 * MIN)).toBeUndefined();
  let out = 0;
  run(s, world({ here: ["ash"] }), t, HOUR, (n, at) => { if (n.doing !== "in" && !out) out = at; });
  expect(out - t).toBeGreaterThanOrEqual(6 * MIN);
  expect(out - t).toBeLessThan(25 * MIN);
  const hid = fresh(T0); notice(hid, world(), T0, "ash");
  expect(hid.startled_at).toBeNull();
});

test("a second person startles it again, though it was used to the first", () => {
  const s = fresh(T0); s.company = ["ash"]; s.doing = "sitting"; s.next_at = T0 + 5 * MIN;
  notice(s, world({ here: ["ash"] }), T0); expect(s.doing).toBe("sitting");
  notice(s, world({ here: ["ash"] }), T0, "wren"); expect(s).toMatchObject({ doing: "in", startled_at: T0 });
});

test("the cat coming in is somebody coming in: it squeaks and goes, though it was used to you", () => {
  const s = fresh(T0); s.company = ["ash"]; s.doing = "out"; s.next_at = T0 + 5 * MIN;
  const w = world({ here: ["ash"], cat: true });
  notice(s, w, T0, "ash");
  expect(s).toMatchObject({ doing: "in", startled_at: T0, cat: true });
  notice(s, w, T0 + 2 * MIN, "ash"); expect(s.startled_at).toBe(T0); // once, not at every look
});

test("company doesn't hurry it: with somebody there all day it brings home about what it does alone", () => {
  const brought = (here: string[]) => { const s = fresh(hour(7, 2, 7)); s.hay = 100; run(s, world({ here }), hour(7, 2, 7), 10 * HOUR); return s.hay - 100; };
  const alone = brought([]), watched = brought(["ash"]);
  expect(Math.abs(alone - watched)).toBeLessThan(alone * 0.35);
});

test("a year: the stack is full by the first of November, goes down all winter, and never quite runs out", () => {
  const s = fresh(hour(4, 5, 12)); s.hay = 0;
  const at: Record<string, number> = {};
  let lowest = Infinity;
  const w: PikaWorld = { here: () => [], still: () => false, cat: () => false, phase: (t) => sunOverYard(t).phase };
  run(s, w, s.next_at, 365 * 24 * HOUR, (n, t) => { at[new Date(t).toISOString().slice(0, 7)] ??= n.hay; if (t > Date.UTC(2026, 10, 1) && t < Date.UTC(2027, 3, 1)) lowest = Math.min(lowest, n.hay); });
  expect(at["2026-11"]!).toBeGreaterThan(550);
  expect(at["2027-01"]!).toBeLessThan(at["2026-11"]! - 50);
  expect(at["2027-03"]!).toBeLessThan(at["2027-01"]! - 50);
  expect(at["2027-03"]!).toBeGreaterThan(20);
  expect(lowest).toBeGreaterThan(0);
});

test("never out in the dark or while the cat's there", () => {
  for (const w of [world({ phase: "night" }), world({ cat: true })]) {
    const s = fresh(T0); s.doing = "out";
    run(s, w, T0, 8 * HOUR, (n) => expect(n.doing).toBe("in"));
  }
  expect(wordsAt(fresh(T0), world({ cat: true }), "step-stone", T0)).toBe("The stones are keeping very quiet.");
});

test("a winter night takes hay off the stack once, never below nothing; a summer night takes none", () => {
  const s = fresh(T0); s.hay = 100; const night = T0 + 9 * HOUR; s.next_at = night;
  run(s, world({ phase: "night" }), night, 9 * HOUR);
  expect(s.hay).toBeGreaterThanOrEqual(64); expect(s.hay).toBeLessThanOrEqual(76);
  const poor = fresh(T0); poor.hay = 12; poor.next_at = night; run(poor, world({ phase: "night" }), night, HOUR);
  poor.hay = 0; expect(wordsAt(poor, world({ phase: "night" }), "ellis", night)).toBeUndefined();
  const july = hour(7, 1, 22), sum = fresh(july); sum.hay = 100; run(sum, world({ phase: "night" }), july, 5 * HOUR);
  expect(sum.hay).toBe(100);
});

test("it never says a name, and forgets one within a few minutes of their going", () => {
  const s = fresh(T0); let who = ["ash"];
  const w: PikaWorld = { here: () => who, still: (n) => who.includes(n), cat: () => false, phase: () => "day" };
  run(s, w, T0, 30 * MIN); expect(s.company).toEqual(["ash"]);
  expect(wake(s, T0 + 30 * MIN) - (T0 + 30 * MIN)).toBeLessThanOrEqual(LOOK_UP_MS);
  who = []; for (let at = wake(s, T0 + 30 * MIN); at <= T0 + 34 * MIN; at = wake(s, at)) advance(s, w, at);
  expect(s.company).toEqual([]);
});

test("whatever it's at, it holds one way of saying it till it's at something else, and reads as a sentence with anything in its mouth", () => {
  const s = fresh(T0), ways = new Set<string>();
  run(s, world(), T0, 6 * HOUR, (n, at) => {
    const w = wordsAt(n, world(), "step-stone", at);
    if (w) { ways.add(w); expect(w).toBe(wordsAt(n, world(), "step-stone", at + 1000)!); expect(w).toMatch(/^[A-Z][^]*\.$/); expect(w).not.toMatch(/,,|,\.|\.\.|null|undefined/); }
  });
  expect(ways.size).toBeGreaterThan(8);
});

test("the same state is the same pika, and a week away is caught up without spinning", () => {
  const a = fresh(T0, 7), b = fresh(T0, 7);
  run(a, world(), T0, 3 * HOUR); run(b, world(), T0, 3 * HOUR); expect(a).toEqual(b);
  const s = fresh(T0); advance(s, world(), T0 + 7 * 24 * HOUR);
  expect(s.next_at).toBeGreaterThan(T0 + 7 * 24 * HOUR);
});

const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) try { c.close(); } catch {} for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

test("in the world: one row in the cairn, seen from the clearing and nowhere else; the look that finds it out is the look that startles it", () => {
  const dir = mkdtempSync(join(tmpdir(), "world-pika-")); made.push(dir);
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: { ellis: "trailhead/step-stone", ash: "commons/entry" } }));
  const clock = { t: T0 };
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: () => clock.t, kinds: [pika], log: () => {} });
  open.push(core);
  const go = (ms: number) => { core.advanceTo(clock.t + ms); clock.t += ms; };
  const look = (n: string) => core.describeFor(n, core.rules.where(n)!.at).filter((d) => d.id === ID).map((d) => d.words)[0];
  const doing = () => core.entity(ID)!.data.doing;
  go(0);
  expect(core.entity(ID)).toMatchObject({ kind: "pika", room: "trailhead", place: "cairn" });
  for (let n = 0; n < 200 && doing() !== "out"; n++) go(MIN);
  expect(doing()).toBe("out");
  expect(look("ash")).toBeUndefined();
  expect(doing()).toBe("out");
  expect(look("ellis")).toContain("One sharp squeak");
  expect(doing()).toBe("in");
  // Nobody here has moved in hours, so the world calls them asleep. Sitting still is what it asks for: it comes out, look by look.
  expect(core.rules.everyone().find((e) => e.name === "ellis")!.asleep).toBe(true);
  go(2 * MIN);
  const said = new Set<string>();
  for (let n = 0; n < 60; n++) { go(MIN); said.add(look("ellis") ?? ""); }
  expect([...said].filter((w) => w.includes("pika")).length).toBeGreaterThan(1);
  expect([...said].some((w) => w.includes("squeak"))).toBe(false);
});
