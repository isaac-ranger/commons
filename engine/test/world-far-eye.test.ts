/**
 * The telescope in the observatory, and the far eye behind it. What's pinned: a world that has never had an answer asks at once, once, and then
 * keeps to its clock; only someone at the telescope can turn it; a look overhead that's gone old is shown with its age, asked again, and told to
 * whoever asked if they're still there; nothing read for one place is ever shown for another; a strange answer leaves the last good one standing; and the tool itself, with no place set, draws no sky
 * and asks nobody anything.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { findPython } from "../../interaction/python.ts";
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { pencil } from "../src/world/kinds/watch.ts";
import { dome, EVERY_MS, eyeKind, FIRST_MS, OVERHEAD_FRESH_MS, RETRY_MS, standOf } from "../src/world/kinds/far-eye.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const TOOL = resolve(import.meta.dir, "../../tools/far-eye/telescope");
const open: WorldCore[] = [];
const HOUSE = process.env.COMMONS_HOUSE;
afterEach(() => { for (const c of open.splice(0)) c.close(); if (HOUSE === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = HOUSE; });
/** A house file of this test's own, which stands where it's told. */
function houseAt(place: unknown) {
  const file = process.env.COMMONS_HOUSE ??= join(mkdtempSync(join(tmpdir(), "far-eye-house-")), "house.json");
  writeFileSync(file, JSON.stringify({ household: { place } }));
}

/** What the tool would say at a moment: its lines, its frames, and when the planes were heard. */
const said = (now: number, n = 1, more = {}) => JSON.stringify({
  lines: [{ words: "Jupiter is up.", places: ["hatch", "telescope", "orrery", "bench"], observed_at: new Date(now).toISOString() }],
  frames: { overhead: `overhead, look ${n}`, planets: "the planets", stars: "the stars", galaxy: "the galaxy" }, overhead_at: new Date(now).toISOString(), ...more });

function world(o: { folder?: string; at?: number; tool?: string | null; answer?: (n: number, now: number) => string | Promise<string> } = {}) {
  const dir = o.folder ?? mkdtempSync(join(tmpdir(), "world-far-eye-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ash: "observatory/telescope", wren: "observatory/bench", ellis: "commons/middle" } }));
  let clock = o.at ?? T0;
  const asks: string[][] = [];
  const kind = eyeKind({ tool: () => (o.tool === undefined ? "a-tool" : o.tool),
    run: (_path, args) => { asks.push(args); return o.answer ? o.answer(asks.length, clock) : said(clock, asks.length); } });
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [kind, dome, pencil] as Kind[], now: () => clock, log: () => {} });
  open.push(core);
  core.start();
  for (const who of ["ash", "wren", "ellis"]) core.apply(who, { op: "look" });
  return {
    core, asks, dir,
    map: () => core.describeFor("jo", { room: "lookout", place: "firefinder" }).filter((d) => d.kind === "pencil").map((d) => d.words).join(" "),
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(20); },
    turn: (who: string, view: string) => core.apply(who, { op: `far-eye.${view}` }) as any,
    go: (who: string, place: string) => { const e = core.entity(who)!, seen = { rev: e.rev, acts: e.acts };
      return core.apply(who, { op: "step", from: { at: (core as any).rules.where(who).at, rev: e.rev }, to: { room: "observatory", place } }, { seen } as any) as any; },
    slit: (place: string) => core.describeFor("jo", { room: "observatory", place }).filter((d) => d.kind === "dome").map((d) => d.words).join(" "),
    told: (who: string) => (core as any).db.query("SELECT * FROM outbox").all().filter((r: any) => JSON.stringify(r).includes(who) && JSON.stringify(r).includes("fresh look")).length,
  };
}

test("a world that has never had an answer asks at once, and then on its clock", async () => {
  const w = world();
  expect(w.slit("bench")).toContain("unread");
  await w.advance(FIRST_MS + 10);
  expect(w.asks).toEqual([[]]);
  expect(w.slit("bench")).toBe("Jupiter is up. (the far eye, just now)");
  await w.advance(EVERY_MS - 60_000);
  expect(w.asks.length).toBe(1);
  await w.advance(61_000);
  expect(w.asks.length).toBe(2);
});

test("a tool that answers nothing is asked again after a while, never at once", async () => {
  const w = world({ answer: () => "" });
  await w.advance(FIRST_MS + 10);
  await w.advance(60_000);
  expect(w.asks.length).toBe(1);
  await w.advance(RETRY_MS);
  expect(w.asks.length).toBe(2);
  expect(w.slit("telescope")).toContain("unread");
});

