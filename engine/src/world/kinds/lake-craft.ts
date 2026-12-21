/**
 * The lake's craft, where they are. The human behind this repository: "an overhead
 * view of the lake where I can see the ships and vehicles you all drive as you drive them".
 *
 * The lake sails its own boats in its own process. While it is open it writes one small file, run/fixes.json:
 * each craft that is out by her last fix, which is where she was at one second and how she was moving. It
 * writes in the tick a fix is made, and makes one only when the last has stopped being true, so a reader carries her on between
 * fixes and is never more than a few metres out. This kind is only the reading (a kind can't hold a
 * connection, so the lake writes a file and the world reads it): one row, "lake-craft", that looks at the file every two seconds,
 * reads it when its time has changed, and shares the fixes with pages in house metres. The lake's own metres are put on the ground
 * by the frame the ground document gives (base/ground/world.json, frames, "the lake"), never by a number typed here.
 *
 * What a page may trust. While the lake is open and its file is fresh (now is before fresh_until_ms), a craft is at her fix's place
 * plus her way times the time since at_ms, her head turned by turn_deg_s times the same. Past that, or with the lake shut, she is drawn where her fix left her, as last known. A
 * lake nobody has read yet is known: false, which is not an empty lake. The page has a clock and the row is written only when the
 * file changes, so the page works out fresh from fresh_until_ms itself.
 *
 * Off unless told which file: COMMONS_WORLD_LAKE_FIXES.
 */
import { stat } from "node:fs/promises";
import type { Ctx, Kind, View } from "../core.ts";
import type { Frame } from "../ground.ts";
import { LAKE_FRAME } from "../waters-ground.ts";

export const LAKE_CRAFT = "lake-craft";
/** How often it looks at the file's time. A look reads nothing; the file is read only when that time has changed. */
export const LOOK_MS = 2_000;
/** The lake and the world keep one machine's clock: a file stamped further ahead than this is not believed. */
export const FUTURE_MS = 5_000;
/** The lake writes on its own beat while it is open (the file says how often). Twice that and a little, and it has gone quiet. */
export const freshFor = (beat_s: number) => (2 * beat_s + 5) * 1000;

/** One craft as the page gets her: house metres (x east, z south, up above the lake's still level), ways in metres per second of
 *  the page's own clock, her heading clockwise from north. speed_m_s is her speed as she feels it, for words. */
export type Fix = { id: string; name: string; owner: string; kind: string; length_m: number | null; span_m: number | null; where: string; anchored: boolean; lamp: boolean;
  why: string; at_ms: number; x: number; z: number; up: number; heading_deg: number; east_m_s: number; south_m_s: number; up_m_s: number;
  /** How fast her head is swinging, degrees a second of the page's clock, clockwise seen from above. A page turns her by it between
   *  fixes, so she is seen to answer her helm inside three seconds (a tack took five seconds without it). */
  turn_deg_s: number; speed_m_s: number };
/** works: how the lake's locks stand, as the lake tells them: each water's height over the lake's STILL LEVEL (add the ground's level
 *  for the lake to put it in the house's heights), and its gates. { "the Cut": { lock_m, pound_m, state }, "the Flight": { chambers_m,
 *  gates, out_of_use } }. A boat's own `up` is measured the same way: on the water it is the surface under her, so she rises with a lock. */
export type Reading = { observed_at: string; open: boolean; seq: number; rate: number; hour: number; beat_s: number; craft: Fix[]; works: Record<string, unknown> };

/** The lake's frame as the world's ground says it, or null if the ground names none. */
/** (Generated from the ground document's own frame, beside the lake's area: the kinds are bundled, and the
 *  whole ground would have gone into the bundle for three numbers.) */
export const lakeFrame = (): Frame | null => ({ ...LAKE_FRAME, note: "", origin: [...LAKE_FRAME.origin] as [number, number] });

