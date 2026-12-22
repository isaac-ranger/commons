import { expect, test } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { windowApi } from "../window-api.ts";
import { baseHouseAt } from "../base-house.ts";

// An order for the lake from the page: taken by the world, answered on the lake's next step, and told to whoever gave it.
const root = join(import.meta.dir, "..", "..");
function page(world: (q: any) => any) {
  const asked: any[] = [];
  const api = windowApi({
    walks: baseHouseAt(root).walks, layout: join(root, "godot", "data", "house_layout.json"), web: join(root, "home", "web"), live: join(tmpdir(), "no-live"), now: () => 0,
    backend: { ask: async (q: any) => { if (q.op === "whoami") return { ok: true, name: "jo", verified: true }; asked.push(q); return world(q); }, listen: () => () => {} },
  });
  const send = async (init: RequestInit) => { const r = await api("/api/lake", new Request("http://127.0.0.1/api/lake", init)); return { status: r.status, body: (await r.json()) as any }; };
  return { asked, send, order: (words: unknown) => send({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ words }) }) };
}

test("an order waits for the lake's answer and brings back its words", async () => {
  let looks = 0;
  const p = page((q) => (q.op === "lake.order" ? { ok: true, order_id: "a" } : ++looks < 3 ? { ok: true, answered: false } : { ok: true, answered: true, refused: false, words: "Wren floats" }));
  expect(await p.order(" launch Wren ")).toEqual({ status: 200, body: { ok: true, refused: false, words: "Wren floats" } });
  expect(p.asked[0]).toEqual({ op: "lake.order", words: "launch Wren" });
  expect(p.asked.slice(1).every((q) => q.op === "lake.answer" && q.order_id === "a")).toBe(true);
});

test("the lake's no is an answer, and a world with no lake is a refusal", async () => {
  const no = page((q) => (q.op === "lake.order" ? { ok: true, order_id: "a" } : { ok: true, answered: true, refused: true, words: "the lake: launch which?" }));
  expect((await no.order("launch")).body).toEqual({ ok: true, refused: true, words: "the lake: launch which?" });
  const none = page(() => ({ ok: false, why: "the world isn't holding the lake" }));
  expect(await none.order("look")).toEqual({ status: 409, body: { ok: false, why: "the world isn't holding the lake" } });
});

test("nothing is sent for an empty order or a read", async () => {
  const p = page(() => ({ ok: true }));
  expect((await p.order("  ")).status).toBe(400);
  expect((await p.order(7)).status).toBe(400);
  expect((await p.send({ method: "GET" })).status).toBe(405);
  expect(p.asked).toEqual([]);
});
