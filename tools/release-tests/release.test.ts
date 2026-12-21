// Public release builder acceptance tests.
// Tool under test: ../tools/release
//   tools/release --out OUT --words WORDLIST [--manifest MANIFEST] [--source DIR] [--git]
// Rules verified:
//   - Copies ONLY regular files named explicitly in MANIFEST into a fresh tree at OUT (no .git history, no extras).
//   - Refuses unsafe manifests (traversal, absolute paths, .git, symlinks, directories, missing files, duplicates, empty).
//   - Refuses when OUT already exists and is non-empty, or when OUT lies inside SOURCE.
//   - Runs a seeded self-check on sibling tools/public-check first, then checks the staged tree against WORDLIST;
//     any failure leaves OUT completely absent (no partial or dirty tree left behind).
//   - --git initializes a fresh single-root-commit repo with neutral author and zero source history, passing public-check-gate.
import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const RELEASE = join(REPO_ROOT, "tools", "release");
const GATE = join(REPO_ROOT, "tools", "public-check-gate");
const MANIFEST = join(REPO_ROOT, "tools", "release-files.txt");
const EXCLUDE = join(REPO_ROOT, "tools", "release-exclude.txt");

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeTree(root: string, files: Record<string, string | Uint8Array>) {
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
}

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(relative(root, full));
    }
  };
  walk(root);
  return out.sort();
}

function makeWordsFile(text = "Wren\nthe blue kettle\n") {
  const dir = makeTempDir("v35-rel-words-");
  const path = join(dir, "words.txt");
  writeFileSync(path, text);
  return path;
}

function makeGitSource(commits: Record<string, string | Uint8Array | null>[]) {
  const dir = makeTempDir("v35-rel-src-");
  const g = (...args: string[]) =>
    Bun.spawnSync(["git", "-C", dir, "-c", "user.name=tester", "-c", "user.email=tester@example.invalid", ...args]);
  expect(g("init", "-q", "-b", "main").exitCode).toBe(0);
  commits.forEach((files, idx) => {
    for (const [rel, body] of Object.entries(files)) {
      if (rel === "__msg") continue;
      const full = join(dir, rel);
      if (body === null) {
        rmSync(full, { force: true });
      } else {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, body);
      }
    }
    expect(g("add", "-A").exitCode).toBe(0);
    expect(g("commit", "-q", "-m", String((files as any).__msg ?? `commit ${idx}`)).exitCode).toBe(0);
  });
  return dir;
}

test("release builds a fresh no-history tree from an explicit manifest, preserving modes and omitting explicitly excluded files", () => {
  const src = makeGitSource([
    { "README.md": "# Kit\n", "STATE.md": "Wren's workshop state\n", "secret.txt": "the blue kettle\n" },
    {
      "README.md": "# Public Kit\n",
      "base/places.json": "{\"places\":[]}\n",
      "tools/run.sh": "#!/bin/sh\necho ok\n",
      "secret.txt": null,
      "unlisted.txt": "not listed in manifest\n",
    },
  ]);
  chmodSync(join(src, "tools/run.sh"), 0o755);

  const manifestDir = makeTempDir("v35-rel-man-");
  const manifest = join(manifestDir, "files.txt");
  writeFileSync(manifest, "# public release set\n\nREADME.md\nbase/places.json\ntools/run.sh\n");
  const exclude = join(manifestDir, "exclude.txt");
  writeFileSync(exclude, "# excluded with reasons\nSTATE.md  working-repo state ledger\nunlisted.txt  scratch file not shipped\n");

  const outBase = makeTempDir("v35-rel-out-");
  const out = join(outBase, "release-tree");
  const words = makeWordsFile();

  const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--exclude", exclude, "--out", out, "--words", words]);
  expect(res.exitCode).toBe(0);
  expect(existsSync(out)).toBe(true);
  expect(existsSync(join(out, ".git"))).toBe(false);
  expect(listFiles(out)).toEqual(["README.md", "base/places.json", "tools/run.sh"]);
  expect(readFileSync(join(out, "README.md"), "utf8")).toBe("# Public Kit\n");
  expect(statSync(join(out, "tools/run.sh")).mode & 0o111).not.toBe(0);
});

