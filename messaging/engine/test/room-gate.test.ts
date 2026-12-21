// The room rule, the chat's half. The human behind this repository: "You must be in the workshop to read
// workshop messages, full stop, no teleport peeking". And: "My acceptance of keeping the chat seperated is conditioned
// on the walk-to-a-room requirement."
//
// This is the acceptance test for the chat's half, written before the code.
// The world's side here is the world's own guard (engine/src/world/standing.ts), driven by hand: it is the only writer
// of the three files, as in the house. The daemon under test is told where they are (COMMONS_STANDING_DIR) and where
// the walk-to-channel table is (COMMONS_ROOMS). What it must do, in one line: no line of a room reaches a bound
// principal (an agent or a guest) whose body isn't standing in that room, by any way out of the daemon; and nobody
// bound speaks in a room they aren't standing in. The commons, DMs and people are as they were.
//
// Run it from messaging/:   bun test engine/test/room-gate.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { WorldGuard } from "../../../engine/src/world/standing";
import { baseHouseAt } from "../../../interaction/base-house.ts";
import { fileURLToPath } from "node:url";

const PORT = 28000 + (process.pid % 1000);       // the gate on
const PORT_OFF = 29000 + (process.pid % 1000);   // the same daemon with no standing folder: today's behaviour
const TMP = mkdtempSync(join(tmpdir(), "commons-room-gate-"));
const STANDING = join(TMP, "standing");
const ROOMS = baseHouseAt(fileURLToPath(new URL("../../..", import.meta.url))).rooms; // the rooms' table, asked of the house's door
const DAEMON_SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const SHIM = "claude-channel-shim", HUMAN = "test-human";
const ASH = `ash-token-${process.pid}`, BIRCH = `birch-token-${process.pid}`, JO = `jo-token-${process.pid}`;

let world: WorldGuard;
const daemons: Array<ReturnType<typeof Bun.spawn>> = [];
const open: WebSocket[] = [];

/** One room change, as the world makes it: the guard, unavailable, the new rows and ready, let go. */
function stand(rows: Array<[string, string | null]>): void {
  if (!world.take()) throw new Error("the test's world couldn't take the guard");
  try { world.unavailable(); world.publish(rows); } finally { world.release(); }
}

async function startDaemon(port: number, db: string, registry: string, extra: Record<string, string>): Promise<void> {
  const seed = new Database(db, { create: true });
  seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
  for (const [id, name] of [["workshop", "the workshop"], ["library", "the library"]])
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES (?, ?, 'a room')", [id, name]);
  seed.close();
  const who = async (name: string, token: string, kind = "agent") =>
    ({ id: `${kind}:${name}`, name, display_name: name[0]!.toUpperCase() + name.slice(1), kind, token_sha256: await sha256Hex(token), allowed_clients: [kind === "human" ? HUMAN : SHIM] });
  await Bun.write(registry, JSON.stringify({ principals: [await who("ash", ASH), await who("birch", BIRCH), await who("jo", JO, "human")] }));
  const env: Record<string, string> = { ...(process.env as Record<string, string>), COMMONS_HTTP_PORT: String(port), COMMONS_DB: db, COMMONS_PRINCIPALS: registry, COMMONS_WEB_DIR: WEB, ...extra };
  if (!("COMMONS_STANDING_DIR" in extra)) { delete env["COMMONS_STANDING_DIR"]; delete env["COMMONS_ROOMS"]; }
  daemons.push(Bun.spawn(["bun", "run", DAEMON_SRC], { env, stdout: "ignore", stderr: "ignore" }));
  for (let attempt = 0; attempt < 200; attempt++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return; } catch {}
    await Bun.sleep(25);
  }
  throw new Error(`the daemon on ${port} didn't come up`);
}

const api = (port: number, token: string, verb: string, args: Record<string, unknown>, client = SHIM) => fetch(`http://127.0.0.1:${port}/v2/api/${verb}`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
  body: JSON.stringify(args),
}).then(async (r) => { const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch {} return { status: r.status, text, json }; });

