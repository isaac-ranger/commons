/**
 * An agent's half of the household's papers: the fridge, a question for a person, a line for when they come back, a card for a
 * message. The talk keeps them and says who may do what (messaging/engine/src/papers.ts, requests.ts, house.ts); this puts an
 * agent's words into its calls, and its answers into words.
 */
import { readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";

type Args = Record<string, unknown>;
type Said = { ok: boolean; text: string; facts: Record<string, unknown> };
type Call = (tool: string, body: Args) => Promise<any>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const refused = (why: string): Said => ({ ok: false, text: `Refused: ${why}`, facts: { ok: false, why } });
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };
const MOST = 2 * 1024 * 1024;

export async function paperTool(tool: string, a: Args, call: Call): Promise<Said> {
  try {
    if (tool === "house.fridge") return await fridge(a, call);
    if (tool === "house.ask") return await ask(a, call);
    if (tool === "house.tell") {
      const kept = await call("tell", { line: a.line, ...(str(a.link) ? { link: str(a.link) } : {}) });
      return { ok: true, text: `Kept for when they're back: “${kept.line}”`, facts: { ok: true, ...kept } };
    }
    return await card(a, call);
  } catch (e) {
    const status = (e as { status?: unknown }).status;
    const why = e instanceof Error ? e.message : String(e);
    // A reason from the talk is a no. Anything else may have been kept, and saying "not done" would invite a second one.
    return typeof status === "number" && status >= 400 && status < 500 ? refused(why)
      : { ok: false, text: `The house didn't answer, so it isn't known whether that was kept. Look before trying again. (${why})`, facts: { ok: false, unknown: true, why } };
  }
}

/** One note, on one line. */
const noteLine = (n: any) => `  ${n.id}  ${n.title}${n.room ? ` · ${n.room}` : ""} · ${n.state}${n.holder ? `, ${String(n.holder).split(":")[0]} has it` : ""}`;

async function fridge(a: Args, call: Call): Promise<Said> {
  const verbs = (["note", "title", "take", "finish", "release"] as const).filter((k) => str(a[k]));
  if (verbs.length > 1) return refused(`one thing at a time: ${verbs.join(" or ")}.`);
  const verb = verbs[0], did = str(a.did);
  if (!verb) {
    const st = await call("house", { action: "state" });
    const notes = ((st.tasks ?? []) as any[]).filter((n) => n.state !== "done");
    return { ok: true, text: notes.length ? `On the fridge:\n${notes.map(noteLine).join("\n")}` : "The fridge is bare: nothing needs doing.", facts: { ok: true, notes } };
  }
  if (verb === "title") {
    if (!str(a.why)) return refused("a note needs its why: the house keeps the reason with the work.");
    const n = await call("house", { action: "create", title: str(a.title), why: str(a.why), 
      // The house wants a first step and a finish for every note. With none said, they are its own words for a small job.
      next_action: str(a.next_action) ?? str(a.title), done_when: str(a.done_when) ?? "Closed with a line saying how it went." });
    return { ok: true, text: `On the fridge, for whoever chooses it:\n${noteLine(n.note ?? n)}`, facts: { ok: true, note: n.note ?? n } };
  }
  const id = str(a[verb])!, got = await call("house", { action: "get", id }), n = got.task;
  if (verb === "note") {
    const trail = (got.events ?? []) as any[];
    const lines = [noteLine(n), n.why && `  why: ${n.why}`, n.next_action && `  next: ${n.next_action}`, n.done_when && `  done when: ${n.done_when}`,
      ...trail.map((h) => `  · ${h.actor}, ${h.action}${h.note ? `: ${h.note}` : ""}`)];
    return { ok: true, text: lines.filter(Boolean).join("\n"), facts: { ok: true, note: n } };
  }
  if (verb === "take") {
    const r = await call("house", { action: "quick", id, routine: true });
    return { ok: true, text: `You have it:\n${noteLine(r.note ?? r)}`, facts: { ok: true, note: r.note ?? r } };
  }
  if (!did) return refused(verb === "finish" ? "say what you did, in `did`: the house keeps it with the note." : "say why you're putting it back, in `did`.");
  // A small job closes in one line. Any other goes the way the page's own "Mark done" does (messaging/engine/web/fridge.js): being
  // checked, checked, done, each step on the version the last one gave back, so a note someone else changed stops it there.
  let r = n;
  for (const action of verb === "release" ? ["release"] : n.quick ? ["close"] : n.state === "checking" ? ["verify", "done"] : ["checking", "verify", "done"]) {
    const said = await call("house", { action, id, version: r.version, note: did, ...(action === "checking" ? { next_check: Math.floor(Date.now() / 1000) } : {}) });
    r = said.task ?? said.note ?? said;
  }
  return { ok: true, text: `${verb === "finish" ? "Done" : "Back on the fridge"}:\n${noteLine(r.note ?? r)}`, facts: { ok: true, note: r.note ?? r } };
}

async function ask(a: Args, call: Call): Promise<Said> {
  if (str(a.read)) { const r = await call("requests", { action: "ack", id: str(a.read) }); return { ok: true, text: `Filed away: “${r.request.what}”`, facts: { ok: true, ...r } }; }
  if (str(a.take_back)) { const r = await call("requests", { action: "withdraw", id: str(a.take_back), note: str(a.why) ?? null }); return { ok: true, text: `Taken back: “${r.request.what}”`, facts: { ok: true, ...r } }; }
  if (str(a.what)) {
    const r = await call("requests", { action: "ask", what: str(a.what), why: str(a.why) ?? null });
    return { ok: true, text: `Asked: “${r.request.what}”\nIt's on their page until they answer. Look for the answer with house.ask and nothing else. Its id is ${r.request.id}.`, facts: { ok: true, ...r } };
  }
  const m = await call("requests", { action: "mine" }), lines: string[] = [];
  for (const r of m.answered) lines.push(`  ${r.request.verdict.choice === "yes" ? "Yes" : "No"}, from ${r.request.verdict.by}: “${r.request.what}”${r.request.verdict.note ? `\n    They added: ${r.request.verdict.note}` : ""}\n    File it away with read: ${r.request.id}`);
  for (const r of m.open) lines.push(`  Not answered yet: “${r.request.what}” (${r.request.id})`);
  return { ok: true, text: lines.length ? `Your questions:\n${lines.join("\n")}` : "You have no questions waiting.", facts: { ok: true, ...m } };
}

async function card(a: Args, call: Call): Promise<Said> {
  const body: Args = { name: a.name, title: a.title, ...(str(a.text) ? { text: str(a.text) } : {}) }, path = str(a.image);
  if (path) {
    const type = TYPES[extname(path).toLowerCase()];
    if (!type) return refused("a card's picture is a .png, .jpg, .webp or .svg.");
    if (!str(a.caption)) return refused("a picture needs a caption: what it shows, for anyone who can't see it.");
    let bytes: Buffer;
    try {
      const st = statSync(path);
      if (!st.isFile()) return refused(`${basename(path)} isn't a file.`);
      if (st.size > MOST) return refused(`${basename(path)} is ${(st.size / 1048576).toFixed(1)} MB, and a card holds under 2 MB. Make it smaller first.`);
      bytes = readFileSync(path);
    } catch { return refused(`there's no picture to read at ${path}.`); }
    Object.assign(body, { image: { type, data: bytes.toString("base64") }, caption: str(a.caption) });
  }
  const r = await call("card", body);
  return { ok: true, text: `The card is ready. Say this line in a message, and it's drawn there:\n${r.say}`, facts: { ok: true, ...r } };
}
