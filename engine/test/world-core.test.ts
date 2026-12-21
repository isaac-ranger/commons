import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StandInMarks, FileMarks } from "../../interaction/marks.ts";
import { RuledWalker, Rules } from "../../interaction/whereabouts.ts";
import { WorldCore, CATCH_UP_PER_KIND, loadKinds, validateKinds, type Kind, type Told } from "../src/world/core.ts";
import { EngineMarks, EngineStore, openWorldDb } from "../src/world/store.ts";

// The world's core: apply is the one path, the outbox is written with the effect, and the world moves by
// itself on one loop. These pin what the root can't see from outside.

const WALKS = baseHouse({}).walks;
const KINDS = join(import.meta.dir, "..", "..", "interaction", "test", "engine-kinds");
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const MIN = 60_000;
const HOMES = { wren: "river/bank", ellis: "river/bank", ash: "kitchen/north-door", jo: "commons/porch" };

const open: WorldCore[] = [];
const made: string[] = [];
const tmp = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
// Leave nothing in /tmp: every suite that didn't filled it to the last inode.
afterEach(() => { for (const c of open.splice(0)) { try { c.close(); } catch {} } for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(o: { kinds?: Kind[]; realClock?: boolean; keepMs?: number; retryMs?: number; folder?: string; at?: number } = {}) {
  const dir = o.folder ?? tmp("world-core-");
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: HOMES }));
  const clock = { t: o.at ?? T0 };
  const logs: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, now: o.realClock ? Date.now : () => clock.t, realClock: o.realClock, kinds: o.kinds, log: (l) => logs.push(l), keepMs: o.keepMs, retryMs: o.retryMs });
  open.push(core);
  const advance = (ms: number) => { const target = clock.t + ms; core.advanceTo(target); clock.t = target; };
  const seen = (n: string) => { const e = core.entity(n)!; return { rev: e.rev, acts: e.acts }; };
  const go = (n: string, to: string, opts: { seen?: { rev: number; acts: number }; quiet?: boolean } = {}) => {
    const [room, place] = to.split("/");
    const w = core.rules.where(n)!;
    return core.apply(n, { op: "step", from: opts.seen ? { ...w, rev: opts.seen.rev } : w, to: { room, place }, quiet: !!opts.quiet }, { seen: opts.seen });
  };
  const fileTables = () => { const db = new Database(join(dir, "world", "world.db"), { readonly: true }); try { return { entities: db.query("SELECT * FROM entities").all() as any[], outbox: db.query("SELECT * FROM outbox").all() as any[] }; } finally { db.close(); } };
  return { core, clock, logs, advance, seen, go, dir, fileTables };
}
const until = async (ok: () => boolean, ms = 4000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await Bun.sleep(10); return ok(); };

test("apply runs the keeper's own laws: a way on moves you, a named place that isn't a way doesn't", () => {
  const { core, go } = world();
  expect(go("wren", "river/north-end").ok).toBe(true);
  expect(core.entity("wren")).toMatchObject({ room: "river", place: "north-end", rev: 1 });
  expect(go("wren", "kitchen/north-door").ok).toBe(false);
  expect(core.entity("wren")).toMatchObject({ room: "river", place: "north-end", rev: 1 });
  expect(core.apply("wren", { op: "nonsense" }).ok).toBe(false);
});

test("seen {rev, acts}: a step checks rev, every other act checks acts; a move bumps both, an act bumps acts, a look or a notice neither", () => {
  const { core, seen, go } = world();
  const start = seen("wren");
  expect(go("wren", "river/north-end", { seen: start }).ok).toBe(true);
  expect(seen("wren")).toEqual({ rev: start.rev + 1, acts: start.acts + 1 });
  expect(go("wren", "river/mid-bridge", { seen: start }).stale).toBe(true);
  expect(core.apply("wren", { op: "mark", kind: "stone" }, { seen: start }).stale).toBe(true);
  const here = seen("wren");
  expect(core.apply("wren", { op: "mark", kind: "stone" }, { seen: here }).ok).toBe(true);
  expect(seen("wren")).toEqual({ rev: here.rev, acts: here.acts + 1 });
  expect(go("wren", "river/mid-bridge", { seen: here }).ok).toBe(true); // a mark at a stop doesn't stale the next step
  const now = seen("wren");
  core.apply("wren", { op: "look" });
  core.apply("wren", { op: "notice", from: core.rules.where("wren") });
  core.apply("wren", { op: "found" });
  expect(seen("wren")).toEqual(now);
});

