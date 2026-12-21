/**
 * Reach on the real store: a listener is a connection the keeper holds open, and telling is one line down it. The kernel said who
 * the connection belongs to before it got here, so a seat can only ever hear what's told to it. Nobody holding means it's gone.
 */
import type { Heard, Reach } from "./reach.ts";

type Line = { write(line: string): unknown; on?(event: string, fn: () => void): unknown; destroyed?: boolean; destroy?(): unknown };

const MAX_EARS = 8;

export class KeeperReach implements Reach {
  private holders = new Map<string, Set<Line>>();

  /** Keep this connection as one of `name`'s ears until it drops. */
  hold(name: string, sock: Line): void {
    const set = this.holders.get(name) ?? new Set<Line>();
    this.holders.set(name, set);
    set.add(sock);
    if (set.size > MAX_EARS) { const oldest = set.values().next().value!; set.delete(oldest); oldest.destroy?.(); } // a looping seat can't hold the keeper open
    const gone = () => { set.delete(sock); };
    sock.on?.("close", gone);
    sock.on?.("error", gone);
  }

  tell(name: string, event: Heard): { delivered: boolean } {
    const set = this.holders.get(name);
    if (!set) return { delivered: false };
    let delivered = false;
    for (const sock of [...set]) {
      if (sock.destroyed) { set.delete(sock); continue; }
      try { sock.write(`${JSON.stringify(event)}\n`); delivered = true; } catch { set.delete(sock); }
    }
    return { delivered };
  }

  /** In the keeper's own process, for anything that wants to hear without a connection. */
  listen(name: string, heard: (event: Heard) => void): () => void {
    const ear: Line = { write: (line) => heard(JSON.parse(line)) };
    this.hold(name, ear);
    return () => { this.holders.get(name)?.delete(ear); };
  }

  /** A keeper going down lets go of everyone, so their seats notice and come back. */
  closeAll(): void {
    for (const set of this.holders.values()) for (const sock of set) sock.destroy?.();
    this.holders.clear();
  }
}
