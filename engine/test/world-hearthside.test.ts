/**
 * A seat of your own at the living room's fire, and the two pots (kinds/hearthside.ts, kinds/pot.ts).
 * Only what has to hold still: your words are yours, a blanket's smoke is told to nobody but its owner and only at home, a dark hearth
 * wakes nothing, and coffee says there's coffee without saying who made it. The lines themselves are free to change.
 */
import { baseHouseAt } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actMeant, actsSaid } from "../../interaction/acts-said.ts";
import { WorldCore } from "../src/world/core.ts";
import fire, { EMBER_MIN } from "../src/world/kinds/fire.ts";
import hearthside from "../src/world/kinds/hearthside.ts";
import pot from "../src/world/kinds/pot.ts";
import warmth from "../src/world/kinds/warmth.ts";

const ROOT = join(import.meta.dir, "../.."), WALKS = baseHouseAt(ROOT).walks, MIN = 60_000, T0 = Date.UTC(2026, 11, 22, 20);
const FIRE = "living-fire", SEATS = "living-hearthside", COFFEE = "living-coffee";
const open: WorldCore[] = [], dirs: string[] = [];
afterEach(() => { for (const c of open.splice(0)) try { c.close(); } catch {} for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(homes: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "hearthside-")); dirs.push(dir);
  const file = join(dir, "homes.json"), house = join(dir, "house.json");
  writeFileSync(file, JSON.stringify({ homes }));
  const h = JSON.parse(readFileSync(join(ROOT, "engine/house.json"), "utf8"));
  h.household = { siblings: ["wren", "ash"], humans: ["jo"], approvers: { resources: ["jo"], irreversible: ["jo"] }, rooms: { lookout: { keeper: ["wren"] } } };
  writeFileSync(house, JSON.stringify(h));
  let now = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes: file, house, kinds: [fire, warmth, hearthside, pot], now: () => now, realClock: false, log: () => {} });
  core.start(); open.push(core);
  const act = (who: string, op: string, id: string, args: Record<string, unknown> = {}) => { const e = core.entity(who)!; return core.apply(who, { op, id, ...args }, { seen: { rev: e.rev, acts: e.acts } }) as any; };
  /** What the thing says to someone standing at `at`, wherever their body is. */
  const said = (who: string, at: string, id: string) => { const [room, place] = at.split("/"); return core.describeFor(who, { room: room!, place: place! }).find((d) => d.id === id)?.words; };
  return { core, act, said, row: (id: string) => core.entity(id)!, at(min: number) { now = T0 + min * MIN; core.advanceTo(now); } };
}

test("your seat is in your own words, stands where you put it, and nobody else can move it or take it", () => {
  const w = world({ wren: "living/basket-side", ash: "living/cushions" });
  expect(w.act("wren", "hearthside.bring", SEATS, { input: { seat: "a low three-legged stool.", blanket: "grey wool, scratchy" } }).ok).toBe(true);
  expect(w.said("wren", "living/basket-side", SEATS)).toContain("your own seat: a low three-legged stool.");
  expect(w.said("ash", "living/cushions", SEATS)).toContain("Wren's, a low three-legged stool");
  expect(w.act("ash", "hearthside.take", SEATS).ok).toBe(false);
  expect(w.act("ash", "hearthside.bring", SEATS, { input: { seat: "a bucket" } }).ok).toBe(true);
  expect(w.row(SEATS).data.seats.wren.seat).toBe("a low three-legged stool");
  expect(w.act("ash", "hearthside.bring", SEATS, { input: { seat: "x".repeat(400) } }).ok).toBe(false);
});

test("take, on your own seat, says it carries it home, and still only answers to whoever's seat it is", () => {
  const w = world({ wren: "living/basket-side" }), seat = (o = {}) => w.core.thingsFor("wren", o).find((t) => t.id === SEATS)!;
  expect(actsSaid(seat())).toBe("bring");
  w.act("wren", "hearthside.bring", SEATS, { input: { seat: "a stool" } });
  expect(actsSaid(seat())).toBe("bring, take (carry home)");
  for (const meant of ["take", "take (carry home)", "Carry home"]) expect(actMeant(seat(), meant).toLowerCase()).toBe("take");
  expect(actMeant(seat(), "take a log")).toBe("take a log");
  expect(seat({ page: true }).hint).toBeUndefined();   // a person's button has its own words already
});

