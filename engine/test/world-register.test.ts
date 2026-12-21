/**
 * The hill's notebook in the world. It was a file any seat could write and the person's page couldn't hear it.
 * What's pinned: the world names who signs; only someone at the ridge's catwalk signs or reads; once a day, house time; a line is one line that
 * fits; the catwalk alone says it, how many and the last three; what's been signed before comes in once, and never overwrites what's there. Red first.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { registerKind } from "../src/world/kinds/register.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 18, 0, 0);
const DAY = 86_400_000;
const open: WorldCore[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });

function world(o: { start?: unknown[] | null; folder?: string } = {}) {
  const dir = o.folder ?? mkdtempSync(join(tmpdir(), "world-register-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ash: "ridge/catwalk", wren: "ridge/catwalk", ellis: "ridge/saddle", kay: "lookout/catwalk" } }));
  let clock = T0;
  const kind = registerKind({ start: () => (o.start === undefined ? [] : o.start) });
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [kind] as Kind[], now: () => clock, log: () => {} });
  open.push(core);
  core.start();
  for (const who of ["ash", "wren", "ellis", "kay"]) core.apply(who, { op: "look" });
  return {
    core, dir,
    setNow: (t: number) => { clock = t; },
    sign: (who: string, note?: string) => core.apply(who, { op: "trail.sign", ...(note === undefined ? {} : { note }) }) as any,
    read: (who: string) => core.apply(who, { op: "trail.read" }) as any,
    at: (room: string, place: string, who = "jo") => core.describeFor(who, { room, place }).filter((d) => d.kind === "register").map((d) => d.words).join(" "),
  };
}

test("nobody has signed: the catwalk says nothing of it, and reading says it's empty", () => {
  const w = world();
  expect(w.at("ridge", "catwalk")).toBe("");
  expect(w.read("ash")).toMatchObject({ ok: true, signed: [] });
});

test("signed at the box: the world names who, and the catwalk alone says it", () => {
  const w = world();
  const r = w.sign("ash", "Up by the slab.");
  expect(r).toMatchObject({ ok: true, count: 1 });
  expect(w.at("ridge", "catwalk")).toBe('The notebook in the tin box has one name in it. The last on the page: ash, Nov 3: "Up by the slab." (the trail\'s register)');
  expect(w.at("ridge", "saddle")).toBe("");
  expect(w.at("lookout", "catwalk")).toBe("");
});

test("a name someone sends along with it is nobody's: the world's name stands", () => {
  const w = world();
  expect(w.core.apply("ash", { op: "trail.sign", by: "wren" } as any)).toMatchObject({ ok: true });
  expect(w.read("ash").signed[0].by).toBe("ash");
});

test("not at the box, you neither sign nor read, and a catwalk of that name in another room isn't it", () => {
  const w = world();
  for (const who of ["ellis", "kay"]) {
    expect(w.sign(who).ok).toBe(false);
    expect(w.read(who).ok).toBe(false);
  }
  expect(w.read("ash").signed).toEqual([]);
});

test("once a day, house time: 11 pm and 1 am are two days, and the same evening isn't", () => {
  const w = world();
  w.setNow(Date.UTC(2026, 10, 3, 22, 59)); // 10:59 pm on the 3rd at home
  expect(w.sign("ash").ok).toBe(true);
  w.setNow(Date.UTC(2026, 10, 3, 23, 30));
  expect(w.sign("ash").ok).toBe(false);
  expect(w.sign("wren").ok).toBe(true); // someone else's day is their own
  w.setNow(Date.UTC(2026, 10, 4, 1, 0)); // 1 am on the 4th
  expect(w.sign("ash").ok).toBe(true);
});

test("a line that won't fit on a page, or isn't one line, signs nothing", () => {
  const w = world();
  for (const bad of ["x".repeat(141), "two\nlines", 7, { words: "no" }]) expect(w.core.apply("ash", { op: "trail.sign", note: bad } as any)).toMatchObject({ ok: false });
  expect(w.read("ash").signed).toEqual([]);
});

test("the notebook counts everyone while the catwalk reads the last three, and three long lines still fit", () => {
  const w = world();
  for (let i = 0; i < 5; i++) { w.setNow(T0 + i * DAY); expect(w.sign("ash", `${"x".repeat(136)} d${i}`).ok).toBe(true); }
  const said = w.at("ridge", "catwalk");
  expect(said).toContain("five names");
  expect(said).not.toContain("d1");
  expect(said).toContain("d2");
  expect(said.length).toBeLessThan(700);
  expect(w.read("ash").signed.length).toBe(5);
});

test("signing is an act and moves no one: it keeps you awake and leaves your place alone", () => {
  const w = world();
  const rev = w.core.entity("ash")!.rev;
  const acts = w.core.entity("ash")!.acts;
  expect(w.sign("ash").ok).toBe(true);
  expect(w.core.entity("ash")).toMatchObject({ room: "ridge", place: "catwalk", rev, acts: acts + 1 });
  expect(w.core.awake("ash")).toBe(true);
});

test("what's been signed comes in once, and a world that has its own notebook keeps it", () => {
  const start = [{ by: "ellis", at: "2026-11-02T12:09:32.509Z", note: "Wrote this hill, then climbed it." }];
  const w = world({ start });
  expect(w.at("ridge", "catwalk")).toContain("Wrote this hill");
  expect(w.sign("ash").ok).toBe(true);
  const { dir } = w;
  open.splice(0).forEach((c) => c.close());
  const again = world({ start: [], folder: dir });
  expect(again.read("ash").signed.map((s: any) => s.by)).toEqual(["ellis", "ash"]);
});

test("a start it can't read brings no notebook, and refuses, so the old names aren't lost to an empty one; the next good boot brings them in", () => {
  const w = world({ start: null });
  expect(w.core.entity("register")).toBeNull();
  expect(w.at("ridge", "catwalk")).toBe("");
  expect(w.sign("ash").ok).toBe(false);
  expect(w.read("ash").ok).toBe(false);
  const { dir } = w;
  open.splice(0).forEach((c) => c.close());
  const again = world({ start: [{ by: "ellis", at: "2026-11-02T12:09:32.509Z" }], folder: dir });
  expect(again.read("ash").signed.map((s: any) => s.by)).toEqual(["ellis"]);
});

test("with no start file told, the world's own kind opens an empty notebook", async () => {
  const had = process.env.COMMONS_WORLD_REGISTER_START;
  delete process.env.COMMONS_WORLD_REGISTER_START;
  try {
    const kinds = (await import("../src/world/kinds/index.ts")).default as Kind[];
    expect(kinds.find((k) => k.kind === "register")!.seeds!()[0]).toMatchObject({ id: "register", room: "ridge", place: "catwalk", data: { signed: [] } });
  } finally { if (had !== undefined) process.env.COMMONS_WORLD_REGISTER_START = had; }
});
