/**
 * A room's keeping place, where kept things rest (the keeper's contract, "How a keeper writes
 * it"). The human behind this repository: "What matters most, for existence, is
 * interaction ... This is like an external form of record for interaction and representation".
 *
 * One entity per keeping place, `<room>-<thing>` (kitchen-cup-shelf), so the shared resolver finds it by its name. A keeping place is
 * a thing already in the room whose record carries `keeps` (base/hand/<room>.json, laid onto base/things.json, and a household's own word laid over that): how a thing is left
 * there, its cap, its invitation, whether it is shut, its example (`example:<room>/<thing>`, the keeper's own, no names, never a row, never
 * taken, counted against the cap) and, for a shut place, what a shake sounds like. Its things are rows of the wall table with a place
 * (store.ts), read through ctx.wall.kept behind the room gate.
 *
 * Found three looks deep. Across the room, an open place shows only that something is there: opaque keys and the example's tell, no
 * count in words, no forms, no names; a shut place shows nothing. At the place: each thing by its form and when it was first left,
 * unsigned, and how to leave one; a shut place shows only that it is shut, and answers `shake` (by count, in the keeper's words) and
 * `open` (a closer look naming it: its things by form). In hand: a closer look naming one `item` gives that thing alone, signed.
 * Open and shake are reads: nothing in the world records that a place was opened or shaken, or by whom. Who has held a thing is the
 * visitor's own to remember (the once), never the world's.
 *
 *   leave    anyone at the place: a form (what it is) and words (what it holds), under the cap
 *   take     its maker, the room's keeper or a human of the household (the wall's ruling 4); a taken thing is kept
 *   replace  its maker alone; what it said, form and words, goes to its revisions
 */
import { baseHouse } from "../../../../interaction/base-house.ts";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readWalk, readWalkFixtures, type WalkOpts } from "../../../../interaction/walks.ts";
import type { Kind, Verb, View } from "../core.ts";
import { shippedPlaces } from "../../../../interaction/kept-places.ts";
import { allThings } from "../../../../interaction/things.ts";
import type { WallPiece } from "../store.ts";
import { WORDS_MAX } from "./wall.ts";

export const FORM_MAX = 200;
type Example = { form: string; words?: string; rests?: string; made_by?: string; carried_from?: string; leads?: string; tell?: string };
/** `left`: the keeper's words for the moment a visitor leaves a thing here (the cairn: "the pile stands a stone taller"); without it,
 *  a plain "You leave it." rather than the instructions read back. */
/** `stacked`: things left here go on top of each other (a cairn), so the place reads them laid on in turn, the last one on top. */
/** `on`: where things lie here, as the place's sight begins ("Tied to the lantern post"). */
/** `at`: the walk places a hand reaches it from, when that's fewer than the places that see it. */
export type Keeps = { how: string; cap: number; invitation: string; shut?: boolean; left?: string; stacked?: boolean; on?: string; at?: string[]; ask?: Partial<Record<"leave" | "take" | "replace" | "form" | "words", string>>; example?: Example; shake?: { empty: string; one: string; few: string; full: string } };
/** One keeping place: its room, the thing it is (short id), that thing's name, the walk places at it, and the keeper's `keeps`. */
/** `retired`: the base shipped this place once and no record declares it now (interaction/kept-places.ts). It takes nothing new and
 *  shows no example, and stands, opens and gives back for as long as something rests in it; empty, it is gone from the room. */
export type KeepingPlace = { room: string; thing: string; name: string; at: string[]; keeps: Keeps; seenFrom?: string[]; atNames?: string[]; retired?: boolean };
/** What a retired place says of itself, at the place and when a leave is refused. */
export const RETIRED = "This place has been put away. It takes nothing new, and it keeps what rests here until that is taken.";

const text = (v: unknown, max: number): string | null | false => (v === undefined || v === null ? null : typeof v === "string" && v.trim() && v.length <= max ? v.trim() : false);
const fields = (args: Record<string, unknown>): Record<string, unknown> =>
  args.input && typeof args.input === "object" && !Array.isArray(args.input) ? { ...args, ...(args.input as Record<string, unknown>) } : args;
