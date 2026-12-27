/** The den's voice (tools/den-voice.ts): each line once, the show named once, and a line that came too soon kept for its turn. And a house made
 *  before the den was built gets its room (tools/house.ts addNewRooms) without a word of its own file changing. */
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { denVoice, type Showing } from "../../tools/den-voice.ts";
import { addNewRooms } from "../../tools/house.ts";

function den() {
  const said: any[] = []; let on: Showing = {}, status = 200, here = true;
  const look = denVoice({ showing: async () => on, say: async (b) => { said.push(b); return b.gather ? { status: 200 } : { status, spoken: status === 200 && here }; } });
  return { look, said, show: (title: string, words: string, station = "7.1") => { on = { on: true, title, station, line: { words } }; }, off: () => { on = { on: false }; }, soon: (v: boolean) => { status = v ? 429 : 200; }, empty: (v: boolean) => { here = !v; } };
}

test("each line is said once, and the show's name only when it changes; the same words from another show are another line", async () => {
  const d = den();
  expect(await d.look()).toBeNull(); expect(d.said).toEqual([]);
  d.show("The Night Mail", "A train comes in."); expect(await d.look()).toBe("(The Night Mail, on 7.1.) A train comes in.");
  expect(await d.look()).toBeNull();
  d.show("The Night Mail", "Good night, everyone."); expect(await d.look()).toBe("Good night, everyone.");
  d.show("The Harbour", "Good night, everyone."); expect(await d.look()).toBe("(The Harbour, on 7.1.) Good night, everyone.");
  d.off(); expect(await d.look()).toBeNull();
});

test("too soon, and the line waits for its turn; nobody in there, and it's had its moment", async () => {
  const d = den(); d.show("The Harbour", "A boat comes in.");
  d.soon(true); expect(await d.look()).toBeNull(); d.soon(false); expect(await d.look()).toContain("A boat comes in.");
  d.empty(true); d.show("The Harbour", "It goes out again."); expect(await d.look()).toBeNull(); d.empty(false); expect(await d.look()).toBeNull();
  d.show("The Harbour", "Gulls."); expect(await d.look()).toBe("Gulls.");
});

test("a house made before a room was built gets the room, and keeps every word of its own", () => {
  const dir = mkdtempSync(join(tmpdir(), "new-rooms-")), own = join(dir, "own.json"), base = join(dir, "base.json");
  try {
    const mine = { household: { humans: ["jo"] }, rooms: [{ id: "kitchen", name: "Jo's kitchen", description: "mine" }] };
    writeFileSync(own, JSON.stringify(mine)); writeFileSync(base, JSON.stringify({ rooms: [{ id: "kitchen", name: "the kitchen" }, { id: "den", name: "the den", air: { seconds: 45 } }] }));
    expect(addNewRooms(own, base)).toEqual(["den"]);
    expect(JSON.parse(readFileSync(own, "utf8"))).toEqual({ ...mine, rooms: [...mine.rooms, { id: "den", name: "the den", air: { seconds: 45 } }] });
    expect(addNewRooms(own, base)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
