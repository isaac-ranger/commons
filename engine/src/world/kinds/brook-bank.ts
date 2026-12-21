/** The two north-run bank looks, reading the retained habitat without advancing it. */
import { bankWords, type BankPlace, type BankView } from "../../../../interaction/bank-words.ts";
import { LIFE_WAKE_MS } from "../../../../interaction/life-habitats.ts";
import { sunOverYard } from "../../../../interaction/sun.ts";
import type { Ctx, Kind, View } from "../core.ts";
import { habitatSnapshot } from "./life-habitats.ts";
import { waterBand, watersideReadings } from "./waterside.ts";

/** Two normal wakes; a failed step is unavailable immediately, even inside this bound. */
export const BANK_MAX_AGE_MS = 2 * LIFE_WAKE_MS;
/** The north_run bed area (authored geometry). */
const AREA_M2 = 40;
const PLACES: BankPlace[] = ["spring", "front-footbridge"];
type BankState = { known: false } | ({ known: true; as_of: number } & Omit<BankView, "words">);
type BankReading = { words?: string; state: BankState };

export function brookReading(ctx: Pick<Ctx, "entity" | "now">, place: BankPlace,
    words: typeof bankWords = bankWords): BankReading {
  const unknown: BankReading = { state: { known: false } };
  try {
    const habitat = habitatSnapshot(ctx, "brook-north-run");
    if (!habitat || habitat.failure !== null || habitat.asOf === null
        || ctx.now < habitat.asOf || ctx.now - habitat.asOf > BANK_MAX_AGE_MS) return unknown;
    const { leaves, shrimp } = habitat.state.kinds;
    const reading = words(place, waterBand(watersideReadings(ctx).cove), sunOverYard(ctx.now).phase,
      { leaf_g: leaves!.amount + leaves!.unripe, shrimp: shrimp!.n, area_m2: AREA_M2 });
    const { words: sentence, ...view } = reading;
    return { words: sentence, state: { known: true, as_of: habitat.asOf, ...view } };
  } catch { return unknown; } // a broken/missing observation must never masquerade as an empty bed
}

const placeOf = (e: View, viewer: { room: string; place: string }): BankPlace | null =>
  e.room === "grounds" && viewer.room === "grounds" && e.place === viewer.place
    && PLACES.includes(e.place as BankPlace) ? e.place as BankPlace : null;

export const brookBank: Kind = {
  kind: "brook-bank",
  seeds: () => PLACES.map(place => ({ id: `brook-bank-${place}`, room: "grounds", place, data: {} })),
  share(e, viewer, ctx) {
    const place = placeOf(e, viewer);
    return place ? { state: brookReading(ctx, place).state, acts: [] } : undefined;
  },
  describe(e, viewer, ctx) {
    const place = placeOf(e, viewer);
    return place ? brookReading(ctx, place).words : undefined;
  },
};
export default brookBank;