test("release refuses when public-check finds a household word in content, path, or asset metadata, and leaves OUT absent", () => {
  const cases: Array<{ name: string; files: Record<string, string | Uint8Array>; entries: string[]; expectHit: string }> = [
    {
      name: "content hit",
      files: { "README.md": "Clean\n", "src/note.ts": "// left by Wren\nexport const x = 1;\n" },
      entries: ["README.md", "src/note.ts"],
      expectHit: "src/note.ts",
    },
    {
      name: "path hit",
      files: { "README.md": "Clean\n", "assets/wren-sign.txt": "plain words\n" },
      entries: ["README.md", "assets/wren-sign.txt"],
      expectHit: "assets/wren-sign.txt",
    },
    {
      name: "16-bit metadata hit",
      files: {
        "README.md": "Clean\n",
        "assets/card.bin": new Uint8Array([...("author: Wren").split("").flatMap((c) => [c.charCodeAt(0), 0])]),
      },
      entries: ["README.md", "assets/card.bin"],
      expectHit: "assets/card.bin",
    },
  ];

  const words = makeWordsFile();
  for (const c of cases) {
    const src = makeTempDir("v35-rel-dirty-");
    writeTree(src, c.files);
    const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
    writeFileSync(manifest, c.entries.join("\n") + "\n");
    const out = join(makeTempDir("v35-rel-out-"), "dirty-out");

    const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words]);
    expect([c.name, res.exitCode]).toEqual([c.name, 1]);
    expect(res.stdout.toString() + res.stderr.toString()).toContain(c.expectHit);
    expect(existsSync(out)).toBe(false);
  }
});

test("release refuses when check-machine-paths finds a path into one machine, and leaves OUT absent; a made-up home passes", () => {
  const words = makeWordsFile();
  const release = (files: Record<string, string>) => {
    const src = makeTempDir("v35-rel-paths-");
    writeTree(src, files);
    const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
    writeFileSync(manifest, Object.keys(files).join("\n") + "\n");
    const out = join(makeTempDir("v35-rel-out-"), "paths-out");
    return { res: Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words]), out };
  };
  // Put together here, so this test, which ships, holds none of the shapes it plants.
  const path = (...parts: string[]) => "/" + parts.join("/");
  const dirty = release({
    "README.md": "Clean\n",
    "src/conf.ts": `export const store = process.env.STORE ?? "${path("home", "kestrel", "state", "kit.db")}";\n`,
    "docs/run.md": `The service keeps its state in ${path("var", "lib", "commons-kit", "state")}.\n`,
  });
  expect(dirty.res.exitCode).toBe(1);
  const said = dirty.res.stdout.toString() + dirty.res.stderr.toString();
  expect(said).toContain("src/conf.ts");
  expect(said).toContain("docs/run.md");
  expect(said).toMatch(/one machine/);
  expect(existsSync(dirty.out)).toBe(false);

  const clean = release({ "README.md": "Put the kit wherever you like, for example /home/me/kit.\n" });
  expect(clean.res.exitCode).toBe(0);
  expect(existsSync(join(clean.out, "README.md"))).toBe(true);
});

test("release runs a seeded proof on its sibling check-machine-paths and refuses if it is missing or cannot fail", () => {
  const src = makeTempDir("v35-rel-src-");
  writeTree(src, { "README.md": "Clean\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");
  const sandboxWith = (machineCheck: string | null) => {
    const sandbox = makeTempDir("v35-rel-sandbox-");
    copyFileSync(RELEASE, join(sandbox, "release"));
    chmodSync(join(sandbox, "release"), 0o755);
    copyFileSync(join(REPO_ROOT, "tools", "public-check"), join(sandbox, "public-check"));
    chmodSync(join(sandbox, "public-check"), 0o755);
    if (machineCheck !== null) {
      writeFileSync(join(sandbox, "check-machine-paths"), machineCheck);
      chmodSync(join(sandbox, "check-machine-paths"), 0o755);
    }
    return sandbox;
  };
  for (const [name, body] of [["cannot fail", "#!/bin/sh\nexit 0\n"], ["missing", null]] as const) {
    const sandbox = sandboxWith(body);
    const out = join(makeTempDir("v35-rel-out-"), "out");
    const res = Bun.spawnSync([join(sandbox, "release"), "--source", src, "--manifest", manifest, "--out", out, "--words", makeWordsFile()]);
    expect([name, res.exitCode]).toEqual([name, 2]);
    expect(res.stderr.toString()).toMatch(/check-machine-paths/);
    expect(existsSync(out)).toBe(false);
  }
});

test("release refuses missing, empty, or in-tree wordlists and leaves OUT absent", () => {
  const src = makeTempDir("v35-rel-src-");
  writeTree(src, { "README.md": "Clean\n", "private/words.txt": "Wren\nthe blue kettle\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");

  const emptyWords = makeWordsFile("# only a comment\n\n");
  const out1 = join(makeTempDir("v35-rel-out-"), "out1");
  expect(Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out1, "--words", emptyWords]).exitCode).not.toBe(0);
  expect(existsSync(out1)).toBe(false);

  const out2 = join(makeTempDir("v35-rel-out-"), "out2");
  expect(Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out2, "--words", join(out2, "..", "missing.txt")]).exitCode).not.toBe(0);
  expect(existsSync(out2)).toBe(false);

  const out3 = join(makeTempDir("v35-rel-out-"), "out3");
  expect(Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out3], {
    env: { ...process.env, COMMONS_HOUSEHOLD_WORDS: "" },
  }).exitCode).not.toBe(0);
  expect(existsSync(out3)).toBe(false);

  // Real non-empty wordlist kept inside SOURCE and listed in the manifest must be refused with OUT absent
  const manifestWithWords = join(makeTempDir("v35-rel-man-"), "with-words.txt");
  writeFileSync(manifestWithWords, "README.md\nprivate/words.txt\n");
  const out4 = join(makeTempDir("v35-rel-out-"), "out4");
  const r4 = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifestWithWords, "--out", out4, "--words", join(src, "private/words.txt")]);
  expect(r4.exitCode).not.toBe(0);
  expect(existsSync(out4)).toBe(false);
});

