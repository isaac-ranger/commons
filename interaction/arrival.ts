/**
 * Arrival: what reaches you where you stand (on foot).
 *
 * A query gives you what you asked for; a walk gives you what's there. So arrival takes no place from the caller. It takes a
 * walker, whose identity was fixed when the walker was made, and answers only for where the world says that walker is. The
 * caller hands back only the token the world last gave it (`since`), so arrival can tell a still look from a step; where you
 * came from is the world's to say (`where().from`), never the caller's (a named `from` read any place
 * in the room).
 *
 * What reaches you, in the order it does:
 * - the place's name and words, and its live lines: the room's feeds, what's happening in it, the light (as the door prints);
 * - on a step, what changed since the last place: what came into view and what went out of it (the sense of motion);
 * - far things as shapes only, never their detail: up close is something you walk to;
 * - who's here, by name, and whether they're asleep; someone awake one way on from here, as a voice toward that way and
 *   never a name. Which ways carry sound is the world's (`nearby`): through an open doorway yes, a closed door nothing, and
 *   a sleeper makes no sound. Nothing two steps off, and nothing said or done in a room you aren't in;
 * - who's calling you, by name, never from where (a real call: answer it and you're there at once);
 * - marks left at this spot (marks.ts), only for the spot you're on;
 * - what's here to look at, buttons, what you could do, and the ways on, with where each leads and how worn it is.
 *
 * `stops` is the one rule for "something worth answering is here": an encounter, or a call. Carrying (carry.ts) stops on its
 * word. A mark doesn't stop you: "a mark you haven't seen" would need the world to remember what each of us passed, and that's
 * movement history nobody agreed to. It's in the lines as you go by; noticing it is yours.
 * A thing coming into view is the walk's motion, said but not stopped for (on 364 of 401 ways something new comes into view).
 *
 * A world that can't answer gives no arrival, marked `unknown`, never an empty place.
 * A look holds still or it's void: from one read of the world when it offers `look()`, else the world's token is read again
 * at the end, and if it changed, nothing arrives.
 * A zero says whether it could have moved: with no `nearby`, hearing is "unread", not a silent nobody; with no `from` from
 * the world, what changed on a step is "unread", not nothing. Built on the stand-in, an arrival says so (verified: false).
 */
import { baseHouseOf } from "./base-house.ts";
import { houseFile } from "./keepers.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { activityLines, liveLineWords, readLiveSnapshot } from "./live-snapshot.ts";
import { lightWords } from "./sun.ts";
import { inSeason, seasonOf, seasonWords, type Hand, type Step } from "./season.ts";
import { companionLabelWithForm } from "./mind-forms.ts";
import { placeActs } from "./place-acts.ts";
import { farEyeWords, roomDistances, type RoomDistances } from "./room-distances.ts";
import { allThings } from "./things.ts";
import { readWalk, readWalkFixtures } from "./walks.ts";
import type { Companion, Look, Pending, Spot, Where } from "./whereabouts.ts";

type MaybeAsync<T> = T | Promise<T>;
const OUT = "@out";
const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;

/** The world's answer to "where am I", with where the last accepted step came from, when the world says. */
export type Placed = Where & { from?: Spot | null };

/** The part of a walker arrival reads (whereabouts.ts's Walker fits). Sync (the stand-in) or async (a service). */
export interface Walker {
  readonly verified: boolean;
  /** The walker's principal name, when known (used by courtesy rules such as out_of_humans_way). */
  readonly name?: string;
  where(): MaybeAsync<Placed | null>;
  /** Others at your own place, by name, and whether each is asleep. */
  company(): MaybeAsync<Companion[]>;
  /** Places one way on from here that carry sound, with how many there are awake. Counts, never names. */
  nearby?(): MaybeAsync<{ spot: Spot; awake: number }[]>;
  /** Who is calling you: names and expiries, never places. */
  calls?(): MaybeAsync<Pending[]>;
  /** All of the above from one read of the world, so its parts can't straddle a move. Used when present. */
  look?(): MaybeAsync<Look>;
}

/** What marks.ts finds for a walker where they stand. Arrival passes the marks through and reads the ways' wear. */
export type Found = { ok: boolean; why?: string; marks: unknown[]; ways: { to: Spot; worn: number }[]; fallen?: number };

/** `own_name`: the household's own layer named this thing, so a door prints the name as the household wrote it ("Ellis", not
 *  "ellis" in a row of what else is here). Absent for a name the base house gave. */
export type Thing = { id: string; name: string; label: string; own_name?: true };
export type Shape = { id: string; shape: string };
/** A voice one way on: the way's label, and the place it leads to (which the ways already name; never who). */
export type Voice = { source?: string; toward: string; what: string; at: Spot };
/** A way on: its label, where it leads as the door names it, the place it leads to (null for a way out of the walked world), and its wear. */
export type WayOn = { label: string; to: string; at: Spot | null; worn: number };

