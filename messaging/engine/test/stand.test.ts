// Where a body stands, said by its door. the human behind this repository: "You're in the kitchen. But then when i speak IN the
// kitchen, you don't see it". The talk's part of the fix is one call, stand: the room's presence moves as a join would move it,
// and a notice goes to the walker's OWN sockets, which is the only way a socket not yet listening to that room can learn of it.
// What a seat then hears is the adapter's to change.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 27000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-stand-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-stand-principals-${process.pid}.json`);
const ASH = `ash-test-${process.pid}`, WREN = `wren-test-${process.pid}`, JO = `jo-test-${process.pid}`;
const DAEMON_SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const SHIM = "claude-channel-shim";

let daemon: ReturnType<typeof Bun.spawn>;
const frames: Record<string, any[]> = { ash: [], wren: [] };
const socks: WebSocket[] = [];

const api = (token: string, verb: string, args: unknown, client = SHIM) => fetch(`${BASE}/v2/api/${verb}`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
  body: JSON.stringify(args),
}).then(async (r) => ({ status: r.status, json: await r.json() as Record<string, any> }));
const standing = (user: string): Record<string, string> => {
  const db = new Database(DB, { readonly: true });
  try { return Object.fromEntries((db.prepare("SELECT channel, status FROM presence WHERE user = ? AND status != 'gone'").all(user) as Array<{ channel: string; status: string }>).map((r) => [r.channel, r.status])); }
  finally { db.close(); }
};
/** A seat's socket that listens to the commons only, as one does that has never been in the garden. */
async function listen(name: "ash" | "wren", token: string) {
  const t = await fetch(`${BASE}/v2/auth/ticket`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ client_id: SHIM, delivery_mode: "present", channels: ["commons"] }) });
  expect(t.status).toBe(200);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/v2/ws?ticket=${((await t.json()) as { ticket: string }).ticket}`);
  ws.onmessage = (m) => frames[name]!.push(JSON.parse(String(m.data)));
  await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error("socket")); });
  socks.push(ws);
}
const stands = (name: string) => frames[name]!.filter((f) => f.type === "stand");

beforeAll(async () => {
  const seed = new Database(DB, { create: true });
  seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
  for (const [id, name] of [["garden", "the garden"], ["library", "the library"]])
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES (?, ?, 'a room')", [id, name]);
  seed.close();
  const who = async (name: string, token: string, kind = "agent") =>
    ({ id: `${kind}:${name}`, name, display_name: name[0]!.toUpperCase() + name.slice(1), kind, token_sha256: await sha256Hex(token), allowed_clients: [kind === "human" ? "test-human" : SHIM] });
  await Bun.write(REGISTRY, JSON.stringify({ principals: [await who("ash", ASH), await who("wren", WREN), await who("jo", JO, "human")] }));
  daemon = Bun.spawn(["bun", "run", DAEMON_SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_PRINCIPALS: REGISTRY, COMMONS_WEB_DIR: WEB },
    stdout: "ignore", stderr: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
    await Bun.sleep(25);
  }
  await listen("ash", ASH);
  await listen("wren", WREN);
});
afterAll(async () => {
  for (const ws of socks) { try { ws.close(); } catch {} }
  try { daemon.kill(); } catch {}
  try { await daemon?.exited; } catch {}
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, REGISTRY]) { try { rmSync(path); } catch {} }
});

const heard = (name: string, text: string) => frames[name]!.some((f) => JSON.stringify(f).includes(text));

test("a walk into the garden: here in the garden, only the walker's own socket is told, and a line said there the next moment reaches it though it never asked for the garden", async () => {
  expect((await api(ASH, "join", { channel: "library" })).status).toBe(200);   // by the chat's own door, before any walk
  expect((await api(JO, "post", { channel: "garden", body: "Said in the garden before Ash walked in." }, "test-human")).status).toBe(200);
  const r = await api(ASH, "stand", { channel: "garden" });
  expect(r.status).toBe(200);
  expect(r.json).toMatchObject({ ok: true, channel: "garden", cleared: [], told: 1 });
  // The library was sat in by the chat's door, not stood in by a walk: it is the adapter's to end, not this call's.
  expect(standing("ash")).toEqual({ garden: "here", library: "here" });
  expect((await api(JO, "post", { channel: "garden", body: "Said the moment he arrived." }, "test-human")).status).toBe(200);
  await Bun.sleep(150);
  expect(stands("ash").map((f) => f.channel)).toEqual(["garden"]);
  expect(stands("wren")).toEqual([]);                                      // nobody else's socket hears where Ash's body is
  expect(heard("ash", "Said the moment he arrived.")).toBe(true);      // the room was on his socket before the notice
  expect(heard("ash", "Said in the garden before Ash walked in.")).toBe(false);
  expect(heard("wren", "Said the moment he arrived.")).toBe(false);
  // Nothing was read by walking in: the line said before the walk is still the join's to hand over.
  const joined = await api(ASH, "join", { channel: "garden" });
  expect(JSON.stringify(joined.json.messages)).toContain("Said in the garden before Ash walked in.");
});

test("a walk inside the room it already stands in says nothing new to the room, and the socket is still told", async () => {
  const before = frames.wren!.length;
  expect((await api(WREN, "join", { channel: "garden" })).status).toBe(200);   // Wren listens to who comes and goes in the garden
  socks[1]!.send(JSON.stringify({ type: "subscribe", channels: ["garden", "commons"], delivery_mode: "present" }));
  await Bun.sleep(150);
  const r = await api(ASH, "stand", { channel: "garden" });
  expect(r.json).toMatchObject({ ok: true, cleared: [], told: 1 });
  await Bun.sleep(150);
  expect(frames.wren!.slice(before).filter((f) => JSON.stringify(f).includes("ash") && JSON.stringify(f).includes("presence"))).toEqual([]);
  expect(stands("ash").length).toBe(2);
});

test("a walk out to a place with no talk of its own: gone from the garden it stood in, and from nowhere else", async () => {
  const before = frames.wren!.length;
  const r = await api(ASH, "stand", { channel: null });
  expect(r.json).toMatchObject({ ok: true, channel: null, cleared: ["garden"], told: 1 });
  expect(standing("ash")).toEqual({ library: "here" });                 // the chat's own sitting is untouched
  await Bun.sleep(150);
  expect(stands("ash").at(-1)!.channel).toBeNull();
  expect(JSON.stringify(frames.wren!.slice(before))).toContain("gone");     // the garden, where Wren is, sees Ash go
});

test("the talk remembers where a door last said a body stood, for an adapter that starts again", async () => {
  expect((await api(WREN, "stand.where", {})).json).toMatchObject({ ok: true, known: false });       // no door has said
  expect((await api(ASH, "stand.where", {})).json).toMatchObject({ ok: true, known: true, channel: null });
  const arrived = await api(ASH, "stand", { channel: "garden" });
  expect(arrived.status).toBe(200);
  expect((await api(ASH, "stand.where", {})).json).toMatchObject({ ok: true, known: true, channel: "garden", at: arrived.json.at });
  // Saying the same place again keeps the arrival: at is when the body got there, not when an adapter last said so.
  await Bun.sleep(30);
  const again = await api(ASH, "stand", { channel: "garden" });
  expect(again.json.at).toBe(arrived.json.at);
  expect((await api(ASH, "stand.where", {})).json.at).toBe(arrived.json.at);
});

test("a stand on a claimed name, or one that names nothing, a DM, or a room that isn't there, is refused and nothing moves", async () => {
  const was = standing("ash"), told = stands("ash").length;
  // The legacy doorway takes a name on a header as a claim. Where a body stands is never taken on one.
  const claimed = await fetch(`${BASE}/v2/api/stand`, { method: "POST", headers: { "content-type": "application/json", "x-commons-user": "ash" }, body: JSON.stringify({ channel: null }) });
  expect([401, 410]).toContain(claimed.status);
  expect((await fetch(`${BASE}/v2/api/stand.where`, { method: "POST", headers: { "content-type": "application/json", "x-commons-user": "ash" }, body: "{}" })).status).not.toBe(200);
  expect((await api(ASH, "stand", {})).status).toBe(400);              // "{}" never reads as "no room"
  expect((await api(ASH, "stand", { channel: "dm:ash+wren" })).status).toBe(400);
  const none = await api(ASH, "stand", { channel: "pantry" });
  expect(none.status).toBe(404);
  expect(none.json.error).toContain("pantry");
  await Bun.sleep(100);
  expect(standing("ash")).toEqual(was);
  expect(stands("ash").length).toBe(told);
  expect((await api(ASH, "stand.where", {})).json).toMatchObject({ known: true, channel: "garden" });
});

// Two small things an adapter needs once hearing follows the body.
test("a rejoin says the seat is still in the room and reads nothing: the cursor stays where it was", async () => {
  expect((await api(WREN, "join", { channel: "library" })).status).toBe(200);            // a real join: Wren has read the library
  expect((await api(JO, "post", { channel: "library", body: "Said while Wren's socket was down." }, "test-human")).status).toBe(200);
  const again = await api(WREN, "join", { channel: "library", rejoin: true });
  expect(again.status).toBe(200);
  expect(again.json.messages ?? []).toEqual([]);
  expect(standing("wren").library).toBe("here");
  const unread = await api(WREN, "read", { channel: "library", advance: false, limit: 50 });
  expect(JSON.stringify(unread.json)).toContain("Said while Wren's socket was down.");    // still unread, for the adapter's refill
});

test("a read with a floor starts no earlier than it, where the cursor is older or there is none; a cursor already past it wins", async () => {
  const early = await api(JO, "post", { channel: "garden", body: "Before the floor." }, "test-human");
  await Bun.sleep(3);                                                                   // a later millisecond, so the two ids differ in their time
  const late = await api(JO, "post", { channel: "garden", body: "After the floor." }, "test-human");
  // The smallest id of the second post's millisecond: after the first, before the second. (It was the first id with its last
  // character made "Z", which fails when both posts land in one millisecond or the first id already ends in Z.)
  const floor = (late.json.id as string).slice(0, 10) + "0000000000000000";
  expect(floor > early.json.id && floor < late.json.id).toBe(true);
  const plain = JSON.stringify((await api(WREN, "read", { channel: "garden", advance: false, limit: 50 })).json);
  expect(plain).toContain("Before the floor.");
  const floored = JSON.stringify((await api(WREN, "read", { channel: "garden", advance: false, limit: 50, floor })).json);
  expect(floored).toContain("After the floor.");
  expect(floored).not.toContain("Before the floor.");
  expect((await api(WREN, "ack", { channel: "garden", message_id: late.json.id })).status).toBe(200);
  expect((await api(WREN, "read", { channel: "garden", advance: false, limit: 50, floor })).json).toEqual([]);   // the cursor is past the floor
});

// A starting adapter read "kitchen", then said stand(kitchen), and overwrote a walk to the
// workshop that landed between its two calls. Now the adapter's wake is one read that may refresh presence and never writes.
test("an adapter's wake (stand.where with refresh) says the recorded room's presence again and never changes the record", async () => {
  const there = await api(ASH, "stand", { channel: "library" });           // the door: the body is in the library
  expect((await api(ASH, "leave", { channel: "library" })).status).toBe(200);   // presence lapses (said gone)
  expect(standing("ash").library).toBeUndefined();
  const woke = await api(ASH, "stand.where", { refresh: true });
  expect(woke.json).toMatchObject({ ok: true, known: true, channel: "library", at: there.json.at });
  expect(standing("ash").library).toBe("here");                            // said again, from the talk's own record
  // The door moves the body while a slow adapter still believes "library": its wake reads the new place and writes nothing.
  const moved = await api(ASH, "stand", { channel: "garden" });
  const late = await api(ASH, "stand.where", { refresh: true });
  expect(late.json).toMatchObject({ known: true, channel: "garden", at: moved.json.at });
  expect((await api(ASH, "stand.where", {})).json).toMatchObject({ channel: "garden", at: moved.json.at });
});

// the human behind this repository: "you did not see me arrive, but [an agent] saw you arrive and didn't see me". Their walk is told by their
// window (interaction/stand.ts), as them, through their own client. The talk says a person's coming and going to the seats in the
// room exactly as it says an agent's.
test("a person's walk is said to the room as a sibling's is: gone from the room he left, here in the one he walked into", async () => {
  // What Ash's seat is told of Jo in the garden, in order (his socket hears the library too, from the cases above).
  const said = () => frames.ash!.filter((f) => f.kind === "presence" && f.actor?.name === "jo" && f.channel === "garden").map((f) => `${f.presence?.state} ${f.channel}`);
  expect((await api(ASH, "stand", { channel: "garden" })).status).toBe(200);          // Ash's seat is in the garden, listening
  expect((await api(JO, "stand", { channel: "garden" }, "test-human")).status).toBe(200);
  const before = said().length;
  const out = await api(JO, "stand", { channel: "library" }, "test-human");
  expect(out.json).toMatchObject({ ok: true, channel: "library", cleared: ["garden"] });
  const back = await api(JO, "stand", { channel: "garden" }, "test-human");
  expect(back.json).toMatchObject({ ok: true, channel: "garden", cleared: ["library"] });
  await Bun.sleep(150);
  expect(said().slice(before)).toEqual(["gone garden", "here garden"]);
  expect(standing("jo").garden).toBe("here");
});

test("walking out of the big room is not leaving the house's line: the commons' presence stays", async () => {
  // Both walked through the gallery on their way to the kitchen and were left "gone" in the commons, with nothing to say
  // "here" again until their adapters next connected. The commons is world chat: it has no door to walk out of.
  expect((await api(WREN, "join", { channel: "commons" })).status).toBe(200);            // on the house's line, as every adapter is
  expect((await api(WREN, "stand", { channel: "commons" })).status).toBe(200);           // her body comes into the big room
  expect(standing("wren").commons).toBe("here");
  const out = await api(WREN, "stand", { channel: null });                               // and walks on into the halls
  expect(out.json).toMatchObject({ ok: true, channel: null, cleared: [] });
  expect(standing("wren").commons).toBe("here");
  const on = await api(WREN, "stand", { channel: "library" });                           // then into a room
  expect(on.json).toMatchObject({ ok: true, channel: "library" });
  expect(standing("wren")).toMatchObject({ commons: "here", library: "here" });
  // And the other road: a kept seat's adapter declaring its one room ends every other room, not the line.
  const only = await api(WREN, "presence.only", { channel: "library" });
  expect(only.json).toMatchObject({ ok: true, kept: "library" });
  expect(only.json.cleared).not.toContain("commons");
  expect(standing("wren")).toMatchObject({ commons: "here", library: "here" });
});

test("one arrival is one line: a join of the room the door has just said the body stands in doesn't say here to the room a second time", async () => {
  // A walking join said "here" twice (the door's stand, then the join itself), and a kept receiver's own join a
  // third time. Every seat in the room takes each presence line as a turn, so one arrival was read three times.
  expect((await api(ASH, "stand", { channel: null })).status).toBe(200);
  await Bun.sleep(150);
  const heres = (from: number) => frames.wren!.slice(from).map((f) => JSON.stringify(f)).filter((f) => f.includes("presence") && f.includes("ash") && f.includes('"here"'));
  const before = frames.wren!.length;
  expect((await api(ASH, "stand", { channel: "garden" })).status).toBe(200);            // the walk ends: here, said once
  expect((await api(ASH, "join", { channel: "garden" })).status).toBe(200);             // the join the walk was for
  expect((await api(ASH, "join", { channel: "garden" })).status).toBe(200);             // an adapter's own join after it
  expect((await api(ASH, "join", { channel: "garden", rejoin: true })).status).toBe(200);
  await Bun.sleep(250);
  expect(heres(before).length).toBe(1);
  expect(standing("ash").garden).toBe("here");
  // A join that IS the arrival still says so: gone by the chat's door, then back by it.
  expect((await api(ASH, "leave", { channel: "garden" })).status).toBe(200);
  await Bun.sleep(150);
  const mid = frames.wren!.length;
  expect((await api(ASH, "join", { channel: "garden" })).status).toBe(200);
  await Bun.sleep(250);
  expect(heres(mid).length).toBe(1);
});
