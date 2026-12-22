/** The household's papers, by the programs that ship: who may ask, who may answer, and whose name goes on a thing. */
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "papers-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
for (const v of ["COMMONS_ASK_HELPER", "COMMONS_WHILE_OUT_HELPER"]) delete process.env[v];
process.env.COMMONS_ASKS = join(dir, "asks"); process.env.COMMONS_WHILE_OUT = join(dir, "while-out"); process.env.COMMONS_CARDS_DIR = join(dir, "cards");
const { requests } = await import("../src/requests");
const { card, tell } = await import("../src/papers");

const house = { siblings: ["ellis", "wren"], humans: ["jo"] };
const as = (name: string, kind = "agent") => ({ authenticated: true, principal: { name, kind } }) as any;
const jo = as("jo", "human"), visitor = as("visitor-1", "human");
const said = async (r: Promise<Response>) => { const x = await r; return { status: x.status, ...((await x.json()) as any) }; };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

test("an agent asks, only the person answers, and the answer comes back to the one who asked", async () => {
  const what = { what: "May I plant the bed by the door?", why: "It is empty." };
  // A name in the body is not who you are: the key's name goes on it.
  const asked = await said(requests(as("ellis"), { action: "ask", actor: "jo", from: "jo", ...what }, house));
  expect(asked.status).toBe(200);
  const open = (await said(requests(jo, { action: "list" }, house))).requests;
  expect(open.map((r: any) => [r.request.from, r.request.what])).toEqual([["ellis", what.what]]);
  const { id } = open[0].request, version = open[0].version;
  expect((await said(requests(as("ellis"), { action: "answer", id, version, choice: "yes" }, house))).status).toBe(403);
  expect((await said(requests(jo, { action: "ask", ...what }, house))).status).toBe(403);
  expect((await said(requests(visitor, { action: "list" }, house))).status).toBe(403);
  expect((await said(requests(jo, { action: "answer", id, version: "0".repeat(64), choice: "yes" }, house))).status).toBe(409);
  expect((await said(requests(jo, { action: "answer", id, version, choice: "yes", note: "South side." }, house))).status).toBe(200);
  expect(JSON.stringify(await said(requests(as("wren"), { action: "mine" }, house)))).not.toContain(id);
  const mine = JSON.stringify(await said(requests(as("ellis"), { action: "mine" }, house)));
  expect(mine).toContain(id); expect(mine).toContain("South side.");
});

test("a line for the person carries the name on the key, and a visitor leaves none", async () => {
  expect((await said(tell(as("ellis"), { line: "The basil came up.", actor: "jo" }, house))).status).toBe(200);
  expect((await said(tell(visitor, { line: "Buy this." }, house))).status).toBe(403);
  const { WHILE_OUT_HELPER, helperSays } = await import("../src/papers");
  const read = JSON.stringify(await (await helperSays(WHILE_OUT_HELPER(), [join(dir, "while-out")], {})).json());
  expect(read).toContain("The basil came up."); expect(read).toContain("ellis"); expect(read).not.toContain("Buy this.");
});

test("a card belongs to the one who made it, and its picture is a picture", async () => {
  const c = { name: "garden-plan", title: "The bed by the door", image: { type: "image/png", data: PNG }, caption: "Four rows" };
  expect(await said(card(as("ellis"), c, house))).toMatchObject({ status: 200, say: "[card: garden-plan]" });
  expect((await said(card(as("wren"), { ...c, title: "Mine now" }, house))).status).toBe(409);
  expect((await said(card(as("ellis"), { ...c, title: "Two rows" }, house))).status).toBe(200);
  expect(readFileSync(join(dir, "cards", "garden-plan.json"), "utf8")).toContain("Two rows");
  for (const bad of [{ name: "../out" }, { name: "page", image: { type: "text/html", data: PNG } }, { name: "page", image: { type: "image/jpeg", data: PNG } }, { name: "page", caption: "" }])
    expect((await said(card(as("ellis"), { ...c, ...bad }, house))).status).toBe(400);
  expect((await said(card(visitor, { ...c, name: "ad" }, house))).status).toBe(403);
  expect(existsSync(join(dir, "cards", "page.json")) || existsSync(join(dir, "cards", "ad.json"))).toBe(false);
});
