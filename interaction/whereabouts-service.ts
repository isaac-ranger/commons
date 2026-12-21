/**
 * The world's own keeper of where we are (on foot). One process, the only writer of the store,
 * which it holds at 0600 under its own account, so no seat can edit where anyone is by editing a file. You talk to it over a
 * local socket, and the kernel tells it who you are (peer.ts): there's no name to type and no token to hand out or lose. The
 * rules are the same Rules the stand-in runs; only who is trusted for the name changes.
 *
 *   bun interaction/whereabouts-service.ts --socket <path> --store <file> [--walks <dir>] [--homes <file>] [--attach <module>]
 *
 * --attach names a module whose default export is called once with the keeper's Rules, before it listens: that's where the
 * world's watchers hang (wear on onStep, air on afterStep, marks), so on the real store nothing can walk around them either.
 * It may return more of the world's acts: `ops` (one answer each, given the kernel's name for the caller, never a name from the
 * request) and `holds` (given the kernel's name and the open connection, which the keeper then leaves open: how a seat
 * listens). The keeper never imports what those are; the attach module wires them.
 * (startService built bare Rules, so the real store had no wear, no air, no marks.)
 *
 * One request per connection, one JSON line each way; a held connection (listen) takes no more requests once it's held. Every answer is about the caller, from where the caller is: there is no
 * request that names another walker or a place you aren't at, except `awake`, which is names only (the lamp's notice).
 *
 * Not installed: running it for real is a new always-running process under its own account, which is the person's to say yes to.
 * Until then it runs in tests, under whoever runs them.
 */
