/**
 * A room's air token is the talk's alone. A house gives its world and its talk one registry
 * (tools/trial-house.sh), and the world's door takes any registry bearer, home or no home. So an air record,
 * which the talk narrows to room.air for its own rooms, was still a principal like any other to the world: "A talk-only
 * credential needs a refusal on the world side and a successful air line on the talk side in the same trial configuration."
 *
 * This is that configuration: the real trial house with the room rule on, its registry given one air record (air-ellis, for the
 * library, which Ellis keeps here), and the same token shown to both doors. Nothing here reaches the live house.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const dir = mkdtempSync(join(homedir(), ".v35-air-service-"));   // the trial house refuses /tmp
const BASE = 20100 + (process.pid % 200) * 4;
const env = bareEnv();
const world = `http://127.0.0.1:${BASE}`, talk = `http://127.0.0.1:${BASE + 1}`;
const AIR = `air-ellis-token-${process.pid}-${Math.random().toString(36).slice(2)}`;
let tokens: Record<string, string | undefined> = {};
const tag = `air${process.pid}`;

const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(BASE)), { env, stdout: "pipe", stderr: "pipe" });
const mustUp = () => { const up = trial("up"); if (up.exitCode !== 0) throw new Error(`the trial house didn't come up: ${up.stderr.toString()}${up.stdout.toString()}`); };

beforeAll(() => {
  // Up once so the house writes its cast, its registry and its house file; down; the air record and the library's keeper written
  // in; up again. Both daemons read the registry when they start, and the sandbox leaves a registry it finds alone.
  mustUp();
  trial("down");
  const regAt = join(dir, "world", "principals.json"), houseAt = join(dir, "world", "house.json");
  const reg = JSON.parse(readFileSync(regAt, "utf8")) as { principals: Array<Record<string, unknown>> };
  reg.principals.push({ id: "service:air-ellis", name: "air-ellis", display_name: "The library's air", kind: "service",
    token_sha256: createHash("sha256").update(AIR).digest("hex"), air_for: ["library"] });
  writeFileSync(regAt, JSON.stringify(reg, null, 2));
  const house = JSON.parse(readFileSync(houseAt, "utf8")) as { rooms: Array<Record<string, unknown>> };
  const library = house.rooms.find((r) => r.id === "library");
  if (!library) throw new Error("the trial house's house file has no library");
  library.keeper = "ellis";
  writeFileSync(houseAt, JSON.stringify(house, null, 1));
  mustUp();
  tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
  for (const who of ["jo", "ellis"]) if (typeof tokens[who] !== "string") throw new Error(`the trial house's cast has no ${who}`);
}, 180_000);
afterAll(async () => { trial("down"); await removeTrialFolder(dir); });

const post = async (url: string, token: string, body: unknown) => {
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-commons-client": "claude-channel-shim" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const asTalk = (token: string, tool: string, args: Record<string, unknown>) => post(`${talk}/v2/api/${tool}`, token, args);
const asWorld = (token: string, verb: string) => post(`${world}/v3/world/intent`, token, { verb });

test("one air token, both doors: the world doesn't know it, and the talk speaks the library's air with it and nothing else", async () => {
  // The world: Ellis's own token is known there, so the refusal below is the air token's and not a door that answers nobody.
  expect((await asWorld(tokens.ellis!, "where")).status).toBe(200);
  const atWorld = await asWorld(AIR, "where");
  expect(atWorld.status).toBe(401);
  expect((await post(`${world}/v2/auth/ticket`, AIR, { client_id: "claude-channel-shim", channels: ["commons"], delivery_mode: "present" })).status).toBe(401);

  // The talk, rule on: someone has to be in the library for its air to speak, so Ellis walks in by her adapter's join.
  let arrived = { status: 0, body: null as any };
  for (let leg = 0; leg < 12; leg++) {
    arrived = await asTalk(tokens.ellis!, "join", { channel: "library", walk: true });
    if (arrived.status !== 409 || arrived.body?.code !== "on_the_way") break;
  }
  expect(arrived.status).toBe(200);
  expect((await asTalk(tokens.ellis!, "room.air", { channel: "library", body: `${tag} air, as the keeper` })).status).toBe(403);   // what the rule closes
  const said = await asTalk(AIR, "room.air", { channel: "library", body: `${tag} the lamp over the oak table is lit`, kind: "drawn" });
  expect([said.status, said.body?.spoken]).toEqual([200, true]);
  const read = await asTalk(tokens.jo!, "read", { channel: "library", limit: 50, advance: false });
  const line = (read.body as Array<{ author: string; body: string }>).find((m) => m.body === `${tag} the lamp over the oak table is lit`);
  expect(line?.author).toBe("room:library");
  const word = await asTalk(AIR, "post", { channel: "library", body: `${tag} a word with the air token` });
  expect([word.status, word.body?.code]).toEqual([403, "air_only"]);
}, 90_000);