export type Arrival = {
  ok: true;
  verified: boolean;
  at: Spot;
  /** The instant this arrival is of, in ms, by the clock arrive was given. What it says of the light is of this moment, and what
   *  is said beside it (the keepers' door words for the hour) is chosen for the same one, never for a later read of the clock
   *  (one look, one moment). Always set by arrive; optional so an arrival written by hand needn't carry one. */
  made_at?: number;
  /** Where the world says your last move left from, if it says. Lets "a voice behind you" be told from one ahead. */
  came_from: Spot | null;
  /** fresh: you hold no token, so this is your first look; still: a look without moving; stepped: you moved since `since`. */
  moved: "fresh" | "still" | "stepped";
  /** Whether what changed on a step could be read: "unread" when the world didn't say where you came from. */
  changes: "on" | "unread";
  name: string;
  words: string;
  /** The season step this arrival was made in (season.ts), the one its words are of. A return after the season has turned is
   *  told so, and hears the place's words for the new one (otherwise the keepers' winter words reached
   *  only a first visit, and a walker back from late fall read "As you left it"). Optional for an arrival written by hand. */
  season?: Step;
  live: string[];
  came_into_view: Thing[];
  went_out_of_view: Thing[];
  in_view: Thing[];
  far: Shape[];
  here: Companion[];
  /** What else in this room says how it looks from where you stand (the engine's kinds: the cat, the lantern, the boat at her berth),
   *  in their own words. Only the engine's one read has them; elsewhere it's empty. */
  kinds?: string[];
  /** What the world told you while you weren't looking (the engine's news). Only the engine's one read has it. */
  told?: Told;
  heard: Voice[];
  hearing: "on" | "unread";
  calls: Pending[];
  calling: "on" | "unread";
  marks: unknown[];
  /** Stones the weather took down here, lying at the foot (marks.ts); absent when none. Said in words without a count. */
  fallen?: number;
  buttons: string[];
  acts: string[];
  /** What the shared things here offer you (the fire's lay): set only by a door that read the world's `things` for you (visit --as),
   *  never by arrive itself, so the person's page's look and a carry's stops say what they said before. `name` is how to say which, when
   *  two things here are of one kind. */
  offers?: { label: string; acts: string[]; name?: string }[];
  ways: WayOn[];
  /** How far and which way the things in view are from you, from where the world says you are (room-distances.ts). */
  distances?: RoomDistances;
};
/** No arrival. `unknown`: the world couldn't answer, so whether anyone or anything is there is unknown, never "nobody". */
export type NotThere = { ok: false; why: string; unknown?: true };

/** What the world has told you since this route last said it had seen it (the engine's view.news), as lines, newest last;
 *  gap: some may be missing, and this look is how it stands now; view: what to ack once it's been shown. */
export type Told = { lines: string[]; gap: boolean; view: { id: string; rev: number } | null };
/** A walker whose world can answer a look and its marks in one read (the engine's), and say its news was seen. */
export type ViewingWalker = Walker & { view?(): MaybeAsync<{ look: Look; found: Found; here?: string[]; told?: Told }>; ack?(view: { id: string; rev: number }): MaybeAsync<boolean> };
export type ArriveOptions = {
  walks: string;
  walker: ViewingWalker;
  /** The token the world gave you before this look (from `where()`), or null if you hold none. A token, never a place. */
  since: Where | null;
  /** marks.ts's found(), bound to this walker. */
  found?: () => MaybeAsync<Found>;
  /** world/live: the room's live lines and what's happening in it. Without it, no live lines (the light still comes). */
  live?: string;
  /** Household humans for courtesy-closed rooms (out_of_humans_way in engine/house.json); defaults to engine/house.json's list. */
  humans?: string[];
  now?: () => number;
  /** The person's hand over the season (season.ts loadHand); the house's own file when not given. */
  seasonHand?: Hand;
};

const same = (a: Spot | null | undefined, b: Spot | null | undefined) => !!a && !!b && a.room === b.room && a.place === b.place;

/** What reaches the walker where the world says they are. A world that can't answer gives no arrival, marked unknown: silence
 *  from a dead world never reads as an empty place. */
export async function arrive(o: ArriveOptions): Promise<Arrival | NotThere> {
  try {
    return await look(o);
  } catch (e) {
    return { ok: false, unknown: true, why: `the world couldn't answer, so what's here is unknown: ${(e as Error)?.message ?? e}` };
  }
}

