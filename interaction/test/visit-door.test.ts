import { baseHouseAt } from "../base-house.ts";
import { test, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StandInReach } from "../reach.ts";
import { StandInWhereabouts } from "../whereabouts.ts";

// The door's small rules, through tools/visit.ts: a call can be seen without reach, a call can be answered by name, and a knock
// reaches only an owner who is home, while the knocker is never told who that was.

const ROOT = join(import.meta.dir, "..", "..");
const WALKS = baseHouseAt(ROOT).walks;
const TOOL = join(ROOT, "tools", "visit.ts");
const T0 = Date.UTC(2026, 10, 2, 18, 0, 0);
const WEEK = 7 * 24 * 3600 * 1000;
const HOMES = {
  mibbit: "scaffold/doors", zorblet: "scaffold/doors", // the scaffold's two owners
  quonset: "kitchen/north-door",
  yarrow: "ridge/first-turn",
  wren: "halls/s-south-library-scaffold", // in the hall, a step outside the scaffold's doors
};
const INTO_THE_SCAFFOLD = "through the saloon doors into the Scaffold";
const OUT_OF_THE_SCAFFOLD = "back through the doors";
const DOWN_THE_WALK = "down the walk"; // on inside the scaffold, away from its doors

function house() {
  const dir = mkdtempSync(join(tmpdir(), "door-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: HOMES }));
  mkdirSync(join(dir, "live"));
  writeFileSync(join(dir, "live", "ridge.json"), JSON.stringify({ lines: [{ words: "A live line at the turn.", source: "the test", observed_at: new Date(T0).toISOString(), places: ["first-turn"], stale_min: 100000, layers: ["walk"] }] }));
  const env = { ...process.env, WHEREABOUTS_FILE: join(dir, "whereabouts.json"), WHEREABOUTS_HOMES: homes, MARKS_FILE: join(dir, "marks.json"), REACH_DIR: join(dir, "air"), VISIT_LIVE: join(dir, "live") };
  const run = (args: string[], at = T0) => {
    const r = Bun.spawnSync(["bun", TOOL, ...args], { env: { ...env, VISIT_NOW: String(at) } });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  return { env, marksFile: env.MARKS_FILE, run, as: (who: string, ...args: string[]) => run(["--as", who, ...args]), asAt: (at: number, who: string, ...args: string[]) => run(["--as", who, ...args], at), air: join(dir, "air"), file: env.WHEREABOUTS_FILE, homes };
}
const placeName = (room: string, place: string) => JSON.parse(readFileSync(join(WALKS, `${room}.json`), "utf8")).places[place].name as string;
const calling = (who: string) => new RegExp(`^${who} is calling you \\(answer ${who}\\)\\.$`, "m"); // the whole line, as arrival says it: by name
/** The id of a call in the world's own record, by caller and recipient (the line no longer prints one). */
const callId = (file: string, caller: string, recipient: string) =>
  Object.entries<any>(JSON.parse(readFileSync(file, "utf8")).calls).find(([, c]) => c.caller === caller && c.recipient === recipient)![0];
const until = async (ok: () => boolean, ms = 3000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await Bun.sleep(10); return ok(); };

// (1) A call can be seen without reach.

test("--as says who is calling you, by name and never by place", () => {
  const h = house();
  expect(h.as("mibbit").out).not.toContain("is calling you");
  expect(h.as("quonset", "call", "mibbit").code).toBe(0);
  const out = h.as("mibbit").out;
  expect(out).toMatch(calling("quonset"));
  expect(out).not.toContain(placeName("kitchen", "north-door"));
});

test("a call shows only to the one called, and never through the guidebook", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  expect(h.as("zorblet").out).not.toContain("is calling you"); // same place, not the one called
  expect(h.as("quonset").out).not.toContain("is calling you"); // nor the caller
  expect(h.run(["scaffold", "--at", "doors"]).out).not.toContain("is calling you");
});

test("each caller reads as one line, however many times they've called", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  h.as("quonset", "call", "mibbit");
  h.as("yarrow", "call", "mibbit");
  const out = h.as("mibbit").out;
  expect(out.match(/quonset is calling you/g)?.length).toBe(1);
  expect(out.match(/yarrow is calling you/g)?.length).toBe(1);
});

test("the one line offers the caller by name, and answer <name> takes the oldest call: the newer one still stands", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  h.as("quonset", "call", "mibbit");
  const [oldest, newest] = Object.keys(JSON.parse(readFileSync(h.file, "utf8")).calls);
  expect(oldest).not.toBe(newest);
  expect(h.as("mibbit").out).toMatch(calling("quonset"));
  expect(h.as("mibbit").out).not.toMatch(/[0-9a-f]{32}/); // no id at a walker
  expect(h.as("mibbit", "answer", "quonset").code).toBe(0);
  expect(Object.keys(JSON.parse(readFileSync(h.file, "utf8")).calls)).toEqual([newest!]);
});

