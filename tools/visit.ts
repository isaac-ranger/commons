#!/usr/bin/env bun
/**
 * Walk a v3d room by words, offline. No engine, no Godot, no service: it reads two files per room.
 *   godot/data/walk/<room>.json           the owner's: places, what each can see, the named ways between them
 *   godot/data/walk/<room>.fixtures.json  the room's own words, exported from its .gd
 *
 *   bun tools/visit.ts                         which rooms can be walked
 *   bun tools/visit.ts scaffold                arrive: where you are, what's here, the ways on
 *   bun tools/visit.ts scaffold --at bay-0     stand somewhere else
 *   bun tools/visit.ts scaffold look teal-light      a closer look, if you can see it from where you stand
 *   bun tools/visit.ts scaffold --at doors go "down the walk"
 *   bun tools/visit.ts arcade --at worms press teal   press a button, where a place has buttons
 *   bun tools/visit.ts living --at circle do "turn over the spare cup"   an act a place offers
 *   bun tools/visit.ts --as <you> do lay       an act a shared thing where you stand offers you (the fire), done in the world, as from
 *     the person's page; "With the fire, you could: lay (do lay)." says it's there. Name which (do lay living-fire) when two offer the same act.
 *   bun tools/visit.ts --as <you> carry "down the walk" on on [--quiet] [--continue <token>]   the ways you chose, walked for you, every
 *     place read, stopping where there's something to answer. A stop gives you the token that says you've heard it and are going on.
 *   bun tools/visit.ts --as <you> to workshop [--through] [--quiet] [--continue <token>]   walk to a room by its name, in one call
 *     (the human behind this repository: "the walk-to-a-room requirement"). The way is worked out from the walk files (interaction/route.ts) and
 *     taken by carry, a real step at a time, so whoever stands along it sees you pass. It names the places crossed without reading
 *     them out and reads only where you end. It stops where someone awake is standing, for a call, and at a closed door; it won't cut
 *     through someone else's own room to save steps, and where such a room is the only way it stops at that door until you say
 *     --through. A room is named by its walk ("workshop", "the workshop") or by whose it is ("ellis").
 *
 * Buttons (the arcade's cabinets): a place may carry "press": { "<button>": ["what happens", ...] },
 * and pressing it says one of those, chosen fresh each time (VISIT_SEED=<n> makes the choice repeatable for a test).
 * It remembers nothing between presses, and nothing in a press keeps a score. Acts that aren't buttons (turning a cup
 * over) live the same way under "do": { "<act>": ["what happens", ...] }, and the same rules hold.
 *
 * A way may lead out to a named place: "@out:the north hall" (a room with several doors); plain "@out" uses the walk's "out".
 * A way may lead into another walk: "halls/g-south-kitchen" is the place g-south-kitchen in godot/data/walk/halls.json
 * (the halls join the rooms). go stands you there and prints that walk's view, after "(at halls --at
 * g-south-kitchen)" so the next command is plain. A way naming a walk or place that doesn't exist breaks the walk file
 * when it loads (exit 1), never only when someone takes the step. Plain "@out" stays for a real leaving (back aboard).
 *
 * Every wrong step refuses with its reason and exits 2; a broken walk file exits 1; a world that doesn't answer exits 3, saying
 * whether what you asked happened is unknown (never "refused"). It keeps no state: --at is where you stand, and --as asks the
 * world, which is the keeper at WHEREABOUTS_SOCKET when that's set, else the stand-in (interaction/world-open.ts).
 *
 * Live lines (island.ts): a room's feeds may write world/live/<room>.json as
 *   { "lines": [ { "words": "...", "source": "the airport's report", "observed_at": "<ISO>", "places"?: ["headland"] } ] }
 * and visit adds each line that applies where you stand, with its age worked out now. visit never fetches anything:
 * a line older than its feed's "stale_min" (default 120) says it's stale instead of being read as current.
 * (These reach only a walker standing there, through --as; reading with --at gets the light and nothing live.)
 * A line may name the layers it belongs to, "layers": ["walk", "headset"] (the headset's arrival
 * reads the same field): one that doesn't name "walk" stays out of this walk. No layers means every layer, a lone
 * string is a list of one, and any other shape is a restriction nobody can read, so it stays out too.
 * The same file's "activities" (room-state's) follow in words: who is running what, on
 * what, where, and an active one past its lease as unknown. The reading is interaction/live-snapshot.ts, shared with
 * the headset's arrival, so the walk and the headset can't disagree.
 * Last comes the light outside: day, dusk or night from the same sun as the scene's
 * house.clock (interaction/sun.ts), worked out at the moment of reading; VISIT_NOW pins it like every other age.
 */
