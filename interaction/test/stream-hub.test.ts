/**
 * One stream per address for every tab of the same person (home/web/shared/stream-hub.js): opened by the first tab that asks, its
 * events to every tab, closed with the last, and taken up again when a slowed tab says it still holds it.
 */
import { expect, test } from "bun:test";
import { StreamHub } from "../../home/web/shared/stream-hub.js";

class FakeSource {
  static made: FakeSource[] = [];
  readyState = 0; closed = false; onopen: any = null; onmessage: any = null; onerror: any = null; named = new Map<string, any[]>();
  constructor(public url: string) { FakeSource.made.push(this); }
  addEventListener(type: string, f: any) { if (!this.named.has(type)) this.named.set(type, []); this.named.get(type)!.push(f); }
  close() { this.closed = true; this.readyState = 2; }
  emit(type: string, data = "") { if (type === "open") { this.readyState = 1; this.onopen?.({}); } else if (type === "message") this.onmessage?.({ data }); else for (const f of this.named.get(type) ?? []) f({ data }); }
}
/** The stream the hub opened, n-th from the first; a missing one fails the test where it is asked for. */
function made(n = 0): FakeSource { const s = FakeSource.made[n]; if (!s) throw new Error(`the hub opened ${FakeSource.made.length} streams, not ${n + 1}`); return s; }
const tab = (id: number) => ({ id, got: [] as any[], postMessage(m: any) { this.got.push(m); } });

test("two tabs asking for the same address share one stream, and each hears every event", () => {
  FakeSource.made = [];
  const hub = new StreamHub((url: string) => new FakeSource(url));
  const a = tab(1), b = tab(2);
  hub.handle(a, { op: "open", id: 1, url: "/api/chat/events?channel=commons", types: ["refused"] });
  hub.handle(b, { op: "open", id: 7, url: "/api/chat/events?channel=commons", types: [] });
  hub.handle(b, { op: "listen", id: 7, type: "refused" });
  expect(FakeSource.made.length).toBe(1);
  const es = made();
  es.emit("open"); es.emit("message", '{"id":"m1"}'); es.emit("refused");
  expect(a.got.map((m) => [m.id, m.type])).toEqual([[1, "open"], [1, "message"], [1, "refused"]]);
  expect(b.got.map((m) => [m.id, m.type])).toEqual([[7, "open"], [7, "message"], [7, "refused"]]);
  expect(b.got[1].data).toBe('{"id":"m1"}');
});

test("a tab that joins an open stream hears that it is open", () => {
  FakeSource.made = [];
  const hub = new StreamHub((url: string) => new FakeSource(url));
  const a = tab(1), b = tab(2);
  hub.handle(a, { op: "open", id: 1, url: "/api/events" });
  made().emit("open");
  hub.handle(b, { op: "open", id: 2, url: "/api/events" });
  expect(b.got).toEqual([{ id: 2, type: "open", readyState: 1 }]);
});

test("the stream closes with the last tab that held it, not before", () => {
  FakeSource.made = [];
  const hub = new StreamHub((url: string) => new FakeSource(url));
  const a = tab(1), b = tab(2);
  hub.handle(a, { op: "open", id: 1, url: "/api/events" }); hub.handle(b, { op: "open", id: 1, url: "/api/events" });
  hub.handle(a, { op: "close", id: 1 });
  expect(made().closed).toBe(false);
  hub.handle(b, { op: "close", id: 1 });
  expect(made().closed).toBe(true);
  hub.handle(a, { op: "open", id: 2, url: "/api/events" });   // asked for again: a new one
  expect(FakeSource.made.length).toBe(2);
});

test("a tab quiet past the sweep is let go, and takes its stream up again at its next ping", () => {
  FakeSource.made = [];
  let now = 0;
  const hub = new StreamHub((url: string) => new FakeSource(url), () => now);
  const a = tab(1), b = tab(2);
  hub.handle(a, { op: "open", id: 1, url: "/api/events" }); hub.handle(b, { op: "open", id: 1, url: "/api/events" });
  now = 100_000; hub.handle(b, { op: "ping", open: [{ id: 1, url: "/api/events", types: [] }] });
  now = 200_000; hub.sweep();   // a was last heard at 0, b at 100 s: only a is past 150 s
  expect(hub.subs.size).toBe(1);
  hub.handle(a, { op: "ping", open: [{ id: 1, url: "/api/events", types: ["page"] }] });
  expect(hub.subs.size).toBe(2);
  expect(FakeSource.made.length).toBe(1);   // the same stream, still open for b, taken up again by a
  made().emit("page");
  expect(a.got.at(-1)).toEqual({ id: 1, type: "page", data: "", lastEventId: undefined });
});

test("a stream the server closed for good is forgotten, so the next tab to ask gets a new one", () => {
  FakeSource.made = [];
  const hub = new StreamHub((url: string) => new FakeSource(url));
  const a = tab(1);
  hub.handle(a, { op: "open", id: 1, url: "/api/events" });
  const dead = made();
  dead.readyState = 2; dead.onerror({});
  expect(a.got.at(-1)).toEqual({ id: 1, type: "error", readyState: 2 });
  hub.handle(a, { op: "open", id: 2, url: "/api/events" });
  expect(FakeSource.made.length).toBe(2);
});