async function look(o: ArriveOptions): Promise<Arrival | NotThere> {
  // One read when the world offers it (prevent a mixed look); else the four reads, and the end-check below (detect one). The
  // engine's look carries the marks too, so there it's one read for all of it and one ask, not three.
  const one = o.walker.view ? await o.walker.view() : null;
  const snap = one ? one.look : o.walker.look ? await o.walker.look() : null;
  const cur = snap ? snap.where : await o.walker.where();
  if (!cur) return { ok: false, why: "you aren't on the land, so nothing reaches you: a guest comes in first, and someone who lives here needs a home (homes.json)" };
  const at = cur.at;
  const walk = readWalk(o.walks, at.room);
  const place = walk?.places?.[at.place];
  if (!place) return { ok: false, why: `the world has you at ${at.room}/${at.place}, and that place isn't in the walks` };
  const now = (o.now ?? Date.now)();

  // A first look, a still look or a step, from the world's tokens; the last place from the world alone.
  const moved: Arrival["moved"] = !o.since ? "fresh" : o.since.rev === cur.rev && same(o.since.at, at) ? "still" : "stepped";
  const step = seasonOf(now, o.seasonHand).step;
  const gone = outOfSeason(o.walks, walk, step); // fixtures there only some seasons, and not in this one (season.ts inSeason)
  const nowIds = inViewNow(o.walks, walk, at, gone);
  let changes: Arrival["changes"] = "on";
  let before: string[] | null = null; // null: everything in view is new
  if (moved === "still") before = nowIds;
  else if (moved === "stepped") {
    if (cur.from === undefined) { changes = "unread"; before = nowIds; }
    else if (cur.from && cur.from.room === at.room) before = inView(o.walks, walk, at.room, cur.from.place).filter((id) => !gone.has(id));
  }

  const rn = recordNames(o.walks, walk.room ?? at.room, walk);
  const fn = fixtureNames(o.walks, walk);
  const names = { ...rn.plain, ...fn.base, ...rn.hand, ...fn.household, ...rn.household }; // household record > household fixture > base/hand > base fixture > base record
  const thing = (id: string): Thing => {
    const name = names[id] ?? id;
    return { id, name, label: nowIds.filter((x) => (names[x] ?? x) === name).length > 1 ? `${name} (${id})` : name, ...(id in rn.household || id in fn.household ? { own_name: true as const } : {}) };
  };

  const ways: Record<string, string> = place.ways ?? {};
  const labelFor = (s: Spot) =>
    Object.entries(ways).find(([, to]) => to === (s.room === at.room ? s.place : `${s.room}/${s.place}`))?.[0];

  const heard: Voice[] = [];
  let hearing: Arrival["hearing"] = "unread";
  if (snap || o.walker.nearby) {
    hearing = "on";
    for (const n of snap ? snap.nearby : await o.walker.nearby!()) {
      const toward = labelFor(n.spot); // only a way on from here: nothing two steps off, whatever the world reports
      if (toward && n.awake > 0) {
        const source = n.spot.room === at.room ? walk.places[n.spot.place]?.sound_from : undefined;
        heard.push({ toward, what: n.awake === 1 ? "a voice" : "voices", at: n.spot, ...(source ? { source } : {}) });
      }
    }
  }

  const calling: Arrival["calling"] = snap || o.walker.calls ? "on" : "unread";
  const calls = (snap ? snap.calls : o.walker.calls ? await o.walker.calls() : []).filter((c) => Date.parse(c.expires) > now);

  const found = one ? one.found : o.found ? await o.found() : null;
  const worn = new Map<string, number>();
  for (const w of found?.ok ? found.ways : []) { const t = labelFor(w.to); if (t && w.worn > 0) worn.set(t, w.worn); }

  const here = (snap ? snap.company : await o.walker.company()).slice().sort((x, y) => x.name.localeCompare(y.name));

  // One body can be moved while the world is answering (another instance of the seat, a call answered). Then what came back
  // would mix two places under one place's name, so a look that didn't hold still gets nothing. No retry:
  // the caller looks again. A one-read snapshot can't straddle a move, so the check is needed only for reads outside it: the
  // four separate reads, or marks (found), until marks join the snapshot: in the engine's view they have.
  if (!one && (!snap || o.found)) {
    const end = await o.walker.where();
    if (!end || end.rev !== cur.rev || !same(end.at, at)) return { ok: false, why: "you moved while the world was answering, so this look is void; look again" };
  }

  // A place that isn't under the house's sky keeps its own light, and its own kind says what it is (`own_light` in its walk: the lamp path).
  const light = walk.own_light === true ? [] : [lightWords(now, { beyondTheLamps: walk.beyond_the_lamps === true })];
  let live = [...light];
  if (o.live) {
    const snapshot = readLiveSnapshot(o.live, at.room);
    live = [...liveLineWords(snapshot, at.place, "walk", now), ...activityLines(snapshot, now), ...light];
  }

  return {
    ok: true,
    verified: o.walker.verified,
    at,
    made_at: now,
    came_from: cur.from ?? null,
    moved,
    changes,
    name: String(place.name ?? at.place),
    words: seasonWords(place, step), // the season's own words, else the plain ones (season.ts)
    season: step,
    live,
    came_into_view: (before ? nowIds.filter((id) => !before!.includes(id)) : nowIds).map(thing),
    went_out_of_view: (before ? before.filter((id) => !nowIds.includes(id)) : []).map((id) => ({ id, name: names[id] ?? id, label: names[id] ?? id })),
    in_view: nowIds.map(thing),
    distances: roomDistances({ walks: o.walks, at, ids: nowIds }),
    far: farShapes(place, names).filter((f) => !gone.has(f.id)),
    here,
    heard,
    hearing,
    calls,
    calling,
    kinds: one?.here ?? [],
    ...(one?.told ? { told: one.told } : {}),
    marks: found?.ok ? found.marks : [],
    ...(found?.ok && (found.fallen ?? 0) > 0 ? { fallen: found.fallen } : {}),
    // What the place offers in this season (place-acts.ts): an act or button kept for another season isn't listed.
    buttons: placeActs(place, step).filter((a) => a.kind === "press").map((a) => a.name),
    acts: placeActs(place, step).filter((a) => a.kind === "do").map((a) => a.name),
    ways: Object.entries(ways)
      .filter(([, to]) => !courtesyOmitted(o.walks, at, to, o.walker.name, o.humans))
      .map(([label, to]) => ({ label, to: destination(o.walks, walk, to), at: spotOf(at, to), worn: worn.get(label) ?? 0 })),
  };
}

