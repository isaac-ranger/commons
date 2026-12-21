import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { windowAccess, windowLink } from "../caller.ts";

const root = join(import.meta.dir, "..", "..");
const probe = "/api/fixture-owner-action";

async function fixture(run: (url: string, upstream: string[], link: string) => Promise<void>) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "window-owner-boundary-")));
  const web = join(scratch, "web");
  const cards = join(scratch, "cards");
  const shown = join(scratch, "shown");
  mkdirSync(web);
  mkdirSync(cards);
  mkdirSync(shown);
  const shownId = "a".repeat(20);
  mkdirSync(join(shown, shownId));
  writeFileSync(join(web, "index.html"), "<title>Fixture window</title>");
  writeFileSync(join(web, "style.css"), "/* Fixture style */");
  writeFileSync(join(cards, "fixture.json"), "[]");
  writeFileSync(join(shown, shownId, "00-fixture.txt"), "A deliberately shared fixture.");
  const upstream: string[] = [];
  const standin = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      upstream.push(req.method + " " + new URL(req.url).pathname);
      return Response.json({ ok: true });
    },
  });
  const env = {
    PATH: process.env.PATH!,
    WINDOW_CHILD: "1",
    WINDOW_AS: "fixture-owner",
    COMMONS_WORLD_URL: standin.url.origin,
    COMMONS_CHAT_URL: standin.url.origin,
    COMMONS_WORLD_TOKEN: "fixture-token",
    COMMONS_WORLD_TOKENS: join(scratch, "world", "tokens.json"),
    COMMONS_CARDS_DIR: cards,
    COMMONS_SHOWN_DIR: shown,
    VISIT_LIVE: scratch,
  };
  const page = Bun.spawn([process.execPath, join(root, "tools", "window.ts"), "--port", "0", "--page", scratch], {
    env, stdout: "pipe", stderr: "pipe",
  });
  try {
    const reader = page.stdout.getReader();
    const read = await reader.read();
    reader.releaseLock();
    const url = new TextDecoder().decode(read.value).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!url) throw new Error("Fixture window did not start.");
    const link = windowLink(scratch, new URL(url).port ? Number(new URL(url).port) : 80);
    await run(url, upstream, link);
  } finally {
    page.kill();
    await page.exited;
    standin.stop(true);
    rmSync(scratch, { recursive: true, force: true });
  }
}

test("the window permits its owner to use the world API", async () => {
  await fixture(async (url, upstream, link) => {
    const opened = await fetch(link, { redirect: "manual" });
    expect(opened.status).toBe(302);
    const page = new URL(opened.headers.get("location")!, link);
    expect(page.pathname).toMatch(/^\/w\/[\w-]{24}\/built\/index\.html$/);
    const root = new URL("../", page);
    const header = opened.headers.get("set-cookie")!;
    expect(header).toContain("Path=" + root.pathname + ";");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).not.toContain("fixture-token");
    const headers = { cookie: header.split(";")[0]! };
    const second = await fetch(link, { redirect: "manual" });
    expect(second.status).toBe(403);
    expect(second.headers.get("set-cookie")).toBeNull();
    const me = new URL("api/me", root), action = new URL(probe.slice(1), root);
    expect(me.origin).toBe(url);
    expect((await fetch(me)).status).toBe(403);
    expect((await fetch(me, { headers })).status).toBe(200);
    expect((await fetch(action, { method: "POST", headers })).status).toBe(200);
    const offsite = await fetch(action, { method: "POST", headers: { ...headers, origin: "https://another.example" } });
    expect(offsite.status).toBe(403);
    expect(upstream).toEqual(["GET /v3/window/api/me", "POST /v3/window" + probe]);
  });
});

test("the owner API refuses a non-owner before forwarding a read or a write", async () => {
  await fixture(async (url, upstream) => {
    for (const path of ["/", "/built/index.html", "/thin/index.html", "/lake/index.html"]) {
      const r = await fetch(url + path);
      expect(r.status).toBe(403);
      expect(await r.text()).toContain("Your own window");
    }
    const read = await fetch(url + "/api/me");
    const write = await fetch(url + probe, { method: "POST" });
    expect((await fetch(url + "/api/events")).status).toBe(403);
    expect((await fetch(url + "/api/chat")).status).toBe(403);
    expect([read.status, write.status, upstream.length]).toEqual([403, 403, 0]);
  });
});

test("static pages and deliberately shared artifacts keep their links", async () => {
  await fixture(async (url, upstream) => {
    const page = await fetch(url + "/style.css");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Fixture style");
    const card = await fetch(url + "/cards/fixture.json");
    expect(card.status).toBe(200);
    expect(await card.json()).toEqual([]);
    const shown = await fetch(url + "/shown/" + "a".repeat(20) + "/0");
    expect(shown.status).toBe(200);
    expect(await shown.text()).toBe("A deliberately shared fixture.");
    expect(upstream).toEqual([]);
  });
});

test("a link expires, a session stays with its own house and person, and a restart invalidates unused links", () => {
  let ms = 1_700_000_000_000;
  const windowFor = (name = "reed", token = "trial-key", port = 19033) => windowAccess(port, name, token, undefined, () => ms);
  const first = windowFor(), pending = first.link();
  const opened = first.enter(new Request(first.link()));
  const cookie = opened.headers.get("set-cookie")!.split(";")[0]!;
  const req = new Request("http://127.0.0.1:19033/api/me", { headers: { cookie } });
  expect(first.owner(req)).toBe(true);
  expect(windowFor().owner(req)).toBe(true);
  expect(windowFor("linnet").owner(req)).toBe(false);
  expect(windowFor("reed", "another-key").owner(req)).toBe(false);
  expect(windowFor("reed", "trial-key", 19034).owner(req)).toBe(false);
  expect(windowFor().enter(new Request(pending)).status).toBe(403);
  ms += 16 * 60_000;
  expect(first.enter(new Request(pending)).status).toBe(403);
  expect(first.owner(req)).toBe(true);
  ms += 31 * 86400_000;
  expect(first.owner(req)).toBe(false);
});
