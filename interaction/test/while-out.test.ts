/**
 * "While you were out" on the person's page (the human behind this repository: "have something that is a "while you were out" with messages that are
 * somewhat important that you want me to see that I might miss"). The lines come from the household's store through its own helper;
 * whether they have seen one is the window's own record, never the store's. Red before house-state.ts had a whileOutRoute.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as houseState from "../house-state.ts";

const HELPER = join(import.meta.dir, "fixtures", "while-out-helper.py");
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function place(owner: (req: Request) => boolean = () => true, helper = HELPER) {
  const dir = mkdtempSync(join(tmpdir(), "while-out-")); made.push(dir);
  const store = join(dir, "store"); mkdirSync(join(store, "items"), { recursive: true });
  const put = (id: string, at: string, line: string, extra: Record<string, unknown> = {}) =>
    writeFileSync(join(store, "items", `${id}.json`), JSON.stringify({ id, from: id.split("-")[1], at, line, ...extra }));
  const route = houseState.whileOutRoute({ store, seen: join(dir, "page", "seen.json"), helper, owner });
  const get = async () => { const r = await route(new Request("http://w/api/while-out"), "/api/while-out"); return { status: r.status, body: await r.json() as any }; };
  const seen = async (ids: unknown) => {
    const r = await route(new Request("http://w/api/while-out/seen", { method: "POST", body: JSON.stringify({ ids }) }), "/api/while-out/seen");
    return { status: r.status, body: await r.json() as any };
  };
  return { dir, store, put, route, get, seen };
}

test("a line he hasn't marked seen shows, newest first, with who, when and its link", async () => {
  const w = place();
  w.put("20260301T093809-reed-cf81f5", "2026-03-01T09:38:09Z", "The bread is out of the oven.", { link: "http://127.0.0.1:18883/" });
  w.put("20260301T094003-ellis-358770", "2026-03-01T09:40:03Z", "The boat is back at the jetty.");
  const { status, body } = await w.get();
  expect(status).toBe(200);
  expect(body.ok).toBe(true);
  expect(body.items.map((i: any) => i.id)).toEqual(["20260301T094003-ellis-358770", "20260301T093809-reed-cf81f5"]);
  expect(body.items[1]).toMatchObject({ from: "reed", at: "2026-03-01T09:38:09Z", link: "http://127.0.0.1:18883/" });
  expect(body.earlier).toEqual([]);
  expect(body.unreadable).toBe(0);
});

test("Seen takes the lines he saw off the panel and keeps them under Earlier; a line in the same second that he didn't see stays", async () => {
  const w = place();
  w.put("20260301T094003-ellis-0ea933", "2026-03-01T09:40:03Z", "The gate latch is mended.");
  const before = await w.get();
  expect(before.body.items.length).toBe(1);
  expect((await w.seen(before.body.items.map((i: any) => i.id))).status).toBe(200);
  // written in the same second, after his page last read: he never saw it, so it isn't swept up with the one he did
  w.put("20260301T094003-ellis-358770", "2026-03-01T09:40:03Z", "The boat is back at the jetty.");
  const after = await w.get();
  expect(after.body.items.map((i: any) => i.id)).toEqual(["20260301T094003-ellis-358770"]);
  expect(after.body.earlier.map((i: any) => i.id)).toEqual(["20260301T094003-ellis-0ea933"]);
});

test("a record that won't read is counted and the rest still show", async () => {
  const w = place();
  w.put("20260301T093809-reed-cf81f5", "2026-03-01T09:38:09Z", "The bread is out of the oven.");
  writeFileSync(join(w.store, "items", "20260301T093900-wren-aaaaaa.json"), "{ not json");
  const { body } = await w.get();
  expect(body.items.map((i: any) => i.id)).toEqual(["20260301T093809-reed-cf81f5"]);
  expect(body.unreadable).toBe(1);
});

test("the page can't write the store: a write to the lines is refused, and Seen records only lines the store has, outside it", async () => {
  const w = place();
  w.put("20260301T093809-reed-cf81f5", "2026-03-01T09:38:09Z", "The bread is out of the oven.");
  const storeBefore = readdirSync(join(w.store, "items")).sort();
  const post = await w.route(new Request("http://w/api/while-out", { method: "POST", body: JSON.stringify({ line: "hello" }) }), "/api/while-out");
  expect(post.status).toBe(405);
  expect((await w.seen("20260301T093809-reed-cf81f5")).status).toBe(400);           // not a list
  await w.seen(["20260301T093809-reed-cf81f5", "20991231T000000-nobody-000000", "../../etc"]);
  expect(readdirSync(join(w.store, "items")).sort()).toEqual(storeBefore);
  expect(JSON.parse(readFileSync(join(w.dir, "page", "seen.json"), "utf8")).seen).toEqual(["20260301T093809-reed-cf81f5"]);
});

test("a store that isn't there is said, never shown as nothing while he was out", async () => {
  const w = place();
  rmSync(w.store, { recursive: true });
  const { status, body } = await w.get();
  expect(status).toBe(503);
  expect(body).toMatchObject({ ok: false, unknown: true });
  expect(body.unset).toBeUndefined();   // set up, and not answering: never mistaken for a house without it
});

test("only his own account reads the lines or marks them seen: another caller on this machine is refused, and nothing is written", async () => {
  const w = place(() => false);
  w.put("20260301T093809-reed-cf81f5", "2026-03-01T09:38:09Z", "The bread is out of the oven.");
  const read = await w.get();
  expect(read.status).toBe(403);
  expect(JSON.stringify(read.body)).not.toContain("The bread is out");
  expect((await w.seen(["20260301T093809-reed-cf81f5"])).status).toBe(403);
  expect(() => readFileSync(join(w.dir, "page", "seen.json"))).toThrow();
});

test("without a helper neither reading nor marking a line looks like an empty inbox", async () => {
  const w = place(() => true, "");
  for (const result of [await w.get(), await w.seen([])]) {
    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({ ok: false, unknown: true });
    expect(result.body.why).toContain("COMMONS_WHILE_OUT_HELPER");
  }
  // ...and a reading says it isn't set up here (`unset`), so a page can leave the shelf out rather than apologise for it;
  // a store that is set up and won't answer is never marked so (the test above).
  expect((await w.get()).body.unset).toBe(true);
  expect(() => readFileSync(join(w.dir, "page", "seen.json"))).toThrow();
});