test("whatever moves you bumps both, so your next act is refused until you've looked: a call answered", () => {
  const { core, seen } = world();
  const called = core.apply("ash", { op: "call", name: "wren" });
  expect(called.ok).toBe(true);
  const before = seen("wren");
  expect(core.apply("wren", { op: "answer", id: called.id }, { seen: before }).ok).toBe(true);
  expect(seen("wren")).toEqual({ rev: before.rev + 1, acts: before.acts + 1 });
  expect(core.apply("wren", { op: "mark", kind: "stone" }, { seen: before }).stale).toBe(true);
});

test("a refusal writes nothing and tells no one", () => {
  const { core, go } = world();
  const rows = () => JSON.stringify([core.db.query("SELECT * FROM entities ORDER BY id").all(), core.db.query("SELECT * FROM outbox").all()]);
  const before = rows();
  expect(go("ellis", "kitchen/north-door").ok).toBe(false);
  expect(core.apply("ellis", { op: "mark", kind: "note", words: "" }).ok).toBe(false);
  expect(rows()).toBe(before);
});

test("what's told is a row written with the effect, and a listener hears it after the commit, from the outbox", () => {
  const { core, go } = world();
  core.apply("wren", { op: "notice", from: core.rules.where("wren") }); // awake at the bank, so she's told who comes and goes
  const heard: Told[] = [];
  core.listen("wren", (t) => heard.push(t));
  expect(go("ellis", "river/north-end").ok).toBe(true);
  expect(heard.map((t) => t.event.world)).toEqual([{ kind: "left", who: "ellis" }]);
  expect(heard[0].event.at).toEqual({ room: "river", place: "bank" }); // where it reached her, fixed when written
  expect(core.told("wren").map((t) => t.seq)).toEqual(heard.map((t) => t.seq));
});

test("an unsigned mark is told to whoever's there, and says nothing of who", () => {
  const { core } = world();
  const heard: Told[] = [];
  core.listen("ellis", (t) => heard.push(t));
  expect(core.apply("wren", { op: "mark", kind: "stone" }).ok).toBe(true);
  expect(heard.map((t) => t.event.world)).toEqual([{ kind: "marked", mark: "stone" }]);
  expect(JSON.stringify(heard)).not.toMatch(/\bwren\b/);
});

test("a seq is never reused, even after the outbox empties; a cursor from before the prune is an explicit gap", () => {
  const { core, advance } = world();
  core.apply("wren", { op: "mark", kind: "stone" });
  const first = core.told("ellis")[0].seq;
  advance(11 * MIN);
  expect(core.db.query("SELECT COUNT(*) AS n FROM outbox").get()).toEqual({ n: 0 });
  core.apply("wren", { op: "mark", kind: "note", words: "while you were gone" });
  expect(core.told("ellis")[0].seq).toBeGreaterThan(first);
  let gap = 0;
  const heard: Told[] = [];
  core.listen("ellis", (t) => heard.push(t), { since: first - 1, gap: () => gap++ });
  expect(gap).toBe(1);
  expect(heard.length).toBe(1); // what's still held still comes
  let fresh = 0;
  core.listen("ellis", () => {}, { since: core.told("ellis")[0].seq, gap: () => fresh++ });
  expect(fresh).toBe(0); // a cursor the outbox still covers is no gap
});

test("a player falls asleep at last act + 30 min because the clock moved, and whoever's there is told", () => {
  const { core, advance } = world();
  const heard: Told[] = [];
  core.listen("ellis", (t) => heard.push(t));
  core.apply("wren", { op: "notice", from: core.rules.where("wren") });
  expect(core.entity("wren")!.asleep).toBe(false);
  advance(29 * MIN);
  expect(heard.filter((t) => t.event.world.kind === "asleep")).toEqual([]);
  advance(2 * MIN);
  expect(heard.filter((t) => t.event.world.kind === "asleep").map((t) => [t.event.world.who, t.at])).toEqual([["wren", T0 + 30 * MIN]]); // at its own due
  expect(core.entity("wren")).toMatchObject({ asleep: true, wake_at: null });
  expect(core.rules.everyone().find((e) => e.name === "wren")!.asleep).toBe(true); // the rules read it the same
});

