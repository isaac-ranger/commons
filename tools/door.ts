/**
 * The door: the house's page for many people at once. The person's window is one person by design: it runs as them and holds their
 * token for their signed-in browser. At this door each browser that comes in is its own someone, told apart by a
 * signed cookie and never by anything the browser says about itself:
 *
 *   - a browser that arrives with nothing is given a visitor of its own from the house's visitor list, and keeps it;
 *   - a resident comes in once through a one-time link (`door.ts key <name>`), and that browser is theirs until it is ended;
 *   - a request carries that someone's own token to the world and to the talk, so the world and the talk decide what they may see,
 *     hear and do. The door decides nothing about the house; it only knows who is at it.
 *
 *   bun tools/door.ts serve --dir DIR --port N [--web DIR]     DIR is a trial house's (tools/trial-house.sh): world/tokens.json,
 *                                                            world/principals.json; the door keeps its own state in DIR/door
 *   bun tools/door.ts key NAME --dir DIR --port N            a one-time sign-in link for a resident of the cast
 *   bun tools/door.ts places --dir DIR --port N              the visitors' places: who has each, since when, last seen, its generation
 *
 * The world is COMMONS_WORLD_URL, the talk COMMONS_CHAT_URL. Visitors are the cast's principals named visitor-<n> (COMMONS_SANDBOX_CAST);
 * everyone else in the cast is a resident. Binds 127.0.0.1 only, and answers only its own host and port (DNS rebinding, as the window).
 *
 * A visitor's place is taken back when every place is given and one has had no request at all for RECLAIM_MIN (COMMONS_DOOR_RECLAIM_MIN,
 * 120 by default, never under the world's IDLE_MIN + 5, so the old guest's body has already gone from the world and the new one arrives
 * at the door). The place's generation goes up and is signed into the new cookie, so the old browser's cookie stops opening anything;
 * the door forgets what it heard for the old guest, and the new guest is shown no whisper from before their place was given.
 */
import { baseHouse } from "../interaction/base-house.ts";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
import { chatRoute, chatEventsRoute, reactRoute, loadRooms, talkRoomOf, type ChatOpts } from "../interaction/chat.ts";
import { serveStaticFile } from "../interaction/static-file.ts";
import { AgentDoorClient } from "../engine/src/agent-door.ts";
import { startDenVoice } from "./den-voice.ts";
import { cardsRoute } from "../interaction/cards.ts";
import { windowUpstream } from "../interaction/window-upstream.ts";
import { allThings } from "../interaction/things.ts";
import { IDLE_MIN } from "../interaction/whereabouts.ts";
const saidProblems = new Set<string>();

const ROOT = resolve(import.meta.dir, "..");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const CMD = process.argv[2];
const DIR = arg("--dir"), PORT = Number(arg("--port") ?? 0);
if (!DIR || !PORT || !["serve", "key", "places"].includes(CMD ?? "")) { console.error("door: serve --dir DIR --port N [--web DIR] | key NAME --dir DIR --port N | places --dir DIR --port N"); process.exit(2); }
const STATE = join(DIR, "door");
mkdirSync(STATE, { recursive: true, mode: 0o700 });

const tokens: Record<string, string> = JSON.parse(readFileSync(join(DIR, "world/tokens.json"), "utf8"));
const principals: { name: string; display_name: string; kind: string }[] = JSON.parse(readFileSync(join(DIR, "world/principals.json"), "utf8")).principals;
const isVisitor = (n: string) => /^visitor-\d+$/.test(n);
const residents = [...new Set(principals.filter((p) => !isVisitor(p.name)).map((p) => p.name))];   // one name once, if a person has two keys (--live-talk)
const visitors = principals.filter((p) => isVisitor(p.name)).map((p) => p.name);

