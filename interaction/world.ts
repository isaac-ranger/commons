/**
 * Opening the world: the one place the pieces are joined, so the door and carrying get the same world. Wear and air hang on the
 * world's one mover here. Stand-in for now; the real service does this once, in its own process, and then nothing can walk around it.
 */
import { join } from "node:path";
import { StandInMarks } from "./marks.ts";
import { StandInReach, carryAir } from "./reach.ts";
import { StandInWhereabouts, readWalk, type Spot } from "./whereabouts.ts";

/**
 * Being somewhere is for a resident. A dream or an executor runs under a seat's account, so through the keeper it would be that body,
 * walking and marking and waking it. So every act as yourself asks the host first: WALK_MODE, which only a seat's own launch sets to
 * resident. Unset refuses, so a timer-launched dream can't walk by accident. It's manners, not a wall: whatever a seat starts inherits
 * it, and anyone can type it. Reading the guidebook asks nothing.
 */
export function notResident(): string | null {
  const mode = process.env.WALK_MODE;
  return mode === "resident" ? null : `walking as yourself is for a resident, and the host says you're ${mode ? `"${mode}"` : "nothing yet"} (WALK_MODE). The guidebook is still open: --at.`;
}

/** Anything resting on the stand-in's word says so. */
export const STAMP = "(where you are is kept by a stand-in, unverified: it takes your name on your word)";

export function openStandIn(opts: { root: string; walks: string; now?: () => number }) {
  const worldDir = join(opts.root, "world");
  const world = new StandInWhereabouts(process.env.WHEREABOUTS_FILE ?? join(worldDir, "whereabouts.standin.json"), opts.walks, opts.now ?? Date.now, process.env.WHEREABOUTS_HOMES);
  // Whether a place has ground for a stone is the place's own word, in its walk file.
  const noGround = (at: Spot) => readWalk(opts.walks, at.room)?.places?.[at.place]?.no_ground === true;
  // And whether the weather reaches it (trail-weathering-20261114): the place's own word too.
  const exposed = (at: Spot) => readWalk(opts.walks, at.room)?.places?.[at.place]?.exposed === true;
  const marks = new StandInMarks(process.env.MARKS_FILE ?? join(worldDir, "marks.standin.json"), { noGround, exposed });
  const reach = new StandInReach(process.env.REACH_DIR ?? join(worldDir, "reach.standin"));
  marks.listenTo(world.rules);
  carryAir(world.rules, reach);
  // A call is told from inside the world, the way the keeper will tell it, not by whoever made it.
  world.rules.afterCall((c) => { reach.tell(c.recipient, { kind: "called", who: c.caller }, { until: Date.parse(c.expires) }); });
  return { world, marks, reach };
}
