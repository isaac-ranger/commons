/**
 * World-persisted avatar selection:
 * - stored in the root's meta table (`avatar:<name>`), surviving steps (store.write) and restarts
 * - exposed on whoami (/api/me), overview (/api/overview), company, and look.page.here (/api/look)
 * - validated and scoped to the authenticated caller's own body
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { IDLE_MIN, neighbours } from "../../interaction/whereabouts.ts";
import { windowApi } from "../../interaction/window-api.ts";
import { worldLine } from "../src/world-bell.ts";
import { WorldCore } from "../src/world/core.ts";

const HOUSE = baseHouse({});
const T0 = Date.UTC(2026, 11, 6, 20, 0, 0);
const HOMES = { jo: "commons/porch", wren: "commons/porch", "visitor-1": "commons/porch" };
const open: WorldCore[] = [];
const made: string[] = [];

afterEach(() => {
  for (const c of open.splice(0)) { try { c.close(); } catch {} }
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeWorld() {
  const dir = mkdtempSync(join(tmpdir(), "world-avatar-"));
  made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: HOMES }));
  const folder = join(dir, "world");
  const core = new WorldCore({ folder, walks: HOUSE.walks, homes, now: () => T0, log: () => {}, overviewFor: ["jo"] });
  open.push(core);
  return { dir, folder, homes, core };
}

test("each shared figure can be worn and a rejected choice leaves the current one alone", () => {
  const { core } = makeWorld();
  const base = join(import.meta.dir, "../../home/web/built/avatars/bodies.json");
  const ids = Object.keys(JSON.parse(readFileSync(base, "utf8")).figures);
  expect(ids).toHaveLength(6);
  for (const id of ids) {
    expect(core.apply("jo", { op: "avatar", avatar: ` ${id} ` })).toEqual({ ok: true, avatar: id });
    expect(core.apply("jo", { op: "whoami" }).avatar).toBe(id);
  }
  expect(core.apply("jo", { op: "avatar", avatar: "not-in-the-catalog" }).ok).toBe(false);
  expect(core.apply("jo", { op: "whoami" }).avatar).toBe(ids.at(-1));
});

test("a household can narrow its list without losing a saved choice when the list grows again", () => {
  const { dir, folder, homes, core } = makeWorld();
  expect(core.apply("jo", { op: "avatar", avatar: "v1-green-knit" }).ok).toBe(true);
  core.close();
  open.pop();
  const file = join(dir, "bodies.json");
  writeFileSync(file, JSON.stringify({ generic: ["v2-wayfarer"] }));
  const options = { folder, walks: HOUSE.walks, homes, now: () => T0 + 1000, log: () => {} };
  const limited = new WorldCore({ ...options, householdAvatars: file });
  open.push(limited);
  expect(limited.apply("jo", { op: "whoami" }).avatar).toBeUndefined();
  expect(limited.apply("jo", { op: "avatar", avatar: "v1-green-knit" }).ok).toBe(false);
  expect(limited.apply("wren", { op: "avatar", avatar: "v2-wayfarer" }).ok).toBe(true);
  limited.close();
  open.pop();
  const restored = new WorldCore({ ...options, householdAvatars: null });
  open.push(restored);
  expect(restored.apply("jo", { op: "whoami" }).avatar).toBe("v1-green-knit");
});

test("avatar choice persists in meta across steps and restarts, and reads back on whoami, overview, and look", () => {
  const { folder, homes, core } = makeWorld();
  const before = core.entity("jo")!;

  const set = core.apply("jo", { op: "avatar", avatar: "v5-maker" });
  expect(set).toEqual({ ok: true, avatar: "v5-maker" });

  // Changing avatar bumps neither rev nor acts.
  const after = core.entity("jo")!;
  expect(after.rev).toBe(before.rev);
  expect(after.acts).toBe(before.acts);

  // Appears in whoami, overview, company, and look.
  expect(core.apply("jo", { op: "whoami" }).avatar).toBe("v5-maker");
  const over = core.apply("jo", { op: "overview" });
  expect(over.walkers.find((w: any) => w.name === "jo")?.avatar).toBe("v5-maker");
  expect(over.walkers.find((w: any) => w.name === "wren")?.avatar).toBeUndefined();

  const wrenLook = core.apply("wren", { op: "look" });
  expect(wrenLook.look.company.find((c: any) => c.name === "jo")?.avatar).toBe("v5-maker");

  // Taking a step rewrites entities.data via store.write() — avatar choice must survive untouched.
  const nextSpot = neighbours(HOUSE.walks, { room: "commons", place: "porch" })[0]!;
  const moved = core.apply("jo", { op: "step", from: core.rules.where("jo")!, to: nextSpot });
  expect(moved.ok).toBe(true);
  expect(core.apply("jo", { op: "whoami" }).avatar).toBe("v5-maker");
  expect(core.apply("jo", { op: "overview" }).walkers.find((w: any) => w.name === "jo")?.avatar).toBe("v5-maker");

  // Survives world restart.
  core.close();
  open.pop();
  const reopened = new WorldCore({ folder, walks: HOUSE.walks, homes, now: () => T0 + 1000, log: () => {}, overviewFor: ["jo"] });
  open.push(reopened);
  expect(reopened.apply("jo", { op: "whoami" }).avatar).toBe("v5-maker");

  // Resetting to null clears it cleanly.
  expect(reopened.apply("jo", { op: "avatar", avatar: null })).toEqual({ ok: true, avatar: null });
  expect(reopened.apply("jo", { op: "whoami" }).avatar).toBeUndefined();
  expect(reopened.apply("jo", { op: "overview" }).walkers.find((w: any) => w.name === "jo")?.avatar).toBeUndefined();
});

test("rejects malformed avatar ids and notifies companions in the room on change", () => {
  const { core } = makeWorld();
  const seen: any[] = [];
  const stop = core.listen("wren", (t) => seen.push(t.event.world));

  for (const bad of ["../etc/passwd", "with spaces", "UPPER", "a".repeat(60), 123, { id: "v1" }]) {
    const r = core.apply("jo", { op: "avatar", avatar: bad });
    expect(r.ok).toBe(false);
  }

  expect(core.apply("jo", { op: "avatar", avatar: "v2-wayfarer" })).toEqual({ ok: true, avatar: "v2-wayfarer" });
  const avEv = seen.find((e) => e.kind === "avatar" && e.who === "jo" && e.avatar === "v2-wayfarer");
  expect(avEv).toBeTruthy();
  expect(worldLine({ type: "world", world: avEv })).toBe("Jo changed how they look.");

  // Refuses household / player names so a visitor can't wear a sibling's bespoke figure.
  expect(core.apply("visitor-1", { op: "avatar", avatar: "wren" }).ok).toBe(false);
  expect(core.apply("visitor-1", { op: "avatar", avatar: "jo" }).ok).toBe(false);
  stop();
});

test("a departing visitor slot clears its avatar while a household human who comes and goes keeps theirs", () => {
  const dir = mkdtempSync(join(tmpdir(), "world-avatar-guest-"));
  made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({
    homes: { wren: "commons/porch" },
    arrive: { jo: "commons/porch", "visitor-7": "commons/porch" },
  }));
  let clock = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: HOUSE.walks, homes, now: () => clock, log: () => {}, overviewFor: ["jo"] });
  open.push(core);

  expect(core.apply("visitor-7", { op: "come_in" }).ok).toBe(true);
  expect(core.apply("jo", { op: "come_in" }).ok).toBe(true);
  expect(core.apply("visitor-7", { op: "avatar", avatar: "v6-cardigan" })).toEqual({ ok: true, avatar: "v6-cardigan" });
  expect(core.apply("jo", { op: "avatar", avatar: "v3-mason" })).toEqual({ ok: true, avatar: "v3-mason" });

  // Both go idle past IDLE_MIN: reusable visitor-7 clears its avatar; the household person keeps theirs.
  clock += (IDLE_MIN + 1) * 60_000;
  core.drain(clock);

  expect(core.apply("visitor-7", { op: "whoami" }).avatar).toBeUndefined();
  expect(core.apply("jo", { op: "whoami" }).avatar).toBe("v3-mason");
});

test("windowApi POST /api/avatar round-trips with GET /api/me and GET /api/look page.here", async () => {
  const { dir, core } = makeWorld();
  const makeWin = (who: string) =>
    windowApi({
      walks: HOUSE.walks,
      layout: HOUSE.plan,
      web: dir,
      live: dir,
      now: () => T0,
      backend: {
        ask: (req) => core.apply(who, req),
        listen: (heard) => core.listen(who, (t) => heard(t.event.world)),
      },
    });

  const joWin = makeWin("jo");
  const guestWin = makeWin("visitor-1");

  // GET /api/avatar refused with 405
  const r405 = await joWin("/api/avatar", new Request("http://127.0.0.1/api/avatar"));
  expect(r405.status).toBe(405);

  // POST missing body field refused with 400
  const r400 = await joWin("/api/avatar", new Request("http://127.0.0.1/api/avatar", { method: "POST", body: "{}" }));
  expect(r400.status).toBe(400);

  // Valid choice saved and reflected in /api/me and visitor's /api/look page.here
  const r200 = await joWin("/api/avatar", new Request("http://127.0.0.1/api/avatar", { method: "POST", body: JSON.stringify({ avatar: "v3-mason" }) }));
  expect(r200.status).toBe(200);
  expect(await r200.json()).toEqual({ ok: true, avatar: "v3-mason" });

  const me = await (await joWin("/api/me", new Request("http://127.0.0.1/api/me"))).json();
  expect(me.avatar).toBe("v3-mason");

  const look = await (await guestWin("/api/look", new Request("http://127.0.0.1/api/look"))).json();
  expect(look.page.here.find((c: any) => c.name === "jo")?.avatar).toBe("v3-mason");

  // Reset to null clears /api/me
  const rReset = await joWin("/api/avatar", new Request("http://127.0.0.1/api/avatar", { method: "POST", body: JSON.stringify({ avatar: null }) }));
  expect(rReset.status).toBe(200);
  const meAfter = await (await joWin("/api/me", new Request("http://127.0.0.1/api/me"))).json();
  expect(meAfter.avatar).toBeUndefined();
});
