import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { matchesIfNoneMatch, serveStaticFile } from "../static-file.ts";
import { windowApi } from "../window-api.ts";
import { baseHouseAt } from "../base-house.ts";

function withTmp(fn: (dir: string) => Promise<void> | void) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "static-file-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("serves .glb with model/gltf-binary, no-cache, and weak ETag, then 304 on matching If-None-Match", withTmp(async (dir) => {
  const glb = join(dir, "ellis.glb");
  writeFileSync(glb, "glTF-test-payload");

  const r1 = serveStaticFile(new Request("http://127.0.0.1/built/avatars/ellis.glb"), glb);
  expect(r1).not.toBeNull();
  expect(r1!.status).toBe(200);
  expect(r1!.headers.get("content-type")).toBe("model/gltf-binary");
  expect(r1!.headers.get("cache-control")).toBe("no-cache");
  const etag = r1!.headers.get("etag");
  expect(etag).toMatch(/^W\/"[0-9a-z]+-[0-9a-z]+-[0-9a-z]+"$/);
  expect(await r1!.text()).toBe("glTF-test-payload");

  const r2 = serveStaticFile(
    new Request("http://127.0.0.1/built/avatars/ellis.glb", { headers: { "if-none-match": etag! } }),
    glb,
  );
  expect(r2).not.toBeNull();
  expect(r2!.status).toBe(304);
  expect(r2!.headers.get("etag")).toBe(etag);
  expect(r2!.headers.get("cache-control")).toBe("no-cache");
  expect(await r2!.text()).toBe("");

  // door.ts appends set-cookie onto the returned response (200 or 304)
  r2!.headers.append("set-cookie", "door=abc; Path=/; HttpOnly");
  expect(r2!.headers.get("set-cookie")).toContain("door=abc");
}));

test("in-place edit and atomic rename both invalidate the previous ETag", withTmp(async (dir) => {
  const p = join(dir, "bodies.json");
  writeFileSync(p, '{"v":1}');
  const r1 = serveStaticFile(new Request("http://127.0.0.1/bodies.json"), p)!;
  const tag1 = r1.headers.get("etag")!;

  // Atomic replace with identical length — inode changes even if size and ms clock match
  const tmp = join(dir, "bodies.json.tmp");
  writeFileSync(tmp, '{"v":2}');
  renameSync(tmp, p);

  const r2 = serveStaticFile(new Request("http://127.0.0.1/bodies.json", { headers: { "if-none-match": tag1 } }), p)!;
  expect(r2.status).toBe(200);
  expect(r2.headers.get("etag")).not.toBe(tag1);
  expect(await r2.text()).toBe('{"v":2}');

  // In-place edit with different length
  const tag2 = r2.headers.get("etag")!;
  writeFileSync(p, '{"v":3,"extra":true}');
  const r3 = serveStaticFile(new Request("http://127.0.0.1/bodies.json", { headers: { "if-none-match": tag2 } }), p)!;
  expect(r3.status).toBe(200);
  expect(r3.headers.get("etag")).not.toBe(tag2);
  expect(await r3.text()).toBe('{"v":3,"extra":true}');
}));

test("HEAD returns headers + content-length without body, and 304 on matching If-None-Match", withTmp(async (dir) => {
  const p = join(dir, "app.js");
  writeFileSync(p, "export const x = 42;\n");

  const r1 = serveStaticFile(new Request("http://127.0.0.1/app.js", { method: "HEAD" }), p)!;
  expect(r1.status).toBe(200);
  expect(r1.headers.get("content-type")).toBe("text/javascript");
  expect(r1.headers.get("content-length")).toBe(String("export const x = 42;\n".length));
  expect(await r1.text()).toBe("");

  const r2 = serveStaticFile(
    new Request("http://127.0.0.1/app.js", { method: "HEAD", headers: { "if-none-match": r1.headers.get("etag")! } }),
    p,
  )!;
  expect(r2.status).toBe(304);
  expect(await r2.text()).toBe("");
}));

test("If-None-Match handles lists, weak/strong equivalence, wildcard, and ignores POST", withTmp(async (dir) => {
  const p = join(dir, "index.html");
  writeFileSync(p, "<h1>hi</h1>");
  const etag = serveStaticFile(new Request("http://127.0.0.1/index.html"), p)!.headers.get("etag")!;
  const strong = etag.slice(2); // strip leading W/

  expect(matchesIfNoneMatch(`"other", ${etag}`, etag)).toBe(true);
  expect(matchesIfNoneMatch(strong, etag)).toBe(true);
  expect(matchesIfNoneMatch("*", etag)).toBe(true);
  expect(matchesIfNoneMatch('"nope"', etag)).toBe(false);
  expect(matchesIfNoneMatch("", etag)).toBe(false);

  const post = serveStaticFile(
    new Request("http://127.0.0.1/index.html", { method: "POST", headers: { "if-none-match": etag } }),
    p,
  )!;
  expect(post.status).toBe(200);
}));

test("followSymlinks=false rejects symlinks while followSymlinks=true serves them, and directories return null", withTmp(async (dir) => {
  const real = join(dir, "real.json");
  const link = join(dir, "link.json");
  writeFileSync(real, "{}");
  symlinkSync(real, link);

  expect(serveStaticFile(new Request("http://127.0.0.1/link.json"), link, { followSymlinks: false })).toBeNull();
  const ok = serveStaticFile(new Request("http://127.0.0.1/link.json"), link, { followSymlinks: true });
  expect(ok).not.toBeNull();
  expect(ok!.status).toBe(200);

  expect(serveStaticFile(new Request("http://127.0.0.1/"), dir, { followSymlinks: true })).toBeNull();
  expect(serveStaticFile(new Request("http://127.0.0.1/missing"), join(dir, "missing"))).toBeNull();
}));

test("windowApi serves built avatar .glb with ETag and 304 on repeat request", withTmp(async (dir) => {
  const web = join(dir, "web");
  mkdirSync(join(web, "built", "avatars"), { recursive: true });
  writeFileSync(join(web, "built", "avatars", "wren.glb"), "glTF-wren-bytes");

  const root = join(import.meta.dir, "..", "..");
  const handle = windowApi({
    walks: baseHouseAt(root).walks,
    layout: join(root, "godot", "data", "house_layout.json"),
    web,
    live: join(dir, "live"),
    now: () => 0,
    backend: { ask: async () => ({ ok: false, why: "unused" }), listen: () => () => {} },
  });

  const path = "/built/avatars/wren.glb";
  const r1 = await handle(path, new Request("http://127.0.0.1" + path));
  expect(r1.status).toBe(200);
  expect(r1.headers.get("content-type")).toBe("model/gltf-binary");
  expect(r1.headers.get("cache-control")).toBe("no-cache");
  const etag = r1.headers.get("etag");
  expect(etag).toBeTruthy();
  expect(await r1.text()).toBe("glTF-wren-bytes");

  const r2 = await handle(path, new Request("http://127.0.0.1" + path, { headers: { "if-none-match": etag! } }));
  expect(r2.status).toBe(304);
  expect(r2.headers.get("etag")).toBe(etag);
  expect(await r2.text()).toBe("");
}));
