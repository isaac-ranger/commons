#!/usr/bin/env bun
/**
 * Everything placed in the house, as one list of one record: base/things.json.
 *
 *   bun tools/base-things.ts [--check]     write base/things.json and say what it holds; --check writes nothing and
 *                                          exits 1 if the file on disk differs from what the sources give now
 *
 * Until Godot leaves, the sources are still v3's files under godot/data: place_layers.json (each fixture's
 * measured position), house_layout.json (rooms and furniture), props.json, rugs.json, paintings.json, seats.json. This only
 * carries them: it rewords nothing and invents no position. What has no position is listed with `spot` (where it is said to be)
 * and counted, never guessed. Units are v3's: metres, x east, z south; `y` is height above the ground floor's floor.
 */
import { baseHouse } from "../interaction/base-house.ts";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { keepsFaults } from "../interaction/keeps.ts";
import { readShipped, shippedFaults } from "../interaction/kept-places.ts";

const ROOT = join(import.meta.dir, "..");
const HOUSE = baseHouse();
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const r2 = (n: number) => Math.round(n * 100) / 100;

type Thing = { id: string; kind: string; room: string | null; floor?: number; at?: [number, number]; y?: number; face?: string; size?: [number, number] | number;
  look?: string; name?: string; detail?: string; spot?: string; space?: string; everywhere?: boolean;
  /** Two different facts that v3 both calls "seasons" (found under one name): the seasons a thing is
   *  there in at all (a prop's only_in), and what a thing looks like in each season (a fixture's words by season). */
  seasons?: string[]; detail_by_season?: Record<string, string>;
  /** How the engine measures it, carried as the export says: a ring you walk on (only its height is read), a pair
   *  (each member's own point: the carriage lamps), a reading that is no thing with a place (rain). */
  ring?: boolean; pair?: { at: [number, number]; y: number }[]; reading?: boolean; from: string };
const things: Thing[] = [];
const layout = read(HOUSE.plan);
const rooms: { id: string; x: number; z: number; w: number; d: number; floor: number }[] = layout.rooms;
const roomAt = (x: number, z: number, floor: number) => rooms.find((r) => r.floor === floor && x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d)?.id ?? null;
const floorOf = (id: string) => rooms.find((r) => r.id === id)?.floor;

