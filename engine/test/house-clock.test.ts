// Use a real household file in each case. The host's clock is independent.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eventStamp, homeZone } from "../../interaction/house-clock.ts";
import { seasonOf } from "../../interaction/season.ts";
import { clock as boatClock } from "../../interaction/boat-laws.ts";
import { formatWallClock } from "../../interaction/wall-line.ts";
import { formatKeptDate } from "../src/agent-frame.ts";
import { dayOf } from "../../tools/register-words.ts";
import { houseHour as lakeHour } from "../src/world/kinds/lake.ts";
import { houseHour as airHour } from "../src/world/kinds/air.ts";
import board from "../src/world/kinds/noticeboard.ts";
import { monthTurns, rainBetween } from "../src/world/kinds/waters.ts";

function atHouse(zone: string | null, read: () => void) {
  const dir = mkdtempSync(join(tmpdir(), "local-clock-"));
  const saved = process.env.COMMONS_HOUSE;
  try {
    process.env.COMMONS_HOUSE = join(dir, "house.json");
    writeFileSync(process.env.COMMONS_HOUSE, JSON.stringify({ household: { place: { tz: zone } } }));
    read();
  } finally {
    if (saved === undefined) delete process.env.COMMONS_HOUSE;
    else process.env.COMMONS_HOUSE = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a single moment on two sides of midnight belongs to each house's own day", () => {
  const at = Date.parse("2026-12-01T01:20:00Z");
  const before = Date.parse("2026-11-30T23:00:00Z");
  atHouse("America/New_York", () => {
    expect(airHour(at)).toBeCloseTo(20 + 20 / 60, 9);
    expect(lakeHour(at)).toBeCloseTo(airHour(at), 9);
    expect(boatClock(at)).toBe("20:20");
    expect(eventStamp(before, at)).toBe("18:00");
    expect(dayOf(new Date(at).toISOString())).toBe("11/30/2026");
    expect(formatWallClock(at, at)).toBe("20:20");
    expect(formatKeptDate(at)).toBe("Mon, Nov 30, 2026, 20:20");
    expect(seasonOf(at, []).step).toBe("late-fall");
  });
  for (const zone of [null, "no/zone"]) atHouse(zone, () => {
    expect(homeZone()).toBe("Europe/London");
    expect(lakeHour(at)).toBeCloseTo(1 + 20 / 60, 9);
    expect(airHour(at)).toBeCloseTo(lakeHour(at), 9);
    expect(boatClock(at)).toBe("01:20");
    expect(eventStamp(before, at)).toBe("Mon, Nov 30, 23:00");
    expect(dayOf(new Date(at).toISOString())).toBe("12/1/2026");
    expect(formatWallClock(at, at)).toBe("01:20");
    expect(formatKeptDate(at)).toBe("Tue, Dec 1, 2026, 01:20");
    expect(seasonOf(at, []).step).toBe("winter");
  });
});

test("rain changes rate at the local turn, including a quarter-hour offset", () => {
  atHouse("Asia/Kathmandu", () => {
    const turn = Date.parse("2026-01-31T18:15:00Z");
    expect(monthTurns(turn - 1, turn + 1)).toEqual([turn]);
    expect(monthTurns(turn, turn + 1)).toEqual([]);
    expect(monthTurns(turn - 1, turn)).toEqual([]);
    const rain = [31, 56], start = turn - 1800000, end = turn + 1800000;
    const total = rainBetween(start, end, rain);
    expect(total).toBeCloseTo(1.5 / 24, 12);
    expect(total).toBeCloseTo(rainBetween(start, turn, rain) + rainBetween(turn, end, rain), 12);
  });
});

test("the new month follows the local date across a summer time change", () => {
  atHouse("Europe/London", () => {
    expect(monthTurns(Date.parse("2026-03-01T00:00:00Z"), Date.parse("2026-11-02T00:00:00Z"))).toEqual([
      "2026-03-31T23:00:00Z", "2026-04-30T23:00:00Z", "2026-05-31T23:00:00Z", "2026-06-30T23:00:00Z",
      "2026-07-31T23:00:00Z", "2026-08-31T23:00:00Z", "2026-09-30T23:00:00Z", "2026-11-01T00:00:00Z",
    ].map((s) => Date.parse(s)));
  });
});

test("the visitor gets the house time on a closer read only, without a location", () => {
  atHouse("Asia/Kathmandu", () => {
    const at = Date.parse("2026-01-31T18:20:00Z");
    const ctx = { now: at + 5000, wall: { read: () => [{ by: "jo", slot: null, at, title: "A card", words: "One line" }] } };
    const read = (closer: boolean) => board.share!({ data: {} } as any, { place: "board", closer } as any, ctx as any) as any;
    expect(read(false).state.kept).toBeUndefined();
    const close = read(true);
    expect(close.state.kept[0]).toMatchObject({ at: new Date(at).toISOString(), clock: "00:05" });
    expect(JSON.stringify(close)).not.toContain("Kathmandu");
  });
});
