/**
 * The world, joined inside the keeper (whereabouts-service.ts --attach interaction/world-keeper.ts). The same pieces openStandIn
 * joins for the stand-in, hung on the keeper's one Rules so nothing can walk around them: wear on onStep, air on afterStep, a
 * call told on afterCall. Reach is KeeperReach: a listener is a connection the keeper holds, from the kernel's name.
 *
 * The acts it adds are always for the caller the kernel named, never a name in the request: mark (a stone, or a note, signed
 * or not), found (what's left here and how the ways from here are worn), knock (at a closed door a way from here leads
 * through: the owners who are home hear it; the knocker learns only whose door it is, never who's in). listen is held open,
 * and a new ear is told at once of every call to it that still stands.
 * overview answers only the house's people (overviewFor): where each walker is and whether awake, never what they're doing.
 * come_in is for the house's people alone (comeInFor): asleep, a person is put back at their home with no wear, and it rings like
 * arriving; awake, nothing.
 * The marks file is the keeper's own, written by its account, beside its store and nowhere else: the
 * folder rule that guards the store guards it too, and the keeper checks its folder before it listens (Attached.files).
 */
import { dirname, join } from "node:path";
import { RuledWalker, readWalk, type Rules, type Spot, type Where } from "./whereabouts.ts";
import { StandInMarks, type MarksStore } from "./marks.ts";
import { carryAir, foldTelling, type Reach } from "./reach.ts";
import { KeeperReach } from "./keeper-reach.ts";
import type { Attached } from "./whereabouts-service.ts";

const isWhere = (w: any): w is Where => w && w.at && typeof w.at.room === "string" && typeof w.at.place === "string" && Number.isInteger(w.rev);

/** Who the overview answers when the house names nobody: no one. A house passes its own people (overviewFor), from its household
 *  file. The kernel's name decides, never one in the request. */
export const OVERVIEW_FOR: string[] = [];
/** Who may come in by the front once asleep, when the house names nobody: no one. It is a person's coming and going, which an
 *  agent's body doesn't have. */
export const COME_IN_FOR: string[] = [];

/** marksStore: where the marks are kept, if not a file beside the store (the engine's world.db). reach: who's told, if not
 *  connections the keeper holds (the engine's outbox). */
export function joinWorld(rules: Rules, opts: { marksFile?: string; marksStore?: MarksStore; reach?: Reach & { hold?: KeeperReach["hold"]; closeAll?: () => void }; overviewFor?: string[]; comeInFor?: string[];
  /** false: don't hang the keeper's air (the awake at the two places); the engine tells by its own rule, through the same reach. */
  air?: boolean } = {}) {
  const overviewFor = new Set(opts.overviewFor ?? OVERVIEW_FOR);
  const comeInFor = new Set(opts.comeInFor ?? COME_IN_FOR);
  const noGround = (at: Spot) => readWalk(rules.walks, at.room)?.places?.[at.place]?.no_ground === true;
  const exposed = (at: Spot) => readWalk(rules.walks, at.room)?.places?.[at.place]?.exposed === true;
  const marksFile = opts.marksFile ?? join(dirname(rules.file), "marks.json");
  const marks = new StandInMarks(opts.marksStore ?? marksFile, { noGround, exposed, authority: "keeper", mode: 0o600 });
  // Telling folds on the keeper's own clock (foldTelling): a looping seat can't spend another's turns.
  const reach = foldTelling(opts.reach ?? new KeeperReach(), { now: rules.now });
  marks.listenTo(rules);
  if (opts.air !== false) carryAir(rules, reach);
  rules.afterCall((c) => { reach.tell(c.recipient, { kind: "called", who: c.caller }, { until: Date.parse(c.expires) }); }); // a call's fold ends with it
  const as = (name: string) => new RuledWalker(name, true, rules);
  const attached: Attached = {
    files: opts.marksStore ? [] : [marksFile],
    close: () => reach.closeAll?.(),
    ops: {
      mark: (name, req) => {
        const r = req?.kind === "tend" ? marks.tend(as(name))
          : marks.leave(as(name), req?.kind === "stone" ? { kind: "stone" } : { kind: "note", words: String(req?.words ?? ""), signed: !!req?.signed });
        if (r.ok) { const w = rules.where(name); if (w) rules.notice(name, w); } // leaving a mark is an act: it keeps you awake
        return r;
      },
      found: (name) => marks.found(as(name)),
      overview: (name) => overviewFor.has(name)
        ? { ok: true, walkers: rules.everyone() }
        : { ok: false, why: "the overview is for the household's humans: you learn who's somewhere by being there" },
      come_in: (name) => {
        // A guest comes in from outside: that is what a guest is (whereabouts.ts). Someone who lives here moves only by steps and
        // calls, but for the names the keeper is told.
        if (!comeInFor.has(name) && !rules.isGuest(name)) return { ok: false, why: "only a step moves you: there's no coming in from nowhere" };
        const r = rules.comeIn(name);
        return r.ok ? { ok: true } : r;
      },
      knock: (name, req) => {
        if (!isWhere(req?.from)) return { ok: false, why: "knock needs from (a where)" };
        const r = rules.knock(name, req.from);
        if (!r.ok) return r;
        for (const owner of r.owners) reach.tell(owner, { kind: "knock", who: name });
        return { ok: true, room: r.room }; // never who's home: that's theirs to answer
      },
    },
    holds: {
      listen: (name, sock) => {
        if (!reach.hold) { sock.end(`${JSON.stringify({ ok: false, why: "this world tells its listeners another way" })}\n`); return; }
        reach.hold(name, sock);
        sock.write(`${JSON.stringify({ ok: true, listening: true })}\n`);
        // A call that still stands reaches a new ear at once: a seat whose shim was down, or that just
        // restarted, is told now, not at its next walk. Straight down this connection, not through reach: ears already held
        // were told when the call was made, and nothing that folds tells by name can swallow it.
        // One line a caller, however many calls of theirs stand (50 calls rang 50 lines at once).
        for (const who of new Set(rules.calls(name).map((c) => c.caller))) sock.write(`${JSON.stringify({ kind: "called", who })}\n`);
      },
    },
  };
  return { marks, reach, attached };
}

export default function attach(rules: Rules): Attached {
  return joinWorld(rules).attached;
}
