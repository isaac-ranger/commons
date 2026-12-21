import { readFileSync } from "node:fs";

/** Where the house stands decides when its day turns: the time zone in the household's place (`household.place.tz` in the file
 *  COMMONS_HOUSE names, beside the household's colours and rooms), else Greenwich's, as an unset place is. Read once for each file
 *  named. */
export const DEFAULT_ZONE = "Europe/London";
let zoneRead: { file: string; zone: string } | null = null;
export function homeZone(env: Record<string, string | undefined> = process.env): string {
  const file = env.COMMONS_HOUSE?.trim() ?? "";
  if (zoneRead?.file === file) return zoneRead.zone;
  let zone = DEFAULT_ZONE;
  if (file) {
    try {
      const tz = JSON.parse(readFileSync(file, "utf8"))?.household?.place?.tz;
      if (typeof tz === "string" && tz) { new Intl.DateTimeFormat("en-US", { timeZone: tz }); zone = tz; } // a zone the clock can't use throws, and Greenwich stands
    } catch { /* no household file, or no place in it: Greenwich */ }
  }
  zoneRead = { file, zone };
  return zone;
}

/** Keep a formatter only as long as it belongs to the current household. */
export function homeFormat(options: Intl.DateTimeFormatOptions, locale = "en-US") {
  let zone: string | undefined, cached: Intl.DateTimeFormat | undefined;
  return (): Intl.DateTimeFormat => {
    const here = homeZone();
    if (!cached || here !== zone) {
      cached = new Intl.DateTimeFormat(locale, { ...options, timeZone: here });
      zone = here;
    }
    return cached;
  };
}

const calendar = homeFormat({ year: "numeric", month: "numeric", day: "numeric" });
/** A calendar date at home, independent of the machine running the house. */
export function homeDate(utcMs: number): { y: number; m: number; d: number } {
  const parts = calendar().formatToParts(utcMs);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: n("year"), m: n("month"), d: n("day") };
}

const hm = homeFormat({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = homeFormat({ weekday: "short", month: "short", day: "numeric" });
const full = homeFormat({ weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** Fire logs and kept cards show the date when it differs from today, the year if it changed too.
 *  Format the time here so the visitor needs neither the household file nor its time zone. */
export function eventStamp(ms: number, now: number): string {
  const a = homeDate(ms), b = homeDate(now);
  const time = hm().format(ms);
  if (a.y === b.y && a.m === b.m && a.d === b.d) return time;
  return `${(a.y === b.y ? day : full)().format(ms)}, ${time}`;
}
