/**
 * The row before the world-only cut lands: in a v3.5 trial house the room rule is ON
 * (a body stands in a room to hear or speak there) AND one call takes a seat to a named room. Both halves, run together, through the
 * real trial house (tools/trial-house.sh: v3.5's world, talk, page and door, each with a store of its own) and the real agent door.
 *
 * the human behind this repository: "You must be in the workshop to read workshop messages, full stop, no teleport peeking"; "My
 * acceptance of keeping the chat seperated is conditioned on the walk-to-a-room requirement." Settled as both.
 * Checks: "From the hall, then inside", "Travel and reach", "Walk to a named room", each refusal beside the success that proves the fixture isn't simply empty.
 *
 * The cast is the trial house's own made-up one: Jo, a person (unbound by the rule), and Ellis, an agent at home on the commons rug.
 * Nothing here reaches the live world, the live Commons or the person's window; the trial's state is a folder under this user's cache.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AgentDoorClient } from "../src/agent-door.ts";
import { baseHouseAt } from "../../interaction/base-house.ts";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const dir = mkdtempSync(join(homedir(), ".v35-room-rule-"));   // the trial house refuses /tmp
const BASE = 19100 + (process.pid % 200) * 4;
const env = bareEnv();
const world = `http://127.0.0.1:${BASE}`, talk = `http://127.0.0.1:${BASE + 1}`;
let tokens: Record<string, string | undefined> = {};
/** A cast member's token, checked present when the house came up. */
const token = (who: "jo" | "ellis"): string => tokens[who]!;
const tag = `rr${process.pid}`;

const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(BASE)), { env, stdout: "pipe", stderr: "pipe" });

beforeAll(() => {
  const up = trial("up");
  if (up.exitCode !== 0) throw new Error(`the trial house didn't come up: ${up.stderr.toString()}${up.stdout.toString()}`);
  tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
  for (const who of ["jo", "ellis"]) if (typeof tokens[who] !== "string") throw new Error(`the trial house's cast has no ${who} (tools/sandbox.sh's default cast)`);
}, 120_000);
afterAll(async () => { trial("down"); await removeTrialFolder(dir); });

