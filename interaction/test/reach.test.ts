import { baseHouse } from "../base-house.ts";
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StandInWhereabouts } from "../whereabouts.ts";
import { StandInReach, carryAir, foldTelling, type Heard, type Reach } from "../reach.ts";

// How the world reaches a seat between turns, so being met isn't polling. What counts is what the listener received, never
// that a send returned. Nobody listening means it's gone: a walker can miss things, and a sleeper isn't woken.

const WALKS = baseHouse({}).walks;
const SHIM = join(import.meta.dir, "..", "..", "tools", "reach-shim.ts");
const conifers = { room: "ridge", place: "under-conifers" };
const turn = { room: "ridge", place: "first-turn" };
const tmp = () => mkdtempSync(join(tmpdir(), "reach-"));
const until = async (ok: () => boolean, ms = 3000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await Bun.sleep(10); return ok(); };

test("someone listening hears what they're told, once, and only them", async () => {
  const reach = new StandInReach(tmp());
  const heard: any[] = [], other: any[] = [];
  const stop = reach.listen("mibbit", (e) => heard.push(e));
  const stop2 = reach.listen("quonset", (e) => other.push(e));
  expect(reach.tell("mibbit", { kind: "arrived", who: "zorblet" }).delivered).toBe(true);
  expect(await until(() => heard.length === 1)).toBe(true);
  await Bun.sleep(50);
  expect(heard).toEqual([{ kind: "arrived", who: "zorblet" }]);
  expect(other).toEqual([]);
  stop(); stop2();
});

test("nobody listening: it's gone, and says so; a later listener doesn't get it", async () => {
  const reach = new StandInReach(tmp());
  expect(reach.tell("mibbit", { kind: "arrived", who: "zorblet" }).delivered).toBe(false);
  const heard: any[] = [];
  const stop = reach.listen("mibbit", (e) => heard.push(e));
  await Bun.sleep(80);
  expect(heard).toEqual([]);
  stop();
  expect(reach.tell("mibbit", { kind: "arrived", who: "zorblet" }).delivered).toBe(false); // stopped listening
});

test("a listener on another account counts as listening, and can be told", () => {
  // On POSIX, pid 1 is a process this account can't signal: kill(1, 0) is EPERM, the same answer another seat's
  // listener gives. Windows has no pid 1, so simulate EPERM on kill(1, 0) to exercise the same branch.
  const dir = tmp();
  const reach = new StandInReach(dir);
  writeFileSync(join(dir, "mibbit.listening"), "1");
  writeFileSync(join(dir, "mibbit.jsonl"), "");
  const origKill = process.kill;
  if (process.platform === "win32") {
    process.kill = ((pid: number, sig?: string | number) => {
      if (pid === 1 && sig === 0) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      return origKill.call(process, pid, sig as any);
    }) as typeof process.kill;
  }
  try {
    expect(reach.tell("mibbit", { kind: "arrived", who: "zorblet" }).delivered).toBe(true);
    expect(readFileSync(join(dir, "mibbit.jsonl"), "utf8")).toContain("zorblet");
  } finally {
    process.kill = origKill;
  }
});

test("what a listener opens, another account in the group can write", () => {
  const dir = tmp();
  const reach = new StandInReach(dir);
  const stop = reach.listen("mibbit", () => {});
  expect(statSync(join(dir, "mibbit.jsonl")).mode & 0o660).toBe(0o660);
  stop();
});

test("a new listener hears nothing from before it was listening", async () => {
  const reach = new StandInReach(tmp());
  const first: any[] = [], second: any[] = [];
  const stop = reach.listen("mibbit", (e) => first.push(e));
  reach.tell("mibbit", { kind: "arrived", who: "zorblet" });
  expect(await until(() => first.length === 1)).toBe(true);
  stop();
  const stop2 = reach.listen("mibbit", (e) => second.push(e));
  reach.tell("mibbit", { kind: "left", who: "zorblet" });
  expect(await until(() => second.length >= 1)).toBe(true);
  await Bun.sleep(50);
  expect(second).toEqual([{ kind: "left", who: "zorblet" }]);
  stop2();
});

test("a listener that died without stopping doesn't count as listening", async () => {
  const dir = tmp();
  const child = Bun.spawn(["bun", "-e", `import { StandInReach } from ${JSON.stringify(join(import.meta.dir, "..", "reach.ts"))}; new StandInReach(${JSON.stringify(dir)}).listen("mibbit", () => {}); console.log("up"); await Bun.sleep(60000);`], { stdout: "pipe" });
  await child.stdout.getReader().read();
  expect(new StandInReach(dir).tell("mibbit", { kind: "arrived", who: "z" }).delivered).toBe(true);
  child.kill(9); await child.exited;
  expect(new StandInReach(dir).tell("mibbit", { kind: "arrived", who: "z" }).delivered).toBe(false);
});

