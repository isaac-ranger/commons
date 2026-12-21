/**
 * A household's word for a fixture is read whichever way the keeper wrote it down.
 *
 * Walking the Southern Bow Walk in staging, a closer look gave the public line, though the household's file was
 * installed and said "Wren's berth". The file wrote `fixtures` keyed by id, {"bow-walk": {"detail": …}}, the way `places` is
 * keyed in the same files and the way the keepers' guide names a line (`fixtures/bow-walk/detail`). The loader took `fixtures`
 * only as a list, dropped the keyed one, and recorded nothing. Ten of eleven household files with fixtures were lists; the
 * one that wasn't lost its line without a word to anyone.
 *
 * Now both shapes are read, and any other shape is a problem said in plain words.
 */
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readWalkFixtures, walkProblems } from "../walks.ts";

mkdirSync(join(homedir(), ".cache"), { recursive: true });
const root = mkdtempSync(join(homedir(), ".cache", "v35-household-fixtures-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const PUBLIC = "A timber walk curving round the outside of the berth.";
const OURS = "A timber walk curving round the outside of Wren's berth.";

/** A base house with one room and one fixture, and a household layer holding the files given. */
function house(name: string, household: Record<string, unknown>) {
  const base = join(root, name, "base"), own = join(root, name, "household");
  mkdirSync(base, { recursive: true });
  mkdirSync(own, { recursive: true });
  writeFileSync(join(base, "grounds.json"), JSON.stringify({
    places: { walk: { words: "On the walk.", ways: {} } },
    fixtures: [{ id: "bow-walk", name: "The Southern Bow Walk", detail: PUBLIC }, { id: "gate", name: "The west gate", detail: "A gate." }],
  }));
  for (const [file, doc] of Object.entries(household)) writeFileSync(join(own, file), JSON.stringify(doc));
  const opts = { household: own, renames: null };
  const detail = (id: string) => (readWalkFixtures(base, "grounds", opts).find((f) => f.id === id) ?? {}).detail;
  return { detail, ids: () => readWalkFixtures(base, "grounds", opts).map((f) => f.id), problems: () => walkProblems(base, opts).map((p) => p.message) };
}

test("the known positive: a household fixtures file written as a list lays its detail over the base's", () => {
  const h = house("list", { "grounds.fixtures.json": { fixtures: [{ id: "bow-walk", detail: OURS }] } });
  expect(h.detail("bow-walk")).toBe(OURS);
  expect(h.detail("gate")).toBe("A gate.");
  expect(h.problems()).toEqual([]);
});

test("a household fixtures file keyed by id is read the same", () => {
  const h = house("keyed-file", { "grounds.fixtures.json": { about: "ours", fixtures: { "bow-walk": { detail: OURS } } } });
  expect(h.detail("bow-walk")).toBe(OURS);
  expect(h.detail("gate")).toBe("A gate.");
  expect(h.problems()).toEqual([]);
});

test("fixtures keyed by id inside the household's walk file are read the same", () => {
  const h = house("keyed-inline", { "grounds.json": { fixtures: { "bow-walk": { detail: OURS } } } });
  expect(h.detail("bow-walk")).toBe(OURS);
  expect(h.problems()).toEqual([]);
});

test("any other shape reads nothing and says so in plain words; one bad entry among good ones is named and the rest are read", () => {
  const wrong = house("wrong", { "grounds.fixtures.json": { fixtures: "bow-walk: ours" } });
  expect(wrong.detail("bow-walk")).toBe(PUBLIC);
  expect(wrong.problems().join("\n")).toContain("grounds.fixtures.json");
  expect(wrong.problems().join("\n")).toContain("a list");
  const mixed = house("mixed", { "grounds.fixtures.json": { fixtures: { "bow-walk": { detail: OURS }, gate: "A gate of ours." } } });
  expect(mixed.detail("bow-walk")).toBe(OURS);
  expect(mixed.detail("gate")).toBe("A gate.");
  expect(mixed.problems().join("\n")).toContain("gate");
});

test("a key and an id written inside it that disagree: not read, and the problem names the file and both names", () => {
  const h = house("disagree", { "grounds.fixtures.json": { fixtures: { "bow-walk": { id: "bow-wlak", detail: OURS }, gate: { id: "gate", detail: "A gate of ours." } } } });
  expect(h.detail("bow-walk")).toBe(PUBLIC);
  expect(h.detail("gate")).toBe("A gate of ours.");
  const said = h.problems().join("\n");
  for (const word of ["grounds.fixtures.json", "bow-walk", "bow-wlak"]) expect(said).toContain(word);
  expect(h.problems().length).toBe(1);
});

// The promised diagnostics had gaps: an explicit null and an empty key were silent, a
// whitespace key made a nameless fixture, and a keyed entry whose inner id was 3, null or "" was applied without a word.
test("nothing to say: fixtures left out, an empty list and an empty object are all fine", () => {
  for (const [name, doc] of [["omitted", { about: "ours" }], ["empty-list", { fixtures: [] }], ["empty-object", { fixtures: {} }]] as const) {
    const h = house(`fine-${name}`, { "grounds.fixtures.json": doc });
    expect(h.detail("bow-walk")).toBe(PUBLIC);
    expect(h.problems()).toEqual([]);
  }
});

test("fixtures written as null is a mistake, and is said", () => {
  const h = house("null", { "grounds.fixtures.json": { fixtures: null } });
  expect(h.detail("bow-walk")).toBe(PUBLIC);
  expect(h.problems().join("\n")).toContain("grounds.fixtures.json");
  expect(h.problems().length).toBe(1);
});

test("a blank name, as a key or as a list's id, is said and skipped; the fixtures beside it are read", () => {
  for (const [name, fixtures] of [
    ["empty-key", { "": { detail: "nameless" }, gate: { detail: "A gate of ours." } }],
    ["space-key", { "  ": { detail: "nameless" }, gate: { detail: "A gate of ours." } }],
    ["empty-id", [{ id: "", detail: "nameless" }, { id: "gate", detail: "A gate of ours." }]],
    ["space-id", [{ id: "  ", detail: "nameless" }, { id: "gate", detail: "A gate of ours." }]],
  ] as const) {
    const h = house(`blank-${name}`, { "grounds.fixtures.json": { fixtures } });
    expect(h.detail("gate")).toBe("A gate of ours.");
    expect(h.ids().filter((id) => !String(id).trim())).toEqual([]);   // no nameless fixture was made
    expect(h.ids()).toEqual(["bow-walk", "gate"]);
    expect(h.problems().length).toBe(1);
    expect(h.problems()[0]).toContain("grounds.fixtures.json");
  }
});

test("a keyed fixture whose inner id is given and is not its key (3, null, an empty string) is said and skipped", () => {
  for (const [name, id] of [["number", 3], ["null", null], ["empty", ""]] as const) {
    const h = house(`inner-${name}`, { "grounds.fixtures.json": { fixtures: { "bow-walk": { id, detail: OURS }, gate: { detail: "A gate of ours." } } } });
    expect(h.detail("bow-walk")).toBe(PUBLIC);
    expect(h.detail("gate")).toBe("A gate of ours.");
    expect(h.problems().length).toBe(1);
    expect(h.problems()[0]).toContain("bow-walk");
  }
});