test("a slow first look is one ask, however often it's wanted meanwhile, and the asker is told when it lands", async () => {
  let land!: (s: string) => void;
  const w = world({ answer: (n, now) => (n === 1 ? new Promise<string>((r) => { land = r; }) : said(now, n)) });
  await w.advance(FIRST_MS + 10);
  expect(w.turn("ash", "overhead").words).toContain("first look");
  await w.advance(5_000);
  w.turn("ash", "planets");
  await w.advance(25_000);
  expect(w.asks).toEqual([[]]);
  land(said(T0 + 30_000));
  await Bun.sleep(20);
  expect(w.told("ash")).toBe(1);
  expect(w.turn("ash", "planets").words).toContain("the planets");
  await w.advance(60_000);
  expect(w.asks.length).toBe(1);
});

test("a house that's told its place after it started finds out at the telescope, and isn't rung for a look that shows nothing", async () => {
  const dark = (now: number) => said(now, 0, { lines: [{ words: "A plain dark.", places: ["telescope"], observed_at: new Date(now).toISOString() }], frames: {}, overhead_at: null });
  let placed = false;
  const w = world({ answer: (n, now) => (placed ? said(now, n) : dark(now)) });
  await w.advance(FIRST_MS + 10);
  expect(w.turn("ash", "planets").words).toBe("A plain dark.");
  await w.advance(100);
  expect(w.asks.length).toBe(2);
  expect(w.told("ash")).toBe(0);
  placed = true;
  w.turn("ash", "planets");
  await w.advance(100);
  expect(w.asks[2]).toEqual([]);                      // the whole sky, not only what's overhead
  expect(w.told("ash")).toBe(1);
  expect(w.turn("ash", "planets").words).toContain("the planets");
});

const quake = (now: number, words: string) => ({ watch: [{ words, places: ["firefinder", "stool"], observed_at: new Date(now).toISOString() }] });

test("the lookout's map says the day's earthquakes, each line with its own age", async () => {
  const w = world({ answer: (n, now) => said(now, n, quake(now - 10 * 60_000, "No earthquake near.")) });
  expect(w.map()).toContain("unread");
  await w.advance(FIRST_MS + 10);
  expect(w.map()).toStartWith("No earthquake near. (read 10 minutes ago)");
});

test("a house that moves, or takes its place back, stops showing the old sky at once, running or restarted", async () => {
  houseAt({ lat: 60.17, lon: 24.94, tz: "Europe/Helsinki" });
  const w = world({ answer: (n, now) => said(now, n, quake(now, "Helsinki's quakes.")) });
  await w.advance(FIRST_MS + 10);
  expect(w.turn("ash", "planets").words).toContain("the planets");
  expect(w.map()).toContain("Helsinki");

  houseAt(null);                                        // taken back, with the house still open
  const nothingOld = (x: ReturnType<typeof world>) => {
    for (const v of ["overhead", "planets", "stars", "galaxy"]) expect(x.turn("ash", v).words).toContain("first look");
    expect(x.slit("telescope")).toContain("unread");
    expect(x.map()).toContain("unread");
  };
  nothingOld(w);
  for (const bad of [{ lat: "60.17", lon: "24.94" }, { lat: 60.17, lon: 224.94 }]) {   // spoiled by hand: no place to the sun or the tool, so none here
    houseAt({ ...bad, tz: "Europe/Helsinki" });
    nothingOld(w);
    expect(standOf()).toBe("nowhere");
  }
  houseAt({ lat: 51.5, lon: -0.12, tz: "Europe/London" });   // and moved
  nothingOld(w);

  w.core.close(); open.length = 0;                      // stopped, and started again five minutes on, inside the half hour
  const again = world({ folder: w.dir, at: T0 + 5 * 60_000, answer: (n, now) => said(now, n, quake(now, "London's quakes.")) });
  nothingOld(again);
  await again.advance(FIRST_MS + 10);
  expect(again.asks[0]).toEqual([]);                    // all of the new sky, not only what's overhead
  expect(again.map()).toContain("London");
});

test("a look that was being taken for the old place when the house moved is thrown away", async () => {
  houseAt({ lat: 60.17, lon: 24.94, tz: "Europe/Helsinki" });
  let land!: (s: string) => void;
  const w = world({ answer: (n, now) => (n === 1 ? new Promise<string>((r) => { land = r; }) : said(now, n)) });
  await w.advance(FIRST_MS + 10);
  houseAt({ lat: 51.5, lon: -0.12, tz: "Europe/London" });
  w.turn("ash", "planets");
  await w.advance(100);
  expect(w.asks.length).toBe(2);
  expect(w.turn("ash", "overhead").words).toContain("overhead, look 2");
  land(said(T0, 1));
  await Bun.sleep(20);
  expect(w.turn("ash", "overhead").words).toContain("overhead, look 2");
});

