/**
 * Whose rooms a person's page may read is each agent's own yes, and the household keeps the list: chat-open.json beside its house
 * file. The base opens none. A list that won't read opens none, and the page still starts.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRooms, roomTalk } from "../chat.ts";

const saved = { house: process.env.COMMONS_HOUSE, walks: process.env.COMMONS_HOUSEHOLD_WALKS };
const dirs: string[] = [];
afterEach(() => {
  for (const [k, v] of [["COMMONS_HOUSE", saved.house], ["COMMONS_HOUSEHOLD_WALKS", saved.walks]] as const)
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function household(open: string | null): void {
  const dir = mkdtempSync(join(tmpdir(), "chat-open-")); dirs.push(dir);
  writeFileSync(join(dir, "house.json"), JSON.stringify({ rooms: {}, household: { humans: ["jo"], siblings: ["ellis", "ash"] } }));
  if (open !== null) writeFileSync(join(dir, "chat-open.json"), open);
  process.env.COMMONS_HOUSE = join(dir, "house.json");
  delete process.env.COMMONS_HOUSEHOLD_WALKS;
}

test("the household's own list opens the rooms of the agents who said yes, and only theirs", () => {
  household(JSON.stringify({ open: { ellis: "in the kitchen, 12-20" } }));
  const rooms = loadRooms();
  expect(rooms.open).toEqual({ ellis: "in the kitchen, 12-20" });
  expect(roomTalk("x", { ...rooms, channels: { x: "ellis" } }).open).toBe(true);
  expect(roomTalk("y", { ...rooms, channels: { y: "ash" } })).toMatchObject({ open: false });
});

test("a household with no list of its own gets the base's, which opens none", () => {
  household(null);
  expect(loadRooms().open).toEqual({});
});

test("a list that won't read opens none, and doesn't stop the page", () => {
  household('{"open": ');
  expect(loadRooms().open).toEqual({});
});