test("release refuses unsafe or broken manifests (traversal, absolute, .git, symlink, symlinked parent, dir, missing, duplicate, empty) and leaves OUT absent", () => {
  const outside = makeTempDir("v35-rel-outside-");
  writeFileSync(join(outside, "escape.txt"), "outside file\n");
  const outsideDir = join(outside, "extdir");
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, "nested.txt"), "nested outside file\n");

  const src = makeGitSource([{ "README.md": "Clean\n", "sub/a.txt": "ok\n" }]);
  symlinkSync(join(outside, "escape.txt"), join(src, "link.txt"));
  symlinkSync(outsideDir, join(src, "linked-dir"));
  const words = makeWordsFile();

  const badManifests: Array<[string, string]> = [
    ["empty manifest", "# nothing here\n\n"],
    ["parent traversal", "../escape.txt\n"],
    ["absolute path", `${join(outside, "escape.txt")}\n`],
    [".git entry", ".git/config\n"],
    ["symlink entry", "link.txt\n"],
    ["symlinked parent dir", "linked-dir/nested.txt\n"],
    ["directory entry", "sub\n"],
    ["missing file", "does-not-exist.ts\n"],
    ["duplicate entry", "README.md\nREADME.md\n"],
  ];

  for (const [label, body] of badManifests) {
    const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
    writeFileSync(manifest, body);
    const out = join(makeTempDir("v35-rel-out-"), "out");

    const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words]);
    expect([label, res.exitCode !== 0]).toEqual([label, true]);
    expect([label, existsSync(out)]).toEqual([label, false]);
  }
});

