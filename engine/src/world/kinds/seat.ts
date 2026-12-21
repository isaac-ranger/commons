/**
 * Seats (the human behind this repository: "sets in each room are the one important one, and that each sibling gets a seat they like by
 * description (and I get a placeholder for now)"; "More of a status, so each sibling knows that they have a place that's theirs
 * if they like it"). An agent: "A seat as a place with a status, sitting is being there, no new verb, the chooser from a data file
 * that says where they said it, [the person's] armchair marked the placeholder [they] asked for".
 *
 * One instance per row of godot/data/seats.json, at its walk place. Its row holds nothing that changes: what it's
 * called and who chose it are the data file's, read when the engine starts. So a look and a page read change nothing, and a new
 * choice is a line in the file and a restart.
 * - An agent at the seat's place reads whose it is: "The rocking chair is yours: you chose it." or "The rocking chair is Ellis's."; a
 *   placeholder is "held for" its chooser. A free seat adds nothing: the walk's own words already say what it is.
 * - The person's page, anywhere in the seat's room, gets it through /api/things: state { seat, chosen_by, placeholder }, and no acts, so the renderer
 *   can draw each agent in their chosen chair. Who's in it isn't repeated here: the page's overview already has every body's place and
 *   whether they're awake, and the kinds' own read (ctx.at) counts only who's awake, which would leave a sleeping body out of its seat.
 * - The arcade's game table follows its walk's words: five name cards, the DM's end, chairs drawn up for guests, nobody's
 *   home seat; its state adds { cards, dm_end, guests }. Which game is on the cloth and who's DM come through the game's own door, later.
 */
import { baseHouse } from "../../../../interaction/base-house.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Kind } from "../core.ts";
import { readWalk, type WalkOpts } from "../../../../interaction/walks.ts";
import { householdFileBeside } from "../../../../interaction/household-files.ts";

/** A table (the arcade's, by its walk words): name cards on its chairs, a DM's end, chairs drawn up for guests; nobody's home seat. */
type Row = { id: string; seat: string; at: string; chosen_by: string | null; placeholder?: boolean; said?: string; cards?: string[]; dm_end?: boolean; guests?: boolean };
type Seat = Row & { room: string; place: string };

/** What a household's row may say about a base seat: whose it is, never what it's called or where it stands. */
const WHOSE = ["chosen_by", "placeholder", "said", "cards"] as const;

/* The open world's choice of seats file and household walks, held for as long as it is open (daemon-world) on globalThis under a
 * registered symbol, so the bundled copy of this kind hears it (the ??= copy into process.env outlived its world and
 * ignored the opener's own env). Nothing writes COMMONS_HOUSEHOLD_SEATS. */
const HELD = Symbol.for("commons.world.household-seats");
type HeldSeats = { file: string | null; walks: string | null };
const heldNow = (): HeldSeats | null => ((globalThis as any)[HELD] as HeldSeats | undefined) ?? null;
export function holdHouseholdSeats(file: string | null, walks: string | null): () => void {
  const mine: HeldSeats = { file, walks };
  (globalThis as any)[HELD] = mine;
  return () => { if ((globalThis as any)[HELD] === mine) delete (globalThis as any)[HELD]; };
}

/** The household's seats file (who chose which is the household's, not the kit's): asked on the process's env while a world is open,
 *  that world's choice; else the one the environment names (COMMONS_HOUSEHOLD_SEATS), else seats.json beside the house file if
 *  there is one, else beside the walk folder (household-files.ts), else none. */
export function householdSeatsFile(env: Record<string, string | undefined> = process.env): string | null {
  const held = env === process.env ? heldNow() : null;
  if (held) return held.file;
  if (env.COMMONS_HOUSEHOLD_SEATS) return env.COMMONS_HOUSEHOLD_SEATS;
  return householdFileBeside("seats.json", env.COMMONS_HOUSE ?? null, env);
}

const rowsOf = (f: string): Row[] => { try { const j = JSON.parse(readFileSync(f, "utf8")); return Array.isArray(j?.seats) ? j.seats : []; } catch { return []; } };
/** Whether the walks have this place: the base's with the household's laid over them (interaction/walks.ts), so a room only the
 *  household has can hold a seat of its own. `whose` follows the seats file as kept.ts does: a named file reads the `walk/` beside it. */
const hasPlace = (walks: string, room: string, place: string, whose: WalkOpts) => {
  try { return !!readWalk(walks, room, whose)?.places?.[place]; } catch { return false; }
};
const stampOf = (f: string | null) => { if (!f) return "-"; try { const s = statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "missing"; } };
const cache = new Map<string, { stamp: string; value: Record<string, Seat> }>();
/** Every walk file's stamp in a folder (or "-" for none): a room added, removed or edited changes it. */
const walkStamp = (dir: string | null) => {
  if (!dir) return "-";
  try { return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => `${f}:${stampOf(join(dir, f))}`).join(","); } catch { return "missing"; }
};

