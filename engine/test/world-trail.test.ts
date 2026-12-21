import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { neighbours } from "../../interaction/whereabouts.ts";
import { WorldCore } from "../src/world/core.ts";
import { Trails, TRAIL_MAX } from "../src/world/trails.ts";
import { walkersOf } from "../src/world/whereabouts-packet.ts";
import { arrive } from "../../interaction/arrival.ts";
import { forPage } from "../../interaction/window-arrival.ts";

// The way a body took, for a page to walk an avatar along. Who and where only: a count of steps and the last spots stood
// on. No times, and nothing from inside a closed room (the human behind this repository: "SEE where each sibling is. Just not what they're doing").

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const HOMES = { wren: "river/bank", ellis: "river/bank", ash: "kitchen/north-door", jo: "commons/porch" };
const open: WorldCore[] = [];
const made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) { try { c.close(); } catch {} } for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world() {
  const dir = mkdtempSync(join(tmpdir(), "world-trail-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: HOMES }));
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, now: () => T0, log: () => {}, overviewFor: ["jo"] });
  open.push(core);
  const go = (n: string, to: string) => {
    const [room = "", place = ""] = to.split("/");
    return core.apply(n, { op: "step", from: core.rules.where(n)!, to: { room, place }, quiet: false });
  };
  return { core, go };
}
const S = (label: string) => { const [room = "", place = ""] = label.split("/"); return { room, place }; };
const seenAt = (rows: { name: string; at: string; shut?: boolean }[]) => ({
  everyone: () => rows.map((r) => ({ name: r.name, at: S(r.at), asleep: false })),
  isClosed: (room: string) => rows.some((r) => r.shut && S(r.at).room === room),
});

test("a body's steps count up, and its trail is the spots it stood on, oldest first, never more than the cap", () => {
  const t = new Trails();
  t.note(seenAt([{ name: "wren", at: "river/bank" }]));
  expect(t.of("wren")).toEqual({ steps: 0, trail: [] });
  t.note(seenAt([{ name: "wren", at: "river/north-end" }]));
  t.note(seenAt([{ name: "wren", at: "river/north-end" }])); // someone else's commit: she hasn't moved
  t.note(seenAt([{ name: "wren", at: "river/mid-bridge" }]));
  expect(t.of("wren")).toEqual({ steps: 2, trail: [S("river/bank"), S("river/north-end")] });
  for (let i = 0; i < 20; i++) t.note(seenAt([{ name: "wren", at: `halls/p${i}` }]));
  expect(t.of("wren").steps).toBe(22);
  expect(t.of("wren").trail).toHaveLength(TRAIL_MAX);
  expect(t.of("wren").trail.at(-1)).toEqual(S("halls/p18"));
  expect(t.of("nobody")).toEqual({ steps: 0, trail: [] });
});

test("inside a closed room a body leaves no trail and its count holds still; in the open again the trail starts empty", () => {
  const t = new Trails();
  t.note(seenAt([{ name: "ash", at: "halls/a" }]));
  t.note(seenAt([{ name: "ash", at: "halls/b" }]));
  t.note(seenAt([{ name: "ash", at: "lookout/landing" }]));                 // in through his door, still open
  expect(t.of("ash")).toEqual({ steps: 2, trail: [S("halls/a"), S("halls/b")] });
  t.note(seenAt([{ name: "ash", at: "lookout/landing", shut: true }]));     // he closes it: the trail goes with the door
  expect(t.of("ash")).toEqual({ steps: 2, trail: [] });
  t.note(seenAt([{ name: "ash", at: "lookout/cab", shut: true }]));         // what he does in there is his
  t.note(seenAt([{ name: "ash", at: "lookout/desk", shut: true }]));
  expect(t.of("ash")).toEqual({ steps: 2, trail: [] });
  t.note(seenAt([{ name: "ash", at: "halls/b" }]));                         // out into the hall: a step anyone could see
  expect(t.of("ash")).toEqual({ steps: 3, trail: [] });                     // and no spot from inside comes with him
  t.note(seenAt([{ name: "ash", at: "halls/a" }]));
  expect(t.of("ash")).toEqual({ steps: 4, trail: [S("halls/b")] });
});

