/**
 * The library's books, as plain files anyone can open: one book, one file.
 *
 * A few come with the house (base/library/). A household's own stand beside its house file, in a folder called `library`, so a person
 * can drop a text file in by hand and it is on the shelf at the next look, and every book can be read with the house down. A file
 * begins, if it likes, with a few lines between two `---` rules, each `name: value` on one line:
 *
 *   title, by, year, source, rights, note        what it is, whose, from when, where the text came from, and why it's here
 *   shelved_by, shelved_at                       written by the house when someone shelves it from inside the room
 *
 * A file with none of that is a book too: its title is its first heading (`# Title`), or its file's name. The text after the rules is
 * the book, kept line for line. Nothing here is ever deleted: a book taken off the shelf goes to `library/taken/`.
 */
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { holdFolder, letGo, openIn, stillHeld } from "./held-folder.ts";

export const TITLE_MAX = 160, BY_MAX = 120, NOTE_MAX = 300, TEXT_MAX = 120_000;
/** A file dropped in by hand may be a whole novel; past this it is no book for this shelf, and says so rather than being read in part. */
export const FILE_MAX = 4_000_000;
/** How many books a household's shelves hold. */
export const SHELF_MAX = 1000;
/** A page: about this many characters, broken between paragraphs or stanzas. */
export const PAGE_CHARS = 6000;

export type Book = {
  /** The button carries the full name, ending included. A letter in .txt and a book in .md can have the same stem. */
  key: string;
  own: boolean;
  title: string;
  by?: string; year?: string; source?: string; rights?: string; note?: string;
  shelved_by?: string; shelved_at?: string;
  /** When it came to the household's shelf: when it was shelved, or, for a file dropped in by hand, the file's own time. 0 for the house's. */
  came: number;
  text: string;
};
const FIELDS = ["title", "by", "year", "source", "rights", "note", "shelved_by", "shelved_at"] as const;
/** One line, without the characters nobody can see or that turn a line around (the two that join letters stay: some scripts need them). */
export const oneLine = (s: string) => s.replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/ {2,}/g, " ").trim();
// String offsets count UTF-16 units. If a cut would leave half a character behind, move the whole character to the right.
const boundary = (s: string, at: number) => at > 0 && at < s.length && s.codePointAt(at - 1)! > 0xffff ? at - 1 : at;

/** One file as a book, or null when it holds nothing to read. */
export function readBook(name: string, raw: string, own: boolean, dropped = 0): Book | null {
  const all = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (all.includes("\u0000")) return null; // not a text file
  const head: Partial<Record<(typeof FIELDS)[number], string>> = {};
  let text = all;
  const rules = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(all);
  if (rules) {
    const lines = rules[1]!.split("\n").filter((l) => l.trim());
    const said = lines.map((l) => /^([a-z_]+):[ \t]*(.*)$/.exec(l));
    // Only a block whose every line is `name: value` is ours; a text that opens with a rule of its own is left whole.
    if (said.length && said.every(Boolean)) {
      for (const m of said) if ((FIELDS as readonly string[]).includes(m![1]!) && m![2]!.trim()) head[m![1] as (typeof FIELDS)[number]] = oneLine(m![2]!);
      text = all.slice(rules[0].length);
    }
  }
  text = text.replace(/^\n+/, "").trimEnd();
  const file = basename(name), stem = file.replace(/\.(md|markdown|txt)$/i, "");
  if (!head.title) {
    const h = /^# +(.+)\n*/.exec(text);
    if (h) { head.title = oneLine(h[1]!); text = text.slice(h[0].length); }
  }
  if (!text.trim()) return null;
  const named = oneLine(stem.replace(/[-_]+/g, " "));
  const full = head.title || named.charAt(0).toUpperCase() + named.slice(1) || "Untitled";
  const title = full.slice(0, boundary(full, TITLE_MAX));
  const time = Date.parse(head.shelved_at ?? "");
  if (!Number.isFinite(time)) delete head.shelved_at;
  return { key: `${own ? "own" : "base"}:${file}`, own, ...head, title, came: own ? (Number.isFinite(time) ? time : Math.round(dropped)) : 0, text };
}

/** The file a book is written as. */
export function writeBook(b: Omit<Book, "key" | "own" | "came">): string {
  const lines = FIELDS.filter((f) => b[f]).map((f) => `${f}: ${oneLine(b[f]!)}`);
  return `---\n${lines.join("\n")}\n---\n\n${b.text.replace(/\r\n?/g, "\n").trimEnd()}\n`;
}

