#!/usr/bin/env bun
/**
 * The Verdemere, by words: one boat in the world's keeping, sailed by seats (and later the headset) through one door.
 * See research/agent-layer/BOAT.md. No daemon, no Godot, no network: four files and a chart.
 *   world/verdemere.json        the boat's state, with a version; written whole, swapped in, under a lock
 *   world/verdemere.log.jsonl   the log (HANDOFF-TEST.md): append-only, request then outcome, never edited
 *   world/wind.json             the wind as last read (`bun tools/wind.ts > world/wind.json`); absent or
 *                               over two hours old = unread, and she's rowed. The boat never fetches it itself.
 *   world/fog.json              the airport's visibility as last read (`bun tools/island.ts --write`); aged
 *                               by island's fogOf: absent, broken or over two hours old = unread, and an open leg says
 *                               only the chart. Read at cast-off for the leg's fog_words. The boat never fetches it.
 *   godot/data/sea/chart.json   the chart: places and the named edges between them
 *
 *   bun tools/boat.ts                                  where it is, what it's doing, the verbs open now, its version
 *   bun tools/boat.ts log [n]                          the last n log entries, in words
 *   bun tools/boat.ts <verb> [what] --seen <v> --by <name>    a move; refused unless <v> is the version now
 *   bun tools/boat.ts drop-stone                       out on the open sea, the crossing's one stone, where you were surest of the way (no --seen;
 *                                                      nobody is told who; seen only in still water: engine/src/world/kinds/sea-stones.ts)
 *   bun tools/boat.ts trail-hand | watch-wake | over-the-side | look-back   aboard under way, the water on the way (no --seen; they change
 *                                                      nothing: engine/src/world/kinds/sea-way.ts)
 * Verbs: course-for <end> (the voyage's destination: the berth or a landing) · raise, lower (the footbridge) · untie, tie ·
 *        course <edge> [--oars] · sail (the harbour circuit) · return · trim (sail on the wind as it is now) · land · ashore, aboard (where <name> is) ·
 *        pull, ship (the oars: on a chart `oars` leg she moves one stroke, 100 m, only when every seat aboard has pulled;
 *        `ship` lays your oar in, so the stroke stops waiting on you, and pulling again takes it back; `relieve <seat>`, by
 *        any seat once that oar has held the stroke up 15 min, ships it for them and seats the reliever, so a seat cut off at
 *        sea strands nobody; the
 *        unanimous crossing). Pulls and ships commute: one may carry a stale --seen if every move
 *        since was a pull or a ship.
 *        Any move may carry --why "<purpose>", kept in the log. A refusal prints its reason and exits 2; broken exits 1.
 * Handoff test run 1 (RUN1.md) shaped: the voyage's destination, the helm, --seen v4, the chart's version, and
 * marks (neither berth nor landing: passed, never come alongside) vs ends.
 * BOAT_WORLD / BOAT_NOW (ms) override her world's folder and the clock, for tests; her chart is the base house's (COMMONS_BASE_HOUSE).
 */
import { baseHouse } from "../interaction/base-house.ts";
import { worldUrl } from "../interaction/world-open.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { EngineWhereabouts } from "../interaction/whereabouts-engine.ts";
import { worldLine } from "../engine/src/world-bell.ts";
import { tokenFor } from "../interaction/world-open.ts";
import { agedWind, boatLaws, clock, Refused, type Chart, type State, type Wind } from "../interaction/boat-laws.ts";
import { type Wind as Reading } from "./wind.ts";
import { fogOf, type Fog } from "./island.ts";

const ROOT = join(import.meta.dir, "..");
const WORLD = process.env.BOAT_WORLD ?? join(ROOT, "world");
const CHART = baseHouse().seaChart;
const STATE = join(WORLD, "verdemere.json");
const LOG = join(WORLD, "verdemere.log.jsonl");
const WIND = join(WORLD, "wind.json");
const FOG = join(WORLD, "fog.json"); // island.ts --write drops the airport's visibility here; aged by island's own rule
const LOCK = join(WORLD, "verdemere.lock");
const now = () => Number(process.env.BOAT_NOW ?? Date.now());

