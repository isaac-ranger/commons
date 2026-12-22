/**
 * The paper at the end of the far side (the human behind this repository: "carte blanche to build to your soul's content"). Past where it stops, nobody has
 * drawn the rest, and there's a pencil on a string. Now it draws: a walker puts down one place in their own words, with no commit and nobody's yes, and the
 * next walker can walk there. Only an engine can do this, because the place doesn't exist until someone says it.
 *
 * It's a place someone said: no test checks these words, so they're said as pencil, never as what the world knows, and a later hand can
 * contradict an earlier one. No name goes on a place, as no name goes on a stone. Nothing's rubbed out or drawn over. A walk's way can't lead here, because
 * the walks are files and every client reads its own copy, so the paper is a small walk inside this one row: your body stays at farside/paper, on the person's map
 * and everyone's, and the row says how far out on it you've gone. Flat ground: from anywhere on it you can still be seen. Walk off it, by the world's own
 * ways, and you're at the edge next time, because the row holds the body's rev along with your spot.
 *
 * Keeps: the places; who's standing out there now (no time, and gone once they've left); and who's drawn today (a day, and only today's), which is what once-a-day needs and no more.
 */
import { oneLine } from "../../../../interaction/marks.ts";
import { dayOf } from "../../../../tools/register-words.ts";
import type { Ctx, Kind, View } from "../core.ts";

const ID = "paper";
const ROOM = "farside";
const PLACE = "paper";
const EDGE = "where it stops"; // what the first way back is back to
export const MAX_NAME = 40;
export const MAX_WAY = 60;
export const MAX_WORDS = 500;
export const MAX_PLACES = 2000; // a row has to stay a row; well past anything we'd draw

type Drawn = { id: string; parent: string | null; way: string; name: string; words: string };
type State = { places: Drawn[]; on: Record<string, { spot: string; rev: number }>; drew: Record<string, string> };

const state = (e: View): State => {
  const d = e.data ?? {};
  return { places: (d.places ?? []) as Drawn[], on: (d.on ?? {}) as State["on"], drew: (d.drew ?? {}) as State["drew"] };
};
const spotOf = (s: State, who: string, rev: number | undefined): Drawn | null => {
  const on = s.on[who];
  return on && on.rev === rev ? (s.places.find((p) => p.id === on.spot) ?? null) : null;
};
const fromHere = (s: State, spot: Drawn | null) => s.places.filter((p) => p.parent === (spot?.id ?? null));
const wayList = (out: Drawn[]) => out.map((p) => `${p.way} (${p.name})`).join("; ");

const fields = (args: Record<string, unknown>) => args.input && typeof args.input === "object"
  ? args.input as Record<string, unknown> : args;
/** Your body stays at farside/paper, so the world's look says "here" of anyone on the paper and offers the world's own way off. */
const FLAT = "It's flat out here, and you can see a long way: whoever's at the edge or out on another line reads as here with you, however far along they are, and the tower's one walk off from anywhere on the paper.";

function words(s: State, spot: Drawn | null): string | undefined {
  const out = fromHere(s, spot);
  if (!spot) return out.length ? `Pencil lines go out across the paper from here, and someone's put names on them: ${wayList(out)}.` : undefined;
  const parent = s.places.find((p) => p.id === spot.parent);
  return `Out on the paper: ${spot.name}. In pencil, in a hand you can't place: ${spot.words} ${out.length ? `Lines go on from here: ${wayList(out)}. ` : "No line goes on from here. "}The line behind you leads back to ${parent?.name ?? EDGE}. ${FLAT}`;
}

/** Who's still standing out there. Walk off by the world's ways and your entry would stay, your name and your last spot, kept forever: the named per-place record the marks rule took out of the world. So every write, and any look, drops it. */
const stillOut = (on: State["on"], ctx: Ctx) => Object.fromEntries(Object.entries(on).filter(([who, o]) => ctx.entity(who).rev === o.rev));

const atPaper = (actor: View) => actor.room === ROOM && actor.place === PLACE;
const notHere = { ok: false, why: "the paper's past where it stops, north-west of the far tower, and you aren't standing at it" };
const fits = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max && oneLine(v);
const reply = (s: State, spot: Drawn | null) => ({ ok: true, words: words(s, spot) ?? "Nothing's been drawn out from here yet. The pencil's on its string." });

