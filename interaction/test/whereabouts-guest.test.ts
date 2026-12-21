import { baseHouse } from "../base-house.ts";
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { IDLE_MIN, Rules } from "../whereabouts.ts";
import { joinWorld } from "../world-keeper.ts";

// A guest (a visitor nobody had been given to yet read "Asleep here: A visitor" eleven times on the
// footbridge). Someone who lives here is always somewhere, asleep at home until they step. A guest is different:
// they come from outside. The world holds no body for a guest until they come in, puts them at the one place guests arrive, and
// lets them go once they have been still past IDLE_MIN. Before and after, nobody standing there is told of them.

const WALKS = baseHouse({}).walks;
const T0 = Date.parse("2026-11-24T19:40:00Z");
function world() {
  const d = mkdtempSync(join(tmpdir(), "guest-")), clock = { t: T0 };
  const homes = join(d, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: { jo: "grounds/front-footbridge", ellis: "commons/middle" }, arrive: { wren: "grounds/front-footbridge", ash: "grounds/front-footbridge" } }));
  const rules = new Rules(join(d, "whereabouts.json"), WALKS, () => clock.t, homes);
  return { rules, clock, keeper: joinWorld(rules, { marksFile: join(d, "marks.json"), comeInFor: [] }) };
}
const BRIDGE = { room: "grounds", place: "front-footbridge" };

test("before coming in a guest is nowhere: no body, and nobody at the arrival place is told of them", () => {
  const { rules } = world();
  expect(rules.where("wren")).toBeNull();
  expect(rules.company("jo")).toEqual([]);                       // Jo lives at the footbridge here, and stands there alone
  expect(rules.everyone().map((w) => w.name)).toEqual(["ellis", "jo"]);
});

test("coming in puts a guest at the arrival place, awake, and whoever stands there has company", () => {
  const { rules } = world();
  expect(rules.comeIn("wren")).toEqual({ ok: true, at: BRIDGE });
  expect(rules.where("wren")?.at).toEqual(BRIDGE);
  expect(rules.company("jo")).toEqual([{ name: "wren", asleep: false }]);
  expect(rules.company("wren")).toEqual([{ name: "jo", asleep: true }]);   // Jo hasn't stepped yet: at home, asleep
  expect(rules.comeIn("wren")).toEqual({ ok: true, at: BRIDGE });           // awake already: a reload moves nothing
  expect(rules.where("wren")?.rev).toBe(1);
});

test("a guest walks like anyone, and is still told where they are after a step", () => {
  const { rules } = world();
  rules.comeIn("wren");
  const from = rules.where("wren")!;
  const r = rules.step("wren", from, { room: "commons", place: "porch" });
  expect(r.ok).toBe(true);
  expect(rules.where("wren")?.at).toEqual({ room: "commons", place: "porch" });
});

test("still past the idle time, a guest has gone: no body left lying where they stood, and coming in again starts at the arrival place", () => {
  const { rules, clock } = world();
  rules.comeIn("wren");
  rules.step("wren", rules.where("wren")!, { room: "commons", place: "porch" });
  clock.t += (IDLE_MIN + 1) * 60_000;
  expect(rules.where("wren")).toBeNull();
  expect(rules.everyone().map((w) => w.name)).toEqual(["ellis", "jo"]);
  expect(rules.comeIn("wren")).toEqual({ ok: true, at: BRIDGE });
  expect(rules.where("wren")?.at).toEqual(BRIDGE);
});

test("someone who lives here is unchanged: at home asleep until they step, and no coming in unless the keeper says so", () => {
  const { rules, keeper } = world();
  expect(rules.where("ellis")?.at).toEqual({ room: "commons", place: "middle" });
  expect(rules.everyone().find((w) => w.name === "ellis")?.asleep).toBe(true);
  expect(keeper.attached.ops!.come_in("ellis", {})).toMatchObject({ ok: false });
});

test("the keeper lets a guest come in without being named, and still refuses a name it has never heard", () => {
  const { keeper, rules } = world();
  expect(keeper.attached.ops!.come_in("ash", {})).toMatchObject({ ok: true });
  expect(rules.where("ash")?.at).toEqual(BRIDGE);
  expect(keeper.attached.ops!.come_in("nobody-known", {})).toMatchObject({ ok: false });
});
