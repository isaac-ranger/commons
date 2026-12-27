/**
 * One walk reader for the house: the base's walks, then a household's own laid over
 * them, as one set. Every reader of walk and fixture files goes through this, the way `interaction/things.ts` holds every
 * read of things, so the browser window, the agent door, the router, keeping places and the engine core can't drift apart.
 *
 *   the base        the walks dir passed in (default: godot/data/walk)
 *   a household's   COMMONS_HOUSEHOLD_WALKS (a folder), or `walk/` beside the house file (COMMONS_HOUSE). Never ships.
 *
 * How a household walk file (`<household>/walk/<room>.json`) lays over the base's:
 *   - a room with no base file is added whole (a household-only room such as the hammock), and shows up in `listWalks()`;
 *   - a room that also exists in the base merges field by field, place by place: say only what differs;
 *   - `footfall` belongs to one place. A rewrite of its words drops inherited footfalls, an identical copy keeps them.
 *     Set `footfall: null` to quiet a place explicitly.
 *   - `places.<id>.ways` merges by way label, with `null` hiding a base way;
 *   - `fixtures` (in `<room>.fixtures.json` and inline `<room>.json`) merges by fixture `id`, base export -> base walk ->
 *     household export -> household walk; a file may write them as a list of { id, … } or keyed by id, and any other shape
 *     is recorded in `problems`;
 *   - seasons rule (shared with `things.ts`): a household's plain word (`words` on a place,
 *     `detail` on a fixture) outranks the base's seasonal one for that field, unless the household writes `seasons` itself;
 *     `seasons: null` drops seasonal overrides, and a `seasons` object merges per season key (`null` drops one season);
 *   - dead-end ways: any way authored by the household (in a household-only room, a household-added
 *     place, or an added/changed entry in `places.<id>.ways`) whose target place does not exist in the merged walks is
 *     refused at load, omitted from `ways`, and recorded in `problems` in plain words so the keeper can be told once.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { householdRenamesBeside, houseRenames, oldIdsOf, readRenames, resolveId, type Renames } from "./room-renames.ts";

const OUT = "@out";
const ELSEWHERE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;
const IGNORED = new Set(["homes.json", "spots.json"]);
const EMPTY_RENAMES: Renames = { rooms: {}, places: {}, problems: [] };

export type WalkOpts = {
  /** Household walks folder, null for none, or omitted to ask the environment. */
  household?: string | null;
  env?: Record<string, string | undefined>;
  /** Household `room-renames.json` as chosen at open (e.g. `core.householdRenames`), or null for none; omitted asks `householdRenamesBeside`. */
  renames?: string | null;
  /** Explicit `room-renames.json` path, null for none, or omitted to read via `houseRenames`. */
  renamesFile?: string | null;
};

export type WalkProblem = {
  room: string;
  place?: string;
  way?: string;
  target?: string;
  message: string;
};

export type LoadedWalks = {
  base: string;
  household: string | null;
  renames: Renames;
  rooms: Map<string, any>;
  /** Room ids present only in the household layer (absent from the base). */
  householdOnly: Set<string>;
  fixtures: Map<string, any[]>;
  problems: WalkProblem[];
  /** Keyed by `${room}/${place}` -> dead household ways that used to leave from that place. */
  deadWays: Map<string, Array<{ label: string; target: string; message: string }>>;
};

function loadRenamesFor(
  baseWalks: string,
  opts: WalkOpts,
): { key: string; stamp: string; renames: Renames } {
  if (opts.renamesFile === null) return { key: "none", stamp: "none", renames: EMPTY_RENAMES };
  if (typeof opts.renamesFile === "string") {
    return { key: opts.renamesFile, stamp: fileStamp(opts.renamesFile), renames: readRenames(opts.renamesFile) };
  }
  const householdFile = opts.household === null
    ? null
    : opts.renames !== undefined
      ? opts.renames
      : typeof opts.household === "string"
        ? householdRenamesBeside(opts.household, opts.env)
        : undefined;
  const hr = houseRenames({ walks: baseWalks, household: householdFile, env: opts.env });
  const key = hr.files.join("|");
  const stamp = `${hr.hash}|${hr.files.map(fileStamp).join("|")}`;
  return { key, stamp, renames: hr };
}

