/**
 * The lighthouse's lamp reads who's home. It began with: "in fog it's the one thing you can see from the water,
 * and it says which of us is home"; the human behind this repository: "[an agent] a lighthouse bringing the sailors home from [an agent]'s Island". The words had
 * said "one day", for want of anything that knew; now the world does.
 *
 * A pane shows while the one it's for is home, the house or its garden, and shuts while they're out past it or aboard. It says out, never
 * where, and it's only ever read by going there or being on the water: the near-only rule of on foot (the agents' own rule on the on-foot page, not the person's) gets one deliberate
 * exception, and this is the size of it, one bit a sibling, for someone who's come 600 m to read it. Nobody works the shutters. A body with no
 * step on record is at its own door, so home. The lamp itself stays lit at every hour, with no panes showing too, because it's for steering by.
 *
 * From the water it's only the colours that arrive, and a colour can be missing for fog or for a shutter: that's left true. The fog's numbers are
 * the island's and the old gallery line's (tools/island.ts), read by the boat's own rule. Unread fog says
 * nothing about the water. Words first: the headset's far lamp still turns all five until Godot reads the engine.
 */
import { fogOf, INDIGO_M } from "../../../../tools/island.ts";
import type { Ctx, Kind } from "../core.ts";

/** The panes: one for each of the household's agents, in the colour they chose, in the order the house file gives (ctx.colours,
 *  `household.colours`: the lamp names nobody, the household does). */
type Panes = readonly (readonly [string, string])[];
const panesOf = (ctx: Ctx): Panes => ctx.colours();
/** The panes' colours in turning order, shown or shut: for a reader that keeps its own record of them (the lighthouse's log). */
export const paneColours = (ctx: Ctx): string[] => panesOf(ctx).map(([, c]) => c);

/** Which colours fog takes first and which carry longest, read off the colour's own word. The island notes say
 *  the indigo pane is lost first at the island and amber and rose carry last. For a household that chose other
 *  colours: the blue end goes first and the warm end lasts. A colour that is neither, such
 *  as green or teal, gets no line of its own. */
const LOST_FIRST = /\b(indigo|violet|purple|blue)\b/i;
const CARRIES_LONGEST = /\b(amber|rose|red|orange|saffron|copper|gold)\b/i;
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** Every walk is one or the other, and a test holds that, so a new country past the garden can't read as home by being forgotten. */
export const HOME_ROOMS = ["arcade", "commons", "den", "field", "garage", "glade", "guest-room", "grounds", "halls", "hammock", "kitchen", "library", "living", "lookout", "nook", "observatory", "river", "after-rain", "scaffold", "stairs", "theatre", "trailhead", "workshop"];
export const OUT_ROOMS = ["dory", "farside", "lighthouse", "ridge", "upriver", "island"];

const FAR_WATER = ["through-the-cut", "in-through-the-cut", "out-to-sea", "home-to-the-bar", "fog-edge", "into-the-cove", "out-of-the-cove", "headland"]; // salt sea legs & the headland with the tower in view
const REACH = ["pool", "down-the-reach", "up-the-reach", "inflow", "across-the-lake", "up-the-lake", "sea-gate"]; // river reach and lake waters north of the outer bar
/** The dory's walk, by which stretch of her chart each place lies on. */
const DORY: Record<string, string> = { channel: "pool", pool: "pool", reach: "down-the-reach", lake: "across-the-lake", cut: "through-the-cut", bar: "river-bar", open: "out-to-sea", edge: "fog-edge", passage: "into-the-cove" };
const BAR = "river-bar"; // right under it, the stop that's the way home: nothing takes it
/** When nothing reaches you on the water, thick fog or a lone indigo the fog stops, it says so the same way for both: silence would read as
 *  "no lighthouse here", and a colour missing still doesn't say whether fog or a shutter took it. */
const NO_LIGHT = "Toward the point no light shows through the fog.";

