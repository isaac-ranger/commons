/**
 * The lake's own engine (engine/lake/kernel.py) sailing under the world. The protocol itself is held by world-lake.test.ts against a
 * stand-in; this one is the real thing: a boat built by name from the yard, launched, steered, and found where she was when the world
 * is opened again. Each answer goes to whoever asked and nobody else.
 */
import { afterEach, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { findPython } from "../../interaction/python.ts";
import { WorldCore } from "../src/world/core.ts";
import { housePlace, LAKE_ID, lakeKind } from "../src/world/kinds/lake.ts";
import { LakeWorker } from "../src/world/lake-worker.ts";

const KERNEL = [...findPython()!, "-I", join(import.meta.dir, "..", "lake", "kernel.py")];
const open: WorldCore[] = [], made: string[] = [], was = process.env.COMMONS_HOUSE;
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  if (was === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = was;
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-engine-")); made.push(dir);
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: { reed: "commons/porch", ellis: "commons/porch" } }));
  mkdirSync(join(dir, "run"));
  return dir;
}
function world(dir: string) {
  const kind = lakeKind({ command: () => KERNEL, runDir: () => join(dir, "run"), log: () => {} });
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: Date.now, realClock: true, kinds: [kind], log: () => {} });
  open.push(core); core.start();
  const answer = (who: string, order_id: string) => core.apply(who, { op: "lake.answer", order_id }) as { ok: boolean; answered?: boolean; words?: unknown; refused?: boolean };
  /** One order and what the lake said to it, as the page, the agent's door and the shell all do it. */
  const say = async (who: string, words: string) => {
    const r = core.apply(who, { op: "lake.order", words }) as Record<string, any>;
    if (!r.ok) throw new Error(r.why);
    for (const until = Date.now() + 15_000; Date.now() < until; await sleep(50)) { const a = answer(who, r.order_id); if (!a.ok || a.answered) return { ...a, order_id: r.order_id }; }
    throw new Error(`no answer to ${words}: ${JSON.stringify(core.entity(LAKE_ID)!.data.failure)}`);
  };
  return { core, say, answer, boat: (id: string) => (core.entity(LAKE_ID)!.data.reading?.craft ?? []).find((c: { id: string }) => c.id === id) };
}

