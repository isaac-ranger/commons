/**
 * The hill's notebook: the tin box wired to the catwalk rail, for whoever made the climb. It's the stones' opposite on purpose: a stone
 * never says whose it is, and a register is nothing but who. It was a plain file any seat could write
 * and the person's page couldn't hear; now the world holds it and the world names who signs. tools/trail.ts is a thin client of these verbs.
 *
 * What's been signed before comes in once, from engine/register-start.json, by the seed: added once, never overwritten.
 */
import { readFileSync } from "node:fs";
import { oneLine } from "../../../../interaction/marks.ts";
import { dayOf, entry, names, NOTE_MAX, notebookWords, SOURCE, type Signature } from "../../../../tools/register-words.ts";
import type { Kind, Verb, View } from "../core.ts";

const ID = "register";
const ROOM = "ridge";
const PLACE = "catwalk";
const signedIn = (e: View) => (e.data?.signed ?? []) as Signature[];
const atTheBox = (actor: View) => actor.room === ROOM && actor.place === PLACE;
const notHere = (actor: View) => ({ ok: false, why: `the tin box is on the catwalk, at the top of the climb, and you're at ${actor.room}/${actor.place}` });

/** start: what's been signed before, or null if it couldn't be read. Then no notebook comes in at all: seeded empty, "added once" would lose the old names for good. */
export function registerKind(o: { start(): unknown[] | null }): Kind {
  const missing = { ok: false, why: "the notebook isn't in the box: the world couldn't read what's been signed, so it won't start a new one over it" };
  const sign: Verb = {
    seen: "acts",
    run(actor, args, ctx) {
      if (!atTheBox(actor)) return notHere(actor);
      if (!ctx.entity(ID).kind) return missing;
      const note = args.input && typeof args.input === "object" ? (args.input as Record<string, unknown>).note : args.note;
      if (note !== undefined && (typeof note !== "string" || note.length > NOTE_MAX || !oneLine(note))) return { ok: false, why: `a note is one line, ${NOTE_MAX} characters at most` };
      const signed = signedIn(ctx.entity(ID));
      const at = new Date(ctx.now).toISOString();
      if (signed.some((s) => s.by === actor.id && dayOf(s.at) === dayOf(at))) return { ok: false, why: `${actor.id} already signed today` };
      const all = [...signed, { by: actor.id, at, ...(note ? { note } : {}) }];
      ctx.update(ID, { signed: all });
      return { ok: true, count: all.length, words: `Signed. The notebook has ${names(all.length)} in it now.` };
    },
  };
  const read: Verb = {
    seen: "none",
    why: "reading a notebook changes nothing in it, so asking twice is only reading it twice",
    run(actor, _args, ctx) {
      if (!atTheBox(actor)) return notHere(actor);
      if (!ctx.entity(ID).kind) return missing;
      const signed = signedIn(ctx.entity(ID));
      return { ok: true, signed, words: signed.length ? signed.map(entry).join("\n") : "No one has signed the register yet." };
    },
  };
  return {
    kind: "register",
    seeds: () => { const signed = o.start(); return signed ? [{ id: ID, room: ROOM, place: PLACE, data: { signed } }] : []; },
    describe(e, viewer) {
      if (viewer.place !== PLACE) return undefined; // the core asks only for this room, so a catwalk elsewhere never gets here
      const signed = signedIn(e);
      return signed.length ? `${notebookWords(signed)} (${SOURCE})` : undefined;
    },
    say: { sign: "Sign the register", read: "Read the register" },
    share(e, viewer, ctx) {
      if (viewer.place !== PLACE) return;
      const signed = signedIn(e);
      const today = dayOf(new Date(ctx.now).toISOString());
      const canSign = !signed.some(s => s.by === viewer.who && dayOf(s.at) === today);
      return {
        state: { name: "The register", maxNote: NOTE_MAX },
        detail: "The tin box holds the summit register. Sign once each day, with an optional note. Read it to see all the names.",
        acts: canSign ? ["read", "sign"] : ["read"],
      };
    },
    // Keep the original trail commands and the ordinary house actions on one rule.
    verbs: { "trail.sign": sign, "trail.read": read, "register.sign": sign, "register.read": read },
  };
}

function startFile(): unknown[] | null {
  const path = process.env.COMMONS_WORLD_REGISTER_START;
  if (!path) return [];
  try {
    const signed = JSON.parse(readFileSync(path, "utf8"));
    if (Array.isArray(signed)) return signed;
    throw new Error("it isn't a list of signatures");
  } catch (e) { console.error(`world: no notebook this boot, the register's start file: ${(e as Error).message}`); return null; }
}

export default registerKind({ start: startFile });
