/**
 * The far eye, in the world: the telescope looks at the real sky over the house. The world's own sky is another thing, and not this one.
 *
 * - `far-eye`: what the telescope's tool last said (tools/far-eye/telescope, named by COMMONS_WORLD_FAR_EYE; ./house names it, and `off` turns it off). The tool asks
 *   the feeds, works out what stands where, and is gone again: it's no process of the house's, only a read that takes one, stopped at its
 *   deadline. Every half hour, at once when the world has never had an answer, and again when someone at the telescope asks for what's
 *   overhead and the last answer is too old to be true of a moving plane.
 * - At the telescope you can turn it: `overhead` (planes, ships, satellites, the ground's news), `planets`, `stars`, `galaxy`. Each gives
 *   the far eye's own view, in its own marks (tools/far-eye/SYMBOLS.md), with its age. Looking changes nothing for anyone else.
 * - `dome`, in the observatory: each place says what can be seen from there, with its age as you stand there. Stale past an hour, because
 *   the planets' places move about 15 degrees an hour. With nothing read it says so, never a made sky.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { findPython } from "../../../../interaction/python.ts";
import type { Ctx, Kind, Verb, View } from "../core.ts";
import { ageWords } from "./feed.ts";

export const EVERY_MS = 30 * 60_000;
export const RETRY_MS = 5 * 60_000;
export const FIRST_MS = 1_000;
const WANT_MS = 50;
export const STALE_MIN = 60;
/** Past this, a plane is somewhere else: a look overhead asks again. */
export const OVERHEAD_FRESH_MS = 90_000;
const SOURCE = "the far eye";
const ROOM = "observatory", EYEPIECE = "telescope", ID = "far-eye";
const UNDER_THE_SLIT = ["hatch", "telescope", "orrery", "bench"]; // the observatory walk, and the tool's own list
const VIEWS = { overhead: "what's overhead now", planets: "the Moon and planets", stars: "the bright stars", galaxy: "the galaxy" } as const;
type ViewName = keyof typeof VIEWS;

type Line = { words: string; places: string[]; observed_at: string };
type Reading = { lines: Line[]; watch?: Line[]; frames?: Partial<Record<ViewName, string>>; overhead_at?: string | null };

/** What the tool is handed of this process's surroundings: where it is, how to reach the internet, and nothing else the world was started with. */
const HANDED = /^(PATH|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|LC_ALL|TZ|SSL_CERT_FILE|SSL_CERT_DIR|HTTPS?_PROXY|NO_PROXY|COMMONS_HOUSE|FAR_EYE_[A-Z_]+)$/i;

/** Run the tool once, as its own process group, and stop the whole group at its deadline: a tool may have a child of its own, and
 *  killing only the tool would leave that running (measured). A far eye that hangs can't linger after the core has given up on it. */
function ask(path: string, args: string[], deadlineMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    // Our own tool is Python and is started with the Python the house found (a Windows machine runs no first line), and with `-I`, so it loads
    // nothing but Python's own library and the files beside it; any other tool is run as it is.
    const python = /[\\/]telescope$/.test(path) ? findPython() : null;
    const [cmd, ...lead] = python ? [...python, "-I", path] : [path];
    const p = spawn(cmd!, [...lead, "--print", ...args], { env: Object.fromEntries(Object.entries(process.env).filter(([k]) => HANDED.test(k))), stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    const out: Buffer[] = [];
    let why = "";                 // the end of what it said on the side, for the house's own log when it gives no answer
    p.stdout!.on("data", (d) => { out.push(d); });
    p.stderr!.on("data", (d) => { why = (why + d).slice(-2_000); });
    const stop = setTimeout(() => { try { if (process.platform === "win32") p.kill("SIGKILL"); else process.kill(-p.pid!, "SIGKILL"); } catch { /* it's gone */ } }, deadlineMs);
    p.on("error", (e) => { clearTimeout(stop); reject(e); });
    p.on("close", (code) => {
      clearTimeout(stop);
      const said = Buffer.concat(out).toString("utf8");
      if (said.trim()) resolve(said);
      else reject(new Error(`the far eye's tool gave no answer (${code === null ? "stopped" : `exit ${code}`})${why.trim() ? `: ${why.trim().split(/\r?\n/).at(-1)!.slice(0, 300)}` : ""}`));
    });
  });
}

/** Make a reading of what the tool said, or throw: a strange answer is only unread, and the last good one stands. */
function shape(raw: unknown, now: number): Reading {
  const said = JSON.parse(String(raw));
  if (!Array.isArray(said?.lines) || !said.lines.length) throw new Error("the far eye's tool said no lines");
  const line = (l: any): Line => {
    const at = Date.parse(l?.observed_at);
    if (typeof l?.words !== "string" || !Array.isArray(l?.places) || !Number.isFinite(at)) throw new Error("the far eye's tool said a line that can't be read");
    if (at - now > 5 * 60_000) throw new Error("the far eye's look is from ahead of now");
    return { words: l.words, places: l.places.filter((p: unknown): p is string => typeof p === "string"), observed_at: l.observed_at };
  };
  const frames: Reading["frames"] = {};
  for (const v of Object.keys(VIEWS) as ViewName[]) if (typeof said.frames?.[v] === "string") frames[v] = said.frames[v].slice(0, 24_000);
  return { lines: said.lines.map(line), watch: Array.isArray(said.watch) ? said.watch.map(line) : [], frames, overhead_at: Number.isFinite(Date.parse(said.overhead_at)) ? said.overhead_at : null };
}

