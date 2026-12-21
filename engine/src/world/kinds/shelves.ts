/**
 * The library's shelves, and the slip box by its north door. The books themselves are plain files (interaction/library.ts): a few that
 * come with the house, and the household's own beside its house file. This is how a person and an agent reach them, by the same acts:
 *
 *   ask      words             which books speak to that, where in each, and the line
 *   open     book, page        read one, a page at a time
 *   shelve   title, by, words  put a book on the shelf, written or copied out by whoever is standing there
 *   take     book              take one down: whoever shelved it, the room's keeper, or a human of the household. Its file is kept.
 *
 * All four at the shelves. A book can also be opened where you'd sit with it: the table, the window seat, the stand, the season's shelf.
 * Reading is private: nothing records who opened a book, or what was asked. Shelving one is told to whoever is in the room, and the
 * book says who shelved it, on its last page.
 *
 *   slip-box  leave words      a question the shelves can't answer yet; anyone may read them
 *             take slip        by whoever asked it, the keeper or a human
 *
 * A question in the box is asked of the shelves again each time someone reads it, so a book that comes later finds the slip waiting.
 */
import { dirname, join } from "node:path";
import { baseHouse } from "../../../../interaction/base-house.ts";
import { eventStamp } from "../../../../interaction/house-clock.ts";
import { BY_MAX, NOTE_MAX, TEXT_MAX, TITLE_MAX, findBook, oneLine, openShelves, pagesOf, search, type Book, type Shelves } from "../../../../interaction/library.ts";
import type { Ctx, Kind, Verb, View } from "../core.ts";

const ROOM = "library", AT = "shelves", TABLE = "table", SLIPS_AT = "slips";
export const SHELVES_ID = "library-north-shelves", SLIP_BOX_ID = "library-slip-box";
/** Where a book can be opened: at the shelves, and where someone would sit or stand with one. */
const READING = new Set([AT, TABLE, "window", "stand", "season"]);
const ASK_MAX = 300, SLIP_MAX = 300, SLIPS = 40;
/** A look names this many books before it says how many more there are; the page is given them all. */
const LISTED = 30;

const fields = (raw: Record<string, unknown>): Record<string, unknown> => (raw.input && typeof raw.input === "object" && !Array.isArray(raw.input) ? { ...raw, ...(raw.input as Record<string, unknown>) } : raw);
/** One line someone typed: the words, null when there are none, false when they are too long or not words. A shell sends digits as a
 *  number (words=1984), and a book may be called that. */
