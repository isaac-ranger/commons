/** What an act asks of the person doing it, on the pages (home/web/shared/act-input.js): every kind of form is made without falling over. */
import { expect, test } from "bun:test";
import { actInput } from "../../home/web/shared/act-input.js";

const HERE = [{ id: 7, label: "A drawing" }];
test("each act that takes something has a form with something in it, and the rest are done at once", () => {
  const asks: [any, string][] = [
    [{ kind: "wall", state: { how: "one thing at a time" } }, "hang"], [{ kind: "wall", state: {}, pieces: HERE }, "take"], [{ kind: "wall", state: {}, pieces: HERE }, "replace"],
    [{ kind: "kept", state: { how: "set it down" } }, "leave"], [{ kind: "kept", state: {}, pieces: HERE }, "take"], [{ kind: "register", state: { maxNote: 80 } }, "sign"],
    [{ kind: "paper", state: {} }, "draw"], [{ kind: "paper", state: { ways: [{ way: "left", name: "The ford" }] } }, "go"], [{ kind: "slip-box", state: {} }, "leave"],
    [{ kind: "television", state: { dial: [{ station: "7.1", name: "PBS" }] } }, "turn"], [{ kind: "lamp-path", state: {} }, "round"], [{ kind: "lamp-path", state: {} }, "keep"],
    [{ kind: "hearthside", state: { seats: [] } }, "bring"], [{ kind: "window-glass", state: {} }, "trace"],
  ];
  for (const [t, act] of asks) {
    const f: any = actInput(t, act, "jo"), n = (f?.fields?.length ?? 0) + (f?.controls?.length ?? 0) + (f?.field ? 1 : 0);
    expect(n, `${t.kind} ${act}`).toBeGreaterThan(0);
  }
  for (const [t, act] of [[{ kind: "fire" }, "lay"], [{ kind: "pot" }, "pour"], [{ kind: "television", state: {} }, "on"]] as const) expect(actInput(t, act, "jo")).toBeNull();
});
