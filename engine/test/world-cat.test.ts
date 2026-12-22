import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import cat, { ID, PET_FORGET_MS } from "../src/world/kinds/cat.ts";
import { intent } from "../src/world/intent.ts";

// Cinder as a kind in the world. Her rules are interaction/cat.ts and its own tests; these pin how she sits in the world:
// she comes in only when told, she's seen only by looking from her own room, a look never moves her, a pet reaches only where she is
// and counts as an act, and her row never keeps a name past what the root allows a mob (a pet for 3 minutes, a "seen" for today).

const WALKS = baseHouse({}).walks;
const T0 = new Date(2026, 10, 3, 8, 0, 0).getTime(); // a fixed morning, local time, as her days are
const MIN = 60_000, HOUR = 60 * MIN;
const HOMES = { wren: "river/bank", ellis: "commons/middle", ash: "kitchen/north-door", jo: "commons/entry" };

const seedBefore = process.env.COMMONS_WORLD_CINDER;
const open: WorldCore[] = [];
const made: string[] = [];
afterEach(() => {
  if (seedBefore === undefined) delete process.env.COMMONS_WORLD_CINDER; else process.env.COMMONS_WORLD_CINDER = seedBefore;
  for (const c of open.splice(0)) { try { c.close(); } catch {} }
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function world(o: { kinds?: Kind[]; seed?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "world-cat-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: HOMES }));
  if (o.seed) process.env.COMMONS_WORLD_CINDER = "seed"; else delete process.env.COMMONS_WORLD_CINDER;
  const clock = { t: T0 };
  const logs: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, now: () => clock.t, kinds: o.kinds ?? [cat], log: (l) => logs.push(l) });
  open.push(core);
  const advance = (ms: number) => { const target = clock.t + ms; core.advanceTo(target); clock.t = target; };
  const seen = (n: string) => { const e = core.entity(n)!; return { rev: e.rev, acts: e.acts }; };
  const look = (n: string) => { const w = core.rules.where(n)!.at; return core.describeFor(n, w).filter((d) => d.id === ID).map((d) => d.words)[0]; };
  return { core, clock, logs, advance, seen, look };
}

test("she comes into a world only when told: no seed, no cat; told, she's by the front door", () => {
  expect(world().core.entity(ID)).toBeNull();
  const { core, advance } = world({ seed: true });
  advance(0);
  expect(core.entity(ID)).toMatchObject({ id: ID, kind: "mob", room: "commons", place: "entry" });
});

test("a world that has her, opened with COMMONS_WORLD_CINDER=off, goes on without her; opened again without it, she's where she was", () => {
  const { core, advance, look, seen } = world({ seed: true });
  advance(0);
  const before = core.entity(ID)!, due = before.data.next_at as number;
  process.env.COMMONS_WORLD_CINDER = "off";
  expect(look("jo")).toBeUndefined();
  expect(core.apply("jo", { op: "pet" }, { seen: seen("jo") })).toMatchObject({ ok: true, here: false });
  advance(due - T0 + 12 * HOUR); // past her step, and most of a day more
  expect(core.entity(ID)!).toMatchObject({ room: before.room, place: before.place, data: { next_at: due } });
  process.env.COMMONS_WORLD_CINDER = "seed";
  expect(look("jo")).toContain("Cinder");
  core.start(); advance(1000); // the next opening: her step, long due, is taken
  expect(core.entity(ID)!.data.next_at as number).toBeGreaterThan(due);
});

test("seen by being there: her whole line at her place once a day, where she is from elsewhere in her room, nothing from another room", () => {
  const { core, advance, look } = world({ seed: true });
  advance(0);
  expect(look("jo")).toContain("Cinder, the house cat (fog-grey");
  expect(look("jo")).not.toContain("fog-grey"); // told her looks today already
  expect(look("ellis")).toMatch(/^Cinder is .*\.$/);
  expect(look("ash")).toBeUndefined();
  expect(core.entity(ID)!.data.seen).toEqual({ jo: new Date(T0).toLocaleDateString("en-CA") });
});

test("a look never moves her: with her step overdue, a look leaves her where her row is and her step still due", () => {
  const { core, advance, look, clock } = world({ seed: true });
  advance(0);
  const due = core.entity(ID)!.data.next_at as number;
  clock.t = due + 2 * HOUR; // the loop hasn't run: her step is overdue
  look("jo");
  const after = core.entity(ID)!;
  expect([after.room, after.place, after.data.next_at]).toEqual(["commons", "entry", due]);
});

test("a pet reaches only where she is, counts as an act, and a retried one with an old seen is refused", () => {
  const { core, advance, seen } = world({ seed: true });
  advance(0);
  const away = core.apply("ellis", { op: "pet" }, { seen: seen("ellis") });
  expect(away).toMatchObject({ ok: true, here: false });
  const s = seen("jo");
  const r = core.apply("jo", { op: "pet" }, { seen: s });
  expect([r.ok, r.here]).toEqual([true, true]);
  expect(core.entity("jo")!.acts).toBe(s.acts + 1);
  expect(core.apply("jo", { op: "pet" }, { seen: s })).toMatchObject({ ok: false, stale: true });
});

test("her row forgets on her own clock: a pet after 3 minutes, a 'seen' at the day's turn, with nobody asking", () => {
  const { core, advance, look, seen } = world({ seed: true });
  advance(0);
  look("jo");
  core.apply("jo", { op: "pet" }, { seen: seen("jo") });
  const pet = core.entity(ID)!.data.last_pet;
  if (core.entity(ID)!.room === "commons") expect(pet).toMatchObject({ by: "jo" }); // she may have left, and a pet that moved her still counts
  advance(PET_FORGET_MS + 1);
  expect(core.entity(ID)!.data.last_pet).toBeNull();
  advance(24 * HOUR);
  expect(core.entity(ID)!.data.seen).toEqual({});
});

test("a closed door stops her: a week of her own choices never takes her into a room whose owner has shut it", () => {
  const { core, advance } = world({ seed: true });
  advance(0);
  expect(core.rules.close("wren", core.rules.where("wren")!).ok).toBe(true);
  const rooms = new Set<string>();
  for (let i = 0; i < 7 * 24 * 4; i++) { advance(15 * MIN); rooms.add(core.entity(ID)!.room!); }
  expect(rooms.has("river")).toBe(false);
  expect(rooms.size).toBeGreaterThan(2); // and she did go places
});

test("her coming and going is seen by whoever's awake where she was or goes, and it rides along", () => {
  const { core, advance } = world({ seed: true });
  advance(0);
  const wake = () => core.apply("jo", { op: "notice", from: core.rules.where("jo") });
  wake();
  for (let i = 0; i < 7 * 24 * 4 && core.entity(ID)!.place === "entry" && core.entity(ID)!.room === "commons"; i++) { advance(15 * MIN); wake(); }
  expect(core.entity(ID)!.place === "entry" && core.entity(ID)!.room === "commons").toBe(false); // she went somewhere
  expect(core.told("jo").filter((t) => t.event.world.who === ID).map((t) => [t.event.world.kind, t.ring])).toContainEqual(["left", false]);
});

test("a seat's own tool counts as its look for her once-a-day line, his page too, and a browser only reads", async () => {
  const { core, advance } = world({ seed: true });
  advance(0);
  const line = async (route: string) => ((await intent(core, "jo", { verb: "look", route }, null)).view.here as any[]).find((d) => d.id === ID)?.words as string;
  expect(await line("browser")).toContain("fog-grey");
  expect(await line("browser")).toContain("fog-grey"); // a browser's look writes nothing of hers
  expect(await line("tool")).toContain("fog-grey"); // visit --as: said whole once
  expect(await line("tool")).not.toContain("fog-grey");
  expect(await line("window")).not.toContain("fog-grey");
});
