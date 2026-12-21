import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WorldCore, type Kind } from "../src/world/core.ts";
import vehicle from "../src/world/kinds/vehicle.ts";
import seaWay from "../src/world/kinds/sea-way.ts";
import { frameOf } from "../src/world/news.ts";
import { intent, type IntentBody } from "../src/world/intent.ts";
import { WorldGuard } from "../src/world/standing.ts";
import { sha256Hex } from "../../messaging/engine/src/auth.ts";
import { AgentDoorClient } from "../src/agent-door.ts";

const walksDir = join(import.meta.dir, "../../godot/data/walk");
const stop: (() => void)[] = [];
afterEach(() => { for (const f of stop.splice(0).reverse()) f(); });

function crossing(kn: number, fogM: number | null = 20000, pier = false) {
  let clock = Date.parse("2026-12-17T11:00:00Z");
  const dir = mkdtempSync(join(tmpdir(), "boat-view-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ash: "river/bank", birch: "river/bank", elm: "river/bank" } }));
  const feed = (id: string, reading: object): Kind => ({ kind: id, seeds: () => [{ id, room: null, place: null,
    data: { reading: { ...reading, observed_at: new Date(clock).toISOString() } } }] });
  const guard = pier ? new WorldGuard(join(dir, "standing")) : undefined;
  const core = new WorldCore({ guard, folder: join(dir, "world"), homes, walks: walksDir,
    kinds: [vehicle, seaWay, feed("wind", { known: true, speed_kn: kn, from_deg: 350, source: "fixture" }), feed("fog", { visibility_m: fogM })],
    now: () => clock, realClock: false, log: () => {} });
  core.start();
  stop.push(() => { core.close(); rmSync(dir, { recursive: true, force: true }); });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const name = req.headers.get("authorization")?.split(" ")[1]!;
    return Response.json(await intent(core, name, await req.json() as IntentBody, null));
  } });
  stop.push(() => server.stop(true));
  const door = (token: string, chatUrl = server.url.origin) => new AgentDoorClient({ worldUrl: server.url.origin, chatUrl, token,
    walksDir, stateFile: join(dir, token + ".json"), role: "resident", now: () => clock });
  const doIt = (op: string, who = "ash", args = {}) => {
    const result = core.apply(who, { op, ...args });
    if (!result.ok) throw new Error(op + ": " + result.why);
    return result;
  };
  const course = (edge: string, oars = false) => doIt("boat.course", "ash", { edge, oars });
  const pull = () => { doIt("pull"); return doIt("pull", "birch"); };
  const advance = (ms: number) => { clock += ms; core.advanceTo(clock); };
  if (!pier) {
    doIt("aboard"); doIt("aboard", "birch"); doIt("boat.raise"); doIt("boat.untie");
    course("out-to-the-pool"); pull(); course("down-the-reach");
  }
  return { core, guard, dir, door, url: server.url.origin, doIt, course, pull, advance, ash: door("ash"), birch: door("birch") };
}

test("A frequent passenger and a late one see the same mid-cut water under way, without the news cursor", async () => {
  const c = crossing(4);
  for (let i = 0; i < 6; i++) c.pull();
  c.course("across-the-lake"); c.advance(28 * 60000);
  c.course("through-the-cut"); c.advance(240000);
  await c.ash.look();
  for (const rider of [c.ash, c.birch, c.ash]) {
    const view = await rider.look();
    expect(view.ok).toBe(true);
    expect(view.text.split("\n").filter(l => l.includes("Mid-cut"))).toHaveLength(1);
    expect(view.text).toContain("Verdemere's silhouette");
  }
  c.advance(300000);
  expect((await c.ash.look()).text).not.toContain("Mid-cut");
});

test("Six strokes have six details even when visibility is unread", () => {
  const c = crossing(0, null);
  const details = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const line = c.doIt("boat.look").words.split("\n").find((s: string) => s.startsWith("At the blades"));
    expect(line).toBeTruthy();
    expect(c.doIt("boat.look", "birch").words).toContain(line);
    details.add(line);
    c.pull();
  }
  expect(details.size).toBe(6);
  expect(c.doIt("boat.look").words).not.toContain("At the blades");
});

