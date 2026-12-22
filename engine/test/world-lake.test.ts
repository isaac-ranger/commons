/**
 * The lake held by the world (the human behind this repository: "there's supposed to be a unified world engine for this, not "stopping and starting"
 * the lake"). kinds/lake.ts against a stand-in kernel that speaks only the protocol (test/fixtures/lake-kernel-standin.py), on the
 * world's real clock: an order is taken and the craft sails on the world's steps; a world closed mid-reach and opened again puts her
 * back where she was and sails her on; a lock filling with nobody out is stepped to full at the kernel's own due times, and a quiet lake
 * is not stepped at all.
 */
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { findPython } from "../../interaction/python.ts";
import { WorldCore } from "../src/world/core.ts";
import { LAKE_ID, lakeKind } from "../src/world/kinds/lake.ts";

const STANDIN = [...findPython()!, "-I", join(import.meta.dir, "fixtures", "lake-kernel-standin.py")];
const open: WorldCore[] = [], made: string[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "world-lake-")); made.push(dir);
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: { reed: "commons/porch", ellis: "commons/porch" } }));
  mkdirSync(join(dir, "run"));
  return dir;
}
function world(dir: string, o: { door?: boolean; off?: boolean } = {}) {
  const kind = lakeKind({ command: () => (o.off ? null : STANDIN), runDir: () => join(dir, "run"), door: () => !!o.door, log: () => {} });
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), now: Date.now, realClock: true, kinds: [kind], log: () => {} });
  open.push(core); core.start();                                           // the world's boot, as the daemon's
  return { core, row: () => core.entity(LAKE_ID)!.data, order: (who: string, words: string, request_id?: string) => core.apply(who, { op: "lake.order", words, ...(request_id ? { request_id } : {}) }) };
}
const craftOf = (d: Record<string, any>, id: string) => (d.reading?.craft ?? []).find((c: { id: string }) => c.id === id);

test("an order goes to the lake's kernel by the world, and the craft sails on the world's own steps", async () => {
  const w = world(folder());
  await sleep(1500);                                                       // the world starts the kernel and loads it: nobody opens the lake
  expect(w.row().loaded_epoch).toBe(1);
  expect(w.row().failure ?? null).toBeNull();
  expect(w.order("reed", "launch Verdigris").ok).toBe(true);
  expect(w.order("reed", "throttle 50").ok).toBe(true);
  await sleep(1500);
  const d = w.row();
  expect(d.orders).toEqual([]);                                            // both taken
  expect(d.answered.map((a: { words: string }) => a.words)).toEqual(["Verdigris lets go", "throttle 50"]);
  const a = craftOf(d, "reed/verdigris");
  await sleep(1200);
  const b = craftOf(w.row(), "reed/verdigris");
  expect(a && b).toBeTruthy();
  expect(b.z - a.z).toBeGreaterThan(0.5);                                  // heading 180 at 1 m/s: south in the house, every step on its own
  expect(w.row().out).toBe(1);
}, 20_000);

test("a world closed mid-reach and opened again puts the craft back where she was, and sails her on", async () => {
  const dir = folder();
  const w = world(dir);
  await sleep(1200);
  w.order("reed", "launch Verdigris"); w.order("reed", "throttle 50");
  await sleep(2500);
  const before = craftOf(w.row(), "reed/verdigris"), saved = w.row().checkpoint;
  expect(saved?.craft?.Verdigris).toBeTruthy();                             // the checkpoint holds a craft under way
  w.core.close(); open.splice(open.indexOf(w.core), 1);
  const again = world(dir);
  await sleep(1500);
  const after = craftOf(again.row(), "reed/verdigris");
  expect(after).toBeTruthy();                                              // not ashore: the new kernel loaded the world's checkpoint
  expect(after.z).toBeGreaterThanOrEqual(before.z - 0.01);                 // where she was, or on from there; never back at her start
  expect(again.row().loaded_epoch).toBe(1);
}, 20_000);

test("a world with a boat out, opened without the lake's boats, shows none and takes no order; opened with them again, she's still out", async () => {
  const dir = folder(), seenBy = (core: WorldCore) => core.thingsFor("reed", { page: true }).find((t: { kind: string }) => t.kind === "lake")?.state?.lake_craft;
  const w = world(dir);
  await sleep(1200);
  w.order("reed", "launch Verdigris");
  await sleep(1200);
  expect(seenBy(w.core)).toMatchObject({ known: true, open: true, craft: [{ id: "reed/verdigris" }] });
  w.core.close(); open.splice(open.indexOf(w.core), 1);
  const off = world(dir, { off: true });
  expect(seenBy(off.core)).toEqual({ known: false });                      // not the last picture, sailing on with nothing under it
  expect(off.order("reed", "throttle 50")).toMatchObject({ ok: false });   // refused at once, never "waiting" for an answer that can't come
  expect(off.row().orders ?? []).toEqual([]);
  off.core.close(); open.splice(open.indexOf(off.core), 1);
  const back = world(dir);
  await sleep(1500);
  expect(craftOf(back.row(), "reed/verdigris")).toBeTruthy();
}, 20_000);

