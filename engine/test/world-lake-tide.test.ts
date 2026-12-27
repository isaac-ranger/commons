import { atSea, home as at } from "../../interaction/test/at-sea.ts";
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOUR, MIN, SEEN_FROM, alone, fresh, look, risesBetween } from "../../interaction/lake-tide.ts";
import { WorldCore, type Kind } from "../src/world/core.ts";
import kinds from "../src/world/kinds/index.ts";
import tide, { ID, WATCH_MS } from "../src/world/kinds/tide.ts";

atSea();

// The lake's tide in the world: one watch in the dory's walk; seen from the reach and the lake and from nowhere else; what a
// look finds is told once, and the same to whoever comes up with you; a look that only reads uses nothing up; coming there awake ends the
// quiet without a look; and it wakes only while somebody awake is out there.

const T0 = at(12, 24, 9, 1); // 9:01 on Christmas Eve morning, the water three fingers down from the night's top
const REEDS = "The reed stems at the lake's mouth are dark and wet three fingers above the water, from a high water nobody saw. It's on its way back up.";
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) try { c.close(); } catch {} for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(homes: Record<string, string>, t0: number, more: Kind[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-tide-")); made.push(dir);
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes }));
  const clock = { t: t0 };
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: () => clock.t, kinds: [tide, ...more], log: () => {} });
  open.push(core);
  const go = (ms: number) => { core.advanceTo(clock.t + ms); clock.t += ms; };
  const said = (n: string, write = true) => core.describeFor(n, core.rules.where(n)!.at, { write }).filter((d) => d.kind === "lake-tide").map((d) => d.words);
  const step = (n: string, place: string) => core.apply(n, { op: "step", from: { at: core.rules.where(n)!.at, rev: core.entity(n)!.rev }, to: { room: "dory", place } } as never);
  go(0);
  return { core, clock, go, step, look: (n: string, write = true) => said(n, write)[0], lines: (n: string) => said(n, false).length, data: () => core.entity(ID)!.data, awake: (n: string) => core.awake(n) };
}

test("in the world: told once from the reach, the same to who comes up with you, nothing on a second look, and nothing at all from the jetty", () => {
  const w = world({ ellis: "dory/reach", birch: "dory/reach", wren: "dory/jetty", ash: "commons/entry" }, T0), { look, data, go, clock } = w;
  expect(w.core.entity(ID)).toMatchObject({ kind: "lake-tide", room: "dory", place: "lake" });
  expect(w.core.entity(`${ID}-at-reach`)).toMatchObject({ kind: "lake-tide", room: "dory", place: "reach" });
  expect(look("wren")).toBeUndefined(); expect(look("ash")).toBeUndefined();
  expect(data().looked_at ?? null).toBeNull();                       // a look from the jetty is not a look at the lake
  expect(look("ellis", false)).toBe(REEDS); expect(look("ellis", false)).toBe(REEDS);
  expect(w.lines("ellis")).toBe(1);                                  // one line, though two rows sit in the walk
  expect(data().looked_at ?? null).toBeNull();                       // nor is a look that only reads: it uses nothing up
  expect(look("ellis")).toBe(REEDS);
  expect(data()).toMatchObject({ looked_at: T0, quiet_to: T0, check_at: T0 + WATCH_MS }); // and it will look up again in two minutes, to see who's still out here
  go(20_000);
  expect(look("birch")).toBe(REEDS);                                 // two come up together
  expect(look("ellis")).toBeUndefined(); expect(look("birch")).toBeUndefined();
  go(3 * MIN);
  expect(data().heard).toEqual([]);                                  // the names went at its own next wake, with nobody looking
  expect(look("ellis")).toBeUndefined(); expect(look("birch", false)).toBeUndefined();
  // Nobody here has moved, so the world calls them asleep: the row stops waking, and the quiet begins at its last wake.
  const last = clock.t; go(22 * HOUR);                               // to seven on Christmas morning, past the night's top at 12:44
  expect(data()).toMatchObject({ looked_at: last, quiet_from: last + WATCH_MS, quiet_to: null, check_at: null });
  expect(look("birch")).toBe(REEDS.replace("It's on its way back up.", "It's still going down."));
  expect(data()).toMatchObject({ from: last, told_at: clock.t, told_quiet: [last + WATCH_MS, clock.t], heard: ["birch"] });
});