/** The one rule for "worth answering": someone awake here, a voice a way on, a real call waiting, or a look that couldn't
 *  hear or couldn't tell if you're called (a walker shouldn't be carried past what it couldn't have caught).
 *  Empty: walk on. What comes into or goes out of view is the walk's motion, said but never stopped for; so is wear; so is a
 *  mark; so is a sleeper, met but not answered. */
export function stops(a: Arrival): string[] {
  return newsSince(null, a).map(reason);
}

/** What a look you chose to go on from leaves for the next one to compare against: who was awake at your place, which
 *  places a way on were voiced ("room/place"), and who was calling you (by caller, not call id: repeat calls get new ids,
 *  so by id a caller in a loop would stop you every look). Plain JSON, so it can cross from one `visit` to the next (for carry's
 *  resume): no words, live lines, marks or calls, and no names of voices, which a look never had. */
export type StopContext = { awake: string[]; voiced: string[]; called?: string[] };

export function stopContext(a: Arrival): StopContext {
  return { awake: awake(a), voiced: a.heard.map((v) => spotKey(v.at)), called: [...new Set(a.calls.map((c) => c.caller))] };
}

const awake = (x: Arrival) => x.here.filter((c) => !c.asleep).map((c) => c.name);
const spotKey = (s: Spot) => `${s.room}/${s.place}`;
const KEY = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

/** A context that came over the wire is only trusted whole: anything malformed reads as none, so the stop is strict. */
function readStopContext(c: unknown): StopContext | null {
  if (!c || typeof c !== "object") return null;
  const { awake: aw, voiced: vo, called: ca } = c as Record<string, unknown>;
  if (!Array.isArray(aw) || !aw.every((n) => typeof n === "string")) return null;
  if (!Array.isArray(vo) || !vo.every((k) => typeof k === "string" && KEY.test(k))) return null;
  if (ca !== undefined && (!Array.isArray(ca) || !ca.every((n) => typeof n === "string"))) return null;
  return { awake: aw, voiced: vo, called: (ca as string[] | undefined) ?? [] }; // no `called` (an older context): every call is news
}

/**
 * What's new to stop for since a look you chose to go on from (a stop you couldn't go on from cost a
 * turn a place), given that look's `stopContext`. With none, it's `stops` itself, so the first departure stays
 * strict. Otherwise:
 * someone awake here who wasn't before; a voice from a place that wasn't voiced before, unless it's the way you just came from
 * (you passed them); a caller you hadn't seen calling (once seen, walking on, even to them, is your choice; the call still
 * stands and `say` still shows it); and every time, a look that couldn't hear or couldn't tell if
 * you're called.
 * Compared by who and where, never by a reason's words, so someone leaving is never news. Still `stops`' one rule underneath.
 */
export function stopsSince(prev: StopContext | null, a: Arrival, opts: { voices?: "pass" } = {}): string[] {
  // A walk to a named room passes a voice a way on (someone awake in the next place, not in yours): along a hall that is every
  // occupied room's door. Whoever is awake where you stand, a call, and a look that couldn't hear still stop it (carry.ts voices).
  return newsSince(prev, a).filter((n) => opts.voices !== "pass" || n.kind !== "voice").map(reason);
}

