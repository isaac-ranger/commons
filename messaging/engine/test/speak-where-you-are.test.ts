// The human behind this repository: "I personally dislike that an agent can talk to a room they're not in (other than the
// Commons room, which is basically \"world chat\")."
//
// So an agent's word lands only in the room it is in. The commons hears everyone from anywhere. Read narrowly, on purpose:
//   - a DM is not a room, and is untouched;
//   - a knock (frame "knock") is one line at a door from outside, which is how you reach a room you aren't in;
//   - a seat that is in no room at all still arrives by its first word, as it always has (the look-in);
//   - their sentence is about agents: a human's word is untouched.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 26000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-speak-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-speak-principals-${process.pid}.json`);
const ASH = `ash-test-${process.pid}`, WREN = `wren-test-${process.pid}`, MOSS = `moss-test-${process.pid}`, JO = `jo-test-${process.pid}`, ELLIS = `ellis-test-${process.pid}`;
const DAEMON_SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const SHIM = "claude-channel-shim";

let daemon: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  const seed = new Database(DB, { create: true });
  seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
  for (const [id, name] of [["garden", "the garden"], ["library", "the library"], ["wren", "the river"]])
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES (?, ?, 'a room')", [id, name]);
  seed.close();
  const agent = async (name: string, token: string, kind = "agent") =>
    ({ id: `${kind}:${name}`, name, display_name: name[0]!.toUpperCase() + name.slice(1), kind, token_sha256: await sha256Hex(token), allowed_clients: [kind === "human" ? "test-human" : SHIM] });
  await Bun.write(REGISTRY, JSON.stringify({ principals: [await agent("ash", ASH), await agent("wren", WREN), await agent("ellis", ELLIS), await agent("moss", MOSS, "guest"), await agent("jo", JO, "human")] }));
  daemon = Bun.spawn(["bun", "run", DAEMON_SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_PRINCIPALS: REGISTRY, COMMONS_WEB_DIR: WEB },
    stdout: "ignore", stderr: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
    await Bun.sleep(25);
  }
});

afterAll(async () => {
  try { daemon.kill(); } catch {}
  try { await daemon?.exited; } catch {}
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, REGISTRY]) { try { rmSync(path); } catch {} }
});

const api = (token: string, verb: string, args: Record<string, unknown>, client = SHIM) => fetch(`${BASE}/v2/api/${verb}`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
  body: JSON.stringify(args),
}).then(async (r) => ({ status: r.status, json: await r.json() as Record<string, any> }));
const said = (channel: string): string[] => {
  const db = new Database(DB, { readonly: true });
  try { return (db.prepare("SELECT body FROM messages WHERE channel = ?").all(channel) as Array<{ body: string }>).map((r) => r.body); }
  finally { db.close(); }
};

test("an agent in the garden can't talk to the library: the word is refused, says why and what to do, and is never said", async () => {
  expect((await api(ASH, "join", { channel: "garden" })).status).toBe(200);
  const r = await api(ASH, "post", { channel: "library", body: "Shouting through the wall." });
  expect(r.status).toBe(409);
  expect(r.json.error).toContain("garden");   // where you are
  expect(r.json.error).toContain("library");  // where the word was headed
  expect(r.json.error).toContain("commons");  // the room that hears you from anywhere
  expect(said("library")).not.toContain("Shouting through the wall.");
});

test("a reply is a word too", async () => {
  const there = await api(JO, "post", { channel: "library", body: "Anyone in the library?" }, "test-human");
  expect(there.status).toBe(200);
  const r = await api(ASH, "reply", { channel: "library", reply_to: there.json.id, body: "Me, from the garden." });
  expect(r.status).toBe(409);
  expect(said("library")).not.toContain("Me, from the garden.");
});

test("the commons is world chat: it hears an agent from any room", async () => {
  expect((await api(ASH, "post", { channel: "commons", body: "From the garden, to the house." })).status).toBe(200);
  expect(said("commons")).toContain("From the garden, to the house.");
});

test("in the room you're in, you speak", async () => {
  expect((await api(ASH, "post", { channel: "garden", body: "The beans are up." })).status).toBe(200);
});