// 1. what each place is said to hold, with the position the scene gave it. The house's rooms share the house's own space. A room
// that is a world of its own (place_layers' owner_rooms: the river, the trailhead, the lookout) is measured in a space of its own,
// which is named on each of its things and never mixed with the house's (or the register box lands in the atrium).
const layers = read(HOUSE.placeBook);
const said = (room: string, place: any, space?: string) => {
  for (const c of place.physical?.contents ?? []) {
    const p = c.position as [number, number, number] | undefined;
    things.push({ id: `${room}/${c.id}`, kind: c.role ?? "fixture", room, floor: space ? place.physical?.floor_index : floorOf(room), ...(space ? { space } : {}),
      ...(p ? { at: [r2(p[0]), r2(p[2])], y: r2(p[1]) } : {}), name: c.name, detail: c.detail, ...(c.everywhere ? { everywhere: true } : {}), ...(c.ring ? { ring: true } : {}), ...(c.reading ? { reading: true } : {}),
      ...(Array.isArray(c.pair) && c.pair.length === 2 ? { pair: c.pair.map((q: number[]) => ({ at: [r2(q[0]!), r2(q[2]!)], y: r2(q[1]!) })) } : {}),
      ...(c.seasons ? { detail_by_season: c.seasons } : {}), from: "place_layers.json" } as Thing);
  }
};
for (const [room, place] of Object.entries<any>(layers.places)) said(room, place);
for (const [room, place] of Object.entries<any>(layers.owner_rooms ?? {})) said(room, place, place.physical?.coordinate_space ?? `${room}: its own space`);
// A piece the plan draws and a place describes (the kitchen's fridge) is one thing: the description keeps its measured point and
// takes the plan's footprint as its size. A piece whose label isn't the place's word for it (the garage's "shelves" is its
// "shelves-west") is named to its record by hand in base/plan-links.json; a link to a record that isn't a place's, or one already
// given a footprint, stops the tool, as a hand note about nothing does. A piece linked to a prop (the Commons' "coat rack + plant"
// is the prop the walk calls its coat rack) is absorbed: the prop keeps its own point and size, placed by hand and finer than the
// plan's, and must stand in the piece's room.
const linksFile = join(ROOT, "base", "plan-links.json");
const linksJson = existsSync(linksFile) ? JSON.parse(readFileSync(linksFile, "utf8")) : {};
const links: Record<string, string> = linksJson.links ?? {};
// A piece the plan draws that stands for nothing a visitor meets (the arcade draws its own furniture by its own offsets) is dropped,
// with why, in `drops`; like a link, a drop that names no piece stops the tool.
const drops: Record<string, string> = linksJson.drops ?? {};
const dropped = new Set<string>();
const linked = new Set<string>();
const toProps = new Map<string, { to: string; room: string }>();
const counts = new Map<string, number>(); let merged = 0;
const partsOf = new Map<string, { at: [number, number]; size: [number, number] }[]>();
for (const f of layout.furniture) {
  const key = `${f.room}/${String(f.label).replace(/\W+/g, "-")}`, n = (counts.get(key) ?? 0) + 1; counts.set(key, n);
  const mid: [number, number] = [r2(f.x + f.w / 2), r2(f.z + f.d / 2)], size: [number, number] = [r2(f.w), r2(f.d)];
  const id = n > 1 ? `${key}-${n}` : key, to = links[id];
  if (drops[id] !== undefined) { dropped.add(id); continue; }
  if (to !== undefined && to.startsWith("prop-")) { toProps.set(id, { to, room: f.room }); linked.add(id); continue; } // checked once props are read
  if (to !== undefined) {
    const target = things.find((t) => t.id === to);
    // Several pieces linked to one record are its parts (the glade's three logs are its log benches):
    // gathered here in plan order and laid on after the loop. A record already sized another way still stops the tool.
    if (!target || (target.from !== "place_layers.json" && !partsOf.has(to))) throw new Error(`base/plan-links.json: ${id} -> ${to}, ${target ? "which already has a footprint or isn't a place's record" : "which no place describes"}`);
    if (!partsOf.has(to)) partsOf.set(to, []);
    partsOf.get(to)!.push({ at: mid, size }); target.from = "place_layers.json + house_layout.json"; linked.add(id); merged++; continue;
  }
  const said = n === 1 ? things.find((t) => t.id === key && t.from === "place_layers.json") : undefined;
  if (said) { said.size = size; said.at ??= mid; said.from = "place_layers.json + house_layout.json"; merged++; continue; }
  things.push({ id: n > 1 ? `${key}-${n}` : key, kind: "furniture", room: f.room, floor: f.floor, at: mid, size, name: f.label, from: "house_layout.json" });
}
for (const id of Object.keys(links)) if (!linked.has(id)) throw new Error(`base/plan-links.json: ${id} names no piece of the plan`);
for (const id of Object.keys(drops)) if (!dropped.has(id)) throw new Error(`base/plan-links.json: drops ${id}, which names no piece of the plan`);
// One piece: the record takes its footprint as its size, as a piece whose label matches does. Several: the record keeps its own
// point and has no single size; its `parts` say where each piece is drawn and how big, and a range is measured to the nearest.
for (const [to, parts] of partsOf) {
  const target = things.find((t) => t.id === to)!;
  if (parts.length === 1) { target.size = parts[0]!.size; target.at ??= parts[0]!.at; }
  else (target as any).parts = parts;
}
// 3. props, rugs, pictures: placed by hand in their own files
// A prop is placed by its own point, or it stands on a piece of furniture named [room, label, which] and takes that piece's middle.
read(HOUSE.props).props.forEach((p: any, i: number) => {
  let at: [number, number] | undefined = p.at ? [r2(p.at[0]), r2(p.at[1])] : undefined, floor: number = p.floor ?? 0, room: string | null = null, spot: string | undefined;
  if (!at && Array.isArray(p.furniture)) {
    // v3's own rule: the label matches when the plan's label contains it, whatever the case.
    const [fr, label, which] = p.furniture, f = layout.furniture.filter((x: any) => x.room === fr && String(x.label).toLowerCase().includes(String(label).toLowerCase()))[which ?? 0];
    if (f) { at = [r2(f.x + f.w / 2), r2(f.z + f.d / 2)]; floor = f.floor; room = fr; } else { room = fr; spot = `${fr}: on ${label} ${which ?? 0}, which the plan doesn't have`; }
  }
  things.push({ id: `prop-${i + 1}-${p.model}`, kind: "prop", room: room ?? (at ? roomAt(at[0], at[1], floor) : null), floor, ...(at ? { at } : {}), ...(spot ? { spot } : {}), ...(p.face ? { face: p.face } : {}), size: p.size, look: p.model,
    ...(p.describe ? { name: p.describe.name, detail: p.describe.detail } : {}), ...(p.only_in ? { seasons: p.only_in } : {}), from: "props.json" } as Thing);
});
read(HOUSE.rugs).rugs.forEach((g: any, i: number) => things.push({ id: `rug-${i + 1}`, kind: "rug", room: roomAt(g.at[0], g.at[1], g.floor ?? 0), floor: g.floor ?? 0, at: [r2(g.at[0]), r2(g.at[1])], size: g.size, detail: g.note, from: "rugs.json" }));
read(HOUSE.paintings).paintings.forEach((p: any) => things.push({ id: `picture-${p.image}`, kind: "picture", room: roomAt(p.at[0], p.at[1], p.floor ?? 0), floor: p.floor ?? 0, at: [r2(p.at[0]), r2(p.at[1])], y: p.y, face: p.face, size: p.width, look: p.image, detail: p.note, from: "paintings.json" }));
for (const [id, { to, room }] of toProps) {
  const prop = things.find((t) => t.id === to && t.from === "props.json");
  if (!prop || prop.room !== room) throw new Error(`base/plan-links.json: ${id} -> ${to}, ${prop ? `which stands in ${prop.room}, not ${room}` : "which no prop is"}`);
  merged++;
}
// 4. seats: said by standing spot, not by position. Who chose one is a household's fact and is not carried.
for (const s of read(HOUSE.seats).seats) things.push({ id: s.id, kind: "seat", room: String(s.at).split("/")[0], spot: s.at, name: s.seat, from: "seats.json" });

