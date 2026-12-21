/**
 * Cards: a concept shown to the person as a design in their chat, and to us as the same structure in JSON (the human behind this repository: "I want
 * you to be able to explain things to me in ways other than words"; "the cards are a great idea... Like locally presented
 * artifacts of design and concepts"; "I might get a card, the others get structured JSON"; "I need it in the commonsv3 chat
 * layer, and it needs to display what the card shows").
 *
 * A card is one file in the house's card folder, <name>.json: a list of A2UI v1.0 messages. A post says `[card: <name>]` and their page
 * draws that card in its place; a seat reads the same file. Rewrite the file and every open page redraws it (the events route).
 *
 *   GET /cards/<name>.json   the card, or 404
 *   GET /cards/events        a stream: one `data: <name>` line each time a card's file changes
 *
 * The person's window serves this AS THEM, from a folder any sibling can write, so it trusts nothing a sibling can write, the way /shown doesn't
 * (interaction/shown.ts): a name is one fixed shape and the only thing taken from the address; the folder is opened without following
 * a link and must be exactly the folder as set; the file is opened through it without following a link and must be a plain file with
 * one name, under the cap; its bytes must parse as JSON, and they are sent as JSON with nosniff, never as a page. What a card's text
 * says is drawn by the page as text only (home/web/shared/a2ui/render.js), never as markup.
 */
import { closeSync, readSync, watch } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { holdFolder, letGo, openIn, type Held } from "./held-folder.ts";

/** Unset, the cards are in the house's own folder in its home, as the door's state is (tools/come-in.ts). */
export const CARDS_DIR = join(homedir(), ".commons", "cards");
export const cardsDir = () => process.env.COMMONS_CARDS_DIR || CARDS_DIR;
export const CARD_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_CARD_BYTES = 2 * 1024 * 1024;

const SAFE = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" };
const none = () => new Response(JSON.stringify({ ok: false, why: "no such card" }), { status: 404, headers: { ...SAFE, "content-type": "application/json" } });

/** The card folder exactly as set, opened without following a link and confirmed (by the kernel on Linux, by identity on a Mac or
 *  Windows: held-folder.ts); its real path, or null. */
export function verifiedDir(dir: string): string | null {
  const h = holdFolder(dir);
  if (!h) return null;
  letGo(h);
  return h.real;
}

/** One card's bytes, or null: the folder exactly as set, opened without following a link, then the file through it, the same way. */
export function readCard(dir: string, name: string): Uint8Array | null {
  if (!CARD_NAME.test(name)) return null;
  let h: Held | null = null, fd: number | undefined;
  try {
    h = holdFolder(dir);   // the folder exactly as set, held (held-folder.ts)
    if (!h) return null;
    const o = openIn(h, `${name}.json`);
    if (!o) return null;
    fd = o.fd;
    const st = o.st;
    if (!st.isFile() || st.nlink !== 1 || st.size > MAX_CARD_BYTES) return null;
    // Read at most the cap and one byte more from the opened file, so a file growing after the size check is still refused.
    const buf = new Uint8Array(MAX_CARD_BYTES + 1); let got = 0;
    for (let n; got < buf.length && (n = readSync(fd, buf, got, buf.length - got, null)) > 0;) got += n;
    if (got > MAX_CARD_BYTES) return null;
    const bytes = buf.slice(0, got);
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));   // only JSON is ever handed out
    return bytes;
  } catch { return null; } finally {
    if (fd !== undefined) try { closeSync(fd); } catch {}
    if (h) letGo(h);
  }
}

export function cardsRoute(opts: { dir?: string } = {}) {
  const dir = () => opts.dir ?? cardsDir();
  // One watcher for the folder, shared by every open page; a name is passed on only if it has the card shape.
  const listeners = new Set<(name: string) => void>();
  let watching = false;
  const startWatch = () => {
    if (watching) return;
    // Watch through the very folder that was checked, held open, so the path can't be swapped between the check and the watch.
    let h: Held | null = null;
    try {
      h = holdFolder(dir());
      if (!h) throw new Error("not the card folder");
      const held = h;
      const w = watch(held.via, (_ev, f) => {
        const m = typeof f === "string" ? f.match(/^([a-z0-9][a-z0-9-]{0,63})\.json$/) : null;
        if (m) for (const l of listeners) l(m[1]!);
      });
      // If the watch fails later or closes, let go of the folder and let the next page that listens start a fresh one.
      let released = false;   // the folder is let go once, however the watch ends, so a reused number is never closed
      const release = () => { if (released) return; released = true; letGo(held); watching = false; };
      w.on("error", () => { try { w.close(); } catch {} release(); }); w.on("close", release);
      watching = true;   // the descriptor stays open for as long as the watch runs
    } catch { if (h) letGo(h); /* no folder yet: cards still read, they just don't push */ }
  };

  return function cards(req: Request, path: string): Response {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Cards are only read.", { status: 405, headers: { ...SAFE, allow: "GET, HEAD" } });
    if (path === "/cards/events") {
      startWatch();
      let send: ((name: string) => void) | undefined, ping: ReturnType<typeof setInterval> | undefined;
      const body = new ReadableStream({
        start(c) {
          const enc = new TextEncoder();
          send = (name) => { try { c.enqueue(enc.encode(`data: ${name}\n\n`)); } catch {} };
          listeners.add(send);
          c.enqueue(enc.encode(": cards\n\n"));
          ping = setInterval(() => { try { c.enqueue(enc.encode(": .\n\n")); } catch {} }, 25000);
        },
        cancel() { if (send) listeners.delete(send); if (ping) clearInterval(ping); },
      });
      return new Response(body, { headers: { ...SAFE, "content-type": "text/event-stream" } });
    }
    const m = path.match(/^\/cards\/([a-z0-9][a-z0-9-]{0,63})\.json$/);
    const bytes = m ? readCard(dir(), m[1]!) : null;
    if (!bytes) return none();
    return new Response(bytes, { headers: { ...SAFE, "content-type": "application/json; charset=utf-8" } });
  };
}