test("a lock filling with nobody out is stepped full at the kernel's due times; a quiet lake isn't stepped", async () => {
  const w = world(folder());
  await sleep(1200);
  const quiet = w.row().stepped_at;
  await sleep(1200);
  expect(w.row().stepped_at).toBe(quiet);                                  // nobody out, nothing owed: no step
  expect(w.row().due_ms).toBeNull();
  w.order("ellis", "fill lock");
  await sleep(1000);
  expect(w.row().out).toBe(0);
  expect(typeof w.row().due_ms).toBe("number");                            // work owed on an empty lake
  await sleep(13_000);                                                     // 2.4 m at 0.2 m/s
  expect(w.row().reading.works["the Cut"].lock_m).toBeCloseTo(2.4, 6);     // filled in steps of whatever length the clock gave, so not to the last bit
  expect(w.row().due_ms).toBeNull();
  expect(w.row().checkpoint.lock.level).toBeCloseTo(2.4, 6);                         // nothing shown that the checkpoint doesn't hold
}, 30_000);

test("an order sent twice with the caller's own request id is one order, done once", async () => {
  const w = world(folder());
  await sleep(1200);
  const a = w.order("reed", "launch Verdigris", "r-1"), b = w.order("reed", "launch Verdigris", "r-1");
  expect(a.order_id).toBe(b.order_id);
  expect(b.again).toBe(true);
  await sleep(1200);
  const c = w.order("reed", "launch Verdigris", "r-1");                  // and after it was answered
  expect(c.order_id).toBe(a.order_id);
  await sleep(800);
  expect(w.row().answered.filter((x: { order_id: string }) => x.order_id === a.order_id)).toHaveLength(1);
  expect(w.row().checkpoint.applied).toHaveLength(1);
}, 20_000);

test("an order the lake refuses is committed as refused, not as done (`refused` was dropped and the transport's ok kept)", async () => {
  const w = world(folder());
  await sleep(1200);
  const r = w.order("reed", "steer 90");                                 // nothing out: the lake refuses it
  await sleep(1000);
  const a = w.row().answered.find((x: { order_id: string }) => x.order_id === r.order_id);
  expect(a.refused).toBe(true);
  expect(a.words).toBe("you have nothing out");
}, 20_000);

// The pilots' door: the kernel holds the socket and the caller; the world takes each line as its own
// order, and the caller is answered only after the commit that holds it. The stand-in's inbox is run/door.jsonl, its answers replies.jsonl.
const knock = (dir: string, line: object) => appendFileSync(join(dir, "run", "door.jsonl"), JSON.stringify(line) + "\n");
const told = (dir: string) => (existsSync(join(dir, "run", "replies.jsonl")) ? readFileSync(join(dir, "run", "replies.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

test("a pilot at the door is ordered once, by the world, and told only after it is committed", async () => {
  const dir = folder(), w = world(dir, { door: true });
  await sleep(1200);
  const quiet = w.row().stepped_at;
  knock(dir, { req_id: "7", who: "reed", verb: "launch", args: { name: "Verdigris" } });
  await sleep(2500);                                                       // a peek within the second, the order, the commit, the reply
  const a = w.row().answered.find((x: { order_id: string }) => x.order_id === "reed:7");
  expect(a.words).toBe("Verdigris lets go");
  expect(a.replied).toBe(true);
  expect(w.row().checkpoint.applied).toEqual(["reed:7"]);              // committed with its checkpoint
  expect(told(dir)).toEqual([{ req_id: "7", answer: { lines: ["Verdigris lets go"] } }]);
  expect(w.row().stepped_at).not.toBe(quiet);                             // the order stepped the lake
}, 20_000);

test("an empty door commits nothing; a world that dies between its commit and its reply tells the caller once it is back, and does the order once", async () => {
  const dir = folder(), w = world(dir, { door: true });
  await sleep(1500);
  const seq = w.row().seq;
  await sleep(2200);                                                       // two empty peeks
  expect(w.row().seq).toBe(seq);
  knock(dir, { req_id: "8", who: "reed", verb: "launch", args: { name: "Verdigris", die_on_reply: true } });
  await sleep(5000);                                                       // ordered and committed; the worker dies at the reply; a new one loads the checkpoint
  const a = w.row().answered.filter((x: { order_id: string }) => x.order_id === "reed:8");
  expect(a).toHaveLength(1);
  expect(a[0].replied).toBe(true);
  expect(told(dir).map((r: { req_id: string }) => r.req_id)).toEqual(["8"]);
  expect(w.row().checkpoint.applied).toEqual(["reed:8"]);              // done once
  expect(w.row().loaded_epoch).toBe(2);                                    // and it was a new worker that told the caller
}, 20_000);
