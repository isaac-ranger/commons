/**
 * Marks: what the world remembers of us. Two kinds, both held by the place and not by whoever left them.
 *
 * A chosen mark is left where you stand: a stone that says nothing of who, or a line of words, signed if you want. Wear is what
 * walking leaves anyway: each step adds to the way it took. It holds a count, never a name or a time. A walker can decline it, and
 * then the world keeps nothing at all of that step: a count nobody's meant to read is telemetry.
 *
 * A stone is one each to a place, so the store keeps who set it, apart from the marks and only for that rule: `found` never reads
 * it. A place with no ground takes no stone; whoever opens the store says which places those are (noGround).
 *
 * Weather: a real gust takes the top
 * stone off each stack of two or more at a place that says it's exposed (exposed, passed in like noGround). The base never falls,
 * so weather thins a mark and never erases it. The stone lies at the foot, as a count the place keeps (fallen), until anyone
 * standing there tends it back up. Tending isn't setting: it spends nobody's one stone, and stonesBy never changes, so weather
 * frees nobody's place. Per place, the stones standing plus the fallen always equal stonesBy's setters. Marks still keep no
 * time: when a gust last counted is the caller's to keep (the keeper's), never the store's.
 *
 * The rule that makes this a mark and not telemetry: you find one by standing where it was left. `found` takes you as a walker,
 * and the world says where that is. There is no way to name another place, and no list across places. A shell can still read the
 * file, as it can any guidebook; only `found` is being there.
 *
 * StandInMarks is a file, on the stand-in whereabouts; it says so, and its names are claims until the real authority is in.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Spot, Stepped, Walker } from "./whereabouts.ts";

export type Mark = { kind: "stone" } | { kind: "note"; words: string; by?: string };
export type Left = { ok: true } | { ok: false; why: string };
export type Way = { to: Spot; worn: number };
export type Found = { ok: boolean; why?: string; marks: Mark[]; ways: Way[]; fallen?: number };
/** noGround: places with no ground for a stone. exposed: places the weather reaches. authority: what holds this file, said in the
 *  file. mode: who can read it (the keeper's is 0600). */
export type MarksOpts = { noGround?: (at: Spot) => boolean; exposed?: (at: Spot) => boolean; authority?: string; mode?: number };

/** A gust that takes stones: Beaufort 7, near gale, begins at 28 kn ("whole trees in motion; inconvenience felt when walking
 *  against the wind"). Rare on this coast, as it should be. */
export const GUST_KN = 28;
/** The weather's own reading, as the wind kind keeps it (engine/src/world/kinds/wind.ts). */
export type Gust = { gust_kn: number | null; known: boolean; observed_at: string | null };
/** Whether this reading takes stones: read, a gust at GUST_KN or more, and not the observation that last counted (the caller keeps
 *  that). Unread wind takes nothing (never call it calm, or a gale, when it isn't known). */
export const gustTakes = (r: Gust | null | undefined, lastCounted: string | null): boolean =>
  !!r && r.known === true && typeof r.gust_kn === "number" && r.gust_kn >= GUST_KN && !!r.observed_at && r.observed_at !== lastCounted;

/** The refusal of a tend where nothing has come down. */
export const NOTHING_FALLEN = "nothing has come down here to put back";

/** The refusal of a second stone, so a tool can tell it from any other. */
export const HAS_STONE = "you've already set a stone here; it's one each to a place";

const NOTE_MAX = 140;
/**
 * Words on one line and only that: no line break of any kind, no control or escape code, nothing that turns the text around, and no
 * text a person can't see (format characters, and the variation selectors that can spell bytes). A note with a line break printed its
 * second line as one of the world's own, and tag characters carried a whole hidden sentence. The two joiners
 * stay; emoji are made of them. The cost: flags built from tag characters, like England's. It isn't every invisible thing there is.
 */
export const oneLine = (words: string) => !/[\p{Cc}\p{Zl}\p{Zp}\u{E0100}-\u{E01EF}]|(?![\u200C\u200D])\p{Cf}/u.test(words);
const key = (s: Spot) => `${s.room}/${s.place}`;
const spotOf = (k: string): Spot => { const [room, place] = k.split("/"); return { room, place }; };
const edge = (a: Spot, b: Spot) => [key(a), key(b)].sort().join("|");

/** How a way reads to someone standing on it. A count would be a statistic; this is what the ground looks like. */
export function wornWord(worn: number): string {
  return worn >= 20 ? "worn" : worn >= 5 ? "trodden" : worn >= 1 ? "scuffed" : "";
}

/** What marks keep: the marks at each place ("room/place"), the wear on each way ("a|b", its two ends sorted), and who set a stone where. */
export type MarksState = { authority: string; marks: Record<string, Mark[]>; ways: Record<string, number>; stonesBy?: Record<string, string[]>;
  /** Stones the weather took down at each place, lying at the foot: optional, so older files still read. */
  fallen?: Record<string, number> };

/** Where marks are kept (world server, piece 1; the same split as Rules' WorldStore). The laws are StandInMarks'; a store only keeps. */
export interface MarksStore {
  read(): MarksState;
  write(state: MarksState): void;
  /** Hold the store for one read-decide-write; the release is told whether it finished (false: it threw, so a store that can undo should). */
  lock(): (finished?: boolean) => void;
}

/** Marks kept in one JSON file, rewritten whole, with a lock directory between processes: the stand-in's, and the keeper's. */
export class FileMarks implements MarksStore {
  constructor(readonly file: string, private opts: { authority?: string; mode?: number } = {}) {}

  read(): MarksState {
    if (!existsSync(this.file)) return { authority: this.opts.authority ?? "stand-in", marks: {}, ways: {} };
    return JSON.parse(readFileSync(this.file, "utf8"));
  }

