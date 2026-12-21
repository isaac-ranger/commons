/**
 * A seat hears where its body stands. A person speaking in the kitchen should
 * reach an agent that has just walked in, even when a different client took
 * the step. Once the agent has left, those words belong to the kitchen.
 *
 * Observe actual channel notifications from the shipped MCP server over stdio.
 * The movement client stays connected to the trial while the listening client's
 * route to the talk is cut. A common call is the positive control for silence.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AgentDoorClient } from "../src/agent-door.ts";
import { baseHouseAt } from "../../interaction/base-house.ts";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

const ROOT = join(import.meta.dir, "..", "..");
const DOOR = join(ROOT, "engine", "src", "agent-door.ts");
const bare = bareEnv();

// Cut only the test listener's connection to its own trial talk server.
function road(to: number) {
  let open = true;
  const live = new Set<{ end(): unknown; data: {up: {end(): unknown} | null} }>();
  const server = Bun.listen<{ up: any; q: Buffer[] }>({ hostname: "127.0.0.1", port: 0, socket: {
    open(s) {
      if (!open) { s.end(); return; }
      s.data = { up: null, q: [] }; live.add(s);
      Bun.connect({ hostname: "127.0.0.1", port: to, socket: {
        open(u) { s.data.up = u; for (const b of s.data.q) u.write(b); s.data.q = []; },
        data(_u, d) { s.write(Buffer.from(d)); },
        close() { try { s.end(); } catch {} }, error() { try { s.end(); } catch {} },
      } }).catch(() => { try { s.end(); } catch {} });
    },
    data(s, d) { const b = Buffer.from(d); if (s.data?.up) s.data.up.write(b); else s.data?.q.push(b); },
    close(s) { live.delete(s); try { s.data?.up?.end(); } catch {} },
    error() {},
  } });
  return {
    url: `http://127.0.0.1:${server.port}`,
    cut() { open = false; for (const s of [...live]) { try { s.data?.up?.end(); } catch {} try { s.end(); } catch {} } },
    mend() { open = true; },
    stop() { server.stop(true); },
  };
}

function trial(dir: string, base: number, action: "up" | "down", rule?: "off" | "on") {
  return Bun.spawnSync(trialCommand(action, "--dir", dir, "--port", String(base)), {
    env: rule ? { ...bare, TRIAL_ROOM_RULE: rule } : bare, stdout: "pipe", stderr: "pipe"
  });
}

function stopTrial(dir: string, base: number) {
  const down = trial(dir, base, "down");
  if (down.exitCode || down.stderr.toString().includes("still running")) throw Error(down.stderr.toString());
}

test("turning off the room rule is refused with a reason before creating a house", async () => {
  const parent = mkdtempSync(join(homedir(), ".v35-hearing-refusal-"));
  const dir = join(parent, "house"), base = 22100 + (process.pid % 200) * 4;
  try {
    const up = trial(dir, base, "up", "off");
    expect(up.exitCode).toBe(2);
    expect(up.stderr.toString()).toMatch(/room rule.*hear/i);
    expect(existsSync(dir)).toBe(false);
  } finally {
    if (existsSync(dir)) stopTrial(dir, base);
    await removeTrialFolder(parent);
  }
}, 60_000);

function house(base: number, previous: boolean) {
  describe(previous ? "a previous look in the library" : "a fresh door", () => {
    const world = `http://127.0.0.1:${base}`, talk = `http://127.0.0.1:${base + 1}`;
    const tag = `hb${process.pid}${previous ? "p" : "n"}`;
    let dir: string, seatFile: string, link: ReturnType<typeof road>;
    let tokens: Record<string, string>, listener: Client;
    const heard: string[] = [];
    const mover = (stateFile = join(dir, "foot.json")) => new AgentDoorClient({
      worldUrl: world, chatUrl: talk, token: tokens.ellis!, walksDir: baseHouseAt(ROOT).walks, stateFile, role: "resident"
    });
    async function go(to: string) {
      const door = mover();
      try { expect((await door.go({ to })).ok).toBe(true); } finally { door.close(); }
    }
    async function standsIn(room: string) {
      const door = mover();
      try { expect((await door.look()).facts.at).toMatchObject({ room }); } finally { door.close(); }
    }
    async function say(channel: string, body: string) {
      const r = await fetch(talk + "/v2/api/post", {
        method: "POST", headers: { authorization: "Bearer " + tokens.jo, "content-type": "application/json" },
        body: JSON.stringify({ channel, body: tag + " " + body })
      });
      expect(r.status).toBe(200);
      await r.arrayBuffer();
    }
    async function start() {
      listener = new Client({ name: "hearing-test", version: "1" });
      listener.fallbackNotificationHandler = async frame => {
        if (frame.method !== "notifications/claude/channel") return;
        const text = frame.params?.content;
        if (typeof text === "string" && text.includes(tag + " ")) heard.push(text);
      };
      await listener.connect(new StdioClientTransport({
        command: "bun", args: ["run", DOOR], cwd: ROOT, stderr: "inherit",
        env: { ...bare, COMMONS_WORLD_URL: world, COMMONS_CHAT_URL: link.url, COMMONS_TOKEN: tokens.ellis!,
          COMMONS_HOUSE: join(dir, "world", "house.json"), COMMONS_DOOR_STATE: seatFile, COMMONS_CHANNEL_PUSH: "1" }
      }));
      expect(listener.getServerCapabilities()?.experimental?.["claude/channel"]).toBeDefined();
    }

    // A successful MCP handshake can precede the talk socket. Wait for actual
    // speech on that socket, without joining a room or advancing any cursor.
    let ping = 0;
    async function ready() {
      const marker = "ready " + (++ping) + ".";
      for (let i = 0; i < 45; i++) {
        await say("commons", marker);
        for (let j = 0; j < 10; j++) {
          if (heard.some(line => line.includes(marker))) return;
          await Bun.sleep(25);
        }
      }
      throw Error("The positive control did not reach the MCP listener: " + marker);
    }

    // The last common call is sent after the lines being checked, on the same
    // connection. A quiet or broken listener must never pass an exclusion.
    async function deliveries(from: number, last: string) {
      await say("commons", last);
      const end = Date.now() + 5000;
      while (Date.now() < end && !heard.slice(from).some(x => x.includes(last))) await Bun.sleep(20);
      const result = heard.slice(from).join("\n");
      expect(result).toContain(last);
      return result;
    }
    beforeAll(async () => {
      dir = mkdtempSync(join(homedir(), ".v35-hearing-"));
      seatFile = join(dir, "ear.json");
      link = road(base + 1);
      const up = trial(dir, base, "up", previous ? "on" : undefined);
      if (up.exitCode) throw Error(up.stderr.toString());
      tokens = JSON.parse(readFileSync(join(dir, "world", "tokens.json"), "utf8"));
      if (previous) {
        const prior = mover(seatFile);
        try { expect((await prior.go({ to: "the library" })).ok).toBe(true); } finally { prior.close(); }
      }
      await start();
      await ready();
    }, 120_000);
    afterAll(async () => {
      try { await listener?.close(); } finally {
        link?.stop();
        if (dir) {
          stopTrial(dir, base);
          await removeTrialFolder(dir);
        }
      }
    }, 30_000);

    test("the first line on arrival follows the listener from a kitchen to the field and hammock", async () => {
      const from = heard.length;
      await go("the kitchen");
      await say("kitchen", "first line in kitchen");
      await standsIn("kitchen");
      await go("the workshop");
      await say("kitchen", "late kitchen line");
      await say("workshop", "first line in workshop");
      await standsIn("workshop");
      await go("the field");
      await say("field", "first line in field");
      await standsIn("field");
      await say("workshop", "late workshop line");
      await go("the hammock");
      await say("hammock", "first line at hammock");
      await standsIn("hammock");
      await say("field", "late field line");
      await say("library", "old library line");
      await go("the kitchen");
      await say("hammock", "late hammock line");
      const messages = await deliveries(from, "back inside");
      expect(messages).toContain("first line in kitchen");
      expect(messages).toContain("first line in workshop");
      expect(messages).toContain("first line in field");
      expect(messages).toContain("first line at hammock");
      expect(messages).not.toContain("late field line");
      expect(messages).not.toContain("late hammock line");
      expect(messages).not.toContain("late kitchen line");
      expect(messages).not.toContain("late workshop line");
      expect(messages).not.toContain("old library line");
    }, 40_000);

    test("a restarted listener hears its current room", async () => {
      await go("the kitchen");
      await standsIn("kitchen");
      await listener.close();
      const from = heard.length;
      await say("kitchen", "during restart");
      await start();
      await ready();
      await say("kitchen", "kitchen after restart");
      await say("library", "after restart at old spot");
      const messages = await deliveries(from, "restart control");
      expect(messages).toContain("kitchen after restart");
      expect(messages).not.toContain("after restart at old spot");
    }, 40_000);

    test("a move during a talk outage changes what is heard after reconnection", async () => {
      await go("the kitchen");
      await standsIn("kitchen");
      await ready();
      const from = heard.length;
      link.cut();
      try {
        await say("workshop", "before arriving");
        await go("the workshop");
        await standsIn("workshop");
        await say("workshop", "present during outage");
      } finally { link.mend(); }
      await ready();
      await say("kitchen", "wrong room after reconnection");
      await say("workshop", "current room after reconnection");
      const messages = await deliveries(from, "reconnect control");
      expect(messages).toContain("current room after reconnection");
      expect(messages).not.toContain("wrong room after reconnection");
      expect(messages).not.toContain("before arriving");
    }, 40_000);

    test("leaving and coming back offline never hands over speech from the absence", async () => {
      await go("the kitchen");
      await standsIn("kitchen");
      await ready();
      const from = heard.length;
      link.cut();
      try {
        await go("the workshop");
        await standsIn("workshop");
        await say("kitchen", "while absent");
        await go("the kitchen");
        await standsIn("kitchen");
        await say("kitchen", "back before reconnect");
      } finally { link.mend(); }
      await ready();
      await say("kitchen", "live again");
      const messages = await deliveries(from, "round trip control");
      expect(messages).toContain("live again");
      expect(messages).not.toContain("while absent");
    }, 40_000);
  });
}

house(23100 + (process.pid % 200) * 4, false);
house(24100 + (process.pid % 200) * 4, true);
