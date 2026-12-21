import { declaredEdges } from "./life-calendar.ts";
import type { Habitat } from "./life-habitats.ts";

/** A whole exported quantity goes to one input. Calendar rules carry amounts, so ports joined at an input must agree on their unit. */
export type MaterialEdge = {from: string; output: string; to: string; input: string; unit: string; since?: number};

export function materialLayers(habitats: Habitat[], edges: readonly MaterialEdge[]): Habitat[][] {
  if (!edges.length) return [habitats];
  const byId = new Map(habitats.map(h => [h.id, h]));
  const used = new Set<string>(), units = new Map<string, string>();
  const parents = new Map(habitats.map(h => [h.id, new Set<string>()]));
  for (const e of edges) {
    const source = byId.get(e?.from), sink = byId.get(e?.to);
    if (!source || !sink || typeof e.unit !== "string" || !e.unit.trim() ||
        (e.since !== undefined && (!Number.isFinite(e.since) || e.since < 0)))
      throw new Error("invalid material edge");
    if (!declaredEdges(source.desc).has(e.output)) throw new Error("undeclared material output: " + e.output);
    const stores = Object.values(sink.desc.kinds).filter(k => k.is === "store" && k.supplied_by === e.input);
    if (typeof e.input !== "string" || !e.input || stores.length !== 1)
      throw new Error("material input needs one supplied store: " + e.input);
    const port = JSON.stringify([e.from,e.output]), inlet = JSON.stringify([e.to,e.input]);
    if (used.has(port)) throw new Error("material output routed twice: " + port);
    if (units.has(inlet) && units.get(inlet) !== e.unit) throw new Error("incompatible units at " + inlet);
    used.add(port); units.set(inlet,e.unit);
    parents.get(e.to)!.add(e.from);
  }
  // Independent habitats still run in one calendar call. A downstream batch sees its upstream batch's outputs.
  const layers: Habitat[][] = [];
  let remaining = habitats;
  const done = new Set<string>();
  while (remaining.length) {
    const ready = remaining.filter(h => [...parents.get(h.id)!].every(id => done.has(id)));
    if (!ready.length) throw new Error("material edges form a cycle");
    layers.push(ready);
    for (const h of ready) done.add(h.id);
    remaining = remaining.filter(h => !done.has(h.id));
  }
  return layers;
}