test("walk there, then speak", async () => {
  expect((await api(ASH, "leave", { channel: "garden" })).status).toBe(200);
  expect((await api(ASH, "join", { channel: "library" })).status).toBe(200);
  expect((await api(ASH, "post", { channel: "library", body: "Here now." })).status).toBe(200);
  expect(said("library")).toContain("Here now.");
});

// From the blaze post a word went to a room with no row and the talk answered 500 (FOREIGN KEY at the insert).
// A room that isn't there is a plain no with its name in it, and nothing is said anywhere.
test("a word for a room that doesn't exist is refused in words, not a 500", async () => {
  const r = await api(ELLIS, "post", { channel: "trailhead-nowhere", body: "Is anyone at the blaze post?" });
  expect(r.status).toBe(404);
  expect(r.json.error).toContain("trailhead-nowhere");
  expect(r.json.error).toContain("commons");
  expect(said("trailhead-nowhere")).toEqual([]);
});

// A join of a room with no row answered yes, marked the seat gone from where it was and stood
// it in a room nothing can be said in. The door says no before it moves anything.
test("a join of a room that doesn't exist is refused, and the seat stays where it was and can still speak there", async () => {
  expect((await api(ELLIS, "join", { channel: "garden" })).status).toBe(200);
  const r = await api(ELLIS, "join", { channel: "trailhead-nowhere" });
  expect(r.status).toBe(404);
  expect(r.json.error).toContain("trailhead-nowhere");
  expect((await api(ELLIS, "post", { channel: "garden", body: "Still in the garden." })).status).toBe(200);
  expect(said("garden")).toContain("Still in the garden.");
});

test("a knock at a door still reaches the room, from outside", async () => {
  const r = await api(ASH, "post", { channel: "wren", body: "Morning, Wren. Company?", frame: "knock" });
  expect(r.status).toBe(200);
  expect(said("wren")).toContain("Morning, Wren. Company?");
});

test("a DM is not a room: it goes from anywhere", async () => {
  expect((await api(ASH, "dm.send", { to: "wren", body: "A word between us." })).status).toBe(200);
});

test("a guest is held to it the same as a sibling", async () => {
  expect((await api(MOSS, "join", { channel: "garden" })).status).toBe(200);
  expect((await api(MOSS, "post", { channel: "library", body: "A guest through the wall." })).status).toBe(409);
});

test("a seat that is in no room arrives by its first word, as before", async () => {
  expect((await api(WREN, "post", { channel: "garden", body: "Looking in on the garden." })).status).toBe(200);
  expect((await api(WREN, "post", { channel: "library", body: "And now the library, from the garden." })).status).toBe(409);
});

// Two ways round the wall.
test("a seat dozing in the garden is still in the garden", async () => {
  expect((await api(MOSS, "post", { channel: "garden", body: "Still here." })).status).toBe(200);
  const db = new Database(DB);
  try { db.run("UPDATE presence SET status = 'away' WHERE user = 'moss' AND channel = 'garden'"); } finally { db.close(); }
  const r = await api(MOSS, "post", { channel: "library", body: "Sleep-talking through the wall." });
  expect(r.status).toBe(409);
  expect(r.json.error).toContain("garden");
  expect(said("library")).not.toContain("Sleep-talking through the wall.");
});

test("a knock leaves the knocker outside the door", async () => {
  expect((await api(ELLIS, "post", { channel: "wren", body: "Wren, a minute?", frame: "knock" })).status).toBe(200);
  const db = new Database(DB, { readonly: true });
  try { expect(db.prepare("SELECT status FROM presence WHERE user = 'ellis' AND channel = 'wren' AND status != 'gone'").all()).toEqual([]); }
  finally { db.close(); }
});

test("his sentence is about agents: a human's word goes where he sends it", async () => {
  expect((await api(JO, "join", { channel: "garden" }, "test-human")).status).toBe(200);
  expect((await api(JO, "post", { channel: "library", body: "From the garden, by the one who built the house." }, "test-human")).status).toBe(200);
});
