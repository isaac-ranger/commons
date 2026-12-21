/**
 * For tests that need what's live at a place: since 11-02 that reaches only a walker standing there (visit --as), never a reader
 * (--at). walkAt stands a test walker at room/place as its home (the world's own data, so the walker chose nothing) and walks
 * there as it, in a world of its own.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tool = join(import.meta.dir, "..", "..", "tools", "visit.ts");

export function walkAt(room: string, place: string, env: Record<string, string | undefined> = {}, ...verbs: string[]) {
  const d = mkdtempSync(join(tmpdir(), "walk-at-"));
  const homes = join(d, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { walker: `${room}/${place}` } }));
  const r = Bun.spawnSync(["bun", tool, "--as", "walker", ...verbs], {
    env: { ...process.env, ...env, WHEREABOUTS_FILE: join(d, "where.json"), WHEREABOUTS_HOMES: homes, MARKS_FILE: join(d, "marks.json"), REACH_DIR: join(d, "reach") },
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
