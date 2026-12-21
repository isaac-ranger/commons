/** interaction/room-renames.ts: the one reader of base/room-renames.json. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { oldIdsOf, readRenames, resolveId, RENAMES_FILE } from "../room-renames.ts";

const dir = mkdtempSync(join(tmpdir(), "room-renames-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const map = (renames: unknown, name = `m${Math.random()}.json`) => { const f = join(dir, name); writeFileSync(f, JSON.stringify({ renames })); return readRenames(f); };
const PINNED = { birch: "after-rain", linden: "guest-room", verdemere: "island", "upriver/mast-road": "upriver/gauge-bridge", "upriver/el-capitan": "upriver/upper-dam" };

test("no file, no renames: an id comes back as it was", () => {
  const r = readRenames(join(dir, "none.json"));
  expect(r).toEqual({ rooms: {}, places: {}, problems: [] });
  expect(resolveId("birch/window-seat", r)).toBe("birch/window-seat");
  expect(oldIdsOf("birch/window-seat", r)).toEqual([]);
});

test("the pinned map: a room carries its places and things; a place renames alone", () => {
  const r = map(PINNED);
  expect(r.problems).toEqual([]);
  expect(resolveId("birch", r)).toBe("after-rain");
  expect(resolveId("birch/window-seat", r)).toBe("after-rain/window-seat");
  expect(resolveId("birch/boat-drawer", r)).toBe("after-rain/boat-drawer");
  expect(resolveId("upriver/mast-road", r)).toBe("upriver/gauge-bridge");
  expect(resolveId("upriver/gorge", r)).toBe("upriver/gorge");
  expect(resolveId("kitchen/cup-shelf", r)).toBe("kitchen/cup-shelf");
  expect(resolveId("after-rain/window-seat", r)).toBe("after-rain/window-seat"); // a new id is already itself
});

test("old ids of an id: what a receipt or a save written before the rename would hold", () => {
  const r = map(PINNED);
  expect(oldIdsOf("after-rain/boat-drawer", r)).toEqual(["birch/boat-drawer"]);
  expect(oldIdsOf("upriver/gauge-bridge", r)).toEqual(["upriver/mast-road"]);
  expect(oldIdsOf("island", r)).toEqual(["verdemere"]);
  expect(oldIdsOf("kitchen/cup-shelf", r)).toEqual([]);
  expect(oldIdsOf("birch/boat-drawer", r)).toEqual(["birch/boat-drawer"]); // asked by an old id: the old ids of its newest, itself among them
});

test("a room and one of its places both renamed: the place key is written in the room's newest id", () => {
  const r = map({ birch: "after-rain", "after-rain/old-seat": "after-rain/window-seat" });
  expect(resolveId("birch/old-seat", r)).toBe("after-rain/window-seat");
  expect(oldIdsOf("after-rain/window-seat", r)).toEqual(["after-rain/old-seat", "birch/old-seat", "birch/window-seat"]);
});

test("append-only means chains: an id resolves to the end of its chain, and its old ids reach back to the start", () => {
  const r = map({ birch: "after-rain", "after-rain": "dusk", "dusk/old-seat": "dusk/window-seat" });
  expect(r.problems).toEqual([]);
  expect(resolveId("birch/window-seat", r)).toBe("dusk/window-seat");
  expect(resolveId("birch/old-seat", r)).toBe("dusk/window-seat");
  expect(oldIdsOf("dusk", r)).toEqual(["after-rain", "birch"]);
  expect(oldIdsOf("dusk/window-seat", r)).toContain("birch/window-seat");
  expect(oldIdsOf("dusk/window-seat", r)).toContain("after-rain/old-seat");
});

test("a place renamed under its room's old id, then the room renamed: the place resolves, and its old ids reach the start", () => {
  const r = map({ "dock/tap": "dock/spout", dock: "wharf" });
  expect(resolveId("dock/tap", r)).toBe("wharf/spout");
  expect(resolveId("dock/spout", r)).toBe("wharf/spout");
  expect(oldIdsOf("wharf/spout", r)).toEqual(["dock/spout", "dock/tap"]);
});

test("a long chain resolves to its end, however long (257 links stopped one short)", () => {
  const renames: Record<string, string> = {};
  for (let i = 0; i < 257; i++) renames[`r${i}`] = `r${i + 1}`;
  const r = map(renames);
  expect(r.problems).toEqual([]);
  expect(resolveId("r0/seat", r)).toBe("r257/seat");
  expect(oldIdsOf("r257", r)).toHaveLength(257);
});

test("a loop through both maps (dock -> wharf, wharf/tap -> dock/tap): the place redirect is left out and named, the room rename still works", () => {
  const r = map({ dock: "wharf", "wharf/tap": "dock/tap" });
  expect(r.rooms).toEqual({ dock: "wharf" });
  expect(r.places).toEqual({});
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0]).toContain("wharf/tap");
  expect(resolveId("dock/tap", r)).toBe("wharf/tap");
  expect(resolveId("dock/bollard", r)).toBe("wharf/bollard");
});

test("a loop is cut at its newest redirect; a valid redirect that led into it is kept, in any order of the file", () => {
  const r = map({ "dock/pump": "dock/tap", dock: "wharf", "wharf/tap": "dock/tap" });
  expect(r.places).toEqual({ "dock/pump": "dock/tap" });
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0]).toStartWith("wharf/tap");
  expect(resolveId("dock/pump", r)).toBe("wharf/tap");
  expect(oldIdsOf("wharf/tap", r)).toContain("dock/pump");
  const r2 = map({ dock: "wharf", "wharf/tap": "dock/tap", "dock/pump": "dock/tap" });
  expect(r2.places).toEqual({ "dock/pump": "dock/tap" });
  expect(resolveId("dock/pump", r2)).toBe("wharf/tap");
});

test("a circle in one map is cut alone; a rename leading into it is kept, in either order", () => {
  for (const m of [{ pump: "tap", tap: "spout", spout: "tap" }, { tap: "spout", spout: "tap", pump: "tap" }]) {
    const r = map(m);
    expect(r.rooms).toEqual({ pump: "tap" });
    expect(r.problems).toHaveLength(1);
  }
  for (const m of [{ "d/pump": "d/tap", "d/tap": "d/spout", "d/spout": "d/tap" }, { "d/tap": "d/spout", "d/spout": "d/tap", "d/pump": "d/tap" }]) {
    expect(map(m).places).toEqual({ "d/pump": "d/tap" });
  }
});

test("a broken map is said plainly and its broken entries left out; it never throws", () => {
  const r = map({ a: "b", b: "a", linden: 7, "kitchen": "kitchen/shelf", ok: "fine" });
  expect(r.rooms).toEqual({ ok: "fine" });
  expect(r.problems).toHaveLength(3); // the a-b circle, linden isn't a string, a room to a place
  expect(resolveId("a/x", r)).toBe("a/x");
  expect(readRenames(join(dir, "bad.json")).problems).toEqual([]);
  writeFileSync(join(dir, "bad.json"), "{ not json");
  expect(readRenames(join(dir, "bad.json")).problems[0]).toContain("can't be read");
});

test("this checkout ships no map yet", () => {
  expect(readRenames(RENAMES_FILE).problems).toEqual([]);
});
