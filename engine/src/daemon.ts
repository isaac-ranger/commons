/**
 * The world's program (Commons v3.5): who is where, what is in a room, the living things. Nothing else.
 *
 * It serves:
 *   GET  /health, /v2/health      that it's up
 *   POST /v3/world/intent         one intent, from the principal the bearer token names
 *   /v3/window, /v3/window/*      the person's window: the page and its routes, for whoever the token names
 *   POST /v2/auth/ticket          a one-time ticket for the world's socket
 *   /v2/ws?ticket=…&world=1       the world's events (world_since=<seq> resumes from a cursor)
 *
 * The talk (posts, rooms, whispers, the fridge, asks) is a separate program, messaging/engine/src/daemon.ts. Every route of
 * the talk's asked here answers 410 and says where the talk is (the human behind this repository: "the VR stuff is out, and we
 * were meant to just get it down to web layer and agent layer and that's it").
 *
 * Settings: COMMONS_HTTP_PORT (0 lets the kernel choose; the bound port is logged), COMMONS_BIND, COMMONS_PRINCIPALS, and
 * the world's own, read by world/daemon-world.ts (COMMONS_WORLD_DB first of them). It reads no talk setting and opens no
 * talk store.
 */

import { ulid } from "./ulid";
import type { Server, ServerWebSocket } from "bun";
import { openWorldFromEnv, type DaemonWorld } from "./world/daemon-world.ts";
import { GuardBusy } from "./world/standing.ts";
import { hearthsAt } from "./world/kinds/fire.ts";
import { ID as TELEVISION, televisionAt } from "./world/kinds/television.ts";
import type { View } from "./world/core.ts";
import { authenticateToken, loadPrincipalRegistry, TicketStore } from "./auth";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const HTTP_PORT = parseInt(process.env["COMMONS_HTTP_PORT"] ?? "18899", 10);
const BIND = process.env["COMMONS_BIND"] ?? "127.0.0.1";
const PRINCIPALS_PATH = process.env["COMMONS_PRINCIPALS"];
const principalRegistry = await loadPrincipalRegistry(PRINCIPALS_PATH);
const ticketStore = new TicketStore();

function log(msg: string): void {
  process.stderr.write(`[commons-engine] ${new Date().toISOString()} ${msg}\n`);
}

/** What a talk route asked of the world answers: one plain sentence, for a stranger. */
const TALK_ELSEWHERE = "This is the world, and the talk (posts, rooms, whispers, the fridge) is a separate program: point COMMONS_CHAT_URL at the talk.";
/** The talk's routes, and the old page's, which this program served before the cut. */
const TALK_PATHS = new Set([
  "/ws", "/ws/agent", "/v2/presence", "/v2/history", "/v2/events", "/v2/house", "/presence", "/history", "/events", "/v2/api", "/api",
  "/", "/index.html", "/fridge.js", "/requests.js", "/emoji.json",
]);
const isTalkPath = (path: string): boolean => TALK_PATHS.has(path) || path.startsWith("/v2/api/") || path.startsWith("/api/");
const talkElsewhere = (): Response => Response.json({ ok: false, why: TALK_ELSEWHERE }, { status: 410 });

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

// Exit 2 is the world refusing to keep its state somewhere, which a restart can't fix. A talk guard held at the start can pass by
// itself (a handoff, or another world starting), so that one is exit 1 and the unit tries again.
let opened: DaemonWorld | null;
try { opened = await openWorldFromEnv(process.env, process.argv, (id) => principalRegistry.principals.find((p) => p.name === id)?.display_name ?? id); }
catch (e) { console.error(`commons3d engine: ${(e as Error).message}`); process.exit(e instanceof GuardBusy ? 1 : 2); }
if (!opened) {
  console.error("commons3d engine: COMMONS_WORLD_DB isn't set, and this program is only the world: name the world's file (<its own folder>/world.db). The talk is a separate program (messaging/engine/src/daemon.ts).");
  process.exit(2);
}
const world: DaemonWorld = opened;

// ---------------------------------------------------------------------------
// The world's socket
// ---------------------------------------------------------------------------

interface WsData {
  sessionId: string;
  user: string;
  /** The world's events, from after `since` (a seq) if given; null is a client with no cursor, which is told it's a gap. */
  world: { since: number | null; stop?: () => void };
}

const sockets = new Set<ServerWebSocket<WsData>>();

function onWsOpen(ws: ServerWebSocket<WsData>): void {
  sockets.add(ws);
  log(`WS connected: ${ws.data.user} (session=${ws.data.sessionId}, world since ${ws.data.world.since ?? "no cursor"})`);
  ws.data.world.stop = world.listen(ws.data.user, ws.data.world.since, (frame) => { try { ws.send(JSON.stringify(frame)); } catch {} });
}

function onWsClose(ws: ServerWebSocket<WsData>): void {
  sockets.delete(ws);
  ws.data.world.stop?.();
  log(`WS disconnected: ${ws.data.user} (session=${ws.data.sessionId})`);
}