test("release refuses non-empty existing OUT (untouched) and refuses OUT inside SOURCE", () => {
  const src = makeTempDir("v35-rel-src-");
  writeTree(src, { "README.md": "Clean\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");
  const words = makeWordsFile();

  const existing = makeTempDir("v35-rel-existing-");
  writeFileSync(join(existing, "keep.txt"), "do not overwrite");
  const r1 = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", existing, "--words", words]);
  expect(r1.exitCode).not.toBe(0);
  expect(readFileSync(join(existing, "keep.txt"), "utf8")).toBe("do not overwrite");
  expect(existsSync(join(existing, "README.md"))).toBe(false);

  const inside = join(src, "release-out");
  const r2 = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", inside, "--words", words]);
  expect(r2.exitCode).not.toBe(0);
  expect(existsSync(inside)).toBe(false);
});

test("release runs a seeded proof on its sibling public-check and refuses if public-check cannot fail", () => {
  const sandbox = makeTempDir("v35-rel-sandbox-");
  copyFileSync(RELEASE, join(sandbox, "release"));
  chmodSync(join(sandbox, "release"), 0o755);
  writeFileSync(join(sandbox, "public-check"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(sandbox, "public-check"), 0o755);

  const src = makeTempDir("v35-rel-src-");
  writeTree(src, { "README.md": "Clean\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");
  const out = join(makeTempDir("v35-rel-out-"), "out");

  const res = Bun.spawnSync([join(sandbox, "release"), "--source", src, "--manifest", manifest, "--out", out, "--words", makeWordsFile()]);
  expect(res.exitCode).not.toBe(0);
  expect(res.stderr.toString()).toMatch(/seeded|prove/i);
  expect(existsSync(out)).toBe(false);
});

test("release --git creates a fresh single-root-commit repo with zero source history that passes public-check-gate", () => {
  const src = makeGitSource([
    { "README.md": "# Draft\n", "draft.txt": "Wren's early draft\n", "__msg": "Wren initial commit" },
    { "README.md": "# Public Kit\n", "base/places.json": "{\"places\":[]}\n", "draft.txt": null, "__msg": "remove Wren draft" },
  ]);
  expect(Bun.spawnSync(["git", "-C", src, "remote", "add", "origin", "/nowhere/private-remote"]).exitCode).toBe(0);
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\nbase/places.json\n");
  const out = join(makeTempDir("v35-rel-out-"), "fresh-git");
  const words = makeWordsFile();

  const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words, "--git"]);
  expect(res.exitCode).toBe(0);
  expect(existsSync(join(out, ".git"))).toBe(true);

  const count = Bun.spawnSync(["git", "-C", out, "rev-list", "--count", "HEAD"]).stdout.toString().trim();
  expect(count).toBe("1");
  const parents = Bun.spawnSync(["git", "-C", out, "rev-list", "--parents", "-n", "1", "HEAD"]).stdout.toString().trim().split(/\s+/);
  expect(parents.length).toBe(1);

  const tracked = Bun.spawnSync(["git", "-C", out, "ls-tree", "-r", "--name-only", "HEAD"]).stdout.toString().trim().split("\n").filter(Boolean).sort();
  expect(tracked).toEqual(["README.md", "base/places.json"]);
  expect(Bun.spawnSync(["git", "-C", out, "show", "HEAD:README.md"]).stdout.toString()).toBe("# Public Kit\n");
  expect(Bun.spawnSync(["git", "-C", out, "status", "--porcelain"]).stdout.toString().trim()).toBe("");
  expect(Bun.spawnSync(["git", "-C", out, "remote"]).stdout.toString().trim()).toBe("");

  const logText = Bun.spawnSync(["git", "-C", out, "log", "--format=fuller"]).stdout.toString();
  expect(logText).not.toContain("Wren");
  expect(logText).not.toContain("tester");

  const gateRes = Bun.spawnSync([GATE, words], { cwd: out });
  expect(gateRes.exitCode).toBe(0);
});

test("release cleans TMPDIR completely on checker refusal and on git failure", () => {
  const customTmp = makeTempDir("v35-rel-tmpdir-");
  const words = makeWordsFile();

  // Case 1: public-check refusal leaves zero staged directories in TMPDIR
  const dirtySrc = makeTempDir("v35-rel-dirtytmp-");
  writeTree(dirtySrc, { "src/bad.ts": "// Wren wrote this\n" });
  const m1 = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(m1, "src/bad.ts\n");
  const out1 = join(makeTempDir("v35-rel-out-"), "out1");
  const r1 = Bun.spawnSync([RELEASE, "--source", dirtySrc, "--manifest", m1, "--out", out1, "--words", words], {
    env: { ...process.env, TMPDIR: customTmp },
  });
  expect(r1.exitCode).toBe(1);
  expect(existsSync(out1)).toBe(false);
  expect(readdirSync(customTmp)).toEqual([]);

  // Case 2: --git failure (missing sibling public-check-gate or failing gate) leaves zero staged directories in TMPDIR
  const sandbox = makeTempDir("v35-rel-nogate-");
  copyFileSync(RELEASE, join(sandbox, "release"));
  chmodSync(join(sandbox, "release"), 0o755);
  copyFileSync(join(REPO_ROOT, "tools", "public-check"), join(sandbox, "public-check"));
  chmodSync(join(sandbox, "public-check"), 0o755);
  writeFileSync(join(sandbox, "public-check-gate"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(sandbox, "public-check-gate"), 0o755);

  const cleanSrc = makeTempDir("v35-rel-cleantmp-");
  writeTree(cleanSrc, { "README.md": "Clean\n" });
  const m2 = join(makeTempDir("v35-rel-man-"), "files2.txt");
  writeFileSync(m2, "README.md\n");
  const out2 = join(makeTempDir("v35-rel-out-"), "out2");
  const r2 = Bun.spawnSync([join(sandbox, "release"), "--source", cleanSrc, "--manifest", m2, "--out", out2, "--words", words, "--git"], {
    env: { ...process.env, TMPDIR: customTmp },
  });
  expect(r2.exitCode).not.toBe(0);
  expect(existsSync(out2)).toBe(false);
  expect(readdirSync(customTmp)).toEqual([]);
});

test("release cleans TMPDIR and leaves OUT absent when cancelled mid-scan by SIGINT, SIGTERM, or SIGHUP", async () => {
  const realCheck = join(REPO_ROOT, "tools", "public-check");
  const cleanSrc = makeTempDir("v35-rel-sigsrc-");
  writeTree(cleanSrc, { "README.md": "Clean\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");
  const words = makeWordsFile();

  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
    const customTmp = makeTempDir("v35-rel-sigtmp-");
    const sandbox = makeTempDir("v35-rel-sigsbx-");
    const out = join(makeTempDir("v35-rel-sigout-"), "out");

    let notifyScanHeld: (() => void) | null = null;
    let releaseScanHold: (() => void) | null = null;
    const scanHeld = new Promise<void>((r) => {
      notifyScanHeld = r;
    });
    const holdServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async () => {
        notifyScanHeld?.();
        await new Promise<void>((resolve) => {
          const safety = setTimeout(resolve, 4000);
          releaseScanHold = () => {
            clearTimeout(safety);
            resolve();
          };
        });
        return new Response("ok");
      },
    });

    copyFileSync(RELEASE, join(sandbox, "release"));
    chmodSync(join(sandbox, "release"), 0o755);
    copyFileSync(join(REPO_ROOT, "tools", "check-machine-paths"), join(sandbox, "check-machine-paths"));
    chmodSync(join(sandbox, "check-machine-paths"), 0o755);
    // Mock checker owned by the test's in-process holdServer (no numeric PID files; closing holdServer releases the child immediately).
    // On signal, it takes 60 ms to shut down and writes into its own TMPDIR on the way out so a parent that deletes stage before reaping fails.
    writeFileSync(
      join(sandbox, "public-check"),
      `#!${process.execPath}
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const tree = process.argv[2] ?? "";
if (tree && existsSync(join(tree, "README.md"))) {
  let shutting = false;
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(s, () => {
      if (shutting) return;
      shutting = true;
      setTimeout(() => {
        if (process.env.TMPDIR) {
          mkdirSync(process.env.TMPDIR, { recursive: true });
          writeFileSync(join(process.env.TMPDIR, "late-teardown.txt"), "flushed on exit\\n");
        }
        process.exit(0);
      }, 60);
    });
  }
  try {
    await fetch("http://127.0.0.1:${holdServer.port}/hold");
  } catch {}
  if (shutting) await new Promise(() => {});
  process.exit(0);
}
const r = Bun.spawnSync([${JSON.stringify(realCheck)}, ...process.argv.slice(2)], {
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(r.exitCode);
`,
    );
    chmodSync(join(sandbox, "public-check"), 0o755);

    const p = Bun.spawn(
      [join(sandbox, "release"), "--source", cleanSrc, "--manifest", manifest, "--out", out, "--words", words],
      { stdout: "ignore", stderr: "ignore", env: { ...process.env, TMPDIR: customTmp } },
    );
    const within = (ms: number) => Promise.race([p.exited, Bun.sleep(ms).then(() => "still running" as const)]);

    try {
      const heldInTime = await Promise.race([
        scanHeld.then(() => true),
        Bun.sleep(3000).then(() => false),
      ]);
      expect(heldInTime).toBe(true);
      expect(readdirSync(customTmp).length).toBe(1);

      p.kill(sig);
      const exited = await within(4000);
      await Bun.sleep(100);
      expect([sig, exited, existsSync(out), readdirSync(customTmp)]).toEqual([sig, code, false, []]);
    } finally {
      releaseScanHold?.();
      holdServer.stop(true);
      if ((await within(0)) === "still running") {
        try { p.kill("SIGKILL"); } catch {}
        await within(1000);
      }
    }
  }
}, 20_000);