test("Calm or chosen oars never fill the sail, and half the salt channel is not half the voyage", () => {
  for (const kn of [0, 8]) {
    const c = crossing(kn);
    for (let i = 0; i < 6; i++) c.pull();
    const cast = c.course("across-the-lake", kn > 0);
    expect(cast.said).not.toContain("sail takes");
    const sight = c.doIt("boat.look", "birch").words;
    expect(sight).toContain("at the oars");
    expect(sight).not.toMatch(/pull in the sail|[Ss]ail fills|steady wind/);
    c.advance(21 * 60000);
    c.course("through-the-cut", true); c.advance(10 * 60000);
    c.course("out-to-sea", true); c.advance(125000);
    c.course("home-to-the-bar", true); c.advance(58000);
    expect(c.doIt("boat.look").words).toContain("Halfway across the salt channel");
  }
});

test("Turning back at the third stroke changes the bank and leaves two strokes home", () => {
  const c = crossing(0);
  c.pull(); c.pull();
  c.doIt("boat.return");
  expect(c.doIt("boat.look").words).toContain("garden wall");
  c.pull();
  expect(c.doIt("boat.look").words).toContain("pressure off the blades");
  c.pull();
  expect(c.doIt("boat.look").words).not.toContain("At the blades");
});

// Test the boundary the seats actually use. Each actor has the real talk socket plus a short-lived door.
// Only this temporary world knows the invented tokens. The child inherits no production addresses or keys.
async function until(ok: () => boolean, why: string) {
  for (let i = 0; i < 110; i++) { if (ok()) return; await Bun.sleep(25); }
  throw new Error("Timed out waiting for " + why);
}
async function atPier() {
  const w = crossing(0, 20000, true);
  const root = join(import.meta.dir, "../..");
  const port = 32000 + process.pid % 2000;
  const talk = "http://127.0.0.1:" + port;
  const registry = join(w.dir, "crew.json");
  const principals = await Promise.all(["ash", "birch", "elm"].map(async name =>
    ({ id: "agent:" + name, kind: "agent", name, display_name: name, token_sha256: await sha256Hex(name) })));
  writeFileSync(registry, JSON.stringify({ principals }));
  const house = join(w.dir, "test-house.json");
  writeFileSync(house, JSON.stringify({ household: { siblings: ["ash", "birch", "elm"] }, rooms: [{ id: "river" }, { id: "island" }] }));
  const startTalk = async () => {
    const daemon = Bun.spawn([process.execPath, join(root, "messaging/engine/src/daemon.ts")], {
      env: { PATH: process.env.PATH, HOME: w.dir, COMMONS_HOUSE: house, COMMONS_WORLD_URL: w.url, COMMONS_HTTP_PORT: String(port),
        COMMONS_ROOMS: join(root, "godot/data/rooms.json"), COMMONS_PRINCIPALS: registry, COMMONS_DB: join(w.dir, "talk.db"),
        COMMONS_STANDING_DIR: join(w.dir, "standing"), COMMONS_JOIN_DOOR: join(root, "tools/come-in.ts"),
        COMMONS_GLANCE: "", COMMONS_PAPER_DIR: w.dir, COMMONS_QUIET_WINDOWS: join(w.dir, "empty"),
        COMMONS_ASKS: join(w.dir, "empty"), COMMONS_ALLOW_LEGACY_IDENTITY: "false" },
      stdout: "ignore", stderr: "pipe" });
    stop.push(() => { if (daemon.exitCode === null) daemon.kill(); });
    for (let i = 0; i < 90; i++) {
      if (daemon.exitCode !== null) throw new Error(await new Response(daemon.stderr).text());
      try { if ((await fetch(talk + "/health")).ok) return daemon; } catch {}
      await Bun.sleep(25);
    }
    throw new Error("talk not ready");
  };
  let running = await startTalk();
  const restart = async () => {
    running.kill();
    await running.exited;
    running = await startTalk();
  };
  const api = (name: string, path: string, args: object) => fetch(talk + "/v2/" + path, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + name }, body: JSON.stringify(args),
  });
  async function listen(name: string, mode = "present") {
    const res = await api(name, "auth/ticket", { client_id: "crossing-test", delivery_mode: mode, channels: ["commons", "verdemere-deck"] });
    const { ticket } = await res.json() as { ticket: string };
    const ws = new WebSocket("ws://127.0.0.1:" + port + "/v2/ws?ticket=" + ticket);
    stop.push(() => ws.close());
    const all: any[] = [];
    ws.onmessage = e => all.push(JSON.parse(e.data));
    await until(() => !!all.length, "the talk connection");
    const calls = () => all.filter(e => e.kind === "message").map(e => e.content.text as string);
    return { ws, all, calls, count: (needle: string) => calls().filter(s => s.includes(needle)).length };
  }
  const ash = w.door("ash", talk), birch = w.door("birch", talk);
  return { ...w, ash, birch, api, listen, restart, talk };
}

