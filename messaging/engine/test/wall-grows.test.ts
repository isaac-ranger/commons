// A room's chat wall grows (the human behind this repository: "The walls were never meant to be
// small, just the data without looking at them was meant to be 'I am here, a memory, if you want it'."). So the wall takes a
// thirteenth piece, the wall read gives them all, and a room's arrival still names a few and counts the rest.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 27000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = join(tmpdir(), `commons-wall-grows-${process.pid}.db`);
const REGISTRY = join(tmpdir(), `commons-wall-grows-principals-${process.pid}.json`);
const WREN = `wren-test-${process.pid}`;
const DAEMON_SRC = fileURLToPath(new URL("../src/daemon.ts", import.meta.url));
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const SHIM = "claude-channel-shim";

let daemon: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  const seed = new Database(DB, { create: true });
  seed.exec("CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT);");
  seed.run("INSERT OR IGNORE INTO channels (id, name, description) VALUES ('wren', 'the river', 'a room')");
  seed.close();
  const wren = { id: "agent:wren", name: "wren", display_name: "Wren", kind: "agent", token_sha256: await sha256Hex(WREN), allowed_clients: [SHIM] };
  await Bun.write(REGISTRY, JSON.stringify({ principals: [wren] }));
  daemon = Bun.spawn(["bun", "run", DAEMON_SRC], {
    env: { ...process.env, COMMONS_HTTP_PORT: String(PORT), COMMONS_DB: DB, COMMONS_PRINCIPALS: REGISTRY, COMMONS_WEB_DIR: WEB },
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
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, REGISTRY]) { try { rmSync(path); } catch {} }
});

const api = (verb: string, args: Record<string, unknown>) => fetch(`${BASE}/v2/api/${verb}`, {
  method: "POST",
  headers: { authorization: `Bearer ${WREN}`, "content-type": "application/json", "x-commons-client": SHIM },
  body: JSON.stringify(args),
}).then(async (r) => ({ status: r.status, json: await r.json() as Record<string, any> }));

test("the boathouse wall takes a thirteenth piece and a fortieth; the read gives all forty; arrival names five and counts the rest", async () => {
  expect((await api("join", { channel: "wren" })).status).toBe(200);
  for (let i = 1; i <= 40; i++) {
    const r = await api("wall", { channel: "wren", place: `Field plate ${i}, hung under the eaves.` });
    expect({ i, status: r.status, error: r.json.error }).toEqual({ i, status: 200, error: undefined });
  }
  const read = await api("wall", { channel: "wren" });
  expect(read.status).toBe(200);
  expect((read.json.wall as unknown[]).length).toBe(40);
  expect(read.json.piece_chars).toBe(600);   // a piece is still a short thing; only the count is gone
  // A room's read, the glance a seat takes before it joins: the scene names five and counts the rest, and the record carries
  // those five and the count, never the other thirty-five.
  const glance = (await api("room", { channel: "wren" })).json;
  expect(glance.scene).toContain("“Field plate 5, hung under the eaves.”; and 35 more.");
  expect(glance.wall.length).toBe(5);
  expect(glance.wall_hanging).toBe(40);
  expect(JSON.stringify(glance)).not.toContain("Field plate 6,");
});
