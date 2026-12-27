/**
 * The television in the den: something for a room to have on. It tells everybody in the room what's happening, about once a minute, and whoever wants to look up
 * can have a picture of it.
 *
 * It's one set, and it isn't this file's. The household's own (COMMONS_WORLD_TELEVISION names the way to it; One Ear Up is one that answers) records
 * whatever's on, and any of us can sit down to it from anywhere. This is that set standing in a room:
 *
 *   it goes on by itself   about once a minute, if there's been something worth looking round for, there's a new line of it. It isn't told from here: it's
 *                          something said in the room, so it belongs in the room's talk, in order with what we say (GET /v3/world/television is where the
 *                          den's voice reads it, and the talk's room.air says how it reaches whoever's sitting there)
 *   look                   one picture, of the moment that last line came from, so everybody who looks up sees the same one
 *   on, turn, off          the knob. If somebody's in the middle of something, the set says so, and it's them you'd have to ask
 *
 * It throws its light on the room too: the average colour of the picture, four times a second, for whoever's page is drawing it, and through the window in the
 * hall. It only asks after the set while somebody's awake in the den, and with nobody there it keeps nothing going. With no set named, or none to be had, it's snow.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Ctx, Kind, Verb, View } from "../core.ts";

export const ID = "den-television", ROOM = "den", NAME = "The television";
/** The knob has twelve places on it. A household says what's at each, with a name if it likes (COMMONS_WORLD_TELEVISION_DIAL, "12.1 PBS, 9.1 CBS, ..."). */
export type Stop = { station: string; name: string };
export const dialOf = (said: string): Stop[] => said.split(",").map((s) => /^\s*(\d{1,3}(?:\.\d{1,3})?)(?:\s+(.{1,24}?))?\s*$/.exec(s)).filter((m) => m !== null).map((m) => ({ station: m[1]!, name: m[2] ?? "" })).slice(0, 12);
const DIAL = dialOf("2,3,4,5,6,7,8,9,10,11,12,13");

const DEADLINE_MS = 75_000;                  // coming on takes it the better part of a minute sometimes
export const FRESH_MS = 40_000;              // after this the light's gone out of what it last saw
const OFF_MS = 20_000, EMPTY_MS = 5_000;     // how often it looks to see whether somebody's switched the set on, or come in
export const BEAT_MS = 45_000;               // between two lines that carry. The room's, not anybody's: a second person sitting down doesn't make it talk twice as much
const STILL_MAX = 160_000;
const BREAK_MS = 5 * 60_000;                 // no break's longer; after this it's another one, seen or not
const NOBODY = Symbol("nobody's there");

/** What the set said when it was asked: off, or its last dozen seconds and the newest thing worth hearing. `why`: it wouldn't do what was wanted of it. */
export type Answer = { off?: boolean; light?: any; heard?: any; still?: string | null; why?: string | null };
/** What somebody wants of it, and whose hand is on the knob: the one the world knows is acting, never a name anybody typed. */
export type Want = ({ op: "on"; station: string } | { op: "off" }) & { who: string } | null;
export type Telly = (want: Want, since: number) => Promise<Answer>;   // since: the number of the last line of it the den told, so what comes back is what's happened after

export type Sip = { station: string; name: string; title: string; at: number; every: number; light: string[] };
/** A minute of a show in a sentence or two: what was seen (by the station's narrator, or our own guess at a picture) and what was said, in the order it went. */
export type Part = { kind: "seen" | "look" | "said" | "advert"; words: string };
export type Beat = { n: number; parts: Part[]; shows: number[]; clock: string; image: string | null; wall: string; at: number };

