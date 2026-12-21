/**
 * The fridge's actions from the person's page (the human behind this repository: "I can't interact with the fridge or the messages on it, nor answer
 * or do anything with it"). POST /api/fridge/call passes one of the house's own actions to the
 * talk with their token: only the actions their page offers, only the fields each takes, and only from their own account, so who acted is
 * always the talk's word, never the body's. Red before house-state.ts had a fridgeCallRoute.
 */
import { expect, test } from "bun:test";
import * as houseState from "../house-state.ts";

type Sent = { url: string; headers: Record<string, string>; body: any };

function rig(o: { owner?: boolean; elsewhere?: boolean; answer?: (body: any) => Response; down?: boolean } = {}) {
  const sent: Sent[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    if (o.down) throw new Error("connection refused");
    const body = JSON.parse(String(init.body));
    sent.push({ url, headers: init.headers as Record<string, string>, body });
    return o.answer ? o.answer(body) : Response.json({ id: "n1", version: 4, state: "done" });
  }) as unknown as typeof fetch;
  const route = (houseState as any).fridgeCallRoute({ commons: "http://talk", token: "jo-token", fetch: fakeFetch, owner: () => o.owner ?? true, elsewhere: o.elsewhere });
  const call = async (body: unknown, method = "POST") => {
    const r: Response = await route(new Request("http://w/api/fridge/call", method === "POST" ? { method, body: JSON.stringify(body) } : { method }));
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  return { sent, call };
}

test("an action his page offers goes to the talk's house as him, with only the fields that action takes", async () => {
  const { sent, call } = rig();
  const r = await call({ action: "approve", id: "n1", version: 3, note: "Yes, the GPU for one bake.", actor: "reed", holder: "birch:main", assessment: { fence: false } });
  expect(r.status).toBe(200);
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("http://talk/v2/api/house");
  expect(sent[0].headers.authorization).toBe("Bearer jo-token");
  // Who acted is the talk's to say from the token: nothing the body names as actor, holder or assessment is passed on.
  expect(sent[0].body).toEqual({ action: "approve", id: "n1", version: 3, note: "Yes, the GPU for one bake." });
});

test("the talk's answer comes back as it said it, a refusal's status and words included", async () => {
  const { call } = rig({ answer: () => Response.json({ error: "This note changed since you read it." }, { status: 409 }) });
  const r = await call({ action: "done", id: "n1", version: 2, note: "Walked it." });
  expect(r.status).toBe(409);
  expect(r.body).toEqual({ error: "This note changed since you read it." });
});

test("reading the fridge and one note whole, posting a note or a part, keeping or offering a part, and finishing, letting go or closing as stale all pass", async () => {
  const { sent, call } = rig();
  for (const body of [
    { action: "state" },
    { action: "get", id: "n1" },
    { action: "create", title: "Fix the gate", why: "It sticks.", next_action: "Plane it.", done_when: "It swings.", room: "workshop", parent: "p1" },
    { action: "offer", id: "n1", version: 1, to: "wren", note: "Yours if you want it." },
    { action: "checking", id: "n1", version: 1, note: "Looked.", next_check: 1 },
    { action: "verify", id: "n1", version: 2, note: "Looked." },
    { action: "done", id: "n1", version: 3, note: "Looked." },
    { action: "close", id: "n1", version: 1, note: "Done." },
    { action: "release", id: "n1", version: 1, note: "Not mine after all." },
    { action: "retire", id: "n1", version: 1, note: "Moot now.", parts: [{ id: "p2", version: 3 }], holder: "x" },
  ]) expect((await call(body)).status).toBe(200);
  expect(sent.map((s) => s.body.action)).toEqual(["state", "get", "create", "offer", "checking", "verify", "done", "close", "release", "retire"]);
  expect(sent[9].body).toEqual({ action: "retire", id: "n1", version: 1, note: "Moot now.", parts: [{ id: "p2", version: 3 }] });
  expect(sent[2].body.parent).toBe("p1");
});

test("keeping a part sends only which note and its version: the talk holds it as his own, never as a seat the body names", async () => {
  const { sent, call } = rig();
  expect((await call({ action: "claim", id: "n1", version: 2, holder: "reed:main", assessment: { fence: false } })).status).toBe(200);
  expect(sent[0].body).toEqual({ action: "claim", id: "n1", version: 2 });
});

test("what his page doesn't offer is refused before the talk is asked", async () => {
  const { sent, call } = rig();
  for (const action of ["decline", "gate", "quick", "activity", "scene", "pet", "receive.register", "waiting", "toString", "__proto__", 7]) {
    const r = await call({ action, id: "n1", version: 1 });
    expect(r.status).toBe(400);
  }
  expect((await call([{ action: "state" }])).status).toBe(400);
  expect((await call("state")).status).toBe(400);
  expect(sent).toHaveLength(0);
});

test("only his own account acts, only by POST, and not while the fridge still lives with the old talk", async () => {
  const notHim = rig({ owner: false });
  expect((await notHim.call({ action: "state" })).status).toBe(403);
  expect(notHim.sent).toHaveLength(0);
  const read = rig();
  expect((await read.call(null, "GET")).status).toBe(405);
  const elsewhere = rig({ elsewhere: true });
  const r = await elsewhere.call({ action: "state" });
  expect(r.status).toBe(409);
  expect(r.body.elsewhere).toBe(true);
  expect(elsewhere.sent).toHaveLength(0);
});

test("a talk that doesn't answer is a 503 that says to refresh, never a retry", async () => {
  const { call } = rig({ down: true });
  const r = await call({ action: "done", id: "n1", version: 3, note: "Walked it." });
  expect(r.status).toBe(503);
  expect(r.body.unknown).toBe(true);
  expect(r.body.error).toContain("Refresh before trying again");
});
