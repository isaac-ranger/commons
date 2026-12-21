// A room's air, run as a service. Under the room rule room.air is closed to a
// bound caller, and "a sibling's room would stop speaking its weather unless its air ran as a service." Nobody had built
// that. With the rule on, the living room, the scaffold, the trailhead, the workshop and
// the lookout all go quiet, because each room's air runs as its keeper.
//
// What the talk must do: a registry record of kind service that carries air_for, a list of rooms, speaks the
// air of those rooms, rule on or off. And it does nothing else. A plain service is unbound by the rule everywhere (room-gate's
// exempt), so an air token kept in a keeper's home must not be one: it would post into and hear any room from anywhere, which
// is the walk rule undone for whoever holds the file. So every other door a token opens is refused to it, by the talk itself.
//
// Run it from messaging/:   bun test engine/test/room-air-service.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { WorldGuard } from "../../../engine/src/world/standing";
import { baseHouseAt } from "../../../interaction/base-house.ts";
import { fileURLToPath } from "node:url";

const PORT = 26000 + (process.pid % 1000);       // the rule on
const PORT_OFF = 27000 + (process.pid % 1000);   // the same daemon with no standing folder
const TMP = mkdtempSync(join(tmpdir(), "commons-room-air-"));
const STANDING = join(TMP, "standing");
const ROOMS = baseHouseAt(fileURLToPath(new URL("../../..", import.meta.url))).rooms;
const DAEMON_SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const HOUSE = join(TMP, "house.json");
const SHIM = "claude-channel-shim", HUMAN = "test-human", KIT = "air-kit";
const tok = (n: string) => `${n}-token-${process.pid}`;
const ASH = tok("ash"), BIRCH = tok("birch"), JO = tok("jo"), AIR = tok("air-ash"), ODD = tok("air-odd");

let world: WorldGuard;
const daemons: Array<ReturnType<typeof Bun.spawn>> = [];
const open: WebSocket[] = [];

async function startDaemon(port: number, db: string, registry: string, extra: Record<string, string>): Promise<void> {
  const seed = new Database(db, { create: true });
  seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
  for (const [id, name] of [["workshop", "the workshop"], ["library", "the library"]] as Array<[string, string]>)
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES (?, ?, 'a room')", [id, name]);
  seed.close();
  const who = async (name: string, token: string, kind = "agent", more: Record<string, unknown> = {}) =>
    ({ id: `${kind}:${name}`, name, display_name: name, kind, token_sha256: await sha256Hex(token), allowed_clients: [kind === "human" ? HUMAN : kind === "service" || "air_for" in more ? KIT : SHIM], ...more });
  await Bun.write(registry, JSON.stringify({ principals: [
    await who("ash", ASH), await who("birch", BIRCH), await who("jo", JO, "human"),
    await who("air-ash", AIR, "service", { air_for: ["workshop"] }),   // ash keeps the workshop's air; this is its voice
    await who("air-odd", ODD, "agent", { air_for: ["library"] }),      // a record written wrong: air_for on something that isn't a service
  ] }));
  const env: Record<string, string> = { ...(process.env as Record<string, string>), COMMONS_HTTP_PORT: String(port), COMMONS_DB: db, COMMONS_PRINCIPALS: registry, COMMONS_WEB_DIR: WEB, COMMONS_HOUSE: HOUSE, ...extra };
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
const get = (port: number, token: string, path: string, client = KIT) =>
  fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}`, "x-commons-client": client } }).then(async (r) => { await r.body?.cancel(); return r.status; });
const ticket = (port: number, token: string, channels: string[], client: string) => fetch(`http://127.0.0.1:${port}/v2/auth/ticket`, {
  method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
  body: JSON.stringify({ client_id: client, channels, delivery_mode: "present" }) });