const line = (v: unknown, max: number): string | null | false => {
  if (v === undefined || v === null) return null;
  const s = (typeof v === "number" ? String(v) : typeof v === "string" ? v : "\u0000");
  if (s.includes("\u0000")) return false;
  const l = oneLine(s);
  return !l ? null : l.length > max ? false : l;
};
const roomOf = (a: View): string | null => (a.carried_by ? null : a.room);
const named = (b: Book) => (b.by ? `${b.title}, ${b.by}` : b.title);
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = (n: number) => `${NUMBERS[n] ?? n} ${n === 1 ? "book" : "books"}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The book lying open on the table: the last to come to the household's shelf, or, until one has, the first that came with the house. */
const onTable = (books: Book[]) => books.filter((b) => b.own).at(-1) ?? books[0] ?? null;

export function shelvesKind(shelves: () => Shelves): Kind {
  let opened: Shelves | null = null;
  const all = () => (opened ??= shelves());
  const away = (a: View, where: Set<string>): string | null => (roomOf(a) !== ROOM ? "the books are in the library" : !a.place || !where.has(a.place) ? "You'd have to be at the library's shelves to do that." : null);
  const which = (asked: unknown): { ok: true; book: Book; n: number } | { ok: false; why: string } => {
    const books = all().list();
    if (asked === undefined || asked === null || asked === "") return { ok: false, why: `say which book, by its title: book="${books[0]?.title ?? "its title"}"` };
    const f = findBook(books, asked);
    if (f.ok) return { ok: true, book: f.book, n: books.indexOf(f.book) + 1 };
    if (f.many.length) return { ok: false, why: `more than one book is called that: ${f.many.slice(0, 6).map((b) => `${books.indexOf(b) + 1}, ${named(b)}`).join("; ")}. Say its number: book=${books.indexOf(f.many[0]!) + 1}` };
    return { ok: false, why: "no book here goes by that. Look closer at the shelves for the titles, or ask them for a word" };
  };
  /** What a page shows of a book beside its words: who shelved it by the name the house calls them, and when. */
  const about = (b: Book, ctx: Ctx) => ({
    key: b.key, title: b.title, ...(b.by ? { by: b.by } : {}), ...(b.year ? { year: b.year } : {}), ...(b.note ? { note: b.note } : {}), ...(b.source ? { source: b.source } : {}), ...(b.rights ? { rights: b.rights } : {}),
    own: b.own, ...(b.shelved_by ? { shelved_by: ctx.displayName?.(b.shelved_by) ?? b.shelved_by } : {}), ...(b.shelved_at ? { shelved: eventStamp(Date.parse(b.shelved_at), ctx.now) } : {}),
  });
  const mayTake = (b: Book, who: string, ctx: Ctx) => b.own && (b.shelved_by === who || ctx.keepersOf(ROOM).includes(who) || ctx.humans().includes(who));

  const ask: Verb = {
    seen: "none", why: "asking reads the shelves and records nothing, so asking twice is hearing twice",
    run(actor, raw, ctx) {
      const no = away(actor, new Set([AT])); if (no) return { ok: false, why: no };
      const q = line(fields(raw).words, ASK_MAX);
      if (!q) return { ok: false, why: q === false ? `ask in one line, up to ${ASK_MAX} characters` : `say what you're looking for: words="falling leaves"` };
      const hits = search(all().list(), q);
      if (!hits.length) return { ok: true, hits: [], words: "Nothing on the shelves speaks to that yet. The slip box by the north door keeps questions like it, for whoever shelves the next book." };
      const said = hits.map((h) => `${named(h.book)}${pagesOf(h.book.text).length > 1 ? `, page ${h.page}` : ""}${h.line ? `\n    ${h.line}` : ""}`);
      return { ok: true, hits: hits.map((h) => ({ ...about(h.book, ctx), page: h.page, line: h.line, strong: h.strong })), words: `${hits.some((h) => h.strong) ? "The shelves have:" : "Nothing quite like that. The nearest:"}\n  ${said.join("\n  ")}` };
    },
  };
  const open: Verb = {
    seen: "none", why: "reading moves nothing, and nothing records who read what",
    run(actor, raw, ctx) {
      const no = away(actor, READING); if (no) return { ok: false, why: no };
      const args = fields(raw);
      const w = args.book === undefined && actor.place === TABLE && onTable(all().list()) ? { ok: true as const, book: onTable(all().list())!, n: 0 } : which(args.book);
      if (!w.ok) return w;
      const pages = pagesOf(w.book.text), page = args.page === undefined || args.page === null || args.page === "" ? 1 : Number(args.page);
      if (!Number.isInteger(page) || page < 1 || page > pages.length) return { ok: false, why: `“${w.book.title}” has ${pages.length === 1 ? "one page" : `${pages.length} pages`}` };
      const b = about(w.book, ctx), last = page === pages.length;
      const head = page === 1 ? [b.title, [b.by, b.year].filter(Boolean).join(" · "), b.note].filter(Boolean).join("\n") : `${b.title}, page ${page}`;
      const foot = [
        pages.length > 1 ? `Page ${page} of ${pages.length}.${last ? "" : ` To turn it: open book="${b.title}" page=${page + 1}`}` : "",
        last ? (b.shelved_by ? `${b.shelved_by} shelved this${b.shelved ? `, ${b.shelved}` : ""}.` : b.own ? "" : "This one came with the house.") : "",
        last && b.source ? `From ${b.source}` : "",
      ].filter(Boolean).join("\n");
      return { ok: true, book: b, page, pages: pages.length, text: pages[page - 1], words: `${head}\n\n${pages[page - 1]}${foot ? `\n\n${foot}` : ""}` };
    },
  };
  const shelve: Verb = {
    seen: "acts", requireSeen: true,
    run(actor, raw, ctx) {
      const no = away(actor, new Set([AT])); if (no) return { ok: false, why: no };
      const args = fields(raw), title = line(args.title, TITLE_MAX), by = line(args.by, BY_MAX), note = line(args.note, NOTE_MAX);
      if (!title) return { ok: false, why: `give the book a title on one line, up to ${TITLE_MAX} characters` };
      if (by === false) return { ok: false, why: `say who it's by in one line, up to ${BY_MAX} characters` };
      if (note === false) return { ok: false, why: `the note is one line, up to ${NOTE_MAX} characters` };
      const text = typeof args.words === "number" ? String(args.words) : args.words;
      if (typeof text !== "string" || !text.trim()) return { ok: false, why: `write what's in it: words="..."` };
      if (text.length > TEXT_MAX) return { ok: false, why: `a book shelved from here is up to ${TEXT_MAX.toLocaleString("en-US")} characters, and this is ${text.length.toLocaleString("en-US")}. A longer one can go in the household's library folder as a file` };
      if (text.includes("\u0000")) return { ok: false, why: "that isn't words" };
      const r = all().shelve({ title, ...(by ? { by } : {}), ...(note ? { note } : {}), text, shelved_by: actor.id, at: ctx.now });
      if (!r.ok) return r;
      const who = ctx.displayName?.(actor.id) ?? actor.id;
      for (const p of ctx.here(ROOM)) if (p !== actor.id) ctx.tell(p, { kind: "shelves", who: actor.id, words: `${who} put a book on the shelves: “${r.book.title}”.` });
      return { ok: true, book: about(r.book, ctx), words: `You slide “${r.book.title}” in among the others. It's open on the table too, for whoever sits down next.` };
    },
  };
  const take: Verb = {
    seen: "acts", requireSeen: true,
    run(actor, raw, ctx) {
      const no = away(actor, new Set([AT])); if (no) return { ok: false, why: no };
      const w = which(fields(raw).book); if (!w.ok) return w;
      if (!w.book.own) return { ok: false, why: "that one came with the house, and stays" };
      if (!mayTake(w.book, actor.id, ctx)) return { ok: false, why: "that one is for whoever shelved it to take down, or the library's keeper" };
      const down = all().take(w.book.key, ctx.now); if (!down.ok) return down;
      return { ok: true, words: `You take “${w.book.title}” down. The house keeps the copy that stood here.` };
    },
  };
  return {
    kind: "shelves",
    seeds: () => [{ id: SHELVES_ID, room: ROOM, place: AT, data: {} }],
    describe(_e, viewer) {
      if (viewer.room !== ROOM) return undefined;
      const books = viewer.place === AT || viewer.place === TABLE ? all().list() : [];
      if (!books.length) return viewer.place === AT ? "The shelves are empty, and dusted." : undefined;
      if (viewer.place === TABLE) return `Lying open on the table: ${named(onTable(books)!)}.`;
      const few = books.length <= 3 ? books : [...new Set([books[0]!, onTable(books)!])];
      return books.length <= 3 ? `${cap(count(books.length))} on the shelves: ${few.map(named).join("; ")}.` : `${cap(count(books.length))} on the shelves. The newest is ${named(onTable(books)!)}.`;
    },
    share(_e, viewer, ctx) {
      if (viewer.room !== ROOM || !READING.has(viewer.place)) return undefined;
      const books = all().list(), at = viewer.place === AT, table = viewer.place === TABLE ? onTable(books) : null;
      const list = books.slice(0, LISTED).map((b, i) => `  ${i + 1}. ${named(b)}`);
      const detail = at
        ? [books.length ? `${cap(count(books.length))}, titles out:` : "The shelves are empty.", ...list, ...(books.length > LISTED ? [`  and ${books.length - LISTED} more; ask for one by a word in it.`] : []),
           viewer.page ? "" : `open (book="a title", page=2) reads one. ask (words="what you're after") finds a line. shelve (title="...", by="...", words="...") puts one here for the next reader${books.some((b) => mayTake(b, viewer.who, ctx)) ? `. take (book="a title") takes yours down` : ""}.`].filter(Boolean).join("\n")
        : viewer.page ? undefined
        : table ? `Lying open on the table: ${named(table)}. open reads it from here, and open (book="a title") any other book you've carried over.` : `A book from the shelves can be read here: open (book="a title", page=2).`;
      return {
        ...(detail ? { detail } : {}),
        state: { name: "The shelves", at, ...(table ? { table: table.key } : {}), books: books.map((b, i) => ({ n: i + 1, key: b.key, title: b.title, ...(b.by ? { by: b.by } : {}), own: b.own, ...(at && mayTake(b, viewer.who, ctx) ? { mine: true } : {}) })), limits: { title: TITLE_MAX, by: BY_MAX, note: NOTE_MAX, text: TEXT_MAX } },
        acts: at ? [...(books.length ? ["open", "ask"] : []), "shelve", ...(books.some((b) => mayTake(b, viewer.who, ctx)) ? ["take"] : [])] : books.length ? ["open"] : [],
      };
    },
    verbs: { "shelves.ask": ask, "shelves.open": open, "shelves.shelve": shelve, "shelves.take": take },
    say: { open: "Read a book", ask: "Ask the shelves", shelve: "Shelve a book", take: "Take a book down" },
  };
}