let unlock: (() => void) | null = null; // process.exit skips `finally`, so every exit lets the lock go itself
function broken(why: string): never { console.error(`Boat file broken: ${why}`); unlock?.(); process.exit(1); }
function read<T>(path: string): T {
  try { return JSON.parse(readFileSync(path, "utf8")) as T; }
  catch (e: any) { broken(`${path}: ${e?.code ?? e?.message ?? e}`); }
}

const chart = read<Chart>(CHART);
if (!chart.places?.[chart.home]) broken(`chart home "${chart.home}" is not a place`);
for (const [id, e] of Object.entries(chart.edges ?? {}))
  if (!chart.places[e.from] || !chart.places[e.to] || !(e.metres > 0)) broken(`chart edge "${id}" needs a from, a to and metres > 0`);

const load = (): State => (existsSync(STATE) ? read<State>(STATE) : laws.fresh());

function wind(): Wind {
  if (!existsSync(WIND)) return null;
  return agedWind(read<Reading>(WIND), now());
}
/** The fog as island.ts reads it, from the last reading it dropped; missing, broken or old is unread, never clear. */
function fogNow(): Fog {
  let f: any = null;
  try { f = existsSync(FOG) ? JSON.parse(readFileSync(FOG, "utf8")) : null; } catch { f = null; }
  return fogOf(f ? { properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } } : null, now());
}
const laws = boatLaws({ chart, now, wind, fog: fogNow });
const { settle, describe, open } = laws;
const entry = (s: State, act: string, outcome: object, by: string, version: number) => laws.entry(s, act, outcome, by, version, WHY);

