/** A made-up place for tests of the sky: open sea in the north Atlantic, on the 45th meridian west, so its clock is three hours behind UTC.
 *  The sun and the moon ask COMMONS_HOUSE where they stand, and with none named that's Greenwich. Each file that wants it says atSea() at its
 *  top, before anything is worked out: it holds while that file's tests run and is put back after them. */
import { afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function atSea(): void {
  const saved = process.env.COMMONS_HOUSE, dir = mkdtempSync(join(tmpdir(), "at-sea-")), file = join(dir, "house.json");
  writeFileSync(file, JSON.stringify({ household: { place: { lat: 33, lon: -45 } } }));
  process.env.COMMONS_HOUSE = file;
  beforeAll(() => { process.env.COMMONS_HOUSE = file; });
  afterAll(() => { if (saved === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = saved; rmSync(dir, { recursive: true, force: true }); });
}
/** The hour there, as a UTC time. */
export const home = (month: number, day: number, h = 0, m = 0) => Date.UTC(2026, month - 1, day, h + 3, m);
