/**
 * The eastern field: honest, zero-chore perception (`east-field`) across all
 * four field places, backed by the `east-field` habitat inside `outdoor-life`.
 */
import type { Ctx, Kind, View } from "../core.ts";
import { LIFE_WAKE_MS } from "../../../../interaction/life-habitats.ts";
import { EAST_FIELD_HABITAT_ID, fieldHabitatAmounts } from "../../../../interaction/field-life.ts";
import { FIELD_PLACES, fieldWords, type FieldPlace, type FieldView } from "../../../../interaction/field-words.ts";
import type { YardReading } from "../../../../tools/yard-report.ts";
import { habitatSnapshot } from "./life-habitats.ts";

export const FIELD_MAX_AGE_MS = 2 * LIFE_WAKE_MS;

export function eastFieldReading(ctx: Pick<Ctx, "entity" | "now">, place: FieldPlace): FieldView {
  let counts = null;
  try {
    const snap = habitatSnapshot(ctx, EAST_FIELD_HABITAT_ID);
    const fresh = snap && snap.failure === null && snap.asOf !== null
      && ctx.now >= snap.asOf && (ctx.now - snap.asOf) <= FIELD_MAX_AGE_MS;
    if (fresh) counts = fieldHabitatAmounts(snap.state);
  } catch { counts = null; }

  let yard: YardReading | null = null;
  try {
    const y = ctx.entity("yard");
    if (y.data?.reading) yard = y.data.reading as YardReading;
  } catch { yard = null; }

  return fieldWords({ place, nowMs: ctx.now, counts, yard });
}

const placeOf = (e: View, viewer: { room: string; place: string }): FieldPlace | null =>
  e.room === "field" && viewer.room === "field" && e.place === viewer.place
    && (FIELD_PLACES as readonly string[]).includes(viewer.place)
    ? (viewer.place as FieldPlace) : null;

export const eastField: Kind = {
  kind: "east-field",
  seeds: () => FIELD_PLACES.map(place => ({ id: `east-field-${place}`, room: "field", place, data: {} })),
  share(e, viewer, ctx) {
    const place = placeOf(e, viewer);
    if (!place) return undefined;
    const { words: _words, ...state } = eastFieldReading(ctx, place);
    return { state, acts: [] };
  },
  holds(e, viewer, ctx) {
    const place = placeOf(e, viewer);
    if (!place) return undefined;
    const { flock } = eastFieldReading(ctx, place);
    if (flock === "quiet" || flock === "gone" || flock === "unseen") return undefined;
    return { field: flock };
  },
  describe(e, viewer, ctx) {
    const place = placeOf(e, viewer);
    return place ? eastFieldReading(ctx, place).words : undefined;
  },
};

export default eastField;
