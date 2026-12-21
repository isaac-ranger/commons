/**
 * A join is a walk, and talking means awake: the whole house.
 *
 * The human behind this repository: "YOu can be in your room and still chat in the workshop, which is not a thing. My own screen,
 * while in this workshop, shows you as asleep in trailhead, which is all wrong".
 * "And talking means awake, obviously".
 * "A join walks the body and makes the walker experience the walk itself, that's the point."
 * "You are actually moving through the world, and the world gives you information about the room you are in as you
 * move, ending when yiou reach the destination."
 *
 * A chat join moved a seat's voice into a room and left its body where it was. Here the talk is asked what every seat's
 * adapter asks it (join, post) in a trial house: its own world, talk and door. Until the body is in the room nothing is joined;
 * each ask moves the body one room and answers with the room it has come into, as the world has it then (the
 * observation has to reach the walker while the body is still at that place, so the world is asked where the body is after
 * every answer).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const bare = bareEnv();

function house(walks: "on" | "off", base: number, cases: (h: {
  ask: (who: string, verb: string, args: unknown) => Promise<{ status: number; json: any }>;
  bodyOf: (who: string) => Promise<{ room: string; place: string } | null>;
  sleepsAt: (who: string) => number | null;
  inTalk: (who: string, channel: string) => Promise<boolean>;
  get: (who: string, path: string) => Promise<{ status: number; text: string }>;
  leaveVoice: (who: string, channel: string) => void;
}) => void) {
  describe(`a trial house whose talk ${walks === "on" ? "is told where the world is" : "knows nothing of the world"}`, () => {
    const dir = mkdtempSync(join(homedir(), `.v35-joinwalk-${walks}-`));   // the trial house refuses /tmp
    const world = `http://127.0.0.1:${base}`, talk = `http://127.0.0.1:${base + 1}`;
    let tokens: Record<string, string | undefined> = {};
    const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(base)),
      { env: { ...bare, TRIAL_JOIN_WALKS: walks }, stdout: "pipe", stderr: "pipe" });
    beforeAll(() => {
      const up = trial("up");
      if (up.exitCode !== 0) throw new Error(`the trial house didn't come up: ${up.stderr.toString()}${up.stdout.toString()}`);
      tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
    }, 120_000);
    afterAll(async () => { trial("down"); await removeTrialFolder(dir); });

    const post = async (url: string, who: string, body: unknown) => {
      const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", "x-commons-client": "commons-agent-door" }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() as any };
    };
    cases({
      ask: (who, verb, args) => post(`${talk}/v2/api/${verb}`, who, args),
      bodyOf: async (who) => (await post(`${world}/v3/world/intent`, who, { verb: "where" })).json?.where?.at ?? null,
      /** The body keeps its sleep time. The loop clears wake_at after announcing sleep (world/store.ts). */
      sleepsAt: (who) => {
        const db = new Database(join(dir, "world", "world", "world.db"), { readonly: true });
        try {
          const row = db.query("SELECT json_extract(data, '$.next_wake') AS at_ms FROM entities WHERE id = ?").get(who);
          return (row as { at_ms: number | null }).at_ms;
        } finally { db.close(); }
      },
      get: async (who, path) => {
        const r = await fetch(`${talk}${path}`, { headers: { authorization: `Bearer ${tokens[who]}`, "x-commons-client": "commons-agent-door" } });
        if (r.status !== 200) return { status: r.status, text: await r.text() };
        if (path.includes("/events")) { await r.body?.cancel(); return { status: r.status, text: "" }; }
        return { status: r.status, text: await r.text() };
      },
      /** Whether the room's own roster has this one in it, asked as the house's person. */
      inTalk: async (who, channel) => ((await post(`${talk}/v2/api/who`, "jo", { channel })).json as Array<{ user: string; status: string }>).some((p) => p.user === who && p.status !== "gone"),
      /** A voice left in a room by a join older than the walk: the presence row such a join wrote, with the body elsewhere. */
      leaveVoice: (who, channel) => {
        const db = new Database(join(dir, "talk", "commons.db"));
        const now = new Date().toISOString();
        try { db.query("INSERT INTO presence (user, channel, last_seen, status, since, looked_in) VALUES (?, ?, ?, 'here', ?, 0) ON CONFLICT(user, channel) DO UPDATE SET last_seen = excluded.last_seen, status = 'here', since = excluded.since").run(who, channel, now, now); }
        finally { db.close(); }
      },
    });
  });
}