test("release refuses without deleting files if an initially empty OUT gains a file during the scan", () => {
  const sandbox = makeTempDir("v35-rel-race-");
  copyFileSync(RELEASE, join(sandbox, "release"));
  chmodSync(join(sandbox, "release"), 0o755);
  copyFileSync(join(REPO_ROOT, "tools", "check-machine-paths"), join(sandbox, "check-machine-paths"));
  chmodSync(join(sandbox, "check-machine-paths"), 0o755);
  const realCheck = join(REPO_ROOT, "tools", "public-check");
  const out = makeTempDir("v35-rel-empty-out-");
  const marker = join(out, "owner.txt");

  // Wrapper around real public-check that plants owner.txt into OUT during the real tree scan (not during the seeded self-check)
  writeFileSync(
    join(sandbox, "public-check"),
    `#!/bin/sh
if [ -f "$1/README.md" ]; then
  printf 'owner-kept' > "${marker}"
fi
exec "${realCheck}" "$@"
`,
  );
  chmodSync(join(sandbox, "public-check"), 0o755);

  const src = makeTempDir("v35-rel-src-");
  writeTree(src, { "README.md": "Clean\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");

  const res = Bun.spawnSync([join(sandbox, "release"), "--source", src, "--manifest", manifest, "--out", out, "--words", makeWordsFile()]);
  expect(res.exitCode).not.toBe(0);
  expect(existsSync(marker)).toBe(true);
  expect(readFileSync(marker, "utf8")).toBe("owner-kept");
  expect(existsSync(join(out, "README.md"))).toBe(false);
});

test("release --git isolates caller Git env, commits manifest files matched by .gitignore, and refuses when sibling public-check-gate is absent", () => {
  const src = makeTempDir("v35-rel-gitiso-");
  writeTree(src, {
    ".gitignore": "*.log\n",
    "README.md": "# Kit\n",
    "kept.log": "manifested log bytes\n",
    ":colon-file.txt": "literal colon path bytes\n",
  });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, ".gitignore\nREADME.md\nkept.log\n:colon-file.txt\n");
  const words = makeWordsFile();
  const out = join(makeTempDir("v35-rel-out-"), "iso-git");

  const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words, "--git"], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Caller Leak Author",
      GIT_AUTHOR_EMAIL: "caller-author@example.com",
      GIT_COMMITTER_NAME: "Caller Leak Committer",
      GIT_COMMITTER_EMAIL: "caller-committer@example.com",
      EMAIL: "caller-email@example.com",
    },
  });
  expect(res.exitCode).toBe(0);

  const tracked = Bun.spawnSync(["git", "-C", out, "ls-tree", "-r", "--name-only", "HEAD"])
    .stdout.toString()
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();
  expect(tracked).toEqual([".gitignore", ":colon-file.txt", "README.md", "kept.log"]);
  expect(Bun.spawnSync(["git", "-C", out, "show", "HEAD:kept.log"]).stdout.toString()).toBe("manifested log bytes\n");
  expect(Bun.spawnSync(["git", "-C", out, "show", "HEAD::colon-file.txt"]).stdout.toString()).toBe("literal colon path bytes\n");

  const ident = Bun.spawnSync(["git", "-C", out, "log", "-1", "--format=%an|%ae|%cn|%ce"]).stdout.toString().trim();
  expect(ident).toBe("Commons Kit|kit@example.invalid|Commons Kit|kit@example.invalid");

  // Sibling public-check-gate absent: --git MUST refuse with OUT absent
  const noGateSandbox = makeTempDir("v35-rel-absent-gate-");
  copyFileSync(RELEASE, join(noGateSandbox, "release"));
  chmodSync(join(noGateSandbox, "release"), 0o755);
  copyFileSync(join(REPO_ROOT, "tools", "public-check"), join(noGateSandbox, "public-check"));
  chmodSync(join(noGateSandbox, "public-check"), 0o755);
  const outNoGate = join(makeTempDir("v35-rel-out-"), "no-gate");
  const rNoGate = Bun.spawnSync(
    [join(noGateSandbox, "release"), "--source", src, "--manifest", manifest, "--out", outNoGate, "--words", words, "--git"],
  );
  expect(rNoGate.exitCode).not.toBe(0);
  expect(existsSync(outNoGate)).toBe(false);
});

