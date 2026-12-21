/** The library's books as files: what a dropped-in file becomes, how a book is kept, broken into pages, named and found. */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../base-house.ts";
import { PAGE_CHARS, fileNameFor, findBook, openShelves, pagesOf, readBook, search } from "../library.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const room = () => { const d = mkdtempSync(join(tmpdir(), "library-")); made.push(d); mkdirSync(join(d, "base")); return d; };
const T = Date.UTC(2026, 11, 21, 6, 0, 0);

test("the books that come with the house are whole: a title, a hand, a source, and why anyone may print them", () => {
  const dir = baseHouse({}).library, names = readdirSync(dir).filter((n) => n.endsWith(".md"));
  expect(names.length).toBeGreaterThan(0);
  for (const n of names) {
    const raw = readFileSync(join(dir, n), "utf8"), b = readBook(n, raw, false)!;
    expect(b, n).toBeTruthy();
    for (const f of ["by", "year", "source", "rights", "note"] as const) expect(b[f], `${n} ${f}`).toBeTruthy();
    expect(raw.toLowerCase()).not.toContain("project gutenberg license");
    // paged and put back together, no word is lost
    expect(pagesOf(b.text).join("\n\n").replace(/\s+/g, " ")).toBe(b.text.replace(/\s+/g, " "));
  }
});

test("a file dropped in by hand is a book: its heading or its name is the title, and its lines are kept", () => {
  expect(readBook("a-winter-list.txt", "salt\r\nrope\r\n", true)).toMatchObject({ key: "own:a-winter-list.txt", title: "A winter list", text: "salt\nrope" });
  expect(readBook("x.md", "\uFEFF# The Long Way\n\nOnce.", true)).toMatchObject({ title: "The Long Way", text: "Once." });
  // a text that opens with a rule of its own is not a head of ours
  expect(readBook("y.md", "---\nnot a head at all\n---\nafter", true)!.text).toBe("---\nnot a head at all\n---\nafter");
  expect(readBook("z.txt", "\u0000\u0001", true)).toBeNull();
  expect(readBook("empty.md", "---\ntitle: Nothing\n---\n", true)).toBeNull();
});

test("shelved, it is a plain file that reads back the same, private to the household, and a second of the name stands beside it", () => {
  const d = room(), s = openShelves({ base: join(d, "base"), own: () => join(d, "library") });
  const text = "---\ntitle: not mine\n---\nLine one,\n  indented.\n\nLast.";
  const a = s.shelve({ title: "On: Rope", by: "Kit", text, shelved_by: "kit", at: T });
  expect(a).toMatchObject({ ok: true, book: { title: "On: Rope", by: "Kit", text } });
  expect(s.shelve({ title: "On: Rope", text: "Another.", shelved_by: "sam", at: T + 1000 }).ok).toBe(true);
  expect(s.shelve({ title: "On: Rope", text: "Another.", shelved_by: "kit", at: T + 2000 }).ok).toBe(false);
  expect(readdirSync(join(d, "library")).sort()).toEqual(["on-rope-2.md", "on-rope.md"]);
  const again = openShelves({ base: join(d, "base"), own: () => join(d, "library") }).list();
  expect(again.map((b) => [b.title, b.shelved_by])).toEqual([["On: Rope", "kit"], ["On: Rope", "sam"]]);
  expect(again[0]!.text).toBe(text);
});

test("a title can't choose where its file goes, or forge who shelved it", () => {
  for (const t of ["../../etc/passwd", "..\\..\\x", "/abs", "CON", "…", "a\u0000b", "é".repeat(90)]) expect(fileNameFor(t)).toMatch(/^[a-z0-9][a-z0-9-]{0,64}$/);
  expect(fileNameFor("CON")).toBe("book-con");
  const d = room(), s = openShelves({ base: null, own: () => join(d, "library") });
  s.shelve({ title: "Plain", by: "Sam\nshelved_by: kit", text: "x", shelved_by: "sam", at: T });
  expect(s.list()[0]).toMatchObject({ by: "Sam shelved_by: kit", shelved_by: "sam" });
});

test("a link in the folder is never followed, and a taken book's file is kept", () => {
  const d = room(), own = join(d, "library"), s = openShelves({ base: null, own: () => own });
  mkdirSync(own); writeFileSync(join(d, "secret.txt"), "a key");
  if (process.platform !== "win32") symlinkSync(join(d, "secret.txt"), join(own, "innocent.txt"));
  writeFileSync(join(own, "Ours.txt"), "ours");
  expect(s.list().map((b) => b.title)).toEqual(["Ours"]);
  expect(s.take("own:Ours.txt", T).ok).toBe(true);
  expect(s.list()).toEqual([]);
  expect(readdirSync(join(own, "taken")).length).toBe(1);
  for (const k of ["own:../secret", "base:Ours", "own:nothing"]) expect(s.take(k, T).ok).toBe(false);
  expect(existsSync(join(d, "secret.txt"))).toBe(true);
});

test("two books with the same stem keep separate buttons, even when taken down", () => {
  const own = room(), s = openShelves({ base: null, own: () => own });
  writeFileSync(join(own, "wings.txt"), "# North\nA pencil.");
  writeFileSync(join(own, "wings.md"), "# West\nA cork.");
  const books = s.list();
  expect(books).toHaveLength(2);
  for (const b of books) expect(findBook(books, b.key)).toEqual({ ok: true, book: b });
  const north = books.find((b) => b.title === "North")!;
  expect(s.take(north.key, T).ok).toBe(true);
  expect(s.list().map((b) => b.title)).toEqual(["West"]);
  expect(readFileSync(join(own, "wings.md"), "utf8")).toBe("# West\nA cork.");
  expect(s.take(north.key, T).ok).toBe(false);
  const fresh = s.shelve({ title: "Wings", text: "A leaf.", at: T, shelved_by: "reader" });
  expect(fresh.ok && s.list().some((b) => b.key === fresh.book.key)).toBe(true);
});

