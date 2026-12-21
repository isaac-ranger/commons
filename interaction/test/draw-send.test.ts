/**
 * The drawing report's words (home/web/built/draw-send.js): what a person is shown and, if they press the button, what is said in
 * the commons as them. They name how far the drawing got and where it stopped, never more than the report holds, and stay short.
 */
import { expect, test } from "bun:test";
import { reportText } from "../../home/web/built/draw-send.js";

const stuck = {
  stages: [
    { step: "webgl", at_ms: 180, ok: true },
    { step: "pieces", at_ms: 41200, ok: true, detail: "112 of 277, waiting 30 s" },
    { step: "first frame", at_ms: null, ok: false, detail: "no frame after 30 s" },
  ],
  errors: ["context-lost", "context-lost"],
  gl: { renderer: "ANGLE (Example, Graphics 100)", version: "WebGL 2.0", maxTexture: 16384 },
  dpr: 1.75,
  size: [2560, 1373],
  done: false,
};

test("a house that never drew says how far it got and where it stopped", () => {
  const t = reportText(stuck);
  expect(t).toContain("the browser has not returned a picture");
  expect(t).toContain("got as far as pieces (112 of 277, waiting 30 s) at 41.2 s");
  expect(t).toContain("stopped at first frame (no frame after 30 s)");
  expect(t).toContain("Graphics: ANGLE (Example, Graphics 100), WebGL 2.0, largest texture 16384.");
  expect(t).toContain("Window: 2560 × 1373 at scale 1.75.");
  expect(t).toContain("Problems: context-lost.");   // the same problem twice is said once
});

test("a house that drew says so", () => {
  const t = reportText({ ...stuck, stages: [...stuck.stages.slice(0, 2), { step: "first frame", at_ms: 43000, ok: true }], errors: [], done: true });
  expect(t.startsWith("Drawing report: the browser returned a picture; it got as far as first frame at 43.0 s.")).toBe(true);
  expect(t).not.toContain("Problems");
});

test("an earlier failure stays in the record after the view recovers", () => {
  const t = reportText({ ...stuck, stages: [...stuck.stages, { step: "frame", at_ms: 45000, ok: true }], done: true });
  expect(t).toContain("got as far as frame");
  expect(t).toContain("Problems: context-lost.");
  expect(t).not.toContain("stopped at");
});

test("a browser that declines the pixel check has no verdict on the picture", () => {
  const t = reportText({ stages: [{ step: "unchecked", ok: false }], done: true });
  expect(t).toContain("did not allow a picture check");
  expect(t).not.toContain("returned a picture");
});

test("nothing measured is said plainly, and a long report is cut short", () => {
  expect(reportText(undefined)).toBe("Drawing report: nothing was measured.");
  const long = reportText({ ...stuck, errors: Array.from({ length: 300 }, (_, i) => `problem-${i}`) });
  expect(long.length).toBeLessThanOrEqual(900);
  expect(long.endsWith("…")).toBe(true);
});

test("only the report's own fields are said", () => {
  const t = reportText({ ...stuck, url: "http://example.invalid/secret", page: "the house's words", errors: [42, null, "context-lost"] });
  expect(t).not.toContain("example.invalid");
  expect(t).not.toContain("the house's words");
  expect(t).not.toContain("42");
});

// A small stand-in for the page: enough elements to mount into and press.
function fakePage() {
  const listeners: Record<string, (() => void)[]> = {};
  const el = (tag: string): any => {
    const e: any = { tag, children: [] as any[], dataset: {}, textContent: "", disabled: false, handlers: {} as Record<string, () => Promise<void> | void> };
    e.append = (...c: any[]) => e.children.push(...c);
    e.setAttribute = (key: string, value: string) => { e[key] = value; };
    e.addEventListener = (k: string, f: () => void) => { e.handlers[k] = f; };
    return e;
  };
  const actions = el("div");
  const doc: any = { getElementById: (id: string) => (id === "draw-actions" ? actions : null), createElement: el,
    addEventListener: (k: string, f: () => void) => { (listeners[k] ??= []).push(f); }, fire: (k: string) => (listeners[k] ?? []).forEach((f) => f()) };
  return { doc, actions };
}

test("the button sends exactly the words shown, to the commons, and says what happened", async () => {
  const { doc, actions } = fakePage();
  const win: any = { __drawReport: stuck };
  const sent: any[] = [];
  const { mount } = await import("../../home/web/built/draw-send.js");
  mount(doc, win, async (url: string, init: any) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; });
  const [details, audience, button, , said] = actions.children;
  expect(details.tag).toBe("details");
  expect(details.open).toBeFalsy();
  const [summary, shown] = details.children;
  expect(summary.textContent).toBe("What will be sent");
  expect(audience.textContent).toContain("in your name to everyone in the Commons");
  expect(said.role).toBe("status");
  expect(shown.textContent).toBe(reportText(stuck));
  win.__drawReport = { ...stuck, done: true }; doc.fire("drawreport");   // the report changed: the shown words follow it
  expect(shown.textContent).toContain("the browser returned a picture");
  expect(sent).toEqual([]);
  await button.handlers.click();
  expect(sent).toEqual([{ url: "/api/chat", body: { channel: "commons", body: shown.textContent } }]);
  expect(said.textContent).toBe("Sent to the Commons, in your name.");
  mount(doc, win, async () => { throw new Error("twice"); });   // mounting again adds nothing
  expect(actions.children.length).toBe(5);
});

test("a network failure leaves delivery unconfirmed", async () => {
  const { doc, actions } = fakePage();
  const { mount } = await import("../../home/web/built/draw-send.js");
  mount(doc, { __drawReport: stuck } as any, async () => { throw new TypeError("Failed to fetch"); });
  await actions.children[2].handlers.click();
  expect(actions.children[4].textContent).toContain("didn't confirm delivery");
});

test("a send the house never answers stops waiting and says why, and the words can still be copied", async () => {
  const { doc, actions } = fakePage();
  let copied = "";
  const win: any = { __drawReport: stuck, navigator: { clipboard: { writeText: async (x: string) => { copied = x; } } } };
  const { mount } = await import("../../home/web/built/draw-send.js");
  const never = (_u: string, init: any) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  mount(doc, win, never as any, 50);
  const [details, , button, copy, said] = actions.children;
  const shown = details.children[1];
  await button.handlers.click();
  expect(said.textContent).toContain("didn't answer within 0 seconds");
  expect(said.textContent).toContain("Another tab of this house");
  expect(button.disabled).toBe(false);
  await copy.handlers.click();
  expect(copied).toBe(shown.textContent);
  expect(said.textContent).toBe("Copied.");
});
