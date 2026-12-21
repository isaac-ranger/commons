/**
 * The human behind this repository wanted asks "integrated into the house". The window checks its
 * owner and sends the version they read. The fixture store supplies the signature.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as houseState from "../house-state.ts";

const HELPER = join(import.meta.dir, "fixtures", "ask-helper.py");
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function store(helper = HELPER) {
  const dir = mkdtempSync(join(tmpdir(), "ask-answer-")); made.push(dir);
  writeFileSync(join(dir, ".fixture"), "test");
  for (const s of ["open", "answered", "closed"]) mkdirSync(join(dir, s));
  const put = (id: string, extra: Record<string, unknown> = {}) => writeFileSync(join(dir, "open", `${id}.json`), JSON.stringify({
    id, from: "reed", at: "2026-03-01T16:00:00Z", what: "May I take the oven for an hour?", why: "The loaves are proved.", kind: "service", ...extra,
  }));
  const list = async () => {
    const r = await houseState.asksRoute({ dir, helper })(new Request("http://w/api/asks"));
    return (await r.json()) as any;
  };
  const answer = async (body: unknown, owner = true, extra: Pick<houseState.AsksOpts, "elsewhere"> = {}) => {
    const route = houseState.askAnswerRoute({ dir, helper, owner: () => owner, ...extra });
    const r: Response = await route(new Request("http://w/api/asks/answer", { method: "POST", body: JSON.stringify(body) }));
    return { status: r.status, body: (await r.json()) as any };
  };
  const where = (id: string) => ["open", "answered", "closed"].filter((s) => existsSync(join(dir, s, `${id}.json`)));
  return { dir, put, list, answer, where };
}

test("an open ask carries the version Jo read, and the store signs the answer", async () => {
  const s = store();
  s.put("reed-oven-1");
  const listed = await s.list();
  expect(listed.ok).toBe(true);
  expect(listed.open).toHaveLength(1);
  expect(listed.open[0]).toMatchObject({ id: "reed-oven-1", from: "reed", why: "The loaves are proved.", kind: "service" });
  expect(listed.open[0].version).toMatch(/^[a-f0-9]{64}$/);
  const { status, body } = await s.answer({ id: "reed-oven-1", version: listed.open[0].version, choice: "yes", note: "Go ahead, then say when it's free.", by: "reed", actor: "reed" });
  expect(status).toBe(200);
  expect(body).toMatchObject({ ok: true, id: "reed-oven-1", state: "answered" });
  expect(body.verdict).toMatchObject({ choice: "yes", by: "jo", note: "Go ahead, then say when it's free." });
  expect(s.where("reed-oven-1")).toEqual(["answered"]);
  const on = JSON.parse(readFileSync(join(s.dir, "answered", "reed-oven-1.json"), "utf8"));
  expect(on.verdict).toMatchObject({ choice: "yes", by: "jo" });
  expect((await s.list()).open).toEqual([]);   // the answered request leaves the open list
});

test("only the owner answers and a refusal leaves the ask open", async () => {
  const s = store();
  s.put("reed-oven-2");
  const v = (await s.list()).open[0].version;
  const { status, body } = await s.answer({ id: "reed-oven-2", version: v, choice: "yes" }, false);
  expect(status).toBe(403);
  expect(body.ok).toBe(false);
  expect(s.where("reed-oven-2")).toEqual(["open"]);
});

test("when the asks live elsewhere, the page says so and answers nothing", async () => {
  const s = store();
  s.put("reed-oven-3");
  const v = (await s.list()).open[0].version;
  const { status, body } = await s.answer({ id: "reed-oven-3", version: v, choice: "no" }, true, { elsewhere: true });
  expect(status).toBe(409);
  expect(body).toMatchObject({ ok: false, elsewhere: true });
  expect(s.where("reed-oven-3")).toEqual(["open"]);
});

test("a changed ask needs a fresh look before it can be answered", async () => {
  const s = store();
  s.put("reed-oven-4");
  const v = (await s.list()).open[0].version;
  s.put("reed-oven-4", { what: "May I take the oven for two hours?" });   // the asker changed it after the page read it
  const { status, body } = await s.answer({ id: "reed-oven-4", version: v, choice: "yes" });
  expect(status).toBe(409);
  expect(body.ok).toBe(false);
  expect(s.where("reed-oven-4")).toEqual(["open"]);
});

test("an answer without the displayed version, or that isn't yes or no, or a GET, is refused before the store is touched", async () => {
  const s = store();
  s.put("reed-oven-5");
  const v = (await s.list()).open[0].version;
  expect((await s.answer({ id: "reed-oven-5", choice: "yes" })).status).toBe(400);
  expect((await s.answer({ id: "reed-oven-5", version: v, choice: "maybe" })).status).toBe(400);
  expect((await s.answer({ id: "../open/reed-oven-5", version: v, choice: "yes" })).status).toBe(400);
  expect((await s.answer({ id: "reed-oven-5", version: v, choice: "yes", note: "x".repeat(301) })).status).toBe(400);
  const route = houseState.askAnswerRoute({ dir: s.dir, helper: HELPER, owner: () => true });
  expect((await route(new Request("http://w/api/asks/answer"))).status).toBe(405);
  expect(s.where("reed-oven-5")).toEqual(["open"]);
  expect(readdirSync(join(s.dir, "answered"))).toEqual([]);
});

test("without an ask helper the page reports the missing setting and leaves the ask alone", async () => {
  const s = store("");
  s.put("reed-paint");
  const listed = await houseState.asksRoute({ dir: s.dir, helper: "" })(new Request("http://w/api/asks"));
  const answer = await s.answer({ id: "reed-paint", version: "0".repeat(64), choice: "no" });
  expect(listed.status).toBe(503);
  expect(answer.status).toBe(503);
  const listedBody = await listed.json() as any;
  for (const result of [listedBody, answer.body]) {
    expect(result).toMatchObject({ ok: false, unknown: true });
    expect(result.why).toContain("COMMONS_ASK_HELPER");
  }
  expect(listedBody.unset).toBe(true);   // the reading says the asks aren't set up here, so a page has nothing to apologise for
  expect(s.where("reed-paint")).toEqual(["open"]);
});
