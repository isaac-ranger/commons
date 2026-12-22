/**
 * The river as a feed, and the jetty lantern that shows it. The water under the bridge stays the real river
 * (the human behind this repository: "not on Earth"): a feed reads the river gauge on the world's own clock, so nobody's
 * tick pumps it, and the lantern in the room says it to whoever stands where the water can be seen. Off unless told, as the wind is.
 * Written before the kind.
 */
import { baseHouse } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { lantern, riverCurrent, riverKind, EVERY_MS, RETRY_MS } from "../src/world/kinds/river.ts";

const WALKS = baseHouse({}).walks;
const T0 = Date.UTC(2026, 10, 3, 4, 0, 0);
const MIN = 60_000, HOUR = 60 * MIN;
const open: WorldCore[] = [];
const made: string[] = [];
const prevHouse = process.env.COMMONS_HOUSE;
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  if (prevHouse === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = prevHouse;
});

function withHouseFeeds(feeds: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "world-river-house-")); made.push(dir);
  const path = join(dir, "house.json");
  writeFileSync(path, JSON.stringify({ household: { feeds } }));
  process.env.COMMONS_HOUSE = path;
  return path;
}

function world(kinds: Kind[]) {
  const dir = mkdtempSync(join(tmpdir(), "world-river-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "river/bank", ellis: "river/north-end", ash: "kitchen/north-door" } }));
  let clock = T0;
  const logged: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes, kinds, now: () => clock, log: (l) => logged.push(l) });
  open.push(core);
  return {
    core, logged,
    async advance(ms: number) { const to = clock + ms; core.advanceTo(to); clock = to; await Bun.sleep(30); }, // a read answers off the loop
    seen(who: string, at: string) { const [room, place] = at.split("/"); return core.describeFor(who, { room: room!, place: place! }).filter((d) => d.kind === "lantern").map((d) => d.words)[0]; },
  };
}
/** A USGS instantaneous-values reply, as waterservices writes it. */
const gauge = (at: number, cfs: number) => ({ value: { timeSeries: [{ values: [{ value: [{ value: String(cfs), dateTime: new Date(at).toISOString() }] }] }] } });

test("off unless told: no feed row and no call; the lantern says it has no reading, never a river drawn from nothing", async () => {
  let calls = 0;
  const w = world([riverKind({ get: () => { calls++; return gauge(T0, 32.4); }, told: () => false }), lantern]);
  await w.advance(2 * HOUR);
  expect([calls, w.core.entity("river-gauge")]).toEqual([0, null]);
  expect(w.seen("wren", "river/bank")).toContain("burns cool and dim");
});

test("told, it reads on its own clock, and the lantern says the real river from where the water can be seen, with its age", async () => {
  let calls = 0;
  const w = world([riverKind({ get: () => { calls++; return gauge(T0 - 5 * MIN, 32.4); }, told: () => true, deadlineMs: 200 }), lantern]);
  await w.advance(RETRY_MS); await w.advance(1); // a new feed first asks after its retry time (feed.ts)
  expect(calls).toBe(1);
  expect(w.seen("wren", "river/bank")).toBe("The jetty lantern burns warm: the water under the bridge is the real river's, 32.4 cubic feet a second. It sounds like a rushing, brown and quick. (the river gauge, 10 minutes ago)");
  expect(w.seen("ellis", "river/north-end")).toBeUndefined(); // the lantern and the water aren't in view from the north end
  expect(w.seen("ash", "kitchen/north-door")).toBeUndefined(); // another room: not asked
  await w.advance(EVERY_MS);
  expect(calls).toBe(2); // its own clock, with nobody calling
});

test("a reading goes unread by its own age at the moment you look, and a gauge that throws keeps the last reading", async () => {
  let fail = false;
  const w = world([riverKind({ get: () => { if (fail) throw new Error("the gauge is down"); return gauge(T0, 12); }, told: () => true, deadlineMs: 200 }), lantern]);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.seen("wren", "river/bank")).toContain("12 cubic feet a second");
  fail = true;
  await w.advance(2 * HOUR);
  expect(w.core.entity("river-gauge")!.data.reading).toMatchObject({ cfs: 12 }); // kept, not guessed over
  expect(w.seen("wren", "river/bank")).toContain("12 cubic feet a second"); // 2 h old: still within the gauge's 3 h
  await w.advance(2 * HOUR);
  expect(w.seen("wren", "river/bank")).toContain("burns cool and dim"); // 4 h old: unread, by its own age
});

test("a gauge that hangs can't hold the world up: the read times out and the world goes on", async () => {
  const w = world([riverKind({ get: () => new Promise(() => {}), told: () => true, deadlineMs: 50 }), lantern]);
  await w.advance(RETRY_MS); await Bun.sleep(120); await w.advance(1);
  expect(w.core.entity("river-gauge")!.data.reading).toBeUndefined();
  expect(w.seen("wren", "river/bank")).toContain("burns cool and dim");
});