function house(now: () => number = Date.now) {
  const dir = tmp();
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { mibbit: "ridge/first-turn", zorblet: "ridge/under-conifers", quonset: "ridge/under-conifers" } }));
  const w = new StandInWhereabouts(join(dir, "w.json"), WALKS, now, homes);
  const reach = new StandInReach(join(dir, "air"));
  carryAir(w.rules, reach);
  const go = (n: string, to: any) => w.walker(n).step(w.walker(n).where()!, to);
  const wake = (n: string, away: any, back: any) => { go(n, away); go(n, back); }; // walking there and back is an act
  return { w, reach, go, wake };
}

test("when you arrive, whoever's there hears it; when you go, whoever you left hears it", async () => {
  const { reach, go, wake } = house();
  wake("mibbit", conifers, turn); // awake, at the turn
  const heard: any[] = [];
  const stop = reach.listen("mibbit", (e) => heard.push(e));
  expect(go("zorblet", turn).ok).toBe(true);
  expect(await until(() => heard.length === 1)).toBe(true);
  expect(heard[0]).toEqual({ kind: "arrived", who: "zorblet" });
  expect(go("zorblet", conifers).ok).toBe(true);
  expect(await until(() => heard.length === 2)).toBe(true);
  expect(heard[1]).toEqual({ kind: "left", who: "zorblet" });
  stop();
});

test("a refused step tells no one", async () => {
  const { w, reach, go, wake } = house();
  wake("mibbit", conifers, turn);
  go("zorblet", turn); // the two of them together, so a refused step has someone it could wrongly tell
  const heard: any[] = [];
  const stop = reach.listen("mibbit", (e) => heard.push(e));
  const stale = { at: conifers, rev: 0 };
  expect(w.walker("zorblet").step(stale, turn).ok).toBe(false);
  await Bun.sleep(80);
  expect(heard).toEqual([]);
  stop();
});

test("a sleeper isn't told", async () => {
  let t = Date.UTC(2026, 10, 2, 18);
  const { w, go, wake } = (() => { const h = house(() => t); return h; })();
  const told: string[] = [];
  carryAir(w.rules, { tell: (n: string) => { told.push(n); return { delivered: true }; }, listen: () => () => {} });
  wake("mibbit", conifers, turn);
  told.length = 0;
  t += 3 * 3600_000; // mibbit has been still for hours
  expect(go("zorblet", turn).ok).toBe(true);
  expect(told).toEqual([]);
});

test("through the door a seat uses: the shim turns what it hears into a channel notification", async () => {
  const dir = tmp();
  const p = Bun.spawn(["bun", SHIM], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, REACH_DIR: dir, REACH_WALKER: "mibbit" } });
  const lines: any[] = [];
  (async () => {
    let buf = ""; const dec = new TextDecoder();
    for await (const chunk of p.stdout as any) {
      buf += dec.decode(chunk);
      let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
    }
  })();
  const send = (m: object) => { p.stdin.write(JSON.stringify(m) + "\n"); p.stdin.flush(); };
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
  expect(await until(() => lines.some((l) => l.id === 1))).toBe(true);
  const init = lines.find((l) => l.id === 1).result;
  expect(init.capabilities.experimental["claude/channel"]).toEqual({});
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  expect(await until(() => lines.some((l) => l.id === 2))).toBe(true);
  expect(lines.find((l) => l.id === 2).result.tools).toEqual([]);
  const reach = new StandInReach(dir);
  expect(await until(() => reach.tell("mibbit", { kind: "arrived", who: "zorblet" }).delivered)).toBe(true);
  expect(await until(() => lines.some((l) => l.method === "notifications/claude/channel"))).toBe(true);
  const n = lines.find((l) => l.method === "notifications/claude/channel");
  expect(n.params.content).toContain("zorblet");
  expect(n.params.meta.kind).toBe("arrived");
  p.kill(); await p.exited;
});

// Audit of the keeper: 50 calls, 50 knocks and 20 steps of pacing were each told, and every tell spends a seat's
// turn. A tell is a doorbell. What's true is what you read standing there, so a repeat in the window isn't told again.
function belfry(listening = () => true) {
  let clock = 1_000_000;
  const told: [string, Heard][] = [];
  const held: string[] = [];
  const reach: Reach & { also(): string; hold(name: string): void } = {
    tell(name, event) { const delivered = listening(); if (delivered) told.push([name, event]); return { delivered }; },
    listen: () => () => {},
    also() { return "still me"; },
    hold(name) { held.push(name); },
  };
  const same = foldTelling(reach, { now: () => clock });
  return { reach: same, original: reach, told, held, on: (ms: number) => { clock += ms; }, back: (ms: number) => { clock -= ms; } };
}
const knock = { kind: "knock", who: "wren" } as const;