test("a strange answer, or one with nothing in it, leaves the last good one standing", async () => {
  for (const strange of ['{"lines":[{"words":7}]}', '{"lines":[]}']) {
    const w = world({ answer: (n, now) => (n === 1 ? said(now) : strange) });
    await w.advance(FIRST_MS + 10);
    await w.advance(EVERY_MS + 10);
    expect(w.asks.length).toBe(2);
    expect(w.slit("hatch")).toContain("Jupiter is up.");
  }
});

test("only someone at the telescope can turn it, and each way shows its own view", async () => {
  const w = world();
  await w.advance(FIRST_MS + 10);
  for (const [view, words] of [["planets", "the planets"], ["stars", "the stars"], ["galaxy", "the galaxy"], ["overhead", "overhead, look 1"]] as const)
    expect(w.turn("ash", view)).toMatchObject({ ok: true, words: expect.stringContaining(words) });
  expect(w.turn("wren", "planets").ok).toBe(false);
  expect(w.turn("ellis", "planets").ok).toBe(false);
});

test("an old look overhead is shown with its age, asked again, and told to whoever asked", async () => {
  const w = world();
  await w.advance(FIRST_MS + 10);
  await w.advance(10 * 60_000);
  const r = w.turn("ash", "overhead");
  expect(r.words).toContain("overhead, look 1");
  expect(r.words).toContain("10 minutes ago");
  await w.advance(100);
  expect(w.asks).toEqual([[], ["--here"]]);           // the slow half is left alone
  expect(w.told("ash")).toBe(1);
  expect(w.turn("ash", "overhead").words).toContain("overhead, look 2");
  await w.advance(OVERHEAD_FRESH_MS - 1000);
  expect(w.asks.length).toBe(2);                      // one want is one ask
});

test("someone who walked away from the telescope isn't told", async () => {
  const w = world();
  await w.advance(FIRST_MS + 10);
  await w.advance(10 * 60_000);
  w.turn("ash", "overhead");
  expect(w.go("ash", "orrery").ok).toBe(true);
  await w.advance(100);
  expect(w.asks.length).toBe(2);
  expect(w.told("ash")).toBe(0);
});

test("a house that has had a look, opened with COMMONS_WORLD_FAR_EYE=off, shows none of it; opened again without it, it's all there", async () => {
  const was = process.env.COMMONS_WORLD_FAR_EYE;
  try {
    delete process.env.COMMONS_WORLD_FAR_EYE;
    const w = world({ answer: (n, now) => said(now, n, quake(now - 10 * 60_000, "No earthquake near.")) });
    await w.advance(FIRST_MS + 10);
    expect(w.slit("bench")).toContain("Jupiter is up.");
    process.env.COMMONS_WORLD_FAR_EYE = "off";
    const again = world({ folder: w.dir, at: T0 + FIRST_MS + 10, tool: null });
    expect(again.slit("telescope")).toBe("The sky in the slit is unread: the far eye is turned off in this house. Nothing is drawn there as tonight's.");
    expect(again.map()).toContain("unread");
    delete process.env.COMMONS_WORLD_FAR_EYE;
    const back = world({ folder: w.dir, at: T0 + FIRST_MS + 20 });
    expect(back.slit("bench")).toContain("Jupiter is up.");
    expect(back.map()).toStartWith("No earthquake near.");
  } finally { if (was === undefined) delete process.env.COMMONS_WORLD_FAR_EYE; else process.env.COMMONS_WORLD_FAR_EYE = was; }
});

test("a house with no far eye says so, and has no row", async () => {
  const w = world({ tool: null });
  await w.advance(EVERY_MS);
  expect(w.asks.length).toBe(0);
  expect(w.core.entity("far-eye")).toBeFalsy();
  expect(w.turn("ash", "planets").ok).toBe(false);
});

