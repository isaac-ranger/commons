import { baseHouse } from "../base-house.ts";
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { allThings } from "../things.ts";
import { roomThings } from "../room-distances.ts";

// One reader for everything placed (docs/things.md): the base's things, then a household's own laid over them. Trying
// to add a bootjack with one record used to take three edits, because nothing read a household's file. These are the cases a
// stranger meets: adding a thing, moving one of the base's, taking one away, and getting a record wrong.

const WALKS = baseHouse({}).walks;
const BASE = join(import.meta.dir, "..", "..", "base", "things.json");
function household(things: unknown[]) {
  const f = join(mkdtempSync(join(tmpdir(), "things-")), "things.json");
  writeFileSync(f, JSON.stringify({ schema: "house-thing/1", things }));
  return f;
}

test("with no household file the house has the base's things, and says no household file was read", () => {
  const r = allThings({ base: BASE, household: null });
  expect(r.things.length).toBeGreaterThan(200);
  expect(r.things.find((t) => t.id === "commons/noticeboard")?.kind).toBe("noticeboard");
  expect(r.household).toBeNull();
  expect(r.problems).toEqual([]);
});

test("a household adds a thing of its own with one record", () => {
  const f = household([{ id: "commons/bootjack", kind: "bootjack", name: "A bootjack", room: "commons", floor: 0, at: [-9.2, -3.1], y: 0.1, detail: "Oak, worn pale where heels go." }]);
  const r = allThings({ base: BASE, household: f });
  const jack = r.things.find((t) => t.id === "commons/bootjack");
  expect(jack?.name).toBe("A bootjack");
  expect(jack?.from).toBe("household");
  expect(r.things.length).toBe(allThings({ base: BASE, household: null }).things.length + 1);
});

test("a household record with a base thing's id is laid over it: the board moves, and keeps everything it did not say", () => {
  const f = household([{ id: "commons/noticeboard", kind: "noticeboard", at: [-6.73, 0.35] }]);
  const board = allThings({ base: BASE, household: f }).things.find((t) => t.id === "commons/noticeboard")!;
  expect(board.at).toEqual([-6.73, 0.35]);
  expect(board.name).toBe("The household noticeboard");
  expect(board.face).toBe("west");
});

test("a household can take one of the base's things out of its own house", () => {
  const f = household([{ id: "commons/pumpkin-corner", kind: "furniture", gone: true }]);
  const r = allThings({ base: BASE, household: f });
  expect(r.things.some((t) => t.id === "commons/pumpkin-corner")).toBe(false);
});

test("a record that isn't a thing is named as a problem and left out, and the rest of the house still stands", () => {
  const f = household([{ kind: "lamp", name: "no id" }, { id: "commons/lamp", name: "no kind" }, { id: "commons/good", kind: "lamp", room: "commons", at: [-9, 0] }, "not a record"]);
  const r = allThings({ base: BASE, household: f });
  expect(r.things.some((t) => t.id === "commons/good")).toBe(true);
  expect(r.things.some((t) => t.id === "commons/lamp")).toBe(false);
  expect(r.problems.length).toBe(3);
  expect(r.problems.join(" ")).toContain("no id");
});

test("a household file that can't be read is a problem said plainly, never an empty house", () => {
  const f = join(mkdtempSync(join(tmpdir(), "things-")), "things.json");
  writeFileSync(f, "{ not json");
  const r = allThings({ base: BASE, household: f });
  expect(r.things.length).toBeGreaterThan(200);
  expect(r.problems[0]).toContain("couldn't be read");
});

test("a things file that parses but holds no list is said as that, for a bare null as for anything else", () => {
  // A file can be read and still not be a things file. JSON's own null is the case that shares a value with "couldn't read it" if
  // the reader isn't careful: it parsed, so the problem is the missing list, never an unreadable file and never silence.
  for (const body of ["null", "{}", "[]", "7"]) {
    const f = join(mkdtempSync(join(tmpdir(), "things-")), "things.json");
    writeFileSync(f, body);
    const ours = allThings({ base: BASE, household: f });
    expect(ours.things.length).toBeGreaterThan(200);
    expect(ours.problems.join(" ")).toContain('has no "things" list');
    expect(ours.problems.join(" ")).not.toContain("couldn't be read");
    const asBase = allThings({ base: f, household: null });
    expect(asBase.things).toEqual([]);
    expect(asBase.rooms).toEqual({});
    expect(asBase.problems.join(" ")).toContain('has no "things" list');
  }
});

test("the room's measured things include the household's own (the reader the look and the page both stand on)", () => {
  const f = household([{ id: "commons/bootjack", kind: "bootjack", name: "A bootjack", room: "commons", floor: 0, at: [-9.2, -3.1], y: 0.1 }]);
  const things = roomThings(WALKS, "commons", undefined, { household: f });
  expect(things?.find((t: any) => t.id === "bootjack")?.position).toEqual([-9.2, 0.1, -3.1]);
});

