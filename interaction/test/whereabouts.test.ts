import { baseHouse, baseHouseAt } from "../base-house.ts";
import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { IDLE_MIN, StandInWhereabouts, type Spot, type Walker, type Where } from "../whereabouts.ts";
import { StandInReach } from "../reach.ts";

// On foot. The cases: once
// you exist you're always somewhere, your own room until you step, with no coming onto the world elsewhere and no stepping off
// it; an accepted step follows a real neighbour edge; another walker at that place can find me; a refused or repeated request
// doesn't move me twice; what you learn of others is only relative to where you are; a body stays where it was left and falls
// asleep there. This store is a stand-in: its walker's name is typed, never evidence.

const WALKS = baseHouse({}).walks;
const tool = join(import.meta.dir, "..", "..", "tools", "visit.ts");
const T0 = Date.parse("2026-11-02T17:40:00Z");
const dir = () => mkdtempSync(join(tmpdir(), "where-"));
const fresh = () => join(dir(), "whereabouts.json");
// The test walkers' homes, as the world's own data: a, b and c live at the foot of the climb; d lives up on the first turn;
// e lives on the island's shingle, where the only way is back aboard, out of the walked world; f's room is the trailhead.
const HOMES = join(dir(), "homes.json");
writeFileSync(HOMES, JSON.stringify({ homes: { a: "ridge/under-conifers", b: "ridge/under-conifers", c: "ridge/under-conifers", d: "ridge/first-turn", e: "island/shingle", f: "trailhead/gap", constructor: "ridge/wash" } }));
function world(file = fresh()) {
  const clock = { t: T0 };
  return { w: new StandInWhereabouts(file, WALKS, () => clock.t, HOMES), clock, file };
}
const S = (place: string, room = "ridge") => ({ room, place });
// "From this place, as the world has me now": the honest request. A stale or replayed one is built by keeping an old where().
const W = (w: Walker, place: string, room = "ridge"): Where => ({ at: S(place, room), rev: w.where()?.rev ?? 0 });
const wake = (w: Walker, at: Spot, there: Spot) => {
  expect(w.step({ at, rev: w.where()!.rev }, there).ok).toBe(true);
  expect(w.step({ at: there, rev: w.where()!.rev }, at).ok).toBe(true);
};
function visit(file: string, ...args: string[]) {
  const r = Bun.spawnSync(["bun", tool, ...args], { env: { ...process.env, MARKS_FILE: `${file}.marks`, REACH_DIR: `${file}.air`, WHEREABOUTS_FILE: file, WHEREABOUTS_HOMES: HOMES, VISIT_NOW: String(T0) } });
  return { code: r.exitCode, out: r.stdout.toString() };
}

test("once you exist you're always somewhere: at home, asleep, until you step", () => {
  const { w } = world();
  const a = w.walker("a");
  expect(a.here()).toEqual(S("under-conifers"));
  expect(w.walker("d").here()).toEqual(S("first-turn"));
  expect(w.awake()).toEqual([]); // nobody has acted yet
  expect(a.step(W(a, "under-conifers"), S("first-turn")).ok).toBe(true);
  expect(a.here()).toEqual(S("first-turn"));
  expect(w.awake()).toEqual(["a"]);
});

test("there's no coming onto the world elsewhere and no stepping off it: the walker has no such acts", () => {
  const { w } = world();
  const a: any = w.walker("a");
  expect(a.enter).toBeUndefined();
  expect(a.leave).toBeUndefined();
});

