/**
 * A word with no room named goes to the room the walker stands in now.
 *
 * `say` took its room from what this door last saw. That is as old as the door's last look, and a door started for one call
 * (tools/come-in.ts) may never have looked at all. The same fault showed up in `rest`: a fresh door wrote
 * "commons" for someone on the river bank. For speech it is worse than a wrong hall line, because the commons hears from
 * anywhere: a word meant for the workshop was said to the whole house, and the talk's room rule had nothing to refuse.
 * `hear` and `who` already ask the world where the feet are. Now `say` does, and when the world can't answer, nothing is said.
 *
 * Through a real trial house (its own world and talk) and the real door, as engine/test/trial-room-rule.test.ts does. Jo, a
 * person, reads both rooms over plain HTTP: the second read, by someone the door is not.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AgentDoorClient } from "../src/agent-door.ts";
import { baseHouseAt } from "../../interaction/base-house.ts";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const dir = mkdtempSync(join(homedir(), ".v35-say-room-"));   // the trial house refuses /tmp
const BASE = 20100 + (process.pid % 200) * 4;                          // clear of trial-room-rule's 19100 range in the same run
const env = bareEnv();
const world = `http://127.0.0.1:${BASE}`, talk = `http://127.0.0.1:${BASE + 1}`;
let tokens: Record<string, string | undefined> = {};
const tag = `sr${process.pid}`;
const houseBefore = process.env.COMMONS_HOUSE;   // put back in afterAll: every test file of a run shares one process, and the next file would read a house that is gone

const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(BASE)), { env, stdout: "pipe", stderr: "pipe" });

beforeAll(() => {
  // This trial household keeps its field without talk, as a household may: a rooms.json beside its house file, laid over the base's
  // table (interaction/rooms.ts), there before anything starts so the world, the talk and every door read the same one. The base
  // gives every walk a talk of its own, so a place with none is always a household's choice.
  mkdirSync(join(dir, "world"), { recursive: true });
  writeFileSync(join(dir, "world", "rooms.json"), JSON.stringify({ about: "This trial household's field has no talk of its own.", walks: { field: null } }));
  process.env.COMMONS_HOUSE = join(dir, "world", "house.json");   // this file's doors are the trial house's, and read its household as a door started from its banner does
  const up = trial("up");
  if (up.exitCode !== 0) throw new Error(`the trial house didn't come up: ${up.stderr.toString()}${up.stdout.toString()}`);
  tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
  for (const who of ["jo", "ellis"]) if (typeof tokens[who] !== "string") throw new Error(`the trial house's cast has no ${who}`);
}, 120_000);
afterAll(async () => {
  try { trial("down"); await removeTrialFolder(dir); }
  finally { if (houseBefore === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = houseBefore; }
});

/** What Jo reads in a room, whole, over plain HTTP. */
async function asJoReads(channel: string): Promise<string> {
  const r = await fetch(`${talk}/v2/api/read`, { method: "POST", headers: { authorization: `Bearer ${tokens.jo}`, "content-type": "application/json" }, body: JSON.stringify({ channel, limit: 50, advance: false }) });
  expect(r.status).toBe(200);
  return JSON.stringify(await r.json());
}
/** A call as the seat receives it: a throw is a refusal carrying its sentence. */
async function seat(call: Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }>) {
  try { const r = await call; return { ok: r.ok, text: r.text, facts: r.facts }; }
  catch (e) { return { ok: false, text: `Error: ${(e as Error).message}`, facts: {} as Record<string, unknown> }; }
}
/** One of Ellis's doors, with a memory of its own; `worldUrl` can be pointed somewhere nothing answers. */
const ellis = (memory: string, worldUrl = world) => new AgentDoorClient({ worldUrl, chatUrl: talk, token: tokens.ellis!, walksDir: baseHouseAt(ROOT).walks,
  stateFile: join(dir, `ellis-${memory}.json`), role: "resident" });
/** Each case stands Ellis where it needs him, by a door of its own, so any one of them can be run alone (run by
 *  itself, the second case found Ellis on the rug, because only the first had walked him to the workshop). */
let cases = 0;
async function stand(place: string, room: string) {
  const mover = ellis(`mover-${++cases}`);
  expect((await seat(mover.go({ to: place }))).ok).toBe(true);
  expect(((await mover.look()).facts as any).at?.room).toBe(room);
}

test("a door that last looked in the commons speaks in the workshop once the walker has gone there by another door", async () => {
  await stand("the commons", "commons");
  const remembers = ellis("remembers-the-rug");
  expect(((await remembers.look()).facts as any).at?.room).toBe("commons");
  await stand("the workshop", "workshop");
  const said = await seat(remembers.say({ body: `${tag} from the door that remembers the rug` }));
  expect(said.ok).toBe(true);
  expect(await asJoReads("workshop")).toContain(`${tag} from the door that remembers the rug`);
  expect(await asJoReads("commons")).not.toContain(`${tag} from the door that remembers the rug`);
}, 60_000);

