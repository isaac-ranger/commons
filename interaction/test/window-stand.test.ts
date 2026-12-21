/**
 * The person's window tells the talk where they stand (the human behind this repository: "you did not see me arrive, but [an agent] saw you arrive
 * and didn't see me"). An agent's walk is told to the talk by its door (engine/src/agent-door.ts, tellTheTalkWhereIStand); their
 * walk went through their window and nothing told anyone, so a room never heard them come in or go. It hooks
 * the window, not the page, since the window holds their token and every step their page takes passes through it.
 *
 * Every door is real but the Commons, which is a stand-in that keeps what it was asked.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openEngine, type EngineWorld } from "./engine-world.ts";
import { standTeller } from "../stand.ts";

const ROOT = join(import.meta.dir, "..", "..");
const T0 = Date.UTC(2026, 11, 6, 19, 20);
const PAUSE = 250;   // the window's pause before it speaks, shortened for a test (WINDOW_STAND_PAUSE_MS; 1500 as he runs it)

const open: { stop(): void | Promise<void> }[] = [];
afterEach(async () => { for (const o of open.splice(0).reverse()) await o.stop(); });

/** The Commons stood in: it keeps each stand it was told, and answers as v2 does. `down` answers every stand 500 until cleared;
 *  `slow` holds each stand that long before it is taken. */
function commons() {
  const stands: { channel: unknown; auth: string | null; client: string | null }[] = [];
  const state = { down: false, slow: 0, held: null as Promise<void> | null };
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(req: Request) {
      const url = new URL(req.url);
      const body: any = req.method === "POST" ? await req.json().catch(() => null) : undefined;
      if (req.method === "POST" && url.pathname === "/v2/api/stand") {
        if (state.down) return Response.json({ error: "busy" }, { status: 500 });
        if (state.slow) await Bun.sleep(state.slow);
        stands.push({ channel: body?.channel, auth: req.headers.get("authorization"), client: req.headers.get("x-commons-client") });
        return Response.json({ ok: true, channel: body?.channel ?? null, cleared: [], told: 0, at: "2026-12-06T19:20:00.000Z" });
      }
      if (req.method === "GET" && url.pathname === "/v2/history") { if (state.held) await state.held; return Response.json([]); }
      return Response.json({ error: "not here" }, { status: 404 });
    },
  });
  const c = { url: `http://127.0.0.1:${server.port}`, stands, state, stop: () => server.stop(true) };
  open.push(c);
  return c;
}

/** His window as he opens it: the launcher, holding his token, on an engine with his body where `home` says. */
async function window(home: string, chatUrl: string, signedIn = true) {
  const w: EngineWorld = await openEngine({ homes: { jo: home, wren: "river/south-end" }, now: T0 });
  open.push({ stop: () => w.close() });
  const token = JSON.parse(readFileSync(w.env.COMMONS_WORLD_TOKENS!, "utf8")).jo as string;
  // This household keeps its halls without talk, as a household may: a rooms.json beside its house file, laid over the base's table
  // (interaction/rooms.ts). The base gives every walk a talk of its own, so a place with none is always a household's choice.
  writeFileSync(join(dirname(w.env.COMMONS_HOUSE!), "rooms.json"), JSON.stringify({ about: "This test household's halls have no talk of their own.", walks: { halls: null } }));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...w.env, WINDOW_AS: "jo", COMMONS_CHAT_URL: chatUrl, WINDOW_STAND_PAUSE_MS: String(PAUSE), COMMONS_WORLD_TOKEN: token, WINDOW_CHILD: "1" })) if (v !== undefined) env[k] = v;
  delete env.COMMONS_WORLD_TOKENS; // a direct start prints its own link
  const p = Bun.spawn([process.execPath, join(ROOT, "tools", "window.ts"), "--port", "0"], { env, stdout: "pipe", stderr: "pipe" });
  open.push({ stop: () => { p.kill(); } });
  const link = new TextDecoder().decode((await p.stdout.getReader().read()).value).match(/http:\/\/127\.0\.0\.1:\d+\/in\/\S+/)![0];
  const url = new URL(link).origin;
  const session: Record<string, string> = {};
  if (signedIn) {
    const r = await fetch(link, { redirect: "manual" });
    expect(r.status).toBe(302);
    session.cookie = r.headers.get("set-cookie")!.split(";")[0]!;
  }
  /** A read from his own page: a browser marks a same-origin fetch so. `from` is what another caller's read carries instead. */
  const get = async (path: string, from: Record<string, string> = { "sec-fetch-site": "same-origin" }) => {
    const r = await fetch(`${url}${path}`, { headers: { ...session, ...from } });
    return { status: r.status, ...(await r.json() as any) };
  };
  /** One step of his page's walk, as common.js sends it. */
  const step = async (to: string) => {
    const [room, place] = to.split("/");
    const r = await fetch(`${url}/api/step`, { method: "POST", headers: { ...session, "content-type": "application/json" }, body: JSON.stringify({ to: { room, place } }) });
    return { status: r.status, ...(await r.json() as any) };
  };
  return { token, get, step, w };
}
const settled = () => Bun.sleep(PAUSE * 3);

test("the page opening tells the talk where he already stands, once, as him", async () => {
  const c = commons();
  const { token, get } = await window("kitchen/north-door", c.url);
  expect((await get("/api/chat")).here).toMatchObject({ room: "kitchen", channel: "kitchen" });
  await get("/api/chat");                                               // the page reads again and again; the talk is told once
  await settled();
  expect(c.stands).toEqual([{ channel: "kitchen", auth: `Bearer ${token}`, client: "commons-web" }]);
});