import { baseHouse } from "../interaction/base-house.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lightWords } from "../interaction/sun.ts";
import { inSeason, seasonOf, seasonWords, type Step } from "../interaction/season.ts";
import { findPlaceAct, placeActProblem, placeActs, sayOne } from "../interaction/place-acts.ts";
import type { Spot, Walker, Where } from "../interaction/whereabouts.ts";
import { openFromEnv, type Body, type SharedThing } from "../interaction/world-open.ts";
import { STAMP, notResident } from "../interaction/world.ts";
import { arrive, say, type ViewingWalker } from "../interaction/arrival.ts";
import { carry, MAX_STEPS, type Resume } from "../interaction/carry.ts";
import { roomNamed, routeTo } from "../interaction/route.ts";
import { carriedWords } from "../interaction/carried-words.ts";
import { wornWord } from "../interaction/marks.ts";
import { listWalks, readWalk, readWalkFixtures, walkProblems } from "../interaction/walks.ts";

type Fixture = { id: string; name: string; detail: string };
type Place = { name: string; words: string; see?: string[]; ways?: Record<string, string>; press?: Record<string, string[]>; do?: Record<string, string[]> };
type Walk = { room: string; owner: string; version: number; start: string; out?: string; beyond_the_lamps?: boolean; own_light?: boolean; places: Record<string, Place>; fixtures?: Fixture[] };

const DIR = baseHouse().walks;
const LIVE = process.env.VISIT_LIVE ?? join(import.meta.dir, "..", "world", "live");
const NOW = () => Number(process.env.VISIT_NOW ?? Date.now());
/** The season, worked out once per command from the person's hand and the calendar (interaction/season.ts), and used by every line of
 *  it: read twice, one answer could give late fall's words with fall's things in view (a turn between reads). */
let seasonStep: Step | undefined;
const STEP = (): Step => (seasonStep ??= seasonOf(NOW()).step);
const OUT = "@out";
const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/; // "<walk>/<place>": a way into another walk