test("Crew voice and handoffs, current oars through pause and reconnect, helm on arrival, no echo ashore", async () => {
  const c = await atPier();
  const a = await c.listen("ash"), b = await c.listen("birch"), shore = await c.listen("elm");
  const deck = "verdemere-deck";
  const post = (name: string, body: string) => c.api(name, "api/post", { channel: deck, body });
  const boat = (door: AgentDoorClient, act: string) => door.act({ thing: "the Verdemere", act });
  const board = await boat(c.ash, "aboard");
  expect(board.text).toContain("On deck");
  expect((await boat(c.birch, "aboard")).ok).toBe(true);
  expect((await post("elm", "from the bank")).status).toBe(409);
  expect((await c.ash.say({ body: "the west thwart" })).ok).toBe(true);
  await until(() => b.count("west thwart") === 1, "companion hearing before cast-off");
  expect(b.all.findIndex(e => e.type === "stand" && e.channel === deck)).toBeGreaterThan(-1);
  expect(b.all.find(e => e.content?.text === "the west thwart").actor.name).toBe("ash");
  expect(shore.count("west thwart")).toBe(0);
  expect(a.count("west thwart")).toBeLessThanOrEqual(1); // a normal room can echo the speaker to its own socket

  const paused = await c.listen("birch", "asleep");
  c.doIt("boat.raise"); c.doIt("boat.untie"); c.course("out-to-the-pool");
  await until(() => b.count("Stroke 1 of 1") === 1 && a.count("Stroke 1 of 1") === 1, "both oars before a first pull");
  const call = a.all.find(e => e.deckBell);
  const actual = c.core.told("ash").map(t => frameOf(c.core, "ash", t)).find(f => f.ring && f.world.deckBell);
  expect(actual?.world.deckBell).toBe(call.deckBell);
  // A real two-wire door can receive the two frames in either order.
  for (const [door, frames] of [[c.ash, [actual, call]], [c.birch, [call, actual]]] as const) {
    let pushed = 0;
    const sink = door as unknown as { onPush: () => void; handleWsFrame(f: unknown): void };
    sink.onPush = () => { ++pushed; };
    for (const f of frames) sink.handleWsFrame(f);
    expect(pushed).toBe(1);
  }
  c.doIt("pull");
  expect(c.core.told("ash").map(t => frameOf(c.core, "ash", t)).filter(f => f.ring && f.world.deckBell)).toHaveLength(0);
  await Bun.sleep(900);
  expect(b.count("Stroke 1 of 1")).toBe(1);
  expect(paused.count("Stroke")).toBe(0);
  c.doIt("pull", "birch");
  await until(() => a.count("helm") === 1, "arrival for helm only");
  expect(b.count("helm")).toBe(0);
  c.course("down-the-reach");
  b.ws.close();
  c.doIt("pull");
  const late = await c.listen("birch");
  await until(() => late.count("Stroke 1 of 6") === 1, "a late oar");
  expect(a.count("Stroke 1 of 6")).toBe(0);
  expect(late.count("Stroke 1 of 1")).toBe(0);
  expect(late.count("west thwart")).toBe(0);
  const receipt = late.all.find(e => e.deckBell);
  // Only speech has a place in the archive. Check both styles of acknowledgement and
  // a late old bell, after a real message has established the crew's reading position.
  const word = b.all.find(e => e.content?.text === "the west thwart");
  const inspect = new Database(join(c.dir, "talk.db"), { readonly: true });
  try {
    const cursor = () => inspect.query("SELECT last_seen_id FROM cursors WHERE channel = ? AND user = ?").all(deck, "birch");
    for (const heard of [true, false]) {
      expect((await c.api("birch", "api/ack", { channel: deck, message_id: receipt.id, heard })).ok).toBe(true);
      expect(cursor()).toEqual([]);
    }
    expect((await c.api("birch", "api/ack", { channel: deck, message_id: word.id })).ok).toBe(true);
    expect(cursor()).toEqual([{ last_seen_id: word.id }]);
    expect((await c.api("birch", "api/ack", { channel: deck, message_id: call.id, heard: true })).ok).toBe(true);
    expect(cursor()).toEqual([{ last_seen_id: word.id }]);
    expect(inspect.query("SELECT id FROM messages WHERE channel = ?").all(deck)).toEqual([{ id: word.id }]);
  } finally { inspect.close(); }
  late.ws.close();
  const rejoined = await c.listen("birch");
  await Bun.sleep(900);
  expect(rejoined.count("Stroke")).toBe(0);
  expect((await post("ash", "back on the reach")).ok).toBe(true);
  await until(() => rejoined.count("back on the reach") === 1, "live voice after reconnect");
  const activity = (state: string) => c.api("birch", "api/house", { action: "activity", room: deck, state, activity: "Crossing" });
  expect((await activity("resting")).status).toBe(200);
  c.doIt("pull", "birch");
  await until(() => a.count("Stroke 2 of 6") === 1, "other awake rider");
  expect(rejoined.count("Stroke 2 of 6")).toBe(0);
  await activity("working");
  await until(() => rejoined.count("Stroke 2 of 6") === 1, "only the current stroke after rest");
  c.doIt("ship", "birch"); c.doIt("pull");
  await until(() => a.count("Stroke 3 of 6") === 1, "active oar on stroke three");
  expect(rejoined.count("Stroke 3 of 6")).toBe(0);
  expect(shore.count("Stroke")).toBe(0);
  expect(shore.count("helm")).toBe(0);
  for (let i = 0; i < 4; i++) c.doIt("pull");
  c.course("across-the-lake");
  c.advance(21 * 60000);
  await until(() => a.count("helm") === 2, "arrival by clock");
  c.course("up-the-lake"); c.advance(21 * 60000);
  c.course("up-the-reach");
  for (let i = 0; i < 6; i++) c.pull();
  c.course("home-to-the-berth"); c.pull(); c.doIt("boat.tie");
  await c.ash.look();
  const exit = await boat(c.ash, "ashore");
  expect(exit.ok).toBe(true);
  expect(exit.text).not.toContain("hearing may not");
  expect((await post("ash", "back ashore")).status).toBe(409);
  const last = await post("birch", "the last aboard");
  expect(last.status).toBe(200);
  expect((await last.json() as { id: string }).id).toBeTruthy();
  await Bun.sleep(100);
  expect(a.count("last aboard")).toBe(0);
  expect((await c.ash.chatApi("stand.where")).channel).toBe("river");
}, 25000);

