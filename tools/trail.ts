#!/usr/bin/env bun
/**
 * The trail's register. The stones that were here are marks now, left by standing there:
 * visit --as <you> mark stone. `stack` and `stacks` only say so. tools/marks-import.ts brings the old record in.
 *
 * The register at the top: the tin box wired to the catwalk rail, for whoever made the climb.
 *
 *   bun tools/trail.ts sign --by <name> [--note "<a line>"]     sign it, once a day, house time
 *   bun tools/trail.ts register --by <name>                     read the whole notebook
 *
 * It's the stones' opposite on purpose: a stone never says whose it is, a register is nothing but who. It lives in
 * the world (engine/src/world/kinds/register.ts), and only the catwalk says it: how many names, and the last three. A scratch
 * world's stand-in keeps it in world/trail-register.jsonl, one line a signature, never edited. Both verbs ask the world: they refuse unless it says you're standing at the catwalk, and each counts as an
 * act there, so it keeps you awake. The world is the engine, which names you by your token, and --by must agree (interaction/world-open.ts).
 * A world that doesn't answer is a refusal here: nothing is signed or read on an unknown.
 *
 * The weather on the climb was here until step 6: the engine's hill-sky says it now (engine/src/world/kinds/yard.ts).
 * A refusal prints its reason and exits 2.
 */
import { baseHouse } from "../interaction/base-house.ts";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openFromEnv, tokenFor, worldUrl } from "../interaction/world-open.ts";
import { EngineWhereabouts } from "../interaction/whereabouts-engine.ts";
import { dayOf, entry, NAME_MAX, names, notebookWords, NOTE_MAX, SOURCE, type Signature } from "./register-words.ts";
import { notResident } from "../interaction/world.ts";
import { oneLine } from "../interaction/marks.ts";

const ROOT = join(import.meta.dir, "..");
const WORLD = process.env.TRAIL_WORLD ?? join(ROOT, "world");
const WALK = baseHouse().walk("ridge");
const REGISTER = join(WORLD, "trail-register.jsonl");
const LIVE = join(WORLD, "live", "ridge.json");
const LOCK = join(WORLD, "trail-stacks.lock");
const NEVER_STALE = 60 * 24 * 365 * 100; // a notebook doesn't go stale
const NOW = () => Number(process.env.TRAIL_NOW ?? Date.now());

let unlock: (() => void) | null = null; // process.exit skips `finally`, so a refusal lets the lock go itself
const refuse = (why: string): never => { console.log(`Refused: ${why}`); unlock?.(); process.exit(2); };
/** The whole of read, check, append and publish runs under this, the boat's lock (tools/boat.ts). */
function lock(): () => void {
  mkdirSync(WORLD, { recursive: true });
  for (let i = 0; i < 100; i++) {
    try { mkdirSync(LOCK); return () => rmSync(LOCK, { recursive: true, force: true }); }
    catch {
      try { if (Date.now() - statSync(LOCK).mtimeMs > 10_000) rmSync(LOCK, { recursive: true, force: true }); } catch {}
      Bun.sleepSync(30);
    }
  }
  return refuse("the trail's lock is held and not letting go; try again");
}
/** One bad line in one record mustn't stop the other tool's write partway. It's skipped out loud. */
function records<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l) as T]; }
    catch { console.error(`Skipped a line I can't read in ${path}: ${l.slice(0, 80)}`); return []; }
  });
}
const signatures = () => records<Signature>(REGISTER);
const flagValue = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  const value = i > 0 ? process.argv[i + 1] : undefined;
  return value?.startsWith("--") ? refuse(`${name} wants a value, and got ${value}`) : value;
};

/** The tin box is wired to the catwalk rail, so the world has to say you're there. Returns the act, to take once the rest is
 * accepted: it holds only if you're still where the world had you. */
