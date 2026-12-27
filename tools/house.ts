#!/usr/bin/env bun
/**
 * Your house: start it, add someone, bring an agent in, stop it. One program, the same on Linux and Windows.
 *
 *   ./house                 start your house (the first time it asks who lives here; after that it opens the house you made)
 *   ./house add robin       someone joins: asks person or agent, and nobody else's key changes
 *   ./house link sam        a fresh sign-in link for a person (each link opens once)
 *   ./house agent kit       the settings an agent's tools need, ready to paste
 *   ./house as kit look     act as an agent from this shell: look, go "the kitchen", say "hello", hear, who, places,
 *                           fridge, ask "May I ...?" why="...", tell "...", card
 *   ./house stop            stop it
 *   ./house place [where]   set where your house stands (sun, sky, US weather & river); "off" forgets it
 *   ./house pictures        fetch the house's pictures, if you said no the first time
 *   ./house start --example a separate example house with two made-up people, Jo and Ellis
 *
 * On Windows it is `.\house` from the same folder (PowerShell or Command Prompt), or `bun tools/house.ts`, with the same words after it.
 *
 * The house lives in ~/commons-house (the example in ~/commons-house-example), on four ports from 18880 (the example from 18890),
 * or the next free four. --dir and --port choose others.
 *
 * Under it is the starter, which starts and stops the four services of one house (tools/trial-house.sh calls it the same way):
 *
 *   bun tools/house.ts trial up     --dir DIR [--port BASE]    start the four; prints where each is, and how a person and an agent come in
 *   bun tools/house.ts trial key NAME --dir DIR [--port BASE]  a one-time link that makes one browser NAME's (someone of the cast)
 *   bun tools/house.ts trial status --dir DIR                  which of the four are running
 *   bun tools/house.ts trial down   --dir DIR                  stop the four it started (by their recorded process ids, nothing else)
 *   bun tools/house.ts sandbox                                 the world alone, in the foreground (tools/sandbox.sh calls it)
 *
 * The house's pictures are placed here too (home/tools/place-bake.sh and place-figures.sh do the same for the installer).
 */
import { spawn, spawnSync, type SpawnSyncOptions } from "node:child_process";
import {
  chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { homedir, platform, uptime } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { addMember, castLine, findMember, lookup, peopleOf, writeKeys } from "./house-cast.ts";
import { applyHousePlace, feedEnvFromConf, lookupHousePlace, placeProblem, type HousePlacePatch } from "./house-place.ts";
import { findPython } from "../interaction/python.ts";

const ROOT = resolve(import.meta.dir, "..");
const WIN = platform() === "win32";
const ME = WIN ? ".\\house" : "./house";   // how a person types this command here (.\house runs in PowerShell and Command Prompt both; a bare house only in the second)
const BUN = process.execPath;            // the Bun running this, so nothing depends on how PATH finds it
const HOME = homedir();

// ───────────────────────────── small things every part uses ─────────────────────────────

/** A line for the person. A reader that has gone (| head) stops the words, never the work: a "down" piped to head still stops all four. */
let readerGone = false;
const say = (s = "") => { if (readerGone) return; try { process.stdout.write(s + "\n"); } catch (e: any) { if (e?.code === "EPIPE") readerGone = true; else throw e; } };
process.stdout.on?.("error", (e: any) => { if (e?.code === "EPIPE") readerGone = true; });
const sleep = (ms: number) => Bun.sleep(ms);
class Stop extends Error { constructor(message: string, readonly code: number) { super(message); } }
/** Stop with one sentence. `who` is what a person reads it as coming from. */
const stop = (who: string, msg: string, code = 2): never => { throw new Stop(`${who}: ${msg}`, code); };

/** realpath -m: the path made absolute, with every part that exists resolved through its links. */
function realpathM(p: string): string {
  let head = resolve(/^~([\\/]|$)/.test(p) ? join(HOME, p.slice(1)) : p);   // ~ as a shell would, for cmd and PowerShell too
  const tail: string[] = [];
  while (!existsSync(head)) { const up = dirname(head); if (up === head) break; tail.unshift(basename(head)); head = up; }
  try { head = realpathSync(head); } catch { /* keep it as given */ }
  return join(head, ...tail);
}
const inside = (child: string, parent: string) => { const r = relative(parent, child); return !r.startsWith("..") && !isAbsolute(r); };
const samePath = (a: string, b: string) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Is something listening on this port of this machine? */
function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const s = createConnection({ host: "127.0.0.1", port });
    const end = (v: boolean) => { s.removeAllListeners(); s.destroy(); done(v); };
    s.setTimeout(1000, () => end(false));
    s.once("connect", () => end(true));
    s.once("error", () => end(false));
  });
}
/** Up to 15 s for a service to listen (60 s on Windows, where a first start is slowed by the system's scan of new files). */
async function waitFor(port: number) { for (let i = 0; i < (WIN ? 240 : 60); i++) { if (await listening(port)) return true; await sleep(250); } return false; }

const sha256File = async (p: string) => {
  const h = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(p).stream()) h.update(chunk);
  return h.digest("hex");
};

/** The folder closed to others (go-w). Windows keeps no such bits: there it is left as the system made it. */
function closeToOthers(p: string, recursive = false) {
  if (WIN) return;
  let st; try { st = lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) return;
  chmodSync(p, st.mode & 0o7755);
  if (recursive && st.isDirectory()) for (const n of readdirSync(p)) closeToOthers(join(p, n), true);
}

function alive(pid: number) { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } }
const readPid = (file: string) => { try { const t = readFileSync(file, "utf8").trim(); return /^[0-9]+$/.test(t) ? Number(t) : null; } catch { return null; } };