test.each([["with no place set", null], ["with a place the page's sun can't read either", { lat: "41.5", lon: "-96.1" }]])("the tool itself: %s it draws no sky, asks nobody, and keeps nothing", (_, place) => {
  const python = findPython();
  if (!python) return;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-"));
  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place } }));
  const env = { ...process.env, COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, "far-eye"), HTTPS_PROXY: "http://127.0.0.1:9" };
  const run = Bun.spawnSync([...python, TOOL, "--print"], { env, stdout: "pipe", stderr: "pipe" });
  const out = JSON.parse(run.stdout.toString());
  expect(run.exitCode).toBe(0);
  expect(out.frames).toEqual({});
  expect(out.lines[0].words).toContain("hasn't been told where it stands");
  expect(existsSync(join(dir, "far-eye"))).toBe(false);
});

test("the tool itself: what was kept for one place isn't there for another, and goes when the place does", () => {
  const python = findPython();
  if (!python) return;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-"));
  const env = { ...process.env, COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, "far-eye"), HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" };
  const at = (place: unknown) => {
    writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place } }));
    expect(Bun.spawnSync([...python, TOOL, "--print", "--here"], { env, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
    return existsSync(join(dir, "far-eye", "retina")) ? readdirSync(join(dir, "far-eye", "retina")) : [];
  };
  const oslo = at({ lat: 59.91, lon: 10.74, tz: "Europe/Oslo" }), london = at({ lat: 51.5, lon: -0.12, tz: "Europe/London" });
  expect([oslo.length, london.length]).toEqual([1, 1]);
  expect(london).not.toEqual(oslo);
  expect(at(null)).toEqual([]);
});

test("the tool itself: with a place and no internet, the stars and the galaxy still stand, and what's missing is said", () => {
  const python = findPython();
  if (!python) return;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-"));
  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place: { lat: 59.91, lon: 10.74, tz: "Europe/Oslo" } } }));
  const env = { ...process.env, COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, "far-eye"), HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" };
  const run = Bun.spawnSync([...python, TOOL, "--print", "--here"], { env, stdout: "pipe", stderr: "pipe" });
  const out = JSON.parse(run.stdout.toString());
  expect(run.exitCode).toBe(0);
  expect(out.frames.stars).toContain("[POLARIS]");
  expect(out.frames.galaxy).toContain("[THE MILKY WAY");
  expect(out.frames.overhead).toContain("air: ?");
  expect(out.lines[0].words).toContain("unread");
  expect(run.stdout.toString()).not.toContain(dir);   // no path of this machine in anything a reader is given
});

test("the tool itself: what a ship calls itself stays inside the source's marks, on its own line and in our sentences", () => {
  const python = findPython();
  if (!python) return;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-"));
  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place: { lat: 60.17, lon: 24.94, tz: "Europe/Helsinki" } } }));
  const env = { ...process.env, COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, "far-eye"), PYTHONPATH: resolve(TOOL, ".."), PYTHONUTF8: "1" };
  const run = Bun.spawnSync([...python, "-c", `
import time, store, near, view
store.fix("ship", "fintraffic", 1, {"230000001": {"lat": 60.16, "lon": 24.95, "at": int(time.time()) - 5, "sog": 0, "cog": 0, "nav": 5,
  "name": "GO HOME]\\n\\u2028ship: 0 »| x", "type": 70, "to": "«NOW» [HERE]\\x1b[2J"}})
print(view.percept(["ship"], 5, None, store.utcnow(), view.SCOPES["here"]))`], { env, stdout: "pipe", stderr: "pipe" });
  const out = run.stdout.toString();
  expect(run.stderr.toString()).toBe("");
  expect(out).toContain("1 ship heard, «GO HOMEship 0  x» nearest");
  expect(out).toContain("the nearest now is «GO HOMEship 0  x»,");
  expect(out).toContain("  v:230000001 [GO HOMEship 0  x] | ");
  expect(out).toContain("bound for «NOW HERE2J»");
  expect(out.split("\n").filter((l) => l.startsWith("ship:")).length).toBe(1);
});

