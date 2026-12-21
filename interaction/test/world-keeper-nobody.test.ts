import { baseHouse } from "../base-house.ts";
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Rules } from "../whereabouts.ts";
import { joinWorld } from "../world-keeper.ts";

// The overview (where everyone is) and coming in by the front are for a house's people. Who they are is the household's to
// say. A keeper joined with nobody named answers the overview to no one: it used to answer one name written in the code.

const WALKS = baseHouse({}).walks;
function overviewFor(opts: { overviewFor?: string[]; comeInFor?: string[] } = {}) {
  const d = mkdtempSync(join(tmpdir(), "nobody-")), homes = join(d, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { jo: "grounds/front-footbridge", ellis: "commons/middle" } }));
  const rules = new Rules(join(d, "whereabouts.json"), WALKS, () => Date.parse("2026-12-20T19:00:00Z"), homes);
  const overview = joinWorld(rules, { marksFile: join(d, "marks.json"), ...opts }).attached.ops?.overview;
  if (!overview) throw new Error("The keeper has no overview operation");
  return (name: string) => overview(name, { op: "overview" });
}

test("with nobody named, the overview answers no one, and says whose it is", () => {
  const overview = overviewFor();
  for (const name of ["jo", "ellis", "wren"]) {
    const r = overview(name);
    expect(r.ok).toBe(false);
    expect(r.why).toContain("the household's humans");
  }
});

test("a house that names its people gets the overview for them and no one else", () => {
  const overview = overviewFor({ overviewFor: ["jo"] });
  expect(overview("jo").ok).toBe(true);
  expect(overview("ellis").ok).toBe(false);
});