/** The environment a service may have on this system, beyond what is named for it: what the runtime itself needs. */
export function baseEnv(): Record<string, string> {
  const e: Record<string, string> = { PATH: process.env.PATH ?? process.env.Path ?? "", HOME: process.env.HOME ?? HOME, LANG: process.env.LANG || "C.UTF-8" };
  if (WIN) for (const k of ["SystemRoot", "SYSTEMROOT", "SystemDrive", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATHEXT", "ComSpec", "ProgramData", "ProgramFiles"])
    if (process.env[k]) e[k] = process.env[k]!;
  return e;
}

/** The system's own tar: on Windows the one in System32 (a tar from Git's tools reads C: as a remote host). */
const TAR = WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : (Bun.which("tar") ?? "tar");

// ───────────────────────────── the pictures, placed (place-bake.sh and place-figures.sh) ─────────────────────────────

/**
 * The store is the folder that holds the archives, each named by its checksum. Returns 3 when the archive simply isn't there
 * yet; anything wrong with it stops with exit 1.
 */
async function placeBake(store: string): Promise<0 | 3> {
  const here = join(ROOT, "home"), web = join(here, "web");
  const digest = readFileSync(join(here, "bake.sha256"), "utf8").split(/\s/)[0]!;
  if (!/^[0-9a-f]{64}$/.test(digest)) stop("place-bake", "Invalid house bake checksum", 1);
  const manifest = join(web, "built/house/manifest.json"), plates = join(web, "thin/plates/plates.json"), mark = join(web, "built/house/.v35-bake");
  const full = (p: string) => { try { return statSync(p).size > 0; } catch { return false; } };
  const same = (a: string, b: string) => { try { return readFileSync(a).equals(readFileSync(b)); } catch { return false; } };
  const unlock = await lock(join(web, ".placing.lock"));
  try {
    if (full(manifest) && full(plates) && same(join(here, "bake.sha256"), mark)) return 0;
    const scratch = mkdtempSync(join(web, ".placing-bake."));
    try {
      const tar = join(store, `${digest}.tar`);
      if (!existsSync(tar)) {
        console.error(`The house's picture isn't here yet: ${tar}. It is one of the release's files; put it in that folder, or name another with COMMONS_V35_BAKE_STORE.`);
        return 3;
      }
      copyFileSync(tar, join(scratch, "house.tar"));
      if ((await sha256File(join(scratch, "house.tar"))) !== digest) stop("place-bake", "The stored house bake differs from the revision's checksum", 1);
      untar(scratch, "house.tar", ["built/house", "thin/plates"]);
      if (!full(join(scratch, "built/house/manifest.json")) || !full(join(scratch, "thin/plates/plates.json"))) stop("place-bake", "The stored house bake has no manifest or plates", 1);
      rmSync(mark, { force: true });   // a partial placement must be retried
      // Old tabs may still ask for a file by hash. Publish the new files before their index.
      for (const index of ["built/house/manifest.json", "thin/plates/plates.json"]) {
        const dir = dirname(index);
        mkdirSync(join(web, dir), { recursive: true });
        syncTree(join(scratch, dir), join(web, dir));
        renameSync(join(scratch, index), join(web, index));
      }
      copyFileSync(join(here, "bake.sha256"), join(scratch, "placed"));
      renameSync(join(scratch, "placed"), mark);
      return 0;
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  } finally { unlock(); }
}

/** A tar with the figures at its top level, placed beside the bodies.json that names them. Only plain .glb and .vrm files. */
async function placeFigures(dirIn: string, store: string): Promise<0 | 3> {
  const dir = realpathSync(dirIn);
  const digest = readFileSync(join(dir, "figures.sha256"), "utf8").split(/\s/)[0]!;
  if (!/^[0-9a-f]{64}$/.test(digest)) stop("place-figures", `Invalid figures checksum in ${join(dir, "figures.sha256")}`, 1);
  try { if (readFileSync(join(dir, "figures.sha256")).equals(readFileSync(join(dir, ".figures-placed")))) return 0; } catch { /* not placed yet */ }
  const scratch = mkdtempSync(join(dir, ".placing-figures."));
  try {
    const tar = join(store, `${digest}.tar`);
    if (!existsSync(tar)) {
      console.error(`These figures aren't here yet: ${tar}. It is one of the release's files; put it in that folder, or name another with COMMONS_V35_BAKE_STORE.`);
      return 3;
    }
    copyFileSync(tar, join(scratch, "figures.tar"));
    if ((await sha256File(join(scratch, "figures.tar"))) !== digest) stop("place-figures", "The stored figures differ from the folder's checksum", 1);
    mkdirSync(join(scratch, "out"));
    untar(join(scratch, "out"), join("..", "figures.tar"), [], ["-m"]);
    rmSync(join(dir, ".figures-placed"), { force: true });   // a partial placement must be retried
    let placed = 0;
    for (const n of readdirSync(join(scratch, "out"))) {
      if (!/\.(glb|vrm)$/.test(n)) continue;
      const st = lstatSync(join(scratch, "out", n));
      if (!st.isFile() || st.isSymbolicLink()) continue;
      renameSync(join(scratch, "out", n), join(dir, n)); placed++;
    }
    if (!placed) stop("place-figures", "The stored figures tar has no .glb or .vrm at its top level", 1);
    copyFileSync(join(dir, "figures.sha256"), join(scratch, "placed"));
    renameSync(join(scratch, "placed"), join(dir, ".figures-placed"));
    return 0;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

/** Unpack with the system's tar, from inside the folder (relative names only, so no drive letter is read as a host). */
function untar(cwd: string, archive: string, members: string[], extra: string[] = []) {
  const r = spawnSync(TAR, ["--no-same-owner", "--no-same-permissions", ...extra, "-xf", archive, ...members], { cwd, stdio: ["ignore", "ignore", "pipe"] });
  if (r.error || r.status !== 0) stop("place", `tar couldn't unpack ${basename(archive)}: ${r.error?.message ?? r.stderr?.toString().trim()}`, 1);
}

/** rsync -r --checksum --delay-updates --exclude='*.json': every file that differs is copied beside itself first, then all are moved in. */
function syncTree(from: string, to: string) {
  const moves: [string, string][] = [];
  const walk = (a: string, b: string) => {
    for (const n of readdirSync(a)) {
      const src = join(a, n), dst = join(b, n), st = lstatSync(src);
      if (st.isDirectory()) { mkdirSync(dst, { recursive: true }); walk(src, dst); continue; }
      if (!st.isFile() || n.endsWith(".json")) continue;
      try { if (statSync(dst).size === st.size && readFileSync(dst).equals(readFileSync(src))) continue; } catch { /* new */ }
      const tmp = join(b, `.~tmp~${n}`);
      copyFileSync(src, tmp); moves.push([tmp, dst]);
    }
  };
  walk(from, to);
  for (const [tmp, dst] of moves) renameSync(tmp, dst);
}

/** One placer at a time per folder: a file made only if it doesn't exist, holding its maker's pid (a dead maker's lock is taken over). */
async function lock(file: string): Promise<() => void> {
  for (let i = 0; ; i++) {
    try { writeFileSync(file, String(process.pid), { flag: "wx" }); return () => { try { unlinkSync(file); } catch { /* gone */ } }; }
    catch (e: any) {
      if (e?.code !== "EEXIST") throw e;
      const holder = readPid(file);
      if (holder !== null && !alive(holder)) { try { unlinkSync(file); } catch { /* another took it first */ } continue; }
      if (i > 2400) stop("place", `${file} has been held for ten minutes by pid ${holder}; if nothing is placing pictures, remove it`, 1);
      await sleep(250);
    }
  }
}

// ───────────────────────────── the world alone (sandbox.sh) ─────────────────────────────

const DEFAULT_PAIR = "jo:Jo:human:commons/porch,ellis:Ellis:agent:commons/middle";

/**
 * Who is in this house, written once, the first time: COMMONS_SANDBOX_CAST="name:Display:kind[:room/spot],..." (kind is human or
 * agent; room/spot is where they stand first). Their throwaway tokens (0600), the principals, where each stands or arrives, and the
 * house file the engines and the page read, which keeps the rooms of the checkout's own and names the cast.
 */
export async function writeSandboxCast(sb: string, root: string, castText: string | undefined, placePatch?: HousePlacePatch) {
  const names = (castText || DEFAULT_PAIR).split(",").map((s) => s.trim().split(":"));
  for (const n of names) if (n.length < 3 || n.length > 4 || !/^[a-z][a-z0-9-]*$/.test(n[0]!) || !["human", "agent"].includes(n[2]!))
    stop("sandbox", "a cast entry is name:Display:kind[:room/spot], kind human or agent; got " + n.join(":"), 2);
  const tokens: Record<string, string> = {}, principals: unknown[] = [], homes: Record<string, string> = {}, arrive: Record<string, string> = {};
  // An agent of the cast lives here: it stands at its home, asleep, until its first step. A person comes and goes: no body in the
  // world until they come in, and none once they have gone still (interaction/whereabouts.ts). A person of the cast arrives at
  // their own front door; a visitor-<n> by the front footbridge. Either may name another place in their entry.
  for (const [name, , kind, home] of names) {
    if (/^visitor-[0-9]+$/.test(name!)) arrive[name!] = home || "grounds/front-footbridge";
    else if (kind === "human") arrive[name!] = home || "commons/porch";
    else homes[name!] = home || "commons/middle";
  }
  await Bun.write(join(sb, "homes.json"), JSON.stringify({ about: "Where each agent of this sandbox cast stands before its first step (homes), and where each person arrives when they come in (arrive).", homes, arrive }, null, 1));
  for (const [name, display, kind] of names) {
    const token = crypto.randomUUID() + crypto.randomUUID();
    tokens[name!] = token;
    const sha = new Bun.CryptoHasher("sha256").update(token).digest("hex");
    principals.push({ id: `${kind}:${name}`, name, display_name: display, kind, token_sha256: sha });
  }
  const house = await Bun.file(join(root, "engine/house.json")).json();
  // A cast name visitor-<n> is a visitor, never household (tools/door.ts gives one to each browser that comes with nothing).
  const kin = names.filter((n) => !/^visitor-[0-9]+$/.test(n[0]!));
  const agents = kin.filter((n) => n[2] === "agent").map((n) => n[0]), humans = kin.filter((n) => n[2] === "human").map((n) => n[0]);
  // The house file keepers carry over for the names this cast has (a room the file gives to Ellis is kept by Ellis here too), and only those.
  const cast = new Set(kin.map((n) => n[0]));
  const rooms = Object.fromEntries(Object.entries((house.household && house.household.rooms) || {})
    .map(([room, r]: [string, any]) => [room, { keeper: ((r && Array.isArray(r.keeper)) ? r.keeper : []).filter((k: string) => cast.has(k)) }]).filter(([, r]: any) => r.keeper.length));
  const colours = Object.fromEntries(Object.entries((house.household && house.household.colours) || {}).filter(([who, c]) => cast.has(who) && typeof c === "string"));
  // The cast decides who is who; everything else the base household says (where the house stands, its feeds) carries over.
  house.household = { ...(house.household || {}), about: "This sandbox cast, written by tools/sandbox.sh.", siblings: agents, humans, approvers: { resources: humans, irreversible: humans }, rooms, colours };
  if (placePatch?.place) house.household.place = placePatch.place;
  if (placePatch?.feeds) house.household.feeds = { ...(house.household.feeds || {}), ...placePatch.feeds };
  await Bun.write(join(sb, "house.json"), JSON.stringify(house, null, 1));
  await Bun.write(join(sb, "tokens.json"), JSON.stringify(tokens, null, 2));
  await Bun.write(join(sb, "principals.json"), JSON.stringify({ principals }, null, 2));
  if (!WIN) {
    chmodSync(join(sb, "tokens.json"), 0o600);
    for (const f of ["house.json", "principals.json", "homes.json"]) closeToOthers(join(sb, f));   // who lives here and who may sign in: nobody else writes them, whatever the umask
  }
}

/** Rooms the base house has gained since this house was made (its file is written once, and is the household's own after that): added at the
 *  end, as the base has them. Nothing the household has written is touched. */
export function addNewRooms(houseFile: string, baseFile: string): string[] {
  const own = JSON.parse(readFileSync(houseFile, "utf8")), base = JSON.parse(readFileSync(baseFile, "utf8"));
  if (!Array.isArray(own.rooms) || !Array.isArray(base.rooms)) return [];
  const has = new Set(own.rooms.map((r: { id: string }) => r?.id)), fresh = base.rooms.filter((r: { id: string }) => !has.has(r.id));
  if (!fresh.length) return [];
  own.rooms.push(...fresh);
  const tmp = `${houseFile}.new-${process.pid}`, mode = statSync(houseFile).mode & 0o777;
  writeFileSync(tmp, JSON.stringify(own, null, 1), { mode }); if (!WIN) chmodSync(tmp, mode); renameSync(tmp, houseFile);
  return fresh.map((r: { id: string }) => r.id);
}

/** The key the den's voice speaks with (tools/den-voice.ts): one the talk lets say the den's air and do nothing else. Made once. */
function denKey(sb: string): string {
  const file = join(sb, "den-voice.token"), list = join(sb, "principals.json");
  if (!existsSync(file)) writeFileSync(file, crypto.randomUUID() + crypto.randomUUID(), { mode: 0o600 });
  const sha = new Bun.CryptoHasher("sha256").update(readFileSync(file, "utf8").trim()).digest("hex"), all = JSON.parse(readFileSync(list, "utf8"));
  const mine = all.principals.find((p: { id: string }) => p.id === "service:den-voice");
  if (mine?.token_sha256 === sha) return file;
  all.principals = [...all.principals.filter((p: { id: string }) => p.id !== "service:den-voice"), { id: "service:den-voice", name: "den-voice", display_name: "The den", kind: "service", token_sha256: sha, air_for: ["den"] }];
  const tmp = `${list}.new-${process.pid}`, mode = statSync(list).mode & 0o777;
  writeFileSync(tmp, JSON.stringify(all, null, 2), { mode }); if (!WIN) chmodSync(tmp, mode); renameSync(tmp, list);
  return file;
}

/**
 * The house's world (engine/): its own principals with throwaway tokens, and its own port (18897, or COMMONS_SANDBOX_PORT).
 * An installed talk on 18810 is never contacted, and neither is an installed world on 18899. Returns how to start it.
 */
async function sandbox(env: Record<string, string>) {
  const sb = env.COMMONS_SANDBOX_DIR || join(ROOT, "sandbox");
  const port = env.COMMONS_SANDBOX_PORT || "18897";
  if (port === "18899" || port === "18810")
    stop("sandbox", `port ${port} is one of the programs' own, where an installed house runs (18899 the world, 18810 the talk). Pick another: COMMONS_SANDBOX_PORT=<port>`, 2);
  if (env.COMMONS_SANDBOX_WORLD === "off")
    stop("sandbox", "COMMONS_SANDBOX_WORLD=off was the old talk-only engine, and it is gone: this starts the world. The talk is messaging/ (the starter starts both).", 2);
  installIfMissing("engine");
  mkdirSync(sb, { recursive: true });
  let placePatch: HousePlacePatch | undefined;
  if (env.COMMONS_SANDBOX_PLACE) {
    try { placePatch = JSON.parse(env.COMMONS_SANDBOX_PLACE) as HousePlacePatch; } catch { /* ignore malformed override */ }
  }
  if (!existsSync(join(sb, "tokens.json"))) await writeSandboxCast(sb, ROOT, env.COMMONS_SANDBOX_CAST, placePatch);
  else if (existsSync(join(sb, "house.json"))) addNewRooms(join(sb, "house.json"), join(ROOT, "engine/house.json"));
  if (env.COMMONS_WORLD_TELEVISION && existsSync(join(sb, "principals.json"))) denKey(sb);
  // The sandbox keeps a world of its own: the repo's walks, the cast's homes, an empty world.db in a folder only we can write.
  mkdirSync(join(sb, "world"), { recursive: true }); if (!WIN) chmodSync(join(sb, "world"), 0o700);
  const out: Record<string, string> = {
    ...env, COMMONS_HTTP_PORT: port, COMMONS_BIND: "127.0.0.1", COMMONS_PRINCIPALS: join(sb, "principals.json"),
    COMMONS_WORLD_DB: join(sb, "world", "world.db"), COMMONS_WORLD_HOMES: join(sb, "homes.json"),
  };
  if (existsSync(join(sb, "house.json"))) out.COMMONS_HOUSE = join(sb, "house.json");   // who is household here: the cast, not the checkout's own list
  return { cwd: join(ROOT, "engine"), args: ["run", "src/daemon.ts"], env: out };
}

function installIfMissing(d: "engine" | "messaging") {
  if (existsSync(join(ROOT, d, "node_modules"))) return;
  const r = spawnSync(BUN, ["install", "--frozen-lockfile"], { cwd: join(ROOT, d), stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0) stop("trial-house", `fetching the libraries in ${d}/ didn't work`, 1);
}

// ───────────────────────────── the starter (trial-house.sh) ─────────────────────────────

const TRIAL_USAGE = `A trial house: the world, the talk, the page and the door, each on a port of its own with a store of its own, and a made-up cast.
For building and looking. It never contacts a house installed on the programs' own ports (the world on 18899, the talk on
18810, a person's window on 18830), and it keeps nothing in /tmp.

  tools/trial-house.sh up     --dir DIR [--port BASE]    start the four; prints where each is, and how a person and an agent come in
  tools/trial-house.sh key NAME --dir DIR [--port BASE]  a one-time link that makes one browser NAME's (someone of the cast)
  tools/trial-house.sh status --dir DIR                  which of the four are running
  tools/trial-house.sh down   --dir DIR                  stop the four it started (by their recorded process ids, nothing else)

DIR is the trial's own state, outside this checkout and under your own home. BASE (default 18890) is the world's port; the talk is
BASE+1, the one-person page BASE+2, and the door BASE+3. The door (tools/door.ts) is the page for many people at once: a browser
that comes with nothing is a visitor, and someone of the cast comes in once by a link from "key".
Who is in it: COMMONS_SANDBOX_CAST (tools/sandbox.sh). Left unset, it is Jo, a person on the porch, Ellis, an agent on the rug, and
twelve visitors' places (visitor-1 to visitor-12: guests, who have no body in the world until a browser comes in as one).`;

const SERVICES = ["world", "talk", "page", "door"] as const;
type Service = (typeof SERVICES)[number];

/** A folder that looks like someone's home (what a home holds): the house closes its folder to others, so it is never one. */
function looksLikeHome(dir: string) {
  const has = (n: string) => existsSync(join(dir, n));
  return has(".bashrc") || has(".profile") || has(".config") || has(".ssh") || (WIN && (has("NTUSER.DAT") || has("AppData"))) || (platform() === "darwin" && has("Library"));
}
/** Above every home: the top of a drive, or the folder the homes are in (/home, /Users, C:\Users), or /root. */
function aboveHomes(dir: string) {
  return samePath(parse(dir).root, dir) || samePath(dirname(realpathM(HOME)), dir) || ["/home", "/root", "/Users"].includes(dir);
}

async function trial(argv: string[]) {
  const T = "trial-house";
  const cmd = argv.shift() ?? "";
  let who = ""; if (cmd === "key") who = argv.shift() ?? "";
  let dirArg = "", baseArg = "18890";
  while (argv.length) {
    const a = argv.shift()!;
    if (a === "--dir") dirArg = argv.shift() ?? ""; else if (a === "--port") baseArg = argv.shift() ?? "";
    else stop(T, `don't know '${a}'`, 2);
  }
  if (!cmd || !dirArg) { console.error(TRIAL_USAGE); throw new Stop("", 2); }
  const DIR = realpathM(dirArg);
  if (!WIN && ["/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp"].some((t) => DIR === t || DIR.startsWith(t + "/")))
    stop(T, `not in ${DIR}: a trial house keeps many files open, and a shared /tmp can run out of them. Use a folder under your home.`, 2);
  if (inside(DIR, ROOT)) stop(T, `${DIR} is inside this checkout; a running house would write into the tree. Use a folder outside it.`, 2);
  if (!/^[0-9]+$/.test(baseArg)) stop(T, "--port wants a number", 2);
  // The house's folder is made closed, so it must be the house's own: never a home itself or a folder above one, and never a
  // folder that looks like a home. (The starter's own tests set HOME to the house's folder, so HOME can't say.)
  if (aboveHomes(DIR)) stop(T, `${DIR} is above every home; a house needs a folder of its own, e.g. --dir ~/my-house.`, 2);
  if (cmd === "up" && looksLikeHome(DIR)) stop(T, `${DIR} looks like a home (it has a .bashrc, .profile, .config or .ssh); a house needs a folder of its own, e.g. --dir ~/my-house.`, 2);
  // The room rule is always on in this house: asking for it off is refused here, before anything is made or started.
  const rule = process.env.TRIAL_ROOM_RULE ?? "on";
  if (cmd === "up" && rule !== "on")
    stop(T, `the room rule stays on in this house. A seat hears the room its body stands in; with the rule off it would go on hearing a room it has walked out of. (TRIAL_ROOM_RULE=${rule} refused)`, 2);
  const BASE = Number(baseArg), WORLD = BASE, TALK = BASE + 1, PAGE = BASE + 2, DOOR = BASE + 3;
  for (const p of [WORLD, TALK, PAGE, DOOR]) if ([18810, 18899, 18830].includes(p))
    stop(T, `port ${p} is one of the programs' own (18810 the talk, 18899 the world, 18830 a person's window), where an installed house runs. Pick another --port.`, 2);

  const pidFile = (s: Service) => join(DIR, `${s}.pid`);
  const belongs = (pid: number, file: string) => belongsTo(DIR, pid, file);
  const running = (s: Service) => { const p = readPid(pidFile(s)); return p !== null && alive(p) && belongs(p, pidFile(s)); };
  // Closed to others: the folder itself, and only what the starter makes inside it, never anything else that may be there.
  const closeOwn = () => {
    closeToOthers(DIR);
    for (const x of ["world", "talk", "empty", "asks", "shown", "cards", "standing", "while-out"]) closeToOthers(join(DIR, x), true);
    for (const n of existsSync(DIR) ? readdirSync(DIR) : []) if (/\.(pid|log)$/.test(n) || n === "while-out-seen.json") closeToOthers(join(DIR, n));
  };

  switch (cmd) {
    case "key": {
      if (!who) stop(T, "key wants a name of the cast, e.g. key jo", 2);
      if (!running("door")) stop(T, `the door isn't running from ${DIR}. Run 'up' first.`, 2);
      const r = spawnSync(BUN, ["tools/door.ts", "key", who, "--dir", DIR, "--port", String(DOOR)], { cwd: ROOT, env: baseEnv(), stdio: "inherit" });
      throw new Stop("", r.status ?? 1);
    }
    case "status":
      for (const s of SERVICES) say(running(s) ? `${s}: running (pid ${readPid(pidFile(s))})` : `${s}: not running`);
      return;
    case "down":
      for (const s of ["door", "page", "talk", "world"] as Service[]) {
        const pid = readPid(pidFile(s));
        if (pid !== null && running(s)) {
          killTree(pid);   // the service's own session, so its children go with it
          for (let i = 0; i < 20 && alive(pid); i++) await sleep(250);
          if (alive(pid)) console.error(`${s}: still running after 5 s (pid ${pid}); left as it is`); else say(`${s}: stopped`);
        } else if (pid !== null && alive(pid)) say(`${s}: wasn't running (its old pid now belongs to another program, which was left alone)`);
        else if (pid !== null && groupOf(pid).some((p) => belongs(p, pidFile(s)))) {   // it ended and left what it had started
          killTree(pid);
          for (let i = 0; i < 20 && groupOf(pid).length; i++) await sleep(250);
          if (groupOf(pid).length) console.error(`${s}: what it had started is still running after 5 s; left as it is`); else say(`${s}: had ended by itself; what it had started is stopped`);
        }
        else say(`${s}: wasn't running`);
        rmSync(pidFile(s), { force: true });
      }
      return;
    case "up":
      break;
    default:
      stop(T, "up, status or down", 2);
  }

  for (const s of SERVICES) if (running(s)) stop(T, `${s} is already running from ${DIR} (pid ${readPid(pidFile(s))}). Run 'down' first.`, 2);
  for (const p of [WORLD, TALK, PAGE, DOOR]) if (await listening(p)) stop(T, `something is already listening on ${p}. Pick another --port.`, 2);

  // The house's pictures are too big for git. Each is an archive named by its checksum, and the tree carries the checksums: the
  // drawn house (home/bake.sha256), the lake's craft and the avatars (a figures.sha256 in each folder). All of them are looked for
  // in one folder, COMMONS_V35_BAKE_STORE or ~/.commons/art, before any service starts. A house whose pictures haven't arrived
  // still starts: its world, its talk and both doors work, and what is missing is said below. An archive that is there and wrong
  // stops everything.
  const ART = process.env.COMMONS_V35_BAKE_STORE || join(HOME, ".commons", "art");
  const missing: string[] = [];
  const twelve = (f: string) => readFileSync(f, "utf8").slice(0, 12);
  if (existsSync(join(ROOT, "home/bake.sha256")) && (await placeBake(ART)) === 3) missing.push(`the drawn house (${twelve(join(ROOT, "home/bake.sha256"))}….tar)`);
  for (const d of ["craft", "avatars"]) {
    const pin = join(ROOT, "home/web/built", d, "figures.sha256");
    if (existsSync(pin) && (await placeFigures(join(ROOT, "home/web/built", d), ART)) === 3) missing.push(`the ${d} (${twelve(pin)}….tar)`);
  }

  // The trial's own folders can be written by nobody but their owner: the world won't keep its state under a folder someone else
  // could write, and a shell whose umask is 002 (many are) makes them group-writable. Only these folders, by name.
  for (const d of ["world", "talk", "asks/open", "asks/answered", "asks/closed", "empty/seats", "empty/rooms", "empty/paper", "shown", "cards", "standing", "while-out/items"])
    mkdirSync(join(DIR, d), { recursive: true });
  closeOwn();
  // What is said in the talk, whispers too, and what the world keeps are the trial's own: closed to everyone else.
  if (!WIN) { chmodSync(join(DIR, "talk"), 0o700); chmodSync(join(DIR, "world"), 0o700); }
  installIfMissing("messaging");

  // Each service starts from an EMPTY environment: a seat's own COMMONS_WORLD_TOKEN would outrank the trial's token file, and an
  // inherited COMMONS_WORLD_WHEREABOUTS would have the trial's world write where the live one does. Only what is named here goes in:
  // the runtime's needs, the trial's own settings, and the few choices a caller may make on purpose (the list below).
  const KEEP = baseEnv();
  let castText = process.env.COMMONS_SANDBOX_CAST ?? "";
  if (!castText) {   // the first card's two, and twelve places for whoever arrives with nothing (a place is given once and never shared: tools/door.ts)
    castText = DEFAULT_PAIR;
    for (let n = 1; n <= 12; n++) castText += `,visitor-${n}:A visitor:human`;
  }
  KEEP.COMMONS_SANDBOX_CAST = castText;
  for (const v of ["COMMONS_SANDBOX_WORLD", "COMMONS_SANDBOX_PLACE", "COMMONS_HOUSEHOLD_AVATARS", "COMMONS_WORLD_WIND", "COMMONS_WORLD_FOG", "COMMONS_WORLD_RIVER", "COMMONS_WORLD_LAKE_FIXES",
    "COMMONS_WORLD_LAKE_KERNEL", "COMMONS_WORLD_LAKE_RUN", "COMMONS_WORLD_LAKE_DOOR", "COMMONS_WORLD_GROUND_PACK", "COMMONS_WORLD_CINDER", "COMMONS_WORLD_FAR_EYE", "COMMONS_WORLD_TELEVISION", "COMMONS_WORLD_TELEVISION_DIAL", "TV_HOME", "TV_SETTINGS"])
    if (process.env[v]) KEEP[v] = process.env[v]!;
  KEEP.COMMONS_WORLD_CINDER ??= "seed";   // the house has its cat; COMMONS_WORLD_CINDER=off starts one without her
  // The far eye looks at the real sky over the house (tools/far-eye/README.md): it's on unless it's told `off`, and it asks nobody anything
  // until the house has a place. Its readings are this house's own.
  KEEP.COMMONS_WORLD_FAR_EYE ??= join(ROOT, "tools", "far-eye", "telescope");
  KEEP.FAR_EYE_DIR = join(DIR, "far-eye");
  // The lake's boats: their engine ships with the house (engine/lake/) and starts with the world, in a folder of its own beside the
  // rest of what this house keeps. COMMONS_WORLD_LAKE=off leaves the lake still; naming another kernel puts that one in its place.
  if (process.env.COMMONS_WORLD_LAKE !== "off" && !KEEP.COMMONS_WORLD_LAKE_KERNEL) {
    const python = findPython();
    if (python) {
      const run = join(DIR, "lake");
      mkdirSync(run, { recursive: true });
      if (!WIN) chmodSync(run, 0o700);
      KEEP.COMMONS_WORLD_LAKE_KERNEL = JSON.stringify([...python, "-I", join(ROOT, "engine/lake/kernel.py")]);
      KEEP.COMMONS_WORLD_LAKE_RUN = run;
    }
  }
  // The room rule is on here, both halves (the human behind this repository: "You must be in the workshop to read workshop messages,
  // full stop, no teleport peeking"; and, their condition on keeping the chat apart: "the walk-to-a-room requirement"): the world
  // publishes where each body stands into DIR/standing (engine/src/world/standing.ts), and the talk reads it there (room-gate.ts).
  const RULE = { COMMONS_STANDING_DIR: join(DIR, "standing") };
  // The talk is told where the world is, so a word wakes its speaker and an agent's join walks the body there a room at a time.
  // TRIAL_JOIN_WALKS=off leaves the talk without the world: for a test of the old chat join.
  const ASKS_WORLD: Record<string, string> = process.env.TRIAL_JOIN_WALKS === "off" ? {} : { COMMONS_WORLD_URL: `http://127.0.0.1:${WORLD}`, COMMONS_JOIN_DOOR: join(ROOT, "tools/come-in.ts") };

  // 1. the world: the engine with a world of its own (the cast, their tokens and their homes are written the first time)
  const world = await sandbox({ ...KEEP, COMMONS_SANDBOX_DIR: join(DIR, "world"), COMMONS_SANDBOX_PORT: String(WORLD), COMMONS_WORLD_STANDING: join(DIR, "standing") });
  startService(DIR, "world", world.cwd, world.args, world.env);
  if (!(await waitFor(WORLD))) stop(T, `the world didn't come up; see ${join(DIR, "world.log")}`, 1);

  // The rooms' table the room rule reads, asked of the house's one door (interaction/base-house.ts), from the same empty environment.
  const rooms = spawnSync(BUN, ["interaction/base-house.ts", "rooms"], { cwd: ROOT, env: KEEP, stdio: ["ignore", "pipe", "inherit"] });
  const ROOMS = rooms.status === 0 ? rooms.stdout.toString().trim() : "";
  if (!ROOMS) stop(T, "the house's door didn't say where the rooms' table is", 1);

  // 2. the talk: the messaging engine, with the same cast and an empty store; every path an installed house would use pointed somewhere empty
  startService(DIR, "talk", join(ROOT, "messaging"), ["run", "engine/src/daemon.ts"], {
    ...KEEP, COMMONS_DB: join(DIR, "talk/commons.db"), COMMONS_HTTP_PORT: String(TALK), COMMONS_BIND: "127.0.0.1",
    COMMONS_PRINCIPALS: join(DIR, "world/principals.json"), COMMONS_HOUSE: join(DIR, "world/house.json"), COMMONS_GLANCE: "http://127.0.0.1:9/none",
    COMMONS_YARD: join(DIR, "empty/yard.md"), COMMONS_ROOM_SENSE: join(DIR, "empty/rooms"), COMMONS_PAPER_DIR: join(DIR, "empty/paper"),
    COMMONS_WINDOW_SHELF: join(DIR, "empty/window-shelf.jsonl"), COMMONS_QUIET_WINDOWS: join(DIR, "empty/world-windows.jsonl"),
    COMMONS_SEATS: join(DIR, "empty/seats"), COMMONS_ASKS: join(DIR, "asks"),
    COMMONS_WHILE_OUT: join(DIR, "while-out"), COMMONS_CARDS_DIR: join(DIR, "cards"), ...RULE, ...ASKS_WORLD, COMMONS_ROOMS: ROOMS,
    COMMONS_LOGS: join(DIR, "talk/logs"),
  });
  if (!(await waitFor(TALK))) stop(T, `the talk didn't come up; see ${join(DIR, "talk.log")}`, 1);

  // 3. the page: the window, as the cast's first person, serving this checkout's page against the trial's world and talk. Its
  // "while you were out" is the trial's own store and mark, never the household's.
  const houseFile = await Bun.file(join(DIR, "world/house.json")).json().catch(() => null);
  const PERSON: string = houseFile?.household?.humans?.[0] ?? "";
  let PAGE_AS = process.env.WINDOW_AS || PERSON;
  if (!PAGE_AS) PAGE_AS = Object.keys(await Bun.file(join(DIR, "world/tokens.json")).json())[0] ?? "";   // no person in this house: the cast's first
  startService(DIR, "page", ROOT, ["tools/window.ts", "--page", join(ROOT, "home"), "--port", String(PAGE)], {
    ...KEEP, COMMONS_WORLD_URL: `http://127.0.0.1:${WORLD}`, COMMONS_WORLD_TOKENS: join(DIR, "world/tokens.json"), COMMONS_CHAT_URL: `http://127.0.0.1:${TALK}`,
    WINDOW_AS: PAGE_AS, COMMONS_HOUSE: join(DIR, "world/house.json"), COMMONS_ASKS: join(DIR, "asks"), COMMONS_SHOWN_DIR: join(DIR, "shown"),
    COMMONS_CARDS_DIR: join(DIR, "cards"), COMMONS_WHILE_OUT: join(DIR, "while-out"), COMMONS_WHILE_OUT_SEEN: join(DIR, "while-out-seen.json"),
  });
  if (!(await waitFor(PAGE))) stop(T, `the page didn't come up; see ${join(DIR, "page.log")}`, 1);

  // 4. the door: the page for many people at once, each browser its own someone (tools/door.ts)
  startService(DIR, "door", ROOT, ["tools/door.ts", "serve", "--dir", DIR, "--port", String(DOOR)], {
    ...KEEP, COMMONS_WORLD_URL: `http://127.0.0.1:${WORLD}`, COMMONS_CHAT_URL: `http://127.0.0.1:${TALK}`,
    COMMONS_HOUSE: join(DIR, "world/house.json"), COMMONS_CARDS_DIR: join(DIR, "cards"),
    ...(KEEP.COMMONS_WORLD_TELEVISION ? { COMMONS_DEN_TOKEN_FILE: join(DIR, "world/den-voice.token") } : {}),   // with a set in it, the den has a voice (tools/den-voice.ts)
  });
  if (!(await waitFor(DOOR))) stop(T, `the door didn't come up; see ${join(DIR, "door.log")}`, 1);

  // Once more, now that everything is up: what the services and their logs and pid files made since the first closing.
  closeOwn();
  const SH = WIN ? "bun tools/house.ts trial" : "tools/trial-house.sh";
  say(`The trial house is up, from ${ROOT}, state in ${DIR}`);
  if (missing.length) say(`  PICTURES NOT HERE YET  ${missing.join(", ")}. The house runs without them; the page can't draw what is missing. Put the release's files in ${ART} and start it again.`);
  const BE = PERSON ? `To be ${PERSON[0]!.toUpperCase()}${PERSON.slice(1)}: ${SH} key ${PERSON} --dir ${DIR} --port ${BASE}` : "This cast has no person to be.";
  say(`  COME IN AS A PERSON   http://127.0.0.1:${DOOR}/   a browser with nothing is a visitor. ${BE}`);
  say(`  COME IN AS AN AGENT   COMMONS_WORLD_URL=http://127.0.0.1:${WORLD} COMMONS_CHAT_URL=http://127.0.0.1:${TALK} COMMONS_HOUSE=${join(DIR, "world/house.json")} COMMONS_TOKEN_FILE=<a file holding one cast member's token> bun run engine/src/agent-door.ts   (a stdio MCP server: house.look, house.go, house.whisper, ...)`);
  say(`  the world  http://127.0.0.1:${WORLD}   (an agent walks it: COMMONS_WORLD_URL=http://127.0.0.1:${WORLD} COMMONS_WORLD_TOKENS=${join(DIR, "world/tokens.json")} WALK_MODE=resident bun tools/visit.ts --as <name>)`);
  say(`  the talk   http://127.0.0.1:${TALK}`);
  say(`  the one-person page   http://127.0.0.1:${PAGE}/built/index.html   (as ${PAGE_AS})`);
  say(`  ADD A THING OF YOUR OWN   write ${join(DIR, "world/things.json")} as { "things": [ { "id": "commons/bootjack", "kind": "bootjack", "name": "A bootjack", "room": "commons", "at": [-9.2, -3.1] } ] }   (docs/things.md)`);
  const principals = (await Bun.file(join(DIR, "world/principals.json")).json()).principals as { id: string }[];
  say(`  the cast   ${principals.map((x) => x.id).join(", ")}`);
  say(`Stop it: ${SH} down --dir ${DIR}`);
}

/**
 * One service, detached in a session (a process group) of its own: its pid is the service's, nothing of the caller's stays open,
 * and "down" can stop the whole group (the window starts a second process of its own). Its words go to DIR/<name>.log.
 */
function startService(DIR: string, name: Service, cwd: string, args: string[], env: Record<string, string>) {
  const log = openSync(join(DIR, `${name}.log`), "w");
  try {
    const child = spawn(BUN, args, { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", log, log] });
    if (!child.pid) stop("trial-house", `the ${name} couldn't be started`, 1);
    writeFileSync(join(DIR, `${name}.pid`), `${child.pid}\n`);
    child.unref();
  } finally { closeSync(log); }
}

/** The process and everything it started: its group on Linux and a Mac, its tree on Windows. */
function killTree(pid: number) {
  if (WIN) { spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); return; }
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ } }
}

/**
 * Is this process the house in `dir`'s own? A pid file is only a claim: after a restart of the machine its number can belong to
 * anything. A process is this house's only if it was started after the machine was, and (where the system shows it) its own
 * environment points into this house's folder (each of the four is started with one), or else it is a Bun. So status, up and down
 * never take a stranger for it.
 */
function belongsTo(dir: string, pid: number, file: string) {
  try { if (statSync(file).mtimeMs < Date.now() - uptime() * 1000) return false; } catch { return false; }
  if (platform() === "linux") {
    const from = [dir, movedFrom(dir)].filter(Boolean);   // a house moved while it was open still runs from where it was
    try { return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").some((kv) => from.some((d) => kv.includes(`=${d}/`))); }
    catch { return false; }
  }
  return isBun(pid);
}

/**
 * Which folder a house was last opened in: its path and the folder's own number on the disk, kept in its marker file (.house) and
 * written at each start. A copy carries the marker of the house it came from, so neither fits: it would knock on the other's
 * ports with the other's keys, and has to take ports of its own before anyone speaks through it. A house moved on one disk keeps
 * its number, and one put back where it was keeps its path; both are still themselves. A house last opened by an earlier version
 * has an empty marker, which says nothing either way.
 */
const folderNumber = (dir: string) => { try { return String(statSync(dir, { bigint: true }).ino); } catch { return ""; } };
const markFolder = (dir: string) => writeFileSync(join(dir, ".house"), `path=${dir}\nino=${folderNumber(dir)}\n`);
function folderMark(dir: string) {
  let m = ""; try { m = readFileSync(join(dir, ".house"), "utf8"); } catch { /* none */ }
  return { path: m.match(/^path=(.+)$/m)?.[1] ?? "", ino: m.match(/^ino=([1-9][0-9]*)$/m)?.[1] ?? "" };
}
const isCopy = (dir: string) => { const m = folderMark(dir); return !!m.path && !!m.ino && m.path !== dir && m.ino !== folderNumber(dir); };
const movedFrom = (dir: string) => { const m = folderMark(dir); return m.path && m.path !== dir && m.ino === folderNumber(dir) ? m.path : ""; };

/** Who is still in the group this pid led, whether or not it is there itself. (Windows has no groups.) */
function groupOf(pid: number): number[] {
  if (WIN) return [];
  const r = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" });
  return (r.stdout ?? "").split("\n").map((l) => l.trim().split(/\s+/)).filter(([, g, stat]) => Number(g) === pid && !stat?.startsWith("Z")).map(([p]) => Number(p));
}

/** Is this pid a Bun? (Where the system doesn't show a process's environment: a Mac, Windows.) */
function isBun(pid: number) {
  if (WIN) {
    const r = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
    return /^"bun(\.exe)?"/i.test(r.stdout?.trim() ?? "");
  }
  const r = spawnSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" });
  return basename(r.stdout?.trim() ?? "") === "bun";
}

// ───────────────────────────── ./house ─────────────────────────────

async function house(argv: string[]) {
  const H = "house";
  let CMD = "start";
  if (argv.length && !argv[0]!.startsWith("--")) CMD = argv.shift()!;
  let EXAMPLE = false, dirArg = "", PORT = "", KIND = "";
  const ARGS: string[] = [];
  while (argv.length) {
    const a = argv.shift()!;
    if (a === "--example") EXAMPLE = true;
    else if (a === "--dir") dirArg = argv.shift() ?? "";
    else if (a === "--port") PORT = argv.shift() ?? "";
    else if (a === "--person") KIND = "person";
    else if (a === "--agent") KIND = "agent";
    else if (a === "--help" && CMD === "start") CMD = "help";   // ./house --help is a question, never a start
    else ARGS.push(a);
  }
  if (["help", "-h", "--help"].includes(CMD)) {
    const text = readFileSync(import.meta.path, "utf8").split("\n");
    say(text.slice(text.findIndex((l) => l.includes("Your house: start it")), text.findIndex((l) => l.includes("--example a separate")) + 1).map((l) => l.replace(/^ \* ?/, "")).join("\n").replaceAll("./house", ME));
    return;
  }
  const defaultDir = join(HOME, "commons-house");
  if (!dirArg) dirArg = defaultDir;
  if (EXAMPLE && samePath(realpathM(dirArg), realpathM(defaultDir))) dirArg = join(HOME, "commons-house-example");
  const DIR = realpathM(dirArg);
  const CONF = join(DIR, "house.conf");
  const home = realpathM(HOME);
  // Its own folder, never a home or one above it, and never a folder holding other things: the house closes its folder to others.
  if (samePath(DIR, home) || aboveHomes(DIR)) stop(H, `${DIR} is a home or above one; give the house a folder of its own, e.g. --dir ~/my-house.`);
  if (inside(home, DIR)) stop(H, `${DIR} holds your home; give the house a folder of its own.`);
  const defaultBase = EXAMPLE ? 18890 : 18880;
  /** What a command printed here needs so that it means this house and not another: nothing at all, for a house where one usually is. */
  const AT = (EXAMPLE ? " --example" : "") + (samePath(DIR, realpathM(join(HOME, EXAMPLE ? "commons-house-example" : "commons-house"))) ? "" : ` --dir ${/^[\w./\\:~-]+$/.test(DIR) ? DIR : JSON.stringify(DIR)}`);

  /** What this machine needs, said in one line each, before anything is made. */
  const need = () => {
    const [maj, min] = Bun.version.split(".").map(Number);
    if (maj! < 1 || (maj === 1 && min! < 4)) stop(H, `this needs Bun 1.4 or later; this machine has ${Bun.version}. Update it with: bun upgrade`);
    // A Python that runs, asked the way the house asks (interaction/python.ts): a name on the PATH isn't enough, since Windows
    // ships a python3 that only opens the Store and a Mac's /usr/bin/python3 may only offer to install itself.
    if (!findPython()) stop(H, WIN
      ? "this needs Python 3 (the house works out its living things and the lake's water with it), and none here runs. Install it from python.org, or with: winget install Python.Python.3.12"
      : "this needs Python 3 (the house works out its living things and the lake's water with it), and none here runs. Install it with your system's packages, e.g. sudo apt install python3 or sudo dnf install python3; on a Mac, xcode-select --install.");
    if (WIN) {
      if (!existsSync(TAR)) stop(H, `this needs Windows' own tar (${TAR}), which comes with Windows 10 and later.`);
    } else {
      if (!Bun.which("tar")) stop(H, "this needs 'tar', and it isn't installed. Install it with your system's packages (it is in most systems' base set).");
    }
  };

  const conf = () => { try { return readFileSync(CONF, "utf8"); } catch { return null; } };
  const savedPort = () => conf()?.match(/^port=([0-9]+)$/m)?.[1] ?? "";
  const base = () => Number(savedPort() || PORT || defaultBase);
  const WORLD_URL = () => `http://127.0.0.1:${base()}`, TALK_URL = () => `http://127.0.0.1:${base() + 1}`;
  const DOOR_URL = () => `http://127.0.0.1:${base() + 3}/`;
  const portsOf = (b: number) => [b, b + 1, b + 2, b + 3];
  const running = (s: Service) => { const f = join(DIR, `${s}.pid`), p = readPid(f); return p !== null && alive(p) && belongsTo(DIR, p, f); };
  const isOpen = () => !isCopy(DIR) && SERVICES.every(running);
  /** Is this part of the house still there, or something it started? */
  const ours = (s: Service) => { const f = join(DIR, `${s}.pid`), p = readPid(f); return p !== null && [p, ...groupOf(p)].some((x) => alive(x) && belongsTo(DIR, x, f)); };
  const made = () => existsSync(join(DIR, "world", "tokens.json"));
  /** A house moved while it was open runs on from the folder it left, so nothing is said to it from here until it has been stopped. */
  const notElsewhere = () => { if (movedFrom(DIR) && SERVICES.some(ours)) stop(H, `this house was moved while it was open, and it is still running from ${movedFrom(DIR)}. ${ME} stop${AT}, then ${ME}${AT}, opens it here.`); };
  const openedHere = () => {
    if (isCopy(DIR)) stop(H, `this house is a copy that hasn't been opened yet, so it has no ports of its own. Open it with ${ME}${AT} first.`);
    notElsewhere();
  };
  /**
   * Before a word goes to the ports in house.conf: is it this house that answers there? No pid file means it was never started or
   * was stopped, and a pid that is plainly another house's says the same. A pid this can't see (an agent's sandbox may hide it) is
   * not held against it.
   */
  const plainlyClosed = () => !!movedFrom(DIR) || (["world", "talk"] as Service[]).some((s) => { const p = readPid(join(DIR, `${s}.pid`)); return p === null || (alive(p) && !running(s)); });
  const answersHere = async () => {
    openedHere();
    if (plainlyClosed() || !(await listening(base()))) stop(H, `this house isn't open. Start it with ${ME}${AT} first.`);
  };
  const ART = process.env.COMMONS_V35_BAKE_STORE || join(HOME, ".commons", "art");
  let picturesNo = false;

  /** The first free four from the usual start, stepping past the programs' own ports (18810, 18830, 18899). */
  const freePort = async (b: number) => {
    for (let i = 0; i < 40; i++, b += 4) {
      let ok = true;
      for (const p of portsOf(b)) if ([18810, 18830, 18899].includes(p) || (await listening(p))) { ok = false; break; }
      if (ok) return b;
    }
    return null;
  };

  /** The starter, its words kept in a log of this house's. withCast/withPlace: only the first start has them. */
  const starter = (args: string[], log: string, withCast?: string, withPlace?: HousePlacePatch) => {
    const env: Record<string, string | undefined> = { ...process.env, COMMONS_V35_BAKE_STORE: ART };
    for (const [k, v] of Object.entries(feedEnvFromConf(conf()))) if (env[k] === undefined) env[k] = v;
    if (withCast === undefined) delete env.COMMONS_SANDBOX_CAST; else env.COMMONS_SANDBOX_CAST = withCast;
    if (withPlace === undefined) delete env.COMMONS_SANDBOX_PLACE; else env.COMMONS_SANDBOX_PLACE = JSON.stringify(withPlace);
    const fd = openSync(join(DIR, log), "w");
    try {
      return spawnSync(BUN, [import.meta.path, "trial", ...args, "--dir", DIR, "--port", String(base())], { cwd: ROOT, env: env as SpawnSyncOptions["env"], stdio: ["ignore", fd, fd] }).status === 0;
    } finally { closeSync(fd); }
  };
  const firstPerson = () => peopleOf(DIR).find((m) => m.kind === "human")?.id ?? "";
  const displayOf = (id: string) => findMember(DIR, id)?.display ?? id;
  const linkFor = (id: string) => {
    const r = spawnSync(BUN, [import.meta.path, "trial", "key", id, "--dir", DIR, "--port", String(base())], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return r.stdout?.match(/http:\/\/127\.0\.0\.1:[0-9]+\/in\/[A-Za-z0-9_-]+/)?.[0] ?? "";
  };
  /**
   * The person's own window: a link that signs one browser in, once, for 15 minutes (interaction/caller.ts, windowLink). It is
   * printed here and never written to a log. The window's bare address refuses a browser that hasn't signed in, so when no link
   * comes the line says so rather than offering an address that won't open.
   */
  const windowLine = async () => {
    try {
      const caller: any = await import("../interaction/caller.ts");
      if (typeof caller.windowLink === "function") { const l = await caller.windowLink(DIR, base() + 2); if (typeof l === "string" && l) return `${l}   (it opens once, within 15 minutes; ${ME}${AT} again gives a fresh one)`; }
    } catch { /* said below */ }
    return `the window didn't give a sign-in link; what it said is in ${join(DIR, "page.log")}. Run ${ME}${AT} again for a fresh one.`;
  };
  const placeNotice = () => {
    say("  Give a city or coordinates. Leave out street addresses and full postcodes.");
    say("  Open-Meteo receives the city search. A ZIP after a town is checked locally. A ZIP alone goes to Open-Meteo.");
    say("  Coordinates are rounded to 0.1° (about 11 km) before use or storage.");
    say("  This sets the sun and sky. US weather and river lookups use weather.gov and api.waterdata.usgs.gov.");
    say("  The telescope asks adsb.lol for planes and NASA's JPL for planets. See tools/far-eye/README.md for all feeds.");
  };
  /** What was typed; "" for Enter alone; null when there is nobody at a keyboard. (Bun's prompt() gives null for both of those.) */
  const ask = (q: string) => prompt(q.replace(/ $/, "")) ?? (process.stdin.isTTY ? "" : null);

  /**
   * The house's libraries, fetched quietly the first time. A finished install is stamped with its lockfile's checksum: a fetch
   * that failed half way leaves node_modules without the stamp, so the next ./house repairs it.
   */
  const libraries = async () => {
    for (const d of ["engine", "messaging"]) {
      const lock = readdirSync(join(ROOT, d)).filter((n) => n.startsWith("bun.lock")).sort()[0];
      const want = lock ? await sha256File(join(ROOT, d, lock)) : "";
      const stamp = join(ROOT, d, "node_modules", ".house-installed");
      if (want && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === want) continue;
      const fd = openSync(join(DIR, `install-${d}.log`), "w");
      const r = spawnSync(BUN, ["install", "--frozen-lockfile"], { cwd: join(ROOT, d), stdio: ["ignore", fd, fd] });
      closeSync(fd);
      if (r.status !== 0) stop(H, `fetching the house's libraries (${d}) didn't work; what bun said is in ${join(DIR, `install-${d}.log`)}. Run ${ME}${AT} again when you're online.`);
      if (want) writeFileSync(stamp, want + "\n");
    }
  };

  const setConf = (keep: (l: string) => boolean, add?: string) => {
    const c = conf(); if (c === null) return;
    const lines = c.split("\n").filter((l) => l && keep(l)); if (add) lines.push(add);
    writeFileSync(CONF + ".new", lines.join("\n") + "\n"); renameSync(CONF + ".new", CONF);
  };

  /**
   * The pictures: three archives named by their checksums. Asked for only when one is missing; fetched from the one address in
   * tools/art-source, and kept only if it matches the checksum this copy of the house carries.
   */
  const pictures = async (asked = false) => {
    const pins = [join(ROOT, "home/bake.sha256"), join(ROOT, "home/web/built/craft/figures.sha256"), join(ROOT, "home/web/built/avatars/figures.sha256")];
    const missing = pins.filter(existsSync).map((f) => readFileSync(f, "utf8").split(/\s/)[0]!).filter((sha) => !existsSync(join(ART, `${sha}.tar`)));
    if (!missing.length) return;
    // A "no" is remembered: a later start doesn't ask again, and ./house pictures asks when you want them.
    if (!asked && /^pictures=no$/m.test(conf() ?? "")) return;
    // ./house pictures is already the yes; asked twice, an agent with nobody at its keyboard would wait here for good.
    if (asked) say(`Fetching the house's pictures (${missing.length} ${missing.length === 1 ? "file" : "files"}).`);
    const answer = asked ? "y" : ask(`Fetch the house's pictures now? (${missing.length} files) [Y/n] `) ?? "n";
    if (answer && !/^[Yy]/.test(answer)) {
      picturesNo = true; setConf((l) => !l.startsWith("pictures="), "pictures=no");
      say(`The house will start without them, and its page will say what it can't draw. ${ME} pictures${AT} fetches them later.`); return;
    }
    setConf((l) => !l.startsWith("pictures="));
    let src = "";
    try { src = readFileSync(join(ROOT, "tools/art-source"), "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").match(/https:\/\/\S+/)?.[0] ?? ""; } catch { /* none */ }
    if (!src) { say("This copy doesn't know where its pictures are published yet (tools/art-source is empty). The house will start without them."); return; }
    mkdirSync(ART, { recursive: true });
    for (const sha of missing) {
      const part = join(ART, `${sha}.tar.part`);
      try {
        await fetchHttps(`${src.replace(/\/+$/, "")}/${sha}.tar`, part);
        if ((await sha256File(part)) !== sha) throw new Error("checksum");
        renameSync(part, join(ART, `${sha}.tar`));
      } catch {
        rmSync(part, { force: true }); say(`One of the pictures didn't come, or didn't match its checksum (${sha.slice(0, 12)}…). The house will start without it.`);
      }
    }
  };

  /** When a start fails, the reason is one sentence in the service's own log: say it, and what to do, rather than where to look. */
  const whyFailed = () => {
    let line = "", which = "";
    for (const l of SERVICES) {
      let text = ""; try { text = readFileSync(join(DIR, `${l}.log`), "utf8"); } catch { continue; }
      const hit = text.split("\n").find((x) => /won't|refus|cannot|can't|not allowed|in use|error:/i.test(x));
      if (hit) { line = hit.replace(/^[a-z0-9 ]*engine: /, ""); which = l; break; }
    }
    if (line) {
      console.error(`  The ${which} said: ${line}`);
      const folder = line.match(/in this folder: ([^,]*), above /)?.[1];
      if (folder && !WIN) console.error(`  Close it to others with:  chmod go-w ${folder}   and run ${ME}${AT} again.`);
    }
    console.error(`  Everything that happened is in ${join(DIR, "start.log")}${line ? ` and ${join(DIR, `${which}.log`)}` : ""}.`);
  };

  const openLines = async (who: string) => {   // what a person needs, and nothing more
    if (who) { const link = linkFor(who); if (link) say(`  ${displayOf(who)}, open this once to sign in:  ${link}`); }
    say(`  Your own window:  ${await windowLine()}`);
    for (const m of peopleOf(DIR)) if (m.kind === "agent") say(`  To bring ${m.display} in:  ${ME} agent ${m.id}${AT}`);
  };

  /** The one a name means; when it could be more than one, say who, so nobody adds a second of the same person. */
  const memberOrStop = (name: string, notFound: string) => {
    const { one, several } = lookup(DIR, name);
    if (one) return one;
    if (several.length) stop(H, `more than one lives here by that name: ${several.map((m) => `${m.display} (${m.id})`).join(", ")}. Say which by the name in brackets.`);
    return stop(H, notFound);
  };

  switch (CMD) {
    case "start": {
      need();
      notElsewhere();
      if (made() && isOpen()) {
        say("Your house is already open.");
        say(`  The porch:  ${DOOR_URL()}`); say(`  Your own window:  ${await windowLine()}`);
        say(`  Another browser? ${ME} link ${firstPerson()}${AT}`);
        return;
      }
      // The folder is marked as this house's the moment it is made, before any log is written in it, so a first start that stops
      // half way (no name given, an install that failed) can simply be run again.
      if (existsSync(DIR) && readdirSync(DIR).length && !existsSync(join(DIR, "world")) && !existsSync(CONF) && !existsSync(join(DIR, ".house")))
        stop(H, `${DIR} already holds other things. Give the house an empty or new folder: ${ME} --dir ~/my-house`);
      // Whose ports are they? Asked before anything is fetched, so a house that can't start says so at once.
      if (made()) {
        const own = async (from: number) => {
          const b = await freePort(from); if (b === null) stop(H, `no four free ports were found from ${from}. Choose a start with --port.`);
          setConf((l) => !l.startsWith("port="), `port=${b}`); return b!;
        };
        if (isCopy(DIR)) {
          const b = await own(Number(PORT) || base() + 4);
          for (const s of SERVICES) rmSync(join(DIR, `${s}.pid`), { force: true });   // they name the other house's processes
          say(`This house was copied, or moved from another disk, so it takes ports of its own: ${b} to ${b + 3}.`);
          for (const m of peopleOf(DIR)) if (m.kind === "agent") say(`  ${m.display}'s tool settings are new too:  ${ME} agent ${m.id}${AT}`);
        } else {
          // One part can end while the others go on: then a port is taken by this house itself, and it says so.
          const still: Service[] = []; let taken = 0;
          for (const [i, p] of portsOf(base()).entries()) if (await listening(p)) { if (ours(SERVICES[i]!)) still.push(SERVICES[i]!); else taken ||= p; }
          if (still.length) {
            const ended = SERVICES.filter((s) => !still.includes(s)), the = (l: Service[]) => l.map((s) => `the ${s}`).join(" and ");
            stop(H, `part of your house has stopped${ended.length ? ` (${the(ended)})` : ""}, and the rest is still running. ${ME} stop${AT}, then ${ME}${AT}, opens all of it again.`);
          }
          if (PORT && Number(PORT) !== base()) { const b = await own(Number(PORT)); say(`This house uses ports ${b} to ${b + 3} from now on; its agents need their settings again (${ME} agent <name>${AT}).`); }
          else if (taken) stop(H, `port ${taken}, one of this house's, is being used by something else. Stop that, or give this house other ports: ${ME}${AT} --port ${base() + 4}`);
        }
      }
      mkdirSync(DIR, { recursive: true }); markFolder(DIR); closeToOthers(DIR);
      await libraries();
      await pictures();
      let first = false, castText: string | undefined, placePatch: HousePlacePatch | undefined;
      let liveFeeds: Array<"wind" | "fog" | "river"> = [];
      if (!made()) {
        first = true;
        if (EXAMPLE) {
          castText = undefined;   // the starter's own example cast: Jo and Ellis, and twelve visitors' places
          say("This is the example house, with two made-up people in it: Jo, a person, and Ellis, an agent.");
        } else {
          say("Who lives here?");
          const person = ask("  Your name: ");
          if (person === null) stop(H, `${ME} asks who lives here; run it in a terminal.`);
          if (!person!.trim()) stop(H, `a house needs its person's name. Run ${ME}${AT} again.`);
          const agent = ask("  Your agent's name (Enter for none): ") ?? "";
          castText = castLine(person!, agent);
          say("Where is your house? (city or lat,lon — Enter to skip)");
          placeNotice();
          const where = (ask("  Place (Enter to skip): ") ?? "").trim();
          if (where) {
            const problem = placeProblem(where);
            if (problem) {
              say("  " + problem);
              say("  The house will start without a location for now.");
            } else {
              const found = await lookupHousePlace(where);
              if (found) {
                placePatch = found.patch;
                liveFeeds = found.liveFeeds;
                say(`  Set to ${found.label} (${found.patch.place.lat}, ${found.patch.place.lon}, ${found.patch.place.tz}).`);
                for (const note of found.notes) say(`  ${note}`);
              } else {
                say("  Couldn't find that place; the house will start without a location for now.");
              }
            }
          }
        }
        const want = Number(PORT || defaultBase);
        const b = await freePort(want);
        if (b === null) stop(H, `no four free ports were found from ${PORT || 18880}. Choose a start with --port.`);
        if (b !== want) say(`  (Those ports were taken; this house uses ${b} to ${b! + 3}.)`);
        writeFileSync(CONF, `port=${b}\n${picturesNo ? "pictures=no\n" : ""}${liveFeeds.length ? `feeds=${liveFeeds.join(",")}\n` : ""}`);
      }
      if (!starter(["up"], "start.log", castText, placePatch)) { whyFailed(); stop(H, "the house didn't start."); }
      writeKeys(DIR);
      const whose = EXAMPLE || existsSync(join(DIR, "example")) ? "The example house" : "Your house";
      if (EXAMPLE && first) writeFileSync(join(DIR, "example"), "");
      // "Again" only once it has opened before: a first start that failed and was run again is still the first opening.
      if (!existsSync(join(DIR, ".opened"))) { writeFileSync(join(DIR, ".opened"), ""); say(); say(`${whose} is open.`); } else say(`${whose} is open again.`);
      await openLines(firstPerson());
      return;
    }
    case "stop":
      if (!made()) stop(H, `there's no house in ${DIR} to stop.`);
      if (isCopy(DIR)) { say("This house is a copy that hasn't been opened yet, so there's nothing to stop."); return; }
      starter(["down"], "stop.log");
      for (const p of portsOf(base())) if (await listening(p))
        stop(H, `the house was asked to stop, but something still answers on port ${p}. If that isn't another program of yours, ${join(DIR, "stop.log")} says how each part ended.`, 1);
      say(`Your house is stopped. ${ME}${AT} opens it again.`);
      return;
    case "pictures":
      need();
      if (!made()) stop(H, `there's no house yet. Start it with ${ME}${AT} first.`);
      await pictures(true);
      say(`If the house is open, ${ME} stop${AT} and then ${ME}${AT} put them in place.`);
      return;
    case "place": {
      if (!made()) stop(H, `there's no house yet. Start it with ${ME}${AT} first.`);
      let where = ARGS.join(" ").trim();
      if (!where) {
        say("Where is your house? (city or lat,lon — Enter to cancel, or \"off\" to forget)");
        placeNotice();
        const ans = ask("  Place: ");
        if (ans === null) return stop(H, `say where: ${ME} place${AT} "City, State"   or   ${ME} place${AT} off`);
        where = ans.trim();
        if (!where) { say("Unchanged."); return; }
      }
      if (where.toLowerCase() === "off") {
        applyHousePlace(DIR, null);
        setConf((l) => !l.startsWith("feeds="));
        say("Location forgotten: the house returns to Greenwich with wind and river unread.");
        if (isOpen()) say(`Stop and start the house for this to take effect:  ${ME} stop${AT}  then  ${ME}${AT}`);
        return;
      }
      const problem = placeProblem(where);
      if (problem) stop(H, problem, 1);
      const found = await lookupHousePlace(where);
      if (!found) return stop(H, `couldn't find that place. Try a city name (like "Portland, OR") or lat,lon.`, 1);
      applyHousePlace(DIR, found.patch);
      setConf((l) => !l.startsWith("feeds="), found.liveFeeds.length ? `feeds=${found.liveFeeds.join(",")}` : undefined);
      say(`Set to ${found.label} (${found.patch.place.lat}, ${found.patch.place.lon}, ${found.patch.place.tz}).`);
      for (const note of found.notes) say(`  ${note}`);
      if (isOpen()) say(`Stop and start the house for this to take effect:  ${ME} stop${AT}  then  ${ME}${AT}`);
      return;
    }
    case "link": {
      const name = ARGS[0]; if (!name) stop(H, `whose link? ${ME} link <name>`);
      if (made()) openedHere();
      if (!made() || !isOpen()) stop(H, `this house isn't open. Start it with ${ME}${AT} first.`);
      const m = memberOrStop(name!, `nobody called ${name} lives here. Add them: ${ME} add ${name}${AT}`);
      if (m.kind !== "human") stop(H, `${m.display} is an agent; an agent comes in with its key, not a link: ${ME} agent ${m.id}${AT}`);
      const l = linkFor(m.id); if (!l) stop(H, `the porch didn't give a link; see ${join(DIR, "door.log")}`);
      say(`  ${m.display}, open this once to sign in:  ${l}`);
      return;
    }
    case "add": {
      const name = ARGS.join(" "); if (!name) stop(H, `who joins? ${ME} add <name>`);
      if (!made()) stop(H, `there's no house yet. Start it with ${ME}${AT} first.`);
      notElsewhere();   // letting someone in opens the house again, and it isn't running from here
      let kind = KIND;
      if (!kind) {
        const a = ask(`Is ${name} a person or an agent? [p/a] `);
        if (a === null) stop(H, `say which: ${ME} add ${name} --person${AT}, or --agent`);
        if (/^[Pp]/.test(a!)) kind = "person"; else if (/^[Aa]/.test(a!)) kind = "agent"; else stop(H, `say p or a: ${ME} add ${name} --person${AT}, or --agent`);
      }
      const id = addMember(DIR, name, kind);
      writeKeys(DIR);
      if (isOpen()) {
        say(`Letting ${displayOf(id)} in: back in a moment; everything in it stays.`);
        starter(["down"], "stop.log");
        if (!starter(["up"], "start.log")) { whyFailed(); stop(H, "the house didn't come back."); }
      }
      if (kind === "agent") say(`  To bring ${displayOf(id)} in:  ${ME} agent ${id}${AT}`);
      else if (isOpen()) say(`  ${displayOf(id)}, open this once to sign in:  ${linkFor(id)}`);
      else say(`  ${displayOf(id)} lives here now. When the house is open: ${ME} link ${id}${AT}`);
      return;
    }
    case "agent": {
      const name = ARGS[0]; if (!name) stop(H, `which agent? ${ME} agent <name>`);
      if (!made()) stop(H, `there's no house yet. Start it with ${ME}${AT} first.`);
      const m = memberOrStop(name!, `no agent called ${name} lives here. Add one: ${ME} add ${name} --agent${AT}`);
      if (m.kind !== "agent") stop(H, `${m.display} is a person; a person comes in by a link: ${ME} link ${m.id}${AT}`);
      openedHere();   // its settings would carry the other house's ports
      // A copy of a house an earlier version opened isn't marked as one. If it's closed and its ports answer, they are someone else's.
      if (plainlyClosed()) for (const p of [base(), base() + 1]) if (await listening(p))
        stop(H, `this house isn't open, and something else is answering on port ${p}, one of its own, so these settings would lead there. Open it with ${ME}${AT} first.`);
      writeKeys(DIR);
      say(`${m.display}'s tool settings: an MCP server, ready to paste into the agent's settings (its key stays in ${join(DIR, "keys", m.id)}):`);
      say(JSON.stringify({ mcpServers: { house: { command: "bun", args: ["run", join(ROOT, "engine/src/agent-door.ts")], env: {
        COMMONS_WORLD_URL: WORLD_URL(), COMMONS_CHAT_URL: TALK_URL(), COMMONS_HOUSE: join(DIR, "world/house.json"), COMMONS_TOKEN_FILE: join(DIR, "keys", m.id),
        COMMONS_TOOL_NAMES: "underscore",   // house_look, not house.look: some harnesses refuse a tool with a dot in its name, and every one takes this
      } } } }, null, 2));
      return;
    }
    case "as": {
      const name = ARGS[0]; if (!name) stop(H, `as whom? ${ME} as <agent> look`);
      if (!made()) stop(H, `there's no house yet. Start it with ${ME}${AT} first.`);
      const m = memberOrStop(name!, `no agent called ${name} lives here.`);
      if (m.kind !== "agent") stop(H, `${m.display} is a person; a person comes in by a link: ${ME} link ${m.id}${AT}`);
      await answersHere();
      writeKeys(DIR);
      const r = spawnSync(BUN, [join(ROOT, "tools/come-in.ts"), ...ARGS.slice(1)], { stdio: "inherit", env: {
        ...process.env, COMMONS_WORLD_URL: WORLD_URL(), COMMONS_CHAT_URL: TALK_URL(), COMMONS_TOKEN_FILE: join(DIR, "keys", m.id),
        COMMONS_HOUSE: join(DIR, "world/house.json"), COMMONS_DOOR_STATE: join(DIR, "keys", `${m.id}.door-state.json`),
      } });
      throw new Stop("", r.status ?? 1);
    }
    default:
      stop(H, `don't know '${CMD}'. ${ME}, ${ME} add <name>, ${ME} link <name>, ${ME} agent <name>, ${ME} as <agent> look, ${ME} place [where|off], ${ME} stop`);
  }
}

/** Fetched over https only, every hop of a redirect too, into a file. */
async function fetchHttps(url: string, to: string) {
  for (let hop = 0; hop < 6; hop++) {
    if (!url.startsWith("https://")) throw new Error("not https");
    const r = await fetch(url, { redirect: "manual" });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location")!, url).href; continue; }
    if (!r.ok) throw new Error(String(r.status));
    await Bun.write(to, r);
    return;
  }
  throw new Error("too many redirects");
}

// ───────────────────────────── which part was asked for ─────────────────────────────

if (import.meta.main) {
  const argv = process.argv.slice(2);
  try {
    if (argv[0] === "trial") await trial(argv.slice(1));
    else if (argv[0] === "sandbox") {
      const w = await sandbox(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>);
      const r = spawnSync(BUN, w.args, { cwd: w.cwd, env: w.env, stdio: "inherit" });
      process.exitCode = r.status ?? 1;
    } else if (argv[0] === "place-bake") process.exitCode = await placeBake(argv[1] || process.env.COMMONS_V35_BAKE_STORE || join(HOME, ".commons", "art"));
    else if (argv[0] === "place-figures") process.exitCode = await placeFigures(argv[1] ?? stop("place-figures", "which folder holds figures.sha256?", 2), argv[2] || process.env.COMMONS_V35_BAKE_STORE || join(HOME, ".commons", "art"));
    else await house(argv);
  } catch (e) {
    if (e instanceof Stop) { if (e.message) console.error(e.message); process.exit(e.code); }
    const { code, path } = e as { code?: string; path?: string };
    if (path && ["EACCES", "EPERM", "EROFS"].includes(code ?? "")) { console.error(`house: this account isn't allowed to use ${path}. Check who owns it and whether it can be written.`); process.exit(2); }
    throw e;
  }
}