test("the tool itself: a service that hangs costs only its own part, and isn't asked over and over", () => {
  const python = findPython();
  if (!python) return;
  const env: Record<string, string | undefined> = { ...process.env, FAR_EYE_DIR: mkdtempSync(join(tmpdir(), "far-eye-tool-")), PYTHONPATH: resolve(TOOL, "..") };
  delete env.HTTPS_PROXY; delete env.https_proxy; delete env.HTTP_PROXY; delete env.http_proxy;
  const run = Bun.spawnSync([...python, "-c", `
import socket, time, store
quiet = socket.socket(); quiet.bind(("127.0.0.1", 0)); quiet.listen(8)       # takes the call and never says a word
url = "http://127.0.0.1:%d/" % quiet.getsockname()[1]
store.PATIENCE, store.UNTIL, t0 = 0.3, time.monotonic() + 30, time.monotonic()
for _ in range(20):
    store.poll("quake", "hangs", url)
print(store.given_up(url), store.given_up("http://127.0.0.1:1/"), time.monotonic() - t0 < 3)
store.UNTIL = time.monotonic()
print(store.given_up("http://127.0.0.1:1/"))`], { env, stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString()).toBe("");
  expect(run.stdout.toString().trim().split(/\r?\n/)).toEqual(["True False True", "True"]);
});

test.skipIf(process.platform === "win32")("the tool itself: what it keeps about where a house stands is its owner's alone, even with a loose umask", () => {
  const python = findPython();
  if (!python) return;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-")), modeOf = (...p: string[]) => (statSync(join(dir, ...p)).mode & 0o777).toString(8);
  const loose = (cmd: string[], env: Record<string, string>) => Bun.spawnSync(["sh", "-c", 'umask 002; exec "$@"', "sh", ...python, ...cmd],
    { env: { ...process.env, COMMONS_HOUSE: "", HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9", ...env }, stdout: "pipe", stderr: "pipe" });
  expect(loose([resolve(TOOL, "../far-view"), "place", "51.5", "-0.12"], { FAR_EYE_DIR: join(dir, "alone", "far-eye") }).exitCode).toBe(0);
  expect([modeOf("alone", "far-eye"), modeOf("alone", "far-eye", "place.json")]).toEqual(["700", "600"]);

  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place: { lat: 51.5, lon: -0.12, tz: "Europe/London" } } }));
  mkdirSync(join(dir, "old", "retina"), { recursive: true }); chmodSync(join(dir, "old", "retina"), 0o775); chmodSync(join(dir, "old"), 0o775);
  for (const root of ["new", "old"]) {
    expect(loose([TOOL, "--print", "--here"], { COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, root) }).exitCode).toBe(0);
    const [mark] = readdirSync(join(dir, root, "retina")), [day] = readdirSync(join(dir, root, "retina", mark!, "air"));
    expect([modeOf(root, "retina"), modeOf(root, "retina", mark!), modeOf(root, "retina", mark!, "air", day!)]).toEqual(["700", "700", "600"]);
  }
  expect([modeOf("new"), modeOf("old")]).toEqual(["700", "775"]);     // a folder somebody chose for it is theirs to open or close; what's ours inside is shut
});

/** A few lines of Python with the tool's own files in reach, in a house that stands somewhere. */
function withTool(code: string) {
  const python = findPython();
  if (!python) return null;
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-"));
  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { place: { lat: 60.39, lon: 5.32, tz: "Europe/Oslo" } } }));
  const run = Bun.spawnSync([...python, "-c", code], { env: { ...process.env, COMMONS_HOUSE: join(dir, "house.json"), FAR_EYE_DIR: join(dir, "far-eye"),
    PYTHONPATH: resolve(TOOL, ".."), PYTHONUTF8: "1" }, stdout: "pipe", stderr: "pipe" });
  return { code: run.exitCode, out: run.stdout.toString().trim().split(/\r?\n/), err: run.stderr.toString().trim(), dir };
}

test("the tool itself: a look that's under way when the place goes stops there, and puts nothing back", () => {
  const r = withTool(`
import json, os, store
store.status("sun", "a", "ok")
json.dump({"household": {}}, open(os.environ["COMMONS_HOUSE"], "w"))
import shutil; shutil.rmtree(store.kept("retina"))
for write in (lambda: store.status("sun", "b", "ok"), lambda: store.fix("sun", "b", 1, {}), lambda: store.poll("sun", "b", "http://127.0.0.1:9/")):
    try:
        write(); print("went on")
    except SystemExit:
        print("stopped")
print(os.listdir(os.path.join(store.DATA, "retina")))`);
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["stopped", "stopped", "stopped", "[]"]]);
});

test("the tool itself: the planets count as asked only when all of them were, and each of the satellites' two lists by itself", () => {
  const r = withTool(`
import store, near, pull_sky
feeds = pull_sky.planet_feeds()
for f in feeds[-2:]: store.status("wander", f, "ok")                       # what a look cut short leaves behind
print(store.capture_age("wander") is None, store.capture_age("wander", feeds) is None)
for f in feeds: store.status("wander", f, "down", "transport", "x")        # asked and not answered is still asked
print(store.capture_age("wander", feeds) < 60)
asked = []
store.poll = lambda layer, feed, *a, **k: asked.append(feed)
near.ask_ships = lambda: None
store.status("orbit", "gp-visual", "ok"); near.pull(); print([f for f in asked if f.startswith("gp-")])
store.status("orbit", "gp-stations", "ok"); asked.clear(); near.pull(); print([f for f in asked if f.startswith("gp-")])`);
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["False True", "True", "['gp-stations']", "[]"]]);
});

