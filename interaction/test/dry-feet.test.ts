// The world refuses a step onto its water, whoever authored the way (the human behind this repository: "Lesson: Don't let people walk
// onto thin ice"). A household's own walk laid over the base at run time let Jo and Ellis step to the 1.6 mm rim at
// (-40, 660). Here the same: a household room whose way goes onto the lake, and a dry way beside it as the control.
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../base-house.ts";
import { Rules } from "../whereabouts.ts";

const WALKS = baseHouse({}).walks;

test("a household's way onto the lake is refused at the step, and its dry way beside it is walked", () => {
  const d = mkdtempSync(join(tmpdir(), "dry-feet-")), household = join(d, "walk");
  require("node:fs").mkdirSync(household);
  writeFileSync(join(household, "shore.json"), JSON.stringify({
    room: "shore", version: 1, outside: true, start: "bank",
    places: {
      bank: { name: "On the west bank", at: [-70, 660, 0], words: "Grass, and the lake.", ways: { "out onto the ice": "rim", "along the bank": "dry" } },
      rim: { name: "On the rim of the lake", at: [-40, 660, 0], words: "A skin of ice.", ways: { "back to the bank": "bank" } },
      dry: { name: "Further along the bank", at: [-100, 640, 0], words: "Grass.", ways: { "back": "bank" } },
    },
  }));
  const homes = join(d, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { jo: "shore/bank" } }));
  const was = process.env.COMMONS_HOUSEHOLD_WALKS;
  process.env.COMMONS_HOUSEHOLD_WALKS = household;
  try {
    const rules = new Rules(join(d, "whereabouts.json"), WALKS, () => Date.parse("2026-12-04T21:15:00Z"), homes);
    const here = rules.where("jo")!;
    expect(here.at).toEqual({ room: "shore", place: "bank" });
    const wet = rules.step("jo", here, { room: "shore", place: "rim" });
    expect(wet.ok).toBe(false);
    expect((wet as { why: string }).why).toContain("nobody walks onto the water");
    expect(rules.where("jo")!.at).toEqual({ room: "shore", place: "bank" });       // still on the bank
    const dry = rules.step("jo", rules.where("jo")!, { room: "shore", place: "dry" });
    expect(dry.ok).toBe(true);
  } finally {
    if (was === undefined) delete process.env.COMMONS_HOUSEHOLD_WALKS; else process.env.COMMONS_HOUSEHOLD_WALKS = was;
  }
});