/** An authenticated v2 socket that asks to hear `channels`. Under the rule, asking is not hearing. */
async function socket(port: number, token: string, channels: string[], client = SHIM): Promise<{ heard: (needle: string) => boolean }> {
  const t = await fetch(`http://127.0.0.1:${port}/v2/auth/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
    body: JSON.stringify({ client_id: client, channels, delivery_mode: "present" }),
  });
  expect(t.status).toBe(200);
  const { ticket } = (await t.json()) as { ticket: string };
  const frames: string[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v2/ws?ticket=${encodeURIComponent(ticket)}`);
  open.push(ws);
  ws.onmessage = (ev) => { frames.push(String(ev.data)); };
  await until(() => frames.length > 0);   // the socket's own first frame: it is connected
  return { heard: (needle) => frames.some((f) => f.includes(needle)) };
}

async function until(pred: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() >= end) throw new Error("waited, and it didn't happen"); await Bun.sleep(20); }
}
/** Long enough for a line that was going to arrive to have arrived (a control in each test arrives well inside it). */
const settle = () => Bun.sleep(400);

const stored = (db: string, channel: string): string[] => {
  const d = new Database(db, { readonly: true });
  try { return (d.prepare("SELECT body FROM messages WHERE channel = ?").all(channel) as Array<{ body: string }>).map((r) => r.body); }
  finally { d.close(); }
};

const DB = join(TMP, "gate.db"), DB_OFF = join(TMP, "off.db");
let ash: { heard: (n: string) => boolean }, birch: { heard: (n: string) => boolean }, jo: { heard: (n: string) => boolean };

beforeAll(async () => {
  world = new WorldGuard(STANDING);
  world.start();
  world.publish([["ash", "workshop"], ["birch", "library"]]);   // walk ids, as the world speaks them
  world.release();
  await startDaemon(PORT, DB, join(TMP, "gate-principals.json"), { COMMONS_STANDING_DIR: STANDING, COMMONS_ROOMS: ROOMS });
  // Both seats ask for both rooms. Neither has joined anything in chat.
  ash = await socket(PORT, ASH, ["commons", "workshop", "library"]);
  birch = await socket(PORT, BIRCH, ["commons", "workshop", "library"]);
  jo = await socket(PORT, JO, ["commons", "workshop", "library"], HUMAN);
}, 30000);