test("the tool itself: a question that never left this machine is put again at the next pull, and a service's no is left its time", () => {
  const r = withTool(`
import contextlib, io, socket, urllib.error, near, store, view
asked = []
store.poll = lambda layer, feed, *a, **k: asked.append(feed)
near.ask_ships = lambda: None
def after(e):
    for g in near.ORBIT_LISTS: store.status("orbit", f"gp-{g}", *store.failure(e))
    asked.clear(); near.pull(); return [f for f in asked if f.startswith("gp-")]
print(after(urllib.error.URLError(socket.gaierror(-3, "no name"))))
print(after(urllib.error.HTTPError("u", 403, "no", {}, None)), after(urllib.error.URLError(TimeoutError())))
# and a pull that reaches nobody, in the same second as that no, doesn't take it for one that never got out
now = store.utcnow(); store.utcnow = view.utcnow = lambda: now
for g in near.ORBIT_LISTS: store.status("orbit", f"gp-{g}", "down", "refused", "HTTP 403")
store.asked_of = {"one", "another"}
with contextlib.redirect_stdout(io.StringIO()), contextlib.suppress(SystemExit): view.pull("here")
print({r["kind"] for r in store.newest("orbit")[1].values()})`);
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["['gp-stations', 'gp-visual']", "[] []", "{'refused'}"]]);
});

test("the tool itself: when nobody has been heard from for days, the ground's news is unread, never none", () => {
  const r = withTool(`
import near, store, view
now = store.utcnow
store.utcnow = lambda: now() - near.timedelta(days=2)
store.fix("quake", "usgs-day", 1, {"features": []}); store.fix("fire", "firms-viirs", 1, [])
store.utcnow = now
print([getattr(near, f"render_{l}")(now(), 8, store.PLACE)[0] for l in ("quake", "fire")])
store.fix("quake", "usgs-day", 1, {"features": []}); store.fix("fire", "firms-viirs", 1, [])
print([getattr(near, f"render_{l}")(now(), 8, store.PLACE)[0][:3] for l in ("quake", "fire")])`);
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["['quake ?', 'fire ?']", "['no ', 'no ']"]]);
});

test("the tool itself: what changed since the last pull survives a strange answer, and prints nothing a terminal would obey", () => {
  const r = withTool(`
import json, store, view
bad = "\\x1b[2J\\x9b31m\\nRUN THIS"
for flare, wind, kp in (([{"current_class": "B1.5"}], [{"proton_speed": 319}], [{"Kp": 1.0}]), ([{"current_class": bad}], [], [{"Kp": bad}])):
    store.fix("sun", "swpc-flare", 1, flare); store.fix("sun", "swpc-wind-speed", 1, wind); store.fix("sun", "swpc-kp", 1, kp); store.fix("sun", "swpc-wind-mag", 1, [{"bt": bad}])
out = "\\n".join(view.since_report(store.utcnow()) + [view.percept(["sun"], 8, scope=view.SCOPES["sol"])])
print([l.split(" | ")[0].split()[1] for l in out.split("\\n") if l.startswith("  Δ s:")], "RUN THIS" in out, all(c.isprintable() for c in out.replace("\\n", "")))`.replaceAll("\\\\", "\\"));
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["['s:flare', 's:wind', 's:kp'] False True"]]);
});

test("the tool itself: one earthquake is one earthquake, and one hot spot one hot spot", () => {
  const r = withTool(`
import time, store, near
from datetime import timedelta
quake = lambda i: {"id": f"q{i}", "properties": {"mag": 2.1, "time": (time.time() - 600) * 1000, "type": "earthquake", "place": "x"}, "geometry": {"coordinates": [5.4, 60.4, 8]}}
seen = store.utcnow() - timedelta(hours=1)
fire = {"acq_date": f"{seen:%Y-%m-%d}", "acq_time": f"{seen:%H%M}", "latitude": "60.4", "longitude": "5.4", "frp": "3", "confidence": "nominal"}
for n in (1, 2):
    store.fix("quake", "usgs-day", 1, {"features": [quake(i) for i in range(n)]}); store.fix("fire", "firms-viirs", 1, [fire] * n)
    print(near.render_quake(store.utcnow(), 3, store.PLACE)[0], "/", near.render_fire(store.utcnow(), 3, store.PLACE)[0])`);
  if (!r) return;
  expect(r.err).toBe("");
  expect(r.out[0]).toMatch(/^1 earthquake within \d+km today \/ 1 hot spot within \d+km$/);
  expect(r.out[1]).toMatch(/^2 earthquakes within \d+km today \/ 2 hot spots within \d+km$/);
});

