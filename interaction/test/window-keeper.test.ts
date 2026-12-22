/**
 * The window's keeper (tools/window.ts) outlives every window it starts, and leaves none behind.
 *
 * Someone changes the house's code while it runs, and the window restarts itself. If the old one was slow to go (a busy machine), its
 * late end used to take the keeper with it: the new window held the port with nobody minding it, and `./house stop` said the house
 * was stopped. The slow window here is a real one, held still with SIGSTOP, so only SIGKILL ends it.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const PORT = 21900 + (process.pid % 400) * 2;
const left: Array<() => void> = [];
afterEach(() => { for (const f of left.splice(0)) f(); });

const answers = (port: number) => new Promise<boolean>((done) => {
  const s = createConnection({ host: "127.0.0.1", port });
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
});
const until = async (what: string, f: () => boolean | Promise<boolean>, ms = 9000) => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await f()) return;
  throw new Error(`waited ${ms} ms: ${what}`);
};
const windowOf = (keeper: number) => Number(Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid="]).stdout.toString().split("\n")
  .map((l) => l.trim().split(/\s+/).map(Number)).find(([, parent]) => parent === keeper)?.[0] ?? 0);

/** A keeper with its window up, watching a folder of its own. */
async function keeper(port: number) {
  const code = mkdtempSync(join(tmpdir(), "window-keeper-"));
  const k = Bun.spawn([process.execPath, "tools/window.ts", "--page", join(ROOT, "home"), "--port", String(port)],
    { cwd: ROOT, env: { ...process.env, WINDOW_WATCH: code, WINDOW_CHILD: undefined }, stdout: "ignore", stderr: "ignore", detached: true });
  left.push(() => { try { process.kill(-k.pid, "SIGKILL"); } catch { /* all gone */ } rmSync(code, { recursive: true, force: true }); });
  await until("the window came up", () => answers(port));
  return { k, edit: () => writeFileSync(join(code, "a.ts"), "// changed\n"), first: windowOf(k.pid) };
}

test.skipIf(process.platform === "win32")("a window slow to stop is replaced, and its late end doesn't end the keeper", async () => {
  const { k, edit, first } = await keeper(PORT);
  expect(first).toBeGreaterThan(0);
  process.kill(first, "SIGSTOP");
  edit();
  await until("a new window took its place", async () => { const now = windowOf(k.pid) || (k.exitCode !== null ? -1 : 0); return now !== 0 && now !== first && await answers(PORT); });
  await Bun.sleep(300);
  expect(k.exitCode).toBeNull();
  k.kill("SIGTERM");
  await k.exited;
  await until("the port was let go", async () => !(await answers(PORT)), 2000);
}, 20_000);

test.skipIf(process.platform === "win32")("a stop that comes in the middle of a restart leaves no window behind", async () => {
  const { k, edit, first } = await keeper(PORT + 1);
  process.kill(first, "SIGSTOP");
  edit();
  await Bun.sleep(1500);   // the restart has begun, and waits for the old window
  process.kill(-k.pid, "SIGTERM");   // as ./house stop asks: the whole group
  await k.exited;
  await Bun.sleep(1200);   // long enough for a window started on the way out to come up
  expect(await answers(PORT + 1)).toBe(false);
}, 20_000);