/** Which place a reading was taken for: a mark worked out from `household.place`, read from the house file each time it's wanted, so a house that
 *  moves, or takes its place back, stops showing the old sky at that moment and not at the next look. Never the place itself, and made from no more
 *  of it than the tool uses, a tenth of a degree: a mark made from all of it could be worked back by trying places. */
export function standOf(file = process.env.COMMONS_HOUSE?.trim()): string {
  let place: { lat?: unknown; lon?: unknown; tz?: unknown } | null = null;
  if (file) try { place = JSON.parse(readFileSync(file, "utf8"))?.household?.place ?? null; } catch { /* no file, or one that can't be read: no place */ }
  const lat = place?.lat, lon = place?.lon;   // what isn't a place to the sun (interaction/sun.ts) or to the tool isn't one here, so its old sky goes too
  if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return "nowhere";
  return createHash("sha256").update(JSON.stringify([Math.round(lat * 10) / 10, Math.round(lon * 10) / 10, place!.tz ?? null])).digest("hex").slice(0, 16);
}

/** The row's reading, if it was taken for the place the house stands in now. */
const readingOf = (e: View | undefined) => (e?.data?.reading && e.data.stand === standOf() ? e.data.reading as Reading : undefined);
/** COMMONS_WORLD_FAR_EYE=off on a house that already has a reading: the row waits as it is, and no room shows it. */
const off = () => process.env.COMMONS_WORLD_FAR_EYE?.trim() === "off";
const shown = (ctx: Ctx) => (off() ? undefined : readingOf(ctx.entity(ID)));
/** The day's earthquakes and fires, for the lookout's map (watch.ts). */
export const watchedFrom = (ctx: Ctx): Line[] => shown(ctx)?.watch ?? [];
/** `here`: only what's overhead was asked again, so the planets are still to be asked at their own half hour. */
type Answer = { stand: string; said: string; here: boolean };
/** When the whole sky was last asked. */
const wholeAt = (e: View): number => e.data.whole_at ?? e.data.read_at ?? 0;
const hasSky = (r: Reading | undefined) => !!r && Object.keys(r.frames ?? {}).length > 0;
const atEyepiece = (v: { room: string | null; place: string | null }) => v.room === ROOM && v.place === EYEPIECE;