test("a name with no home has no body; a name that isn't plain is no walker", () => {
  const { w } = world();
  const z = w.walker("zed");
  expect(z.here()).toBeNull();
  expect(z.step(W(z, "under-conifers"), S("first-turn")).ok).toBe(false);
  for (const odd of ["__proto__", "toString", "hasOwnProperty", "A", "a b"]) {
    expect(w.walker(odd).here()).toBeNull();
    expect(w.walker(odd).step(W(w.walker(odd), "under-conifers"), S("first-turn")).ok).toBe(false);
  }
  // a plain name that happens to be an object's own word is just a walker, with nothing of the object's leaking in
  expect(w.walker("constructor").here()).toEqual(S("wash"));
  expect(w.walker("constructor").step(W(w.walker("constructor"), "wash"), S("first-turn")).ok).toBe(true);
  expect(w.walker("constructor").here()).toEqual(S("first-turn"));
});

test("an accepted step follows a real neighbour edge; any other is refused and moves nothing", () => {
  const { w } = world();
  const a = w.walker("a");
  expect(a.step(W(a, "under-conifers"), S("catwalk")).ok).toBe(false);
  expect(a.step(W(a, "under-conifers"), S("nowhere")).ok).toBe(false);
  expect(a.here()).toEqual(S("under-conifers"));
  expect(a.step(W(a, "under-conifers"), S("first-turn")).ok).toBe(true);
  expect(a.here()).toEqual(S("first-turn"));
});

test("a way into another walk is a neighbour edge too", () => {
  const { w } = world();
  const a = w.walker("a");
  expect(a.step(W(a, "under-conifers"), S("trees", "trailhead")).ok).toBe(true);
  expect(a.here()).toEqual(S("trees", "trailhead"));
});

test("a repeated or stale request doesn't move me twice", () => {
  const { w } = world();
  const a = w.walker("a");
  expect(a.step(W(a, "under-conifers"), S("first-turn")).ok).toBe(true);
  expect(a.step(W(a, "under-conifers"), S("first-turn")).ok).toBe(false);
  expect(a.step(W(a, "under-conifers"), S("wash")).ok).toBe(false);
  expect(a.here()).toEqual(S("first-turn"));
});

test("where() says where your last move left from: nothing before you've moved, kept by a look, set by a step or a call", () => {
  const { w } = world();
  const a = w.walker("a"), d = w.walker("d");
  expect(a.where()!.from).toBeNull();
  a.step(a.where()!, S("first-turn"));
  expect(a.where()!.from).toEqual(S("under-conifers"));
  a.notice(a.where()!);
  expect(a.where()!.from).toEqual(S("under-conifers"));
  wake(d, S("first-turn"), S("wash"));
  a.step(a.where()!, S("wash"));
  const c = d.call("a");
  a.answer((c as any).id);
  expect(a.where()).toMatchObject({ at: S("first-turn"), from: S("wash") });
});

test("a request replayed after I've come back is stale, and moves nothing (A to B, B to A, then the old A to B)", () => {
  const { w } = world();
  const a = w.walker("a");
  const asked = a.where()!; // the original request is asked from here, as the world had me then
  expect(a.step(asked, S("first-turn")).ok).toBe(true);
  expect(a.step(a.where()!, S("under-conifers")).ok).toBe(true);
  const replay = a.step(asked, S("first-turn"));
  expect(replay.ok).toBe(false);
  expect(a.here()).toEqual(S("under-conifers"));
});

test("another walker at my place finds me, and `here` and company agree", () => {
  const { w } = world();
  const a = w.walker("a"), b = w.walker("b"), d = w.walker("d");
  wake(a, S("under-conifers"), S("first-turn"));
  expect(b.company()).toEqual([{ name: "a", asleep: false }, { name: "c", asleep: true }]);
  b.step(W(b, "under-conifers"), S("first-turn"));
  expect(b.company()).toEqual([{ name: "d", asleep: true }]);
  expect(d.company()).toEqual([{ name: "b", asleep: false }]);
  expect(a.company().map((c) => c.name)).toEqual(["c"]);
});

test("company is only ever my own place: from two steps off I learn no names", () => {
  const { w } = world();
  const a = w.walker("a"), b = w.walker("b");
  a.step(W(a, "under-conifers"), S("first-turn"));
  a.step(W(a, "first-turn"), S("wash"));
  expect(b.company().map((c) => c.name)).toEqual(["c"]); // a is two steps on, and d is a step on: neither is named
});