const tick = (log: string[]): Kind => ({
  kind: "tick",
  nextWake: (e, now) => (e.data.every ? (e.data.last ?? now) + e.data.every : e.data.wakeIn !== undefined && !e.data.woke ? now + e.data.wakeIn : null),
  onWake: (e, ctx) => { log.push(`${e.id}@${ctx.now - T0}`); ctx.set({ woke: (e.data.woke ?? 0) + 1, last: ctx.now }); },
});

test("the drain takes the earliest due each time, and each wakes at its own due time, not the drain's", () => {
  const order: string[] = [];
  const { core, advance } = world({ kinds: [tick(order)] });
  core.spawn("b", "tick", "river/bank", { wakeIn: 2000 });
  core.spawn("a", "tick", "river/bank", { wakeIn: 1000 });
  core.spawn("c", "tick", "river/bank", { every: 1500 });
  advance(3200);
  expect(order).toEqual(["a@1000", "c@1500", "b@2000", "c@3000"]);
});

test("catch-up is capped per kind: an hour of a once-a-second kind is not 3600 wakes in one drain", () => {
  const order: string[] = [];
  const { core, advance } = world({ kinds: [tick(order)] });
  core.spawn("c", "tick", "river/bank", { every: 1000 });
  advance(3600 * 1000);
  expect(order.length).toBe(CATCH_UP_PER_KIND + 1);
  expect(order.at(-1)).toBe(`c@${3600 * 1000}`); // the rest woke once, now
  expect(core.entity("c")!.wake_at).toBe(T0 + 3601 * 1000);
});

test("a kind that throws is rolled back, logged by id, and left with no wake: it fails alone and doesn't spin", async () => {
  const kinds = await loadKinds(join(KINDS, "kinds.ts"));
  const calls = { n: 0 };
  const thrower = kinds.find((k) => k.kind === "thrower")!;
  const counted: Kind = { ...thrower, onWake: (e, ctx) => { calls.n++; thrower.onWake!(e, ctx); } };
  const { core, advance, logs, go } = world({ kinds: [...kinds.filter((k) => k.kind !== "thrower"), counted] });
  core.spawn("bad-1", "thrower", "river/bank", { wakeIn: 1000 });
  advance(5000);
  expect(calls.n).toBe(1);
  expect(logs.join("\n")).toContain("bad-1 (thrower) failed");
  expect(logs.join("\n")).toContain("a kind that fails");
  expect(core.entity("bad-1")!.wake_at).toBeNull();
  expect(go("wren", "river/north-end").ok).toBe(true);
  core.spawn("probe-3", "probe", "river/bank", { wakeIn: 1000 });
  advance(5000);
  expect(core.entity("probe-3")!.data.woke).toBe(1);
});

test("a wake that asks to wake again at once is a spin, and is stopped the same way", () => {
  let n = 0;
  const { core, advance, logs } = world({ kinds: [{ kind: "stuck", nextWake: () => T0, onWake: () => { n++; } }] });
  core.spawn("s", "stuck", "river/bank");
  advance(1000);
  expect(n).toBe(1);
  expect(core.entity("s")!.wake_at).toBeNull();
  expect(logs.join("\n")).toContain("asked to wake again at once");
});

test("a mob notices you come in by an outbox row of its own, delivered with the event in hand, without waking", async () => {
  const { core, go } = world({ kinds: await loadKinds(join(KINDS, "kinds.ts")) });
  expect(go("ellis", "river/north-end").ok).toBe(true);
  core.spawn("probe-1", "probe", "river/bank");
  expect(go("ellis", "river/bank").ok).toBe(true);
  expect(core.entity("probe-1")!.data).toMatchObject({ noticed: ["ellis-arrived"], version: "v1-dep" });
  expect(core.entity("probe-1")!.data.woke ?? 0).toBe(0);
  expect(core.told("probe-1")).toEqual([]); // delivered and gone, in the same transaction
});