test("a door that has never looked speaks where the walker stands, and not to the whole house", async () => {
  await stand("the workshop", "workshop");
  // This door was started for this one word, as the shell's is.
  const said = await seat(ellis("never-looked").say({ body: `${tag} from a door with no memory` }));
  expect(said.ok).toBe(true);
  expect(await asJoReads("workshop")).toContain(`${tag} from a door with no memory`);
  expect(await asJoReads("commons")).not.toContain(`${tag} from a door with no memory`);
}, 60_000);

test("when the world can't say where the walker stands, nothing is said; the commons, named outright, still hears", async () => {
  await stand("the workshop", "workshop");
  // A relay in front of the real world that passes every question on except "where", as done for `rest`.
  const relay = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const body = await req.text();
    if (body.includes('"verb":"where"')) return Response.json({ ok: false, why: "the relay withholds where" }, { status: 503 });
    const u = new URL(req.url);
    return fetch(`${world}${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === "GET" ? undefined : body });
  } });
  try {
    const lost = ellis("lost", `http://127.0.0.1:${relay.port}`);
    expect((await lost.ensureIdentity()).name).toBe("ellis");   // the relay is a real road: the world still says who this is
    const said = await seat(lost.say({ body: `${tag} from nowhere` }));
    expect(said.ok).toBe(false);
    expect(said.text).toContain("nothing was said");
    expect(await asJoReads("workshop")).not.toContain(`${tag} from nowhere`);
    expect(await asJoReads("commons")).not.toContain(`${tag} from nowhere`);
    const called = await seat(lost.say({ room: "commons", body: `${tag} called out by name` }));
    expect(called.ok).toBe(true);
    expect(await asJoReads("commons")).toContain(`${tag} called out by name`);
  } finally { relay.stop(true); }
}, 60_000);

// A read of the first cut: standing in the field, a plain word still chose the commons, because a walk with no talk
// of its own fell back to it. So did a room named as blank. The base gives every walk a talk now; a household can still leave
// one without (its own rooms.json, a walk set to null), as this trial household does with its field. A person's page says there "This place has no talk of its own; the commons is below" and offers only the commons,
// by name. The door now says the same: a local word gets no house-wide audience unless the commons is named.
test("in a place with no talk of its own a plain word is said to no one; the commons, named, hears; hearing there is as it was", async () => {
  await stand("the field", "field");
  const door = ellis("in-the-field");
  const said = await seat(door.say({ body: `${tag} murmured in the field` }));
  expect(said.ok).toBe(false);
  expect(said.text).toContain("no talk of its own");
  expect(said.text).toContain("commons");
  expect(await asJoReads("commons")).not.toContain(`${tag} murmured in the field`);
  const called = await seat(door.say({ room: "commons", body: `${tag} called from the field` }));
  expect(called.ok).toBe(true);
  expect(await asJoReads("commons")).toContain(`${tag} called from the field`);
  // The room table's other half stands: a walker in the field hears the commons.
  expect((await seat(door.catchup({ advance: false }))).text).toContain(`${tag} called from the field`);
}, 60_000);

test("a room named as blank is refused, wherever the walker stands", async () => {
  await stand("the workshop", "workshop");
  const door = ellis("blank-room");
  for (const room of ["", "   "]) {
    const said = await seat(door.say({ room, body: `${tag} to a blank room` }));
    expect(said.ok).toBe(false);
    expect(said.text).toContain("blank");
  }
  expect(await asJoReads("commons")).not.toContain(`${tag} to a blank room`);
  expect(await asJoReads("workshop")).not.toContain(`${tag} to a blank room`);
}, 60_000);

// On a line that predates this file: a reaction through the door answered "message_id and emoji required". The
// door sent the message's id under the name `id`; the talk reads `message_id`.
test("a reaction through the door lands on the message it names", async () => {
  await stand("the workshop", "workshop");
  const posted = await fetch(`${talk}/v2/api/post`, { method: "POST", headers: { authorization: `Bearer ${tokens.jo}`, "content-type": "application/json" }, body: JSON.stringify({ channel: "workshop", body: `${tag} Jo's line to react to` }) });
  const id = ((await posted.json()) as { id?: string }).id;
  expect(typeof id).toBe("string");
  const reacted = await seat(ellis("reacts").say({ react_id: id, emoji: "🌲" }));
  expect(reacted.ok).toBe(true);
  expect(await asJoReads("workshop")).toContain("🌲");
}, 60_000);
