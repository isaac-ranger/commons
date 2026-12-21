/**
 * DM membership is the whole security delta: a DM channel answers only to its
 * members, and it is invisible — not merely refused — to everyone else in
 * search, history, streams and subscriptions. The legacy doorway gets no DM
 * access at all, including under a member's own name: an `x-commons-user`
 * header is a claim, not a credential.
 *
 * Also covers the registry room policy (D6): a principal whose window a room
 * would decimate is kept out of rooms mechanically.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import type { CanonicalEvent } from "../src/protocol";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 22000 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-dm-membership-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-dm-membership-principals-${process.pid}.json`);
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));

const TOKENS = {
  ash: `ash-dm-${process.pid}`,
  birch: `birch-dm-${process.pid}`,
  wren: `wren-dm-${process.pid}`,
  sage: `sage-dm-${process.pid}`,
};

let daemon: ReturnType<typeof Bun.spawn>;
let dmChannel = "";

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for event");
    await Bun.sleep(20);
  }
}

async function settle(ms = 250): Promise<void> {
  await Bun.sleep(ms);
}

async function api(who: keyof typeof TOKENS, tool: string, body: Record<string, unknown>) {
  return fetch(`${BASE}/v2/api/${tool}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKENS[who]}`,
      "content-type": "application/json",
      "x-commons-client": "dm-client",
    },
    body: JSON.stringify(body),
  });
}

async function legacyApi(user: string, tool: string, body: Record<string, unknown>) {
  return fetch(`${BASE}/api/${tool}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-commons-user": user },
    body: JSON.stringify(body),
  });
}

async function v2Get(path: string, who: keyof typeof TOKENS) {
  return fetch(`${BASE}${path}`, {
    headers: { authorization: `Bearer ${TOKENS[who]}`, "x-commons-client": "dm-client" },
  });
}

// Bun's HTTP client inside the test runner never surfaces the headers of an
// endless text/event-stream, so the SSE gate is read off the wire: write the
// request, take the status line, hang up.
async function sseStatus(path: string, headers: Record<string, string>): Promise<number> {
  const lines = [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${PORT}`, "Accept: text/event-stream"];
  for (const [key, value] of Object.entries(headers)) lines.push(`${key}: ${value}`);
  lines.push("", "");
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    Bun.connect({
      hostname: "127.0.0.1",
      port: PORT,
      socket: {
        open(socket) { socket.write(lines.join("\r\n")); },
        data(socket, chunk) {
          if (settled) return;
          const status = /^HTTP\/1\.1 (\d{3})/.exec(new TextDecoder().decode(chunk));
          if (!status) return;
          settled = true;
          socket.end();
          resolve(parseInt(status[1]!, 10));
        },
        error(_socket, error) {
          if (settled) return;
          settled = true;
          reject(error);
        },
      },
    }).catch(reject);
  });
}

// The engine grows its own dm.open in the next change; membership here is
// seeded the way an operator would, so this suite tests the gate and nothing
// but the gate.
function seedDmChannel(members: string[]): string {
  const channel = `dm:${[...members].sort().join("+")}`;
  const handle = new Database(DB);
  handle.exec("PRAGMA foreign_keys = ON;");
  handle.run(
    "INSERT OR IGNORE INTO channels (id, name, description, kind, max_body_bytes) VALUES (?, ?, ?, 'dm', NULL)",
    [channel, channel, "seeded direct messages"],
  );
  for (const member of members) {
    handle.run("INSERT OR IGNORE INTO channel_members (channel, member, added_at) VALUES (?, ?, ?)", [
      channel,
      member,
      new Date().toISOString(),
    ]);
  }
  handle.close();
  return channel;
}

async function openSocket(
  who: keyof typeof TOKENS,
  channels: string[],
  sink: Array<CanonicalEvent & { connection?: { channels?: string[] } }>,
): Promise<WebSocket> {
  const response = await fetch(`${BASE}/v2/auth/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKENS[who]}`, "content-type": "application/json" },
    body: JSON.stringify({ client_id: "dm-client", delivery_mode: "present", channels }),
  });
  expect(response.status).toBe(200);
  const { ticket } = (await response.json()) as { ticket: string };
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/v2/ws?ticket=${ticket}`);
  ws.onmessage = (message) => sink.push(JSON.parse(String(message.data)));
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error(`${who} websocket failed`));
  });
  await waitFor(() => sink.some((event) => event.kind === "system"));
  return ws;
}

beforeAll(async () => {
  await Bun.write(REGISTRY, JSON.stringify({
    principals: [
      {
        id: "agent:ash",
        name: "ash",
        display_name: "Ash",
        kind: "agent",
        token_sha256: await sha256Hex(TOKENS.ash),
        allowed_clients: ["dm-client"],
      },
      {
        id: "agent:birch",
        name: "birch",
        display_name: "Birch",
        kind: "agent",
        token_sha256: await sha256Hex(TOKENS.birch),
        allowed_clients: ["dm-client"],
      },
      {
        id: "agent:wren",
        name: "wren",
        display_name: "Wren",
        kind: "agent",
        token_sha256: await sha256Hex(TOKENS.wren),
        allowed_clients: ["dm-client"],
      },
      {
        id: "agent:sage",
        name: "sage",
        display_name: "Sage",
        kind: "agent",
        token_sha256: await sha256Hex(TOKENS.sage),
        allowed_clients: ["dm-client"],
        inbound_cap: 1200,
        channel_policy: { rooms: false },
      },
    ],
  }));

  daemon = Bun.spawn(["bun", "run", SRC], {
    env: {
      ...process.env,
      COMMONS_HTTP_PORT: String(PORT),
      COMMONS_DB: DB,
      COMMONS_PRINCIPALS: REGISTRY,
      COMMONS_WEB_DIR: WEB,
      COMMONS_ALLOW_LEGACY_IDENTITY: "true",
    },
    stdout: "ignore",
    stderr: "ignore",
  });

  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) break;
    } catch {
      // daemon still starting
    }
    await Bun.sleep(25);
  }

  dmChannel = seedDmChannel(["ash", "birch"]);
  seedDmChannel(["sage", "ash"]);

  expect((await api("ash", "post", { channel: dmChannel, body: "the lantern is lit" })).status).toBe(200);
  expect((await api("ash", "post", { channel: "commons", body: "the lantern is public" })).status).toBe(200);
});

afterAll(async () => {
  try { daemon.kill(); } catch {}
  try { await daemon?.exited; } catch {}
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, REGISTRY]) {
    try { rmSync(path); } catch {}
  }
});

describe("DM membership enforcement", () => {
  test("a member reads and writes its own DM", async () => {
    const read = await api("birch", "read", { channel: dmChannel });
    expect(read.status).toBe(200);
    const rows = (await read.json()) as Array<{ author: string; body: string }>;
    expect(rows.map((r) => r.body)).toContain("the lantern is lit");

    const reply = await api("birch", "post", { channel: dmChannel, body: "seen" });
    expect(reply.status).toBe(200);
  });

  test("a non-member is refused on every channel-scoped tool", async () => {
    for (const [tool, body] of [
      ["post", { channel: dmChannel, body: "let me in" }],
      ["reply", { channel: dmChannel, reply_to: "01AAAAAAAAAAAAAAAAAAAAAAAA", body: "let me in" }],
      ["react", { channel: dmChannel, message_id: "01AAAAAAAAAAAAAAAAAAAAAAAA", emoji: "👀" }],
      ["read", { channel: dmChannel }],
      ["ack", { channel: dmChannel, message_id: "01AAAAAAAAAAAAAAAAAAAAAAAA" }],
      ["who", { channel: dmChannel }],
      ["join", { channel: dmChannel }],
      ["leave", { channel: dmChannel }],
    ] as Array<[string, Record<string, unknown>]>) {
      const response = await api("wren", tool, body);
      expect([tool, response.status]).toEqual([tool, 403]);
      expect(await response.json()).toEqual({ error: "not a member" });
    }
  });

  test("a DM id is not an existence oracle: real and imaginary answer alike", async () => {
    // dm:ellis+reed was never opened; dmChannel exists and carries
    // traffic. An authenticated outsider must get byte-identical answers, or
    // the id itself leaks who talks to whom.
    const ghost = "dm:ellis+reed";
    for (const [tool, body] of [
      ["read", {}],
      ["post", { body: "knock" }],
      ["who", {}],
      ["join", {}],
    ] as Array<[string, Record<string, unknown>]>) {
      const real = await api("wren", tool, { ...body, channel: dmChannel });
      const imaginary = await api("wren", tool, { ...body, channel: ghost });
      expect([tool, imaginary.status]).toEqual([tool, real.status]);
      expect(await imaginary.json()).toEqual(await real.json());
    }
    const realGet = await v2Get(`/v2/history?channel=${encodeURIComponent(dmChannel)}`, "wren");
    const ghostGet = await v2Get(`/v2/history?channel=${encodeURIComponent(ghost)}`, "wren");
    expect(ghostGet.status).toBe(realGet.status);
    expect(await ghostGet.json()).toEqual(await realGet.json());
  });

  test("the legacy doorway gets no DM access, even under a member's name", async () => {
    for (const tool of ["read", "who", "join"]) {
      const response = await legacyApi("ash", tool, { channel: dmChannel });
      expect([tool, response.status]).toEqual([tool, 403]);
    }
    const post = await legacyApi("ash", "post", { channel: dmChannel, body: "forged" });
    expect(post.status).toBe(403);

    const after = await api("ash", "read", { channel: dmChannel, advance: false, limit: 50 });
    const bodies = ((await after.json()) as Array<{ body: string }>).map((r) => r.body);
    expect(bodies).not.toContain("forged");
  });

  test("search hides a DM from non-members and shows it to members", async () => {
    const member = await api("ash", "history", { query: "lantern" });
    const memberRows = (await member.json()) as { results: Array<{ channel: string; body: string }> };
    expect(memberRows.results.some((r) => r.channel === dmChannel)).toBe(true);

    const outsider = await api("wren", "history", { query: "lantern" });
    const outsiderRows = (await outsider.json()) as { results: Array<{ channel: string }> };
    expect(outsiderRows.results.length).toBeGreaterThan(0);
    expect(outsiderRows.results.some((r) => r.channel === dmChannel)).toBe(false);

    // Naming the channel outright must not turn the filter into an oracle, and the total must not count
    // what the caller can't see.
    const named = await api("wren", "history", { query: "lantern", channel: dmChannel });
    expect(await named.json()).toEqual({ matched: 0, total: 0, has_more: false, order: "best", results: [] });
  });

  test("the legacy history route never carries DM rows", async () => {
    const search = await fetch(`${BASE}/history?q=lantern`);
    const rows = (await search.json()) as { matched: number; results: Array<{ channel: string }> };
    expect(rows.results.length).toBeGreaterThan(0);
    expect(rows.results.some((r) => r.channel === dmChannel)).toBe(false);

    const listing = await fetch(`${BASE}/history?channel=${encodeURIComponent(dmChannel)}`);
    expect(listing.status).toBe(200);
    expect(await listing.json()).toEqual([]);
  });

  test("GET /v2/history reads a DM for its member and empties it for everyone else", async () => {
    const member = await v2Get(`/v2/history?channel=${encodeURIComponent(dmChannel)}`, "ash");
    const memberRows = (await member.json()) as Array<{ body: string }>;
    expect(memberRows.map((r) => r.body)).toContain("the lantern is lit");

    const outsider = await v2Get(`/v2/history?channel=${encodeURIComponent(dmChannel)}`, "wren");
    expect(await outsider.json()).toEqual([]);

    // The search form of the same route filters rather than refuses.
    const memberSearch = await v2Get(`/v2/history?q=lantern`, "ash");
    const memberHits = (await memberSearch.json()) as { results: Array<{ channel: string }> };
    expect(memberHits.results.some((r) => r.channel === dmChannel)).toBe(true);

    const outsiderSearch = await v2Get(`/v2/history?q=lantern`, "wren");
    const outsiderHits = (await outsiderSearch.json()) as { results: Array<{ channel: string }> };
    expect(outsiderHits.results.length).toBeGreaterThan(0);
    expect(outsiderHits.results.some((r) => r.channel === dmChannel)).toBe(false);
  });

  test("SSE streams stop at the same gate", async () => {
    const path = `/v2/events?channel=${encodeURIComponent(dmChannel)}`;
    const bearer = (who: keyof typeof TOKENS) => ({
      authorization: `Bearer ${TOKENS[who]}`,
      "x-commons-client": "dm-client",
    });

    expect(await sseStatus(path, bearer("wren"))).toBe(403);
    expect(await sseStatus(path, bearer("ash"))).toBe(200);

    // The legacy stream is refused even while claiming a member's name.
    const legacyPath = `/events?channel=${encodeURIComponent(dmChannel)}`;
    expect(await sseStatus(legacyPath, { "x-commons-user": "ash" })).toBe(403);
    expect(await sseStatus("/events?channel=commons", { "x-commons-user": "ash" })).toBe(200);
  });

  test("membership is subscription: a member hears its DM without joining", async () => {
    const events: Array<CanonicalEvent & { connection?: { channels?: string[] } }> = [];
    const ws = await openSocket("birch", ["commons"], events);
    try {
      const hello = events.find((event) => event.connection)!;
      expect(hello.connection?.channels).toContain(dmChannel);

      await api("ash", "post", { channel: dmChannel, body: "audible without a join" });
      await waitFor(() => events.some((event) => event.content?.text === "audible without a join"));

      // Presence stayed a room concept: hearing a DM is not standing in a room.
      const who = await api("birch", "who", { channel: dmChannel });
      expect(await who.json()).toEqual([]);
    } finally {
      ws.close();
    }
  });

  test("a non-member's subscribe frame is silently dropped", async () => {
    const events: Array<CanonicalEvent & { connection?: { channels?: string[] } }> = [];
    const ws = await openSocket("wren", ["commons", dmChannel], events);
    try {
      const hello = events.find((event) => event.connection)!;
      expect(hello.connection?.channels).toEqual(["commons"]);

      ws.send(JSON.stringify({ type: "subscribe", channels: ["commons", dmChannel] }));
      await waitFor(() => events.some((event) =>
        event.kind === "system" && event.content?.text.startsWith("Subscription updated")));
      const ack = events.filter((event) =>
        event.kind === "system" && event.content?.text.startsWith("Subscription updated")).pop()!;
      expect(ack.content?.text).not.toContain(dmChannel);

      await api("ash", "post", { channel: dmChannel, body: "not for wren" });
      await settle();
      expect(events.some((event) => event.content?.text === "not for wren")).toBe(false);
    } finally {
      ws.close();
    }
  });

  test("the v1 firehose carries no DM traffic", async () => {
    const frames: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/agent?user=firehose-observer`);
    ws.onmessage = (message) => frames.push(JSON.parse(String(message.data)));
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("legacy websocket failed"));
    });
    try {
      await api("ash", "post", { channel: dmChannel, body: "off the firehose" });
      await api("ash", "post", { channel: "commons", body: "on the firehose" });
      await waitFor(() => frames.some((frame) => frame.body === "on the firehose"));
      expect(frames.some((frame) => frame.body === "off the firehose")).toBe(false);
    } finally {
      ws.close();
    }
  });
});

// D6: rooms:false means rooms do not EXIST for the principal — participation
// AND visibility (widened from participation-only). The cap
// protects her window from push; an unbounded history pull is the same flood
// by request, so reading, searching, presence and streams close with the
// same loud 403. Her DMs are the whole of her commons.
describe("registry room policy", () => {
  test("a room-vetoed principal cannot touch a room with any channel-scoped tool", async () => {
    for (const [tool, body] of [
      ["join", { channel: "commons" }],
      ["post", { channel: "commons", body: "hello room" }],
      ["reply", { channel: "commons", reply_to: "01AAAAAAAAAAAAAAAAAAAAAAAA", body: "hello room" }],
      ["react", { channel: "commons", message_id: "01AAAAAAAAAAAAAAAAAAAAAAAA", emoji: "🌲" }],
      ["read", { channel: "commons" }],
      ["ack", { channel: "commons", message_id: "01AAAAAAAAAAAAAAAAAAAAAAAA" }],
      ["who", { channel: "commons" }],
      ["leave", { channel: "commons" }],
    ] as Array<[string, Record<string, unknown>]>) {
      const response = await api("sage", tool, body);
      expect([tool, response.status]).toEqual([tool, 403]);
      expect(await response.json()).toEqual({ error: "rooms not permitted for this principal" });
    }
  });

  test("her search corpus is her own DMs and nothing else", async () => {
    // "lantern" lives in commons and in a DM she is not in; only her own DM
    // row may come back, and the room absence is a filter, not an error.
    const post = await api("sage", "post", { channel: "dm:ash+sage", body: "the lantern is spoken" });
    expect(post.status).toBe(200);
    const search = await api("sage", "history", { query: "lantern" });
    expect(search.status).toBe(200);
    const { results } = (await search.json()) as { results: Array<{ channel: string; body: string }> };
    expect(results.map((r) => r.channel)).toEqual(["dm:ash+sage"]);
  });

  test("the no-query history read of a room refuses loud, not empty", async () => {
    // An empty array would read as a quiet room — a silence that cannot be
    // told from a zero. The fence announces itself.
    const response = await v2Get("/v2/history?channel=commons", "sage");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "rooms not permitted for this principal" });
  });

  test("the same principal is unrestricted inside her DMs", async () => {
    const channel = `dm:ash+sage`;
    const post = await api("sage", "post", { channel, body: "jo asked about the garden" });
    expect(post.status).toBe(200);
    const read = await api("ash", "read", { channel });
    const rows = (await read.json()) as Array<{ body: string }>;
    expect(rows.map((r) => r.body)).toContain("jo asked about the garden");
  });

  test("her own DM post opens by its id alone; a room post by id stays closed to her", async () => {
    const channel = "dm:ash+sage";
    const post = await api("sage", "post", { channel, body: "the id alone opens this" });
    expect(post.status).toBe(200);
    const { id } = (await post.json()) as { id: string };
    const own = await api("sage", "read", { ids: [id] });
    expect(own.status).toBe(200);
    expect(((await own.json()) as Array<{ id: string }>).map((r) => r.id)).toEqual([id]);
    const room = await api("ash", "post", { channel: "commons", body: "a room line by id" });
    const { id: roomId } = (await room.json()) as { id: string };
    const closed = await api("sage", "read", { ids: [roomId] });
    expect(closed.status).toBe(200);
    expect(await closed.json()).toEqual([]);
    // with a room named, the fence still answers loud
    expect((await api("sage", "read", { ids: [roomId], channel: "commons" })).status).toBe(403);
    // and a seat with rooms opens it by id with the commons named, the rule off
    const named = await api("ash", "read", { ids: [roomId], channel: "commons" });
    expect(named.status).toBe(200);
    expect(((await named.json()) as Array<{ id: string }>).map((r) => r.id)).toEqual([roomId]);
  });

  test("principals without a policy keep their rooms", async () => {
    const response = await api("wren", "post", { channel: "commons", body: "still a room" });
    expect(response.status).toBe(200);
  });

  test("her socket never hears a room, even when it asks", async () => {
    const events: Array<CanonicalEvent & { connection?: { channels?: string[] } }> = [];
    const ws = await openSocket("sage", ["commons", "dm:ash+sage"], events);
    try {
      const hello = events.find((event) => event.connection)!;
      expect(hello.connection?.channels).toEqual(["dm:ash+sage"]);

      await api("ash", "post", { channel: "commons", body: "room noise" });
      await api("ash", "post", { channel: "dm:ash+sage", body: "for sage" });
      await waitFor(() => events.some((event) => event.content?.text === "for sage"));
      expect(events.some((event) => event.content?.text === "room noise")).toBe(false);
    } finally {
      ws.close();
    }
  });

  test("registry hints never reach the actor block", async () => {
    const read = await v2Get(`/v2/history?channel=${encodeURIComponent("dm:ash+sage")}`, "ash");
    const rows = (await read.json()) as Array<{ author: string; metadata: string | null }>;
    const fromSage = rows.find((r) => r.author === "sage")!;
    expect(fromSage.metadata).not.toContain("inbound_cap");
    expect(fromSage.metadata).not.toContain("channel_policy");
  });
});