function fileStamp(file: string | null): string {
  if (!file || !existsSync(file)) return "-";
  try {
    const s = statSync(file);
    return `${file}:${s.mtimeMs}:${s.size}`;
  } catch {
    return `${file}:missing`;
  }
}

function resolvePlacePair(renames: Renames, room: string, place: string): { room: string; place: string } {
  const resolved = resolveId(`${room}/${place}`, renames);
  const m = resolved.match(ELSEWHERE);
  return m ? { room: m[1]!, place: m[2]! } : { room: resolveId(room, renames), place };
}

function resolveWay(renames: Renames, fromRoom: string, to: string): string {
  if (to === OUT || to.startsWith(`${OUT}:`)) return to;
  const m = to.match(ELSEWHERE);
  if (m) return resolveId(to, renames);
  const canonicalFrom = resolveId(fromRoom, renames);
  const resolved = resolvePlacePair(renames, fromRoom, to);
  return resolved.room === canonicalFrom ? resolved.place : `${resolved.room}/${resolved.place}`;
}

/** Order a room's old aliases from oldest (longest chain) to newest, followed by the canonical room id itself. */
function orderedRoomAliases(room: string, renames: Renames): string[] {
  const depth = (id: string): number => {
    const seen = new Set<string>([id]);
    let cur = id;
    while (renames.rooms[cur] && !seen.has(renames.rooms[cur]!)) {
      cur = renames.rooms[cur]!;
      seen.add(cur);
    }
    return seen.size - 1;
  };
  const olds = oldIdsOf(room, renames).sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));
  return [...olds, room];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Where a household's walk overrides and household-only rooms live, if any: COMMONS_HOUSEHOLD_WALKS or `walk/` beside COMMONS_HOUSE. */
export function householdWalksDir(env: Record<string, string | undefined> = process.env): string | null {
  if (env.COMMONS_HOUSEHOLD_WALKS && env.COMMONS_HOUSEHOLD_WALKS.trim()) {
    return existsSync(env.COMMONS_HOUSEHOLD_WALKS) ? env.COMMONS_HOUSEHOLD_WALKS : null;
  }
  const beside = env.COMMONS_HOUSE ? join(dirname(env.COMMONS_HOUSE), "walk") : null;
  return beside && existsSync(beside) ? beside : null;
}

function isRoomFile(name: string): boolean {
  return name.endsWith(".json") && !name.endsWith(".fixtures.json") && !IGNORED.has(name);
}

function dirStamp(dir: string | null): string {
  if (!dir || !existsSync(dir)) return "-";
  try {
    const entries = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    return entries.map((f) => {
      try {
        const s = statSync(join(dir, f));
        return `${f}:${s.mtimeMs}:${s.size}`;
      } catch {
        return `${f}:missing`;
      }
    }).join("|");
  } catch {
    return "unreadable";
  }
}

function readJsonChecked(file: string, whose: string, room: string, problems: WalkProblem[]): any | null {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(parsed)) {
      problems.push({ room, message: `${whose} walk file ${file} is not a JSON object` });
      return null;
    }
    return parsed;
  } catch (e) {
    problems.push({ room, message: `${whose} walk file ${file} couldn't be read: ${(e as Error).message}` });
    return null;
  }
}