/** The door's own small files: its secret, which visitors are given, which links are used. Written whole, by rename. */
function readJson<T>(name: string, empty: T): T { const p = join(STATE, name); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : empty; }
function writeJson(name: string, v: unknown) { const p = join(STATE, name), t = `${p}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(v, null, 1), { mode: 0o600 }); renameSync(t, p); }
if (!existsSync(join(STATE, "secret"))) writeFileSync(join(STATE, "secret"), randomBytes(32).toString("hex"), { mode: 0o600 });
const SECRET = readFileSync(join(STATE, "secret"), "utf8").trim();
const sign = (v: string) => createHmac("sha256", SECRET).update(v).digest("hex");

/** A visitor's place: when it was given, when its guest was last at the door, and its generation (how many times it has been given
 *  again). visitors.json from before generations held only the time given, which says nothing about when its guest was last here: such
 *  a place reads as generation 0, last seen at the moment it is first read, and that is written once, so a guest who was at the door an
 *  hour before the upgrade isn't taken for one gone since yesterday. */
type Place = { given: string; gen: number; seen: string };
function places(): Record<string, Place> {
  const raw = readJson<Record<string, string | Partial<Place>>>("visitors.json", {}), out: Record<string, Place> = {};
  let migrated = false;
  const now = new Date().toISOString();
  for (const [v, p] of Object.entries(raw)) {
    if (typeof p === "string") { out[v] = { given: p, gen: 0, seen: now }; migrated = true; }
    else if (p && typeof p.given === "string") out[v] = { given: p.given, gen: Number.isInteger(p.gen) ? p.gen! : 0, seen: typeof p.seen === "string" ? p.seen : now };
  }
  if (migrated) writeJson("visitors.json", out);
  return out;
}
const RECLAIM_MIN = Math.max(Number(process.env.COMMONS_DOOR_RECLAIM_MIN ?? 120) || 120, IDLE_MIN + 5);

if (CMD === "places") {
  const all = places(), now = Date.now();
  for (const v of visitors) {
    const p = all[v];
    console.log(p ? `${v}  generation ${p.gen}  given ${p.given}  last seen ${p.seen} (${Math.round((now - Date.parse(p.seen)) / 60_000)} min ago)` : `${v}  free`);
  }
  console.log(`A place whose guest hasn't been at the door for ${RECLAIM_MIN} min is given again when every place is taken.`);
  process.exit(0);
}