test("nearby is a count one step away, never a name: through an open doorway too, through a closed door nothing", () => {
  const { w } = world();
  const a = w.walker("a"), b = w.walker("b"), c = w.walker("c"), f = w.walker("f");
  a.step(a.where()!, S("first-turn"));
  const heard = b.nearby();
  expect(heard).toEqual([{ spot: S("first-turn"), awake: 1 }, { spot: S("trees", "trailhead"), awake: 0 }, { spot: S("west-gate", "grounds"), awake: 0 }]); // d asleep makes no sound; the gate is the public way down
  expect(JSON.stringify(heard)).not.toMatch(/"a"|"d"/);
  c.step(c.where()!, S("trees", "trailhead"));
  expect(b.nearby()).toEqual([{ spot: S("first-turn"), awake: 1 }, { spot: S("trees", "trailhead"), awake: 1 }, { spot: S("west-gate", "grounds"), awake: 0 }]); // c, through the open doorway
  f.close(f.where()!);
  expect(b.nearby()).toEqual([{ spot: S("first-turn"), awake: 1 }, { spot: S("west-gate", "grounds"), awake: 0 }]); // the trailhead's door is shut: nothing of it, not even the place; the public gate below stays
});

test("a body stays where it was left and falls asleep there; a sleeper can be met but makes no sound", () => {
  const { w, clock } = world();
  const a = w.walker("a"), b = w.walker("b"), c = w.walker("c");
  a.step(W(a, "under-conifers"), S("first-turn"));
  clock.t += (IDLE_MIN + 1) * 60_000;
  expect(a.here()).toEqual(S("first-turn"));
  expect(b.nearby()).toEqual([{ spot: S("first-turn"), awake: 0 }, { spot: S("trees", "trailhead"), awake: 0 }, { spot: S("west-gate", "grounds"), awake: 0 }]);
  c.step(W(c, "under-conifers"), S("first-turn"));
  expect(c.company()).toEqual([{ name: "a", asleep: true }, { name: "d", asleep: true }]);
  wake(a, S("first-turn"), S("wash"));
  expect(c.company()).toEqual([{ name: "a", asleep: false }, { name: "d", asleep: true }]);
});

test("only an accepted act keeps you awake; a refused one doesn't", () => {
  const { w, clock } = world();
  const a = w.walker("a"), b = w.walker("b");
  wake(a, S("under-conifers"), S("first-turn"));
  clock.t += (IDLE_MIN + 1) * 60_000;
  expect(a.step(W(a, "under-conifers"), S("catwalk")).ok).toBe(false);
  expect(b.company()).toEqual([{ name: "a", asleep: true }, { name: "c", asleep: true }]);
});

test("a deliberate act where you stand keeps you awake, moves nothing, and leaves your revision alone; a stale one is refused", () => {
  const { w, clock } = world();
  const a = w.walker("a"), b = w.walker("b");
  const was = a.where()!;
  clock.t += (IDLE_MIN + 1) * 60_000;
  expect(a.notice(a.where()!).ok).toBe(true);
  expect(a.where()).toEqual(was);
  expect(b.company()).toEqual([{ name: "a", asleep: false }, { name: "c", asleep: true }]);
  const old = a.where()!;
  a.step(a.where()!, S("first-turn"));
  expect(a.notice(old).ok).toBe(false);
});

test("visit --as look keeps you awake where you stand", () => {
  const f = fresh();
  visit(f, "--as", "a", "look", "the conifers");
  expect(world(f).w.awake()).toEqual(["a"]);
});