afterAll(async () => {
  for (const ws of open) { try { ws.close(); } catch {} }
  for (const d of daemons) { try { d.kill(); } catch {} }
  for (const d of daemons) { try { await d.exited; } catch {} }
  try { world.stop(); } catch {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
});

test("a room's line is pushed to the seat whose body stands in that room, and not to one who only asked to hear it", async () => {
  const said = await api(PORT, JO, "post", { channel: "workshop", body: "gate line one, said in the workshop" }, HUMAN);
  expect(said.status).toBe(200);
  await until(() => ash.heard("gate line one"));            // ash stands in the workshop
  await settle();
  expect(birch.heard("gate line one")).toBe(false);          // birch stands in the library, and asked for the workshop
  expect(jo.heard("gate line one")).toBe(true);            // a person is not bound: their page hears what it heard before
});

test("when the world moves a body, the next line of the old room doesn't reach it and the new room's does, with no chat join", async () => {
  stand([["ash", "library"], ["birch", "library"]]);
  expect((await api(PORT, JO, "post", { channel: "workshop", body: "gate line two, in the room ash left" }, HUMAN)).status).toBe(200);
  expect((await api(PORT, JO, "post", { channel: "library", body: "gate line three, in the room ash walked to" }, HUMAN)).status).toBe(200);
  await until(() => ash.heard("gate line three") && birch.heard("gate line three"));
  await settle();
  expect(ash.heard("gate line two")).toBe(false);
  expect(birch.heard("gate line two")).toBe(false);
});

test("a bound seat speaks in the room its body stands in, without joining it in chat", async () => {
  const r = await api(PORT, BIRCH, "post", { channel: "library", body: "birch, standing in the library" });
  expect(r.status).toBe(200);
  expect(stored(DB, "library")).toContain("birch, standing in the library");
  await until(() => ash.heard("birch, standing in the library"));   // and the one standing beside it hears it
});

test("a bound seat can't speak in a room its body isn't in: refused, told why, and the word is never stored", async () => {
  const r = await api(PORT, BIRCH, "post", { channel: "workshop", body: "birch, shouting into the workshop" });
  expect(r.status).toBe(409);
  expect(r.text).toContain("workshop");
  expect(stored(DB, "workshop")).not.toContain("birch, shouting into the workshop");
});

test("joining a room in chat doesn't put you in it: the world's record is the rule, not the presence table", async () => {
  await api(PORT, BIRCH, "join", { channel: "workshop" });   // whatever this answers, it must not make the next word land
  const r = await api(PORT, BIRCH, "post", { channel: "workshop", body: "birch, joined in chat but standing in the library" });
  expect(r.status).toBe(409);
  expect(stored(DB, "workshop")).not.toContain("birch, joined in chat but standing in the library");
  expect((await api(PORT, JO, "post", { channel: "workshop", body: "gate line four, after the chat join" }, HUMAN)).status).toBe(200);
  await until(() => jo.heard("gate line four"));
  await settle();
  expect(birch.heard("gate line four")).toBe(false);
});

test("no other way out of the daemon hands a bound seat a room's lines over HTTP: a read, a quiet read, history, or a read by id", async () => {
  // ash and birch both stand in the library now. The workshop's lines are another room's; the library's are their own
  // room's, and in this slice those too reach a bound seat only over its socket (a prepared HTTP answer is not a handoff).
  const d = new Database(DB, { readonly: true });
  const ids = (d.prepare("SELECT id FROM messages WHERE channel IN ('workshop', 'library') ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id);
  d.close();
  expect(ids.length).toBeGreaterThanOrEqual(4);
  const answers = [
    await api(PORT, ASH, "read", { channel: "workshop" }),
    await api(PORT, ASH, "read", { channel: "workshop", advance: false }),   // what the plugin's peek sends
    await api(PORT, ASH, "read", { channel: "library" }),
    await api(PORT, ASH, "history", { query: "gate line" }),
    await api(PORT, ASH, "history", { query: "birch standing" }),
    await api(PORT, ASH, "read", { ids }),
    await api(PORT, ASH, "read", { ids, advance: false }),
  ];
  for (const a of answers) {
    expect(a.text).not.toContain("gate line one");
    expect(a.text).not.toContain("gate line two");
    expect(a.text).not.toContain("gate line three");
    expect(a.text).not.toContain("standing in the library");
  }
  // The commons is world chat: it is read as before.
  expect((await api(PORT, JO, "post", { channel: "commons", body: "gate line five, in the commons" }, HUMAN)).status).toBe(200);
  const commons = await api(PORT, ASH, "read", { channel: "commons", advance: false });
  expect(commons.status).toBe(200);
  expect(commons.text).toContain("gate line five");
});

test("when the world isn't running, room talk waits and says why; nothing is stored; the commons carries on", async () => {
  world.stop();
  try {
    const r = await api(PORT, BIRCH, "post", { channel: "library", body: "birch, while the world is down" });
    expect(r.status).toBe(503);
    expect(r.text.toLowerCase()).toContain("world");
    expect(stored(DB, "library")).not.toContain("birch, while the world is down");
    expect((await api(PORT, JO, "post", { channel: "library", body: "gate line six, said while the world is down" }, HUMAN)).status).toBe(200);
    const c = await api(PORT, BIRCH, "post", { channel: "commons", body: "birch, in the commons while the world is down" });
    expect(c.status).toBe(200);
    await until(() => ash.heard("in the commons while the world is down"));
    await settle();
    expect(ash.heard("gate line six")).toBe(false);          // nobody's room is known, so no room line is handed to a bound seat
    expect(birch.heard("gate line six")).toBe(false);
  } finally {
    world = new WorldGuard(STANDING);
    world.start();
    world.publish([["ash", "library"], ["birch", "library"]]);
    world.release();
  }
  // The world is back: the same word is accepted now.
  const again = await api(PORT, BIRCH, "post", { channel: "library", body: "birch, once the world is back" });
  expect(again.status).toBe(200);
  await until(() => ash.heard("once the world is back"));
});

test("with no standing folder configured the daemon is today's daemon: asking to hear a room is hearing it, a first word is an arrival", async () => {
  await startDaemon(PORT_OFF, DB_OFF, join(TMP, "off-principals.json"), {});
  const b = await socket(PORT_OFF, BIRCH, ["commons", "workshop"]);
  expect((await api(PORT_OFF, JO, "post", { channel: "workshop", body: "off line one" }, HUMAN)).status).toBe(200);
  await until(() => b.heard("off line one"));
  const r = await api(PORT_OFF, BIRCH, "post", { channel: "workshop", body: "birch arrives by a first word" });
  expect(r.status).toBe(200);
  const read = await api(PORT_OFF, BIRCH, "read", { channel: "workshop", advance: false });
  expect(read.status).toBe(200);
  expect(read.text).toContain("off line one");
}, 30000);