if (CMD === "key") {
  const name = process.argv[3];
  if (!name || !residents.includes(name)) { console.error(`door: ${name ?? "(nobody)"} isn't a resident of this house (${residents.join(", ")})`); process.exit(2); }
  const keys = readJson<Record<string, { name: string; used: string | null }>>("keys.json", {});
  const nonce = randomBytes(18).toString("base64url");
  keys[nonce] = { name, used: null }; writeJson("keys.json", keys);
  console.log(`http://127.0.0.1:${PORT}/in/${nonce}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------------------------------------------
const WEB = resolve(arg("--web") ?? join(ROOT, "home", "web"));
const ENGINE = process.env.COMMONS_WORLD_URL, TALK = process.env.COMMONS_CHAT_URL;
if (!ENGINE || !TALK) { console.error("door: name the world (COMMONS_WORLD_URL) and the talk (COMMONS_CHAT_URL)"); process.exit(2); }
// Browsers share cookies across ports. Use a distinct name so the example house
// keeps its own sign-in, and a path to keep those cookies off other local pages.
const COOKIE = "commons_door_" + PORT;
const prefix = "/w/" + sign("porch:" + PORT).slice(0, 24);

/** Who is at the door: the cookie's name (and for a visitor, its place's generation), if the door signed it and the name is still in
 *  the cast and not ended. */
function whoIs(req: Request): { name: string; gen: number } | null {
  const c = (req.headers.get("cookie") ?? "").split(/;\s*/).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!c) return null;
  const parts = c.split(".");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const name = parts[0]!, mac = parts[parts.length - 1]!, gen = parts.length === 3 ? Number(parts[1]) : 0;
  if (!name || !mac || !tokens[name] || !Number.isInteger(gen) || gen < 0) return null;
  const want = Buffer.from(sign(parts.length === 3 ? `${name}.${gen}` : name)), got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (isVisitor(name)) { // the place must still be this browser's: given again since, its cookie opens nothing
    const p = places()[name];
    if (!p || p.gen !== gen) return null;
    touch(name);
  }
  const ended = readJson<Record<string, string>>("ended.json", {});
  return ended[name] ? null : { name, gen };
}
/** A resident's cookie is their name, signed; a visitor's is their place and its generation, signed together. */
const cookieFor = (name: string, gen?: number) =>
  `${COOKIE}=${gen === undefined ? `${name}.${sign(name)}` : `${name}.${gen}.${sign(`${name}.${gen}`)}`}; Path=${prefix}/; HttpOnly; SameSite=Strict; Max-Age=31536000`;

/** A visitor's last time at the door, written at most once a minute. */
const touched = new Map<string, number>();
function touch(name: string) {
  const now = Date.now();
  if (now - (touched.get(name) ?? 0) < 60_000) return;
  touched.set(name, now);
  const all = places();
  if (all[name]) { all[name]!.seen = new Date(now).toISOString(); writeJson("visitors.json", all); }
}

/** Only a browser opening a page is someone at the door: its navigation says so (Sec-Fetch-Dest: document; a browser too old to send
 *  that still asks for HTML). A check with curl, or any file fetched on its own, gets the file and no place. Every load with nothing
 *  took a place for good (including from the house's own checks), so a guest couldn't come in. */
function opensAPage(req: Request): boolean {
  if (req.method !== "GET") return false;
  const dest = req.headers.get("sec-fetch-dest");
  return dest !== null ? dest === "document" : (req.headers.get("accept") ?? "").includes("text/html");
}

/** The place taken back soonest: every place given, and this one's guest gone longest, past RECLAIM_MIN. Null while any guest is near. */
function reclaimable(all: Record<string, Place>, now: number): string | null {
  if (visitors.some((v) => !all[v])) return null;
  // A place with a request still being answered isn't idle, however long ago its guest last came (a look still writing).
  const idle = visitors.filter((v) => now - Date.parse(all[v]!.seen) > RECLAIM_MIN * 60_000 && !(busy.get(v) ?? 0));
  return idle.sort((a, b) => Date.parse(all[a]!.seen) - Date.parse(all[b]!.seen))[0] ?? null;
}
/** A visitor of its own for a browser that came with nothing: the first one never given, or else the one taken back (reclaimable).
 *  Given again, a place is a new someone: its generation goes up, and the door forgets what it heard and kept for the old guest.
 *  None left is said, never shared. */
function newVisitor(): { name: string; gen: number } | null {
  const all = places(), now = Date.now();
  let name = visitors.find((v) => !all[v]) ?? null, gen = 0;
  if (!name) {
    name = reclaimable(all, now);
    if (!name) return null;
    gen = all[name]!.gen + 1;
    console.log(`door: ${name}'s place taken back (its guest last here ${all[name]!.seen}) and given again, generation ${gen}`);
    revoke(name); // before the new guest's first request: nothing the old one opened is still running as this place
    for (const [k, c] of heardFor) if (k === name || k.startsWith(`${name}.`)) { try { c.close(); } catch {} heardFor.delete(k); }
    talkFor.delete(name); touched.delete(name);
    try { rmSync(heardFile(name, all[name]!.gen), { force: true }); } catch {}
  }
  const iso = new Date(now).toISOString();
  all[name] = { given: iso, gen, seen: iso }; writeJson("visitors.json", all);
  return { name, gen };
}

/** Nothing said to a place before its guest was given it: a whisper thread starts when they did. The page's history drops older lines,
 *  and the live stream may not be asked to start from one (a message id is a ULID, so its first ten letters are when it was said). */
const ULID = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ulidMs = (id: string) => /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id) ? [...id.slice(0, 10).toUpperCase()].reduce((n, ch) => n * 32 + ULID.indexOf(ch), 0) : NaN;
const givenAt = (name: string) => (isVisitor(name) ? Date.parse(places()[name]?.given ?? "") : NaN);
async function fromGiven(name: string, r: Response): Promise<Response> {
  const since = givenAt(name);
  if (!Number.isFinite(since) || !(r.headers.get("content-type") ?? "").includes("json")) return r;
  const text = await r.text();
  let body: any;
  try { body = JSON.parse(text); } catch { return new Response(text, { status: r.status, headers: r.headers }); }
  const before = (m: any) => { const t = typeof m?.ts === "string" ? Date.parse(m.ts) : NaN; return Number.isFinite(t) && t < since; };
  if (body?.whisper && Array.isArray(body.whisper.messages)) body.whisper.messages = body.whisper.messages.filter((m: any) => !before(m));
  if (Array.isArray(body?.whisper_newest)) body.whisper_newest = body.whisper_newest.map((w: any) => (w?.newest && before(w.newest) ? { ...w, newest: null } : w));
  return Response.json(body, { status: r.status, headers: { "cache-control": "no-store" } });
}
/** Everything a visitor's browser has open through the door, by place: the world's and the talk's event streams, and any request
 *  still on its way. Giving the place again aborts them all, so a stream the old guest opened before can't carry on hearing as the
 *  place (a refused new request doesn't settle a connection opened earlier). */
