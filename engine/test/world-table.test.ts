/** Who's round the kitchen table: told from where you sit, never yourself, and only that somebody's there if you aren't sitting (kinds/table.ts). */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { roundTheTable } from "../src/world/kinds/table.ts";

const sat: Record<string, string[]> = { "bench-middle": ["wren"], "bench-north": ["birch"], "chair-by-the-window": ["ash"], "chair-south": ["visitor-3"] };
const at = (seat: string) => sat[seat] ?? [];
test("round the table, from your own seat", () => {
  expect(roundTheTable(at, "bench-middle", "wren")).toBe("Round the table: Birch beside you; a visitor at the south end; and Ash across from you.");
  expect(roundTheTable(at, "chair-south", "visitor-3")).toBe("Round the table: Birch on the bench, at the north end; Wren in the middle of the bench; and Ash by the herb window.");
  expect(roundTheTable(at, "stove-side", "ellis")).toBe("Birch, Wren, a visitor and Ash are at the table.");
  expect(roundTheTable(() => [], "bench-middle", "wren")).toBeUndefined();
  expect(roundTheTable((s) => (s === "bench-middle" ? ["wren"] : []), "bench-middle", "wren")).toBeUndefined();
});
test("every seat it knows is a seat in the kitchen's walk, and it knows every one", () => {
  const places = JSON.parse(readFileSync(join(import.meta.dir, "../../godot/data/walk/kitchen.json"), "utf8")).places, seats = Object.keys(places).filter((p) => places[p].seats?.length);
  expect(seats.length).toBe(7);
  for (const s of seats) expect(roundTheTable((x) => (x === s ? ["ash"] : []), "stove-side", "wren")).toBe("Ash is at the table.");
  // standing at the table, a seat is called what the way into it is called, so that what you read is what you can take
  const ways = Object.fromEntries(Object.entries(places.table.ways as Record<string, string>).map(([say, to]) => [to, say]));
  for (const s of seats) expect(roundTheTable((x) => (x === s ? ["ash"] : []), "table", "wren")).toBe(`You're standing at the table. Round it: Ash ${ways[s]!.replace(/^sit /, "")}. Six of the seats are free.`);
});
test("walked up to the table and not sat down: it says so, and what's free", () => {
  expect(roundTheTable(at, "table", "ellis")).toBe("You're standing at the table. Round it: Birch on the bench, at the north end; Wren on the bench, in the middle; a visitor on the chair at the south end; and Ash on the chair by the herb window. Free: on the bench, at the south end; on the chair across from the stove; and on the chair at the north end.");
  expect(roundTheTable(() => [], "table", "ellis")).toBe("You're standing at the table. Every seat's free.");
  expect(roundTheTable((s) => [s], "table", "ellis")).toEndWith("Every seat's taken.");
  // two at one chair, or a body that can't sit: one of them stands by it
  expect(roundTheTable((s) => (s === "bench-middle" ? ["ash", "jo"] : []), "table", "wren", undefined, (_, who) => who === "ash")).toBe("You're standing at the table. Round it: Ash on the bench, in the middle; and Jo standing by the bench, in the middle. Six of the seats are free.");
  const two = (s: string) => (s === "chair-north" ? ["reed", "ash"] : s === "chair-by-the-sink" ? ["ellis"] : []), sits = (_: string, who: string) => who === "reed";
  expect(roundTheTable(two, "chair-north", "ash", undefined, sits)).toBe("Reed has this seat, and you're standing by it. Round the table: Ellis standing by the chair across from the stove.");
  expect(roundTheTable(two, "chair-north", "reed", undefined, sits)).toBe("Round the table: Ellis standing by the chair across from the stove.");
  // on your feet with nobody else about, or nobody awake: you're told all the same
  expect(roundTheTable((s) => (s === "bench-middle" ? ["rock"] : []), "bench-middle", "rock", undefined, () => false)).toBe("You're standing by the bench.");
  expect(roundTheTable((s) => (s === "chair-north" ? ["jo"] : s === "chair-south" ? ["ash"] : []), "chair-north", "jo", undefined, (_, who) => who === "ash")).toBe("You're standing by this chair. Round the table: Ash facing you from the other end.");
  // somebody asleep in a chair isn't named, and the chair isn't offered
  expect(roundTheTable(at, "table", "ellis", (s) => !at(s).length && s !== "chair-north")).toEndWith("Free: on the bench, at the south end; and on the chair across from the stove.");
});
