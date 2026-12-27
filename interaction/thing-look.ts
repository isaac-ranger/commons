/**
 * A look at one thing (docs/things.md, "The look": "one function in the engine that answers a look at a thing,
 * joining its record, its kind's living half and the range from you. It sits beside `page.near`, so the page and the door can't
 * say different things"). The human behind this repository: "the objects MAKE SENSE TO YOUR MINDS INATELY. The metadata associated with it on a
 * look should be accurate and meaningful, and upgradable as you find more things that matter about an object."
 *
 * It joins three things and guesses none:
 *  - the thing's record (base/things.json, house-thing/1), passed on whole: a field this file doesn't know is kept, never dropped,
 *    so whatever a keeper adds later reaches the one looking without a change here (the note's first rule);
 *  - its kind's living half, the world's shared thing it lives as (`lives_as`, else its own id): how it is now, the acts it offers,
 *    what it keeps;
 *  - where it is from you, from the same arrival the list of what's near is drawn from (room-distances' nearData), so its first line
 *    is the very line the list gave it.
 * The name and detail are the room's words where the room has them, else the record's, and the look says
 * which. What isn't known is said with its reason, Far Eye's `?`, never left out as if it weren't asked.
 */
import { baseHouseOf } from "./base-house.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { farEyeLine, isReading, nearData, roomDistances, type NearThing, type RoomDistances } from "./room-distances.ts";
import { seasonOf, seasonWords, type Hand } from "./season.ts";
import { allThings } from "./things.ts";
import { readWalkFixtures } from "./walks.ts";
import type { SharedThing } from "./world-open.ts";
import { actsSaid } from "./acts-said.ts";
import type { Spot } from "./whereabouts.ts";

/** house-thing/1 (base/schema/house-thing-1.schema.json). Every other field a record carries comes through as it is. */
export type ThingRecord = { id: string; kind?: string; name?: string; for?: string; detail?: string; room?: string; floor?: number; at?: number[]; y?: number; on?: string; lives_as?: string; [k: string]: unknown };
export type Unknown = { what: string; because: string };
export type ThingLook = {
  ok: true;
  /** The id this room knows it by (what the list of what's near carries). */
  id: string;
  name: string;
  detail: string | null;
  /** Whose words the name and detail are: the room's own, or the thing's record. */
  said_by: { name: "its keeper" | "the room" | "its record" | "its id"; detail: "its keeper" | "the room" | "its record" | null };
  /** The one line for when the eye lands on it coming in (base/hand), or null where nobody has written one. */
  glance: string | null;
  /** The record as written, every field, or null when the house keeps none for it. */
  thing: ThingRecord | null;
  /** From your feet: the line the near list gives it, as data; or `?` with its reason. */
  from_you: ({ from: "you"; known: "MODELED from the house's plan, not seen" } & Pick<NearThing, "roles" | "fixes" | "all_round" | "along" | "beyond">) | { range: "?"; because: string } | { reading: true };
  /** How it is now, from its kind, by the world's own clock; null for a thing that doesn't live. */
  now: { id: string; state: Record<string, unknown>; words: string; detail?: string } | null;
  acts: string[];
  keeps: string | null;
  unknown: Unknown[];
  /** The look as an agent reads it. */
  words: string[];
};
export type NoLook = { ok: false; why: string };

const readJson = (p: string) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null; } catch { return null; } };
const KNOWN = "MODELED from the house's plan, not seen" as const;

/** The house's records, by the house's one reader (interaction/things.ts): the base's, then a household's own laid over them. */
const records = (file: string): { book: ThingRecord[]; retired: Record<string, string> } => { const a = allThings({ base: file }); return { book: a.things as ThingRecord[], retired: a.retired }; };

/** The room's own words for its things: base export, base walk, and household overlay (as the door reads them). */
function roomWords(walks: string, room: string): Map<string, any> {
  const map = new Map<string, any>();
  for (const f of readWalkFixtures(walks, room)) if (typeof f?.id === "string") map.set(f.id, f);
  return map;
}