// The layer's reader (the human behind this repository: "updates don't ruin whatever customization was built"). A
// household says only where it differs, so what it didn't touch keeps arriving from the base underneath. Before this, a record laid
// over a base thing had to repeat its kind, and writing one field inside `keeps` replaced the base's whole `keeps`.

test("a household record laid over a base thing needs no kind: it says only what differs", () => {
  const f = household([{ id: "commons/noticeboard", at: [-6.73, 0.35] }]);
  const r = allThings({ base: BASE, household: f });
  const board = r.things.find((t) => t.id === "commons/noticeboard")!;
  expect(r.problems).toEqual([]);
  expect(board.kind).toBe("noticeboard");
  expect(board.at).toEqual([-6.73, 0.35]);
  expect(board.name).toBe("The household noticeboard");
});

test("a new thing still needs a kind, and is named as a problem without one", () => {
  const r = allThings({ base: BASE, household: household([{ id: "commons/no-such-thing", name: "no kind" }]) });
  expect(r.things.some((t) => t.id === "commons/no-such-thing")).toBe(false);
  expect(r.problems.join(" ")).toContain("commons/no-such-thing has no kind");
});

test("one field written inside keeps is laid over that field alone: the rest of keeps still follows the base", () => {
  const base = allThings({ base: BASE, household: null }).things.find((t) => t.id === "library/tea-tray")! as any;
  const f = household([{ id: "library/tea-tray", keeps: { invitation: "Leave something on our tray?" } }]);
  const tray = allThings({ base: BASE, household: f }).things.find((t) => t.id === "library/tea-tray")! as any;
  expect(tray.keeps.invitation).toBe("Leave something on our tray?");
  expect(tray.keeps.cap).toBe(base.keeps.cap);
  expect(tray.keeps.how).toBe(base.keeps.how);
  expect(tray.keeps.example).toEqual(base.keeps.example);
});

test("a stand-in replaces the base's example whole: nothing of the kit's thing shows through ours", () => {
  const base = allThings({ base: BASE, household: null }).things.find((t) => t.id === "library/tea-tray")! as any;
  expect(base.keeps.example.tell).toMatch(/ears/); // the hare shows its ears from across the room; a spool that says no tell must not inherit them
  const f = household([{ id: "library/tea-tray", keeps: { example: { form: "a spool of red cotton, half used" } } }]);
  const tray = allThings({ base: BASE, household: f }).things.find((t) => t.id === "library/tea-tray")! as any;
  expect(tray.keeps.example).toEqual({ form: "a spool of red cotton, half used" });
  expect(tray.keeps.cap).toBe(base.keeps.cap);
});

test("null crosses as a value: example null is ours-begins-empty, and is not the same as saying nothing", () => {
  const f = household([{ id: "library/tea-tray", keeps: { example: null } }]);
  const tray = allThings({ base: BASE, household: f }).things.find((t) => t.id === "library/tea-tray")! as any;
  expect(tray.keeps.example).toBeNull();
  expect("example" in tray.keeps).toBe(true);
  expect(tray.keeps.cap).toBeGreaterThan(0);
});

test("the record says which paths are the household's own, one level down where it wrote inside a field", () => {
  const f = household([{ id: "library/tea-tray", name: "Our tray", keeps: { example: null } }]);
  const tray = allThings({ base: BASE, household: f }).things.find((t) => t.id === "library/tea-tray")! as any;
  expect([...tray.household].sort()).toEqual(["keeps", "keeps.example", "name"]);
});

test("a list is one value: a household's at replaces the base's, it is never merged into it", () => {
  const f = household([{ id: "commons/noticeboard", at: [1, 2] }]);
  expect(allThings({ base: BASE, household: f }).things.find((t) => t.id === "commons/noticeboard")!.at).toEqual([1, 2]);
});

