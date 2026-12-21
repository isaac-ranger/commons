// Regression tests for the v2 subscription lifecycle:
//
// 1. A channel joined after the ticket was issued must become audible once the
//    connection re-declares its channels — and the daemon's subscribe handler
//    is a PARTIAL update: an omitted delivery_mode keeps the current mode
//    (a present seat was being silently demoted to porch), and an omitted
//    channels field keeps the current channel set.
// 2. The pub/sub fan-out preserves the v1 firehose: legacy sockets receive
//    every channel's events regardless of the v2 topic routing.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import type { CanonicalEvent } from "../src/protocol";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 21000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-subscription-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-subscription-principals-${process.pid}.json`);
const TOKEN = `subscription-test-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));

let daemon: ReturnType<typeof Bun.spawn>;
let v1Ws: WebSocket;
let v2Ws: WebSocket;
const v1Events: Array<Record<string, unknown>> = [];
const v2Events: Array<CanonicalEvent & { connection?: unknown }> = [];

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

const authHeaders = {
  authorization: `Bearer ${TOKEN}`,
  "content-type": "application/json",
  "x-commons-client": "probe-client",
};

async function v2Api(tool: string, body: Record<string, unknown>) {
  return fetch(`${BASE}/v2/api/${tool}`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify(body),
  });
}

async function legacyPost(channel: string, body: string) {
  const response = await fetch(`${BASE}/api/post`, {
    method: "POST",
    // one speaker per room: a word lands only in the room you're in
    headers: { "content-type": "application/json", "x-commons-user": channel === "commons" ? "speaker" : `speaker-in-${channel}` },
    body: JSON.stringify({ channel, body }),
  });
  expect(response.status).toBe(200);
}

function lastAck(): string {
  const acks = v2Events.filter((event) =>
    event.kind === "system" && event.content?.text.startsWith("Subscription updated"));
  return acks[acks.length - 1]?.content?.text ?? "";
}

beforeAll(async () => {
  // Channel creation is an operator act: seed the second room before the
  // daemon starts, the way a live operator would.
  {
    const seed = new Database(DB, { create: true });
    seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
    seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES ('garden', 'garden', 'second room')");
    seed.close();
  }

  await Bun.write(REGISTRY, JSON.stringify({
    principals: [{
      id: "agent:probe",
      name: "probe",
      display_name: "Probe",
      kind: "agent",
      token_sha256: await sha256Hex(TOKEN),
      allowed_clients: ["probe-client"],
    }],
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

  v1Ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/agent?user=firehose-observer`);
  v1Ws.onmessage = (message) => v1Events.push(JSON.parse(String(message.data)));
  await new Promise<void>((resolve, reject) => {
    v1Ws.onopen = () => resolve();
    v1Ws.onerror = () => reject(new Error("v1 websocket failed"));
  });

  const ticketResponse = await fetch(`${BASE}/v2/auth/ticket`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      client_id: "probe-client",
      delivery_mode: "present",
      channels: ["commons"],
    }),
  });
  expect(ticketResponse.status).toBe(200);
  const { ticket } = await ticketResponse.json() as { ticket: string };
  v2Ws = new WebSocket(`ws://127.0.0.1:${PORT}/v2/ws?ticket=${ticket}`);
  v2Ws.onmessage = (message) => v2Events.push(JSON.parse(String(message.data)));
  await new Promise<void>((resolve, reject) => {
    v2Ws.onopen = () => resolve();
    v2Ws.onerror = () => reject(new Error("v2 websocket failed"));
  });
  await waitFor(() => v2Events.some((event) => event.kind === "system"));
});

afterAll(async () => {
  try { v1Ws.close(); } catch {}
  try { v2Ws.close(); } catch {}
  try { daemon.kill(); } catch {}
  try { await daemon?.exited; } catch {}
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, REGISTRY]) {
    try { rmSync(path); } catch {}
  }
});

describe("v2 subscription lifecycle", () => {
  test("ticket channels are delivered from the start", async () => {
    await legacyPost("commons", "commons baseline");
    await waitFor(() => v2Events.some((event) => event.content?.text === "commons baseline"));
  });

  test("a joined-but-unsubscribed channel is silent until channels are re-declared", async () => {
    const join = await v2Api("join", { channel: "garden" });
    expect(join.status).toBe(200);

    await legacyPost("garden", "unheard garden speech");
    await settle();
    expect(v2Events.some((event) => event.content?.text === "unheard garden speech")).toBe(false);

    // What the authenticated shim now sends after a join
    v2Ws.send(JSON.stringify({ type: "subscribe", channels: ["commons", "garden"] }));
    await waitFor(() => lastAck().includes("garden"));

    await legacyPost("garden", "heard garden speech");
    await waitFor(() => v2Events.some((event) => event.content?.text === "heard garden speech"));
  });

  test("channels-only subscribe preserves delivery_mode (no silent present→porch demotion)", () => {
    expect(lastAck()).toContain("(present)");
  });

  test("delivery_mode-only subscribe preserves the channel set", async () => {
    v2Ws.send(JSON.stringify({ type: "subscribe", delivery_mode: "listening" }));
    await waitFor(() => lastAck().includes("(listening)"));
    expect(lastAck()).toContain("garden");

    await legacyPost("garden", "still audible in listening mode");
    await waitFor(() => v2Events.some((event) => event.content?.text === "still audible in listening mode"));
  });

  test("removing a channel unsubscribes its topic", async () => {
    v2Ws.send(JSON.stringify({ type: "subscribe", channels: ["commons"] }));
    await waitFor(() => !lastAck().includes("garden"));

    await legacyPost("garden", "after unsubscribe");
    await settle();
    expect(v2Events.some((event) => event.content?.text === "after unsubscribe")).toBe(false);
  });

  test("v1 firehose still receives every channel", () => {
    const bodies = v1Events.filter((event) => event.type === "message").map((event) => event.body);
    expect(bodies).toContain("commons baseline");
    expect(bodies).toContain("unheard garden speech");
    expect(bodies).toContain("after unsubscribe");
  });
});
