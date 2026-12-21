/**
 * The keeping places the base has shipped (base/kept-places.json; the human behind this repository: "updates don't ruin
 * whatever customization was built"). What a household leaves in a keeping place is theirs and lived; the place itself is the
 * base's, and a later release may take it out. So the base keeps a list of every keeping place it has ever shipped, with where it
 * stood, and a place on the list that no record declares any more is retired, never deleted: it stops inviting and shows no
 * example, and it goes on standing, opening and giving back wherever something still rests in it. Empty, it is gone from the room
 * (engine/src/world/kinds/kept.ts reads this).
 *
 * The list is stamped at a release that leaves this house and is empty until the first one, so until
 * then the base can still move its own things about. No id ever leaves it. It never reads a household: the base is built with no
 * household in view, so a rule that read one couldn't run where it matters.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readWalk } from "./walks.ts";

/** One shipped keeping place as it last stood: its room, the thing it is, that thing's name, the walk places a hand reached it from
 *  (and their names, for a refusal that says where to stand), its `keeps`, and the day it was first stamped. */
export type ShippedPlace = { room: string; thing: string; name: string; at: string[]; atNames?: string[]; keeps: Record<string, unknown>; since: string };

/** The list's file, beside the base's things file. */
export const shippedFile = (things: string) => join(dirname(things), "kept-places.json");

/** The list as it is on disk. No file: nothing stamped yet, which is a first release's honest state. A file that is there and
 *  can't be read as the list is `damaged`, with why: it is the only record of the places the base has retired, so a release must
 *  stop on it and nothing may be written over it (two bytes cut off the end, and a stamp rewrote it empty). */
export function readShipped(things: string): { places: Record<string, ShippedPlace>; damaged: string | null } {
  const f = shippedFile(things);
  if (!existsSync(f)) return { places: {}, damaged: null };
  const damaged = (why: string) => ({ places: {}, damaged: `${f} can't be read as the list of shipped keeping places (${why}). It is the only record of the places the base has retired, so nothing is written over it: put it right by hand, from the last release.` });
  let doc: any;
  try { doc = JSON.parse(readFileSync(f, "utf8")); } catch (e) { return damaged((e as Error).message); }
  const places = doc?.places;
  if (!places || typeof places !== "object" || Array.isArray(places)) return damaged("it has no `places`, by id");
  return { places, damaged: null };
}

/** Every keeping place the base has shipped, by id (`<room>/<thing>`). No file, or nothing stamped yet: none. A damaged list is
 *  said aloud, because without it a retired place can't stand and what rests in it can't be reached. */
export function shippedPlaces(things: string): Record<string, ShippedPlace> {
  const r = readShipped(things);
  if (r.damaged) console.error(`${r.damaged} Until then a retired place won't stand.`);
  return r.places;
}

/** Why this base can't go out: each shipped keeping place that nobody could stand at any more. Taking a place's record out is
 *  not one of these: that is how a place is retired, and it stands on from the list. Dropping its room is, and so is dropping
 *  every walk place a hand reached it from. */
export function shippedFaults(things: string, walks: string): string[] {
  const out: string[] = [], list = readShipped(things);
  if (list.damaged) return [list.damaged]; // a list that can't be read can clear nothing, so it is the one fault said
  for (const [id, s] of Object.entries(list.places)) {
    const what = `${s.name} (${id}) has been a keeping place since ${s.since}`;
    // The base's walks alone, through the house's one walk reader: a household that carries the room in its own walks can't
    // clear a base that dropped it, since the base goes out to houses that have no such layer.
    const walk = readWalk(walks, s.room, { household: null });
    if (!walk && existsSync(join(walks, `${s.room}.json`))) { out.push(`${what}, and its room's walk (${join(walks, `${s.room}.json`)}) can't be read.`); continue; }
    if (!walk) { out.push(`${what}, and its room, ${s.room}, has no walk any more: whatever a household left there could never be reached. A room that held a shipped keeping place stays.`); continue; }
    const places = Object.keys(walk.places ?? {});
    if (!s.at.some((p) => places.includes(p))) out.push(`${what}, and none of the places a hand reached it from (${s.at.join(", ")}) is left in ${s.room}'s walk: whatever a household left there could never be reached. Keep one of them.`);
  }
  return out;
}
