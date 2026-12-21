/**
 * Static web files with weak ETag revalidation (`cache-control: no-cache` + `If-None-Match` -> `304 Not Modified`).
 *
 * Shared by the visitor door (`tools/door.ts`), the person's window (`tools/window.ts`), and `interaction/window-api.ts`
 * so a browser always revalidates work-in-progress files while skipping multi-megabyte `.glb` transfers on reload
 * when nothing on disk changed.
 */
import { lstatSync, statSync, type BigIntStats } from "node:fs";
import { extname } from "node:path";

export const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".ktx2": "image/ktx2",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Weak ETag from inode, byte size, and nanosecond mtime (changes on in-place edits and atomic renames alike). */
export function etagFor(st: Pick<BigIntStats, "ino" | "size" | "mtimeNs">): string {
  return `W/"${st.ino.toString(36)}-${st.size.toString(36)}-${st.mtimeNs.toString(36)}"`;
}

const stripWeak = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);

/** RFC 9110 §13.1.2 weak comparison for `If-None-Match` (`*` or comma-separated list). */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (!trimmed) return false;
  if (trimmed === "*") return true;
  const want = stripWeak(etag);
  for (const part of trimmed.split(",")) {
    const t = part.trim();
    if (t && stripWeak(t) === want) return true;
  }
  return false;
}

export function contentTypeFor(filePath: string): string {
  return STATIC_TYPES[extname(filePath).toLowerCase()] ?? (Bun.file(filePath).type || "application/octet-stream");
}

/**
 * Serve one verified path on disk, or `null` if it is missing / not a regular file (respecting `followSymlinks`).
 * Callers remain responsible for keeping `filePath` inside their allowed root directory.
 */
export function serveStaticFile(
  req: Request,
  filePath: string,
  opts: { followSymlinks?: boolean } = {},
): Response | null {
  let st: BigIntStats;
  try {
    st = opts.followSymlinks ? statSync(filePath, { bigint: true }) : lstatSync(filePath, { bigint: true });
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const etag = etagFor(st);
  const canRevalidate = req.method === "GET" || req.method === "HEAD";
  if (canRevalidate && matchesIfNoneMatch(req.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: { etag, "cache-control": "no-cache" } });
  }
  const type = contentTypeFor(filePath);
  if (req.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: { "content-type": type, "content-length": st.size.toString(), etag, "cache-control": "no-cache" },
    });
  }
  return new Response(Bun.file(filePath), {
    headers: { "content-type": type, etag, "cache-control": "no-cache" },
  });
}
