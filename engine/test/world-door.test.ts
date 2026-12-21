import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEngine, type EngineWorld } from "../../interaction/test/engine-world.ts";

// The world's door: what the root can't see from where it stands. Its test verbs are all sent with empty
// args, which every verb refuses anyway, so a test flag that leaked into a plain engine would still pass it; these send good ones.

const ROOT = join(import.meta.dir, "..", "..");
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const HOMES = { wren: "river/bank", ellis: "river/bank", ash: "kitchen/north-door", jo: "commons/porch" };
const open: EngineWorld[] = [];
const made: string[] = [];
const tmp = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
afterEach(async () => { for (const w of open.splice(0)) await w.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
async function world(o: Partial<Parameters<typeof openEngine>[0]> = {}) { const w = await openEngine({ homes: HOMES, now: T0, ...o }); open.push(w); return w; }

test("with no test flags, test verbs with good args don't exist either, and nothing they'd arm is armed", async () => {
  const w = await world({ plain: true });
  for (const [verb, args] of [["test.advance", { ms: 1000 }], ["test.checkpoint", {}], ["test.fault", { point: "after-commit" }], ["test.spawn", { id: "p", kind: "probe", at: "river/bank" }], ["test.move", { to: "river/north-end" }], ["test.reload", { entry: join(ROOT, "interaction", "test", "engine-kinds", "kinds.ts") }]] as const) {
    const r = await w.raw({ token: "wren", body: { verb, args } });
    expect([verb, r.ok, r.why]).toEqual([verb, false, `there's no "${verb}" here`]);
  }
  expect((await w.intent("wren", "mark", { kind: "stone" })).ok).toBe(true); // no fault was armed: it's still here and answering
  expect((await w.intent("wren", "look")).ok).toBe(true);
  expect(w.entity("wren").rev).toBe(0); // and test.move didn't move her
});

test("an act carries seen; a read doesn't need it; every answer says the body's seen as it now stands", async () => {
  const w = await world();
  for (const [verb, args] of [["mark", { kind: "stone" }], ["go", { to: "river/north-end" }], ["call", { name: "ellis" }]] as const) {
    const r = await w.raw({ token: "wren", body: { verb, args } });
    expect([verb, r.ok, /carries seen/.test(r.why)]).toEqual([verb, false, true]);
  }
  expect(w.entity("wren")).toMatchObject({ rev: 0, acts: 0 });
  const look = await w.raw({ token: "wren", body: { verb: "look" } });
  expect(look).toMatchObject({ ok: true, seen: { rev: 0, acts: 0 } });
  const marked = await w.raw({ token: "wren", body: { verb: "mark", args: { kind: "stone" }, seen: look.seen } });
  expect(marked).toMatchObject({ ok: true, seen: { rev: 0, acts: 1 } });
  const went = await w.raw({ token: "wren", body: { verb: "go", args: { to: "river/north-end" }, seen: marked.seen } });
  expect(went).toMatchObject({ ok: true, seen: { rev: 1, acts: 2 } });
});

test("the engine writes the proof, one line per intent it served, \"<pid> <principal> <verb>\"", async () => {
  const proof = join(tmp("door-proof-"), "proof");
  const had = process.env.ENGINE_WORLD_PROOF;
  process.env.ENGINE_WORLD_PROOF = proof;
  try {
    const w = await world();
    await w.intent("wren", "look");
    await w.intent("ellis", "go", { to: "river/north-end" });
    await w.raw({ token: null, body: { verb: "look" } }); // unauthenticated: not served, not written
    expect(readFileSync(proof, "utf8").trim().split("\n")).toEqual([`${w.pid()} wren look`, `${w.pid()} ellis go`]);
  } finally { if (had === undefined) delete process.env.ENGINE_WORLD_PROOF; else process.env.ENGINE_WORLD_PROOF = had; }
});

test("the port is bound before the world moves: a second engine on the same folder dies on the bind before its catch-up fires a wake", async () => {
  const w = await world({ kinds: true });
  await w.spawn("p", "probe", "river/bank", { wakeIn: 1000 });
  const port = /Listening on 127\.0\.0\.1:(\d+)/.exec(w.logs())![1];
  // A second daemon, started by mistake on the same world, its clock well past the probe's due, on the port that's taken.
  const elsewhere = tmp("door-second-");
  writeFileSync(join(elsewhere, "yard.md"), "");
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    COMMONS_DB: join(w.dbPath, "..", "commons.db"), COMMONS_WORLD_DB: w.dbPath, COMMONS_WORLD_HOMES: join(w.dbPath, "..", "homes.json"),
    COMMONS_PRINCIPALS: join(w.dbPath, "..", "principals.json"), COMMONS_HTTP_PORT: port, COMMONS_BIND: "127.0.0.1",
    COMMONS_WORLD_KINDS: join(ROOT, "interaction", "test", "engine-kinds", "kinds.ts"), COMMONS_WORLD_CLOCK: String(T0 + 60_000),
    COMMONS_GLANCE: "http://127.0.0.1:9/none", COMMONS_YARD: join(elsewhere, "yard.md"), COMMONS_ROOM_SENSE: elsewhere, COMMONS_PAPER_DIR: elsewhere,
    COMMONS_WINDOW_SHELF: join(elsewhere, "shelf.jsonl"), COMMONS_QUIET_WINDOWS: join(elsewhere, "windows.jsonl"), COMMONS_SEATS: elsewhere,
    COMMONS_LOGS: elsewhere, COMMONS_CAT: "off",
  };
  const second = Bun.spawnSync(["bun", join(ROOT, "engine", "src", "daemon.ts"), "--world-test"], { cwd: ROOT, env, timeout: 20_000 });
  expect(second.exitCode).not.toBe(0);
  const db = new Database(w.dbPath, { readonly: true });
  try { expect(JSON.parse((db.query("SELECT data FROM entities WHERE id = 'p'").get() as any).data).woke).toBeUndefined(); }
  finally { db.close(); }
  expect(existsSync(w.dbPath)).toBe(true);
});

test("a folder the world won't keep its state in refuses before anything is written: no world.db, and no commons.db either", () => {
  const dir = tmp("door-unsafe-");
  const env: Record<string, string | undefined> = { ...process.env, COMMONS_WORLD_DB: join(dir, "world.db"), COMMONS_DB: join(dir, "commons.db"), COMMONS_HTTP_PORT: "0" };
  // Windows has no mode bits to read; there the folder is unsafe by lying outside the profile the world is told is the person's.
  if (process.platform === "win32") env.USERPROFILE = tmp("door-profile-");
  else require("node:fs").chmodSync(dir, 0o777); // anyone can write it
  const r = Bun.spawnSync(["bun", join(ROOT, "engine", "src", "daemon.ts")], { cwd: ROOT, env, timeout: 15000 });
  expect(r.exitCode).toBe(2);
  expect(r.stderr.toString()).toMatch(/won't keep its state in this folder/);
  expect(require("node:fs").readdirSync(dir)).toEqual([]);
});

test("a mudlib that won't build at boot doesn't take speech or the world down: it's logged, and the world opens with no kinds", async () => {
  const w = await world({ kinds: true });
  await w.spawn("probe-9", "probe", "river/bank", { wakeIn: 1000 });
  await w.restart({ mudlib: "kinds-broken" });
  expect(w.logs()).toContain("the mudlib was refused at boot");
  expect((await w.intent("wren", "look")).ok).toBe(true);
  await w.say("wren", "river", "still here");
  await w.advance(5000);
  expect(w.entity("probe-9").wake_at).toBeNull(); // no kind to wake it: it sleeps until one comes back
  expect((await w.reload("kinds-v2")).ok).toBe(true);
  expect(w.entity("probe-9").wake_at).not.toBeNull(); // and a reload asks it again
});

test("the proof is a test's ruler: without the test flags no line is written", async () => {
  const proof = join(tmp("door-proof-plain-"), "proof");
  const had = process.env.ENGINE_WORLD_PROOF;
  process.env.ENGINE_WORLD_PROOF = proof;
  try {
    const w = await world({ plain: true });
    await w.intent("wren", "look");
    expect(existsSync(proof)).toBe(false);
  } finally { if (had === undefined) delete process.env.ENGINE_WORLD_PROOF; else process.env.ENGINE_WORLD_PROOF = had; }
});

/** A raw socket on the world, as a shim would hold one: its frames, from the first. */
async function socket(w: EngineWorld, name: string, query: string) {
  const tokens = JSON.parse(readFileSync(w.env.COMMONS_WORLD_TOKENS!, "utf8"));
  const t = await fetch(`${w.env.COMMONS_WORLD_URL}/v2/auth/ticket`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[name]}` }, body: JSON.stringify({ client_id: "claude-channel-shim", channels: ["commons"], delivery_mode: "present" }) });
  const { ticket } = await t.json() as { ticket: string };
  const frames: any[] = [];
  const ws = new WebSocket(`${w.env.COMMONS_WORLD_URL!.replace(/^http/, "ws")}/v2/ws?ticket=${ticket}&world=1${query}`);
  ws.onmessage = (m) => frames.push(JSON.parse(String(m.data)));
  await new Promise((r) => { ws.onopen = r; });
  await Bun.sleep(150);
  ws.close();
  return frames.filter((f) => f.type === "world");
}

test("a socket that asks for the world with no cursor is told it's a gap, to look afresh; one with a cursor the world covers isn't", async () => {
  const w = await world();
  await w.intent("wren", "mark", { kind: "stone" }); // something told, before either socket
  const none = await socket(w, "ellis", "");
  expect(none[0]).toMatchObject({ gap: true, why: "no cursor" });
  const covered = await socket(w, "ellis", `&world_since=${none.find((f) => f.seq !== undefined)?.seq ?? 0}`);
  expect(covered.filter((f) => f.gap)).toEqual([]);
});