const said = (s: unknown) => typeof s === "string" && s.trim() ? s.trim() : null;

/**
 * Look at one thing from where you stand. `id` is the id the room knows it by (an in-view id, as the near list gives it), a record's
 * own id (`living/fire`), or a live thing's (`living-fire`). `arrival` is the look you stand in (its place, what's in view, its
 * distances), so the range here is the range the list said. `live` is the world's shared things where you are.
 */
export function lookAtThing(o: {
  walks: string;
  arrival: { at: Spot; in_view: { id: string; label: string }[]; distances?: RoomDistances };
  id: string;
  live?: SharedThing[];
  things?: string;
  now?: number;
  seasonHand?: Hand;
}): ThingLook | NoLook {
  const room = o.arrival.at.room;
  const { book, retired } = records(o.things ?? baseHouseOf(o.walks).things);
  const words = roomWords(o.walks, room);
  const live = o.live ?? [];
  // An id the base retired into another record is the record it became (base/plan-links.json): a saved `on` still leads there.
  // By its full id or by the room's own short one ("shelves" in the garage is garage/shelves, now garage/shelves-west).
  const raw = o.id.trim(), room0 = o.arrival.at.room;
  const asked = retired[raw] ?? (retired[`${room0}/${raw}`] ? retired[`${room0}/${raw}`]! : raw);
  // Which thing: the room's id for it, from any of the names it goes by.
  const byRecord = book.find((r) => r.id === asked || (r.room === room && r.id === `${room}/${asked}`));
  const byLive = live.find((t) => t.id === asked);
  let id = asked.startsWith(`${room}/`) ? asked.slice(room.length + 1) : asked;
  // A live desk can be worked from several stations. Its local fixture supplies the
  // physical name and distance only when the walker actually has that fixture in view.
  const face = (t: SharedThing) => {
    const here = t.state?.fixture;
    return typeof here === "string" && words.has(here) && o.arrival.in_view.some(f => f.id === here) ? here : null;
  };
  const local = byLive && face(byLive);
  if (local) id = local;
  else if (byLive && !words.has(id)) {
    const r = book.find((r) => r.lives_as === byLive.id);
    if (r?.id.startsWith(`${room}/`)) id = r.id.slice(room.length + 1);
  }
  const fixture = words.get(id);
  // The record: its own (room/id), or the one the room's fixture says it is (`thing`: the rug is rugs.json's rug-1).
  const record = book.find((r) => r.id === `${room}/${id}`) ?? (typeof fixture?.thing === "string" ? book.find((r) => r.id === fixture.thing) : undefined) ?? byRecord ?? null;
  const st = live.find((t) => face(t) === id) ?? live.find((t) => t.id === record?.lives_as) ?? live.find((t) => t.id === id || t.id === `${room}-${id}` || t.id === record?.id) ?? byLive ?? null;
  if (!fixture && !record && !st) return { ok: false, why: `the house knows no thing "${asked}" in ${room}` };

  // Precedence: household record (things.json) > household room fixture (walk overlay) > base/hand record > base room fixture > base record.
  // For seasonal fields, ownership is per-step: writing only winter on a record or fixture never claims authorship of April.
  const step = seasonOf(o.now ?? Date.now(), o.seasonHand).step;
  const fixtureDetail = fixture ? said(seasonWords(fixture, step, "detail")) : null;
  const recordSeasonDetail = record && typeof (record as any).detail_by_season === "object" && (record as any).detail_by_season
    ? said((record as any).detail_by_season[step])
    : null;
  const recordPlainDetail = said(record?.detail);
  const recordDetail = recordSeasonDetail ?? recordPlainDetail;
  const recHousehold = Array.isArray((record as any)?.household) ? ((record as any).household as string[]) : [];
  const hasPerSeasonRecordKey = recHousehold.some((k) => k.startsWith("detail_by_season."));
  const recHand = Array.isArray((record as any)?.hand) ? ((record as any).hand as string[]) : null;
  const byHouseholdSeasonRecord = () =>
    (recHousehold.includes(`detail_by_season.${step}`) && Boolean(recordSeasonDetail))
    || (!hasPerSeasonRecordKey && recHousehold.includes("detail_by_season") && Boolean(recordSeasonDetail));
  const byHouseholdOverlay = (field: "name" | "detail") => {
    if (field === "name") return recHousehold.includes("name");
    return recHousehold.includes("detail") || byHouseholdSeasonRecord();
  };
  const byHouseholdNew = () => record?.from === "household";
  const byHouseholdRecord = (field: "name" | "detail") => byHouseholdOverlay(field) || byHouseholdNew();
  const householdRecordDetail = () => {
    if (byHouseholdSeasonRecord()) return recordSeasonDetail;
    if (recHousehold.includes("detail")) return recordPlainDetail;
    if (byHouseholdNew()) return recordDetail;
    return null;
  };
  const byHouseholdFixture = (field: "name" | "detail") => {
    const hFields = Array.isArray(fixture?.household) ? (fixture.household as string[]) : [];
    const hSeasons = Array.isArray(fixture?.household_seasons) ? (fixture.household_seasons as string[]) : [];
    if (field === "name") return hFields.includes("name");
    return hSeasons.includes(step) || hFields.includes("detail");
  };
  const byBaseHand = (field: "name" | "detail") => recHand
    ? recHand.includes(field) || (field === "detail" && (recHand.includes("detail_by_season") || recHand.includes(`detail_by_season.${step}`)))
    : typeof record?.from === "string" && record.from.includes("base/hand/");
  const baseHandDetail = () => {
    const handSeason = recHand
      ? (recHand.includes("detail_by_season") || recHand.includes(`detail_by_season.${step}`)) && Boolean(recordSeasonDetail)
      : Boolean(recordSeasonDetail);
    return handSeason ? recordSeasonDetail : recordPlainDetail;
  };
  const byHand = (field: "name" | "detail") => byHouseholdRecord(field) || byBaseHand(field);
  const name = (byHouseholdRecord("name") ? said(record?.name) : null)
    ?? (byHouseholdFixture("name") ? said(fixture?.name) : null)
    ?? (byBaseHand("name") ? said(record?.name) : null)
    ?? said(fixture?.name) ?? said(record?.name) ?? null;
  const detail = (byHouseholdRecord("detail") ? householdRecordDetail() : null)
    ?? (byHouseholdFixture("detail") ? fixtureDetail : null)
    ?? (byBaseHand("detail") ? baseHandDetail() : null)
    ?? fixtureDetail ?? recordDetail ?? null;
  const whose = (field: "name" | "detail") => {
    const recVal = field === "detail"
      ? (byHouseholdRecord("detail") ? householdRecordDetail() : byBaseHand("detail") ? baseHandDetail() : recordDetail)
      : said(record?.name);
    const fixVal = field === "detail" ? fixtureDetail : said(fixture?.name);
    return byHouseholdOverlay(field) && recVal ? "its keeper"
      : byHouseholdNew() && recVal ? "its record"
      : byHouseholdFixture(field) && fixVal ? "the room"
      : byBaseHand(field) && recVal ? "its keeper"
      : fixVal ? "the room"
      : recVal ? "its record" : null;
  };
  const given = o.arrival.in_view.find((t) => t.id === id)?.label;
  // the arrival's own name for it, the one its near line carries; a keeper's or household's own name for it, when it has one, is the
  // name, so the look never credits the keeper with the room's label (the coat rack)
  // A live thing the room has no fixture or record for, but which says its own name (the coffee pot, the seat you brought),
  // goes by that name, and where it stands is in its own words rather than on the plan.
  const ownName = !fixture && !record && !given && st ? said(st.state?.name) : null;
  const label = ownName ?? ((byHouseholdRecord("name") || byHouseholdFixture("name") || byHand("name")) && name ? name : given && given !== id ? given : name ?? given ?? id);
  const unknown: Unknown[] = [];

  // From you: the near list's own entry when it's in view; otherwise measured the same way, for this one id.
  let d = o.arrival.distances;
  if (!d || (d.state === "on" && !d.things.some((t) => t.id === id) && !d.around.includes(id) && !(d.along ?? []).includes(id))) d = roomDistances({ walks: o.walks, at: o.arrival.at, ids: [id], ...(o.things ? { things: o.things } : {}) });
  const near = nearData(d, (x) => (x === id ? label : o.arrival.in_view.find((t) => t.id === x)?.label ?? x), [id]);
  let from_you: ThingLook["from_you"];
  // Running along is true of a place, and only of a place that lists the thing in view: asked about from anywhere else, it is
  // not beside you (from the front footbridge a look at the wall said it ran beside you).
  const inView = o.arrival.in_view.some((t) => t.id === id);
  const found = near.state === "on" ? near.things.find((t) => t.id === id) : near.along?.find((t) => t.id === id);
  const elsewhere = Boolean(found?.along) && !inView;
  const mine = elsewhere ? undefined : found;
  if (mine) from_you = { from: "you", known: KNOWN, roles: mine.roles, fixes: mine.fixes, ...(mine.all_round ? { all_round: true as const } : {}), ...(mine.along ? { along: true as const } : {}), ...(mine.beyond ? { beyond: mine.beyond } : {}) };
  // A reading has no place to ask after: no row, and nothing unknown about where it is (see roomDistances).
  else if (ownName || isReading(o.walks, o.arrival.at.room, id, o.things)) from_you = { reading: true };
  else if (near.state === "on" && near.around.some((x) => x.id === id)) from_you = { range: "?", because: "it has no one position: it is all around" };
  else if (elsewhere) from_you = { range: "?", because: "it has no one position, and it does not run along where you stand" };
  else from_you = { range: "?", because: near.state === "unknown" ? near.why : "the house's plan doesn't place it" };
  if ("range" in from_you) unknown.push({ what: "where it is from you", because: from_you.because });

  const now = st ? { id: st.id, state: st.state ?? {}, words: st.words, ...(said(st.detail) ? { detail: said(st.detail)! } : {}) } : null;
  const keeps = said(st?.keeps) ?? said(record?.keeps) ?? null;

  const lines: string[] = [];
  // A room nobody has measured has no distances at all: its things are looked at without a question mark each.
  const unmeasured = !mine && ("reading" in from_you || (from_you as { because: string }).because === "this place has no measured position");
  if (!unmeasured) lines.push(mine ? `${farEyeLine(mine)}   (from your feet, @you; ${KNOWN})` : `[${label}] | ? because ${(from_you as { because: string }).because}`);
  if (ownName) lines.push(`[${ownName}]`);
  if (detail) lines.push(detail);
  const purpose = said(record?.for);
  if (purpose && !(detail ?? "").includes(purpose)) lines.push(`For: ${purpose}`);
  // A thing with nothing to say of itself now has no Now line: the wall shares a state and no words, and "Now: " alone reads as
  // cut off (seen at the west gate).
  const nowSaid = now ? now.detail ?? said(now.words) : null;
  if (nowSaid) lines.push(`Now: ${nowSaid}`);
  if (keeps) lines.push(`It keeps: ${keeps}`);
  if (st?.acts?.length) lines.push(`You can: ${actsSaid(st)}.`);

  return {
    ok: true, id, name: label, detail,
    said_by: { name: whose("name") ?? "its id", detail: whose("detail") }, glance: said(record?.glance),
    thing: record, from_you, now, acts: st?.acts ?? [], keeps, unknown, words: lines,
  };
}
