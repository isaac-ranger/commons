/**
 * Distances in a room, from where you stand (the human behind this repository: "puts the old research
 * to work"). For each thing in view that the room's export places (godot/data/place_layers.json), how far and
 * which way it is from you, said the way Glyphside found an agent can read it: a number, not
 * an impression; snapped (whole metres, eight directions), not raw; and one thing that holds still, the anchor.
 *
 * Rules: only from presence, the place the world says you're at (arrival hands it in; nothing
 * here takes a place from a caller), only your own room, nothing past its walls. Positions come only from a walk file's own
 * `at` (written from `beside`); spots.json's placeholders are guesses and never become a distance.
 * No `at`, no distance: "unknown", never a number nobody measured.
 * Compass only, always: the places' prose and ways say left and
 * right for one way in, and a step's direction isn't the way you face (you can walk back to the middle still facing the
 * board), so relative words from the last step contradicted the prose the first time a reader stood there. Left, right and
 * ahead wait for a real facing state that also governs the prose and the ways.
 * Anchor: the room's own `anchor` in its walk file, `{ beside, name }`: what it is (a `beside`-style name) and what the walk's own
 * words call it, so a reader matches it to what they saw coming in (the Commons: the north arch), the same on every
 * look, so it keeps its identity between looks the way Glyphside's ground tape did. Not "the doorway you came in by" (the
 * page's first wording): the world keeps one step of history and the on-foot page stores no movement history, so after one
 * step inside the room that doorway is gone, and guessing the nearest exported door named the wrong one (the Commons' west
 * arch isn't in its export; a walker from the west hall was told "the north doorway you came in by").
 */
import { baseHouseOf } from "./base-house.ts";
import { allThings } from "./things.ts";
import { readWalk, readWalkFixtures } from "./walks.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Spot } from "./whereabouts.ts";

export const STOREY_M = 3.6;
/** Height is from your floor. Over your head, 2 m makes it overhead; across the room, 3 m makes it "up" (raising the bar
 * to 3.1 m put the roundel over the south arch "beside you" at the benches). */
export const OVERHEAD_M = 2, OVERHEAD_MIN_M = 1.9, UP_M = 3;
/** `and`: the other of a pair (the carriage lamps, one either side of the door), measured on its own; a pair is never one
 *  member standing for both (on the porch: "2 m south-west measures the pair as one lamp"). */
export type Bearing = { m: number | "beside" | "overhead" | "below" | "ring"; way: string; up?: number; and?: Bearing };
type Feet = { x: number; z: number; floor: number; y?: number };

/** Far Eye's fix on a thing from where you stand (@you): range across the floor to a tenth, the 16-point rose, the bearing in
 *  whole degrees, and the height apart. The form written into the export, from another origin: the
 *  export measures from the room's stand (@stand), a look from your feet (@you), and the two are never one label. */
export type Fix = { range_m: number; bearing_deg: number; compass: string; way: string; dy_m: number };
export type RoomDistances =
  | { state: "on"; things: { id: string; at: Bearing; fix?: Fix; pair?: Fix; ring?: true; beside?: true; parts?: number }[]; around: string[]; along?: string[]; readings?: string[]; anchor: { id: string; name: string; at: Bearing; fix: Fix } | null }
  | { state: "unknown"; why: string; along?: string[] };   // what runs along here needs no measuring, so even this says it

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** Degrees clockwise from north: x is east and z is south in the house's metres (house_layout.json). */
const angle = (dx: number, dz: number) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
const sector = (deg: number) => Math.round(deg / 45) % 8;

const ROSE = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
/** Far Eye's fix from your feet to a point (the same arithmetic as _fe_bearing_from: x east, z south, clockwise from north). */
export function fixFrom(me: Feet, pos: number[]): Fix {
  const dx = pos[0]! - me.x, dz = pos[2]! - me.z, deg = angle(dx, dz);
  return { range_m: Math.round(Math.hypot(dx, dz) * 10) / 10, bearing_deg: Math.round(deg) % 360, compass: ROSE[Math.round(deg / 22.5) % 16]!, way: COMPASS[sector(deg)]!, dy_m: Math.round((pos[1]! - (me.y ?? me.floor * STOREY_M)) * 10) / 10 };
}

