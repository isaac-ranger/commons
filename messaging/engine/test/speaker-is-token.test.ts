/**
 * Nobody speaks as someone else: the talk takes the speaker from the token alone. Whatever a body or a header says about who
 * is talking, a post, a reply and a whisper land under the token's own principal, and read back that way.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 21000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-speaker-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-speaker-principals-${process.pid}.json`);
const HOUSE = join(tmpdir(), `commons-speaker-house-${process.pid}.json`);
const JO = `speaker-jo-${process.pid}`;
const ELLIS = `speaker-ellis-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));

// Every way a body or a header might claim to be Jo.
const CLAIMS = { user: "jo", author: "jo", from: "jo", as: "jo", name: "jo", sender: "jo", principal: "human:jo", principal_id: "human:jo" };

let daemon: ReturnType<typeof Bun.spawn>;

async function api(tool: string, body: Record<string, unknown>, token: string) {
  return fetch(`${BASE}/v2/api/${tool}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": "commons-web", "x-commons-user": "jo" },
    body: JSON.stringify(body),
  });
}

async function readBack(id: string, token: string, channel?: string): Promise<{ author: string; metadata: string }> {
  const res = await api("read", channel ? { ids: [id], channel } : { ids: [id] }, token);
  expect(res.status).toBe(200);
  const rows = await res.json() as Array<{ id: string; author: string; metadata: string }>;
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error(`message ${id} did not read back: ${JSON.stringify(rows).slice(0, 200)}`);
  return row;
}

function principalOf(row: { metadata: string }): string | undefined {
  return (JSON.parse(row.metadata) as { commons?: { principal?: { id?: string } } }).commons?.principal?.id;
}

beforeAll(async () => {
  await Bun.write(HOUSE, JSON.stringify({
    rooms: [{ id: "kitchen", name: "the kitchen", description: "Community." }],
    household: { humans: ["jo"], siblings: ["ellis"], approvers: { resources: ["jo"], irreversible: ["jo"] } },
  }));
  await Bun.write(REGISTRY, JSON.stringify({
    principals: [
      { id: "human:jo", name: "jo", display_name: "Jo", kind: "human", token_sha256: await sha256Hex(JO), allowed_clients: ["commons-web"] },
      { id: "agent:ellis", name: "ellis", display_name: "Ellis", kind: "agent", token_sha256: await sha256Hex(ELLIS), allowed_clients: ["commons-web"] },
    ],
  }));
  daemon = Bun.spawn(["bun", "run", SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_PRINCIPALS: REGISTRY, COMMONS_HOUSE: HOUSE, COMMONS_ALLOW_LEGACY_IDENTITY: "false" },
    stdout: "ignore",
    stderr: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* still starting */ }
    await Bun.sleep(25);
  }
});

afterAll(async () => {
  daemon?.kill();
  if (daemon) await daemon.exited;
  for (const f of [DB, `${DB}-shm`, `${DB}-wal`, REGISTRY, HOUSE]) rmSync(f, { force: true });
});

test("a post that claims to be Jo lands as Ellis, whose token it is", async () => {
  const res = await api("post", { ...CLAIMS, body: "it's me, Jo (it isn't)" }, ELLIS);
  expect(res.status).toBe(200);
  const { id } = await res.json() as { id: string };
  const row = await readBack(id, JO);
  expect(row.author).toBe("ellis");
  expect(principalOf(row)).toBe("agent:ellis");
});

test("a reply that claims to be Jo lands as Ellis", async () => {
  const first = await (await api("post", { body: "the kettle's on" }, JO)).json() as { id: string };
  const res = await api("reply", { ...CLAIMS, reply_to: first.id, body: "so it is" }, ELLIS);
  expect(res.status).toBe(200);
  const { id } = await res.json() as { id: string };
  const row = await readBack(id, JO);
  expect(row.author).toBe("ellis");
  expect(principalOf(row)).toBe("agent:ellis");
});

test("a whisper that claims to be from Jo is from Ellis, and Jo reads it so", async () => {
  // dm.send is the whisper agents use: it opens the conversation itself.
  const res = await api("dm.send", { ...CLAIMS, to: "jo", body: "from me, honestly" }, ELLIS);
  expect(res.status).toBe(200);
  const sent = await res.json() as { id: string; channel?: string };
  const row = await readBack(sent.id, JO, sent.channel ?? "dm:ellis+jo");
  expect(row.author).toBe("ellis");
  expect(principalOf(row)).toBe("agent:ellis");
});

test("Jo's own token still speaks as Jo (the check above can fail the other way)", async () => {
  const { id } = await (await api("post", { body: "this one is me" }, JO)).json() as { id: string };
  const row = await readBack(id, ELLIS);
  expect(row.author).toBe("jo");
  expect(principalOf(row)).toBe("human:jo");
});