test("a call made at the door reaches the one called, told from inside the world (afterCall), not by the caller", () => {
  const f = fresh();
  const air = `${f}.air`;
  const stop = new StandInReach(air).listen("d", () => {});
  const r = visit(f, "--as", "a", "call", "d");
  stop();
  expect(r.code).toBe(0);
  const heard = readFileSync(join(air, "d.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  expect(heard).toEqual([{ kind: "called", who: "a" }]);
});

test("a refused look, press or do isn't an act: it doesn't keep you awake", () => {
  const f = fresh();
  for (const tried of [["look", "a unicorn"], ["press", "anything"], ["do", "a cartwheel"]]) {
    expect(visit(f, "--as", "a", ...tried).code).toBe(2);
  }
  expect(world(f).w.awake()).toEqual([]);
});

test("awake is names only, never places", () => {
  const { w } = world();
  wake(w.walker("b"), S("under-conifers"), S("first-turn"));
  wake(w.walker("a"), S("under-conifers"), S("first-turn"));
  expect(w.awake()).toEqual(["a", "b"]);
});

// POSIX group/world mode bits don't exist on Windows (statSync reports 0o666 for every writable file).
test.skipIf(process.platform === "win32")("the stand-in's one shared file stays readable and writable by every seat, whoever wrote it last", () => {
  const { w, file } = world();
  w.walker("a").step(W(w.walker("a"), "under-conifers"), S("first-turn"));
  expect(statSync(file).mode & 0o066).toBe(0o060); // group read and write; nothing for the world at large
});

test("every accepted step is seen once, inside its own lock, with its quiet flag; a refused one isn't seen", () => {
  const { w } = world();
  const seen: any[] = [];
  w.rules.onStep((s) => seen.push(s));
  const a = w.walker("a");
  a.step(W(a, "under-conifers"), S("catwalk"));
  expect(seen).toEqual([]);
  a.step(W(a, "under-conifers"), S("first-turn"), { quiet: true });
  a.step(W(a, "first-turn"), S("wash"));
  expect(seen.map((s) => [s.actor, s.from.place, s.to.place, s.quiet])).toEqual([["a", "under-conifers", "first-turn", true], ["a", "first-turn", "wash", false]]);
});

test("a step tells the world who it left and who it joined, the awake ones only, worked out inside the lock", () => {
  const { w } = world();
  const seen: any[] = [];
  w.rules.onStep((s) => seen.push(s));
  const a = w.walker("a"), b = w.walker("b"), d = w.walker("d");
  wake(b, S("under-conifers"), S("first-turn")); // b awake at the foot; c asleep there; d asleep at the first turn
  seen.length = 0;
  a.step(a.where()!, S("first-turn"));
  expect(seen.map((x) => [x.left, x.joined])).toEqual([[["b"], []]]);
  wake(d, S("first-turn"), S("wash"));
  seen.length = 0;
  b.step(b.where()!, S("first-turn"));
  expect(seen.map((x) => [x.left, x.joined])).toEqual([[[], ["a", "d"]]]);
});

test("a door: its owner closes it from inside; a step in from another room is refused, and the owner can always come home", () => {
  const { w } = world();
  const f = w.walker("f"), a = w.walker("a");
  const go = (x: Walker, place: string, room = "trailhead") => x.step(x.where()!, S(place, room));
  expect(go(a, "trees").ok).toBe(true); // the trailhead's door is open, so a walks in
  expect(a.close(a.where()!).ok).toBe(false); // but it isn't a's room to close
  expect(go(a, "under-conifers", "ridge").ok).toBe(true);
  expect(f.close(f.where()!).ok).toBe(true); // f, at home, closes its own door
  const shut = go(a, "trees");
  expect(shut.ok).toBe(false);
  expect((shut as any).why).toContain("the door's closed; you can knock");
  expect(a.here()).toEqual(S("under-conifers"));
  for (const p of ["cairn", "trees"]) expect(go(f, p).ok).toBe(true); // inside its own room, f moves freely
  expect(go(f, "under-conifers", "ridge").ok).toBe(true); // and out
  expect(go(f, "trees").ok).toBe(true); // and home again, through its own closed door
  expect(f.open(f.where()!).ok).toBe(true);
  expect(go(a, "trees").ok).toBe(true);
});

test("isClosed reads a room's door from the world, for what moves by the world's doors without being a walker (Cinder)", () => {
  const { w } = world();
  const rules = (w as any).rules as import("../whereabouts.ts").Rules;
  const f = w.walker("f");
  expect(rules.isClosed("trailhead")).toBe(false);
  expect(f.close(f.where()!).ok).toBe(true);
  expect(rules.isClosed("trailhead")).toBe(true);
  expect(rules.isClosed("ridge")).toBe(false);
  for (const odd of ["__proto__", "constructor", "nowhere"]) expect(rules.isClosed(odd)).toBe(false);
  expect(f.open(f.where()!).ok).toBe(true);
  expect(rules.isClosed("trailhead")).toBe(false);
});

test("a door closes only from inside the room, and only by choice: being away doesn't close it", () => {
  const { w } = world();
  const f = w.walker("f"), a = w.walker("a");
  for (const p of ["cairn", "trees"]) f.step(f.where()!, S(p, "trailhead"));
  expect(f.step(f.where()!, S("under-conifers")).ok).toBe(true);
  expect(f.close(f.where()!).ok).toBe(false); // f is out on the climb, which isn't f's room
  expect(a.step(a.where()!, S("trees", "trailhead")).ok).toBe(true);
});

test("if a watcher can't record a step, the step doesn't happen, and says why", () => {
  const { w } = world();
  w.rules.onStep(() => { throw new Error("the wear file is full"); });
  const a = w.walker("a");
  const r = a.step(a.where()!, S("first-turn"));
  expect(r.ok).toBe(false);
  expect((r as any).why).toContain("the wear file is full");
  expect(a.here()).toEqual(S("under-conifers"));
  expect(a.where()!.rev).toBe(0);
});

test("afterStep runs once the step is written, sees it true, and can't fail it", () => {
  const { w } = world();
  const a = w.walker("a");
  const saw: any[] = [];
  w.rules.afterStep((s) => saw.push([s.actor, w.walker("a").here()]));
  w.rules.afterStep(() => { throw new Error("nobody was listening"); });
  const r = a.step(a.where()!, S("first-turn"));
  expect(r.ok).toBe(true);
  expect(a.here()).toEqual(S("first-turn"));
  expect(saw).toEqual([["a", S("first-turn")]]); // by the time it's told, it's true
  expect(a.step(a.where()!, S("catwalk")).ok).toBe(false);
  expect(saw.length).toBe(1); // a refused step is never told
});

test("a call can't bring you through a closed door that isn't the caller's; the room's own can call you in", () => {
  const { w } = world();
  const f = w.walker("f"), a = w.walker("a"), b = w.walker("b");
  a.step(a.where()!, S("trees", "trailhead")); // a, a guest, walks into f's room while it's open
  f.close(f.where()!);
  const fromGuest = a.call("b");
  expect(fromGuest.ok).toBe(true);
  const r = b.answer((fromGuest as any).id);
  expect(r.ok).toBe(false);
  expect(b.here()).toEqual(S("under-conifers"));
  const fromOwner = f.call("b");
  expect(b.answer((fromOwner as any).id).ok).toBe(true); // the owner invites b in
  expect(b.here()).toEqual(S("gap", "trailhead"));
});

test("an answered call is told like a step (afterStep, via call), and leaves no wear (no onStep)", () => {
  const { w } = world();
  const wear: any[] = [], told: any[] = [];
  w.rules.onStep((s) => wear.push(s));
  w.rules.afterStep((s) => told.push([s.actor, s.via, s.to.place, s.joined]));
  const a = w.walker("a"), d = w.walker("d");
  wake(d, S("first-turn"), S("wash"));
  wear.length = 0; told.length = 0;
  const c = d.call("a");
  expect(a.answer((c as any).id).ok).toBe(true);
  expect(wear).toEqual([]);
  expect(told).toEqual([["a", "call", "first-turn", ["d"]]]);
});

test("look is everything you'd learn standing still, from one read of the world, agreeing with the reads one by one", () => {
  const { w } = world();
  const a = w.walker("a"), b = w.walker("b");
  wake(a, S("under-conifers"), S("first-turn"));
  const c = a.call("b");
  const reads: string[] = [];
  const rules: any = w.rules, real = rules.read.bind(rules);
  rules.read = () => { reads.push("read"); return real(); };
  const seen = b.look();
  expect(reads.length).toBe(1);
  rules.read = real;
  expect(seen).toEqual({ where: b.where(), company: b.company(), nearby: b.nearby(), calls: b.calls() });
  expect(seen.calls.map((p) => p.id)).toEqual([(c as any).id]);
});

test("afterCall tells of a recorded call, who and whom, never where, and can't fail it; a refused call isn't told", () => {
  const { w } = world();
  const told: any[] = [];
  w.rules.afterCall((c) => told.push(c));
  w.rules.afterCall(() => { throw new Error("nobody listening"); });
  const a = w.walker("a");
  const r = a.call("d");
  expect(r.ok).toBe(true);
  expect(told).toEqual([{ caller: "a", recipient: "d", id: (r as any).id, expires: (r as any).expires }]);
  expect(JSON.stringify(told)).not.toContain("conifers");
  expect(a.call("zed").ok).toBe(false);
  expect(told.length).toBe(1);
});

test("the stand-in says what it is: a typed name, not a verified one", () => {
  const { w } = world();
  expect(w.walker("a").verified).toBe(false);
  expect(() => w.walker()).toThrow();
});

// visit as yourself (--as) against reading (--at): the file is a guidebook; presence is only written by a step from where you
// are, and who's there reaches you only by being there.

test("visit --as walks: you're where the world says, a step goes by a named way, and the world keeps it", () => {
  const f = fresh();
  const home = visit(f, "--as", "a");
  expect(home.code).toBe(0);
  expect(home.out).toContain("Under the conifers");
  expect(home.out).toContain("stand-in, unverified");
  const r = visit(f, "--as", "a", "go", "on up the trail");
  expect(r.code).toBe(0);
  expect(r.out).toContain("At the first turn");
  expect(world(f).w.walker("a").here()).toEqual(S("first-turn"));
  expect(visit(f, "--as", "a", "go", "up the tower's stairs").code).toBe(2);
  expect(world(f).w.walker("a").here()).toEqual(S("first-turn"));
  expect(visit(f, "ridge", "--as", "a").code).toBe(0); // naming the walk you're on is fine
  expect(visit(f, "trailhead", "--as", "a").code).toBe(2); // naming another isn't: walk there
});

test("visit --as can't enter or leave; the ways out of the walked world are refused", () => {
  const f = fresh();
  expect(visit(f, "--as", "a", "enter").code).toBe(2);
  expect(visit(f, "--as", "a", "leave").code).toBe(2);
  expect(world(f).w.walker("a").here()).toEqual(S("under-conifers"));
});

test("a way out of the walked world is refused, with the reason, and moves nothing", () => {
  const f = fresh();
  const r = visit(f, "--as", "e", "go", "back aboard");
  expect(r.code).toBe(2);
  expect(r.out).toContain("leads out of the walked world");
  expect(world(f).w.walker("e").here()).toEqual(S("shingle", "island"));
});

test("as yourself you can look where you stand", () => {
  const r = visit(fresh(), "--as", "a", "look", "the conifers");
  expect(r.code).toBe(0);
  expect(r.out.length).toBeGreaterThan(10);
});

test("visit --as shows who else is at your place; visit --at shows no one and writes nothing", () => {
  const f = fresh();
  visit(f, "--as", "a", "go", "on up the trail");
  visit(f, "--as", "a", "go", "back down the trail");
  const met = visit(f, "--as", "b");
  expect(met.out).toContain("Here with you: a.");
  expect(met.out).toContain("Asleep here: c.");
  const before = readFileSync(f, "utf8");
  const read = visit(f, "ridge", "--at", "under-conifers");
  expect(read.code).toBe(0);
  expect(read.out).not.toContain("Here with you");
  expect(read.out).not.toContain("Asleep here");
  expect(readFileSync(f, "utf8")).toBe(before);
});

test("what's live at a place reaches only someone there: --at reads the place and the light, never a feed's line", () => {
  const live = dir();
  writeFileSync(join(live, "ridge.json"), JSON.stringify({ lines: [{ words: "The notebook in the tin box has two names in it.", source: "the trail's register",
    observed_at: new Date(T0 - 60_000).toISOString(), places: ["first-turn"], stale_min: 999999, layers: ["walk"] }] }));
  const read = Bun.spawnSync(["bun", tool, "ridge", "--at", "first-turn"], { env: { ...process.env, VISIT_LIVE: live, VISIT_NOW: String(T0) } }).stdout.toString();
  expect(read).toContain("At the first turn");
  expect(read).toContain("The light:");
  expect(read).not.toContain("tin box");
  const f = fresh();
  const walked = Bun.spawnSync(["bun", tool, "--as", "d"], { env: { ...process.env, VISIT_LIVE: live, VISIT_NOW: String(T0), WHEREABOUTS_FILE: f, WHEREABOUTS_HOMES: HOMES } }).stdout.toString();
  expect(walked).toContain("tin box"); // d lives at the first turn: standing there, it's heard
});

test("--at and --as together are refused: reading isn't being there", () => {
  expect(visit(fresh(), "ridge", "--as", "a", "--at", "catwalk").code).toBe(2);
});

test("a name with no home has no body to walk", () => {
  const r = visit(fresh(), "--as", "zed");
  expect(r.code).toBe(2);
  expect(r.out).toContain("no room");
});

test("whereabouts reads household/room-renames.json beside COMMONS_HOUSE when base room-renames.json is empty", () => {
  const root = dir();
  const baseWalks = baseHouseAt(root).walks;
  const baseDir = join(root, "base");
  const houseDir = join(root, "household");
  mkdirSync(baseWalks, { recursive: true });
  mkdirSync(baseDir, { recursive: true });
  mkdirSync(houseDir, { recursive: true });

  writeFileSync(join(baseDir, "room-renames.json"), JSON.stringify({ about: "empty base", renames: {} }));
  writeFileSync(join(baseWalks, "after-rain.json"), JSON.stringify({
    room: "after-rain",
    start: "window-seat",
    places: { "window-seat": { name: "The window seat", words: "Rain on glass.", ways: {} } },
  }));
  const houseFile = join(houseDir, "house.json");
  writeFileSync(houseFile, JSON.stringify({ household: {} }));
  writeFileSync(join(houseDir, "room-renames.json"), JSON.stringify({
    about: "household renames",
    renames: { birch: "after-rain" },
  }));
  const homesFile = join(houseDir, "homes.json");
  writeFileSync(homesFile, JSON.stringify({ homes: { wren: "birch/window-seat" } }));

  const prevHouse = process.env.COMMONS_HOUSE;
  process.env.COMMONS_HOUSE = houseFile;
  try {
    const w = new StandInWhereabouts(join(root, "whereabouts.json"), baseWalks, () => T0, homesFile);
    expect(w.walker("wren").here()).toEqual({ room: "after-rain", place: "window-seat" });
  } finally {
    if (prevHouse === undefined) delete process.env.COMMONS_HOUSE;
    else process.env.COMMONS_HOUSE = prevHouse;
  }
});
