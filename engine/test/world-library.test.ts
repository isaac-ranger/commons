/** The library, reached from inside the room: read, asked, added to, and what nobody else is told. */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { openShelves } from "../../interaction/library.ts";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { SHELVES_ID, SLIP_BOX_ID, shelvesKind, slipBoxKind } from "../src/world/kinds/shelves.ts";

const T0 = Date.UTC(2026, 11, 21, 6, 0, 0);
const open: { core: WorldCore; dir: string }[] = [];
afterEach(() => { for (const o of open.splice(0)) { o.core.close(); rmSync(o.dir, { recursive: true, force: true }); } });

function world(dir = mkdtempSync(join(tmpdir(), "world-library-"))) {
  mkdirSync(join(dir, "base"), { recursive: true });
  writeFileSync(join(dir, "base", "rain.md"), "---\ntitle: Rain\nby: A. Writer\n---\nIt rained on the slate roof.\n");
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: { ellis: "library/shelves", ash: "library/shelves", wren: "library/table", kay: "library/slips", lark: "library/slips", fern: "kitchen/table" } }));
  writeFileSync(join(dir, "house.json"), JSON.stringify({ household: { humans: ["jo"], siblings: ["ellis", "ash", "wren", "kay", "lark", "fern"] } }));
  const shelves = () => openShelves({ base: join(dir, "base"), own: () => join(dir, "library") });
  let clock = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: baseHouse({}).walks, homes: join(dir, "homes.json"), house: join(dir, "house.json"), kinds: [shelvesKind(shelves), slipBoxKind(shelves)] as Kind[], now: () => clock, log: () => {} });
  open.push({ core, dir });
  core.start();
  for (const w of ["ellis", "ash", "wren", "kay", "lark", "fern"]) core.apply(w, { op: "look" });
  const act = (who: string, op: string, input: Record<string, unknown> = {}) => { const e = core.entity(who)!; return core.apply(who, { op, id: op.startsWith("slip") ? SLIP_BOX_ID : SHELVES_ID, input }, { seen: { rev: e.rev, acts: e.acts } }) as any; };
  const thing = (who: string, closer?: string) => core.thingsFor(who, closer ? { closer } : {}).find((t) => t.kind === (who === "kay" ? "slip-box" : "shelves"));
  return { core, dir, act, thing, tick: () => { clock += 60_000; } };
}

test("a book one of them shelves is read by another, and says who put it there; the house's own stays", () => {
  const w = world();
  expect(w.act("ellis", "shelves.shelve", { title: "Knots", by: "Ellis", words: "Over, under,\nthrough." })).toMatchObject({ ok: true });
  expect(readdirSync(join(w.dir, "library"))).toEqual(["knots.md"]);
  const read = w.act("ash", "shelves.open", { book: "knots" });
  expect(read).toMatchObject({ ok: true, page: 1, pages: 1, text: "Over, under,\nthrough.", book: { title: "Knots", shelved_by: "ellis" } });
  expect(read.words).toContain("ellis shelved this");
  expect(w.act("ash", "shelves.take", { book: "Knots" }).ok).toBe(false);
  expect(w.act("ellis", "shelves.take", { book: "Rain" }).ok).toBe(false);
  expect(w.act("ellis", "shelves.take", { book: "Knots" }).ok).toBe(true);
  expect(w.act("ash", "shelves.open", { book: "knots" }).ok).toBe(false);
});

test("the newest lies open on the table, and whoever sits there can read it without naming it", () => {
  const w = world();
  expect(w.act("wren", "shelves.open")).toMatchObject({ ok: true, book: { title: "Rain" } });
  w.act("ellis", "shelves.shelve", { title: "Knots", words: "Over." });
  expect(w.thing("wren")!.words).toBe("Lying open on the table: Knots.");
  expect(w.act("wren", "shelves.open")).toMatchObject({ ok: true, book: { title: "Knots" } });
  expect(w.act("wren", "shelves.shelve", { title: "No", words: "from here" }).ok).toBe(false);
});

