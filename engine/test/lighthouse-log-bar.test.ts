/**
 * The keeper's log sees the Verdemere cross the bar even when she is quicker than a watch. Since the chart went out
 * through the cut, the legs past the bar are 118-125 m, under a minute at five knots, and the log watches once a minute: reading only
 * "on the out-to-sea leg" let her cross between two watches unwritten. The log now reads which side of the bar she is on.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { LOG_ID, lighthouseLog } from "../src/world/kinds/lighthouse-log.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 11, 5, 22);
const open: WorldCore[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });

test("a crossing quicker than a watch is still written, out and in", () => {
  let boat: Record<string, unknown> = { at: "river-bar", leg: null };
  const stub: Kind = { kind: "boat-stub", nextWake: (_e, now) => now + 5_000, onWake: (_v, ctx) => ctx.set({ ...boat }) };
  const dir = mkdtempSync(join(tmpdir(), "log-bar-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: {} }));
  let now = T0;
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds: [lighthouseLog, stub], now: () => now, realClock: false, log: () => {} });
  open.push(core);
  core.start();
  expect(core.spawn("verdemere", "boat-stub", "dory/bar", boat).ok).toBe(true);
  const advance = (ms: number) => { for (let t = 0; t < ms; t += 5_000) { now += 5_000; core.tick(); } };
  const lines = () => ((core.entity(LOG_ID)!.data.lines ?? []) as { words: string }[]).map((l) => l.words);

  advance(65_000); // the first watch: she lies at the bar
  expect(lines()).not.toContain("The Verdemere out over the bar.");

  boat = { at: "fog-edge", leg: null }; // out over the bar and on to the fog's edge between two watches
  advance(65_000);
  expect(lines()).toContain("The Verdemere out over the bar.");

  boat = { at: "sea-gate", leg: null }; // home over the bar and up the cut between two watches
  advance(65_000);
  expect(lines()).toContain("The Verdemere in over the bar.");
  expect(lines().filter((w) => w.includes("over the bar")).length).toBe(2);
});