/** A book's pages: whole paragraphs or stanzas, up to PAGE_CHARS each. One longer than a page breaks at a line, then at a space. */
export function pagesOf(text: string, max = PAGE_CHARS): string[] {
  if (!Number.isSafeInteger(max) || max < 1) throw new RangeError("a page needs room for text");
  const parts: string[] = [];
  for (const para of text.split(/\n{2,}/)) {
    let rest = para;
    while (rest.length > max) {
      const line = rest.lastIndexOf("\n", max), space = rest.lastIndexOf(" ", max);
      const at = line > max / 2 ? line : space > max / 2 ? space : boundary(rest, max) || 2;
      parts.push(rest.slice(0, at).trimEnd());
      rest = rest.slice(at).replace(/^[ \n]/, "");
    }
    if (rest.trim()) parts.push(rest);
  }
  const pages: string[] = [];
  let page = "";
  for (const p of parts) {
    if (page && page.length + 2 + p.length > max) { pages.push(page); page = p; } else page = page ? `${page}\n\n${p}` : p;
  }
  if (page) pages.push(page);
  return pages.length ? pages : [""];
}

const STOP = new Set("a an and are as at be by can do does for from has have how i if in is it its me my of on or so that the their them there this to was we what when where which who why will with you your our any all about".split(" "));
/** Words as the shelves hear them: lower case, no accents, "leaves" and "leave" one word, small words left out. */
const heard = (s: string) => (s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [])
  .map((w) => w.replace(/^'+|'+$/g, "").replace(/'s$/, "")).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

/** A book's words, counted once and kept with it: a full slip box asks every book forty times, on the world's one thread. */
const counted = new WeakMap<Book, { title: string[]; about: string[]; counts: Map<string, number> }>();
function wordsOf(book: Book) {
  let had = counted.get(book);
  if (!had) {
    const counts = new Map<string, number>();
    for (const w of heard(book.text)) counts.set(w, (counts.get(w) ?? 0) + 1);
    counted.set(book, had = { title: heard(`${book.title} ${book.by ?? ""}`), about: heard(`${book.note ?? ""} ${book.year ?? ""}`), counts });
  }
  return had;
}
export type Hit = { book: Book; page: number; line: string; strong: boolean };
/** The books that speak to a question, best first: where in each, and the line. `strong` when a book has every word asked for (or more
 *  than half of a long question), so a near miss is offered as one and a slip can stay in the box. */
export function search(books: readonly Book[], asked: string, n = 5): Hit[] {
  const q = [...new Set(heard(asked))];
  if (!q.length) return [];
  const scored = books.map((book) => {
    const { title, about, counts } = wordsOf(book);
    let s = 0, has = 0;
    for (const w of q) {
      const t = title.filter((x) => x === w).length, a = about.filter((x) => x === w).length, c = counts.get(w) ?? 0;
      s += 5 * t + 3 * a + Math.min(c, 5);
      if (t || a || c) has++;
    }
    return { book, score: s * has, strong: q.length <= 4 ? has === q.length : has * 2 > q.length };
  }).filter((x) => x.score > 0).sort((a, b) => Number(b.strong) - Number(a.strong) || b.score - a.score);
  const strong = scored.filter((x) => x.strong); // a near miss is offered only when nothing better is
  return (strong.length ? strong : scored).slice(0, n).map(({ book, strong }) => {
    let best = { page: 1, line: "", n: 0 };
    pagesOf(book.text).forEach((p, i) => {
      for (const l of p.split("\n")) {
        const w = new Set(heard(l)), k = q.filter((x) => w.has(x)).length;
        if (k > best.n) best = { page: i + 1, line: l.trim(), n: k };
      }
    });
    return { book, page: best.page, line: around(best.line, q), strong };
  });
}
/** A long line cut to the stretch that has the most of what was asked for, at word edges. */
function around(line: string, q: string[], max = 220): string {
  if (line.length <= max) return line;
  const found = [...line.matchAll(/\S+/g)].flatMap((m) => heard(m[0]).filter((w) => q.includes(w)).map((w) => ({ w, at: m.index, end: m.index + m[0].length })));
  let first = found[0]?.at ?? 0, last = found[0]?.end ?? 0, most = 0;
  for (const f of found) {
    const near = found.filter((g) => g.at >= f.at && g.end <= f.at + max - 20), n = new Set(near.map((g) => g.w)).size;
    if (n > most) { most = n; first = f.at; last = near.at(-1)!.end; }
  }
  let from = Math.max(0, Math.min(Math.round((first + last - max) / 2), line.length - max));
  if (from > 0) {
    const space = line.indexOf(" ", from);
    from = space >= 0 && space < first ? space + 1 : boundary(line, from);
  }
  let to = Math.min(line.length, from + max);
  if (to < line.length) {
    const space = line.lastIndexOf(" ", to);
    to = space > from && space >= last ? space : boundary(line, to);
  }
  return `${from > 0 ? "… " : ""}${line.slice(from, to)}${to < line.length ? " …" : ""}`;
}

const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const noThe = (s: string) => s.replace(/^(the|a|an) /, "");
/** The book someone names: by its number in the list, its key, its title, "title by whom", or part of a title only one book has. */
export function findBook(books: readonly Book[], asked: unknown): { ok: true; book: Book } | { ok: false; many: Book[] } {
  if (typeof asked === "number") {
    const b = books[asked - 1];
    if (b) return { ok: true, book: b };
    // The shell reads a title like 1984 as a number. Never use a partial title for a missing shelf number.
    const many = books.filter((book) => book.title === String(asked));
    return many.length === 1 ? { ok: true, book: many[0]! } : { ok: false, many };
  }
  if (typeof asked !== "string" || !asked.trim()) return { ok: false, many: [] };
  const byKey = books.find((b) => b.key === asked.trim());
  if (byKey) return { ok: true, book: byKey };
  const exact = oneLine(asked).normalize().toLowerCase();
  const matches = books.filter((b) => b.title.normalize().toLowerCase() === exact);
  if (matches.length) return matches.length === 1 ? { ok: true, book: matches[0]! } : { ok: false, many: matches };
  if (/^\d{1,6}$/.test(exact)) return findBook(books, Number(exact)); // a number sent as words is still the number in the list
  const q = noThe(plain(asked));
  if (!q) return { ok: false, many: [] };
  const ways: ((b: Book) => boolean)[] = [
    (b) => noThe(plain(b.title)) === q,
    (b) => !!b.by && [`${noThe(plain(b.title))} by ${plain(b.by)}`, `${noThe(plain(b.title))} ${plain(b.by)}`].includes(q),
    (b) => ` ${plain(b.title)} `.includes(` ${q} `),
    (b) => ` ${plain(b.title)}`.includes(` ${q}`),
  ];
  for (const w of ways) { const m = books.filter(w); if (m.length === 1) return { ok: true, book: m[0]! }; if (m.length) return { ok: false, many: m }; }
  return { ok: false, many: [] };
}

/** A file name from a title: plain letters and digits, never a name Windows keeps for itself, never empty. */
export function fileNameFor(title: string): string {
  const s = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return !s ? "book" : /^(readme|con|prn|aux|nul|com\d|lpt\d)$/.test(s) ? `book-${s}` : s;
}

export type Shelves = {
  list(): Book[];
  /** Put a book on the household's shelf. Refused in words when it can't stand there. */
  shelve(b: { title: string; by?: string; note?: string; text: string; shelved_by: string; at: number }): { ok: true; book: Book } | { ok: false; why: string };
  /** Take a household's own book off the shelf. Its file is kept, in `taken/`. */
  take(key: string, at: number): { ok: true } | { ok: false; why: string };
};

/** Only a plain, readable book on the shelf gets a button. Keep just the last listing in memory. */
function shelfReader(own: boolean) {
  type Entry = { stamp: string; book: Book };
  let seen = new Map<string, Entry>();
  return (dir: string | null): Book[] => {
    const previous = seen;
    seen = new Map();
    const held = dir && holdFolder(dir, { exact: false });
    if (!held) return [];
    const books: Book[] = [];
    try {
      const names = readdirSync(held.via).filter((n) => /\.(md|markdown|txt)$/i.test(n) && !/^(\.|readme\.)/i.test(n)).sort();
      for (const n of names) {
        if (books.length >= SHELF_MAX) break;
        try {
          const st = lstatSync(join(held.via, n));
          if (!st.isFile() || st.size > FILE_MAX) continue;
          const stamp = [st.dev, st.ino, st.ctimeMs, st.mtimeMs, st.size].join(":");
          let entry = previous.get(n);
          if (entry?.stamp !== stamp) {
            const src = openIn(held, n);
            if (!src) continue;
            try {
              if (!src.st.isFile() || src.st.size > FILE_MAX) continue;
              const book = readBook(n, readFileSync(src.fd, "utf8"), own, src.st.mtimeMs);
              if (!book) continue;
              entry = { stamp, book };
            } finally { closeSync(src.fd); }
          }
          seen.set(n, entry);
          books.push(entry.book);
        } catch { /* gone between the list and the read: not on the shelf */ }
      }
      return stillHeld(held) ? books : [];
    } catch { return []; } finally { letGo(held); }
  };
}

/** Reserve the destination before moving a whole book into place. An empty file is invisible to readers.
 * A dropped file or a previous copy taken down in the same millisecond must never be overwritten. */
function moveNew(from: string, to: string): boolean {
  try { writeFileSync(to, "", { flag: "wx", mode: 0o600 }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
  try { renameSync(from, to); return true; }
  catch (e) { unlinkSync(to); throw e; }
}

/** `base`: the folder that comes with the house. `own`: the household's, made when its first book is shelved; null when this house has
 *  no household file to stand beside, and then nothing can be shelved. */
export function openShelves(o: { base: string | null; own: () => string | null }): Shelves {
  const base = shelfReader(false), own = shelfReader(true);
  // The house's own few first, then the household's in the order they came.
  const list = () => [...base(o.base), ...own(o.own()).sort((a, b) => a.came - b.came || (a.key < b.key ? -1 : 1))];
  return {
    list,
    shelve(b) {
      const dir = o.own();
      if (!dir) return { ok: false, why: "these shelves have no household yet, so there's nowhere to keep a new book" };
      const mine = own(dir);
      if (mine.length >= SHELF_MAX) return { ok: false, why: `the shelves are full: ${SHELF_MAX} books stand here, and one has to be taken down first` };
      const text = b.text.replace(/\r\n?/g, "\n").replace(/^\n+/, "").trimEnd();
      if (!text || text.includes("\u0000")) return { ok: false, why: "a book needs some plain text" };
      if (mine.some((m) => m.title === oneLine(b.title) && m.text === text)) return { ok: false, why: `“${oneLine(b.title)}” is already here, word for word` };
      const file = writeBook({ title: b.title, by: b.by, note: b.note, shelved_by: b.shelved_by, shelved_at: new Date(b.at).toISOString(), text });
      if (Buffer.byteLength(file) > FILE_MAX) return { ok: false, why: "this book is too long for the shelf" };
      const stem = fileNameFor(b.title);
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (!lstatSync(dir).isDirectory()) return { ok: false, why: "the library needs a folder of its own" };
        const tmp = join(dir, `.${randomUUID()}.new`);
        try {
          writeFileSync(tmp, file, { mode: 0o600, flag: "wx" });
          for (let i = 1; ; i++) {
            const name = `${stem}${i === 1 ? "" : `-${i}`}.md`;
            if (moveNew(tmp, join(dir, name))) return { ok: true, book: readBook(name, file, true)! };
          }
        } finally { try { unlinkSync(tmp); } catch { /* already moved */ } }
      } catch (e) { return { ok: false, why: `the book couldn't be written down (${(e as NodeJS.ErrnoException).code ?? "the disk refused"}), so it isn't on the shelf` }; }
    },
    take(key, at) {
      const dir = o.own(), gone = { ok: false as const, why: "it isn't on the shelf any more: look again" };
      if (!dir || !key.startsWith("own:")) return gone;
      const book = own(dir).find((b) => b.key === key);
      if (!book) return gone;
      const name = book.key.slice(4), away = join(dir, "taken");
      // A name too long to carry a date in front of it is kept under its title instead.
      const kept = Buffer.byteLength(name) > 200 ? `${fileNameFor(book.title)}${/\.[a-z]+$/i.exec(name)?.[0] ?? ".md"}` : name;
      try {
        mkdirSync(away, { recursive: true, mode: 0o700 });
        if (!lstatSync(away).isDirectory()) return { ok: false, why: "there's nowhere to keep it once it's down: `taken` in the library's folder has to be a folder" };
        const stamp = new Date(at).toISOString().replace(/[:.]/g, "-");
        for (let i = 1; ; i++) if (moveNew(join(dir, name), join(away, `${stamp}${i === 1 ? "" : `-${i}`}-${kept}`))) return { ok: true };
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return code === "ENOENT" ? gone : { ok: false, why: `the house couldn't move its file (${code ?? "the disk refused"}), so it's still on the shelf` };
      }
    },
  };
}