/** A fresh choice each time, or a repeatable one under VISIT_SEED (mulberry32). */
let seed = process.env.VISIT_SEED === undefined ? undefined : Number(process.env.VISIT_SEED) >>> 0;
function chance(): number {
  if (seed === undefined) return Math.random();
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function refuse(why: string): never { console.log(`Refused: ${why}`); process.exit(2); }
function unknown(why: string): never { console.log(`Unknown: ${why}`); process.exit(3); }
/** A world's no is a refusal; a world that didn't answer is unknown. */
function said(r: { ok: boolean; why?: string; unknown?: true }): void { if (!r.ok) (r.unknown ? unknown : refuse)(r.why ?? "no reason given"); }
function asked<T>(read: () => T): T {
  try { return read(); } catch (e: any) { return (e?.unknown ? unknown : refuse)(e?.message ?? String(e)); }
}
function broken(why: string): never { console.error(`Walk file broken: ${why}`); process.exit(1); }

function rooms(): string[] {
  return listWalks(DIR);
}

const readCache = new Map<string, any>();
function read(path: string): any {
  if (readCache.has(path)) return readCache.get(path);
  try { const v = JSON.parse(readFileSync(path, "utf8")); readCache.set(path, v); return v; }
  catch (e: any) {
    broken(e?.code === "EACCES" ? `${path} isn't readable by this seat (check its mode: the walk files need g+r)`
      : e?.code ? `${path}: ${e.code}` : `${path} isn't valid JSON: ${e?.message ?? e}`);
  }
}

function load(room: string): { walk: Walk; things: Map<string, Fixture> } {
  const path = join(DIR, `${room}.json`);
  const merged = readWalk(DIR, room);
  if (!merged) {
    // Preserve exact broken-file error (EACCES / invalid JSON) when a raw walk file exists but couldn't be read.
    if (existsSync(path)) read(path);
    const bad = walkProblems(DIR).find((p) => p.room === room && !p.way && !p.place);
    if (bad) broken(bad.message);
    refuse(`no walk file for "${room}"; its owner hasn't written one. Walkable: ${rooms().join(", ") || "none yet"}.`);
  }
  const walk = structuredClone(merged) as Walk;
  const things = new Map<string, Fixture>();
  for (const f of readWalkFixtures(DIR, room) as Fixture[]) if (f?.id) things.set(f.id, f);
  const wrong: string[] = [];
  if (!walk.places[walk.start]) wrong.push(`start "${walk.start}" is not a place`);
  for (const [id, p] of Object.entries(walk.places)) {
    for (const s of p.see ?? []) if (!things.has(s)) wrong.push(`${id} sees "${s}", which has no words`);
    for (const [way, to] of Object.entries(p.ways ?? {})) {
      const far = to.match(ELSEWHERE);
      if (to.startsWith(OUT + ":") && !to.slice(OUT.length + 1).trim()) wrong.push(`${id}'s way "${way}" leads out but doesn't say where`);
      else if (far) {
        const there = readWalk(DIR, far[1]!);
        if (!there && !existsSync(join(DIR, `${far[1]}.json`))) wrong.push(`${id}'s way "${way}" leads into the ${far[1]} walk, which has no walk file`);
        else if (!there?.places?.[far[2]!]) wrong.push(`${id}'s way "${way}" leads to "${to}", which is not a place in the ${far[1]} walk`);
      } else if (to !== OUT && !to.startsWith(OUT + ":") && !walk.places[to]) wrong.push(`${id}'s way "${way}" leads to "${to}", which is not a place`);
    }
    for (const [button, said] of Object.entries(p.press ?? {})) {
      const why = placeActProblem(said);
      if (why) wrong.push(`${id}'s button "${button}" ${why}`);
    }
    for (const [act, said] of Object.entries(p.do ?? {})) {
      const why = placeActProblem(said);
      if (why) wrong.push(`${id}'s act "${act}" ${why}`);
    }
  }
  if (wrong.length) broken(`${room}.json v${walk.version}: ${wrong.join("; ")}`);
  // A fixture there only some seasons (season.ts inSeason): out of its steps it's gone from what's here and what can be looked
  // at. The walk was checked whole above, so a see list naming it stays right all year.
  const step = STEP();
  for (const [id, f] of [...things]) if (!inSeason(f, step)) things.delete(id);
  for (const p of Object.values(walk.places)) if (p.see) p.see = p.see.filter((s) => things.has(s));
  return { walk, things };
}

/** The one thing `asked` names among `ids`: an exact id first, then a unique name, then a unique part of either. */
function matches(things: Map<string, Fixture>, ids: string[], asked: string): Fixture[] {
  const q = asked.toLowerCase();
  const pool = ids.map((id) => things.get(id)!);
  const byId = pool.filter((f) => f.id === q);
  if (byId.length) return byId;
  const byName = pool.filter((f) => f.name.toLowerCase() === q);
  return byName.length ? byName : pool.filter((f) => f.name.toLowerCase().includes(q) || f.id.includes(q));
}

function find(things: Map<string, Fixture>, ids: string[], asked: string): Fixture | undefined {
  const hits = matches(things, ids, asked);
  return hits.length === 1 ? hits[0] : undefined;
}

function label(things: Map<string, Fixture>, ids: string[], id: string): string {
  const f = things.get(id)!;
  return ids.filter((o) => things.get(o)!.name === f.name).length > 1 ? `${f.name} (${f.id})` : f.name;
}

/** A way into another walk, named the way that walk names its place, with the walk beside it. */
function elsewhere(to: string): string {
  const [, room, place] = to.match(ELSEWHERE)!;
  return `${readWalk(DIR, room!)?.places?.[place!]?.name ?? place} (${room})`;
}

/** What can be looked at closer from a place, in one line. */
function hereLine(p: Place, things: Map<string, Fixture>): string {
  const here = (p.see ?? []).map((id) => label(things, p.see ?? [], id));
  return here.length ? `Here: ${here.join("; ")}.` : "Nothing here to look at closer.";
}

/**
 * A place as read from the guidebook (--at, or no --as): its own words and the light outside, which is the sky over everywhere.
 * Never a feed's line or who is running what (the register's names, the weather on the hill, the river's gauge): those reach
 * you only by being there, through arrival. The reading is arrival's too: interaction/live-snapshot.ts, the headset's as well.
 */
function view(walk: Walk, things: Map<string, Fixture>, at: string): string {
  const p = walk.places[at];
  const ways = Object.entries(p.ways ?? {}).map(([way, to]) => `${way} → ${to === OUT ? walk.out ?? "out" : to.startsWith(OUT + ":") ? to.slice(OUT.length + 1) : ELSEWHERE.test(to) ? elsewhere(to) : walk.places[to].name}`);
  return [`${p.name}. ${seasonWords(p, STEP())}`, ...(walk.own_light === true ? [] : [lightWords(NOW(), { beyondTheLamps: walk.beyond_the_lamps === true })]), hereLine(p, things),
    ...(placeActs(p, STEP()).some((a) => a.kind === "press") ? [`Buttons: ${placeActs(p, STEP()).filter((a) => a.kind === "press").map((a) => a.name).join(", ")} (press <button>).`] : []),
    ...(placeActs(p, STEP()).some((a) => a.kind === "do") ? [`You could: ${placeActs(p, STEP()).filter((a) => a.kind === "do").map((a) => a.name).join("; ")} (do <act>).`] : []), ways.length ? `Ways: ${ways.join(" · ")}.` : "No way on from here."].join("\n");
}


/**
 * Shared things (the fire, the human behind this repository: "both agent and human can perceive"; "so an agent can do what [a person] can"):
 * what the world says reaches you where you stand, and what each offers you there, by the person's page's rule (the engine's `things` and
 * `things.act`). Each is said as "the <kind>", with its id beside it only when two here are of one kind.
 */
const thingLabel = (t: SharedThing, all: SharedThing[]) => (all.filter((o) => o.kind === t.kind).length > 1 ? `the ${t.kind} (${t.id})` : `the ${t.kind}`);
const offering = (things: SharedThing[]) => things.filter((t) => t.acts.length);
function offersOf(things: SharedThing[]) {
  const all = offering(things);
  return all.map((t) => ({ label: thingLabel(t, all), acts: t.acts, ...(all.filter((o) => o.kind === t.kind).length > 1 ? { name: t.id } : {}) }));
}
/** What `do <words>` names among them: an act alone, or an act and which thing (its kind or id), for every thing that offers it. */
function thingActsNamed(things: SharedThing[], words: string): { thing: SharedThing; act: string }[] {
  const q = words.toLowerCase().trim();
  const hits: { thing: SharedThing; act: string }[] = [];
  for (const thing of offering(things)) for (const act of thing.acts) {
    const a = act.toLowerCase();
    const which = q === a ? "" : q.startsWith(a + " ") ? q.slice(a.length + 1).trim() : null;
    if (which === null) continue;
    if (!which || [thing.id, thing.kind, `the ${thing.kind}`].includes(which)) hits.push({ thing, act });
  }
  return hits;
}

/** What you can do where you stand that isn't moving along a way: leave a mark, close your door, knock, call, answer a call. */
function actAs(body: Body, where: Where, verb: string, rest: string[], sign: boolean): void {
  const self = body.walker;
  const stamped = (line: string) => console.log(body.stamp ? `${line} ${body.stamp}` : line);
  if (verb === "mark") {
    const [kind, ...words] = rest;
    if (kind === "stone") said(body.mark(where, { kind: "stone" }));
    else if (kind === "note") said(body.mark(where, { kind: "note", words: words.join(" "), signed: sign }));
    else if (kind === "tend") said(body.mark(where, { kind: "tend" }));
    else refuse("mark what? mark stone, or mark note <words> (--sign to put your name on it), or mark tend (put back a stone that came down).");
    stamped(kind === "tend" ? "You set it back on the stack." : "You leave it here."); // leaving it kept you awake: that's the world's, on both (world-open.ts)
  } else if (verb === "door") {
    if (rest[0] !== "close" && rest[0] !== "open") refuse("door close, or door open.");
    said(rest[0] === "close" ? self.close(where) : self.open(where));
    stamped(`You ${rest[0]} your door.`);
  } else if (verb === "knock") {
    const r = body.knock(where);
    said(r);
    if (r.ok) stamped(`You knock at the door of ${r.room}.`); // never whether anyone heard: that's theirs to answer
  } else if (verb === "call") {
    const name = rest[0];
    if (!name) refuse("call who?");
    const r = self.call(name);
    said(r);
    if (r.ok) stamped(`You call ${name}. The call stands until ${r.expires}.`);
  }
}

/**
 * Walking as yourself (on foot): --as <name> asks the world where you are instead of standing you anywhere. You're
 * always somewhere (your own room until you step), so the walk is the one you're on; naming another is refused. go takes a
 * way from where you are; look, press and do work where you stand; with no verb you get where you are and who's with you.
 * There's no enter or leave: nobody comes onto the world elsewhere or steps off it. Who else is at your place reaches you
 * only here, never through --at.
 */
/**
 * Carrying: the ways you chose, named in order, taken one real step at a time, every place read, stopping
 * where there's something to answer. A stop hands you a token: saying it back with --continue means "I've heard that; go on". Each
 * call of the door is its own process, so the token is the stop itself as plain JSON, and it's good only while the world has you
 * exactly there, whether ways are left or you've to choose new ones.
 */
async function carryAs(body: Body, words: string[]): Promise<void> {
  const c = words.indexOf("--continue");
  let continueFrom: Resume | undefined;
  if (c >= 0) {
    const [, token] = words.splice(c, 2);
    try { continueFrom = JSON.parse(Buffer.from(token, "base64url").toString()); } // no token throws here too
    catch { refuse("--continue takes the token a stopped carry gave you, and that isn't one. Look where you are, then carry again."); }
  }
  if (!words.length) refuse('carry which ways? Name them in order: carry "down the walk" "on" "on".');
  const r = await carry({ walks: DIR, walker: body.walker, ways: words, mode: "resident", quiet, continueFrom, live: LIVE, found: () => body.found(), now: NOW });
  // STAMP is the line say prints for an unverified walker, so carriedWords keeps it to the last place. A verified walker's
  // body.stamp is "", and stripping "\n" + "" would take every stop's first line break with it.
  const { text, code } = carriedWords(r, (a, passing) => say(a, { wornWord, passing }), STAMP, { goingOn: !!continueFrom });
  console.log(text);
  // The place a carry ends on says the world's news, and only once it's printed is it acked, on this route, as a look's is. Only the
  // last look's view: its mark is the newest the carry saw, and the places it crossed didn't say theirs.
  const last = r.arrivals[r.arrivals.length - 1];
  if (last?.ok && last.told?.view) await (body.walker as ViewingWalker).ack?.(last.told.view);
  if (code) process.exit(code);
}

/** Walk to a named room: the way planned from the walk files, taken by carry, and said short. `show` is a plain look where you stand. */
async function toAs(body: Body, where: Where, words: string[], show: () => Promise<void>): Promise<void> {
  const t = words.indexOf("--through");
  const through = t >= 0; if (through) words.splice(t, 1);
  const c = words.indexOf("--continue");
  let continueFrom: Resume | undefined;
  if (c >= 0) {
    const [, token] = words.splice(c, 2);
    try { continueFrom = JSON.parse(Buffer.from(token, "base64url").toString()); }
    catch { refuse("--continue takes the token a stopped walk gave you, and that isn't one. Look where you are, then ask again."); }
  }
  const asked = words.join(" ").trim();
  if (!asked) refuse(`to which room? Name one: to workshop. Rooms: ${rooms().join(", ")}.`);
  const homesFile = process.env.WHEREABOUTS_HOMES ?? join(DIR, "homes.json");
  const homes: Record<string, string> = existsSync(homesFile) ? read(homesFile).homes ?? {} : {};
  const room = roomNamed(DIR, homes, asked);
  if (!room) refuse(`there's no room called "${asked}". Rooms you can walk to: ${rooms().join(", ")}; or someone's name, for their room.`);
  const plan = routeTo({ walks: DIR, from: where.at, room, walker: me!, homes, through });
  if (!plan.ok) refuse(plan.why);
  const again = `to ${room}${through ? " --through" : ""}`;
  const door = plan.before
    ? `The only way on foot from here to ${room} goes into ${plan.before.owner}'s own room (${plan.before.room}), and this walk doesn't go through someone's room unasked. You're at its door. To go on through it: to ${room} --through`
    : "";
  if (!plan.ways.length) { // nothing to walk: you're in the room, or already at the door of the room that is the only way on
    console.log(plan.before ? door : `You're already in ${room}.`);
    return show();
  }
  const r = await carry({ walks: DIR, walker: body.walker, ways: plan.ways, mode: "resident", quiet, continueFrom, fromHere: !continueFrom, voices: "pass", plannedFrom: where,
    maxSteps: Math.min(plan.ways.length, MAX_STEPS), live: LIVE, found: () => body.found(), now: NOW });
  const looks = r.arrivals.filter((a): a is Extract<typeof a, { ok: true }> => a.ok !== false);
  const last = looks[looks.length - 1];
  // The places crossed are named, never read out: the reading is what made a walk cost a kilobyte a step. Where you end is read in full.
  // Crossed and passed: between where you set out and where you've ended, neither end included (you know one, and the other is read below).
  const between = looks.slice(1, -1);
  const crossed = between.map((a) => a.name);
  const near = [...new Set(between.flatMap((a) => a.here.map((p) => `${p.name}${p.asleep ? " (asleep)" : ""} at ${a.name}`)))];
  const steps = `${r.steps} step${r.steps === 1 ? "" : "s"}`;
  const lines: string[] = [];
  if (r.status === "complete") lines.push(plan.before ? `Walked ${steps} towards ${room}${crossed.length ? `, by ${crossed.join(", ")}` : ""}.` : `Walked to ${room}: ${steps}${crossed.length ? `, by ${crossed.join(", ")}` : ""}.`);
  else lines.push(`Set out for ${room}: ${steps} of ${plan.ways.length} taken${crossed.length ? `, by ${crossed.join(", ")}` : ""}.`);
  if (near.length) lines.push(`You passed: ${near.join("; ")}.`);
  if (plan.through.length && r.status === "complete") lines.push(`That way went through ${plan.through.map((x) => `${x.owner}'s own room (${x.room})`).join(" and ")}.`);
  if (last) lines.push("", say(last, { wornWord }));
  const why = r.reasons.join("; ");
  if (r.status === "complete" && plan.before) lines.push("", door);
  else if (r.status === "stopped") lines.push("", `You've stopped here (${why}).`, `To go on: ${again} --continue ${Buffer.from(JSON.stringify(r.resume)).toString("base64url")}`);
  else if (r.status === "unknown") lines.push("", `Unknown: ${why}. Look where you are before you walk on.`);
  else if (r.status !== "complete") lines.push("", `Refused: ${why}.`, `You're where the walk got to. To try again from here: ${again}`);
  console.log(lines.join("\n"));
  // As a carry does: the place you end on says the world's news, and it's acked only once it's printed.
  if (last?.told?.view) await (body.walker as ViewingWalker).ack?.(last.told.view);
  if (r.status === "unknown") process.exit(3);
  if (r.status !== "complete" && r.status !== "stopped") process.exit(2);
}

async function walkAs(body: Body, where: Where): Promise<void> {
  const self = body.walker;
  const cur = where.at;
  // What reaches you, by one rule: arrival's, the same one carrying stops on. `since` is the token you held before you moved.
  const show = async (moved: string, since: Where | null) => {
    const a = await arrive({ walks: DIR, walker: self, since, live: LIVE, found: () => body.found(), now: NOW });
    // What the shared things here offer you, from the world's own read, the one the person's page's /api/things is (the fire's lay). A world
    // without shared things (the keeper, the stand-in, an engine older than them) has no `things` to ask, or says no: nothing's said.
    const shared = a.ok && body.things ? body.things() : null;
    if (a.ok && shared && shared.ok === true) a.offers = offersOf(shared.things);
    console.log([...(moved ? [moved] : []), a.ok === false ? a.why : say(a, { wornWord })].join("\n")); // say carries the stand-in's own stamp
    // The world's news has been printed, so this route has seen it: ack it, only now (a look never uses news up).
    if (a.ok && a.told?.view) await (self as ViewingWalker).ack?.(a.told.view);
    if (a.ok === false && a.unknown) process.exit(3); // what's here is unknown: never an exit that reads as a quiet place
    if (shared && shared.ok === false && shared.unknown) unknown(shared.why); // the place was read and what it offers wasn't: said, never "nothing"
  };
  const p = walk.places[cur.place];
  if (verb === "enter" || verb === "leave")
    refuse(`there's no ${verb === "enter" ? "coming onto the world somewhere" : "stepping off the world"}: you're always somewhere, and only a step moves you. You're at ${p.name} (${cur.room}).`);
  if (!verb) return show("", where);
  if (verb === "carry") return carryAs(body, rest);
  if (verb === "to") return toAs(body, where, rest, () => show("", where));
  if (verb === "answer") {
    const pending = asked(() => self.calls());
    if (!pending.length) refuse("nobody's calling you.");
    const call = what ? pending.find((c) => c.caller === what || c.id === what) : pending[0]; // no name: the oldest. The calling line offers the id.
    if (!call) refuse(`${what} isn't calling you.`);
    said(self.answer(call.id));
    return show(`You answer ${call.caller}'s call, and you're there.`, where);
  }
  const ways = p.ways ?? {};
  const way = Object.keys(ways).find((w) => w.toLowerCase() === what.toLowerCase());
  if (!way) refuse(`no way "${what}" from "${p.name}". Ways: ${Object.keys(ways).join(", ") || "none"}.`);
  const to = ways[way];
  if (to === OUT || to.startsWith(OUT + ":"))
    refuse(`"${way}" leads out of the walked world (${to === OUT ? walk.out ?? "out" : to.slice(OUT.length + 1)}), and nobody steps off it yet.`);
  const m = to.match(ELSEWHERE);
  const next: Spot = m ? { room: m[1], place: m[2] } : { room: walk.room, place: to };
  said(self.step(where, next, { quiet }));
  await show(next.room === walk.room ? `(at ${next.place})` : `(now on ${next.room}, at ${next.place})`, where);
}

const args = process.argv.slice(2);
const flag = (name: string) => { const n = args.indexOf(name); if (n < 0) return false; args.splice(n, 1); return true; };
const quiet = flag("--quiet");
const sign = flag("--sign");
const j = args.indexOf("--as");
const me = j >= 0 ? args.splice(j, 2)[1] : undefined;
if (j >= 0 && !me) refuse("--as who? Say your name.");
let body: Body | undefined;
let self: Walker | undefined;
let mine: Spot | null = null;
let mineAt: Where | null = null;
if (me) {
  const notYet = notResident();
  if (notYet) refuse(notYet);
  if (args.includes("--at")) refuse("--at is reading the guidebook and --as is being there; one or the other.");
  body = asked(() => openFromEnv({ root: join(import.meta.dir, ".."), walks: DIR, now: NOW }).as(me));
  self = body.walker;
  mineAt = asked(() => self!.where());
  mine = mineAt?.at ?? null;
  if (!mine) refuse(`${me} has no room in this house yet, so no body to walk.`);
  // Afloat you're somewhere the walks don't draw: her chart, not a place on foot.
  if (mine.room === "island" && !JSON.parse(readFileSync(join(DIR, "island.json"), "utf8")).places?.[mine.place]) refuse(`You're aboard the Verdemere, at ${mine.place}. Look from her: bun tools/boat.ts --by ${me}`);
}
let room = args[0] && !args[0].startsWith("--") && !(me && ["go", "carry", "to", "look", "press", "do", "enter", "leave", "mark", "door", "knock", "call", "answer"].includes(args[0])) ? args.shift() : undefined;
if (me && room && room !== mine!.room) refuse(`you're in ${mine!.room}, at ${mine!.place}, not in ${room}. Walk there.`);
if (me) room = mine!.room;
if (!room) { console.log(`Walkable rooms: ${rooms().join(", ") || "none yet"}. Try: bun tools/visit.ts <room>`); process.exit(0); }
const { walk, things } = load(room);
let at = me ? mine!.place : walk.start;
const i = args.indexOf("--at");
if (i >= 0) {
  at = args[i + 1] ?? "";
  args.splice(i, 2);
  if (!walk.places[at]) refuse(`there's no place "${at}" in ${room}. Places: ${Object.keys(walk.places).join(", ")}.`);
}
const [verb, ...rest] = args;
const what = rest.join(" ");

if (body && ["mark", "door", "knock", "call"].includes(verb)) { actAs(body, mineAt!, verb, rest, sign); process.exit(0); }
if (body && (!verb || verb === "go" || verb === "carry" || verb === "to" || verb === "enter" || verb === "leave" || verb === "answer")) { await walkAs(body, mineAt!); process.exit(0); }
// A look, press or do as yourself keeps you awake, but only once it has happened: a refused one is no act.
const acted = () => { if (self) self.notice(mineAt!); };
const place = walk.places[at];

if (!verb) console.log(view(walk, things, at));
else if (verb === "look") {
  if (!what) refuse(`look at what? ${hereLine(place, things)}`);
  const hits = matches(things, place.see ?? [], what);
  if (hits.length === 1) {
    const target = hits[0];
    const shared = body?.things?.();
    if (shared?.ok === false && shared.unknown) unknown(shared.why);
    const detail = shared?.ok === true ? shared.things.find(t => t.id === target.id)?.detail : undefined;
    console.log(`${target.name}. ${detail ?? seasonWords(target, STEP(), "detail")}`);
    acted();
  }
  else if (hits.length > 1) refuse(`"${what}" could be ${hits.map((h) => `${h.name} (${h.id})`).join(", ")}. Say which by its id.`);
  else {
    const elsewhere = Object.entries(walk.places).filter(([, p]) => find(things, p.see ?? [], what)).map(([id]) => id);
    refuse(elsewhere.length
      ? `you can't see "${what}" from "${place.name}"; it can be seen from ${elsewhere.join(", ")}.`
      : `nothing called "${what}" here. ${hereLine(place, things)}`);
  }
} else if (verb === "go") {
  const ways = place.ways ?? {};
  const way = Object.keys(ways).find((w) => w.toLowerCase() === what.toLowerCase());
  if (!way) refuse(`no way "${what}" from "${place.name}". Ways: ${Object.keys(ways).join(", ") || "none"}.`);
  const to = ways[way];
  if (to === OUT) console.log(`You go ${way}, out to ${walk.out ?? "the house"}.`);
  else if (to.startsWith(OUT + ":")) console.log(`You go ${way}, out to ${to.slice(OUT.length + 1)}.`);
  else if (ELSEWHERE.test(to)) {
    const [, room2, place2] = to.match(ELSEWHERE)!;
    const there = load(room2);
    console.log(`(at ${room2} --at ${place2})\n${view(there.walk, there.things, place2)}`);
  } else console.log(`(at ${to})\n${view(walk, things, to)}`);
} else if (verb === "press") {
  // A place's buttons as this season offers them (interaction/place-acts.ts, the same reading as the agent door's).
  const buttons = placeActs(place, STEP()).filter((a) => a.kind === "press");
  const names = buttons.map((b) => b.name);
  if (!names.length) {
    const elsewhere = Object.entries(walk.places).filter(([, p]) => placeActs(p, STEP()).some((a) => a.kind === "press")).map(([id]) => id);
    refuse(`there's nothing to press at "${place.name}".${elsewhere.length ? ` Buttons at: ${elsewhere.join(", ")}.` : ""}`);
  }
  if (!what) refuse(`press which? Buttons here: ${names.join(", ")}.`);
  const button = findPlaceAct(buttons, what, "press");
  if (!button) refuse(`no button "${what}" at "${place.name}". Buttons here: ${names.join(", ")}.`);
  console.log(sayOne(button!, chance));
  acted();
} else if (verb === "do") {
  // A place's acts as this season offers them: one out of its season isn't here (interaction/place-acts.ts).
  const acts = placeActs(place, STEP()).filter((a) => a.kind === "do");
  const names = acts.map((a) => a.name);
  const act = what ? findPlaceAct(acts, what, "do") : undefined;
  // As yourself, an act this place's walk doesn't have may be one a shared thing here offers you (the fire's lay): the walk's own
  // acts come first. The world says what reaches you and what each offers, and things.act does it with what you last saw, by the
  // rule the person's page's is. Nothing is retried: a lost answer is unknown, and the next look says what happened.
  let shared: SharedThing[] = [];
  if (!act && body?.things) {
    const r = body.things();
    if (r.ok === false) { if (r.unknown) unknown(r.why); } // a world without shared things says no, and then there are none to do
    else shared = r.things;
    const hits = what ? thingActsNamed(shared, what) : [];
    const [hit] = hits;
    if (hit && hits.length > 1) refuse(`"${what}" could be done with ${hits.map((h) => thingLabel(h.thing, offering(shared))).join(" or ")}: say which, as do ${hit.act} <its id>.`);
    if (hit) {
      const done = body.verb!("things.act", { id: hit.thing.id, act: hit.act });
      if (done.lost || done.unknown) unknown(done.why);
      if (!done.ok) refuse(done.why ?? "it didn't happen");
      const words = typeof done.words === "string" && done.words ? done.words : "Done.";
      console.log(body.stamp ? `${words} ${body.stamp}` : words); // the act itself kept you awake: it's a kind's verb, in the world
      process.exit(0);
    }
  }
  const could = [...names, ...offering(shared).flatMap((t) => t.acts.map((a) => `${a} (${thingLabel(t, offering(shared))})`))];
  if (!could.length) refuse(`there's nothing to do at "${place.name}" but be here.`);
  if (!what) refuse(`do what? Here you could: ${could.join("; ")}.`);
  if (!act) refuse(`"${what}" isn't something to do at "${place.name}". Here you could: ${could.join("; ")}.`);
  const said = sayOne(act, chance);
  // "@<verb>": the act is a kind's verb in the world, not words on a page (the lighthouse's horn). It only happens in a world that has kinds, as yourself.
  if (said.startsWith("@")) {
    if (!body?.verb) refuse(`"${act.name}" only happens in the world, as yourself: walk here with --as <you>.`);
    const r = body.verb(said.slice(1));
    if (r.lost || r.unknown) unknown(r.why);
    if (!r.ok) refuse(r.why);
    console.log(r.words);
    process.exit(0);
  }
  console.log(said);
  acted();
} else refuse(`"${verb}" isn't a way to move here. Use look <thing>, go <way>, press <button> or do <act>.`);
