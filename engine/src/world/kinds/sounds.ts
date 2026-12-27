/**
 * What a place sounds like, in the world: the words and the rules are interaction/sounds.ts, and this asks the weather, the
 * river and who's awake nearby. No feed, no wake, no row that changes: the air's the yard's, the water's the gauge's, and the turn is the clock's.
 *
 * Standing at the lookout you're told who's about that you can't see, by the sound of them and never by name: awake only, never past a shut door,
 * and nobody who's a step away, because the arrival has said that ("You hear a voice nearby", arrival.ts), or across the cab in plain sight. You're heard from the hill's side of the door as well. Holding still for a minute (`listen`) gives you the rest, near ones too. It changes nothing
 * and tells nobody.
 */
import { dayPartAt } from "../../../../interaction/door-words.ts";
import { aboutWords, airOf, canListen, firstSound, inSight, staySound, withinEarshot, type River } from "../../../../interaction/sounds.ts";
import { STALE_MIN, type YardReading } from "../../../../tools/yard-report.ts";
import type { Ctx, Kind } from "../core.ts";
import { riverGaugeStates } from "./river.ts";

/** One step on from each of the tower's places, by the walk's own ways: whoever's there, the arrival has already let you hear. */
export const NEXT: Record<string, string[]> = {
  "lookout/door": ["lookout/firefinder", "lookout/stool", "lookout/shelf", "lookout/landing", "ridge/cab-door"],
  "lookout/firefinder": ["lookout/stool", "lookout/shelf", "lookout/door"],
  "lookout/stool": ["lookout/on-stool", "lookout/firefinder", "lookout/door"],
  "lookout/on-stool": ["lookout/stool"],
  "lookout/shelf": ["lookout/firefinder", "lookout/door"],
  "lookout/landing": ["lookout/catwalk", "lookout/door"],
  "lookout/catwalk": ["lookout/landing"],
  "ridge/cab-door": ["lookout/door", "ridge/catwalk"],
  "ridge/catwalk": ["ridge/cab-door"],
};

const airAt = (ctx: Ctx) => {
  const r = ctx.entity("yard").data?.reading as YardReading | undefined;
  return r && ctx.now - Date.parse(r.observed_at) <= STALE_MIN * 60_000 ? airOf(r.condition, r.wind_mph) : null; // so that a date that can't be read is no reading
};
const riverAt = (ctx: Ctx): River | null => {
  const band = riverGaugeStates(ctx.entity("river-gauge").data?.reading, ctx.now)["river/water"];
  return band === "trickle" || band === "steady" || band === "risen" || band === "flood" ? band : null;
};
const whenAt = (ctx: Ctx) => ({ part: dayPartAt(ctx.now), now: ctx.now, shut: ctx.closed("lookout") || ctx.closed("ridge") });
function about(who: string, here: string, ctx: Ctx, still: boolean): string | undefined {
  const room = here.split("/")[0]!;
  const others = withinEarshot(here).filter((there) => still || !(NEXT[here]?.includes(there) || inSight(here, there))).flatMap((there) => {
    const [r, p] = there.split("/") as [string, string];
    if (r !== room && (ctx.closed(r) || ctx.closed(room))) return [];
    return ctx.at(r, p).filter((o) => o !== who).map((o) => ({ at: there, sound: ctx.sound(o) }));
  });
  return aboutWords(here, others, !still && here === "ridge/cab-door");
}

export const sounds: Kind = {
  kind: "sounds",
  say: { listen: "Hold still and listen" },
  seeds: () => [
    { id: "sounds-lookout", room: "lookout", place: "door", data: {} },
    { id: "sounds-hill", room: "ridge", place: "cab-door", data: {} },
    { id: "sounds-hammock", room: "hammock", place: "camp", data: {} },
  ],
  verbs: {
    "sounds.listen": {
      seen: "none",
      keepAwake: false, // you can lie still and listen, and fall asleep at it
      why: "listening changes nothing and tells nobody",
      run(actor, _args, ctx) {
        const here = `${actor.room}/${actor.place}`;
        if (actor.carried_by || !canListen(here)) return { ok: false, why: "there's nothing here anybody's put into words yet; try the lookout, or the hammock camp" };
        const words = [staySound(here, airAt(ctx), riverAt(ctx), whenAt(ctx)), about(actor.id, here, ctx, true)].filter(Boolean);
        return { ok: true, words: words.length ? `You hold still for a minute. ${words.join(" ")}` : "You hold still for a minute. What the weather's doing, nobody's told the house, so all you can be sure of is yourself, listening." };
      },
    },
  },
  share(_e, viewer) {
    return canListen(`${viewer.room}/${viewer.place}`) ? { state: { name: "The sound of the place" }, acts: ["listen"] } : undefined;
  },
  describe(_e, viewer, ctx) {
    const here = `${viewer.room}/${viewer.place}`;
    return [about(viewer.who, here, ctx, false), firstSound(here, airAt(ctx), whenAt(ctx))].filter(Boolean).join(" ") || undefined;
  },
};

export default sounds;
