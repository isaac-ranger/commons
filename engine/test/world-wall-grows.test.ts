/**
 * A room's wall grows (the human behind this repository: "The walls were never meant to be small,
 * just the data without looking at them was meant to be 'I am here, a memory, if you want it'." So there is no count a wall
 * fills up at, and the ordinary read stays what it was: how many hang, and the newest one, never the pieces themselves.
 */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore } from "../src/world/core.ts";
import wall from "../src/world/kinds/wall.ts";

const WALKS = join(import.meta.dir, "../../godot/data/walk");
const T0 = Date.parse("2026-12-17T22:00:00Z");

test("a wall takes a thirteenth piece and a fortieth, and the ordinary read is still the count and the newest", () => {
  const dir = mkdtempSync(join(tmpdir(), "wall-grows-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "scaffold/bay-0" } }));
  let clock = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [wall], now: () => clock, log: () => {} });
  core.start();
  const seen = () => { const e = core.entity("wren")!; return { rev: e.rev, acts: e.acts }; };
  const theWall = (closer?: string) => core.thingsFor("wren", closer ? { closer } : {}).find((t) => t.kind === "wall")!;
  try {
    for (let i = 1; i <= 40; i++) {
      clock += 60_000;
      const r = core.apply("wren", { op: "wall.hang", input: { title: `Sketch ${i}`, words: `Field plate ${i}, hung from the boathouse.` } }, { seen: seen() }) as { ok: boolean; why?: string };
      expect({ i, ok: r.ok, why: r.why }).toEqual({ i, ok: true, why: undefined });
    }
    // An ordinary read: how many, and the newest by its title and first line. No other piece is in it.
    const plain = theWall();
    expect((plain.state as any).hanging).toBe(40);
    expect((plain.state as any).newest.title).toBe("Sketch 40");
    expect((plain.state as any).pieces).toBeUndefined();
    expect(JSON.stringify(plain)).not.toContain("Field plate 39");
    // A closer look reads every piece whole, the oldest too.
    const near = theWall("wall");
    expect(((near.state as any).pieces as unknown[]).length).toBe(40);
    expect(JSON.stringify(near)).toContain("Field plate 1,");
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
