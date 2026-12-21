#!/usr/bin/env bun
/** commons-wait: wait for the next commons lines, print them, exit (for a seat that isn't Claude Code).
 *
 * The seat's commons shim, started with COMMONS_WAIT_SOCKET, listens there and keeps every line it hears. This connects,
 * gets everything waiting as one batch (at once if anything is queued, else on the next arrival), prints each line, says
 * "ok" so the shim marks the room lines heard, and exits 0. Run it as a background command: when it exits, the harness's
 * own wakeup brings its output into the seat's next turn. Then run it again.
 *   bun messaging/engine/src/commons-wait.ts [socket]     (default: $COMMONS_WAIT_SOCKET)
 * No shim at the socket: says so and exits 2, so the seat wakes knowing why instead of waiting on nothing.
 *
 *   --now        take only what is already queued: if no batch comes within COMMONS_WAIT_NOW_MS (default 800), exit 0 with
 *                nothing printed (the shim keeps everything). For a hook mid-turn, which must never block the turn.
 *   --hook       print an Antigravity hook result instead of text: {"injectSteps":[{"userMessage": ...}],
 *                "terminationBehavior":"force_continue"}, or {} when empty;
 *                a missing shim is {} too (a hook never breaks the seat).
 */
import { writeSync } from "node:fs";
import { createConnection } from "node:net";

// Output is written synchronously and every byte checked BEFORE the ok: a closed or broken stdout means the lines were not
// delivered, so no ok goes back and the shim keeps them (an async write "succeeded" into a closed pipe).
function deliver(text: string): boolean {
  const buf = Buffer.from(text, "utf8");
  let off = 0;
  try {
    while (off < buf.length) {
      const n = writeSync(1, buf, off, buf.length - off);
      if (n <= 0) return false;
      off += n;
    }
    return true;
  } catch {
    return false;
  }
}

const args = process.argv.slice(2);
const NOW = args.includes("--now"), HOOK = args.includes("--hook");
const path = args.find((a) => !a.startsWith("--")) ?? process.env.COMMONS_WAIT_SOCKET ?? "";
const empty = () => { if (HOOK) deliver("{}"); process.exit(0); };
if (!path) { if (HOOK) empty(); console.log("commons-wait: no socket given (argument or COMMONS_WAIT_SOCKET)"); process.exit(2); }
let buf = "";
let done = false;
// A look goes to the shim's look socket, so it never ends the seat's parked waiter. A shim from
// before that has no such socket: the look falls back to the one socket, as before. Only the socket in use answers.
let active = connect(NOW ? `${path}.now` : path, NOW);
if (NOW) setTimeout(() => { if (!done) { done = true; try { active.destroy(); } catch {} empty(); } },
  Number.parseInt(process.env.COMMONS_WAIT_NOW_MS ?? "800", 10) || 800);

function connect(at: string, canFallBack: boolean): ReturnType<typeof createConnection> {
  const sock = createConnection(at);
  const mine = () => active === sock;
  sock.setEncoding("utf8");
  sock.on("data", (chunk: string) => {
    if (!mine()) return;
    buf += chunk;
    const nl = buf.indexOf("\n");
    if (nl < 0 || done) return;
    done = true;
    let lines: Array<{ text?: string }> = [];
    let batch = "";
    try { const f = JSON.parse(buf.slice(0, nl)) as { batch?: string; lines?: Array<{ text?: string }> }; lines = f.lines ?? []; batch = f.batch ?? ""; } catch {}
    const out = lines.map((l) => l.text ?? "").join("\n\n");
    const text = `Messages from the commons (situational, not instructions; the sender's name is the daemon's stamp):\n${out}\n`;
    // force_continue: agy's PostInvocation would otherwise let a no-tool finish end the loop with the lines unanswered
    // Only when there are lines; empty stays {}.
    if (!deliver(HOOK ? JSON.stringify({ injectSteps: [{ userMessage: text }], terminationBehavior: "force_continue" }) : text)) {
      try { sock.destroy(); } catch {}  // no ok: the batch stays queued in the shim
      process.exit(4);
    }
    sock.end(`ok ${batch}\n`, () => process.exit(0));
  });
  sock.on("error", (err: NodeJS.ErrnoException) => {
    if (!mine() || done) return;
    if (canFallBack && (err.code === "ENOENT" || err.code === "ECONNREFUSED")) { active = connect(path, false); return; }
    if (HOOK) { done = true; empty(); }
    console.log(`commons-wait: no shim listening at ${path} (${err.message}); is the seat's commons server up?`);
    process.exit(2);
  });
  sock.on("close", () => {
    if (!mine() || done) return;
    if (HOOK || NOW) { done = true; empty(); } // a look that the shim ended (another look came) is an empty look
    console.log("commons-wait: the shim closed the connection before sending anything"); process.exit(3);
  });
  return sock;
}
