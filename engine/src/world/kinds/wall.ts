/**
 * A room's wall: its own memory (the human behind this repository: "It is clear to me that something external must remember for you").
 * One entity, seen from every room, that shares the wall
 * of the room you stand in. Its pieces live in the world's own tables through ctx.wall (as the ship's log does), never in this row.
 *
 *   hang     anyone standing in the room: words up to 2000 characters, a title if you like; a wall holds as many as are hung
 *            (the human behind this repository: "The walls were never meant to be small"; it took twelve until then)
 *   take     its author, the room's keeper (its walk's owner) or a human of the household; a taken piece keeps its row, and
 *            when it came down, never who took it (a name with a room and a time nobody signed)
 *   replace  its author alone (the keeper and a human take, never rewrite, so the author's rights never move); the
 *            words before go to the piece's revisions
 *
 * Nothing on a wall is deleted (v2's rule, carried whole). An ordinary read names nobody: how many hang, and the newest one's title
 * and when; a deliberate closer look reads the pieces whole and signed (the maker is for whoever looks).
 * So a wall can grow and its room's arrival stays one line: the human behind this repository, "the data without looking at them was meant to be 'I am
 * here, a memory, if you want it'."
 * The Commons' wall is its noticeboard, which stays byte-same until it folds in on purpose, so this wall leaves it alone.
 */
import { baseHouse } from "../../../../interaction/base-house.ts";
import { allThings } from "../../../../interaction/things.ts";
import type { Kind, Verb, View } from "../core.ts";
import type { WallPiece } from "../store.ts";

export const WALL = "wall";
export const WORDS_MAX = 2000, TITLE_MAX = 120;
/** The room whose wall is drawn as its board (kinds/noticeboard.ts) until the board folds in. */
const BOARD_ROOM = "commons";
/** What a blank wall says to whoever stands in its room: a question from the first blank card, in a wall's terms. */
// For art-memory (the human behind this repository: "Walls for art-memory is good."); what you'd like to find again is a keeping place's question.
export const INVITATION = "This room’s wall is for things worth framing: a drawing, a poem, a few lines you’d hang where you’d see them. Hang one, with a title if you like.";

/** A keeper's own words for what stands in for a wall in their room (a room record's `wall`: { asks, hung }, base/hand/<room>.json),
 *  for a room with no wall to speak of: a trail, a clearing (walking the ridge: "This room's wall" under the conifers).
 *  `asks` is what a blank one says to whoever stands there; `hung` is what you are told when you leave something. */
const wallWords = (room: string): { name?: string; asks?: string; hung?: string } => {
  const w = (allThings({ base: baseHouse().things }).rooms[room] as { wall?: unknown } | undefined)?.wall;
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return w && typeof w === "object" && !Array.isArray(w) ? { name: s((w as any).name), asks: s((w as any).asks), hung: s((w as any).hung) } : {};
};

const firstLinePreview = (words: string, max = 64): string | null => {
  const line = words.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
};

const text = (v: unknown, max: number): string | null | false => (v === undefined || v === null ? null : typeof v === "string" && v.trim() && v.length <= max ? v.trim() : false);
const mayTake = (p: WallPiece, who: string, keepers: string[], humans: string[]) => p.by === who || keepers.includes(who) || humans.includes(who);
const roomOf = (actor: View): string | null => (actor.carried_by ? null : actor.room);
/** A verb's fields, at the top level (a direct call) or in `input` (the ordinary shared-thing act, things.act, as the board reads it). */
const fields = (args: Record<string, unknown>): Record<string, unknown> =>
  args.input && typeof args.input === "object" && !Array.isArray(args.input) ? { ...args, ...(args.input as Record<string, unknown>) } : args;

const hang: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, raw, ctx) {
    const args = fields(raw), room = roomOf(actor);
    if (!room) return { ok: false, why: "you'd have to be standing in a room to hang anything on its wall" };
    if (room === BOARD_ROOM) return { ok: false, why: "the Commons keeps its wall on the noticeboard: pin a card there" };
    const words = text(args.words, WORDS_MAX), title = text(args.title, TITLE_MAX);
    if (!words) return { ok: false, why: `write what to leave with words="..." (optional title="..."), up to ${WORDS_MAX} characters` };
    if (title === false) return { ok: false, why: `a title is one short line, up to ${TITLE_MAX} characters` };
    const piece = ctx.wall.hang({ room, by: actor.id, at: ctx.now, title, words });
    return { ok: true, piece, words: wallWords(room).hung ?? "You hang it on the wall." };
  },
};