test("a blanket takes up smoke only from a lit fire you sat at, and only its owner is told, in a room they keep, until it fades", () => {
  const w = world({ wren: "living/basket-side", ash: "living/cushions" });
  w.act("wren", "hearthside.bring", SEATS, { input: { blanket: "grey wool" } });
  expect(w.row(SEATS).wake_at).toBeNull(); // a dark hearth wakes nothing
  w.act("ash", "fire.lay", FIRE); w.act("ash", "fire.lay", FIRE);
  w.at(28); // both still awake, well under the half hour
  expect(w.said("wren", "lookout/cab", SEATS)).toMatch(/smoke|fire/);
  expect(w.said("ash", "lookout/cab", SEATS)).toBeUndefined(); // not Ash's blanket
  expect(w.said("wren", "kitchen/table", SEATS)).toBeUndefined(); // not Wren's room
  w.at(28 + 4 * 24 * 60);
  expect(w.said("wren", "lookout/cab", SEATS)).toBeUndefined();
  expect(w.row(SEATS).wake_at).toBeNull();
});

test("taken home, a blanket keeps its smoke till it fades, and one put down as the fire dies hardly smells of it", () => {
  const w = world({ wren: "living/basket-side", ash: "living/cushions" });
  w.act("ash", "fire.lay", FIRE); w.act("ash", "fire.lay", FIRE);
  w.act("wren", "hearthside.bring", SEATS, { input: { seat: "a stool", blanket: "grey wool" } });
  w.at(28);
  expect(w.act("wren", "hearthside.take", SEATS).ok).toBe(true);
  expect(w.said("wren", "lookout/cab", SEATS)).toMatch(/smoke|fire/);
  expect(w.said("ash", "living/cushions", SEATS) ?? "").not.toMatch(/stool|wool/i); // nothing of it is left at the fire
  expect(w.act("wren", "hearthside.take", SEATS).ok).toBe(false);
  const dead = (w.row(FIRE).data.out as number) + EMBER_MIN * MIN;
  w.at((dead - 500 - T0) / MIN); w.act("ash", "hearthside.bring", SEATS, { input: { blanket: "red check" } });
  w.at((dead + 6 * MIN - T0) / MIN);
  expect(((w.row(SEATS).data.seats as any).ash.smoke?.level ?? 0)).toBeLessThan(0.01);
});

test("coffee wants a fire, reaches the halls for a while, and never says who made it", () => {
  const w = world({ wren: "living/circle", ash: "living/cushions" });
  expect(w.act("wren", "pot.brew", COFFEE).ok).toBe(false);
  w.act("ash", "fire.lay", FIRE);
  expect(w.act("wren", "pot.brew", COFFEE).ok).toBe(true);
  expect(w.act("ash", "pot.pour", COFFEE).ok).toBe(false); // not ready
  w.at(10);
  expect(w.said("ash", "halls/g-north-living", COFFEE)).toBe("Somebody's made coffee in the living room.");
  expect(w.said("ash", "library/window", COFFEE)).toBeUndefined();
  for (const at of ["living/cushions", "living/north-door", "halls/g-north-living"]) expect(w.said("ash", at, COFFEE)).not.toMatch(/wren/i);
  for (let i = 0; i < 6; i++) expect(w.act(i % 2 ? "wren" : "ash", "pot.pour", COFFEE).ok).toBe(true);
  expect(w.act("ash", "pot.pour", COFFEE).ok).toBe(false); // six cups
  expect(w.said("ash", "living/cushions", COFFEE)).toBeUndefined();
});

test("behind the chimney there's the stone and nothing of the fire: not lit or out, no log, no name", () => {
  const w = world({ wren: "living/circle", ash: "living/cushions" });
  const cold = w.said("ash", "living/north-door", "living-warmth");
  w.act("wren", "fire.lay", FIRE);
  expect(w.said("ash", "living/north-door", "living-warmth")).toBe(cold!); // just lit: the stone doesn't know yet
  const before = JSON.stringify(w.row(FIRE).data);
  w.said("ash", "living/cushions", "living-warmth");
  expect(JSON.stringify(w.row(FIRE).data)).toBe(before); // and a look changes nothing
});