  write(s: MarksState): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(s, null, 1)}\n`, this.opts.mode === undefined ? {} : { mode: this.opts.mode });
    renameSync(tmp, this.file);
  }

  lock(): () => void {
    const lock = `${this.file}.lock`;
    mkdirSync(dirname(this.file), { recursive: true });
    for (let i = 0; i < 200; i++) {
      try { mkdirSync(lock); return () => rmSync(lock, { recursive: true, force: true }); }
      catch {
        try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true }); } catch {}
        Bun.sleepSync(20);
      }
    }
    throw new Error(`the marks lock at ${lock} is held and not letting go`);
  }
}

export class StandInMarks {
  private store: MarksStore; // private: a walker finds marks by standing there, never by asking the store
  constructor(store: string | MarksStore, private opts: MarksOpts = {}) {
    this.store = typeof store === "string" ? new FileMarks(store, { authority: opts.authority, mode: opts.mode }) : store;
  }

  /** Hang wear on the world's one mover, so nothing can move a walker without it. A quiet step leaves nothing at all. */
  listenTo(world: { onStep(fn: (s: Stepped) => void): void }): void {
    world.onStep((s) => { if (!s.quiet) this.write((st) => { st.ways[edge(s.from, s.to)] = (st.ways[edge(s.from, s.to)] ?? 0) + 1; }); });
  }

  leave(walker: Pick<Walker, "name" | "here">, mark: { kind: "stone" } | { kind: "note"; words?: string; signed?: boolean }): Left {
    const at = walker.here();
    if (!at) return { ok: false, why: "you aren't anywhere to leave a mark" };
    let made: Mark = { kind: "stone" };
    if (mark.kind === "note") {
      const words = (mark.words ?? "").trim();
      if (!words) return { ok: false, why: "a note needs words" };
      if (words.length > NOTE_MAX || !oneLine(words)) return { ok: false, why: `a note is one line, ${NOTE_MAX} characters at most` };
      made = mark.signed ? { kind: "note", words, by: walker.name } : { kind: "note", words };
    } else if (this.opts.noGround?.(at)) return { ok: false, why: "there's no ground to stack on" };
    const place = key(at);
    const left = this.write((s) => {
      if (made.kind === "stone") {
        const setters = ((s.stonesBy ??= {})[place] ??= []);
        if (setters.includes(walker.name)) return false;
        setters.push(walker.name);
      }
      (s.marks[place] ??= []).push(made);
    });
    return left ? { ok: true } : { ok: false, why: HAS_STONE };
  }

  /** Put a fallen stone back on the stack where you stand. Anyone may: it's the trail's stone, not yours, so it spends nothing. */
  tend(walker: Pick<Walker, "here">): Left {
    const at = walker.here();
    if (!at) return { ok: false, why: "you aren't anywhere to tend a stack" };
    const place = key(at);
    const tended = this.write((s) => {
      const down = s.fallen?.[place] ?? 0;
      if (down < 1) return false;
      if (down === 1) delete s.fallen![place]; else s.fallen![place] = down - 1;
      (s.marks[place] ??= []).push({ kind: "stone" });
    });
    return tended ? { ok: true } : { ok: false, why: NOTHING_FALLEN };
  }

  /** The weather's reading, and the observation that last counted (the caller keeps it, never the store). If gustTakes says this
   *  reading takes stones, each exposed stack of two or more loses its top stone, the last stone among the marks there; notes stay.
   *  The gate is in the same call as the take, so nothing can take a stone without a gust. Says which observation
   *  counted (null: none did, keep the old one) and how many stacks lost one, for the caller's log; never where. */
  weather(reading: Gust | null | undefined, lastCounted: string | null): { counted: string | null; took: number } {
    if (!gustTakes(reading, lastCounted)) return { counted: null, took: 0 };
    let took = 0;
    this.write((s) => {
      for (const [place, marks] of Object.entries(s.marks)) {
        if (!this.opts.exposed?.(spotOf(place))) continue;
        let top = -1, stones = 0;
        marks.forEach((m, i) => { if (m.kind === "stone") { stones++; top = i; } });
        if (stones < 2) continue;
        marks.splice(top, 1);
        (s.fallen ??= {})[place] = (s.fallen[place] ?? 0) + 1;
        took++;
      }
      if (!took) return false;
    });
    return { counted: reading!.observed_at, took };
  }

  /** What's here for whoever is here. Nothing else can be asked. */
  found(walker: Walker): Found {
    const at = walker.here();
    if (!at) return { ok: false, why: "you aren't anywhere, so there's nothing to find", marks: [], ways: [] };
    const s = this.read();
    const me = key(at);
    const ways = Object.entries(s.ways).flatMap(([e, w]) => {
      const [a, b] = e.split("|");
      return a === me ? [{ to: spotOf(b), worn: w }] : b === me ? [{ to: spotOf(a), worn: w }] : [];
    });
    const fallen = s.fallen?.[me] ?? 0;
    return fallen > 0 ? { ok: true, marks: s.marks[me] ?? [], ways, fallen } : { ok: true, marks: s.marks[me] ?? [], ways };
  }

  private read(): MarksState { return this.store.read(); }

  /** Read, change and write under one lock, so two walkers can't both act on the same old state. A change that returns false writes nothing. */
  private write(change: (s: MarksState) => boolean | void): boolean {
    const unlock = this.store.lock();
    let finished = false;
    try {
      const s = this.store.read();
      if (change(s) === false) { finished = true; return false; }
      this.store.write(s);
      finished = true;
      return true;
    } finally { unlock(finished); }
  }
}