function lock(): () => void {
  mkdirSync(WORLD, { recursive: true });
  for (let i = 0; i < 50; i++) {
    try { mkdirSync(LOCK); return () => rmSync(LOCK, { recursive: true, force: true }); }
    catch {
      try { if (Date.now() - statSync(LOCK).mtimeMs > 10_000) rmSync(LOCK, { recursive: true, force: true }); } catch {}
      Bun.sleepSync(40);
    }
  }
  broken("the boat's lock is held and not letting go; try again");
}
function save(s: State) {
  const tmp = `${STATE}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(s, null, 1));
  renameSync(tmp, STATE);
}

function refuse(why: string, s: State, act: string, by: string, seen: number | null): never {
  console.log(`Refused: ${why}\n(the Verdemere, v${s.version})`);
  if (by) appendFileSync(LOG, JSON.stringify(entry(s, act, { outcome: "refused", reason: why, seen }, by, s.version)) + "\n");
  unlock?.();
  process.exit(2);
}

/** What changed since version `v`, from the log's done lines. */
/** True when every move since v was a pull or a ship: those commute, so a stroke doesn't race its own crew. */
function onlyStrokesSince(v: number): boolean {
  if (!existsSync(LOG)) return false;
  return readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    .filter((e) => e.outcome?.outcome === "done" && e.outcome.version > v).every((e) => e.act === "pull" || e.act === "ship");
}
function since(v: number): string {
  if (!existsSync(LOG)) return "";
  const done = readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    .filter((e) => e.outcome?.outcome === "done" && e.outcome.version > v);
  return done.map((e) => `${e.by} ${e.act} at ${clock(Date.parse(e.t))}`).join(", then ");
}

/** With a world in the engine, she's there and nowhere else: this is only her words on a seat's command line, through the world's door. You
 *  see her from beside her or aboard, as you see anything (a look from anywhere was a blink). The token names you, not --by. */
function throughEngine(url: string, verb: string | undefined, what: string, by: string, seenRaw: string | null, rowIt: boolean, why: string | null): never {
  const name = by || userInfo().username;
  let w: EngineWhereabouts;
  try { w = new EngineWhereabouts(url, tokenFor(name)); } catch (e) { console.error((e as Error).message); process.exit(1); }
  const me = w.ask("whoami");
  if (me.lost) { console.error(`the world isn't answering: ${me.why}`); process.exit(1); }
  if (me.name !== name) { console.log(`Refused: here you're ${me.name}, not ${name}.`); process.exit(2); }
  const said = (r: any) => {
    if (r.lost || r.unknown) { console.error(r.why); process.exit(1); }
    if (!r.ok) { console.log(`Refused: ${r.why}${r.version !== undefined ? `\n(the Verdemere, v${r.version})` : ""}`); process.exit(2); }
  };
  if (!verb || verb === "state") {
    const r = w.ask("boat.look");
    said(r);
    // Afloat this is your look at the world, not just at her: what's been told you, and what the world says from where she is. Her own line is r.words already.
    // A world that gives no view is said as that, never as a quiet sea.
    const l = w.ask("look");
    const view = l?.ok ? l.view : null;
    const news: any[] = view?.news ?? [];
    // A stroke's wait told earlier is old news once your oar is in: it said "The stroke waits on your oar." after Ash had pulled (12-01).
    const waitingOnMe = new RegExp(`Waiting on: [^.]*\\b${name}\\b`).test(r.words);
    const told: string[] = news.filter((f) => !(f.world?.kind === "stroke" && f.world?.by === name) && !(f.world?.kind === "oar" && !waitingOnMe)).map((f) => worldLine(f)); // you know your own stroke: its answer told you
    const here: string[] = view ? (view.here ?? []).filter((h: any) => h.kind !== "vehicle").map((h: any) => h.words) : [];
    if (told.length) console.log(`Since you last looked: ${told.join(" ")}`);
    if (view?.gap) console.log("(Some of what the world told you may be missing: this is how it stands now.)"); // the walk's own line (arrival.ts): never a quiet sea
    console.log(r.words);
    if (here.length) console.log(here.join("\n"));
    if (!view) console.log("(The world didn't say what's around her just now, so that's unknown, not nothing.)");
    console.log(`Open: ${r.open.join(" · ") || "nothing"}.\n(the Verdemere, v${r.version})`);
    if (view && (news.length || view.gap) && typeof view.id === "string") w.ask("ack", { view: view.id, rev: view.rev });
    process.exit(0);
  }
  if (verb === "log") {
    const r = w.ask("boat.log", { n: Number(what || 10) });
    said(r);
    for (const e of r.log) console.log(`${clock(e.ms)} ${e.who ?? "someone"}: ${e.act}${e.at ? ` · at ${e.at}` : ""}${e.words ? ` · ${e.words}` : ""}${e.signed ? " (signed)" : ""}`);
    if (!r.log.length) console.log("The log has nothing in it.");
    process.exit(0);
  }
  const verbs: Record<string, [string, Record<string, unknown>]> = {
    aboard: ["aboard", {}], ashore: ["ashore", {}], pull: ["pull", {}], ship: ["ship", {}], relieve: ["relieve", { seat: what }],
    "course-for": ["boat.course-for", { end: what }], course: ["boat.course", { edge: what, oars: rowIt }], "sign-log": ["boat.sign-log", { words: what }],
    raise: ["boat.raise", {}], lower: ["boat.lower", {}], untie: ["boat.untie", {}], tie: ["boat.tie", {}], sail: ["boat.sail", {}], return: ["boat.return", {}], trim: ["boat.trim", {}], land: ["boat.land", {}],
    "drop-stone": ["sea.drop-stone", {}], // the crossing's one stone, on the open sea (engine/src/world/kinds/sea-stones.ts)
    // The water on the way (engine/src/world/kinds/sea-way.ts): small things to do aboard under way, which change nothing.
    "trail-hand": ["sea.trail-hand", {}], "watch-wake": ["sea.watch-wake", {}], "over-the-side": ["sea.over-the-side", {}], "look-back": ["sea.look-back", {}],
  };
  const v = verbs[verb];
  if (!v) { console.log(`Refused: "${verb}" isn't something she does.`); process.exit(2); }
  const free = verb === "pull" || verb === "ship" || verb === "sign-log" || verb === "drop-stone" // a stone is one a crossing, refused twice
    || verb === "trail-hand" || verb === "watch-wake" || verb === "over-the-side" || verb === "look-back"; // looking changes nothing, so no version
  if (!free && !/^\d+$/.test(seenRaw ?? "")) { console.log("Refused: say which version you saw: every answer ends \"(the Verdemere, v4)\"; pass that number as --seen 4 (or --seen v4)"); process.exit(2); }
  const r = w.act(v[0], { ...v[1], ...(free ? {} : { saw: Number(seenRaw) }), ...(why ? { why } : {}) });
  said(r);
  console.log(`${r.said}${r.words ? `\n${r.words}` : ""}${r.open ? `\nOpen: ${r.open.join(" · ") || "nothing"}.` : ""}${r.version !== undefined ? `\n(the Verdemere, v${r.version})` : ""}`);
  process.exit(0);
}

