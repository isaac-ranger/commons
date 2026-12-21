/**
 * The talk assumes nobody. Who a house's people are, and which seats a keeper watches, are the household's to say.
 *
 * Before this, three things answered for one household when nothing was said: a stored line's author was a person only if
 * named so in code, the seats a keeper watches were four names in code, and each seat's row carried a field named for one
 * person. A stranger's house got that household's answers.
 */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalMessageEvent, knownHumans, legacyPrincipal } from "../src/protocol";
import { keeperSeats, keptSeats } from "../src/seat-status";

const stored = (author: string) => ({ id: "01TEST", channel: "commons", author, body: "hello", timestamp: "2026-12-20T19:00:00Z", metadata: null }) as any;

test("with no house saying who its people are, an old line's author is an agent, whatever the name", () => {
  knownHumans([]);
  for (const name of ["jo", "ellis", "wren"]) expect(legacyPrincipal(name).kind).toBe("agent");
  expect(canonicalMessageEvent(stored("jo")).actor.kind).toBe("agent");
});

test("once the house has said, its people are people, in old lines too, and nobody else is", () => {
  knownHumans(["jo"]);
  expect(legacyPrincipal("jo").kind).toBe("human");
  expect(legacyPrincipal("ellis").kind).toBe("agent");
  expect(canonicalMessageEvent(stored("jo")).actor.kind).toBe("human");
  expect(legacyPrincipal("ellis", ["ellis"]).kind).toBe("human");   // a caller that names the people itself is still believed
  knownHumans([]);
  expect(legacyPrincipal("jo").kind).toBe("agent");
});

test("a house with no keeper has no kept seats; a house that names them gets a row for each", () => {
  expect(keptSeats({})).toEqual([]);
  expect(keptSeats({ COMMONS_KEPT_SEATS: " ash, wren ,,Not A Name," })).toEqual(["ash", "wren"]);
  const root = mkdtempSync(join(tmpdir(), "kept-seats-"));
  try {
    const now = 1_800_000_000;
    writeFileSync(join(root, "ash.status.json"), JSON.stringify({ name: "ash", state: "up", written_at: now - 5 }));
    expect(keeperSeats(root, now, [])).toEqual([]);
    const rows = keeperSeats(root, now, ["ash", "wren"]);
    expect(rows.map((r) => [r.name, r.state])).toEqual([["ash", "awake"], ["wren", "unknown"]]);
    for (const r of rows) expect(Object.keys(r).filter((k) => k.startsWith("for_"))).toEqual(["for_person"]);   // no field is named for one person
  } finally { rmSync(root, { recursive: true, force: true }); }
});
