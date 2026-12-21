// Unit tests for tools/public-check sha256 by-hash allow directives and gate integration.
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CHECK = join(import.meta.dir, "..", "..", "tools", "public-check");
const GATE = join(import.meta.dir, "..", "..", "tools", "public-check-gate");

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const sha = (body: string) => createHash("sha256").update(body).digest("hex");
function makeTree(files: Record<string, string>) {
  const d = mkdtempSync(join(tmpdir(), "v35-pcallow-"));
  tempDirs.push(d);
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), body);
  }
  return d;
}
function makeList(text: string) {
  const d = mkdtempSync(join(tmpdir(), "v35-pcallow-list-"));
  tempDirs.push(d);
  const p = join(d, "words.txt");
  writeFileSync(p, text);
  return p;
}

test("allow directive rejects malformed hashes, uppercase SHA256 prefixes, and whitespace-only reasons (exit 2)", () => {
  const body = "var Wren=1;\n";
  const h = sha(body);
  const t = makeTree({ "vendor/lib.min.js": body });
  const badLists = [
    `Wren\nsha256:${h}   \n`,
    `Wren\nsha256:${h.slice(0, 63)}  short\n`,
    `Wren\nsha256:${h}a  too long\n`,
    `Wren\nsha256:${"g".repeat(64)}  non-hex\n`,
    `Wren\nSHA256:bad  uppercase bad prefix\n`,
    `Wren\nSHA256:${h}  uppercase prefix not accepted\n`,
  ];
  for (const l of badLists) {
    expect(Bun.spawnSync([CHECK, t, makeList(l)]).exitCode).toBe(2);
  }
});

test("allow directive normalizes uppercase hex digest, reports reason and every allowed path on stderr, and works through public-check-gate", () => {
  const body = "var Wren=function(){return 1};\n";
  const list = makeList(`Wren\nsha256:${sha(body).toUpperCase()}  vendored library minifier token\n`);
  const d = makeTree({ "vendor/a.min.js": body, "vendor/b.min.js": body });
  const g = (...a: string[]) =>
    Bun.spawnSync(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a]);
  expect(g("init", "-q", "-b", "main").exitCode).toBe(0);
  expect(g("add", "-A").exitCode).toBe(0);
  expect(g("commit", "-q", "-m", "vendor clean lib").exitCode).toBe(0);

  const checkRes = Bun.spawnSync([CHECK, d, list]);
  expect(checkRes.exitCode).toBe(0);
  const err = checkRes.stderr.toString();
  expect(err).toContain("vendor/a.min.js");
  expect(err).toContain("vendor/b.min.js");
  expect(err).toContain("vendored library minifier token");

  const gateRes = Bun.spawnSync([GATE, list], { cwd: d });
  expect(gateRes.exitCode).toBe(0);
  expect(gateRes.stderr.toString()).toContain("vendor/a.min.js");
  expect(gateRes.stderr.toString()).toContain("vendor/b.min.js");
});

test("allowed compressed file still emits the compressed-data manual-review warning on stderr alongside the allow line", () => {
  const pngBytes = "PNG-placeholder-Wren-payload";
  const list = makeList(`Wren\nsha256:${sha(pngBytes)}  reviewed vendored icon\n`);
  const t = makeTree({ "assets/icon.png": pngBytes });
  const r = Bun.spawnSync([CHECK, t, list]);
  expect(r.exitCode).toBe(0);
  const err = r.stderr.toString();
  expect(err).toContain("allowed by sha256:");
  expect(err).toContain("assets/icon.png");
  expect(err).toContain("compressed data");
});
