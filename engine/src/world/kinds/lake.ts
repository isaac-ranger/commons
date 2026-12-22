/**
 * The lake, held by the world (the human behind this repository: "Remember, there's supposed to be a unified world engine for this,
 * not "stopping and starting" the lake when we're finished, but that's [an agent]'s"). One row, "lake". The lake's kernel (its Engine
 * without its socket, voice, files or unit) is the world's worker (lake-worker.ts), started with the world and again if it dies; the
 * row is the truth: the kernel's last committed checkpoint, the craft as the page draws them, the orders waiting and answered.
 *
 * Each wake: outside the world's transaction (read), the worker is loaded with the row's checkpoint if it is a new worker, handed the
 * orders waiting (each with its id, so one re-sent after a death is done once), stepped to now with the world's hour, wind, ground
 * and the lake's level, and asked for a checkpoint when anything changed; inside it (onRead) one revision commits all of that.
 * It is stepped every 250 ms while a craft is out, at the kernel's own `due_ms` while work is owed on an empty lake
 * (a lock filling), and when an order comes; a quiet lake is not stepped.
 *
 * Off unless told how to start the kernel: COMMONS_WORLD_LAKE_KERNEL (a command line, JSON array) and COMMONS_WORLD_LAKE_RUN (the folder
 * the world gives it, as run/ is the lake's today). A world that has the lake and is opened without them keeps the row as it is: no
 * boat is shown, an order is refused, and what was out is still out when it is opened with them again.
 */
import { homeDate, homeFormat, homeZone } from "../../../../interaction/house-clock.ts";
import { homePlace } from "../../../../interaction/sun.ts";
import type { Ctx, Kind, View } from "../core.ts";
import { LakeWorker, type Answer } from "../lake-worker.ts";
import { atTheWheel, dressDecks, visibleDecks } from "../lake-deck.ts";
import { freshFor, lakeFrame, readingOf, type Reading } from "./lake-craft.ts";
import { agedWind } from "../../../../interaction/boat-laws.ts";
import { TABLES, volumeAt, type WaterRow } from "./waters.ts";

export const LAKE_KIND = "lake";
export const LAKE_ID = "lake";
const UNDER_WAY_MS = 250, ORDER_MS = 50, IDLE_LOAD_MS = 1_000, CHECKPOINT_MS = 60_000, BEAT_S = 10, DOOR_MS = 1_000;

/** An order: the CLI's own words (the world's verb), or a line from the pilots' door, already split into its verb and args. */
type Order = { order_id: string; who: string; words?: string; verb?: string; args?: Record<string, unknown>; req_id?: string; at: number };
/** A caller waiting at the pilots' door (kernel.py's `peek`, and `door` in every step). */
type DoorLine = { req_id: string; who: string; verb: string; args: Record<string, unknown> };
type Answered = { order_id: string; who?: string; ok: boolean; refused: boolean | null; words: unknown; applied: unknown; at: number; req_id?: string; answer?: unknown; replied?: boolean };
type Got =
  | { nothing: true }
  | { failure: string; at: number }
  | { at: number; loaded: number; answers: (Answer & { order_id: string })[]; step: Answer | null; saved: Answer | null; door: DoorLine[]; replied: string[] };
const NOTHING: Got = { nothing: true };

export type LakeOpts = { command(): readonly string[] | null; runDir(): string | null; ground?(): { path: string; sha256?: string } | null; door?(): boolean; worker?: LakeWorker; log?(line: string): void };