test("someone who has left the world is forgotten, and comes back with nothing behind them", () => {
  const t = new Trails();
  t.note(seenAt([{ name: "visitor-1", at: "grounds/a" }]));
  t.note(seenAt([{ name: "visitor-1", at: "grounds/b" }]));
  t.note(seenAt([]));
  t.note(seenAt([{ name: "visitor-1", at: "grounds/c" }]));
  expect(t.of("visitor-1")).toEqual({ steps: 0, trail: [] });
});

test("the overview's rows carry each body's steps and trail after real steps", () => {
  const { core, go } = world();
  expect(go("wren", "river/north-end").ok).toBe(true);
  expect(go("wren", "river/mid-bridge").ok).toBe(true);
  const over = core.apply("jo", { op: "overview" });
  expect(over.ok).toBe(true);
  const row = (n: string) => over.walkers.find((w: any) => w.name === n);
  expect(row("wren")).toMatchObject({ at: S("river/mid-bridge"), steps: 2, trail: [S("river/bank"), S("river/north-end")] });
  expect(row("ellis")).toMatchObject({ at: S("river/bank"), steps: 0, trail: [] });
});

test("whoever stands where I stand comes with their steps and trail when I look", () => {
  const { core, go } = world();
  go("wren", "river/north-end"); go("wren", "river/bank");
  const look = core.apply("ellis", { op: "look" });
  const wren = look.look.company.find((c: any) => c.name === "wren");
  expect(wren.trail).toEqual([S("river/bank"), S("river/north-end")]);   // how she crossed this room to where I stand
  expect("steps" in wren).toBe(false);                                    // how much she walks is not a companion's to count
});

test("a closed door: the overview row inside has no trail, and the headset's row behind the door has neither field", () => {
  const { core, go } = world();
  const inKitchen = neighbours(WALKS, S("kitchen/north-door")).find((s) => s.room === "kitchen")!;
  expect(core.apply("ash", { op: "close", from: core.rules.where("ash") }).ok).toBe(true);
  expect(go("ash", `${inKitchen.room}/${inKitchen.place}`).ok).toBe(true);
  const ash = core.apply("jo", { op: "overview" }).walkers.find((w: any) => w.name === "ash");
  expect(ash).toMatchObject({ at: inKitchen, steps: 0, trail: [] });
  go("wren", "river/north-end");
  const rows = walkersOf(core.rules, WALKS, core.trails);
  expect(rows.find((r) => r.actor === "wren")).toEqual({ actor: "wren", room: "river", place: "north-end", steps: 1, trail: [S("river/bank")] });
  const behind = rows.find((r) => r.actor === "ash")!;
  expect(behind.behind).toBe("kitchen");
  expect("steps" in behind || "trail" in behind).toBe(false);
});

test("the page's own list of who is here keeps the two fields (a visitor's page draws from it)", async () => {
  const { core, go } = world();
  go("wren", "river/north-end"); go("wren", "river/bank");
  const ask = (op: string) => core.apply("ellis", { op });
  const walker = { where: () => ask("where").where, company: () => ask("company").company, nearby: () => ask("nearby").nearby, calls: () => ask("calls").calls };
  const a = await arrive({ walks: WALKS, walker: walker as any, since: null });
  const page = forPage(a, null) as any;
  expect(page.ok).toBe(true);
  const wren = page.here.find((c: any) => c.name === "wren");
  expect(wren).toMatchObject({ asleep: false, trail: [S("river/bank"), S("river/north-end")] });
  expect("steps" in wren).toBe(false);
});

test("whoever stands with you shows only how they crossed this room: nothing of where in the house they were before", () => {
  const t = new Trails();
  for (const at of ["river/bank", "halls/a", "halls/b", "kitchen/north-door", "kitchen/table", "kitchen/stove"]) t.note(seenAt([{ name: "wren", at }]));
  expect(t.of("wren").trail).toHaveLength(5);                                             // the household's overview has the whole way
  expect(t.near("wren")).toEqual([S("kitchen/north-door"), S("kitchen/table")]);           // a companion at the stove has the kitchen's part
  t.note(seenAt([{ name: "wren", at: "halls/b" }]));
  expect(t.near("wren")).toEqual([]);                                                     // just stepped out of the kitchen: she came through that door, and that's all
  expect(t.near("nobody")).toEqual([]);
});