/** An exported position is three finite numbers or it isn't one (a null threw, [2,0] said
 * "NaN m undefined", a null height measured as the floor). A malformed one is unmeasured, never a number. */
/** Pocket or house is the room's coordinate_space alone, the one test used here (deciding it by whether a box is usable
 * let a broken pocket fall back to a house box and write `at`). */
export const isPocket = (phys: { coordinate_space?: string } | null | undefined): boolean =>
  !!phys?.coordinate_space && phys.coordinate_space !== "house";
export const isPos = (p: unknown): p is number[] => Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === "number" && Number.isFinite(n));
const readJson = (p: string) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null; } catch { return null; } };
function placeAt(walks: string, s: Spot | null | undefined, key: "at" | "pocket_at" = "at"): (Feet & { beside?: string }) | null {
  if (!s) return null;
  const walk = readWalk(walks, s.room);
  const p = walk?.places?.[s.place];
  // A keeper's own word for which field holds their standing feet, `feet` in the walk ("Each needs its own
  // correct convention, not a guessed floor"). Declared, never inferred, so the halls' and the dory's hand-placed fields stay
  // unmeasured until their keepers say so. "at" is the house's [x, z, level]: level in storeys, its whole part the floor, as
  // places.ts reads it (the guest room's six, floor 0; the field's tread heights 0.11-0.31 are storeys over the ground,
  // 0.4-1.1 m, so floor 0). "plan" is [x, height, z] on the ground (the hammock's, as the ridge's).
  if (typeof p?.beside !== "string" && key === "at" && (walk?.feet === "at" || walk?.feet === "plan")) {
    const a = p?.[walk.feet];
    if (!isPos(a)) return null;
    return walk.feet === "plan" ? { x: a[0]!, y: a[1]!, z: a[2]!, floor: 0 } : { x: a[0]!, z: a[1]!, floor: Math.floor(a[2]!) };
  }
  // Only an `at` made from a `beside`: the halls' and the Stair's hand-placed
  // `at` are for drawing bodies, not measured against this room's export.
  // An owner's own standing feet, `at_m` (metres from the room's north-west corner, in house space: the library's ten, which the
  // page already stands people on through places.ts) are measured too: placed by the room's keeper, not guessed
  // ("Please have the distance reader use those same standing points for all ten").
  if (typeof p?.beside !== "string" && key === "at" && Array.isArray(p?.at_m) && p.at_m.length === 2 && p.at_m.every((n: unknown) => typeof n === "number" && Number.isFinite(n))) {
    const box = (readJson(baseHouseOf(walks).plan)?.rooms ?? []).find((r: any) => r?.id === s.room);
    return box && Number.isFinite(box.x) && Number.isFinite(box.z) ? { x: box.x + p.at_m[0], z: box.z + p.at_m[1], floor: box.floor ?? 0 } : null;
  }
  // Outside, where the plan has no box (the grounds), a place's own `position` [x, y, z] on the ground is its keeper's feet and
  // the page's spot (places.ts reads it the same way), so it is measured too (the north gate
  // stands a metre inside its lychgate, on purpose, and read "Not measured here").
  if (typeof p?.beside !== "string" && key === "at" && Array.isArray(p?.position) && p.position.length === 3 && p.position.every((n: unknown) => typeof n === "number" && Number.isFinite(n))
    && !(readJson(baseHouseOf(walks).plan)?.rooms ?? []).some((r: any) => r?.id === s.room)) {
    return { x: p.position[0], y: p.position[1], z: p.position[2], floor: 0 };
  }
  if (typeof p?.beside !== "string") return null;
  const a = p?.[key];
  return Array.isArray(a) && a.length === 3 && a.every((n: unknown) => typeof n === "number" && Number.isFinite(n))
    ? { x: a[0], z: a[1], floor: a[2], beside: p.beside } : null;
}

