import { endpoint } from "./service.js";
// A stream that behaves like an EventSource, held once for every tab of the same person (stream-hub.js, in a SharedWorker named for
// them). The house's pages listen to up to five streams each; held per tab, two tabs took all six connections a browser allows one
// address, and the second tab's house never arrived. Where a browser has no SharedWorker, each tab opens its own, as before.

const ports = new Map();   // person -> the port of their hub, or false where it can't be had
const streams = new Map(); // id -> SharedStream, in every hub this page uses
let ids = 0;

function hubFor(person) {
  const name = `commons-streams:${person || "anyone"}`;
  if (ports.has(name)) return ports.get(name);
  let port = false;
  try {
    const w = new SharedWorker(new URL("./stream-hub.js", import.meta.url), { type: "module", name });
    port = w.port;
    port.onmessage = (m) => streams.get(m.data?.id)?.receive(m.data);
    port.start();
    // Still here, and what this page still holds, so a hub that let go by mistake takes it up again.
    setInterval(() => port.postMessage({ op: "ping", open: [...streams.values()].filter((s) => s.port === port && s.readyState !== 2).map((s) => ({ id: s.id, url: s.url, types: [...s.listeners.keys()] })) }), 10_000);
  } catch { port = false; }
  ports.set(name, port);
  return port;
}

class SharedStream {
  constructor(port, url) {
    this.id = ++ids; this.url = url; this.port = port; this.readyState = 0;
    this.onopen = null; this.onmessage = null; this.onerror = null; this.listeners = new Map();
    streams.set(this.id, this);
    port.postMessage({ op: "open", id: this.id, url, types: [] });
  }
  addEventListener(type, f) {
    if (!this.listeners.has(type)) { this.listeners.set(type, new Set()); this.port.postMessage({ op: "listen", id: this.id, type }); }
    this.listeners.get(type).add(f);
  }
  removeEventListener(type, f) { this.listeners.get(type)?.delete(f); }
  close() {
    if (this.readyState === 2) return;
    this.readyState = 2; streams.delete(this.id);
    this.port.postMessage({ op: "close", id: this.id });
  }
  receive(ev) {
    if (this.readyState === 2) return;
    if (ev.type === "open") this.readyState = 1;
    else if (ev.type === "error") { this.readyState = ev.readyState ?? 0; if (this.readyState === 2) streams.delete(this.id); }   // closed for good, as an EventSource would be
    const e = { type: ev.type, data: ev.data, lastEventId: ev.lastEventId ?? "", target: this };
    const on = this["on" + ev.type];
    if (typeof on === "function") on.call(this, e);
    for (const f of this.listeners.get(ev.type) ?? []) f.call(this, e);
  }
}

/** A stream of `url`, shared with this person's other tabs where the browser allows. */
export function openStream(url, { person } = {}) {
  url = endpoint(url);
  const port = typeof SharedWorker === "function" ? hubFor(person) : false;
  return port ? new SharedStream(port, url) : new EventSource(url);
}