function mergeSeasons(
  baseSeasons: unknown,
  ownObj: Record<string, unknown>,
  plainField: "words" | "detail",
): Record<string, string> | undefined {
  const baseMap = isRecord(baseSeasons) ? baseSeasons : undefined;
  const rewrotePlain = typeof ownObj[plainField] === "string";
  if (Object.hasOwn(ownObj, "seasons")) {
    const ownSeasons = ownObj.seasons;
    if (ownSeasons === null) return undefined;
    if (isRecord(ownSeasons)) {
      const merged: Record<string, string> = {};
      // Shared rule with interaction/things.ts:
      // Where a household rewrote the plain word, only the seasons it wrote remain (no base seasonal lines leak
      // back onto rewritten words). Where it left the plain word alone, its seasons add onto the base's.
      if (baseMap && !rewrotePlain) {
        for (const [k, v] of Object.entries(baseMap)) if (typeof v === "string") merged[k] = v;
      }
      for (const [k, v] of Object.entries(ownSeasons)) {
        if (v === null) delete merged[k];
        else if (typeof v === "string") merged[k] = v;
      }
      return Object.keys(merged).length > 0 ? merged : undefined;
    }
  }
  if (rewrotePlain) return undefined;
  if (!baseMap) return undefined;
  const copy: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseMap)) if (typeof v === "string") copy[k] = v;
  return Object.keys(copy).length > 0 ? copy : undefined;
}

function composeSameLayerFixture(prev: any, next: any): any {
  if (!prev) return structuredClone(next);
  const merged: Record<string, unknown> = { ...structuredClone(prev), ...structuredClone(next) };
  if (Object.hasOwn(next, "seasons")) {
    if (next.seasons === null) {
      merged.seasons = null;
    } else if (isRecord(next.seasons)) {
      const prevMap = isRecord(prev.seasons) ? prev.seasons : {};
      merged.seasons = { ...prevMap, ...next.seasons };
    }
  }
  return merged;
}

/** A walk file's `fixtures`, as the list the merge reads. A keeper may write a list of { id, … } or key them by id, the way
 *  `places` is keyed in the same file ({ "bow-walk": { "detail": … } }) and the way the keepers' guide names a line
 *  (`fixtures/bow-walk/detail`). Both are read. Any other shape reads nothing and says so in plain words, and so does an entry
 *  that can't be read: one with no name or a blank one, one that is not an object, one whose key and inner id disagree. A bad
 *  entry is skipped and the ones beside it are read. Left out, [] and {} are all fine and say nothing. Only a list was once taken and anything else was dropped without a word: our household's line
 *  for the Southern Bow Walk was installed and never served. */
function fixtureList(raw: unknown, whose: string, file: string, room: string, problems: WalkProblem[]): any[] {
  if (raw === undefined) return [];   // left out: nothing to say. So are [] and {} below.
  const out: any[] = [];
  const say = (what: string) => { problems.push({ room, message: `${whose} walk file ${file}: ${what}` }); };
  const named = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const fields = 'should be an object of its fields, like { "detail": "…" }';
  if (Array.isArray(raw)) {
    raw.forEach((f, i) => {
      if (!isRecord(f)) say(`fixture ${i + 1} in the list ${fields}, so it was not read`);
      else if (!named(f.id)) say(`fixture ${i + 1} in the list has no "id", or a blank one, so it was not read`);
      else out.push(f);
    });
    return out;
  }
  if (isRecord(raw)) {
    for (const [id, f] of Object.entries(raw)) {
      if (!named(id)) say(`a fixture is keyed by a blank name, so it was not read`);
      else if (!isRecord(f)) say(`the fixture "${id}" ${fields}, so it was not read`);
      // An id written inside must be the key itself: 3, null, "" and another name are all a mistake, and none is guessed at.
      else if (Object.hasOwn(f, "id") && f.id !== id) say(`the fixture keyed "${id}" says inside that its id is ${JSON.stringify(f.id)}. One of the two is wrong, so it was not read`);
      else out.push({ ...f, id });
    }
    return out;
  }
  say(`"fixtures" should be a list of { "id": …, … } or an object keyed by id. It is ${raw === null ? "null" : typeof raw === "string" ? "a line of text" : `a ${typeof raw}`}, so none of its fixtures were read`);
  return [];
}