/** How far and which way a point is from you: whole metres, eight compass ways. */
export function bearing(me: Feet, pos: number[], isBeside = false): Bearing {
  const dx = pos[0]! - me.x, dz = pos[2]! - me.z, d = Math.hypot(dx, dz);
  const dy = pos[1]! - (me.y ?? me.floor * STOREY_M), up = Math.round(dy);
  // The thing your place stands beside is beside you even when the wall clamp put you a metre or more off it.
  // UP_M reads rounded height so 2.95 m reads 3 m everywhere, whereas OVERHEAD_MIN_M checks unrounded dy (1.9 m+) so chest- or
  // hand-height wall fixtures over a bench (1.55-1.75 m) don't round up to "2 m straight up" while 1.98 m hoods stay 2 m up.
  if (d < 1 || (isBeside && Math.abs(up) < UP_M)) {
    if (!isBeside && Math.abs(dy) >= OVERHEAD_MIN_M) return { m: up > 0 ? "overhead" : "below", way: "", up };
    return { m: "beside", way: "" };
  }
  const b: Bearing = {
    m: Math.round(d),
    way: COMPASS[sector(angle(dx, dz))]!,
  };
  if (Math.abs(up) >= UP_M) b.up = up; // the atrium's ceiling is a fact about where it is; a board at chest height isn't
  return b;
}

/** A ring (a gallery round all four walls) has no single point: the export's position is one spot on it, accurate
 * about the point and odd about the gallery ("gallery-1 5 m north" on its own south run). So only its height is read: on your
 * floor it is under your feet; otherwise all around, so far up or down from your floor. Keyed on the export's `ring: true`.
 * Only for rings you walk on: a frieze or a waist-high rail flagged as a ring would wrongly read "under your feet" on its own
 * floor, and wants "all around you" and a rule of its own. */
export function ringBearing(me: { floor: number; y?: number }, pos: number[]): Bearing {
  if (me.y === undefined && Math.round(pos[1]! / STOREY_M) === me.floor) return { m: "ring", way: "", up: 0 };
  return { m: "ring", way: "", up: Math.round(pos[1]! - (me.y ?? me.floor * STOREY_M)) };
}

/** The house's things in one room, in the shape the reader below takes (an id within the room and a position [x, y, z]):
 *  - base/things.json ("The engine measures to `at`"), its records for this room;
 *  - the room's walk file: a fixture with its own `at`, which in a walk's fixtures is [x, y, z] on the ground (the grounds'
 *    gates, bridges and stones: v3 placed them there and nowhere else), and a fixture the house places under another name, which
 *    says which record it is, `thing`, or which two, `things` (a pair): the rug is rugs.json's rug-1, the benches by the south
 *    arch two of props.json's window benches, the porch seen from the footbridge is commons/porch.
 *  Null when neither says anything for the room. Standing points and distances read the same list, so they agree. */