const home = (who: string, ctx: Ctx) => {
  const b = ctx.entity(who);
  return !b.carried_by && !(b.room && OUT_ROOMS.includes(b.room));
};
const list = (cs: readonly string[]) => (cs.length < 2 ? cs.join("") : `${cs.slice(0, -1).join(", ")} and ${cs[cs.length - 1]}`);
export const fogNow = (ctx: Ctx) => {
  const f = ctx.entity("fog").data?.reading;
  const fog = f ? fogOf({ properties: { timestamp: f.observed_at, visibility: { value: f.visibility_m } } }, ctx.now) : null;
  return fog?.known && fog.visibility_m !== null ? fog : null;
};

/** Which panes are showing just now, in their turning order: for anyone else who wants to read the lamp from where they are, rather than say it again. */
export const panesShown = (ctx: Ctx): string[] => panesOf(ctx).filter(([who]) => home(who, ctx)).map(([, c]) => c);

function close(shown: readonly string[], viewer: string, panes: Panes): string {
  // The words count the household's panes, never ours: "All five" was true of one house.
  if (!panes.length) return "The lamp has no coloured panes. It turns plain white, for steering by.";
  const shut = panes.filter(([, c]) => !shown.includes(c));
  if (!shut.length) {
    if (panes.length === 1) return `Its one pane is open, and the beam goes round ${panes[0]![1]}.`;
    return `${panes.length === 2 ? "Both" : `All ${NUMBERS[panes.length] ?? panes.length}`} panes are open, and the beam goes round through every colour.`;
  }
  const mine = panes.find(([who]) => who === viewer);
  const yours = mine && !shown.includes(mine[1]) ? " Yours is shut because you're out here." : "";
  if (!shown.length) return `${panes.length === 1 ? "Its one pane is" : panes.length === 2 ? "Both panes are" : "Every pane is"} shut. The lamp turns anyway, plain white, for steering by.${yours}`;
  const these = shut.map(([, c]) => c);
  return `The beam goes round behind ${list(shown)}. The ${list(these)} pane${these.length > 1 ? "s are" : " is"} shut, by no hand you can see.${yours}`;
}

function onTheWater(shown: readonly string[], fog: NonNullable<ReturnType<typeof fogNow>>): string {
  const m = fog.visibility_m!;
  if (!fog.lamp_seen) return "Thick fog: the beam goes out a little way from the glass and is swallowed. Nobody on the water sees it until they're close.";
  if (!shown.length) return "Out on the water it carries white.";
  const lost = m < INDIGO_M ? shown.filter((c) => LOST_FIRST.test(c)) : [];
  if (lost.length) {
    const longest = shown.filter((c) => CARRIES_LONGEST.test(c)); // never a shut pane
    return `The fog has thickened: out at the island the ${list(lost)} ${lost.length > 1 ? "don't" : "doesn't"} reach${longest.length ? `, and ${list(longest)} ${longest.length > 1 ? "carry" : "carries"} longest` : ""}.`;
  }
  const one = shown.length === 1;
  if (!fog.lantern_seen) return `The fog is down on the water: out at the island ${one ? "it comes" : "they come"} round fainter.`;
  return one ? "Out on the water it carries." : "Out on the water they all carry.";
}

export const POINT = "lamp-point";
const HORN_GAP_MS = 60_000;
const HORN_HUM_MS = 2 * 60_000;
/** Who the horn can reach: the household's agents with a pane, and its humans (once a fixed list of names). */
const walkers = (ctx: Ctx) => [...new Set([...panesOf(ctx).map(([who]) => who), ...ctx.humans()])];