const HEX = /^[0-9a-f]{6}$/i;
/** What's said on the air is somebody else's words. It's letters and a bit of punctuation on one short line, or it isn't kept. (Captioners type ‘ for an apostrophe.) */
export const line = (v: unknown, most = 200): string => typeof v !== "string" ? ""
  : v.replace(/‘/g, "’").replace(/[^\p{L}\p{N} .,;:!?'’"“”♪()[\]\-–—…$¢%&#+/¡¿]/gu, " ").replace(/["“”]/g, "’").replace(/\s+/g, " ").trim().slice(0, most);

/** What's said, a turn to a line. The captions often mark where somebody else starts talking; the set breaks the line there, and it stays broken, so nobody's words
 *  run into anybody else's. The last turn's the one the set picked and the rest led up to it, so it's the oldest that are left off, whole, when they don't fit. A last
 *  turn too long by itself begins part way in, at a word, and says so. */
export const turns = (v: unknown, most = 240): string => {
  const all = typeof v === "string" ? v.split("\n").map((t) => line(t, Infinity)).filter(Boolean) : [], last = all.pop();
  if (!last) return "";
  if (last.length > most) return `…${last.slice(2 - most).replace(/^\S*\s/, " ")}`;
  const kept = [last]; let room = most - last.length;
  for (let t = all.pop(); t && t.length <= room; t = all.pop()) { kept.unshift(t); room -= t.length; }
  return kept.join("\n");
};

/** The light of its last dozen seconds. A strange answer is none. */
export function sipOf(raw: any): Sip | null {
  const at = Date.parse(raw?.began_at), every = Number(raw?.every_ms);
  if (!Number.isFinite(at) || !(every >= 100 && every <= 2000) || !Array.isArray(raw?.light)) return null;
  const light = raw.light.filter((c: unknown): c is string => typeof c === "string" && HEX.test(c)).slice(-120);
  return light.length ? { station: line(raw.station, 12), name: line(raw.name, 24), title: line(raw.title, 90), at, every, light } : null;
}

const lin = (v: number) => (v / 255) ** 2.2;
/** A wall's word for a colour: what a room goes when this is the only light in it. A picture's average is always a bit grey, so a little is enough. */
export function colourWord(hex: string): string {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const top = Math.max(r, g, b), low = Math.min(r, g, b), glow = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  if (glow < 0.012) return "nearly dark";
  if ((top - low) / top < 0.13) return glow > 0.42 ? "white" : glow > 0.12 ? "grey" : "dim grey";
  const h = (top === r ? ((g - b) / (top - low) + 6) % 6 : top === g ? (b - r) / (top - low) + 2 : (r - g) / (top - low) + 4) * 60;
  const word = h < 9 || h >= 345 ? "red" : h < 28 ? "rust" : h < 45 ? "straw" : h < 68 ? "yellow" : h < 160 ? "green" : h < 195 ? "sea green" : h < 250 ? "blue" : h < 290 ? "violet" : "pink";
  return glow < 0.05 && word !== "rust" ? `dark ${word}` : glow > 0.36 ? `pale ${word}` : word;
}
/** The colours a dozen seconds went through, as somebody watching the wall would say them. */
export function wallWords(light: readonly string[]): string {
  const runs: { word: string; n: number }[] = [];
  for (const c of light) { const word = colourWord(c), last = runs.at(-1); if (last?.word === word) last.n++; else runs.push({ word, n: 1 }); }
  const seen: string[] = [];
  for (const r of runs) if (r.n >= 3 && seen.at(-1) !== r.word) seen.push(r.word);
  if (!seen.length) return "a new colour every time you look";
  const few = seen.slice(-3);
  return few.length === 1 ? few[0]! : `${few[0]}, then ${few.slice(1).join(", then ")}`;
}

type Set_ = { sip: Sip | null; beat: Beat | null; past: number; off: boolean; want: Want; since: number; due: number; anybody: boolean; sold: number };
const setOf = (e: View): Set_ => ({ sip: e.data.sip ?? null, beat: e.data.beat ?? null, past: +(e.data.past ?? -1), off: e.data.off !== false, want: e.data.want ?? null, since: +(e.data.since ?? 0), due: +(e.data.due ?? 0), anybody: e.data.anybody === true, sold: +(e.data.sold ?? 0) });
const toldTo = (s: Set_) => Math.max(s.past, s.beat?.n ?? -1);   // how far along the den has got: told, or let go by
/** What's on it just now, or null: it's off, or there's snow. */
const showing = (s: Set_, now: number): Sip | null => (!s.off && s.sip && now - s.sip.at < FRESH_MS ? s.sip : null);
/** What it heard, in parts. A set that only gives one line gives one part. */
export function partsOf(h: any): Part[] {
  const raw = Array.isArray(h?.parts) ? h.parts.slice(0, 8) : [{ kind: h?.kind, words: h?.line }];
  return raw.map((p: any): Part => ({ kind: ["said", "look", "advert"].includes(p?.kind) ? p.kind : "seen", words: p?.kind === "said" ? turns(p.words) : line(p?.words, 240) })).filter((p: Part) => /[\p{L}\p{N}]/u.test(p.words));   // "No." is somebody's last word as much as a long one is
}
/** As somebody'd say it across the room. On a station with nobody to tell what's seen, a small model has looked at the pictures and said what it takes them for, so that's how it's put. */
const said = (b: Beat) => {
  let guessed = false;
  return b.parts.map((p) => {
    if (p.kind === "said") return p.words.split("\n").map((t) => `“${t}”`).join(" ");   // each in their own quote marks
    if (p.kind === "seen") return p.words;
    if (p.kind === "advert") return `The adverts are on. ${p.words}`;   // one out of each break
    const put = `${guessed ? "Then" : "Looks like"} ${p.words.replace(/^(An?|The|He|She|They|It|His|Her|Their|Two|Three|Some|Several|People|Someone)\b/, (w) => w.toLowerCase())}`;
    guessed = true; return put;
  }).join(" ");
};
/** The end of it, for somebody at the page: a minute's worth is too much to read along the bottom of a room. And the last thing seen, to go under its picture. */
const lately = (b: Beat) => said({ ...b, parts: b.parts.slice(-1) });
const under = (b: Beat) => said({ ...b, parts: [b.parts.findLast((p) => p.kind !== "said") ?? b.parts.at(-1)!] });
/** What's on it, and the last line worth looking round for, for the den's own voice: the same line, and the same moment, that a look gives. */
export function televisionAt(e: View | null, now: number): { on: boolean; station?: string; title?: string; line?: { n: number; words: string; shows: number[]; clock: string; at: number; image: string | null } | null } {
  const s = e ? setOf(e) : null, sip = s && showing(s, now);
  return sip ? { on: true, station: [sip.station, sip.name].filter(Boolean).join(" "), title: sip.title, line: s!.beat ? { n: s!.beat.n, words: said(s!.beat), shows: s!.beat.shows, clock: s!.beat.clock, at: s!.beat.at, image: s!.beat.image } : null } : { on: false };
}

/** The window's on the hall, so it's from the hall that anybody can tell there's somebody in there. */
const FROM_THE_HALL: Record<string, string> = {
  "halls/s-north-den": "In the den's window", "halls/s-north-library": "Along the hall to the east, in the den's window", "halls/s-north-workshop": "Back along the hall, in the den's window",
};
const CABINET = "A walnut television on four splayed legs, out in the middle of the room with everything turned to face it. It has a big knob for the stations and a small one for the sound. On top are a pair of rabbit ears, the left one leaning a bit north of north-west with a scrap of kitchen foil round the tip. Nobody's to straighten it.";

export function televisionKind(o: { set(): Telly | null; dial(): Stop[] }): Kind {
  const dial = () => { const d = o.dial(); return d.length ? d : DIAL; };
  const called = (s: Stop) => (s.name ? `${s.name}, ${s.station}` : s.station);
  const onNow = (sip: Sip) => called({ station: sip.station, name: dial().find((d) => d.station === sip.station)?.name || sip.name }) + (sip.title ? `: ${sip.title}` : "");
  const here = (v: { room?: string | null }) => v.room === ROOM;
  const act = (run: (s: Set_, raw: Record<string, unknown>, ctx: Ctx, actor: View) => ReturnType<Verb["run"]>): Verb => ({
    seen: "acts", requireSeen: true,
    run(actor, raw, ctx) { return raw.id !== ID || actor.carried_by || !here(actor) ? { ok: false, why: "you'd have to be in the den for that" } : run(setOf(ctx.entity(ID)), raw, ctx, actor); },
  });
  const wanting = (want: NonNullable<Want>, ctx: Ctx) => ctx.update(ID, { want, due: ctx.now + 50, anybody: true, since: ctx.now, ...(want.op === "on" ? { sip: null, beat: null, still: null, past: -1, sold: 0, off: false } : {}) });
  const stopAt = (raw: Record<string, unknown>, from: string | undefined) => {
    const input = raw.input && typeof raw.input === "object" ? raw.input as Record<string, unknown> : raw, like = String(input.station ?? "").trim().toLowerCase(), d = dial();
    return like ? d.find((x) => x.station === like || x.name.toLowerCase() === like) : from === undefined ? d[0] : d[(d.findIndex((x) => x.station === from) + 1) % d.length];
  };
  const places = () => `there are ${dial().length} places on the knob. Say station="${dial()[0]!.name || dial()[0]!.station}", or one of these: ${dial().map(called).join(" · ")}`;
  return {
    kind: "television",
    beyondItsRoom: true,   // the light gets out, through the window in the hall
    deadlineMs: DEADLINE_MS + 5_000,
    say: { on: "Switch on the television", off: "Switch off the television", turn: "Turn the knob", look: "Look up at the television" },
    seeds: () => [{ id: ID, room: ROOM, place: null, data: {} }],
    // With nobody in the room there's nothing to ask for, only whether anybody's come in; while it's asking, the next is a fallback that onRead brings forward.
    nextWake(e, now) { const s = setOf(e); return s.due > now ? s.due : now + (s.due ? DEADLINE_MS + 10_000 : 1000); },
    read(e) {
      const s = setOf(e), set = o.set(); if (!set || !s.anybody) return NOBODY;
      const began = Date.now();
      return set(s.want, toldTo(s)).catch(() => ({ off: true }) as Answer).then((a) => ({ a, for: s.want, took: Date.now() - began }));
    },
    onRead(e, value, ctx) {
      const s = setOf(e), anybody = ctx.here(ROOM).length > 0;
      if (!anybody) { ctx.set({ anybody, sip: null, beat: null, still: null, past: -1, sold: 0, off: true, want: null, due: ctx.now + EMPTY_MS }); return; }   // and what it saw while they were leaving isn't shown to an empty room
      if (value === NOBODY) { ctx.set({ anybody, due: ctx.now + (s.anybody ? EMPTY_MS : 50) }); return; }
      const { a, for: asked, took } = value as { a: Answer; for: Set_["want"]; took: number };
      if (s.want && JSON.stringify(s.want) !== JSON.stringify(asked)) { ctx.set({ anybody, due: ctx.now + 50 }); return; }   // somebody's had their hand on the knob since it asked
      if (asked && a.why) ctx.tell(asked.who, { kind: "television", id: ID, words: `The set hasn't changed. ${line(a.why, 240)}` });
      const sip = a.off ? null : sipOf(a.light), next = { anybody, want: null, off: a.off === true, sip };
      if (!sip) { ctx.set({ ...next, beat: null, still: null, past: -1, sold: 0, due: ctx.now + OFF_MS }); return; }
      const h = a.heard, parts = partsOf(h);
      // Something else has come on, by the knob or by the clock: what it was showing goes with it, the line and the picture both. By the clock, a set that
      // says which programme its words are from still has the last of the old one to tell, and that's told first: nobody should sit through a film and miss how it ends.
      if (s.sip && (s.sip.station !== sip.station || s.sip.title !== sip.title)) {
        const same = s.sip.station === sip.station, whose = line(h?.title, 90), told = toldTo(s);
        if (same && whose && whose === s.sip.title && parts.length && h.n > told) next.sip = { ...sip, title: s.sip.title };
        // The newest line of a set that doesn't say may still be from the last one's closing minute, so this one starts with whatever's said after it.
        else { ctx.set({ ...next, beat: null, still: null, sold: 0, past: !same ? -1 : whose ? told : Number.isInteger(h?.n) ? h.n : -1, due: ctx.now + Math.max(500, sip.light.length * sip.every - took) }); return; }
      }
      const was = s.beat, ad = parts.some((p) => p.kind === "advert"), show = parts.some((p) => p.kind === "seen" || p.kind === "look");
      // One advert out of a break. Only the den knows what it's told, so it's the den that remembers: till something of the programme's been seen, that break's had its one.
      const again = ad && !show && s.sold > 0 && ctx.now - s.sold < BREAK_MS;
      const fresh = parts.length > 0 && !again && Number.isInteger(h?.n) && h.n > s.past && h.n !== was?.n && JSON.stringify(parts) !== JSON.stringify(was?.parts) && (!was || ctx.now - was.at >= BEAT_MS);
      if (fresh) {
        const shows = (Array.isArray(h.shows) ? h.shows : [h.n]).filter(Number.isInteger).slice(0, 4);   // the numbers of the ones with a picture worth reaching for
        const beat: Beat = { n: h.n, parts, shows, clock: line(h.at, 12), image: typeof h.image === "string" && /^\/[\w./-]+\.jpg$/.test(h.image) ? h.image : null, wall: wallWords(sip.light), at: ctx.now };
        ctx.set({ beat, sold: ad ? ctx.now : show ? 0 : s.sold, still: typeof a.still === "string" && a.still.length < STILL_MAX ? a.still : null });
      }
      // Nothing in it to tell, a second advert, or word for word what's just been told: go on past it. The set gives a programme's ending by itself and goes on giving it until it's
      // asked from further on, so one we only ignored would be all it ever said again, right through whatever came next.
      else if (Number.isInteger(h?.n) && h.n > toldTo(s) && (!parts.length || again || JSON.stringify(parts) === JSON.stringify(was?.parts))) ctx.set({ past: h.n });
      ctx.set({ ...next, due: ctx.now + Math.max(500, sip.light.length * sip.every - took) });   // when that dozen seconds has been seen
    },
    describe(e, viewer, ctx) {
      const s = setOf(e), sip = showing(s, ctx.now), hall = FROM_THE_HALL[`${viewer.room}/${viewer.place}`];
      if (hall) return sip ? `${hall}, the light keeps changing: ${s.beat?.wall ?? wallWords(sip.light)}. Somebody's got the television on.` : undefined;
      if (!here(viewer)) return undefined;
      if (sip) return `The set's on: ${onNow(sip)}.${s.beat ? ` The room's going ${s.beat.wall}. ${said(s.beat)}` : ""}`;
      if (s.want?.op === "on" || (!s.off && ctx.now - s.since < 60_000)) return "The set's warming up. There's a hum, and a dot in the middle of the glass.";
      return o.set() ? "The set's off, and the whole room's in the glass, very small." : "There's no aerial on the set. It's snow, all the way up the knob.";
    },
    share(e, viewer, ctx) {
      const s = setOf(e), sip = showing(s, ctx.now), inside = here(viewer);
      if (!inside && !viewer.page) return undefined;
      const state = { name: NAME, on: !!sip || s.want?.op === "on", warming: !sip && s.want?.op === "on", station: sip?.station ?? null, showing: sip ? onNow(sip) : null,
        // a page draws the light, and puts the line along the bottom of the room; to anybody else it's forty-eight numbers and a thing they've been told
        ...(viewer.page && sip ? { light: { at: sip.at, every: sip.every, colours: sip.light }, line: inside && s.beat ? { words: lately(s.beat), at: s.beat.at } : null } : {}),
        ...(viewer.page && viewer.closer && inside && sip && s.beat ? { still: e.data.still ?? null, still_of: `${onNow(sip)}, ${s.beat.clock}`, still_line: under(s.beat) } : {}),
        ...(inside ? { dial: dial() } : {}) };
      if (!inside) return { state, acts: [] };
      return { state, acts: [...(sip && s.beat ? ["look"] : []), ...(sip ? ["turn", "off"] : ["on"])],
        ...(viewer.closer ? { detail: [CABINET, sip ? `It's on ${onNow(sip)}, and just now the room's ${wallWords(sip.light)}.` : ""].filter(Boolean).join(" ") } : {}) };
    },
    verbs: {
      "television.look": act((s, _raw, ctx, actor) => {
        const sip = showing(s, ctx.now), b = s.beat; if (!sip || !b) return { ok: false, why: "there's nothing on it to see yet" };
        // Where the file is has the owner's login name in it. It's for whoever lives here and can open it; a visitor only hears there's a picture.
        const where = !b.image || ctx.humans().includes(actor.id) ? "" : /^visitor-\d+$/i.test(actor.id) ? " There's a picture of it." : ` The picture's at ${b.image}`;
        return { ok: true, id: ID, words: `You look up. ${onNow(sip)}, at ${b.clock}. ${said(b)}${where}` };
      }),
      "television.on": act((s, raw, ctx, actor) => {
        if (showing(s, ctx.now)) return { ok: false, why: "it's on already" };
        const stop = stopAt(raw, undefined); if (!stop) return { ok: false, why: places() };
        const done = wanting({ op: "on", station: stop.station, who: actor.id }, ctx);
        return done.ok ? { ok: true, id: ID, station: stop.station, words: "You pull the small knob. It clicks, and hums, and there's a dot in the middle of the glass." } : { ok: false, why: done.why ?? "it wouldn't come on" };
      }),
      "television.turn": act((s, raw, ctx, actor) => {
        const sip = showing(s, ctx.now); if (!sip) return { ok: false, why: "it isn't on" };
        const stop = stopAt(raw, sip.station); if (!stop) return { ok: false, why: places() };
        if (stop.station === sip.station) return { ok: false, why: `it's on ${called(stop)} already` };
        const done = ctx.update(ID, { want: { op: "on", station: stop.station, who: actor.id }, due: ctx.now + 50 });
        return done.ok ? { ok: true, id: ID, station: stop.station, words: `You turn the knob. It goes round with a clunk toward ${called(stop)}.` } : { ok: false, why: done.why ?? "it wouldn't turn" };
      }),
      "television.off": act((s, _raw, ctx, actor) => {
        if (!showing(s, ctx.now)) return { ok: false, why: "it's off already" };
        const done = wanting({ op: "off", who: actor.id }, ctx);
        return done.ok ? { ok: true, id: ID, words: "You push the small knob in. The picture runs away to a dot, and the dot takes its time." } : { ok: false, why: done.why ?? "it wouldn't go off" };
      }),
    },
  };
}

/** Run the household's set once with these words, in its own process group, and stop the whole group at the deadline (as the far eye does). */
function run(path: string, args: string[], ms: number, hand?: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(path, args, { stdio: ["ignore", "pipe", "ignore"], detached: true, env: { ...process.env, TV_ROOM: process.env.TV_ROOM || ROOM, ...(hand ? { TV_KNOB: hand } : {}) } });
    let out = ""; p.stdout!.on("data", (d) => { out += d; });
    const stop = setTimeout(() => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* it's gone */ } }, ms);
    p.on("error", (e) => { clearTimeout(stop); reject(e); });
    p.on("close", (code) => { clearTimeout(stop); resolve({ ok: code === 0, out: out.trim() }); });
  });
}
const json = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
/** The household's set, asked as the den: `on 12.1`, `off`, `light` (a dozen seconds of colour) and `overheard N` (what's been seen and said since line N, in a sentence or two, and its picture). */
const household = (path: string): Telly => async (want, since) => {
  let why: string | null = null;
  if (want) { const did = await run(path, want.op === "on" ? ["on", want.station] : ["off"], 60_000, want.who); if (!did.ok) why = did.out; }
  const light = json((await run(path, ["light"], 10_000)).out); if (!light || light.off) return { off: true, why };
  const heard = json((await run(path, ["overheard", String(Math.max(0, since))], 10_000)).out);
  let still: string | null = null;
  if (typeof heard?.image === "string" && heard.image.endsWith(".jpg")) try { still = `data:image/jpeg;base64,${readFileSync(heard.image).toString("base64")}`; } catch { /* no picture of that moment */ }
  return { light, heard, still, why };
};
const path = () => process.env.COMMONS_WORLD_TELEVISION || null;
export default televisionKind({ set: () => { const p = path(); return p ? household(p) : null; }, dial: () => dialOf(process.env.COMMONS_WORLD_TELEVISION_DIAL ?? "") });