test("fifty knocks from one knocker wake a seat once, and again after five minutes", () => {
  const b = belfry();
  for (let i = 0; i < 50; i++) expect(b.reach.tell("mibbit", knock).delivered).toBe(true); // they've had this one
  expect(b.told.length).toBe(1);
  b.on(5 * 60_000 - 1);
  b.reach.tell("mibbit", knock);
  expect(b.told.length).toBe(1);
  b.on(1);
  b.reach.tell("mibbit", knock);
  expect(b.told.length).toBe(2);
});

test("a new ear starts fresh: a seat that came back hears what the seat before it heard, by listen or by hold", () => {
  const b = belfry();
  b.reach.tell("mibbit", knock);
  b.reach.tell("zorblet", knock);
  b.reach.listen("mibbit", () => {});
  b.reach.tell("mibbit", knock);
  expect(b.told.length).toBe(3);
  b.reach.tell("zorblet", knock); // someone else coming back forgets nothing of anyone else's
  expect(b.told.length).toBe(3);
  b.reach.hold("mibbit");
  b.reach.tell("mibbit", knock);
  expect(b.told.length).toBe(4);
  expect(b.held).toEqual(["mibbit"]);
});

test("repeat calls fold on five minutes too", () => {
  const b = belfry();
  for (let i = 0; i < 50; i++) b.reach.tell("mibbit", { kind: "called", who: "quonset" });
  expect(b.told.length).toBe(1);
  b.on(5 * 60_000);
  b.reach.tell("mibbit", { kind: "called", who: "quonset" });
  expect(b.told.length).toBe(2);
});

test("a call that's run out isn't standing: the next one rings, even inside the window", () => {
  const b = belfry();
  const called = { kind: "called", who: "quonset" } as const;
  const now = 1_000_000;
  b.reach.tell("mibbit", called, { until: now + 60_000 });
  b.on(60_000 - 1);
  b.reach.tell("mibbit", called, { until: now + 120_000 });
  expect(b.told.length).toBe(1); // the first still stands
  b.on(1);
  b.reach.tell("mibbit", called, { until: now + 120_000 });
  expect(b.told.length).toBe(2); // it ran out: this one is new
});

test("a call that stands longer than the window is still told again after it", () => {
  const b = belfry();
  const called = { kind: "called", who: "quonset" } as const;
  b.reach.tell("mibbit", called, { until: 1_000_000 + 10 * 60_000 });
  b.on(5 * 60_000);
  b.reach.tell("mibbit", called, { until: 1_000_000 + 10 * 60_000 });
  expect(b.told.length).toBe(2);
});

test("pacing in and out is told once each way in a minute, then again", () => {
  const b = belfry();
  for (let i = 0; i < 10; i++) { b.reach.tell("mibbit", { kind: "arrived", who: "wren" }); b.reach.tell("mibbit", { kind: "left", who: "wren" }); }
  expect(b.told.map(([, e]) => e.kind)).toEqual(["arrived", "left"]);
  b.on(60_000 - 1);
  b.reach.tell("mibbit", { kind: "arrived", who: "wren" });
  expect(b.told.length).toBe(2);
  b.on(1);
  b.reach.tell("mibbit", { kind: "arrived", who: "wren" });
  expect(b.told.length).toBe(3);
});

test("it folds one ear, one kind and one walker: a different one of any of them is told", () => {
  const b = belfry();
  b.reach.tell("mibbit", knock);
  b.reach.tell("zorblet", knock);
  b.reach.tell("mibbit", { kind: "knock", who: "tamsin" });
  b.reach.tell("mibbit", { kind: "called", who: "wren" });
  expect(b.told.length).toBe(4);
});

test("a tell nobody heard doesn't count: whoever starts listening still gets the next one", () => {
  let on = false;
  const b = belfry(() => on);
  expect(b.reach.tell("mibbit", knock).delivered).toBe(false);
  on = true;
  expect(b.reach.tell("mibbit", knock).delivered).toBe(true);
  expect(b.told.length).toBe(1);
});

test("a clock set back isn't silence", () => {
  const b = belfry();
  b.reach.tell("mibbit", knock);
  b.back(3600_000);
  b.reach.tell("mibbit", knock);
  expect(b.told.length).toBe(2);
});

test("folding is on the reach itself, so nothing holds an unfolded one, and the rest of it still works", () => {
  const b = belfry();
  expect(b.reach).toBe(b.original);
  b.original.tell("mibbit", knock);
  b.original.tell("mibbit", knock);
  expect(b.told.length).toBe(1);
  expect(b.reach.also()).toBe("still me");
});
