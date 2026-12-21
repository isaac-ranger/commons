/**
 * Reach: how the world gets to a seat between turns, so being met isn't polling.
 *
 * A seat listens; the world tells. What counts is what the listener received, so `tell` only says whether anyone was listening
 * when it was sent. Nobody listening means it's gone, by design: a walker can miss things, and a sleeper isn't woken. A real call
 * is kept elsewhere; this is only what's in the air.
 *
 * StandInReach is files: one line per event, a pid file for who's listening. The real one sits with the real store and carries
 * the same two calls.
 */
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Stepped } from "./whereabouts.ts";

/** came-in: someone came into your room somewhere else in it (the engine's room rule); arrived is at your own place. */
export type Heard = { kind: "arrived" | "came-in" | "left" | "knock" | "called"; who: string };

export interface Reach {
  /** until: when what's told stops being so, if that's sooner than it would be told again. */
  tell(name: string, event: Heard, opts?: { until?: number }): { delivered: boolean };
  listen(name: string, heard: (event: Heard) => void): () => void;
}

/** How long before the same thing is told to the same ear again. */
export const TOLD_AGAIN_MS: Record<Heard["kind"], number> = { knock: 5 * 60_000, called: 5 * 60_000, arrived: 60_000, "came-in": 60_000, left: 60_000 };

/**
 * Every tell wakes a seat and spends its turn, so a looping neighbour would be spending someone else's (50 calls, 50
 * knocks and 20 steps of pacing were each told). A tell is a doorbell, and what's true is what you read standing there: someone who
 * comes back inside the minute isn't announced, but they're there when you look, and a call still stands for answering either way.
 * One ear, one kind, one walker folds; a different one of any of them is told. A tell nobody heard doesn't count, so whoever starts
 * listening still gets the next. A tell with an `until` folds only that long: a call that's run out isn't standing, and the next one
 * is a new real call, which rings. A new ear starts fresh: a seat that went away and came back isn't the seat that heard it, so
 * listening again forgets that name's windows, and a seat reconnecting in a loop only rings itself. It
 * changes the reach it's given, so nothing can hold an unfolded one. It's held in memory, so it's for the keeper, the one process
 * that lasts; the stand-in's door is a new process every time.
 */
export function foldTelling<R extends Reach & { hold?: (name: string, ...rest: any[]) => any }>(reach: R, opts: { now: () => number }): R {
  const told = new Map<string, { at: number; quietUntil: number }>();
  const freshEar = (name: string) => { for (const key of told.keys()) if (key.startsWith(`${name}\0`)) told.delete(key); };
  const listen = reach.listen.bind(reach);
  reach.listen = (name, heard) => { freshEar(name); return listen(name, heard); };
  if (reach.hold) { // the keeper's ear: a connection it holds
    const hold = reach.hold.bind(reach);
    reach.hold = (name, ...rest) => { freshEar(name); return hold(name, ...rest); };
  }
  const tell = reach.tell.bind(reach);
  reach.tell = (name, event, o) => {
    const key = `${name}\0${event.kind}\0${event.who}`;
    const now = opts.now();
    const last = told.get(key);
    if (last && now >= last.at && now < last.quietUntil) return { delivered: true }; // they've had this one
    const r = tell(name, event);
    if (r.delivered) told.set(key, { at: now, quietUntil: Math.min(now + TOLD_AGAIN_MS[event.kind], o?.until ?? Infinity) });
    return r;
  };
  // The folding is memory, and a database rollback doesn't undo it: this hands back the way to put it as it was (engine core.ts tx).
  (reach as { keep?: () => () => void }).keep = () => { const was = new Map(told); return () => { told.clear(); for (const [k, v] of was) told.set(k, v); }; };
  return reach;
}

// EPERM means the process is there and is someone else's, which is every listener but your own (this read as dead
// across accounts, so the first two of us to meet would never have heard each other). Only "no such process" means gone.
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

export class StandInReach implements Reach {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
    try { chmodSync(dir, 0o2770); } catch {} // shared among the seats; only whoever made it can set this, and once is enough
  }
  private ear(name: string) { return join(this.dir, `${name}.listening`); }
  private air(name: string) { return join(this.dir, `${name}.jsonl`); }

  tell(name: string, event: Heard): { delivered: boolean } {
    const ear = this.ear(name);
    if (!existsSync(ear)) return { delivered: false };
    const pid = Number(readFileSync(ear, "utf8"));
    if (!alive(pid)) { rmSync(ear, { force: true }); return { delivered: false }; }
    appendFileSync(this.air(name), `${JSON.stringify(event)}\n`);
    return { delivered: true };
  }

  listen(name: string, heard: (event: Heard) => void): () => void {
    const air = this.air(name), ear = this.ear(name);
    if (!existsSync(air)) writeFileSync(air, "");
    try { chmodSync(air, 0o660); } catch {} // whoever tells you is another account
    let at = statSync(air).size; // from now on: nothing told before you were listening
    let partial = "";
    const drain = () => {
      const size = statSync(air).size;
      if (size <= at) return;
      const fd = openSync(air, "r");
      const buf = Buffer.alloc(size - at);
      readSync(fd, buf, 0, buf.length, at);
      closeSync(fd);
      at = size;
      partial += buf.toString("utf8");
      let i;
      while ((i = partial.indexOf("\n")) >= 0) {
        const line = partial.slice(0, i);
        partial = partial.slice(i + 1);
        if (line) heard(JSON.parse(line));
      }
    };
    const watcher = watch(air, drain);
    writeFileSync(ear, String(process.pid));
    try { chmodSync(ear, 0o660); } catch {}
    return () => { watcher.close(); rmSync(ear, { force: true }); };
  }
}

/** Hang the air after the world's one mover has written the step: whoever you left hears you go, whoever's there hears you come. A refused step moves
 *  nothing and tells no one, and the world only names who's awake. */
export function carryAir(world: { afterStep(fn: (s: Stepped) => void): void }, reach: Reach): void {
  world.afterStep((s) => {
    for (const name of s.left) reach.tell(name, { kind: "left", who: s.actor });
    for (const name of s.joined) reach.tell(name, { kind: "arrived", who: s.actor });
  });
}