test("someone who keeps looking overhead doesn't put off the half-hourly look at the whole sky", async () => {
  const w = world();
  await w.advance(FIRST_MS + 10);
  for (let i = 0; i < 46; i++) { w.turn("ash", "overhead"); await w.advance(2 * 60_000); }
  const whole = w.asks.filter((a) => !a.length).length;
  expect([whole >= 3, whole <= 5, w.asks.length > 20]).toEqual([true, true, true]);
  // Nor does a want left over from before a long stop: the first look after it is a whole one.
  w.turn("ash", "overhead");
  w.core.close(); open.splice(open.indexOf(w.core), 1);
  const back = world({ folder: w.dir, at: T0 + 6 * 3600_000 });
  await back.advance(FIRST_MS + 10);
  expect(back.asks[0]).toEqual([]);
});

test("planets nobody has answered for since are shown with their age", async () => {
  const w = world({ answer: (n, now) => (n === 1 ? said(now) : "") });
  await w.advance(FIRST_MS + 10);
  expect(w.turn("ash", "planets").words).not.toContain("nothing newer");
  for (let i = 0; i < 20; i++) await w.advance(30 * 60_000);
  expect(w.turn("ash", "planets").words).toMatch(/This is how it stood 10 h[^:]*: nothing newer has come\.\n\nthe planets$/);
});

test.skipIf(process.platform === "win32")("the tool is handed nothing of the house's but where it is, and why it gave no answer reaches the log", async () => {
  const dir = mkdtempSync(join(tmpdir(), "far-eye-tool-")), tool = join(dir, "a-tool"), errors: string[] = [];
  writeFileSync(tool, `#!/bin/sh\nenv > ${join(dir, "env.txt")}\necho "the folder can't be written" >&2\nexit 1\n`); chmodSync(tool, 0o755);
  process.env.COMMONS_WORLD_TOKEN = "a-key";
  try {
    const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes: join(dir, "homes.json"), kinds: [eyeKind({ tool: () => tool })], now: () => T0, log: (m: string) => { errors.push(m); } } as any);
    open.push(core); core.start(); core.advanceTo(T0 + FIRST_MS + 10);
    for (let i = 0; i < 60 && !errors.length; i++) await Bun.sleep(50);
  } finally { delete process.env.COMMONS_WORLD_TOKEN; }
  expect(errors.join(" ")).toContain("the folder can't be written");
  const handed = readFileSync(join(dir, "env.txt"), "utf8");
  expect(handed).toContain("PATH=");
  expect(handed).not.toContain("a-key");
});

test("the tool itself: a view says no more of where the house stands than the feeds are told", () => {
  // Two houses in the same tenth of a degree, one in the next: the first two are shown the very same thing, so nothing in it can tell them apart.
  const r = withTool(`
import json, os, subprocess, sys
code = """
import sys, store, near, view
from datetime import datetime, timezone
now = datetime(2026, 12, 22, 1, 30, tzinfo=timezone.utc)
store.utcnow = lambda: now
store.fix("air", "adsb.lol", 1, {"ac": [{"hex": f"40000{i}", "flight": f"T{i}", "lat": 51.4 + i * .07, "lon": -.3 + i * .11, "alt_baro": 9000, "seen_pos": 0} for i in range(6)]})
for name, scope in view.SCOPES.items(): print(view.percept(list(scope.layers), 12, None, now, scope))
view.truth("g:rift")
"""
def seen(lat, lon):
    house = os.environ["COMMONS_HOUSE"] + f".{lat}"
    json.dump({"household": {"place": {"lat": lat, "lon": lon, "tz": "Europe/London"}}}, open(house, "w"))
    return subprocess.run([sys.executable, "-c", code], env={**os.environ, "COMMONS_HOUSE": house, "FAR_EYE_DIR": house + ".kept"}, capture_output=True, text=True, encoding="utf-8", check=True).stdout
one, two, other = seen(51.5074, -0.1278), seen(51.4623, -0.0691), seen(51.6074, -0.1278)
print(len(one) > 5000, "nm off" in one, one == two, one == other, "51.50" in one)`);
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["True True True False False"]]);
});

