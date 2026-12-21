/**
 * Shown: a file a sibling puts in front of the person, opened in their browser from one link (the human behind this repository: "When you want to show
 * me something like, give me something I can click or see easily please. Doesn't have to be an artifact itself, but I need something
 * easy to get to"; "A way to open a file for [the person] to see in the browser itself"; "Not necessarily claude.ai, something local").
 *
 * Two halves that share this file so they cannot drift apart:
 *   the writer, `tools/show.ts`, run by a sibling: copies the named files into the store under a fresh id and prints the link;
 *   the reader, `shownRoute`, in their window: GET /shown/<id> is a page with no script, GET /shown/<id>/<n> is the nth file.
 *
 * The reader runs AS THEM, on files a sibling wrote. So it trusts nothing a sibling can write:
 *   - no path comes from the address or from the note beside the files: an id is twenty letters, an item is found by its number
 *     among names of one fixed shape, and that is all;
 *   - the shown folder is opened without following a link, and the kernel is asked where the opened thing really is (on a Mac or
 *     Windows the same is checked by identity instead: held-folder.ts): it must be
 *     exactly the store as it is set, plus the id. The store's path is never resolved, so a store (or a folder above it) swapped
 *     for a link is somewhere else and refused. Each file is then opened through that opened folder, again without following a
 *     link, and must be a plain file with one name at exactly store/id/name, under the size cap. The bytes sent are read from that
 *     same opened file, never from a path again, so nothing swapped in afterwards is read;
 *   - what kind of thing it is comes from the name's ending and a fixed table, never from the note or the bytes, and the browser is
 *     told not to guess (nosniff). Every file, whatever its kind, is sent sandboxed with no allowances: no scripts, and not this
 *     window's origin, so it cannot speak as them. A PDF, which would run its own script in the browser's reader, is never opened
 *     here at all: its pages are shown as pictures made when it was shown, and the PDF itself only downloads;
 *   - a film plays on the shown page and nowhere else. It can be long, so it is never read whole: each answer is one piece of it, read
 *     from the one opening that was checked for that answer, and a request that asks for all of it at once is told no;
 *   - who showed it is the file's owner as the kernel has it, never a name written in the note.
 * Only what was shown by name is ever handed out. Nothing lists the store, and nothing lists a folder.
 */