// ---- the door ----
const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1] ?? ""; args.splice(i, 2); return v; };
const seenRaw = flag("--seen")?.replace(/^v/i, "") ?? null, by = flag("--by") ?? "";
const WHY = flag("--why") || null; // the move's purpose, in the mover's words (RUN1 finding 6)
const rowIt = args.includes("--oars"); if (rowIt) args.splice(args.indexOf("--oars"), 1); // the seat's choice to row a leg the wind won't serve
const [verb, ...rest] = args;
const what = rest.join(" ");
const engineAt = worldUrl(); // no engine answering is a refusal there: it doesn't row a boat nobody can see from this file
if (engineAt) throughEngine(engineAt, verb, what, by, seenRaw, rowIt, WHY);

if (!verb || verb === "state") {
  const s = settle(load());
  console.log(`${describe(s)}\nOpen: ${open(s, by || null).join(" · ") || "nothing"}.\n(the Verdemere, v${s.version})`);
  process.exit(0);
}
if (verb === "log") {
  const n = Number(what || 10);
  const lines = existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).slice(-n) : [];
  for (const l of lines) {
    const e = JSON.parse(l);
    const o = e.outcome;
    console.log(`${clock(Date.parse(e.t))} v${e.version} ${e.by}: ${e.act} → ${o.outcome}${o.reason ? ` (${o.reason})` : ""}${o.version !== undefined ? ` v${o.version}` : ""} · at ${e.where} · wind ${typeof e.wind === "string" ? e.wind : `${e.wind.speed_kn} kn from ${e.wind.from_deg}°, ${e.wind.age_min} min old`}`);
  }
  if (!lines.length) console.log("The log is empty: nobody has moved her yet.");
  process.exit(0);
}

const act = (what ? `${verb} ${what}` : verb) + (rowIt ? " --oars" : "");
const release = lock();
unlock = release;
try {
  const before = load();
  let s = settle(before);
  if (!by) refuse("say who you are (--by <name>)", s, act, "", null);
  if (seenRaw === null || seenRaw === "" || !Number.isInteger(Number(seenRaw))) refuse("say which version you saw: every answer ends \"(the Verdemere, v4)\"; pass that number as --seen 4 (or --seen v4)", s, act, by, null);
  const seen = Number(seenRaw);
  if (seen !== s.version && !((verb === "pull" || verb === "ship") && seen < s.version && onlyStrokesSince(seen))) {
    const what_changed = since(seen);
    refuse(`you saw v${seen}; it's v${s.version} now${what_changed ? `: ${what_changed}` : ""}. Read it again before you move her.`, s, act, by, seen);
  }
  const request = entry(s, act, { outcome: "pending", seen }, by, s.version);
  appendFileSync(LOG, JSON.stringify(request) + "\n");
  let moved: { s: State; said: string };
  try { moved = laws.move(before, s, verb, what, { by, rowIt, act }); }
  catch (e) { if (e instanceof Refused) refuse(e.message, s, act, by, seen); throw e; }
  s = moved.s;
  save(s);
  appendFileSync(LOG, JSON.stringify(entry(s, act, { outcome: "done", version: s.version, answers: request.t }, by, seen)) + "\n");
  console.log(`${moved.said}\n${describe(s)}\nOpen: ${open(s, by).join(" · ") || "nothing"}.\n(the Verdemere, v${s.version})`);
} finally {
  release();
}