const roomOf = (actor: View): string | null => (actor.carried_by ? null : actor.room);
const mayTake = (p: WallPiece, who: string, keepers: string[], humans: string[]) => p.by === who || keepers.includes(who) || humans.includes(who);
/** An example's key: one thing at one place, so it names the room and the thing (`example:<room>/<thing>`). A visitor's "held this one
 *  before" is kept against it, and two places in one room (a retired drawer, a new dish at the same seat) must not share one. */
export const exampleKey = (p: { room: string; thing: string }) => `example:${p.room}/${p.thing}`;

/** The keeping places the house's records declare: each record with `keeps`, at the walk places whose `see` lists it. The records
 *  are the house's as everything else reads them (interaction/things.ts: the base's at `things`, a household's own laid over them),
 *  so a household's word on a place reaches it: its own example or none, a cap, an invitation. `household`: a file, null for none,
 *  or left out to ask the environment as the daemon does. The walks follow the same household as the things, never another: none
 *  reads the base's walks alone (the stamp of what ships must: a household's "blue stool" in the outbound list); a
 *  named things file reads the `walk/` folder beside it, if there is one; left out, the walk reader asks the environment too. */
export function keepingPlacesFrom(things: string, walks: string, household?: string | null): KeepingPlace[] {
  const records: any[] = allThings({ base: things, ...(household === undefined ? {} : { household }) }).things;
  const beside = typeof household === "string" ? join(dirname(household), "walk") : null;
  const whose: WalkOpts = household === undefined ? {} : { household: beside && existsSync(beside) ? beside : null };
  const out: KeepingPlace[] = [];
  for (const r of records) {
    if (!r?.keeps || typeof r.id !== "string" || typeof r.room !== "string" || !r.id.startsWith(`${r.room}/`)) continue;
    const k = r.keeps, thing = r.id.slice(r.room.length + 1);
    if (typeof k.how !== "string" || typeof k.invitation !== "string" || !Number.isInteger(k.cap) || k.cap < 1) continue; // the contract's three
    let at: string[] = [], sees: string[] = [], placeNames: Record<string, string> = {};
    try {
      const walk = readWalk(walks, r.room, whose);
      // A place sees the thing by its own short id, or by a fixture of the walk (or its fixtures file) that links to the record with
      // `thing` or `things`, as the shared resolver follows it (the dory's fixture is "dory", its record dory/boat).
      const fixtures: any[] = readWalkFixtures(walks, r.room, whose);
      const names = new Set<string>([thing]);
      for (const f of fixtures) for (const k of [f?.thing, ...(Array.isArray(f?.things) ? f.things : [])]) if (k === r.id || k === thing) { if (typeof f.id === "string") names.add(f.id); }
      placeNames = Object.fromEntries(Object.entries<any>(walk?.places ?? {}).map(([id, p]) => [id, p?.name]));
      sees = Object.entries<any>(walk?.places ?? {}).filter(([, p]) => Array.isArray(p?.see) && p.see.some((s: any) => names.has(typeof s === "string" ? s : s?.id))).map(([id]) => id);
      // A place named for the thing is where you stand at it (the trailhead's cairn is seen from the gap and the register too, but you
      // are at it only at the cairn); otherwise every place that sees it.
      // The keeper may say where a hand reaches it (`at`): the second floor's knot is seen from the ground floor's entry bay and can't
      // be turned over from there. Only places that see it count; a list that names none of them leaves the rule above.
      const reach = Array.isArray(k.at) ? k.at.filter((p: unknown) => typeof p === "string" && sees.includes(p)) : [];
      at = reach.length ? reach : sees.includes(thing) ? [thing] : sees;
    } catch {}
    if (!at.length) continue; // a keeping place nobody can stand at is no place yet
    // The places a hand reaches it, by the names the walk gives them ("At the picnic table"), so a refusal says where to stand.
    const atNames = at.map((p) => placeNames[p]).filter((n): n is string => typeof n === "string" && n.trim().length > 0);
    out.push({ room: r.room, thing, name: typeof r.name === "string" ? r.name : thing, at, keeps: k, seenFrom: sees, atNames });
  }
  // A place the base shipped once and no record declares now (a release took it out, or this household did) is retired, never
  // deleted: it stands where it last stood, from the shipped list, so what was left in it can still be reached.
  const live = new Set(out.map((p) => `${p.room}/${p.thing}`));
  for (const [id, s] of Object.entries(shippedPlaces(things))) {
    if (live.has(id) || !Array.isArray(s?.at) || !s.at.length || !s.keeps) continue;
    const { example: _example, ...keeps } = s.keeps as Keeps;
    out.push({ room: s.room, thing: s.thing, name: s.name, at: s.at, keeps: keeps as Keeps, seenFrom: [], ...(s.atNames ? { atNames: s.atNames } : {}), retired: true });
  }
  return out;
}

