/**
 * A house with the agent's door on it, for a test: a world (WorldCore) answering on its own intent route, and the
 * door (AgentDoorClient) opened on it as one walker, Ellis. The tests that walk the keepers' door words stand on this, so there is
 * one harness for them, and a house that differs from this one is made here from the list an installer carries.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AgentDoorClient } from "../../src/agent-door.ts";
import { baseHouseAt, carried, type BaseHouse } from "../../../interaction/base-house.ts";
import { WorldCore, type Kind } from "../../src/world/core.ts";
import { intent } from "../../src/world/intent.ts";

export const ROOT = join(import.meta.dir, "..", "..", "..");
/** This checkout's house, as the keepers wrote it. */
export const HOUSE = baseHouseAt(ROOT);
export type Book = { things: Array<Record<string, unknown> & { id: string }>; rooms: Record<string, Record<string, unknown>> };

const closers: Array<() => void> = [];
/** For afterEach: stops every house a test opened and removes its folders. */
export function closeHouses(): void { for (const c of closers.splice(0)) c(); }

/** This house, copied, with its book of things changed by `edit`: a room before its keeper has written for it, a record with words
 *  of the test's own. What a house is made of is the door's to say (interaction/base-house.ts): the list an installer carries. */
export function madeHouse(edit: (book: Book) => void): BaseHouse {
  const folder = mkdtempSync(join(tmpdir(), "door-house-made-"));
  for (const part of carried()) { mkdirSync(dirname(join(folder, part)), { recursive: true }); cpSync(join(ROOT, part), join(folder, part), { recursive: true }); }
  const made = baseHouseAt(folder);
  const book = JSON.parse(readFileSync(made.things, "utf8")) as Book;
  edit(book);
  writeFileSync(made.things, JSON.stringify(book));
  closers.push(() => rmSync(folder, { recursive: true, force: true }));
  return made;
}

/** A world at `at` with Ellis at `home`, and the door on it. `house`: whose files (this checkout's unless made). `kinds`: the
 *  world's living kinds (none unless given). `doorNow`: the door's own clock, where a test sets it apart from the world's.
 *  `worldAnswers`: a test's own answer for a verb, in place of the world's (a fault, an older world's refusal); undefined lets
 *  the world answer; it may take its time. `holdsDeadlineMs`: how long the door waits for the world's `holds`. */
export function doorHouse(o: { home: string; at: number; house?: BaseHouse; kinds?: Kind[]; doorNow?: () => number; worldAnswers?: (verb: string) => Response | Promise<Response> | undefined; holdsDeadlineMs?: number }) {
  const house = o.house ?? HOUSE;
  const dir = mkdtempSync(join(tmpdir(), "door-house-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ellis: o.home } }));
  const core = new WorldCore({ folder: dir, walks: house.walks, homes, kinds: o.kinds ?? [], now: () => o.at });
  core.start();
  const srv = Bun.serve({
    port: 0,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === "/v2/ws") return server.upgrade(req) ? (undefined as any) : new Response("upgrade failed", { status: 400 });
      const who = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim() || "ellis";
      if (url.pathname === "/v2/auth/ticket") return Response.json({ ticket: "test-ticket", principal: { name: who } });
      const body = (await req.json().catch(() => ({}))) as any;
      const instead = o.worldAnswers?.(String(body?.verb ?? ""));
      if (instead) return await instead;
      return Response.json(await intent(core, who, body, null));
    },
    websocket: { open(ws) { ws.close(); }, message() {} },
  });
  const stateFile = join(dir, "ellis-door.json");
  const base = `http://127.0.0.1:${srv.port}`;
  /** A door on this walker's kept state: the first one, and any opened later on the same file (a seat come back, or a newer door).
   *  Given a file of its own, it is a second door for the same walker, with its own memory of what it was shown. */
  const open = (file: string = stateFile) => new AgentDoorClient({ worldUrl: base, chatUrl: base, token: "ellis", walksDir: house.walks, stateFile: file, role: "resident", now: o.doorNow ?? (() => o.at), ...(o.holdsDeadlineMs === undefined ? {} : { holdsDeadlineMs: o.holdsDeadlineMs }) });
  const door = open();
  closers.push(() => { srv.stop(true); try { core.close?.(); } catch {} rmSync(dir, { recursive: true, force: true }); });
  return { door, open, core, stateFile, state: () => JSON.parse(readFileSync(stateFile, "utf8")) as { door_deal?: { room: string | null; card: { id: string; words: string } | null }; visited_sigs?: Record<string, string> } };
}

/** The door's words as a look's facts carry them. */
export type DoorFacts = { door_words?: { glance: { id: string; words: string } | null; now: Array<{ id: string; state: string; words: string }>; living?: "read" | "unread" } };
