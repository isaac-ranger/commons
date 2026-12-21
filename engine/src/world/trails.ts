/**
 * The way each body took, so a page can walk an avatar along it instead of jumping it from spot to spot.
 *
 * For each body: `steps`, a count that goes up by one with every step it takes, and `trail`, the last spots it stood on, oldest
 * first, at most TRAIL_MAX. A reader that last saw steps 4 and now sees 7 knows three steps happened, and the trail's last three
 * spots are the way; when more happened than the trail holds, the way is not known and the body is simply at its new spot.
 *
 * Two readers, two answers. The household's overview and the headset get the count and the whole trail (`of`). Someone standing
 * with a body gets only how it crossed the room they share (`near`), and no count.
 *
 * Who and where, and nothing else, by the rule the whereabouts rows were built to (the human behind this repository: "it doesn't hurt to SEE where
 * each sibling is. Just not what they're doing."): no times, and nothing from inside a closed room. While a body's room is closed
 * its trail is empty and its count holds still; stepping out again is a step anyone in the hall could see, and it brings no spot
 * from inside with it.
 *
 * Kept in memory beside the world, never in Rules or the database: it is told the committed world after every commit, as the
 * whereabouts file is (WorldCore's `committed` path). A restart forgets the last few spots and the counts, and nothing else.
 */
import type { Spot } from "../../../interaction/whereabouts.ts";

export const TRAIL_MAX = 8;
export type Trail = { steps: number; trail: Spot[] };
type Seen = { everyone(): { name: string; at: Spot }[]; isClosed(room: string): boolean };
type Body = { at: Spot; shut: boolean; steps: number; trail: Spot[] };

export class Trails {
  private bodies = new Map<string, Body>();
  private begun = false;

  /** The first reading, taken once before anything moves, so the first step has somewhere to have come from. */
  begin(world: Seen): void { if (!this.begun) this.note(world); }

  /** After a commit: where every body stands now. */
  note(world: Seen): void {
    this.begun = true;
    const here = new Set<string>();
    for (const { name, at } of world.everyone()) {
      here.add(name);
      const shut = world.isClosed(at.room), was = this.bodies.get(name);
      if (!was) { this.bodies.set(name, { at: { room: at.room, place: at.place }, shut, steps: 0, trail: [] }); continue; }
      const moved = was.at.room !== at.room || was.at.place !== at.place;
      const steps = was.steps + (moved && !(shut && was.shut) ? 1 : 0);   // a step from closed room to closed room is nobody's to count
      const trail = shut || was.shut ? [] : moved ? [...was.trail, was.at].slice(-TRAIL_MAX) : was.trail;
      this.bodies.set(name, { at: { room: at.room, place: at.place }, shut, steps, trail });
    }
    for (const name of [...this.bodies.keys()]) if (!here.has(name)) this.bodies.delete(name);
  }

  /** What someone standing with this body may know of its way: only how it crossed the room they are both in, the trailing spots
   *  of its trail that are in its own room. Never where in the house it was before, and never its count: a walker learns who's
   *  somewhere by being there (the keeper's own refusal), and how much a body walks is not a companion's to count (in the
   *  first cut, a look's company carried the whole trail to any visitor). */
  near(name: string): Spot[] {
    const b = this.bodies.get(name);
    if (!b) return [];
    let from = b.trail.length;
    while (from > 0 && b.trail[from - 1]!.room === b.at.room) from--;
    return b.trail.slice(from).map((s) => ({ room: s.room, place: s.place }));
  }

  /** A body's count and whole trail, for the household's overview and the headset; a name with no body has neither behind it. */
  of(name: string): Trail {
    const b = this.bodies.get(name);
    return b ? { steps: b.steps, trail: b.trail.map((s) => ({ room: s.room, place: s.place })) } : { steps: 0, trail: [] };
  }
}