test("release refuses a git source with any tracked file on neither manifest nor exclude list, and names it", () => {
  const src = makeGitSource([
    {
      "README.md": "# Kit\n",
      "STATE.md": "working ledger\n",
      "src/forgotten.ts": "export const missed = true;\n",
    },
  ]);
  const dir = makeTempDir("v35-rel-man-");
  const manifest = join(dir, "files.txt");
  writeFileSync(manifest, "README.md\n");
  const exclude = join(dir, "exclude.txt");
  writeFileSync(exclude, "STATE.md  working-repo ledger\n");
  const out = join(makeTempDir("v35-rel-out-"), "out");

  const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--exclude", exclude, "--out", out, "--words", makeWordsFile()]);
  expect(res.exitCode).toBe(2);
  expect(res.stderr.toString()).toContain("src/forgotten.ts");
  expect(existsSync(out)).toBe(false);
});

test("release refuses overlap (file on both manifest and exclude) and refuses malformed, reasonless, duplicate, unsafe, or nonexistent exclude entries", () => {
  const src = makeGitSource([
    { "README.md": "# Kit\n", "STATE.md": "working ledger\n" },
  ]);
  const words = makeWordsFile();
  const baseManifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(baseManifest, "README.md\n");

  const badExcludes: Array<[string, string, string?]> = [
    ["overlap with manifest", "README.md  listed on both\nSTATE.md  ledger\n", "README.md"],
    ["missing reason", "STATE.md\n"],
    ["whitespace-only reason", "STATE.md    \n"],
    ["parent traversal", "../escape.txt  outside\nSTATE.md  ledger\n"],
    ["absolute path", "/etc/passwd  absolute\nSTATE.md  ledger\n"],
    [".git entry", ".git/config  git metadata\nSTATE.md  ledger\n"],
    ["duplicate exclude", "STATE.md  first reason\nSTATE.md  second reason\n"],
    ["nonexistent exclude path", "STATE.md  ledger\nghost.txt  not in repo\n"],
  ];

  for (const [label, body, mustMention] of badExcludes) {
    const exclude = join(makeTempDir("v35-rel-exc-"), "exclude.txt");
    writeFileSync(exclude, body);
    const out = join(makeTempDir("v35-rel-out-"), "out");
    const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", baseManifest, "--exclude", exclude, "--out", out, "--words", words]);
    expect([label, res.exitCode]).toEqual([label, 2]);
    if (mustMention) expect(res.stderr.toString()).toContain(mustMention);
    expect([label, existsSync(out)]).toEqual([label, false]);
  }

  // Explicit --exclude pointing to a missing file is also refused
  const outMissing = join(makeTempDir("v35-rel-out-"), "out-missing");
  const rMissing = Bun.spawnSync([
    RELEASE,
    "--source", src,
    "--manifest", baseManifest,
    "--exclude", join(makeTempDir("v35-rel-exc-"), "no-such-exclude.txt"),
    "--out", outMissing,
    "--words", words,
  ]);
  expect(rMissing.exitCode).toBe(2);
  expect(existsSync(outMissing)).toBe(false);

  // On a Git source, an untracked regular file on disk listed in manifest or exclude must be refused and named
  writeFileSync(join(src, "untracked.txt"), "clean untracked file\n");
  const cleanExclude = join(makeTempDir("v35-rel-exc-"), "clean-exclude.txt");
  writeFileSync(cleanExclude, "STATE.md  working-repo ledger\n");

  const manifestWithUntracked = join(makeTempDir("v35-rel-man-"), "with-untracked.txt");
  writeFileSync(manifestWithUntracked, "README.md\nuntracked.txt\n");
  const outUntrackedMan = join(makeTempDir("v35-rel-out-"), "out-untracked-man");
  const rUntrackedMan = Bun.spawnSync([
    RELEASE, "--source", src, "--manifest", manifestWithUntracked, "--exclude", cleanExclude, "--out", outUntrackedMan, "--words", words,
  ]);
  expect(rUntrackedMan.exitCode).toBe(2);
  expect(rUntrackedMan.stderr.toString()).toContain("untracked.txt");
  expect(existsSync(outUntrackedMan)).toBe(false);

  const excludeWithUntracked = join(makeTempDir("v35-rel-exc-"), "with-untracked.txt");
  writeFileSync(excludeWithUntracked, "STATE.md  working-repo ledger\nuntracked.txt  not tracked in git\n");
  const outUntrackedExc = join(makeTempDir("v35-rel-out-"), "out-untracked-exc");
  const rUntrackedExc = Bun.spawnSync([
    RELEASE, "--source", src, "--manifest", baseManifest, "--exclude", excludeWithUntracked, "--out", outUntrackedExc, "--words", words,
  ]);
  expect(rUntrackedExc.exitCode).toBe(2);
  expect(rUntrackedExc.stderr.toString()).toContain("untracked.txt");
  expect(existsSync(outUntrackedExc)).toBe(false);
});