async function socket(port: number, token: string, channels: string[], client = SHIM): Promise<{ heard: (needle: string) => boolean }> {
  const t = await ticket(port, token, channels, client);
  expect(t.status).toBe(200);
  const frames: string[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v2/ws?ticket=${encodeURIComponent(((await t.json()) as { ticket: string }).ticket)}`);
  open.push(ws);
  ws.onmessage = (ev) => { frames.push(String(ev.data)); };
  await until(() => frames.length > 0);
  return { heard: (needle) => frames.some((f) => f.includes(needle)) };
}
async function until(pred: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() >= end) throw new Error("waited, and it didn't happen"); await Bun.sleep(20); }
}
const settle = () => Bun.sleep(400);

const rows = (db: string, channel: string): Array<{ author: string; body: string; metadata: string | null }> => {
  const d = new Database(db, { readonly: true });
  try { return d.prepare("SELECT author, body, metadata FROM messages WHERE channel = ?").all(channel) as Array<{ author: string; body: string; metadata: string | null }>; }
  finally { d.close(); }
};
const count = (db: string): number => { const d = new Database(db, { readonly: true }); try { return (d.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n; } finally { d.close(); } };
/** Someone on the room's roster, as a join writes it: a room's air speaks only when someone is there. */
const seat = (db: string, user: string, channel: string): void => {
  const d = new Database(db);
  const now = new Date().toISOString();
  try { d.prepare("INSERT INTO presence (user, channel, last_seen, status, since, looked_in) VALUES (?, ?, ?, 'here', ?, 0) ON CONFLICT(user, channel) DO UPDATE SET last_seen = excluded.last_seen, status = 'here', since = excluded.since").run(user, channel, now, now); }
  finally { d.close(); }
};

const DB = join(TMP, "on.db"), DB_OFF = join(TMP, "off.db");
let ash: { heard: (n: string) => boolean }, birch: { heard: (n: string) => boolean };

beforeAll(async () => {
  writeFileSync(HOUSE, JSON.stringify({ household: { siblings: ["ash", "birch"], humans: ["jo"] },
    rooms: [{ id: "workshop", name: "the workshop", keeper: "ash" }, { id: "library", name: "the library", keeper: "birch" }] }));
  world = new WorldGuard(STANDING);
  world.start();
  world.publish([["ash", "workshop"], ["birch", "library"]]);
  world.release();
  await startDaemon(PORT, DB, join(TMP, "on-principals.json"), { COMMONS_STANDING_DIR: STANDING, COMMONS_ROOMS: ROOMS });
  ash = await socket(PORT, ASH, ["commons"]);
  birch = await socket(PORT, BIRCH, ["commons"]);
  seat(DB, "ash", "workshop");
}, 30000);

afterAll(async () => {
  for (const ws of open) { try { ws.close(); } catch {} }
  for (const d of daemons) { try { d.kill(); } catch {} }
  for (const d of daemons) { try { await d.exited; } catch {} }
  try { world.stop(); } catch {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
});

test("under the rule the keeper's own token can't speak its room's air, and the room's air service can: the room's line, its keeper named, heard where bodies stand", async () => {
  const asKeeper = await api(PORT, ASH, "room.air", { channel: "workshop", body: "air line, as the keeper" });
  expect(asKeeper.status).toBe(403);                        // under the rule, this is what goes quiet
  expect(rows(DB, "workshop").map((r) => r.body)).not.toContain("air line, as the keeper");

  const look = await api(PORT, AIR, "room.air", { channel: "workshop", body: "", check: true }, KIT);
  expect(look.status).toBe(200);
  expect(look.json.reason).toBe("check");
  expect(look.json.listeners).toBe(1);

  const said = await api(PORT, AIR, "room.air", { channel: "workshop", body: "air line one, by the room's service", kind: "measured" }, KIT);
  expect(said.status).toBe(200);
  expect(said.json.spoken).toBe(true);
  const line = rows(DB, "workshop").find((r) => r.body === "air line one, by the room's service")!;
  expect(line.author).toBe("room:workshop");                // the room speaks, not the service and not the keeper
  const meta = JSON.parse(line.metadata!);
  expect(meta.frame).toBe("air");
  expect(meta.air.keeper).toBe("ash");                      // the room's keeper, from the house's own map
  expect(meta.air.voice).toBe("air-ash");                   // and which token said it
  await until(() => ash.heard("air line one"));             // ash stands in the workshop
  await settle();
  expect(birch.heard("air line one")).toBe(false);          // birch stands in the library
});

test("a room's check says the marks its own air lines were given, and no one else's: a log laid on the fire while the keeper is out is heard", async () => {
  // The living room asks for a 🪵 on one of its lines, and its kit read the marks by id as the keeper.
  // Under the rule a read by id opens only the room the keeper stands in, so a log laid while the keeper was out went unheard.
  const d = new Database(DB, { readonly: true });
  const airId = (d.prepare("SELECT id FROM messages WHERE channel = 'workshop' AND author = 'room:workshop'").get() as { id: string }).id; d.close();
  const word = await api(PORT, JO, "post", { channel: "workshop", body: "jo's own line, not the room's" }, HUMAN);
  expect(word.status).toBe(200);
  for (const message_id of [airId, word.json.id]) expect((await api(PORT, JO, "react", { channel: "workshop", message_id, emoji: "🪵" }, HUMAN)).status).toBe(200);

  const look = await api(PORT, AIR, "room.air", { channel: "workshop", body: "", check: true }, KIT);
  expect(look.status).toBe(200);
  expect(look.json.marks.map((m: any) => [m.id, m.reactions.map((r: any) => [r.emoji, r.reactors])])).toEqual([[airId, [["🪵", ["jo"]]]]]);
  expect(look.text).not.toContain(word.json.id);            // a mark on somebody's own post is the room's talk, not the air's
  expect((await api(PORT, AIR, "room.air", { channel: "library", body: "", check: true }, KIT)).status).toBe(403);   // nor any other room's
});

test("the air token does nothing else: no other room's air, no word, no read, no roster, no join, no socket, none of the GET doors", async () => {
  const before = count(DB);
  const elsewhere = await api(PORT, AIR, "room.air", { channel: "library", body: "air in a room it doesn't keep" }, KIT);
  expect(elsewhere.status).toBe(403);
  for (const [tool, args] of [
    ["post", { channel: "commons", body: "a word on the commons with the air token" }],
    ["post", { channel: "workshop", body: "a word in its own room with the air token" }],
    ["reply", { channel: "commons", reply_to: "01AAAAAAAAAAAAAAAAAAAAAAAA", body: "a reply" }],
    ["dm.send", { to: "birch", body: "a DM with the air token" }],
    ["read", { channel: "workshop", advance: false }],
    ["read", { channel: "commons", advance: false }],
    ["read", { ids: ["01AAAAAAAAAAAAAAAAAAAAAAAA"] }],
    ["history", { channel: "workshop" }],
    ["who", { channel: "workshop" }],
    ["room", { channel: "workshop" }],
    ["wall", { channel: "workshop" }],
    ["join", { channel: "workshop" }],
    ["join", { channel: "commons" }],
    ["leave", { channel: "commons" }],
    ["stand", { channel: "library" }],
    ["stand.where", {}],
    ["presence.only", { channel: "workshop" }],
    ["react", { id: "01AAAAAAAAAAAAAAAAAAAAAAAA", emoji: "🌲" }],
    ["table.open", { parent: "workshop", title: "a table" }],
    ["table.list", { channel: "workshop" }],
    ["no.such.tool", {}],
  ] as Array<[string, Record<string, unknown>]>) {
    const r = await api(PORT, AIR, tool, args, KIT);
    expect([tool, r.status, r.json?.code]).toEqual([tool, 403, "air_only"]);
  }
  expect((await ticket(PORT, AIR, ["commons", "workshop"], KIT)).status).toBe(403);
  for (const path of ["/v2/history?channel=workshop", "/v2/history?channel=commons", "/v2/presence?channel=workshop", "/v2/events?channel=workshop", "/v2/house"])
    expect([path, await get(PORT, AIR, path)]).toEqual([path, 403]);
  expect(count(DB)).toBe(before);                            // and nothing was stored by any of it
  // The same doors are open to whom they were: the refusals above are the air token's, not a house that answers nobody.
  expect((await api(PORT, ASH, "post", { channel: "commons", body: "ash on the commons, as ever" })).status).toBe(200);
  expect((await api(PORT, ASH, "who", { channel: "workshop" })).status).toBe(200);
});

test("air_for on a record that isn't a service speaks no room's air, and narrows it all the same", async () => {
  const odd = await api(PORT, ODD, "room.air", { channel: "library", body: "air from a record written wrong" }, KIT);
  expect(odd.status).toBe(403);
  const word = await api(PORT, ODD, "post", { channel: "commons", body: "a word from a record written wrong" }, KIT);
  expect([word.status, word.json?.code]).toEqual([403, "air_only"]);
  expect(rows(DB, "library").length).toBe(0);
});

test("with the rule off the air service speaks too, the keeper's own token still does, and the air token is as narrow", async () => {
  await startDaemon(PORT_OFF, DB_OFF, join(TMP, "off-principals.json"), {});
  expect((await api(PORT_OFF, ASH, "join", { channel: "workshop" })).status).toBe(200);
  const asKeeper = await api(PORT_OFF, ASH, "room.air", { channel: "workshop", body: "", check: true });
  expect([asKeeper.status, asKeeper.json?.reason]).toEqual([200, "check"]);   // today's path, untouched
  const said = await api(PORT_OFF, AIR, "room.air", { channel: "workshop", body: "air line two, rule off" }, KIT);
  expect([said.status, said.json?.spoken]).toEqual([200, true]);
  expect(rows(DB_OFF, "workshop").find((r) => r.body === "air line two, rule off")!.author).toBe("room:workshop");
  const word = await api(PORT_OFF, AIR, "post", { channel: "workshop", body: "a word with the air token, rule off" }, KIT);
  expect([word.status, word.json?.code]).toEqual([403, "air_only"]);
  expect((await api(PORT_OFF, AIR, "read", { channel: "workshop", advance: false }, KIT)).status).toBe(403);
}, 30000);
