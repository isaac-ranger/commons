// The cedar board between the east windows. Each sheet stays in its own place on the board.
//
// The board is how the Commons draws its wall (room memory, piece 2; docs/room-memory.md, ruled 11-25): its cards are the Commons'
// wall pieces, each keeping its slot, kept in the world's wall table with every other room's, never in this row. A visitor reads
// the board byte-same as before the move (engine/test/world-board-wall.test.ts pins it). A world written before the move keeps its
// cards in this row's data.cards: they read the same, and the board's wake at opening moves them onto the wall, slot, writer and
// date kept. Pinning moves any still here first, so none is ever lost.
import { eventStamp, homeZone } from "../../../../interaction/house-clock.ts";
import type { Ctx, Kind, View } from "../core.ts";

const BOARD = "noticeboard";
const ROOM = "commons";
const PLACE = "board";
/** Words for a new household's first blank board. */
export const INVITATION = "Is there something you’d like to find here again? Choose a blank card, give it a title and pin a few words under it.";
const SLOTS = 9;

type Card = {
  id: string;
  slot: number;
  author: string;
  title: string;
  words: string;
  at: string;
  room: string;
  place: string;
  audience: "at-board";
  /** The wall piece this card is, and which writing of it (a card taken and re-pinned in its slot is another card, even
   *  with the same words at the same moment). A card not yet moved from the board's row has neither. */
  piece?: number;
  rev?: number;
};

/** A world written before the move kept its cards in the board's own row. */
const oldCards = (board: View): Card[] => (Array.isArray(board.data.cards) ? board.data.cards : []);

/** The cards on the board: the Commons' wall pieces that have a slot, as the card each was, and any not yet moved from this row. */
function cardsOn(board: View, ctx: Ctx): Card[] {
  const onWall: Card[] = ctx.wall.read(ROOM).filter((p) => typeof p.slot === "number").map((p) => ({
    id: `${BOARD}-${p.slot}`, slot: p.slot!, title: p.title ?? "", words: p.words, author: p.by,
    at: new Date(p.at).toISOString(), room: ROOM, place: PLACE, audience: "at-board", piece: p.id, rev: p.rev,
  }));
  const slots = new Set(onWall.map((c) => c.slot));
  return [...onWall, ...oldCards(board).filter((c) => !slots.has(c.slot))].sort((a, b) => a.slot - b.slot);
}

/** Move every card still in the board's row onto the Commons' wall (writer, date and words kept), so the row's list can be emptied.
 *  A card whose slot is free keeps its slot. One the wall already holds, the same writer, date, title and words, is that card and
 *  isn't hung twice. One that disagrees with the piece in its slot is kept too, on the wall with no slot, so neither signed record
 *  is lost and the board shows what it showed before (an old "Return" and a newer "Hours" in one slot). */
function moveOldCards(board: View, ctx: Ctx): void {
  const old = oldCards(board);
  if (!old.length) return;
  const onWall = ctx.wall.read(ROOM);
  for (const c of old) {
    const at = Date.parse(c.at), inSlot = onWall.find((p) => p.slot === c.slot);
    if (inSlot && inSlot.by === c.author && inSlot.at === at && (inSlot.title ?? "") === c.title && inSlot.words === c.words) continue;
    ctx.wall.hang({ room: ROOM, slot: inSlot ? null : c.slot, by: c.author, at, title: c.title, words: c.words });
  }
}

// The house's clock for a card's date, as the fire and the lighthouse log read it.
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: homeZone(), weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** Pieces the Commons keeps that have no slot (an old card that disagreed with the one in its slot, kept at the move): signed and
 *  dated like any card, read on a closer look at the board, never counted in its nine. */
function keptOff(ctx: Ctx): { title: string; words: string; by: string; at: string; clock: string }[] {
  return ctx.wall.read(ROOM).filter((p) => p.slot === null).map((p) => ({ title: p.title ?? "", words: p.words, by: p.by, at: new Date(p.at).toISOString(), clock: eventStamp(p.at, ctx.now) }));
}

/** The card in a slot, as the wall keeps it (hanging only), after any old card in the board's row has moved. */
function pieceIn(slot: unknown, ctx: Ctx) {
  return typeof slot === "number" && Number.isInteger(slot) ? ctx.wall.read(ROOM).find((p) => p.slot === slot) ?? null : null;
}