test("a gauge answer of the wrong shape is no reading, not the end of the feed: the last reading stays, and it asks again", async () => {
  let strange = false;
  const w = world([riverKind({ get: () => (strange ? { value: { timeSeries: [{ values: [{ value: "nonsense" }] }] } } : gauge(T0, 12)), told: () => true, deadlineMs: 200 }), lantern]);
  await w.advance(RETRY_MS); await w.advance(1);
  strange = true;
  await w.advance(EVERY_MS); await w.advance(1);
  expect(w.core.entity("river-gauge")!.wake_at).not.toBeNull(); // still on its clock
  expect(w.seen("wren", "river/bank")).toContain("12 cubic feet a second");
});

test("a reading from hours ahead is a broken report and reads as unread, never as now", async () => {
  const w = world([riverKind({ get: () => gauge(T0 + 5 * HOUR, 40), told: () => true, deadlineMs: 200 }), lantern]);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.seen("wren", "river/bank")).toContain("burns cool and dim");
});

test("winter riverCurrent: dropping a sycamore twig reads live current + upstream creek pulse and drifts downstream to the bank and dory", () => {
  const WINTER = Date.UTC(2026, 11, 25, 18, 0, 0);
  const dir = mkdtempSync(join(tmpdir(), "world-current-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "river/mid-bridge", ellis: "river/bank", ash: "dory/channel", birch: "upriver/gorge-crossing" } }));
  let clock = WINTER;
  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [{ kind: "river-gauge" }, lantern, riverCurrent],
    now: () => clock,
    log: () => {},
  });
  open.push(core);
  core.start();
  expect(core.apply("wren", { op: "look" }).ok).toBe(true);
  expect(core.apply("ellis", { op: "look" }).ok).toBe(true);
  expect(core.apply("ash", { op: "look" }).ok).toBe(true);
  expect(core.apply("birch", { op: "look" }).ok).toBe(true);

  // Unread gauge: honest confession, no fabricated flow
  const unread = core.apply("wren", { op: "current.sound" });
  expect(unread.ok).toBe(true);
  expect(unread.words).toContain("gauge has not spoken lately");

  // Configure trial-house river gauges via COMMONS_HOUSE
  withHouseFeeds({
    river: {
      site: "90001000",
      source: "the valley river gauge",
      walk: [
        { site: "90001001", name: "Mill Creek near Town", label: "Mill Creek", place: "creek-mouth" },
        { site: "90001002", name: "the valley river at Stone Bridge", label: "Stone Bridge", place: "gauge-bridge" },
      ],
    },
  });

  // Spawn live gauge: lower gauge still trickle (1.2 cfs) while tributary is already flowing (9.5 cfs)!
  const obs = new Date(WINTER - 10 * MIN).toISOString();
  expect(core.spawn("river-gauge", "river-gauge", "river/bank", {
    reading: { cfs: 1.2, observed_at: obs, walk: { "90001001": { cfs: 9.5, observed_at: obs }, "90001002": { cfs: 4.1, observed_at: obs } } },
  }).ok).toBe(true);

  const seenWren = core.entity("wren")!.rev;
  const actsWren = core.entity("wren")!.acts;
  const dropped = core.apply("wren", { op: "current.test" }, { seen: { rev: seenWren, acts: actsWren } });
  expect(dropped.ok).toBe(true);
  expect(dropped.words).toContain("pale stripped sycamore twig");
  expect(dropped.words).toContain("1.2 cfs");
  expect(dropped.words).toContain("Mill Creek is already running 9.5 cfs");

  // Downstream at river/bank and dory/channel, another walker spots the twig within 5 minutes
  clock = WINTER + 2 * MIN;
  const bankDrift = core.describeFor("ellis", { room: "river", place: "bank" }).filter((d) => d.kind === "current").map((d) => d.words).join(" ");
  const doryDrift = core.describeFor("ash", { room: "dory", place: "channel" }).filter((d) => d.kind === "current").map((d) => d.words).join(" ");
  expect(bankDrift).toContain("pale stripped sycamore twig");
  expect(bankDrift).toContain("2 minutes ago");
  expect(doryDrift).toContain("third beam");

  // After 6 minutes it has drifted past and says nothing
  clock = WINTER + 6 * MIN;
  expect(core.describeFor("ellis", { room: "river", place: "bank" }).filter((d) => d.kind === "current")).toHaveLength(0);

  // At the un-gauged gorge crossing, current.sound honors the boundary of coverage
  const gorge = core.apply("birch", { op: "current.sound" });
  expect(gorge.ok).toBe(true);
  expect(gorge.words).toContain("Past the reservoir no gauge counts this water");
  expect(gorge.words).toContain("bare grey willows");
});

