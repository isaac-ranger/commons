/**
 * What the house's living things hold reaches the door's words. The keepers wrote lines for a thing's own states:
 * the fog "haze", the flock "roosting", the river "risen". Until this, the door chose by the hour and the season and nothing else,
 * so every line written for a living state reached nobody.
 *
 * The world says what its living things hold where you stand: a living kind names, for the records it speaks for, the key of the
 * state held (Kind.holds), and the world's intent `holds` answers with those a walker may see from their place. The door asks once
 * a look. The hour stays the door's clock's, the one the arrival's first sentence is told by.
 *
 * These walk the real door over a world with a made-up living thing, so no keeper's kind is spoken for here: each keeper wires
 * their own (the river's is riverGaugeStates). The second half asks the world itself what leaves it.
 */
import { afterEach, expect, spyOn, test } from "bun:test";
import type { Kind } from "../src/world/core.ts";
import { intent } from "../src/world/intent.ts";
import { dayPartAt } from "../../interaction/door-words.ts";
import { closeHouses, doorHouse, madeHouse, type DoorFacts } from "./helpers/door-house.ts";

const NIGHT = Date.UTC(2026, 10, 29, 0, 0, 0); // midnight at the house
const NOON = Date.UTC(2026, 10, 29, 12, 0, 0);
const LAID = "A game is laid on the green cloth, and somebody's turn is waiting.";
const BARE = "The green cloth is bare.";
const UNREAD = "Whether a game is on, nobody has said.";

afterEach(closeHouses);

/** A house whose arcade has words for a table laid, a table bare and not knowing which, and none for the hour. */
const arcadeWithATable = () => madeHouse((book) => { book.rooms["arcade"] = { ...(book.rooms["arcade"] ?? { id: "arcade" }), says: { laid: LAID, bare: BARE, unread: UNREAD } }; });
/** A made-up living thing: a table in the arcade that says which of its keeper's states it holds, for whichever records it names. */
const table = (holding: () => Record<string, string> | undefined): Kind => ({
  kind: "test-table",
  seeds: () => [{ id: "test-table", room: "arcade", place: "table", data: {} }],
  holds: () => holding(),
});
const words = (look: { facts?: unknown }) => (look.facts as DoorFacts).door_words;
const now = (look: { facts?: unknown }) => words(look)?.now ?? [];

test("a living thing's state, named in its keeper's own key, chooses the room's line at the door, and the line follows the state", async () => {
  let holding = "bare";
  const { door } = doorHouse({ home: "arcade/door", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: holding }))] });
  const first = await door.look();
  expect(first.ok).toBe(true);
  expect(now(first)).toContainEqual({ id: "arcade", state: "bare", words: BARE });
  expect(first.text).toContain(BARE);
  expect(words(first)?.living).toBe("read");
  holding = "laid";
  const second = await door.look();
  expect(now(second)).toContainEqual({ id: "arcade", state: "laid", words: LAID });
  expect(second.text).toContain(LAID); // what changed in the room is said on the look that finds it changed
  expect(second.text).not.toContain(BARE);
});

test("walking in is a look too: the line for what the room holds meets you at its door", async () => {
  const { door } = doorHouse({ home: "commons/middle", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: "laid" }))] });
  await door.look();
  const walked = await door.go({ to: "the arcade" });
  expect(walked.ok).toBe(true);
  expect(now(walked)).toContainEqual({ id: "arcade", state: "laid", words: LAID });
  expect(walked.text).toContain(LAID);
});

test("a state its keeper wrote no words for, and a thing that holds nothing, are not known: the keeper's words for that are what is said", async () => {
  const cases: Array<Record<string, string> | undefined> = [{ arcade: "on fire" }, {}, undefined];
  for (const holding of cases) {
    const { door } = doorHouse({ home: "arcade/door", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => holding)] });
    const look = await door.look();
    expect(look.ok).toBe(true);
    expect(now(look).filter((n) => n.id === "arcade")).toEqual([{ id: "arcade", state: "unread", words: UNREAD }]);
    expect(look.text).not.toContain(LAID);
    expect(look.text).not.toContain(BARE);
    expect(words(look)?.living).toBe("read"); // the world answered; it is the thing that didn't know
  }
});

test("a living thing that fails to say what it holds is left out, and the look is answered with the rest", async () => {
  const broken: Kind = { kind: "test-broken", seeds: () => [{ id: "test-broken", room: "arcade", place: "table", data: {} }], holds: () => { throw new Error("the gauge fell in the river"); } };
  const { door } = doorHouse({ home: "arcade/door", at: NIGHT, house: arcadeWithATable(), kinds: [broken, table(() => ({ arcade: "laid" }))] });
  const look = await door.look();
  expect(look.ok).toBe(true);
  expect(now(look)).toContainEqual({ id: "arcade", state: "laid", words: LAID });
});