test("shelving is told to the room and to nobody outside it; reading and asking are told to no one", () => {
  const w = world(), heard = (who: string) => w.core.told(who).filter((t) => t.event.world.kind === "shelves").map((t) => t.event.world.words);
  w.act("ash", "shelves.open", { book: "Rain" }); w.act("ash", "shelves.ask", { words: "slate" });
  expect(["ellis", "wren", "kay"].flatMap(heard)).toEqual([]);
  w.act("ellis", "shelves.shelve", { title: "Knots", words: "Over." });
  expect(heard("ash")).toEqual(["ellis put a book on the shelves: “Knots”."]);
  expect(heard("ellis")).toEqual([]); expect(heard("fern")).toEqual([]);
});

test("the books are in the library: nobody reads or shelves from another room", () => {
  const w = world();
  for (const op of ["shelves.open", "shelves.ask", "shelves.shelve", "slip-box.leave"]) expect(w.act("fern", op, { book: "Rain", words: "x", title: "x" }).ok).toBe(false);
  expect(w.thing("fern")).toBeUndefined();
});

test("a question waits in the box, read only by lifting the lid, until a book comes that has it", () => {
  const w = world();
  expect(w.act("ash", "shelves.ask", { words: "volcano" })).toMatchObject({ ok: true, hits: [] });
  expect(w.act("kay", "slip-box.leave", { words: "How does a volcano sleep?" }).ok).toBe(true);
  expect(w.act("kay", "slip-box.leave", { words: "how does a volcano sleep?" }).ok).toBe(false);
  expect(JSON.stringify(w.thing("kay"))).not.toContain("volcano");
  expect(w.thing("kay", "slip box")!.detail).not.toContain("may have it now");
  w.act("ellis", "shelves.shelve", { title: "Mountains", words: "A volcano will sleep for ages." });
  expect(w.thing("kay", "slip box")!.detail).toContain("A book may have it now: Mountains");
  expect(w.act("kay", "slip-box.take", { slip: 1 }).ok).toBe(true);
});

test("the house stopped and opened again still has the book", () => {
  const w = world(); w.act("ellis", "shelves.shelve", { title: "Knots", words: "Over." });
  open.pop(); w.core.close();
  expect(world(w.dir).act("ash", "shelves.open", { book: "Knots" })).toMatchObject({ ok: true, text: "Over." });
});

test("what a hand can't do: say someone else shelved it, take someone else's slip, or do a thing twice on an old look", () => {
  const w = world();
  w.act("ellis", "shelves.shelve", { title: "Knots", words: "Over.", shelved_by: "ash" });
  expect(w.act("ash", "shelves.open", { book: "Knots" }).book.shelved_by).toBe("ellis");
  w.act("kay", "slip-box.leave", { words: "What holds?" });
  expect(w.act("lark", "slip-box.take", { slip: 1 }).ok).toBe(false);
  const go = (who: string, op: string, input: Record<string, unknown>, seen?: { rev: number; acts: number }) => w.core.apply(who, { op, id: op.startsWith("slip") ? SLIP_BOX_ID : SHELVES_ID, input }, seen ? { seen } : {}) as any;
  for (const [who, op, input] of [["ellis", "shelves.shelve", { title: "B", words: "b" }], ["ellis", "shelves.take", { book: "Knots" }], ["kay", "slip-box.leave", { words: "Again?" }]] as const) {
    expect(go(who, op, input).ok, `${op} with no look`).toBe(false);
    const e = w.core.entity(who)!, old = { rev: e.rev, acts: e.acts };
    expect(go(who, op, input, old).ok, op).toBe(true);
    expect(go(who, op, { ...input, title: "C", words: "c", book: "Rain" }, old).ok, `${op} on an old look`).toBe(false);
  }
});