test("a boat built by name is launched, sails, and is still out when the world opens again", async () => {
  const dir = folder(), w = world(dir);
  expect((await w.say("reed", "help")).words).toContain("build dinghy as Wren");
  expect((await w.say("reed", "yard")).words).toContain("submersible:");
  expect((await w.say("reed", "build dinghy as Wren")).words).toContain("built and on the shelf");
  const launched = await w.say("reed", "launch Wren");
  if (process.platform !== "win32") for (const f of ["craft", "craft/reed.wren.json", "tarn.json", "flight.json", "under.json"])
    expect([f, statSync(join(dir, "run", f)).mode & 0o077]).toEqual([f, 0]);   // nobody else on the machine can read or write what the lake keeps
  expect(launched).toMatchObject({ refused: false });
  expect(launched.words).not.toMatch(/`lake /);                            // an order is named the way it's typed here
  expect(w.answer("ellis", launched.order_id).ok).toBe(false);             // and only whoever asked hears it
  expect(await w.say("ellis", "build dinghy as Wren")).toMatchObject({ refused: true });
  expect(await w.say("ellis", "build raft")).toMatchObject({ refused: true });
  const from = w.boat("reed/wren");
  expect((await w.say("reed", "steer north throttle 100")).words).toContain("0");
  let on = from;
  for (const until = Date.now() + 25_000; Date.now() < until && Math.hypot(on.x - from.x, on.z - from.z) < 2; await sleep(200)) on = w.boat("reed/wren");
  expect(Math.hypot(on.x - from.x, on.z - from.z)).toBeGreaterThan(2);     // a new fix only when she's a few metres from where the last one had her
  w.core.close(); open.splice(open.indexOf(w.core), 1);
  const again = world(dir);
  expect((await again.say("reed", "look")).words).toContain("Wren");
  expect(Math.hypot(again.boat("reed/wren").x - on.x, again.boat("reed/wren").z - on.z)).toBeLessThan(15);
  expect((await again.say("reed", "recover")).words).toContain("brought home");
}, 60_000);

test("the lake's day is the day where the house stands, and a house with no winter sunrise still has a lake", async () => {
  const dir = folder(), at = Date.UTC(2026, 11, 21, 20);
  const house = (name: string, place: object) => { const f = join(dir, name); writeFileSync(f, JSON.stringify({ household: { place } })); process.env.COMMONS_HOUSE = f; };
  delete process.env.COMMONS_HOUSE;
  expect(housePlace(at)).toEqual({ lat: 51.48, lon: 0, date: [2026, 12, 21], offset_h: 0 });
  house("auckland.json", { lat: -36.85, lon: 174.76, tz: "Pacific/Auckland" });
  expect(housePlace(at)).toEqual({ lat: -36.8, lon: 174.8, date: [2026, 12, 22], offset_h: 13 });   // to a tenth of a degree, never closer (interaction/sun.ts)
  house("tromso.json", { lat: 69.65, lon: 18.96, tz: "Europe/Oslo" });
  expect((await world(dir).say("reed", "look")).words).toContain("the lake");
}, 30_000);

test("the last boat home leaves the picture, however close to a tick she's called in", async () => {
  // The lake is stepped in quarter seconds. An order can come between two ticks, and with nobody left out the lake is not stepped again
  // on its own: the boat was ashore, and the page went on drawing her.
  const dir = folder(), kernel = new LakeWorker(KERNEL, { timeoutMs: 10_000 }), ask = (q: Parameters<LakeWorker["ask"]>[0]) => kernel.ask(q) as Promise<Record<string, any>>;
  try {
    expect((await ask({ op: "load", run_dir: join(dir, "run"), checkpoint: null })).ok).toBe(true);
    const order = (words: string) => ask({ op: "order", order_id: words, who: "reed", words });
    await order("build dinghy as Wren"); await order("launch Wren");
    expect((await ask({ op: "step", to_ms: 1_000_000 })).fixes.map((f: { id: string }) => f.id)).toEqual(["reed/wren"]);   // the first step ticks nothing, and she's in it
    expect((await ask({ op: "step", to_ms: 1_001_000 })).fixes.map((f: { id: string }) => f.id)).toEqual(["reed/wren"]);
    expect((await order("recover")).words).toContain("brought home");
    const between = await ask({ op: "step", to_ms: 1_001_100 });              // a tenth of a second on: no tick falls in it
    expect(between).toMatchObject({ out: 0, fixes: [] });
    expect(between.due_ms).toBe(1_001_250);                                   // and what the order did is owed one tick more
    expect(await ask({ op: "step", to_ms: 1_001_250 })).toMatchObject({ out: 0, fixes: [], due_ms: null });
  } finally { kernel.kill(); }
}, 30_000);

test("called home from the world at any moment, she's gone from the page's reading and the lake goes quiet", async () => {
  const w = world(folder());
  await w.say("reed", "build dinghy as Wren");
  for (const wait of [0, 40, 90, 140, 190, 240]) {
    expect(await w.say("reed", "launch Wren")).toMatchObject({ refused: false });
    await sleep(600 + wait);
    expect((await w.say("reed", "recover")).words).toContain("brought home");
    await sleep(700);
    const d = w.core.entity(LAKE_ID)!.data;
    expect([wait, d.out, d.due_ms, d.fixes, d.reading.craft]).toEqual([wait, 0, null, [], []]);
  }
}, 60_000);

/** Every file the lake keeps under a folder, as it stands, named with / on every system: a write that changes nothing in it is a write all the same. */
const asItLies = (dir: string) => Object.fromEntries((readdirSync(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name)).sort().map((f) => [f.slice(dir.length).replaceAll("\\", "/"), `${statSync(f).mtimeMs} ${readFileSync(f, "utf8")}`]));

test("a copied house sails its own lake, and never writes in the house it was copied from", async () => {
  const first = folder(), copy = folder();
  const a = world(first);
  await a.say("reed", "build dinghy as Wren"); await a.say("reed", "launch Wren");
  await sleep(1500);
  a.core.close(); open.splice(open.indexOf(a.core), 1);
  await sleep(300);
  const before = asItLies(join(first, "run"));
  expect(Object.keys(before)).toEqual(["/craft/reed.wren.json", "/flight.json", "/tarn.json", "/under.json"]);
  rmSync(copy, { recursive: true }); cpSync(first, copy, { recursive: true });
  const b = world(copy);
  expect((await b.say("reed", "look")).words).toContain("Wren");            // the boat came with the house
  await b.say("reed", "throttle 100"); await sleep(1500);
  await b.say("reed", "recover"); await b.say("reed", "build dinghy as Tern"); await sleep(600);
  b.core.close(); open.splice(open.indexOf(b.core), 1);
  expect(asItLies(join(first, "run"))).toEqual(before);
  const after = asItLies(join(copy, "run"));
  expect(after["/craft/reed.tern.json"]).toBeTruthy();
  expect(after["/under.json"]).not.toBe(before["/under.json"]);             // what it did, it kept at home
}, 60_000);

test("a lake kept by the release that wrote its folder down still keeps its files where it is now", async () => {
  const first = join(folder(), "run"), here = join(folder(), "run");
  const kernel = new LakeWorker(KERNEL, { timeoutMs: 10_000 }), ask = (q: Parameters<LakeWorker["ask"]>[0]) => kernel.ask(q) as Promise<Record<string, any>>;
  try {
    await ask({ op: "load", run_dir: first, checkpoint: null }); await ask({ op: "step", to_ms: 1_000_000 });
    const { checkpoint } = await ask({ op: "save" });
    expect(JSON.stringify(checkpoint)).not.toContain(JSON.stringify(first).slice(1, -1)); // nothing in it says which folder it was made in
    const engine = checkpoint.lake.engine.d;
    engine.flight_file = join(first, "flight.json"); engine.cove.d.path = join(first, "under.json");   // as ee098056 wrote them
    const before = asItLies(first);
    expect(await ask({ op: "load", run_dir: here, checkpoint })).toMatchObject({ ok: true });
    await ask({ op: "step", to_ms: 1_001_000 }); await ask({ op: "save" });
    expect(asItLies(first)).toEqual(before);
    expect(Object.keys(asItLies(here))).toContain("/under.json");
  } finally { kernel.kill(); }
}, 30_000);
