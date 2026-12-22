import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { openEngine, type EngineWorld } from "../../interaction/test/engine-world.ts";
import { fileURLToPath } from "node:url";

const DOOR = fileURLToPath(new URL("../src/agent-door.ts", import.meta.url));
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const HOMES = { wren: "river/bank", ellis: "river/north-end", ash: "kitchen/north-door", jo: "commons/entry" };
const EXPECTED_VERBS = ["look", "places", "go", "act", "knock", "sail", "say", "whisper", "catchup", "who", "rest", "avatar", "fridge", "ask", "tell", "card"];
const DOTTED_RE = /\bhouse\.(look|places|go|act|knock|say|whisper|catchup|who|rest|avatar|sail|fridge|ask|tell|card)\b/;

const open: { w: EngineWorld; door: ReturnType<typeof Bun.spawn> }[] = [];
afterEach(async () => {
  for (const o of open.splice(0)) {
    try { o.door.kill(); } catch {}
    await o.w.close();
  }
});

async function spawnDoor(w: EngineWorld, name: string, toolNames?: string, chatUrl?: string) {
  const token = JSON.parse(readFileSync(w.env.COMMONS_WORLD_TOKENS!, "utf8"))[name];
  const env: Record<string, string | undefined> = {
    ...w.env,
    COMMONS_WORLD_URL: w.env.COMMONS_WORLD_URL,
    COMMONS_CHAT_URL: chatUrl,
    COMMONS_TOKEN: token,
    COMMONS_CHANNEL_PUSH: "0",
    COMMONS_DAEMON: undefined,
    COMMONS_WORLD_TOKEN: undefined,
    COMMONS_CHAT_TOKEN: undefined,
    COMMONS_TOKEN_FILE: undefined,
    COMMONS_DOOR_STATE: undefined,
    COMMONS_TOOL_NAMES: toolNames,
  };
  const door = Bun.spawn(["bun", "run", DOOR], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  open.push({ w, door });

  const frames: any[] = [];
  let stderrText = "";
  void (async () => {
    const reader = (door.stdout as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (l) frames.push(JSON.parse(l));
      }
    }
  })();
  void (async () => {
    const reader = (door.stderr as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      stderrText += dec.decode(value, { stream: true });
    }
  })();

  let id = 0;
  const send = (m: object) => {
    (door.stdin as any).write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    (door.stdin as any).flush();
  };
  const call = async (method: string, params: object = {}) => {
    const n = ++id;
    send({ id: n, method, params });
    const t = Date.now();
    while (!frames.some((f) => f.id === n) && Date.now() - t < 5000) await Bun.sleep(20);
    return frames.find((f) => f.id === n);
  };

  const init = await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "tool-names-test", version: "1" },
  });
  send({ method: "notifications/initialized" });
  return { init, call, stderr: () => stderrText };
}

test("unset COMMONS_TOOL_NAMES keeps dotted tool names, descriptions and instructions unchanged", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const wren = await spawnDoor(w, "wren");
  expect(wren.init?.result?.instructions).toContain("house.look");
  expect(wren.init?.result?.instructions).not.toContain("house_look");

  const list = await wren.call("tools/list");
  const names = (list?.result?.tools ?? []).map((t: any) => t.name);
  expect(names).toEqual(EXPECTED_VERBS.map((v) => `house.${v}`));

  const look = await wren.call("tools/call", { name: "house.look", arguments: {} });
  expect(look?.result?.isError).not.toBe(true);
  expect(look?.result?.content?.[0]?.text).toContain("boathouse");

  // Unset preserves previous call dispatch: underscore names are refused unless opted in
  const under = await wren.call("tools/call", { name: "house_look", arguments: {} });
  expect(under?.result?.isError).toBe(true);
  expect(under?.result?.content?.[0]?.text).toContain("Unknown tool: house_look");
  expect(wren.stderr()).not.toContain("COMMONS_TOOL_NAMES");
});

