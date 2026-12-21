/**
 * A thing that runs along where you stand reads as beside you, with no number.
 *
 * Coming down a ridge trail to the West Trailhead Way-Gate, the door said "[The dry-stone wall] | ? because unplaced in
 * plan". The same row appeared at the North Arrival Lychgate. The line was honest: the plan places a thing at one point, and a
 * wall that rings the grounds has none. Given one, it would read with a confident distance and bearing from every gate, and be
 * wrong at all but one. Ruling: "read the wall as running beside you wherever you stand along it, no number."
 *
 * So the plan has one more thing it can say about a thing, beside `everywhere` (all around: a sky), `ring`, `pair`, `parts`
 * and `reading`: `along: true`. Its keeper sets it, on the thing's record or on the fixture in the walk file, and lists the
 * thing in view only at the places that stand along it. The field decides, never the words.
 *
 * These walk the real door over this checkout's house, copied, with things of the test's own set in the grounds
 * (helpers/own-things.ts). None of them reads what a keeper has written about the garden wall, the sky or the rain, so a
 * keeper marking or renaming their own thing changes nothing here.
 */
import { afterEach, expect, test } from "bun:test";
import type { BaseHouse } from "../../interaction/base-house.ts";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";
import { measuredPlaces, ownHouse, type OwnFixture } from "./helpers/own-things.ts";
import { keepingPlacesFrom, keptKind } from "../src/world/kinds/kept.ts";

const NOON = Date.UTC(2026, 10, 29, 20, 0, 0);
afterEach(closeHouses);

const ROOM = "grounds";
type Spot = { id: string; x: number; z: number };
/** Two measured places of the grounds, for the test's wall to run past. Where a place does not list a thing in view the door
 *  refuses the closer look itself, and what a look says of it from there is interaction/test/along-out-of-view.test.ts's. */
const [HERE, THERE] = measuredPlaces(ROOM, 2) as [Spot, Spot];
const ALONG_IT = [HERE.id, THERE.id];

const wall = (fields: Record<string, unknown> = {}): OwnFixture => ({ id: "t-wall", name: "A test wall", detail: "A wall the test built, running past two places.", ...fields });
/** The grounds with the test's wall in view at the two places it runs past, and whatever else the case adds. */
const withWall = (fields: Record<string, unknown> = {}, more: { unmeasured?: string[] } = {}) => ownHouse(ROOM, {
  ...more, fixtures: [wall(fields)], see: { [HERE.id]: ["t-wall"], [THERE.id]: ["t-wall"] },
});

type Row = { id: string; far_eye_line: string; fix: unknown; distance_m: number | null; relation: string | null };
/** What the door says at a place: its words, and the row it holds for one thing in view (the look's facts carry every row). */
async function rowAt(place: string, thing: string, house: BaseHouse) {
  const look = await doorHouse({ home: `${ROOM}/${place}`, at: NOON, house }).door.look({ full: true });
  const things = (look.facts as { things?: Row[] }).things ?? [];
  return { text: look.text, row: things.find((t) => t.id === thing) };
}
/** A closer look at a thing by its name, from a place. */
const closer = async (place: string, name: string, house: BaseHouse, kinds?: Parameters<typeof doorHouse>[0]["kinds"]) =>
  (await doorHouse({ home: `${ROOM}/${place}`, at: NOON, house, ...(kinds ? { kinds } : {}) }).door.look({ closer: name })).text;

