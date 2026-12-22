/**
 * The person's page's fridge and asks, read-only (the human behind this repository: "I'm missing things like the fridge and asks"; "You can work together to
 * clean up the versions so they're pulling correct state"). Answered by the launcher, beside
 * chat, because it is what holds their token (interaction/chat.ts); the engine never does.
 *
 *   GET /api/fridge  { ok, notes: [{ id, title, state, holder, room, why, waiting_on, awaiting_word }] }   every note on the house's fridge that isn't done, read
 *                    from the Commons as them (POST /v2/api/house { action: "state" }, their own client). holder is the seat with it, or
 *                    null when nobody has. waiting_on { who, what } (or null) and awaiting_word [names] are the house's own, carried for
 *                    "Needs you". 503 { unknown: true } when no Commons is named or it won't answer; 403 when it refuses them.
 *   GET /api/asks    { ok, open: [{ id, from, what, why, kind, at }], answered: [], unreadable }
 *                    what is waiting on them, oldest first, and nothing they have answered (the human behind this repository: "I don't want to see asks
 *                    that have been answered"; `answered` stays, always empty, for one release so older pages read it). Read from the
 *                    one store through its own helper (the engine's requests route uses the same), never
 *                    by a reader of the page's own: so a move cut off halfway, an ask in answered/ with its
 *                    old copy still in open/, counts as answered here as it does everywhere. A record that won't read is counted,
 *                    never shown and never a failure. 503 { unknown: true } when the store or its helper won't answer, or no helper is
 *                    named. The store is named by COMMONS_ASKS, the same setting the talk reads (asksStore below), and its helper by
 *                    COMMONS_ASK_HELPER.
 *
 *   GET /api/while-out       { ok, items: [{ id, from, at, line, link? }], earlier: [...], unreadable }
 *                            "While you were out" (the human behind this repository: "messages that are somewhat important that you want me to
 *                            see that I might miss"): items are the household's lines they haven't marked seen, newest first; earlier is
 *                            the last 30 they have, so they stay findable. Read from the store through its own helper
 *                            (COMMONS_WHILE_OUT_HELPER), as the asks are; a record that won't read
 *                            is counted, never shown. 503 { unknown: true } when the store or its helper won't answer, or no helper is named.
 *   POST /api/while-out/seen { ids: [...] }   marks those lines seen. The mark is the window's own file (COMMONS_WHILE_OUT_SEEN), theirs
 *                            alone and never in the store, and it is the set of lines they saw, not a time: two seats can write in one
 *                            second, and a line they never saw isn't swept up with one they did. Only ids the store
 *                            has are kept.
 *
 * Before the talk moves (the house first, the talk and the seats' tools after a clean day), an installed house's
 * page has neither their asks nor the fridge: they live with the talk. Told so (COMMONS_SHELF_ELSEWHERE=1), both answer
 * { ok, elsewhere: true } and an empty list, and their page says where they still are; an empty list alone would read as "nothing needs
 * you", which would be false.
 *
 *   POST /api/asks/answer { id, version, choice: "yes"|"no", note? }   their answer to one ask, from their page (the human behind this
 *                    repository: chat, ask, fridge and while-you-were-out "integrated into the house").
 *                    Their own account only, by the kernel's word (the same owner check as the whisper and while-out). Written through
 *                    the store's own helper, the one the talk's requests route and `ask answer` use, with the version they read, so an
 *                    ask that changed or was answered elsewhere is refused (409) and never answered twice. { ok, id, state, verdict };
 *                    403 when the caller isn't them; 409 { elsewhere: true } while their asks are still with the talk they haven't moved to.
 *
 *   POST /api/fridge/call { action, ...fields }   the fridge's own actions, as them, from their page (the human behind this repository: "I can't
 *                    interact with the fridge or the messages on it, nor answer or do anything with it"). Passed to the talk's house
 *                    (POST /v2/api/house) with their token, so the talk names who acted and decides
 *                    what they may do; this passes only the actions their page offers (FRIDGE_ACTIONS) and only the fields each takes,
 *                    so no actor, holder or assessment ever comes from the body. The talk's answer comes back as it said it, status
 *                    and all ({ error } on a refusal), which is what messaging/engine/web/fridge.js reads. Their own account only.
 *
 * Nothing here writes the while-out store; a line is put there by the household's own command.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CHAT_CLIENT } from "./chat.ts";
import { findPython } from "./python.ts";

/** Unset, the ask store is in the house's own folder in its home, as the door's state is (tools/come-in.ts). */
export const ASKS_DIR = join(homedir(), ".commons", "asks");
/** A helper that ships with the house, when it's there (tools/papers/). An installation may name its own. */
const shipped = (file: string) => { const p = join(import.meta.dir, "..", "tools", "papers", file); return existsSync(p) ? p : null; };
const ASK_HELPER = () => process.env.COMMONS_ASK_HELPER || shipped("ask_store.py");
const NO_ASK_HELPER = "the program that keeps the requests isn't here (tools/papers/ask_store.py, or COMMONS_ASK_HELPER)";
const NO_PYTHON = "this machine has no Python 3 to run the helper with";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const readOnly = () => Response.json({ ok: false, why: "the page reads this here; it isn't written from the page" }, { status: 405, headers: { allow: "GET" } });

