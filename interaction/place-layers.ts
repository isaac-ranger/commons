/** Physical observations shared with Commons3d. No state, model calls, random selection or receipts. */
import { baseHouse, baseHouseOf } from "./base-house.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Activity, activityLines, activityUnreadable, liveActivities, liveActivityOmissions, liveLineWords, readLiveSnapshot } from "./live-snapshot.ts";
import { readWalk } from "./walks.ts";

export type PlaceDepth = "arrival" | "craft";
export interface Place {
  channel: string | null;
  arrival: { orientation: string; structure: string; invitation: string };
  craft: Array<{ id: string; text: string }>;
  physical?: Record<string, any>;
}
export interface PlaceBook { version: string; places: Record<string, Place> }
export interface PlaceObservation {
  version: string;
  room_id: string;
  depth: PlaceDepth;
  layers: Array<{ id: string; text: string }>;
  text: string;
  physical?: Record<string, any>;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function line(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
}
export function parsePlaceBook(input: unknown): PlaceBook {
  if (!record(input) || !line(input.version, 80) || !record(input.places) || Object.keys(input.places).length > 64) {
    throw new Error("Invalid physical place book.");
  }
  const places: Record<string, Place> = Object.create(null);
  const channels = new Set<string>();
  for (const [id, value] of Object.entries(input.places)) {
    const validChannel = value && typeof value === "object" && !Array.isArray(value) && (
      (value as Record<string, unknown>).channel === null ||
      (typeof (value as Record<string, unknown>).channel === "string" &&
        /^[a-z][a-z0-9-]{0,63}$/.test((value as Record<string, unknown>).channel as string) &&
        !channels.has((value as Record<string, unknown>).channel as string))
    );
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || !record(value) || !validChannel ||
        !record(value.arrival) || !Array.isArray(value.craft) || value.craft.length > 8) {
      throw new Error("Invalid or duplicate physical place.");
    }
    const { orientation, structure, invitation } = value.arrival;
    if (!line(orientation, 600) || !line(structure, 600) || !line(invitation, 400) ||
        [orientation, structure, invitation].join(" ").length > 1400) throw new Error("Arrival layer is missing or too long.");
    const craft = value.craft.map(detail => {
      if (!record(detail) || !line(detail.id, 80) || !line(detail.text, 700)) throw new Error("Invalid craft detail.");
      return { id: detail.id, text: detail.text };
    });
    if (new Set(craft.map(d => d.id)).size !== craft.length) throw new Error("Duplicate craft detail.");
    let physical: Record<string, any> | undefined;
    if (value.physical !== undefined) {
      const p = value.physical;
      const vector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));
      if (!record(p) || p.source !== "built-project-scene" || !vector(p.anchor) || !record(p.bounds_m) ||
          ![p.bounds_m.width, p.bounds_m.depth].every(n => typeof n === "number" && Number.isFinite(n) && n > 0) ||
          !Array.isArray(p.contents) || p.contents.length > 128 || p.contents.some(c => !record(c) ||
            !line(c.id, 80) || !line(c.name, 200) || !line(c.detail, 700) || !vector(c.position) ||
            typeof c.range_m !== "number" || !Number.isFinite(c.range_m) || c.range_m < 0)) {
        throw new Error("Invalid exported scene geometry.");
      }
      physical = structuredClone(p);
    }
    const ch = value.channel as string | null;
    places[id] = { channel: ch, arrival: { orientation, structure, invitation }, craft, ...(physical ? { physical } : {}) };
    if (ch !== null) channels.add(ch);
  }
  return { version: input.version, places };
}

/** Missing or invalid optional data must never take away the ordinary Commons response. */
export function loadPlaceBook(path?: string, warn: (message: string) => void = () => {}): PlaceBook | null {
  if (!path) return null;
  try { return parsePlaceBook(JSON.parse(readFileSync(path, "utf8"))); }
  catch { warn("Physical place layers unavailable; ordinary room context preserved."); return null; }
}

export function observePlace(book: PlaceBook | null, channel: string, depth: PlaceDepth = "arrival"): PlaceObservation | null {
  if (!book || !channel) return null;
  const entry = Object.entries(book.places).find(([, place]) => place.channel !== null && place.channel === channel);
  if (!entry) return null;
  const [room_id, place] = entry;
  const layers = depth === "craft"
    ? place.craft.map(detail => ({ ...detail }))
    : Object.entries(place.arrival).map(([id, text]) => ({ id, text }));
  return { version: book.version, room_id, depth, layers, text: layers.map(layer => layer.text).join(" "), physical: place.physical };
}