/** A walk file as read, with its `fixtures` made the list the merge reads (see fixtureList). */
function readWalkFile(file: string, whose: string, room: string, problems: WalkProblem[]): any | null {
  const doc = readJsonChecked(file, whose, room, problems);
  return doc && Object.hasOwn(doc, "fixtures") ? { ...doc, fixtures: fixtureList(doc.fixtures, whose, file, room, problems) } : doc;
}

function collectFixtureMap(lists: any[][]): { order: string[]; byId: Map<string, any> } {
  const order: string[] = [];
  const byId = new Map<string, any>();
  for (const list of lists) {
    for (const f of list) {
      if (!isRecord(f) || typeof f.id !== "string" || !f.id) continue;
      if (!byId.has(f.id)) order.push(f.id);
      byId.set(f.id, composeSameLayerFixture(byId.get(f.id), f));
    }
  }
  return { order, byId };
}

function mergeFixtureLayers(baseLists: any[][], householdLists: any[][]): any[] {
  const base = collectFixtureMap(baseLists);
  const own = collectFixtureMap(householdLists);
  const order = [...base.order, ...own.order.filter((id) => !base.byId.has(id))];
  return order.map((id) => {
    const b = base.byId.get(id);
    const o = own.byId.get(id);
    if (!o) return b;
    const merged: Record<string, unknown> = { ...(b ? structuredClone(b) : {}), ...structuredClone(o) };
    if (b) {
      const seasons = mergeSeasons(b.seasons, o, "detail");
      if (seasons) merged.seasons = seasons;
      else delete merged.seasons;
    } else if (o.seasons === null) {
      delete merged.seasons;
    } else if (isRecord(o.seasons)) {
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(o.seasons)) if (typeof v === "string") clean[k] = v;
      if (Object.keys(clean).length > 0) merged.seasons = clean;
      else delete merged.seasons;
    }
    const wrote = Object.keys(o).filter((k) => k !== "id" && k !== "household" && k !== "household_seasons");
    const householdSeasons = isRecord(o.seasons)
      ? Object.entries(o.seasons).filter(([, v]) => typeof v === "string").map(([k]) => k)
      : [];
    merged.household = wrote;
    if (householdSeasons.length > 0) merged.household_seasons = householdSeasons;
    return merged;
  });
}

type AuthoredWay = { room: string; place: string; label: string; to: string };

/** Normalize a single household walk file's own `start`, `places` keys, and `ways` targets against its filename's `aliasRoom`
 *  before composing into `canonicalRoom`, so a place renamed BEFORE its room (`dock/tap -> dock/spout`, then `dock -> wharf`)
 *  still resolves cleanly from a pre-rename `dock.json` overlay. */
function normalizeHouseholdWalkDoc(doc: any, aliasRoom: string, canonicalRoom: string, renames: Renames): any {
  const out = structuredClone(doc);
  if (typeof out.start === "string") {
    const m = resolvePlacePair(renames, aliasRoom, out.start);
    if (m.room === canonicalRoom) out.start = m.place;
  }
  if (isRecord(out.places)) {
    const entries: Array<[string, Record<string, unknown>, boolean]> = [];
    for (const [rawPid, rawPlace] of Object.entries(out.places)) {
      if (!isRecord(rawPlace)) continue;
      const mapped = resolvePlacePair(renames, aliasRoom, rawPid);
      const pid = mapped.room === canonicalRoom ? mapped.place : rawPid;
      const place = structuredClone(rawPlace);
      if (isRecord(place.ways)) {
        const remappedWays: Record<string, string | null> = {};
        for (const [label, to] of Object.entries(place.ways)) {
          if (to === null) remappedWays[label] = null;
          else if (typeof to === "string") remappedWays[label] = resolveWay(renames, aliasRoom, to);
        }
        place.ways = remappedWays;
      }
      entries.push([pid, place, pid !== rawPid]);
    }
    // Renamed old place keys first so a canonical place key in the same file wins if both appear.
    entries.sort((a, b) => Number(b[2]) - Number(a[2]));
    const normalizedPlaces: Record<string, any> = {};
    for (const [pid, place] of entries) {
      const prev = isRecord(normalizedPlaces[pid]) ? normalizedPlaces[pid] : null;
      if (!prev) {
        normalizedPlaces[pid] = place;
      } else {
        const next = { ...prev, ...place };
        if (isRecord(prev.ways) && isRecord(place.ways)) next.ways = { ...prev.ways, ...place.ways };
        if (isRecord(prev.seasons) && isRecord(place.seasons)) next.seasons = { ...prev.seasons, ...place.seasons };
        normalizedPlaces[pid] = next;
      }
    }
    out.places = normalizedPlaces;
  }
  return out;
}