export function eyeKind(o: { tool(): string | null; run?: (path: string, args: string[]) => string | Promise<string>; deadlineMs?: number }): Kind {
  const deadlineMs = o.deadlineMs ?? 170_000; // a first look asks some thirty questions, most of them a polite second apart
  const run = o.run ?? ((path: string, args: string[]) => ask(path, args, deadlineMs));
  const NOT_TOLD = Symbol("not told");
  let clock = 0;                  // the world's own, as of the last wake
  let served = 0;                 // the newest want that's been asked for: a second look soon after leaves the slow half alone
  let going: { stand: string; answer: Promise<Answer> } | null = null;   // one ask at a time: whoever wants a look while one is being taken gets that one

  const turn = (name: ViewName): Verb => ({
    seen: "none",
    why: "a look through the telescope changes nothing anyone else sees; at most it has the far eye look again",
    run(actor, _args, ctx) {
      if (!atEyepiece(actor)) return { ok: false, why: "the eyepiece is at the telescope, in the observatory" };
      if (!o.tool()) return { ok: false, why: "the telescope has nothing to look with: this house hasn't been given a far eye" };
      const e = ctx.entity(ID), r = readingOf(e), frame = r?.frames?.[name];
      const again = () => ctx.update(ID, { want: ctx.now, asked: [...new Set([...((e.data.asked ?? []) as string[]), actor.id])].slice(-20) });
      if (!frame) {
        again();   // with no place set this costs nothing and asks nobody, and it's how a house that's just been told its place finds out
        if (r && !hasSky(r)) return { ok: true, words: r.lines[0]!.words };
        return { ok: true, words: "You put your eye to it, and it's still turning: the far eye is taking its first look. It'll be told to you here when it's ready, and then you can look." };
      }
      const seen = name === "overhead" ? Date.parse(r!.overhead_at ?? "") || e.data.read_at : Date.parse(r!.lines[0]!.observed_at);
      const old = Math.max(0, ctx.now - seen);
      if (name !== "overhead" && old > STALE_MIN * 60_000)
        return { ok: true, words: `You turn the telescope to ${VIEWS[name]}. This is how it stood ${ageWords(Math.round(old / 60_000))}: nothing newer has come.\n\n${frame}` };
      if (name !== "overhead" || old <= OVERHEAD_FRESH_MS) return { ok: true, words: `You turn the telescope to ${VIEWS[name]}.\n\n${frame}` };
      again();
      return { ok: true, words: `You turn the telescope to ${VIEWS[name]}. This is how it stood ${ageWords(Math.round(old / 60_000))}, and it's looking again now: you'll be told here when it has.\n\n${frame}` };
    },
  });

  return {
    kind: "far-eye",
    deadlineMs,
    beyondItsRoom: true,          // its row has no place of its own; share says who it reaches
    say: { overhead: "What's overhead now", planets: "The Moon and planets", stars: "The bright stars", galaxy: "The galaxy" },
    seeds: () => (o.tool() ? [{ id: ID, room: null, place: null, data: {} }] : []),
    // A world that starts with nothing to show, or with a look from before a long stop, takes one at once: a house may have just been told its place.
    startupWake: (e, now) => (o.tool() && (!hasSky(readingOf(e)) || wholeAt(e) + EVERY_MS < now) ? now + FIRST_MS : null),
    // From its own last good read of the whole sky, so neither a restart, a reload, nor someone who keeps looking overhead pushes the next one
    // back, and always ahead of now, so it can't spin.
    // The core asks this as the wake is taken, before the read goes out, so a want is due at its own moment and never again after it.
    nextWake(e, now) {
      if (!o.tool()) return null;
      clock = now;
      const want = (e.data.want ?? 0) + WANT_MS;
      if (want > now) return want;
      return Math.max(now + RETRY_MS, wholeAt(e) + EVERY_MS);
    },
    read(e) {
      const path = o.tool();
      if (!path) return NOT_TOLD;
      const here = (e.data.want ?? 0) > served && hasSky(readingOf(e)) && wholeAt(e) + EVERY_MS > clock;
      served = Math.max(served, e.data.want ?? 0);
      const stand = standOf();
      if (going?.stand === stand) return going.answer;
      const mine = { stand, answer: Promise.resolve(run(path, here ? ["--here"] : [])).then((said) => ({ stand, said, here })).finally(() => { if (going === mine) going = null; }) };
      return (going = mine).answer;
    },
    onRead(e, raw, ctx) {
      if (raw === NOT_TOLD) return;
      const { stand, said, here: overheadOnly } = raw as Answer;
      if (stand !== standOf()) return;   // the house moved while this was being read: it's somebody else's sky now
      let reading: Reading;
      try { reading = shape(said, ctx.now); }
      catch (err) { console.error(`world: far-eye: couldn't make a reading of what came back: ${(err as Error).message}`); return; }
      const asked = (e.data.asked ?? []) as string[];
      ctx.set({ reading, stand, read_at: ctx.now, whole_at: overheadOnly ? wholeAt(e) : ctx.now, asked: [] });
      const here = new Set(ctx.at(ROOM, EYEPIECE));
      if (hasSky(reading)) for (const who of asked) if (here.has(who)) ctx.tell(who, { kind: "far-eye", words: "The telescope has a fresh look. Turn it again to see it." }, { ring: true });
    },
    share(e, viewer) {
      if (!atEyepiece(viewer) || !o.tool()) return undefined;
      const some = readingOf(e)?.frames;
      return { state: { name: "The telescope", looking: some ? "ready" : "taking its first look" },
        detail: "Turn it to what's overhead now (planes, ships, satellites, and the ground's news), to the Moon and planets, to the bright stars, or to the galaxy. "
          + "Every line wears two clocks: fix, when it was looked at, and light, how old the light is.",
        acts: Object.keys(VIEWS) };
    },
    verbs: Object.fromEntries((Object.keys(VIEWS) as ViewName[]).map((v) => [`far-eye.${v}`, turn(v)])),
  };
}

export const dome: Kind = {
  kind: "dome",
  seeds: () => [{ id: "dome", room: ROOM, place: "hatch", data: {} }],
  describe(_e, viewer, ctx: Ctx) {
    const r = shown(ctx);
    if (!r) return UNDER_THE_SLIT.includes(viewer.place) ? `The sky in the slit is unread: ${off() ? "the far eye is turned off in this house" : "nothing's come from the far eye"}. Nothing is drawn there as tonight's.` : undefined;
    const seen = r.lines.filter((l) => l.places.includes(viewer.place));
    if (!seen.length) return undefined;
    const age = Math.max(0, Math.round((ctx.now - Date.parse(seen[0]!.observed_at)) / 60_000));
    return `${seen.map((l) => l.words).join(" ")} (${SOURCE}, ${age > STALE_MIN ? `stale: read ${ageWords(age)}` : ageWords(age)})`;
  },
};

const named = () => { const t = process.env.COMMONS_WORLD_FAR_EYE?.trim(); return !t || t === "off" ? null : t; };

export default eyeKind({ tool: named });