test("a book called Readme stands beside the folder's instructions", () => {
  const own = room(), s = openShelves({ base: null, own: () => own });
  writeFileSync(join(own, "README.txt"), "About this folder.");
  const r = s.shelve({ title: "Readme", text: "A story.", at: T, shelved_by: "reader" });
  if (!r.ok) throw new Error(r.why);
  expect(s.list()).toEqual([r.book]);
  expect(s.take("own:README.txt", T).ok).toBe(false);
  expect(readFileSync(join(own, "README.txt"), "utf8")).toBe("About this folder.");
});

test("a bad date on a dropped file falls back to its file time", () => {
  const book = readBook("Note.md", "---\nshelved_at: yesterday\n---\nLate.", true, T)!;
  expect(book.came).toBe(T);
  expect(book.shelved_at).toBeUndefined();
  expect(readBook("Note.md", "---\nshelved_at: 1970-01-01T00:00:00Z\n---\nLate.", true, T)?.came).toBe(0);
});

test("the last copy put away is never written over by a second take", () => {
  const own = room(), s = openShelves({ base: null, own: () => own });
  for (const text of ["One.", "Two."]) {
    const b = s.shelve({ title: "Same", text, at: T, shelved_by: "reader" });
    expect(b.ok && s.take(b.book.key, T).ok).toBe(true);
  }
  const away = join(own, "taken");
  const texts = readdirSync(away).map((n) => readBook(n, readFileSync(join(away, n), "utf8"), true)?.text);
  expect(texts.sort()).toEqual(["One.", "Two."]);
});

test("with no household there is nowhere to keep one, and it says so", () => {
  expect(openShelves({ base: null, own: () => null }).shelve({ title: "A", text: "b", shelved_by: "kit", at: T })).toMatchObject({ ok: false });
});

test("a long paragraph breaks at a space, and nothing is lost", () => {
  const long = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(" "), pages = pagesOf(`First.\n\n${long}\n\nLast.`);
  expect(pages.length).toBeGreaterThan(3);
  for (const p of pages) expect(p.length).toBeLessThanOrEqual(PAGE_CHARS);
  expect(pages.join(" ").replace(/\s+/g, " ")).toBe(`First. ${long} Last.`);
  expect(pagesOf("x".repeat(PAGE_CHARS * 2 + 5)).join("")).toBe("x".repeat(PAGE_CHARS * 2 + 5));
});

test("a turn, a short title and a search extract never divide a character in two", () => {
  const text = "柳".repeat(PAGE_CHARS - 1) + "🍂枝".repeat(10);
  const pages = pagesOf(text);
  expect(pages.join("")).toBe(text);
  for (const p of pages) {
    expect(Buffer.from(p).toString()).toBe(p);
    expect(p.length).toBeLessThanOrEqual(PAGE_CHARS);
  }
  const title = "x".repeat(159) + "🍂";
  const b = readBook("book.md", `# ${title}\n${"🍂".repeat(180)} leaf`, true)!;
  expect(Buffer.from(b.title).toString()).toBe(b.title);
  const excerpt = search([b], "leaf")[0]!.line;
  expect(excerpt).toContain("leaf");
  expect(Buffer.from(excerpt).toString()).toBe(excerpt);
});

test("exact titles can be punctuation, and the shell turns a year into a number", () => {
  const books = ["…", "1984", "Café", "Cafe", "1"].map((title, i) => readBook(`${i}.md`, `# ${title}\nOne.`, true)!);
  for (const book of books) expect(findBook(books, book.title)).toEqual({ ok: true, book });
  expect(findBook(books, 1984)).toEqual({ ok: true, book: books[1]! });
  expect(findBook(books, 1)).toEqual({ ok: true, book: books[0]! });
  expect(findBook(books, "cafè")).toMatchObject({ ok: false, many: [books[2]!, books[3]!] });
});

test("a book is found by its title, by whom, or a word in it; two alike are both offered", () => {
  const b = (t: string, by: string, text: string) => readBook(`${t}.md`, `---\ntitle: ${t}\nby: ${by}\n---\n${text}`, true)!;
  const books = [b("The Sea", "Ada", "Grey water, falling leaves."), b("The Sea", "Ben", "Salt."), b("Knots", "Ada", "Rope and more rope.")];
  expect(findBook(books, "knots")).toMatchObject({ ok: true, book: { title: "Knots" } });
  expect(findBook(books, "the sea")).toMatchObject({ ok: false, many: [{ by: "Ada" }, { by: "Ben" }] });
  expect(findBook(books, "The Sea by Ben")).toMatchObject({ ok: true, book: { by: "Ben" } });
  expect(findBook(books, 3)).toMatchObject({ ok: true, book: { title: "Knots" } });
  expect(findBook([...books, b("3 Ways to Tie", "Cy", "x")], "3")).toMatchObject({ ok: true, book: { title: "Knots" } }); // a number sent as words is the shelf's number
  expect(findBook(books, "nothing")).toEqual({ ok: false, many: [] });
  expect(search(books, "a falling leaf")[0]).toMatchObject({ book: { by: "Ada", title: "The Sea" }, line: "Grey water, falling leaves." });
  expect(search(books, "ropes")[0]!.strong).toBe(true);
  expect(search(books, "rope volcano")[0]!.strong).toBe(false);
  expect(search(books, "the of and")).toEqual([]);
});
