/**
 * The person's window, what it says: the routes their page talks to and the page
 * itself. It takes nothing on its own word: where they are, whether a step is a step and who may read the overview are all the world's to
 * say. Written against one small backend, so the same code answers from the engine (engine/src/world/window-route.ts) and, until the keeper
 * is taken out, from the keeper (tools/window.ts).
 *
 * The API the page talks to (JSON; a world that isn't answering is 503 with unknown: true on every route, never an empty house):
 *   GET  /api/me         { ok, name, verified, where: { at: { room, place }, rev } }
 *   GET  /api/look       { ok, where, text, ways: [{ label, to: { room, place } | null, worn }] }   text is say(arrive()), the same rule as ours
 *                        page: { name, passing, text, news, voices: [{ toward, at, many }], calls: [{ caller, ids }], here, context }
 *                        (interaction/window-arrival.ts): on a step, the name as a sign and only what's new; stopped, the whole place
 *   POST /api/step       { to: { room, place } } -> the same as look, or 409 { ok: false, why }. Only along a way the place they're at names.
 *   POST /api/knock      {} -> { ok, room }, or 409 { ok: false, why }. Never who's home.
 *   POST /api/call       { name } -> { ok, expires }, or 409. Bellowing from where they stand: it reaches them wherever they are.
 *   POST /api/answer     { name } -> the same as look: they're brought to whoever called. No name, the oldest call. 409 if nobody is.
 *   POST /api/come-in    {} -> the same as look. Asleep (they've been gone), they come in by the front of the house; awake, they stay where they are.
 *   GET  /api/overview   { ok, walkers: [{ name, at: { room, place }, asleep }] }   where, never what. The keeper answers it for them alone.
 *   GET  /api/house      { ok, layout, places, graph, names, household }   static named-way graph and house_layout.json, and every place's spot: { "room/place": { x, z, floor } | { none: why } }
 *                        names: { id: name } from the house's name book, what the page calls each place (never the plan's label: a
 *                        plan's label once named a person). The places the book keeps for the household are left out, as
 *                        the rail leaves them out for a visitor, since this route answers a visitor too.
 *   GET  /api/events     a stream: each bell as a data line, { kind, who }, and a `: keepalive` comment every 15 s between bells
 *   GET  /api/things     { ok, things: [{ id, kind, at: { room, place }, state, words, acts, seen: { rev, acts } }], seen }   the shared
 *                        things that reach where they stand, one route for all of them; each kind says what it shows and offers
 *   POST /api/things     { id, act, seen } -> { ok, words?, seen }, or 409 { ok: false, why, stale? }. seen is what the page last read,
 *                        sent back unchanged; an act is one the thing offers them there
 *   anything else        the page, from web/
 */
import { railFor } from "./rail.ts";
import { baseHouseOf } from "./base-house.ts";
import { serveStaticFile } from "./static-file.ts";
import { resolveCloser } from "./closer-name.ts";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { arrive, say, type Arrival } from "./arrival.ts";
import { wornWord } from "./marks.ts";
import { wayGraph } from "./window-map.ts";
import { forPage } from "./window-arrival.ts";
import { lookAtThing } from "./thing-look.ts";
import { seasonOf } from "./season.ts";
import { daylightOf, sunOverYard } from "./sun.ts";
import { houseFile, keptRooms } from "./keepers.ts";
import { PALETTE } from "./palette.ts";
import type { Where } from "./whereabouts.ts";

/** Why a read couldn't be answered: the world isn't answering, which is never the same as nothing being there. */
class Unknown extends Error {}

export type WindowBackend = {
  /** One question to the world, as whoever this window is. A lost answer is `lost`, so an act that lost its answer isn't read as refused. */
  ask(req: Record<string, unknown>): any;
  /** One answer for a look, with what's here to be seen (the engine's kinds), where the world has that. */
  view?(): Promise<{ look: any; found: any; here?: string[] }>;
  /** Hear what the world tells them, for as long as they listen. Returns the stop. */
  listen(heard: (event: Record<string, unknown>) => void): () => void;
};
/** How often the bell says it's alive between bells: the Commons' own cadence (daemon.ts, a keepalive every 15 s). A quiet house must not be
 *  a silent stream, or something on the way ends it: Bun's own fetch did, in their launcher (the human behind this repository: "TimeoutError"). */
export const BELL_KEEPALIVE_MS = 15_000;
export type WindowOpts = { walks: string; layout: string; web: string; live: string; now: () => number; backend: WindowBackend; keepaliveMs?: number };

