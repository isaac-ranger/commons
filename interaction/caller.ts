/** A sign-in for the one-person window. The starter can issue a link from the house's private
 * world folder. Each window start replaces the link key. Redeeming a link once gives the browser
 * a separate session, never the person's world or chat credential. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LINK_MS = 15 * 60_000, SESSION_MS = 30 * 24 * 60 * 60_000;
const secret = () => randomBytes(32).toString("base64url");
const mac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
const keyFile = (worldDir: string, port: number) => join(worldDir, "window", `links-${port}`);

function makeLink(port: number, key: string, now: number) {
  const ticket = `${now + LINK_MS}.${secret()}`;
  return `http://127.0.0.1:${port}/in/${ticket}.${mac(key, ticket)}`;
}

/** Called by the starter in the local account, once the window is listening. */
export function windowLink(dir: string, port: number): string {
  const key = readFileSync(keyFile(join(dir, "world"), port), "utf8");
  if (!/^[\w-]{43}$/.test(key)) throw new Error("The window has no sign-in key. Start the house again.");
  return makeLink(port, key, Date.now());
}

export const windowHint = 'Run ' + (process.platform === "win32" ? ".\\house" : "./house") + ' and open the link beside “Your own window”.';
const refusal = () => new Response("This link has expired or already opened. " + windowHint, {
  status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
});

/** One instance per running window. Its identity is fixed by the launcher, never by a request. */
export function windowAccess(port: number, name: string, credential: string | undefined, worldDir?: string, now = Date.now) {
  const key = secret(), used = new Map<string, number>();
  const cookie = `commons_window_${port}`;
  // Bind a session to the actual household, person and port. A restart with the same credentials
  // keeps the browser signed in. Replacing the credential or changing people ends the session.
  const sessionKey = mac(credential || key, JSON.stringify(["commons-window-session-v1", port, name]));
  // A host cookie also goes to every other port on that host. Put the window under
  // its own hard-to-guess path, so ordinary requests to other services never carry it.
  const base = "/w/" + mac(sessionKey, "path").slice(0, 24);
  if (worldDir) {
    mkdirSync(join(worldDir, "window"), { recursive: true, mode: 0o700 });
    const target = keyFile(worldDir, port), tmp = target + "." + secret();
    writeFileSync(tmp, key, { flag: "wx", mode: 0o600 });
    renameSync(tmp, target);
  }

  function verify(value: string, signingKey: string) {
    const parsed = /^(\d{1,15})\.([\w-]{43})\.([\w-]{43})$/.exec(value);
    if (!parsed || Number(parsed[1]) <= now()) return false;
    const expected = mac(signingKey, parsed[1] + "." + parsed[2]);
    return timingSafeEqual(Buffer.from(expected), Buffer.from(parsed[3]!));
  }

  function enter(req: Request): Response {
    if (req.method !== "GET") return refusal();
    const ticket = new URL(req.url).pathname.slice("/in/".length);
    if (!verify(ticket, key) || used.has(ticket)) return refusal();
    const t = now();
    for (const [old, expires] of used) if (expires <= t) used.delete(old);
    used.set(ticket, Number(ticket.split(".")[0]));
    const id = `${t + SESSION_MS}.${secret()}`;
    return new Response(null, { status: 302, headers: {
      location: base + "/built/index.html",
      "set-cookie": `${cookie}=${id}.${mac(sessionKey, id)}; HttpOnly; Path=${base}/; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`,
      "referrer-policy": "no-referrer", "cache-control": "no-store",
    } });
  }
  function owner(req: Request): boolean {
    const value = req.headers.get("cookie")?.split(/;\s*/).find(v => v.startsWith(cookie + "="))?.slice(cookie.length + 1);
    return !!value && verify(value, sessionKey);
  }
  return { owner, enter, base, link: () => makeLink(port, key, now()) };
}