function composeHouseholdWalkDocs(docs: any[]): any | null {
  if (docs.length === 0) return null;
  if (docs.length === 1) return structuredClone(docs[0]);
  const out: Record<string, unknown> = {};
  const mergedPlaces: Record<string, any> = {};
  const fixtureLists: any[][] = [];
  for (const d of docs) {
    for (const [k, v] of Object.entries(d)) {
      if (k === "places" || k === "fixtures") continue;
      out[k] = structuredClone(v);
    }
    if (isRecord(d.places)) {
      for (const [pid, p] of Object.entries(d.places)) {
        if (!isRecord(p)) continue;
        const prev = isRecord(mergedPlaces[pid]) ? mergedPlaces[pid] : null;
        if (!prev) {
          mergedPlaces[pid] = structuredClone(p);
        } else {
          const next = { ...prev, ...structuredClone(p) };
          if (isRecord(prev.ways) && isRecord(p.ways)) next.ways = { ...prev.ways, ...p.ways };
          if (isRecord(prev.seasons) && isRecord(p.seasons)) next.seasons = { ...prev.seasons, ...p.seasons };
          mergedPlaces[pid] = next;
        }
      }
    }
    if (Array.isArray(d.fixtures)) fixtureLists.push(d.fixtures);
  }
  if (Object.keys(mergedPlaces).length > 0) out.places = mergedPlaces;
  if (fixtureLists.length > 0) {
    const collected = collectFixtureMap(fixtureLists);
    out.fixtures = collected.order.map((id) => collected.byId.get(id));
  }
  return out;
}