test("a walk into another room is told when he has stood there a moment; rooms he only crossed are never told", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen"]);
  // The room picker's walk: kitchen, two places in the hall (no talk of its own), the living room, one step after another.
  for (const to of ["halls/g-north-after-rain-kitchen", "halls/g-north-living", "living/north-door"]) expect((await step(to)).ok).toBe(true);
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen"]);          // not yet: he has only just arrived
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living"]);   // the hall he crossed was never said
  expect((await step("living/circle")).ok).toBe(true);                  // a step inside the room says nothing new
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living"]);
});

test("stopping in a place with no talk of its own is told as no room, so the room he left hears him go", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  expect((await step("halls/g-north-after-rain-kitchen")).ok).toBe(true);
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", null]);
  expect((await step("kitchen/north-door")).ok).toBe(true);             // and back in
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", null, "kitchen"]);
});

test("out of a room and straight back in says nothing", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  expect((await step("halls/g-north-after-rain-kitchen")).ok).toBe(true);
  expect((await step("kitchen/north-door")).ok).toBe(true);
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen"]);
});

test("a talk that can't be told never fails his step, and is told when it answers again", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  c.state.down = true;
  for (const to of ["halls/g-north-after-rain-kitchen", "halls/g-north-living", "living/north-door"]) {
    const r = await step(to);
    expect([r.status, r.ok]).toEqual([200, true]);
  }
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen"]);          // the talk was down: it still has him in the kitchen
  c.state.down = false;
  await get("/api/chat");                                               // the page's next read of the talk carries where he stands
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living"]);
});

test("he walks back while the talk is still taking the last word: it ends told where he stands, not where he was", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  c.state.slow = PAUSE * 4;
  for (const to of ["halls/g-north-after-rain-kitchen", "halls/g-north-living", "living/north-door"]) expect((await step(to)).ok).toBe(true);
  await Bun.sleep(PAUSE * 2);                                           // "living" is on its way to a slow talk
  for (const to of ["halls/g-north-living", "halls/g-north-after-rain-kitchen", "kitchen/north-door"]) expect((await step(to)).ok).toBe(true);
  await Bun.sleep(PAUSE * 12);
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living", "kitchen"]);
}, 15_000);   // its waits and six steps take 5.0 s, so the default 5 s limit was a coin toss (4.96 to 5.05 over 12 runs)

// The stand is a write as the person, so it requires their account and the browser's same-origin marker.
test("only a same-origin read from the owner's account tells the talk where he stands", async () => {
  const c = commons();
  const mine = await window("kitchen/north-door", c.url);
  for (const from of [{}, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "none" }]) {   // a process on this machine; another site's page; a typed address
    const r = await mine.get("/api/chat", from);
    expect([r.ok, r.here?.channel]).toEqual([true, "kitchen"]);
  }
  await settled();
  expect(c.stands).toEqual([]);
  // Even from this machine and marked same-origin, a read without a signed-in session must not report a stand.
  const theirs = await window("kitchen/north-door", c.url, false);
  const r = await theirs.get("/api/chat");
  expect([r.status, r.ok]).toEqual([403, false]);
  await settled();
  expect(c.stands).toEqual([]);
});

// A read of the talk learns the room, then waits on the Commons for the room's history. The person
// walks on meanwhile. The old read's room must not be said after the walk's.
test("a read that was slow to finish never puts him back in the room he has since left", async () => {
  const c = commons();
  const { get, step } = await window("kitchen/north-door", c.url);
  await get("/api/chat"); await settled();
  let release!: () => void;
  c.state.held = new Promise<void>((r) => { release = r; });
  const slowRead = get("/api/chat");                                    // it sees the kitchen, and waits at the history
  await Bun.sleep(PAUSE);
  for (const to of ["halls/g-north-after-rain-kitchen", "halls/g-north-living", "living/north-door"]) expect((await step(to)).ok).toBe(true);
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living"]);
  c.state.held = null; release();
  expect((await slowRead).ok).toBe(true);
  await settled();
  expect(c.stands.map((s) => s.channel)).toEqual(["kitchen", "living"]);
});

test("the world's own count of his moves orders what the teller hears: an older word arriving late is dropped", async () => {
  const told: unknown[] = [];
  const f = (async (_u: unknown, init: any) => { told.push(JSON.parse(init.body).channel); return Response.json({ ok: true }); }) as unknown as typeof fetch;
  const t = standTeller({ commons: "http://talk", token: "t", pauseMs: 20, fetch: f, rooms: { channels: { kitchen: "kitchen", living: "living" }, siblings: [], open: {} } });
  t.at("kitchen", 4); await Bun.sleep(60);
  t.at("living", 7);
  t.at("kitchen", 4);                                                   // asked before the walk, answered after it
  await Bun.sleep(60);
  expect(told).toEqual(["kitchen", "living"]);
  t.at("kitchen", 8); await Bun.sleep(60);                              // a real walk back is a later move, and is said
  expect(told).toEqual(["kitchen", "living", "kitchen"]);
});

test("his chat follows the deck and back without changing his place on the map", async () => {
  const c = commons();
  const { get, w } = await window("river/bank", c.url);
  const bank = (await get("/api/chat")).here;
  expect(bank.room).toBe("river");
  await settled();
  expect((await w.intent("jo", "aboard")).ok).toBe(true);
  const me = await get("/api/me");
  expect(me.where.at).toMatchObject({ room: "river", place: "bank" });
  expect((await get("/api/chat")).here).toMatchObject({ room: "verdemere-deck", channel: "verdemere-deck", open: true });
  await settled();
  expect((await w.intent("jo", "ashore")).ok).toBe(true);
  expect((await get("/api/chat")).here.room).toBe("river");
  await settled();
  expect(c.stands.map(s => s.channel)).toEqual([bank.channel, "verdemere-deck", bank.channel]);
}, 12000);
