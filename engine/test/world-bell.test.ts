import { expect, test } from "bun:test";
import { HELD_FOR_MS, WorldBell, worldLine, type WorldFrame } from "../src/world-bell.ts";
import { OUTBOX_KEEP_MS } from "../src/world/core.ts";

// The seat's side of the ring: the engine says which rows ring; the shim obeys. A ring is one turn, with what rode
// along since said once (newest whole, the rest counted); a ride-along is never a turn; a resting or away seat is woken by nothing.

let seq = 0;
const f = (kind: string, ring: boolean, more: Record<string, unknown> = {}): WorldFrame => ({ type: "world", seq: ++seq, world: { kind, who: "ash", ...more }, at: { room: "river", place: "bank" }, past: false, ring });

test("a ring is a turn, in its own words; a ride-along isn't", () => {
  const b = new WorldBell({ quiet: () => false });
  expect(b.take(f("left", false))).toBeNull();
  expect(b.take(f("stayed", true))).toBe("Ash is here. Also, since: Ash left.");
  expect(b.take(f("called", true))).toBe("Ash is calling you."); // what rode along was said once
});

test("a burst of ride-alongs is no turn at all, and the next ring says the newest whole and counts the rest", () => {
  const b = new WorldBell({ quiet: () => false });
  for (const k of ["arrived", "left", "asleep", "marked", "arrived"]) expect(b.take(f(k, false))).toBeNull();
  expect(b.take(f("knock", true))).toBe("Ash knocked at your door. Also, since: Ash came to where you are. (and 4 more; look to see them)");
});

test("resting or away, nothing wakes the seat: rings ride along until it's back", () => {
  let state = "resting";
  const b = new WorldBell({ quiet: () => state === "resting" || state === "away" });
  expect(b.take(f("stayed", true))).toBeNull();
  state = "away";
  expect(b.take(f("called", true))).toBeNull();
  state = "working";
  expect(b.take(f("arrived", true))).toBe("Ash came to where you are. Also, since: Ash is calling you. (and 1 more; look to see them)");
});

test("it keeps the cursor for a reconnect, and a gap is said with the next ring, never a turn of its own", () => {
  const b = new WorldBell({ quiet: () => false });
  expect(b.since).toBeNull();
  b.take({ ...f("left", false), seq: 41 });
  b.take({ ...f("left", false), seq: 40 });
  expect(b.since).toBe(41);
  expect(b.take({ type: "world", gap: true, why: "no cursor: look afresh" })).toBeNull();
  expect(b.take(f("stayed", true))).toContain("Some of the world's news may be missing (no cursor: look afresh); look afresh.");
});

test("past the held limit the oldest go, and are still counted", () => {
  const b = new WorldBell({ quiet: () => false, heldMax: 3 });
  for (let i = 0; i < 10; i++) b.take(f("left", false));
  expect(b.take(f("stayed", true))).toContain("(and 9 more; look to see them)");
});

test("the words: an event's own if it has them, an unsigned mark says nothing of who, and a past one says where you were", () => {
  expect(worldLine({ type: "world", world: { kind: "oar", words: "The stroke waits on your oar." } })).toBe("The stroke waits on your oar.");
  expect(worldLine({ type: "world", world: { kind: "marked", mark: "stone" } })).toBe("Someone left a stone here.");
  expect(worldLine({ type: "world", world: { kind: "left", who: "cinder" }, at: { room: "commons", place: "entry" }, past: true })).toBe("Cinder left. (at commons/entry, where you were)");
  // Someone coming into your room somewhere else in it has words of its own, not the fallback's "came-in: Ash."
  expect(worldLine({ type: "world", world: { kind: "came-in", who: "ash" } })).toBe("Ash came into the room.");
});

test("what rode along longer than the world keeps it isn't promised to a look: it's counted as gone", () => {
  expect(HELD_FOR_MS).toBe(OUTBOX_KEEP_MS);
  let now = 1_000_000_000;
  let state = "resting";
  const b = new WorldBell({ quiet: () => state === "resting", now: () => now });
  for (let i = 0; i < 3; i++) b.take({ ...f("left", false), ts: now });
  now += HELD_FOR_MS + 1;
  b.take({ ...f("arrived", false), ts: now });
  state = "working";
  expect(b.take({ ...f("stayed", true), ts: now })).toBe("Ash is here. Also, since: Ash came to where you are. 3 things from more than ten minutes ago are gone from the world's news.");
});