function readLatestJsonlLine(dirPath: string): Record<string, any> | null {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = readFileSync(`${dirPath}/${today}.jsonl`, "utf8").trim();
    if (!raw) return null;
    const lines = raw.split("\n");
    return JSON.parse(lines[lines.length - 1]!);
  } catch {
    return null;
  }
}

function observeFarEyeRetina(): Record<string, unknown> {
  const base = process.env.COMMONS_FAR_EYE_RETINA?.trim() ?? "";
  if (!base) {
    return { status: "unavailable", rendered_sky: "fixed imaginary sky; not synchronized to telemetry" };
  }
  const wander = readLatestJsonlLine(`${base}/wander`);
  const sun = readLatestJsonlLine(`${base}/sun`);
  if (!wander && !sun) {
    return { status: "unavailable", rendered_sky: "fixed imaginary sky; not synchronized to telemetry" };
  }
  const bodies: Array<Record<string, unknown>> = [];
  if (wander && Array.isArray(wander.bodies)) {
    for (const b of wander.bodies) {
      if (record(b)) {
        bodies.push({
          body: b.body ?? "",
          constellation: b.constellation ?? "",
          ra_h: b.ra_h ?? 0,
          dec_deg: b.dec_deg ?? 0,
          elong_deg: b.elong_deg ?? 0,
          illum: b.illum ?? null,
        });
      }
    }
  }
  return {
    source: base,
    status: "external-telemetry",
    rendered_sky: "fixed imaginary sky; not synchronized to telemetry",
    captured_at: wander?.t ?? sun?.t ?? "",
    solar_wind_kms: sun?.wind_kms ?? null,
    kp_index: sun?.kp ?? null,
    xray_class: sun?.xray_class ?? null,
    wandering_bodies: bodies,
  };
}

function extractPresentNames(payload: any, target: Record<string, unknown>): string[] {
  const raw = Array.isArray(target.present) ? target.present : Array.isArray(payload?.present) ? payload.present : [];
  const names: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) names.push(item.trim());
    else if (record(item) && typeof item.user === "string" && item.user.trim()) names.push(item.user.trim());
    else if (record(item) && typeof item.name === "string" && item.name.trim()) names.push(item.name.trim());
  }
  return [...new Set(names)];
}

function buildDynamicCraftPlace(place: PlaceObservation, payload: any, target: Record<string, unknown>,
    activity: RoomActivities = { activities: [] }): Record<string, unknown> {
  const activities = activity.activities;
  const names = extractPresentNames(payload, target);
  const membershipKnown = Array.isArray(target.present) || Array.isArray(payload?.present);
  const physical = place.physical ? structuredClone(place.physical) : {};
  // Being in the room is not taking part: only a seat a tool says is engaged in an active record is doing it.
  const doing = (name: string) => activities.find(a => a.status === "active" && a.participants.some(p => p.name === name && p.state === "engaged"));
  const beings = names.map(name => {
    const a = doing(name);
    return a ? {
      id: name, name, kind: "room-member", location_source: "room-membership",
      where: `? position not supplied by room membership; the tool places the ${a.kind ?? "activity"} at ${a.anchor ?? "an unnamed spot"}`,
      description: `${name} is present in the room, engaged in ${a.kind ?? "an activity"} ${a.id} (${a.source ?? "a tool"} says so); pose is unknown.`,
      activity_id: a.id, activity_generation: a.generation,
    } : {
      id: name, name, kind: "room-member", location_source: "room-membership",
      where: "? position not supplied by room membership",
      description: `${name} is present in the room; pose and activity are unknown.`,
    };
  });
  return {
    ...physical,
    version: place.version, room_id: place.room_id, depth: place.depth,
    layers: place.layers.map(layer => layer.id),
    geometry_status: place.physical ? "static scene export; not live tracking" : "unavailable",
    contents: physical.contents ?? [],
    ...activity,
    presence: { source: "commons-room-membership", known: membershipKnown, occupant_count: membershipKnown ? names.length : null, beings },
    family_eye: {
      doorway: physical.title ?? place.room_id,
      orient: "N=-Z E=+X; distances from the exported room center, not the caller's eyes",
      legend: "positions=scene coordinates; colors=material tint; ?=unknown; no physical temperature or wavelength measurement",
      lines: (physical.contents ?? []).map((c: any) => c.line),
    },
    ...(place.room_id === "observatory" ? { sky_retina: observeFarEyeRetina() } : {}),
  };
}