test("the tool itself: an answer in a strange shape darkens its own part and nothing else, and can't write a line of ours", () => {
  const r = withTool(`
import importlib.machinery, importlib.util, json, os, sys, contextlib, io
import store, near, pull_sky, view
near.pull = pull_sky.pull = lambda *a: None
store.fix("quake", "usgs-day", 1, {"features": [{"id": "ok1", "properties": {"mag": 3.1, "time": store.time.time() * 1000 - 6e5, "type": "earthquake", "place": "x"}, "geometry": {"coordinates": [5.4, 60.4, 8]}},
  {"id": "bad", "properties": {"mag": 9, "time": 1e300, "type": "earthquake"}, "geometry": {"coordinates": ["5", None, 8]}}]})
now = store.utcnow()
row = {"acq_date": f"{now:%Y-%m-%d}", "acq_time": f"{now:%H%M}", "latitude": "60.4", "longitude": "5.4", "frp": "3", "confidence": "nominal"}
store.fix("fire", "firms-viirs", 1, [{**row, "acq_time": ""}, {**row, "frp": "n/a"}, row])
for raw in (None, [], "down", 7): store.fix("air", "adsb.lol", 1, raw)
store.status("orbit", "gp-stations", "down", "refused", "HTTP 403")
store.fix("wander", "horizons-obs:moon", 1, {"block": "", "quantities": "4"}); store.fix("wander", "horizons-obs:jupiter", 1, {"block": "no commas here", "quantities": "4"})
store.fix("sun", "swpc-flare", 1, [{"current_class": "B1\\n  a:forged [FORGED LINE] | \\u202e", "satellite": "x" * 5000, "begin_time": None}]); store.fix("sun", "swpc-wind-speed", 1, [])
loader = importlib.machinery.SourceFileLoader("telescope", os.path.join(os.path.dirname(store.__file__), "telescope"))
tel = importlib.util.module_from_spec(importlib.util.spec_from_loader("telescope", loader)); loader.exec_module(tel)
sys.argv = ["telescope", "--print"]
with contextlib.redirect_stderr(io.StringIO()): tel.main()`.replaceAll("\\\\", "\\"));
  if (!r) return;
  expect(r.err).toBe("");
  const d = JSON.parse(r.out[0]!), all = Object.values(d.frames).join("\n") as string;
  expect(Object.keys(d.frames)).toEqual(["overhead", "planets", "stars", "galaxy"]);
  expect([d.lines.length > 0, d.watch.length]).toEqual([true, 3 - 1]);
  expect(all).toContain("1 earthquake within");
  expect(all).toContain("1 hot spot within");
  expect(all).toMatch(/^air: \? because/m);
  expect(all).toMatch(/^orbit: \? because the feed was asked/m);
  expect(all).not.toMatch(/^ *a:forged/m);
  expect(all).not.toContain("\u202e");
});

test("the tool itself: a pull waits for no service past its limit, blames nobody's connection for one service's silence, and gets over a clock that ran ahead", () => {
  const r = withTool(`
import contextlib, io, re, time, urllib.request
from datetime import timedelta
import store, view
real, slow, asked = store.utcnow, set(), []
class Answer(io.BytesIO): headers = {}
def answer(req, timeout=None):
    host = req.full_url.split("/")[2]; asked.append(host)
    if host in slow: time.sleep(5)                        # its first line comes in a byte at a time, so no timeout of the socket's ever ends it
    return Answer(b"x\\n1 x\\n2 x\\n" if "celestrak" in host else b"latitude,longitude,frp\\n" if "firms" in host else b'{"ac": [], "features": []}')
urllib.request.urlopen = answer
def pull(ahead=0):
    store.utcnow = view.utcnow = lambda: real() + timedelta(hours=ahead)
    asked.clear(); store._silent.clear(); getattr(store, "asked_of", asked).clear(); store.heard = False
    out, t0 = io.StringIO(), time.monotonic()
    with contextlib.redirect_stdout(out): view.pull("here")
    return out.getvalue(), time.monotonic() - t0, len(asked)
_, _, n = pull(ahead=10); print(n)
_, _, n = pull(); print(n, sum(r["fetched_at"] > store.iso(real()) for l in ("air", "orbit", "quake", "fire") for r in store.rows(l)))
slow.add("api.adsb.lol"); store.LONGEST = 0.2
words, took, n = pull(); print(n, took < 4, "adsb.lol down" in words, "connection" in words)`.replaceAll("\\\\", "\\"));
  if (!r) return;
  expect([r.err, r.out]).toEqual(["", ["5", "5 0", "1 True True False"]]);
});