const open = new Map<string, Set<AbortController>>();
/** How many of a place's ordinary requests are still being answered: while any is, the place isn't given again. */
const busy = new Map<string, number>();
/** What the agent's door heard for a place's guest, kept per generation, so nothing an old guest's look writes late reaches the new one. */
const heardFile = (name: string, gen: number) => join(STATE, gen === 0 ? `heard-${name}.json` : `heard-${name}.g${gen}.json`);
function revoke(name: string) {
  for (const c of open.get(name) ?? []) { try { c.abort(); } catch {} }
  open.delete(name);
}
/** This request, held under its place: aborted if the browser goes, or if the place is given again while it runs. */
function heldUnder(name: string, req: Request, finite: boolean): { req: Request; done: () => void } {
  const ctl = new AbortController(), set = open.get(name) ?? new Set<AbortController>();
  open.set(name, set); set.add(ctl);
  if (finite) busy.set(name, (busy.get(name) ?? 0) + 1);
  let left = false;
  const done = () => { set.delete(ctl); if (finite && !left) { left = true; const n = (busy.get(name) ?? 1) - 1; if (n > 0) busy.set(name, n); else busy.delete(name); } };
  // A disconnected browser can leave a finite handler finishing its work. Its finally releases the place.
  if (!finite) ctl.signal.addEventListener("abort", done, { once: true });
  if (req.signal.aborted) ctl.abort(); else req.signal.addEventListener("abort", () => ctl.abort(), { once: true });
  return { req: new Request(req, { signal: ctl.signal }), done };
}
const STREAMS = new Set(["/api/events", "/api/chat/events"]);

function liveFromGiven(name: string, req: Request): Request {
  const since = givenAt(name);
  if (!Number.isFinite(since)) return req;
  const url = new URL(req.url), asked = req.headers.get("last-event-id") ?? url.searchParams.get("since");
  if (!asked || !(ulidMs(asked) < since)) return req;
  url.searchParams.delete("since");
  const headers = new Headers(req.headers); headers.delete("last-event-id");
  return new Request(url, { method: req.method, headers, signal: req.signal });
}

/** To the world, as this someone: their token goes on, nothing else changes (the window's launcher, for many). */
async function world(name: string, path: string, req: Request): Promise<Response> {
  try {
    const r = await fetch(windowUpstream(ENGINE, path, req.url), {
      method: req.method, signal: req.signal, body: req.method === "POST" ? await req.arrayBuffer() : undefined,
      headers: { authorization: `Bearer ${tokens[name]}`, "x-commons-client": "window" }, ...(path === "/api/events" ? { timeout: false } : {}),
    });
    return new Response(r.body, { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
  } catch (e) { return Response.json({ ok: false, unknown: true, why: `the world isn't answering: ${(e as Error).message}` }, { status: 503 }); }
}
/** The talk, as this someone: v3's own chat routes with their token. Whispers go to anyone in the house's cast. */
const rooms = { ...loadRooms(ROOT), siblings: [...new Set(principals.map((p) => p.name))] };
const heardFor = new Map<string, AgentDoorClient>();
const cards = cardsRoute();
const talkFor = new Map<string, { chat: (r: Request) => Promise<Response>; live: (r: Request) => Promise<Response>; react: (r: Request) => Promise<Response> }>();
function talk(name: string) {
  let t = talkFor.get(name);
  if (!t) {
    const o: ChatOpts = { commons: TALK, token: tokens[name]!, me: name, rooms, owner: () => true,   // the signed cookie is who; the door has already asked
      async where() { const r = await world(name, "/api/me", new Request("http://door/api/me")); const me: any = await r.json().catch(() => null);
        if (!r.ok || !me?.ok) throw new Error(me?.why ?? `the world answered ${r.status}`); return talkRoomOf(me.where); } };
    t = { chat: chatRoute(o), live: chatEventsRoute(o), react: reactRoute(o) };
    talkFor.set(name, t);
  }
  return t;
}

function file(req: Request, path: string): Response {
  const p = normalize(join(WEB, decodeURIComponent(path)));
  if (!p.startsWith(WEB + sep)) return new Response("Not here.", { status: 404 });
  return serveStaticFile(req, p, { followSymlinks: true }) ?? new Response("Not here.", { status: 404 });
}
const page = (title: string, words: string, status = 200) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="background:#13100d;color:#efe5d3;font:17px/1.55 Georgia,serif;display:grid;place-items:center;min-height:90vh;margin:0"><main style="max-width:30rem;padding:24px">${words}</main>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });

async function handle(req: Request, path: string): Promise<Response> {
  if (path === "/" || path === "/index.html") return Response.redirect(prefix + "/visit/index.html", 302);
  if (path.startsWith("/in/")) {
    const keys = readJson<Record<string, { name: string; used: string | null }>>("keys.json", {});
    const nonce = path.slice(4), k = Object.hasOwn(keys, nonce) ? keys[nonce] : undefined;
    if (!k || k.used) return page("That link is used", `<p>That sign-in link has been used, or was never this house's. A link opens once.</p><p><a style="color:#f0b357" href="/visit/index.html">Come in as a visitor</a></p>`, 403);
    k.used = new Date().toISOString(); writeJson("keys.json", keys);
    return new Response(null, { status: 302, headers: {
      location: prefix + "/visit/index.html", "set-cookie": cookieFor(k.name),
      "cache-control": "no-store", "referrer-policy": "no-referrer",
    } });
  }
  // The house's own files the page draws from (base/things.json, base/parts): read-only, the base's alone, never a household's.
  if (path.startsWith("/base/") && (req.method === "GET" || req.method === "HEAD")) {
    const p = normalize(join(ROOT, "base", decodeURIComponent(path.slice(6))));
    if (!p.startsWith(join(ROOT, "base") + sep) || !/\.(json|glb)$/.test(p)) return new Response("Not here.", { status: 404 });
    return serveStaticFile(req, p, { followSymlinks: true }) ?? new Response("Not here.", { status: 404 });
  }
  // Everything placed in this house, as the house reads it (interaction/things.ts: the base's things, then a household's own laid
  // over them): the one list the agent is told is near is the one the page draws and looks closer at. A record
  // the house couldn't read is said in the door's own log, never to a browser (it names files on this machine).
  if (path === "/api/placed" && (req.method === "GET" || req.method === "HEAD")) {
    const all = allThings();
    for (const p of all.problems) if (!saidProblems.has(p)) { saidProblems.add(p); console.error(`door: ${p}`); }
    return Response.json({ ok: true, things: all.things }, { headers: { "cache-control": "no-cache" } });
  }
  // Cards drawn in the talk: only from a house's own cards folder (COMMONS_CARDS_DIR), never the default store. With none, the
  // page's listener is given a quiet stream that stays open, so it doesn't knock again and again.
  if (path.startsWith("/cards/")) {
    if (process.env.COMMONS_CARDS_DIR) return cards(req, path);
    if (path === "/cards/events") return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(": no cards in this house\n\n")); } }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    return new Response("No cards here.", { status: 404 });
  }
  const known = whoIs(req);
  let name = known?.name ?? null, gen = known?.gen ?? 0, set: string | null = null;
  if (!name && !path.startsWith("/api/") && opensAPage(req)) { // a browser opening a page with nothing: a visitor of its own, kept by it
    const got = newVisitor();
    if (got) { name = got.name; gen = got.gen; set = cookieFor(got.name, got.gen); }
  }
  if (!path.startsWith("/api/")) { const r = file(req, path); if (set) r.headers.append("set-cookie", set); return r; }
  if (!name) {
    const all = places(), full = visitors.every((v) => all[v]) && !reclaimable(all, Date.now());
    return Response.json({ ok: false, why: full ? "every visitor's place in this house is taken just now. Come back a little later, or ask someone who lives here for a sign-in link." : "nobody is at the door from this browser yet: load the page first" }, { status: 401 });
  }
  if (isVisitor(name)) { // held under the place, so giving it again ends whatever this browser still has open
    const finite = !STREAMS.has(path), held = heldUnder(name, req, finite);
    try { return await asSomeone(name, gen, held.req, path); }
    finally { if (finite) held.done(); }
  }
  return asSomeone(name, gen, req, path);
}

