#!/usr/bin/env bun
/**
 * The person's window, the program they run: `bun tools/window.ts [--port <n>]`, on 127.0.0.1 only, 18830
 * unless told, then they open the page it prints. What it says is interaction/window-api.ts; this only holds the door.
 *
 * Against the engine (COMMONS_WORLD_URL): a launcher. It runs as them, holds their token, and passes each request to the engine, which serves
 * the page and every route. If the engine isn't answering, that's 503 and unknown, never an empty house.
 * Against the keeper: the same routes here in this process, on the keeper's socket, where the kernel names them.
 *
 * `--page <checkout>`: the page and everything beside it (/house/*) come from that checkout's web/,
 * and /api/* still goes to the engine as them. So a new page and a baked house can be looked at with the real who-and-where before anything
 * is installed; leave the flag off and it's the installed page again. Put the house in first: `bun tools/house-bake.ts place <checkout>/web/house/manifest.json`.
 *
 * Open the one-use link printed by the starter. Only a browser with this window's session may use the API.
 * "We don't call it" is the household's covenant for the person's running window.
 */
import { baseHouse } from "../interaction/base-house.ts";
import { worldUrl } from "../interaction/world-open.ts";
import net from "node:net";
import { userInfo } from "node:os";
import { existsSync, statSync, watch } from "node:fs";
import { basename, delimiter, dirname, join, normalize, resolve, sep } from "node:path";
import { windowApi, type WindowBackend } from "../interaction/window-api.ts";
import { tokenFor } from "../interaction/world-open.ts";
import { chatEventsRoute, chatRoute, commonsUrl, reactRoute, talkRoomOf, type ChatOpts } from "../interaction/chat.ts";
import { standTeller } from "../interaction/stand.ts";
import { windowAccess, windowHint } from "../interaction/caller.ts";
import { asksRoute, askAnswerRoute, asksStore, fridgeCallRoute, fridgeRoute, shelfElsewhere, whileOutRoute, whileOutStore } from "../interaction/house-state.ts";
import { shownRoute } from "../interaction/shown.ts";
import { cardsRoute } from "../interaction/cards.ts";
import { serveStaticFile } from "../interaction/static-file.ts";
import { windowUpstream } from "../interaction/window-upstream.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * They don't restart it by hand (the human behind this repository: "How.. pedestrian." on being told to Ctrl-C and reload; "The window
 * restarts itself when its code on master changes"). So the program they run is a small keeper of the window: it runs the window itself
 * as a child (WINDOW_CHILD), watches the window's own code (this file and interaction/, or WINDOW_WATCH, path-list separator, for a test), and
 * when that changes it stops the child and starts it again on the same port, saying so in one line. Ctrl-C or a stop ends both; a child
 * that ends by itself (a bad --page, a port in use) ends this with its code. This keeper's own lines are read once, at start.
 */
if (!process.env.WINDOW_CHILD) {
  const watched = (process.env.WINDOW_WATCH ?? `${join(ROOT, "tools", "window.ts")}${delimiter}${join(ROOT, "interaction")}`).split(delimiter).filter(Boolean);
  let child: ReturnType<typeof Bun.spawn> | null = null, restarting = false, stopping = false, timer: ReturnType<typeof setTimeout> | null = null;
  const start = () => {
    const c = Bun.spawn([process.execPath, ...process.argv.slice(1)], { env: { ...process.env, WINDOW_CHILD: "1" }, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
    child = c;
    // Only the window that is up can end this by ending. One being replaced can't, however late it goes.
    void c.exited.then((code) => { if (child === c && !restarting) process.exit(stopping ? 0 : code ?? 0); });
  };
  const restart = async () => {
    if (stopping || restarting || !child) return;
    restarting = true;
    console.log("the window's own code changed: it restarts itself (the page reconnects)");
    const old = child;
    old.kill("SIGTERM");
    const slow = setTimeout(() => old.kill("SIGKILL"), 3000);
    await old.exited;
    clearTimeout(slow);
    if (stopping) process.exit(0);   // asked to stop meanwhile: a window started now would have nobody to end it
    start();
    restarting = false;
  };
  const changed = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void restart(); }, 400); };
  for (const path of watched) {
    try {
      // A folder, recursively; a file by its folder, so an editor that replaces it (write, rename) is still seen.
      // Its tests aren't its code: a test landing on master doesn't restart the person's window.
      if (statSync(path).isDirectory()) watch(path, { recursive: true }, (_e, f) => { const n = String(f ?? ""); if (n.endsWith(".ts") && !n.startsWith(`test${sep}`)) changed(); });
      else watch(dirname(path), (_e, f) => { if (f && String(f) === basename(path)) changed(); });
    } catch (e) { console.error(`the window can't watch ${path} (${(e as Error).message}); a change there needs a restart by hand`); }
  }
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopping = true; child?.kill(sig); setTimeout(() => { child?.kill("SIGKILL"); process.exit(0); }, 3000).unref(); });
  start();
  await new Promise(() => {}); // the keeper only keeps: everything below is the child's
}
const HOUSE = baseHouse(), WALKS = HOUSE.walks;
const LAYOUT = HOUSE.plan;
const LIVE = process.env.VISIT_LIVE ?? join(ROOT, "world", "live");
const WEB = join(ROOT, "web");
const SOCKET = process.env.WHEREABOUTS_SOCKET ?? "/run/commons3d-world/keeper.sock";
const CLAIM = process.env.WINDOW_AS ?? userInfo().username; // to the keeper a claim only: the real one never reads it, and the kernel names them
const ENGINE = worldUrl();
const now = () => Number(process.env.VISIT_NOW) || Date.now();
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };

/** One question to the keeper, one line each way. A lost answer is `lost`, so an act that lost its answer isn't read as refused. */
function ask(req: object): Promise<any> {
  return new Promise((resolve) => {
    let buf = "";
    const c = net.connect(SOCKET);
    const done = (r: any) => { clearTimeout(timer); c.destroy(); resolve(r); };
    const timer = setTimeout(() => done({ ok: false, lost: true, why: "the world didn't answer in time" }), 5000);
    c.setEncoding("utf8");
    c.on("connect", () => c.write(`${JSON.stringify({ ...req, as: CLAIM })}\n`));
    c.on("data", (d: string) => { buf += d; });
    c.on("end", () => { try { done(JSON.parse(buf)); } catch { done({ ok: false, lost: true, why: "the world gave no answer" }); } });
    c.on("error", (e: Error) => done({ ok: false, lost: true, why: `the world isn't answering: ${e.message}` }));
  });
}
/** The keeper's bell, for as long as it's held. If the keeper drops it, try again on a timer: no one spends anything on that. */
function listenToKeeper(heard: (event: Record<string, unknown>) => void): () => void {
  let hold: net.Socket | undefined, timer: ReturnType<typeof setTimeout> | undefined, closed = false;
  const connect = () => {
    if (closed) return;
    let buf = "";
    const c = (hold = net.connect(SOCKET));
    c.setEncoding("utf8");
    c.on("connect", () => c.write(`${JSON.stringify({ op: "listen", as: CLAIM })}\n`));
    c.on("data", (d: string) => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
        try { heard(JSON.parse(buf.slice(0, i))); } catch {}
      }
    });
    c.on("close", () => { if (!closed) timer = setTimeout(connect, 5000); });
    c.on("error", () => {});
  };
  connect();
  return () => { closed = true; clearTimeout(timer); hold?.destroy(); };
}

/** The bells open on this window (the page's /api/events streams through it), so the window can say something of its own on them. */
const bells = new Set<(text: string) => void>();

/** To the engine, as them: their token goes on here, and nothing else changes. */
function launcher(engine: string, token: string) {
  return async function handle(path: string, req: Request): Promise<Response> {
    try {
      const r = await fetch(windowUpstream(engine, path, req.url), {   // the query string goes too: /api/thing?id= was refused without it
        method: req.method, signal: req.signal, body: req.method === "POST" ? await req.arrayBuffer() : undefined,
        headers: { authorization: `Bearer ${token}`, "x-commons-client": "window" },
        // The bell is quiet for as long as the house is, so Bun's own fetch timeout mustn't end it ("TimeoutError").
        // An engine installed before its keepalive (BELL_KEEPALIVE_MS) says nothing between bells at all.
        ...(path === "/api/events" ? { timeout: false } : {}),
      });
      const type = r.headers.get("content-type") ?? "application/octet-stream";
      const body = r.body && type.startsWith("text/event-stream") ? endsClean(r.body, path, req.signal, path === "/api/events") : r.body;
      return new Response(body, { status: r.status, headers: { "content-type": type, "cache-control": "no-store" } });
    } catch (e) {
      const why = `the world isn't answering: ${(e as Error).message}`;
      return path.startsWith("/api/") ? Response.json({ ok: false, unknown: true, why }, { status: 503 }) : new Response(`The window's open, and ${why}`, { status: 503 });
    }
  };
}

