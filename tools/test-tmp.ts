/**
 * Every `bun test` run gets one temp folder, gone when the run ends (preloaded by bunfig.toml). The tests make their folders with
 * mkdtempSync(tmpdir()) and leave them, which can fill /tmp's inodes for the whole machine.
 * Fixed here, not in individual test files, so a test that forgets can't bring it back. A run that's
 * killed leaves one folder, not thousands. Tests that spell out /tmp themselves aren't covered; those name their own files and remove them.
 */
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = mkdtempSync(join(tmpdir(), "c3d-test-run-"));
process.env.TMPDIR = run;
// The person's hand over the season (interaction/season.ts) is read from a live file whenever the season is read: a test must never
// read their real one, or the day they turn the season every dated test would move with it.
process.env.COMMONS_SEASON_HAND = join(run, "no-season-hand.jsonl");
// A global afterAll, not process.on("exit"): under `bun test` the exit handler doesn't run (the folder stayed, full).
afterAll(() => { try { rmSync(run, { recursive: true, force: true }); } catch {} });
