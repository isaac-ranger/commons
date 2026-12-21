/**
 * A walk tells the rooms on the way, and can be walked a room at a time.
 *
 * the human behind this repository: "A join walks the body and makes the walker experience the walk itself, that's the point."
 * "You are actually moving through the world, and the world gives you information about the room you are in as you move,
 * ending when yiou reach the destination." "Not a backgrounded \"Move from trailhead to workshop and tell me when I'm there\"".
 * Until now the door's walk to a named place answered "Walked to the workshop (14 steps, via ...)" with the names of the places
 * crossed and nothing of what any of them was like.
 *
 * Check: each observation has to reach the walker while the body is still at that place. So the paced walk is
 * checked against the world's own record after every leg: the room the answer told is the room the body stands in, and the
 * walk has not gone on.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { closeHouses, doorHouse, HOUSE } from "./helpers/door-house.ts";

const NOON = Date.UTC(2026, 11, 7, 20, 0, 0);
afterEach(closeHouses);

const walk = (room: string) => JSON.parse(readFileSync(join(HOUSE.walks, `${room}.json`), "utf8")) as { start?: string; places: Record<string, { name?: string }> };
const startOf = (room: string) => `${room}/${walk(room).start ?? Object.keys(walk(room).places)[0]}`;
const nameOf = (at: { room: string; place: string }) => walk(at.room).places[at.place]?.name ?? at.place;
type WalkFacts = { arrived: boolean; rooms_left: string[]; pace: string; status: string; steps: number };

/** Walk from the kitchen to the workshop a room at a time; what each leg answered and where the world then had the body. */
async function byRoom() {
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  const legs: Array<{ text: string; at: { room: string; place: string }; walk: WalkFacts }> = [];
  for (let i = 0; i < 12; i++) {
    const r = await h.door.go({ to: "workshop", pace: "room" });
    expect(r.ok).toBe(true);
    const at = h.core.rules.where("ellis")!.at;
    legs.push({ text: r.text, at: { ...at }, walk: (r.facts as { walk: WalkFacts }).walk });
    if (legs[legs.length - 1]!.walk.arrived) break;
  }
  return legs;
}

test("a room at a time: each leg ends in the next room, says so while the body is there, and the walk waits", async () => {
  const legs = await byRoom();
  expect(legs.length).toBeGreaterThanOrEqual(2); // the kitchen and the workshop are not next door
  const rooms = ["kitchen", ...legs.map((l) => l.at.room)];
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]!, last = i === legs.length - 1;
    expect(leg.at.room).not.toBe(rooms[i]);                 // one new room a leg, never none
    expect(leg.text).toContain(nameOf(leg.at));             // the answer tells the place the world has the body in now
    expect(leg.walk.arrived).toBe(last);
    expect(leg.walk.pace).toBe("room");
    if (!last) {
      expect(leg.at.room).not.toBe("workshop");
      expect(leg.text).toContain("Toward");                 // the line that stays the same every leg: where to, what is ahead
      expect(leg.text).toContain("Go on when you choose to.");
      expect(leg.walk.rooms_left.length).toBe(legs.length - 1 - i);
    }
  }
  expect(legs[legs.length - 1]!.at.room).toBe("workshop");
  expect(legs[legs.length - 1]!.walk.rooms_left).toEqual([]);
});

test("walked in one go, the rooms on the way are told in order before the arrival, each once", async () => {
  const legs = await byRoom();
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  const r = await h.door.go({ to: "workshop" });
  expect(r.ok).toBe(true);
  expect(h.core.rules.where("ellis")!.at.room).toBe("workshop");
  expect((r.facts as { walk: WalkFacts }).walk.arrived).toBe(true);
  const walkedLine = r.text.indexOf("Walked to");
  expect(walkedLine).toBeGreaterThan(0);
  let from = 0;
  for (const leg of legs.slice(0, -1)) {            // every room between, as its first place was named to the paced walker
    const told = r.text.indexOf(`${nameOf(leg.at)}. `, from);
    expect(told).toBeGreaterThanOrEqual(from);
    expect(told).toBeLessThan(walkedLine);
    from = told + 1;
  }
  expect(r.text).not.toContain(", via ");           // the old line of names alone is gone
});

test("a walk inside one room says nothing of rooms on the way", async () => {
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  const r = await h.door.go({ to: "kitchen", pace: "room" });
  expect(r.text).toContain("already");
});

test("a room at a time is told briefly: its one line, who is there and the ways on; the rest waits for a look", async () => {
  // the human behind this repository: "objects should only carry a brief description unless you interact with them"; "Don't clog context
  // on a life story while walking through the room"; "The rooms have to have memories, you just don't need to know them
  // all as you're walking to the bathroom".
  const h = doorHouse({ home: startOf("kitchen"), at: NOON });
  let arrived = false;
  for (let i = 0; i < 12 && !arrived; i++) {
    const r = await h.door.go({ to: "workshop", pace: "room" });
    const at = h.core.rules.where("ellis")!.at;
    const told = r.text.slice(r.text.lastIndexOf(nameOf(at)));     // the room the leg stopped in, as it was told
    expect(told.length).toBeLessThan(500);
    expect(told).toContain("Ways on: ");
    expect(r.text).not.toContain("the house's clock");               // the light is a look's
    expect(r.text).not.toContain("Here you can act on");             // and what can be done here
    expect(r.text).not.toContain("worth framing");                   // and the wall's invitation, said at every stop before
    arrived = (r.facts as { walk: WalkFacts }).walk.arrived;
  }
  expect(arrived).toBe(true);
  // The room kept everything: the look the walker now chooses gives the place whole, as a first look, not "As you left it".
  const look = await h.door.look({});
  expect(look.text).toContain("Oak benches stand against the wall");
  expect(look.text).not.toContain("As you left it");
});
