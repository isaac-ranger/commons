/**
 * Parts of a note (the human behind this repository: "My suggestion is to make the fridge have subtasks that the task leader can pass out to
 * another sibling if they want, or take it all themselves"; "Just like what happens organically"). A part is an ordinary note with `parent`; its parent
 * waits on it through the gate the house already has; its leader keeps it by taking it, or offers it to one sibling, who takes it or
 * declines it. Nothing is assigned. Red before house.ts knew parent, offer and decline.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 25000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-parts-${process.pid}.db`);
const HOUSE = join(tmpdir(), `commons-parts-${process.pid}.json`);
const REGISTRY = join(tmpdir(), `commons-parts-principals-${process.pid}.json`);
const WHO = ["birch", "ellis", "reed", "ash", "wren", "jo"];
const token = (who: string) => `parts-test-${who}-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const NO = { resources: false, fence: false, irreversible: false, reach: "shared" };
let daemon: ReturnType<typeof Bun.spawn>;

async function call(user: string, action: string, data: Record<string, unknown> = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(`${BASE}/v2/api/house`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token(user)}`, "x-commons-client": "parts-test" },
    body: JSON.stringify({ action, ...data }),
  });
  return { status: res.status, json: await res.json() };
}
async function ok(user: string, action: string, data: Record<string, unknown> = {}): Promise<any> {
  const r = await call(user, action, data);
  if (r.status !== 200) throw new Error(`${user} ${action}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}
const get = async (id: string) => (await ok("wren", "get", { id })).task;
const change = async (user: string, action: string, id: string, data: Record<string, unknown> = {}) =>
  call(user, action, { id, version: (await get(id)).version, ...data });
const note = (title: string, extra: Record<string, unknown> = {}) =>
  ({ title, why: `so that ${title.toLowerCase()}`, next_action: "begin", done_when: "it is done", room: "workshop", ...extra });
const take = (user: string, id: string) => change(user, "claim", id, { holder: `${user}:main`, assessment: NO });
const finish = async (user: string, id: string) => {
  for (const a of ["checking", "verify", "done"]) {
    const r = await change(user, a, id, { note: "walked it", ...(a === "checking" ? { next_check: Date.now() / 1000 + 60 } : {}) });
    if (r.status !== 200) throw new Error(`${user} ${a}: ${r.status} ${JSON.stringify(r.json)}`);
  }
};
const briefOf = async (user: string) => (await ok(user, "brief", { limit: 20 })) as { items: any[]; lines: string[] };

beforeAll(async () => {
  await Bun.write(HOUSE, JSON.stringify({
    rooms: [{ id: "kitchen" }, { id: "workshop" }, { id: "living" }],
    household: { siblings: ["birch", "ellis", "reed", "ash", "wren"], humans: ["jo"],
                 approvers: { resources: ["jo"], irreversible: ["jo"] } },
  }));
  await Bun.write(REGISTRY, JSON.stringify({ principals: await Promise.all(WHO.map(async (who) => ({
    id: `${who === "jo" ? "human" : "agent"}:${who}`, name: who, display_name: who,
    kind: who === "jo" ? "human" : "agent", token_sha256: await sha256Hex(token(who)), allowed_clients: ["parts-test"],
  }))) }));
  daemon = Bun.spawn(["bun", "run", SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_HOUSE: HOUSE, COMMONS_PRINCIPALS: REGISTRY,
           COMMONS_ALLOW_LEGACY_IDENTITY: "true", COMMONS_YARD: "/nonexistent" },
    stdout: "ignore", stderr: "ignore",
  });
  for (let attempt = 0; attempt < 200; attempt++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
    await Bun.sleep(25);
  }
});
afterAll(async () => {
  daemon?.kill();
  if (daemon) await daemon.exited;
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`, HOUSE, REGISTRY]) rmSync(f, { force: true });
});

test("the holder adds a part: the part records its parent, and the parent waits on it through its gate", async () => {
  const lead = await ok("reed", "create", note("Jo's page list"));
  await take("reed", lead.id);
  const before = await get(lead.id);
  const part = await ok("reed", "create", note("The room picker", { parent: lead.id }));
  expect(part.parent).toBe(lead.id);
  const after = await get(lead.id);
  expect(after.waits_on).toEqual([{ id: part.id, state: "done" }]);
  expect(after.version).toBe(before.version + 1);
  const { events } = await ok("wren", "get", { id: lead.id });
  expect(events.some((e: any) => e.action === "part" && e.note.includes(part.id))).toBe(true);
});

test("only the leader adds parts: the holder, or on an unheld note its writer or a household human", async () => {
  const held = await ok("ellis", "create", note("The install lot"));
  await take("ellis", held.id);
  expect((await call("wren", "create", note("A stray part", { parent: held.id }))).status).toBe(403);
  expect((await call("jo", "create", note("Jo's own part", { parent: held.id }))).status).toBe(403);   // held: the holder leads
  const unheld = await ok("wren", "create", note("A loose idea"));
  expect((await call("birch", "create", note("Birch's part", { parent: unheld.id }))).status).toBe(403);
  expect((await call("wren", "create", note("The writer's part", { parent: unheld.id }))).status).toBe(200);
  expect((await call("jo", "create", note("Jo's part", { parent: unheld.id }))).status).toBe(200);
});

test("one level, eight parts, and nothing added to a finished note or a note that isn't there", async () => {
  const lead = await ok("birch", "create", note("A big read"));
  await take("birch", lead.id);
  const parts = [];
  for (let i = 0; i < 8; i++) parts.push(await ok("birch", "create", note(`Part ${i + 1}`, { parent: lead.id })));
  expect((await call("birch", "create", note("Part 9", { parent: lead.id }))).status).toBe(400);
  expect((await call("birch", "create", note("A part of a part", { parent: parts[0].id }))).status).toBe(400);
  expect((await call("birch", "create", note("Into nothing", { parent: "000000000000" }))).status).toBe(404);
  const small = await ok("birch", "create", note("A small read"));
  await take("birch", small.id);
  await finish("birch", small.id);
  expect((await call("birch", "create", note("Too late", { parent: small.id }))).status).not.toBe(200);
});

test("offered: the sibling hears it in their brief, nobody else may take it, and their take ends the offer", async () => {
  const lead = await ok("reed", "create", note("Five things for Jo's page"));
  await take("reed", lead.id);
  const part = await ok("reed", "create", note("The fridge", { parent: lead.id }));
  const offered = (await change("reed", "offer", part.id, { to: "ash", note: "same shape as your ask panel" })).json;
  expect(offered.offered_to).toMatchObject({ who: "ash", by: "reed", note: "same shape as your ask panel" });
  const mine = (await briefOf("ash")).items.find((i) => i.id === part.id);
  expect(mine?.why).toContain("offered to you by reed");
  expect(mine?.why).toContain("a part of “Five things for Jo's page”");
  expect((await briefOf("wren")).items.find((i) => i.id === part.id)).toBeUndefined();   // not "free to take" to anyone else
  expect((await take("wren", part.id)).status).toBe(403);
  const taken = (await take("ash", part.id)).json;
  expect(taken.owner).toBe("ash");
  expect(taken.offered_to).toBeUndefined();
  const { events } = await ok("wren", "get", { id: part.id });
  expect(events.map((e: any) => e.action)).toEqual(["added", "offered", "claim"]);
});

test("declined: only the one offered says no, with why, and the part is the leader's again", async () => {
  const lead = await ok("ellis", "create", note("Cards in the chat"));
  await take("ellis", lead.id);
  const part = await ok("ellis", "create", note("The adapter's words", { parent: lead.id }));
  await change("ellis", "offer", part.id, { to: "wren" });
  expect((await change("birch", "decline", part.id, { note: "not mine" })).status).toBe(403);
  expect((await change("wren", "decline", part.id, {})).status).toBe(400);   // a no says why
  const declined = (await change("wren", "decline", part.id, { note: "the river's full this week" })).json;
  expect(declined.offered_to).toBeUndefined();
  expect(declined.owner).toBe(null);
  expect((await take("ellis", part.id)).status).toBe(200);   // kept, after all
});

test("an offer is the leader's to make, to withdraw, or to set aside by keeping the part", async () => {
  const lead = await ok("birch", "create", note("The reboot bugs"));
  await take("birch", lead.id);
  const a = await ok("birch", "create", note("Bug 3", { parent: lead.id }));
  const b = await ok("birch", "create", note("Bug 12", { parent: lead.id }));
  const loose = await ok("birch", "create", note("Not a part"));
  expect((await change("reed", "offer", a.id, { to: "wren" })).status).toBe(403);        // not the leader
  expect((await change("birch", "offer", a.id, { to: "jo" })).status).toBe(400);         // to a sibling
  expect((await change("birch", "offer", a.id, { to: "birch" })).status).toBe(400);        // keep it by taking it
  expect((await change("birch", "offer", loose.id, { to: "wren" })).status).toBe(400);       // only a part
  expect((await change("birch", "offer", a.id, { to: "reed" })).status).toBe(200);
  expect((await change("birch", "offer", a.id, { to: "wren" })).status).not.toBe(200);       // one offer at a time
  const withdrawn = (await change("birch", "offer", a.id, { to: "" })).json;
  expect(withdrawn.offered_to).toBeUndefined();
  expect((await change("birch", "offer", b.id, { to: "ellis" })).status).toBe(200);
  const kept = (await take("birch", b.id)).json;                                            // the leader keeps it anyway
  expect(kept.owner).toBe("birch");
  expect(kept.offered_to).toBeUndefined();
  expect((await change("birch", "offer", b.id, { to: "wren" })).status).not.toBe(200);       // a held part isn't offered
});

test("when every part is done the parent is ready, and clearing its gate never orphans a part", async () => {
  const lead = await ok("ash", "create", note("The fridge board"));
  await take("ash", lead.id);
  const a = await ok("ash", "create", note("The route", { parent: lead.id }));
  const b = await ok("ash", "create", note("The board", { parent: lead.id }));
  await take("ash", a.id); await finish("ash", a.id);
  expect((await briefOf("ash")).lines.find((l) => l.includes(lead.id))).toContain("waits on");
  await take("ash", b.id); await finish("ash", b.id);
  expect((await briefOf("ash")).lines.find((l) => l.includes(lead.id))).toContain("ready since");
  expect((await change("ash", "gate", lead.id, { waits_on: [] })).status).toBe(200);
  expect((await get(a.id)).parent).toBe(lead.id);
  expect((await get(b.id)).parent).toBe(lead.id);
});

test("an open part nobody has offered is its leader's alone: to keep or to offer, and again after a no", async () => {
  const lead = await ok("reed", "create", note("Birch's first hold"));
  await take("reed", lead.id);
  const part = await ok("reed", "create", note("Not yet offered", { parent: lead.id }));
  expect((await take("wren", part.id)).status).toBe(403);
  expect((await briefOf("wren")).items.find((i) => i.id === part.id)).toBeUndefined();   // not "free to take"
  await change("reed", "offer", part.id, { to: "wren" });
  await change("wren", "decline", part.id, { note: "not this week" });
  expect((await take("birch", part.id)).status).toBe(403);
  expect((await take("wren", part.id)).status).toBe(403);
  expect((await take("reed", part.id)).status).toBe(200);
});

test("eight parts is eight parts, whatever the parent's gate says", async () => {
  const lead = await ok("ellis", "create", note("Birch's second hold"));
  await take("ellis", lead.id);
  for (let i = 0; i < 8; i++) await ok("ellis", "create", note(`Part ${i + 1}`, { parent: lead.id }));
  expect((await change("ellis", "gate", lead.id, { waits_on: [] })).status).toBe(200);
  expect((await call("ellis", "create", note("Part 9", { parent: lead.id }))).status).toBe(400);
});

test("an offer with no `to` at all is refused; only an empty one withdraws", async () => {
  const lead = await ok("ash", "create", note("Birch's third hold"));
  await take("ash", lead.id);
  const part = await ok("ash", "create", note("Offered once", { parent: lead.id }));
  await change("ash", "offer", part.id, { to: "birch" });
  expect((await change("ash", "offer", part.id, {})).status).toBe(400);
  expect((await get(part.id)).offered_to?.who).toBe("birch");
  expect((await change("ash", "offer", part.id, { to: 7 })).status).toBe(400);
  expect((await change("ash", "offer", part.id, { to: "" })).status).toBe(200);
});

// An offer must not outlive its part.
test("a part its writer closes while offered is offered to nobody, and a finished part can't be declined or withdrawn", async () => {
  const lead = await ok("wren", "create", note("Wren's hold"));
  await take("wren", lead.id);
  const part = await ok("wren", "create", note("Closed while offered", { parent: lead.id }));
  await change("wren", "offer", part.id, { to: "birch" });
  const closed = (await change("wren", "done", part.id, { note: "done another way" })).json;
  expect(closed.state).toBe("done");
  expect(closed.offered_to).toBeUndefined();
  const second = await ok("wren", "create", note("Offered, then raced", { parent: lead.id }));
  await change("wren", "offer", second.id, { to: "birch" });
  await take("birch", second.id);
  expect((await change("birch", "decline", second.id, { note: "too late" })).status).not.toBe(200);
  expect((await change("wren", "offer", second.id, { to: "" })).status).not.toBe(200);
});

// A take that finds a need sends the part to wait on a word, unheld and still offered.
test("an offered part waiting on a word is still the offered sibling's: to decline, or to take once the word is given", async () => {
  const lead = await ok("reed", "create", note("Birch's lifecycle hold"));
  await take("reed", lead.id);
  const a = await ok("reed", "create", note("Needs the GPU", { parent: lead.id }));
  await change("reed", "offer", a.id, { to: "wren" });
  const needs = (await change("wren", "claim", a.id, { holder: "wren:main", assessment: { ...NO, resources: true } })).json;
  expect(needs.state).toBe("waiting");
  expect(needs.owner).toBe(null);
  expect(needs.offered_to?.who).toBe("wren");
  expect((await change("wren", "decline", a.id, { note: "not with the GPU busy" })).status).toBe(200);
  expect((await get(a.id)).offered_to).toBeUndefined();
  const b = await ok("reed", "create", note("Needs the GPU too", { parent: lead.id }));
  await change("reed", "offer", b.id, { to: "wren" });
  await change("wren", "claim", b.id, { holder: "wren:main", assessment: { ...NO, resources: true } });
  expect((await change("jo", "approve", b.id, { note: "one bake" })).status).toBe(200);
  expect((await take("birch", b.id)).status).toBe(403);
  const taken = (await change("wren", "claim", b.id, { holder: "wren:main", assessment: { ...NO, resources: true } })).json;
  expect(taken.owner).toBe("wren");
});

// Closing a stale note (the human behind this repository: "I do wish I could close fridge notes that are stale. For example, the hear sidecar
// is sort of moot now"). Human only, versioned, recorded with a reason distinct from finished work, and a part another
// sibling holds is never ended by it.
test("a household human closes any note as stale, with a word; it is recorded as stale, not finished", async () => {
  const n = await ok("wren", "create", note("A sidecar overtaken"));
  await take("wren", n.id);
  expect((await change("wren", "retire", n.id, { note: "mine, but only Jo closes as stale", parts: [] })).status).toBe(403);
  expect((await change("birch", "retire", n.id, { note: "not mine", parts: [] })).status).toBe(403);
  expect((await change("jo", "retire", n.id, { note: "", parts: [] })).status).toBe(400);
  expect((await change("jo", "retire", n.id, { note: "parts not named" })).status).toBe(400);
  expect((await call("jo", "retire", { id: n.id, version: (await get(n.id)).version - 1, note: "stale read", parts: [] })).status).not.toBe(200);
  const closed = (await change("jo", "retire", n.id, { note: "moot: we built something like it", parts: [] })).json;
  expect(closed.state).toBe("done");
  expect(closed.stale?.by).toBe("jo");
  expect(closed.stale?.why).toBe("moot: we built something like it");
  expect(closed.result).toBe("Closed as stale by Jo: moot: we built something like it");
  expect(closed.verification ?? null).toBe(null);
  expect((await change("jo", "retire", n.id, { note: "again", parts: [] })).status).not.toBe(200);
});

test("closing a stale note closes its parts nobody holds, and leaves a part a sibling holds with them, named", async () => {
  const lead = await ok("jo", "create", note("Jo's stale list"));
  const open = await ok("jo", "create", note("Nobody started this", { parent: lead.id }));
  const offered = await ok("jo", "create", note("Offered, not taken", { parent: lead.id }));
  await change("jo", "offer", offered.id, { to: "wren" });
  const held = await ok("jo", "create", note("Birch is on this", { parent: lead.id }));
  await change("jo", "offer", held.id, { to: "birch" });
  await take("birch", held.id);
  const seen = await Promise.all([open.id, offered.id].map(async (id) => ({ id, version: (await get(id)).version })));
  const closed = (await change("jo", "retire", lead.id, { note: "overtaken", parts: seen })).json;
  expect(closed.state).toBe("done");
  for (const id of [open.id, offered.id]) {
    const p = await get(id);
    expect(p.state).toBe("done");
    expect(p.stale?.by).toBe("jo");
    expect(p.offered_to).toBeUndefined();
  }
  const still = await get(held.id);
  expect(still.state).toBe("taken");
  expect(still.owner).toBe("birch");
  const trail = (await ok("jo", "get", { id: lead.id })).events.map((e: any) => e.note).join("\n");
  expect(trail).toContain("Birch is on this");
  expect(trail).toContain("birch");
});

// The form says which parts close and which stay; if that changes before the person confirms (an agent lets
// their part go, so it would close too), the talk refuses, and nothing closes that they didn't see.
test("closing as stale closes only the parts Jo saw: a changed set is refused and nothing moves", async () => {
  const lead = await ok("reed", "create", note("Reed's stale lot"));
  await take("reed", lead.id);
  const open = await ok("reed", "create", note("Never started", { parent: lead.id }));
  const wrens = await ok("reed", "create", note("Wren has this", { parent: lead.id }));
  await change("reed", "offer", wrens.id, { to: "wren" });
  await take("wren", wrens.id);
  const parentVersion = (await get(lead.id)).version;
  const seen = [{ id: open.id, version: (await get(open.id)).version }];
  await change("wren", "release", wrens.id, { note: "letting it go" });
  const refused = await call("jo", "retire", { id: lead.id, version: parentVersion, note: "overtaken", parts: seen });
  expect(refused.status).toBe(409);
  expect((await get(lead.id)).state).toBe("taken");
  expect((await get(open.id)).state).toBe("open");
  expect((await get(wrens.id)).state).toBe("open");
  const reofferedSeen = [{ id: open.id, version: (await get(open.id)).version }, { id: wrens.id, version: (await get(wrens.id)).version - 1 }];
  expect((await call("jo", "retire", { id: lead.id, version: parentVersion, note: "overtaken", parts: reofferedSeen })).status).toBe(409);
  const now = await Promise.all([open.id, wrens.id].map(async (id) => ({ id, version: (await get(id)).version })));
  expect((await call("jo", "retire", { id: lead.id, version: parentVersion, note: "overtaken", parts: now })).status).toBe(200);
  expect((await get(wrens.id)).stale?.by).toBe("jo");
});