test("answer <id> still works for anything holding an id: it takes that call, and only your own", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  h.as("yarrow", "call", "zorblet");
  const mine = callId(h.file, "quonset", "mibbit");
  const theirs = callId(h.file, "yarrow", "zorblet");
  const refused = h.as("mibbit", "answer", theirs);
  expect(refused.code).toBe(2);
  expect(refused.out).toContain("isn't calling you");
  expect(h.as("mibbit").out).toContain(placeName("scaffold", "doors"));
  const r = h.as("mibbit", "answer", mine);
  expect(r.code).toBe(0);
  expect(r.out).toContain("You answer quonset's call");
  expect(r.out).toContain(placeName("kitchen", "north-door"));
});

test("the line goes when the call is answered, and when it runs out", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  expect(h.as("mibbit", "answer").code).toBe(0);
  expect(h.as("mibbit").out).not.toContain("is calling you");
  const later = house();
  later.asAt(T0, "quonset", "call", "mibbit");
  expect(later.asAt(T0 + WEEK, "mibbit").out).not.toContain("is calling you");
});

test("the line follows you: a step shows it too", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  expect(h.as("mibbit", "go", DOWN_THE_WALK).out).toMatch(calling("quonset"));
});

// (2) A call can be answered by name.

test("answer <name> takes that caller's call, and leaves the other standing", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  h.as("yarrow", "call", "mibbit");
  const r = h.as("mibbit", "answer", "yarrow");
  expect(r.code).toBe(0);
  expect(r.out).toContain("You answer yarrow's call");
  expect(r.out).toContain(placeName("ridge", "first-turn"));
  const left = h.as("mibbit");
  expect(left.out).toMatch(calling("quonset"));
  expect(left.out).not.toContain("yarrow is calling you");
});

test("answer <name> refuses a name that isn't calling you, and moves nothing", () => {
  const h = house();
  h.as("quonset", "call", "mibbit");
  const r = h.as("mibbit", "answer", "yarrow");
  expect(r.code).toBe(2);
  expect(r.out).toContain("yarrow isn't calling you");
  expect(h.as("mibbit").out).toContain(placeName("scaffold", "doors"));
  expect(h.as("mibbit").out).toMatch(calling("quonset")); // the real call still stands
});

test("answer <name> refuses a call that has run out", () => {
  const h = house();
  h.asAt(T0, "quonset", "call", "mibbit");
  expect(h.asAt(T0 + WEEK, "mibbit", "answer", "quonset").code).toBe(2);
});

test("answer <name> with nobody calling is refused too", () => {
  const h = house();
  const r = h.as("mibbit", "answer", "quonset");
  expect(r.code).toBe(2);
  expect(r.out).toContain("nobody's calling you");
});

test("bare answer keeps taking the oldest", () => {
  const h = house();
  h.asAt(T0, "quonset", "call", "mibbit");
  h.asAt(T0 + 1000, "yarrow", "call", "mibbit");
  const r = h.asAt(T0 + 2000, "mibbit", "answer");
  expect(r.code).toBe(0);
  expect(r.out).toContain("You answer quonset's call");
  expect(r.out).toContain(placeName("kitchen", "north-door"));
  expect(h.asAt(T0 + 3000, "mibbit").out).toMatch(calling("yarrow"));
});

test("bare answer passes over a call that has run out, and takes the oldest that still stands", () => {
  const h = house();
  const MIN = 60_000;
  h.asAt(T0, "quonset", "call", "mibbit");
  h.asAt(T0 + 9 * MIN, "yarrow", "call", "mibbit");
  const r = h.asAt(T0 + 11 * MIN, "mibbit", "answer"); // the first has run out, the second hasn't
  expect(r.code).toBe(0);
  expect(r.out).toContain("You answer yarrow's call");
});

// (3) You hear your door only when you're home.

function knockers(h: ReturnType<typeof house>) {
  const w = new StandInWhereabouts(h.file, WALKS, () => T0, h.homes);
  return (name: string) => { const k = w.walker(name); return k.knock(k.where()!); };
}

test("Rules.knock returns only owners whose body is in the room: home anywhere in it, not only at their door", () => {
  const h = house();
  const knock = knockers(h);
  expect(h.as("mibbit", "door", "close").code).toBe(0);
  expect(knock("wren")).toEqual({ ok: true, room: "scaffold", owners: ["mibbit", "zorblet"] });
  expect(h.as("zorblet", "go", DOWN_THE_WALK).code).toBe(0); // further in: still home
  expect(knock("wren")).toEqual({ ok: true, room: "scaffold", owners: ["mibbit", "zorblet"] });
  expect(h.as("mibbit", "go", OUT_OF_THE_SCAFFOLD).code).toBe(0); // out in the hall: not home
  expect(knock("wren")).toEqual({ ok: true, room: "scaffold", owners: ["zorblet"] });
});