// A yard that has just read a calm clear day, so a ring can be said.
const calm = (at: number): Kind => ({ kind: "yard", seeds: () => [{ id: "yard", room: null, place: null, data: { reading: { condition: "sunny", temp_f: 50, wind_mph: 2, elevation: 20, observed_at: new Date(at).toISOString() } } }] });
const A_RISE = (() => { const day = risesBetween(at(12, 23, 9), at(12, 23, 15)); return day[Math.floor(day.length / 2)]!; })();

test("Birch's row, by ordinary steps: one rows out awake and never looks; twelve minutes on a second looks from the reach and is shown no ring", () => {
  const r = A_RISE, t0 = r.at - 12 * MIN, w = world({ first: "dory/pool", second: "dory/pool" }, t0, [calm(t0)]);
  expect(w.step("first", "reach")).toMatchObject({ ok: true }); expect(w.step("first", "lake")).toMatchObject({ ok: true });
  expect(w.awake("first")).toBe(true);
  expect(w.data()).toMatchObject({ quiet_to: t0, looked_at: null, check_at: t0 + WATCH_MS }); // the quiet ended at the step, with no look
  for (let n = 0; n < 12; n++) w.go(MIN);
  w.go(6_000);
  expect(w.awake("first")).toBe(true); expect(w.data()).toMatchObject({ quiet_to: t0, looked_at: null });
  expect(w.step("second", "reach")).toMatchObject({ ok: true });
  const said = w.look("second")!;
  expect(said).toContain("reed stems"); expect(said).not.toContain("ring");
  // Then they go: the second back to the pool, and the lake is still watched by the first; the first on into the cut, and the quiet begins.
  w.go(MIN); w.step("second", "pool"); expect(w.data().quiet_to).toBe(t0);
  w.go(MIN); const left = w.clock.t; w.step("first", "cut");
  expect(w.data()).toMatchObject({ quiet_from: left, quiet_to: null });
});

test("and with nobody out there first, the same look at the same second is shown the ring", () => {
  const r = A_RISE, t0 = r.at - 12 * MIN, w = world({ second: "dory/pool" }, t0, [calm(t0)]);
  for (let n = 0; n < 12; n++) w.go(MIN);
  w.go(6_000);
  w.step("second", "reach");
  expect(w.look("second")).toContain("a ring is spreading on the water, still small and sharp");
});

const ctxAt = (now: number, main: { data: Record<string, unknown> }, o: { here?: Record<string, string>; reading?: object } = {}) => ({
  now, set: (d: Record<string, unknown>) => { Object.assign(main.data, d); }, update: (_id: string, d: Record<string, unknown>) => { Object.assign(main.data, d); return { ok: true }; },
  here: () => Object.keys(o.here ?? {}),
  entity: (id: string) => (id === "yard" ? { data: o.reading ? { reading: o.reading } : {} } : id === ID ? main : { place: o.here?.[id] ?? null, data: {} }),
}) as never;
const rowOf = (data: Record<string, unknown>, place = "lake", id = ID) => ({ id, kind: "lake-tide", room: "dory", place, data }) as never;

