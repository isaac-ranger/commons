/**
 * The lake's Brow cove on the world's calendar. The human behind this repository: "Make sure the engine the lake runs on gets integrated
 * into the world engine as a whole, as well as the ecology and other things I'm forgetting about the lake."
 *
 * The cove is the lake's one living place: weed that grows by light, snails and roach the weed carries, one pike that eats roach.
 * Until now the lake stepped it, on the lake's own process, and caught it up when the lake reopened. The lake is shut most days and
 * the world never is, so the cove's slow life is a habitat of outdoor-life from here: the same rules (already pinned in
 * life-source.ts), the lake's own description of it, and the lake's own cove as it stood at the lake's last save. The lake reads
 * what the world keeps (kinds/lake-kept.ts writes it a file) and steps none of it again.
 *
 * ONE FISH, ONE MEAL. Only this calendar feeds the pike. The lake's fast water can show a strike for a meal this calendar has
 * already taken; it never takes one, and no word comes back.
 *
 * ITS YEAR IS BY THE MONTH. The pike's days between meals are sourced by month (2.75 from May to
 * October, 25 from November to March, 59 in April), so the hub names its periods by the month at home, where the garden and the
 * brook are named the house's step ("I'd keep the cove's month boundaries on the world's clock so the handoff preserves
 * those rates"). The person's hand on the season does not move the pike's appetite; nothing else in the cove has a season.
 */
import type { LifeDescription, LifeState } from "./life-calendar.ts";
import type { Joining } from "./life-habitats.ts";

export const COVE_ID = "lake-cove";

/** The kinds of the cove habitat description, whole. A change to the lake's habitat description reaches the world only by a
 *  change here, and a habitat already in a world keeps the description it joined with. */
export const COVE_DESC: LifeDescription = {
  name: "the Brow cove",
  kinds: {
    "weed": {
      "is": "store",
      "start": 0.9,
      "cap": 1.6,
      "grows_day": 0.0126,
      "by_light": true
    },
    "snails": {
      "is": "band",
      "start": 0.6,
      "carried_by": {
        "of": "weed",
        "per": 0.625
      },
      "gain_day": 0.2,
      "gone_below": 0.005
    },
    "roach": {
      "is": "band",
      "start": 200,
      "carried_by": {
        "of": "weed",
        "per": 187.5
      },
      "gain_day": 0.004,
      "loss_day": 0.004,
      "keep": 0.5,
      "gone_below": 2,
      "visible_share": 0.4
    },
    "pike": {
      "is": "individual",
      "start_hunger": 0.4,
      "starves_days": 60,
      "eats": {
        "of": "roach",
        "meal_days": {
          "summer": 2.75,
          "winter": 25,
          "april": 59
        },
        "takes": 1
      }
    }
  },
};

/** The lake's own reading of the months its note names. */
export const COVE_MONTHS: Record<string, string> = {
  "1": "winter", "2": "winter", "3": "winter", "4": "april", "5": "summer", "6": "summer",
  "7": "summer", "8": "summer", "9": "summer", "10": "summer", "11": "winter", "12": "winter",
};

/** The lake's own cove at its last save (when the lake was shut):
 *  20 days on the shared core, one pike's meal taken, 197.7 of 200 roach. The hub brings it from that instant to its own before
 *  it joins (joinHabitat), so no day of the cove is lost between the lake's close and the world's first step of it. */
export const COVE_SAVED_AT = 1796151706887;
export const COVE_SAVED: LifeState = {
  v: 1,
  days: 20.084710399036684,
  kinds: {
    weed: { amount: 0.9929798078528994, unripe: 0 },
    snails: { n: 0.6058072234171056, fed: 1, gone: false },
    roach: { n: 197.71566009685316, fed: 1, gone: false },
    pike: { alive: true, hunger: 0.7333850745185683, meals: 1, unfed_days: 0 },
  },
};

export function coveHabitat(): Joining {
  return structuredClone({ id: COVE_ID, desc: COVE_DESC, state: COVE_SAVED, inputsPerDay: {}, periodByMonth: COVE_MONTHS, stateAsOf: COVE_SAVED_AT });
}

/** What the cove holds, for a reader: metres of canopy, the snails' share of what the bed can carry, the roach in the cove and
 *  the shoal of them a diver meets (the description's own visible share), and the pike. */
export function coveAmounts(state: LifeState): { weed_m: number; snails: number; roach: number; shoal: number; pike: { alive: boolean; hunger: number; meals: number } } {
  const k = state.kinds, roach = k.roach?.gone ? 0 : Number(k.roach?.n ?? 0);
  return { weed_m: Number(k.weed?.amount ?? 0), snails: k.snails?.gone ? 0 : Number(k.snails?.n ?? 0), roach,
    shoal: roach * Number((COVE_DESC.kinds.roach as { visible_share?: number }).visible_share ?? 1),
    pike: { alive: k.pike?.alive === true, hunger: Number(k.pike?.hunger ?? 0), meals: Number(k.pike?.meals ?? 0) } };
}