test("a feed that never answers is asked once a due, each ask against its own deadline, and the world carries on", async () => {
  const { core, advance, logs, go } = world({ kinds: await loadKinds(join(KINDS, "kinds.ts")) });
  const asked: string[] = [];
  const spy = console.error;
  console.error = (...a: any[]) => { asked.push(a.join(" ")); };
  try {
    core.spawn("feed-1", "hung-feed", "river/bank", { wakeIn: 1000 });
    advance(5000);
    // With no born in its data the fixture's feed is due every wakeIn: five dues in five seconds, and a hung read is never waited on.
    expect(await until(() => logs.filter((l) => l.includes("feed-1 (hung-feed) didn't answer in 50 ms")).length === 5)).toBe(true);
  } finally { console.error = spy; }
  expect(asked.filter((l) => l.includes("hung-feed: asked")).length).toBe(5);
  expect(core.entity("feed-1")!.wake_at).toBe(T0 + 6000);
  expect(go("wren", "river/north-end").ok).toBe(true);
});

test("on the real clock, with nobody calling anything, a wake 200 ms out fires and one 30 days out doesn't", async () => {
  const { core, fileTables } = world({ kinds: await loadKinds(join(KINDS, "kinds.ts")), realClock: true });
  core.spawn("soon", "probe", "river/bank", { wakeIn: 200 });
  core.spawn("far", "probe", "river/bank", { wakeIn: 30 * 24 * 3600 * 1000 });
  const data = (id: string) => JSON.parse(fileTables().entities.find((e) => e.id === id)?.data ?? "{}");
  expect(await until(() => data("soon").woke === 1)).toBe(true);
  await Bun.sleep(300);
  expect(data("far").woke ?? 0).toBe(0);
});

test("on the real clock an idle world forgets what it told on time: the prune is armed too", async () => {
  const { core, fileTables } = world({ realClock: true, keepMs: 300 });
  core.apply("wren", { op: "mark", kind: "stone" });
  expect(fileTables().outbox.length).toBe(1);
  // Nothing else is due: no wake, no call. Only the outbox's own age can wake the loop.
  expect(core.db.query("SELECT COUNT(*) AS n FROM entities WHERE wake_at IS NOT NULL").get()).toEqual({ n: 1 }); // wren, kept awake 30 min
  expect(await until(() => fileTables().outbox.length === 0, 2000)).toBe(true);
  expect(core.prunedThrough()).toBeGreaterThan(0);
});

test("the loop's own failure doesn't stop the world for good: logged, tried again, and it resumes with nobody calling", async () => {
  const dir = tmp("world-core-");
  const first = world({ realClock: true, keepMs: 150, retryMs: 150, folder: dir });
  first.core.apply("wren", { op: "mark", kind: "stone" });
  first.core.db.exec("CREATE TRIGGER bad_disk BEFORE DELETE ON outbox BEGIN SELECT RAISE(ABORT, 'a bad disk'); END");
  expect(await until(() => first.logs.some((l) => l.includes("the loop failed") && l.includes("a bad disk")), 2000)).toBe(true);
  expect(first.fileTables().outbox.length).toBe(1); // it really couldn't prune
  first.core.db.exec("DROP TRIGGER bad_disk");
  expect(await until(() => first.fileTables().outbox.length === 0, 2000)).toBe(true); // cleared: the ticks came back by themselves
  // And at boot: a fault that's still there when it starts is logged and tried again, never thrown into a restart loop.
  first.core.apply("wren", { op: "mark", kind: "note", words: "again" });
  first.core.db.exec("CREATE TRIGGER bad_disk BEFORE DELETE ON outbox BEGIN SELECT RAISE(ABORT, 'a bad disk'); END");
  first.core.close();
  await Bun.sleep(200);
  const again = world({ realClock: true, keepMs: 150, retryMs: 150, folder: dir });
  expect(() => again.core.start()).not.toThrow();
  expect(again.logs.some((l) => l.includes("the loop failed"))).toBe(true);
  again.core.db.exec("DROP TRIGGER bad_disk");
  expect(await until(() => again.fileTables().outbox.length === 0, 2000)).toBe(true);
});

test("a wake still to come survives a restart, and what came due while it was down happens in order, at its own time", async () => {
  const order: string[] = [];
  const dir = tmp("world-core-");
  const first = world({ kinds: [tick(order)], folder: dir });
  first.core.spawn("later", "tick", "river/bank", { wakeIn: 2500 });
  first.core.spawn("sooner", "tick", "river/bank", { wakeIn: 1000 });
  first.core.close();
  const again = world({ kinds: [tick(order)], folder: dir, at: T0 + 3000 });
  again.core.start();
  expect(order).toEqual(["sooner@1000", "later@2500"]);
});