function mergeWalkDoc(
  room: string,
  base: any | null,
  own: any | null,
  authoredWays: AuthoredWay[],
  problems: WalkProblem[],
  renames: Renames,
): any | null {
  if (!base && !own) return null;
  if (!base && own) {
    const doc = structuredClone(own);
    doc.room = room;
    if (typeof doc.start === "string") {
      const m = resolvePlacePair(renames, room, doc.start);
      if (m.room === room) doc.start = m.place;
    }
    if (isRecord(doc.places)) {
      const remappedPlaces: Record<string, any> = {};
      for (const [rawPid, p] of Object.entries(doc.places)) {
        if (!isRecord(p)) continue;
        const mapped = resolvePlacePair(renames, room, rawPid);
        const placeId = mapped.room === room ? mapped.place : rawPid;
        if (isRecord(p.ways)) {
          const newWays: Record<string, string> = {};
          for (const [label, to] of Object.entries(p.ways)) {
            if (to === null) continue;
            if (typeof to === "string") {
              const resolvedTo = resolveWay(renames, room, to);
              newWays[label] = resolvedTo;
              authoredWays.push({ room, place: placeId, label, to: resolvedTo });
            }
          }
          p.ways = newWays;
        }
        if (p.seasons === null) {
          delete p.seasons;
        } else if (isRecord(p.seasons)) {
          for (const [k, v] of Object.entries(p.seasons)) if (v === null) delete p.seasons[k];
          if (Object.keys(p.seasons).length === 0) delete p.seasons;
        }
        remappedPlaces[placeId] = p;
      }
      doc.places = remappedPlaces;
    }
    return doc;
  }
  if (base && !own) {
    const doc = structuredClone(base);
    doc.room ??= room;
    return doc;
  }

  const doc: Record<string, unknown> = { ...structuredClone(base), ...structuredClone(own) };
  doc.room = room;
  if (typeof own.start === "string") {
    const m = resolvePlacePair(renames, room, own.start);
    if (m.room === room) doc.start = m.place;
  }

  // Places: field-by-field merge by place id (with old place keys resolved through room-renames.json),
  // additive ways (null deletes, old targets resolved), shared seasons rule.
  const basePlaces = isRecord(base.places) ? base.places : {};
  const rawOwnPlaces = isRecord(own.places) ? own.places : {};
  // Process renamed old keys before canonical keys so a canonical key always wins if both appear.
  const ownPlaceEntries: Array<[string, Record<string, unknown>, boolean]> = [];
  for (const [rawPid, op] of Object.entries(rawOwnPlaces)) {
    if (!isRecord(op)) continue;
    const mapped = resolvePlacePair(renames, room, rawPid);
    const pid = mapped.room === room ? mapped.place : rawPid;
    ownPlaceEntries.push([pid, op, pid !== rawPid]);
  }
  ownPlaceEntries.sort((a, b) => Number(b[2]) - Number(a[2]));

  const mergedPlaces: Record<string, any> = {};
  for (const [pid, bp] of Object.entries(basePlaces)) {
    mergedPlaces[pid] = structuredClone(bp);
  }
  for (const [pid, op] of ownPlaceEntries) {
    const existing = isRecord(mergedPlaces[pid]) ? (mergedPlaces[pid] as Record<string, unknown>) : null;
    if (!existing) {
      // A genuinely new place added by the household inside a base room carries both `name` and `words`.
      // A partial overlay (e.g. only `ways` or `words`) targeting a place id absent from the base means
      // a base update dropped that place: never resurrect a half-empty ghost place, report it instead.
      const completePlace = typeof op.name === "string" && op.name.trim().length > 0
        && typeof op.words === "string" && op.words.trim().length > 0;
      if (!completePlace) {
        problems.push({
          room,
          place: pid,
          message: `the ${room}'s overlay for ${room}/${pid} points at a place the base no longer has`,
        });
        continue;
      }
      const added = structuredClone(op);
      if (isRecord(added.ways)) {
        const newWays: Record<string, string> = {};
        for (const [label, to] of Object.entries(added.ways)) {
          if (to === null) continue;
          if (typeof to === "string") {
            const resolvedTo = resolveWay(renames, room, to);
            newWays[label] = resolvedTo;
            authoredWays.push({ room, place: pid, label, to: resolvedTo });
          }
        }
        added.ways = newWays;
      }
      mergedPlaces[pid] = added;
      continue;
    }
    const merged: Record<string, unknown> = { ...structuredClone(existing), ...structuredClone(op) };
    // A household which rewrites a place's words chooses its own footsteps too.
    if (typeof op.words === "string" && op.words !== existing.words && !Object.hasOwn(op, "footfall")) delete merged.footfall;
    if (isRecord(existing.ways) || isRecord(op.ways)) {
      const ways: Record<string, string> = {};
      if (isRecord(existing.ways)) {
        for (const [label, to] of Object.entries(existing.ways)) if (typeof to === "string") ways[label] = to;
      }
      if (isRecord(op.ways)) {
        for (const [label, to] of Object.entries(op.ways)) {
          if (to === null) delete ways[label];
          else if (typeof to === "string") {
            const resolvedTo = resolveWay(renames, room, to);
            ways[label] = resolvedTo;
            authoredWays.push({ room, place: pid, label, to: resolvedTo });
          }
        }
      }
      merged.ways = ways;
    }
    const seasons = mergeSeasons(existing.seasons, op, "words");
    if (seasons) merged.seasons = seasons;
    else delete merged.seasons;
    mergedPlaces[pid] = merged;
  }
  doc.places = mergedPlaces;

  // Inline fixtures: merged by id with the shared seasons rule.
  const baseFixtures = Array.isArray(base.fixtures) ? base.fixtures : [];
  const ownFixtures = Array.isArray(own.fixtures) ? own.fixtures : [];
  if (baseFixtures.length > 0 || ownFixtures.length > 0) {
    doc.fixtures = mergeFixtureLayers([baseFixtures], [ownFixtures]);
  }
  return doc;
}

