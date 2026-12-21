/**
 * The world inside the daemon (world server, piece 1 step 3): one process holds speech and the world, so one kill takes both,
 * and we said so. daemon.ts calls this at four points: open before chat's database (a refused folder leaves nothing behind), start
 * after the port is bound (a second daemon started by mistake dies on the bind before its boot drain fires a wake), the
 * intent route, and world events on a v2 socket that asks for them (`world=1`, with `world_since` to resume).
 *
 *   COMMONS_WORLD_DB     <folder>/world.db: the world's own file, in a folder of its own (no world without it)
 *   COMMONS_BASE_HOUSE   the folder the base house is in (default: this checkout; interaction/base-house.ts); COMMONS_WORLD_HOMES its homes.json
 *   COMMONS_WORLD_KINDS  a mudlib's entry to add to the engine's own (kinds/index.ts), if any
 *   --world-test         test verbs exist; COMMONS_WORLD_CLOCK=<ms> then runs the world on a clock only advance moves
 *   ENGINE_WORLD_PROOF   with --world-test only, a file to append "<pid> <principal> <verb>" to, per intent served (the root's rulers)
 *   COMMONS_WORLD_WHEREABOUTS  a file to keep who-stands-where in for the headset (whereabouts-packet.ts): written at start and after
 *                        any commit that changes it. Unset, no file.
 *   COMMONS_WORLD_STANDING  a folder for the talk guard, the standing record and the life lock (standing.ts), which a messaging unit
 *                        beside the world reads to keep room talk to who is in the room (decisions/2026-11-17-what-messaging-asks-
 *                        the-world.md). Unset, no guard, and the world is as it was before there was one. Set, the world doesn't
 *                        open without it: a world that ran on beside a record it wasn't writing would leave messaging reading a
 *                        room nobody is in any more.
 */
