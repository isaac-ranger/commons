/**
 * When the person answers a request, the seat that asked is told privately, in the house's own voice, once.
 * (the human behind this repository: "How does the ask system tell you the answer I gave without polling it?")
 *
 * One daemon, one store in a temp folder, and answers written the way every door to the store leaves them:
 * a file in answered/.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";

const PORT = 23400 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = mkdtempSync(`${tmpdir()}/commons-ask-notice-`);
const STORE = `${DIR}/asks`;
const TOKEN = `ellis-asks-${process.pid}`;
const PASS_MS = 120;
type Line = { from: string; body: string; priority: string };
let daemon: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  for (const state of ["open", "answered", "closed"]) mkdirSync(`${STORE}/${state}`, { recursive: true });
  await Bun.write(`${DIR}/principals.json`, JSON.stringify({ principals: [
    { id: "agent:ellis", name: "ellis", display_name: "Ellis", kind: "agent", token_sha256: await sha256Hex(TOKEN), allowed_clients: ["seat"] },
    // The house's Requests voice, as it is entered in a real registry: no token at all.
    { id: "service:asks", name: "asks", display_name: "Requests", kind: "service", allowed_clients: [],
      note: "No token_sha256, by design: nobody signs in as this voice; the commons daemon is its only writer. Do not give it a token." },
  ] }));
  daemon = Bun.spawn(["bun", "run", fileURLToPath(new URL("../src/daemon.ts", import.meta.url))], {
    env: {
      ...process.env,
      COMMONS_HTTP_PORT: String(PORT),
      COMMONS_DB: `${DIR}/db.sqlite`,
      COMMONS_PRINCIPALS: `${DIR}/principals.json`,
      COMMONS_WEB_DIR: fileURLToPath(new URL("../web/", import.meta.url)),
      COMMONS_ALLOW_LEGACY_IDENTITY: "false",
      COMMONS_ASKS: STORE,
      COMMONS_ASK_NOTICE_MS: String(PASS_MS),
      COMMONS_ASK_PASS_ENTRIES: "7", // a pass looks at seven entries, so a fuller folder is read whole only across passes
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* still starting */ }
    await Bun.sleep(25);
  }
  throw new Error("the daemon did not start");
});

afterAll(async () => {
  daemon.kill();
  await daemon.exited;
  rmSync(DIR, { recursive: true, force: true });
});

function pending(token: string) {
  return fetch(`${BASE}/v2/api/dm.pending`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-commons-client": "seat", authorization: `Bearer ${token}` },
    body: JSON.stringify({ limit: 20 }),
  });
}

/** Everything waiting for Ellis in their direct messages, read the way a seat reads it. */
async function waiting(): Promise<Line[]> {
  const r = await pending(TOKEN);
  expect(r.status).toBe(200);
  return ((await r.json()) as { channels: Array<{ messages: Line[] }> }).channels.flatMap((c) => c.messages);
}

const record = (id: string, from: string, what: string, choice: string, note: string | null, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1, id, from, at: new Date().toISOString(), what, why: "It would help.",
    verdict: { choice, at: new Date().toISOString(), by: "jo", note }, acked_at: null, ...over,
  });
const answered = (id: string, from: string, what: string, choice: string, note: string | null) =>
  Bun.write(`${STORE}/answered/${id}.json`, record(id, from, what, choice, note));

test("an answered request is told to the seat that asked, once, by Requests; a note is named and not quoted", async () => {
  expect(await waiting()).toEqual([]);
  await answered("stranger", "nobody-here", "May I move the bench?", "no", null); // an asker this house doesn't know
  await Bun.write(`${STORE}/answered/torn.json`, '{"v":1,"id":"torn","from":"ellis","verd'); // a file caught half-written
  await answered("lamp", "ellis", "May I add a reading lamp to the library?", "yes", null);
  await answered("shelf", "ellis", "May I put up a shelf in the workshop?", "yes", "Only on the north wall.");

  let lines: Line[] = [];
  for (let i = 0; i < 60 && lines.length < 2; i++) { await Bun.sleep(50); lines = await waiting(); }
  await Bun.sleep(PASS_MS * 4); // several more passes over the same files
  lines = await waiting();

  expect(lines.map((l) => [l.from, l.priority])).toEqual([["asks", "now"], ["asks", "now"]]); // the seat is waiting on it
  const lamp = lines.find((l) => l.body.includes("request lamp"))!.body;
  expect(lamp).toContain("Jo answered yes to your request lamp.");
  expect(lamp).toContain("May I add a reading lamp to the library?");
  expect(lamp).toContain("Read the stored answer before acting on it: ask mine");
  const shelf = lines.find((l) => l.body.includes("request shelf"))!.body;
  expect(shelf).toContain("Jo answered yes, with a note, to your request shelf.");
  expect(shelf).toContain("Read the stored answer before acting on it");
  expect(shelf).not.toContain("north wall");
});

