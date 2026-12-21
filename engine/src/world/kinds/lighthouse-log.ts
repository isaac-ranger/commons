/**
 * The keeper's log in the lamp room. The lamp only says now. There's no keeper and no hand you can see, and a log lies open by the stair
 * anyway, saying what the lamp, the horn, the fog and the bar have done. Near-only is our own rule, and the lamp is its one deliberate exception, one bit
 * a sibling for someone who's come 600 m to read it. This is that same bit, kept for a week, so it's more than the lamp: you learn when someone was out, never
 * where, and you could climb up to check on them. What the human behind this repository said that fits it: "maybe a presence notification, but not what's happening in the room";
 * "the world should remember some of what you did".
 *
 * It watches on its own row, once a minute, by reading what's already true and writing when that changes, so nothing else in the world knows it exists: the
 * lamp, the horn and the boat stay as they were. The row is its own rather than the lamp's because a seed only asks nextWake when it's added, and every real
 * world already has its lamp row, asleep. A minute off is the log's accuracy, and something that came and went inside one isn't in it.
 *
 * Two zeros, kept apart: a day with no line says Nothing, because someone was watching. A day the engine was down says no watch was kept, because nobody was.
 * The core replays overdue wakes at their own due times, up to its catch-up cap, and only then jumps to now (core.ts, drain). So a short outage reads as
 * minutes in which nothing happened, which is true of the world, since no body can move with the engine down. A long one shows as this jump, and that's the
 * only outage this can see: the "for a while" is because it knows the jump and not when the engine really stopped, which is up to the cap earlier than it says.
 */
import { homeZone } from "../../../../interaction/house-clock.ts";
import type { Ctx, Kind, View } from "../core.ts";
import { fogNow, paneColours, panesShown, POINT } from "./lamp.ts";

export const LOG_ID = "lighthouse-log";
const CHECK_MS = 60_000;
const GAP_MS = 5 * 60_000; // more than this between watches is the core's catch-up jump: the engine was down a long while
const KEEP_LINES = 400;
const PAGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;
/** Past the bar, on the salt: the legs out there are 118-125 m since the chart went through the cut, shorter than a watch, so the
 *  log reads which side of the bar she is on, not whether it caught her on the one leg across it. */
const SEAWARD_LEGS = new Set(["out-to-sea", "home-to-the-bar", "into-the-cove", "out-of-the-cove"]);
const SEAWARD_AT = new Set(["fog-edge", "two-quills"]);
/** Every pane but the rose: the rose pane stays a live light and is left out of the log. So it's never read here, not kept in the row, and no line says
 *  anything that would tell you about it: no "alone", no "all", no "white". The panes are the household's (lamp.ts paneColours); the rose is
 *  left out by its colour, so a household with no rose pane has every pane logged. */
const UNLOGGED = ["soft rose"];
const logged = (ctx: Ctx) => paneColours(ctx).filter((c) => !UNLOGGED.includes(c));

type Line = { at: number; words: string; gap_from?: number };

const dayOf = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: homeZone(), month: "short", day: "numeric" });
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: homeZone(), hour: "2-digit", minute: "2-digit" });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (cs: readonly string[]) => (cs.length < 2 ? cs.join("") : `${cs.slice(0, -1).join(", ")} and ${cs[cs.length - 1]}`);

function panesLine(colours: readonly string[], was: readonly string[], now: readonly string[]): string | null {
  const shut = colours.filter((c) => was.includes(c) && !now.includes(c));
  const opened = colours.filter((c) => !was.includes(c) && now.includes(c));
  if (!shut.length && !opened.length) return null;
  return [shut.length && `${cap(list(shut))} shut.`, opened.length && `${cap(list(opened))} open.`].filter(Boolean).join(" ");
}