test("a mudlib reloads whole, with its imports; a broken one is refused whole and the old rules stand; no build is kept", async () => {
  const before = readdirSync(tmpdir()).filter((f) => f.startsWith("mudlib-")).length;
  const { core, advance } = world({ kinds: await loadKinds(join(KINDS, "kinds.ts")) });
  core.spawn("probe-5", "probe", "river/bank", { wakeIn: 1000 });
  expect((await core.reload(join(KINDS, "kinds-v2", "kinds.ts"))).ok).toBe(true);
  advance(2000);
  expect(core.entity("probe-5")!.data.version).toBe("v2-dep");
  expect((await core.reload(join(KINDS, "kinds-broken", "kinds.ts"))).ok).toBe(false);
  core.spawn("probe-6", "probe", "river/bank", { wakeIn: 1000 });
  advance(2000);
  expect(core.entity("probe-6")!.data.version).toBe("v2-dep");
  expect(readdirSync(tmpdir()).filter((f) => f.startsWith("mudlib-")).length).toBe(before);
});

test("past the window the outbox is empty and no row names who went where; the world's tables are the root's", () => {
  const { core, advance, go } = world();
  for (const to of ["river/north-end", "river/mid-bridge", "river/south-end", "halls/g-south-west"]) expect(go("ellis", to, { quiet: true }).ok).toBe(true);
  go("wren", "river/north-end");
  core.apply("wren", { op: "mark", kind: "note", words: "unsigned" });
  expect(core.told("wren").length + core.told("ash").length + core.db.query("SELECT COUNT(*) AS n FROM outbox").all().length).toBeGreaterThan(0);
  advance(11 * MIN);
  expect(core.db.query("SELECT * FROM outbox").all()).toEqual([]);
  expect(JSON.stringify(core.db.query("SELECT * FROM marks").all())).not.toMatch(/\b(wren|ellis)\b/);
  const names = (core.db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
  for (const n of names) expect(["entities", "timers", "outbox", "marks", "stones_by", "calls", "doors", "ships_log", "meta", "wall", "wall_revisions"]).toContain(n); // the room's wall
});

test("marks answer the same over world.db as over today's file: stones one each, notes signed and not, wear, a quiet step", () => {
  const run = (marksOf: (rules: Rules) => StandInMarks, rules: Rules) => {
    const marks = marksOf(rules);
    marks.listenTo(rules);
    const as = (n: string) => new RuledWalker(n, true, rules);
    const out: unknown[] = [];
    out.push(marks.leave(as("wren"), { kind: "stone" }), marks.leave(as("wren"), { kind: "stone" }), marks.leave(as("ellis"), { kind: "stone" }));
    out.push(marks.leave(as("wren"), { kind: "note", words: "signed", signed: true }), marks.leave(as("ellis"), { kind: "note", words: "not" }));
    const w = rules.where("wren")!;
    rules.step("wren", w, { room: "river", place: "north-end" });
    const w2 = rules.where("wren")!;
    rules.step("wren", w2, { room: "river", place: "bank" }, { quiet: true });
    out.push(marks.found(as("ellis")), marks.found(as("wren")));
    return out;
  };
  const a = tmp("marks-file-"), b = tmp("marks-engine-");
  for (const d of [a, b]) writeFileSync(join(d, "homes.json"), JSON.stringify({ homes: HOMES }));
  const overFile = run(() => new StandInMarks(new FileMarks(join(a, "marks.json"))), new Rules(join(a, "w.json"), WALKS, () => T0, join(a, "homes.json")));
  using db = openWorldDb(join(b, "world"));
  const overEngine = run(() => new StandInMarks(new EngineMarks(db)), new Rules(new EngineStore(db), WALKS, () => T0, join(b, "homes.json")));
  expect(overEngine).toEqual(overFile);
  expect(JSON.stringify(overFile)).toContain('"worn":1'); // one step's wear, not two: the quiet step back left none, and it was compared
  const rows = db.query("SELECT * FROM marks").all() as any[];
  expect(rows.filter((r) => !r.signed).map((r) => JSON.stringify(r)).join()).not.toMatch(/\b(wren|ellis)\b/);
  expect(rows.filter((r) => r.signed).map((r) => r.signed)).toEqual(["wren"]);
  expect(db.query("SELECT * FROM stones_by ORDER BY name").all()).toEqual([{ name: "ellis", place: "river/bank" }, { name: "wren", place: "river/bank" }]);
});

const cat = (): Kind => ({
  kind: "cat",
  verbs: {
    pet: {
      seen: "acts",
      run: (actor, args, ctx) => {
        const her = ctx.entity(String(args.cat ?? "cinder"));
        if (her.room === null) return { ok: false, why: "no cat here" };
        ctx.update(her.id, { pets: (her.data.pets ?? 0) + 1 });
        if (args.leave) { const r = ctx.move(her.id, { room: "kitchen", place: "north-door" }); if (!r.ok) return r; }
        if (args.grab) { const r = ctx.move("wren", { room: "kitchen", place: "north-door" }); if (!r.ok) return r; }
        if (args.scratch) { ctx.update(her.id, { scratched: true }); throw new Error("a kind's verb that fails"); }
        return { ok: true, pets: (her.data.pets ?? 0) + 1 };
      },
    },
    "look-at": { seen: "none", why: "a look changes nothing", run: (_a, _args, ctx) => ({ ok: true, rooms: ctx.rooms().length }) },
  },
});

test("a kind's verb runs inside apply: it checks the half of seen it declares, and an accepted acts verb bumps acts", () => {
  const { core, seen } = world({ kinds: [cat()] });
  core.spawn("cinder", "cat", "river/bank");
  const before = seen("wren");
  expect(core.apply("wren", { op: "pet" }, { seen: before })).toMatchObject({ ok: true, pets: 1 });
  expect(seen("wren")).toEqual({ rev: before.rev, acts: before.acts + 1 });
  expect(core.apply("wren", { op: "pet" }, { seen: before }).stale).toBe(true); // a retried pet after a lost reply isn't a second pet
  expect(core.entity("cinder")!.data.pets).toBe(1);
  expect(core.needs("pet")).toBe("acts");
  expect(core.needs("look-at")).toBeNull();
  expect(core.needs("step")).toBe("rev");
  expect(core.needs("mark")).toBe("acts");
  expect(core.needs("look")).toBeNull();
});

test("a kind's verb that throws undoes only itself, is logged, and answers refused; the world carries on", () => {
  const { core, logs, seen, go } = world({ kinds: [cat()] });
  core.spawn("cinder", "cat", "river/bank");
  const r = core.apply("wren", { op: "pet", scratch: true }, { seen: seen("wren") });
  expect(r.ok).toBe(false);
  expect(core.entity("cinder")!.data).toEqual({}); // the update before the throw is gone too
  expect(logs.join("\n")).toContain("wren's pet (cat) failed");
  expect(seen("wren").acts).toBe(0);
  expect(go("wren", "river/north-end").ok).toBe(true);
});

test("a kind moves and changes only its own kind, never a player's row, and a closed door stops it", () => {
  const { core, seen } = world({ kinds: [cat()] });
  core.spawn("cinder", "cat", "river/bank");
  const wren = core.entity("wren")!;
  expect(core.apply("wren", { op: "pet", grab: true }, { seen: seen("wren") }).ok).toBe(false);
  expect(core.entity("wren")).toMatchObject({ room: wren.room, place: wren.place, rev: wren.rev });
  expect(core.entity("cinder")!.data.pets ?? 0).toBe(0); // refused whole: the pet before the grab didn't stand either
  expect(core.apply("ash", { op: "close", from: core.rules.where("ash") }).ok).toBe(true);
  expect(core.apply("wren", { op: "pet", leave: true }, { seen: seen("wren") })).toMatchObject({ ok: false, why: "the door's closed" });
  expect(core.entity("cinder")).toMatchObject({ room: "river", place: "bank" });
  expect(core.apply("ash", { op: "open", from: core.rules.where("ash") }).ok).toBe(true);
  expect(core.apply("wren", { op: "pet", leave: true }, { seen: seen("wren") }).ok).toBe(true);
  expect(core.entity("cinder")).toMatchObject({ room: "kitchen", place: "north-door", rev: 1 });
});

test("a mudlib is refused whole: two kinds on one verb, a verb that's the world's own, or one that checks no seen without saying why", async () => {
  const run = () => ({ ok: true });
  expect(() => validateKinds([{ kind: "a", verbs: { pull: { seen: "none", why: "x", run } } }, { kind: "b", verbs: { pull: { seen: "none", why: "x", run } } }])).toThrow(/two kinds declare "pull"/);
  expect(() => validateKinds([{ kind: "a", verbs: { mark: { seen: "acts", run } } }])).toThrow(/world's own/);
  expect(() => validateKinds([{ kind: "a", verbs: { pull: { seen: "none", run } } }])).toThrow(/must say why/);
  expect(() => validateKinds([{ kind: "a", verbs: { pull: { seen: "maybe", run } } }])).toThrow(/which half of seen/);
  expect(() => validateKinds([{ kind: "a", verbs: { "test.spawn": { seen: "acts", run } } }])).toThrow(/plain name/);
  expect(() => validateKinds([cat()])).not.toThrow();
  expect(() => world({ kinds: [{ kind: "a", verbs: { mark: { seen: "acts", run } } } as Kind] })).toThrow(/world's own/);
});

test("what comes after a commit can fail without the door saying the act didn't happen, and the loop still arms", async () => {
  const { core, go, logs, fileTables } = world({ kinds: await loadKinds(join(KINDS, "kinds.ts")), realClock: true, keepMs: 150, retryMs: 150 });
  core.apply("wren", { op: "notice", from: core.rules.where("wren") }); // awake at the bank, so ellis's coming is told: a row to age out
  expect(go("ellis", "river/north-end").ok).toBe(true);
  core.spawn("probe-1", "probe", "river/bank");
  // The probe can't be written at all: noticing fails, and so does the fallback that would leave it asleep.
  core.db.exec("CREATE TRIGGER stuck BEFORE UPDATE ON entities WHEN NEW.id = 'probe-1' BEGIN SELECT RAISE(ABORT, 'a stuck row'); END");
  const r = go("ellis", "river/bank");
  expect(r.ok).toBe(true); // the step happened, and the door says so
  expect(core.entity("ellis")).toMatchObject({ place: "bank", rev: 2 });
  expect(logs.some((l) => l.includes("the act stands") && l.includes("a stuck row"))).toBe(true);
  expect(await until(() => fileTables().outbox.length === 0, 2000)).toBe(true); // armed after all: the prune came by itself
});

test("a sleep, once told, isn't told again because someone else acted; and when it sleeps is the body's own, as the rules read it", () => {
  const { core, advance, clock, go } = world();
  const heard: Told[] = [];
  core.listen("ellis", (t) => heard.push(t));
  core.apply("wren", { op: "notice", from: core.rules.where("wren") });
  advance(31 * MIN);
  const asleep = () => heard.filter((t) => t.event.world.kind === "asleep" && t.event.world.who === "wren").length;
  expect(asleep()).toBe(1);
  expect(go("ash", "kitchen/table").ok).toBe(true); // someone else's act rewrites everyone's state
  advance(5 * MIN);
  expect(asleep()).toBe(1); // not re-armed by that write
  expect(core.entity("wren")!.data.next_wake).toBe(T0 + 30 * MIN); // the body keeps when it sleeps; only the schedule emptied
  clock.t = T0 + 10 * MIN; // a clock set back (v8 sets it per run): she reads awake, as the rules say
  expect(core.entity("wren")!.asleep).toBe(false);
  expect(core.rules.everyone().find((e) => e.name === "wren")!.asleep).toBe(false);
});

// Being seen: the cat is found only by looking, and the boat at her berth. A kind's describe is
// asked for the viewer's own room only, may set its own row, and a describe that throws fails alone.
const SIGN: Kind = {
  kind: "sign",
  describe: (e, viewer, ctx) => {
    ctx.set({ looks: (e.data.looks ?? 0) + 1 });
    return viewer.place === e.place ? `A sign stands here.\nIt says ${e.data.says}.` : `A sign stands at the ${e.place}.`;
  },
};
const BROKEN: Kind = { kind: "broken", nextWake: (e) => e.data.wake ?? null, describe: () => { throw new Error("a bad night"); } };

test("a kind is seen only from its own room: asked for the viewer's room, never another, and what it sets of its own row is kept", () => {
  const { core } = world({ kinds: [SIGN] });
  expect(core.spawn("sign", "sign", "river/bank", { says: "mind the water" }).ok).toBe(true);
  expect(core.describeFor("wren", { room: "river", place: "bank" })).toEqual([{ id: "sign", kind: "sign", words: "A sign stands here. It says mind the water." }]);
  expect(core.describeFor("ellis", { room: "river", place: "north-end" })).toEqual([{ id: "sign", kind: "sign", words: "A sign stands at the bank." }]);
  expect(core.describeFor("ash", { room: "kitchen", place: "north-door" })).toEqual([]); // another room: not asked at all
  expect(core.entity("sign")!.data.looks).toBe(2);
});

test("a describe that throws is left out of the look and changes nothing: a look never puts a kind to sleep", () => {
  const { core, logs } = world({ kinds: [SIGN, BROKEN] });
  core.spawn("sign", "sign", "river/bank", { says: "mind the water" });
  core.spawn("broken", "broken", "river/bank", { wake: T0 + 60 * MIN });
  const before = core.entity("broken")!;
  expect(core.describeFor("wren", { room: "river", place: "bank" }).map((d) => d.id)).toEqual(["sign"]);
  const after = core.entity("broken")!;
  expect([after.wake_at, after.data]).toEqual([before.wake_at, before.data]);
  expect(logs.some((l) => l.includes("broken (broken) failed to say how it looks"))).toBe(true);
});

test("a look is no act: a describe that tries to move, change another or tell is refused, and nothing moves", () => {
  const PUSHY: Kind = {
    kind: "pushy",
    describe: (e, _viewer, ctx) => {
      const moved = ctx.move(e.id, { room: "kitchen", place: "north-door" });
      const other = ctx.update("other", { touched: true });
      return `moved ${moved.ok}, changed ${other.ok}`;
    },
  };
  const TELLER: Kind = { kind: "teller", describe: (_e, viewer, ctx) => { ctx.tell(viewer.who, { kind: "psst" }); return "told"; } };
  const { core, logs } = world({ kinds: [PUSHY, TELLER] });
  core.spawn("pushy", "pushy", "river/bank"); core.spawn("other", "pushy", "river/bank"); core.spawn("teller", "teller", "river/bank");
  const seen = core.describeFor("wren", { room: "river", place: "bank" });
  expect(seen.filter((d) => d.id === "pushy").map((d) => d.words)).toEqual(["moved false, changed false"]);
  expect(seen.some((d) => d.id === "teller")).toBe(false); // a tell throws, so it fails alone and says nothing
  expect(core.entity("pushy")).toMatchObject({ room: "river", place: "bank" });
  expect(core.entity("other")!.data.touched).toBeUndefined();
  expect(logs.some((l) => l.includes("teller (teller) failed to say how it looks"))).toBe(true);
});

test("a second client's look only reads: it can't use up a once-a-day line", () => {
  const { core } = world({ kinds: [SIGN] });
  core.spawn("sign", "sign", "river/bank", { says: "mind the water" });
  core.describeFor("wren", { room: "river", place: "bank" }, { write: false });
  expect(core.entity("sign")!.data.looks).toBeUndefined();
  core.describeFor("wren", { room: "river", place: "bank" });
  expect(core.entity("sign")!.data.looks).toBe(1);
});

test("whoever comes into a room is told to everyone in it, asleep or awake; a move inside a room at both places; nobody else", () => {
  const { core, go } = world();
  const heard = new Map<string, string[]>();
  for (const n of ["wren", "ellis", "ash", "jo"]) core.listen(n, (t) => heard.set(n, [...(heard.get(n) ?? []), `${t.event.world.kind}:${t.event.world.who}`]));
  expect(core.entity("wren")!.asleep).toBe(true); // nobody has acted: everyone's asleep
  // Inside the river: ellis goes from the bank up to the north end. Wren, asleep at the bank, hears ellis leave.
  expect(go("ellis", "river/north-end").ok).toBe(true);
  expect(heard.get("wren")).toEqual(["left:ellis"]);
  // Jo comes into the river, at the north end, by answering ellis's call. Wren is still asleep, at the bank, another place in the
  // river: she's told, because they came into her room. Ash, in the kitchen, isn't.
  expect(core.apply("ellis", { op: "call", name: "jo" }).ok).toBe(true);
  expect(core.apply("jo", { op: "answer", id: core.rules.calls("jo")[0]!.id }).ok).toBe(true);
  expect(core.entity("jo")).toMatchObject({ room: "river", place: "north-end" });
  expect(core.entity("wren")).toMatchObject({ place: "bank", asleep: true });
  expect(heard.get("wren")).toEqual(["left:ellis", "came-in:jo"]); // into her room, at another place in it: came-in
  expect(heard.get("ellis")).toEqual(["arrived:jo"]); // at ellis's own place: an arrival
  expect(heard.get("ash")).toBeUndefined();
});
