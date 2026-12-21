import type { State } from "../../../interaction/boat-laws.ts";
import type { DeckCall } from "./standing.ts";

/** The call a rider still owes, not a replay of hull movements. Stable across other people's pulls.
 * Only an opaque equality key and two counts cross to the talk. No names of other riders or route. */
export function deckCall(s: State, who: string): DeckCall | undefined {
  const leg = s.leg, k = leg?.stroke;
  if (leg && k && !k.shipped.includes(who) && !k.pulled.includes(who) && k.done < k.of) {
    const key = Bun.hash(JSON.stringify([leg.edge, leg.started_ms, !!leg.back, k.done])).toString(16);
    return { key, stroke: k.done + 1, total: k.of };
  }
  if (!leg && s.arrived && !s.alongside && !s.tied && s.helm?.by === who) {
    const key = Bun.hash(JSON.stringify([s.arrived.ms, s.arrived.place, s.helm.since])).toString(16);
    return { key, stroke: 0, total: 0 };
  }
}
