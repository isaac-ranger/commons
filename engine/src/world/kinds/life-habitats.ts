/**
 * The brook's first small living layer, on the world's existing clock.
 * Pattern: one host-owned row, one common calendar batch, no tending round.
 * Garden history stays in its existing row. Bank words remain a separate layer.
 */
import type { Ctx, Kind } from "../core.ts";
import { advanceLife, initialLife, isLifeHub, joinHabitat, LIFE_WAKE_MS,
  type Joining, type LifeHub, type RunCalendar } from "../../../../interaction/life-habitats.ts";
import { coveHabitat } from "../../../../interaction/cove-life.ts";
import { initialEastFieldHabitat } from "../../../../interaction/field-life.ts";

import { inflowHabitat, outdoorLifeWithInflow } from "../../../../interaction/inflow-life.ts";
import type { MaterialEdge } from "../../../../interaction/material-edges.ts";

export const LIFE_ID = "outdoor-life";
export const LIFE_KIND = "life-habitats";

/** Internal snapshot for the bank/perception layer; no public raw-state verb. */
export function habitatSnapshot(ctx: Pick<Ctx, "entity">, id: string) {
  const entity = ctx.entity(LIFE_ID);
  if (entity.kind !== LIFE_KIND || !isLifeHub(entity.data.life)) return null;
  const life = entity.data.life;
  const habitat = life.habitats.find(h => h.id === id);
  return habitat ? structuredClone({ id, state: habitat.state, asOf: life.asOf,
    failure: life.failure, exported: life.exports[id] ?? {} }) : null;
}

export function lifeHabitatKind(options: { initial?: LifeHub; ensure?: Joining[]; run?: RunCalendar } = {}): Kind {
  const ensure = options.ensure ?? [];
  const configured = options.initial?.connections ?? [];
  const missingFrom = (life: LifeHub) => ({
    habitats: ensure.filter(h => !life.habitats.some(old => old.id === h.id)),
    connections: configured.filter(e => !life.connections?.some(old =>
      old.from === e.from && old.output === e.output && old.to === e.to && old.input === e.input && old.unit === e.unit)),
  });
  return {
    kind: LIFE_KIND,
    seeds: () => [{ id: LIFE_ID, room: "grounds", place: null,
      data: { life: structuredClone(options.initial ?? initialLife()) } }],
    ...(ensure.length || configured.length ? {
      startupWake(e, now) {
        if (!isLifeHub(e.data.life)) return null;
        const missing = missingFrom(e.data.life);
        return missing.habitats.length || missing.connections.length ? now : null;
      },
    } : {}),
    nextWake(e, now) {
      if (!isLifeHub(e.data.life)) throw new Error("invalid persisted outdoor life");
      return e.data.life.attemptedAt === null ? now : e.data.life.attemptedAt + LIFE_WAKE_MS;
    },
    onWake(e, ctx) {
      let life: LifeHub = e.data.life;
      const missing = missingFrom(life);
      if (missing.habitats.length || missing.connections.length) {
        // A habitat that comes with its own instant (the lake's cove, from the lake's save) is first brought up to the hub's,
        // alone; one that can't be yet stays out until a later wake, and so does an edge that would name it.
        const joined = missing.habitats.map(h => joinHabitat(h, life.asOf, options.run)).filter(j => j !== null);
        life = { ...life, habitats: [...life.habitats, ...joined.map(j => j.habitat)], exports: { ...life.exports,
          ...Object.fromEntries(joined.filter(j => Object.keys(j.exports).length).map(j => [j.habitat.id, j.exports])) } };
        const here = new Set(life.habitats.map(h => h.id));
        const ready = missing.connections.filter(edge => here.has(edge.from) && here.has(edge.to));
        if (ready.length) {
          const activate = (edge: MaterialEdge) => ({ ...edge, since: Math.max(ctx.now, edge.since ?? 0) });
          life.connections = [...(life.connections ?? []), ...ready.map(activate)];
        }
        // An installed connection never replays material exported before installation.
        if (life.attemptedAt !== null && ctx.now < life.attemptedAt + LIFE_WAKE_MS) {
          ctx.set({ life });
          return;
        }
      }
      const next = advanceLife(life, ctx.now, options.run);
      ctx.set({ life: next }); // row data, clock and exports commit in runKind's one transaction
    },
  };
}

export default lifeHabitatKind({
  initial: outdoorLifeWithInflow(),
  ensure: [initialEastFieldHabitat(), inflowHabitat(), coveHabitat()],   // the lake's cove, on the world's calendar
});
