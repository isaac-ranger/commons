/**
 * A copy of this checkout's house with things of the test's own in it.
 *
 * The door's cases about how a thing reads (beside you, all around, a reading, not placed) were first written against the
 * keepers' own things: the garden wall by its id, the trailhead's rain, "today the plan doesn't place it". Each of those is a
 * keeper's to change, and the first keeper's edit would have failed a case that was never about their room (a keeper may give
 * the garden wall an id of its own and mark it along; three keepers have rows to place). So a case brings
 * its own things: records in the book, fixtures in one room's walk file, each listed in view at the places the case names.
 * Only the room's places are borrowed, for somewhere measured to stand.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BaseHouse } from "../../../interaction/base-house.ts";
import { HOUSE, madeHouse, type Book } from "./door-house.ts";

export type OwnFixture = Record<string, unknown> & { id: string };
type Place = { see?: string[]; at?: unknown; position?: unknown };
type Walk = { places: Record<string, Place>; fixtures?: OwnFixture[] | Record<string, Record<string, unknown>> };

const walkOf = (house: BaseHouse, room: string) => JSON.parse(readFileSync(join(house.walks, `${room}.json`), "utf8")) as Walk;

/** Places of a room that the plan has measured, as [id, [x, height, z]], in the walk's own order: somewhere to stand. */
export function measuredPlaces(room: string, n: number): Array<{ id: string; x: number; z: number }> {
  const found = Object.entries(walkOf(HOUSE, room).places)
    .filter(([, p]) => Array.isArray(p.position) && p.position.length === 3 && p.position.every((v) => typeof v === "number"))
    .map(([id, p]) => ({ id, x: (p.position as number[])[0]!, z: (p.position as number[])[2]! }));
  if (found.length < n) throw new Error(`${room} has ${found.length} measured places and the test wants ${n}`);
  return found.slice(0, n);
}

/**
 * This house, copied, with the test's own things in one room.
 *   records     laid into the book of things (ids as `${room}/${id}`)
 *   fixtures    laid into the room's walk file, over any of the same id
 *   see         place -> ids added to what that place lists in view
 *   unmeasured  places whose measured position is taken away
 */
export function ownHouse(room: string, o: { records?: Book["things"]; fixtures?: OwnFixture[]; see?: Record<string, string[]>; unmeasured?: string[] } = {}): BaseHouse {
  const house = madeHouse((b) => { b.things.push(...(o.records ?? [])); });
  const file = join(house.walks, `${room}.json`);
  const doc = walkOf(house, room);
  for (const f of o.fixtures ?? []) {
    if (Array.isArray(doc.fixtures)) {
      const had = doc.fixtures.find((x) => x.id === f.id);
      if (had) Object.assign(had, f); else doc.fixtures.push({ ...f });
    } else {
      const { id, ...rest } = f;
      doc.fixtures = { ...(doc.fixtures ?? {}), [id]: { ...((doc.fixtures ?? {})[id] ?? {}), ...rest } };
    }
  }
  for (const [place, ids] of Object.entries(o.see ?? {})) {
    const p = doc.places[place];
    if (!p) throw new Error(`${room} has no place "${place}"`);
    p.see = [...(p.see ?? []), ...ids.filter((id) => !(p.see ?? []).includes(id))];
  }
  for (const place of o.unmeasured ?? []) { delete doc.places[place]!.at; delete doc.places[place]!.position; }
  writeFileSync(file, JSON.stringify(doc));
  return house;
}