/**
 * A stream from the world, ended cleanly for the page however it ends under the proxy: closed, so the page's EventSource reconnects by
 * itself, with one plain line here. Before, a stream that died after the fetch had answered (the engine restarting, or Bun's own fetch
 * timing out a quiet bell) reached Bun as an error in the middle of a response, and Bun printed it raw in their terminal.
 * The page going away is no news, so that says nothing.
 */
function endsClean(body: ReadableStream<Uint8Array>, path: string, gone?: AbortSignal, bell = false): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  // A bell also carries the window's own events (`page`), put in only between the world's frames, never inside one.
  const enc = new TextEncoder(), dec = new TextDecoder();
  let ctl: ReadableStreamDefaultController<Uint8Array> | null = null, tail = "\n\n", waiting: string[] = [], say: ((t: string) => void) | null = null;
  const between = () => tail.endsWith("\n\n");
  const flush = () => { if (!ctl || !between()) return; for (const t of waiting.splice(0)) { try { ctl.enqueue(enc.encode(t)); } catch {} } };
  return new ReadableStream<Uint8Array>({
    start(c) {
      ctl = c;
      if (bell) { say = (t) => { waiting.push(t); flush(); }; bells.add(say); }
    },
    async pull(c) {
      let got: ReadableStreamReadResult<Uint8Array>;
      try { got = await reader.read(); }
      catch (e) {
        if (!gone?.aborted) console.log(`${path === "/api/events" ? "the bell's stream" : `the ${path} stream`} from the world ended (${String((e as Error)?.message ?? e).split(". ")[0]}); the page reconnects by itself`);
        if (say) bells.delete(say);
        try { c.close(); } catch {}
        return;
      }
      try {
        if (got.done) { if (say) bells.delete(say); c.close(); }
        else { c.enqueue(got.value); tail = (tail + dec.decode(got.value, { stream: true })).slice(-2); flush(); }
      } catch {}
    },
    cancel(reason) { if (say) bells.delete(say); return reader.cancel(reason).catch(() => {}); },
  });
}

/** A checkout's page: its web/ and nothing outside it, plain files only (no symlinks), revalidated every open via ETag. */
function checkoutPage(web: string) {
  return function page(path: string, req: Request): Response {
    const file = normalize(join(web, path === "/" ? "index.html" : path));
    if (file !== web && !file.startsWith(web + sep)) return new Response("no", { status: 404 });
    return serveStaticFile(req, file, { followSymlinks: false }) ?? new Response("not here", { status: 404 });
  };
}

const backend: WindowBackend = { ask, listen: listenToKeeper };
const PAGE = arg("--page"), PAGE_WEB = PAGE ? join(resolve(PAGE), "web") : undefined;
if (PAGE_WEB && !existsSync(join(PAGE_WEB, "index.html"))) { console.error(`--page ${PAGE}: there's no web/index.html there`); process.exit(2); }
// A republished page reaches the open page by itself ("an event named `page` on the bell's stream whenever a file under
// --page changes; the page already listens for it"): one `page` event on every bell open through this window, a moment after the
// files settle. Told, never polled.
if (PAGE_WEB) {
  let settle: ReturnType<typeof setTimeout> | null = null;
  try {
    watch(PAGE_WEB, { recursive: true }, () => {
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => { settle = null; const t = `event: page\ndata: ${JSON.stringify({ changed_at: new Date().toISOString() })}\n\n`; for (const say of bells) say(t); }, 300);
    });
  } catch (e) { console.error(`the window can't watch ${PAGE_WEB} (${(e as Error).message}); a new page shows on the next reload`); }
}
const token = ENGINE ? tokenFor(CLAIM) : undefined;
const world = ENGINE ? launcher(ENGINE, token!) : windowApi({ walks: WALKS, layout: LAYOUT, web: PAGE_WEB ?? WEB, live: LIVE, now, backend });
const local = ENGINE && PAGE_WEB ? checkoutPage(PAGE_WEB) : undefined;
// The person's page's chat (the human behind this repository: "I also need to be able to see chat"): answered here, since this is what holds their
// token and the engine never does. Where they stand is the world's own answer to their page's /api/me (interaction/chat.ts).
// One browser session protects the whole API, including the live streams and requests
// which are answered by this window itself.
let access: ReturnType<typeof windowAccess>;
const owner = (req: Request) => access.owner(req);
// Where they stand, told to the talk as them (the human behind this repository: "you did not see me arrive"; interaction/stand.ts). The world
// says where they are in two places this window sees: their page's read of the talk (so the page opening says where they already stand),
// and each walk's own answer.
const standing = ENGINE ? standTeller({ commons: commonsUrl(), token: token!, pauseMs: Number(process.env.WINDOW_STAND_PAUSE_MS) || undefined }) : undefined;
/** Where the world says they are now, with its count of their moves; null when it names no room. */
async function whereNow(): Promise<{ room: string; rev: number } | null> {
  const r = await world("/api/me", new Request("http://window/api/me"));
  const me: any = await r.json().catch(() => null);
  if (!r.ok || !me?.ok) throw new Error(me?.why ?? `the world answered ${r.status}`);
  const room = talkRoomOf(me.where);
  return room ? { room, rev: Number(me.where.rev) || 0 } : null;
}
const talk: ChatOpts | undefined = ENGINE ? {
  commons: commonsUrl(), token: token!, me: CLAIM, owner, // whose whisper threads these are, and whether this caller is the person
  where: async () => (await whereNow())?.room ?? null,
} : undefined;
/** The person's own page reading the talk: the world is asked where they stand, and that goes to the teller. The stand is a write as them,
 *  so it requires a read from their account with the browser's same-origin marker.
 *  The world is asked here and its answer handed on at once, never after the read's own wait on the Commons: a read that was slow
 *  to finish must not say the room they have since walked out of. */