test("a household's plain word outranks the base's seasonal one: rewrite the doors' detail and it reads as yours all year", () => {
  const base = allThings({ base: BASE, household: null }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(base.detail_by_season.fall).toBeString();
  const mine = allThings({ base: BASE, household: household([{ id: "commons/front-doors", detail: "Our doors, painted red the summer we moved in." }]) }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(mine.detail).toBe("Our doors, painted red the summer we moved in.");
  expect(mine.detail_by_season).toBeUndefined();
  // its own seasons stay beside its plain word, and the base's fall line does not come back over "Our doors." (merging the base's
  // seasons back in put the kit's words on a thing the household had rewritten)
  const both = allThings({ base: BASE, household: household([{ id: "commons/front-doors", detail: "Our doors.", detail_by_season: { winter: "Our doors, a wreath on each." } }]) }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(both.detail_by_season).toEqual({ winter: "Our doors, a wreath on each." });
  // a household that writes a season and leaves the plain word alone adds to the base's seasons
  const season = allThings({ base: BASE, household: household([{ id: "commons/front-doors", detail_by_season: { winter: "A wreath on each door." } }]) }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(season.detail).toBe(base.detail);
  expect(season.detail_by_season).toEqual({ ...base.detail_by_season, winter: "A wreath on each door." });
  // and a household that says nothing of the detail keeps the base's seasons
  const other = allThings({ base: BASE, household: household([{ id: "commons/front-doors", name: "The red doors" }]) }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(other.detail_by_season).toEqual(base.detail_by_season);
});

// Three ways the reader lost or mislabelled a household's own words.

test("a household's own seasonal word survives its own plain word, whichever row comes first (the winter star on the shelf)", () => {
  // garage/shelves is the plan's old id for garage/shelves-west (base/plan-links.json), so both rows fold onto the west shelf.
  const star = { id: "garage/shelves", detail_by_season: { winter: "A paper star hangs from the top shelf." } };
  const plain = { id: "garage/shelves-west", detail: "Our shelves, the paint tins in rows." };
  for (const rows of [[star, plain], [plain, star], [{ id: "garage/shelves-west", ...{ detail: plain.detail, detail_by_season: star.detail_by_season } }]]) {
    const r = allThings({ base: BASE, household: household(rows) });
    const shelf = r.things.find((t) => t.id === "garage/shelves-west")! as any;
    expect(r.problems).toEqual([]);
    expect(shelf.detail).toBe("Our shelves, the paint tins in rows.");
    expect(shelf.detail_by_season).toEqual({ winter: "A paper star hangs from the top shelf." });
  }
});

test("where the household wrote the plain word, only its own seasons stay: the base's seasonal word for that field is outranked, in either order", () => {
  const base = allThings({ base: BASE, household: null }).things.find((t) => t.id === "commons/front-doors")! as any;
  expect(Object.keys(base.detail_by_season)).toEqual(["fall"]);
  const winter = { id: "commons/front-doors", detail_by_season: { winter: "Our doors, a wreath on each." } }, plain = { id: "commons/front-doors", detail: "Our doors." };
  for (const rows of [[winter, plain], [plain, winter]]) {
    const doors = allThings({ base: BASE, household: household(rows) }).things.find((t) => t.id === "commons/front-doors")! as any;
    expect(doors.detail).toBe("Our doors.");
    expect(doors.detail_by_season).toEqual({ winter: "Our doors, a wreath on each." });
  }
});

test("a path is marked as the household's when it is first introduced, even where the base has no such field (says.winter)", () => {
  const base = allThings({ base: BASE, household: null }).things.find((t) => t.id === "commons/noticeboard")! as any;
  expect(base.says).toBeUndefined();
  const board = allThings({ base: BASE, household: household([{ id: "commons/noticeboard", says: { winter: "Frost on the glass." } }]) }).things.find((t) => t.id === "commons/noticeboard")! as any;
  expect(board.says).toEqual({ winter: "Frost on the glass." });
  expect([...board.household].sort()).toEqual(["says", "says.winter"]);
});

test("an omitted kind keeps the base's; a malformed one is a problem said plainly, and never wipes the kind (kind null)", () => {
  for (const bad of [null, "", 7, ["noticeboard"]]) {
    const r = allThings({ base: BASE, household: household([{ id: "commons/noticeboard", kind: bad, name: "Ours" }]) });
    const board = r.things.find((t) => t.id === "commons/noticeboard")!;
    expect(board.kind).toBe("noticeboard");
    expect(board.name).toBe("The household noticeboard"); // the record was left out whole, not half applied
    expect(r.problems.length).toBe(1);
    expect(r.problems[0]).toContain("commons/noticeboard");
    expect(r.problems[0]).toContain("kind");
    expect(r.problems[0]).not.toContain("has no kind"); // that is the other fault, a new thing that never said one
  }
});

test("a thing that is wholly the household's carries the same list of what it wrote, so both readers can tell its words are its keeper's", () => {
  const rows = [{ id: "commons/bootjack", kind: "bootjack", name: "A bootjack", room: "commons", detail: "Oak, worn pale where heels go.", says: { winter: "Mud on it." } }];
  const jack = allThings({ base: BASE, household: household(rows) }).things.find((t) => t.id === "commons/bootjack")! as any;
  expect(jack.from).toBe("household");
  expect([...jack.household].sort()).toEqual(["detail", "name", "room", "says", "says.winter"]);
  // and a second row for the same thing folds into that list, as it does over one of the base's
  const two = allThings({ base: BASE, household: household([...rows, { id: "commons/bootjack", detail_by_season: { winter: "Mud on it, drying." } }, { id: "commons/bootjack", detail: "Oak." }]) }).things.find((t) => t.id === "commons/bootjack")! as any;
  expect(two.kind).toBe("bootjack");
  expect(two.detail).toBe("Oak.");
  expect(two.detail_by_season).toEqual({ winter: "Mud on it, drying." });
  expect(two.household).toContain("detail_by_season.winter");
});
