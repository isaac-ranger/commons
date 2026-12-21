/**
 * Where a household's own files are (lane 6): one rule for every
 * reader that looks for one by name (the renames map, the seats, the things, the theatre bill). Beside the house file
 * (COMMONS_HOUSE) first; else beside the household's walk folder (COMMONS_HOUSEHOLD_WALKS's parent, which is how our house runs
 * until its house.json moves out of engine/); the first that exists, or none. A file a variable names is each caller's own
 * business, and is asked before this.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export function householdFileBeside(name: string, house: string | null, env: Record<string, string | undefined> = process.env): string | null {
  const walks = env.COMMONS_HOUSEHOLD_WALKS?.trim();
  for (const dir of [house ? dirname(house) : null, walks ? dirname(walks) : null]) {
    const f = dir ? join(dir, name) : null;
    if (f && existsSync(f)) return f;
  }
  return null;
}
