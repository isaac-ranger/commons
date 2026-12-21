// One stream for each address the house's pages listen to, held once for every tab of the same person (a SharedWorker named for them,
// streams.js). A browser gives one address six connections; each tab of the house held up to five streams of its own, so a second tab
// left nothing for the house's pieces, and its picture never came. Here a stream is opened when the first
// tab asks for it and closed when the last one lets it go; every event it carries goes to each tab that asked.
// The logic is a plain class so it can be tested without a browser; the worker at the bottom only wires ports to it.

export class StreamHub {
  /** `open(url)` makes a real stream (EventSource in the worker); `now()` is the clock, for tabs that went quiet. */
  constructor(open, now = () => Date.now()) {
    this.open = open; this.now = now;
    this.streams = new Map();   // url -> { es, subs: Set<sub>, types: Set<string> }
    this.subs = new Map();      // `${portId}:${id}` -> { port, id, url }
    this.seen = new Map();      // port -> last time it spoke
  }

  /** One message from a tab: open / listen / close a stream it named by its own id, or say it is still there. */
  handle(port, msg) {
    this.seen.set(port, this.now());
    if (!msg || typeof msg !== "object") return;
    const key = `${port.id}:${msg.id}`;
    if (msg.op === "open" && typeof msg.url === "string") {
      if (this.subs.has(key)) return;
      let s = this.streams.get(msg.url);
      if (!s) {
        const es = this.open(msg.url);
        s = { es, subs: new Set(), types: new Set() };
        es.onopen = () => this.#tell(s, { type: "open", readyState: 1 });
        es.onerror = () => {
          this.#tell(s, { type: "error", readyState: es.readyState });
          // Closed for good (the server refused it): forget it, so the next tab to ask opens a new one, not this dead one.
          if (es.readyState === 2 && this.streams.get(msg.url) === s) {
            this.streams.delete(msg.url);
            for (const sub of s.subs) this.subs.delete(`${sub.port.id}:${sub.id}`);
          }
        };
        es.onmessage = (e) => this.#tell(s, { type: "message", data: e.data, lastEventId: e.lastEventId });
        this.streams.set(msg.url, s);
      }
      const sub = { port, id: msg.id, url: msg.url };
      s.subs.add(sub); this.subs.set(key, sub);
      for (const t of msg.types ?? []) this.#listen(s, t);
      // A tab that joins a stream already open hears that it is open, as it would from a stream of its own.
      if (s.es.readyState === 1) port.postMessage({ id: msg.id, type: "open", readyState: 1 });
    } else if (msg.op === "listen" && typeof msg.type === "string") {
      const sub = this.subs.get(key), s = sub && this.streams.get(sub.url);
      if (s) this.#listen(s, msg.type);
    } else if (msg.op === "close") {
      this.#drop(key);
    } else if (msg.op === "ping" && Array.isArray(msg.open)) {
      // Each ping names what the tab still holds: anything the hub let go of by mistake (a tab whose timers the browser slowed
      // past the sweep) is taken up again, so a stream can't go quiet in one tab while it plays in another.
      for (const o of msg.open) if (o && !this.subs.has(`${port.id}:${o.id}`)) this.handle(port, { op: "open", id: o.id, url: o.url, types: o.types });
    }
  }

  /** A tab that has said nothing for `quietMs` is gone (a closed tab never says goodbye): its streams are let go. */
  sweep(quietMs = 150_000) {   // a hidden tab's timers run about once a minute (Chrome), so quiet is well over that
    const t = this.now();
    for (const [port, last] of this.seen) if (t - last > quietMs) this.forget(port);
  }

  /** Let go of everything one tab held. */
  forget(port) {
    for (const [key, sub] of this.subs) if (sub.port === port) this.#drop(key);
    this.seen.delete(port);
  }

  #listen(s, type) {
    if (type === "message" || type === "open" || type === "error" || s.types.has(type)) return;
    s.types.add(type);
    s.es.addEventListener(type, (e) => this.#tell(s, { type, data: e.data, lastEventId: e.lastEventId }));
  }
  #tell(s, event) {
    for (const sub of s.subs) {
      try { sub.port.postMessage({ id: sub.id, ...event }); } catch { /* a tab that has gone: the sweep lets it go */ }
    }
  }
  #drop(key) {
    const sub = this.subs.get(key); if (!sub) return;
    this.subs.delete(key);
    const s = this.streams.get(sub.url); if (!s) return;
    s.subs.delete(sub);
    if (!s.subs.size) { s.es.close(); this.streams.delete(sub.url); }
  }
}

// The worker: each tab's port, given an id, wired to one hub.
if (typeof SharedWorkerGlobalScope !== "undefined" && self instanceof SharedWorkerGlobalScope) {
  const hub = new StreamHub((url) => new EventSource(url));
  let ports = 0;
  self.onconnect = (e) => {
    const port = e.ports[0];
    port.id = ++ports;
    port.onmessage = (m) => hub.handle(port, m.data);
    port.start();
  };
  setInterval(() => hub.sweep(), 10_000);
}
