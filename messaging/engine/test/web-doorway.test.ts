/**
 * The v2 web doorway: a browser holding a token can mint a ticket as the
 * commons-web client, ride the v2 WebSocket, and speak with authenticated
 * provenance — while a wrong client id or missing ticket stays outside.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { sha256Hex } from "../src/auth";
import type { CanonicalEvent } from "../src/protocol";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 20000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-web-doorway-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-web-doorway-principals-${process.pid}.json`);
const HOUSE = join(tmpdir(), `commons-web-doorway-house-${process.pid}.json`);
const TOKEN = `web-test-${process.pid}`;
const GUEST_TOKEN = `web-guest-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));

let daemon: ReturnType<typeof Bun.spawn>;
let webWs: WebSocket;
const webEvents: CanonicalEvent[] = [];

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for event");
    await Bun.sleep(20);
  }
}

async function ticket(clientId: string, token = TOKEN) {
  return fetch(`${BASE}/v2/auth/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ client_id: clientId, delivery_mode: "present", channels: ["commons"] }),
  });
}

async function api(tool: string, body: Record<string, unknown>, clientId = "commons-web") {
  return fetch(`${BASE}/v2/api/${tool}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
      "x-commons-client": clientId,
    },
    body: JSON.stringify(body),
  });
}

async function v2Get(path: string, clientId = "commons-web", token = TOKEN) {
  return fetch(`${BASE}${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
      "x-commons-client": clientId,
    },
  });
}

beforeAll(async () => {
  await Bun.write(HOUSE, JSON.stringify({
    rooms: [{ id: "kitchen", name: "the kitchen", description: "Community." }],
    household: {
      humans: ["webtest"],
      siblings: ["ellis"],
      approvers: { resources: ["webtest"], irreversible: ["webtest"] },
      colours: { webtest: "saffron", ellis: "slate blue" },
      marks: { ellis: "🪶" },
    },
  }));
  await Bun.write(REGISTRY, JSON.stringify({
    principals: [{
      id: "human:webtest",
      name: "webtest",
      display_name: "Webtest",
      kind: "human",
      token_sha256: await sha256Hex(TOKEN),
      allowed_clients: ["commons-web"],
    }, {
      id: "agent:visitor",
      name: "visitor",
      display_name: "Visitor",
      kind: "agent",
      token_sha256: await sha256Hex(GUEST_TOKEN),
      allowed_clients: ["commons-web"],
    }],
  }));

  daemon = Bun.spawn(["bun", "run", SRC], {
    env: {
      ...process.env,
      COMMONS_HTTP_PORT: String(PORT),
      COMMONS_DB: DB,
      COMMONS_PRINCIPALS: REGISTRY,
      COMMONS_HOUSE: HOUSE,
      COMMONS_WEB_DIR: WEB,
      COMMONS_ALLOW_LEGACY_IDENTITY: "false",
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
});

afterAll(async () => {
  try { webWs?.close(); } catch { /* already closed */ }
  daemon?.kill();
  if (daemon) await daemon.exited;
  for (const f of [DB, `${DB}-shm`, `${DB}-wal`, REGISTRY, HOUSE]) rmSync(f, { force: true });
});

