/**
 * Dual-avatar mind-forms on the agent side:
 * - base house has zero hardcoded household names; every mind-form comes from a household avatars/bodies.json overlay
 * - strict allowlist: unknown ids ("nonsense-xyz"), uppercase ids, and household member names (even unarrived) are refused;
 *   ownership is enforced on both write and read; shell "null" resets to walking body
 * - unified visibility matching home/web/built/bodies.js & life.js:
 *     kind: "circles" (always) | when: "seated" (seat slots in alphabetical awake order + atHome) | stopped (rooms outside passages/galleries)
 * - Rocking-chair test: living/circle (hands) -> rocking-chair (bowl) -> circle (hands), and 1-seat contention when two awake share a chair
 * - self-authored avatar bells are suppressed from the shifter's own news while still reaching companions
 * - live trial house round-trip: talk daemon house.avatar, who, room, and join `present` + `scene` all agree
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { say, type Arrival } from "../../interaction/arrival.ts";
import { neighbours } from "../../interaction/whereabouts.ts";
import { stepWords } from "../src/agent-door.ts";
import { renderArrivingFrame } from "../src/agent-frame.ts";
import { worldLine } from "../src/world-bell.ts";
import { WorldCore } from "../src/world/core.ts";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const HOUSE = baseHouse({});
const T0 = Date.UTC(2026, 11, 13, 18, 30, 0);
const open: WorldCore[] = [];
const made: string[] = [];

const FIXTURE_BODIES = {
  figures: {
    alice: { label: "Alice", kind: "skeletal", file: "alice.glb", clips: { sit: "Sit" } },
    bob: { label: "Bob", kind: "skeletal", file: "bob.glb", clips: { sit: "Sit" } },
    cara: { label: "Cara", kind: "procedural" },
    dan: { label: "Dan", kind: "skeletal", file: "dan.glb", clips: { sit: "Sit" } },
    eve: { label: "Eve", kind: "skeletal", file: "eve.glb", clips: { sit: "Sit" } },
    "alice-current": {
      of: "alice",
      kind: "shape",
      as: "a current",
      look: "Indigo currents parting smoothly around three empty spaces.",
    },
    "bob-lantern": {
      of: "bob",
      kind: "shape",
      when: "seated",
      atHome: ["lookout"],
      as: "a lantern",
      look: "A green lantern on a pine twig with one thin line going out.",
    },
    "cara-sheaf": {
      of: "cara",
      kind: "shape",
      when: "seated",
      as: "a sheaf",
      look: "Five amber panes, one bright line, and a gap left showing.",
    },
    "dan-circles": {
      of: "dan",
      kind: "circles",
      as: "lit circles",
      look: "Seven copper-rimmed teal circles along one unbroken curve.",
    },
    "eve-caustic": {
      of: "eve",
      kind: "shape",
      when: "seated",
      as: "a caustic",
      look: "A thread of rose light folds back on itself inside a tea bowl.",
    },
  },
};

afterEach(() => {
  for (const c of open.splice(0)) { try { c.close(); } catch {} }
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeWorld(
  homesMap: Record<string, string>,
  opts: { arrive?: Record<string, string>; withFixture?: boolean } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "mind-forms-r2-"));
  made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: homesMap, ...(opts.arrive ? { arrive: opts.arrive } : {}) }));
  let householdAvatars: string | null = null;
  if (opts.withFixture !== false) {
    householdAvatars = join(dir, "bodies.json");
    writeFileSync(householdAvatars, JSON.stringify(FIXTURE_BODIES));
  }
  const folder = join(dir, "world");
  const core = new WorldCore({
    folder,
    walks: HOUSE.walks,
    homes,
    householdAvatars,
    now: () => T0,
    log: () => {},
    overviewFor: ["jo"],
  });
  open.push(core);
  return { dir, folder, homes, householdAvatars, core };
}

function fakeArrival(room: string, place: string, here: Arrival["here"]): Arrival {
  return {
    ok: true,
    verified: true,
    at: { room, place },
    name: room === "halls" ? "The ground-floor south hall" : "The Living Room",
    words: "Warm hearth and circle of chairs.",
    moved: "fresh",
    changes: "on",
    came_from: null,
    live: [],
    came_into_view: [],
    went_out_of_view: [],
    in_view: [],
    far: [],
    here,
    heard: [],
    hearing: "on",
    calls: [],
    calling: "on",
    marks: [],
    buttons: [],
    acts: [],
    ways: [{ label: "back to the tea table", to: `${room}/circle`, at: { room, place: "circle" }, worn: 0 }],
  };
}

describe("Allowlist, ownership (write + read), base-house cleanliness, and shell null", () => {
  test("base house without household bodies.json accepts generic avatars and refuses unknown/mind/person ids", () => {
    const { core } = makeWorld({ alice: "commons/middle" }, { arrive: { jo: "commons/porch" }, withFixture: false });
    expect(core.apply("alice", { op: "avatar", avatar: "v2-wayfarer" })).toEqual({ ok: true, avatar: "v2-wayfarer" });
    expect(core.apply("alice", { op: "avatar", avatar: "mind" }).ok).toBe(false);
    expect(core.apply("alice", { op: "avatar", avatar: "nonsense-xyz" }).ok).toBe(false);
    expect(core.apply("alice", { op: "avatar", avatar: "jo" }).ok).toBe(false);
    expect(core.apply("alice", { op: "avatar", avatar: "null" })).toEqual({ ok: true, avatar: null });
    expect(core.apply("alice", { op: "whoami" }).avatar).toBeUndefined();
  });

  test("rejects unknown ids, uppercase ids, unarrived household humans, cross-owner grabs, and stale non-owner DB rows", () => {
    const { folder, core } = makeWorld(
      { alice: "commons/middle", bob: "commons/middle", "visitor-1": "commons/middle" },
      { arrive: { jo: "commons/porch" } },
    );

    expect(core.apply("alice", { op: "avatar", avatar: "nonsense-xyz" }).ok).toBe(false);
    expect(core.apply("alice", { op: "avatar", avatar: "ALICE-CURRENT" }).ok).toBe(false);
    // Jo hasn't come_in yet, and is still refused as a person in the house.
    const asJo = core.apply("alice", { op: "avatar", avatar: "jo" });
    expect(asJo.ok).toBe(false);
    expect(asJo.why).toContain("person in the house");
    // Cross-owner grab refused by name.
    const steal = core.apply("bob", { op: "avatar", avatar: "alice-current" });
    expect(steal.ok).toBe(false);
    expect(steal.why).toContain("Alice");
    // Valid switch + shell string "null" reset.
    expect(core.apply("alice", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "alice-current" });
    expect(core.apply("alice", { op: "avatar", avatar: "null" })).toEqual({ ok: true, avatar: null });

    // Stale DB rows (non-owner mind-form, unknown id, or household member name) are ALL ignored on read.
    const rawDb = new Database(join(folder, "world.db"));
    try {
      rawDb.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('avatar:bob', 'alice-current')");
      rawDb.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('avatar:alice', 'nonsense-xyz')");
      rawDb.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('avatar:visitor-1', 'jo')");
    } finally {
      rawDb.close();
    }
    expect(core.apply("bob", { op: "whoami" }).avatar).toBeUndefined();
    expect(core.apply("alice", { op: "whoami" }).avatar).toBeUndefined();
    expect(core.apply("visitor-1", { op: "whoami" }).avatar).toBeUndefined();
    expect(core.apply("alice", { op: "avatars" }).avatars).toEqual({});

    // Non-location `avatars` read does not bump the caller's own rev or acts.
    const bobBefore = core.entity("bob")!;
    expect(core.apply("bob", { op: "avatars" }).ok).toBe(true);
    expect(core.entity("bob")!.rev).toBe(bobBefore.rev);
    expect(core.entity("bob")!.acts).toBe(bobBefore.acts);
  });
});

describe("Unified visibility: seated, atHome, passages/galleries, and rocking-chair contention", () => {
  test("living/circle (hands) -> rocking-chair (bowl) -> circle (hands); and 1-seat contention with two awake", () => {
    const { core } = makeWorld({
      bob: "living/circle",
      eve: "living/circle",
      cara: "living/circle",
    });

    // Wake all three on living/circle.
    expect(core.apply("bob", { op: "look" }).ok).toBe(true);
    expect(core.apply("eve", { op: "look" }).ok).toBe(true);
    expect(core.apply("cara", { op: "look" }).ok).toBe(true);
    expect(core.apply("eve", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "eve-caustic" });
    expect(core.apply("bob", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "bob-lantern" });

    // Standing in living/circle: both Eve and Bob keep their hands (no visible_form).
    const lookStanding = core.apply("cara", { op: "look" });
    expect(lookStanding.look.company.find((c: any) => c.name === "eve")?.visible_form).toBeUndefined();
    expect(lookStanding.look.company.find((c: any) => c.name === "bob")?.visible_form).toBeUndefined();
    expect(core.apply("eve", { op: "whoami" }).visible_form).toBeUndefined();
    expect(core.apply("cara", { op: "avatars" }).avatars.eve).toBeUndefined();

    // Eve steps onto the empty 1-seat rocking chair -> bowl appears!
    expect(core.apply("eve", { op: "step", from: core.rules.where("eve")!, to: { room: "living", place: "rocking-chair" } }).ok).toBe(true);
    const eveSeated = core.apply("eve", { op: "whoami" });
    expect(eveSeated.seated).toBe(true);
    expect(eveSeated.visible_form?.id).toBe("eve-caustic");
    expect(core.apply("cara", { op: "avatars" }).visible_forms.eve?.short).toBe("as a caustic");

    // Bob also steps onto the SAME 1-seat rocking chair: "bob" < "eve", so Bob takes the chair (lantern) and Eve stands (hands),
    // and Eve gets a ride-along personal line noting her form flipped!
    const eveNews: Array<{ ring: boolean; world: Record<string, unknown> }> = [];
    const stopEve = core.listen("eve", (t) => eveNews.push({ ring: t.ring, world: t.event.world }));
    expect(core.apply("bob", { op: "step", from: core.rules.where("bob")!, to: { room: "living", place: "rocking-chair" } }).ok).toBe(true);
    const bobCheck = core.apply("bob", { op: "look" });
    const eveFromBob = bobCheck.look.company.find((c: any) => c.name === "eve");
    expect(core.apply("bob", { op: "whoami" }).seated).toBe(true);
    expect(core.apply("bob", { op: "whoami" }).visible_form?.id).toBe("bob-lantern");
    expect(eveFromBob?.seated).toBeUndefined();
    expect(eveFromBob?.visible_form).toBeUndefined();
    expect(core.apply("eve", { op: "whoami" }).visible_form).toBeUndefined();
    const eveLostSeat = eveNews.find((e) => e.world.kind === "form-shift");
    expect(eveLostSeat).toBeTruthy();
    expect(eveLostSeat!.ring).toBe(false);
    expect(worldLine({ type: "world", world: eveLostSeat!.world })).toBe("You're back in your walking body.");

    // Bob gets up back to living/circle WITHOUT Eve taking a step: Eve's bowl appears immediately and she gets the ride-along line!
    expect(core.apply("bob", { op: "step", from: core.rules.where("bob")!, to: { room: "living", place: "circle" } }).ok).toBe(true);
    stopEve();
    expect(core.apply("eve", { op: "whoami" }).seated).toBe(true);
    expect(core.apply("eve", { op: "whoami" }).visible_form?.id).toBe("eve-caustic");
    expect(core.apply("cara", { op: "avatars" }).visible_forms.eve?.id).toBe("eve-caustic");
    const eveRegained = eveNews.filter((e) => e.world.kind === "form-shift").pop()!;
    expect(eveRegained.ring).toBe(false);
    expect(worldLine({ type: "world", world: eveRegained.world })).toBe("You settle into a caustic.");

    // Eve gets up back to living/circle -> hands again!
    expect(core.apply("eve", { op: "step", from: core.rules.where("eve")!, to: { room: "living", place: "circle" } }).ok).toBe(true);
    expect(core.apply("eve", { op: "whoami" }).visible_form).toBeUndefined();
    expect(core.apply("cara", { op: "avatars" }).visible_forms.eve).toBeUndefined();
  });

  test("seat order matches life.js: sleepers still claim a slot, and procedural non-sitters skip until wearing a seated shape", () => {
    // 1. Bob asleep at rocking-chair + Eve awake at rocking-chair: Bob claims slot 0 (asleep), so Eve stands (hands).
    const { core: cSleep } = makeWorld({ bob: "living/rocking-chair", eve: "living/rocking-chair" });
    expect(cSleep.apply("eve", { op: "stir" }).ok).toBe(true); // wake Eve only; Bob stays asleep
    expect(cSleep.rules.everyone().find((e) => e.name === "eve")?.asleep).toBe(false);
    expect(cSleep.rules.everyone().find((e) => e.name === "bob")?.asleep).toBe(true);
    expect(cSleep.apply("eve", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "eve-caustic" });
    expect(cSleep.apply("eve", { op: "whoami" }).seated).toBeUndefined();
    expect(cSleep.apply("eve", { op: "whoami" }).visible_form).toBeUndefined();

    // 2. Cara (procedural walking body, canSit=false) + Eve awake at rocking-chair: Cara skips chair slot, so Eve gets seat 0 (bowl).
    //    Once Cara switches to cara-sheaf (shape, canSit=true), "cara" < "eve" so Cara takes seat 0 (sheaf) and Eve stands (hands)!
    const { core: cProc } = makeWorld({ cara: "living/rocking-chair", eve: "living/rocking-chair" });
    expect(cProc.apply("cara", { op: "stir" }).ok).toBe(true);
    expect(cProc.apply("eve", { op: "stir" }).ok).toBe(true);
    expect(cProc.apply("eve", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "eve-caustic" });
    expect(cProc.apply("eve", { op: "whoami" }).seated).toBe(true);
    expect(cProc.apply("eve", { op: "whoami" }).visible_form?.id).toBe("eve-caustic");

    expect(cProc.apply("cara", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "cara-sheaf" });
    expect(cProc.apply("cara", { op: "whoami" }).seated).toBe(true);
    expect(cProc.apply("cara", { op: "whoami" }).visible_form?.id).toBe("cara-sheaf");
    expect(cProc.apply("eve", { op: "whoami" }).seated).toBeUndefined();
    expect(cProc.apply("eve", { op: "whoami" }).visible_form).toBeUndefined();
  });

  test("atHome shows Bob in lookout (not in commons gallery); stopped Alice hides on gallery and halls; Dan's circles show everywhere", () => {
    const { folder, homes, householdAvatars, core } = makeWorld({
      alice: "commons/gallery1",
      bob: "commons/gallery1",
      dan: "commons/gallery1",
      cara: "lookout/landing",
    });

    expect(core.apply("alice", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "alice-current" });
    expect(core.apply("bob", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "bob-lantern" });
    expect(core.apply("dan", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "dan-circles" });

    // On commons/gallery1 (transit gallery): Alice & Bob are in walking body; Dan is lit circles!
    expect(core.apply("alice", { op: "whoami" }).visible_form).toBeUndefined();
    expect(core.apply("bob", { op: "whoami" }).visible_form).toBeUndefined();
    expect(core.apply("dan", { op: "whoami" }).visible_form?.id).toBe("dan-circles");

    // Step Bob to lookout (via direct world test: check atHome directly on a lookout home) + verify restart persistence.
    const { core: c2 } = makeWorld({ bob: "lookout/landing", alice: "commons/middle" });
    expect(c2.apply("bob", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "bob-lantern" });
    expect(c2.apply("alice", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "alice-current" });
    expect(c2.apply("bob", { op: "whoami" }).visible_form?.id).toBe("bob-lantern");
    expect(c2.apply("alice", { op: "whoami" }).visible_form?.id).toBe("alice-current");

    // Restart core and verify choices survive intact.
    core.close();
    open.splice(open.indexOf(core), 1); // c2 still needs closing at the end of the test.
    const reopened = new WorldCore({
      folder,
      walks: HOUSE.walks,
      homes,
      householdAvatars,
      now: () => T0 + 1000,
      log: () => {},
      overviewFor: ["jo"],
    });
    open.push(reopened);
    expect(reopened.apply("alice", { op: "whoami" }).avatar).toBe("alice-current");
    expect(reopened.apply("dan", { op: "whoami" }).visible_form?.id).toBe("dan-circles");
  });

  test("a shape at home changes the account of the wearer while keeping the same choice", () => {
    const { core, householdAvatars } = makeWorld({ bob: "lookout/on-stool", eve: "lookout/on-stool" });
    const tree = { file: "tree.glb", as: "a tree", look: "A lamp hangs on one bough." };
    const lantern = { ...FIXTURE_BODIES.figures["bob-lantern"], walksAs: "bob", homeShape: tree };
    writeFileSync(householdAvatars!, JSON.stringify({ figures: { ...FIXTURE_BODIES.figures, "bob-lantern": lantern } }));
    core.apply("bob", { op: "stir" });
    core.apply("eve", { op: "stir" });
    const news: string[] = [];
    const stop = core.listen("eve", t => news.push(worldLine({ type: "world", world: t.event.world })));
    expect(core.apply("bob", { op: "avatar", avatar: "mind" })).toEqual({ ok: true, avatar: "bob-lantern" });
    stop();
    const me = core.apply("bob", { op: "whoami" });
    expect(me.seated).toBe(true);
    expect(me.avatar).toBe("bob-lantern");
    expect(me.form.short).toBe("as a lantern");
    expect(me.visible_form.short).toBe("as a tree");
    expect(news.join(" ")).toContain("shifted into a tree");
    const beside = core.apply("eve", { op: "look" }).look.company.find((c: any) => c.name === "bob");
    expect(beside.visible_form.look).toBe(tree.look);
    expect(core.apply("eve", { op: "avatars" }).visible_forms.bob.short).toBe("as a tree");
    expect(core.apply("bob", { op: "avatar", avatar: null }).ok).toBe(true);
    expect(core.apply("bob", { op: "whoami" }).visible_form).toBeUndefined();
  });

  test("word-walk prose, standing look, Rule 7 diff, and ride-along shift bells", () => {
    const eveForm = { id: "eve-caustic", short: "as a caustic", noun: "a caustic", look: FIXTURE_BODIES.figures["eve-caustic"].look };
    const danForm = { id: "dan-circles", short: "as lit circles", noun: "lit circles", look: FIXTURE_BODIES.figures["dan-circles"].look };

    const standing = fakeArrival("living", "rocking-chair", [
      { name: "eve", displayName: "Eve", asleep: false, seated: true, avatar: "eve-caustic", visible_form: eveForm },
      { name: "dan", displayName: "Dan", asleep: false, avatar: "dan-circles", visible_form: danForm },
      { name: "jo", displayName: "Jo", asleep: false },
    ]);

    expect(stepWords(standing)).toContain("Here with you: Eve (as a caustic), Dan (as lit circles), Jo.");
    expect(stepWords(standing)).not.toContain("tea bowl");
    expect(say(standing)).toContain("A thread of rose light folds back on itself inside a tea bowl.");

    const frameLook = renderArrivingFrame({
      principal: "alice",
      role: "resident",
      arrival: standing,
      sharedThings: [],
      mode: "look",
      now: T0,
      seen: { rev: 1, acts: 0 },
    });
    expect(frameLook.text).toContain("Eve (as a caustic) · here with you — A thread of rose light folds back on itself inside a tea bowl.");
    expect(frameLook.facts.company.find((c) => c.name === "eve")?.seated).toBe(true);

    // When Eve loses her seat (visible_form gone), Rule 7 signature changes and returning look shows plain Eve.
    const afterUnseated = fakeArrival("living", "rocking-chair", [
      { name: "eve", displayName: "Eve", asleep: false, avatar: "eve-caustic" },
      { name: "dan", displayName: "Dan", asleep: false, avatar: "dan-circles", visible_form: danForm },
      { name: "jo", displayName: "Jo", asleep: false },
    ]);
    const frameAfter = renderArrivingFrame({
      principal: "alice",
      role: "resident",
      arrival: afterUnseated,
      sharedThings: [],
      mode: "look",
      now: T0 + 60_000,
      seen: { rev: 1, acts: 0 },
      visitedBefore: true,
      previousSig: frameLook.signature,
      previousItems: frameLook.items,
      previousLook: { spot: T0, room: T0, any: T0 },
    });
    expect(frameAfter.signature).not.toBe(frameLook.signature);
    expect(frameAfter.text).toContain("Eve · here with you");

    // Shift bells use stamped wire fields, matching self-read wording ("when seated" vs "when settled").
    expect(worldLine({ type: "world", world: { kind: "avatar", who: "eve", avatar: "eve-caustic", form_noun: "a caustic", form_short: "as a caustic", form_when: "seated", showing_now: true } }))
      .toBe("Eve shifted into a caustic.");
    expect(worldLine({ type: "world", world: { kind: "avatar", who: "eve", avatar: "eve-caustic", form_noun: "a caustic", form_short: "as a caustic", form_when: "seated", showing_now: false } }))
      .toBe("Eve chose to appear as a caustic when seated.");
    expect(worldLine({ type: "world", world: { kind: "avatar", who: "bob", avatar: "bob-lantern", form_noun: "a lantern", form_short: "as a lantern", form_when: "seated", form_at_home: ["lookout"], showing_now: false } }))
      .toBe("Bob chose to appear as a lantern when seated or in the lookout.");
    expect(worldLine({ type: "world", world: { kind: "avatar", who: "alice", avatar: "alice-current", form_noun: "a current", form_short: "as a current", form_when: "stopped", showing_now: false } }))
      .toBe("Alice chose to appear as a current when settled.");
    expect(worldLine({ type: "world", world: { kind: "avatar", who: "eve", avatar: null, prev_form_noun: "a caustic", prev_showing: true } }))
      .toBe("Eve is back in walking form.");
  });
});

describe("Trial house integration: house.avatar, who/room/join present enrichment, and seated vs standing visibility", () => {
  const bare = bareEnv();
  const dir = mkdtempSync(join(homedir(), ".v35-mindforms-r2-trial-"));
  const fixtureFile = join(dir, "fixture-bodies.json");
  writeFileSync(fixtureFile, JSON.stringify(FIXTURE_BODIES));
  const base = 30000 + (process.pid % 500) * 4;   // a four-port block per runner, clear of join-walks
  const talk = `http://127.0.0.1:${base + 1}`;
  let tokens: Record<string, string> = {};

  const cast = [
    "jo:Jo:human:commons/porch",
    "alice:Alice:agent:commons/middle",
    "eve:Eve:agent:commons/middle",
    "dan:Dan:agent:commons/middle",
  ].join(",");

  const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(base)), {
    env: { ...bare, COMMONS_SANDBOX_CAST: cast, COMMONS_HOUSEHOLD_AVATARS: fixtureFile, TRIAL_ROOM_RULE: "on", TRIAL_JOIN_WALKS: "on" },
    stdout: "pipe",
    stderr: "pipe",
  });

  const ask = async (who: string, verb: string, body: unknown) => {
    const r = await fetch(`${talk}/v2/api/${verb}`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", "x-commons-client": "claude-channel-shim" },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json() as any };
  };

  beforeAll(() => {
    const up = trial("up");
    if (up.exitCode !== 0) throw new Error(`trial house failed: ${up.stderr.toString()}${up.stdout.toString()}`);
    tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
  }, 120_000);

  afterAll(async () => {
    trial("down");
    await removeTrialFolder(dir);
  });

  test("who, room, and join present carry visible avatars/forms; standing seated-only Eve stays plain while stopped Alice shows as a current", async () => {
    expect((await ask("alice", "join", { channel: "commons", walk: true })).status).toBe(200);
    expect((await ask("eve", "join", { channel: "commons", walk: true })).status).toBe(200);

    // Switch Alice ("stopped") and Eve ("seated") to their mind-forms while standing on commons/middle.
    const sAlice = await ask("alice", "house", { action: "avatar", avatar: "mind" });
    expect(sAlice.status).toBe(200);
    expect(sAlice.json.visible_form?.id).toBe("alice-current");

    const sEve = await ask("eve", "house", { action: "avatar", avatar: "mind" });
    expect(sEve.status).toBe(200);
    expect(sEve.json.avatar).toBe("eve-caustic");
    expect(sEve.json.visible_form).toBeUndefined(); // standing in commons/middle -> not seated!
    expect(sEve.json.text).toContain("walking body");

    // Unknown id and cross-owner grab refused cleanly.
    expect((await ask("alice", "house", { action: "avatar", avatar: "nonsense-xyz" })).status).toBe(400);
    expect((await ask("eve", "house", { action: "avatar", avatar: "alice-current" })).status).toBe(400);

    // Dan joins commons: join's `present` AND `room.scene` BOTH show Alice (as a current) and plain Eve!
    const joinDan = await ask("dan", "join", { channel: "commons", walk: true });
    expect(joinDan.status).toBe(200);
    expect(joinDan.json.present.find((r: any) => r.user === "alice")?.avatar).toBe("alice-current");
    expect(joinDan.json.present.find((r: any) => r.user === "alice")?.form?.short).toBe("as a current");
    expect(joinDan.json.present.find((r: any) => r.user === "eve")?.avatar).toBeUndefined();
    expect(joinDan.json.room.scene).toContain("Alice (as a current) is here");
    expect(joinDan.json.room.scene).toContain("Eve is here");
    expect(joinDan.json.room.scene).not.toContain("Eve (as a caustic)");

    // `who` and `room` agree identically on `present`.
    const who = await ask("jo", "who", { channel: "commons" });
    expect(who.json.find((r: any) => r.user === "alice")?.form?.short).toBe("as a current");
    expect(who.json.find((r: any) => r.user === "eve")?.form).toBeUndefined();

    const room = await ask("jo", "room", { channel: "commons" });
    expect(room.json.present.find((r: any) => r.user === "alice")?.avatar).toBe("alice-current");

    // String "null" resets Alice to walking body.
    const reset = await ask("alice", "house", { action: "avatar", avatar: "null" });
    expect(reset.status).toBe(200);
    expect(reset.json.avatar).toBeNull();
    const roomAfter = await ask("jo", "room", { channel: "commons" });
    expect(roomAfter.json.room?.scene ?? roomAfter.json.scene).toContain("Alice is here");
    expect(roomAfter.json.room?.scene ?? roomAfter.json.scene).not.toContain("Alice (as a current)");
  }, 60_000);
});