test("one look tells one hour: the keeper's line for the hour is chosen by the clock the place's own first sentence is told by", async () => {
  // With the hour taken from the world and the first sentence from the door, a look began "Day outside" and went on
  // to the night sky in the oculus. A door whose clock says noon over a world at midnight says day in both.
  const { door } = doorHouse({ home: "commons/middle", at: NIGHT, doorNow: () => NOON });
  const look = await door.look();
  expect(look.text).toContain("Day outside");
  expect(now(look).find((n) => n.id === "commons")?.state).toBe("day");
});

test("one look is of one moment: the keeper's line for the hour is chosen for the instant its arrival was made at, on a look and at the end of a walk", async () => {
  // The door read its clock again after asking the world what it holds. Letting 200 ms pass across dusk, one look
  // said "Day outside, the sun 0° up" and then "Down on the floor it is already evening."
  let lo = Date.UTC(2026, 10, 29, 15, 0, 0), hi = Date.UTC(2026, 10, 29, 16, 0, 0); // 15:00 and 16:00 at the house: day, then dusk
  expect([dayPartAt(lo), dayPartAt(hi)]).toEqual(["day", "dusk"]); // the harness: the day ends between them
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (dayPartAt(mid) === "day") lo = mid; else hi = mid; }
  const lastOfDay = lo - 100, firstOfDusk = hi + 100;
  for (const [what, home, walkTo] of [["a look", "commons/middle", null], ["a walk's end", "arcade/door", "the Commons"]] as const) {
    let clock = lastOfDay;
    // The door's clock crosses dusk while the world is being asked what it holds.
    const { door } = doorHouse({ home, at: lastOfDay, doorNow: () => clock, worldAnswers: (verb) => { if (verb === "holds") clock = firstOfDusk; return undefined; } });
    let seen = await door.look();
    if (walkTo) { clock = lastOfDay; seen = await door.go({ to: walkTo }); }
    expect(seen.ok, what).toBe(true);
    expect(clock, what).toBe(firstOfDusk); // the harness: the clock did cross while the look was being made
    expect(seen.text, what).toContain("Day outside");
    expect(now(seen).find((n) => n.id === "commons")?.state, what).toBe("day");
  }
});

test("when what the living things hold can't be read, the look and the walk that asked still happen, and it is said as not known", async () => {
  // The world moved Ellis into the kitchen, this read answered 503, and the door threw instead of reporting the walk.
  const faults: Array<[string, () => Response]> = [
    ["the read is unavailable", () => new Response("Room state service unavailable", { status: 503 })],
    ["the read is refused", () => Response.json({ ok: false, why: "not just now" })],
    ["an older world has no such question", () => Response.json({ ok: false, why: `there's no "holds" here` })],
    ["a success that carries nothing", () => Response.json({ ok: true })],
    ["a success that isn't a map", () => Response.json({ ok: true, states: "laid" })],
  ];
  for (const [what, answer] of faults) {
    const { door, core } = doorHouse({ home: "commons/middle", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: "laid" }))], worldAnswers: (verb) => (verb === "holds" ? answer() : undefined) });
    const first = await door.look();
    expect(first.ok, what).toBe(true);
    expect(now(first).find((n) => n.id === "commons")?.state, what).toBe("night"); // the hour is the door's own, read or not
    expect(words(first)?.living, what).toBe("unread");
    const walked = await door.go({ to: "the arcade" });
    expect(walked.ok, what).toBe(true); // the walk the world made is reported as made
    expect(core.rules.where("ellis")?.at.room, what).toBe("arcade");
    expect(walked.text, what).toContain("Just inside the door");
    expect(now(walked).filter((n) => n.id === "arcade"), what).toEqual([{ id: "arcade", state: "unread", words: UNREAD }]);
    expect(walked.text, what).not.toContain(LAID); // nothing is put in the place of what wasn't read
    expect(words(walked)?.living, what).toBe("unread");
  }
});