export function roomThings(walks: string, room: string, file?: string, o: { household?: string | null } = {}): any[] | null {
  // One reader for everything placed (interaction/things.ts): the base's things, then a household's own laid over them. A file
  // named here is read as the base's (a test moves the noticeboard in a copy); left out, it is the base beside these walks.
  const all: any[] = allThings({ base: file ?? baseHouseOf(walks).things, household: o.household }).things;
  const pos = (at: unknown, y: unknown) => Array.isArray(at) && at.length === 2 && at.every((n) => Number.isFinite(n)) ? [at[0], typeof y === "number" ? y : 0, at[1]] : null;
  // A record's whole geometry: its point and its measuring flags, its pair, and the pieces the plan draws apart (the
  // glade's three logs are its log benches, at the record's height). One function, so a fixture that names a record
  // measures exactly as the record does ("fireside-logs" read the record's own point while "log-benches" read a part).
  const geometry = (t: any) => ({
    position: pos(t.at, t.y), ...(t.everywhere ? { everywhere: true } : {}), ...(t.along ? { along: true } : {}), ...(t.ring ? { ring: true } : {}),
    ...(t.reading ? { reading: true } : {}), ...(Array.isArray(t.pair) ? { pair: t.pair.map((q: any) => pos(q?.at, q?.y)) } : {}),
    ...(Array.isArray(t.parts) ? { parts: t.parts.map((q: any) => pos(q?.at, t.y)) } : {}),
  });
  const mine: any[] = all.filter((t: any) => typeof t?.id === "string" && t.id.startsWith(`${room}/`)).map((t: any) => ({ id: t.id.slice(room.length + 1), ...geometry(t) }));
  const fixtures = readWalkFixtures(walks, room);
  const byId = new Map<string, any>(all.map((t: any) => [t.id, t]));
  for (const f of fixtures) {
    if (typeof f?.id !== "string") continue;
    // A fixture may say in the walk file itself that it has no one position: all around (`everywhere`), or running along where
    // you stand (`along`). Earlier only a thing's record could, so a wall, a path or a treeline written by hand as a fixture
    // read "? because unplaced in plan" wherever it was in view (76 rows in the base house). The field decides.
    // Its flags are laid over whatever geometry it has, never in place of it: a record of the same name keeps its
    // own flags and gains the fixture's, and so does a record it names as its thing. So a wall with a point runs along once its
    // keeper says so, and a sky that is all around stays all around whatever its fixture adds (all around wins in roomDistances).
    const own = { ...(f.everywhere === true ? { everywhere: true } : {}), ...(f.along === true ? { along: true } : {}) };
    const had = mine.find((m: any) => m.id === f.id);
    if (had) { Object.assign(had, own); continue; }
    // Which records it names, resolved before asking where they are: one named record lends its whole geometry, a point or only
    // parts (with the benches' overall point gone, "fireside-logs" went unknown while "log-benches" read its part).
    const named = (typeof f.thing === "string" ? [f.thing] : Array.isArray(f.things) ? f.things : []).map((k: string) => byId.get(k)).filter(Boolean);
    // A point of the fixture's own is where it is, in place of the record's point, pair or parts. What the one record it names
    // says it IS still holds: all around, running along, a ring, a reading. The point used to be taken before the record was
    // asked, so a sky named a second time with a point stopped being all around and the rain became a thing two metres off.
    // roomDistances then decides between flag and point as it does for a record that carries both.
    if (isPos(f.at)) {
      const says = named.length === 1 ? geometry(named[0]) : null;
      const kind = says ? { ...(says.everywhere ? { everywhere: true } : {}), ...(says.along ? { along: true } : {}), ...(says.ring ? { ring: true } : {}), ...(says.reading ? { reading: true } : {}) } : {};
      mine.push({ id: f.id, position: f.at, ...kind, ...own });
      continue;
    }
    if (named.length === 1) { mine.push({ id: f.id, ...geometry(named[0]), ...own }); continue; }
    const linked = named.filter((t: any) => pos(t.at, t.y));
    if (linked.length === 1) mine.push({ id: f.id, ...geometry(linked[0]), ...own }); // of several named, the one placed (as before)
    else if (linked.length === 2) {
      const [p, q] = linked.map((t: any) => pos(t.at, t.y)!);
      mine.push({ id: f.id, position: [(p![0] + q![0]) / 2, (p![1] + q![1]) / 2, (p![2] + q![2]) / 2], pair: [p, q], ...own });
    } else if (Object.keys(own).length > 0) mine.push({ id: f.id, position: null, ...own });   // flagged, with no point of its own
  }
  return mine.length ? mine : null;
}

