import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOARD, aboutWords, firstSound, staySound, withinEarshot } from "../../interaction/sounds.ts";
import { loadAvatarCatalog } from "../../interaction/mind-forms.ts";
import { NEXT, sounds } from "../src/world/kinds/sounds.ts";

// What the tower's ears promise: you hear who's about and never who it is; nobody asleep and nothing past a shut door; the weather
// in a line is the weather there is; and the lorry keeps to a lull after dark.

const NIGHT = Date.UTC(2026, 11, 24, 4), walk = (room: string) => JSON.parse(readFileSync(join(import.meta.dir, `../../godot/data/walk/${room}.json`), "utf8")).places as Record<string, { ways: Record<string, string> }>;
const reading = (condition: string, wind_mph: number, minutes = 20) => ({ condition, wind_mph, temp_f: 58, elevation: -20, observed_at: new Date(NIGHT - minutes * 60_000).toISOString() });
const world = (o: { awake?: Record<string, string[]>; shut?: string[]; yard?: unknown }) => ({
  now: NIGHT, entity: (id: string) => ({ data: id === "yard" && o.yard ? { reading: o.yard } : {} }),
  at: (r: string, p: string) => o.awake?.[`${r}/${p}`] ?? [], closed: (r: string) => (o.shut ?? []).includes(r), sound: (who: string) => (who === "birch" ? "Something rolls a little way in a tin." : null),
}) as never;
const heard = (at: string, w: never) => { const [room, place] = at.split("/"); return sounds.describe!({} as never, { who: "ash", room, place } as never, w); };
const listen = (at: string, w: never) => { const [room, place] = at.split("/"); return sounds.verbs!["sounds.listen"]!.run({ id: "ash", room, place } as never, {}, w).words as string; };

test("somebody you can't see is heard, in their own words and without their name; somebody a step away is left to the arrival, unless you hold still", () => {
  const w = world({ awake: { "lookout/catwalk": ["birch"], "lookout/landing": ["wren"], "lookout/door": ["ash"] } });
  expect(heard("lookout/door", w)).toBe("There's somebody out on the north side of the catwalk. Something rolls a little way in a tin.");
  expect(listen("lookout/door", w)).toContain(`There's somebody out at the head of the stair. ${BOARD}`);
  expect(`${heard("lookout/door", w)} ${listen("lookout/door", w)}`).not.toMatch(/birch|\bwren\b/i);
});

test("from the hill you hear the cab, and not past a shut door; and the stair's side and the hill's side never hear each other", () => {
  const awake = { "lookout/on-stool": ["birch"], "lookout/catwalk": ["wren"] };
  expect(heard("ridge/catwalk", world({ awake }))).toBe("There's somebody in the cab, past the open door. Something rolls a little way in a tin.");
  expect(heard("ridge/catwalk", world({ awake, shut: ["lookout"] }))).toBeUndefined();
  expect(heard("ridge/cab-door", world({ awake }))).toBe("There's somebody in the cab, past the open door."); // told whole a step back
  expect(withinEarshot("ridge/catwalk")).not.toContain("lookout/catwalk");
});

test("nothing's heard through a shut door, the stove included; and you can fall asleep listening", () => {
  for (const [at, air] of [["ridge/catwalk", "calm"], ["lookout/stool", "light"], ["lookout/stool", "breeze"]] as const) {
    const over = (shut: boolean) => [0, 1, 2, 3, 4, 5].flatMap((n) => { const when = { part: "night" as const, now: NIGHT + n * 20 * 60_000, shut }; return [firstSound(at, air, when), staySound(at, air, null, when)]; }).filter(Boolean).join(" ");
    expect(over(false)).toMatch(/open door|its stop/); expect(over(true)).not.toMatch(/open door|its stop/); expect(over(true)).toBeTruthy();
  }
  expect(sounds.verbs!["sounds.listen"]!.keepAwake).toBe(false);
});

test("a full cab is a roomful, not a page", () => {
  const all = ["door", "firefinder", "stool", "on-stool", "shelf"].map((p, i) => ({ at: `lookout/${p}`, sound: `Sound ${i}.` }));
  expect(aboutWords("ridge/catwalk", all)).toBe("There's a roomful in the cab, past the open door. Sound 0. Sound 1. Sound 2.");
});

test("with the weather unread or stale nothing's said of it, and the lorry's only for a lull after dark", () => {
  for (const yard of [undefined, reading("sunny", 9, 121), { ...reading("sunny", 9), observed_at: "2026-21-23T00:15:00Z" }]) expect(heard("lookout/door", world({ yard }))).toBeUndefined();
  const windy = world({ yard: reading("sunny", 9) }), noticed = heard("lookout/door", windy)!;
  expect(noticed).toBeTruthy(); expect(heard("lookout/stool", windy)).toBeUndefined(); // once, as you come in, and not at every spot
  expect(listen("lookout/stool", windy)).toContain(noticed); expect(listen("lookout/door", windy)).not.toContain(noticed);
  const over = (air: "calm" | "light" | "breeze", part: "night" | "day") => [0, 1, 2, 3].map((n) => staySound("lookout/catwalk", air, null, { part, now: NIGHT + n * 20 * 60_000 })).join(" ");
  expect(over("calm", "night")).toContain("lorry"); expect(over("light", "night")).toContain("lorry");
  for (const said of [over("calm", "day"), over("light", "day"), over("breeze", "night")]) expect(said).not.toContain("lorry");
  expect(firstSound("lookout/catwalk", "breeze", { part: "night", now: NIGHT })).toBeUndefined(); // the catwalk's wind is said already
});

test("every place named is somewhere you can stand, and 'a step away' is what the walks say it is", () => {
  const spots = [...new Set([...withinEarshot("lookout/door"), "lookout/door"])];
  for (const at of spots) {
    const [room, place] = at.split("/") as [string, string];
    const ways = Object.values(walk(room)[place]!.ways).map((to) => (to.includes("/") ? to : `${room}/${to}`)).filter((to) => spots.includes(to));
    expect(new Set(NEXT[at]), at).toEqual(new Set(ways));
  }
});

test("a body's sound is read from the household's file, by the body", () => {
  const dir = mkdtempSync(join(tmpdir(), "sounds-"));
  try {
    writeFileSync(join(dir, "bodies.json"), JSON.stringify({ figures: { ann: { kind: "skeletal", sound: " Boots. " }, "ann-lamp": { of: "ann", kind: "shape", sound: "A small click." }, bo: { kind: "skeletal" } } }));
    expect(loadAvatarCatalog({ householdFile: join(dir, "bodies.json") }).sounds).toEqual({ ann: "Boots.", "ann-lamp": "A small click." });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
