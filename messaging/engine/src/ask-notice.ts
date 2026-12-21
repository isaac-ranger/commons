// When the person answers a request, the house tells the seat that asked, privately.
//
// The human behind this repository: "How does the ask system tell you the answer I gave without polling it?"
// It didn't. `ask` posts when a request is filed or withdrawn; an answer was only written to the store, and the
// asking seat found it by running `ask mine` again. They answer three ways (`ask answer` in a shell, the bar on
// their desktop, the Requests panel here) and all three end as a file in <store>/answered/, so that folder is the
// one place to read.
//
// The notice is sent in the house's own voice, the service principal named below, never in the person's: their name
// stays on their answer in the store. It says which request and what they chose, and points at the store for the
// whole answer. It is sent once per request: the message carries the request's id, and a request whose id is
// already in that conversation is not told again, so a restart repeats nothing and an answer that landed while
// the house was down is told when it comes back.
import { closeSync, readSync, type Dir } from "node:fs";
import { holdFolder, letGo, listIn, openIn, type Held } from "../../../interaction/held-folder.ts";

/** The service principal the notice is sent as. A house with no such principal sends no notices. */
export const ASKS_VOICE = "asks";

export type AnsweredAsk = { id: string; from: string; what: string; choice: string; noted: boolean; by: string };

// The folder is writable by every seat, and this is the daemon reading it, so nothing in it is trusted to be a
// record (the first reader took any entry, and a pipe
// dropped there would have stopped the house). The bounds are the store's own: its id pattern, its 64 KiB record,
// its two answers, and `by`, which must be one of the household's humans (the daemon passes them in): with no
// household, nobody's answer is told.
//
// The folder is opened once per sweep, never through a link, and held: its entries are listed and its files are
// opened through that held descriptor (/proc/self/fd/N/..., Linux; on a Mac or Windows by identity instead, held-folder.ts),
// so swapping answered/ for a link while a
// pass runs sends the reader nowhere new. A pass looks at a bounded number of entries and the next pass goes on
// from where it stopped, so a crowded folder is still read to its end; then the folder is opened afresh.
// A file is opened without following a link and without waiting on a pipe, and it is the opened file that must be
// regular and small, so one swapped during the scan is judged as what was opened.
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const RECORD_BYTES = 65536;
const ANSWERS = new Set(["yes", "no"]);
const PASS_ENTRIES = Math.max(1, parseInt(process.env["COMMONS_ASK_PASS_ENTRIES"] ?? "500", 10) || 500);

type Sweep = { held: Held; dir: Dir };
const sweeps = new Map<string, Sweep>();

function beginSweep(store: string): Sweep | null {
  // Only answered/ itself must not be a link, as it always was: the store's own path is the household's to choose.
  const held = holdFolder(`${store}/answered`, { exact: false });
  if (!held) return null; // missing, not a directory, or a link standing where the folder should be
  const dir = listIn(held);
  if (!dir) { letGo(held); return null; }
  return { held, dir };
}

function endSweep(store: string, sweep: Sweep): void {
  sweeps.delete(store);
  try { sweep.dir.closeSync(); } catch { /* already closed */ }
  letGo(sweep.held);
}

/** One record, or null for anything that is not a whole regular record of bounded size. Never blocks. */
function readRecord(held: Held, name: string): Record<string, unknown> | null {
  const o = openIn(held, name);
  if (!o) return null; // gone, a link, a socket, or not ours to open
  const fd = o.fd;
  try {
    const st = o.st;
    if (!st.isFile() || st.size > RECORD_BYTES) return null;
    const buf = Buffer.alloc(RECORD_BYTES + 1);
    let n = 0;
    for (;;) {
      const got = readSync(fd, buf, n, buf.length - n, null);
      if (got <= 0) break;
      n += got;
      if (n > RECORD_BYTES) return null; // it grew past the bound while being read
    }
    const doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, n))) as unknown;
    return doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, unknown>) : null;
  } catch {
    return null; // half-written or not JSON: a later pass reads it again
  } finally {
    closeSync(fd);
  }
}

/** The next stretch of <store>/answered/: the whole records in it that carry one of the store's answers, by one of `deciders`. */
export function answeredAsks(store: string, deciders: readonly string[]): AnsweredAsk[] {
  const sweep = sweeps.get(store) ?? beginSweep(store);
  if (!sweep) return [];
  sweeps.set(store, sweep);
  const ids: string[] = [];
  let done = false;
  try {
    for (let seen = 0; seen < PASS_ENTRIES; seen++) {
      const entry = sweep.dir.readSync();
      if (!entry) { done = true; break; }
      if (!entry.name.endsWith(".json")) continue;
      const id = entry.name.slice(0, -".json".length);
      if (ID.test(id)) ids.push(id);
    }
  } catch {
    done = true;
  }
  const out: AnsweredAsk[] = [];
  for (const id of ids.sort()) {
    const doc = readRecord(sweep.held, `${id}.json`);
    if (!doc || doc.id !== id) continue; // a record answers to the name it is filed under
    if (["from", "at", "what", "why"].some((k) => typeof doc[k] !== "string")) continue; // the store's own completeness check
    const verdict = doc.verdict;
    if (!verdict || typeof verdict !== "object" || Array.isArray(verdict)) continue;
    const v = verdict as Record<string, unknown>;
    if (typeof v.choice !== "string" || !ANSWERS.has(v.choice) || typeof v.by !== "string" || !deciders.includes(v.by)) continue;
    out.push({
      id,
      from: doc.from as string,
      what: doc.what as string,
      choice: v.choice,
      noted: typeof v.note === "string" && v.note.trim() !== "",
      by: v.by,
    });
  }
  if (done) endSweep(store, sweep);
  return out;
}

const WHAT_CHARS = 100;
/** The command a seat reads its stored answers with: COMMONS_ASK_COMMAND, else `ask` on the seat's own path. */
const ASK_COMMAND = () => process.env["COMMONS_ASK_COMMAND"] || "ask";

/** The notice's words: which request, what the record says was chosen, and where to read it.
 *  A note is named and never quoted: it can narrow a yes, and their words stay in the store.
 *  The line always sends the seat to the stored answer before it acts: every seat can write in the
 *  store's folder, so this line is a pointer to the record and is worth no more than the record. */
export function noticeBody(ask: AnsweredAsk): string {
  const chars = Array.from(ask.what.trim());
  const what = chars.length > WHAT_CHARS ? `${chars.slice(0, WHAT_CHARS - 1).join("").trimEnd()}…` : chars.join("");
  const asked = what ? ` You asked: “${what}”` : "";
  const note = ask.noted ? ", with a note," : "";
  const who = ask.by.charAt(0).toUpperCase() + ask.by.slice(1); // a household name is a lowercase id
  return `${who} answered ${ask.choice}${note} to your request ${ask.id}.${asked} ` +
    `Read the stored answer before acting on it: ${ASK_COMMAND()} mine, then ask ack ${ask.id}.`;
}