import { BASE_HOUSE, baseHouse } from "../../../interaction/base-house.ts";
import { holdHouseholdRenames, householdRenamesBeside } from "../../../interaction/room-renames.ts";
import { holdHouseholdSeats, householdSeatsFile } from "./kinds/seat.ts";
import { holdHouseholdAvatars, householdAvatarsFile } from "../../../interaction/mind-forms.ts";
import { householdWalksDir } from "../../../interaction/walks.ts";
import { householdFileBeside } from "../../../interaction/household-files.ts";
import { appendFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { WorldCore, loadKinds, type FaultPoint, type Told } from "./core.ts";
import { intent, type TestHooks } from "./intent.ts";
import { frameOf, WORLD_PROTOCOL } from "./news.ts";
import { windowRoute } from "./window-route.ts";
import { WhereaboutsFile } from "./whereabouts-packet.ts";
import { WorldGuard } from "./standing.ts";
import { walkProblems } from "../../../interaction/walks.ts";
import { openBaseNotices } from "./base-notices.ts";

export { WORLD_PROTOCOL };
/** The engine's own mudlib: what's in the world whatever else is. COMMONS_WORLD_KINDS adds to it. */
const OWN_KINDS = join(import.meta.dir, "kinds", "index.ts");

export type DaemonWorld = {
  core: WorldCore;
  start(): void;
  close(): void;
  route(name: string, body: unknown): Promise<any>;
  /** His window: the page and its routes, for whoever the token names. */
  window(name: string, path: string, req: Request): Promise<Response>;
  /** Send `name` what the world tells them, from after `since` (a seq) if given; a cursor the outbox no longer covers is a gap frame. */
  listen(name: string, since: number | null, send: (frame: unknown) => void): () => void;
};

export async function openWorldFromEnv(env: Record<string, string | undefined>, argv: string[], displayName?: (id: string) => string): Promise<DaemonWorld | null> {
  // The base house the opening set for the process goes back with a refusal, wherever in the opening the refusal comes from
  // (a rejected house was left in COMMONS_BASE_HOUSE for the next reader). Only that: COMMONS_HOUSEHOLD_WALKS,
  // set for the process further down, is still left behind by a refused open. It predates this and is its own fault to fix.
  const held = { release: () => {} };
  try { return await openWorld(env, argv, displayName, held); }
  catch (e) { held.release(); throw e; }
}

async function openWorld(env: Record<string, string | undefined>, argv: string[], displayName: ((id: string) => string) | undefined, held: { release(): void }): Promise<DaemonWorld | null> {
  const file = env.COMMONS_WORLD_DB;
  // Only absence means off. A standing folder that is set and empty, or set with no world to keep it, is
  // someone's on-switch gone wrong: refused, never read as "no guard".
  const standing = env.COMMONS_WORLD_STANDING;
  if (standing !== undefined && standing.trim() === "") throw new Error("COMMONS_WORLD_STANDING is set and empty: name the standing folder by its whole path, or unset it for no talk guard");
  if (!file) {
    if (standing !== undefined) throw new Error(`a standing folder is set (${standing}) and there is no world to keep it (COMMONS_WORLD_DB is unset)`);
    return null;
  }
  if (basename(file) !== "world.db") throw new Error(`the world keeps its state in a file called world.db, in a folder of its own, not ${file}`);
  const testing = argv.includes("--world-test");
  const opened = baseHouse(env), walks = opened.walks;
  // Kinds are built into a temp folder before they're imported, so one that reads the house's records finds them by the base
  // house the world opened, never by its own folder (the keeping places). Set for them here when nobody has set it,
  // and taken back at close, or when the opening is refused: every reader's default asks this now, so a world's house mustn't
  // outlast the world.
  const setHere = process.env[BASE_HOUSE] === undefined;
  if (setHere) process.env[BASE_HOUSE] = opened.folder;
  const releaseBase = () => { if (setHere && process.env[BASE_HOUSE] === opened.folder) delete process.env[BASE_HOUSE]; };
  held.release = releaseBase;
  if (env.COMMONS_HOUSEHOLD_WALKS) process.env.COMMONS_HOUSEHOLD_WALKS ??= env.COMMONS_HOUSEHOLD_WALKS;
  // The household's renames map, chosen once from the env given (core.householdRenames below), and held while this world is open
  // for readers loaded with no core in hand (the kept kind, agent-frame's allThings), which ask the process's env (a map or none,
  // the current world's and never one left by a world before it). Released at close.
  // Chosen from a copy of the env: the process's own, asked directly, would answer with a world's choice still held.
  const householdRenames = householdRenamesBeside(env.COMMONS_HOUSE ?? null, { ...env });
  for (const p of walkProblems(walks, { env })) console.error(`world: walk problem (${p.room}): ${p.message}`);
  // A mudlib that won't build doesn't keep the house down (exit 2 is the keeper's don't-restart, so one bad commit and
  // a restart would leave no Commons). The world opens with no kinds; their entities sleep until a kind comes back by a reload.
  let kinds: Awaited<ReturnType<typeof loadKinds>> = [];
  try { kinds = [...await loadKinds(OWN_KINDS), ...(env.COMMONS_WORLD_KINDS ? await loadKinds(env.COMMONS_WORLD_KINDS) : [])]; }
  catch (e) { console.error(`world: the mudlib was refused at boot, and the world opens with no kinds until one is reloaded: ${(e as Error).message}`); }
  let clock: number | null = testing && env.COMMONS_WORLD_CLOCK ? Number(env.COMMONS_WORLD_CLOCK) : null;
  if (clock !== null && !Number.isFinite(clock)) throw new Error(`COMMONS_WORLD_CLOCK isn't a time: ${env.COMMONS_WORLD_CLOCK}`);
  const whereabouts = env.COMMONS_WORLD_WHEREABOUTS ? new WhereaboutsFile(env.COMMONS_WORLD_WHEREABOUTS) : null;
  if (standing !== undefined) {
    if (!isAbsolute(standing)) throw new Error(`the standing folder is named by its whole path, not ${standing}`);
    // The world's own folder is owner-only and stays so: the three files messaging reads live beside it, never in it.
    if (resolve(standing) === resolve(dirname(file))) throw new Error(`the standing folder can't be the world's own folder (${standing}): that one is nobody else's to read`);
  }
  const guard = standing !== undefined ? new WorldGuard(standing) : undefined;
  // Both choices are held before the core is built: its constructor seeds the kinds, and a household's own seat is seeded from the
  // seats file then. Released if the opening fails, as at close.
  const releaseRenames = holdHouseholdRenames(householdRenames);
  // Whose each seat is, the same way: the opener's choice of seats file and household walks.
  const releaseSeats = holdHouseholdSeats(householdSeatsFile({ ...env }), householdWalksDir({ ...env }));
  const releaseAvatars = holdHouseholdAvatars(householdAvatarsFile({ ...env }));
  const release = () => { releaseRenames(); releaseSeats(); releaseAvatars(); releaseBase(); };
  let core: WorldCore;
  try {
    core = new WorldCore({
      folder: dirname(file), walks, house: env.COMMONS_HOUSE ?? null, householdRenames, displayName, homes: env.COMMONS_WORLD_HOMES, kinds, ownKinds: OWN_KINDS,
      theatreBill: env.COMMONS_THEATRE_BILL ?? householdFileBeside("theatre.json", env.COMMONS_HOUSE ?? null, { ...env }) ?? undefined,
      now: clock === null ? Date.now : () => clock!, realClock: clock === null,
      log: (line) => console.error(line),
      committed: whereabouts ? (c) => { whereabouts.publish(c.rules, c.trails); } : undefined,
      // The ridge's exposed stacks weather on the wind's real gusts: the opt-in is here.
      weatherFrom: "wind",
      guard,
    });
    openBaseNotices(core, walks, env); // what the base did since this house last opened, for its keepers (lane 5)
  } catch (e) { release(); throw e; }
  // Said only once the core has started the guard, taken the life lock and published every body's row (its constructor does all
  // three or throws): an install reads this line as "ready", so it must not be printed for a guard that was only asked for.
  console.error(guard ? `world: the talk guard is on, with the standing record in ${standing}` : "world: no standing folder is set, so there is no talk guard");
  const test: TestHooks | null = testing ? {
    advance(ms) {
      if (clock === null) throw new Error("this world runs on the real clock; nothing moves it but time");
      const target = clock + ms;
      core.advanceTo(target);
      clock = target;
    },
    setClock(at) {
      if (clock === null) throw new Error("this world runs on the real clock; nothing moves it but time");
      if (at > clock) core.advanceTo(at);
      clock = at;
    },
    fault: (point: FaultPoint) => core.setFault(point),
    reload: (entry) => core.reload(entry),
  } : null;
  const proof = testing ? env.ENGINE_WORLD_PROOF : undefined; // a test's ruler, honoured only under the test flags
  const frame = (name: string, t: Told) => frameOf(core, name, t); // the same frame a look's news uses
  const route = async (name: string, body: unknown) => {
    const verb = typeof (body as any)?.verb === "string" && /^[\w.-]{1,64}$/.test((body as any).verb) ? (body as any).verb : "?";
    try { return await intent(core, name, (body ?? {}) as any, test); }
    finally { if (proof) appendFileSync(proof, `${process.pid} ${name} ${verb}\n`); }
  };
  return {
    core,
    start: () => {
      // The seeded bodies, before any act: a file that's missing or behind is right from the first moment, not the first step.
      core.trails.begin(core.rules);   // where everyone stands before anything moves, so the first step has a from
      if (whereabouts) { try { whereabouts.publish(core.rules, core.trails); } catch (e) { console.error(`world: the whereabouts file wasn't written: ${(e as Error).message}`); } }
      core.start();
    },
    close: () => { release(); core.close(); },
    route,
    window: windowRoute(core, route, walks, env.VISIT_LIVE ?? join(import.meta.dir, "..", "..", "..", "world", "live")),
    listen(name, since, send) {
      // No cursor is a gap too: a client that never had one, or lost it, can't know what it missed, so
      // it's told to look afresh, never left reading a quiet socket as nothing having happened. Unknown is never empty.
      if (since === null) send({ type: "world", protocol: WORLD_PROTOCOL, gap: true, why: "no cursor" }); // the reader says what to do: the shim adds "look afresh"
      return core.listen(name, (t) => send(frame(name, t)), { since, gap: () => send({ type: "world", protocol: WORLD_PROTOCOL, gap: true, why: "your cursor is older than what the world still holds" }) });
    },
  };
}