/** What's worth answering, as things rather than reasons: the one rule under `stops`, `stopsSince` and the person's page
 *  (window-arrival.ts), so a stop for us and news on their page can't drift apart. With no context (or one that doesn't read),
 *  everything here is news, which is `stops`. */
export type News =
  | { kind: "here"; names: string[] }
  | { kind: "voice"; voice: Voice }
  | { kind: "called"; caller: string }
  | { kind: "unread"; sense: "hearing" | "calling" };

export function newsSince(prev: StopContext | null, a: Arrival): News[] {
  const seen = readStopContext(prev); // no earlier look, or one that doesn't read: strict
  const news: News[] = [];
  const met = awake(a).filter((n) => !seen || !seen.awake.includes(n));
  if (met.length) news.push({ kind: "here", names: met });
  for (const v of a.heard) {
    if (seen && a.came_from && spotKey(v.at) === spotKey(a.came_from)) continue; // behind you
    if (!seen || !seen.voiced.includes(spotKey(v.at))) news.push({ kind: "voice", voice: v });
  }
  for (const c of new Set(a.calls.map((x) => x.caller))) if (!seen || !seen.called!.includes(c)) news.push({ kind: "called", caller: c }); // once per caller
  if (a.hearing === "unread") news.push({ kind: "unread", sense: "hearing" });
  if (a.calling === "unread") news.push({ kind: "unread", sense: "calling" });
  return news;
}

const reason = (n: News): string =>
  n.kind === "here" ? `here: ${n.names.join(", ")}`
  : n.kind === "voice" ? `${n.voice.what}, ${n.voice.toward}`
  : n.kind === "called" ? `called: ${n.caller}`
  : n.sense === "hearing" ? "hearing unread: someone a step away wouldn't reach you" : "calls unread: a call wouldn't reach you";

/** The words for a voice, an unread ear and unread calls, shared by `say` and the person's page. */
export const voiceWords = (v: Voice) => v.source
  ? `You hear ${v.what} from ${v.source}.`
  : `You hear ${v.what} nearby. To follow the sound, go ${v.toward}.`;
export const HEARING_UNREAD = "(You can't hear past this place yet: the world has no way to tell you who's a step away.)";
export const CALLING_UNREAD = "(Whether anyone's calling you is unread here.)";
/** How many told lines a look shows whole; any before them are counted. */
export const TOLD_SHOWN = 8;
/** The world's news in a look: one line, newest last, as the bell says each; and a gap said, never read as nothing having happened. */
export function toldWords(t: Told): string[] {
  const out: string[] = [];
  const shown = t.lines.slice(-TOLD_SHOWN);
  const earlier = t.lines.length - shown.length;
  if (shown.length) out.push(`Since you last looked: ${earlier ? `(${earlier} earlier.) ` : ""}${shown.join(" ")}`);
  if (t.gap) out.push("(Some of what the world told you may be missing: this is how it stands now.)");
  return out;
}

/** An arrival as the lines a walker reads, in the order they reach you. `passing` is the lighter form for a place a carry
 *  crosses without stopping. Everything the door printed before arrival is here
 *  (the place, its live lines, "Here:", buttons, "You could:", the ways), with the on-foot lines between. `visit --as`
 *  prints this. How wear is put into words is marks.ts's (`wornWord`), passed in. */