test("release uses <source>/tools/release-files.txt and <source>/tools/release-exclude.txt by default when omitted", () => {
  const src = makeGitSource([
    {
      "README.md": "# Kit\n",
      "STATE.md": "Wren's build state\n",
      "src/core.ts": "export const ok = true;\n",
      "tools/release-files.txt": "# default manifest\nREADME.md\nsrc/core.ts\ntools/release-files.txt\n",
      "tools/release-exclude.txt": "# default excludes\nSTATE.md  working-repo state ledger\ntools/release-exclude.txt  working-repo exclusion list\n",
    },
  ]);
  const out = join(makeTempDir("v35-rel-def-"), "kit");
  const words = makeWordsFile();
  const res = Bun.spawnSync([RELEASE, "--source", src, "--out", out, "--words", words]);
  expect(res.exitCode).toBe(0);
  expect(existsSync(join(out, "STATE.md"))).toBe(false);
  expect(existsSync(join(out, "tools/release-exclude.txt"))).toBe(false);
  expect(existsSync(join(out, ".git"))).toBe(false);
  expect(listFiles(out)).toEqual(["README.md", "src/core.ts", "tools/release-files.txt"]);

  // Negative control: removing tracked STATE.md from default tools/release-exclude.txt must refuse and name STATE.md
  writeFileSync(join(src, "tools/release-exclude.txt"), "tools/release-exclude.txt  working-repo exclusion list\n");
  const outDropped = join(makeTempDir("v35-rel-def-"), "dropped");
  const rDropped = Bun.spawnSync([RELEASE, "--source", src, "--out", outDropped, "--words", words]);
  expect(rDropped.exitCode).toBe(2);
  expect(rDropped.stderr.toString()).toContain("STATE.md");
  expect(existsSync(outDropped)).toBe(false);
});