/** What the house calls each place, from the name book of the house these walks are in, less the places it keeps for the household. */
function namesOf(walks: string): Record<string, string> {
  const file = baseHouseOf(walks).placeNames;
  if (!existsSync(file)) return {};
  const book = JSON.parse(readFileSync(file, "utf8")), own = new Set<string>(book.own ?? []);
  return Object.fromEntries(Object.entries(book.names ?? {}).filter(([id, n]) => !own.has(id) && typeof n === "string")) as Record<string, string>;
}

const NAMES = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)) : []);

/** One window: one body's page. What it last saw is its own, so another client of the same body can't use up their news. */
export function windowApi(o: WindowOpts) {
  const { backend } = o;
  /** What a page is told of the household it belongs to: its humans and siblings, who approves what, each one's colour (the
   *  household's own word, which the lake's deck sews, and the base's display for it), and who keeps which room. Only a verified
   *  member of the household is told; a visitor is told nothing of who lives here, since this route answers a visitor too.
   *  A house with no household, or a file that can't be read, tells nobody anything, and nobody is assumed. */
  function householdFor(me: { name: string; verified: boolean }): Record<string, unknown> | null {
    const f = houseFile({ walks: o.walks });
    if (!f) return null;
    let h: any;
    try { h = JSON.parse(readFileSync(f, "utf8"))?.household; } catch { return null; }
    if (!h || typeof h !== "object") return null;
    const humans = NAMES(h.humans), siblings = NAMES(h.siblings);
    if (!me.verified || ![...humans, ...siblings].includes(me.name)) return null;
    const approvers: Record<string, string[]> = {}, colours: Record<string, { word: string; hex: string | null }> = {};
    for (const [k, v] of Object.entries(h.approvers ?? {})) if (/^[a-z-]{1,40}$/.test(k)) approvers[k] = NAMES(v);
    for (const [k, v] of Object.entries(h.colours ?? {})) {
      if (/^[a-z0-9-]{1,40}$/.test(k) && typeof v === "string" && v.length <= 40) colours[k] = { word: v, hex: PALETTE[v.toLowerCase()] ?? null };
    }
    return { humans, siblings, approvers, colours, rooms: keptRooms({ walks: o.walks }) };
  }
  async function read(op: string, field: string): Promise<any> {
    const r = await backend.ask({ op });
    if (r.lost) throw new Unknown(r.why);
    if (!r.ok) throw new Error(r.why);
    // Aboard, the physical spot still places the body. Its talk travels with the boat.
    if (op === "where" && r.where && r.talk === "verdemere-deck") return { ...r.where, talk: r.talk };
    return r[field];
  }

  const walker = (name: string, verified: boolean) => ({
    name, verified,
    where: () => read("where", "where"),
    company: () => read("company", "company"),
    nearby: () => read("nearby", "nearby"),
    calls: () => read("calls", "calls"),
    look: () => read("look", "look"),
    ...(backend.view ? { view: () => backend.view!() } : {}),
  });

  const json = (body: object, status = 200) => Response.json(body, { status });
  const unknown = (why: string) => json({ ok: false, unknown: true, why }, 503);

  /** What their page last saw, so a step's news is only what's new to them (window-arrival.ts). One body, one window. */
  let seen: unknown = null;

  /** What's where they stand, by the same rule as ours. Ways as places, because the page walks by places. `page` is the same
   *  arrival for the page to show: a sign and news on a step, the whole place when they're stopped, voices as murmurs. */
  function reading(arrived: Arrival, where: Where | null) {
    const a = { ...arrived, buttons: [], acts: [] }; // the page has no press or do yet, so it doesn't offer them ("turn over the spare cup")
    const page = forPage(a, seen, { wornWord });
    if (page.ok) seen = page.context;
    return { ok: true, where, text: say(a, { wornWord }), ways: a.ways.map((w) => ({ label: w.label, to: w.at, worn: w.worn })), page };
  }
  async function looking(self: ReturnType<typeof walker>, since: Where | null): Promise<Response> {
    const a = await arrive({ walks: o.walks, walker: self, since, live: o.live, found: async () => { const r = await backend.ask({ op: "found" }); if (r.lost) throw new Unknown(r.why); return r; }, now: o.now });
    if (a.ok === false) return a.unknown ? unknown(a.why) : json({ ok: false, why: a.why }, 409);
    return json(reading(a, await self.where()));
  }

  async function who(): Promise<{ name: string; verified: boolean; avatar?: string }> {
    const r = await backend.ask({ op: "whoami" });
    if (r.lost || !r.ok) throw new Unknown(r.why);
    return { name: r.name, verified: r.verified, ...(typeof r.avatar === "string" && r.avatar ? { avatar: r.avatar } : {}) };
  }

  const PLACES = join(import.meta.dir, "places.ts");
  async function places(): Promise<Record<string, unknown>> {
    if (!existsSync(PLACES)) return {}; // until it lands; a bug in it, once it has, is never an empty house
    return (await import(PLACES)).placesOnPlan(o.walks);
  }

  async function api(path: string, req: Request): Promise<Response> {
    const me = await who();
    const self = walker(me.name, me.verified);
    const body = () => req.json().catch(() => ({})) as Promise<any>;
    if (path === "/api/me") return json({ ok: true, ...me, where: await self.where() });
    if (path === "/api/look") return looking(self, await self.where());
    // A look at one thing from where you stand (lookAtThing, the one the agent's door answers with too): its record whole,
    // where it is from you, how it is now, what it offers and keeps, and what isn't known with why.
    if (path === "/api/thing" && req.method === "GET") {
      const id = new URL(req.url).searchParams.get("id") ?? "";
      if (!id || id.length > 200) return json({ ok: false, why: "say which thing: ?id=" }, 400);
      const a = await arrive({ walks: o.walks, walker: self, since: await self.where(), live: o.live, found: async () => { const r = await backend.ask({ op: "found" }); if (r.lost) throw new Unknown(r.why); return r; }, now: o.now });
      if (a.ok === false) return a.unknown ? unknown(a.why) : json({ ok: false, why: a.why }, 409);
      // A deliberate look at this one thing: the name resolved to one live id by the house's one resolver (interaction/closer-name.ts,
      // which the agent's door calls too), and only that thing brings what it keeps for inspection. A name that fits none or several
      // asks for nothing closer.
      const plain = await backend.ask({ op: "things" });
      const target = plain?.ok && Array.isArray(plain.things) ? resolveCloser({ walks: o.walks, room: a.at.room, asked: id, live: plain.things }) : null;
      const t = target ? await backend.ask({ op: "things", closer: target }) : plain;
      const seen = t?.ok && t.seen ? { rev: t.seen.rev, acts: t.seen.acts } : null;
      const live = t?.ok && Array.isArray(t.things) ? t.things : [];
      // The name as asked first (a fixture's own words), then the one live thing it resolved to: "board" and "The household
      // noticeboard" are the noticeboard.
      const asked = lookAtThing({ walks: o.walks, arrival: a, id, live, now: o.now() });
      const got = !asked.ok && target ? lookAtThing({ walks: o.walks, arrival: a, id: target, live, now: o.now() }) : asked;
      return got.ok ? json({ ...got, ...(seen ? { seen } : {}) }) : json(got, 404);
    }
    if (path === "/api/sky") {
      const now = o.now(), sun = sunOverYard(now);
      return json({ ok: true, ...sun, daylight: daylightOf(sun.elevation_deg), season: seasonOf(now).step });
    }
    if (path === "/api/overview") {
      const r = await backend.ask({ op: "overview" });
      return r.lost ? unknown(r.why) : r.ok ? json(r) : json({ ok: false, why: r.why }, 403);
    }
    if (path === "/api/rail") {   // the places this caller could walk to (rail.ts): a visitor's are the open shared ones, nobody named
      if (req.method !== "GET") return json({ ok: false, why: "Read the rail with GET." }, 405);
      const where = await self.where(), company = await self.company();
      return json(railFor({ walks: o.walks, layout: o.layout, me: me.name, at: where?.at?.room ?? null, company: Array.isArray(company) ? company.map((c: any) => String(c.name ?? c)) : null }));
    }
    if (path === "/api/house") return json({ ok: true, layout: JSON.parse(readFileSync(o.layout, "utf8")), places: await places(), graph: wayGraph(o.walks), names: namesOf(o.walks), household: householdFor(me) });
    if (path === "/api/garden" || path.startsWith("/api/garden/")) {
      const validSeen = (s: any) => s && Number.isInteger(s.rev) && Number.isInteger(s.acts);
      const unavailable = (why: string, uncertain = false) => json({ ok: false, unavailable: true, unknown: uncertain, why }, 503);
      if (path === "/api/garden") {
        if (req.method !== "GET") return json({ok:false,why:"Read the garden with GET."},405);
        const r = await backend.ask({op:"garden.read"});
        if (!r?.ok || r.garden?.schema!==1 || !Array.isArray(r.garden.patches) || !validSeen(r.seen)) return unavailable(r?.why ?? "This world cannot show the garden yet.",!!r?.lost);
        return json(r);
      }
      const op = path.slice("/api/garden/".length);
      if (!["sow","water","mulch","gather","thin"].includes(op)) return json({ok:false,why:"There is no such garden action."},404);
      if (req.method!=="POST") return json({ok:false,why:"Tending requires POST."},405);
      const b = await body();
      if (!b || typeof b!=="object" || !validSeen(b.seen)) return json({ok:false,why:"Look at the garden before tending it."},400);
      // Only these fields go through. Identity and location come from the authenticated world body.
      const r = await backend.ask({op:`garden.${op}`,patch:b.patch,...(op==="sow"?{species:b.species}:{}),seen:{rev:b.seen.rev,acts:b.seen.acts}});
      if (r?.lost || r?.unknown) return unavailable(`Whether that tending happened is unknown. Look again before choosing another action. ${r.why??""}`,true);
      if (!r?.ok) return json({...r,ok:false,why:r?.why??"The garden refused that action."},r?.unavailable?503:409);
      if (r.garden?.schema!==1 || !validSeen(r.seen)) return unavailable("The tending reply was incomplete. Look again before choosing another action.",true);
      return json(r);
    }
    if (path === "/api/things") {
      // Every shared thing by one route (the human behind this repository: "it's not the last one"). What reaches them, what it
      // shows and what they may do with it are the world's to say, so nothing here names a kind. An act sends back the token the page read,
      // unchanged: a stale one is refused, never refreshed. A world that doesn't answer is unknown, never an empty room or a refusal.
      const validSeen = (s: any) => s && Number.isInteger(s.rev) && Number.isInteger(s.acts);
      if (req.method === "GET") {
        const r = await backend.ask({ op: "things" });
        if (!r?.ok || !Array.isArray(r.things) || !validSeen(r.seen)) return unknown(r?.why ?? "this world can't say what's here yet");
        const seen = { rev: r.seen.rev, acts: r.seen.acts };
        return json({ ok: true, things: r.things.map((t: Record<string, unknown>) => ({ ...t, seen })), seen });
      }
      if (req.method !== "POST") return json({ ok: false, why: "read things with GET, and act on one with POST" }, 405);
      const b = await body();
      const r = await backend.ask({ op: "things.act", id: b?.id, act: b?.act, input: b?.input, seen: b?.seen });
      if (r?.lost || r?.unknown) return unknown(`whether that happened can't be told from here: ${r?.why ?? "the world didn't say"}`);
      if (!r?.ok) return json({ ok: false, why: r?.why ?? "the world refused that", ...(r?.stale ? { stale: true } : {}) }, 409);
      return json({ ...r, ok: true });
    }
    if (path === "/api/lake") {
      // An order for the lake in its own words ("build dinghy as Wren", "launch Wren", "steer 90"), and what the lake said to it. The
      // world takes the order at once and the lake answers on its next step, so this waits a little and says so if it's still waiting.
      if (req.method !== "POST") return json({ ok: false, why: "give the lake an order with POST { words }" }, 405);
      const b = await body(), words = typeof b?.words === "string" ? b.words.trim().slice(0, 400) : "";
      if (!words) return json({ ok: false, why: "say the order in the lake's words: build dinghy as Wren, launch Wren, steer 90" }, 400);
      const r = await backend.ask({ op: "lake.order", words });
      if (r?.lost) return unknown(`whether the lake heard that can't be told from here: ${r.why}`);
      if (!r?.ok) return json({ ok: false, why: r?.why ?? "the lake couldn't take the order" }, 409);
      for (const until = Date.now() + 6_000; Date.now() < until; await new Promise((go) => setTimeout(go, 150))) {
        const a = await backend.ask({ op: "lake.answer", order_id: r.order_id });
        if (a?.ok && a.answered) return json({ ok: true, refused: a.refused === true, words: a.words });
        if (a && !a.ok && !a.lost) return json({ ok: false, why: a.why }, 409);
      }
      return json({ ok: true, waiting: true, words: "The lake has your order and hasn't answered yet." });
    }
    if (path === "/api/avatar") {
      if (req.method !== "POST") return json({ ok: false, why: "choose an avatar with POST { avatar }" }, 405);
      const b = await body();
      if (!b || typeof b !== "object" || !("avatar" in b)) return json({ ok: false, why: "say which avatar: { avatar: id | null }" }, 400);
      const r = await backend.ask({ op: "avatar", avatar: b.avatar });
      if (r?.lost) return unknown(`whether that avatar choice saved can't be told from here: ${r.why}`);
      return r?.ok ? json({ ok: true, avatar: r.avatar ?? null }) : json({ ok: false, why: r?.why ?? "the world refused that avatar choice" }, 400);
    }
    if (req.method !== "POST") return json({ ok: false, why: `there's no ${path} here` }, 404);
    const where = await self.where();
    if (path === "/api/step") {
      const { to } = await body();
      if (!to || typeof to.room !== "string" || typeof to.place !== "string") return json({ ok: false, why: "step where? { to: { room, place } }" }, 400);
      const r = await backend.ask({ op: "step", from: where, to });
      if (r.lost) return unknown(`whether that step happened can't be told from here: ${r.why}`);
      if (!r.ok) return json({ ok: false, why: r.why, at: r.at }, 409);
      return looking(self, where);
    }
    if (path === "/api/knock") {
      const r = await backend.ask({ op: "knock", from: where });
      if (r.lost) return unknown(`whether that knock landed can't be told from here: ${r.why}`);
      return r.ok ? json({ ok: true, room: r.room }) : json({ ok: false, why: r.why }, 409);
    }
    if (path === "/api/call") {
      const { name } = await body();
      if (typeof name !== "string") return json({ ok: false, why: "call who? { name }" }, 400);
      const r = await backend.ask({ op: "call", name });
      if (r.lost) return unknown(`whether that call landed can't be told from here: ${r.why}`);
      return r.ok ? json({ ok: true, expires: r.expires }) : json({ ok: false, why: r.why }, 409);
    }
    if (path === "/api/answer") {
      const { name } = await body();
      const calls: { id: string; caller: string }[] = await self.calls();
      if (!calls.length) return json({ ok: false, why: "nobody's calling you." }, 409);
      const call = typeof name === "string" ? calls.find((c) => c.caller === name) : calls[0];
      if (!call) return json({ ok: false, why: `${name} isn't calling you.` }, 409);
      const r = await backend.ask({ op: "answer", id: call.id });
      if (r.lost) return unknown(`whether that answer landed can't be told from here: ${r.why}`);
      if (r.ok) seen = null; // brought, not walked: what their page last saw was somewhere else, so whoever's here is news
      return r.ok ? looking(self, where) : json({ ok: false, why: r.why }, 409);
    }
    if (path === "/api/come-in") {
      const r = await backend.ask({ op: "come_in" });
      if (r.lost) return unknown(`whether you came in can't be told from here: ${r.why}`);
      if (r.ok) seen = null; // coming in starts fresh: whoever's at the front is news, as on a first look
      return r.ok ? looking(self, null) : json({ ok: false, why: r.why }, 409);
    }
    return json({ ok: false, why: `there's no ${path} here` }, 404);
  }


  /** The bell, for as long as the page holds this open, saying it's alive between bells (a comment, which EventSource ignores). */
  function bell(): Response {
    let stop: (() => void) | undefined, tick: ReturnType<typeof setInterval> | undefined;
    const quit = () => { clearInterval(tick); const s = stop; stop = undefined; s?.(); };
    const stream = new ReadableStream({
      start(out) {
        const encode = new TextEncoder();
        const send = (s: string) => { try { out.enqueue(encode.encode(s)); } catch { quit(); } }; // closed under us: stop listening too
        send(": the bell\n\n");
        stop = backend.listen((event) => { if (event.kind) send(`data: ${JSON.stringify(event)}\n\n`); });
        tick = setInterval(() => send(": keepalive\n\n"), o.keepaliveMs ?? BELL_KEEPALIVE_MS);
      },
      cancel() { quit(); },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  }

  function page(path: string, req: Request): Response {
    const file = normalize(join(o.web, path === "/" ? "index.html" : path));
    if (file !== o.web && !file.startsWith(o.web + sep)) return new Response("no", { status: 404 });
    const hit = serveStaticFile(req, file, { followSymlinks: true });
    if (hit) return hit;
    if (path === "/") return new Response("<!doctype html><title>The window</title><p>The window's open, and the page isn't here yet.</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("not here", { status: 404 });
  }

  /** Everything their browser can ask, by path. */
  return async function handle(path: string, req: Request): Promise<Response> {
    if (path === "/api/events") return bell();
    if (!path.startsWith("/api/")) return page(path, req);
    try { return await api(path, req); }
    catch (e) { return e instanceof Unknown ? unknown(e.message) : json({ ok: false, why: (e as Error).message }, 500); }
  };
}
