/**
 * How come-in leaves once the door has answered (tools/come-in.ts, its last lines).
 *
 * It used to wait a fixed 200 ms and then exit, whatever the door was doing. The door leaves a few milliseconds after its
 * input closes, so every call from a shell paid about 190 ms for nothing, and a door that did not leave was left running
 * with nobody attached to it. Now come-in leaves when the door does, and ends a door that will not go.
 *
 * No house is started. A stand-in door in a folder of its own speaks just enough of the door's protocol to answer one call,
 * and says in a file when its input closed and who it was, so each case below can be told from outside.
 */
import { afterAll, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const dir = mkdtempSync(join(tmpdir(), "come-in-exit-"));
mkdirSync(join(dir, "tools")); mkdirSync(join(dir, "engine", "src"), { recursive: true });
for (const f of ["come-in.ts", "come-in-args.ts"]) copyFileSync(join(ROOT, "tools", f), join(dir, "tools", f));
writeFileSync(join(dir, "engine", "src", "agent-door.ts"), [
  'import { readFileSync, writeFileSync } from "node:fs";',
  '// come-in hands its door a fixed set of settings, so the stand-in is told what to do in a file beside the door\'s own.',
  'const note = process.env.COMMONS_DOOR_STATE + ".note";',
  'const how = JSON.parse(readFileSync(process.env.COMMONS_DOOR_STATE + ".standin", "utf8")) as { chars?: number; fails?: string; stays?: boolean };',
  'const text = "x".repeat(how.chars ?? 20);',
  'const send = (m: object) => process.stdout.write(JSON.stringify(m) + "\\n");',
  'let buf = "";',
  'process.stdin.on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\\n")) >= 0; ) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;',
  '  const m = JSON.parse(line); if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: {} });',
  '  if (m.method === "tools/call") send(how.fails === "protocol" ? { jsonrpc: "2.0", id: m.id, error: { message: "no such tool" } }',
  '    : { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }], isError: how.fails === "refusal" } }); } });',
  'process.stdin.on("end", () => { writeFileSync(note, JSON.stringify({ pid: process.pid, closed: Date.now() })); if (!how.stays) process.exit(0); });',
  'if (how.stays) setInterval(() => {}, 1000);',
].join("\n"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** One call through come-in to the stand-in door: what it printed, how it exited, and when, beside the door's own note. */
async function comeIn(how: { chars?: number; fails?: "refusal" | "protocol"; stays?: boolean } = {}) {
  const state = join(dir, "state-" + ++n + ".json"), note = state + ".note";
  writeFileSync(state + ".standin", JSON.stringify(how));
  const p = Bun.spawn(["bun", join(dir, "tools", "come-in.ts"), "who"], { stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, COMMONS_TOKEN: "stand-in", COMMONS_DOOR_STATE: state } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  const left = Date.now();
  const door = existsSync(note) ? JSON.parse(readFileSync(note, "utf8")) as { pid: number; closed: number } : null;
  return { out, err, code, left, door };
}
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("it leaves when the door does, not a fixed wait later", async () => {
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) { const r = await comeIn(); expect(r.code).toBe(0); waits.push(r.left - r.door!.closed); }
  waits.sort((a, b) => a - b);
  expect(waits[2]).toBeLessThan(120);   // the middle of five; the fixed wait made every one of them 200 or more
});

test("a long last line arrives whole", async () => {
  const r = await comeIn({ chars: 4000000 });
  expect(r.code).toBe(0);
  expect(r.out.length).toBe(4000001);
  expect(r.out.endsWith("x\n")).toBe(true);
});

test("a refusal keeps its exit code and its words", async () => {
  const r = await comeIn({ fails: "refusal", chars: 300000 });
  expect(r.code).toBe(1);
  expect(r.out.length).toBe(300001);
});

test("a call the door cannot make keeps its exit code and says why", async () => {
  const r = await comeIn({ fails: "protocol" });
  expect(r.code).toBe(1);
  expect(r.err).toContain("come-in: no such tool");
});

test("a door that will not leave is ended, and the answer's exit code stands", async () => {
  const began = Date.now();
  const r = await comeIn({ stays: true, fails: "refusal" });
  expect(r.code).toBe(1);
  expect(r.left - began).toBeLessThan(6000);
  await Bun.sleep(200);
  expect(running(r.door!.pid)).toBe(false);
}, 10000);