export function lakeKind(o: LakeOpts): Kind {
  let worker: LakeWorker | null = o.worker ?? null, loaded = 0, busy = false;
  const told = () => !!o.command() && !!o.runDir(), door = () => !!o.door?.();
  const workerOf = () => (worker ??= new LakeWorker(o.command()!, { timeoutMs: 5_000, log: o.log }));
  return {
    kind: LAKE_KIND,
    deadlineMs: 20_000,
    seeds: () => (told() ? [{ id: LAKE_ID, room: null, place: null, data: {} }] : []),
    startupWake: (_e: View, now: number) => (told() ? now : null),
    nextWake(e: View, now: number) {
      if (!told()) return null;
      const d = e.data;
      if ((d.orders as Order[] | undefined)?.length) return now + ORDER_MS;
      if (((d.answered as Answered[] | undefined) ?? []).some((a) => a.req_id && !a.replied)) return now + ORDER_MS;   // a pilot waits for the word
      if (d.loaded_epoch == null || d.failure) return now + IDLE_LOAD_MS;    // not yet loaded, or the last try failed: again soon
      if ((d.out ?? 0) > 0) return now + UNDER_WAY_MS;
      const due = typeof d.due_ms === "number" ? Math.max(now + UNDER_WAY_MS, d.due_ms) : null;
      if (door()) return Math.min(due ?? Infinity, now + DOOR_MS);          // the door is looked at once a second: a peek steps nothing
      return due;                                                           // a quiet lake is not stepped
    },
    // Outside apply: every round trip to the worker. It sees only its own row; what the world's other rows say was put in it by onRead.
    async read(e: View): Promise<Got> {
      if (!told() || busy) return NOTHING;
      busy = true;
      const w = workerOf(), d = e.data, now = Date.now();
      try {
        if (!w.alive || w.epoch !== loaded) {
          const l = await w.ask({ op: "load", run_dir: o.runDir(), checkpoint: d.checkpoint ?? null, place: housePlace(now), ...(door() ? { door: true } : {}) });
          if (!l.ok) return { failure: `the lake's kernel wouldn't load: ${l.why}`, at: now };
          loaded = w.epoch;
        }
        // A pilot at the door is answered only now, after the commit that holds the order's answer and its checkpoint (every answered
        // entry this row shows was committed with its checkpoint): so nothing a pilot was told can be lost to a restart.
        const replied: string[] = [];
        for (const a of ((d.answered as Answered[] | undefined) ?? []).filter((x) => x.req_id && !x.replied)) {
          const r = await w.ask({ op: "reply", req_id: a.req_id, answer: a.answer ?? { lines: [String(a.words ?? "")] } });
          if (!r.ok && /worker (ended|didn't answer)/.test(r.why ?? "")) return { failure: r.why!, at: now };   // the line stays at the door; told again next time
          replied.push(a.req_id!);                                          // sent, or the caller had gone: either way, done
        }
        const answers: (Answer & { order_id: string })[] = [];
        for (const ord of (d.orders as Order[] | undefined) ?? []) {
          const a = await w.ask(ord.verb ? { op: "order", order_id: ord.order_id, who: ord.who, verb: ord.verb, args: ord.args ?? {} } : { op: "order", order_id: ord.order_id, who: ord.who, words: ord.words });
          if (!a.ok && /worker (ended|didn't answer)/.test(a.why ?? "")) return { failure: a.why!, at: now };   // not answered: sent again next time, by its id
          answers.push({ ...a, order_id: ord.order_id });
        }
        // stepped when the lake has something to do; otherwise, with the door on, only looked at the door (a peek steps nothing)
        const stepping = answers.length > 0 || (d.out ?? 0) > 0 || (typeof d.due_ms === "number" && d.due_ms <= now + ORDER_MS) || d.stepped_at == null || loaded !== d.loaded_epoch;
        const want = d.want ?? {};
        let step: Answer | null = null, doorLines: DoorLine[] = [];
        if (stepping) {
          // the wind as the house's other boats take it: a report over two hours old is unread (a three-hour-old east wind
          // still drove the lake), aged here, at the step, not when it was copied into the row
          step = await w.ask({ op: "step", to_ms: now, hour: houseHour(now), place: housePlace(now), weather: want.weather?.known !== undefined ? agedWind(want.weather, now) : { known: false }, ground: o.ground?.() ?? null, level: want.level ?? null, ...(want.tarn ? { tarn: want.tarn } : {}) });
          if (!step.ok) return { failure: `the lake's kernel couldn't step: ${step.why}`, at: now };
          doorLines = (step.door as DoorLine[] | undefined) ?? [];
        } else if (door()) {
          const pk = await w.ask({ op: "peek" });
          if (!pk.ok) return { failure: `the lake's kernel couldn't show its door: ${pk.why}`, at: now };
          doorLines = (pk.door as DoorLine[] | undefined) ?? [];
          if (!doorLines.length && !replied.length) return NOTHING;           // an empty peek commits nothing
        } else if (!replied.length) return NOTHING;
        // nothing is published that the checkpoint doesn't hold (a lock filling alone published 2.40 m while the checkpoint
        // held 0.03): any change the world will show, its craft, its works or its events, is saved in the same revision
        // and the tarn's count of what the Flight has drawn: the world's waters take it from the checkpoint's revision only, so a count
        // that moved is saved with it (a committed withdrawal)
        const drawn = (step?.tarn as { drawn_m3?: number } | null | undefined)?.drawn_m3;
        const changed = answers.length > 0 || (!!step && (JSON.stringify(step.fixes ?? []) !== JSON.stringify(d.fixes ?? [])
          || JSON.stringify(step.works ?? {}) !== JSON.stringify(d.works ?? {}) || ((step.events as unknown[] | undefined)?.length ?? 0) > 0
          || (typeof drawn === "number" && drawn !== d.checkpoint_tarn?.drawn_m3)));
        const saved = changed || (!!step && (!d.checkpoint_at || now - d.checkpoint_at >= CHECKPOINT_MS)) ? await w.ask({ op: "save" }) : null;
        if (saved && !saved.ok) return { failure: `the lake's kernel couldn't save: ${saved.why}`, at: now };
        return { at: now, loaded, answers, step, saved, door: doorLines, replied };
      } finally { busy = false; }
    },
    // Inside apply: one revision with the checkpoint, the craft, the answers and what the next step must be told.
    onRead(e: View, value: unknown, ctx: Ctx) {
      const got = value as Got, d = e.data;
      // what the next step is told: the world's wind, the lake's level, the hour at home
      let weather: unknown = { known: false }, level: number | null = null;
      try { weather = ctx.entity("wind")?.data?.reading ?? { known: false }; } catch { /* no wind row */ }
      // and the tarn as the world's waters hold it: its volume by its table and how much of the lake's count of
      // draws the row has taken, both from one revision of that row, so the lake spends against the one water
      let tarn: { volume_m3: number; credited_m3: number } | null = null;
      try {
        const rows = (ctx.entity("waters")?.data?.waters?.waters as WaterRow[] | undefined) ?? [];
        level = rows.find((w) => w.name === "the lake")?.level_m ?? null;
        const t = rows.find((w) => w.table !== undefined && TABLES[w.table] && typeof w.credited_m3 === "number");
        if (t) tarn = { volume_m3: volumeAt(TABLES[t.table!]!, t.level_m), credited_m3: t.credited_m3! };
      } catch { /* no waters row */ }
      const want = { weather, level, hour: houseHour(ctx.now), tarn };
      if ("nothing" in got) { if (JSON.stringify(want) !== JSON.stringify(d.want)) ctx.set({ want }); return; }
      if ("failure" in got) { ctx.set({ want, failure: got.failure, failed_at: got.at, loaded_epoch: null }); return; }
      const done = new Set(got.answers.map((a) => a.order_id)), sent = new Set(got.replied);
      const asked = new Map(((d.orders as Order[] | undefined) ?? []).map((x) => [x.order_id, x]));
      // `ok` is the pipe's (the kernel heard it); `refused` is the lake's (it heard and said no: a tack with no boat). Both are kept,
      // so a refusal is never committed as done
      const answered: Answered[] = [...((d.answered as Answered[]) ?? []).map((a) => (a.req_id && sent.has(a.req_id) ? { ...a, replied: true } : a)),
        ...got.answers.map((a) => { const q = asked.get(a.order_id); return { order_id: a.order_id, ...(q ? { who: q.who } : {}), ok: a.ok, refused: a.ok ? a.refused === true : null, words: a.ok ? a.words : a.why, applied: a.applied ?? null, at: got.at,
          ...(q?.req_id ? { req_id: q.req_id, answer: a.ok ? (a.answer ?? { lines: [String(a.words ?? "")] }) : { refused: a.why ?? "the lake couldn't take it" }, replied: false } : {}) }; })].slice(-40);
      // a line at the door becomes the world's own order, its id the caller's and the door's request; one already
      // taken (waiting, or answered and not yet told) is not taken twice: a world that died between its commit and its reply tells it then
      const known = new Set([...((d.orders as Order[] | undefined) ?? []).map((x) => x.order_id), ...answered.map((a) => a.order_id)]);
      const fromDoor: Order[] = got.door.filter((l) => !known.has(`${l.who}:${l.req_id}`)).map((l) => ({ order_id: `${l.who}:${l.req_id}`, who: l.who, verb: l.verb, args: l.args ?? {}, req_id: l.req_id, at: got.at }));
      const stillTold = new Set(got.door.map((l) => `${l.who}:${l.req_id}`));
      const answeredOut = answered.map((a) => (a.req_id && a.replied === true && stillTold.has(a.order_id) ? { ...a, replied: false } : a));   // the kernel still holds a caller we thought told: tell them again
      if (!got.step) {                                                       // only the door moved: its lines taken, its callers told
        ctx.set({ want, orders: [...((d.orders as Order[] | undefined) ?? []).filter((x) => !done.has(x.order_id)), ...fromDoor], answered: answeredOut });
        return;
      }
      const s = got.step as Answer & { tarn?: unknown; out?: number; due_ms?: number | null; fixes?: unknown[]; works?: unknown; events?: unknown[]; hour?: number; rate?: number; wind?: { from_deg: number; speed_kn: number } };
      const frame = lakeFrame();
      let reading: Reading | null = d.reading ?? null, refused: string | null = null;
      if (frame) {
        try { reading = readingOf(JSON.stringify({ v: 1, observed_at: new Date(got.at).toISOString(), open: true, seq: (d.seq ?? 0) + 1, rate: 1, hour: houseHour(got.at), holds_for: { beat_s: BEAT_S }, craft: atTheWheel(s.fixes ?? [],s.decks,got.at), works: s.works ?? {} }), frame, got.at); }
        catch (err) { refused = (err as Error).message; }
      }
      ctx.set({
        want, failure: refused, loaded_epoch: got.loaded, stepped_at: got.at, seq: (d.seq ?? 0) + 1,
        out: s.out ?? 0, due_ms: s.due_ms ?? null, fixes: s.fixes ?? [], works: s.works ?? {}, reading,
        decks: refused ? [] : visibleDecks(s.fixes, s.decks, got.at), wind: s.wind ?? null,
        orders: [...((d.orders as Order[] | undefined) ?? []).filter((x) => !done.has(x.order_id)), ...fromDoor], answered: answeredOut,
        events: [...((d.events as unknown[]) ?? []), ...((s.events as unknown[]) ?? []).map((ev) => ({ ...(ev as object), at: got.at }))].slice(-40),
        // the tarn's answer beside the checkpoint that holds it, and the instant it stood at: what the world's waters take (waters.ts takeDraws)
        ...(got.saved ? { checkpoint: got.saved.checkpoint, checkpoint_at: got.at, checkpoint_tarn: s.tarn ? { ...(s.tarn as object), at_ms: got.at } : null } : {}),
      });
    },
    verbs: {
      // An order for the lake in the CLI's own words, from whoever the world knows is asking; its answer is in `answered` by its id.
      "lake.order": { seen: "none", keepAwake: true, why: "each order is its own, with its own id, and the lake answers it as a helm would: steering twice to 182 is still 182, and a launch of a craft already out is refused by the lake", run(actor: View, args: Record<string, unknown>, ctx: Ctx) {
        const words = typeof args.words === "string" ? args.words.trim() : "";
        if (!words) return { ok: false, why: "say the order in the lake's words: `launch Verdigris at the Wharf`, `steer 182`" };
        const lake = ctx.entity(LAKE_ID);
        if (!told()) return { ok: false, why: "this house was started without the lake's boats, so nothing here can take an order" };
        if (!lake) return { ok: false, why: "the world isn't holding the lake" };
        // a caller's own request id makes a retry the same order (a request sent twice became two orders and the kernel
        // did both): the same id from the same caller is answered with the order it already made, waiting or answered
        const asked = typeof args.request_id === "string" && args.request_id.trim() ? `${actor.id}:${args.request_id.trim()}` : null;
        if (asked) {
          const was = [...((lake.data.orders as Order[] | undefined) ?? []), ...((lake.data.answered as Order[] | undefined) ?? [])].find((x) => x.order_id === asked);
          if (was) return { ok: true, order_id: asked, again: true };
        }
        const order_id = asked ?? `${ctx.now}-${actor.id}-${Math.random().toString(36).slice(2, 8)}`;
        const r = ctx.update(LAKE_ID, { orders: [...((lake.data.orders as Order[] | undefined) ?? []), { order_id, who: actor.id, words, at: ctx.now }] });
        return r.ok ? { ok: true, order_id } : { ok: false, why: r.why ?? "the lake couldn't take the order" };
      } },
      // What the lake said to one of your own orders. The kernel answers on the world's next step, so whoever asked looks again here;
      // nobody is told what someone else asked of it.
      "lake.answer": { seen: "none", why: "a read of your own order's answer; it changes nothing", run(actor: View, args: Record<string, unknown>, ctx: Ctx) {
        const id = typeof args.order_id === "string" ? args.order_id : "";
        const lake = ctx.entity(LAKE_ID);
        if (!lake) return { ok: false, why: "the world isn't holding the lake" };
        const a = ((lake.data.answered as (Answered & { who?: string })[] | undefined) ?? []).find((x) => x.order_id === id && x.who === actor.id);
        if (a) return { ok: true, answered: true, refused: a.refused === true || !a.ok, words: String(a.words ?? "") };
        if (((lake.data.orders as Order[] | undefined) ?? []).some((x) => x.order_id === id && x.who === actor.id))
          return { ok: true, answered: false, ...(lake.data.failure ? { failure: String(lake.data.failure) } : {}) };
        return { ok: false, why: "the lake has no such order of yours" };
      } },
    },
    // Pages see the craft as lake-craft gave them, and the lake is never shut while the world holds it: fresh while the worker answers.
    beyondItsRoom: true,
    share(e: View, viewer: { page?: boolean; figureOf?: (name: string) => string | null }, ctx: Ctx) {
      if (!viewer.page) return undefined;
      const r = e.data.reading as Reading | null | undefined, now = typeof ctx?.now === "number" ? ctx.now : Date.now();
      if (!r || !told()) return { state: { lake_craft: { known: false } }, acts: [] };   // started without its boats: none are drawn, and none sail on
      const live = !e.data.failure && e.data.loaded_epoch != null;
      const fresh_until_ms = live ? now + freshFor(BEAT_S) : Date.parse(r.observed_at) + freshFor(BEAT_S);
      const craft = live && viewer.figureOf && Array.isArray(e.data.decks)
        ? dressDecks(r.craft, e.data.decks, viewer.figureOf) : r.craft;
      return { state: { lake_craft: { known: true, open: live, observed_at: r.observed_at, fresh_until_ms, carry: live, hour: r.hour, rate: r.rate, craft, works: r.works ?? {},
        ...(live && e.data.wind ? { wind: { from_deg: e.data.wind.from_deg, speed_kn: e.data.wind.speed_kn } } : {}) } }, acts: [] };
    },
  } as Kind;
}

const clockParts = homeFormat({ hour: "numeric", minute: "numeric", hourCycle: "h23" });
/** The hour at home, the house's real sun: the lake keeps the world's time (the human behind this repository: "Obviously unified means the same. The
 * lake doesn't have anything different about it than the rest of the world temporally"). No two-hour day, no half speed. */
export function houseHour(ms: number): number {
  const p = clockParts().formatToParts(ms);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return n("hour") + n("minute") / 60;
}

/** Where the house stands and which date it is there, so the lake's sun rises and sets when the house's does (kernel.py's `place`). The clock's
 *  distance from Greenwich is taken at the date's noon, when a change of clocks is already made. */
export function housePlace(ms: number): { lat: number; lon: number; date: [number, number, number]; offset_h: number } {
  const { y, m, d } = homeDate(ms), noon = Date.UTC(y, m - 1, d, 12);
  const at = new Intl.DateTimeFormat("en-US", { timeZone: homeZone(), year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(noon);
  const n = (t: string) => Number(at.find((x) => x.type === t)?.value ?? 0);
  return { ...homePlace(), date: [y, m, d], offset_h: (Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute")) - noon) / 3_600_000 };
}

// Named but unreadable is said once: an installed world's unit lost the command's quotes to systemd, and the lake slept without a
// word.
let saidUnreadable = false;
const fromEnv = (): readonly string[] | null => {
  const c = process.env.COMMONS_WORLD_LAKE_KERNEL;
  if (!c) return null;
  let a: unknown = null;
  try { a = JSON.parse(c); } catch { /* said below */ }
  if (Array.isArray(a) && a.length && a.every((x) => typeof x === "string")) return a as string[];
  if (!saidUnreadable) { saidUnreadable = true; console.log(`lake: COMMONS_WORLD_LAKE_KERNEL is set but isn't a JSON array of strings (${c.slice(0, 120)}); the lake sleeps`); }
  return null;
};
export default lakeKind({ command: fromEnv, runDir: () => process.env.COMMONS_WORLD_LAKE_RUN || null, door: () => process.env.COMMONS_WORLD_LAKE_DOOR === "1",
  ground: () => (process.env.COMMONS_WORLD_GROUND_PACK ? { path: process.env.COMMONS_WORLD_GROUND_PACK } : null), log: (l) => console.log(l) });