let stamp = "";
function atTheBox(name: string): () => void {
  const notYet = notResident();
  if (notYet) refuse(notYet);
  let self, where;
  try {
    const body = openFromEnv({ root: ROOT, walks: dirname(WALK), now: NOW }).as(name);
    ({ walker: self, stamp } = body);
    where = self.where();
  } catch (e: any) { return refuse(e?.message ?? String(e)); }
  if (!where) return refuse(`${name} has no room in this house yet, so no body to climb with`);
  if (where.at.room !== "ridge" || where.at.place !== "catwalk") refuse(`the tin box is on the catwalk, at the top of the climb, and you're at ${where.at.room}/${where.at.place}. Walk there.`);
  return () => { const r = self.notice(where); if (!r.ok) refuse(r.why); };
}

/** The live file, whole: the register. */
function publish(walk: any, signed: Signature[] = signatures()): void {
  const lines: object[] = [];
  if (signed.length) lines.push({
    words: notebookWords(signed),
    source: SOURCE, observed_at: signed[signed.length - 1].at, places: ["catwalk"], stale_min: NEVER_STALE, layers: ["walk"],
  });
  mkdirSync(dirname(LIVE), { recursive: true });
  const tmp = `${LIVE}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ lines }, null, 1)}\n`);
  renameSync(tmp, LIVE);
}

const [verb] = process.argv.slice(2);
const by = flagValue("--by");
const walk = JSON.parse(readFileSync(WALK, "utf8"));

/** Since step 6 the notebook is in the world (engine/src/world/kinds/register.ts): this only asks. The file below is the stand-in's, for scratch worlds. */
const engineAt = worldUrl();
if (engineAt && (verb === "sign" || verb === "register")) {
  const name = by ?? refuse("say who you are (--by <name>)");
  const notYet = notResident();
  if (notYet) refuse(notYet);
  let w: EngineWhereabouts;
  try { w = new EngineWhereabouts(engineAt, tokenFor(name)); } catch (e) { refuse((e as Error).message); }
  const me = w!.ask("whoami");
  if (me.lost) refuse(`the world isn't answering, so nothing was signed or read: ${me.why}`);
  if (me.name !== name) refuse(`here you're ${me.name}, not ${name}`);
  const said = (r: any) => { if (r.lost || r.unknown) { console.error(r.why); process.exit(1); } if (!r.ok) refuse(r.why); return r; };
  if (verb === "register") {
    const { signed } = said(w!.ask("trail.read"));
    if (!signed.length) console.log("No one has signed the register yet.");
    for (const s of signed) console.log(entry(s));
  } else {
    const note = flagValue("--note");
    console.log(said(w!.act("trail.sign", note === undefined ? {} : { note })).words);
  }
  process.exit(0);
}

if (verb === "stack" || verb === "stacks") {
  refuse("the stacks have retired: a stone is a mark now, set where you stand. visit --as <you> mark stone (bun tools/visit.ts)");
} else if (verb === "register") {
  if (!by) refuse("say who you are (--by <name>)");
  atTheBox(by!)();
  const all = signatures();
  if (!all.length) console.log("No one has signed the register yet.");
  for (const s of all) console.log(entry(s));
  if (stamp) console.log(stamp);
} else if (verb === "sign") {
  const name = by;
  const note = flagValue("--note");
  if (!name) refuse("say who you are (--by <name>)");
  if (name!.length > NAME_MAX || /[\r\n]/.test(name!)) refuse(`a name is one line, ${NAME_MAX} characters at most`);
  if (note !== undefined && (note.length > NOTE_MAX || !oneLine(note))) refuse(`a note is one line, ${NOTE_MAX} characters at most`);
  const act = atTheBox(name!);
  unlock = lock();
  const all = signatures();
  const at = new Date(NOW()).toISOString();
  if (all.some((s) => s.by === name && dayOf(s.at) === dayOf(at))) refuse(`${name} already signed today`);
  act();
  const signature: Signature = { by: name!, at, ...(note ? { note } : {}) };
  mkdirSync(WORLD, { recursive: true });
  appendFileSync(REGISTER, `${JSON.stringify(signature)}\n`);
  all.push(signature);
  publish(walk, all);
  console.log(`Signed. The notebook has ${names(all.length)} in it now.${stamp ? ` ${stamp}` : ""}`);
  unlock();
} else if (verb === "weather") {
  refuse("the weather on the hill is the engine's now (engine/src/world/kinds/yard.ts); nothing writes it from here");
} else {
  refuse("sign --by <name> [--note <a line>], or register --by <name>");
}