test("a slow answer to what the living things hold doesn't keep a walk waiting: past the door's deadline it is not known, and the walk is told as made", async () => {
  // Hold only this reading until after the walk. A busy machine can delay
  // unrelated steps, so the order of events is what tells us the door moved on.
  const deadlineMs = 150;
  const answer = Promise.withResolvers<void>();
  let hold = false, asked = false;
  const { door, core } = doorHouse({
    home: "commons/middle", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: "laid" }))], holdsDeadlineMs: deadlineMs,
    worldAnswers: (verb) => {
      if (verb !== "holds" || !hold) return;
      asked = true;
      return answer.promise.then(() => Response.json({ ok: true, states: { arcade: "laid" } }));
    },
  });
  await door.look();
  const intents = spyOn(door, "worldIntent");
  hold = true;
  try {
    const walked = await door.go({ to: "the arcade" });
    expect(asked).toBe(true);
    expect(intents.mock.calls.some(([verb, , , opts]) => verb === "holds" && opts?.deadlineMs === deadlineMs)).toBe(true);
    expect(walked.ok).toBe(true);
    expect(core.rules.where("ellis")?.at.room).toBe("arcade");
    expect(words(walked)?.living).toBe("unread");
    expect(now(walked).filter((n) => n.id === "arcade")).toEqual([{ id: "arcade", state: "unread", words: UNREAD }]);
    expect(walked.text).not.toContain(LAID);
  } finally {
    answer.resolve();
    intents.mockRestore();
  }
});

// What a room's thing holds is a fact about that room (a hold noted: "A table being in use is a fact about that
// room even when its key contains no person's name. The door filters the prose only after the map has left the world."). So these
// ask the world itself, as any client with a token could, and read what leaves it.
const holdsFor = async (core: Parameters<typeof intent>[0], who: string) => (await intent(core, who, { verb: "holds" } as any, null)) as { ok: boolean; why?: string; states?: Record<string, string> };

test("what a room's thing holds is told only to someone standing in that room", async () => {
  const { door, core } = doorHouse({ home: "commons/middle", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: "laid" }))] });
  await door.look();
  const fromTheCommons = await holdsFor(core, "ellis");
  expect(fromTheCommons.ok).toBe(true);
  expect(fromTheCommons.states).toEqual({});
  expect((await door.go({ to: "the arcade" })).ok).toBe(true);
  expect((await holdsFor(core, "ellis")).states).toEqual({ arcade: "laid" }); // the control: in the room, it is told
});

test("nobody without a body in the house is told what it holds", async () => {
  const { door, core } = doorHouse({ home: "arcade/door", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => ({ arcade: "laid" }))] });
  await door.look();
  const stranger = await holdsFor(core, "nobody-by-this-name");
  expect(stranger.ok).toBe(false);
  expect(stranger.states).toBeUndefined();
});

test("a thing speaks for its own room's record and for what is in view from where the walker stands, and for nothing else", async () => {
  // The table answers for more than it may: another room, another room's thing, and two things of its own room, of which one is
  // seen from the arcade's door (the table) and one is not (the empty bay, round the end of the cabinets).
  const says = { arcade: "laid", "arcade/game-table": "laid", "arcade/empty-bay": "laid", kitchen: "laid", "kitchen/stove": "cooking" };
  const atTheDoor = doorHouse({ home: "arcade/door", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => says)] });
  await atTheDoor.door.look();
  expect((await holdsFor(atTheDoor.core, "ellis")).states).toEqual({ arcade: "laid", "arcade/game-table": "laid" });
  // and it goes by where the walker stands: at the empty bay the bay is seen, and the table is not in that place's view
  const atTheBay = doorHouse({ home: "arcade/bay", at: NIGHT, house: arcadeWithATable(), kinds: [table(() => says)] });
  await atTheBay.door.look();
  expect((await holdsFor(atTheBay.core, "ellis")).states).toEqual({ arcade: "laid", "arcade/empty-bay": "laid" });
});

test("a thing made to be seen beyond its room says for itself what reaches a walker elsewhere, and is told where they stand", async () => {
  const asked: Array<{ who: string; room: string; place: string }> = [];
  const seenFromAfar: Kind = {
    kind: "test-beacon", beyondItsRoom: true,
    seeds: () => [{ id: "test-beacon", room: "arcade", place: "table", data: {} }],
    holds: (_e, viewer) => { asked.push({ ...viewer }); return viewer.room === "commons" ? { commons: "lit", kitchen: "lit" } : undefined; },
  };
  const { door, core } = doorHouse({ home: "commons/middle", at: NIGHT, kinds: [seenFromAfar] });
  await door.look();
  expect((await holdsFor(core, "ellis")).states).toEqual({ commons: "lit" }); // what it says of a room the walker isn't in stays in the world
  expect(asked.at(-1)).toEqual({ who: "ellis", room: "commons", place: "middle" });
});