test("a knock with no owner home is still a knock, with nobody to reach", () => {
  const h = house();
  const knock = knockers(h);
  h.as("mibbit", "door", "close");
  h.as("mibbit", "go", OUT_OF_THE_SCAFFOLD);
  h.as("zorblet", "go", OUT_OF_THE_SCAFFOLD);
  expect(knock("wren")).toEqual({ ok: true, room: "scaffold", owners: [] });
});

test("through the door: the owner at home hears the knock, and the owner out of the room doesn't", async () => {
  const h = house();
  expect(h.as("mibbit", "door", "close").code).toBe(0);
  expect(h.as("mibbit", "go", OUT_OF_THE_SCAFFOLD).code).toBe(0);
  const away: any[] = [], home: any[] = [];
  const reach = new StandInReach(h.air);
  const stopAway = reach.listen("mibbit", (e) => away.push(e));
  const stopHome = reach.listen("zorblet", (e) => home.push(e));
  expect(h.as("wren", "knock").code).toBe(0);
  expect(await until(() => home.length === 1)).toBe(true);
  await Bun.sleep(80);
  stopAway(); stopHome();
  expect(home).toEqual([{ kind: "knock", who: "wren" }]);
  expect(away.filter((e) => e.kind === "knock")).toEqual([]);
});

test("come home, and you hear your door again", async () => {
  const h = house();
  h.as("mibbit", "door", "close");
  h.as("mibbit", "go", OUT_OF_THE_SCAFFOLD);
  expect(h.as("mibbit", "go", INTO_THE_SCAFFOLD).code).toBe(0);
  const heard: any[] = [];
  const stop = new StandInReach(h.air).listen("mibbit", (e) => heard.push(e));
  expect(h.as("wren", "knock").code).toBe(0);
  expect(await until(() => heard.length === 1)).toBe(true);
  stop();
  expect(heard).toEqual([{ kind: "knock", who: "wren" }]);
});

test("the knocker is never told: the same words whether or not anyone is home, and no owner's name", () => {
  const home = house();
  home.as("mibbit", "door", "close");
  const someone = home.as("wren", "knock");
  const empty = house();
  empty.as("mibbit", "door", "close");
  empty.as("mibbit", "go", OUT_OF_THE_SCAFFOLD);
  empty.as("zorblet", "go", OUT_OF_THE_SCAFFOLD);
  const no = empty.as("wren", "knock");
  expect(someone.code).toBe(0);
  expect(no.code).toBe(0);
  expect(no.out).toBe(someone.out);
  expect(no.err).toBe(someone.err);
  for (const owner of ["mibbit", "zorblet"]) expect(someone.out).not.toContain(owner);
});

// The refusal when you look at nothing names what's here. The first live line, or the light, isn't that.

test("a look at nothing says what's here, for a reader and for a walker, whatever's live", () => {
  const h = house();
  const read = h.run(["ridge", "--at", "wash", "look"]);
  expect(read.code).toBe(2);
  expect(read.out).toContain("look at what? Here: ");
  const named = h.run(["ridge", "--at", "wash", "look", "the moon"]);
  expect(named.code).toBe(2);
  expect(named.out).toContain(`nothing called "the moon" here. Here: `);
  const walked = h.as("yarrow", "look");
  expect(walked.code).toBe(2);
  expect(walked.out).toContain("look at what? Here: ");
  expect(walked.out).not.toContain("A live line at the turn.");
});

// Being somewhere is for a resident (WALK_MODE=dream could still go, and unset fell toward walking).
const asHost = (mode: string | undefined, h: ReturnType<typeof house>, ...args: string[]) => {
  const env: Record<string, string | undefined> = { ...h.env, WALK_MODE: mode };
  if (mode === undefined) delete env.WALK_MODE;
  const r = Bun.spawnSync(["bun", TOOL, ...args], { env });
  return { code: r.exitCode, out: r.stdout.toString() };
};
for (const mode of [undefined, "dream", "check", "executor", "Resident", ""]) test(`a host saying ${mode === undefined ? "nothing" : `"${mode}"`} walks and marks no one, and the guidebook stays open`, () => {
  const h = house();
  const before = existsSync(h.file) ? readFileSync(h.file, "utf8") : null;
  const acts = [[], ["go", "down the walk"], ["carry", "down the walk"], ["look", "teal-light"], ["press", "x"], ["do", "x"], ["mark", "stone"], ["mark", "note", "here"], ["door", "close"], ["knock"], ["call", "quonset"], ["answer"]];
  for (const act of acts) {
    const r = asHost(mode, h, "--as", "mibbit", ...act);
    expect(r.code).toBe(2);
    expect(r.out).toContain("WALK_MODE");
  }
  expect(existsSync(h.file) ? readFileSync(h.file, "utf8") : null).toBe(before); // no body, no wake
  expect(existsSync(h.marksFile)).toBe(false);
  const reading = asHost(mode, h, "scaffold", "--at", "doors");
  expect(reading.code).toBe(0);
  expect(reading.out).toContain(placeName("scaffold", "doors"));
});
