import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore } from "../src/world/core.ts";
import { intent } from "../src/world/intent.ts";
import paper from "../src/world/kinds/paper.ts";
import register from "../src/world/kinds/register.ts";

const open: { core: WorldCore; dir: string }[] = [];
afterEach(() => { for (const { core, dir } of open.splice(0)) { core.close(); rmSync(dir, { recursive: true, force: true }); } });

function family() {
  const dir = mkdtempSync(join(tmpdir(), "hill-walk-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { jay: "farside/paper", robin: "farside/paper", ash: "ridge/catwalk", ivy: "ridge/saddle", sky: "farside/far-foot" } }));
  let now = Date.UTC(2026, 11, 2, 12);
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes, kinds: [paper, register], now: () => now });
  open.push({ core, dir });
  core.start();
  for (const who of ["jay", "robin", "ash", "ivy", "sky"]) core.apply(who, { op: "look" });
  const here = (name: string, id: string) => core.thingsFor(name, { page: true }).find(t => t.id === id);
  const stamp = (name: string) => { const { rev, acts } = core.entity(name)!; return { rev, acts }; };
  const act = (name: string, id: string, verb: string, input?: object, seen = stamp(name)) =>
    intent(core, name, { route: name === "jay" ? "window" : "seat", verb: "things.act", args: { id, act: verb, input }, seen }, null);
  return { core, here, act, stamp, tomorrow: () => { now += 86_400_000; } };
}

const place = { way: "over the stile", name: "The mill", words: "A wheel turns in the stream." };

test("two doors on one paper, a daily line without an author, one step at a time", async () => {
  const { here, act, stamp, core, tomorrow } = family();
  expect(here("sky", "paper")).toBeUndefined();
  expect((await act("sky", "paper", "draw", place)).ok).toBe(false);
  expect(here("jay", "paper")!.acts).toContain("draw");
  const first = stamp("jay");
  expect((await act("jay", "paper", "draw", { ...place, words: "two\nlines" })).ok).toBe(false);
  expect((await act("jay", "paper", "draw", place)).ok).toBe(true);
  expect(here("jay", "paper")!.acts).not.toContain("draw");
  expect(here("jay", "paper")!.acts).toContain("back");
  expect(here("jay", "paper")!.words).toContain(place.words);
  expect((await act("jay", "paper", "back", {}, first)).ok).toBe(false);
  const edge = here("robin", "paper")!;
  expect(JSON.stringify(edge)).not.toContain("jay");
  expect(JSON.stringify(edge)).not.toContain(place.words);
  expect(edge.state.ways).toEqual([{ way: place.way, name: place.name }]);
  expect((await act("robin", "paper", "draw", place)).ok).toBe(false);
  expect((await act("robin", "paper", "go", { way: place.way })).words).toContain(place.words);
  expect((await act("robin", "paper", "back")).ok).toBe(true);
  expect(here("robin", "paper")!.acts).not.toContain("back");
  tomorrow();
  expect(here("jay", "paper")!.acts).toContain("draw");
  expect(core.apply("jay", { op: "paper.draw", ...place, way: "up the steps" })).toMatchObject({ ok: true });
});

test("read and sign the summit register only at the box, by the name the world knows", async () => {
  const { here, act, core, tomorrow } = family();
  expect(here("ivy", "register")).toBeUndefined();
  expect((await act("ivy", "register", "read")).ok).toBe(false);
  expect((await act("ivy", "register", "sign")).ok).toBe(false);
  expect(here("ash", "register")!.acts).toContain("sign");
  expect((await act("ash", "register", "sign", { note: "x".repeat(141) })).ok).toBe(false);
  expect((await act("ash", "register", "sign", { by: "ivy", note: "First frost." })).ok).toBe(true);
  expect(here("ash", "register")!.acts).not.toContain("sign");
  expect((await act("ash", "register", "sign")).ok).toBe(false);
  expect((await act("ash", "register", "read")).words).toContain("First frost.");
  expect(core.apply("ash", { op: "trail.read" })).toMatchObject({ signed: [{ by: "ash", note: "First frost." }] });
  tomorrow();
  expect((await act("ash", "register", "sign")).ok).toBe(true);
});