test("riverKind holds: past the gauge bridge (upper-dam, gorge-crossing) upriver stays ungauged even in flood", async () => {
  withHouseFeeds({
    river: {
      site: "90001000",
      source: "the valley river gauge",
      walk: [
        { site: "90001001", name: "Mill Creek near Town", label: "Mill Creek", place: "creek-mouth" },
        { site: "90001002", name: "the valley river at Stone Bridge", label: "Stone Bridge", place: "gauge-bridge" },
      ],
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "world-upriver-holds-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { wren: "upriver/gauge-bridge", birch: "upriver/gorge-crossing", ash: "upriver/upper-dam" } }));
  const obs = new Date(T0 - 5 * MIN).toISOString();
  const multi = {
    value: {
      timeSeries: [
        { sourceInfo: { siteCode: [{ value: "90001000" }] }, values: [{ value: [{ value: "400", dateTime: obs }] }] },
        { sourceInfo: { siteCode: [{ value: "90001002" }] }, values: [{ value: [{ value: "350", dateTime: obs }] }] },
        { sourceInfo: { siteCode: [{ value: "90001001" }] }, values: [{ value: [{ value: "80", dateTime: obs }] }] },
      ],
    },
  };
  let clock = T0;
  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [riverKind({ get: () => multi, told: () => true, deadlineMs: 200 }), lantern],
    now: () => clock,
    log: () => {},
  });
  open.push(core);
  core.start();
  core.apply("wren", { op: "look" });
  core.apply("birch", { op: "look" });
  core.apply("ash", { op: "look" });
  clock += RETRY_MS + 1;
  core.advanceTo(clock);
  await Bun.sleep(40);
  expect(core.holdsFor("wren")["upriver"]).toBe("high");
  expect(core.holdsFor("birch")["upriver"]).toBe("ungauged");
  expect(core.holdsFor("ash")["upriver"]).toBe("ungauged");
});

test("a restart keeps the same readings and drops only those whose station changed or went off", async () => {
  const { windKind } = await import("../src/world/kinds/wind.ts");
  const { fogKind } = await import("../src/world/kinds/fog.ts");
  const dir = mkdtempSync(join(tmpdir(), "weather-move-")); made.push(dir);
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { ash: "river/bank" } }));
  let now = T0, calls = 0;
  const restart = (station: string, site: string, enabled = true) => {
    withHouseFeeds({ weather: { station }, river: { site } });
    const obs = () => {
      calls++;
      return { properties: { timestamp: new Date(now).toISOString(), visibility: { value: 200 }, windSpeed: { value: 19 }, windDirection: { value: 10 } } };
    };
    const told = () => enabled;
    const kinds = [lantern, windKind({ get: obs, seed: told }), fogKind({ get: obs, told }),
      riverKind({ get: () => { calls++; return gauge(now, 23.2); }, told })];
    const c = new WorldCore({ folder: join(dir, "db"), walks: WALKS, homes, now: () => now, kinds });
    open.push(c);
    c.start();
    return c;
  };
  const read = async (core: WorldCore) => { now += RETRY_MS + 1; core.advanceTo(now); await Bun.sleep(30); };
  const keys = ["wind", "fog", "river-gauge"];
  const loaded = (core: WorldCore) => keys.map(k => Boolean(core.entity(k)?.data.reading));
  const close = () => open.pop()!.close();
  let c = restart("TEST", "90001000");
  await read(c);
  expect(loaded(c)).toEqual([true, true, true]); close();
  c = restart("TEST", "90001000");
  expect(loaded(c)).toEqual([true, true, true]); close();
  c = restart("TEST", "90001009");
  expect(loaded(c)).toEqual([true, true, false]);
  expect(c.describeFor("ash", { room: "river", place: "bank" }).find(x => x.kind === "lantern")!.words).not.toContain("23.2");
  await read(c); expect(loaded(c)).toEqual([true, true, true]); close();
  c = restart("WEST", "90001009");
  expect(loaded(c)).toEqual([false, false, true]);
  await read(c); expect(loaded(c)).toEqual([true, true, true]); close();
  const previous = calls;
  c = restart("WEST", "90001009", false);
  expect(loaded(c)).toEqual([false, false, false]);
  await read(c); expect(calls).toBe(previous); close();
  c = restart("WEST", "90001009");
  expect(loaded(c)).toEqual([false, false, false]);
  await read(c); expect(loaded(c)).toEqual([true, true, true]);
});

test("a moved house cannot see a former reading or accept a late answer for a former source", async () => {
  withHouseFeeds({ river: { site: "90001000" } });
  let finish!: (v: unknown) => void;
  let count = 0;
  const w = world([riverKind({
    told: () => true,
    get: () => ++count === 1 ? gauge(T0, 5) : new Promise(resolve => { finish = resolve; }),
  }), lantern]);
  await w.advance(RETRY_MS); await w.advance(1);
  expect(w.seen("wren", "river/bank")).toContain("5 cubic feet");
  await w.advance(EVERY_MS);
  withHouseFeeds({ river: { site: "90001999" } });
  expect(w.seen("wren", "river/bank")).toContain("burns cool and dim");
  finish(gauge(T0, 81));
  await w.advance(1);
  expect(w.core.entity("river-gauge")!.data.reading).toBeUndefined();
});