/** A request from someone the door knows: to the world, the talk, or the agent's door, as them. */
async function asSomeone(name: string, gen: number, req: Request, path: string): Promise<Response> {
  if (path === "/api/me") {
    const r = await world(name, path, req), me: any = await r.json().catch(() => null), p = principals.find((x) => x.name === name);
    return Response.json({ ...(me ?? { ok: false }), display_name: isVisitor(name) ? "a visitor" : p?.display_name ?? name, role: isVisitor(name) ? "visitor" : "resident" }, { status: r.status });
  }
  // As an agent hears it (the door's own renderer, not the look's raw text): this person's own body, looked at
  // through the agent door, with this person's own history ("As you left it." included). Nobody else's events or cursor come into it.
  if (path === "/api/heard") {
    const key = isVisitor(name) ? `${name}.${gen}` : name;
    let c = heardFor.get(key);
    if (!c) { c = new AgentDoorClient({ worldUrl: ENGINE, chatUrl: TALK, token: tokens[name]!, walksDir: baseHouse().walks, stateFile: isVisitor(name) ? heardFile(name, gen) : join(STATE, `heard-${name}.json`), role: isVisitor(name) ? "visitor" : "resident", channelPush: false }); heardFor.set(key, c); }
    try { const r = await c.look({ full: new URL(req.url).searchParams.has("full") }); return Response.json({ ok: r.ok, text: r.text }); }
    catch (e) { return Response.json({ ok: false, unknown: true, why: `the agent's door couldn't say: ${(e as Error).message}` }, { status: 503 }); }
  }
  if (path === "/api/chat") return fromGiven(name, await talk(name).chat(req));
  if (path === "/api/chat/react") return talk(name).react(req);
  if (path === "/api/chat/events") return talk(name).live(liveFromGiven(name, req));
  if (path === "/api/overview" || path === "/api/fridge" || path === "/api/asks") return Response.json({ ok: false, why: "that is the owner's, not the door's" }, { status: 403 });
  return world(name, path, req);
}

/** The window's two gates, kept: only this host and port (DNS rebinding), and a write only from this door's own pages. */
function refused(req: Request, path: string, port: number): Response | null {
  const host = req.headers.get("host")?.toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return Response.json({ ok: false, why: "this door answers only its own localhost address and port" }, { status: 403 });
  if (req.method === "GET" || req.method === "HEAD" || !path.startsWith("/api/")) return null;
  const origin = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== new URL(req.url).origin) || (site !== null && site !== "same-origin" && site !== "none"))
    return Response.json({ ok: false, why: `a write from another site (${origin ?? site}) isn't taken here` }, { status: 403 });
  return null;
}

const server = Bun.serve({
  hostname: "127.0.0.1", port: PORT, idleTimeout: 0,
  fetch(req, s) {
    const url = new URL(req.url), raw = url.pathname;
    const scoped = raw.startsWith(prefix + "/");
    const path = scoped ? raw.slice(prefix.length) : raw;
    const refusal = refused(req, path, s.port!);
    if (refusal) return refusal;
    if (!scoped && /^\/(visit|built|thin|lake)\/index\.html$/.test(path)) return Response.redirect(prefix + path + url.search, 302);
    return handle(req, path);
  },
});
console.log(`The door: http://127.0.0.1:${server.port}/  (${residents.length} residents, ${visitors.length} visitors' places; the world ${ENGINE}, the talk ${TALK})`);
if (process.env.COMMONS_DEN_TOKEN_FILE) startDenVoice({ world: ENGINE, talk: TALK, token: readFileSync(process.env.COMMONS_DEN_TOKEN_FILE, "utf8").trim() });
