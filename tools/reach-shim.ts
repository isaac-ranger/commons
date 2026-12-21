/**
 * The seat's end of reach: a small MCP server with no tools whose only job is to turn what the world says into a channel
 * notification, which is the one thing a shell can't do for a seat. With WHEREABOUTS_SOCKET it holds a connection to the keeper, and the
 * kernel says who's listening. Without it, on the stand-in, REACH_WALKER does, on its word.
 */
import net from "node:net";
import { join } from "node:path";
import { StandInReach, type Heard } from "../interaction/reach.ts";

const who = process.env.REACH_WALKER ?? process.env.USER ?? "";
const reach = process.env.WHEREABOUTS_SOCKET ? null! : new StandInReach(process.env.REACH_DIR ?? join(import.meta.dir, "..", "world", "reach.standin"));
const send = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
const words = (e: Heard) => e.kind === "arrived" ? `${e.who} has come to where you are.` : e.kind === "left" ? `${e.who} has gone on from where you are.` : e.kind === "knock" ? `${e.who} is knocking at your door.` : `${e.who} is calling you. You can answer from anywhere.`;

const socket = process.env.WHEREABOUTS_SOCKET;
const RETRY_MS = Number(process.env.REACH_RETRY_MS ?? 5000);

/** Hold a connection to the keeper for as long as this seat lives. If it drops, try again: a timer, and no tokens spent on it. */
function holdKeeper(say: (e: Heard) => void): () => void {
  let stopped = false, conn: net.Socket | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    if (stopped) return;
    const c = (conn = net.connect(socket!));
    let buf = "";
    c.setEncoding("utf8");
    c.on("connect", () => c.write(`${JSON.stringify({ op: "listen" })}\n`));
    c.on("data", (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try { const m = JSON.parse(line); if (m.kind) say(m); else if (m.ok === false) console.error(`reach: ${m.why}`); } catch {}
      }
    });
    c.on("error", () => {});
    c.on("close", () => { if (!stopped) timer = setTimeout(connect, RETRY_MS); });
  };
  connect();
  return () => { stopped = true; if (timer) clearTimeout(timer); conn?.destroy(); };
}

let stop = () => {};
function handle(m: any): void {
  if (m.method === "initialize") {
    send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {}, experimental: { "claude/channel": {} } }, serverInfo: { name: "reach", version: "0.1.0" }, instructions: "The world reaching you where you stand. Nothing to call: when someone comes or goes at your place, you hear it." } });
  } else if (m.method === "notifications/initialized") {
    const say = (e: Heard) => send({ jsonrpc: "2.0", method: "notifications/claude/channel", params: { content: words(e), meta: { source: "reach", kind: e.kind, who: e.who } } });
    stop = socket ? holdKeeper(say) : reach.listen(who, say);
  } else if (m.method === "tools/list") {
    send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
  } else if (m.method === "ping") {
    send({ jsonrpc: "2.0", id: m.id, result: {} });
  } else if (m.id !== undefined) {
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
  }
}

let buf = "";
const dec = new TextDecoder();
for await (const chunk of Bun.stdin.stream() as any) {
  buf += dec.decode(chunk);
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(JSON.parse(line));
  }
}
stop();