export function say(a: Arrival, opts: { wornWord?: (worn: number) => string; passing?: boolean } = {}): string {
  const list = (xs: string[], sep = ", ") => xs.join(sep);
  const lines = [`${a.name}. ${a.words}`, ...a.live];
  // What happened while you weren't looking, before who's here now: "Ellis came into the room.", then "Here with you: Ellis."
  // A place a carry crosses doesn't say it; where you stand does.
  if (a.told && !opts.passing) lines.push(...toldWords(a.told));
  if (a.moved === "stepped" && a.changes === "on") {
    if (a.came_into_view.length) lines.push(`Now in view: ${list(a.came_into_view.map((t) => t.label))}.`);
    if (a.went_out_of_view.length) lines.push(`Out of sight now: ${list(a.went_out_of_view.map((t) => t.label))}.`);
  }
  if (a.moved === "stepped" && a.changes === "unread") lines.push("(What changed since your last place is unread: the world didn't say where you came from.)");
  for (const f of a.far) lines.push(`Far off: ${f.shape}.`);
  const awake = a.here.filter((c) => !c.asleep).map((c) => companionLabelWithForm(c.displayName ?? c.name, c.visible_form));
  const asleep = a.here.filter((c) => c.asleep).map((c) => companionLabelWithForm(c.displayName ?? c.name, c.visible_form));
  if (awake.length) lines.push(`Here with you: ${list(awake)}.`);
  if (asleep.length) lines.push(`Asleep here: ${list(asleep)}.`);
  if (!opts.passing) {
    for (const c of a.here) {
      if (c.visible_form?.look) lines.push(`  ${c.displayName ?? c.name}: ${c.visible_form.look}`);
    }
  }
  for (const k of a.kinds ?? []) lines.push(k); // met like company: what's here in its own words
  for (const v of a.heard) lines.push(voiceWords(v));
  if (a.hearing === "unread") lines.push(HEARING_UNREAD);
  // One line per caller, however many times they've called, and by name: `answer <name>` takes their oldest call, and a walker
  // reads a name, never an id (the door's own fold moved here so carry's arrivals read the same). Ids stay in
  // a.calls for programs.
  const callers = [...new Set(a.calls.map((c) => c.caller))];
  for (const c of callers) lines.push(`${c} is calling you (answer ${c}).`);
  if (a.calling === "unread") lines.push(CALLING_UNREAD);
  const stones = (a.marks as any[]).filter((m) => m?.kind === "stone").length; // one line that counts them, with no name
  if (stones === 1) lines.push("A stone, set down here.");
  else if (stones > 1) lines.push(`A small stack stands here, ${["two", "three", "four", "five"][stones - 2] ?? stones} stones.`);
  // Weather's work, without a count: you see stones lying there, not a number.
  if ((a.fallen ?? 0) === 1) lines.push("A stone has come down off the stack and lies at the foot (mark tend puts it back).");
  else if ((a.fallen ?? 0) > 1) lines.push("Stones have come down off the stack and lie at the foot (mark tend puts one back).");
  for (const m of a.marks as any[]) if (m?.kind === "note") lines.push(`Left here: "${quoted(m.words)}"${m.by ? `, signed ${quoted(m.by)}` : ""}.`);
  // Passing (a place a carry crosses without stopping): what's here to look at closer, buttons, acts and ways are for standing
  // there, and the ways on were chosen before you set out. Words on a passing place are spent on every walk by every seat,
  // so they go; where you stop or end, the door uses the full say.
  if (opts.passing) {
    // Passing, the ground still speaks: the wear on the way you just came by, in a phrase. The ways ahead were
    // chosen already; the one under your feet is the one you'd notice.
    const back = a.ways.find((w) => w.worn > 0 && same(w.at, a.came_from));
    if (back) lines.push(`The way you came by is ${opts.wornWord ? opts.wornWord(back.worn) : "worn"}.`);
  }
  if (!opts.passing) {
    // What's here and where it is from you, as one list in Far Eye's language (room-distances.ts farEyeWords): every
    // thing in view once, measured nearest first, and what the plan doesn't place said with why. Without measurements, the names.
    const measured = a.distances?.state === "on" && a.in_view.length;
    if (!measured) lines.push(a.in_view.length ? `Here: ${list(a.in_view.map((t) => t.label), "; ")}.` : "Nothing here to look at closer.");
    if (a.distances && a.in_view.length) lines.push(...farEyeWords(a.distances, (id) => a.in_view.find((t) => t.id === id)?.label ?? id, a.in_view.map((t) => t.id)));
    if (a.buttons.length) lines.push(`Buttons: ${list(a.buttons)} (press <button>).`);
    if (a.acts.length) lines.push(`You could: ${list(a.acts, "; ")} (do <act>).`);
    for (const o of a.offers ?? []) if (o.acts.length) lines.push(`With ${o.label}, you could: ${list(o.acts, "; ")} (${list(o.acts.map((x) => `do ${x}${o.name ? ` ${o.name}` : ""}`))}).`);
    const way = (w: WayOn) => `${w.label} → ${w.to}${w.worn ? ` (${opts.wornWord ? opts.wornWord(w.worn) : "worn"})` : ""}`;
    lines.push(a.ways.length ? `Ways: ${list(a.ways.map(way), " · ")}.` : "No way on from here.");
  }
  if (!a.verified) lines.push("(where you are is kept by a stand-in, unverified: it takes your name on your word)"); // the door's own words
  return lines.filter(Boolean).join("\n");
}

/** Words a walker left, made safe to quote among the world's lines: a line break, carriage return, escape or other control
 *  code, or a Unicode line or paragraph separator, becomes a space, so a note stays on its one quoted line and can't speak in
 *  the world's voice or colour the terminal, and invisible format characters are dropped. marks.ts should refuse them when written; this is the belt
 *  where they're read. Checked by character code, so no escape in this source can be mangled on its way in. */