test("its own hooks: a step to the reach or the lake ends the quiet; the last one leaving begins it; the jetty is neither; it stops waking when nobody's there", () => {
  const main = { data: {} as Record<string, unknown> }, feel = (place: string, kind: string, who: string, at: number, here: Record<string, string>) =>
    tide.onEvent!(rowOf(place === "lake" ? main.data : {}, place, place === "lake" ? ID : `${ID}-at-${place}`), { world: { kind, who } }, ctxAt(at, main, { here }));
  feel("reach", "arrived", "ellis", T0, { ellis: "reach" });
  expect(main.data).toMatchObject({ quiet_to: T0, quiet_from: null, looked_at: null, check_at: T0 + WATCH_MS });
  feel("reach", "left", "ellis", T0 + MIN, { ellis: "lake" }); feel("lake", "arrived", "ellis", T0 + MIN, { ellis: "lake" });
  expect(main.data).toMatchObject({ quiet_to: T0, quiet_from: null });           // reach to lake is still out there
  tide.onWake!(rowOf(main.data), ctxAt(T0 + 3 * MIN, main, { here: { ellis: "lake" } }));
  expect(main.data).toMatchObject({ quiet_to: T0, check_at: T0 + 3 * MIN + WATCH_MS });
  feel("lake", "left", "ellis", T0 + 4 * MIN, { ellis: "cut" });
  expect(main.data).toMatchObject({ quiet_from: T0 + 4 * MIN, quiet_to: null, check_at: T0 + 4 * MIN + WATCH_MS });
  tide.onWake!(rowOf(main.data), ctxAt(T0 + 6 * MIN, main, { here: { wren: "jetty" } }));
  expect(main.data).toMatchObject({ quiet_from: T0 + 4 * MIN, quiet_to: null, check_at: null }); // the jetty is no company, and it sleeps
  // Asleep over the oars: found at a wake with nobody awake, the quiet begins then.
  feel("lake", "arrived", "birch", T0 + HOUR, { birch: "lake" });
  tide.onWake!(rowOf(main.data), ctxAt(T0 + HOUR + 2 * MIN, main, {}));
  expect(main.data).toMatchObject({ quiet_from: T0 + HOUR + 2 * MIN, quiet_to: null, check_at: null });
  // Something that isn't a coming or going, or happens at no place of the lake's, is not heard.
  const before = JSON.stringify(main.data);
  tide.onEvent!(rowOf(main.data), { world: { kind: "said", who: "wren" } }, ctxAt(T0 + 2 * HOUR, main, { here: { wren: "lake" } }));
  tide.onEvent!(rowOf({}, "jetty", "x"), { world: { kind: "arrived", who: "wren" } }, ctxAt(T0 + 2 * HOUR, main, { here: { wren: "lake" } }));
  expect(JSON.stringify(main.data)).toBe(before);
  expect(tide.nextWake!(rowOf({ check_at: T0 + 5 }), T0)).toBe(T0 + 5); expect(tide.nextWake!(rowOf({}), T0)).toBeNull();
  expect(tide.nextWake!(rowOf({ check_at: T0 + 5 }, "reach", `${ID}-at-reach`), T0)).toBeNull();
});

test("the air is the yard's: a ring is said on a calm read day, and not in wind, in rain, or when nobody has read the weather", () => {
  const r = A_RISE, at = r.at + 6_000;
  const s = fresh(); look(s, "wren", r.at - 20 * MIN); alone(s, r.at - 20 * MIN);
  const say = (reading?: object, place = "lake", id = ID) => { const main = { data: structuredClone(s) as unknown as Record<string, unknown> }; return tide.describe!(rowOf(main.data, "lake", id), { who: "ellis", room: "dory", place }, ctxAt(at, main, { reading })); };
  const read = (wind_mph: number, condition = "sunny", mins = 20) => ({ condition, temp_f: 50, wind_mph, elevation: 6, observed_at: new Date(at - mins * MIN).toISOString() });
  expect(say(read(3))).toContain("a ring is spreading on the water");
  for (const said of [say(read(14)), say(read(3, "rainy")), say(read(3, "sunny", 121)), say(), say({ ...read(3), observed_at: "2026-21-23T00:15:00Z" })]) expect(said).toBeUndefined();
  expect(say(read(3), "pool")).toBeUndefined();
  expect(say(read(3), "lake", `${ID}-at-reach`)).toBeUndefined(); // the row at the reach only feels steps: it says nothing
});

test("it's in the mudlib, and everywhere it's seen from is somewhere the dory goes", () => {
  expect(kinds).toContain(tide);
  const places = Object.keys(JSON.parse(readFileSync(join(import.meta.dir, "../../godot/data/walk/dory.json"), "utf8")).places);
  for (const p of SEEN_FROM) expect(places).toContain(p);
  expect(tide.seeds!().map((s) => `${s.id}@${s.place}`).sort()).toEqual([`${ID}-at-reach@reach`, `${ID}@lake`]);
});
