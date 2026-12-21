#!/usr/bin/env bun
/**
 * A board with its own air: the page in home/web as plain files on 127.0.0.1, for looking at Built or Thin with no window and no
 * engine behind it. People, talk and the shelf are fixture copies. Only the station can come from the household file.
 * The board and the engine both read wind with tools/wind.ts and fog with tools/island.ts. An old reading stays unknown.
 * The page gets the same /api/things shape.
 *
 *   bun home/tools/preview.ts [--port 18871] [--station ID] [--wind FROM_DEG,KN[,GUST_KN]] [--still] [--hearth] [--show calling|playing] [--house bowl|hall] [--voxel DIR]
 *
 *   --station  a weather.gov station in place of household.feeds.weather.station. With neither, the board stays offline.
 *   --wind     a wind of your choosing instead of the station's: where it blows from in degrees, its speed in knots, and its gusts
 *   --still    no air at all: the page is told nothing, as on a plain file server
 *   --voxel    a folder to show at /voxel/ when this checkout has none (that view lives only in the published copy)
 *
 * When configured, it asks for the latest report every ten minutes. The request needs only the public station id.
 * A page is never kept waiting on that address: it is told the last reading the board has, which ages by the readers' own rules.
 */
import { realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { windOf, windStation } from "../../tools/wind.ts";
import { fogOf } from "../../tools/island.ts";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const port = Number(opt("--port") ?? 18871);
const station = opt("--station")?.toUpperCase();
const still = args.includes("--still");
// --hearth: tell the page the living-room fire is lit, as sample data, so the chimney's smoke can be looked at.
const hearth: object[] = args.includes("--hearth") ? [{ id: "fire", kind: "fire", state: { chimney: "smoke" }, acts: [] }] : [];
// --show calling|playing: sample data for the theatre's signals (a hand wanted; a play on), so its lamp, braziers and smoke can be seen.
const show = opt("--show");
// --house bowl|hall: which house the sitting is in, when the season alone wouldn't say (one begun before winter, finishing).
const venue = opt("--house");
if (show === "calling" || show === "playing") hearth.push({ id: "theatre-desk", kind: "theatre",
  state: { callLamp: show === "calling", playing: show === "playing", ...(venue === "bowl" || venue === "hall" ? { house: venue } : {}) }, acts: [] });
const chosen = opt("--wind")?.split(",").map(Number);
const voxel = opt("--voxel") ? resolve(opt("--voxel")!) : null;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("--port wants a number from 1024 to 65535");
if (args.includes("--station") && (!station || !/^[A-Z0-9]{3,6}$/.test(station))) throw new Error("--station wants a station id of 3 to 6 letters or digits");
if (args.includes("--wind") && !(chosen && chosen.length >= 2 && chosen.length <= 3 && chosen.every(Number.isFinite))) throw new Error("--wind wants FROM_DEG,KN[,GUST_KN]");

const air = still || chosen ? { url: null, source: null }
  : station ? { url: `https://api.weather.gov/stations/${station}/observations/latest`, source: `${station} wind report` }
  : windStation();
const root = resolve(import.meta.dir, "../web");
const EVERY_MS = 10 * 60_000, RETRY_MS = 60_000;
let report: unknown = null;

/** Read the station's latest report on the board's own clock: every ten minutes, and a minute after a miss. A miss keeps the last
 *  one, which ages by the readers' own rules. No page waits on this: `things` answers from what is already in hand. */
async function readStation(url: string): Promise<void> {
  let ok = false;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "commons3d-wind", Accept: "application/geo+json" }, signal: AbortSignal.timeout(20_000) });
    if (r.ok) { report = await r.json(); ok = true; }
  } catch { /* unread stays unread */ }
  setTimeout(readStation, ok ? EVERY_MS : RETRY_MS, url);
}
if (air.url) void readStation(air.url);

/** What the engine tells a page of the air (engine/src/world/kinds/wind.ts and fog.ts `share`), from this board's own reading. */
async function things() {
  if (still) return { ok: true, things: hearth };
  const now = Date.now();
  if (chosen) {
    const [from, kn, gust] = chosen;
    return { ok: true, things: [...hearth, { id: "wind", kind: "wind", state: { wind: { from_deg: ((from % 360) + 360) % 360, speed_kn: Math.max(0, kn), gust_kn: gust ?? null, known: true, observed_at: new Date(now).toISOString() } }, acts: [] }] };
  }
  const obs = report, w = windOf(obs, now, air.source), f = fogOf(obs, now);
  return { ok: true, things: [...hearth,
    { id: "wind", kind: "wind", state: { wind: { from_deg: w.from_deg, speed_kn: w.speed_kn, gust_kn: w.gust_kn, known: w.known, observed_at: w.observed_at, ...(!air.url ? { why: w.words } : {}) } }, acts: [] },
    { id: "fog", kind: "fog", state: { fog: { visibility_m: f.known ? f.visibility_m : null, known: f.known, observed_at: f.observed_at } }, acts: [] },
  ] };
}

// The URL check is lexical. Check the resolved file too so links and directories cannot widen the preview's roots.
async function staticFile(root: string, path: string) {
  const candidate = resolve(root, "." + path);
  if (!candidate.startsWith(root + sep)) return null;
  try {
    const [base, file] = await Promise.all([realpath(root), realpath(candidate)]);
    if (!file.startsWith(base + sep) || !(await stat(file)).isFile()) return null;
    return Bun.file(file);
  } catch {
    return null;
  }
}

const server = Bun.serve({
  hostname: "127.0.0.1", port,
  async fetch(req) {
    const url = new URL(req.url), host = req.headers.get("host") ?? "";
    // Only this machine, by its own name: a page from somewhere else can't reach the board through a name that points here.
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return new Response("not this board", { status: 421 });
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("a board only shows", { status: 405 });
    if (url.pathname === "/api/things") return Response.json(await things(), { headers: { "cache-control": "no-store" } });
    if (url.pathname.startsWith("/api/")) return Response.json({ ok: false, why: "a board has no house behind it" }, { status: 404 });
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { return new Response("bad path", { status: 400 }); }
    if (path.endsWith("/")) path += "index.html";
    let f = await staticFile(root, path);
    if (!f && voxel && path.startsWith("/voxel/")) f = await staticFile(voxel, path.slice("/voxel".length));
    if (!f) return new Response("not here", { status: 404 });
    return new Response(f, { headers: { "cache-control": "no-store" } });
  },
});
console.log(`board: http://127.0.0.1:${server.port}/built/index.html  (${still ? "no air" : chosen ? `a chosen wind: ${chosen.join(", ")}` : air.source ?? "offline, no weather station"}${voxel ? `; /voxel/ from ${voxel}` : ""})`);