export function roomDistances(o: { walks: string; layers?: string; things?: string; at: Spot; ids: string[] }): RoomDistances {
  const book = readJson(o.layers ?? baseHouseOf(o.walks).placeBook);
  // A shared room's export, or an owner room its owner opted in (measured only).
  const phys = book?.places?.[o.at.room]?.physical ?? book?.owner_rooms?.[o.at.room]?.physical;
  // Which position measures is the room's space, never whichever key happens to exist: a pocket room's
  // `pocket_at` is where you are in its own scene; a house room's `at` is the house plan.
  const pocket = isPocket(phys);
  const me = placeAt(o.walks, o.at, pocket ? "pocket_at" : "at");
  // What's in the room and where: the base's things.json (godot/data/walk is three down from the root), the file a stranger's house
  // is made of, so moving a thing there moves what an agent hears. A book given by hand (`layers`, the
  // tests' own rooms) is read as it is. The room's export still says whether it's a space of its own and where its doorways are.
  const listed = o.things !== undefined || !o.layers ? roomThings(o.walks, o.at.room, o.things) : null;
  const contents: any[] = listed ?? phys?.contents ?? [];
  // A thing with no one position (a sky, a treeline round a clearing, rain) is flagged `everywhere: true` by the export.
  // The field decides, never the `where` words, and it wins over any
  // position beside it: it is named as all around and never gets a bearing.
  const around = new Set<string>(contents.filter((c: any) => c?.everywhere === true && typeof c?.id === "string").map((c: any) => c.id));
  // A reading (rain, `reading: true`) is not a thing with a place: never measured, never
  // named here, whatever position it carries; what it reads is the arrival's to say.
  // A thing that runs along where you stand (a wall round a garden, a path, a brook's bank) is flagged `along: true` by its
  // keeper ("read the wall as running beside you wherever you stand along it, no number"). One point for it
  // would give a confident distance and bearing from every place along it, wrong at all but one. So it is never measured: it is
  // beside you at each place that lists it in view, and its keeper lists it only where that is true. All around wins over it.
  const runs = new Set<string>(contents.filter((c: any) => c?.along === true && typeof c?.id === "string" && !around.has(c.id) && c?.reading !== true).map((c: any) => c.id));
  const alongIds = o.ids.filter((id) => runs.has(id));
  // It is a relation, not a measurement: a place nobody has measured still says what runs along it, wherever the place lists it
  // in view (with the west gate's point taken away, the wall it stands in stopped being beside you).
  if (!me) return { state: "unknown", why: "this place has no measured position", ...(alongIds.length ? { along: alongIds } : {}) };
  if (!phys && !listed) return { state: "unknown", why: "this room has no exported measurements" };
  const byId = new Map<string, number[]>(contents.filter((c: any) => isPos(c?.position) && !around.has(c.id) && !runs.has(c.id) && c?.reading !== true).map((c: any) => [c.id, c.position]));
  // A ring keeps its position in the export (a shared room's book needs one on every item), and the flag says to read only
  // its height (the field, never the words, as with everywhere).
  const rings = new Set<string>(contents.filter((c: any) => c?.ring === true && typeof c?.id === "string").map((c: any) => c.id));
  // A pair keeps its middle as its position and gives both members' own points as `pair`: each
  // is measured, the field decides, never the words.
  const pairs = new Map<string, number[][]>(contents.filter((c: any) => Array.isArray(c?.pair) && c.pair.length === 2 && c.pair.every(isPos) && typeof c?.id === "string").map((c: any) => [c.id, c.pair]));
  // A thing in several parts is measured to its nearest part, and the line says it was: "nearest of 3
  // parts", so one log never reads as all three and a reader knows the others lie farther (as a pair is never one member).
  // The measuring flags come first, as they always have: a reading is never measured, all around has no position, a ring reads
  // its height and a pair both members; only an ordinary thing in parts takes its nearest part.
  const partsOf = new Map<string, number[][]>(contents.filter((c: any) => Array.isArray(c?.parts) && c.parts.length >= 2 && c.parts.every(isPos) && typeof c?.id === "string" && c?.reading !== true).map((c: any) => [c.id, c.parts]));
  // A ring is read by its height alone; one with no point of its own has no height to read, and is never measured by its parts.
  const things = o.ids.filter((id) => !around.has(id) && !runs.has(id) && (byId.has(id) || (partsOf.has(id) && !rings.has(id)))).map((id) => {
    const beside = id === me.beside ? { beside: true as const } : {};
    if (rings.has(id)) return { id, at: ringBearing(me, byId.get(id)!), fix: fixFrom(me, byId.get(id)!), ring: true as const, ...beside };
    const pair = pairs.get(id);
    if (pair) return { id, at: { ...bearing(me, pair[0]!, id === me.beside), and: bearing(me, pair[1]!, id === me.beside) }, fix: fixFrom(me, pair[0]!), pair: fixFrom(me, pair[1]!), ...beside };
    const parts = partsOf.get(id);
    if (parts) {
      const near = parts.reduce((a, b) => (Math.hypot(b[0]! - me.x, b[2]! - me.z) < Math.hypot(a[0]! - me.x, a[2]! - me.z) ? b : a));
      return { id, at: bearing(me, near, id === me.beside), fix: fixFrom(me, near), parts: parts.length, ...beside };
    }
    return { id, at: bearing(me, byId.get(id)!, id === me.beside), fix: fixFrom(me, byId.get(id)!), ...beside };
  });
  // The anchor: the room's own named one, the same on every look.
  const doors: { side: string; position: number[] }[] = (phys?.shell_doorways ?? []).filter((d: any) => isPos(d?.position) && Math.round(d.position[1] / STOREY_M) === me.floor);
  let anchor: Extract<RoomDistances, { state: "on" }>["anchor"] = null;
  const named = readWalk(o.walks, o.at.room)?.anchor;
  const what = typeof named?.beside === "string" ? named.beside : null;
  const door = what ? /^door:(north|south|east|west)$/.exec(what) : null;
  const d = door ? doors.find((x) => x.side === door[1]) : undefined;
  const pos = d?.position ?? (what && !door ? byId.get(what) : undefined);
  if (what && pos && typeof named?.name === "string" && named.name.trim()) {
    anchor = { id: what, name: named.name.trim(), at: bearing(me, pos, what === me.beside), fix: fixFrom(me, pos) };
  }
  // Nothing measured and nothing to hold on to is unknown, never a silent empty reading (a room whose walk
  // names things its export calls otherwise).
  const aroundIds = o.ids.filter((id) => around.has(id));
  // What is in view and is a reading. It is never measured and never named here, and so it is no gap in the plan
  // either: the frame used to find it in view with no position and say "? because unplaced in plan" of the rain.
  // Named apart so a reader can leave it out, never count it. All around, where a keeper set it, wins.
  const readingIds = o.ids.filter((id) => !around.has(id) && contents.some((c: any) => c?.id === id && c?.reading === true));
  if (!things.length && !anchor && !aroundIds.length && !alongIds.length) return { state: "unknown", why: "nothing in view here has been measured" };
  return { state: "on", things, around: aroundIds, ...(alongIds.length ? { along: alongIds } : {}), ...(readingIds.length ? { readings: readingIds } : {}), anchor };
}