function readTalk(req: Request): Promise<Response> {
  if (standing && req.method === "GET" && req.headers.get("sec-fetch-site") === "same-origin" && owner(req) === true)
    void whereNow().then((w) => { if (w) standing.at(w.room, w.rev); }).catch(() => {});
  return chat!(req);
}
/** An act of theirs that the world answers with where they now stand (a step, coming in): the answer goes to their page as it is, and
 *  the room in it goes to the talk's teller. Nothing here waits on the talk, so the talk can never fail or slow the walk. */
async function walked(path: string, req: Request): Promise<Response> {
  const r = await world(path, req);
  if (r.ok && standing) void r.clone().json().then((j: any) => { if (j?.ok && typeof j.where?.at?.room === "string") standing.at(j.where.at.room, Number(j.where.rev) || 0); }).catch(() => {});
  return r;
}
const chat = talk && chatRoute(talk), chatLive = talk && chatEventsRoute(talk); // read, and live
const react = talk && reactRoute(talk); // a reaction as them (the human behind this repository: "Gah, I got no emojis!")
// The fridge and their asks, read-only, beside chat for the same reason (the human behind this repository: "I'm missing things like the fridge and asks";
// interaction/house-state.ts). The fridge is read as them, so only with their token; the asks are files.
const fridge = talk && fridgeRoute({ commons: talk.commons, token: talk.token, elsewhere: shelfElsewhere(process.env) });   // COMMONS_SHELF_ELSEWHERE: still with the talk
// The fridge's own actions as them (the human behind this repository: "I can't interact with the fridge ... nor answer or do anything with it"):
// the house's actions through the talk, their own account only, as the asks' answer is.
const fridgeCall = talk && fridgeCallRoute({ commons: talk.commons, token: talk.token, elsewhere: shelfElsewhere(process.env), owner });
// The fridge's one module, the talk page's own (messaging/engine/web/fridge.js), served to their page from
// where it lives, so the two pages never act on a note two different ways.
const FRIDGE_MODULE = join(import.meta.dir, "..", "messaging", "engine", "web", "fridge.js");
const fridgeModule = () => new Response(Bun.file(FRIDGE_MODULE), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
const asks = asksRoute(asksStore(process.env)); // COMMONS_ASKS, the talk's own name for the store
// Their yes or no from the page: the same store and setting as the
// list above, so what they read and what they answer are one store; their own account only, as the whisper is.
const askAnswer = askAnswerRoute({ ...asksStore(process.env), owner, by: CLAIM });
// While you were out: the household's lines for them, read from their store; their seen mark is this window's own file.
const whileOut = whileOutRoute({ ...whileOutStore(process.env), owner });   // their signed-in browser only
// A file a sibling shows them, opened from one link (the human behind this repository: "A way to open a file for [the person] to see in the browser itself";
// "something local"). Read here, as them, from the house's shown store and nowhere else: interaction/shown.ts holds the rules.
const shown = shownRoute();
// A card: a concept drawn as a design for them and read as JSON by us (interaction/cards.ts holds the rules).
const cards = cardsRoute();
// Shown files, chat's two routes, the fridge and the asks are the launcher's own; a --page checkout serves the page itself; everything else is the world's.
const handle = (path: string, req: Request) =>
  path === "/shown" || path.startsWith("/shown/") ? shown(req, path)
  : path.startsWith("/cards/") ? cards(req, path)
  : chat && path === "/api/chat" ? readTalk(req)
  : react && path === "/api/chat/react" ? react(req)
  : chatLive && path === "/api/chat/events" ? chatLive(req)
  : fridge && path === "/api/fridge" ? fridge(req)
  : fridgeCall && path === "/api/fridge/call" ? fridgeCall(req)
  : path === "/shared/fridge.js" ? fridgeModule()
  : path === "/api/asks" ? asks(req)
  : path === "/api/asks/answer" ? askAnswer(req)
  : path === "/api/while-out" || path === "/api/while-out/seen" ? whileOut(req, path)
  : local && !path.startsWith("/api/") ? local(path, req)
  : standing && req.method === "POST" && (path === "/api/step" || path === "/api/come-in") ? walked(path, req)
  : world(path, req);

// Only their own page writes ("Any web page open in [their] browser could speak as
// [them]"). A browser marks every write it sends from another site's page: an Origin header on any cross-site POST, form posts
// included, and Sec-Fetch-Site. So a write under /api/ that carries a foreign Origin (or "null"), or says it came cross-site or
// same-site rather than same-origin, is refused before anything is asked. Their pages send from the window's own origin; a process
// on this machine sends neither header, and is outside what a browser can be tricked into. The Host gate below covers reads too.
function crossSite(req: Request, path: string): Response | null {
  if (req.method === "GET" || req.method === "HEAD" || !path.startsWith("/api/")) return null;
  const origin = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== new URL(req.url).origin) || (site !== null && site !== "same-origin" && site !== "none"))
    return Response.json({ ok: false, why: `a write from another site (${origin ?? site}) isn't taken here; only this window's own page writes` }, { status: 403 });
  return null;
}

