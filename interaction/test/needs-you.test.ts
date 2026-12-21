/**
 * "Needs you" on a person's page: everything that waits on the person looking, and nothing else, and nothing already answered.
 *
 * Three things wait on a person: an ask (every ask in the house is to its humans), a fridge note whose holder says it waits on them
 * (waiting_on), and a note whose unmet needs want their word (awaiting_word, from the house, never worked out here). The count is
 * of the whole set and the limit comes after it, so the limit hides nothing from the count. A source that didn't answer is said,
 * so "nothing waits on you" is never shown when something may.
 */
import { expect, test } from "bun:test";
import { needsYou } from "../../home/web/shared/needs.js";

const ask = (id: string, at: string, what = `ask ${id}`) => ({ id, from: "wren", at, kind: "folder", what, why: "w" });
const note = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `note ${id}`, state: "taken", holder: "ash", room: "workshop", why: "w", ...extra });
const fridge = (notes: unknown[]) => ({ ok: true, notes });
const asks = (open: unknown[], unreadable = 0) => ({ ok: true, open, answered: [], unreadable });
const HUMANS = ["jo"];   // the household's humans, as the page is told them
const needs = (me: string, f: unknown, a: unknown, limit = 6) => needsYou(me, f, a, limit, HUMANS);

test("what waits on Jo: Jo's asks, oldest first, then the notes waiting on Jo or on Jo's word", () => {
  const n = needs("jo",
    fridge([note("a"), note("b", { waiting_on: { who: "jo", what: "which winter" } }), note("c", { awaiting_word: ["jo"] }), note("d")]),
    asks([ask("x2", "2026-03-02T10:00:00Z"), ask("x1", "2026-03-01T09:00:00Z")]));
  expect(n.items.map((i: any) => [i.kind, i.id])).toEqual([["ask", "x1"], ["ask", "x2"], ["waits", "b"], ["word", "c"]]);
  expect(n.items[2]).toMatchObject({ title: "note b", what: "which winter", from: "ash" });
  expect(n.count).toBe(4);
  expect(n.unknown).toEqual([]);
});

test("a note waiting on someone else, or on another's word, isn't Jo's; and asks wait on the household's humans, not on a sibling looking", () => {
  const f = fridge([note("a", { waiting_on: { who: "wren", what: "a tide" } }), note("b", { awaiting_word: ["ellis"] }), note("c", { waiting_on: { who: "ellis", what: "x" } })]);
  expect(needs("jo", f, asks([])).count).toBe(0);
  const forEllis = needs("ellis", f, asks([ask("x1", "2026-03-01T09:00:00Z")]));
  expect(forEllis.items.map((i: any) => i.id)).toEqual(["b", "c"]);
});

test("one line per note, however many ways it waits on you", () => {
  const n = needs("jo", fridge([note("a", { waiting_on: { who: "jo", what: "a word" }, awaiting_word: ["jo", "ellis"] })]), asks([]));
  expect(n.count).toBe(1);
  expect(n.items[0]).toMatchObject({ id: "a", kind: "word", what: "a word" });
});

test("the count is of everything that waits; the list stops at its limit and says how many more", () => {
  const notes = Array.from({ length: 7 }, (_, i) => note(`n${i}`, { waiting_on: { who: "jo", what: `w${i}` } }));
  const n = needs("jo", fridge(notes), asks([]), 6);
  expect(n.count).toBe(7);
  expect(n.items.length).toBe(6);
  expect(n.more).toBe(1);
});

test("a source that didn't answer is said, never counted as nothing; an unreadable ask is said too", () => {
  const down = needs("jo", { ok: false, unknown: true, why: "the Commons didn't answer" }, asks([], 2));
  expect(down.unknown).toEqual(["the fridge"]);
  expect(down.unreadable).toBe(2);
  const both = needs("jo", { ok: false, unknown: true }, { ok: false, unknown: true });
  expect(both.unknown).toEqual(["the fridge", "the asks"]);
  expect(both.count).toBe(0);
});

test("shapes it doesn't know are passed over, not trusted: a waiting_on without a name, an awaiting_word that isn't a list", () => {
  const n = needs("jo", fridge([note("a", { waiting_on: { what: "nobody named" } }), note("b", { awaiting_word: "jo" }), note("c", { waiting_on: "jo" })]), asks([]));
  expect(n.count).toBe(0);
});

test("asked for everything, it gives everything: the page's 'Show the N more'", () => {
  const notes = Array.from({ length: 7 }, (_, i) => note(`n${i}`, { waiting_on: { who: "jo", what: `w${i}` } }));
  const all = needs("jo", fridge(notes), asks([]), Infinity);
  expect(all.items.map((i: any) => i.id)).toEqual(["n0", "n1", "n2", "n3", "n4", "n5", "n6"]);
  expect(all.more).toBe(0);
});

// Others will look at that screen too. Asks are only ever the humans', so anyone else looking is not told the asks didn't answer,
// or that one couldn't be read. What isn't theirs isn't said to them.
test("someone who isn't one of the household's humans isn't told about the asks at all: not their silence, not an unreadable one", () => {
  const n = needs("ellis", fridge([]), { ok: false, unknown: true });
  expect(n.unknown).toEqual([]);
  expect(needs("ellis", fridge([]), asks([], 3)).unreadable).toBe(0);
  expect(needs("jo", fridge([]), { ok: false, unknown: true }).unknown).toEqual(["the asks"]);
});

test("a house with no asks set up has nothing missing from the list; one whose asks don't answer still says so", () => {
  const unset = needs("jo", { ok: true, notes: [] }, { ok: false, unknown: true, unset: true, why: "no ask store helper is named here" });
  expect(unset.unknown).toEqual([]);
  expect(unset.count).toBe(0);
  const silent = needs("jo", { ok: true, notes: [] }, { ok: false, unknown: true, why: "the ask store helper stopped (1)" });
  expect(silent.unknown).toEqual(["the asks"]);
});