/** Whether a thing in a room is a reading (the rain at the trailhead): never measured, with no place to ask after. All around,
 *  where its keeper set that beside it, wins, as it does in roomDistances. */
export function isReading(walks: string, room: string, id: string, file?: string): boolean {
  return (roomThings(walks, room, file) ?? []).some((c: any) => c?.id === id && c?.reading === true && c?.everywhere !== true);
}

/** One line, or two: where things are from you, and the anchor. Labels come from the arrival's own names for its things. */
export function distanceWords(d: RoomDistances, label: (id: string) => string): string[] {
  if (d.state === "unknown") return [`Distances from you: unknown (${d.why}).`, ...(d.along?.length ? [`Beside you, running along here: ${d.along.map(label).join(", ")}.`] : [])];
  const one = (b: Bearing): string => b.m === "ring" ? (b.up ? `all around, ${Math.abs(b.up)} m ${b.up > 0 ? "up" : "down"}` : "under your feet") : b.m === "beside" ? "beside you" : b.m === "overhead" || b.m === "below" ? `${Math.abs(b.up!)} m straight ${b.up! > 0 ? "up" : "down"}` : `${b.m} m ${b.way}${b.up ? `, ${Math.abs(b.up)} m ${b.up > 0 ? "up" : "down"}` : ""}`;
  // A pair: both the same (far off, both north) is said once, "both"; otherwise one, then the other, and a height they share
  // said once at the end: "one 2 m west, one 2 m east, 2 m up".
  const say = (b: Bearing): string => {
    if (!b.and) return one(b);
    const p = { ...b, and: undefined }, q = b.and;
    if (one(p) === one(q)) return `both ${one(p)}`;
    const shared = typeof p.m === "number" && typeof q.m === "number" && p.up && p.up === q.up ? p.up : 0;
    const flat = (x: Bearing) => one(shared ? { ...x, up: undefined } : x);
    return `one ${flat(p)}, one ${flat(q)}${shared ? `, ${Math.abs(shared)} m ${shared > 0 ? "up" : "down"}` : ""}`;
  };
  const lines: string[] = [];
  // A thing the same way as the anchor and farther off is said to be beyond it, so two openings in one direction don't read
  // as one door at two distances ("front-doors 5 m behind" and "the north doorway 3 m behind").
  const a = d.anchor;
  const beyond = (b: Bearing) => !b.and && !!a && typeof a.at.m === "number" && typeof b.m === "number" && b.way === a.at.way && b.m > a.at.m && !b.up && !a.at.up; // on the doorway's own floor
  if (d.things.length) lines.push(`From where you stand: ${d.things.map((t) => `${label(t.id)} ${say(t.at)}${beyond(t.at) ? `, beyond ${a!.name}` : ""}`).join("; ")}.`);
  if (a) lines.push(`${a.name[0]!.toUpperCase()}${a.name.slice(1)} is ${say(a.at)}.`);
  // Where they are, never that they're there: the trailhead's rain item is no reading of rain (its own words say so), so the
  // line names a position, "no one position", and leaves what each one is to the arrival's own lines.
  if (d.around?.length) lines.push(`All around, no one position: ${d.around.map(label).join(", ")}.`);
  if (d.along?.length) lines.push(`Beside you, running along here: ${d.along.map(label).join(", ")}.`);
  return lines;
}