/** The seats: the base's rows (what each is and where it stands, nobody's), with the household's laid over them by id. A household
 *  row on a base seat says only whose it is (WHOSE); a row of its own needs a name and a place its walks have, or it isn't seated.
 *  `household`: a file, null for none, or left out to ask the environment; its walks are the `walk/` folder beside it. */
export function seatsFrom(base: string, household?: string | null, walks = join(dirname(base), "walk")): Record<string, Seat> {
  const ours = household === undefined ? householdSeatsFile() : household;
  const held = household === undefined ? heldNow() : null;
  const beside = typeof household === "string" ? join(dirname(household), "walk") : null;
  // The walks a household's own seat is checked against: the folder beside a named file, else the open world's, else the environment's.
  const whose: WalkOpts = household !== undefined ? { household: beside && existsSync(beside) ? beside : null } : held ? { household: held.walks } : {};
  const ourWalks = typeof whose.household === "string" ? whose.household : null;
  // The walks are part of what is read (a household's room that arrives after the first read seats its stool then).
  const key = `${base}\n${ours ?? ""}\n${ourWalks ?? ""}`;
  const stamp = `${stampOf(base)}|${stampOf(ours)}|${walkStamp(walks)}|${walkStamp(ourWalks)}`, had = cache.get(key);
  if (had?.stamp === stamp) return had.value;
  const out: Record<string, Seat> = {};
  const seatAt = (r: Row): Seat => { const [room = "", place = ""] = r.at.split("/"); return { ...r, room, place }; };
  for (const r of rowsOf(base)) if (typeof r?.id === "string" && typeof r.at === "string") out[r.id] = seatAt(r);
  for (const r of ours ? rowsOf(ours) : []) {
    if (typeof r?.id !== "string") continue;
    const had = out[r.id];
    if (had) {
      const whose = Object.fromEntries(WHOSE.filter((k) => k in r).map((k) => [k, (r as any)[k]]));
      out[r.id] = { ...had, ...whose };
    } else if (typeof r.seat === "string" && r.seat && typeof r.at === "string") {
      const s = seatAt(r);
      if (s.room && s.place && hasPlace(walks, s.room, s.place, whose)) out[r.id] = s;
    }
  }
  cache.set(key, { stamp, value: out });
  return out;
}

const named = (who: string) => `${who.charAt(0).toUpperCase()}${who.slice(1)}`;

/** Whose it is, said to whoever stands in it: theirs, someone's, or held for someone. Nothing for a free seat. */
function whose(s: Seat, viewer: string): string | undefined {
  // A table with name cards (arcade.json: "Being at the table is sitting in yours."): yours if your card is on a chair, else the DM's end and the guests' chairs.
  if (s.cards) return s.cards.includes(viewer) ? "Your name card is on a chair here: being at the table is sitting in yours." : "The DM's end is here, and chairs are drawn up for guests.";
  if (!s.chosen_by) return undefined;
  const it = named(s.seat);
  if (s.chosen_by === viewer) return s.placeholder ? `${it} is yours for now, a placeholder until you choose.` : `${it} is yours: you chose it.`;
  return s.placeholder ? `${it} is held for ${named(s.chosen_by)}, for now.` : `${it} is ${named(s.chosen_by)}'s.`;
}

/** The seat kind over a source of seats: the house's own (the default below), or a test's. */
export function seatKind(source: () => Record<string, Seat>): Kind {
  return {
    kind: "seat",
    seeds: () => Object.values(source()).map((s) => ({ id: s.id, room: s.room, place: s.place, data: {} })),
    describe(e, viewer) {
      const s = source()[e.id];
      return s && viewer.room === s.room && viewer.place === s.place ? whose(s, viewer.who) : undefined;
    },
    share(e, viewer) {
      const s = source()[e.id];
      if (!s || viewer.room !== s.room) return undefined;
      const table = s.cards ? { cards: [...s.cards], dm_end: !!s.dm_end, guests: !!s.guests } : {};
      return { state: { seat: s.seat, chosen_by: s.chosen_by ?? null, placeholder: !!s.placeholder, ...table }, acts: [] };
    },
  };
}

/** The house's seats: the base house's own (interaction/base-house.ts, as kept.ts finds its things), and the
 *  household's beside its house file; unbundled, as tests import it, this checkout's own. */
export default seatKind(() => {
  const house = baseHouse();
  return seatsFrom(house.seats, undefined, house.walks);
});
