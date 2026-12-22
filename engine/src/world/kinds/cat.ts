/**
 * The house cat, as a kind in the world. Her rules are interaction/cat.ts, unchanged in what she
 * does and says: her dice ride in her own state, so the same morning reads the same. This file only seats them in the world:
 *
 * - She is a mob, one row, id "cinder". She comes into a world only when told: COMMONS_WORLD_CINDER=seed (the root's seam sets it).
 *   Told `off`, a world that already has her keeps her row as it is and goes on without her: she isn't seen, petted or moved until
 *   it is opened without the `off`, and then she's where she was.
 *   A live engine before the move has no cat (the human behind this repository: "leave [the cat] here until we move"); on move day her row comes from
 *   v2's, through fromV2, not from here.
 * - Her clock is the world's. Her next wake is the earliest of her dues: her next step, forgetting who petted
 *   her once its 3-minute use is over, and dropping yesterday's "seen" at the day's turn. So her row never keeps a name past what the
 *   root allows a mob (last_pet within 3 minutes of its at, seen for today only).
 * - She's seen only by looking: describe gives her whole line at her place and where she is elsewhere in her room. A look may only set
 *   her own row (her once-a-day line), and never steps her: the loop does that at her due time, so a look can't move her.
 * - pet reaches her only where she is, checks the petter's acts (a retried pet after a lost reply mustn't be a second pet), and may end
 *   with her leaving, which moves her row (refused into a closed room, as a door stops her).
 *
 * Not yet (named, so nobody reads it as done): her traces in another room (a hair on a cushion she's left) aren't seen, because a kind
 * is asked only for the viewer's own room; the hearth and the morning paper aren't read, as on the installed keeper. She has no
 * onEvent: she doesn't notice you come in. The driver promises any mob that (the root's probe holds it to it); her own rules decide
 * at her own steps, by who's awake where, and giving her a reaction to arrivals would change what she does, so it waits on a reason.
 * Her coming and going isn't told to anyone yet.
 */
import { Cat, fitting, NAME, SPOTS, type CatState, type CatWorld } from "../../../../interaction/cat.ts";
import type { Ctx, Kind, View } from "../core.ts";

export const ID = "cinder";
/** How long she remembers who petted her: the "crowded" rule's window, and no longer (root v2's mob check). */
export const PET_FORGET_MS = 3 * 60_000;
const off = () => process.env.COMMONS_WORLD_CINDER === "off";
const day = (t: number) => new Date(t).toLocaleDateString("en-CA");
const nextDayTurn = (t: number) => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };

/** What she may know of the house, from the world's reads: rooms that have her spots, who's awake in one, and at one place. */
function worldOf(ctx: Ctx): CatWorld {
  return {
    rooms: () => ctx.rooms().filter((r) => SPOTS[r]),
    here: (room) => ctx.here(room),
    working: () => [],
    at: (room, place) => ctx.at(room, place),
    closed: (room) => ctx.closed(room),
    crossing: () => null,
  };
}

/** Her state, forgetting what she may no longer keep: a pet past its use, and any day but today. */
function bounded(s: CatState, now: number): CatState {
  const out = { ...s, seen: { ...s.seen } };
  if (out.last_pet && now - out.last_pet.at >= PET_FORGET_MS) out.last_pet = null;
  const today = day(now);
  for (const [who, d] of Object.entries(out.seen)) if (d !== today) delete out.seen[who];
  return out;
}

/** Her rules, around her own row. `hold` keeps her from stepping (a look must never move her). */
function open(e: View, ctx: Ctx, hold = false): { cat: Cat; done(): CatState } {
  const kept = fitting(e.data);
  const due = kept?.next_at;
  let saved: CatState | null = null;
  const start = kept && hold ? { ...kept, next_at: Math.max(kept.next_at, ctx.now + 1) } : kept;
  const store = { load: () => (start ? structuredClone(start) : null), save: (s: CatState) => { saved = structuredClone(s); } };
  const cat = new Cat(store, worldOf(ctx), undefined, e.room ?? "commons", ctx.now);
  return {
    cat,
    done: () => {
      const s = saved ?? cat.peek();
      if (hold && due !== undefined) s.next_at = due;
      return bounded(s, ctx.now);
    },
  };
}

/** Where her state says she is, as a spot on the walks. */
const placeOf = (s: CatState) => ({ room: s.room, place: ((SPOTS[s.room] ?? SPOTS.commons!)[s.spot] ?? SPOTS.commons![0]!).place });

/** Write her state back to her own row, and move her row if she moved. */
function keep(e: View, s: CatState, ctx: Ctx, set: (d: CatState) => void): void {
  const at = placeOf(s);
  if (at.room !== e.room || at.place !== e.place) {
    const moved = ctx.move(e.id, at);
    if (!moved.ok) return; // a shut door: she stays where her row is, and her state isn't written past it
  }
  set(s);
}

const cat: Kind = {
  kind: "mob",
  seeds: () => (process.env.COMMONS_WORLD_CINDER === "seed" ? [{ id: ID, room: "commons", place: "entry", data: {} }] : []),
  startupWake: (e, now) => (off() ? null : cat.nextWake!(e, now)),   // back from an `off`, which left her row with no wake
  nextWake(e, now) {
    if (off()) return null;
    const s = fitting(e.data);
    if (!s) return now; // a row with no state yet: her first wake makes one
    const dues = [s.next_at];
    if (s.last_pet) dues.push(s.last_pet.at + PET_FORGET_MS);
    if (Object.keys(s.seen).length) dues.push(nextDayTurn(now));
    return Math.max(Math.min(...dues), now + 1);
  },
  onWake(e, ctx) {
    if (off()) return;
    const { cat, done } = open(e, ctx);
    cat.advance(ctx.now);
    keep(e, done(), ctx, (s) => ctx.set(s as unknown as Record<string, unknown>));
  },
  describe(e, viewer, ctx) {
    if (off()) return undefined;
    const { cat, done } = open(e, ctx, true);
    const line = cat.lineFor({ room: viewer.room, place: viewer.place }, viewer.who, ctx.now);
    ctx.set(done() as unknown as Record<string, unknown>);
    // Only her own room is asked, and a trace in it with her elsewhere is still her: she's here, or across the room.
    return line ?? undefined;
  },
  verbs: {
    pet: {
      seen: "acts",
      run(actor, _args, ctx) {
        const e = ctx.entity(ID);
        if (off() || !e.room || !e.place || !actor.room || !actor.place) return { ok: true, here: false, text: `${NAME} isn't here.` };
        const { cat, done } = open(e, ctx);
        const r = cat.pet(actor.id, { room: actor.room, place: actor.place }, ctx.now);
        keep(e, done(), ctx, (s) => ctx.update(ID, s as unknown as Record<string, unknown>));
        return { ok: true, here: r.here, text: r.text };
      },
    },
  },
};

export default cat;