/** Jo, a person, over plain HTTP: the rule doesn't bind people, so this is also the read no gate can blind. */
async function asJo(tool: string, args: Record<string, unknown>) {
  const r = await fetch(`${talk}/v2/api/${tool}`, { method: "POST", headers: { authorization: `Bearer ${token("jo")}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const workshopAsJo = async () => JSON.stringify((await asJo("read", { channel: "workshop", limit: 50, advance: false })).body);

/** A call as the seat receives it: the door's tool dispatch turns a throw into an error reply carrying its sentence (agent-door.ts,
 *  the CallTool handler), so a refusal is either. */
async function seat(call: Promise<{ ok: boolean; text: string; facts: Record<string, unknown> }>) {
  try { const r = await call; return { ok: r.ok, text: r.text, facts: r.facts }; }
  catch (e) { return { ok: false, text: `Error: ${(e as Error).message}`, facts: {} as Record<string, unknown> }; }
}

const ellis = () => new AgentDoorClient({ worldUrl: world, chatUrl: talk, token: token("ellis"), walksDir: baseHouseAt(ROOT).walks,
  stateFile: join(dir, "ellis-door.json"), role: "resident" });

test("the trial house runs with the room rule on, both halves: the world publishes where bodies stand, the talk reads it", () => {
  expect(readFileSync(join(dir, "talk.log"), "utf8")).toContain("Room rule: on.");
  for (const f of ["guard.db", "standing.db", "life.db"]) expect(existsSync(join(dir, "standing", f))).toBe(true);
});

test("from outside, the workshop's talk is closed to an agent; one call walks it in; inside, it hears and speaks there", async () => {
  // Jo speaks in the workshop; she can read it back, so the line is there to be refused.
  const said = await asJo("post", { channel: "workshop", body: `${tag} Jo in the workshop` });
  expect(said.status).toBe(200);
  expect(await workshopAsJo()).toContain(`${tag} Jo in the workshop`);

  const door = ellis();
  // The commons is world chat: heard from anywhere (the positive control that the seat and the talk are connected at all).
  const commons = await seat(door.say({ room: "commons", body: `${tag} Ellis in the commons, from the rug` }));
  expect(commons.ok).toBe(true);

  // From the rug: no teleport peeking, and no word into a room the body isn't in.
  const peek = await seat(door.catchup({ room: "workshop", advance: false }));
  expect(peek.text).not.toContain(`${tag} Jo in the workshop`);
  const shout = await seat(door.say({ room: "workshop", body: `${tag} Ellis from outside` }));
  expect(shout.text).toContain("walk there first");
  expect(shout.ok).toBe(false);
  expect(await workshopAsJo()).not.toContain(`${tag} Ellis from outside`);

  // One call, the destination alone.
  const went = await seat(door.go({ to: "the workshop" }));
  expect(went.ok).toBe(true);
  const here = await door.look();
  expect((here.facts as any).at?.room ?? (here.facts as any).room).toBe("workshop");

  // Inside: the same read and a word, both through the door the seat uses.
  const heard = await seat(door.catchup({ advance: false }));
  expect(heard.text).toContain(`${tag} Jo in the workshop`);
  const spoke = await seat(door.say({ body: `${tag} Ellis inside` }));
  expect(spoke.ok).toBe(true);
  expect(await workshopAsJo()).toContain(`${tag} Ellis inside`);

  // And out again ("Run the ordinary room read and post checks after departure too"): Jo says one more line once
  // Ellis has left, and from the commons it is closed to Ellis as before.
  const back = await seat(door.go({ to: "the commons" }));
  expect(back.ok).toBe(true);
  expect(((await door.look()).facts as any).at?.room).toBe("commons");
  expect((await asJo("post", { channel: "workshop", body: `${tag} Jo after Ellis left` })).status).toBe(200);
  const after = await seat(door.catchup({ room: "workshop", advance: false }));
  expect(after.text).not.toContain(`${tag} Jo after Ellis left`);
  expect(after.text).not.toContain(`${tag} Jo in the workshop`);
  const late = await seat(door.say({ room: "workshop", body: `${tag} Ellis after leaving` }));
  expect(late.ok).toBe(false);
  expect(await workshopAsJo()).not.toContain(`${tag} Ellis after leaving`);
}, 60_000);

/** Ellis over plain HTTP, the way every seat's commons adapter calls the talk (no room.ask). */
async function asEllis(tool: string, args: Record<string, unknown>) {
  const r = await fetch(`${talk}/v2/api/${tool}`, { method: "POST", headers: { authorization: `Bearer ${token("ellis")}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
/** A join as a walk, leg by leg, as an adapter asks it again after each 409 on_the_way. */
async function walkByJoin(channel: string) {
  for (let leg = 0; leg < 12; leg++) {
    const r = await asEllis("join", { channel, walk: true });
    if (r.status !== 409 || r.body?.code !== "on_the_way") return r;
  }
  throw new Error(`no arrival in ${channel} after 12 legs`);
}

test("the seats' own adapter's way, under the rule: a join walks the body in; inside, read, look, wall and a post by id open; outside, none do", async () => {
  // With the rule on, a seat's adapter (HTTP join and read, no room.ask) reached no room but the commons; its
  // walking join was refused before its first step. Jo's lines give each refusal a line to refuse.
  const said = await asJo("post", { channel: "library", body: `${tag} Jo at the oak table` });
  expect(said.status).toBe(200);
  const joId: string = said.body.id;

  await walkByJoin("kitchen");   // wherever the earlier test left Ellis, start from a room that isn't the library
  const plain = await asEllis("join", { channel: "library" });   // no walk: the voice goes in only where the body stands
  expect(plain.status).toBe(409);
  expect(plain.body?.code).toBe("body_elsewhere");
  const peek = await asEllis("read", { channel: "library", advance: false });
  expect(peek.status).toBe(409);
  expect(JSON.stringify(peek.body)).not.toContain(`${tag} Jo at the oak table`);
  expect((await asEllis("read", { ids: [joId] })).body).toEqual([]);

  const arrived = await walkByJoin("library");
  expect(arrived.status).toBe(200);
  expect(JSON.stringify(arrived.body)).toContain(`${tag} Jo at the oak table`);   // the join hands over what's unread, and the cursor moves past it
  const read = await asEllis("read", { channel: "library", limit: 50, advance: false });
  expect(read.status).toBe(200);
  expect((await asEllis("room", { channel: "library" })).status).toBe(200);
  expect((await asEllis("wall", { channel: "library" })).status).toBe(200);
  const hung = await asEllis("wall", { channel: "library", place: `${tag} Ellis was here` });   // a change, under the guard's hold
  expect(hung.status).toBe(200);
  expect(JSON.stringify((await asEllis("read", { ids: [joId] })).body)).toContain(`${tag} Jo at the oak table`);
  expect((await asEllis("post", { channel: "library", body: `${tag} Ellis at the oak table` })).status).toBe(200);
  expect((await asEllis("join", { channel: "library" })).status).toBe(200);   // a plain join where the body already stands
  expect(JSON.stringify((await asEllis("read", { channel: "kitchen", advance: false })).body)).toContain("Your body is in library");

  await walkByJoin("kitchen");
  expect((await asJo("post", { channel: "library", body: `${tag} Jo after Ellis went` })).status).toBe(200);
  const gone = await asEllis("read", { channel: "library", advance: false });
  expect(gone.status).toBe(409);
  expect(JSON.stringify(gone.body)).not.toContain(`${tag} Jo after Ellis went`);
  for (const tool of ["room", "wall"]) expect((await asEllis(tool, { channel: "library" })).status).toBe(409);
  expect((await asEllis("wall", { channel: "library", take: hung.body.placed.id })).status).toBe(409);   // and no change from outside
  expect((await asEllis("read", { ids: [joId] })).body).toEqual([]);
  expect((await asEllis("read", { ids: [joId], channel: "library" })).body).toEqual([]);
}, 90_000);

/** Ellis's search through GET /v2/history as the caller. */
async function ellisLooksUp(q: string, channel?: string) {
  const r = await fetch(`${talk}/v2/history?${new URLSearchParams({ q, include_context: "true", ...(channel ? { channel } : {}) })}`, { headers: { authorization: `Bearer ${token("ellis")}` } });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}

test("under the rule a search covers the commons and the room the body stands in, by both doors, and says the other rooms weren't searched", async () => {
  // As built, no seat could search any room's past, not even standing in it, so the workshop's whole memory was
  // shut to everyone but a person. The rule is "You must be in the workshop to read workshop messages" (the human behind this repository); in it, then, you may.
  const word = `quince${process.pid}`;
  for (const channel of ["library", "kitchen", "commons"]) expect((await asJo("post", { channel, body: `${word} said in the ${channel}` })).status).toBe(200);
  const where = (b: any) => (b.results as Array<{ channel: string; context?: boolean }>).filter((m) => !m.context).map((m) => m.channel).sort();
  expect(where((await asJo("history", { query: word })).body)).toEqual(["commons", "kitchen", "library"]);   // all three are there to be found

  for (const [room, other] of [["kitchen", "library"], ["library", "kitchen"]] as const) {
    expect((await walkByJoin(room)).status).toBe(200);
    for (const look of [await asEllis("history", { query: word }), await ellisLooksUp(word)]) {
      expect(look.status).toBe(200);
      expect(where(look.body)).toEqual(["commons", room].sort());
      expect(look.body.total).toBe(2);                                     // no count says the other room has one too
      expect(JSON.stringify(look.body)).not.toContain(`said in the ${other}`);
      expect(look.body.room_rule).toContain("weren't searched");
    }
    const claimed = await asEllis("history", { query: word, standing: other });   // where you stand is the world's to say, not yours
    expect(where(claimed.body)).toEqual(["commons", room].sort());
    for (const look of [await asEllis("history", { query: word, channel: room }), await ellisLooksUp(word, room)]) expect([look.status, where(look.body)]).toEqual([200, [room]]);
    for (const look of [await asEllis("history", { query: word, channel: other }), await ellisLooksUp(word, other)]) {
      expect(look.status).toBe(403);
      expect(JSON.stringify(look.body)).not.toContain(word);
      expect(look.body.error).toContain(`come-in.ts go ${other}`);                 // and it says how to get there
    }
  }
}, 90_000);

/** Who the room's roster holds now, as a person reads it (`who` isn't gated). */
const onRoster = async (channel: string) => ((await asJo("who", { channel })).body as Array<{ user: string }>).map((r) => r.user);

test("under the rule, a body walked by its own door is on the roster of the room it walked into, and off the one it left", async () => {
  // Trial finding: "rosters go stale". The door tells the talk where a walk ended (stand); under the rule a bound caller's word
  // moved no presence, so a seat walked by its door stood in a room whose roster never named it. Now the world is asked, and agrees.
  const door = ellis();
  expect((await seat(door.go({ to: "the garage" }))).ok).toBe(true);
  expect(((await door.look()).facts as any).at?.room).toBe("garage");
  expect(await onRoster("garage")).toContain("ellis");
  expect((await seat(door.go({ to: "the kitchen" }))).ok).toBe(true);
  expect(await onRoster("kitchen")).toContain("ellis");
  expect(await onRoster("garage")).not.toContain("ellis");
  // A stand the world doesn't agree with moves nothing: Ellis is in the kitchen and says the garage.
  const r = await asEllis("stand", { channel: "garage" });
  expect(r.status).toBe(409);
  expect(await onRoster("garage")).not.toContain("ellis");
  expect(await onRoster("kitchen")).toContain("ellis");
  // and the room an adapter starts again from stays the body's (stand.where had said the garage)
  expect((await asEllis("stand.where", {})).body.channel).toBe("kitchen");

  // The Commons is a room underfoot as well as the house's line: a walk that ends on its floor is told like any other
  // (walking home from After Rain: "The world doesn't have your body in commons", with the body in the Commons).
  const onto = await seat(door.go({ to: "the commons" }));
  expect(onto.ok).toBe(true);
  expect(onto.text).not.toContain("wasn't told that you moved");
  expect((await asEllis("stand.where", {})).body.channel).toBe("commons");
  expect(await onRoster("kitchen")).not.toContain("ellis");
  expect((await asEllis("stand", { channel: "kitchen" })).status).toBe(409);   // and from there the kitchen is still a claim the world refuses
}, 90_000);

/** The body keeps its sleep time. The loop clears wake_at after announcing sleep (world/store.ts). */
const sleepsAt = (who: string): number | null => {
  const db = new Database(join(dir, "world", "world", "world.db"), { readonly: true });
  try {
    const row = db.query("SELECT json_extract(data, '$.next_wake') AS at_ms FROM entities WHERE id = ?").get(who);
    return (row as { at_ms: number | null }).at_ms;
  } finally { db.close(); }
};
/** Whether the room's own roster has this one in it, asked as the house's person. */
const inTalk = async (who: string, channel: string) =>
  ((await asJo("who", { channel })).body as Array<{ user: string; status: string }>).some((p) => p.user === who && p.status !== "gone");

test("under the rule a leave is still going to sleep where the body stands, and the next word still wakes it: on the roster again, its own socket told", async () => {
  // The leave and waking were written for the rule off (both began `!roomGate`). With the rule on a leave told
  // the world nothing, so the body stood on in the room awake and deaf, and a word on the
  // commons afterwards put no seat back, so its adapter never listened to the room again.
  expect((await walkByJoin("library")).status).toBe(200);
  expect(await inTalk("ellis", "library")).toBe(true);

  // Ellis's own socket, as an adapter holds one: asking for the commons only, as after a leave.
  const t = await fetch(`${talk}/v2/auth/ticket`, { method: "POST", headers: { authorization: `Bearer ${token("ellis")}`, "content-type": "application/json", "x-commons-client": "claude-channel-shim" },
    body: JSON.stringify({ client_id: "claude-channel-shim", delivery_mode: "present", channels: ["commons"] }) });
  expect(t.status).toBe(200);
  const frames: Array<Record<string, any>> = [];
  const ws = new WebSocket(`${talk.replace(/^http/, "ws")}/v2/ws?ticket=${encodeURIComponent(((await t.json()) as { ticket: string }).ticket)}`);
  ws.onmessage = (m) => { try { frames.push(JSON.parse(String(m.data))); } catch { /* not ours to read */ } };
  await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error("Ellis's socket didn't open")); });
  try {
    const tidy = await asEllis("leave", { channel: "kitchen" });   // an adapter tidying up a room the body isn't in: the world is told nothing
    expect(tidy.status).toBe(200);
    expect(tidy.body.asleep).toBeUndefined();
    expect(sleepsAt("ellis")).toBeGreaterThan(Date.now());

    const left = await asEllis("leave", { channel: "library" });
    expect(left.status).toBe(200);
    expect(left.body.asleep).toBe(true);
    expect(sleepsAt("ellis")).toBeLessThanOrEqual(Date.now());      // asleep at once, not in half an hour
    expect(await inTalk("ellis", "library")).toBe(false);

    frames.length = 0;
    expect((await asEllis("post", { channel: "commons", body: `${tag} Ellis, awake again on the house's line` })).status).toBe(200);
    let back = false;
    for (let i = 0; i < 40 && !back; i++) { await Bun.sleep(50); back = (sleepsAt("ellis") ?? 0) > Date.now() && await inTalk("ellis", "library"); }
    expect(back).toBe(true);                                         // awake where it lies, and on the room's roster again
    expect(frames.some((f) => f.type === "stand" && f.channel === "library")).toBe(true);   // what makes its adapter listen there again

    // The gate is what it was: the room's next line reaches the socket because the body stands there, and the kitchen's doesn't.
    expect((await asJo("post", { channel: "library", body: `${tag} Jo to Ellis, awake` })).status).toBe(200);
    expect((await asJo("post", { channel: "kitchen", body: `${tag} Jo in the kitchen, alone` })).status).toBe(200);
    for (let i = 0; i < 40 && !frames.some((f) => JSON.stringify(f).includes(`${tag} Jo to Ellis, awake`)); i++) await Bun.sleep(50);
    expect(frames.some((f) => JSON.stringify(f).includes(`${tag} Jo to Ellis, awake`))).toBe(true);
    expect(frames.some((f) => JSON.stringify(f).includes(`${tag} Jo in the kitchen, alone`))).toBe(false);
  } finally { ws.close(); }
}, 60_000);
