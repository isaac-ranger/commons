import { expect, test } from "bun:test";
import { openEngine } from "../../interaction/test/engine-world";

test("winter glass keeps the trace behind the clear pane, for another reader to find", async () => {
  const world = await openEngine({
    homes: { ellis: "library/window", jo: "library/window", finn: "library/aisle" },
    now: Date.UTC(2026, 10, 30, 23, 59),   // a minute before winter at home (an unset place is Greenwich)
  });
  const pane = async (who: string) => (await world.intent(who, "things", {}, { route: "window" })).things
    .find((thing: { id: string }) => thing.id === "winter-pane");
  const touch = (who: string, act: string, input = {}) =>
    world.intent(who, "things.act", { id: "winter-pane", act, input });
  try {
    for (const name of ["ellis", "jo", "finn"]) await world.intent(name, "look");
    expect(await pane("ellis")).toBeUndefined();
    await world.advance(60_000);
    expect((await pane("ellis")).acts).toContain("breathe");
    expect(await pane("finn")).toBeUndefined();
    expect((await touch("ellis", "breathe")).ok).toBe(true);
    expect((await touch("ellis", "trace", { shape: "a hare with one bent ear" })).ok).toBe(true);
    expect((await pane("jo")).state.mark).toBe("a hare with one bent ear");
    await world.restart({ clockAdvancedBy: 91_000 });
    expect((await pane("jo")).state).not.toHaveProperty("mark");
    expect((await touch("jo", "breathe")).words).toContain("a hare with one bent ear");
    await touch("jo", "wipe");
    expect((await touch("ellis", "breathe")).words).not.toContain("hare");
  } finally { await world.close(); }
});
