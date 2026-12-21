/**
 * The house's season, the walk's copy of the scene's own. The steps and their dates are below; the house each
 * step begins in is the household's own zone (interaction/house-clock.ts).
 *
 * The words below are a suggested completion, which the human behind this repository took as their answer: "Ok, let the calendar turn the
 * seasons, with a way for me to turn them
 * early or hold them. And yes, put Halloween away first and let the house have a little late fall before winter." The steps and their
 * dates are the person's to overrule. A step begins at local midnight at home on
 * its date. Like the sun, the walk works the season out when it reads; nothing writes it anywhere but the person's hand.
 *
 * The person's hand: their acts are lines in HAND_FILE, one JSON object a line ({"at": UTC ISO, "act": "turn" | "hold" |
 * "let-go", "by", "said"?}), written by their own verb. An act counts only from its own time, so reading a past
 * moment never back-dates a later act. turn: the step after the one in force, until the calendar reaches that step itself.
 * hold: the step in force, until they let go; a turn under a hold moves the held step on. let-go: the calendar's step again. The
 * oracle's hand_step and the fixture's "hand" cases hold this and the scene's copy to it.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { homeDate } from "./house-clock.ts";
export { DEFAULT_ZONE, homeZone } from "./house-clock.ts";

export type Step = "spring" | "summer" | "fall" | "late-fall" | "winter";
export const STEPS: { step: Step; from: string; m: number; d: number }[] = [
  { step: "spring", from: "03-20", m: 3, d: 20 },
  { step: "summer", from: "06-21", m: 6, d: 21 },
  { step: "fall", from: "09-22", m: 9, d: 22 },
  { step: "late-fall", from: "11-01", m: 11, d: 1 },
  { step: "winter", from: "12-01", m: 12, d: 1 }, // the human behind this repository: "I wanted winter to start December 1"
];
/** The month at home at a moment, 1 to 12: for a habitat whose year is told by the month and not by the step (life-habitats.ts). */
export const homeMonth = (utcMs: number): number => homeDate(utcMs).m;

/** The calendar's step at a moment: the last step whose date has come this year at home, else last year's winter. */
function calendarStep(utcMs: number): Step {
  const { m, d } = homeDate(utcMs);
  let step: Step = "winter";
  for (const s of STEPS) if (m > s.m || (m === s.m && d >= s.d)) step = s.step;
  return step;
}

/** Where the person's acts are kept: in the house's own folder in its home, as the door's state is (tools/come-in.ts), read whenever
 *  the season is read, so a turn reaches the walk without an install. COMMONS_SEASON_HAND moves it (every test run points it into its
 *  own temp folder: tools/test-tmp.ts); every reader of the season and the verb that writes the hand must name the same file. */
export const HAND_FILE = join(homedir(), ".commons", "seasons", "hand.jsonl");
export type Act = { at: string; act: "turn" | "hold" | "let-go"; by?: string; said?: string };
export type Hand = { acts: Act[]; unread: number; cantRead?: string };
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** The person's acts from the hand file. No file is no hand. A file that is there but can't be read is no hand too, for the reader,
 *  with `cantRead` saying why, so their verb can say it instead of showing the calendar as if they hadn't acted. A line that isn't
 *  an act with a UTC time is passed over and counted in `unread`. A reader never stops on either. */
export function loadHand(path: string = process.env.COMMONS_SEASON_HAND ?? HAND_FILE): Hand {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch (e: any) {
    return e?.code === "ENOENT" ? { acts: [], unread: 0 } : { acts: [], unread: 0, cantRead: `${e?.code ?? "error"}: ${e?.message ?? e}` };
  }
  const acts: Act[] = []; let unread = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const a = JSON.parse(line);
      if (a && typeof a.at === "string" && ISO.test(a.at) && typeof a.act === "string") acts.push(a); else unread++;
    } catch { unread++; }
  }
  return { acts, unread };
}

const ORDER = STEPS.map((s) => s.step);
const nextStep = (s: Step): Step => ORDER[(ORDER.indexOf(s) + 1) % ORDER.length];

/** Whether the calendar has had `step` at some moment after `since`, up to `at`: either it is `step` at `at`, or `step`'s date
 *  has come at home on a later day than `since`'s and on or before `at`'s. */
function reached(step: Step, since: number, at: number): boolean {
  if (calendarStep(at) === step) return true;
  const a = homeDate(since), x = homeDate(at), s = STEPS.find((t) => t.step === step)!;
  const y = s.m > a.m || (s.m === a.m && s.d > a.d) ? a.y : a.y + 1;
  return x.y > y || (x.y === y && (x.m > s.m || (x.m === s.m && x.d >= s.d)));
}

/**
 * The step in force at a moment: the calendar's, under the person's hand. `hand` is their acts (loadHand() when not given, the house's
 * own file); only those up to the moment count, read in time order. `by` says what set it: the calendar, a turn, or a hold.
 */
export function seasonOf(utcMs: number, hand: Hand | Act[] = loadHand()): { step: Step; by: "calendar" | "turned" | "held" } {
  const acts = (Array.isArray(hand) ? hand : hand.acts)
    .map((a) => ({ a, t: Date.parse(a.at) })).filter((x) => Number.isFinite(x.t) && x.t <= utcMs).sort((p, q) => p.t - q.t);
  let mode: "calendar" | "turned" | "held" = "calendar", step: Step = "winter", since = 0;
  const settle = (x: number) => { if (mode === "turned" && reached(step, since, x)) mode = "calendar"; };
  for (const { a, t } of acts) {
    settle(t);
    const here = mode === "calendar" ? calendarStep(t) : step;
    if (a.act === "turn") { step = nextStep(here); since = t; if (mode !== "held") mode = "turned"; }
    else if (a.act === "hold") { step = here; mode = "held"; }
    else if (a.act === "let-go") mode = "calendar";
  }
  settle(utcMs);
  return mode === "calendar" ? { step: calendarStep(utcMs), by: "calendar" } : { step, by: mode };
}

/**
 * A place's or fixture's words for a step: the step's own version when it has one (a non-empty string), else the plain words.
 * Never another step's: with no late-fall words a place reads its plain words, not fall's, because the wreath is down. Plain words
 * are the ones true in every season; a line that names a season belongs in that season's version.
 */
export function seasonWords(entry: { words?: unknown; detail?: unknown; seasons?: unknown }, step: Step, field: "words" | "detail" = "words"): string {
  const own = entry.seasons && typeof entry.seasons === "object" ? (entry.seasons as Record<string, unknown>)[step] : undefined;
  if (typeof own === "string" && own) return own;
  const plain = entry[field];
  return typeof plain === "string" ? plain : "";
}

/**
 * Whether a fixture is there at a step. A fixture there only some seasons says so on its entry, `"only_in": ["fall"]` (the
 * Glade's jack-o'-lanterns); out of those steps the readers drop it from what's in sight and what can be looked
 * at, so the places' `see` lists keep its id all year and nobody edits them by hand. With no `only_in`, or one that isn't a
 * list, it's there all year.
 */
export function inSeason(entry: { only_in?: unknown }, step: Step): boolean {
  return !Array.isArray(entry.only_in) || entry.only_in.includes(step);
}
