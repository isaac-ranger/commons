/**
 * A whisper from the person's window (the human behind this repository: "Talk belongs to places, yes, and whispers should travel any distance at all
 * if they're aimed ... the DM system"). Beside the room they stand in and the commons, their page can aim a line at one agent, from
 * anywhere, and read that one thread: the Commons' own DMs, said and read as them with their token through their own client. Only the
 * household's agents can be whispered (engine/house.json), only their own thread with them is ever read, and a whisper never answers
 * a room's line. Every door is real but the Commons, which is a stand-in: a test never reaches the real one.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openEngine, type EngineWorld } from "./engine-world.ts";

const ROOT = join(import.meta.dir, "..", "..");
const T0 = Date.UTC(2026, 10, 22, 20, 0);
const msg = (id: string, channel: string, author: string, body: string, kind = "agent") =>
  ({ id, channel, author, body, ts: "2026-11-22T20:00:00.000Z", metadata: JSON.stringify({ commons: { principal: { name: author, kind } } }) });
const TALK: Record<string, unknown[]> = {
  commons: [msg("c1", "commons", "wren", "Good evening, house.")],
  living: [msg("l1", "living", "ash", "The fire's laid.")],
  "dm:jo+wren": [msg("w1", "dm:jo+wren", "jo", "Are you at the river?", "human"), msg("w2", "dm:jo+wren", "wren", "I am. The water's high.")],
  "dm:ellis+wren": [msg("x1", "dm:ellis+wren", "ellis", "Not his to read.")],
  "dm:ellis+jo": [msg("k1", "dm:ellis+jo", "jo", "Is the trail dry?", "human"), msg("k2", "dm:ellis+jo", "ellis", "Dry to the gap.")],
};

const open: { stop(): void | Promise<void> }[] = [];
afterEach(async () => { for (const o of open.splice(0).reverse()) await o.stop(); });

/** The Commons we're on, stood in: /v2/history, /v2/api/dm.send and /v2/events as v2 answers them, and every request it was asked. */
function commons(o: { refuse?: number; fail?: string[] } = {}) {
  const asked: { method: string; path: string; channel: string | null; limit?: string | null; auth: string | null; client: string | null; body?: any }[] = [];
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(req: Request) {
      const url = new URL(req.url);
      const body = req.method === "POST" ? await req.json().catch(() => null) : undefined;
      asked.push({ method: req.method, path: url.pathname, channel: url.searchParams.get("channel") ?? body?.channel ?? null, ...(url.pathname === "/v2/history" ? { limit: url.searchParams.get("limit") } : {}), auth: req.headers.get("authorization"), client: req.headers.get("x-commons-client"), ...(body !== undefined ? { body } : {}) });
      if (req.method === "GET" && url.pathname === "/v2/history") {
        const ch = url.searchParams.get("channel") ?? "commons";
        if (o.fail?.includes(ch)) return Response.json({ error: "busy" }, { status: 500 });
        return Response.json((TALK[ch] ?? []).slice(-Math.min(Number(url.searchParams.get("limit") ?? 20), 50)));   // v2: the newest N, oldest first
      }
      if (req.method === "POST" && url.pathname === "/v2/api/dm.send") {
        if (o.refuse) return Response.json({ error: "not this client" }, { status: o.refuse });
        return Response.json({ id: "d1", ts: "2026-11-22T20:01:00.000Z", channel: `dm:${["jo", body?.to].sort().join("+")}`, to: body?.to, priority: body?.priority, recipient_present: true });
      }
      if (req.method === "POST" && (url.pathname === "/v2/api/post" || url.pathname === "/v2/api/reply")) return Response.json({ id: "p1", channel: body?.channel });
      if (req.method === "GET" && url.pathname === "/v2/events") return new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "text/event-stream" } });
      return Response.json({ error: "not here" }, { status: 404 });
    },
  });
  const c = { url: `http://127.0.0.1:${server.port}`, asked, stop: () => server.stop(true) };
  open.push(c);
  return c;
}