test("nobody can sign in as the Requests voice", async () => {
  for (const token of ["", "asks", "undefined", "null"]) {
    expect([token, (await pending(token)).status === 200]).toEqual([token, false]);
  }
});

test("what a seat could drop in the folder is never read as a record, and the house stays up", async () => {
  const before = (await waiting()).length;
  const folder = `${STORE}/answered`;
  if (process.platform !== "win32") {
    expect(Bun.spawnSync(["mkfifo", `${folder}/pipe.json`]).exitCode).toBe(0); // a pipe: reading it would wait for ever
  }
  await Bun.write(`${DIR}/outside.json`, record("link", "ellis", "May I?", "yes", null));
  try {
    symlinkSync(`${DIR}/outside.json`, `${folder}/link.json`); // a link to a well-formed record kept elsewhere
  } catch (e) {
    if (process.platform !== "win32") throw e; // Windows asks for a privilege a test may not have
  }
  mkdirSync(`${folder}/folder.json`); // a folder wearing a record's name
  await Bun.write(`${folder}/misfiled.json`, record("someone-else", "ellis", "May I?", "yes", null)); // filed under another name
  await Bun.write(`${folder}/maybe.json`, record("maybe", "ellis", "May I?", "maybe", null)); // not one of the store's answers
  await Bun.write(`${folder}/huge.json`, record("huge", "ellis", "May I?", "yes", null, { why: "x".repeat(70_000) })); // past 64 KiB
  await Bun.write(`${folder}/no-why.json`, record("no-why", "ellis", "May I?", "yes", null, { why: 7 })); // incomplete
  await Bun.write(`${folder}/not-jo.json`, record("not-jo", "ellis", "May I?", "yes", null, { verdict: { choice: "yes", at: "now", by: "ellis", note: null } })); // only the household's humans decide
  await answered("real", "ellis", "May I move the bench?", "no", null);

  let lines: Line[] = [];
  for (let i = 0; i < 60 && lines.length <= before; i++) { await Bun.sleep(50); lines = await waiting(); }
  await Bun.sleep(PASS_MS * 4);
  lines = await waiting();
  expect((await fetch(`${BASE}/health`)).ok).toBe(true);
  expect(lines.length).toBe(before + 1);
  expect(lines.some((l) => l.body.includes("Jo answered no to your request real."))).toBe(true);
  for (const never of ["link", "someone-else", "maybe", "huge", "no-why", "not-jo", "pipe", "folder"]) {
    expect([never, lines.some((l) => l.body.includes(`your request ${never}.`))]).toEqual([never, false]);
  }
});

test("a crowded folder is read to its end across passes, so no answer is left unseen behind the crowd", async () => {
  const before = (await waiting()).length;
  // Some filesystems list the oldest entries first and some the newest, so real answers go in on both sides
  // of the crowd: whichever way this one lists, two of them are behind forty entries that are not records.
  const real = ["early-a", "early-b", "late-a", "late-b"];
  await answered("early-a", "ellis", "May I?", "yes", null); await answered("early-b", "ellis", "May I?", "yes", null);
  for (let i = 0; i < 40; i++) await Bun.write(`${STORE}/answered/crowd-${i}.json`, "not a record");
  await answered("late-a", "ellis", "May I?", "yes", null); await answered("late-b", "ellis", "May I?", "yes", null);

  let lines: Line[] = [];
  for (let i = 0; i < 80 && lines.length < before + real.length; i++) { await Bun.sleep(50); lines = await waiting(); }
  for (const id of real) expect([id, lines.some((l) => l.body.includes(`your request ${id}.`))]).toEqual([id, true]);
  await Bun.sleep(PASS_MS * 10); // more than a whole further sweep
  expect((await waiting()).length).toBe(before + real.length);
});

