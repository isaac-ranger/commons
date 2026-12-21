/**
 * Told once, to the keeper (lane 5 of the layer plan). The plan's line: "When the base adds a thing or changes one we've replaced, the keeper hears it once.
 * It is said at the keeper's own look and in the page, never at a visitor's door."
 *
 * At each world open the house compares the base under it now with the base it last opened on. That receipt is the house's own
 * record of what it was built on: kept in world.db, written by nothing but this, read with NO household in view,
 * so our own layer moving is never handed back to us as the base's news. What the comparison turns up becomes a notice:
 *
 *   added    the base has a thing it didn't have, in some room
 *   under    the base moved the value beneath a field our layer wrote (a thing's `household` paths, interaction/things.ts)
 *   way      one of our ways goes nowhere now, or an overlay of ours lies on a place the base dropped (walkProblems, lane 4)
 *
 * A notice is said at the look of someone who keeps its room (the household's `household.rooms.<id>.keeper`, lane 6's form), on a resident
 * route, and that closes it for the household (per household). More than one open in a room: the count and one of them,
 * and the rest wait on the page. A room nobody keeps is the normal case for a new house: its notices go only to the
 * page. A notice whose cause is gone is forgotten, heard mark and all, so a second break is a second notice.
 * The first open writes the receipt and tells nothing: a stranger's house hears nothing its first night.
 *
 * Not yet here, and said so: room words our walk overlay rewrote, and a place the base put away with something still
 * resting in it (lane 3). Both are on the lane's page.
 */
import { baseHouseOf } from "../../../interaction/base-house.ts";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { WorldCore } from "./core.ts";
import { allThings, householdThingsFile } from "../../../interaction/things.ts";
import { allWalks, walkProblems, type WalkProblem } from "../../../interaction/walks.ts";
import { keepersOf } from "../../../interaction/keepers.ts";
import { houseRenames, oldIdsOf, resolveId, type Renames } from "../../../interaction/room-renames.ts";

type Fingerprints = Record<string, string>;
/** The receipt keeps no word of the house: ids, paths' values and problems are kept as hashes, so it can't hold a name beside a place
 *  (the acceptance test's "what the world doesn't keep"). Room and name are read from the base as it is now, when a notice is made. */
type Receipt = { v: 3; things: Record<string, Fingerprints>; places: string[] };
type Now = { things: Record<string, { room: string | null; name: string; fp: Fingerprints; rel: Record<string, unknown> }>; places: Set<string> };
/** The fields whose values are addresses (interaction/things.ts RELATIONS): compared as the same address under any of its names. */
const RELATIONS = ["on", "part_of", "holds"] as const;
/** `heard` says only whether a notice was closed: not by whom, when, or how. The world keeps no row that says who stood where once
 *  its window has passed (interaction/test/engine.acceptance.test.ts, "what the world doesn't keep"), and "at a keeper's look" in a
 *  room one person keeps is that: a keeper's look and anyone's read on the page close it alike. */
/** A way-notice keeps its parts (`src`: the household's own way, kept in the household's own notice), so its key can be
 *  worked out again under the newest names and its heard state carried across a rename. */
type WaySrc = { room: string; place?: string; way?: string; target?: string };
export type Notice = { key: string; seq: number; room: string | null; kind: "added" | "under" | "way" | "refused"; words: string; heard: boolean; src?: WaySrc };
type Page = Notice[];

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex").slice(0, 16);
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const counted = (n: number) => { const w = NUMBERS[n] ?? String(n); return w.charAt(0).toUpperCase() + w.slice(1); };

/** A base record's fingerprint by field path: each top-level field, and one level down in a field that holds fields (keeps, says),
 *  the same depth the things reader lays a household over at. */
function fingerprints(r: Record<string, unknown>): Fingerprints {
  const fp: Fingerprints = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === "id") continue;
    fp[k] = hash(v);
    if (v && typeof v === "object" && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) fp[`${k}.${k2}`] = hash(v2);
    // An ordered list of addresses also keeps each entry, so each can be matched under its older names on its own.
    if (Array.isArray(v) && (RELATIONS as readonly string[]).includes(k)) { fp[`${k}#n`] = hash(v.length); v.forEach((e, i) => { fp[`${k}#${i}`] = hash(e); }); }
  }
  return fp;
}

