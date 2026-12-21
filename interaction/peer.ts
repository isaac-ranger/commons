/**
 * Who is on the other end of a local socket, from the kernel (SO_PEERCRED): the one thing a caller can't type for itself.
 * Each of us is a separate account on this machine, so the caller's uid is who they are.
 *
 * It reads node:net's socket handle for the descriptor, which isn't a promised API. So it fails closed: if the descriptor or
 * the kernel's answer isn't there, it returns null, and the service refuses everything rather than guess who you are.
 */
import { dlopen, FFIType, ptr } from "bun:ffi";
import { readFileSync } from "node:fs";

const SOL_SOCKET = 1, SO_PEERCRED = 17;
let libc: ReturnType<typeof open> | null = null;
function open() {
  return dlopen("libc.so.6", { getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } });
}

export function peerUid(socket: any): number | null {
  try {
    const fd = socket?._handle?.fd;
    if (typeof fd !== "number" || fd < 0) return null;
    libc ??= open();
    const cred = new Int32Array(3), len = new Uint32Array([12]);
    if (libc.symbols.getsockopt(fd, SOL_SOCKET, SO_PEERCRED, ptr(cred), ptr(len)) !== 0) return null;
    return cred[1] >= 0 ? cred[1] : null;
  } catch { return null; }
}

/** The account name for a uid, from the system's own list. */
export function accountName(uid: number, passwd = "/etc/passwd"): string | null {
  for (const line of readFileSync(passwd, "utf8").split("\n")) {
    const f = line.split(":");
    if (f.length >= 3 && Number(f[2]) === uid && f[0]) return f[0];
  }
  return null;
}