import { baseHouse } from "./base-house.ts";
import net from "node:net";
import { chmodSync, existsSync, lstatSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { Rules, type Spot, type Where } from "./whereabouts.ts";
import { accountName, peerUid } from "./peer.ts";

/** files: what the attached world keeps on disk (its marks), so the keeper holds their folders to the same rule as its store's. */
/** close: let go of whatever it holds (KeeperReach.closeAll), when the keeper goes down. */
export type Attached = { ops?: Record<string, (name: string, req: any) => any>; holds?: Record<string, (name: string, sock: net.Socket) => void>; files?: string[]; close?: () => void };
export type ServiceOpts = {
  socket: string; store: string; walks: string; homes?: string; now?: () => number; passwd?: string; attach?: (rules: Rules) => Attached | void;
  /** Tests only, never from the command line: who a request is from, given the kernel's uid and the request. Without it, the
   *  kernel's account name, which is the only naming that's verified; with it, whoami says verified: false. */
  identify?: (uid: number | null, req: any) => string | null;
  /** How long a connection has to finish its one request line before it's let go (default 5 s, the asker's own wait). */
  requestMs?: number;
};
const OWN = new Set(["whoami", "look", "where", "company", "nearby", "calls", "awake", "step", "notice", "stir", "settle", "close", "open", "call", "answer"]);

const isSpot = (s: any): s is Spot => s && typeof s.room === "string" && typeof s.place === "string";
const isWhere = (w: any): w is Where => w && isSpot(w.at) && Number.isInteger(w.rev);

/** One request from one verified account. Pure apart from the store: the socket handling is below. */
export function answer(rules: Rules, name: string | null, req: any, more: Attached = {}, verified = true): any {
  if (!name) return { ok: false, why: "the world can't tell who you are, so it won't act for you" };
  const op = typeof req?.op === "string" ? req.op : "";
  if (!OWN.has(op) && more.ops && Object.hasOwn(more.ops, op)) return more.ops[op](name, req);
  switch (req?.op) {
    case "whoami": return { ok: true, name, verified };
    case "where": return { ok: true, where: rules.where(name) };
    case "company": return { ok: true, company: rules.company(name) };
    case "nearby": return { ok: true, nearby: rules.nearby(name) };
    case "calls": return { ok: true, calls: rules.calls(name) };
    case "look": return { ok: true, look: rules.look(name) };
    case "awake": return { ok: true, names: rules.awake() };
    case "step":
      if (!isWhere(req.from) || !isSpot(req.to)) return { ok: false, why: "a step needs from (a where) and to (a place)" };
      return rules.step(name, req.from, req.to, { quiet: !!req.quiet });
    case "notice": return isWhere(req.from) ? rules.notice(name, req.from) : { ok: false, why: "notice needs from (a where)" };
    case "settle": { const r = rules.settle(name, typeof req.before === "string" ? req.before : undefined); return r.ok ? { ok: true } : { ok: false, why: r.why }; } // the talk's word that this one's seat has stopped listening where it stands: asleep there
    case "stir": { const r = rules.stir(name, typeof req.at === "string" ? req.at : undefined); return r.ok ? { ok: true } : { ok: false, why: r.why }; } // the talk's word that this one just spoke: awake, where they stand
    case "close": return isWhere(req.from) ? rules.close(name, req.from) : { ok: false, why: "close needs from (a where)" };
    case "open": return isWhere(req.from) ? rules.open(name, req.from) : { ok: false, why: "open needs from (a where)" };
    case "call":
      if (typeof req.name !== "string") return { ok: false, why: "call whom?" };
      return rules.call(name, req.name, req.ttlMin === undefined ? {} : { ttlMin: Number(req.ttlMin) });
    case "answer": return typeof req.id === "string" ? rules.answer(name, req.id) : { ok: false, why: "answer which call?" };
    default: return { ok: false, why: `there's no "${req?.op}" here` };
  }
}

/**
 * Why `file` isn't safe to keep, or null if it is. 0600 guards a file, not its folder: whoever can write
 * the folder can rename their own file over the keeper's, or take its socket away. So the folder must be the keeper's and
 * writable by no one else, and so must every folder above it, unless that one is root's or sticky (as /tmp is, where nobody
 * can rename what isn't theirs). An existing file (not the socket) must be the keeper's and 0600. The mode bits are the
 * truth here even under ACLs: an ACL's group bits are its mask, which caps every named entry.
 */
export function unsafeToKeep(file: string, uid?: number): string | null {
  if (process.platform === "win32") return unsafeToKeepOnWindows(file);
  uid ??= process.getuid!();
  const others = (mode: number) => (mode & 0o022) !== 0;
  if (existsSync(file)) {
    const f = lstatSync(file);
    if (f.isSymbolicLink()) return `${file} is a link, and the keeper keeps only its own files`;
    if (!f.isSocket() && (f.uid !== uid || others(f.mode))) return `${file} could be written by someone other than the keeper`;
    if (!f.isSocket() && (f.mode & 0o077) !== 0) return `${file} could be read by someone other than the keeper: it's 0600 or nothing`; // until the first write
  }
  let dir: string;
  try { dir = realpathSync(dirname(file)); } catch { return `${dirname(file)} isn't there to keep anything in`; }
  const own = statSync(dir);
  if (own.uid !== uid || others(own.mode)) return `${dir}, which holds ${file}, could be written by someone other than the keeper`;
  for (let up = dirname(dir); ; up = dirname(up)) {
    const d = statSync(up);
    if ((d.uid !== uid && d.uid !== 0) || (others(d.mode) && !(d.mode & 0o1000))) return `${up}, above ${file}, could be written by someone other than the keeper`;
    if (up === dirname(up)) return null;
  }
}

/**
 * The same question on Windows, which has neither mode bits nor user ids to read. A profile folder (C:\Users\<you>) is kept to its
 * owner, SYSTEM and the Administrators by default, so the house keeps its state only inside the person's own profile, in folders
 * that are not links. What this cannot see is an access list someone has widened by hand.
 */
export function unsafeToKeepOnWindows(file: string, profile = process.env["USERPROFILE"] ?? ""): string | null {
  if (!profile) return `${file}: this account has no profile folder (USERPROFILE) to keep the house in`;
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) return `${file} is a link, and the keeper keeps only its own files`;
  let dir: string, home: string;
  try { dir = realpathSync.native(dirname(file)); } catch { return `${dirname(file)} isn't there to keep anything in`; }
  try { home = realpathSync.native(profile); } catch { return `your profile folder (${profile}) isn't there`; }
  const d = dir.toLowerCase(), h = home.toLowerCase();
  if (d !== h && !d.startsWith(h.endsWith(sep) ? h : h + sep)) {
    return `${dir}, which holds ${file}, isn't inside your own profile folder (${home}), the one place Windows keeps to you alone by default`;
  }
  return null;
}