function parseWayTarget(fromRoom: string, to: string): { room: string; place: string } | null {
  if (to === OUT || to.startsWith(`${OUT}:`)) return null;
  const m = to.match(ELSEWHERE);
  return m ? { room: m[1]!, place: m[2]! } : { room: fromRoom, place: to };
}

const cache = new Map<string, { stamp: string; value: LoadedWalks }>();

/** Load and overlay every walk in `baseWalks` + household `walk/`, cached by directory file stamps. */
export function allWalks(baseWalks: string, opts: WalkOpts = {}): LoadedWalks {
  const household = opts.household === undefined ? householdWalksDir(opts.env) : opts.household;
  const { key: renamesKey, stamp: renamesStamp, renames } = loadRenamesFor(baseWalks, opts);
  const key = `${baseWalks}\n${household ?? ""}\n${renamesKey}`;
  const stamp = `${dirStamp(baseWalks)}##${dirStamp(household)}##${renamesStamp}`;
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) return hit.value;

  const problems: WalkProblem[] = renames.problems.map((message) => ({ room: "", message }));
  const roomNames = new Set<string>();
  if (existsSync(baseWalks)) {
    for (const f of readdirSync(baseWalks)) if (isRoomFile(f)) roomNames.add(f.slice(0, -5));
  }
  if (household && existsSync(household)) {
    for (const f of readdirSync(household)) {
      if (isRoomFile(f)) roomNames.add(resolveId(f.slice(0, -5), renames));
    }
  }

  const rooms = new Map<string, any>();
  const householdOnly = new Set<string>();
  const fixtures = new Map<string, any[]>();
  const authoredWays: AuthoredWay[] = [];

  for (const room of [...roomNames].sort()) {
    const baseDoc = readWalkFile(join(baseWalks, `${room}.json`), "the base's", room, problems);
    // Household files written before a room rename (`den.json` / `den.fixtures.json`, including chains)
    // lay over the room's newest id (`library`) without rewriting the household's files.
    const ownAliases = orderedRoomAliases(room, renames);
    const ownDocs: any[] = [];
    const ownExportLists: any[][] = [];
    const ownInlineLists: any[][] = [];
    if (household) {
      for (const alias of ownAliases) {
        const d = readWalkFile(join(household, `${alias}.json`), "the household's", room, problems);
        if (d) {
          ownDocs.push(normalizeHouseholdWalkDoc(d, alias, room, renames));
          if (Array.isArray(d.fixtures)) ownInlineLists.push(d.fixtures);
        }
        const ex = readWalkFile(join(household, `${alias}.fixtures.json`), "the household's", room, problems);
        if (ex && Array.isArray(ex.fixtures)) ownExportLists.push(ex.fixtures);
      }
    }
    const ownDoc = composeHouseholdWalkDocs(ownDocs);
    const merged = mergeWalkDoc(room, baseDoc, ownDoc, authoredWays, problems, renames);
    if (!merged) continue;
    rooms.set(room, merged);
    if (!baseDoc && ownDoc && isRecord(merged.places)) householdOnly.add(room);

    const baseExport = readWalkFile(join(baseWalks, `${room}.fixtures.json`), "the base's", room, problems);
    fixtures.set(room, mergeFixtureLayers(
      [
        Array.isArray(baseExport?.fixtures) ? baseExport.fixtures : [],
        Array.isArray(baseDoc?.fixtures) ? baseDoc.fixtures : [],
      ],
      [...ownExportLists, ...ownInlineLists],
    ));
  }

  // Dead-end refusal: any household-authored way whose target place does not exist in the
  // merged walks is refused at load, removed from the place's offered ways, and reported in plain words.
  const deadWays = new Map<string, Array<{ label: string; target: string; message: string }>>();
  for (const w of authoredWays) {
    const dest = parseWayTarget(w.room, w.to);
    if (!dest) continue;
    if (rooms.get(dest.room)?.places?.[dest.place]) continue;
    const target = `${dest.room}/${dest.place}`;
    const message = `the ${w.room}'s way "${w.label}", to ${target}, goes nowhere now`;
    problems.push({ room: w.room, place: w.place, way: w.label, target, message });
    const srcKey = `${w.room}/${w.place}`;
    const list = deadWays.get(srcKey) ?? [];
    list.push({ label: w.label, target, message });
    deadWays.set(srcKey, list);
    const place = rooms.get(w.room)?.places?.[w.place];
    if (isRecord(place?.ways)) delete place.ways[w.label];
  }

  const value: LoadedWalks = { base: baseWalks, household: household ?? null, renames, rooms, householdOnly, fixtures, problems, deadWays };
  cache.set(key, { stamp, value });
  return value;
}

