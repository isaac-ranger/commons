/**
 * What the world keeps for the lake, told to the lake. The other half of kinds/lake-craft.ts: there the lake writes
 * a file and the world reads it; here the world writes one and the lake reads it (a kind can't hold a
 * connection). Today that is one thing, the cove's slow life (interaction/cove-life.ts): its weed, snails, roach and the pike's
 * hunger as the world's calendar last stepped them. The lake's cove reads it and steps none of it.
 *
 * One row, "lake-kept", looks at the hub once a minute and writes the file whole (tmp, then rename, mode 644) only when the hub's
 * accounted-through instant has moved, so the file's own time is when the world last stepped the cove. A file that has gone
 * missing is written again at the next look, the same state (the row remembered having written it, and a
 * deleted file stayed gone). A hub that fails keeps its
 * instant and nothing is written: the lake sees numbers growing old, with their age, and never a guess. Nothing comes back by
 * this door.
 *
 * Off unless told which file: COMMONS_WORLD_LAKE_KEPT.
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Ctx, Kind, View } from "../core.ts";
import type { LifeState } from "../../../../interaction/life-calendar.ts";
import { COVE_ID } from "../../../../interaction/cove-life.ts";
import { habitatSnapshot } from "./life-habitats.ts";

export const LAKE_KEPT = "lake-kept";
/** How often it looks at the hub. The hub steps every six hours; the lake hears of a step within this and its own minute. */
export const LOOK_MS = 60_000;

export type Kept = { v: 1; what: string; written_at: string; cove: { id: string; as_of_ms: number; failure: string | null; state: LifeState } };

/** The file's whole text for a cove as the hub holds it. */
export function keptText(cove: { state: LifeState; asOf: number; failure: string | null }, now: number): string {
  const kept: Kept = { v: 1, what: "what the house's world keeps for the lake: the Brow cove's slow life, as the world's calendar last stepped it",
    written_at: new Date(now).toISOString(), cove: { id: COVE_ID, as_of_ms: cove.asOf, failure: cove.failure, state: cove.state } };
  return JSON.stringify(kept, null, 1) + "\n";
}

export function lakeKeptKind(o: { file(): string | null; write?(path: string, text: string): void; exists?(path: string): boolean }): Kind {
  const exists = o.exists ?? existsSync;
  const write = o.write ?? ((path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, text, { mode: 0o644 });   // a few hundred bytes, when the hub has stepped: four times a day
    renameSync(tmp, path);
  });
  return {
    kind: LAKE_KEPT,
    seeds: () => (o.file() ? [{ id: LAKE_KEPT, room: null, place: null, data: {} }] : []),
    nextWake: (_e: View, now: number) => (o.file() ? now + LOOK_MS : null),
    onWake(e: View, ctx: Ctx) {
      const path = o.file();
      if (!path) return;
      let cove: ReturnType<typeof habitatSnapshot> = null;
      try { cove = habitatSnapshot(ctx, COVE_ID); } catch { return; }   // no hub in this world: nothing to tell
      if (!cove || cove.asOf === null) return;                          // the cove has not joined the hub yet, or its clock has not begun
      if (e.data.wrote_as_of === cove.asOf && e.data.wrote_to === path && exists(path)) return;
      try {
        write(path, keptText({ state: cove.state, asOf: cove.asOf, failure: cove.failure }, ctx.now));
        ctx.set({ wrote_as_of: cove.asOf, wrote_to: path, wrote_at: ctx.now, failed: null });
      } catch (err) {
        // Said once for each different fault, and tried again at the next look.
        const failed = (err as Error).message;
        if (e.data.failed !== failed) ctx.set({ failed, failed_at: ctx.now });
      }
    },
  } as Kind;
}

export default lakeKeptKind({ file: () => process.env.COMMONS_WORLD_LAKE_KEPT || null });