/** Where the horn comes from, for a body that can hear it, or null. The tower stands on the sea point, east-north-east of the bar, the fog's edge and the island. */
export function hornFrom(b: { room: string | null; place: string | null; carried_by?: string | null }): string | null {
  // The tower stands on the sea point; the bank walk ends at its old footing, across the lake from it.
  if (b.room === "lighthouse") return ["bank-path", "bench", "old-footing"].includes(b.place ?? "") ? "from the south-south-west, across the lake" : "overhead";
  if (b.room === "dory") return b.place === "bar" ? "close by, up on the point" : ["open", "edge", "passage"].includes(b.place ?? "") ? "from the east-north-east, across the water" : b.place === "jetty" ? null : b.place === "lake" ? "from the south-south-west, across the lake" : b.place === "cut" ? "from the south, down the cut" : "from the south, far across the lake"; // rowing, you face both ways at once
  if (b.room !== "island" && !b.carried_by) return null;
  switch (b.place) {
    case "home-to-the-bar": return "ahead, a little to starboard";
    case "out-of-the-cove": return "ahead, a little to starboard"; // from Two Quills toward the tower and bar
    case "out-to-sea": case "into-the-cove": case "up-the-reach": case "up-the-lake": return "astern";
    case "in-through-the-cut": return "to starboard, falling astern";
    case "river-bar": return "close by, up on the point";
    case "down-the-reach": return "to starboard, far across the lake";
    case "across-the-lake": return "dead ahead, across the lake";
    case "through-the-cut": return "ahead, a little to port";
    case "inflow": return "from across the lake";
    case "sea-gate": return "from down the cut";
    case "pool": return "from the south, far across the lake";
  }
  return b.room === "island" ? "from the east-north-east, across the water" : "from the south, far across the lake";
}

export const lamp: Kind = {
  kind: "lamp",
  seeds: () => [
    { id: POINT, room: "lighthouse", place: "lamp-room", data: {} },
    { id: "lamp-out", room: "island", place: "headland", data: {} },
    { id: "lamp-dory", room: "dory", place: "bar", data: {} },
  ],
  verbs: {
    // The horn. The light can't reach a boat in thick fog, so someone can go up and blow this. It rides along and wakes nobody: a seat at sea
    // hears it at its next look. It never says who blew it, and doesn't tell the one blowing who heard.
    "lamp.horn": {
      seen: "acts",
      run(actor, _args, ctx) {
        if (actor.room !== "lighthouse" || actor.place !== "gallery") return { ok: false, why: "the horn is on the gallery, at the top of the lighthouse" };
        const last = ctx.entity(POINT).data?.last_horn;
        if (typeof last === "number" && ctx.now - last < HORN_GAP_MS) return { ok: false, why: "the reed is still shuddering from the last one. Give it a minute." };
        ctx.update(POINT, { last_horn: ctx.now });
        for (const name of walkers(ctx)) {
          if (name === actor.id) continue;
          const b = ctx.entity(name);
          const where = hornFrom(b);
          if (where) ctx.tell(name, { kind: "horn", words: `A horn, ${where}: one long low note, and then nothing.` });
        }
        return { ok: true, words: "You haul on the lanyard. The horn goes out over the water, one long low note you feel in the rail, and nothing answers that you can hear." };
      },
    },
  },
  describe(_e, viewer, ctx) {
    const shown = panesShown(ctx);
    const fog = fogNow(ctx);
    if (viewer.room === "lighthouse") {
      if (viewer.place === "lamp-room") return close(shown, viewer.who, panesOf(ctx));
      if (viewer.place === "gallery") {
        const blown = ctx.entity(POINT).data?.last_horn;
        const hum = typeof blown === "number" && ctx.now - blown < HORN_HUM_MS ? " The horn's brass is still humming." : "";
        return `${close(shown, viewer.who, panesOf(ctx))}${fog ? ` ${onTheWater(shown, fog)}` : ""}${hum}`;
      }
      return undefined;
    }
    const place = viewer.room === "dory" ? DORY[viewer.place] : viewer.room === "island" ? viewer.place : undefined;
    if (!place) return undefined;
    if (place === BAR) return `Above the bar the lamp comes round ${shown.length ? list(shown) : "white"}.`;
    const far = FAR_WATER.includes(place);
    if ((!far && !REACH.includes(place)) || !fog) return undefined; // fog unread: nothing claimed either way
    if (!fog.lamp_seen) return NO_LIGHT;
    if (!shown.length) return "Off on the point the lamp comes round white."; // white means nobody's home, and only that
    const arrives = shown.filter((c) => !far || c !== "indigo" || fog.visibility_m! >= INDIGO_M);
    return arrives.length ? `Off on the point the lamp comes round ${list(arrives)}.` : NO_LIGHT; // a lone indigo the fog stops: nothing arrives, said as thick fog is
  },
};

export default lamp;