function onWsMessage(ws: ServerWebSocket<WsData>, msg: string | Buffer): void {
  // The world's socket only tells. A ping is answered, so a client can tell a quiet socket from a dead one.
  try {
    const data = JSON.parse(typeof msg === "string" ? msg : msg.toString()) as { type?: unknown; request_id?: unknown };
    if (data.type === "ping" && typeof data.request_id === "string" && data.request_id.length <= 80) ws.send(JSON.stringify({ type: "pong", request_id: data.request_id }));
  } catch {
    // ignore malformed messages
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const startTime = Date.now();

/** Whether each hearth is lit, for the talk's cat: a GET with no token, the chimney's own fact (kinds/fire.ts hearthsAt). */
function handleHearths(): Response {
  const now = world.core.now();
  return Response.json({ ok: true, at: now, hearths: hearthsAt((id) => world.core.entity(id) as View | null, now) });
}

/** What's on the den's television, for the den's own voice in the talk: a GET with no token, like the chimney's. */
function handleTelevision(): Response {
  const now = world.core.now();
  return Response.json({ ok: true, at: now, ...televisionAt(world.core.entity(TELEVISION) as View | null, now) });
}

function handleHealth(): Response {
  return Response.json({
    ok: true,
    program: "world",
    uptime: Math.floor((Date.now() - startTime) / 1000),
    connections: sockets.size,
    registered_principals: principalRegistry.principals.length,
    ts: new Date().toISOString(),
  });
}

async function handleTicket(req: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    // Defaults are valid; an empty body is intentionally accepted.
  }
  const clientId = typeof body.client_id === "string" && body.client_id ? body.client_id : "unknown-client";
  // The token names who, and that's all, as at the world's door: which clients a token may speak through is the talk's policy.
  const auth = await authenticateToken(req, principalRegistry, clientId);
  if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
  // The world's socket has no channels and no delivery modes: a ticket names who, and that's all it opens.
  const issued = ticketStore.issue(auth, { delivery_mode: "present", channels: [] });
  return Response.json({ ...issued, principal: auth.principal, client_id: clientId });
}

let server: Server<WsData> | null = null;

function startServer(): void {
  server = Bun.serve<WsData>({
    hostname: BIND,
    port: HTTP_PORT,
    // Above Bun's 10 s default, as before the cut; the window's own event stream turns its timeout off below.
    idleTimeout: 32,

    async fetch(req, server) {
      const url = new URL(req.url);
      const pathname = url.pathname;

      // The world's socket. One without world=1 is asking for the talk's.
      if (pathname === "/v2/ws") {
        if (url.searchParams.get("world") !== "1") return talkElsewhere();
        const claims = ticketStore.consume(url.searchParams.get("ticket") ?? "");
        if (!claims) return new Response("valid one-time ticket required", { status: 401 });
        const sinceParam = url.searchParams.get("world_since") ?? "";
        const upgraded = server.upgrade(req, {
          data: { sessionId: ulid(), user: claims.principal.name, world: { since: /^\d+$/.test(sinceParam) ? Number(sinceParam) : null } },
        });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 500 });
      }

      // The world's door: one intent, from the principal the token names. A name in the body is never read.
      if (pathname === "/v3/world/intent") {
        if (req.method !== "POST") return Response.json({ ok: false, why: "POST an intent" }, { status: 405 });
        const auth = await authenticateToken(req, principalRegistry, req.headers.get("x-commons-client") ?? "world-client");
        if (!auth) return Response.json({ ok: false, why: "the world can't tell who you are, so it won't act for you" }, { status: 401 });
        let body: unknown;
        try { body = await req.json(); } catch { return Response.json({ ok: false, why: "the world couldn't read that" }, { status: 400 }); }
        try { return Response.json(await world.route(auth.principal.name, body)); }
        catch (e) {
          console.error(`world: an intent failed, and nothing of it happened: ${(e as Error).message}`);
          return Response.json({ ok: false, why: "the world couldn't do that just now, and nothing of it happened" }, { status: 500 });
        }
      }

      // The person's window: the page and its routes, for whoever the token names. tools/window.ts holds the token.
      if (pathname === "/v3/window" || pathname.startsWith("/v3/window/")) {
        const auth = await authenticateToken(req, principalRegistry, req.headers.get("x-commons-client") ?? "world-client");
        if (!auth) return Response.json({ ok: false, why: "the world can't tell who you are, so it won't act for you" }, { status: 401 });
        const path = pathname.slice("/v3/window".length) || "/";
        if (path === "/api/events") server.timeout(req, 0); // the bell stays open
        return await world.window(auth.principal.name, path, req);
      }

      if (req.method === "GET" && (pathname === "/health" || pathname === "/v2/health")) return handleHealth();
      if (req.method === "GET" && pathname === "/v3/world/hearths") return handleHearths();
      if (req.method === "GET" && pathname === "/v3/world/television") return handleTelevision();
      if (req.method === "POST" && pathname === "/v2/auth/ticket") return handleTicket(req);
      if (isTalkPath(pathname)) return talkElsewhere();
      return Response.json({ ok: false, why: `the world has no ${pathname}: it serves /v3/world/intent, /v3/window, /v3/world/hearths, /v3/world/television, /v2/auth/ticket, /v2/ws?world=1 and /health` }, { status: 404 });
    },

    websocket: {
      open: onWsOpen,
      close: onWsClose,
      message: onWsMessage,
    },
  });

  log(`Listening on ${BIND}:${server.port}`); // the bound port: with COMMONS_HTTP_PORT=0 that's the one the kernel chose
}

// ---------------------------------------------------------------------------
// Shutdown and boot
// ---------------------------------------------------------------------------

function shutdown(): void {
  log("Shutting down...");
  for (const ws of sockets) {
    try { ws.close(); } catch { /* ignore */ }
  }
  world.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

startServer();
// The port is ours before the world moves: a second daemon started by mistake dies on the bind before its catch-up fires a wake.
world.start();

log("Commons engine running");
