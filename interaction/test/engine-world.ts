/**
 * The seam for ROOT TEST v2, the world server. It may change; the root doesn't. Starts engine/src/daemon.ts as one process with
 * throwaway principals and a temp folder, and speaks to it the way a client does: intents over HTTP with a bearer token, an ear on
 * a v2 socket that asks for the world's events.
 *
 * What the seam does on its own is only what a client could: it reads the world's file (readonly, as the root's own sweep does) to
 * know an entity and its seen, the way a client keeps what it last saw of itself; it keeps the test clock it set; it lists the
 * folder. Everything that changes the world goes to the engine as an intent, test ones under the daemon's --world-test only.
 *
 * Speech is the talk's (the copy of the talk left the world's program). The talk, messaging/engine/src/daemon.ts, is started
 * beside the world the way tools/trial-house.sh starts it, with the same cast and a store of its own, but only when someone first
 * speaks or listens (say, ear or talk), so a world test that never does pays nothing for it. It has no standing folder: it is the
 * talk with the room rule off, and a killed world doesn't take it down. Every path to the live house the talk could read is pointed
 * at an empty folder (a forgotten variable reads the live yard, rooms, paper, windows and seats).
 */
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Ear = { events(): any[]; raw(): any[]; cursor(): string | null; gap(): boolean; stop(): void };
export type EngineWorld = {
  env: Record<string, string | undefined>;
  intent(name: string, verb: string, args?: Record<string, unknown>, opts?: { seen?: { rev: number; acts: number }; route?: string }): Promise<any>;
  raw(req: { token: string | null; body: unknown }): Promise<any>;
  entity(id: string): any;
  spawn(id: string, kind: string, at: string, data?: Record<string, unknown>): Promise<void>;
  move(name: string, to: string): Promise<void>;
  /** Speaks in the talk beside the world, starting it if nobody has yet. */
  say(name: string, channel: string, body: string): Promise<void>;
  /** Two sockets, as a client holds them: the world's events (world=1) and the talk's speech, into one list. */
  ear(name: string, opts?: { since?: string | null }): Ear;
  /** The talk's address, starting it if nobody has yet. */
  talk(): Promise<string>;
  advance(ms: number): Promise<void>;
  crash(): Promise<void>;
  /** mudlib: start again with another bundle under engine-kinds/ (a mudlib that won't build at boot). */
  restart(opts?: { clockAdvancedBy?: number; mudlib?: string }): Promise<void>;
  fault(point: "after-commit" | "after-send"): Promise<void>;
  reload(bundle: string): Promise<any>;
  files(): string[];
  /** The engine's own process, and everything it has written to stdout and stderr. */
  pid(): number;
  logs(): string;
  dbPath: string;
  checkpoint(): Promise<void>;
  close(): Promise<void>;
};
export type EngineOpts = { homes: Record<string, string>; now: number; kinds?: boolean; realClock?: boolean; unsafeFolder?: boolean; plain?: boolean };

const ROOT = join(import.meta.dir, "..", "..");
/** Speech keeps its list of clients, so the seam speaks through the ones the real tools do. */
const speechClient = (name: string) => (name === "jo" ? "commons-web" : "claude-channel-shim");
const DAEMON = join(ROOT, "engine", "src", "daemon.ts");
/** The talk: its own program (tools/trial-house.sh starts it from messaging/ too). */
const TALK = join(ROOT, "messaging", "engine", "src", "daemon.ts");
const KINDS = join(import.meta.dir, "engine-kinds");
/** The names a test world has principals for: everyone with a home, and the rest of the house. */
const HOUSE = ["jo", "wren", "ellis", "reed", "ash", "birch"];
// Whatever world the outer shell names, a test's world is only the one opened here.
const WORLD_VARS = ["WHEREABOUTS_SOCKET", "WHEREABOUTS_FILE", "WHEREABOUTS_HOMES", "MARKS_FILE", "REACH_DIR", "VISIT_LIVE", "TRAIL_WORLD", "VISIT_NOW", "TRAIL_NOW", "COMMONS_WORLD_URL", "COMMONS_WORLD_TOKENS"];