/**
 * Where things are from you, in Far Eye's language (the mark contract as it stands; the human behind this repository: "Please tell me
 * the distancing is using far-eye's language"). One thing a line, nearest first, in one fixed field order:
 *
 *   [Name · role] | 1.6m S@you brg180 · 2.2m above · beyond the north arch
 *
 * The origin and how the house knows are said once over the group, not on every line: from your feet, @you, and
 * MODELED, worked out from the house's plan, never seen. The name position carries the thing's name, never an id, and a role
 * only when something chose the line: "beside you" (the thing your place stands beside: a fact about the place, so its range is
 * still the measured one, never a zero nobody took), "a pair", "a ring", "nearest of 3 parts" (a thing the plan draws in pieces,
 * measured to the nearest), "the room's anchor". A ring has no one position, so its
 * range is the `—` mark, "no such value here", with its reason. A height is said apart, once it is past a hand's reach
 * (OVERHEAD_MIN_M). A thing the same way as the anchor and farther off is "beyond" it, so two openings one way don't read as one.
 * Unknown is `?` with its reason, never an empty block.
 */
/** What's near you as data: the one source for an agent's Far Eye lines (farEyeWords) and a person's page (window-arrival's
 *  `near`), so the two can't say different rooms, and no page reads a mark back out of rendered text (after a page parsed
 *  the look's text). Nearest first. `roles` are what chose the line;
 *  a pair has two fixes; a ring has its fix for its height only (`all_round`); `beyond` names the anchor a thing lies past;
 *  `unplaced` is what's in view that the plan doesn't place. */
export type NearThing = { id: string; name: string; roles: ("beside you" | "a pair" | "a ring" | `nearest of ${number} parts`)[]; fixes: Fix[]; all_round?: true; along?: true; beyond?: string };
export type Near =
  | { state: "on"; from: "you"; known: "MODELED from the house's plan, not seen"; things: NearThing[]; unplaced: { id: string; name: string }[]; anchor: { name: string; fix: Fix } | null; around: { id: string; name: string }[] }
  | { state: "unknown"; why: string; along?: NearThing[] };
export function nearData(d: RoomDistances, label: (id: string) => string, inView: string[] = []): Near {
  const alongThing = (id: string): NearThing => ({ id, name: label(id), roles: ["beside you" as const], fixes: [], along: true as const });
  if (d.state === "unknown") return { state: "unknown", why: d.why, ...(d.along?.length ? { along: d.along.map(alongThing) } : {}) };
  const a = d.anchor;
  const beyond = (f: Fix) => !!a && a.fix.range_m >= 0.15 && f.compass === a.fix.compass && f.range_m > a.fix.range_m + 0.5 && Math.abs(f.dy_m) < OVERHEAD_MIN_M && Math.abs(a.fix.dy_m) < OVERHEAD_MIN_M;
  const things = d.things.filter((t) => t.fix).map((t): NearThing & { key: number } => ({
    id: t.id, name: label(t.id),
    roles: [...(t.beside ? ["beside you" as const] : []), ...(t.pair ? ["a pair" as const] : []), ...(t.ring ? ["a ring" as const] : []), ...(t.parts ? [`nearest of ${t.parts} parts` as const] : [])],
    fixes: t.pair ? [t.fix!, t.pair] : [t.fix!],
    ...(t.ring ? { all_round: true as const } : {}),
    ...(!t.ring && !t.pair && beyond(t.fix!) ? { beyond: a!.name } : {}),
    key: t.ring ? Infinity : Math.min(t.fix!.range_m, t.pair?.range_m ?? Infinity),
  })).sort((x, y) => x.key - y.key).map(({ key: _k, ...t }) => t);
  // What runs along here is beside you, so it comes first; it has no fix, and its line says why (farEyeLine).
  const along: NearThing[] = (d.along ?? []).map(alongThing);
  const listed = new Set([...d.things.map((t) => t.id), ...(d.around ?? []), ...(d.along ?? []), ...(d.readings ?? [])]);   // a reading is not unplaced
  return {
    state: "on", from: "you", known: "MODELED from the house's plan, not seen", things: [...along, ...things],
    unplaced: inView.filter((id) => !listed.has(id)).map((id) => ({ id, name: label(id) })),
    anchor: a ? { name: a.name, fix: a.fix } : null,
    around: (d.around ?? []).map((id) => ({ id, name: label(id) })),
  };
}