export function quoted(s: unknown): string {
  const safe = Array.from(String(s ?? ""), (ch) => {
    const c = ch.codePointAt(0)!;
    if (c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0) || c === 0x2028 || c === 0x2029) return " ";
    // Invisible format characters go: tag characters (a whole hidden sentence fits in them), zero-width space, BOM, soft
    // hyphen, direction marks. The two joiners stay, since joined emoji and some scripts need them.
    if (FORMAT.test(ch) && c !== 0x200c && c !== 0x200d) return "";
    return ch;
  }).join("");
  return safe.replace(/ +/g, " ").trim();
}
const FORMAT = /^\p{Cf}$/u;

/** The place a way leads to: one in this walk, one in another walk, or null for a way out of the walked world. */
function spotOf(at: Spot, to: string): Spot | null {
  if (to === OUT || to.startsWith(OUT + ":")) return null;
  const m = to.match(ELSEWHERE);
  return m ? { room: m[1], place: m[2] } : { room: at.room, place: to };
}

/** Where a way leads, named the way the door names it: a place here, a place in another walk with its walk, or out. */
function destination(walks: string, walk: any, to: string): string {
  if (to === OUT) return walk.out ?? "out";
  if (to.startsWith(OUT + ":")) return to.slice(OUT.length + 1);
  const m = to.match(ELSEWHERE);
  if (m) return `${readWalk(walks, m[1])?.places?.[m[2]]?.name ?? m[2]} (${m[1]})`;
  return walk.places?.[to]?.name ?? to;
}

/** The ids of a room's fixtures that aren't there at this step (`only_in`), from the export and the walk's own, as fixtureNames reads them. */
function outOfSeason(walks: string, walk: any, step: Step): Set<string> {
  const out = new Set<string>();
  for (const x of readWalkFixtures(walks, walk.room))
    if (x?.id) { if (inSeason(x, step)) out.delete(x.id); else out.add(x.id); }
  return out;
}

function sees(p: any): string[] {
  return Array.isArray(p?.see) ? p.see.filter((s: unknown): s is string => typeof s === "string") : [];
}

/** The house's records in this room, by the id the room knows them by (interaction/things.ts: the base's, then a household's). */
function roomRecords(walks: string, room: string): any[] {
  return allThings({ base: baseHouseOf(walks).things }).things
    .filter((t: any) => typeof t?.id === "string" && t.id.startsWith(`${room}/`)).map((t: any) => ({ ...t, short: t.id.slice(room.length + 1) }));
}

/** A record's own name, for a thing the room's words don't name ("Its name and detail come from its record when
 *  the room's words have none for it"). */
function recordNames(walks: string, room: string, walk?: any): { plain: Record<string, string>; hand: Record<string, string>; household: Record<string, string> } {
  const out = { plain: {} as Record<string, string>, hand: {} as Record<string, string>, household: {} as Record<string, string> };
  const fromHousehold = (t: any, field: string) => t.from === "household" || (Array.isArray(t.household) && t.household.includes(field));
  const fromHand = (t: any, field: string) => Array.isArray(t.hand) ? t.hand.includes(field) : String(t.from ?? "").includes("base/hand/");
  for (const t of roomRecords(walks, room)) {
    if (typeof t.name !== "string" || !t.name.trim()) continue;
    const n = t.name.trim();
    if (fromHousehold(t, "name")) out.household[t.short] = n;
    else if (fromHand(t, "name")) out.hand[t.short] = n;
    else out.plain[t.short] = n;
  }
  if (walk) {
    const all = new Map<string, any>(allThings({ base: baseHouseOf(walks).things }).things.map((t: any) => [t.id, t]));
    const fixtures: any[] = readWalkFixtures(walks, room);
    for (const f of fixtures) {
      if (typeof f?.id !== "string" || out.household[f.id] || out.hand[f.id]) continue;
      const linked = [f.thing, ...(Array.isArray(f.things) ? f.things : [])].filter((k): k is string => typeof k === "string");
      if (linked.length !== 1) continue;
      const t = all.get(linked[0]!) ?? all.get(`${room}/${linked[0]}`);
      if (t && typeof t.name === "string" && t.name.trim()) {
        if (fromHousehold(t, "name")) out.household[f.id] = t.name.trim();
        else if (fromHand(t, "name")) out.hand[f.id] = t.name.trim();
      }
    }
  }
  return out;
}

/**
 * What's in view from a place: its own `see` list, then a household's thing that no place in the room lists, from every place on
 * its floor, unless the place's `unseen` names it ("A thing in a room is in view from every place in that room,
 * unless a place's own list says otherwise"). So a stranger's one record puts a thing where it can be seen, with no walk edit
 * (adding a bootjack once took three). Only a household's: the base's records are each already in its keepers' lists or are v3's own
 * labels for a thing a list names otherwise (the garage's "shelves" was its "shelves-west"; 46 such), so the lists
 * stay the base's word on what each place sees until those are linked or named. 16 are linked now (base/plan-links.json), and a window bench by its seat;
 * the 29 left wait on their keepers.
 */