// 5. what is kept by hand (base/things.hand.json): the fields a drawn part needs and v3's files do not hold. Laid over the carried
// record of the same id. An entry for a thing that is not there stops the tool: a hand note about nothing is a mistake.
const handFile = join(ROOT, "base", "things.hand.json");
const hand: Record<string, Record<string, unknown>> = existsSync(handFile) ? JSON.parse(readFileSync(handFile, "utf8")).things : {};
for (const [id, more] of Object.entries(hand)) {
  const t = things.find((x) => x.id === id); if (!t) throw new Error(`base/things.hand.json names ${id}, and no such thing is carried`);
  const { from, ...fields } = more as { from?: string }; Object.assign(t, fields); t.from = `${t.from} + things.hand.json`;
}
// 5b. words written by hand, one file for each place: base/hand/<place>.json (docs/things.md, "Words written by hand").
//   things   an id the house carries: the fields are laid over that record. Any other id is a thing of the writer's own: it must
//            say its kind and its name, its room is the file's place, and `on` names what it stands or hangs on (it is then placed
//            where that thing is placed, which is a fact and not a guess).
//   room     the place's own record, thing zero (the human behind this repository: "It's practically object zero in analysis"): the same fields.
//   wants    states a writer needed and the house does not hold yet. Carried for the builders to read; nothing acts on it.
// One file for each place, so five writers never share a file.
const handDir = join(ROOT, "base", "hand");
const placeNames: Record<string, string> = JSON.parse(readFileSync(join(ROOT, "base", "place-names.json"), "utf8")).names;
const roomRecords: Record<string, Record<string, unknown>> = {}, wants: Record<string, string[]> = {};
for (const f of existsSync(handDir) ? readdirSync(handDir).filter((x) => x.endsWith(".json")).sort() : []) {
  const place = f.slice(0, -5), src = `base/hand/${f}`;
  if (!placeNames[place]) throw new Error(`${src}: there is no place called ${place} (base/place-names.json lists them)`);
  const h = JSON.parse(readFileSync(join(handDir, f), "utf8"));
  for (const [id, more] of Object.entries((h.things ?? {}) as Record<string, Record<string, unknown>>)) {
    if (more.keeps !== undefined) { const bad = keepsFaults(id, more.keeps); if (bad.length) throw new Error(`${src}: ${bad.join("; ")}`); }   // a keeping place, refused by name
    const t = things.find((x) => x.id === id);
    if (t) { Object.assign(t, more, { hand: [...new Set([...(((t as any).hand as string[]) ?? []), ...Object.keys(more)])] }); t.from = `${t.from} + ${src}`; continue; }   // `hand`: the fields a keeper wrote, so a carried name is not taken for a written one
    if (typeof more.kind !== "string" || typeof more.name !== "string") throw new Error(`${src}: ${id} is not a thing the house carries, so it is a new one, and a new thing must say its kind and its name`);
    const on = typeof more.on === "string" ? things.find((x) => x.id === more.on) : undefined;
    if (typeof more.on === "string" && !on) throw new Error(`${src}: ${id} is on ${more.on}, and the house carries no such thing`);
    const where = on && !more.at ? { ...(on.floor !== undefined ? { floor: on.floor } : {}), ...(on.at ? { at: on.at } : {}), ...(typeof on.y === "number" ? { y: on.y } : {}), ...(on.space ? { space: on.space } : {}) } : {};   // a parent with no floor gives none (`floor: undefined` broke the schema's reader)
    things.push({ id, room: place, ...where, ...more, hand: Object.keys(more), from: `${src}${on?.at && !more.at ? ", placed where the thing it is on is placed" : ""}` } as Thing);
  }
  if (h.room) roomRecords[place] = { id: place, kind: "room", name: placeNames[place], room: place, ...h.room, hand: Object.keys(h.room), from: src };
  if (Array.isArray(h.wants) && h.wants.length) wants[place] = h.wants.map(String);
}
// 6. every record is held to the written schema (base/schema/house-thing-1.schema.json, docs/things.md): what must be there, and the
// type of each field the schema names. A field it does not name is let through, as the schema says. A small reader of our own, so
// the tool needs nothing installed; it covers the few forms this schema uses.
const schema = JSON.parse(readFileSync(join(ROOT, "base", "schema", "house-thing-1.schema.json"), "utf8"));
const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const fits = (v: unknown, rule: any): boolean => {
  if (rule.oneOf) return rule.oneOf.some((r: any) => fits(v, r));
  if ("const" in rule) return v === rule.const;
  const want: string[] = rule.type ? [rule.type].flat() : [], got = typeOf(v);
  if (want.length && !want.includes(got) && !(got === "integer" && want.includes("number"))) return false;
  if (got === "string" && rule.minLength && (v as string).length < rule.minLength) return false;
  if (got === "array") { const a = v as unknown[]; if ((rule.minItems && a.length < rule.minItems) || (rule.maxItems && a.length > rule.maxItems)) return false;
    if (rule.items && !a.every((x) => fits(x, rule.items))) return false; if (rule.prefixItems && !rule.prefixItems.every((r: any, i: number) => i >= a.length || fits(a[i], r))) return false; }
  return true;
};
const wrong: string[] = [];
for (const t of [...(things as Record<string, unknown>[]), ...Object.values(roomRecords)]) {
  for (const need of schema.required) if (t[need] === undefined) wrong.push(`${t.id ?? "(no id)"}: no ${need}`);
  for (const [k, v] of Object.entries(t)) if (schema.properties[k] && !fits(v, schema.properties[k])) wrong.push(`${t.id}: ${k} is ${String(JSON.stringify(v)).slice(0, 80)}, which is not what house-thing/1 says ${k} is`);
}
if (wrong.length) { console.error(`base/things.json: ${wrong.length} records do not fit house-thing/1:\n  ${wrong.slice(0, 12).join("\n  ")}`); process.exit(1); }
const ids = new Set<string>(); for (const t of things) { if (ids.has(t.id)) throw new Error(`two things share the id ${t.id}`); ids.add(t.id); }
// 7. no keeping place the base has shipped is left where nobody could stand at it (interaction/kept-places.ts).
// Taking a place's record out retires it, and it stands on from the shipped list; dropping its room, or every walk place a hand
// reached it from, would strand whatever a household left in it, so that base is refused here, by name.
const stranded = shippedFaults(join(ROOT, "base", "things.json"), HOUSE.walks);
if (readShipped(join(ROOT, "base", "things.json")).damaged) { console.error(`This base can't go out. ${stranded[0]}`); process.exit(1); } // a damaged list clears nothing
if (stranded.length) { console.error(`This base can't go out: ${stranded.length === 1 ? "a shipped keeping place" : `${stranded.length} shipped keeping places`} could no longer be reached.\n  ${stranded.join("\n  ")}`); process.exit(1); }
const out = { schema: "house-thing/1", about: "Everything placed in the house, one record each (docs/house-as-data.md, docs/things.md). Carried by tools/base-things.ts from v3's files under godot/data, which stay the source until Godot leaves. Metres, x east, z south; y is height above the ground floor's floor. `rooms` holds each place's own record (thing zero) where one has been written by hand, and `wants` the states its writers needed that the house does not hold yet.", things, rooms: roomRecords, wants };
const text = JSON.stringify(out, null, 1) + "\n", file = join(ROOT, "base", "things.json");
if (process.argv.includes("--check")) { const same = existsSync(file) && readFileSync(file, "utf8") === text; console.log(same ? "base/things.json matches its sources" : "base/things.json differs from what the sources give now: run bun tools/base-things.ts"); process.exit(same ? 0 : 1); }
mkdirSync(join(ROOT, "base"), { recursive: true }); writeFileSync(file, text);
const by = (f: (t: Thing) => string) => Object.entries(things.reduce<Record<string, number>>((a, t) => ((a[f(t)] = (a[f(t)] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
console.log(`base/things.json: ${things.length} things`);
console.log(`  by kind: ${by((t) => t.kind)}`);
console.log(`  described and drawn on the plan, joined as one: ${merged}`);
console.log(`  placed in metres: ${things.filter((t) => t.at).length}; said by spot only: ${things.filter((t) => !t.at && t.spot).length}; with neither: ${things.filter((t) => !t.at && !t.spot).length}`);
console.log(`  no room found for: ${things.filter((t) => !t.room).map((t) => t.id).join(", ") || "none"}`);
const measured = new Set(things.filter((t) => t.from.startsWith("place_layers") && t.at).map((t) => t.room));
console.log(`  in a space of their own: ${by((t) => t.space ?? "") .split(", ").filter((x) => !x.startsWith(" ")).join(", ") || "none"}`);
console.log(`  rooms with measured fixtures: ${rooms.filter((r) => measured.has(r.id)).length} of ${rooms.length} on the plan (${rooms.filter((r) => !measured.has(r.id)).map((r) => r.id).join(", ")} have none yet)`);