export type FridgeOpts = { commons: string | undefined; token: string; fetch?: typeof fetch; elsewhere?: boolean };

/** What their page may ask of the house, and the fields each action takes (messaging/engine/src/house.ts holds the rules): read the
 *  fridge and one note whole, post a note or a part of one, give their word on one, keep a part (a claim with no holder or assessment,
 *  so the talk holds it as their own hands' chore) or offer it to a sibling, and finish or let go of one they hold or wrote (the
 *  human behind this repository: parts a note's leader "can pass out to another sibling if they want, or take it all themselves"). Gates,
 *  quick takes, declines, the hall line and the receiving door are not their page's to send. */
export const FRIDGE_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  state: [],
  get: ["id"],
  create: ["title", "why", "next_action", "done_when", "room", "parent"],
  approve: ["id", "version", "note"],
  claim: ["id", "version"],
  offer: ["id", "version", "to", "note"],
  checking: ["id", "version", "note", "next_check"],
  verify: ["id", "version", "note"],
  done: ["id", "version", "note"],
  close: ["id", "version", "note"],
  retire: ["id", "version", "note", "parts"],
  release: ["id", "version", "note"],
};

/** The /api/fridge/call handler: owner is the window's kernel-read owner check (the same as the asks' answer and the whisper). */
export function fridgeCallRoute(o: FridgeOpts & { owner: (req: Request) => boolean }) {
  const f = o.fetch ?? fetch;
  return async function call(req: Request): Promise<Response> {
    if (req.method !== "POST") return Response.json({ error: "the fridge's actions are sent, not read here (GET /api/fridge reads it)" }, { status: 405, headers: { allow: "POST" } });
    if (!o.owner(req)) return json({ error: "only the person's own account acts on the fridge from this page" }, 403);
    if (o.elsewhere) return json({ error: "the fridge is still with the talk you use today; it moves here with the talk", elsewhere: true }, 409);
    if (!o.commons) return json({ error: "no Commons is named for this window", unknown: true }, 503);
    const b: any = await req.json().catch(() => null);
    if (!b || typeof b !== "object" || Array.isArray(b)) return json({ error: "send { action, ... }" }, 400);
    const fields = typeof b.action === "string" && Object.hasOwn(FRIDGE_ACTIONS, b.action) ? FRIDGE_ACTIONS[b.action] : null;
    if (!fields) return json({ error: `this page doesn't send "${String(b.action).slice(0, 40)}" to the fridge` }, 400);
    const body: Record<string, unknown> = { action: b.action };
    for (const k of fields) if (b[k] !== undefined) body[k] = b[k];
    let r: Response;
    try {
      r = await f(`${o.commons}/v2/api/house`, {
        method: "POST",
        headers: { authorization: `Bearer ${o.token}`, "x-commons-client": CHAT_CLIENT, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      // Never retried here: a write may have landed with its answer lost, so the page says to refresh before trying again.
      return json({ error: `the Commons didn't answer: ${(e as Error).message}. Refresh before trying again.`, unknown: true }, 503);
    }
    return new Response(await r.text(), { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
  };
}

/** The /api/fridge handler the launcher serves. */
export function fridgeRoute(o: FridgeOpts) {
  const f = o.fetch ?? fetch;
  return async function fridge(req: Request): Promise<Response> {
    if (req.method !== "GET") return readOnly();
    if (o.elsewhere) return json({ ok: true, elsewhere: true, notes: [] });
    if (!o.commons) return json({ ok: false, unknown: true, why: "no Commons is named for this window" }, 503);
    let r: Response;
    try {
      r = await f(`${o.commons}/v2/api/house`, {
        method: "POST",
        headers: { authorization: `Bearer ${o.token}`, "x-commons-client": CHAT_CLIENT, "content-type": "application/json" },
        body: JSON.stringify({ action: "state" }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      return json({ ok: false, unknown: true, why: `the Commons didn't answer: ${(e as Error).message}` }, 503);
    }
    if (r.status === 401 || r.status === 403) return json({ ok: false, why: `the Commons refused: ${r.status}` }, 403);
    if (!r.ok) return json({ ok: false, unknown: true, why: `the Commons answered ${r.status}` }, 503);
    const body: any = await r.json().catch(() => null);
    const tasks: any[] | undefined = body?.tasks ?? body?.result?.tasks; // the state read, bare or under a scene's wrapper
    if (!Array.isArray(tasks)) return json({ ok: false, unknown: true, why: "the Commons' answer had no notes in it" }, 503);
    const notes = tasks
      .filter((t) => t && t.state !== "done")
      .map((t) => ({
        id: String(t.id),
        title: String(t.title ?? ""),
        state: String(t.state ?? ""),
        holder: typeof t.holder === "string" && t.holder ? (t.owner ?? t.holder.split(":")[0]) : null,
        room: t.room ?? null,
        why: t.why ?? null,
        // What the note waits on, as the house said it (waiting_on; awaiting_word, the approvers its unmet needs still want):
        // carried through for "Needs you" when it has the house's shape, and never worked out here.
        waiting_on: t.waiting_on && typeof t.waiting_on.who === "string" && typeof t.waiting_on.what === "string"
          ? { who: t.waiting_on.who, what: t.waiting_on.what } : null,
        awaiting_word: Array.isArray(t.awaiting_word) ? t.awaiting_word.filter((w: unknown) => typeof w === "string") : [],
      }));
    return json({ ok: true, notes });
  };
}

export type AsksOpts = { dir?: string; refused?: string; elsewhere?: boolean; helper?: string };

/** Where the window's asks come from, named the way the talk names them (messaging/engine/src/requests.ts: COMMONS_ASKS, else the
 *  household's store), so one setting points both at one store (the window had its own name, and set to a disposable
 *  house the engine read it and the window read the household's). The window's old name is refused out loud, never quietly dropped. */
export function asksStore(env: Record<string, string | undefined>): AsksOpts {
  if (env.COMMONS_ASKS_DIR !== undefined) return { refused: "COMMONS_ASKS_DIR is retired: name the ask store with COMMONS_ASKS, as the talk does" };
  return { dir: env.COMMONS_ASKS, elsewhere: shelfElsewhere(env) };
}
/** Whether this house's page is told its asks and fridge are still with the talk it hasn't moved to yet. */
export const shelfElsewhere = (env: Record<string, string | undefined>) => env.COMMONS_SHELF_ELSEWHERE === "1";

/** The /api/asks handler the launcher serves. */
export function asksRoute(o: AsksOpts = {}) {
  const dir = o.dir ?? ASKS_DIR;
  return async function asks(req: Request): Promise<Response> {
    if (req.method !== "GET") return readOnly();
    const unknown = (why: string) => json({ ok: false, unknown: true, why }, 503);
    if (o.refused) return unknown(o.refused);
    if (o.elsewhere) return json({ ok: true, elsewhere: true, open: [], answered: [], unreadable: 0 });
    const helper = o.helper ?? ASK_HELPER();
    // No helper named: this house has no asks set up. Still unknown to an older page; `unset` tells a newer one there is nothing to miss.
    if (!helper) return json({ ok: false, unknown: true, unset: true, why: NO_ASK_HELPER }, 503);
    let listing: any;
    try {
      // The machine's own Python and the named helper, the store's folder as its one argument, only the action on stdin (as engine/src/requests.ts).
      const python = findPython();
      if (!python) return unknown(NO_PYTHON);
      const proc = Bun.spawn([...python, "-I", helper, dir], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
      proc.stdin.write(JSON.stringify({ action: "list" })); proc.stdin.end();
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) return unknown(`the ask store's helper stopped (${code})`);
      listing = JSON.parse(out);
    } catch (e) { return unknown(`the ask store didn't answer: ${(e as Error).message}`); }
    if (!listing || listing.error || !Array.isArray(listing.requests)) return unknown(listing?.error ?? `no ask store at ${dir}`);
    // The store has already settled a half-finished move (the further state wins), so "open" here is what truly waits on them.
    // version: the record as they read it, so their answer can say which one it answers (the store refuses a stale one).
    const open = listing.requests
      .filter((r: any) => r?.state === "open" && r.request)
      .sort((x: any, y: any) => String(x.request.at).localeCompare(String(y.request.at)))
      .map((r: any) => ({ id: r.request.id, from: r.request.from, what: r.request.what, why: r.request.why ?? null, kind: r.request.kind ?? null,
        at: r.request.at ?? null, version: typeof r.version === "string" ? r.version : null }));
    return json({ ok: true, open, answered: [], unreadable: Number(listing.unreadable) || 0 });
  };
}

export type AskAnswerOpts = AsksOpts & { owner: (req: Request) => boolean; helper?: string; /** the person whose page this is */ by?: string };

/** The /api/asks/answer handler the launcher serves: their yes or no to one ask, from their own page, through the store's helper. */
export function askAnswerRoute(o: AskAnswerOpts) {
  const dir = o.dir ?? ASKS_DIR;
  return async function answer(req: Request): Promise<Response> {
    if (req.method !== "POST") return Response.json({ ok: false, why: "an answer is sent, not read" }, { status: 405, headers: { allow: "POST" } });
    if (!o.owner(req)) return json({ ok: false, why: "only the person's own account answers their asks" }, 403);
    if (o.refused) return json({ ok: false, unknown: true, why: o.refused }, 503);
    if (o.elsewhere) return json({ ok: false, elsewhere: true, why: "the person's asks are still answered where they answer them today; they move here with the talk" }, 409);
    const b: any = await req.json().catch(() => null);
    const bad = (why: string) => json({ ok: false, why }, 400);
    if (!b || typeof b !== "object" || Array.isArray(b)) return bad("send { id, version, choice }");
    if (typeof b.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(b.id)) return bad("which ask? its id didn't read");
    if (typeof b.version !== "string" || !/^[a-f0-9]{64}$/.test(b.version)) return bad("read the ask before answering it (no version came with this answer)");
    if (b.choice !== "yes" && b.choice !== "no") return bad("the answer is yes or no");
    if (b.note !== undefined && b.note !== null && (typeof b.note !== "string" || b.note.length > 300)) return bad("a note is at most 300 characters");
    const helper = o.helper ?? ASK_HELPER();
    if (!helper) return json({ ok: false, unknown: true, why: NO_ASK_HELPER }, 503);
    let result: any;
    try {
      // The machine's own Python and the named helper, the store's folder as its one argument, only the answer on stdin (as engine/src/requests.ts).
      // The helper records the answer as the person's: who answered is never taken from the body (the helper's own rule, "Never use body-supplied identity").
      const python = findPython();
      if (!python) return json({ ok: false, unknown: true, why: NO_PYTHON }, 503);
      const proc = Bun.spawn([...python, "-I", helper, dir], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
      proc.stdin.write(JSON.stringify({ action: "answer", actor: o.by, id: b.id, version: b.version, choice: b.choice, note: typeof b.note === "string" ? b.note : null }));
      proc.stdin.end();
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) return json({ ok: false, unknown: true, why: `the ask store's helper stopped (${code}); refresh before trying again` }, 503);
      result = JSON.parse(out);
    } catch (e) { return json({ ok: false, unknown: true, why: `the ask store didn't answer: ${(e as Error).message}; refresh before trying again` }, 503); }
    if (result?.error) return json({ ok: false, why: String(result.error) }, Number(result.status) || 503);
    if (!result?.request) return json({ ok: false, unknown: true, why: "the ask store's answer didn't read; refresh to see whether it saved" }, 503);
    return json({ ok: true, id: result.request.id, state: result.state, verdict: result.request.verdict ?? null });
  };
}

/** Unset, the store is in the house's own folder in its home. */
export const WHILE_OUT_DIR = join(homedir(), ".commons", "while-you-were-out");
const EARLIER = 30;
/** owner: whether this call comes from their own account (the window's kernel-read owner check, interaction/caller.ts). Both routes
 *  are theirs alone: the browser's origin guard keeps other sites' pages out, but not another account on this machine. */
export type WhileOutOpts = { store?: string; seen: string; helper?: string; owner: (req: Request) => boolean };

/** Where the lines come from and where their seen mark is kept: COMMONS_WHILE_OUT (the name the household's own command reads too) and
 *  COMMONS_WHILE_OUT_SEEN, else the household's store and a file in the window's own home. */
export function whileOutStore(env: Record<string, string | undefined>): Omit<WhileOutOpts, "owner"> {
  return { store: env.COMMONS_WHILE_OUT, seen: env.COMMONS_WHILE_OUT_SEEN ?? join(env.HOME ?? homedir(), ".commons-while-out-seen.json"), helper: env.COMMONS_WHILE_OUT_HELPER || (shipped("while_out.py") ?? undefined) };
}

/** The /api/while-out and /api/while-out/seen handler the launcher serves. */
export function whileOutRoute(o: WhileOutOpts) {
  const store = o.store ?? WHILE_OUT_DIR, helper = o.helper || null;
  const unknown = (why: string) => json({ ok: false, unknown: true, why }, 503);
  async function lines(): Promise<{ lines: any[]; unreadable: number } | { why: string; unset?: true }> {
    if (!helper) return { why: "no while-you-were-out helper is named here (COMMONS_WHILE_OUT_HELPER)", unset: true };
    try {
      // The machine's own Python and the named helper, the store's folder its one argument (as the asks' helper is called above).
      const python = findPython();
      if (!python) return { why: NO_PYTHON };
      const proc = Bun.spawn([...python, "-I", helper, store], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      const got = JSON.parse(out || "null");
      if (code !== 0 || !got || !Array.isArray(got.lines)) return { why: got?.error ?? `the while-you-were-out helper stopped (${code})` };
      return { lines: got.lines, unreadable: Number(got.unreadable) || 0 };
    } catch (e) { return { why: `the while-you-were-out store didn't answer: ${(e as Error).message}` }; }
  }
  // A missing mark is a first open (nothing seen yet). One that won't read shows everything again rather than hiding anything, and says so once.
  let saidBadMark = false;
  async function seenIds(): Promise<Set<string>> {
    let text: string;
    try { text = await readFile(o.seen, "utf8"); } catch { return new Set(); }
    try { const j = JSON.parse(text); if (Array.isArray(j?.seen)) return new Set(j.seen.filter((x: unknown) => typeof x === "string")); } catch {}
    if (!saidBadMark) { saidBadMark = true; console.error(`while you were out: the seen mark at ${o.seen} won't read; every line shows until they mark them seen again`); }
    return new Set();
  }
  let writing: Promise<unknown> = Promise.resolve();   // one Seen at a time, so two tabs can't drop each other's lines
  return async function whileOut(req: Request, path: string): Promise<Response> {
    if (o.owner(req) !== true) return json({ ok: false, why: "these lines are read and marked seen only from the person's own account on this machine; this caller isn't it" }, 403);
    if (path === "/api/while-out") {
      if (req.method !== "GET") return readOnly();
      const got = await lines();
      if ("why" in got) return got.unset ? json({ ok: false, unknown: true, unset: true, why: got.why }, 503) : unknown(got.why);
      const seen = await seenIds();
      return json({ ok: true, items: got.lines.filter((l) => !seen.has(l.id)), earlier: got.lines.filter((l) => seen.has(l.id)).slice(0, EARLIER), unreadable: got.unreadable });
    }
    if (req.method !== "POST") return Response.json({ ok: false, why: "Seen is a POST of { ids }" }, { status: 405, headers: { allow: "POST" } });
    const body: any = await req.json().catch(() => null);
    if (!Array.isArray(body?.ids) || body.ids.length > 500 || !body.ids.every((x: unknown) => typeof x === "string"))
      return json({ ok: false, why: "Seen wants { ids: [the lines' ids] }" }, 400);
    const got = await lines();
    if ("why" in got) return unknown(got.why);
    const has = new Set(got.lines.map((l) => l.id));
    const done = writing.then(async () => {
      const seen = await seenIds();
      for (const id of body.ids) if (has.has(id)) seen.add(id);
      await mkdir(dirname(o.seen), { recursive: true });
      const tmp = `${o.seen}.${process.pid}.new`;
      await writeFile(tmp, JSON.stringify({ seen: [...seen] }), { mode: 0o600 });
      await rename(tmp, o.seen);
      return seen.size;
    });
    writing = done.catch(() => {});
    try { return json({ ok: true, seen: await done }); }
    catch (e) { return json({ ok: false, why: `their seen mark couldn't be kept: ${(e as Error).message}` }, 500); }
  };
}
