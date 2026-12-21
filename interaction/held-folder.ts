// A folder held for reading, so that a path swapped for a link after the check is never followed.
//
// On Linux the kernel can say what an open descriptor is (/proc/self/fd/N). There the folder is opened once without following a
// link, the kernel is asked where the opened thing really is, and everything under it is reached through that held descriptor.
// A Mac and Windows have no such handle. There the same promises are kept by identity: the folder's path must already be its
// own real path (no link anywhere in it, when `exact`), and whatever is opened is checked after opening to be the very file the
// path names (its device and inode), inside a folder that is still the one first checked. That narrows a swap to the moment
// between two checks rather than closing it; on a machine one person uses, there is nobody else to make one.
import { closeSync, constants, existsSync, fstatSync, lstatSync, opendirSync, openSync, readlinkSync, realpathSync, type Dir, type Stats } from "node:fs";
import { join, resolve } from "node:path";

/** Whether this machine can be asked what an open descriptor is. COMMONS_HELD_BY_IDENTITY=1 takes the Mac and Windows way on
 *  Linux too, so the tests can walk it here. */
export const byKernel = (): boolean => process.env["COMMONS_HELD_BY_IDENTITY"] !== "1" && existsSync("/proc/self/fd");

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const DIRECTORY = constants.O_DIRECTORY ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

/** `exact`: the folder must be at exactly the path asked for, with no link anywhere above it (shown files, cards). Without it,
 *  only the folder itself must not be a link (the asks' answered/, as it always was). */
export type Held = { real: string; via: string; fd: number | null; dev: number; ino: number; exact: boolean };

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The folder at `path` (resolve only tidies the words; it asks the disk nothing), held; null if it is missing, isn't a folder,
 *  or is reached through a link. Let it go with `letGo`. */
export function holdFolder(path: string, { exact = true } = {}): Held | null {
  const real = resolve(path);
  if (byKernel()) {
    let fd: number | undefined;
    try {
      fd = openSync(real, constants.O_RDONLY | DIRECTORY | NOFOLLOW);
      const st = fstatSync(fd);
      if (!st.isDirectory() || (exact && readlinkSync(`/proc/self/fd/${fd}`) !== real)) { closeSync(fd); return null; }
      return { real, via: `/proc/self/fd/${fd}`, fd, dev: st.dev, ino: st.ino, exact };
    } catch { if (fd !== undefined) try { closeSync(fd); } catch {} return null; }
  }
  try {
    const st = lstatSync(real);
    if (st.isSymbolicLink() || !st.isDirectory() || (exact && !samePath(realpathSync.native(real), real))) return null;
    return { real, via: real, fd: null, dev: st.dev, ino: st.ino, exact };
  } catch { return null; }
}

export function letGo(h: Held): void { if (h.fd !== null) try { closeSync(h.fd); } catch {} }

/** Whether the held folder is still the one first checked. Where the kernel holds it, it can't be anything else. */
export function stillHeld(h: Held): boolean {
  if (h.fd !== null) return true;
  try { const st = lstatSync(h.real); return !st.isSymbolicLink() && st.isDirectory() && st.dev === h.dev && st.ino === h.ino; }
  catch { return false; }
}

/** One entry of a held folder, opened without following a link and without waiting on a pipe: its descriptor and what the opened
 *  thing is, or null. The caller judges what it is (a plain file, its size) and closes the descriptor. */
export function openIn(h: Held, name: string): { fd: number; st: Stats } | null {
  if (!name || name === "." || name === ".." || /[/\\]/.test(name)) return null;
  const path = join(h.real, name);
  const flags = constants.O_RDONLY | NOFOLLOW | NONBLOCK;
  let fd: number | undefined;
  try {
    if (h.fd !== null) {
      fd = openSync(`${h.via}/${name}`, flags);
      const st = fstatSync(fd);
      if (h.exact && readlinkSync(`/proc/self/fd/${fd}`) !== path) { closeSync(fd); return null; }
      return { fd, st };
    }
    const named = lstatSync(path);
    if (named.isSymbolicLink()) return null;
    fd = openSync(path, flags);
    const st = fstatSync(fd);
    if (st.dev !== named.dev || st.ino !== named.ino || !stillHeld(h) || (h.exact && !samePath(realpathSync.native(path), path))) {
      closeSync(fd); return null;
    }
    return { fd, st };
  } catch { if (fd !== undefined) try { closeSync(fd); } catch {} return null; }
}

/** The held folder's entries, to read a stretch at a time. */
export function listIn(h: Held): Dir | null {
  try { const d = opendirSync(h.via); if (stillHeld(h)) return d; d.closeSync(); return null; } catch { return null; }
}