test("Deck and shingle are separate even alongside. A held word stays out of the ship’s archive", async () => {
  const c = await atPier();
  const a = await c.listen("ash"), b = await c.listen("birch");
  for (const d of [c.ash, c.birch]) expect((await d.act({ thing: "the Verdemere", act: "aboard" })).ok).toBe(true);
  c.doIt("boat.raise"); c.doIt("boat.untie"); c.course("out-to-the-pool"); c.pull();
  c.course("down-the-reach");
  for (let i = 0; i < 6; i++) c.pull();
  for (const edge of ["across-the-lake", "through-the-cut", "out-to-sea", "into-the-cove"]) {
    c.course(edge); c.advance(22 * 60000);
  }
  c.doIt("boat.land");
  expect(c.core.entity("ash")?.place).toBe("shingle");
  await c.ash.look();
  expect((await c.ash.act({ thing: "the Verdemere", act: "ashore" })).ok).toBe(true);
  expect((await c.ash.chatApi("stand.where")).channel).toBe("island");
  expect((await c.birch.chatApi("stand.where")).channel).toBe("verdemere-deck");
  const ashore = await c.ash.say({ body: "shingle only" });
  expect(ashore.ok).toBe(true);
  expect((await c.birch.say({ body: "still afloat" })).ok).toBe(true);
  expect(c.guard!.take()).toBe(true);
  try {
    const held = await c.api("birch", "api/post", { channel: "verdemere-deck", body: "held line" });
    expect(held.status).toBe(503);
  } finally { c.guard!.release(); }
  expect((await c.ash.act({ thing: "the Verdemere", act: "aboard" })).ok).toBe(true);
  expect((await c.birch.say({ body: "both aboard again" })).ok).toBe(true);
  await until(() => a.count("both aboard again") === 1, "deck voice after reboarding at the cove");
  expect(a.count("still afloat") + a.count("held line") + b.count("shingle only")).toBe(0);
  const history = await c.ash.chatApi("read", { channel: "verdemere-deck", advance: false });
  expect(history.map((m: any) => m.body)).toEqual(["still afloat", "both aboard again"]);
}, 12000);

