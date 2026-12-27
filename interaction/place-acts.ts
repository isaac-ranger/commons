/**
 * A place's own acts, from its walk file: what you could do there and the buttons you could press. One reading, for the offline
 * walk (tools/visit.ts), the arrival's list (arrival.ts) and the agent door, so the three can't disagree about what a place offers
 * or what doing it says (before this, the door offered an agent none of them).
 *
 *   "do": { "turn over the spare cup": ["…", "…"] }                               all year; one line is chosen fresh each time
 *   "do": { "breathe on the glass": { "only_in": ["winter"], "says": ["…"] } }       winter only; out of it, not offered at all
 *   "do": { "sit a while": { "says": ["…"], "seasons": { "winter": ["…"] } } }        all year, with winter's own lines in winter
 *   "do": { "lie in the hammock": { "says": ["…"], "stays": "You're still in the hammock." } }
 *                                                                                    an act you stay in: every look at the agent door
 *                                                                                    while you stay says "stays", never the act's lines
 *                                                                                    again, and a step anywhere ends it
 *
 * "press" buttons take the same shapes. Out of its season an act goes quiet: it isn't offered, and asking for it is asking for
 * something that isn't there (as a fixture's only_in, season.ts inSeason). A line beginning "@" is a kind's verb in the world (the
 * lighthouse's horn), done as yourself, and its words are the world's. Nothing here keeps a count or a score.
 */
import { inSeason, STEPS, type Step } from "./season.ts";

export type PlaceAct = { name: string; kind: "do" | "press"; says: string[]; stays?: string; catch_drop?: true };

const lines = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : []);

/** The lines an act has at a step, or [] when it isn't offered then. */
function linesAt(entry: unknown, step: Step): string[] {
  if (Array.isArray(entry)) return lines(entry);
  if (!entry || typeof entry !== "object") return [];
  const e = entry as { only_in?: unknown; says?: unknown; seasons?: unknown };
  if (!inSeason(e, step)) return [];
  const own = e.seasons && typeof e.seasons === "object" ? lines((e.seasons as Record<string, unknown>)[step]) : [];
  return own.length ? own : lines(e.says);
}

/** An act's line for the looks after it, while you stay where it left you, or undefined. */
function staysOf(entry: unknown): string | undefined {
  const v = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as { stays?: unknown }).stays : undefined;
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** What a place offers at a step: its acts, then its buttons, each with the lines it can say now. */
export function placeActs(place: { do?: unknown; press?: unknown } | null | undefined, step: Step): PlaceAct[] {
  const out: PlaceAct[] = [];
  for (const kind of ["do", "press"] as const) {
    const table = place?.[kind];
    if (!table || typeof table !== "object" || Array.isArray(table)) continue;
    for (const [name, entry] of Object.entries(table as Record<string, unknown>)) {
      const says = linesAt(entry, step);
      const stays = staysOf(entry);
      const drop = kind === "do" && (entry as { catch_drop?: unknown } | null)?.catch_drop === true;
      if (says.length) out.push({ name, kind, says, ...(stays ? { stays } : {}), ...(drop ? { catch_drop: true } : {}) });
    }
  }
  return out;
}

/** The name an act is offered under: an act by its own name, a button as "press <button>". */
export const offeredName = (a: PlaceAct): string => (a.kind === "press" ? `press ${a.name}` : a.name);

/** The act a walker asked for among those offered, by its offered name, any case; a button also by its own name with kind "press". */
export function findPlaceAct(acts: PlaceAct[], asked: string, kind?: "do" | "press"): PlaceAct | undefined {
  const want = asked.trim().toLowerCase().replace(/\s+/g, " ");
  if (!want) return undefined;
  return acts.find((a) => (kind ? a.kind === kind && a.name.toLowerCase() === want : offeredName(a).toLowerCase() === want));
}

/** One of an act's lines, chosen fresh: `chance` is a number in [0, 1), Math.random unless a walk pins it (VISIT_SEED). */
export const sayOne = (a: PlaceAct, chance: () => number = Math.random): string => a.says[Math.floor(chance() * a.says.length)] ?? a.says[0] ?? "";

const STEP_NAMES: string[] = STEPS.map((s) => s.step);

/** What is wrong with one act's entry in a walk file, for the walk's check when it loads, or null. Every act must have something to
 *  say in some season it's offered in, and a season it names must be one of the house's five. */
export function placeActProblem(entry: unknown): string | null {
  if (Array.isArray(entry)) return lines(entry).length === entry.length && entry.length ? null : "has nothing to say";
  if (!entry || typeof entry !== "object") return "has nothing to say";
  const e = entry as { only_in?: unknown; says?: unknown; seasons?: unknown; stays?: unknown };
  if (e.stays !== undefined && !staysOf(e)) return "has a stays that isn't a line to say";
  if (e.only_in !== undefined && (!Array.isArray(e.only_in) || !e.only_in.length || e.only_in.some((s) => !STEP_NAMES.includes(String(s)))))
    return `has an only_in that isn't a list of the house's seasons (${STEP_NAMES.join(", ")})`;
  const own = e.seasons && typeof e.seasons === "object" ? (e.seasons as Record<string, unknown>) : {};
  const odd = Object.keys(own).filter((s) => !STEP_NAMES.includes(s));
  if (odd.length) return `has lines for "${odd[0]}", which isn't one of the house's seasons`;
  const offered = Array.isArray(e.only_in) ? (e.only_in as string[]) : STEP_NAMES;
  const silent = offered.filter((s) => !lines(own[s]).length && !lines(e.says).length);
  return silent.length ? `has nothing to say in ${silent.join(", ")}` : null;
}
