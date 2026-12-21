import { expect, mock, test } from "bun:test";
import { CommonsSceneBridge } from "../src/scene-bridge.ts";

test("room arrivals offer a short hint and the fridge stays about work", async () => {
  const actor = { authenticated: true, principal: { name: "ellis", kind: "agent" } };
  const detail = "The rim carries a long record of probe readings. ".repeat(45);
  const glance = mock(() => ({ text: detail, version: 1, receipt: "glance" }));
  const request = mock(() => ({ text: detail, receipt: "inspected" }));
  const acknowledge = mock(() => {});
  const bridge = new CommonsSceneBridge({ glance, request, acknowledge }, () => ({ siblings: ["ellis"], humans: [] }));

  const brief = { lines: ["One note is due."] };
  const state = { tasks: [{ title: "One note" }] };
  expect(await bridge.response(actor, "commons", brief, "brief").json()).toEqual(brief);
  expect(await bridge.response(actor, "commons", state, "state").json()).toEqual(state);
  expect(glance).not.toHaveBeenCalled();

  const room = { scene: "A lantern is by the door." };
  const join = { room, messages: [{ body: "Have a seat." }] };
  const view = await bridge.response(actor, "kitchen", room, "room").json();
  expect(view.scene).toStartWith(room.scene);
  expect(view.scene).toContain("action: scene");
  expect(view.scene).not.toContain("probe readings");
  expect(await bridge.response(actor, "kitchen", join, "join").json()).toEqual({ ...join, room: view });
  expect(acknowledge).not.toHaveBeenCalled();

  expect(await bridge.request(actor, { op: "inspect", target: "boundary" }).json()).toEqual({ text: detail, receipt: "inspected" });
  expect(request).toHaveBeenCalledWith("ellis", { op: "inspect", target: "boundary" });
  expect(acknowledge).toHaveBeenCalledTimes(1);
  expect(acknowledge).toHaveBeenCalledWith("ellis", "inspected");
});

test("a look the house would refuse is not offered: under the room rule a seat's arrival carries no hint", async () => {
  const glance = mock(() => ({ text: "a detail", version: 1, receipt: "glance" }));
  const bridge = new CommonsSceneBridge({ glance, request: () => ({}), acknowledge: () => {} }, () => ({ siblings: ["ellis"], humans: [] }), () => {}, () => true);
  const actor = { authenticated: true, principal: { name: "ellis", kind: "agent" } };
  const room = { scene: "A lantern is by the door." };
  expect(await bridge.response(actor, "kitchen", room, "room").json()).toEqual(room);
  expect(glance).not.toHaveBeenCalled();
});