/** What is in view from a spot now: inView, less the fixtures that are there only in other seasons (`gone`, outOfSeason). The one
 *  list an arrival's in_view is made from. */
function inViewNow(walks: string, walk: any, at: { room: string; place: string }, gone: Set<string>): string[] {
  return inView(walks, walk, at.room, at.place).filter((id) => !gone.has(id));
}

/** The same list for a reader that has a spot and no arrival: the world's own gate on what a living thing's state may reach
 *  (engine/src/world/core.ts holdsFor). Ids are as in_view gives them: short for the room's own things. Null where the walks
 *  have no such place. */
export function inViewAt(walks: string, at: { room: string; place: string }, now: number): string[] | null {
  const walk = readWalk(walks, at.room);
  if (!walk?.places?.[at.place]) return null;
  return inViewNow(walks, walk, at, outOfSeason(walks, walk, seasonOf(now).step));
}

function inView(walks: string, walk: any, room: string, placeId: string): string[] {
  const place = walk?.places?.[placeId];
  const own = sees(place);
  const fixtures: any[] = readWalkFixtures(walks, room);
  const listed = new Set<string>(Object.values<any>(walk.places ?? {}).flatMap((p) => sees(p)));
  for (const f of fixtures) if (listed.has(f?.id)) for (const k of [f.thing, ...(Array.isArray(f.things) ? f.things : [])]) if (typeof k === "string") listed.add(k.startsWith(`${room}/`) ? k.slice(room.length + 1) : k);
  const unseen = new Set<string>(Array.isArray(place?.unseen) ? place.unseen : []);
  const floor = Array.isArray(place?.at) && place.at.length === 3 ? place.at[2] : null;
  // A household's own thing, or a new thing a keeper wrote into base/hand (the framed credits in the
  // lookout's cab were carried and never met). A record base/hand only laid words over is the base's, and its lists still say.
  const fresh = (from: string) => from.includes("household") || from.startsWith("base/hand/");
  const theirs = roomRecords(walks, room).filter((t) => typeof t.from === "string" && fresh(t.from) && !listed.has(t.short) && !listed.has(t.id)
    && !unseen.has(t.short) && (floor === null || typeof t.floor !== "number" || t.floor === floor));
  return [...own, ...theirs.map((t) => t.short).filter((id) => !own.includes(id))];
}

/** A place's far things: `far: ["fixture-id" | {id, shape}]`. The shape belongs to the viewpoint, since how a thing looks
 *  from afar depends on where you stand. Never the fixture's detail. */
function farShapes(place: any, names: Record<string, string>): Shape[] {
  if (!Array.isArray(place.far)) return [];
  return place.far.flatMap((f: any) => {
    if (typeof f === "string") return [{ id: f, shape: names[f] ?? f }];
    if (f && typeof f.id === "string") return [{ id: f.id, shape: String(f.shape ?? names[f.id] ?? f.id) }];
    return [];
  });
}

/** Fixture names as the door reads them: base export, base walk, and household overlay. */
function fixtureNames(walks: string, walk: any): { base: Record<string, string>; household: Record<string, string> } {
  const base: Record<string, string> = {}, household: Record<string, string> = {};
  for (const x of readWalkFixtures(walks, walk.room)) {
    if (!x?.id) continue;
    const label = String(x.name ?? x.id);
    if (Array.isArray(x.household) && x.household.includes("name")) household[x.id] = label;
    else base[x.id] = label;
  }
  return { base, household };
}

function courtesyOmitted(walks: string, at: Spot, to: string, actor: string | undefined, humans?: string[]): boolean {
  if (!actor) return false;
  const list = humans ?? householdHumans(walks);
  if (!list.includes(actor)) return false;
  const s = spotOf(at, to);
  if (!s || s.room === at.room) return false;
  try {
    const doc = readWalk(walks, s.room);
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return true;
    return doc.out_of_humans_way !== undefined && doc.out_of_humans_way !== false;
  } catch {
    return true;
  }
}

/** The humans of the household this house is run with: the one rule for which house file (keepers.ts houseFile), so COMMONS_HOUSE
 *  where one is given, else the file beside these walks, else nobody. Never this checkout's own for walks that aren't its. */
function householdHumans(walks: string): string[] {
  const file = houseFile({ walks });
  const raw = file ? readJson(file)?.household?.humans : null;
  return Array.isArray(raw) ? raw.filter((h: unknown): h is string => typeof h === "string") : [];
}

function readJson(path: string): any {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}