/** Whether `room` exists only in the household's walk layer (absent from the base). */
export function isHouseholdOnlyWalk(baseWalks: string, room: string, opts?: WalkOpts): boolean {
  const loaded = allWalks(baseWalks, opts);
  return loaded.householdOnly.has(resolveId(room, loaded.renames));
}

/** Sorted list of walkable room ids across base and household walks. */
export function listWalks(baseWalks: string, opts?: WalkOpts): string[] {
  const { rooms } = allWalks(baseWalks, opts);
  return [...rooms.entries()].filter(([, doc]) => isRecord(doc?.places)).map(([id]) => id).sort();
}

/** One room's merged walk document, or null if neither base nor household has it. */
export function readWalk(baseWalks: string, room: string, opts?: WalkOpts): any | null {
  const loaded = allWalks(baseWalks, opts);
  return loaded.rooms.get(resolveId(room, loaded.renames)) ?? null;
}

/** One room's merged fixtures (base export -> base inline -> household export -> household inline). */
export function readWalkFixtures(baseWalks: string, room: string, opts?: WalkOpts): any[] {
  const loaded = allWalks(baseWalks, opts);
  return loaded.fixtures.get(resolveId(room, loaded.renames)) ?? [];
}

/** Problems found while loading walks (malformed files, or household ways whose target no longer exists). */
export function walkProblems(baseWalks: string, opts?: WalkOpts): WalkProblem[] {
  return allWalks(baseWalks, opts).problems;
}

/** Dead household ways leaving `room/place`, if any (so a direct step attempt can answer in the same words). */
export function deadWaysFrom(baseWalks: string, room: string, place: string, opts?: WalkOpts): Array<{ label: string; target: string; message: string }> {
  const loaded = allWalks(baseWalks, opts);
  const resolved = resolvePlacePair(loaded.renames, room, place);
  return loaded.deadWays.get(`${resolved.room}/${resolved.place}`) ?? [];
}

/** Merged `spots.json` (`spots` and `none` overlaid by key) from base and household walks. */
export function readSpots(baseWalks: string, opts: WalkOpts = {}): { spots: Record<string, unknown>; none: Record<string, unknown> } {
  const household = opts.household === undefined ? householdWalksDir(opts.env) : opts.household;
  const { renames } = loadRenamesFor(baseWalks, opts);
  const load = (dir: string | null) => {
    if (!dir) return {};
    const f = join(dir, "spots.json");
    if (!existsSync(f)) return {};
    try { return JSON.parse(readFileSync(f, "utf8")); } catch { return {}; }
  };
  const remapKeys = (obj: unknown): Record<string, unknown> => {
    if (!isRecord(obj)) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[resolveId(k, renames)] = v;
    return out;
  };
  const b = load(baseWalks);
  const h = load(household);
  return {
    spots: { ...(isRecord(b.spots) ? b.spots : {}), ...remapKeys(h.spots) },
    none: { ...(isRecord(b.none) ? b.none : {}), ...remapKeys(h.none) },
  };
}
