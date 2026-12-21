/**
 * The house in the Commons: hallway lines and the fridge.
 *
 * The review prototype is the contract — these are its store tests,
 * ported one for one where the Commons can say the same thing, plus what
 * changes with the ground: the actor is the authenticated principal, so a
 * body field can't wear someone else's name, and the brief arrives at the
 * threshold.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 24000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-house-${process.pid}.db`);
const HOUSE = join(tmpdir(), `commons-house-${process.pid}.json`);
const REGISTRY = join(tmpdir(), `commons-house-principals-${process.pid}.json`);
// Every house call goes by bearer token: the tests prove the
// verified principal, not a name in a header. dm is a guest agent.
const WHO = ["birch", "ellis", "reed", "ash", "wren", "jo", "dm"];
const token = (who: string) => `house-test-${who}-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const NO = { resources: false, fence: false, irreversible: false, reach: "shared" };

let daemon: ReturnType<typeof Bun.spawn>;

async function call(user: string, action: string, data: Record<string, unknown> = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(`${BASE}/v2/api/house`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token(user)}`, "x-commons-client": "house-test" },
    body: JSON.stringify({ action, ...data }),
  });
  return { status: res.status, json: await res.json() };
}
async function ok(user: string, action: string, data: Record<string, unknown> = {}): Promise<any> {
  const r = await call(user, action, data);
  if (r.status !== 200) throw new Error(`${user} ${action}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}
async function refused(user: string, action: string, data: Record<string, unknown> = {}): Promise<{ status: number; error: string }> {
  const r = await call(user, action, data);
  expect(r.status).not.toBe(200);
  return { status: r.status, error: r.json.error };
}
async function note(id: string): Promise<any> {
  return (await ok("wren", "get", { id })).task;
}
async function change(user: string, action: string, id: string, data: Record<string, unknown> = {}) {
  const t = await note(id);
  return call(user, action, { id, version: t.version, ...data });
}
async function take(user: string, id: string) {
  return change(user, "claim", id, { holder: `${user}:main`, assessment: NO });
}

let shelf = "", light = "", canary = "";

beforeAll(async () => {
  await Bun.write(HOUSE, JSON.stringify({
    rooms: [{ id: "kitchen" }, { id: "workshop" }, { id: "living" }, { id: "wren" }, { id: "birch" }, { id: "ash" }],
    household: { siblings: ["birch", "ellis", "reed", "ash", "wren"], humans: ["jo"],
                 approvers: { resources: ["jo"], irreversible: ["jo"] } },
  }));
  await Bun.write(REGISTRY, JSON.stringify({ principals: await Promise.all(WHO.map(async (who) => ({
    id: `${who === "jo" ? "human" : "agent"}:${who}`, name: who, display_name: who,
    kind: who === "jo" ? "human" : "agent", token_sha256: await sha256Hex(token(who)), allowed_clients: ["house-test"],
  }))) }));
  daemon = Bun.spawn(["bun", "run", SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_HOUSE: HOUSE, COMMONS_PRINCIPALS: REGISTRY,
           COMMONS_ALLOW_LEGACY_IDENTITY: "true", COMMONS_YARD: "/nonexistent" },
    stdout: "ignore", stderr: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
    await Bun.sleep(25);
  }
});

afterAll(async () => {
  try { daemon.kill(); } catch {}
  try { await daemon?.exited; } catch {}
  for (const p of [DB, `${DB}-wal`, `${DB}-shm`, HOUSE, REGISTRY]) { try { rmSync(p); } catch {} }
});

// Fresh notes per test, like the prototype's fresh store: an open shelf, a
// render waiting on Jo, and a canary checking with its evidence still due.
beforeEach(async () => {
  shelf = (await ok("ellis", "create", { why: "Because the test needs it.", title: "Label the shared materials shelf", room: "workshop",
    next_action: "Add short material names and source links.", done_when: "Labels checked against receipts." })).id;
  light = (await ok("ellis", "create", { why: "Because the test needs it.", title: "Try morning light in the kitchen", room: "kitchen",
    next_action: "One GPU job, ten minutes maximum, then release it.", done_when: "One image and its render time.",
    requirements: ["resources"] })).id;
  canary = (await ok("ellis", "create", { why: "Because the test needs it.", title: "Check the canary's next pass", room: "workshop",
    next_action: "Read the next scheduled result.", done_when: "Zero false failures." })).id;
  expect((await take("ellis", canary)).status).toBe(200);
  const later = Date.now() / 1000 + 2700;
  expect((await change("ellis", "checking", canary, { note: "Repaired; scheduled pass due.",
    next_check: later + 300, check_not_before: later })).status).toBe(200);
});

describe("the fridge", () => {
  test("two simultaneous takes: one winner, and the refusal says who and since when", async () => {
    const t = await note(shelf);
    const [a, b] = await Promise.all(["birch", "ellis"].map((who) =>
      call(who, "claim", { id: shelf, version: t.version, holder: `${who}:main`, assessment: NO })));
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const winner = a!.status === 200 ? "birch" : "ellis";
    expect((await note(shelf)).owner).toBe(winner);
    const again = await refused(winner === "birch" ? "ellis" : "birch", "claim",
      { id: shelf, version: (await note(shelf)).version, holder: "x:main", assessment: NO });
    expect(again.error).toMatch(new RegExp(`Held by ${winner} since \\d\\d:\\d\\d; it cannot be taken twice`));
  });

  test("a stale version cannot overwrite a new holder", async () => {
    const old = await note(shelf);
    await take("birch", shelf);
    await change("birch", "release", shelf, { note: "Labels need source receipts." });
    await take("ellis", shelf);
    await refused("birch", "claim", { id: shelf, version: old.version, holder: "birch:main", assessment: NO });
    expect((await note(shelf)).owner).toBe("ellis");
  });

  test("a claimant cannot approve its own render; Jo's word clears it", async () => {
    expect((await take("birch", light)).status).not.toBe(200);
    expect((await change("birch", "approve", light, { note: "I approve myself" })).status).toBe(403);
    expect((await change("jo", "approve", light, { note: "One ten-minute test; release GPU afterward." })).status).toBe(200);
    expect((await take("birch", light)).status).toBe(200);
    expect((await note(light)).approval.by).toBe("jo");
  });

  test("a guest can neither take nor publish household work", async () => {
    expect((await take("dm", shelf)).status).toBe(403);
    expect((await call("dm", "create", { title: "x", why: "x", next_action: "x", done_when: "x" })).status).toBe(403);
    expect((await call("dm", "brief")).status).toBe(403);
  });

  test("a sibling cannot hold work in another sibling's seat", async () => {
    expect((await change("birch", "claim", shelf, { holder: "ellis:main", assessment: NO })).status).toBe(403);
    expect((await note(shelf)).owner).toBeNull();
  });

  test("a due claim is not released by time alone", async () => {
    await take("birch", shelf);
    const db = new Database(DB);
    const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(shelf) as { data: string };
    const t = JSON.parse(row.data);
    t.next_check = Date.now() / 1000 - 3600; t.taken_at = Date.now() / 1000 - 86400;
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(t), shelf);
    db.close();
    expect((await note(shelf)).owner).toBe("birch");
    expect((await take("ellis", shelf)).status).toBe(409);
  });

  test("done needs a check and someone's evidence; the other seat's check isn't a self-check", async () => {
    await take("birch", shelf);
    expect((await change("birch", "done", shelf, { note: "Done" })).status).toBe(409);
    await change("birch", "checking", shelf, { note: "Labels added; checking receipts.", next_check: Date.now() / 1000 + 3600 });
    expect((await change("birch", "done", shelf, { note: "Done" })).status).toBe(409);
    expect((await change("ellis", "verify", shelf, { note: "All six labels match their receipts." })).status).toBe(200);
    expect((await note(shelf)).owner).toBe("birch");
    expect((await note(shelf)).verification.self_checked).toBe(false);
    expect((await change("birch", "done", shelf, { note: "Labels and links verified by Ellis." })).status).toBe(200);
    expect((await note(shelf)).state).toBe("done");
  });

  test("a scheduled check cannot be claimed early", async () => {
    expect((await change("birch", "verify", canary, { note: "It will probably pass." })).status).toBe(409);
    expect((await note(canary)).verification).toBeNull();
  });

  test("a self-check is allowed and says so", async () => {
    await take("birch", shelf);
    await change("birch", "checking", shelf, { note: "Ready.", next_check: Date.now() / 1000 + 300 });
    await change("birch", "verify", shelf, { note: "Checked links against the receipts." });
    expect((await note(shelf)).verification.self_checked).toBe(true);
  });

  test("a hand-back keeps the approval and the history", async () => {
    await change("jo", "approve", light, { note: "One bounded test." });
    await take("birch", light);
    await change("birch", "release", light, { note: "Prepared scene; job has not run." });
    expect((await take("ellis", light)).status).toBe(200);
    const got = await ok("wren", "get", { id: light });
    expect(got.task.approval.note).toBe("One bounded test.");
    expect(got.events.some((e: any) => e.action === "release" && e.actor === "birch")).toBe(true);
  });

  test("a note says why it exists, or it isn't written", async () => {
    const r = await call("wren", "create", { title: "Something", room: "workshop", next_action: "x", done_when: "x" });
    expect(r.status).toBe(400);
    expect(r.json.error).toContain("Why");
    const t = await ok("wren", "create", { title: "Something", room: "workshop", next_action: "x", done_when: "x",
      why: "The canary sat on the board 15 hours because nobody could say whose it was." });
    expect((await ok("ash", "get", { id: t.id })).task.why).toContain("15 hours");
  });

  test("a note created with a need waits, unclaimed, and remembers who asked", async () => {
    const t = await ok("wren", "create", { why: "Because the test needs it.", title: "A render", room: "wren", next_action: "One frame",
      done_when: "Image reviewed", requirements: ["resources"] });
    expect(t.state).toBe("waiting"); expect(t.owner).toBeNull(); expect(t.created_by).toBe("wren");
  });

  test("the taker who finds a new need stops the take and the need becomes visible", async () => {
    const t = (await change("birch", "claim", shelf, { holder: "birch:main",
      assessment: { ...NO, resources: true } })).json;
    expect(t.state).toBe("waiting"); expect(t.owner).toBeNull(); expect(t.requirements).toEqual(["resources"]);
  });

  test("Jo's own note is Jo's word: a taker who finds the credits takes it, and the word shows", async () => {
    const fc = await ok("jo", "create", { why: "Because the test needs it.", title: "Sound perception tool", room: "workshop",
      next_action: "Use Firecrawl research to find sidecars.", done_when: "All agree." });
    expect(fc.state).toBe("open");
    const t = (await change("wren", "claim", fc.id, { assessment: { ...NO, resources: true } })).json;
    expect(t.state).toBe("taken"); expect(t.owner).toBe("wren"); expect(t.requirements).toEqual(["resources"]);
    expect(t.approvals.map((a: any) => [a.by, a.needs, a.scope])).toEqual([["jo", ["resources"], "Use Firecrawl research to find sidecars."]]);
    expect(t.approval.note).toContain("note's own writer");
    // A note that already waits on its writer (from before the rule) is answered at the next take.
    const old = await ok("jo", "create", { why: "Because the test needs it.", title: "Old wait", room: "workshop",
      next_action: "Search with credits.", done_when: "Done." });
    const db = new Database(DB);
    const row = JSON.parse((db.query("SELECT data FROM house_notes WHERE id = ?").get(old.id) as any).data);
    Object.assign(row, { requirements: ["resources"], state: "waiting", waiting_for: "Needs Jo’s approval" });
    db.query("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(row), old.id); db.close();
    const t0 = (await change("wren", "claim", old.id, { assessment: { ...NO, resources: true } })).json;
    expect(t0.state).toBe("taken"); expect(t0.approvals[0].by).toBe("jo");
    // Named at creation by its approver: open from the start, answered the same way.
    const named = await ok("jo", "create", { why: "Because the test needs it.", title: "A render", room: "workshop",
      next_action: "One frame.", done_when: "Seen.", requirements: ["resources"] });
    expect(named.state).toBe("open"); expect(named.waiting_for).toBe(""); expect(named.approvals[0].by).toBe("jo");
    // A sibling's note keeps the gate; so does a need the writer can't answer, and the fence is nobody's.
    const sib = await ok("ellis", "create", { why: "Because the test needs it.", title: "Search", room: "workshop",
      next_action: "Search.", done_when: "Found." });
    expect((await change("wren", "claim", sib.id, { assessment: { ...NO, resources: true } })).json.state).toBe("waiting");
    const two = await ok("jo", "create", { why: "Because the test needs it.", title: "Ash's lookout, rendered", room: "workshop",
      next_action: "One render.", done_when: "Seen." });
    const t2 = (await change("wren", "claim", two.id, { assessment: { ...NO, resources: true, reach: "ash" } })).json;
    expect(t2.state).toBe("waiting"); expect(t2.waiting_for).toBe("Needs ash’s word"); expect(t2.owner).toBeNull();
    const fence = await ok("jo", "create", { why: "Because the test needs it.", title: "Across", room: "workshop",
      next_action: "x", done_when: "x" });
    const t3 = (await change("wren", "claim", fence.id, { assessment: { ...NO, fence: true } })).json;
    expect(t3.state).toBe("waiting"); expect(t3.waiting_for).toBe("Needs a separate boundary decision");
  });

  test("the taker must answer all four questions", async () => {
    expect((await change("birch", "claim", shelf, { holder: "birch:main" })).status).toBe(400);
    const { reach: _r, ...three } = NO;
    expect((await change("birch", "claim", shelf, { holder: "birch:main", assessment: three })).status).toBe(400);
    expect((await change("birch", "claim", shelf, { holder: "birch:main", assessment: { ...NO, reach: "a-stranger" } })).status).toBe(400);
    expect((await note(shelf)).owner).toBeNull();
  });

  test("someone else's seat or config waits on that sibling's word, not Jo's", async () => {
    const timers = await ok("wren", "create", { why: "Because the test needs it.", title: "Tidy ash's timer overrides", room: "workshop",
      next_action: "Remove the three stale overrides.", done_when: "Ash's timers fire on schedule." });
    // Answering no three times used to walk straight into Ash's config.
    const t = (await change("wren", "claim", timers.id, { assessment: { ...NO, reach: "ash" } })).json;
    expect(t.state).toBe("waiting"); expect(t.owner).toBeNull();
    expect(t.requirements).toEqual(["word:ash"]);
    expect(t.waiting_for).toBe("Needs ash’s word");
    expect((await ok("ash", "brief", { limit: 20 })).items.some((i: any) => i.id === timers.id && i.why === "waiting on your word")).toBe(true);
    // Jo's word is not Ash's; neither is the taker's own.
    expect((await change("jo", "approve", timers.id, { note: "go ahead" })).status).toBe(403);
    expect((await change("wren", "approve", timers.id, { note: "I'm sure it's fine" })).status).toBe(403);
    expect((await change("ash", "approve", timers.id, { note: "Yes, the three stale ones only." })).status).toBe(200);
    expect((await change("wren", "claim", timers.id, { assessment: { ...NO, reach: "ash" } })).status).toBe(200);
    // Your own things need nobody's word.
    const mine = await ok("wren", "create", { why: "Because the test needs it.", title: "Uncover the footbridge", room: "wren",
      next_action: "Carve the channel.", done_when: "The planks show." });
    expect((await change("wren", "claim", mine.id, { assessment: { ...NO, reach: "wren" } })).status).toBe(200);
  });

  test("reach never stands in for the fence: Ash's word can't open his vault", async () => {
    const vault = await ok("wren", "create", { why: "Because the test needs it.", title: "Read ash's memory for the library", room: "library-less",
      next_action: "x", done_when: "x" }).catch(() => null);
    expect(vault).toBeNull();                       // (no such room; the real note goes in the workshop)
    const t0 = await ok("wren", "create", { why: "Because the test needs it.", title: "Read ash's memory for the library", room: "workshop",
      next_action: "Copy pages out of the vault.", done_when: "Pages shelved." });
    const t = (await change("wren", "claim", t0.id, { assessment: { ...NO, fence: true, reach: "ash" } })).json;
    expect(t.requirements).toEqual(["fence", "word:ash"]);
    expect(t.waiting_for).toBe("Needs a separate boundary decision");
    expect((await change("ash", "approve", t0.id, { note: "Sure, take them" })).status).toBe(403);
    expect((await change("jo", "approve", t0.id, { note: "Fine" })).status).toBe(403);
    expect((await change("wren", "claim", t0.id, { assessment: { ...NO, fence: true, reach: "ash" } })).status).toBe(403);
    expect((await ok("ash", "brief", { limit: 20 })).items.some((i: any) => i.id === t0.id && i.why === "waiting on your word")).toBe(false);
  });

  test("the writer can always close their own note, even behind the fence", async () => {
    // The ROCm note's shape: Jo's, a taker found fence + resources, waiting, nobody holding it.
    const rocm = await ok("jo", "create", { why: "Because the test needs it.", title: "Rocm 10.X install and reboot", room: "workshop",
      next_action: "Update and reboot the system.", done_when: "Rebooted on the new release." });
    const w = (await change("wren", "claim", rocm.id, { assessment: { ...NO, resources: true, fence: true } })).json;
    expect(w.state).toBe("waiting"); expect(w.owner).toBeNull(); expect(w.waiting_for).toBe("Needs a separate boundary decision");
    // Nobody else can close it: not a sibling, and the fence still refuses every take and every word.
    expect((await change("ash", "done", rocm.id, { note: "It's done in fact." })).status).toBe(403);
    expect((await change("ash", "claim", rocm.id, { assessment: { ...NO, resources: true, fence: true } })).status).toBe(403);
    expect((await change("jo", "approve", rocm.id, { note: "Fine" })).status).toBe(403);
    // Its writer can.
    const d = (await change("jo", "done", rocm.id, { note: "it's done" })).json;
    expect(d.state).toBe("done"); expect(d.result).toBe("Closed by its writer: it's done"); expect(d.owner).toBeNull();
    expect((await change("jo", "done", rocm.id, { note: "again" })).status).not.toBe(200);
    // A sibling's own note too, and over a holder's head: the writer's word ends the ask.
    const mine = await ok("ellis", "create", { why: "Because the test needs it.", title: "Sweep the trailhead", room: "workshop",
      next_action: "Sweep.", done_when: "Swept." });
    await change("wren", "claim", mine.id, { assessment: NO });
    expect((await note(mine.id)).owner).toBe("wren");
    const c = (await change("ellis", "done", mine.id, { note: "Never mind, I did it." })).json;
    expect(c.state).toBe("done"); expect(c.result).toBe("Closed by its writer: Never mind, I did it.");
  });

  test("a household human holds a chore of his own: Rosemary's charger is Jo's", async () => {
    const rosemary = await ok("ellis", "create", { why: "Because the test needs it.", title: "Charge Rosemary's battery", room: "kitchen",
      next_action: "Plug her in.", done_when: "A fresh reading shows the battery climbing." });
    expect((await call("jo", "claim", { id: rosemary.id, version: rosemary.version })).status).toBe(200);
    expect((await note(rosemary.id)).owner).toBe("jo");
    expect((await note(rosemary.id)).holder).toBe("jo:main");
    // …but not a note still waiting on a word, nor anything behind the fence.
    expect((await call("jo", "claim", { id: light, version: (await note(light)).version })).status).toBe(403);
    // A guest still can't.
    expect((await take("dm", shelf)).status).toBe(403);
  });

  test("two words, two givers: a render in Ash's room waits on both, and each clears only its own", async () => {
    const both = await ok("wren", "create", { why: "Because the test needs it.", title: "Light Ash's lookout", room: "ash",
      next_action: "One render.", done_when: "Ash likes the light.", requirements: ["resources", "word:ash"] });
    expect(both.waiting_for).toBe("Needs Jo’s approval and ash’s word");
    await change("jo", "approve", both.id, { note: "One render." });
    expect((await note(both.id)).state).toBe("waiting");
    expect((await note(both.id)).waiting_for).toBe("Needs ash’s word");
    expect((await change("jo", "approve", both.id, { note: "and Ash's too" })).status).toBe(403);
    await change("ash", "approve", both.id, { note: "Yes." });
    expect((await note(both.id)).state).toBe("open");
    expect((await note(both.id)).approvals.map((a: any) => a.by)).toEqual(["jo", "ash"]);
  });

  test("the fridge cannot grant the fence, not even to Jo", async () => {
    const t = await ok("wren", "create", { why: "Because the test needs it.", title: "Boundary request", room: "wren", next_action: "Discuss scope",
      done_when: "Explicit decision", requirements: ["fence"] });
    expect((await change("jo", "approve", t.id, { note: "Clicking a box is not an access grant" })).status).toBe(403);
    expect((await note(t.id)).approval).toBeNull();
  });

  test("Jo can release a stranded hold, and the record says he did", async () => {
    await take("ellis", shelf);
    expect((await change("jo", "release", shelf, { note: "Holder can't return; work preserved first." })).status).toBe(200);
    expect((await note(shelf)).owner).toBeNull();
    const ev = (await ok("wren", "get", { id: shelf })).events.at(-1);
    expect(ev.actor).toBe("jo"); expect(ev.action).toBe("release");
  });
});

describe("the quick lane", () => {
  test("one line to take, one line to close; the why is the 'because'; self-checked and says so", async () => {
    const t = await ok("ellis", "quick", { what: "Quiet the canary's false alert", why: "It's hiding real ones.", touches: "the canary checker", routine: true });
    expect(t.owner).toBe("ellis"); expect(t.state).toBe("taken"); expect(t.quick).toBe(true);
    expect(t.why).toBe("It's hiding real ones.");
    expect((await call("ellis", "quick", { what: "Something else", touches: "x", routine: true })).status).toBe(400);   // no because, no note
    // the house never infers "routine": the taker says it
    expect((await call("ellis", "quick", { what: "Another thing", why: "y", touches: "z" })).status).toBe(400);
    const done = await ok("ellis", "close", { id: t.id, version: t.version, note: "10:10 pass was clean." });
    expect(done.state).toBe("done"); expect(done.verification.self_checked).toBe(true);
    expect(done.result).toBe("10:10 pass was clean.");
  });

  test("the second quick take of the same thing is refused and says who has it", async () => {
    const first = await ok("reed", "quick", { what: "Second look at the 10:10 canary report", why: "Ellis asked for a second seat.", touches: "canary report 2026-10-06", routine: true });
    // different words, same thing touched: refused, and it says who has it
    const again = await call("ash", "quick", { what: "Check Ellis's canary run", why: "Same reason.", touches: "Canary report, 2026-10-06", routine: true });
    expect(again.status).toBe(409);
    expect(again.json.error).toContain(`reed has "Second look at the 10:10 canary report" (touches canary report 2026-10-06, note ${first.id})`);
    // taking an existing free note quickly is an ordinary take: one winner
    const free = await ok("wren", "create", { title: "Label the jam jars", why: "Nobody can tell them apart.", room: "kitchen",
      next_action: "Write labels.", done_when: "Every jar labelled." });
    const [a, b] = await Promise.all(["birch", "ash"].map((w) => call(w, "quick", { id: free.id, routine: true })));
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
  });

  test("close is only for quick notes, and only by the one who has it", async () => {
    const q = await ok("birch", "quick", { what: "Rename the shelf receipts", why: "Two have the wrong date.", touches: "house-materials receipts", routine: true, holder: "birch:main" });
    expect((await call("wren", "close", { id: q.id, version: q.version, note: "done" })).status).toBe(403);
    expect((await call("birch", "close", { id: shelf, version: 1, note: "done" })).status).toBe(409);   // a full note goes through checking
  });

  test("close carries the version and keeps waiting and checking's guards", async () => {
    const q = await ok("ash", "quick", { what: "Dust the lookout log", why: "It's grey.", touches: "lookout log", routine: true });
    const waited = (await call("ash", "waiting", { id: q.id, version: q.version, note: "Waiting for the ink to dry." })).json;
    // the old version can't close over the newer plan
    expect((await call("ash", "close", { id: q.id, version: q.version, note: "done" })).status).toBe(409);
    // waiting resumes first
    expect((await call("ash", "close", { id: q.id, version: waited.version, note: "done" })).status).toBe(409);
    const resumed = (await call("ash", "resume", { id: q.id, version: waited.version, note: "Dry now." })).json;
    // checking with evidence not yet due can't be closed in one line
    const later = Date.now() / 1000 + 3600;
    const checking = (await call("ash", "checking", { id: q.id, version: resumed.version, note: "Done; see it at the next light.",
      next_check: later + 60, check_not_before: later })).json;
    const r = await call("ash", "close", { id: q.id, version: checking.version, note: "done" });
    expect(r.status).toBe(409); expect(r.json.error).toContain("through verify");
    expect((await note(q.id)).state).toBe("checking");
    expect((await call("dm", "quick", { what: "x", why: "y", touches: "z", routine: true })).status).toBe(403);
  });

  test("with several working seats declared, the quick take must name one", async () => {
    await ok("birch", "activity", { activity: "Two things", room: "workshop", state: "working",
      sessions: [{ id: "birch:main" }, { id: "birch:study" }] });
    const r = await call("birch", "quick", { what: "Sort the swatches", why: "They're mixed.", touches: "swatch drawer", routine: true });
    expect(r.status).toBe(400); expect(r.json.error).toContain("2 working seats");
    const t = await ok("birch", "quick", { what: "Sort the swatches", why: "They're mixed.", touches: "swatch drawer", routine: true, holder: "birch:study" });
    expect(t.holder).toBe("birch:study");
  });
});

describe("the hall", () => {
  test("reconfirming doesn't move since; changing what you're doing does; reading changes nothing", async () => {
    const first = await ok("birch", "activity", { activity: "Shaping the shared house", room: "workshop", state: "working" });
    const before = (await ok("wren", "state")).people;
    await Bun.sleep(20);
    expect((await ok("wren", "state")).people).toEqual(before);
    const again = await ok("birch", "activity", { activity: "Shaping the shared house", room: "workshop", state: "working" });
    expect(again.since).toBe(first.since);
    expect(again.confirmed_at).toBeGreaterThan(first.confirmed_at);
    const moved = await ok("birch", "activity", { activity: "Resting by the window", room: "living", state: "resting" });
    expect(moved.since).toBeGreaterThan(first.since);
  });

  test("a line stands in a real room, and names only its own sessions", async () => {
    expect((await call("birch", "activity", { activity: "x", room: "hall", state: "working" })).status).toBe(400);
    expect((await call("birch", "activity", { activity: "x", room: "workshop", state: "working",
      sessions: [{ id: "ellis:main" }] })).status).toBe(403);
    const line = await ok("birch", "activity", { activity: "Two things", room: "workshop", state: "working",
      sessions: [{ id: "birch:main", label: "Primary" }, { id: "birch:study", label: "Room study", activity: "After Rain" }] });
    expect(line.sessions.map((s: any) => s.id)).toEqual(["birch:main", "birch:study"]);
    expect((await change("birch", "claim", shelf, { holder: "birch:study", assessment: NO })).status).toBe(200);
    expect((await note(shelf)).holder).toBe("birch:study");
  });
});

describe("what changes with the ground", () => {
  test("a name in a header is not a principal: legacy identity can't touch the house", async () => {
    const before = await note(light);
    for (const path of ["/api/house", "/v2/api/house"]) {
      const res = await fetch(`${BASE}${path}`, { method: "POST",
        headers: { "content-type": "application/json", "x-commons-user": "jo" },
        body: JSON.stringify({ action: "approve", id: light, version: before.version, note: "I am Jo, honest" }) });
      expect(res.status).toBe(401);
    }
    expect((await note(light)).approval).toBeNull();
  });

  test("the actor is the authenticated principal; a body field can't wear another name", async () => {
    const r = await call("birch", "approve", { id: light, version: (await note(light)).version,
      note: "pretending", actor: "jo", user: "jo" });
    expect(r.status).toBe(403);
    expect((await note(light)).approval).toBeNull();
  });

  test("the brief says what each handle is to you, without bodies", async () => {
    await take("birch", shelf);
    const b = await ok("birch", "brief", { limit: 20 });
    expect(b.items.find((i: any) => i.id === shelf)?.why).toBe("yours, taken");
    expect(b.items.every((i: any) => !("next_action" in i) && !("done_when" in i))).toBe(true);
    // The same handles as sentences, each with id and version, under one stamp.
    const t = await note(shelf);
    expect(b.lines).toContain(`yours, taken: “Label the shared materials shelf” (workshop, 0m ago, note ${shelf} v${t.version})`);  // limit 20 above
    expect(Date.parse(b.as_of)).toBeCloseTo(b.now * 1000, -3);
    const mine = await ok("wren", "brief", { limit: 20 });
    expect(mine.items.some((i: any) => i.id === light && i.why.startsWith("you asked"))).toBe(false);  // ellis asked, not wren
    // Reed asks for a render; Reed's brief says so, ahead of anything merely free.
    const asked = await ok("reed", "create", { why: "Because the test needs it.", title: "A frame of the scaffold", room: "workshop",
      next_action: "One render", done_when: "Image reviewed", requirements: ["resources"] });
    const reeds = (await ok("reed", "brief", { limit: 20 })).items;
    const at = reeds.findIndex((i: any) => i.id === asked.id);
    expect(reeds[at].why).toBe("you asked; needs jo’s approval");
    // ahead of anything merely free (Reed's own held notes may rank above it)
    const firstFree = reeds.findIndex((i: any) => i.why === "free to take");
    expect(firstFree === -1 || at < firstFree).toBe(true);
    // Jo approves resources: the render waits on their word, and their brief says so.
    // (oldest first now, and earlier tests left renders waiting, so any one of them will do)
    expect((await ok("jo", "brief", { limit: 20 })).items.some((i: any) => i.why === "waiting on your word")).toBe(true);
  });

  test("a note nobody touched for a day comes back to the top on its own", async () => {
    const old = await ok("ellis", "create", { title: "Label the old seed jars", room: "kitchen", why: "Nobody can tell the seeds apart.",
      next_action: "Write the labels.", done_when: "Every jar labelled." });
    const db = new Database(DB);
    const row = db.prepare("SELECT data FROM house_notes WHERE id = ?").get(old.id) as { data: string };
    const t = JSON.parse(row.data); t.updated_at = Date.now() / 1000 - 3 * 86400;
    db.prepare("UPDATE house_notes SET data = ? WHERE id = ?").run(JSON.stringify(t), old.id);
    db.close();
    const b = await ok("reed", "brief");
    expect(b.items[0].id).toBe(old.id);
    expect(b.items[0].why).toBe("gone quiet 3d — free to take");
    // Tidy: the other tests share this database and read briefs by position.
    const db2 = new Database(DB); db2.prepare("DELETE FROM house_notes WHERE id = ?").run(old.id); db2.close();
  });

  test("the threshold opens with your brief and the hall; a guest hears neither", async () => {
    await ok("birch", "activity", { activity: "Shaping the shared house", room: "workshop", state: "working" });
    await take("birch", shelf);
    const room = async (user: string) => (await (await fetch(`${BASE}/v2/api/room`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token(user)}`, "x-commons-client": "house-test" },
      body: JSON.stringify({ channel: "commons" }) })).json() as any).scene as string;
    const birchSees = await room("birch");
    expect(birchSees).toMatch(/On the fridge for you: .*yours, taken: “Label the shared materials shelf”/);
    const wrenSees = await room("wren");
    expect(wrenSees).toMatch(/In the house: .*Birch: Shaping the shared house, in the workshop since/);
    const guestSees = await room("dm");
    expect(guestSees).not.toContain("On the fridge");
    expect(guestSees).not.toContain("In the house");
  });
});

describe("gates: a note waiting on others (readiness informs, never moves)", () => {
  const mk = async (who: string, title: string, extra: Record<string, unknown> = {}) =>
    (await ok(who, "create", { why: "Because the test needs it.", title, room: "workshop",
      next_action: "Do the thing.", done_when: "The thing is done.", ...extra })).id as string;
  const events = async (id: string) => ((await ok("wren", "get", { id })).events as Array<{ action: string }>).map((e) => e.action);
  const finish = async (who: string, id: string) => {
    expect((await take(who, id)).status).toBe(200);
    expect((await change(who, "checking", id, { note: "Checking.", next_check: Date.now() / 1000 + 600 })).status).toBe(200);
    expect((await change("ash", "verify", id, { note: "Looked; it holds." })).status).toBe(200);
    expect((await change(who, "done", id, { note: "Done." })).status).toBe(200);
  };

  test("a gated note says what it waits on, and the take is not blocked by it", async () => {
    const a = await mk("ellis", "Gate upstream: pour the footing");
    const b = await mk("ellis", "Gate downstream: raise the wall", { waits_on: [{ id: a, state: "done" }] });
    expect((await events(b))).toContain("gated");
    expect((await take("birch", b)).status).toBe(200);   // said, not enforced
    // Read from the holder's brief, where it ranks as theirs (the shared fridge holds many test notes by now).
    const line = ((await ok("birch", "brief", { limit: 20 })).items as any[]).find((i) => i.id === b);
    expect(line.why).toContain("waits on “Gate upstream: pour the footing” to be done (now open)");
  });

  test("when the upstream is done, the downstream is ready once, and its version never moves under its holder", async () => {
    const a = await mk("ellis", "Gate upstream two");
    const b = await mk("ellis", "Gate downstream two", { waits_on: [{ id: a, state: "done" }] });
    expect((await take("wren", b)).status).toBe(200);
    expect((await change("wren", "checking", b, { note: "Ready to check once the footing's in.", next_check: Date.now() / 1000 + 600 })).status).toBe(200);
    const before = (await note(b)).version;
    await finish("reed", a);
    expect((await note(b)).version).toBe(before);
    expect((await events(b)).filter((e) => e === "ready").length).toBe(1);
    const mine = ((await ok("wren", "brief", { limit: 20 })).items as any[]).find((i) => i.id === b);
    expect(mine.why).toMatch(/^ready since \d\d:\d\d — yours, checking/);
    // Someone else touching it isn't the holder seeing it: still ready.
    expect((await change("ash", "verify", b, { note: "Had a look; holds." })).status).toBe(200);
    const still = ((await ok("wren", "brief", { limit: 20 })).items as any[]).find((i) => i.id === b);
    expect(still.why).toContain("ready since");
    // The holder acts on it: it has been seen, and the brief stops saying ready.
    expect((await change("wren", "waiting", b, { note: "Seen; on it after lunch." })).status).toBe(200);
    const after = ((await ok("wren", "brief", { limit: 20 })).items as any[]).find((i) => i.id === b);
    expect(after.why).not.toContain("ready since");
  });

  test("a gate that is already met says ready at once", async () => {
    const a = await mk("ellis", "Gate already done upstream");
    await finish("reed", a);
    const b = await mk("ellis", "Gate downstream of a done thing", { waits_on: [{ id: a, state: "done" }] });
    expect((await events(b)).filter((e) => e === "ready").length).toBe(1);
  });

  test("no loops, no self, no ghosts, no more than eight; and only the holder or writer sets a gate", async () => {
    const a = await mk("ellis", "Gate loop A");
    const b = await mk("ellis", "Gate loop B", { waits_on: [{ id: a, state: "done" }] });
    expect((await change("ellis", "gate", a, { waits_on: [{ id: b, state: "done" }] })).status).toBe(409);
    expect((await change("ellis", "gate", a, { waits_on: [{ id: a, state: "done" }] })).status).toBe(400);
    expect((await change("ellis", "gate", a, { waits_on: [{ id: "nosuchnote12", state: "done" }] })).status).toBe(404);
    const nine = await Promise.all(Array.from({ length: 9 }, (_, i) => mk("ellis", `Gate many ${i}`)));
    expect((await change("ellis", "gate", a, { waits_on: nine.map((id) => ({ id, state: "done" })) })).status).toBe(400);
    expect((await change("ash", "gate", a, { waits_on: [] })).status).toBe(403);
    expect((await change("ellis", "gate", b, { waits_on: [] })).status).toBe(200);
    expect((await note(b)).waits_on).toBeUndefined();
  });
});

describe("gates, the way back", () => {
  test("an upstream that moves away and comes back says unready, then ready again — each once", async () => {
    const mk = async (title: string, extra: Record<string, unknown> = {}) =>
      (await ok("ellis", "create", { why: "Because the test needs it.", title, room: "workshop",
        next_action: "Do the thing.", done_when: "The thing is done.", ...extra })).id as string;
    const a = await mk("Gate way-back upstream");
    const b = await mk("Gate way-back downstream", { waits_on: [{ id: a, state: "taken" }] });
    const acts = async () => ((await ok("wren", "get", { id: b })).events as Array<{ action: string }>).map((e) => e.action)
      .filter((x) => x === "ready" || x === "unready");
    expect((await take("reed", a)).status).toBe(200);
    expect(await acts()).toEqual(["ready"]);
    expect((await change("reed", "release", a, { note: "Not today after all." })).status).toBe(200);
    expect(await acts()).toEqual(["ready", "unready"]);
    expect((await take("ash", a)).status).toBe(200);
    expect(await acts()).toEqual(["ready", "unready", "ready"]);
  });
});

describe("receiving a chosen update", () => {
  test("a pause survives a ready client and a retry cannot invent a second reading", async () => {
    const seat = "ellis:desk";
    await ok("ellis", "activity", {
      room: "kitchen", state: "working", activity: "Checking the reading lamp", sessions: [{ id: seat, label: "Desk" }],
    });
    const request = { seat, registration_key: "first-visit" };
    const first = await ok("ellis", "receive.register", request);
    expect(first.readiness).toBe("busy");
    expect((await ok("ellis", "receive.register", request)).epoch).toBe(first.epoch);
    const route = { seat, epoch: first.epoch };
    const watch = { ...route, id: shelf, version: (await note(shelf)).version, request_key: "one-change" };
    const choice = await ok("ellis", "receive.watch", watch);
    expect((await ok("ellis", "receive.watch", watch)).id).toBe(choice.id);
    expect((await take("birch", shelf)).status).toBe(200);
    expect(await ok("ellis", "receive.pull", route)).toMatchObject({ held: true, deliveries: [] });
    const paused = await ok("ellis", "receive.pause", { ...route, control_version: first.control_version });
    await ok("ellis", "receive.state", { ...route, readiness: "ready", paused: false });
    expect(await ok("ellis", "receive.pull", route)).toMatchObject({ reason: "owner-paused", deliveries: [] });
    expect((await call("ellis", "receive.resume", { ...route, control_version: first.control_version })).status).toBe(409);
    await ok("ellis", "receive.resume", { ...route, control_version: paused.control_version });
    const { deliveries } = await ok("ellis", "receive.pull", route);
    expect(deliveries).toHaveLength(1);
    const card = deliveries[0];
    expect(card).toMatchObject({ task_id: shelf, watch_id: choice.id, state: "taken", status: "offered" });
    expect((await ok("ellis", "receive.pull", route)).deliveries[0].id).toBe(card.id);
    const receipt = { ...route, delivery_id: card.id };
    const read = await ok("ellis", "receive.ack", receipt);
    expect(read.status).toBe("acknowledged");
    expect((await ok("ellis", "receive.ack", receipt)).acknowledged_at).toBe(read.acknowledged_at);
    expect((await ok("ellis", "receive.pull", route)).deliveries).toEqual([]);
    await ok("ellis", "receive.withdraw", route);
    expect((await call("ellis", "receive.pull", route)).status).toBe(409);
    expect(await ok("ellis", "receive.receipt", receipt)).toMatchObject({ status: "acknowledged", update: { task_id: shelf } });
  });
});