/** `places`, or a way to find them when the world first asks: a running world builds its kinds into a temp folder, so the house's
 *  records are found from its walks then, not from this file's folder. */
export function keptKind(places: KeepingPlace[] | (() => KeepingPlace[])): Kind {
  let found: Map<string, KeepingPlace> | null = null;
  const all = () => (found ??= new Map((typeof places === "function" ? places() : places).map((p) => [`${p.room}-${p.thing}`, p])));
  type Reads = { wall: { kept(room: string, place: string): WallPiece[] } };
  const declared_ = (id: unknown) => (typeof id === "string" ? all().get(id) ?? null : null);
  /** The place an act or a look names. A retired place with nothing resting in it is gone from the room, so it is no place at all. */
  const placeOf = (id: unknown, ctx?: Reads) => { const kp = declared_(id); return kp?.retired && ctx && !ctx.wall.kept(kp.room, kp.thing).length ? null : kp; };
  /** What a visitor has left here: the cap counts these alone; the example is the keeper's and takes no visitor's slot. */
  const left = (kp: KeepingPlace, ctx: Reads) => ctx.wall.kept(kp.room, kp.thing).length;
  /** What is in it to hear: everything resting there, the keeper's example too. */
  const inside = (kp: KeepingPlace, ctx: Reads) => left(kp, ctx) + (kp.keeps.example ? 1 : 0);
  const sound = (kp: KeepingPlace, n: number) => {
    const s = kp.keeps.shake;
    if (!s) return n ? "Something is inside." : "It sounds empty.";
    return n === 0 ? s.empty : n === 1 ? s.one : n >= kp.keeps.cap ? s.full : s.few;
  };
  /** Where the actor is for an act here: standing at this keeping place, or why not. */
  const standingAt = (actor: View, kp: KeepingPlace | null): string | null => {
    if (!kp) return "there's no keeping place like that";
    if (roomOf(actor) !== kp.room || !actor.place || !kp.at.includes(actor.place)) {
      // Where your feet need to go, in the walk's own words ("Come to the picnic table first" would have told the caller).
      const where = kp.atNames?.[0];
      return where ? `You'd have to be ${where.charAt(0).toLowerCase()}${where.slice(1)} to reach it.` : `come to ${kp.name.toLowerCase()} first`;
    }
    return null;
  };
  const leave: Verb = {
    seen: "acts",
    requireSeen: true,
    run(actor, raw, ctx) {
      const args = fields(raw), kp = placeOf(args.id, ctx), away = standingAt(actor, kp);
      if (away) return { ok: false, why: away };
      if (kp!.retired) return { ok: false, why: RETIRED };
      const form = text(args.form, FORM_MAX), words = text(args.words, WORDS_MAX);
      if (!form) return { ok: false, why: `say what it is, in a few words (up to ${FORM_MAX} characters)` };
      if (words === false) return { ok: false, why: `what it holds is up to ${WORDS_MAX} characters, or nothing: a pebble can be just a pebble` };
      if (left(kp!, ctx) >= kp!.keeps.cap) return { ok: false, why: `there's no room for another: ${kp!.keeps.cap} things rest here; one has to be taken first` };
      const piece = ctx.wall.hang({ room: kp!.room, by: actor.id, at: ctx.now, title: null, form, place: kp!.thing, words: words ?? "" });
      return { ok: true, piece, words: typeof kp!.keeps.left === "string" && kp!.keeps.left.trim() ? kp!.keeps.left.trim() : "You leave it." };
    },
  };
  /** Take or replace: one of a visitor's things resting here, never the example. */
  const handled = (actor: View, raw: Record<string, unknown>, ctx: Parameters<Verb["run"]>[2], makerOnly: boolean) => {
    const args = fields(raw), kp = placeOf(args.id, ctx), away = standingAt(actor, kp);
    if (away) return { ok: false as const, why: away };
    if (args.piece === exampleKey(kp!)) return { ok: false as const, why: "that one is the keeper's, and stays" };
    const id = typeof args.piece === "number" ? args.piece : Number(args.piece);
    const p = Number.isInteger(id) ? ctx.wall.piece(id) : null;
    if (!p || p.room !== kp!.room || p.place !== kp!.thing || p.taken_at !== null) return { ok: false as const, why: `there's nothing like that here: look at ${kp!.name.toLowerCase()} again` };
    if (makerOnly ? p.by !== actor.id : !mayTake(p, actor.id, ctx.keepersOf(kp!.room), ctx.humans())) return { ok: false as const, why: makerOnly ? "only whoever left it can change it" : "that one is its maker's to take, or the room's keeper's" };
    return { ok: true as const, p, args };
  };
  const take: Verb = {
    seen: "acts",
    requireSeen: true,
    run(actor, raw, ctx) {
      const h = handled(actor, raw, ctx, false);
      if (!h.ok) return h;
      ctx.wall.take(h.p.id, { at: ctx.now }); // when, never who
      return { ok: true, piece: h.p.id, words: "You take it. The house keeps that it rested here." };
    },
  };
  const replace: Verb = {
    seen: "acts",
    requireSeen: true,
    run(actor, raw, ctx) {
      const h = handled(actor, raw, ctx, true);
      if (!h.ok) return h;
      const words = h.args.words === undefined ? h.p.words : text(h.args.words, WORDS_MAX), form = h.args.form === undefined ? h.p.form : text(h.args.form, FORM_MAX);
      if (words === false) return { ok: false, why: `what it holds is up to ${WORDS_MAX} characters, or nothing` };
      if (!form) return { ok: false, why: `say what it is, in a few words (up to ${FORM_MAX} characters)` };
      ctx.wall.replace(h.p.id, { by: actor.id, at: ctx.now, title: null, form, words: words ?? "" });
      return { ok: true, piece: h.p.id, words: "You change it. The house keeps what it was before." };
    },
  };
  /** A shake: a read that records nothing (seen "none", keepAwake false), answered by count in the keeper's words. */
  const shake: Verb = {
    seen: "none",
    keepAwake: false,
    why: "a shake is a read: it writes nothing and tells nobody, so shaking twice is hearing twice",
    run(actor, raw, ctx) {
      const kp = placeOf(fields(raw).id, ctx), away = standingAt(actor, kp);
      if (away) return { ok: false, why: away };
      if (!kp!.keeps.shut) return { ok: false, why: "it's open: look, and you'll see what's there" };
      return { ok: true, words: sound(kp!, inside(kp!, ctx)) };
    },
  };
  /** Opening a shut place: a read (seen none, keepAwake false) that answers with what rests inside by form, as a closer look naming
   *  it does, so a door that offers "open" can do it. Nothing records that it was opened, or by whom. */
  const openIt: Verb = {
    seen: "none",
    keepAwake: false,
    why: "opening is a read: it writes nothing and tells nobody, so opening twice is looking twice",
    run(actor, raw, ctx) {
      const kp = placeOf(fields(raw).id, ctx), away = standingAt(actor, kp);
      if (away) return { ok: false, why: away };
      if (!kp!.keeps.shut) return { ok: false, why: "it's open: look, and you'll see what's there" }; // offered only on a shut place
      const ex = kp!.keeps.example, theirs = ctx.wall.kept(kp!.room, kp!.thing);
      const things = [...(ex ? [{ key: exampleKey(kp!), form: ex.form }] : []), ...theirs.map((p) => ({ key: String(p.id), form: p.form!, first_at: p.first_at }))];
      return { ok: true, things, ...(theirs.length || kp!.retired ? {} : { invitation: kp!.keeps.invitation }), words: things.length ? `You open it: ${things.map((t) => t.form).join("; ")}.` : "You open it. It's empty." };
    },
  };
  /** What you see standing at an open place once someone has left something: the things themselves, by what they are, never by whose.
   *  A stacked place (the cairn) reads like the pile it is: the keeper's own first, then each one laid on in turn, the last on top. */
  const sight = (kp: KeepingPlace, theirs: WallPiece[]): string | undefined => {
    if (kp.keeps.shut || !theirs.length) return undefined; // an untouched place says what its keeper wrote
    const forms = [...(kp.keeps.example ? [kp.keeps.example.form] : []), ...theirs.map((p) => p.form!)];
    if (!kp.keeps.stacked) {
      // The keeper says where things lie (`on`: "Tied to the lantern post"), and the things are named the way you'd list them aloud;
      // a list whose things have commas of their own takes semicolons, so each one stays whole.
      if (!kp.keeps.on?.trim()) return `Resting here: ${forms.join("; ")}.`; // as it was, where the keeper wrote no on
      const sep = forms.some((f) => f.includes(",")) ? "; " : ", ";
      const list = forms.length === 1 ? forms[0] : `${forms.slice(0, -1).join(sep)}${sep.trim() === ";" ? ";" : ""} and ${forms.at(-1)}`;
      return `${kp.keeps.on.trim()}: ${list}.`;
    }
    if (forms.length === 1) return `On the pile, the last one laid: ${forms[0]}.`;
    return `Laid on the old stones, one on another: ${forms.slice(0, -1).join(", then ")}, and on top, ${forms.at(-1)}.`;
  };
  /** Where the house now declares it: a house opened before a keeper wrote `at` (or moved it) still has the row where it was seeded,
   *  so its first wake moves it to the declared place (on an upgraded house). Its things are wall rows and never move. */
  const declared = (kp: KeepingPlace) => ({ room: kp.room, place: kp.at[0]! });
  const misplaced = (e: View) => { const kp = placeOf(e.id); return !!kp && (e.room !== kp.room || e.place !== kp.at[0]); };
  return {
    kind: "kept",
    startupWake: (e, now) => (misplaced(e) ? now : undefined),
    onWake(e, ctx) { const kp = placeOf(e.id); if (kp && misplaced(e)) ctx.move(e.id, declared(kp)); },
    describe(e, viewer, ctx) {
      const kp = placeOf(e.id);
      if (!kp || viewer.room !== kp.room || !kp.at.includes(viewer.place)) return undefined;
      return sight(kp, ctx.wall.kept(kp.room, kp.thing));
    },
    seeds: () => [...all().entries()].map(([id, p]) => ({ id, room: p.room, place: p.at[0]!, data: {} })),
    share(e, viewer, ctx) {
      const kp = placeOf(e.id);
      if (!kp || viewer.room !== kp.room) return undefined;
      const k = kp.keeps, ex = k.example, theirs = ctx.wall.kept(kp.room, kp.thing);
      if (kp.retired && !theirs.length) return undefined; // retired and empty: gone from the room
      const at = kp.at.includes(viewer.place), close = at && viewer.closer === true;
      const head = { keeping: kp.thing, name: kp.name, ...(at && k.ask ? { ask: k.ask } : {}) };
      if (!at) {
        if (k.shut) return undefined; // a shut place says nothing from across the room
        // Only from where the room's walk can see it: the Commons' porch is in the room but doesn't see the rail.
        if (kp.seenFrom && !kp.seenFrom.includes(viewer.place)) return undefined;
        // Nor does one whose keeper gave no tell: the tell is the keeper's word for what can be seen from away, and a sprig on the
        // ridge's boulder can't be seen from the wash, nor a chestnut on the stairs' sill from the ground floor.
        if (!ex?.tell) return undefined;
        const keys = [...(ex ? [exampleKey(kp)] : []), ...theirs.map((p) => String(p.id))];
        const where = kp.atNames?.[0];
        return { state: { ...head, held: keys.length > 0, keys, ...(ex?.tell ? { tell: ex.tell } : {}), ...(where ? { reach: `${where.charAt(0).toLowerCase()}${where.slice(1)}` } : {}) }, acts: [] };
      }
      const full = left(kp, ctx) >= k.cap;
      const forms = [...(ex ? [{ key: exampleKey(kp), form: ex.form }] : []), ...theirs.map((p) => ({ key: String(p.id), form: p.form!, first_at: p.first_at }))];
      const item = close && typeof viewer.item === "string" ? viewer.item : null;
      const inHand = item === null ? undefined
        : item === exampleKey(kp) ? (ex ? Object.fromEntries(Object.entries({ key: item, ...ex, tell: undefined }).filter(([, v]) => v !== undefined)) : undefined)
        : (() => { const p = theirs.find((t) => String(t.id) === item); return p ? { key: item, form: p.form, ...(p.words ? { words: p.words } : {}), by: p.by, authorLabel: ctx.displayName?.(p.by) ?? p.by, first_at: p.first_at, at: p.at, rev: p.rev } : undefined; })();
      // A shut place, unopened, reads the same whatever is in it: no invitation, no forms, and the same three acts; what is
      // inside, and what can be done with it, come when it is opened (a closer look naming it). A leave into a full one is refused then.
      // Its menu is the same whatever is inside: each act refuses for itself when there is nothing it could reach (the
      // door's things.act checks this menu, so take and replace have to be on it for a visitor to reach their own thing).
      if (k.shut && !close) return kp.retired ? { state: { ...head, shut: true, retired: RETIRED }, acts: ["shake", "open", "take", "replace"] } : { state: { ...head, shut: true, how: k.how }, acts: ["shake", "open", "leave", "take", "replace"] };
      // Take and change are offered to someone they'd reach something for: change, only what they left; take, that, or anything here if
      // the room or the house is theirs. Someone else's pebble alone puts neither in a visitor's list.
      const keepers = ctx.keepersOf(kp.room), humans = ctx.humans();
      const acts = [...(full || kp.retired ? [] : ["leave"]), ...(theirs.some((p) => mayTake(p, viewer.who, keepers, humans)) ? ["take"] : []),
        ...(theirs.some((p) => p.by === viewer.who) ? ["replace"] : [])];
      return {
        state: {
          ...head,
          ...(k.shut ? { shut: true } : {}),
          ...(kp.retired ? { retired: RETIRED } : { how: k.how }),
          things: forms,
          ...(theirs.length ? {} : { invitation: k.invitation }),
          ...(inHand ? { item: inHand } : {}),
        },
        acts,
      };
    },
    verbs: { "kept.leave": leave, "kept.take": take, "kept.replace": replace, "kept.shake": shake, "kept.open": openIt },
    // The page's buttons, in words (at the dory: "Shake Dory boat"). They sit in one flat list beside other things' acts,
    // so each names its thing ({name}, which the page fills in: two keeping places can be in reach at once), unless the keeper wrote the button (`ask`); take and replace reach only what you left yourself.
    say: { leave: "Leave something at {name}", take: "Take back what you left at {name}", replace: "Change what you left at {name}", shake: "Give {name} a shake", open: "Open {name}" },
  };
}

/** The house's keeping places: the walks and the things of the base house the world opened (COMMONS_BASE_HOUSE,
 *  which daemon-world sets for the bundled kinds; interaction/base-house.ts); unbundled, as tests import it, this checkout's own. */
export default keptKind(() => {
  const house = baseHouse();
  return keepingPlacesFrom(house.things, house.walks);
});