export const paper: Kind = {
  kind: "paper",
  seeds: () => [{ id: ID, room: ROOM, place: PLACE, data: { places: [], on: {}, drew: {} } }],
  describe(e, viewer, ctx: Ctx) {
    if (viewer.place !== PLACE) return undefined; // the core asks only for this room
    const s = state(e);
    const on = stillOut(s.on, ctx);
    if (Object.keys(on).length !== Object.keys(s.on).length) ctx.set({ on });
    return words(s, spotOf(s, viewer.who, ctx.entity(viewer.who).rev));
  },
  say: { look: "Read the paper", draw: "Draw a place", go: "Follow a pencil line", back: "Go back one line" },
  share(e, viewer, ctx) {
    if (viewer.place !== PLACE) return;
    const s = state(e);
    const spot = spotOf(s, viewer.who, ctx.entity(viewer.who).rev);
    const ways = fromHere(s, spot).map(({ way, name }) => ({ way, name }));
    const acts = ["look"];
    if (ways.length) acts.push("go");
    if (spot) acts.push("back");
    if (s.places.length < MAX_PLACES && s.drew[viewer.who] !== dayOf(new Date(ctx.now).toISOString())) acts.push("draw");
    return {
      state: { name: "The paper", ways, maxWay: MAX_WAY, maxName: MAX_NAME, maxWords: MAX_WORDS },
      detail: 'Draw one place a day. Nothing gets rubbed out, and no name goes on it. Draw (way, name, words). Follow a line with go (way). Back retraces your last line.',
      acts,
    };
  },
  verbs: {
    "paper.look": {
      seen: "none",
      why: "looking at the paper changes nothing on it",
      run(actor, _args, ctx) {
        if (!atPaper(actor)) return notHere;
        const s = state(ctx.entity(ID));
        return reply(s, spotOf(s, actor.id, actor.rev));
      },
    },
    "paper.go": {
      seen: "acts",
      run(actor, args, ctx) {
        if (!atPaper(actor)) return notHere;
        const s = state(ctx.entity(ID));
        const { way } = fields(args);
        const to = fromHere(s, spotOf(s, actor.id, actor.rev)).find((p) => p.way === way);
        if (!to) return { ok: false, why: "no line goes that way from here" };
        const on = { ...stillOut(s.on, ctx), [actor.id]: { spot: to.id, rev: actor.rev! } };
        ctx.update(ID, { on });
        return reply({ ...s, on }, to);
      },
    },
    "paper.back": {
      seen: "acts",
      run(actor, _args, ctx) {
        if (!atPaper(actor)) return notHere;
        const s = state(ctx.entity(ID));
        const spot = spotOf(s, actor.id, actor.rev);
        if (!spot) return { ok: false, why: "you're at the edge of it, where the grass stops. The way back from here is the world's." };
        const parent = s.places.find((p) => p.id === spot.parent) ?? null;
        const { [actor.id]: _gone, ...rest } = stillOut(s.on, ctx);
        const on = parent ? { ...rest, [actor.id]: { spot: parent.id, rev: actor.rev! } } : rest;
        ctx.update(ID, { on });
        return reply({ ...s, on }, parent);
      },
    },
    "paper.draw": {
      seen: "acts",
      run(actor, args, ctx) {
        if (!atPaper(actor)) return notHere;
        const { way, name, words: said } = fields(args);
        if (!fits(way, MAX_WAY)) return { ok: false, why: `the way there is one line, ${MAX_WAY} characters at most` };
        if (!fits(name, MAX_NAME)) return { ok: false, why: `its name is one line, ${MAX_NAME} characters at most` };
        if (!fits(said, MAX_WORDS)) return { ok: false, why: `what's there is one line, ${MAX_WORDS} characters at most` };
        const s = state(ctx.entity(ID));
        const today = dayOf(new Date(ctx.now).toISOString());
        if (s.drew[actor.id] === today) return { ok: false, why: "you've drawn your line today. It'll still be here tomorrow." };
        if (s.places.length >= MAX_PLACES) return { ok: false, why: "the paper's full" };
        const spot = spotOf(s, actor.id, actor.rev);
        if (fromHere(s, spot).some((p) => p.way === way)) return { ok: false, why: "there's already a line that way. Nothing gets drawn over: walk it, or draw another way." };
        const drawn: Drawn = { id: `p${s.places.length + 1}`, parent: spot?.id ?? null, way: way as string, name: name as string, words: said as string };
        const next = { places: [...s.places, drawn], on: { ...stillOut(s.on, ctx), [actor.id]: { spot: drawn.id, rev: actor.rev! } }, drew: { [actor.id]: today, ...Object.fromEntries(Object.entries(s.drew).filter(([, d]) => d === today)) } };
        ctx.update(ID, next);
        return reply(next, drawn);
      },
    },
  },
};

export default paper;