export function formatSpan(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)}km`;
  if (m >= 100) return `${Math.round(m)}m`;
  return `${m.toFixed(1)}m`;
}
const at = (f: Fix) => f.range_m < 0.15 ? "0.0m @you" : `${formatSpan(f.range_m)} ${f.compass}@you brg${String(f.bearing_deg).padStart(3, "0")}`;
const height = (f: Fix) => Math.abs(f.dy_m) >= OVERHEAD_MIN_M ? ` · ${formatSpan(Math.abs(f.dy_m))} ${f.dy_m > 0 ? "above" : "below"}` : "";
/** One thing's line in Far Eye's form, `[Name · role] | fix`: the same line in the list of what's near and at the head of a closer
 *  look at it (interaction/thing-look.ts), so a reader finds the one in the other. */
export function farEyeLine(t: NearThing): string {
  if (t.along) return `[${t.name} · beside you] | — because it runs along here`;
  const [f, g] = t.fixes as [Fix, Fix | undefined];
  const where = t.all_round ? `— because it runs all round${height(f)}`
    : g ? (height(f) === height(g) ? `${at(f)} · ${at(g)}${height(f)}` : `${at(f)}${height(f)} · ${at(g)}${height(g)}`) // a height they share, once
    : `${at(f)}${height(f)}${t.beyond ? ` · beyond ${t.beyond}` : ""}`;
  return `[${t.name}${t.roles.length ? ` · ${t.roles.join(" · ")}` : ""}] | ${where}`;
}
/**
 * Where things are from you, in Far Eye's language (the mark contract as it stands; the human behind this repository: "Please tell me
 * the distancing is using far-eye's language"), rendered from nearData. One thing a line, nearest first, one field order:
 *
 *   [Name · role] | 1.6m S@you brg180 · 2.2m above · beyond the north arch
 *
 * The origin and how the house knows are said once over the group. A role only when something chose the line;
 * "beside you" is a fact about the place, so its range is the measured one, never a zero nobody took. A ring's range is `—`
 * with its reason; unknown is `?` with its reason; what the plan doesn't place is one cut line, `…`, counted. A height is said
 * apart once past a hand's reach (OVERHEAD_MIN_M).
 */
export function farEyeWords(d: RoomDistances, label: (id: string) => string, inView: string[] = []): string[] {
  const n = nearData(d, label, inView);
  if (n.state === "unknown") return [...(n.why === "this place has no measured position" ? [] : [`Near you: ? because ${n.why}.`]), ...(n.along ?? []).map(farEyeLine)];
  const lines = [`Near you, nearest first (from your feet, @you; ${n.known}):`];
  for (const t of n.things) lines.push(farEyeLine(t));
  if (n.unplaced.length) lines.push(`… ${n.unplaced.length} more, not placed on the house's plan: ${n.unplaced.map((u) => u.name).join(", ")}`);
  if (n.anchor) lines.push(`[${n.anchor.name[0]!.toUpperCase()}${n.anchor.name.slice(1)} · the room's anchor] | ${at(n.anchor.fix)}${height(n.anchor.fix)}`);
  if (n.around.length) lines.push(`All around, no one position: ${n.around.map((x) => x.name).join(", ")}.`);
  return lines;
}
