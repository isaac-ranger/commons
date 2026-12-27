/**
 * The row of who's in the room with you, on a person's page of the house. An empty room is only called empty when the page has been told where everyone is.
 */
import { expect, test } from "bun:test";
import { company, litFor } from "../../home/web/shared/who-here.js";

const at = (name: string, room: string, asleep = false) => ({ name, at: { room, place: "door" }, asleep });
const walkers = [at("birch", "living", true), at("jo", "living"), at("wren", "river"), at("reed", "living")];
const names = (c: ReturnType<typeof company>) => c?.here.map((w: { name: string }) => w.name);

test("your own room's company, in a steady order, without you", () => {
  const c = company({ me: "jo", walkers, everyone: true, onDeck: false });
  expect(c?.room).toBe("living");
  expect(names(c)).toEqual(["birch", "reed"]);
  expect(names(company({ me: "wren", walkers, everyone: true }))).toEqual([]);
});

test("where the page wasn't told, or you're aboard, it doesn't call the room empty", () => {
  expect(company({ me: "jo", walkers: [walkers[1]], everyone: false })?.known).toBe(false);
  expect(company({ me: "jo", walkers, everyone: true, onDeck: true })).toEqual({ room: "verdemere-deck", known: false, here: [] });
  expect(company({ me: "jo", walkers: [], everyone: true })).toBeNull();
});

test("a name stays lit about as long as its line takes to read", () => {
  expect(litFor(0)).toBe(6000);
  expect(litFor(200)).toBe(16000);
  expect(litFor(5000)).toBe(30000);
});