test("a fixture with no point and no flag is said as not placed on the plan, wherever it is in view", async () => {
  const house = withWall();
  for (const place of ALONG_IT) {
    const { text, row } = await rowAt(place, "t-wall", house);
    expect(row?.far_eye_line).toBe("[A test wall] | ? because unplaced in plan");   // the row read of the garden wall
    expect(text).toMatch(/not placed on the house's plan: [^\n]*a test wall/i);
  }
});

test("marked as running along, it reads beside you with no number at every place that lists it in view", async () => {
  const house = withWall({ along: true });
  for (const place of ALONG_IT) {
    const { text, row } = await rowAt(place, "t-wall", house);
    expect(row?.far_eye_line).toBe("[A test wall · beside you] | — because it runs along here");
    expect(row?.relation).toBe("along");
    expect(row?.fix).toBeNull();
    expect(row?.distance_m).toBeNull();
    // In the words: its own row among what is near, and no longer among what the plan doesn't place.
    expect(text).toContain("  [A test wall · beside you] | — because it runs along here");
    expect(text).not.toMatch(/not placed on the house's plan: [^\n]*a test wall/i);
  }
});

test("the flag decides: a wall given a point as well as the flag still reads as running along, never at a distance", async () => {
  const { row } = await rowAt(HERE.id, "t-wall", withWall({ along: true, at: [HERE.x + 30, 0, HERE.z + 30] }));
  expect(row?.far_eye_line).toBe("[A test wall · beside you] | — because it runs along here");
  expect(row?.fix).toBeNull();
});

test("a fixture can say it is all around in the walk file itself, as a thing's record always could", async () => {
  expect((await rowAt(HERE.id, "t-wall", withWall())).row?.far_eye_line).toBe("[A test wall] | ? because unplaced in plan");
  expect((await rowAt(HERE.id, "t-wall", withWall({ everywhere: true }))).row?.far_eye_line).toBe("[A test wall] | — because it has no one position");
});

test("a closer look at it says the same line at its head", async () => {
  expect((await closer(HERE.id, "a test wall", withWall())).split("\n")[0]).toContain("[A test wall] | ?");
  expect((await closer(HERE.id, "a test wall", withWall({ along: true }))).split("\n")[0]).toContain("[A test wall · beside you] | — because it runs along here");
});

// A read of the first cut: the places along the wall read right, and the same declaration broke down in four
// others. Each is a case here.

test("a fixture's flag is honoured beside a record of the same name: a bench with a point runs along once its keeper says so", async () => {
  const bench = { id: `${ROOM}/t-bench`, kind: "fixture", room: ROOM, floor: 0, at: [HERE.x + 3, HERE.z], name: "A test bench", detail: "A bench the test set three metres off." };
  const house = (fields: Record<string, unknown>) => ownHouse(ROOM, { records: [bench], fixtures: [{ id: "t-bench", name: bench.name, detail: bench.detail, ...fields }], see: { [HERE.id]: ["t-bench"] } });
  const today = await rowAt(HERE.id, "t-bench", house({}));
  expect(today.row?.fix).not.toBeNull();   // the control: its record places it, and unmarked it is measured
  expect(today.row?.distance_m).toBeCloseTo(3, 0);
  const marked = await rowAt(HERE.id, "t-bench", house({ along: true }));
  expect(marked.row?.far_eye_line).toBe("[A test bench · beside you] | — because it runs along here");
  expect(marked.row?.fix).toBeNull();
});

/** A sky, a rain gauge's reading and a lamp of the test's own: a record each, and the plain fixture a room's walk has for it. */
const sky = { id: `${ROOM}/t-sky`, kind: "fixture", room: ROOM, floor: 0, name: "A test sky", detail: "The sky the test hung over the grounds.", everywhere: true };
const rain = { id: `${ROOM}/t-rain`, kind: "fixture", room: ROOM, floor: 0, name: "A test reading", detail: "What the test's rain gauge says.", reading: true };
const lamp = { id: `${ROOM}/t-lamp`, kind: "fixture", room: ROOM, floor: 0, at: [HERE.x + 4, HERE.z], name: "A test lamp", detail: "A lamp the test set four metres off." };
const plain = (r: { id: string; name: string; detail: string }): OwnFixture => ({ id: r.id.slice(ROOM.length + 1), name: r.name, detail: r.detail });
/** The grounds with those three, and one more fixture in view beside them, as a keeper would write it in the walk file. */
const again = (id: string, name: string, fields: Record<string, unknown>) => ownHouse(ROOM, {
  records: [sky, rain, lamp],
  fixtures: [plain(sky), plain(rain), plain(lamp), { id, name, detail: `${name}, named twice.`, ...fields }],
  see: { [HERE.id]: ["t-sky", "t-rain", "t-lamp", id] },
});

test("all around still wins when the record behind a fixture says so, by the same name or by a thing it names", async () => {
  // The sky's own fixture has a record of the same name that is all around. An along on the fixture must not undo that.
  const sameName = await rowAt(HERE.id, "t-sky", ownHouse(ROOM, { records: [sky], fixtures: [{ ...plain(sky), along: true }], see: { [HERE.id]: ["t-sky"] } }));
  expect(sameName.row?.far_eye_line).toBe("[A test sky] | — because it has no one position");
  // A second fixture that names that record as its thing, and is flagged along: the record's all around still decides.
  const named = await rowAt(HERE.id, "sky-too", again("sky-too", "The same sky", { thing: `${ROOM}/t-sky`, along: true }));
  expect(named.row?.far_eye_line).toBe("[The same sky] | — because it has no one position");
});

test("a place nobody has measured still says what runs along it", async () => {
  const today = await rowAt(HERE.id, "t-wall", withWall({}, { unmeasured: [HERE.id] }));
  expect(today.row?.far_eye_line).toBe("[A test wall]");   // the control: an unmeasured place asks nothing and says nothing of where
  const marked = await rowAt(HERE.id, "t-wall", withWall({ along: true }, { unmeasured: [HERE.id] }));
  expect(marked.row?.far_eye_line).toBe("[A test wall · beside you] | — because it runs along here");
  expect(marked.row?.relation).toBe("along");
  expect(marked.text).toContain("[A test wall · beside you] | — because it runs along here");
});

test("a keeping place that runs along says so at the head of its closer look, measured place or not", async () => {
  // A shelf of the test's own that keeps things, flagged along by a line in the walk file, in view at the two places.
  const shelf = { id: `${ROOM}/t-shelf`, kind: "fixture", room: ROOM, floor: 0, at: [HERE.x + 2, HERE.z], y: 1.2, name: "A test shelf", detail: "A shelf the test put up.",
    keeps: { at: [HERE.id], how: "set it on the test's shelf", shut: false, cap: 12, invitation: "Is there something you'd like to find here again?" } };
  const house = (unmeasured: string[] = []) => ownHouse(ROOM, { records: [shelf], fixtures: [{ id: "t-shelf", name: shelf.name, detail: shelf.detail, along: true }], see: { [HERE.id]: ["t-shelf"], [THERE.id]: ["t-shelf"] }, unmeasured });
  const look = async (place: string, h: BaseHouse) => (await closer(place, "a test shelf", h, [keptKind(keepingPlacesFrom(h.things, h.walks, null))])).split("\n")[0];
  const measured = house();
  for (const place of ALONG_IT) expect(await look(place, measured)).toContain("[A test shelf · beside you] | — because it runs along here");
  // With the place's measured point taken away, the shelf still runs along it.
  expect(await look(HERE.id, house([HERE.id]))).toContain("[A test shelf · beside you] | — because it runs along here");
});

// A second read: a fixture that names a record and is also given a point of its own took the point and never
// asked the record what it is. So a sky named a second time with a point stopped being all around, and the rain became a thing
// some metres off. No fixture in the house writes both today; a keeper's hand could tomorrow.

test("a point on a fixture never undoes what the record it names says: the sky stays all around", async () => {
  const at = [HERE.x + 2, 1, HERE.z + 3];
  const sky2 = await rowAt(HERE.id, "sky-too", again("sky-too", "The same sky", { thing: `${ROOM}/t-sky`, along: true, at }));
  expect(sky2.row?.far_eye_line).toBe("[The same sky] | — because it has no one position");
  expect(sky2.row?.fix).toBeNull();
  // And with no flag of its own, only the point: still the sky.
  expect((await rowAt(HERE.id, "sky-too", again("sky-too", "The same sky", { thing: `${ROOM}/t-sky`, at }))).row?.far_eye_line).toBe("[The same sky] | — because it has no one position");
  // The closer look reads the same plan: its head says of this fixture what it says of the sky itself, in the closer look's own words.
  const house = again("sky-too", "The same sky", { thing: `${ROOM}/t-sky`, along: true, at });
  expect((await closer(HERE.id, "a test sky", house)).split("\n")[0]).toBe("[A test sky] | ? because it has no one position: it is all around");   // the known positive
  expect((await closer(HERE.id, "the same sky", house)).split("\n")[0]).toBe("[The same sky] | ? because it has no one position: it is all around");
});

test("nor does it make a reading into a thing nearby: the rain named twice with a point is still a reading", async () => {
  const house = again("rain-too", "The same rain", { thing: `${ROOM}/t-rain`, at: [HERE.x + 2, 1, HERE.z + 3] });
  const got = await rowAt(HERE.id, "rain-too", house);
  expect(got.row?.far_eye_line).toBe("[The same rain]");   // a reading: no where, and no question about one
  expect(got.row?.fix).toBeNull();
  expect(got.text).not.toMatch(/not placed on the house's plan: [^\n]*same rain/i);
  // The closer look at a reading has no row at its head at all: it opens with what the thing is, as the reading's own does.
  expect((await closer(HERE.id, "a test reading", house)).split("\n")[0]).toBe(rain.detail);   // the known positive
  const text = await closer(HERE.id, "the same rain", house);
  expect(text.split("\n")[0]).toBe("The same rain, named twice.");
  expect(text).not.toMatch(/brg|@you|\| \?/);   // no bearing, no range from your feet, and no question about where
});

test("an ordinary thing named by a fixture is still measured from the fixture's own point when it has one", async () => {
  // The control for the two cases above: the point is the fixture's to give. Move it, and the distance moves with it.
  const at = async (dx: number) => (await rowAt(HERE.id, "lamp-too", again("lamp-too", "The same lamp", { thing: `${ROOM}/t-lamp`, at: [HERE.x + dx, 1, HERE.z] }))).row;
  const near = await at(5), far = await at(15);
  // The fix's own range, not only the row's distance: a distance alone can come from a rounded bearing with the fix gone.
  expect((near?.fix as { range_m?: number } | null)?.range_m).toBeCloseTo(5, 0);
  expect((far?.fix as { range_m?: number } | null)?.range_m).toBeCloseTo(15, 0);
  expect(near?.distance_m).toBeCloseTo(5, 0);
  expect(far?.distance_m).toBeCloseTo(15, 0);
});
