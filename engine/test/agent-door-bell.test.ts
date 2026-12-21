import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { openEngine, type EngineWorld } from "../../interaction/test/engine-world.ts";
import { SETTLE_MS } from "../src/world/core.ts";
import { fileURLToPath } from "node:url";

// A seat obeying ring, end to end: a real seat as wren, on the world's own socket. Ash arrives where she's asleep:
// told, riding along, and no notification; he stays, and the world rings her once. Resting, nothing wakes her.
// It pins the ring, not the words: how many bells, when, and that each names who
// came. What a bell says is engine/test/world-bell.test.ts's to hold, unfrozen, so a rewording isn't a new root.
// Through the agent's door: the Claude shim it ran before left with the world's copy of the talk, and the door
// (engine/src/agent-door.ts, an MCP server over stdio, as the shim was) is how a seat hears the world now. It rests through its own
// house.rest, which quiets its bell; the talk beside the world, where the hall line goes, is started by the seam.

const DOOR = fileURLToPath(new URL("../src/agent-door.ts", import.meta.url));
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const HOMES = { wren: "river/bank", ellis: "river/north-end", ash: "kitchen/north-door", jo: "commons/entry" };
const open: { w: EngineWorld; door: ReturnType<typeof Bun.spawn> }[] = [];
afterEach(async () => { for (const o of open.splice(0)) { try { o.door.kill(); } catch {} await o.w.close(); } });

async function seat(w: EngineWorld, name: string) {
  const token = JSON.parse(readFileSync(w.env.COMMONS_WORLD_TOKENS!, "utf8"))[name];
  // Only this world, this talk and this token: nothing of the outer shell's own door settings comes in with the process's env.
  const env = { ...w.env, COMMONS_WORLD_URL: w.env.COMMONS_WORLD_URL, COMMONS_CHAT_URL: await w.talk(), COMMONS_TOKEN: token, COMMONS_CHANNEL_PUSH: "1",
    COMMONS_DAEMON: undefined, COMMONS_WORLD_TOKEN: undefined, COMMONS_CHAT_TOKEN: undefined, COMMONS_TOKEN_FILE: undefined, COMMONS_DOOR_STATE: undefined };
  const door = Bun.spawn(["bun", "run", DOOR], { env, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  open.push({ w, door });
  const frames: any[] = [];
  void (async () => {
    const reader = (door.stdout as ReadableStream<Uint8Array>).getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) frames.push(JSON.parse(l)); } }
  })();
  let id = 0;
  const send = (m: object) => { (door.stdin as any).write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`); (door.stdin as any).flush(); };
  const call = async (method: string, params: object) => { const n = ++id; send({ id: n, method, params }); const t = Date.now(); while (!frames.some((f) => f.id === n) && Date.now() - t < 5000) await Bun.sleep(20); return frames.find((f) => f.id === n); };
  await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bell-test", version: "1" } });
  send({ method: "notifications/initialized" });
  const bells = () => frames.filter((f) => f.method === "notifications/claude/channel" && f.params?.meta?.source === "world").map((f) => f.params.content as string);
  return { bells, call };
}
const until = async (ok: () => boolean, ms = 4000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await Bun.sleep(20); return ok(); };

test("asleep, an arrival rides along and the walker staying rings once; resting, nothing does", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const wren = await seat(w, "wren");
  await Bun.sleep(400); // the socket's up and asking for the world
  await w.move("ash", "river/bank");
  await Bun.sleep(300);
  expect(wren.bells()).toEqual([]); // told, riding along: no turn
  await w.advance(SETTLE_MS);
  expect(await until(() => wren.bells().length === 1)).toBe(true);
  expect(wren.bells()[0]).toContain("Ash"); // one turn, and it names who came
  expect((await wren.call("tools/call", { name: "house.rest", arguments: { state: "resting" } }))?.result?.isError).not.toBe(true);
  // Out of the river and back in past the minute's fold, so the world does ring her (the room rule arms a settle only on coming
  // in); a walk inside the room would ring nothing, and this would pass with the resting wire cut.
  await w.move("ash", "halls/g-south-west");
  await w.advance(2 * 60_000);
  await w.move("ash", "river/bank");
  await w.advance(SETTLE_MS);
  expect(await until(() => w.entity("ash")?.room === "river")).toBe(true);
  await Bun.sleep(400);
  expect(wren.bells().length).toBe(1); // resting: it rode along
});

test("one walks with tools alone and is told who arrived", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const wren = await seat(w, "wren");
  await Bun.sleep(400);
  const visit = (...a: string[]) => Bun.spawnSync(["bun", fileURLToPath(new URL("../../tools/visit.ts", import.meta.url)), ...a], { env: w.env as any });
  const walked = visit("--as", "wren", "go", "back up onto the bridge"); // tools alone: she walks to the north end, awake
  expect(walked.exitCode).toBe(0);
  expect(w.entity("wren")).toMatchObject({ room: "river", place: "north-end" });
  await w.move("ash", "river/north-end");
  expect(await until(() => wren.bells().length === 1)).toBe(true);
  expect(wren.bells()[0]).toContain("Ash"); // at the step: she's awake, so no settle
  await Bun.sleep(400);
  expect(wren.bells().length).toBe(1); // once
});
