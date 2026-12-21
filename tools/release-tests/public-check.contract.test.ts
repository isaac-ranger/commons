// The "nothing of ours" check. Written red first.
// tools/public-check TREE WORDLIST: exit 0 on a clean tree; exit 1 and one line per hit (file and what matched) otherwise.
// The household's word list is private: the check refuses (exit 2) a list kept inside the tree it is checking.
// A list line starting with "=" is matched case-exact (for names that are also ordinary words: "=Max" is not Math.max).
// A list line "sha256:<64 hex>  <why>" lets exactly the file with those bytes through, contents only, for code nobody here
// wrote (a minifier's variable that happens to be a name). Its path is still checked, other bytes at the same path are
// checked as usual, a line with no why or a bad hash makes the check refuse to run (exit 2), and every file let through
// is named on stderr each run, so an allow can never hide.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
const made: string[] = [];
const scratch = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });   // a test removes what it makes

const CHECK = join(import.meta.dir, "..", "..", "tools", "public-check");
const run = (tree: string, list: string) => Bun.spawnSync([CHECK, tree, list]);
function tree(files: Record<string, string>) {
  const d = scratch("v35-pc-");
  for (const [p, body] of Object.entries(files)) { mkdirSync(join(d, p, ".."), { recursive: true }); writeFileSync(join(d, p), body); }
  return d;
}
const words = () => { const d = scratch("v35-words-"); writeFileSync(join(d, "words.txt"), "Wren\nthe blue kettle\n"); return join(d, "words.txt"); };
const clean = { "src/house.ts": "// the trailhead, where the trail starts\nexport const x = 1;\n", "base/places.json": '{"places":[]}' };

test("a clean tree passes", () => {
  const r = run(tree(clean), words());
  expect(r.exitCode).toBe(0);
});

test("it catches a household word in a comment, in a path, and in an asset's metadata (seeded, so it must prove it can fail)", () => {
  const t = tree({ ...clean,
    "src/rooms.ts": "// Wren hung this here\nexport const y = 2;\n",
    "assets/wren-poster.txt": "plain words",
    "assets/kettle.gltf": JSON.stringify({ asset: { version: "2.0", extras: { note: "the blue kettle on the stove" } } }) });
  const r = run(t, words());
  expect(r.exitCode).toBe(1);
  const out = r.stdout.toString();
  expect(out).toContain("src/rooms.ts");
  expect(out).toContain("assets/wren-poster.txt");
  expect(out).toContain("assets/kettle.gltf");
  expect(out).not.toContain("src/house.ts");
});

test("matching ignores case, and a word inside a longer word is not a hit", () => {
  const r = run(tree({ ...clean, "a.md": "WREN was here", "b.md": "wrenches on the bench" }), words());
  expect(r.exitCode).toBe(1);
  const out = r.stdout.toString();
  expect(out).toContain("a.md");
  expect(out).not.toContain("b.md");
});

test("the private list may not live in the tree it checks", () => {
  const t = tree({ ...clean, "words.txt": "Wren\n" });
  const r = run(t, join(t, "words.txt"));
  expect(r.exitCode).toBe(2);
});

test("a case-exact mark: \"=Max\" catches the name, not Math.max or a max", () => {
  const d = scratch("v35-words-"); writeFileSync(join(d, "w.txt"), "=Max\n=Mason\n");
  const t = tree({ ...clean, "name.md": "Max wrote this", "math.ts": "const r = Math.max(2, 3); // the mason pattern; a max chart\n", "lead.md": "Mason leads" });
  const r = run(t, join(d, "w.txt"));
  expect(r.exitCode).toBe(1);
  const out = r.stdout.toString();
  expect(out).toContain("name.md");
  expect(out).toContain("lead.md");
  expect(out).not.toContain("math.ts");
});

const sha = (body: string) => createHash("sha256").update(body).digest("hex");
const listOf = (lines: string) => { const d = scratch("v35-words-"); writeFileSync(join(d, "words.txt"), lines); return join(d, "words.txt"); };
const vendored = "var Wren=function(){return 3.14};\n";                         // a minified file whose variable happens to be a name

test("an allow by hash lets exactly those bytes through, and says so every run", () => {
  const t = tree({ ...clean, "vendor/lib.min.js": vendored, "src/note.md": "Wren hung this" });
  const r = run(t, listOf(`Wren\nsha256:${sha(vendored)}  a minifier's variable in vendored code\n`));
  expect(r.exitCode).toBe(1);                                                       // the other file is still caught
  const out = r.stdout.toString();
  expect(out).toContain("src/note.md");
  expect(out).not.toContain("vendor/lib.min.js");
  expect(r.stderr.toString()).toContain("vendor/lib.min.js");                       // named on stderr: an allow never hides
  const alone = run(tree({ ...clean, "vendor/lib.min.js": vendored, "vendor/copy/lib.min.js": vendored }), listOf(`Wren\nsha256:${sha(vendored)}  vendored\n`));
  expect(alone.exitCode).toBe(0);                                                   // a clean run, as a release scan would be
  expect(alone.stderr.toString()).toContain("vendor/lib.min.js");                   // and it still names every file it let through
  expect(alone.stderr.toString()).toContain("vendor/copy/lib.min.js");
  expect(run(tree({ ...clean, "vendor/lib.min.js": vendored }), listOf("Wren\n")).exitCode).toBe(1);   // without the allow it is a hit
});

test("the allow is the bytes, not the path: other bytes there are checked, and the path itself still is", () => {
  const list = listOf(`Wren\nsha256:${sha(vendored)}  vendored\n`);
  const changed = run(tree({ ...clean, "vendor/lib.min.js": vendored + "// Wren was here\n" }), list);
  expect(changed.exitCode).toBe(1);
  expect(changed.stdout.toString()).toContain("vendor/lib.min.js");
  const named = run(tree({ ...clean, "vendor/wren.min.js": vendored }), list);
  expect(named.exitCode).toBe(1);
  expect(named.stdout.toString()).toContain("vendor/wren.min.js");
});

test("an allow with no reason, or a hash that isn't one, makes the check refuse to run", () => {
  const t = tree({ ...clean, "vendor/lib.min.js": vendored });
  expect(run(t, listOf(`Wren\nsha256:${sha(vendored)}\n`)).exitCode).toBe(2);
  expect(run(t, listOf("Wren\nsha256:abc123  too short\n")).exitCode).toBe(2);
  expect(run(t, listOf(`sha256:${sha(vendored)}  only allows, no words\n`)).exitCode).toBe(2);   // still an empty list
  expect(run(t, listOf(`Wren\nsha256:${sha(vendored)}  vendored\n`)).exitCode).toBe(0);          // so the refusals are about the lines
});
