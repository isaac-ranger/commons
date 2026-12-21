/**
 * Talking means awake.
 *
 * the human behind this repository: "My own screen, while in this workshop, shows you as asleep in trailhead, which is all wrong".
 * "And talking means awake, obviously". The world called a body asleep IDLE_MIN after its last step or deliberate act, and
 * a word said in a room was neither: it read the person themselves as asleep in the workshop while they spoke there.
 *
 * The world's half is one act, `stir`: the talk's word that this one has just spoken. It wakes the body where it stands, moves
 * nothing, and needs no look first, because the talk never looked. It is not a look: a look is the body's own and spends what a
 * living thing says once a day.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDLE_MIN } from "../../interaction/whereabouts.ts";
import { intent } from "../src/world/intent.ts";
import { closeHouses, doorHouse, HOUSE } from "./helpers/door-house.ts";

const NOON = Date.UTC(2026, 11, 7, 20, 0, 0);
afterEach(closeHouses);
const startOf = (room: string) => `${room}/${(JSON.parse(readFileSync(join(HOUSE.walks, `${room}.json`), "utf8")) as { start: string }).start}`;

test("a body gone still past the idle time is awake again, where it stood, when the talk says it spoke", async () => {
  const o = { home: startOf("kitchen"), at: NOON };
  const h = doorHouse(o);
  await h.door.look();                                   // the seat's own look: awake, at noon
  expect(h.core.awake("ellis")).toBe(true);
  o.at = NOON + (IDLE_MIN + 1) * 60_000;
  expect(h.core.awake("ellis")).toBe(false);             // nothing but a step or an act kept it awake until now
  const before = h.core.rules.where("ellis");

  const said = await intent(h.core, "ellis", { verb: "stir" }, null);   // no seen: the talk has never looked
  expect(said.ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(true);
  expect(h.core.rules.where("ellis")).toEqual(before);   // the same place and the same revision: nothing moved

  o.at += (IDLE_MIN - 1) * 60_000;
  expect(h.core.awake("ellis")).toBe(true);              // and it lasts as long as any act does
  o.at += 2 * 60_000;
  expect(h.core.awake("ellis")).toBe(false);
});

test("a name with no body in the world has nothing to wake, and is told so", async () => {
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  const r = await intent(h.core, "nobody-here", { verb: "stir" }, null);
  expect(r.ok).toBe(false);
});

test("waking by a word is not a look: it shows nothing and spends nothing", async () => {
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  const r = await intent(h.core, "ellis", { verb: "stir" }, null);
  expect(r.ok).toBe(true);
  expect(Object.keys(r).sort()).toEqual(["ok", "seen"]);  // no view, no company, no words of any living thing
});

test("a seat that stops listening where it stands is asleep there at once, and its next word wakes it where it lies", async () => {
  // The other side of stir: a leave used to leave a figure awake and deaf in the room for the idle time.
  const o = { home: startOf("kitchen"), at: NOON };
  const h = doorHouse(o);
  await h.door.look();
  expect(h.core.awake("ellis")).toBe(true);
  const before = h.core.rules.where("ellis");

  const left = await intent(h.core, "ellis", { verb: "settle" }, null);   // no seen: the talk has never looked
  expect(left.ok).toBe(true);
  expect(Object.keys(left).sort()).toEqual(["ok", "seen"]);
  expect(h.core.awake("ellis")).toBe(false);             // asleep now, not in half an hour
  expect(h.core.rules.where("ellis")).toEqual(before);   // the same place and the same revision: nothing moved

  expect((await intent(h.core, "ellis", { verb: "settle" }, null)).ok).toBe(true);   // already asleep: as it was
  expect(h.core.awake("ellis")).toBe(false);

  expect((await intent(h.core, "ellis", { verb: "stir" }, null)).ok).toBe(true);     // the seat speaks again
  expect(h.core.awake("ellis")).toBe(true);
  expect(h.core.rules.where("ellis")).toEqual(before);
});

test("a name with no body in the world has nothing to settle, and is told so", async () => {
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  expect((await intent(h.core, "nobody-here", { verb: "settle" }, null)).ok).toBe(false);
});

test("the later of a leave and a word stands, whichever reaches the world first", async () => {
  const o = { home: startOf("kitchen"), at: NOON };
  const h = doorHouse(o);
  await h.door.look();
  const iso = (ms: number) => new Date(ms).toISOString();
  const say = (args: Record<string, unknown>, verb: "stir" | "settle") => intent(h.core, "ellis", { verb, args }, null);

  // Left at +1 s, then spoke at +5 s and was awake; the leave's word to the world was held and lands last.
  o.at = NOON + 10_000;
  expect((await say({ at: iso(NOON + 5_000) }, "stir")).ok).toBe(true);
  const late = await say({ before: iso(NOON + 1_000) }, "settle");
  expect(late.ok).toBe(false);                            // refused: awake since that leave
  expect(h.core.awake("ellis")).toBe(true);

  // The everyday case: goodnight said at +20 s, the leave at +21 s; the leave's word lands first and the goodnight's last.
  o.at = NOON + 30_000;
  expect((await say({ before: iso(NOON + 21_000) }, "settle")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(false);
  expect((await say({ at: iso(NOON + 20_000) }, "stir")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(false);              // an older word wakes nobody
  // And a word after the leave does.
  expect((await say({ at: iso(NOON + 25_000) }, "stir")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(true);

  // A step is an act of the body's own: a leave from before it doesn't put the walker to sleep where they arrived.
  o.at = NOON + 60_000;
  const left = iso(NOON + 55_000);
  await h.door.go({ to: "workshop", pace: "room" });      // moved, after the leave was accepted
  expect((await say({ before: left }, "settle")).ok).toBe(false);
  expect(h.core.awake("ellis")).toBe(true);
});

test("a second leave of a body already asleep still counts, and a body asleep by the idle time alone wakes at any word", async () => {
  const o = { home: startOf("kitchen"), at: NOON };
  const h = doorHouse(o);
  await h.door.look();
  const iso = (ms: number) => new Date(ms).toISOString();
  const say = (args: Record<string, unknown>, verb: "stir" | "settle") => intent(h.core, "ellis", { verb, args }, null);

  // Leave at +1 s; a DM at +2 s whose wake is delayed; leave again at +3 s; then the DM's wake arrives.
  o.at = NOON + 5_000;
  expect((await say({ before: iso(NOON + 1_000) }, "settle")).ok).toBe(true);
  expect((await say({ before: iso(NOON + 3_000) }, "settle")).ok).toBe(true);   // already asleep, and the newer leave is kept
  expect((await say({ at: iso(NOON + 2_000) }, "stir")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(false);              // the word is older than the second leave
  expect((await say({ before: iso(NOON + 1_500) }, "settle")).ok).toBe(true);   // an older leave arriving late changes nothing
  expect((await say({ at: iso(NOON + 4_000) }, "stir")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(true);               // a word after it wakes

  // Asleep by the idle time alone: half a second past it, a fresh word wakes at once.
  const expiry = NOON + 4_000 + IDLE_MIN * 60_000;
  o.at = expiry + 500;
  expect(h.core.awake("ellis")).toBe(false);
  expect((await say({ at: iso(o.at) }, "stir")).ok).toBe(true);
  expect(h.core.awake("ellis")).toBe(true);
});