const num = (v: unknown, what: string): number => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} is not a number`); return v; };
const str = (v: unknown, what: string): string => { if (typeof v !== "string" || !v) throw new Error(`${what} is not said`); return v; };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The lake's file made into a reading: checked, and every craft put on the world's ground by the frame. Throws on a file it can't
 *  believe, and the caller then keeps the reading it had. */
export function readingOf(text: string, frame: Frame, now: number): Reading {
  const d = JSON.parse(text) as Record<string, any>;
  if (d?.v !== 1) throw new Error("the lake's fixes are not version 1");
  const observed_at = str(d.observed_at, "observed_at");
  const at = Date.parse(observed_at);
  if (Number.isNaN(at)) throw new Error("the lake's file has a time that can't be read");
  if (at - now > FUTURE_MS) throw new Error("the lake's file is from ahead of now");
  if (!Array.isArray(d.craft)) throw new Error("the lake's file has no list of craft");
  const [ox, oz] = frame.origin;
  const craft = d.craft.map((c: Record<string, any>): Fix => {
    const h = (num(c.hdg, "hdg") * Math.PI) / 180;
    // where her head points, carried through the frame: north is -z in the house
    const heading = ((Math.atan2(frame.east * Math.sin(h), -frame.south * Math.cos(h)) * 180) / Math.PI + 360) % 360;
    return { id: str(c.id, "id"), name: str(c.name, "name"), owner: str(c.owner, "owner"), kind: str(c.kind, "kind"),
      length_m: typeof c.length_m === "number" ? c.length_m : null, span_m: typeof c.span_m === "number" ? c.span_m : null,
      where: str(c.where, "where"), anchored: c.anchored === true, lamp: c.lamp === true, why: typeof c.why === "string" ? c.why : "",
      at_ms: Math.round(num(c.at, "at") * 1000), x: r2(ox + frame.east * num(c.x, "x")), z: r2(oz + frame.south * num(c.y, "y")), up: num(c.z, "z"),
      heading_deg: Math.round(heading * 10) / 10, east_m_s: frame.east * num(c.east_m_s, "east_m_s") + 0, south_m_s: frame.south * num(c.north_m_s, "north_m_s") + 0,
      up_m_s: num(c.up_m_s, "up_m_s"), speed_m_s: num(c.speed_m_s, "speed_m_s"),
      // a frame that mirrors the lake turns her the other way round; a file from before the lake told it has her steady
      turn_deg_s: typeof c.turn_deg_s === "number" && Number.isFinite(c.turn_deg_s) ? -frame.east * frame.south * c.turn_deg_s + 0 : 0 };
  });
  return { observed_at, open: d.open === true, seq: num(d.seq, "seq"), rate: num(d.rate, "rate"), hour: num(d.hour, "hour"), beat_s: num(d.holds_for?.beat_s, "holds_for.beat_s"), craft,
    works: d.works && typeof d.works === "object" && !Array.isArray(d.works) ? d.works as Record<string, unknown> : {} };
}

/** Where a page puts her at a later moment, by her fix alone: house (x, z), up, and where her head points. For a reader that wants
 *  one, and for the tests. */
export function carried(f: Fix, at_ms: number): { x: number; z: number; up: number; heading_deg: number } {
  const dt = (at_ms - f.at_ms) / 1000;
  return { x: f.x + f.east_m_s * dt, z: f.z + f.south_m_s * dt, up: f.up + f.up_m_s * dt, heading_deg: (((f.heading_deg + f.turn_deg_s * dt) % 360) + 360) % 360 };
}

const SAME = Symbol("the file has not changed"), NOT_TOLD = Symbol("not told"), GONE = Symbol("no file yet");
type Got = typeof SAME | typeof NOT_TOLD | typeof GONE | { text: string; file_ms: number };

export function lakeCraftKind(o: { file(): string | null; frame?(): Frame | null; look?(path: string): Promise<number | null>; read?(path: string): Promise<string> }): Kind {
  const look = o.look ?? (async (path: string) => { try { return (await stat(path)).mtimeMs; } catch { return null; } });
  const read = o.read ?? ((path: string) => Bun.file(path).text());   // never a sync read: speech shares this process
  const frame = o.frame ?? lakeFrame;
  const told = () => !!o.file() && !!frame();
  return {
    kind: LAKE_CRAFT,
    deadlineMs: 5_000,
    seeds: () => (told() ? [{ id: LAKE_CRAFT, room: null, place: null, data: {} }] : []),
    // Always ahead of now, so it can't spin. It looks whatever the boats are doing: a launch must not wait on a slow look.
    nextWake: (_e: View, now: number) => (told() ? now + LOOK_MS : null),
    // Outside apply. A look at the file's time; the file itself only when that time is not the one the row last read.
    async read(e: View): Promise<Got> {
      const path = o.file();
      if (!path || !frame()) return NOT_TOLD;
      const ms = await look(path);
      if (ms === null) return GONE;
      if (ms === e.data.file_ms) return SAME;
      return { text: await read(path), file_ms: ms };
    },
    onRead(_e: View, value: unknown, ctx: Ctx) {
      const got = value as Got;
      if (got === SAME || got === NOT_TOLD || got === GONE) return;                 // nothing new: the row is not written
      const f = frame();
      if (!f) return;
      let reading: Reading;
      // A file it can't believe is refused and remembered by its time, so it isn't read again every two seconds; the last reading stands.
      try { reading = readingOf(got.text, f, ctx.now); }
      catch (err) { ctx.set({ file_ms: got.file_ms, refused: (err as Error).message, refused_at: ctx.now }); return; }
      ctx.set({ reading, read_at: ctx.now, file_ms: got.file_ms, refused: null });
    },
    // Only a page: the craft have no describe here, so a walker's look is as it was. Seen from every room, as the wind is.
    beyondItsRoom: true,
    share(e: View, viewer: { page?: boolean }, ctx: Ctx) {
      if (!viewer.page) return undefined;
      const r = e.data.reading as Reading | undefined;
      if (!r) return { state: { lake_craft: { known: false } }, acts: [] };
      const fresh_until_ms = Date.parse(r.observed_at) + freshFor(r.beat_s);
      const now = typeof ctx?.now === "number" ? ctx.now : Date.now();
      return { state: { lake_craft: { known: true, open: r.open, observed_at: r.observed_at, fresh_until_ms, carry: r.open && now <= fresh_until_ms, hour: r.hour, rate: r.rate, craft: r.craft, works: r.works ?? {} } }, acts: [] };
    },
  } as Kind;
}

export default lakeCraftKind({ file: () => process.env.COMMONS_WORLD_LAKE_FIXES || null });