/** Which paths a household wrote on a thing, deepest only: "keeps.example" stands for itself, not for all of "keeps". */
function oursOf(t: Record<string, unknown>): string[] {
  const all = Array.isArray(t.household) ? (t.household as unknown[]).filter((p): p is string => typeof p === "string") : [];
  return all.filter((p) => !all.some((q) => q !== p && q.startsWith(`${p}.`)));
}

/** A way problem's parts under the newest names, and the key made from them: the same broken way keeps one key across renames. */
const waySrc = (p: WaySrc, r: Renames): WaySrc => {
  // Room and place come from the resolved spot together: a place can move across rooms.
  const spot = p.place !== undefined ? resolveId(`${p.room}/${p.place}`, r) : resolveId(p.room, r), slash = spot.indexOf("/");
  return {
    room: slash < 0 ? spot : spot.slice(0, slash),
    ...(p.place !== undefined ? { place: slash < 0 ? p.place : spot.slice(slash + 1) } : {}),
    ...(p.way !== undefined ? { way: p.way } : {}),
    ...(p.target !== undefined ? { target: resolveId(p.target, r) } : {}),
  };
};
/** The key a way-notice had before it kept its parts (v35 151e0e1f): kept only to recognise those rows at an upgrade. */
const legacyWayKey = (p: { room: string; place?: string; way?: string; target?: string; message: string }) =>
  hash(`${p.room}|${p.way ? `${p.place}:${p.way}:${p.target}` : p.place ?? ""}|way|${p.message}`);
const wayWords = (message: string) => message.replace(/^./, (c) => c.toUpperCase()).replace(/\.?$/, ".");
const wayKey = (s: WaySrc) => hash(`${s.room}|${s.place ?? ""}|${s.way ?? ""}|${s.target ?? ""}|way`);

export class BaseNotices {
  private houseThings: string | null;
  /** Which notices were offered to whom: the process's memory (like news.ts's views), never the world's. */
  private offered = new Set<string>();
  constructor(private core: WorldCore, private walks: string, private house: string | null, private env: Record<string, string | undefined> = process.env) {
    this.houseThings = householdThingsFile(env);
  }