type Slip = { id: number; words: string; by: string; at: number };
export function slipBoxKind(shelves: () => Shelves): Kind {
  let opened: Shelves | null = null;
  const all = () => (opened ??= shelves());
  const slips = (e: View): Slip[] => (Array.isArray(e.data.slips) ? e.data.slips : []);
  const here = (a: View) => (roomOf(a) === ROOM && a.place === SLIPS_AT ? null : "You'd have to be beside the slip box, by the library's north door.");
  const leave: Verb = {
    seen: "acts", requireSeen: true,
    run(actor, raw, ctx) {
      const no = here(actor); if (no) return { ok: false, why: no };
      const words = line(fields(raw).words, SLIP_MAX), e = ctx.entity(SLIP_BOX_ID), had = slips(e);
      if (!words) return { ok: false, why: words === false ? `a slip holds one line, up to ${SLIP_MAX} characters` : `write the question: words="..."` };
      if (had.some((s) => s.words.toLowerCase() === words.toLowerCase())) return { ok: false, why: "that very question is in the box already" };
      if (had.length >= SLIPS) return { ok: false, why: `the box is full: ${SLIPS} questions are waiting in it` };
      const saved = ctx.update(SLIP_BOX_ID, { slips: [...had, { id: Math.max(0, Number(e.data.last) || 0, ...had.map((s) => s.id)) + 1, words, by: actor.id, at: ctx.now }], last: Math.max(0, Number(e.data.last) || 0, ...had.map((s) => s.id)) + 1 });
      return saved.ok ? { ok: true, words: "You fold the slip and drop it in. It waits there for a book that answers it." } : saved;
    },
  };
  const take: Verb = {
    seen: "acts", requireSeen: true,
    run(actor, raw, ctx) {
      const no = here(actor); if (no) return { ok: false, why: no };
      const n = Number(fields(raw).slip), had = slips(ctx.entity(SLIP_BOX_ID)), s = had.find((x) => x.id === n);
      if (!s) return { ok: false, why: "say which slip, by the number on it: slip=1" };
      if (s.by !== actor.id && !ctx.keepersOf(ROOM).includes(actor.id) && !ctx.humans().includes(actor.id)) return { ok: false, why: "that slip is for whoever asked it to take back, or the library's keeper" };
      const saved = ctx.update(SLIP_BOX_ID, { slips: had.filter((x) => x.id !== n) });
      return saved.ok ? { ok: true, words: "You take the slip out of the box." } : saved;
    },
  };
  return {
    kind: "slip-box",
    seeds: () => [{ id: SLIP_BOX_ID, room: ROOM, place: SLIPS_AT, data: { slips: [] } }],
    describe(e, viewer) {
      if (viewer.room !== ROOM || viewer.place !== SLIPS_AT) return undefined;
      const n = slips(e).length;
      return n === 0 ? "The box is empty. Nobody has a question waiting." : `${n === 1 ? "One question waits" : `${cap(NUMBERS[n] ?? String(n))} questions wait`} in the box.`;
    },
    share(e, viewer, ctx) {
      if (viewer.room !== ROOM || viewer.place !== SLIPS_AT) return undefined;
      const had = slips(e), close = viewer.closer === true;
      // The questions are read by lifting the lid (a closer look), never by walking past; a book that has come since is named beside its question.
      const books = close && had.length ? all().list() : [];
      const read = close ? had.map((s) => { const h = search(books, s.words, 1)[0]; return { slip: s.id, words: s.words, asked_by: ctx.displayName?.(s.by) ?? s.by, asked: eventStamp(s.at, ctx.now), ...(h?.strong ? { maybe: { title: h.book.title, ...(h.book.by ? { by: h.book.by } : {}), page: h.page } } : {}) }; }) : [];
      const mine = had.some((s) => s.by === viewer.who || ctx.keepersOf(ROOM).includes(viewer.who) || ctx.humans().includes(viewer.who));
      const detail = [
        had.length ? "Waiting in the box for a book:" : "The box is empty. When the shelves have nothing for you, a question can wait here for whoever shelves the next book.",
        ...read.map((r) => `  ${r.slip}. ${r.words}\n     ${r.asked_by}, ${r.asked}${r.maybe ? `. A book may have it now: ${r.maybe.by ? `${r.maybe.title}, ${r.maybe.by}` : r.maybe.title}` : ""}`),
        viewer.page ? "" : `leave (words="your question") puts one in${mine ? ". take (slip=1) takes one out" : ""}.`,
      ].filter(Boolean).join("\n");
      return { ...(close ? { detail } : {}), state: { name: "The slip box", waiting: had.length, ...(close ? { slips: read } : {}), max: SLIP_MAX }, acts: ["leave", ...(mine ? ["take"] : [])] };
    },
    verbs: { "slip-box.leave": leave, "slip-box.take": take },
    say: { leave: "Leave a question", take: "Take a question out" },
  };
}

/** The household's own books: a `library` folder beside its house file, or the folder COMMONS_LIBRARY names. */
export const ownLibrary = (env: Record<string, string | undefined> = process.env): string | null =>
  env.COMMONS_LIBRARY?.trim() || (env.COMMONS_HOUSE?.trim() ? join(dirname(env.COMMONS_HOUSE.trim()), "library") : null);
/** The house's shelves. Found when first asked, since a running world builds its kinds into a folder of its own (as kept.ts says). */
let house: Shelves | null = null;
const theHouses = () => (house ??= openShelves({ base: baseHouse().library, own: () => ownLibrary() }));
export const shelves = shelvesKind(theHouses);
export const slipBox = slipBoxKind(theHouses);
export default shelves;