test("COMMONS_TOOL_NAMES=underscore lists underscore tools, rewrites guide/hints, and accepts either spelling", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const wren = await spawnDoor(w, "wren", "underscore");

  const instructions: string = wren.init?.result?.instructions ?? "";
  expect(instructions).toContain("house_look");
  expect(DOTTED_RE.test(instructions)).toBe(false);

  const list = await wren.call("tools/list");
  const tools: any[] = list?.result?.tools ?? [];
  expect(tools.map((t) => t.name)).toEqual(EXPECTED_VERBS.map((v) => `house_${v}`));
  for (const t of tools) {
    expect(t.name.includes(".")).toBe(false);
    expect(DOTTED_RE.test(t.description ?? "")).toBe(false);
    for (const p of Object.values(t.inputSchema?.properties ?? {}) as any[]) {
      expect(DOTTED_RE.test(p?.description ?? "")).toBe(false);
    }
  }

  const guide = await wren.call("resources/read", { uri: "commons://guide" });
  const guideText: string = guide?.result?.contents?.[0]?.text ?? "";
  expect(guideText).toContain("house_look");
  expect(DOTTED_RE.test(guideText)).toBe(false);

  const look = await wren.call("tools/call", { name: "house_look", arguments: {} });
  expect(look?.result?.isError).not.toBe(true);
  expect(look?.result?.content?.[0]?.text).toContain("boathouse");

  const places = await wren.call("tools/call", { name: "house_places", arguments: {} });
  expect(places?.result?.isError).not.toBe(true);
  const placesText: string = places?.result?.content?.[0]?.text ?? "";
  expect(placesText).toContain("house_go");
  expect(DOTTED_RE.test(placesText)).toBe(false);

  // Walking with house_go updates the real world entity
  const moved = await wren.call("tools/call", { name: "house_go", arguments: { way: "back up onto the bridge" } });
  expect(moved?.result?.isError).not.toBe(true);
  expect(w.entity("wren")).toMatchObject({ room: "river", place: "north-end" });

  // Dotted spelling still accepted on CallTool
  const dottedCall = await wren.call("tools/call", { name: "house.look", arguments: { full: true } });
  expect(dottedCall?.result?.isError).not.toBe(true);

  // Unknown underscore name is still refused
  const bad = await wren.call("tools/call", { name: "house_bogus", arguments: {} });
  expect(bad?.result?.isError).toBe(true);
  expect(bad?.result?.content?.[0]?.text).toContain("Unknown tool: house_bogus");
  expect(wren.stderr()).not.toContain("COMMONS_TOOL_NAMES");
});

test("COMMONS_TOOL_NAMES=underscore preserves dotted house.* literals inside rendered whispers and room messages", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const chatUrl = await w.talk();
  const ash = await spawnDoor(w, "ash", undefined, chatUrl);
  const wren = await spawnDoor(w, "wren", "underscore", chatUrl);

  // Move Ash to river so both are in the same room, then post a room message and whisper mentioning literal house.go / house.look
  await w.move("ash", "river/bank");
  const said = await ash.call("tools/call", {
    name: "house.say",
    arguments: { room: "river", body: "Mentioning house.go and house.look in chat should stay verbatim." },
  });
  expect(said?.result?.isError).not.toBe(true);
  const whisp = await ash.call("tools/call", {
    name: "house.whisper",
    arguments: { to: "wren", body: "Private note: keep house.go and house.whisper verbatim." },
  });
  expect(whisp?.result?.isError).not.toBe(true);

  const caught = await wren.call("tools/call", { name: "house_catchup", arguments: { room: "river" } });
  expect(caught?.result?.isError).not.toBe(true);
  const caughtText: string = caught?.result?.content?.[0]?.text ?? "";
  expect(caughtText).toContain("Mentioning house.go and house.look in chat should stay verbatim.");

  const dm = await wren.call("tools/call", { name: "house_whisper", arguments: { with: "ash" } });
  expect(dm?.result?.isError).not.toBe(true);
  const dmText: string = dm?.result?.content?.[0]?.text ?? "";
  expect(dmText).toContain("Private note: keep house.go and house.whisper verbatim.");
});

test("invalid COMMONS_TOOL_NAMES value warns on stderr and keeps dotted tool names", async () => {
  const w = await openEngine({ homes: HOMES, now: T0 });
  const wren = await spawnDoor(w, "wren", "underscores");
  const list = await wren.call("tools/list");
  expect((list?.result?.tools ?? []).map((t: any) => t.name)).toEqual(EXPECTED_VERBS.map((v) => `house.${v}`));
  await Bun.sleep(100);
  expect(wren.stderr()).toContain('COMMONS_TOOL_NAMES="underscores" is not "underscore"');
});