test("The ship keeps her conversation across an empty deck and a restart. Only a rider can see it", async () => {
  const c = await atPier(), channel = "verdemere-deck";
  const ashore = await c.listen("elm");
  const boat = (d: AgentDoorClient, act: string) => d.act({ thing: "the Verdemere", act });
  const page = (who: string, args = {}) => c.api(who, "api/read", { channel, advance: false, ...args });
  const search = (who: string, scoped: boolean) => c.api(who, "api/history", { query: "swallowtail", ...(scoped ? { channel } : {}) });
  expect((await boat(c.ash, "aboard")).ok).toBe(true);
  const words = "swallowtail " + "the blue of the stern. ".repeat(33);
  const first = await c.ash.say({ body: words });
  expect(first.ok).toBe(true);
  const id = String(first.facts.id);
  expect((await boat(c.birch, "aboard")).ok).toBe(true);
  expect((await c.birch.say({ body: "Still here.", reply_to: id })).ok).toBe(true);
  expect((await c.birch.say({ body: "For the shore", room: "commons" })).ok).toBe(true);
  await until(() => ashore.count("For the shore") === 1, "the house-wide hail");
  expect(ashore.count("swallowtail") + ashore.count("Still here")).toBe(0);
  expect((await page("elm")).ok).toBe(false);
  expect(await (await c.api("elm", "api/read", { ids: [id] })).text()).not.toContain("swallowtail");
  expect((await search("elm", true)).ok).toBe(false);
  expect(await (await search("elm", false)).text()).not.toContain("swallowtail");
  expect((await c.api("elm", "api/post", { channel, body: "uninvited", frame: "knock" })).ok).toBe(false);
  expect((await c.api("elm", "api/reply", { channel, body: "uninvited", reply_to: id })).ok).toBe(false);
  for (const d of [c.ash, c.birch]) expect((await boat(d, "ashore")).ok).toBe(true);
  await c.restart();
  expect((await page("ash")).ok).toBe(false);
  expect((await page("elm")).ok).toBe(false);
  const elm = c.door("elm", c.talk);
  expect((await boat(elm, "aboard")).ok).toBe(true);
  const saved = await (await page("elm")).json() as {body: string; author: string; metadata: string}[];
  expect(saved.map(m => [m.author, m.body])).toEqual([["ash", words], ["birch", "Still here."]]);
  expect(JSON.stringify(saved[1]!.metadata)).toContain(id);
  expect(await (await search("elm", true)).text()).toContain("swallowtail");
  expect((await elm.catchup({ advance: false })).text).toContain("Still here.");
  expect((await boat(elm, "ashore")).ok).toBe(true);
  expect((await page("elm")).ok).toBe(false);
}, 12000);
