/**
 * Whose ports a ./house command speaks to (tools/house.ts). A copied house carries the first one's ports and keys, so a word meant
 * for the copy must not land in the original; and a house that is half stopped, moved while open, or finds a port taken says which
 * it is. The houses here are bare folders, and what answers on their ports is a counter: nothing is installed or started.
 */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const ended: (() => void)[] = [];
afterEach(() => { for (const f of ended.splice(0)) f(); });

const scratch = () => { const d = realpathSync(mkdtempSync(join(homedir(), ".house-ports-test-"))   /* a house refuses a shared /tmp */); ended.push(() => rmSync(d, { recursive: true, force: true })); return d; };

/** A house's folder as ./house leaves it once it has been opened there. */
function bareHouse(dir: string, port: number) {
  mkdirSync(join(dir, "world"), { recursive: true });
  const put = (f: string, v: unknown) => writeFileSync(join(dir, "world", f), JSON.stringify(v));
  put("tokens.json", { wren: "a", fern: "b" }); put("house.json", {}); put("homes.json", {});
  put("principals.json", { principals: [{ name: "wren", kind: "human", display_name: "Wren" }, { name: "fern", kind: "agent", display_name: "Fern" }] });
  writeFileSync(join(dir, "house.conf"), `port=${port}\npictures=no\n`);
  writeFileSync(join(dir, ".house"), `path=${dir}\nino=${statSync(dir, { bigint: true }).ino}\n`);
  return dir;
}

/** Four free ports in a row, and a counter answering on as many of them as asked, run the way a house runs its parts. */
async function answering(dir: string, parts: string[]) {
  const names = ["world", "talk", "page", "door"], hits = join(dir, "..", "hits");
  writeFileSync(hits, "");
  let port = 0;
  for (let tries = 0; !port && tries < 50; tries++) {
    const p = 20000 + Math.floor(Math.random() * 20000), held: { stop: (now?: boolean) => void }[] = [];
    try { for (let i = 0; i < 4; i++) held.push(Bun.serve({ hostname: "127.0.0.1", port: p + i, fetch: () => new Response() })); port = p; } catch { /* taken */ }
    for (const h of held) h.stop(true);
  }
  bareHouse(dir, port);
  const pids: number[] = [];
  for (const part of parts) {
    const child = Bun.spawn([process.execPath, "-e",
      `const fs = require("fs"); Bun.serve({ hostname: "127.0.0.1", port: ${port + names.indexOf(part)}, fetch: (r) => { fs.appendFileSync(${JSON.stringify(hits)}, r.method + " " + r.url + "\\n"); return new Response("{}"); } }); console.log("up")`],
      { env: { ...process.env, PART_OF: `${dir}/world` }, stdout: "pipe", stderr: "ignore" });
    ended.push(() => child.kill());
    await child.stdout.getReader().read();
    writeFileSync(join(dir, `${part}.pid`), `${child.pid}\n`); pids.push(child.pid);
  }
  return { port, pids, hits: () => readFileSync(hits, "utf8") };
}

const house = async (home: string, ...args: string[]) => {
  const r = Bun.spawn([process.execPath, join(ROOT, "tools/house.ts"), ...args], { env: { ...process.env, HOME: home, USERPROFILE: home }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text()]);
  return { code: await r.exited, text: out + err };
};
const ALL = ["world", "talk", "page", "door"];

for (const [when, pids] of [["while the first was stopped", false], ["while the first was open", true]] as const)
  test(`a word for a house copied ${when} never reaches the first one`, async () => {
    const home = scratch(), first = join(home, "first"), copy = join(home, "copy");
    const at = await answering(first, ALL);
    cpSync(first, copy, { recursive: true, preserveTimestamps: true });
    if (!pids) for (const p of ALL) rmSync(join(copy, `${p}.pid`));
    for (const args of [["as", "fern", "say", "meant for the copy"], ["agent", "fern"], ["link", "wren"]]) {
      const r = await house(home, ...args, "--dir", copy);
      expect(r.code, args[0]).not.toBe(0);
      expect(r.text, args[0]).toContain("a copy that hasn't been opened yet");
      expect(r.text, args[0]).toContain(`--dir ${copy}`);
    }
    expect((await house(home, "stop", "--dir", copy)).text).toContain("nothing to stop");
    expect(at.hits()).toBe("");
    for (const pid of at.pids) expect(() => process.kill(pid, 0)).not.toThrow();
    // The control: the same word for the first house does arrive there.
    await house(home, "as", "fern", "say", "hello", "--dir", first);
    expect(at.hits()).not.toBe("");
  }, 60_000);