function countWords(n: number): string {
  if (n === 0) return "Nine blank cards sit under brass pins.";
  if (n === 1) return "One card carries handwriting. Eight are still blank.";
  if (n === SLOTS) return "All nine cards carry handwriting.";
  return `${n} of the nine cards carry handwriting.`;
}

const noticeboard: Kind = {
  kind: BOARD,
  seeds: () => [{ id: BOARD, room: ROOM, place: PLACE, data: { cards: [] } }],
  /** A world opened with cards still in this row wakes the board at once, to move them onto the wall. */
  startupWake: (board, now) => (oldCards(board).length ? now : undefined),
  onWake(board, ctx) {
    if (!oldCards(board).length) return;
    moveOldCards(board, ctx);
    ctx.set({ cards: [] });
  },
  describe(board, viewer, ctx) {
    if (viewer.place !== PLACE && viewer.place !== "middle") return;
    const cards = cardsOn(board, ctx);
    if (viewer.place === "middle") {
      if (!cards.length) return "Nine pale cards catch the light between the east windows.";
      return "There’s ink on the noticeboard between the east windows. You can read it at the board.";
    }
    if (!cards.length) return countWords(0);
    // Its quiet line names nobody (ruling 5, 11-25): how many cards carry writing and the newest one's title. Whose hand is for a
    // look at the cards themselves.
    // The newest by when it was written. Cards written at the same moment are all newest, named in slot order: the wall doesn't keep
    // which of two writes in one millisecond came last (a replacement keeps its row), so the line doesn't pretend to.
    const last = Math.max(...cards.map((c) => Date.parse(c.at)));
    const newest = cards.filter((c) => Date.parse(c.at) === last).map((c) => `“${c.title}”`);
    const said = newest.length === 1 ? `The newest is ${newest[0]}.` : `The newest, written at the same moment, are ${newest.slice(0, -1).join(", ")} and ${newest.at(-1)}.`;
    return [countWords(cards.length), said, "Read the writing with “look noticeboard”."].join("\n");
  },
  share(board, viewer, ctx) {
    if (viewer.place !== PLACE && viewer.place !== "middle") return;
    const cards = cardsOn(board, ctx);
    const atBoard = viewer.place === PLACE;
    // At the board an ordinary read has the cards' titles and words, unsigned; who wrote each, and what is kept off the board, come
    // with a deliberate closer look naming the board (the same rule as the door's line
    // and the fire).
    const close = atBoard && viewer.closer === true;
    const signed = atBoard ? cards.map(c => close ? { ...c, authorLabel: ctx.displayName?.(c.author) ?? c.author } : (({ author: _a, ...rest }) => rest)(c)) : [];
    const kept = close ? keptOff(ctx) : [];
    const detail = atBoard
      ? [countWords(cards.length), ...signed.map((c: any) => close ? `${c.title}\n${c.words}\n— ${c.authorLabel}` : `${c.title}\n${c.words}`),
         ...(kept.length ? ["Kept off the board:", ...kept.map((k) => `${k.title}\n${k.words}\n— ${ctx.displayName?.(k.by) ?? k.by}, ${dayOf(k.at)}`)] : [])].join("\n\n")
      : "The cards are across the rug on the east wall. Come to the noticeboard to read the writing.";
    return {
      detail,
      keeps: "When the writer leaves, the card stays under its pin with its words, signature and date.",
      state: {
        slots: SLOTS,
        pinned: cards.length,
        blank: SLOTS - cards.length,
        inkedSlots: cards.map(card => card.slot),
        ...(atBoard ? { cards: signed } : {}),
        ...(kept.length ? { kept } : {}),
        // a blank board asks the one standing at it, a card
        ...(atBoard && cards.length === 0 ? { invitation: INVITATION } : {}),
      },
      acts: atBoard ? [...(cards.length < SLOTS ? ["pin"] : []), ...(cards.length ? ["take", "replace"] : [])] : [],
    };
  },
  verbs: {
    // A card's writer replaces its words; its writer, the Commons' keeper or a human of the household takes it down, and the wall
    // keeps it (ruling 4, 11-25; the same hands as any room's wall, kinds/wall.ts).
    "noticeboard.take": {
      seen: "acts",
      requireSeen: true,
      run(actor, args, ctx) {
        if (actor.room !== ROOM || actor.place !== PLACE || args.id !== BOARD) return { ok: false, why: "Come over to the noticeboard to take a card down." };
        const input = (args.input && typeof args.input === "object" && !Array.isArray(args.input) ? args.input : {}) as Record<string, unknown>;
        moveOldCards(ctx.entity(BOARD), ctx);
        const p = pieceIn(input.slot, ctx);
        if (!p) return { ok: false, why: "There's no card in that slot." };
        const humans = ctx.humans();
        if (p.by !== actor.id && !ctx.keepersOf(ROOM).includes(actor.id) && !humans.includes(actor.id)) return { ok: false, why: "That card is its writer's to take down, or the Commons' keeper's." };
        ctx.wall.take(p.id, { at: ctx.now });
        const saved = ctx.update(BOARD, { cards: [] });
        if (!saved.ok) return saved;
        return { ok: true, slot: p.slot, words: "You take the card down. The board keeps that it was there." };
      },
    },
    "noticeboard.replace": {
      seen: "acts",
      requireSeen: true,
      run(actor, args, ctx) {
        if (actor.room !== ROOM || actor.place !== PLACE || args.id !== BOARD) return { ok: false, why: "Come over to the noticeboard to change a card." };
        const input = (args.input && typeof args.input === "object" && !Array.isArray(args.input) ? args.input : {}) as Record<string, unknown>;
        moveOldCards(ctx.entity(BOARD), ctx);
        const p = pieceIn(input.slot, ctx);
        if (!p) return { ok: false, why: "There's no card in that slot." };
        if (p.by !== actor.id) return { ok: false, why: "Only the card's writer can change what it says." };
        const title = input.title === undefined ? p.title ?? "" : input.title;
        if (typeof title !== "string" || !title.trim() || title.length > 100 || /[\r\n]/.test(title)) return { ok: false, why: "Give the card a title on one line, up to 100 characters." };
        if (typeof input.words !== "string" || !input.words.trim() || input.words.length > 2000) return { ok: false, why: "Write something on the card, up to 2000 characters." };
        ctx.wall.replace(p.id, { by: actor.id, at: ctx.now, title: title.trim(), words: input.words.trim() });
        const saved = ctx.update(BOARD, { cards: [] });
        if (!saved.ok) return saved;
        return { ok: true, slot: p.slot, words: "You change what the card says. The board keeps what it said before." };
      },
    },
    "noticeboard.pin": {
      seen: "acts",
      requireSeen: true,
      run(actor, args, ctx) {
        if (actor.room !== ROOM || actor.place !== PLACE || args.id !== BOARD) {
          return { ok: false, why: "Come over to the noticeboard to pin a card." };
        }
        const input = args.input;
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          return { ok: false, why: "Choose a blank card and give it a title and some words." };
        }
        const { slot, title, words } = input as Record<string, unknown>;
        if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > SLOTS) {
          return { ok: false, why: "Choose one of the nine cards." };
        }
        if (typeof title !== "string" || !title.trim() || title.length > 100 || /[\r\n]/.test(title)) {
          return { ok: false, why: "Give the card a title on one line, up to 100 characters." };
        }
        if (typeof words !== "string" || !words.trim() || words.length > 2000) {
          return { ok: false, why: "Write something on the card, up to 2000 characters." };
        }
        const board = ctx.entity(BOARD);
        const cards = cardsOn(board, ctx);
        if (cards.some(c => c.slot === slot)) {
          return { ok: false, why: "Someone has written on that card. Choose a blank one." };
        }
        const card: Card = {
          id: `${BOARD}-${slot}`, slot, title: title.trim(), words: words.trim(), author: actor.id,
          at: new Date(ctx.now).toISOString(), room: ROOM, place: PLACE, audience: "at-board",
        };
        moveOldCards(board, ctx); // none is lost: any card still in the row goes to the wall first
        ctx.wall.hang({ room: ROOM, slot, by: actor.id, at: ctx.now, title: card.title, words: card.words });
        const saved = ctx.update(BOARD, { cards: [] }); // the board's row changes as it did, so whatever watches its rev still sees a pin
        if (!saved.ok) return saved;
        const event = { kind: BOARD, card: card.id, who: actor.id, words: `${ctx.displayName?.(actor.id) ?? actor.id} pinned a card to the noticeboard.` };
        for (const spot of [PLACE, "middle"]) {
          for (const who of ctx.at(ROOM, spot)) {
            if (who !== actor.id) ctx.tell(who, event);
          }
        }
        return { ok: true, card: { ...card, authorLabel: ctx.displayName?.(actor.id) ?? actor.id }, words: "Pinned. Anyone who comes to the board can read it." };
      },
    },
  },
};

export default noticeboard;