test("release supports paths with ordinary internal spaces in both manifest and two-space-delimited exclude list", () => {
  const src = makeGitSource([
    {
      "README.md": "# Kit\n",
      "example card.txt": "ordinary card text\n",
    },
  ]);
  const dir = makeTempDir("v35-rel-space-");
  const words = makeWordsFile();

  // Included on manifest: both files ship cleanly
  const manBoth = join(dir, "manifest-both.txt");
  writeFileSync(manBoth, "README.md\nexample card.txt\n");
  const outBoth = join(makeTempDir("v35-rel-out-"), "both");
  const rBoth = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manBoth, "--out", outBoth, "--words", words]);
  expect(rBoth.exitCode).toBe(0);
  expect(listFiles(outBoth)).toEqual(["README.md", "example card.txt"]);

  // Moved from manifest to exclude using the documented two-space delimiter: only README.md ships
  const manOnlyReadme = join(dir, "manifest-readme.txt");
  writeFileSync(manOnlyReadme, "README.md\n");
  const excSpace = join(dir, "exclude-space.txt");
  writeFileSync(excSpace, "example card.txt  working draft card not shipped\n");
  const outOnly = join(makeTempDir("v35-rel-out-"), "only-readme");
  const rOnly = Bun.spawnSync([
    RELEASE, "--source", src, "--manifest", manOnlyReadme, "--exclude", excSpace, "--out", outOnly, "--words", words,
  ]);
  expect(rOnly.exitCode).toBe(0);
  expect(listFiles(outOnly)).toEqual(["README.md"]);

  // Single-space line without two-space/tab delimiter is refused rather than splitting the path at its internal space
  const excNoDelim = join(dir, "exclude-nodelim.txt");
  writeFileSync(excNoDelim, "example card.txt\n");
  const outBad = join(makeTempDir("v35-rel-out-"), "bad-delim");
  const rBad = Bun.spawnSync([
    RELEASE, "--source", src, "--manifest", manOnlyReadme, "--exclude", excNoDelim, "--out", outBad, "--words", words,
  ]);
  expect(rBad.exitCode).toBe(2);
  expect(existsSync(outBad)).toBe(false);
});

test("release --git dates the root commit in UTC (+0000) regardless of caller TZ", () => {
  const src = makeTempDir("v35-rel-tz-");
  writeTree(src, { "README.md": "# Kit\n" });
  const manifest = join(makeTempDir("v35-rel-man-"), "files.txt");
  writeFileSync(manifest, "README.md\n");
  const words = makeWordsFile();

  for (const [label, tz] of [["west", "UTC+8"], ["east", "UTC-9"]] as const) {
    const out = join(makeTempDir("v35-rel-out-"), `utc-${label}`);
    const res = Bun.spawnSync([RELEASE, "--source", src, "--manifest", manifest, "--out", out, "--words", words, "--git"], {
      env: { ...process.env, TZ: tz },
    });
    expect(res.exitCode).toBe(0);
    const rawDates = Bun.spawnSync(["git", "-C", out, "log", "-1", "--format=%ad|%cd", "--date=raw"]).stdout.toString().trim();
    expect(rawDates).toMatch(/^\d+ \+0000\|\d+ \+0000$/);
  }
});

test("every tracked file in this repository is classified in tools/release-files.txt or tools/release-exclude.txt (with a reason) and never on both", () => {
  expect(existsSync(MANIFEST)).toBe(true);
  const manifestEntries = readFileSync(MANIFEST, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  expect(manifestEntries.length).toBeGreaterThan(0);
  expect(manifestEntries).not.toContain("STATE.md");
  expect(manifestEntries.some((e) => e.split("/").includes(".git") || e.startsWith("/") || e.includes(".."))).toBe(false);
  expect(new Set(manifestEntries).size).toBe(manifestEntries.length);

  const excludeEntries = new Map<string, string>();
  if (existsSync(EXCLUDE)) {
    const rawLines = readFileSync(EXCLUDE, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    for (const line of rawLines) {
      const m = /^(\S(?:.*?\S)?)(?:\t| {2,})(\S.*)$/.exec(line);
      expect(m).not.toBeNull();
      const [, path, reason] = m!;
      expect(path.split("/").includes(".git") || path.startsWith("/") || path.includes("..")).toBe(false);
      expect(reason.trim().length).toBeGreaterThan(0);
      expect(excludeEntries.has(path)).toBe(false);
      excludeEntries.set(path, reason.trim());
    }
  }

  const manifestSet = new Set(manifestEntries);
  const overlap = manifestEntries.filter((p) => excludeEntries.has(p));
  expect(overlap).toEqual([]);

  for (const p of manifestEntries) {
    const full = join(REPO_ROOT, p);
    expect(existsSync(full)).toBe(true);
    expect(lstatSync(full).isFile()).toBe(true);
  }

  if (existsSync(join(REPO_ROOT, ".git"))) {
    const ls = Bun.spawnSync(["git", "-C", REPO_ROOT, "ls-files", "-z"]);
    expect(ls.exitCode).toBe(0);
    const tracked = ls.stdout.toString().split("\0").filter(Boolean).sort();
    const trackedSet = new Set(tracked);

    const unclassified = tracked.filter((p) => !manifestSet.has(p) && !excludeEntries.has(p));
    expect(unclassified).toEqual([]);

    const untrackedInManifest = manifestEntries.filter((p) => !trackedSet.has(p));
    expect(untrackedInManifest).toEqual([]);

    const missingExcluded = [...excludeEntries.keys()].filter((p) => !trackedSet.has(p));
    expect(missingExcluded).toEqual([]);
  }
});