test("a stopped house says it isn't open, even when something else answers on its port", async () => {
  const home = scratch(), dir = join(home, "mine"), at = await answering(dir, ["world", "talk"]);
  for (const p of ["world", "talk"]) rmSync(join(dir, `${p}.pid`));
  const r = await house(home, "as", "fern", "look", "--dir", dir);
  expect(r.text).toContain("this house isn't open"); expect(r.code).not.toBe(0);
  expect(at.hits()).toBe("");
}, 30_000);

test("a closed house doesn't hand out ports that something else is answering on", async () => {
  // A copy of a house last opened by an earlier version: its marker is empty, so only the ports can tell.
  const home = scratch(), first = join(home, "first"), copy = join(home, "copy"), at = await answering(first, ALL);
  cpSync(first, copy, { recursive: true });
  writeFileSync(join(copy, ".house"), ""); for (const p of ALL) rmSync(join(copy, `${p}.pid`));
  const r = await house(home, "agent", "fern", "--dir", copy);
  expect(r.code).not.toBe(0); expect(r.text).not.toContain("mcpServers");
  expect(r.text).toContain(`something else is answering on port ${at.port}`);
  // The controls: the open house gives its settings, and so does a closed one whose ports are quiet.
  expect((await house(home, "agent", "fern", "--dir", first)).text).toContain(`127.0.0.1:${at.port}`);
  const quiet = bareHouse(join(home, "quiet"), 1);
  expect((await house(home, "agent", "fern", "--dir", quiet)).text).toContain("mcpServers");
}, 30_000);

test("starting a house tells a stopped part from a taken port, and offers other ports for the second", async () => {
  const home = scratch(), dir = join(home, "mine"), at = await answering(dir, ["world", "talk", "door"]);
  const half = await house(home, "--dir", dir);
  expect(half.text).toContain("part of your house has stopped (the page)");
  expect(half.text).toContain(`stop --dir ${dir}`);
  // Every command a house prints means that house: with its folder, when it isn't where one usually is.
  const wrong = await house(home, "agent", "wren", "--dir", dir);
  expect(wrong.text).toContain(`link wren --dir ${dir}`);
  for (const p of ["world", "talk", "door"]) rmSync(join(dir, `${p}.pid`));
  const taken = await house(home, "--dir", dir);
  expect(taken.text).toContain(`port ${at.port}, one of this house's, is being used by something else`);
  expect(taken.text).toContain(`--dir ${dir} --port ${at.port + 4}`);
}, 30_000);

test.if(process.platform === "linux")("a house moved while it was open says so, and can be stopped from where it is now", async () => {
  const home = scratch(), old = join(home, "old"), now = join(home, "now"), at = await answering(old, ALL);
  renameSync(old, now);
  const start = await house(home, "--dir", now);
  expect(start.code).not.toBe(0);
  expect(start.text).toContain(`moved while it was open, and it is still running from ${old}`);
  // Nor does any word go to it from here: every command that would speak to the running house says the same.
  const before = readFileSync(join(now, "world/principals.json"), "utf8");
  for (const args of [["as", "fern", "say", "after the move"], ["agent", "fern"], ["link", "wren"], ["add", "Moss", "--agent"]]) {
    const r = await house(home, ...args, "--dir", now);
    expect(r.code, args[0]).not.toBe(0);
    expect(r.text, args[0]).toContain(`still running from ${old}`);
    expect(r.text, args[0]).toContain(`stop --dir ${now}`);
  }
  expect(at.hits()).toBe("");
  expect(readFileSync(join(now, "world/principals.json"), "utf8")).toBe(before);
  expect((await house(home, "stop", "--dir", now)).text).toContain("Your house is stopped");
  for (const pid of at.pids) expect(() => process.kill(pid, 0)).toThrow();
}, 30_000);

test("a file it can't use is named in one line, without a trace", async () => {
  const home = scratch(), dir = bareHouse(join(home, "mine"), 1);
  writeFileSync(join(dir, "world/house.json"), "{ not json");
  const r = await house(home, "link", "wren", "--dir", dir), add = await house(home, "add", "Moss", "--agent", "--dir", dir);
  expect(r.text).toContain("isn't open");
  expect(add.text).toContain("house.json can't be read as JSON");
  if (process.getuid?.() !== 0 && process.platform !== "win32") {
    bareHouse(dir, 1); chmodSync(dir, 0o500);
    try {
      const shut = await house(home, "--dir", dir);
      expect(shut.text).toContain("isn't allowed to use"); expect(shut.text).not.toContain("tools/house.ts:");
    } finally { chmodSync(dir, 0o700); }
  }
  for (const t of [r.text, add.text]) expect(t).not.toMatch(/\bat .*house.*\.ts:\d+/);
  expect(existsSync(join(dir, "start.log"))).toBe(false);
}, 30_000);
