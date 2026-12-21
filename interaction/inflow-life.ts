import { initialOutdoorLifeWithField } from "./field-life.ts";
import type { Habitat, LifeHub } from "./life-habitats.ts";
import type { MaterialEdge } from "./material-edges.ts";

export const INFLOW_ID = "lake-inflow";
export const brookToInflow: MaterialEdge = {
  from: "brook-north-run", output: "downstream", to: INFLOW_ID, input: "leaf_litter", unit: "g",
};

/** Leaf material in grams that has arrived at the Inflow. Retained until an onward fate is modelled. */
export function inflowHabitat(): Habitat {
  return {
    id: INFLOW_ID, desc: { name: "the lake's Inflow", kinds: { detritus: { is: "store", supplied_by: "leaf_litter" } } },
    state: { v: 1, days: 0, kinds: { detritus: { amount: 0, unripe: 0 } } }, inputsPerDay: {},
  };
}

export function outdoorLifeWithInflow(): LifeHub {
  const life = initialOutdoorLifeWithField();
  life.habitats.push(inflowHabitat());
  life.connections = [structuredClone(brookToInflow)];
  return life;
}
