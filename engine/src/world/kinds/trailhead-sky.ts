/**
 * The trailhead's sky, in words, from Rosemary's light. The drawn room has always lit its sky from her sensor
 * (`_light` and `_say_sky`), but the walk's words were exported from a scene with no feed, so a look up at night
 * said "the room isn't hearing Rosemary's light sensor", one line under her sensor read live at the gap.
 *
 * Here the engine says what the drawn room would: the same sentence, by the same rule. Night is under day 0.15 on the drawn room's own
 * curve (log10(1 + lux) / 4.5), so under about 3.7 lux. Unread, or older than three missed beats (STALE_MIN),
 * it says nothing: the walk file's own sky words stand, and they don't claim a sky they haven't got.
 * Seen from every place in the clearing, as the sky is (trailhead.json's `see`); nowhere else.
 */
import { sunOverYard } from "../../../../interaction/sun.ts";
import { BASE_VOICE, STALE_MIN, type RosemaryReading } from "../../../../tools/rosemary-line.ts";
import { voiceHere } from "./rosemary.ts";
import type { Kind } from "../core.ts";

const ROOM = "trailhead";
/** `day := log(1 + lux) / log(10) / 4.5`, night under 0.15. */
/** The sky text says the same when house.clock.phase is "day" and she reads night. */
export const DARK_IN_DAY = BASE_VOICE.shaded; // the base's words; a household's own are its voice's (tools/rosemary-line.ts)
export const dayOf = (lux: number) => Math.min(1, Math.max(0, Math.log10(1 + lux) / 4.5));

export const trailheadSky: Kind = {
  kind: "trailhead-sky",
  seeds: () => [{ id: "trailhead-sky", room: ROOM, place: "gap", data: {} }],
  describe(_e, viewer, ctx) {
    if (viewer.room !== ROOM) return undefined;
    const r = ctx.entity("rosemary-sensor")?.data?.reading as RosemaryReading | undefined;
    const at = r?.observed_at ? Date.parse(r.observed_at) : NaN;
    const lux = r?.lux;
    if (typeof lux !== "number" || !Number.isFinite(lux) || lux < 0 || !Number.isFinite(at)) return undefined;
    const age = (ctx.now - at) / 60_000;
    if (age < -5 || age > STALE_MIN) return undefined; // a beat from ahead, or three missed: not her sky now
    // Her stake is shaded: after sunrise (and before sunset) she can still read night while the house's clock says day, one line up
    // ("day outside, the sun 5° up" over "night, a dim moon"). The trailhead follows her, so it stays dark; it says why.
    // And in twilight her sensor sits on its floor before the sky is dark ("Dawn outside" over "0 lux: night, a dim
    // moon"). Twilight is said as twilight, too faint for her sensor, not as night; dawn or dusk by the sun's side, as lightWords says.
    const voice = voiceHere();
    const sun = sunOverYard(ctx.now);
    const dark = sun.phase === "day" ? voice.shaded
      : sun.phase === "dusk" ? (sun.azimuth_deg < 180 ? "first light over the yard, still too faint to register" : "last light over the yard, already too faint to register")
      : "night"; // the drawn room hangs a dim moon over the cairn every night; the real one has her own line now (moon.ts)
    const what = dayOf(lux) < 0.15 ? dark : "daylight";
    return voice.sky.replace("<lux>", () => String(Math.round(lux))).replace("<what>", () => what);
  },
};

export default trailheadSky;
