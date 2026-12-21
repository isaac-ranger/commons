/**
 * The old doorway (a name in an x-commons-user header or a /ws?user= query, with no token) is off unless a house asks for it with
 * COMMONS_ALLOW_LEGACY_IDENTITY=true. Before 12-20 it was on unless switched off, and a trial house left it on: a post carrying only
 * `x-commons-user: <the house's person>` landed in the Commons under that person's name. Every other test sets the setting itself;
 * this one starts the talk without it, as a stranger's house does.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 21000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-legacy-default-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-legacy-default-principals-${process.pid}.json`);
const HOUSE = join(tmpdir(), `commons-legacy-default-house-${process.pid}.json`);
const TOKEN = `legacy-default-${process.pid}`;
const SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
let daemon: ReturnType<typeof Bun.spawn> | null = null;

const read = (path: string) => fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${TOKEN}`, "x-commons-client": "commons-web" } });

beforeAll(async () => {
  await Bun.write(HOUSE, JSON.stringify({ rooms: [], household: { humans: ["jo"], siblings: ["ellis"] } }));
  await Bun.write(REGISTRY, JSON.stringify({ principals: [{
    id: "human:jo", name: "jo", display_name: "Jo", kind: "human", token_sha256: await sha256Hex(TOKEN), allowed_clients: ["commons-web"],
  }] }));
  const env: Record<string, string | undefined> = { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_PRINCIPALS: REGISTRY, COMMONS_HOUSE: HOUSE };
  delete env.COMMONS_ALLOW_LEGACY_IDENTITY;
  daemon = Bun.spawn(["bun", "run", SRC], { env, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* still starting */ }
    await Bun.sleep(25);
  }
});

afterAll(async () => {
  daemon?.kill();
  if (daemon) await daemon.exited;
  for (const f of [DB, `${DB}-shm`, `${DB}-wal`, REGISTRY, HOUSE]) rmSync(f, { force: true });
});

test("with the setting unset, a name in a header can't post, and nothing lands under that name", async () => {
  const posted = await fetch(`${BASE}/api/post`, {
    method: "POST", headers: { "content-type": "application/json", "x-commons-user": "jo" },
    body: JSON.stringify({ channel: "commons", body: "not jo" }),
  });
  expect(posted.status).toBe(410);
  const history = await read("/v2/history?channel=commons");
  expect(history.status).toBe(200);                       // Jo's own token reads: the talk is up and answering
  expect(JSON.stringify(await history.json())).not.toContain("not jo");
});

test("with the setting unset, the old socket and the old reads refuse a bare name", async () => {
  expect((await fetch(`${BASE}/ws?user=jo`)).status).toBe(410);
  expect((await fetch(`${BASE}/history?channel=commons`, { headers: { "x-commons-user": "jo" } })).status).toBe(410);
});