export async function openEngine(opts: EngineOpts): Promise<EngineWorld> {
  if (!existsSync(DAEMON)) throw new Error(`no engine in the repo yet: ${DAEMON} (piece 0)`);
  // The world's folder (files() lists it): world.db, principals and homes, and nothing else. The talk's store is in a folder of its own.
  const dir = mkdtempSync(join(tmpdir(), "engine-world-"));
  chmodSync(dir, opts.unsafeFolder ? 0o777 : 0o700);
  // Everything else the talk might read or write, and the tokens a client holds: somewhere that isn't the world's.
  const elsewhere = mkdtempSync(join(tmpdir(), "engine-elsewhere-"));
  for (const d of ["rooms", "paper", "seats", "logs", "asks"]) mkdirSync(join(elsewhere, d));
  // The test house is the real one's rooms, plus a room for each walked room its homes are in (river, kitchen...), so a test can
  // speak where it walks: in v2 rooms are channels, and a fresh house has only the ones house.json names.
  const house = JSON.parse(readFileSync(join(ROOT, "engine", "house.json"), "utf8"));
  for (const room of new Set(Object.values(opts.homes).map((h) => h.split("/")[0]))) {
    if (!house.rooms.some((r: any) => r.id === room)) house.rooms.push({ id: room, name: room, description: `the ${room}, for the test` });
  }
  // Its household is its own cast's, as tools/sandbox.sh writes a trial house's: the checkout's house file is the public one (Jo and
  // Ellis), and a test world was built on this cast. Its colours are the cast's lighthouse panes.
  house.household = {
    about: "This test world's cast, written by interaction/test/engine-world.ts.",
    siblings: ["birch", "ellis", "reed", "ash", "wren"], humans: ["jo"], // in our own house file's order, which a page lists
    approvers: { resources: ["jo"], irreversible: ["jo"] },
    colours: { ellis: "amber", ash: "green", wren: "indigo", reed: "teal", birch: "soft rose" },
  };
  writeFileSync(join(elsewhere, "house.json"), JSON.stringify(house));
  const dbPath = join(dir, "world.db");
  const names = [...new Set([...HOUSE, ...Object.keys(opts.homes)])];
  const tokens: Record<string, string> = {};
  const principals = names.map((name) => {
    tokens[name] = crypto.randomUUID() + crypto.randomUUID();
    const kind = name === "jo" ? "human" : "agent";
    // The real registry's shape, always: which clients each token may speak through (every real token was refused at the world's door because no test world had this list).
    // An agent's list has the house's own door on it, as the installer writes it for every agent it carries over.
    // Without it the talk refused the door here ("unauthorized"), and nothing noticed: the door's house.rest
    // answered "Set to resting." whatever the talk said, so the bell test's rest had never once reached the hall.
    const clients = { allowed_clients: name === "jo" ? ["commons-web"] : ["claude-channel-shim", "commons-porch", "commons-agent-door"] };
    return { id: `${kind}:${name}`, name, display_name: name[0].toUpperCase() + name.slice(1), kind, token_sha256: new Bun.CryptoHasher("sha256").update(tokens[name]).digest("hex"), ...clients };
  });
  writeFileSync(join(dir, "principals.json"), JSON.stringify({ principals }, null, 2), { mode: 0o600 });
  writeFileSync(join(dir, "homes.json"), JSON.stringify({ homes: opts.homes }), { mode: 0o600 });
  const tokensFile = join(elsewhere, "tokens.json");
  writeFileSync(tokensFile, JSON.stringify(tokens), { mode: 0o600 });

  let now = opts.now;
  let mudlib: string | undefined = opts.kinds ? join(KINDS, "kinds.ts") : undefined;
  const clockNow = () => (opts.realClock ? Date.now() : now);
  let proc: ReturnType<typeof Bun.spawn> | null = null;
  let base = "";
  let out = "";
  const ears: WebSocket[] = [];
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of WORLD_VARS) delete env[k];
  delete env.COMMONS_CHAT_URL; // and a test's talk is only the one started here: set below once it is up
  env.WALK_MODE = "resident";
  env.COMMONS_WORLD_TOKENS = tokensFile;
  env.COMMONS_HOUSE = join(elsewhere, "house.json"); // a page or a door this test starts reads the same household as its world

  const daemonEnv = () => ({
    ...process.env,
    COMMONS_WORLD_DB: dbPath,
    COMMONS_WORLD_HOMES: join(dir, "homes.json"),
    COMMONS_PRINCIPALS: join(dir, "principals.json"),
    COMMONS_HTTP_PORT: "0",
    COMMONS_BIND: "127.0.0.1",
    COMMONS_HOUSE: join(elsewhere, "house.json"),
    COMMONS_WORLD_CINDER: "seed", // the house cat comes into a test world by being told; a live engine before the move has none
    COMMONS_WORLD_KINDS: mudlib,
    COMMONS_WORLD_CLOCK: opts.realClock || opts.plain ? undefined : String(now),
    WHEREABOUTS_SOCKET: undefined,
  });
  // The talk's own: the same cast and house as the world (trial-house.sh gives both the same principals.json and house.json), a store in
  // its own folder, and every path its defaults would take into the live house pointed somewhere empty. No standing folder, no rooms table,
  // no sockets of a seat's: whatever the outer shell names, this talk is today's talk with the room rule off.
  const talkEnv = (port: number, store: string) => ({
    ...process.env,
    COMMONS_DB: join(store, "commons.db"),
    COMMONS_HTTP_PORT: String(port),
    COMMONS_BIND: "127.0.0.1",
    COMMONS_PRINCIPALS: join(dir, "principals.json"),
    COMMONS_HOUSE: join(elsewhere, "house.json"),
    COMMONS_GLANCE: "http://127.0.0.1:9/none",
    COMMONS_YARD: join(elsewhere, "yard.md"),
    COMMONS_ROOM_SENSE: join(elsewhere, "rooms"),
    COMMONS_PAPER_DIR: join(elsewhere, "paper"),
    COMMONS_WINDOW_SHELF: join(elsewhere, "window-shelf.jsonl"),
    COMMONS_QUIET_WINDOWS: join(elsewhere, "world-windows.jsonl"),
    COMMONS_SEATS: join(elsewhere, "seats"),
    COMMONS_ASKS: join(elsewhere, "asks"),
    COMMONS_LOGS: join(elsewhere, "logs"),
    COMMONS_CAT: "off",
    COMMONS_ALLOW_LEGACY_IDENTITY: "false",
    COMMONS_STANDING_DIR: undefined, COMMONS_ROOMS: undefined, COMMONS_SCENE_DB: undefined, COMMONS_SCENE_MODULE: undefined,
    COMMONS_PUSH_SOCKET: undefined, COMMONS_WAIT_SOCKET: undefined,
  });

  async function boot(): Promise<void> {
    out = "";
    const p = Bun.spawn(["bun", DAEMON, ...(opts.plain ? [] : ["--world-test"])], { cwd: ROOT, env: daemonEnv(), stdout: "pipe", stderr: "pipe" });
    proc = p;
    for (const stream of [p.stdout, p.stderr]) {
      void (async () => { const dec = new TextDecoder(); for await (const chunk of stream as ReadableStream<Uint8Array>) out += dec.decode(chunk); })();
    }
    const t = Date.now();
    while (Date.now() - t < 15_000) {
      // Up when it's caught up, not when it's bound: the port is bound before the world's boot catch-up runs,
      // so "Listening" comes first, and a test reading the file then could see the world before it caught up (the mid-voyage
      // test flaked on exactly that). "Commons engine running" is logged after world.start().
      const m = /Listening on 127\.0\.0\.1:(\d+)/.exec(out);
      if (m && out.includes("Commons engine running")) { base = `http://127.0.0.1:${m[1]}`; env.COMMONS_WORLD_URL = base; return; }
      if (p.exitCode !== null) break;
      await Bun.sleep(20);
    }
    throw new Error(`the engine didn't come up:\n${out.slice(-2000)}`);
  }

  async function post(token: string | null, body: unknown): Promise<any> {
    const headers: Record<string, string> = { "content-type": "application/json", "x-commons-client": "engine-world-seam" };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const r = await fetch(`${base}/v3/world/intent`, { method: "POST", headers, body: JSON.stringify(body) });
    const json = await r.json().catch(() => ({}));
    return { status: r.status, ...json };
  }

  /** The world's file, read as anyone with the file could: never through the engine, which would make reading an act. */
  function read<T>(fn: (db: Database) => T): T {
    const db = new Database(dbPath, { readonly: true });
    try { return fn(db); } finally { db.close(); }
  }
  function entity(id: string): any {
    const r = read((db) => db.query("SELECT * FROM entities WHERE id = ?").get(id)) as any;
    if (!r) return null;
    const e = { ...r, data: JSON.parse(r.data) };
    if (r.kind === "player") e.asleep = typeof e.data.next_wake !== "number" || e.data.next_wake <= clockNow();
    return e;
  }
  const tokenOf = (name: string) => { const t = tokens[name]; if (!t) throw new Error(`the seam has no principal called ${name}`); return t; };
  const must = async (r: Promise<any>, what: string) => { const x = await r; if (!x.ok) throw new Error(`${what}: ${x.why ?? JSON.stringify(x)}`); return x; };

  await boot();

  // ---- the talk, beside the world --------------------------------------------------------------------------------------------
  const homeRooms = [...new Set(Object.values(opts.homes).map((h) => h.split("/")[0]))];
  const speechHeaders = (name: string) => ({ "content-type": "application/json", authorization: `Bearer ${tokenOf(name)}`, "x-commons-client": speechClient(name) });
  let talkProc: ReturnType<typeof Bun.spawn> | null = null;
  let talkUp: Promise<string> | null = null;
  let talkStore = "";
  let talkOut = "";
  let closing = false;
  /** Every open ear's talk socket, settled once it is open (or has failed): a word waits for these, so nobody listening misses it. */
  const hearing = new Set<Promise<void>>();
  /** A port nobody holds now: the talk logs the port it was given, not the one it bound, so it can't be told 0 and asked after. */
  const freePort = (): number => { const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() }); const p = s.port; s.stop(true); return p!; };
  function startTalk(): Promise<string> {
    talkUp ??= (async () => {
      talkStore = mkdtempSync(join(tmpdir(), "engine-talk-"));
      for (let tries = 0; tries < 3 && !closing; tries++) {
        const port = freePort();
        talkOut = "";
        const p = Bun.spawn(["bun", TALK], { cwd: join(ROOT, "messaging"), env: talkEnv(port, talkStore), stdout: "pipe", stderr: "pipe" });
        talkProc = p;
        for (const stream of [p.stdout, p.stderr]) {
          void (async () => { const dec = new TextDecoder(); for await (const chunk of stream as ReadableStream<Uint8Array>) talkOut += dec.decode(chunk); })();
        }
        const url = `http://127.0.0.1:${port}`;
        const t = Date.now();
        while (Date.now() - t < 15_000 && !closing && p.exitCode === null) {
          if (talkOut.includes("Commons engine running") && await fetch(`${url}/health`).then((r) => r.ok, () => false)) {
            // An ear hears the rooms it asked for, and a word lands in the room its speaker is in. So everyone has come
            // into the home rooms from the start, once, as the seam did when the talk was inside the world.
            for (const name of Object.keys(opts.homes)) for (const channel of homeRooms) {
              await fetch(`${url}/v2/api/join`, { method: "POST", headers: speechHeaders(name), body: JSON.stringify({ channel }) });
            }
            env.COMMONS_CHAT_URL = url;
            return url;
          }
          await Bun.sleep(20);
        }
        if (p.exitCode === null) { p.kill("SIGKILL"); await p.exited; } // didn't come up on that port in time: another try, on another
      }
      throw new Error(closing ? "the world was closed before its talk came up" : `the talk didn't come up beside the world:\n${talkOut.slice(-2000)}`);
    })();
    return talkUp;
  }

  const w: EngineWorld = {
    env,
    dbPath,
    async intent(name, verb, args = {}, o = {}) {
      // A client sends what it last saw of itself with every act; the seam's last sight of a body is its row.
      const e = entity(name);
      const seen = o.seen ?? (e ? { rev: e.rev, acts: e.acts } : undefined);
      return post(tokenOf(name), { verb, args, seen, route: o.route });
    },
    raw: ({ token, body }) => post(token === null ? null : tokens[token] ?? token, body),
    entity,
    async spawn(id, kind, at, data = {}) { await must(post(tokenOf("jo"), { verb: "test.spawn", args: { id, kind, at, data } }), `spawn ${id}`); },
    async move(name, to) { await must(post(tokenOf(name), { verb: "test.move", args: { to } }), `move ${name}`); },
    async say(name, channel, body) {
      // Speech is the talk's, beside the world. A speaker comes into the room before speaking in it, as a seat does; a fresh house has no
      // room until someone does. Every ear already open is hearing the talk before the word is said, so none can miss it.
      const talk = await startTalk();
      await Promise.all(hearing);
      const api = (tool: string, b: unknown) => fetch(`${talk}/v2/api/${tool}`, { method: "POST", headers: speechHeaders(name), body: JSON.stringify(b) });
      const joined = await api("join", { channel });
      if (!joined.ok) throw new Error(`say: couldn't come into ${channel}: ${joined.status} ${(await joined.text()).slice(0, 200)}`);
      const r = await api("post", { channel, body });
      if (!r.ok) throw new Error(`say: ${r.status} ${(await r.text()).slice(0, 200)}`);
    },
    ear(name, o = {}) {
      const frames: any[] = [];
      let gap = false, cursor: string | null = null, stopped = false;
      // A cursor resumes from it; null is a client with no cursor yet, which gets all the world still holds for it; no since at
      // all is an ear opening now, from the last seq given out when ear() was called, so nothing told after it returns is missed
      // while the socket connects.
      const since = o.since === null ? "0" : o.since ?? String(read((db) => (db.query("SELECT seq FROM sqlite_sequence WHERE name = 'outbox'").get() as { seq: number } | null)?.seq ?? 0));
      const take = (f: any) => {
        // v2 speech carries its words in content.text; a client reads them as the line's body. Nothing else is touched: a world
        // event is shown exactly as the engine sent it.
        if (f.protocol === "commons.event/v2" && f.kind === "message" && typeof f.content?.text === "string" && f.body === undefined) f.body = f.content.text;
        frames.push(f);
      };
      let ws: WebSocket | null = null;
      void (async () => {
        try {
          const t = await fetch(`${base}/v2/auth/ticket`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokenOf(name)}` }, body: JSON.stringify({ client_id: speechClient(name), channels: ["commons", ...homeRooms], delivery_mode: "present" }) });
          const { ticket } = await t.json() as { ticket: string };
          if (stopped) return;
          ws = new WebSocket(`${base.replace(/^http/, "ws")}/v2/ws?ticket=${ticket}&world=1${since ? `&world_since=${since}` : ""}`);
          ears.push(ws);
          ws.onmessage = (m) => {
            const f = JSON.parse(String(m.data));
            take(f);
            if (f.type === "world" && f.gap) gap = true;
            if (f.type === "world" && f.seq !== undefined) cursor = String(f.seq);
          };
        } catch {}
      })();
      // The talk's socket beside it, as a client holds two: speech arrives there, into the same frames. It hears once its first frame
      // comes (the talk subscribes a socket before it says hello), or never will (closed, refused); either way a word stops waiting.
      let talkWs: WebSocket | null = null;
      let heard: () => void = () => {};
      hearing.add(new Promise<void>((resolve) => { heard = resolve; }));
      void (async () => {
        try {
          const talk = await startTalk();
          if (stopped) return heard();
          const t = await fetch(`${talk}/v2/auth/ticket`, { method: "POST", headers: speechHeaders(name), body: JSON.stringify({ client_id: speechClient(name), channels: ["commons", ...homeRooms], delivery_mode: "present" }) });
          const { ticket } = await t.json() as { ticket: string };
          if (stopped) return heard();
          talkWs = new WebSocket(`${talk.replace(/^http/, "ws")}/v2/ws?ticket=${ticket}`);
          ears.push(talkWs);
          talkWs.onmessage = (m) => { take(JSON.parse(String(m.data))); heard(); };
          talkWs.onclose = () => heard();
        } catch { heard(); }
      })();
      return {
        events: () => frames.filter((f) => f.type === "world" && f.world),
        raw: () => frames,
        cursor: () => cursor,
        gap: () => gap,
        stop: () => { stopped = true; heard(); try { ws?.close(); } catch {} try { talkWs?.close(); } catch {} },
      };
    },
    async advance(ms) {
      await must(post(tokenOf("jo"), { verb: "test.advance", args: { ms } }), "advance");
      now += ms;
    },
    async crash() { if (proc) { proc.kill("SIGKILL"); await proc.exited; } },
    async restart(o = {}) {
      if (proc && proc.exitCode === null && !proc.killed) { proc.kill("SIGKILL"); await proc.exited; }
      now += o.clockAdvancedBy ?? 0;
      if (o.mudlib) mudlib = join(KINDS, o.mudlib, "kinds.ts");
      await boot();
    },
    async fault(point) { await must(post(tokenOf("jo"), { verb: "test.fault", args: { point } }), "fault"); },
    reload: (bundle) => post(tokenOf("jo"), { verb: "test.reload", args: { entry: join(KINDS, bundle, "kinds.ts") } }),
    files() {
      const all: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else all.push(p); } };
      walk(dir);
      return all.sort();
    },
    pid: () => proc!.pid,
    logs: () => out,
    async checkpoint() { await must(post(tokenOf("jo"), { verb: "test.checkpoint" }), "checkpoint"); },
    talk: () => startTalk(),
    async close() {
      closing = true;
      for (const e of ears.splice(0)) { try { e.close(); } catch {} }
      if (proc && proc.exitCode === null) { proc.kill("SIGKILL"); await proc.exited; }
      if (talkProc && talkProc.exitCode === null) { talkProc.kill("SIGKILL"); await talkProc.exited; }
      await talkUp?.catch(() => {}); // a talk still starting sees the close and stops
      // Leave nothing in /tmp (the house's suites filled it to the last inode).
      for (const d of [dir, elsewhere, talkStore].filter(Boolean)) { try { chmodSync(d, 0o700); } catch {} rmSync(d, { recursive: true, force: true }); }
    },
  };
  return w;
}