import { closeSync, readdirSync, readFileSync, readSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { holdFolder, letGo, openIn, type Held } from "./held-folder.ts";

/** Unset, the store is in the house's own folder in its home, as the door's state is (tools/come-in.ts). */
export const SHOWN_DIR = join(homedir(), ".commons", "shown");
export const shownDir = () => process.env.COMMONS_SHOWN_DIR || SHOWN_DIR;
export const SHOWN_ID = /^[a-z2-7]{20}$/;
/** An item's name in the store: its number, a dash, a tame file name. */
export const SHOWN_ITEM = /^(\d{1,2})-([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
/** What a thing made to go with a shown file is called (a PDF's page, a film's picture or captions): the file's own name, cut to leave
 *  room, then its ending. One rule for the command that writes the name and the window that looks for it; a cut that would start the name
 *  with a mark loses the mark, or SHOWN_ITEM would refuse the name. */
export const madeFor = (name: string, end: string) => `${name.slice(-80).replace(/^[^A-Za-z0-9]+/, "")}${end}`;
/** MAX_FILES is how many files one `show` takes; MAX_ITEMS is how many one page holds (a PDF's pages are items too). */
export const MAX_FILES = 12, MAX_PDF_PAGES = 40;
export const MAX_FILE_BYTES = 50 * 1024 * 1024, MAX_ITEMS = 60, MAX_NOTE_BYTES = 64 * 1024, MAX_SAY = 500, INLINE_TEXT_BYTES = 1024 * 1024, MAX_LOOKED_AT = 128;
/** A film's own limit, and the most of one that is read and sent at a time (the player asks for the next piece itself). */
export const MAX_FILM_BYTES = 1024 * 1024 * 1024, FILM_PIECE_BYTES = 4 * 1024 * 1024;

export type Kind = { type: string; how: "image" | "text" | "markdown" | "page" | "download" | "film" | "captions" };
const text: Kind = { type: "text/plain; charset=utf-8", how: "text" };
/** The whole table of what can be shown. A name ending outside it is not shown and not served. */
export const KINDS: Record<string, Kind> = {
  png: { type: "image/png", how: "image" }, jpg: { type: "image/jpeg", how: "image" }, jpeg: { type: "image/jpeg", how: "image" },
  gif: { type: "image/gif", how: "image" }, webp: { type: "image/webp", how: "image" }, svg: { type: "image/svg+xml", how: "image" },
  md: { type: "text/plain; charset=utf-8", how: "markdown" }, markdown: { type: "text/plain; charset=utf-8", how: "markdown" },
  txt: text, log: text, json: text, jsonl: text, csv: text, tsv: text, yaml: text, yml: text, toml: text, diff: text, patch: text,
  py: text, ts: text, js: text, sh: text, gd: text, css: text,
  html: { type: "text/html; charset=utf-8", how: "page" }, htm: { type: "text/html; charset=utf-8", how: "page" },
  // A PDF runs its own script in a browser's reader, from the address that served it. So their window never
  // opens one: `show` draws its pages as pictures when it is shown, and the PDF itself is only ever handed over as a download.
  pdf: { type: "application/pdf", how: "download" },
  // A film plays where it's shown (the human behind this repository, when a film was given to them as part of a path: "I don't understand the link").
  mp4: { type: "video/mp4", how: "film" }, webm: { type: "video/webm", how: "film" },
  // A film's written captions, when the one who shows it names them with it. By themselves they read as text.
  vtt: { type: "text/vtt; charset=utf-8", how: "captions" },
};
/** The most a file of this kind may weigh. */
export const mostBytes = (k: Kind) => k.how === "film" ? MAX_FILM_BYTES : MAX_FILE_BYTES;
/** Only the table's own entries count: a name ending in a word every object carries ("constructor", "__proto__") is not a kind
 *  (the first lookup answered those with the object's own machinery, and such a file was served). */
export const kindOf = (name: string): Kind | undefined => {
  const dot = name.lastIndexOf("."), end = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return end && Object.hasOwn(KINDS, end) ? KINDS[end] : undefined;
};

type Taken = { bytes: Uint8Array; uid: number; size: number; mtimeMs: number };
/** One shown folder, opened: `via` is the way in through the opened folder itself, `real` is where the kernel says it is. */
type Folder = Held;
/**
 * Open one shown folder itself, without following a link, and ask the kernel where the opened thing really is. It must be exactly the
 * store as it is set (an absolute, plain path: it is never resolved here, so a store or any folder above it that has been swapped for
 * a link is simply somewhere else, and refused) and the id. Everything after is reached through that opened
 * folder, so nothing swapped in behind it is ever read.
 */
function inFolder<T>(store: string, id: string, use: (f: Folder) => T): T | null {
  const f = holdFolder(join(resolve(store), id)); // resolve() only tidies the words of the path; it asks the disk nothing
  if (!f) return null;
  try { return use(f); } catch { return null; } finally { letGo(f); }
}
/**
 * One file out of an opened shown folder, or nothing. Opened through the folder without following a link, then the kernel is asked
 * where the opened thing is: only a plain file with one name, at exactly store/id/name, is handed to `use`, and whatever is read is
 * read from that opened file itself.
 */
function opened<T>(f: Folder, name: string, max: number, use: (fd: number, st: Stats) => T): T | null {
  const o = openIn(f, name);
  if (!o) return null;
  try {
    if (!o.st.isFile() || o.st.nlink !== 1 || o.st.size > max) return null;
    return use(o.fd, o.st);
  } catch { return null; } finally { try { closeSync(o.fd); } catch {} }
}
/** The whole of one file. `read: false` checks and measures only. */
const take = (f: Folder, name: string, max: number, read = true): Taken | null =>
  opened(f, name, max, (fd, st) => ({ bytes: read ? new Uint8Array(readFileSync(fd)) : new Uint8Array(0), uid: st.uid, size: st.size, mtimeMs: st.mtimeMs }));

type Item = { n: number; store: string; name: string; kind: Kind; uid: number; size: number; mtimeMs: number };
/** What an opened shown folder really holds: plain files of the fixed name shape and a known kind, each checked the way it will be read. */
function itemsOf(f: Folder): Item[] {
  try {
    const out: Item[] = [];
    for (const entry of readdirSync(f.via).sort().slice(0, MAX_LOOKED_AT)) { // a folder stuffed with names costs their window nothing more
      const m = entry.match(SHOWN_ITEM), kind = m && kindOf(m[2]!);
      if (!m || !kind) continue;
      const t = take(f, entry, mostBytes(kind), false);
      if (t) out.push({ n: Number(m[1]), store: entry, name: m[2]!, kind, uid: t.uid, size: t.size, mtimeMs: t.mtimeMs });
    }
    const seen = new Set<number>(); // two files claiming one number: the first by name stands, so a link never changes meaning
    return out.sort((a, b) => a.n - b.n || a.store.localeCompare(b.store)).filter((i) => !seen.has(i.n) && seen.add(i.n)).slice(0, MAX_ITEMS);
  } catch { return []; }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const SAFE = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin", "x-frame-options": "SAMEORIGIN" };
/** For a file that could carry script: no scripts, no forms, no reach, and an origin of its own rather than this window's. */
const SHUT = "sandbox; default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
/** For the page this window writes itself: it has no script and loads only the shown files. */
const PAGE = "default-src 'none'; img-src 'self'; media-src 'self'; frame-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const gone = () => new Response("Nothing is shown at this address. A shown file opens only by its own link.", { status: 404, headers: { ...SAFE, "content-type": "text/plain; charset=utf-8" } });

let names: Map<number, string> | undefined;
/** The kernel's name for whoever owns the file. */
function whoIs(uid: number): string {
  if (!names) {
    names = new Map();
    try { for (const line of readFileSync("/etc/passwd", "utf8").split("\n")) { const f = line.split(":"); if (f.length > 2) names.set(Number(f[2]), f[0]); } } catch {}
  }
  const n = names.get(uid);
  return n ? n[0].toUpperCase() + n.slice(1) : "someone";
}
const sizeWords = (b: number) => b < 1024 ? `${b} bytes` : b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
const whenWords = (ms: number) => new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Inline marks, on text that is already escaped: code, bold, italic, and links to http(s) addresses only. */
function inline(s: string): string {
  const held: string[] = [];
  const hold = (h: string) => `\u0000${held.push(h) - 1}\u0000`;
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => hold(`<a href="${url}" rel="noopener noreferrer" target="_blank">${label}</a>`));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g, (_, pre, url) => `${pre}${hold(`<a href="${url}" rel="noopener noreferrer" target="_blank">${url}</a>`)}`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
}
/** Markdown to plain HTML, small on purpose. Everything is escaped first, so nothing in the file can become markup of its own. */
export function markdown(src: string): string {
  const lines = esc(src.replace(/\r\n?/g, "\n").replace(/\u0000/g, "")).split("\n"), out: string[] = [];
  let para: string[] = [], list: { tag: string; rows: string[] } | null = null;
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; }
    if (list) { out.push(`<${list.tag}>${list.rows.map((r) => `<li>${inline(r)}</li>`).join("")}</${list.tag}>`); list = null; }
  };
  const cells = (row: string) => row.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${code.join("\n")}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) { flush(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push("<hr>"); continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      flush();
      const head = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    const li = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/);
    if (li) {
      const tag = li[1] ? "ul" : "ol";
      if (para.length || (list && list.tag !== tag)) flush();
      (list ??= { tag, rows: [] }).rows.push(li[3]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { list.rows[list.rows.length - 1] += ` ${line.trim()}`; continue; }
    const q = line.match(/^\s*&gt;\s?(.*)$/);
    if (q) { flush(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
    if (!line.trim()) { flush(); continue; }
    if (list) flush();
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}

const STYLE = `:root{color-scheme:light dark;--ink:#1d1f1c;--soft:#5d635a;--paper:#f6f4ee;--card:#fffdf8;--line:#d9d5c8;--link:#22633f}
@media (prefers-color-scheme:dark){:root{--ink:#e6e4dc;--soft:#a3a89c;--paper:#171916;--card:#1f221e;--line:#363a33;--link:#8fcfa6}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
header{padding:18px 22px 14px;border-bottom:1px solid var(--line)}header h1{margin:0 0 4px;font-size:19px;font-weight:600}
header p{margin:0;color:var(--soft);font-size:14px}header p.say{color:var(--ink);font-size:16px;margin-top:8px}
main{padding:18px 22px 60px;display:grid;gap:26px}section{min-width:0}
section>h2{margin:0 0 8px;font-size:14px;font-weight:600;color:var(--soft)}section>h2 a{font-weight:400}
a{color:var(--link)}img{max-width:100%;height:auto;display:block;border:1px solid var(--line);border-radius:6px;background:#fff}
video{display:block;width:100%;max-height:84vh;border-radius:6px;background:#000}
iframe{width:100%;height:82vh;border:1px solid var(--line);border-radius:6px;background:#fff}
.doc,pre.plain{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:16px 20px;overflow-x:auto}
.doc{max-width:900px}.doc h1{font-size:24px}.doc h2{font-size:20px}.doc h3{font-size:17px}.doc :first-child{margin-top:0}.doc :last-child{margin-bottom:0}
pre.plain,.doc pre{font:13.5px/1.5 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;margin:0}
.doc pre{background:var(--paper);border:1px solid var(--line);border-radius:4px;padding:10px 12px;margin:12px 0}
.doc code{font:13.5px ui-monospace,monospace}.doc table{border-collapse:collapse;margin:12px 0}.doc th,.doc td{border:1px solid var(--line);padding:5px 10px;text-align:left;vertical-align:top}
.doc blockquote{margin:10px 0;padding:2px 14px;border-left:3px solid var(--line);color:var(--soft)}`;

/** The note a sibling's command left beside the files: only his line about them is used, and only as words. */
function sayOf(f: Folder): string {
  const t = take(f, "meta.json", MAX_NOTE_BYTES);
  if (!t) return "";
  try { const say = JSON.parse(new TextDecoder().decode(t.bytes))?.say; return typeof say === "string" ? say.slice(0, MAX_SAY) : ""; } catch { return ""; }
}

function page(f: Folder, id: string, items: Item[]): Response {
  const say = sayOf(f), who = whoIs(items[0].uid), when = whenWords(Math.max(...items.map((i) => i.mtimeMs)));
  // A picture named like a page of a PDF that is in this same folder is that PDF's page: labelled so, and not counted as a file shown.
  const pageOf = (it: Item) => {
    const m = it.kind.how === "image" ? it.name.match(/^(.+)\.page-(\d{3})\.png$/) : null;
    return m && items.some((d) => d.kind.how === "download" && d.name.endsWith(m[1]!)) ? Number(m[2]) : 0;
  };
  // A film's own two things come straight after it, its picture first: only the very next item can be its picture, and its captions are
  // the next, or the one after its picture. So with either missing, nothing of the next film's is taken for this one's.
  const next = (film: Item, by: number, how: Kind["how"], end: string) => items.find((p) => p.n === film.n + by && p.kind.how === how && p.name === madeFor(film.name, end));
  const frontOf = (film: Item) => next(film, 1, "image", ".front.jpg"); // what its player shows before it starts
  // Its captions are in the player's own menu, and off until they choose them.
  const captionsOf = (film: Item) => next(film, frontOf(film) ? 2 : 1, "captions", ".captions.vtt");
  const within = new Set(items.filter((it) => it.kind.how === "film").flatMap((it) => [frontOf(it), captionsOf(it)]));
  const whole = items.filter((it) => !pageOf(it) && !within.has(it));
  const parts = items.filter((it) => !within.has(it)).map((it) => {
    const src = `/shown/${id}/${it.n}`, label = `${pageOf(it) ? `page ${pageOf(it)}` : esc(it.name)} · ${sizeWords(it.size)}`;
    const front = it.kind.how === "film" && frontOf(it), captions = it.kind.how === "film" && captionsOf(it);
    if (it.kind.how === "film") return `<section><h2>${label}</h2><video controls preload="metadata"${front ? ` poster="/shown/${id}/${front.n}"` : ""} src="${src}" title="${esc(it.name)}">${captions ? `<track kind="captions" label="Captions" src="/shown/${id}/${captions.n}">` : ""}This browser can't play this film.</video></section>`;
    const alone = it.kind.how === "download" ? `<a href="${src}" download>download it</a>` : `<a href="${src}" target="_blank" rel="noopener">open it by itself</a>`;
    let body: string;
    if (it.kind.how === "image") body = `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${esc(it.name)}"></a>`;
    else if (it.kind.how === "page") body = `<iframe sandbox src="${src}" title="${esc(it.name)}"></iframe>`;
    else if (it.kind.how === "download") {
      const pages = items.filter((p) => pageOf(p) && p.name.startsWith(madeFor(it.name, ".page-"))).length;
      body = `<p>${pages ? `Its ${pages === 1 ? "page is" : `${pages} pages are`} shown below as ${pages === 1 ? "a picture" : "pictures"}${pages >= MAX_PDF_PAGES ? " (a longer one is in the file itself)" : ""}.` : "This kind of file is not opened here."} The file itself: <a href="${src}" download>download ${esc(it.name)}</a>.</p>`;
    }
    else if (it.size > INLINE_TEXT_BYTES) body = `<p>This one is long (${sizeWords(it.size)}): ${alone}.</p>`;
    else {
      const t = take(f, it.store, INLINE_TEXT_BYTES);
      const words = t ? new TextDecoder().decode(t.bytes) : "";
      body = !t ? "<p>This file could not be read just now.</p>" : it.kind.how === "markdown" ? `<div class="doc">${markdown(words)}</div>` : `<pre class="plain">${esc(words)}</pre>`;
    }
    return `<section><h2>${label} · ${alone}</h2>${body}</section>`;
  });
  const title = whole.length === 1 ? esc(whole[0]!.name) : `${whole.length} files`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}, shown by ${esc(who)}</title><style>${STYLE}</style></head><body>
<header><h1>${title}</h1><p>Shown by ${esc(who)} · ${esc(when)}</p>${say ? `<p class="say">${esc(say)}</p>` : ""}</header>
<main>${parts.join("\n")}</main></body></html>`;
  return new Response(html, { headers: { ...SAFE, "content-type": "text/html; charset=utf-8", "content-security-policy": PAGE } });
}

function raw(f: Folder, it: Item): Response {
  const t = take(f, it.store, MAX_FILE_BYTES);
  if (!t) return gone();
  // Every kind leaves shut. A download kind is never opened by the browser from this address at all.
  const headers = { ...SAFE, "content-type": it.kind.type, "content-security-policy": SHUT,
    "content-disposition": `${it.kind.how === "download" ? "attachment" : "inline"}; filename="${it.name.replace(/[^A-Za-z0-9._-]/g, "_")}"` };
  return new Response(t.bytes, { headers });
}

/**
 * One piece of a film, the one the player asked for. An answer may be shorter than what was asked (it says which bytes it is, and how
 * many there are), so "from here to the end" gets the next FILM_PIECE_BYTES and the player comes back for more.
 */
function film(f: Folder, it: Item, req: Request): Response {
  const headers = { ...SAFE, "content-type": it.kind.type, "content-security-policy": SHUT, "accept-ranges": "bytes",
    "content-disposition": `attachment; filename="${it.name.replace(/[^A-Za-z0-9._-]/g, "_")}"` }; // never opened at its own address; the player on the page doesn't mind
  return opened(f, it.store, MAX_FILM_BYTES, (fd, { size }) => {
    if (req.method === "HEAD") return new Response(null, { headers: { ...headers, "content-length": String(size) } });
    const m = req.headers.get("range")?.match(/^bytes=(\d{0,15})-(\d{0,15})$/);
    if (!m || (!m[1] && !m[2])) return new Response("A film is sent in pieces. It plays on its own shown page.", { status: 400, headers: { ...headers, "content-type": "text/plain; charset=utf-8", "content-disposition": "inline" } });
    const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])); // "-500" is the last 500
    const to = Math.min(size - 1, m[1] && m[2] ? Number(m[2]) : size - 1, from + FILM_PIECE_BYTES - 1);
    if (from > to) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    const piece = new Uint8Array(to - from + 1);
    let got = 0;
    for (let n; got < piece.length && (n = readSync(fd, piece, got, piece.length - got, from + got)) > 0;) got += n;
    if (got < piece.length) return gone(); // it was cut short while being read
    return new Response(piece, { status: 206, headers: { ...headers, "content-range": `bytes ${from}-${to}/${size}` } });
  }) ?? gone();
}

/** The window's route for everything under /shown. Reads only; hands out one shown page or one shown file, or says there is nothing. */
export function shownRoute(o: { dir?: string } = {}) {
  return function shown(req: Request, path: string): Response {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Shown files are only read.", { status: 405, headers: { ...SAFE, allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" } });
    const m = path.match(/^\/shown\/([a-z2-7]{20})(?:\/(\d{1,2}))?$/);
    if (!m) return gone();
    const id = m[1]!, n = m[2];
    return inFolder(o.dir ?? shownDir(), id, (f) => { // one opened folder for the whole answer: listed, checked and read through it
      const items = itemsOf(f);
      if (!items.length) return gone();
      if (n === undefined) return page(f, id, items);
      const it = items.find((i) => String(i.n) === n);
      return !it ? gone() : it.kind.how === "film" ? film(f, it, req) : raw(f, it);
    }) ?? gone();
  };
}