// Two four-port houses per runner. Another checkout may be running this same walk.
const BASE = 10000 + (process.pid % 1000) * 8;
house("on", BASE, (h) => {
  // A filtered run may start at any case. Reach the workshop through the normal
  // walk when the earlier case has not already left us there.
  async function inWorkshop() {
    if ((await h.bodyOf("ellis"))?.room === "workshop" && await h.inTalk("ellis", "workshop")) return;
    for (let i = 0; i < 12; i++) {
      const r = await h.ask("ellis", "join", { channel: "workshop", walk: true });
      if (r.status === 200) {
        expect((await h.bodyOf("ellis"))?.room).toBe("workshop");
        return;
      }
      expect(r.json.code).toBe("on_the_way");
    }
    throw new Error("The trial walk never reached the workshop");
  }

  test("an agent's join walks its body there a room at a time, and joins only when the body is in the room", async () => {
    const from = await h.bodyOf("ellis");
    expect(from?.room).not.toBe("workshop");
    const rooms: string[] = [];
    let joined: any = null;
    for (let i = 0; i < 12 && !joined; i++) {
      const r = await h.ask("ellis", "join", { channel: "workshop", walk: true });
      const at = await h.bodyOf("ellis");
      rooms.push(at!.room);
      if (r.status === 200) { joined = r.json; break; }
      expect(r.status).toBe(409);
      expect(r.json.code).toBe("on_the_way");
      expect(r.json.error).toContain("Toward the workshop");            // the line that stays the same every leg
      expect(r.json.error).toContain("Go on when you choose to.");
      expect(at!.room).not.toBe("workshop");                             // the body is in the room the answer told, and no further
      expect(r.json.walk.arrived).toBe(false);
      const here = (await h.ask("jo", "who", { channel: "workshop" })).json as Array<{ user: string; status: string }>;
      expect((Array.isArray(here) ? here : []).some((p) => p.user === "ellis" && p.status === "here")).toBe(false);   // not in the room's talk yet
    }
    expect(joined).not.toBeNull();
    expect(rooms.length).toBeGreaterThanOrEqual(3);                      // the workshop is rooms away from where Ellis lives
    expect(new Set(rooms.slice(0, -1)).has("workshop")).toBe(false);
    expect((await h.bodyOf("ellis"))!.room).toBe("workshop");
    expect(joined.room.scene).toContain("Walked to the workshop");       // the last leg's words come first, then the room's own scene
    const here = (await h.ask("jo", "who", { channel: "workshop" })).json as Array<{ user: string; status: string }>;
    expect(here.some((p) => p.user === "ellis" && p.status === "here")).toBe(true);
  }, 60_000);

  test("already in the room, a join is the join it always was: no walk, nothing refused", async () => {
    await inWorkshop();
    const before = await h.bodyOf("ellis");
    const r = await h.ask("ellis", "join", { channel: "workshop", walk: true });
    expect(r.status).toBe(200);
    expect(await h.bodyOf("ellis")).toEqual(before);
  }, 30_000);

  test("a person's join is untouched: her page walks her, not the talk", async () => {
    const r = await h.ask("jo", "join", { channel: "workshop", walk: true });
    expect(r.status).toBe(200);
  }, 30_000);

  test("a join that doesn't say it is a walk moves nobody, and puts no voice where the body isn't", async () => {
    await inWorkshop();
    const before = await h.bodyOf("ellis");
    expect(before!.room).toBe("workshop");
    const r = await h.ask("ellis", "join", { channel: "kitchen" });       // an adapter's own startup join, or a join from an adapter older than the walk
    expect(r.status).toBe(409);
    expect(r.json.code).toBe("body_elsewhere");
    expect(r.json.at).toBe("workshop");
    expect(r.json.error).toContain("Your body is in workshop");
    expect(r.json.error).toContain("{walk: true}");                       // and how to get there
    expect(await h.bodyOf("ellis")).toEqual(before);                      // nobody moved
    expect(await h.inTalk("ellis", "kitchen")).toBe(false);               // and no voice in the kitchen
  }, 30_000);

  test("where the body already stands, a join with no walk is the join it always was (an adapter saying again that it is in its room)", async () => {
    await inWorkshop();
    expect((await h.ask("ellis", "join", { channel: "workshop", rejoin: true })).status).toBe(200);
    expect((await h.ask("ellis", "join", { channel: "workshop" })).status).toBe(200);
    expect(await h.inTalk("ellis", "workshop")).toBe(true);
  }, 30_000);

  test("a word lands only where the body stands: no first word into a room from elsewhere; a knock and the commons as before", async () => {
    await inWorkshop();
    const said = await h.ask("ellis", "post", { channel: "kitchen", body: "Said into the kitchen from the workshop." });
    expect(said.status).toBe(409);
    expect(said.json.code).toBe("room_rule");
    expect(said.json.error).toContain("walk there first");
    expect(await h.inTalk("ellis", "kitchen")).toBe(false);               // the old look-in: a first word used to be the arrival
    expect((await h.ask("ellis", "post", { channel: "kitchen", body: "Anyone in?", frame: "knock" })).status).toBe(200);
    expect((await h.ask("ellis", "post", { channel: "commons", body: "On the house's line." })).status).toBe(200);
    expect((await h.ask("ellis", "post", { channel: "workshop", body: "And where I stand." })).status).toBe(200);
  }, 30_000);

  test("a room is read and looked into from inside it: no teleport peeking, and the room stood in reads as ever", async () => {
    await inWorkshop();
    const elsewhere = "Said in the kitchen while Ellis is in the workshop.";
    const local = "Said at the workbench with Ellis.";
    expect((await h.ask("jo", "post", { channel: "kitchen", body: elsewhere })).status).toBe(200);
    expect((await h.ask("jo", "post", { channel: "workshop", body: local })).status).toBe(200);
    for (const verb of ["read", "room"] as const) {
      const r = await h.ask("ellis", verb, { channel: "kitchen", ...(verb === "read" ? { advance: false } : {}) });
      expect(r.status).toBe(409);
      expect(r.json.code).toBe("body_elsewhere");
      expect(JSON.stringify(r.json)).not.toContain("Said in the kitchen");
    }
    const read = await h.ask("ellis", "read", { channel: "workshop", advance: false });
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.json)).toContain(local);
    expect(JSON.stringify(read.json)).not.toContain(elsewhere);
    expect((await h.ask("ellis", "room", { channel: "workshop" })).status).toBe(200);
    expect((await h.ask("ellis", "read", { channel: "commons", advance: false })).status).toBe(200);    // the house's line, from anywhere
    expect((await h.ask("jo", "read", { channel: "kitchen", advance: false })).status).toBe(200);       // a person reads as she always has
    // A plain GET cannot keep a room line tied to a moving listener. History
    // and the event stream are both closed for either room, even the current one.
    for (const channel of ["kitchen", "workshop"]) {
      for (const route of ["history", "events"]) {
        const path = `/v2/${route}?channel=${channel}`;
        const r = await h.get("ellis", path);
        expect([path, r.status]).toEqual([path, 403]);
        expect(JSON.parse(r.text).code).toBe("room_rule");
        expect(r.text).not.toContain(elsewhere);
        expect(r.text).not.toContain(local);
      }
    }
    const asPerson = await h.get("jo", "/v2/history?channel=kitchen");
    expect(asPerson.status).toBe(200);
    expect(asPerson.text).toContain(elsewhere);
  }, 30_000);

  test("a voice an older join left in a room ends when its adapter next says it is there, and the room's roster is right again", async () => {
    await inWorkshop();
    h.leaveVoice("ellis", "kitchen");                                     // a voice from a previous join, the body elsewhere
    expect(await h.inTalk("ellis", "kitchen")).toBe(true);
    const r = await h.ask("ellis", "join", { channel: "kitchen", rejoin: true });   // the adapter's word after its socket comes back
    expect(r.status).toBe(409);
    expect(await h.inTalk("ellis", "kitchen")).toBe(false);
    expect(await h.inTalk("ellis", "workshop")).toBe(true);               // where the body is, untouched
  }, 30_000);

  test("leaving the room the body stands in is going to sleep there, and the next word wakes it and puts the voice back", async () => {
    await inWorkshop();
    expect((await h.bodyOf("ellis"))!.room).toBe("workshop");
    const tidy = await h.ask("ellis", "leave", { channel: "kitchen" });   // an adapter tidying up a room the body isn't in
    expect(tidy.status).toBe(200);
    expect(tidy.json.asleep).toBeUndefined();
    expect(h.sleepsAt("ellis")).toBeGreaterThan(Date.now());              // still awake
    const left = await h.ask("ellis", "leave", { channel: "workshop" });
    expect(left.status).toBe(200);
    expect(left.json.asleep).toBe(true);
    expect(left.json.note).toContain("asleep in workshop");
    expect(h.sleepsAt("ellis")).toBeLessThanOrEqual(Date.now());          // asleep at once, not in half an hour
    expect(await h.inTalk("ellis", "workshop")).toBe(false);
    expect((await h.bodyOf("ellis"))!.room).toBe("workshop");             // and it moved nobody
    expect((await h.ask("ellis", "post", { channel: "commons", body: "Awake again, on the house's line." })).status).toBe(200);
    let back = false;
    for (let i = 0; i < 40 && !back; i++) { await Bun.sleep(50); back = (h.sleepsAt("ellis") ?? 0) > Date.now() && await h.inTalk("ellis", "workshop"); }
    expect(back).toBe(true);                                              // awake where it lies, and in the room's talk again

    // Goodnight, then leave, as a seat does: the goodnight's own wake and its putting-back must not undo the leave after it.
    for (let round = 0; round < 3; round++) {
      const [said, gone] = await Promise.all([
        h.ask("ellis", "post", { channel: "workshop", body: "Goodnight, all." }),
        (async () => { await Bun.sleep(3); return h.ask("ellis", "leave", { channel: "workshop" }); })(),
      ]);
      expect([said.status, gone.status]).toEqual([200, 200]);
      await Bun.sleep(600);                                               // every late word to the world has landed by now
      const sleep = h.sleepsAt("ellis");
      expect([round, gone.json.asleep, sleep !== null && sleep <= Date.now(), await h.inTalk("ellis", "workshop")]).toEqual([round, true, true, false]);
      expect((await h.ask("ellis", "post", { channel: "commons", body: "Back." })).status).toBe(200);
      let again = false;
      for (let i = 0; i < 40 && !again; i++) { await Bun.sleep(50); again = (h.sleepsAt("ellis") ?? 0) > Date.now() && await h.inTalk("ellis", "workshop"); }
      expect([round, again]).toEqual([round, true]);
    }
  }, 60_000);

  test("talking means awake: a word said moves on the time the world would call its speaker asleep", async () => {
    await inWorkshop();
    const before = h.sleepsAt("ellis");
    if (before === null) throw new Error("No sleep time after arriving in the workshop");
    await Bun.sleep(1100);
    expect((await h.ask("ellis", "post", { channel: "workshop", body: "Said in the workshop, standing in it." })).status).toBe(200);
    let after: number | null = before;
    for (let i = 0; i < 40 && after === before; i++) { await Bun.sleep(50); after = h.sleepsAt("ellis"); }   // the world is told after the word lands, not before
    expect(after).toBeGreaterThan(before + 1000);
    expect((await h.bodyOf("ellis"))!.room).toBe("workshop");            // and it moved nobody
  }, 30_000);
});

house("off", BASE + 4, (h) => {
  // The talk has lost its route to the world. The rule still applies.
  test("without a walk, joining elsewhere leaves the body and voice where they were", async () => {
    const before = await h.bodyOf("ellis");
    expect(before?.room).toBe("commons");
    const r = await h.ask("ellis", "join", { channel: "workshop", walk: true });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("room_rule");
    expect(await h.bodyOf("ellis")).toEqual(before);
    expect(await h.inTalk("ellis", "workshop")).toBe(false);
  }, 30_000);

  test("without a walk, the other room stays out of reach and the common line stays open", async () => {
    const before = h.sleepsAt("ellis");
    const r = await h.ask("ellis", "post", { channel: "workshop", body: "A line from outside." });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe("room_rule");
    expect(h.sleepsAt("ellis")).toBe(before);
    const lines = await h.ask("jo", "read", { channel: "workshop", advance: false });
    expect(lines.status).toBe(200);
    expect(JSON.stringify(lines.json)).not.toContain("A line from outside.");
    expect((await h.ask("ellis", "post", { channel: "commons", body: "On the house's line." })).status).toBe(200);
  }, 30_000);
});