/**
 * The room's live lines where an arrival stands, the same lines `tools/visit.ts` reads, each
 * with its source and its age worked out now; a line older than its feed's stale_min (default 120) says it's stale, and
 * a line with no time is unread, never current. Where you arrive is the walk's start (godot/data/walk/<room>.json); with
 * no walk file only lines that name no places apply. Never fetches: a missing or broken file is no lines.
 * The context a room keeps reaches the engine's own arrival, not only `visit`.
 * A line may name the layers it belongs to, `"layers": ["walk"]`; one that doesn't name "headset" stays out of this
 * arrival, which the headset shows over a drawn scene: the glade's real weather under its own light, the lookout's
 * pencil marks on a map that draws none. No `layers` means every layer; a lone string counts as
 * a list of one, and any other shape is a restriction nobody can read, so it stays out too.
 * The reading itself is live-snapshot.ts, shared with `visit` so the two views can't disagree.
 */
function liveDirs(): { live: string; walk: string } {
  const book = process.env.COMMONS_PLACE_BOOK, house = baseHouse();
  return {
    live: process.env.COMMONS_LIVE_DIR ?? (book ? join(dirname(book), "..", "..", "world", "live") : ""),
    walk: book ? baseHouseOf(book, "placeBook").walks : house.walks,
  };
}
export function liveLines(room: string, now = Date.now(), snapshot = readLiveSnapshot(liveDirs().live, room)): string[] {
  let at: string | null = null;
  const { walk } = liveDirs(); // outside the try: a retired setting is said, never swallowed
  try { at = String(readWalk(walk, room)?.start ?? ""); } catch {}
  return [...liveLineWords(snapshot, at, "headset", now), ...activityLines(snapshot, now)];
}

/**
 * What the tools say is happening in the room (room-state's activities), read and aged now, the same records `visit`
 * puts in words. Both the arrival and a closer look carry them as `place.activities`, with `activities_omitted` when
 * any were left out and `activities_unreadable` when any couldn't be read; the session hands the place on as `facts.place`, which is where the native view draws them from.
 */
type RoomActivities = { activities: Activity[]; activities_omitted?: number; activities_unreadable?: number };
export function roomActivities(room: string, now = Date.now(), snapshot = readLiveSnapshot(liveDirs().live, room)): RoomActivities {
  const omitted = liveActivityOmissions(snapshot, now), unreadable = activityUnreadable(snapshot);
  return { activities: liveActivities(snapshot, now), ...(omitted ? { activities_omitted: omitted } : {}),
    ...(unreadable ? { activities_unreadable: unreadable } : {}) };
}

/** Add the physical layer once. Never shorten or rewrite social context, authorship or catch-up. */
export function withPlaceLayers(book: PlaceBook | null, channel: string, payload: any, shape: string, depth: PlaceDepth = "arrival"): any {
  if (shape !== "join" && shape !== "room") return payload;
  const target = shape === "join" ? payload?.room : payload;
  if (!record(target) || typeof target.scene !== "string" || target.place !== undefined) return payload;
  const place = observePlace(book, channel, shape === "join" ? "arrival" : depth);
  if (!place || !place.text) return payload;
  // Prose appears once in the wire response. Repeating it in facts/layers would silently
  // triple the agent's arrival context; compact ids still name the available layers.
  // The tools' activities ride at both depths. One read of the room's file at one moment feeds the record and the
  // words, so they can't disagree even when a tool publishes mid-arrival.
  const now = Date.now();
  const snapshot = readLiveSnapshot(liveDirs().live, place.room_id);
  const activity = roomActivities(place.room_id, now, snapshot);
  const metadata = place.depth === "craft"
    ? buildDynamicCraftPlace(place, payload, target, activity)
    : { version: place.version, room_id: place.room_id, depth: place.depth, layers: place.layers.map(layer => layer.id), ...activity };
  const live = place.depth === "arrival" ? liveLines(place.room_id, now, snapshot) : [];
  const extended = { ...target, place: metadata, scene: [`${target.scene}\n${place.depth === "craft" ? "Looking closer" : "The built room"}: ${place.text}`, ...live].join("\n") };
  return shape === "join" ? { ...payload, room: extended } : extended;
}