describe("v2 web doorway", () => {
  test("serves the doorway page with the v2 client baked in", async () => {
    const res = await fetch(`${BASE}/`);
    expect(res.ok).toBe(true);
    const html = await res.text();
    expect(html).toContain("commons-web");
    expect(html).toContain("/v2/auth/ticket");
    // The legacy identity picker is gone: nobody types a name into the web UI.
    expect(html).not.toContain("x-commons-user");
  });

  test("ticket requires the allowed client id", async () => {
    const wrong = await ticket("someone-elses-client");
    expect(wrong.status).toBe(401);

    const right = await ticket("commons-web");
    expect(right.status).toBe(200);
    const issued = await right.json() as { ticket: string; principal: { id: string; kind: string } };
    expect(issued.principal.id).toBe("human:webtest");
    expect(issued.principal.kind).toBe("human");
    expect(issued.ticket.length).toBeGreaterThan(20);
  });

  test("legacy reads close with legacy identity and v2 reads require a principal", async () => {
    for (const path of ["/history?channel=commons", "/presence?channel=commons", "/events?channel=commons"]) {
      expect((await fetch(`${BASE}${path}`)).status).toBe(410);
    }

    expect((await fetch(`${BASE}/v2/history?channel=commons`)).status).toBe(401);
    expect((await v2Get("/v2/history?channel=commons", "not-the-web")).status).toBe(401);
    expect((await v2Get("/v2/history?channel=commons")).status).toBe(200);
    expect((await v2Get("/v2/presence?channel=commons")).status).toBe(200);
  });

  test("websocket needs a live ticket and delivers canonical events", async () => {
    const noTicket = await fetch(`${BASE}/v2/ws`, {
      headers: { upgrade: "websocket", connection: "upgrade" },
    });
    expect(noTicket.status).toBe(401);

    const issued = await (await ticket("commons-web")).json() as { ticket: string };
    webWs = new WebSocket(`ws://127.0.0.1:${PORT}/v2/ws?ticket=${issued.ticket}`);
    webWs.onmessage = (m) => webEvents.push(JSON.parse(String(m.data)) as CanonicalEvent);
    await new Promise<void>((resolve, reject) => {
      webWs.onopen = () => resolve();
      webWs.onerror = () => reject(new Error("web doorway websocket failed"));
    });

    // Connection hello arrives as a system event.
    await waitFor(() => webEvents.some((e) => e.kind === "system"));
  });

  test("join and post carry authenticated provenance end to end", async () => {
    const joined = await api("join", { channel: "commons" });
    expect(joined.ok).toBe(true);

    const posted = await api("post", { body: "hello from the web doorway", channel: "commons" });
    expect(posted.ok).toBe(true);
    const { id } = await posted.json() as { id: string };

    // The poster's own v2 socket receives the canonical message event.
    await waitFor(() => webEvents.some((e) => e.kind === "message" && e.id === id));
    const ev = webEvents.find((e) => e.kind === "message" && e.id === id)!;
    expect(ev.actor.id).toBe("human:webtest");
    expect(ev.provenance.authenticated).toBe(true);
    expect(ev.provenance.client_id).toBe("commons-web");

    // And the stored row keeps the provenance for history readers.
    const history = await (await v2Get("/v2/history?channel=commons&limit=10")).json() as Array<{
      id: string; author: string; metadata: string | null;
    }>;
    const row = history.find((r) => r.id === id)!;
    expect(row.author).toBe("webtest");
    const meta = JSON.parse(row.metadata!) as { commons: { authenticated: boolean; principal: { id: string } } };
    expect(meta.commons.authenticated).toBe(true);
    expect(meta.commons.principal.id).toBe("human:webtest");

    // Presence shows the human here after the join speech act.
    const present = await (await v2Get("/v2/presence?channel=commons")).json() as Array<{ user: string; status: string }>;
    expect(present.some((p) => p.user === "webtest" && p.status === "here")).toBe(true);
  });

  test("wrong client id cannot speak even with a good token", async () => {
    const res = await api("post", { body: "should not land" }, "not-the-web");
    expect(res.status).toBe(401);
  });

  test("doorway page keeps no fixed roster or seasonal clock, and /v2/house gives marks and palette colours only to household members", async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    // No fixed zone of any household: no IANA zone name at all (the page takes the reader's own clock).
    expect(html).not.toMatch(/\b(?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/[A-Z][A-Za-z_]+/);
    expect(html).not.toContain("const OCTOBER");
    expect(html).not.toContain("fonts.googleapis.com");

    const memberRes = await v2Get("/v2/house", "commons-web", TOKEN);
    expect(memberRes.status).toBe(200);
    const memberHouse = await memberRes.json() as {
      household: {
        marks: Record<string, string>;
        colours: Record<string, { word: string; hex: string | null; hue: number | null }>;
      } | null;
    };
    expect(memberHouse.household?.marks).toEqual({ ellis: "🪶" });
    expect(memberHouse.household?.colours.webtest).toEqual({ word: "saffron", hex: "#f4c430", hue: 45 });
    expect(memberHouse.household?.colours.ellis).toEqual({ word: "slate blue", hex: "#6a8caf", hue: 210 });

    const guestRes = await v2Get("/v2/house", "commons-web", GUEST_TOKEN);
    expect(guestRes.status).toBe(200);
    const guestHouse = await guestRes.json() as { household: unknown };
    expect(guestHouse.household).toBeNull();
  });
});