export function startService(o: ServiceOpts): { rules: Rules; close: () => Promise<void> } {
  const refuse = (files: string[]) => {
    for (const f of files) { const why = unsafeToKeep(f); if (why) throw new Error(`the keeper won't keep the world here: ${why}`); }
  };
  refuse([o.store, o.socket]);
  const rules = new Rules(o.store, o.walks, o.now ?? Date.now, o.homes, 0o600);
  const more: Attached = o.attach?.(rules) || {};
  refuse(more.files ?? []);
  const verified = !o.identify;
  const identify = o.identify ?? ((uid: number | null) => uid === null ? null : accountName(uid, o.passwd));
  if (existsSync(o.socket)) unlinkSync(o.socket);
  const open = new Set<net.Socket>();
  const server = net.createServer((sock: any) => {
    const uid = peerUid(sock); // read once, at the connection, before anything the caller sends
    let buf = "";
    let held = false; // a held connection is an ear: once it's listening, nothing sent down it is a request
    open.add(sock);
    // A connection that never finishes its line is let go: one request, a few seconds to send it.
    const slow = setTimeout(() => { if (!held) sock.destroy(); }, o.requestMs ?? 5000);
    sock.on("close", () => { clearTimeout(slow); open.delete(sock); });
    sock.setEncoding("utf8");
    sock.on("data", (chunk: string) => {
      if (held) return;
      buf += chunk;
      if (buf.length > 4096) { sock.end(JSON.stringify({ ok: false, why: "too long" }) + "\n"); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      let reply: any;
      let req: any;
      try { req = JSON.parse(buf.slice(0, nl)); } catch (e) { sock.end(JSON.stringify({ ok: false, why: `the world couldn't read that: ${(e as Error).message}` }) + "\n"); return; }
      buf = "";
      const name = identify(uid, req);
      if (name && typeof req?.op === "string" && !OWN.has(req.op) && more.holds && Object.hasOwn(more.holds, req.op)) { held = true; clearTimeout(slow); more.holds[req.op](name, sock); return; }
      try { reply = answer(rules, name, req, more, verified); }
      catch (e) { reply = { ok: false, why: `the world couldn't read that: ${(e as Error).message}` }; }
      sock.end(JSON.stringify(reply) + "\n");
    });
    sock.on("error", () => {});
  });
  server.listen(o.socket, () => chmodSync(o.socket, 0o666)); // anyone on the machine may ask; the kernel says who's asking
  // Going down lets go of everyone, held ears too, so their seats notice and come back; without it close would wait on them forever.
  return { rules, close: () => new Promise((r) => { server.close(() => r()); more.close?.(); for (const s of open) s.destroy(); }) };
}

if (import.meta.main) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const socket = arg("--socket"), store = arg("--store");
  if (!socket || !store) { console.error("usage: whereabouts-service.ts --socket <path> --store <file> [--walks <dir>] [--homes <file>]"); process.exit(2); }
  const attachPath = arg("--attach");
  const attach = attachPath ? (await import(attachPath)).default : undefined;
  if (attachPath && typeof attach !== "function") { console.error(`whereabouts: ${attachPath} has no default export to attach`); process.exit(2); }
  try { startService({ socket, store, walks: arg("--walks") ?? baseHouse().walks, homes: arg("--homes"), attach }); }
  catch (e) { console.error(`whereabouts: ${(e as Error).message}`); process.exit(2); }
  console.log(`whereabouts: keeping where we are at ${store}, listening on ${socket}`);
}