  // Both live in the root's meta table (store.ts: the tables are the root's names and no others), under two keys of their own.
  private getMeta<T>(key: string): T | null {
    const r = this.core.db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null;
    if (!r) return null;
    try { return JSON.parse(r.value) as T; } catch { return null; }
  }
  private setMeta(key: string, v: unknown) {
    this.core.db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(v));
  }
  /** Old preview rows said how they were heard ("at a keeper's look"); read as whether. */
  private notices(): Page {
    const p = this.getMeta<Page>("base_notices");
    return Array.isArray(p) ? p.map((n) => ({ ...n, heard: typeof n.heard === "string" ? true : n.heard === true })) : [];
  }

  private baseThingsFile() { return baseHouseOf(this.walks).things; }

  /** The map a thing's older ids are walked back through: the base's with our household's laid over it (the 11-27 move put our lines
   *  in household/room-renames.json, the base's map ships empty). Asked with our household, found from env at each open so a file that
   *  arrives later is read, and NEVER with household: null: the receipt is the base's alone, but the names it was written under can be
   *  ours, and a null read hands every thing in a room we renamed back to us as new in the base (walk z3). */
  /** The map a thing's older ids are walked back through: the base's with our household's laid over it (the 11-27 move put our lines
   *  in household/room-renames.json; the base's map ships empty). Our map is the one this world chose at open
   *  (core.householdRenames), so the notices walk back through the same map the records moved by and the
   *  keepers keep by. A house with a household is never read with household: null: the receipt is the base's alone, but the ids it
   *  was written under can be ours, and a null read hands every thing in a room we renamed back to us as new in the base (walk z3). */
  private renames(): Renames { return houseRenames({ walks: this.walks, household: this.core.householdRenames }); }

  /** Every id a thing could have had before: back through room renames (lane 6's reader, chains followed) and plan-links' retired
   *  ids, in any order and as often as they compose. */
  private olderIds(renames: Renames): (id: string) => string[] {
    const into = new Map<string, string[]>();
    for (const [from, to] of Object.entries(allThings({ base: this.baseThingsFile(), household: null }).retired)) into.set(to, [...(into.get(to) ?? []), from]);
    return (id) => {
      const seen = new Set([id]), queue = [id];
      // No cap: each id is visited once (seen), and the maps are finite, so a long history is still one walk back.
      while (queue.length) {
        const x = queue.shift()!;
        for (const y of [...oldIdsOf(x, renames), ...(into.get(x) ?? [])]) if (!seen.has(y)) { seen.add(y); queue.push(y); }
      }
      seen.delete(id);
      return [...seen];
    };
  }

  /** Is a relation field's value now the same address it was, under an older name? Strings and lists of strings; prose fields stay literal. */
  private sameAddress(before: Fingerprints, path: string, now: unknown, olds: (id: string) => string[]): boolean {
    const forms = (v: string) => [v, ...olds(v)];
    if (typeof now === "string") return before[path] !== undefined && forms(now).some((f) => hash(f) === before[path]);
    if (!Array.isArray(now) || !now.every((v) => typeof v === "string")) return false;
    if (before[`${path}#n`] !== undefined) // each entry on its own, in order
      return before[`${path}#n`] === hash(now.length) && (now as string[]).every((v, i) => forms(v).some((f) => hash(f) === before[`${path}#${i}`]));
    return false; // a receipt from before per-entry prints: the whole list compares literally
  }


  /** The base as it is now, read with no household in view. */
  private baseNow(): Now {
    const things: Now["things"] = {};
    for (const r of allThings({ base: this.baseThingsFile(), household: null }).things)
      things[r.id] = { room: typeof r.room === "string" ? r.room : null, name: typeof r.name === "string" && r.name ? r.name : r.id, fp: fingerprints(r),
        rel: Object.fromEntries(RELATIONS.filter((f) => r[f] !== undefined).map((f) => [f, r[f]])) };
    // Every place the base has, read with no household in view (the receipt is the base's alone).
    const places = new Set<string>();
    for (const [room, w] of allWalks(this.walks, { household: null }).rooms)
      for (const place of Object.keys((w as any)?.places ?? {})) places.add(hash(`${room}/${place}`));
    return { things, places };
  }

  private householdWalks(): string | null {
    if (!this.house) return null;
    const d = join(this.house, "..", "walk");
    return existsSync(d) ? d : null;
  }

  /** At world open: compare, make notices, forget the ones whose cause is gone, and write the receipt. */
  open(): void {
    // An old preview row said how it was heard; rewrite it as whether, at this first open.
    const raw = this.getMeta<any[]>("base_notices");
    if (Array.isArray(raw) && raw.some((n) => typeof n?.heard === "string")) this.setMeta("base_notices", this.notices());
    const was = (() => { const r = this.getMeta<Receipt>("base_receipt"); return r?.v === 3 ? r : null; })();
    const is = this.baseNow();
    if (was) {
      const page = this.notices(), have = new Set(page.map((n) => n.key));
      let seq = page.reduce((m, n) => Math.max(m, n.seq), 0);
      const add = (key: string, room: string | null, kind: Notice["kind"], words: string) => {
        if (have.has(key)) return;
        have.add(key); page.push({ key, seq: ++seq, room, kind, words, heard: false });
      };
      const ours = new Map(allThings({ base: this.baseThingsFile(), household: this.houseThings, renames: this.core.householdRenames }).things.map((t) => [t.id, oursOf(t)]));
      const renames = this.renames(), olds = this.olderIds(renames);
      // An open notice moves with its room, so one pending at the old address still reaches the room's keeper;
      // a way-notice's key is worked out again from its parts under the newest names, so its heard state crosses the rename too.
      for (const n of page) {
        if (n.room) n.room = resolveId(n.room, renames);
        if (n.kind === "way" && n.src) { n.src = waySrc(n.src, renames); n.key = wayKey(n.src); n.room = n.src.room; } // its room is its spot's
      }
      have.clear(); for (const n of page) have.add(n.key);
      for (const [id, t] of Object.entries(is.things)) {
        const before = was.things[hash(id)] ?? olds(id).map((o) => was.things[hash(o)]).find(Boolean);
        if (!before) { add(hash(`${id}|added|${hash(t.fp)}`), t.room, "added", `New in the base here: ${t.name}.`); continue; }
        for (const path of ours.get(id) ?? []) {
          if (before[path] === t.fp[path]) continue;
          if ((RELATIONS as readonly string[]).includes(path) && this.sameAddress(before, path, t.rel[path], olds)) continue;
          const field = path.split(".").pop()!;
          add(hash(`${id}|under|${path}|${t.fp[path] ?? "gone"}`), t.room, "under",
            `The base changed its own ${t.name} underneath (its ${field}). Yours is still the one here.`);
        }
      }
      // A way of ours that goes nowhere is the base's news only when the base took its place away: the place was in the last base and
      // isn't in this one. A way that never landed anywhere is the household's own slip, for whoever edits it.
      const wasPlaces = new Set(was.places), problems = walkProblems(this.walks, { household: this.householdWalks() });
      const keyOf = (p: WalkProblem) => wayKey(waySrc(p, renames));
      // A row from before way-notices kept their parts (no src) is matched against today's problems by its old key, under every older
      // spelling of the problem's room, place and target, and upgraded in place: its order and heard state kept.
      const legacy = page.filter((n) => n.kind === "way" && !n.src);
      if (legacy.length) {
        for (const p of problems) {
          const target = p.target, spot = p.place !== undefined ? `${p.room}/${p.place}` : p.room;
          const spots = [spot, ...olds(spot)], targets = target !== undefined ? [target, ...olds(target)] : [undefined];
          for (const sp of spots) for (const tg of targets) {
            const slash = sp.indexOf("/"), room = slash < 0 ? sp : sp.slice(0, slash), place = p.place !== undefined ? sp.slice(slash + 1) : undefined;
            // The old raw diagnostic, rebuilt from walks.ts's own two templates with the candidate names: never a find-and-replace
            // over the text, which would change a household's label that happens to hold a room's name.
            const message = p.way !== undefined
              ? `the ${room}'s way "${p.way}", to ${tg}, goes nowhere now`
              : `the ${room}'s overlay for ${room}/${place} points at a place the base no longer has`;
            const old = legacyWayKey({ room, ...(place !== undefined ? { place } : {}), ...(p.way !== undefined ? { way: p.way } : {}), ...(tg !== undefined ? { target: tg } : {}), message });
            const n = legacy.find((x) => x.key === old);
            if (n) { n.src = { room: p.room, ...(p.place !== undefined ? { place: p.place } : {}), ...(p.way !== undefined ? { way: p.way } : {}), ...(target !== undefined ? { target } : {}) }; n.key = keyOf(p); n.room = waySrc(n.src, renames).room; have.add(n.key); }
          }
        }
      }
      for (const p of problems) {
        const target = p.target ?? `${p.room}/${p.place ?? ""}`;
        // The base took the place away: it was in the last base under this name or an older one, and isn't in this one.
        const wasThere = [target, ...olds(target)].some((t) => wasPlaces.has(hash(t))), isThere = is.places.has(hash(resolveId(target, renames)));
        if (wasThere && !isThere && !have.has(keyOf(p))) {
          have.add(keyOf(p));
          page.push({ key: keyOf(p), seq: ++seq, room: waySrc(p, renames).room, kind: "way", words: wayWords(p.message), heard: false,
            src: { room: p.room, ...(p.place !== undefined ? { place: p.place } : {}), ...(p.way !== undefined ? { way: p.way } : {}), ...(p.target !== undefined ? { target: p.target } : {}) } });
        }
      }
      // A way-notice's words are today's: the problem says itself under the newest names.
      const byKey = new Map(problems.map((p) => [keyOf(p), p] as const));
      for (const n of page) if (n.kind === "way" && byKey.has(n.key)) n.words = wayWords(byKey.get(n.key)!.message);
      // A way-notice whose cause is gone is forgotten, heard mark and all: the same break later is heard again.
      const current = new Set(problems.map(keyOf));
      this.setMeta("base_notices", page.filter((n) => n.kind !== "way" || current.has(n.key)));
    }
    this.refused();
    const receipt: Receipt = { v: 3, things: Object.fromEntries(Object.entries(is.things).map(([id, t]) => [hash(id), t.fp])), places: [...is.places] };
    this.setMeta("base_receipt", receipt);
  }

  /** A rename the base asked for that this house's records couldn't take (lane 6's renames-at-open.ts keeps the reason in meta
   *  `room-renames-refused` {hash, why[], rooms[]} while it stands, and deletes it once a later open applies the map): told once to
   *  the keepers of each of those rooms, and forgotten when the record goes. Not a first night's silence: a refusal
   *  needs records that were already there. */
  private refused(): void {
    const r = this.getMeta<{ hash?: unknown; why?: unknown; rooms?: unknown }>("room-renames-refused");
    const why = Array.isArray(r?.why) ? r!.why.filter((w): w is string => typeof w === "string") : [];
    const rooms = Array.isArray(r?.rooms) ? r!.rooms.filter((x): x is string => typeof x === "string") : [];
    const page = this.notices(), keys = new Set<string>();
    if (r && typeof r.hash === "string" && why.length) {
      let seq = page.reduce((m, n) => Math.max(m, n.seq), 0);
      for (const room of rooms) {
        const key = hash(`refused|${r.hash}|${room}`);
        keys.add(key);
        // The words are today's reasons, worked out again at each open: one conflict mended leaves only the other to name. It's said as a
        // change of address, since a place can move while its room keeps its name (mast-road -> gauge-bridge).
        const words = `The base changed some addresses here, but this house's own records couldn't move with them, so they stay where they were: ${why.join("; ")}.`;
        const had = page.find((n) => n.key === key);
        if (had) had.words = words; // key, order and heard kept
        else page.push({ key, seq: ++seq, room, kind: "refused", heard: false, words });
      }
    }
    const kept = page.filter((n) => n.kind !== "refused" || keys.has(n.key));
    if (kept.length !== this.notices().length || keys.size) this.setMeta("base_notices", kept);
  }

  /** Who keeps a room, by the household's word: the house's one reader (interaction/keepers.ts, lane 6), the same the world's kinds
   *  ask, so a room kept for taking is kept for telling. Nobody, without a household. */
  keepersOf(room: string): string[] {
    return keepersOf(room, { walks: this.walks, house: this.house });
  }

  /** What a look offers in `room` to `name`: nothing unless they keep it. One open notice whole; more, the count and one of them.
   *  Offering closes nothing. A notice closes when a client says it gave this body a reply carrying its words (`shown`), which
   *  the agent's door does once its reply is final (catchup, a fresh go's own look, and a frame's filter each
   *  built a look whose notice never reached the reply). His window never says so, so there it waits for the page. */
  offer(name: string, room: string): Array<{ key: string; words: string }> {
    if (!this.keepersOf(room).includes(name)) return [];
    // A body can stand under a room's older name (a refused rename left the store where it was), while notices are filed under the
    // newest: the look's room is read through the map before matching.
    const here = resolveId(room, this.renames());
    const open = this.notices().filter((n) => (n.room === room || n.room === here) && !n.heard);
    if (!open.length) return [];
    const said = open[0]!;
    this.offered.add(`${name}\0${said.key}`);
    while (this.offered.size > 1024) this.offered.delete(this.offered.values().next().value!);
    if (open.length === 1) return [{ key: said.key, words: said.words }];
    return [{ key: said.key, words: `${counted(open.length)} things changed in the base here. One of them: ${said.words} The rest are on the house's page.` }];
  }

  /** A reply carrying the notice reached `name`: it closes for the household. Only a notice this process offered to them. */
  shown(name: string, key: string): boolean {
    if (!this.offered.has(`${name}\0${key}`)) return false;
    this.offered.delete(`${name}\0${key}`);
    const page = this.notices(), n = page.find((x) => x.key === key);
    if (n && !n.heard) { n.heard = true; this.setMeta("base_notices", page); }
    return true;
  }

  /** The page: every notice in the house, open or heard, oldest first. */
  page(): Array<Notice & { open: boolean }> { return this.notices().map((n) => ({ ...n, open: !n.heard })); }

  /** Marked read on the page: closed for the household. */
  read(key: string): boolean {
    const page = this.notices(), n = page.find((x) => x.key === key);
    if (!n) return false;
    if (!n.heard) { n.heard = true; this.setMeta("base_notices", page); }
    return true;
  }
}

const perWorld = new WeakMap<WorldCore, BaseNotices>();
/** Opened once per world, at world open (daemon-world.ts). */
export function openBaseNotices(core: WorldCore, walks: string, env: Record<string, string | undefined>): BaseNotices {
  const n = new BaseNotices(core, walks, env.COMMONS_HOUSE ?? null, env);
  try { n.open(); } catch (e) { console.error(`world: the base's notices couldn't be worked out: ${(e as Error).message}`); }
  perWorld.set(core, n);
  return n;
}
export function baseNoticesOf(core: WorldCore): BaseNotices | null { return perWorld.get(core) ?? null; }
