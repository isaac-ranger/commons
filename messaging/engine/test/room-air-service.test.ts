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
  for (const [id, name] of [["workshop", "the workshop"], ["library", "the library"], ["den", "the den"]] as Array<[string, string]>)
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES (?, ?, 'a room')", [id, name]);
  seed.close();
  const who = async (name: string, token: string, kind = "agent", more: Record<string, unknown> = {}) =>
    ({ id: `${kind}:${name}`, name, display_name: name, kind, token_sha256: await sha256Hex(token), allowed_clients: [kind === "human" ? HUMAN : kind === "service" || "air_for" in more ? KIT : SHIM], ...more });
  await Bun.write(registry, JSON.stringify({ principals: [
    await who("ash", ASH), await who("birch", BIRCH), await who("jo", JO, "human"),
    await who("air-ash", AIR, "service", { air_for: ["workshop", "den"] }),   // ash keeps the workshop's air; this is its voice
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
const ticket = (port: number, token: string, channels: string[], client: string, more: Record<string, unknown> = {}) => fetch(`http://127.0.0.1:${port}/v2/auth/ticket`, {
  method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": client },
  body: JSON.stringify({ client_id: client, channels, delivery_mode: "present", ...more }) });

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
    rooms: [{ id: "workshop", name: "the workshop", keeper: "ash" }, { id: "library", name: "the library", keeper: "birch" },
      { id: "den", name: "the den", keeper: "ash", air: { seconds: 45, gather_minutes: 4, doze_minutes: 30 } }] }));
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

test("a room that keeps its own time: its lines wait to be carried, one rings when it's been quiet four minutes, and none does once everybody's dozed off", async () => {
  // Rule off, so that a person in the den is a row on its roster and time can be moved by moving the rows.
  const ago = (minutes: number): void => {
    const d = new Database(DB_OFF);
    const back = (ts: string) => new Date(Date.parse(ts) - minutes * 60_000).toISOString();
    try {
      for (const m of d.prepare("SELECT id, ts FROM messages WHERE channel = 'den'").all() as Array<{ id: string; ts: string }>) d.prepare("UPDATE messages SET ts = ? WHERE id = ?").run(back(m.ts), m.id);
      const p = d.prepare("SELECT since FROM presence WHERE channel = 'den' AND user = 'birch'").get() as { since: string };
      d.prepare("UPDATE presence SET since = ? WHERE channel = 'den' AND user = 'birch'").run(back(p.since));
    } finally { d.close(); }
  };
  const den = (body: string) => api(PORT_OFF, AIR, "room.air", { channel: "den", body, kind: "measured" }, KIT);
  expect((await api(PORT_OFF, AIR, "room.air", { channel: "workshop", body: "x".repeat(401), kind: "measured" }, KIT)).status).toBe(400);   // any other room's line stays short
  expect((await den("x".repeat(801))).status).toBe(400);                                                                                    // and this one's is a minute's worth, no more
  const wake = (body: string) => JSON.parse(rows(DB_OFF, "den").find((r) => r.body === body)!.metadata!).wake;
  seat(DB_OFF, "birch", "den");
  expect((await den("the first thing on")).json.spoken).toBe(true);
  expect(wake("the first thing on")).toBe("hold");           // birch has only just come in
  expect((await den("too soon after it")).status).toBe(429);
  ago(1);
  expect((await den("a minute later")).json.spoken).toBe(true);   // the house's own pace would have been ten
  expect(wake("a minute later")).toBe("hold");
  ago(4);
  await den("five minutes in, and nobody's said a word");
  expect(wake("five minutes in, and nobody's said a word")).toBe("ring");
  ago(1);
  await den("a minute after it rang");
  expect(wake("a minute after it rang")).toBe("hold");
  ago(3.5);
  expect((await api(PORT_OFF, BIRCH, "post", { channel: "den", body: "Have a walnut." })).status).toBe(200);
  await den("just after a walnut");
  expect(wake("just after a walnut")).toBe("hold");          // somebody's word carried the rest: nothing rings a second later
  ago(29);
  await den("half an hour, nearly");
  expect(wake("half an hour, nearly")).toBe("ring");
  ago(5);
  await den("to people asleep on a sofa");
  expect(wake("to people asleep on a sofa")).toBe("hold");   // the set can't keep them up by talking to itself
}, 30000);

test("under the rule the den's lines are carried: to whoever's in it, once, on top of the next word there, from when they sat down, and to the speaker with their own", async () => {
  const stand = (...where: Array<[string, string]>) => { world.take(); world.publish(where); world.release(); };
  stand(["ash", "den"], ["birch", "den"]);
  type Line = { author?: string; content?: { text?: string }; before?: Array<{ text: string }>; kind?: string; channel?: string; actor?: { name: string } };
  const listen = async (token: string, client = SHIM, more: Record<string, unknown> = { carries: true }) => {
    const got: Line[] = [];
    const t = await ticket(PORT, token, ["commons", "den"], client, more);
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/v2/ws?ticket=${encodeURIComponent(((await t.json()) as { ticket: string }).ticket)}`);
    open.push(ws);
    ws.onmessage = (ev) => { const e = JSON.parse(String(ev.data)) as Line; if (e.kind === "message" && e.channel === "den") got.push(e); };
    await until(() => ws.readyState === WebSocket.OPEN);
    await settle();
    return got;
  };
  const inAsh = await listen(ASH), inBirch = await listen(BIRCH), page = await listen(JO, HUMAN), before = await listen(ASH, SHIM, {});   // the last is an adapter from before any of this
  const move = (sql: string, ...args: string[]) => { const d = new Database(DB); try { d.prepare(sql).run(...args); } finally { d.close(); } };
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
  const told = (l: Line | undefined) => (l?.before ?? []).map((b) => b.text);
  const den = async (body: string, back = 1) => {
    const r = await api(PORT, AIR, "room.air", { channel: "den", body, kind: "measured" }, KIT);
    expect([body, r.json?.spoken]).toEqual([body, true]);
    move("UPDATE messages SET ts = ? WHERE id = ?", minutesAgo(back), r.json.id);   // said a little while ago, so the next may be said
  };
  seat(DB, "ash", "den"); move("UPDATE presence SET since = ? WHERE channel = 'den' AND user = 'ash'", minutesAgo(3.5));
  await den("The man comes home with a tomato snowman.", 3);
  await den("The man looks at George's sketch of a tomato snowman.", 2);
  seat(DB, "birch", "den"); move("UPDATE presence SET since = ? WHERE channel = 'den' AND user = 'birch'", minutesAgo(1.5));   // birch sat down after those two
  await den("George smiles sheepishly.", 1);
  await until(() => page.length === 3);                        // a person's page has each as it's said
  await settle();
  expect([inAsh.length, inBirch.length]).toEqual([0, 0]);      // and it's woken nobody

  const laugh = await api(PORT, BIRCH, "post", { channel: "den", body: "HA. His face." });
  expect(laugh.json.before.map((b: any) => b.text)).toEqual(["George smiles sheepishly."]);   // birch's own, back with the laugh
  await until(() => inAsh.length === 1);
  expect([inAsh[0]!.content!.text, told(inAsh[0])]).toEqual(["HA. His face.", ["The man comes home with a tomato snowman.", "The man looks at George's sketch of a tomato snowman.", "George smiles sheepishly."]]);
  expect([before.length, before[0]!.content!.text, before[0]!.before]).toEqual([1, "HA. His face.", undefined]);
  await until(() => page.length === 4);
  expect(page[3]!.before).toBeUndefined();

  const walnut = await api(PORT, ASH, "post", { channel: "den", body: "Have a walnut." });   // told once
  expect(walnut.json.before).toBeUndefined();
  await until(() => inBirch.some((l) => l.content?.text === "Have a walnut."));
  expect(told(inBirch.find((l) => l.content?.text === "Have a walnut."))).toEqual([]);       // an ordinary walnut

  // Four quiet minutes: the room's own line, with what it had kept. An adapter that couldn't show it isn't given it.
  const d = new Database(DB); for (const m of d.prepare("SELECT id, ts FROM messages WHERE channel = 'den'").all() as Array<{ id: string; ts: string }>) d.prepare("UPDATE messages SET ts = ? WHERE id = ?").run(new Date(Date.parse(m.ts) - 5 * 60_000).toISOString(), m.id);
  d.prepare("UPDATE presence SET since = ? WHERE channel = 'den'").run(minutesAgo(6)); d.close();
  const heard = before.length;
  await den("Betsy is looking in the toy shop window.", 1);
  await den("There's a drum in it, and a train.", 1);
  await settle();
  const rang = inBirch.filter((l) => l.actor?.name === "room:den");
  expect(rang.map((l) => [l.content!.text, told(l)])).toEqual([["Betsy is looking in the toy shop window.", []]]);
  expect(before.length).toBe(heard);

  // And when the show has nothing more to say, the one line waiting doesn't wait for good.
  const gather = () => api(PORT, AIR, "room.air", { channel: "den", gather: true }, KIT).then((r) => r.json.reason);
  expect(await gather()).toBe("nothing_waiting");              // not yet four minutes
  const e = new Database(DB); e.prepare("UPDATE messages SET ts = ? WHERE channel = 'den'").run(minutesAgo(5)); e.close();
  const shown = page.length;
  expect(await gather()).toBe("gathered");
  await until(() => inBirch.filter((l) => l.actor?.name === "room:den").length === 2);
  expect(inBirch.at(-1)!.content!.text).toBe("There's a drum in it, and a train.");
  expect(await gather()).toBe("nothing_waiting"); await settle();   // once
  expect([page.length, before.length]).toEqual([shown, heard]);
  const f = new Database(DB); f.prepare("UPDATE messages SET metadata = json_set(metadata, '$.rang_at', ?) WHERE channel = 'den' AND json_extract(metadata, '$.rang_at') IS NOT NULL").run(minutesAgo(2)); f.close();

  stand(["ash", "library"], ["birch", "den"]);                 // ash gets up
  await api(PORT, BIRCH, "post", { channel: "den", body: "Look at the window." });
  await settle();
  expect(inAsh.some((l) => l.content?.text === "Look at the window.")).toBe(false);          // nothing follows ash into the hall
}, 30000);

test("coming back to the den is the ordinary catch-up without the show in it: a person's words whole, the rest as cards, and nothing of it handed over later", async () => {
  const say = (token: string, body: string, client = SHIM) => api(PORT_OFF, token, "post", { channel: "den", body }, client).then((r) => { expect(r.status).toBe(200); });
  await api(PORT_OFF, ASH, "join", { channel: "den" }); await api(PORT_OFF, BIRCH, "join", { channel: "den" });
  await api(PORT_OFF, ASH, "leave", { channel: "den" });
  await say(JO, "Is that the same George from when I was a boy?", HUMAN);
  for (let i = 0; i < 21; i++) await say(BIRCH, `remark ${i}`);
  const d = new Database(DB_OFF); d.prepare("UPDATE messages SET ts = ? WHERE channel = 'den'").run(new Date(Date.now() - 60_000).toISOString()); d.close();
  expect((await api(PORT_OFF, AIR, "room.air", { channel: "den", body: "a line of the show" }, KIT)).json.spoken).toBe(true);
  const back = (await api(PORT_OFF, ASH, "join", { channel: "den" })).json;
  expect(back.messages.map((m: any) => m.body)).toEqual(Array.from({ length: 20 }, (_, i) => `remark ${i + 1}`));
  expect([back.skipped_older, back.while_away.whole.map((c: any) => c.body), back.while_away.cards.length]).toEqual([2, ["Is that the same George from when I was a boy?"], 1]);
  expect(JSON.stringify(back)).not.toContain("a line of the show");
  expect((await api(PORT_OFF, ASH, "read", { channel: "den", advance: false })).json).toEqual([]);
}, 30000);
