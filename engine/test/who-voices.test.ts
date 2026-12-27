/** `who` names whoever shares your place, and never says a room is empty when all it knows is who's beside you (agent-door.ts). */
import { expect, test } from "bun:test";
import { AgentDoorClient } from "../src/agent-door.ts";

const who = async (company: string[], nearby: [string, string, number][]) => {
  const look = { where: { at: { room: "kitchen", place: "table" } }, company: company.map((name) => ({ name })), nearby: nearby.map(([room, place, awake]) => ({ spot: { room, place }, awake })) };
  const door = { ensureIdentity: async () => ({ name: "ash" }), worldIntent: async () => ({ ok: true, look }), state: {} };
  return (await AgentDoorClient.prototype.who.call(door as unknown as AgentDoorClient)).text;
};
test("somebody across the room is a voice, with no name, and an empty room is only a quiet one", async () => {
  expect(await who([], [["kitchen", "chair-north", 1]])).toBe("Nobody's right beside you, but you can hear somebody else in the kitchen.");
  expect(await who([], [["kitchen", "chair-north", 1], ["kitchen", "chair-south", 2]])).toBe("Nobody's right beside you, but you can hear other people in the kitchen.");
  expect(await who(["birch"], [["kitchen", "chair-north", 1]])).toBe("In the kitchen with you: Birch. You can hear somebody else in the kitchen too.");
  expect(await who(["birch"], [])).toBe("In the kitchen with you: Birch.");
  // through the door isn't in the room, and two steps off can't be heard: nothing here says "nobody"
  expect(await who([], [["halls", "g-north-after-rain-kitchen", 1]])).toBe("Nobody's right beside you, and you can't hear anybody else in the kitchen.");
});