/** Take or replace: the piece must hang in the room you're in, and be yours (to replace), or yours, your room's or the household's
 *  (to take). */
function handled(actor: View, raw: Record<string, unknown>, ctx: Parameters<Verb["run"]>[2], authorOnly = false): { ok: false; why: string } | { ok: true; p: WallPiece } {
  const args = fields(raw), room = roomOf(actor), id = typeof args.piece === "number" ? args.piece : Number(args.piece);
  const p = Number.isInteger(id) ? ctx.wall.piece(id) : null;
  // A kept thing (it rests in a keeping place) is its keeping place's to take or change, never the wall's.
  if (!room || !p || p.room !== room || p.taken_at !== null || p.place !== null) return { ok: false, why: "there's no piece like that on this wall: look at the wall again" };
  if (authorOnly ? p.by !== actor.id : !mayTake(p, actor.id, ctx.keepersOf(room), ctx.humans())) return { ok: false, why: authorOnly ? "only its author can change what a piece says" : "that piece is its author's to take down, or the room's keeper's" };
  return { ok: true, p };
}

const take: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, args, ctx) {
    const h = handled(actor, args, ctx);
    if (!h.ok) return h;
    ctx.wall.take(h.p.id, { at: ctx.now }); // when, never who: see store.ts's WallPiece
    return { ok: true, piece: h.p.id, words: "You take it down. The wall keeps that it hung." };
  },
};

const replace: Verb = {
  seen: "acts",
  requireSeen: true,
  run(actor, raw, ctx) {
    const h = handled(actor, raw, ctx, true);
    if (!h.ok) return h;
    const args = fields(raw);
    const words = text(args.words, WORDS_MAX), title = args.title === undefined ? h.p.title : text(args.title, TITLE_MAX);
    if (!words) return { ok: false, why: `write the new words with words="...", up to ${WORDS_MAX} characters` };
    if (title === false) return { ok: false, why: `a title is one short line, up to ${TITLE_MAX} characters` };
    ctx.wall.replace(h.p.id, { by: actor.id, at: ctx.now, title, words });
    return { ok: true, piece: h.p.id, words: "You change what it says. The wall keeps what it said before." };
  },
};

const wall: Kind = {
  kind: "wall",
  seeds: () => [{ id: WALL, room: null, place: null, data: {} }],
  beyondItsRoom: true, // one wall entity, and each room reads its own pieces
  share(_e, viewer, ctx) {
    if (!viewer.room || viewer.room === BOARD_ROOM) return undefined;
    const hung = ctx.wall.read(viewer.room), newest = hung.at(-1);
    const ww = wallWords(viewer.room);
    const keepers = ctx.keepersOf(viewer.room), humans = ctx.humans();
    return {
      state: {
        ...(ww.name ? { name: ww.name } : {}),
        hanging: hung.length,
        // Ordinary walls give only count, newest title, and clock — no words until closer look;
        // named outdoor keeping spots like the island's granite cleft carry a first-line preview for untitled pieces.
        newest: newest
          ? { title: newest.title, ...(ww.name ? { preview: firstLinePreview(newest.words) } : {}), at: newest.at }
          : null,
        // a blank wall asks, in its own terms
        ...(hung.length === 0 ? { invitation: ww.asks ?? INVITATION } : {}),
        ...(viewer.closer ? { pieces: hung.map((p) => ({ id: p.id, title: p.title, words: p.words, by: p.by, at: p.at })) } : {}),
      },
      // Each only where it would reach something: change, a piece of yours; take, that, or any piece if the room or the house is yours.
      acts: ["hang", ...(hung.some((p) => mayTake(p, viewer.who, keepers, humans)) ? ["take"] : []), ...(hung.some((p) => p.by === viewer.who) ? ["replace"] : [])],
    };
  },
  verbs: { "wall.hang": hang, "wall.take": take, "wall.replace": replace },
  // The page's buttons, in words ("Hang Wall"). Take and replace reach only what you hung yourself.
  say: { hang: "Hang something here", take: "Take down what you hung", replace: "Change what you hung" },
};
export default wall;
