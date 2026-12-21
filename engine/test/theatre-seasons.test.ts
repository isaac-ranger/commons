import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { openEngine } from "../../interaction/test/engine-world";
import { baseHouse } from "../../interaction/base-house";
import { placesOnPlan } from "../../interaction/places";
import theatre from "../src/world/kinds/theatre";
import { closeHouses, doorHouse } from "./helpers/door-house";

const noon = Date.UTC(2026, 11, 1, 12);
afterEach(closeHouses);

test("the red curtain holds the bill; the named theatre walk goes across the outlet to the hatch", async () => {
  const { door } = doorHouse({ home: "arcade/door", at: noon, kinds: [theatre] });
  expect((await door.go({ way: "lift the red curtain to read the theatre bill" })).ok).toBe(true);
  const bill = await door.look({ closer: "playbill" });
  expect(bill.text).toContain("One Cup for the Royal Box");
  const crossed = await door.go({ to: "the theatre" });
  expect(crossed.ok).toBe(true);
  expect(crossed.text).toContain("On the cedar footway across the outlet");
  expect(crossed.text).toContain("At the box office on the terrace");
  // Dec 1 is winter, so the slip sends the walker to the hall, not the bowl.
  expect(crossed.text).toContain("HALL.");
});

test("the crossing tells what the light allows and the upper rail gives distances from the fly floor", async () => {
  for (const [at, expected, absent] of [
    [noon, "red flag shows above the pines", "gone into the same dark"],
    [Date.UTC(2026, 11, 2, 0), "gone into the same dark", "red flag shows above the pines"],
  ] as const) {
    const { door } = doorHouse({ home: "grounds/crossing", at });
    const view = await door.look();
    expect(view.text).toContain(expected);
    expect(view.text).not.toContain(absent);
    expect(view.text).not.toContain("Two pines carry the hammock");
    expect(view.text).not.toContain("brook gets to the footbridge");
  }
  const spots = placesOnPlan(baseHouse().walks);
  expect(spots["grounds/crossing"]).toMatchObject({ y: 0.74 });
  expect(spots["theatre/flies"]).toMatchObject({ y: 7.9 });
  const { door } = doorHouse({ home: "theatre/flies", at: noon });
  const rope = await door.look({ closer: "the fly rope" });
  expect(rope.ok).toBe(true);
  expect(rope.facts.from_you).toMatchObject({ fixes: [{ dy_m: 1 }] });
});

test("a winter turn and a restart preserve the sitting, its audience and the outside signal", async () => {
  const world = await openEngine({
    homes: { ellis: "theatre/foyer", ash: "theatre/flies", reed: "theatre/boards",
      wren: "theatre/bowl-row", jo: "theatre/back-row", finn: "kitchen/north-door" },
    now: Date.UTC(2026, 10, 30, 23, 55), // five minutes before local winter (Dec 1)
  });
  async function act(who: string, action: string, input: Record<string, unknown> = {}) {
    const r = await world.intent(who, "things.act", { id: "theatre-desk", act: action, input });
    if (!r.ok) throw new Error(r.why ?? `Could not ${action} at the theatre desk`);
    return r;
  }
  async function thing(who: string) {
    const r = await world.intent(who, "things", {}, { route: "window" });
    return r.things.find((t: {kind: string}) => t.kind === "theatre");
  }
  async function outside(expected: Record<string, unknown>) {
    const visible = await thing("finn");
    expect(visible.state).toEqual(expected);
    expect(visible.words).toBe("");
    expect(visible.detail).toBeUndefined();
    expect(visible.acts).toEqual([]);
  }
  try {
    for (const who of ["ellis","ash","reed","wren","jo","finn"]) await world.intent(who,"look");
    await outside({ callLamp: false, playing: false });
    await act("ellis", "open");
    await outside({ callLamp: false, playing: false, house: "bowl" });
    await act("ash", "take");
    await outside({ callLamp: true, playing: false, house: "bowl" });
    await act("reed", "take");
    await act("ash", "cue", { round: 1, mark: "star", mouth: "rush" });
    await world.restart({clockAdvancedBy: 10 * 60_000});
    await outside({ callLamp: false, playing: true, house: "bowl" });
    expect((await thing("wren")).state.publicCues.length).toBeGreaterThan(0);
    expect((await thing("jo")).state.publicCues).toEqual([]);
    await act("reed", "cue", { round: 1, beat: "note", sound: "roll" });
    await outside({ callLamp: false, playing: false });
    expect((await act("wren", "read")).words).toContain("empty cup");
    await act("ellis", "open");
    await outside({ callLamp: false, playing: false, house: "hall" });
  } finally {
    await world.close();
  }
});

test("an older indoor sitting still plays to its original back row", async () => {
  const world = await openEngine({ homes: { ellis: "theatre/foyer", jo: "theatre/back-row" }, now: noon });
  try {
    await world.intent("ellis", "look");
    await world.intent("jo", "look");
    const opened = await world.intent("ellis", "things.act", { id: "theatre-desk", act: "open" });
    expect(opened.ok).toBe(true);
    await world.crash();
    const db = new Database(world.dbPath);
    try {
      db.run("UPDATE entities SET data = json_remove(data, '$.sitting.house') WHERE id = 'theatre-desk'");
    } finally {
      db.close();
    }
    await world.restart();
    const view = await world.intent("jo", "things", {}, { route: "window" });
    const desk = view.things.find((t: { id: string }) => t.id === "theatre-desk");
    expect(desk.state.house).toBe("hall");
    expect(desk.detail).toContain("Places are called");
  } finally {
    await world.close();
  }
});
