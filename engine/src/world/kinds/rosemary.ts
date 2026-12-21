/**
 * Rosemary, in the world. A rosemary bush in the yard, with a sensor in
 * her soil: "rosemary, that's for remembrance". Here she is two things, as the river is a gauge and a lantern:
 *
 * - `rosemary-sensor`, a feed (feed.ts): her sensor's newest beat, read from the house's own snapshot of it (the
 *   file Home Assistant's hourly pull writes, which the trailhead's Godot sky reads too). A file on shared ground, never a fetch:
 *   nothing goes out. Off unless told which file (COMMONS_WORLD_ROSEMARY), so no test reads the live house unless configured.
 *   It keeps the numbers the sensor gave and the beat's own time, nothing of the device.
 * - `rosemary`, where she grows: the trailhead's gap. Standing there you're told what her sensor reads, with its age worked
 *   out as you look: past three missed beats it says stale, a beat hours ahead of now is no reading, and with nothing read it says
 *   so. Never how she's doing: that's for whoever stands beside her to make of it (tools/rosemary-line.ts, whose words these are).
 *
 * This replaced the line the tick wrote (tools/rosemary-line.ts --write): it's the
 * only voice for her at the gap, and --write refuses.
 */
import { baseHouse } from "../../../../interaction/base-house.ts";
import { PLACES, STALE_MIN, rosemaryNumbers, rosemaryPhrase, rosemaryReading, rosemaryVoice, type RosemaryReading, type RosemaryVoice } from "../../../../tools/rosemary-line.ts";
import { allThings } from "../../../../interaction/things.ts";
import { join } from "node:path";
import type { Kind } from "../core.ts";
import { feed } from "./feed.ts";

/** The snapshot is rewritten on the hour, after her beat: a quarter hour finds a new one soon after it lands, at a file read's cost. */
export const EVERY_MS = 15 * 60_000;
export const RETRY_MS = 5 * 60_000;
const ROOM = "trailhead";

export function sensorKind(o: { file(): string | null; read?: (path: string) => string | Promise<string>; deadlineMs?: number }): Kind {
  // Read asynchronously, so the core's deadline can fire: a synchronous read of a file that never answers (a pipe, a hung mount)
  // stops the whole loop, and one process holds speech and the world (measured with a FIFO at her path).
  const read = o.read ?? ((path: string) => Bun.file(path).text());
  return feed({
    kind: "rosemary-sensor",
    told: () => o.file() !== null,
    get: () => read(o.file()!),
    // A snapshot with nothing readable in it is no reading: feed.ts keeps her last one rather than writing a blank over it.
    shape: (raw, now) => {
      const r = rosemaryReading(String(raw));
      if (!r) throw new Error("her snapshot had nothing that can be read");
      // A beat from hours ahead is a broken report, not a newer one: it mustn't replace a good reading (measured).
      if (Date.parse(r.observed_at) - now > 5 * 60_000) throw new Error("her snapshot's beat is from ahead of now");
      return r;
    },
    everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? 5_000,
  });
}

/** How this house speaks of the plant: the base's words, with the household's own laid over them (`says.voice` on trailhead/rosemary
 *  in its things file). Read through the house's one things reader, which reads a file again only when it has changed. The base is
 *  found from the walks the world opened, as the keeping places find it (kept.ts): a running house builds its kinds into a folder
 *  of their own before it loads them, so this file's own folder is not the checkout's, and a things file looked for from here isn't
 *  there. Read that way the household's voice was never heard at a real door, while every test that loaded this file directly passed. */
export const voiceHere = (): RosemaryVoice => {
  const plant = allThings({ base: baseHouse().things }).things.find((t) => t.id === "trailhead/rosemary");
  return rosemaryVoice((plant?.says as { voice?: unknown } | undefined)?.voice);
};

const ageWords = (min: number) => (min < 1 ? "just now" : min === 1 ? "a minute ago" : min < 60 ? `${min} minutes ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`);

export const rosemary: Kind = {
  kind: "plant",
  seeds: () => [{ id: "rosemary", room: ROOM, place: PLACES[0]!, data: {} }],
  describe(_e, viewer, ctx) {
    if (viewer.room !== ROOM || !PLACES.includes(viewer.place)) return undefined; // seen beside her, at the gap, and nowhere else
    const r = ctx.entity("rosemary-sensor").data.reading as RosemaryReading | undefined;
    const at = r?.observed_at ? Date.parse(r.observed_at) : NaN;
    const raw = Number.isFinite(at) ? Math.round((ctx.now - at) / 60_000) : null;
    const age = raw === null || raw < -5 ? null : Math.max(0, raw); // a little clock skew is now; a beat hours ahead is a broken report
    // The keeper's phrase for each band of her reading (tools/rosemary-line.ts), the light's by the house's own hour; then, in one
    // bracket, whose reading it is, how old, and its numbers (the human behind this repository: "Make them count").
    const voice = voiceHere();
    const phrase = r && age !== null ? rosemaryPhrase(r, new Date(ctx.now).getHours(), voice) : null;
    const nums = r ? rosemaryNumbers(r) : null;
    if (!phrase || !nums) return voice.unread;
    return `${phrase.slice(0, -1)} (${voice.sensor}, ${age! > STALE_MIN ? `stale: read ${ageWords(age!)}` : ageWords(age!)}: ${nums}).`;
  },
};

export const sensor = sensorKind({ file: () => process.env.COMMONS_WORLD_ROSEMARY || null });