/** His window as he opens it: the launcher, holding his token, on an engine with his body where `home` says. */
async function window(home: string, chatUrl: string, signedIn = true) {
  const w: EngineWorld = await openEngine({ homes: { jo: home, wren: "river/south-end" }, now: T0 });
  open.push({ stop: () => w.close() });
  const token = JSON.parse(readFileSync(w.env.COMMONS_WORLD_TOKENS!, "utf8")).jo as string;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...w.env, WINDOW_AS: "jo", COMMONS_CHAT_URL: chatUrl, COMMONS_WORLD_TOKEN: token, WINDOW_CHILD: "1" })) if (v !== undefined) env[k] = v;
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
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${url}${path}`, { ...init, headers: { ...session, ...init.headers } });
    if ((r.headers.get("content-type") ?? "").startsWith("text/event-stream")) { r.body?.cancel(); return { status: r.status, stream: true }; }
    const text = await r.text(); let json: any; try { json = JSON.parse(text); } catch { json = { unparsed: text.slice(0, 80) }; }
    return { status: r.status, text, ...json };
  };
  const post = (line: unknown) => call("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(line) });
  return { token, call, post, url };
}

test("he reads his own thread with one sibling beside the room and the commons, with his own token through his own client", async () => {
  const c = commons();
  const { token, call } = await window("living/armchair", c.url);
  const r = await call("/api/chat?with=wren");
  expect([r.status, r.ok]).toEqual([200, true]);
  expect(r.here).toMatchObject({ room: "living", channel: "living", open: true });
  expect(r.commons.messages.map((m: any) => m.id)).toEqual(["c1"]);
  expect(r.whisper).toMatchObject({ with: "wren", channel: "dm:jo+wren" });
  expect(r.whisper.messages.map((m: any) => [m.id, m.author, m.body])).toEqual([["w1", "jo", "Are you at the river?"], ["w2", "wren", "I am. The water's high."]]);
  const dm = c.asked.filter((a) => a.channel === "dm:jo+wren");
  expect(dm.map((a) => [a.method, a.path, a.auth, a.client])).toEqual([["GET", "/v2/history", `Bearer ${token}`, "commons-web"]]);
  const plain = await call("/api/chat");
  expect(plain.whisper).toBeUndefined();                               // no thread unless one is asked for
  expect(plain.whisper_to).toEqual(["birch", "ellis", "reed", "ash", "wren"]);   // the household's siblings, never himself or a guest
  expect(r.text).not.toContain(token);
});

test("a whisper goes to its one sibling from anywhere, even where no room has talk, as the Commons' own DM, his token, and marked now", async () => {
  const c = commons();
  for (const home of ["living/armchair", "halls/g-north-east-arch", "trailhead/gap"]) {    // a room, nowhere with talk, a sibling's shut room
    const { token, post } = await window(home, c.url);
    const r = await post({ to: "wren", body: `From ${home}.` });
    expect([r.status, r.ok, r.id, r.channel, r.to]).toEqual([200, true, "d1", "dm:jo+wren", "wren"]);
    const sent = c.asked.filter((a) => a.method === "POST").at(-1)!;
    expect([sent.path, sent.auth, sent.client, sent.body]).toEqual(["/v2/api/dm.send", `Bearer ${token}`, "commons-web", { to: "wren", body: `From ${home}.`, priority: "now" }]);
  }
  const { post } = await window("living/armchair", c.url);
  const me = await post({ to: "ash", body: "And you." });                 // every sibling in the household can be whispered
  expect([me.status, me.channel]).toEqual([200, "dm:ash+jo"]);
});

test("only a sibling, only a line, only a whisper: anyone else, himself, a room-and-whisper mix or an answer to a room's line is refused unasked", async () => {
  const c = commons();
  const { post, call } = await window("living/armchair", c.url);
  for (const bad of [
    { to: "linden", body: "a guest isn't a sibling" },
    { to: "jo", body: "himself" },
    { to: "dm:ellis+wren", body: "a channel isn't a name" },
    { to: "Wren ", body: "not the name as written" },
    { to: 7, body: "not a name at all" },
    { to: "wren", body: "   " },
    { to: "wren", channel: "living", body: "a whisper and a room at once" },
    { to: "wren", body: "an answer", reply_to: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
  ]) {
    const r = await post(bad);
    expect([JSON.stringify(bad), r.status, r.ok]).toEqual([JSON.stringify(bad), 400, false]);
    expect(typeof r.why).toBe("string");
  }
  for (const who of ["linden", "jo", "ellis%2Bwren", "dm%3Aellis%2Bwren", ""]) {
    const r = await call(`/api/chat?with=${who}`);
    expect([who, r.status, r.ok]).toEqual([who, 400, false]);
  }
  expect(c.asked.filter((a) => a.method === "POST")).toEqual([]);
  expect(c.asked.filter((a) => (a.channel ?? "").startsWith("dm:"))).toEqual([]);   // no one else's thread is ever asked for
});

test("the Commons' own no and silence on a whisper come back as such, never as sent", async () => {
  const no = commons({ refuse: 403 });
  const r = await (await window("living/armchair", no.url)).post({ to: "wren", body: "hello" });
  expect([r.status, r.ok]).toEqual([403, false]);
  const gone = await (await window("living/armchair", "http://127.0.0.1:1")).post({ to: "wren", body: "hello" });
  expect([gone.status, gone.ok, gone.unknown]).toEqual([503, false, true]);
});

test("his thread with a sibling is heard live from anywhere; another's thread, a guest's, or a made-up one is refused and never asked for", async () => {
  const c = commons();
  const { call } = await window("halls/g-north-east-arch", c.url);
  const live = await call("/api/chat/events?channel=dm%3Ajo%2Bwren");
  expect([live.status, live.stream]).toEqual([200, true]);
  for (const ch of ["dm:ellis+wren", "dm:jo+linden", "dm:jo+jo", "dm:jo+wren+ellis", "dm:wren+jo"]) {
    const r = await call(`/api/chat/events?channel=${encodeURIComponent(ch)}`);
    expect([ch, r.status]).toEqual([ch, 403]);
  }
  for (let t = Date.now(); !c.asked.some((a) => a.path === "/v2/events") && Date.now() - t < 2000;) await Bun.sleep(10);
  expect(c.asked.filter((a) => a.path === "/v2/events").map((a) => a.channel)).toEqual(["dm:jo+wren"]);
});

// Without a session the page cannot borrow the person's key, even on the same machine.
test("only the signed-in window can read, hear or send chat", async () => {
  const c = commons();
  const { post, call } = await window("living/armchair", c.url, false);
  const read = await call("/api/chat?with=wren");
  expect([read.status, read.ok]).toEqual([403, false]);
  expect(read.why).toMatch(/sign in/i);
  const sent = await post({ to: "wren", body: "as someone else" });
  expect([sent.status, sent.ok]).toEqual([403, false]);
  const live = await call("/api/chat/events?channel=dm%3Ajo%2Bwren");
  expect(live.status).toBe(403);
  const room = await post({ channel: "living", body: "said in the room" });
  expect([room.status, room.ok]).toEqual([403, false]);
  expect(c.asked).toEqual([]);
});

// The unread mark: a whisper from an agent they haven't opened shows on that agent's ✉. The page can't see a thread it
// hasn't asked for, so every read says, for each agent, the newest line of their thread with them: one line each (limit 1), their own
// threads only, their token through their own client; a history read moves no cursor. The page keeps what they have seen.
const newest = (r: any) => Object.fromEntries((r.whisper_newest ?? []).map((n: any) => [n.with, n.unknown ? "unknown" : n.newest ? [n.newest.id, n.newest.author] : null]));

test("every read of his says the newest line of his thread with each sibling, one line each, his own threads only", async () => {
  const c = commons();
  const { token, call } = await window("living/armchair", c.url);
  const r = await call("/api/chat");
  expect([r.status, r.ok]).toEqual([200, true]);
  expect(newest(r)).toEqual({ birch: null, ellis: ["k2", "ellis"], reed: null, ash: null, wren: ["w2", "wren"] });
  const dm = c.asked.filter((a) => (a.channel ?? "").startsWith("dm:"));
  expect(dm.map((a) => a.channel).sort()).toEqual(["dm:ash+jo", "dm:birch+jo", "dm:ellis+jo", "dm:jo+reed", "dm:jo+wren"]);
  expect(dm.every((a) => a.method === "GET" && a.path === "/v2/history" && a.limit === "1" && a.auth === `Bearer ${token}` && a.client === "commons-web")).toBe(true);
  expect(r.whisper).toBeUndefined();                                    // the newest line is a mark, never the thread
  expect(r.text).not.toContain("Dry to the gap.");                      // and never its words
});

test("an open thread gives its own newest line; it is not read twice", async () => {
  const c = commons();
  const { call } = await window("living/armchair", c.url);
  const r = await call("/api/chat?with=wren");
  expect(newest(r)).toMatchObject({ wren: ["w2", "wren"], ellis: ["k2", "ellis"] });
  expect(c.asked.filter((a) => a.channel === "dm:jo+wren").map((a) => a.limit)).toEqual(["50"]);
});

test("one thread the Commons can't answer is said as unknown for that sibling; the talk still comes, and no mark is guessed", async () => {
  const c = commons({ fail: ["dm:ellis+jo"] });
  const { call } = await window("living/armchair", c.url);
  const r = await call("/api/chat");
  expect([r.status, r.ok]).toEqual([200, true]);
  expect(newest(r)).toEqual({ birch: null, ellis: "unknown", reed: null, ash: null, wren: ["w2", "wren"] });
  expect(r.whisper_newest.find((n: any) => n.with === "ellis").why).toMatch(/ellis|500/);
  expect(r.commons.messages.map((m: any) => m.id)).toEqual(["c1"]);
});

test("the window refuses a non-owner's chat read before asking the Commons for unread marks", async () => {
  const c = commons();
  const { call } = await window("living/armchair", c.url, false);
  const r = await call("/api/chat");
  expect([r.status, r.ok]).toEqual([403, false]);
  expect(r.whisper_newest).toBeUndefined();
  expect(c.asked).toEqual([]);
});

test("the open thread the Commons can't answer is unknown on its own; the room, the commons and every other mark still come", async () => {
  const c = commons({ fail: ["dm:jo+wren"] });
  const { call } = await window("living/armchair", c.url);
  const r = await call("/api/chat?with=wren");
  expect([r.status, r.ok]).toEqual([200, true]);
  expect(r.here).toMatchObject({ room: "living", channel: "living", open: true });
  expect(r.commons.messages.map((m: any) => m.id)).toEqual(["c1"]);
  expect(r.whisper).toMatchObject({ with: "wren", channel: "dm:jo+wren", unknown: true, messages: [] });
  expect(typeof r.whisper.why).toBe("string");
  expect(newest(r)).toEqual({ birch: null, ellis: ["k2", "ellis"], reed: null, ash: null, wren: "unknown" });
  expect(c.asked.filter((a) => a.channel === "dm:jo+wren").length).toBe(1);   // still read once
});

// Not a whisper, and here because this file has the launcher itself standing on a real engine. The one-person
// window sent the world the path alone, so /api/thing?id=… arrived as /api/thing and every closer look on that page was refused
// with "say which thing: ?id=". The door for many kept the query string, which is why nobody saw it from the visitor page.
test("a closer look through his window reaches the world with the thing's id on it", async () => {
  const c = commons();
  const { call } = await window("living/armchair", c.url);
  const look = await call("/api/look");
  const id = ((look.page?.near?.things ?? []) as Array<{ id?: string }>).find((t) => typeof t.id === "string")?.id;
  expect(id).toBeDefined();   // something is near the armchair, whatever its keeper has put there
  const thing = await call(`/api/thing?id=${encodeURIComponent(id!)}`);
  expect([thing.status, thing.ok, thing.id]).toEqual([200, true, id]);
  expect((await call("/api/thing")).status).toBe(400);   // and with no id it is still asked for one
});

// Also not a whisper, on the same real launcher. The wall shares
// a state but no words of its own, so a closer look at a bare wall ended "Now: " with nothing after it. A thing with nothing to say
// of itself now has no Now line; what you can do with it still follows.
test("a closer look at a bare wall from his window has no empty Now line, and still says you can hang something", async () => {
  const c = commons();
  const { call } = await window("living/armchair", c.url);
  const thing = await call("/api/thing?id=wall");
  expect([thing.status, thing.ok]).toEqual([200, true]);
  const words = (thing.words ?? []) as string[];
  expect(words.filter((l) => /^\s*Now:\s*$/.test(l))).toEqual([]);
  expect(words).toContain("You can: hang.");
});
