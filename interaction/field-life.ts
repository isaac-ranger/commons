/**
 * The eastern field habitat: a closed 3-kind ecological loop
 * (`meadow` <-> `insects` <-> `starlings` -> returns fertility to `meadow`).
 * Uses the shared life.py calendar rules and life-habitats batching without
 * altering `brook-north-run` (`INITIAL_LIFE_REQUEST_JSON`).
 */
import type { CalendarRequest, LifeState } from "./life-calendar.ts";
import { initialLife, type Habitat, type LifeHub } from "./life-habitats.ts";

export const EAST_FIELD_HABITAT_ID = "east-field";

/** Settled 365-day request pinning the eastern meadow's initial ecological loop. */
export const INITIAL_FIELD_LIFE_REQUEST: CalendarRequest = {
  v: 1,
  habitats: [
    {
      id: EAST_FIELD_HABITAT_ID,
      days: 0.25,
      room: 0.72,
      light: 1.0,
      inputs: {},
      desc: {
        name: "the eastern field (meadow, insects, starlings)",
        kinds: {
          meadow: {
            is: "store",
            cap: 1200.0,
            start: 780.0,
            grows_day: 0.052,
            by_light: true,
            loses_day: 0.008,
            gone_below: 1.0,
          },
          insects: {
            is: "band",
            cap: 620.0,
            start: 380.0,
            gain_day: 0.06,
            loss_day: 0.08,
            keep: 0.55,
            gone_below: 2.0,
            eats: [
              { of: "meadow", each_day: 0.024, refuge: { share: 0.28 } },
            ],
            gives: [
              { to: "meadow", of: "meadow", of_eaten: 0.22, worth: 1.0, unripe: false },
            ],
          },
          starlings: {
            is: "band",
            cap: 220.0,
            start: 128.0,
            gain_day: 0.04,
            loss_day: 0.045,
            keep: 0.55,
            gone_below: 2.0,
            eats: [
              { of: "insects", each_day: 0.14, refuge: { share: 0.24, of_cover: "meadow" } },
            ],
            gives: [
              { to: "meadow", of: "insects", of_eaten: 0.35, worth: 0.65, unripe: false },
            ],
          },
        },
      },
      state: {
        v: 1,
        days: 365.0,
        kinds: {
          meadow: { amount: 714.9972, unripe: 0.0 },
          insects: { n: 88.6546, fed: 1.0, gone: false },
          starlings: { n: 55.362, fed: 0.55, gone: false },
        },
      },
    },
  ],
};

export function initialFieldLife(): LifeHub {
  return initialLife(INITIAL_FIELD_LIFE_REQUEST);
}

export function initialEastFieldHabitat(): Habitat {
  return initialFieldLife().habitats[0]!;
}

export function initialOutdoorLifeWithField(): LifeHub {
  const base = initialLife();
  return {
    ...base,
    habitats: [...base.habitats, initialEastFieldHabitat()],
  };
}

export function fieldHabitatAmounts(state: LifeState): { meadow: number; insects: number; starlings: number; gone: boolean } {
  const kinds = state.kinds;
  const meadow = Number(kinds.meadow?.amount ?? 0) + Number(kinds.meadow?.unripe ?? 0);
  const insects = kinds.insects?.gone ? 0 : Number(kinds.insects?.n ?? 0);
  const gone = Boolean(kinds.starlings?.gone);
  const starlings = gone ? 0 : Number(kinds.starlings?.n ?? 0);
  return { meadow, insects, starlings, gone };
}
