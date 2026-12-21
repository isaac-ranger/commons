/**
 * One name to one live thing, for a closer look ("a shared resolver in interaction/ that both doors call before
 * asking the world ... Two doors mapping names separately is how the page and the agent drift apart"). A visitor may ask by the
 * thing's live id (noticeboard), the room's word for it (fire, which is living-fire), its fixture's id or name, its record's id or name
 * (The household noticeboard), or the place it stands at (board). The answer is one live id, or null when the name fits none or more
 * than one thing in view, so the world is never asked to look closely at a guess. The world's closerNames keeps taking ids.
 */
import { baseHouseOf } from "./base-house.ts";
import { join } from "node:path";
import { allThings } from "./things.ts";
import { readWalkFixtures } from "./walks.ts";

export type LiveThing = { id: string; kind: string; at?: { room?: string | null; place: string | null }; state?: Record<string, unknown> };
/** A name as a visitor might write it, made comparable: case, a leading "the", spaces and hyphens. */
export const norm = (s: string) => s.trim().toLowerCase().replace(/^the\s+/, "").replace(/[\s_-]+/g, "-");

export function resolveCloser(o: { walks: string; room: string; asked: string; live: LiveThing[]; things?: string }): string | null {
  const asked = o.asked.trim(), n = norm(asked);
  if (!n) return null;
  const live = new Map(o.live.map((t) => [t.id, t]));
  if (live.has(asked)) return asked;
  const hits = new Set<string>();
  const add = (id: unknown) => { if (typeof id === "string" && live.has(id)) hits.add(id); };
  // The live things themselves: the room's word for one (living-fire), its kind, the place it stands at.
  for (const t of o.live) {
    if (t.id === `${o.room}-${n}` || norm(t.kind) === n || (t.at?.place && norm(t.at.place) === n)) hits.add(t.id);
  }
  // The house's records in this room: by short id or name, each to the live thing it lives as (or is).
  const records = allThings({ base: o.things ?? baseHouseOf(o.walks).things }).things as any[];
  const liveOf = (r: any) => { add(r?.lives_as); add(r?.id); add(typeof r?.id === "string" ? r.id.replace("/", "-") : null); };
  for (const r of records) {
    if (typeof r?.id !== "string" || !r.id.startsWith(`${o.room}/`)) continue;
    if (r.id === asked || norm(r.id.slice(o.room.length + 1)) === n || (typeof r.name === "string" && norm(r.name) === n)) liveOf(r);
  }
  // The room's fixtures (base export, base walk, household overlay): by id or name, to the record they name or the live thing of their id.
  const fixtures: any[] = readWalkFixtures(o.walks, o.room);
  const byId = new Map(records.map((r: any) => [r.id, r]));
  for (const f of fixtures) {
    if (typeof f?.id !== "string") continue;
    if (norm(f.id) !== n && !(typeof f.name === "string" && norm(f.name) === n)) continue;
    add(f.id); add(`${o.room}-${f.id}`);
    for (const k of [f.thing, ...(Array.isArray(f.things) ? f.things : [])]) if (typeof k === "string") liveOf(byId.get(k) ?? byId.get(`${o.room}/${k}`));
    liveOf(byId.get(`${o.room}/${f.id}`));
  }
  if (!hits.size) {
    for (const t of o.live) {
      if (typeof t.state?.name === "string" && norm(t.state.name) === n) hits.add(t.id);
    }
  }
  return hits.size === 1 ? [...hits][0]! : null;
}