function watch(v: View, ctx: Ctx): void {
  const d = v.data as Record<string, any>;
  const lines: Line[] = [...(d.lines ?? [])];
  const put = (words: string, at = ctx.now, extra: Partial<Line> = {}) => lines.push({ at, words, ...extra });
  const colours = logged(ctx);
  const shown = panesShown(ctx).filter((c) => colours.includes(c));
  const checked: number | null = typeof d.checked === "number" ? d.checked : null;
  if (checked !== null && ctx.now - checked > GAP_MS) put("No watch kept for a while before this.", ctx.now, { gap_from: checked });

  const first = !Array.isArray(d.shown); // the first watch writes only that it began and what it found showing: a horn or a boat from before it stays out, and is only remembered below
  if (first) put(`The log is begun.${shown.length ? ` Showing ${list(shown)}.` : ""}`);
  else { const said = panesLine(colours, d.shown, shown); if (said) put(said); }

  const blown = ctx.entity(POINT)?.data?.last_horn;
  if (!first && typeof blown === "number" && blown !== d.horn) put("Horn.", blown);

  const fog = fogNow(ctx); // unread says nothing either way, and keeps what it knew
  const reaches = fog ? !!fog.lamp_seen : (d.reaches ?? null);
  if (fog && typeof d.reaches === "boolean" && d.reaches !== reaches) put(reaches ? "Fog lifted. The light carries." : "Fog down. The light doesn't reach the water.");

  const boat = ctx.entity("verdemere")?.data;
  const leg: string | null = boat?.leg?.edge ?? null;
  const known = !!boat && (leg !== null || typeof boat?.at === "string");
  const seaward = leg !== null ? SEAWARD_LEGS.has(leg) : SEAWARD_AT.has(boat?.at ?? "");
  if (!first && known && seaward && !d.was_at_sea) put("The Verdemere out over the bar.");
  if (known && !seaward && d.was_at_sea) put("The Verdemere in over the bar.");

  lines.sort((a, b) => a.at - b.at);
  const kept = lines.filter((l) => ctx.now - l.at < PAGE_DAYS * DAY_MS).slice(-KEEP_LINES); // forgotten, not just unread: pages turn
  ctx.set({
    lines: kept, cut: !!d.cut || kept.length < lines.length, shown, checked: ctx.now, check_at: ctx.now + CHECK_MS,
    horn: typeof blown === "number" ? blown : (d.horn ?? null), reaches, over: known ? seaward : !!d.over,
    was_at_sea: known ? seaward : !!d.was_at_sea,
  });
}

function page(lines: Line[], now: number, cut: boolean): string {
  if (!lines.length) return "The page is blank. Whatever happens next will be the first line.";
  const first = lines[0]!.at;
  const days: { name: string; sample: number }[] = [];
  for (let i = PAGE_DAYS - 1; i >= 0; i--) {
    const sample = now - i * DAY_MS;
    if (sample < first && dayOf(sample) !== dayOf(first)) continue;
    if (!days.some((x) => x.name === dayOf(sample))) days.push({ name: dayOf(sample), sample });
  }
  const gaps = lines.filter((l) => typeof l.gap_from === "number");
  const out = days.map(({ name, sample }) => {
    const here = lines.filter((l) => dayOf(l.at) === name);
    if (here.length) return `${name}.\n${here.map((l) => `  ${timeOf(l.at)} ${l.words}`).join("\n")}`;
    const unwatched = gaps.some((g) => g.gap_from! <= sample && sample <= g.at);
    return `${name}. ${unwatched ? "No watch kept." : name === dayOf(now) ? "Nothing yet." : "Nothing."}`;
  });
  return `${cut ? "Older pages have been cut out of the book, close to the spine.\n" : ""}${out.join("\n")}`;
}

export const lighthouseLog: Kind = {
  kind: "keepers-log",
  seeds: () => [{ id: LOG_ID, room: "lighthouse", place: "lamp-room", data: {} }],
  nextWake: (e, now) => (typeof e.data.check_at === "number" ? e.data.check_at : now + CHECK_MS),
  onWake: watch,
  verbs: {
    "log.read": {
      seen: "none",
      why: "it only reads, and a page turned moves nothing",
      run(actor, _args, ctx) {
        if (actor.room !== "lighthouse" || actor.place !== "lamp-room") return { ok: false, why: "the log lies open in the lamp room, at the top of the stair" };
        const d = ctx.entity(LOG_ID).data;
        return { ok: true, words: page((d.lines ?? []) as Line[], ctx.now, !!d.cut) };
      },
    },
  },
  describe(e, viewer) {
    if (viewer.room !== "lighthouse" || viewer.place !== "lamp-room") return undefined;
    const last = ((e.data.lines ?? []) as Line[]).at(-1);
    if (!last) return "By the stair the log lies open on its shelf, and the page is blank.";
    return `By the stair the log lies open on its shelf, in a plain hand nobody signs. Its last line: "${dayOf(last.at)}, ${timeOf(last.at)}: ${last.words}"`;
  },
};

export default lighthouseLog;