// Binding loopback alone does not keep a hostile hostname out: DNS rebinding can give another site's page a same-origin route
// here. Check the actual Host, never a forwarded header or a hostname's DNS,
// before serving even the page or a read. These are the two names of this IPv4-only window, at this window's own port.
function unexpectedHost(req: Request, port: number): Response | null {
  const host = req.headers.get("host")?.toLowerCase();
  if (host === `127.0.0.1:${port}` || host === `localhost:${port}` || (port === 80 && (host === "127.0.0.1" || host === "localhost")))
    return null;
  return Response.json({ ok: false, why: "this window answers only its own localhost address and port" }, { status: 403 });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(arg("--port") ?? 18830),
  idleTimeout: 0, // the bell stays open
  fetch: (req, server) => {
    const refused = unexpectedHost(req, server.port!);
    if (refused) return refused;
    const raw = new URL(req.url).pathname;
    const path = raw.startsWith(access.base + "/") ? raw.slice(access.base.length) : raw;
    const crossSiteRefusal = crossSite(req, path);
    if (crossSiteRefusal) return crossSiteRefusal;
    if (path.startsWith("/in/")) return access.enter(req);
    if (path.startsWith("/api/") && !owner(req)) {
      return Response.json({ ok: false, why: "Sign in to use this window. " + windowHint },
        { status: 403, headers: { "cache-control": "no-store" } });
    }
    // A bookmark may be the bare address, or a path left over from another house.
    // Only a bare address tries the path remembered by this browser. A stale one stops here.
    if (/^\/(?:w\/[\w-]{24}\/)?(?:(?:built|thin|lake)\/)?(?:index\.html)?$/.test(raw) && !owner(req)) {
      const resume = raw.startsWith("/w/") ? "" : '<script type="module" id="resume-window" src="/shared/service.js"></script>';
      return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <title>Open your window</title><h1>Open your window</h1><p>${windowHint}</p>${resume}`, {
        status: 403, headers: { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" },
      });
    }
    return handle(path, req);
  },
});
// A managed window's output goes to a log. Only the starter prints a link for it.
const tokensFile = process.env.COMMONS_WORLD_TOKENS;
access = windowAccess(server.port!, CLAIM, token, tokensFile ? dirname(tokensFile) : undefined);
const address = tokensFile ? `http://127.0.0.1:${server.port}` : access.link();
console.log(`The window: ${address}${PAGE_WEB ? ` (the page from ${PAGE_WEB}, the world from ${ENGINE ?? "the keeper"})` : ""}`);
