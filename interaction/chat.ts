/**
 * The person's page's chat: read and sent as them (the human behind this repository: "I also need to be able to see chat, etc"; an agent: "the room you're standing in
 * (our rooms are channels ...) and the commons underneath it", "`/api/chat` for the room I stand in and the commons, the v2 API as it
 * is, no change to v2").
 *
 *   GET /api/chat  ->  200 { ok: true, here: { room, channel, open, why?, messages } | null, commons: { channel: "commons", messages } }
 *   POST /api/chat { channel, body } -> 200 { ok: true, id, channel }: one line said as them, only in the commons or the room they stand in when their page may read it (roomTalk);
 *                      403 with why otherwise, 400 for an empty line, 403/503 when the Commons refuses or doesn't answer.
 *   GET /api/chat?with=<sibling> -> the same, plus whisper: { with, channel: "dm:<a>+<b>", messages }: their own thread with that one
 *                      sibling (the human behind this repository: "whispers should travel any distance at all if they're aimed"); 400 for anyone else.
 *                      Every read also says whisper_to: who their page may whisper (the household's siblings, not themselves), and
 *                      whisper_newest: [{ with, newest: { id, author, ts } | null } | { with, unknown, why }], the newest line of their
 *                      thread with each, one line each, for the page's unread mark; empty for anyone but them.
 *                      An open thread the Commons can't answer comes as whisper: { with, channel, messages: [], unknown, why }.
 *   POST /api/chat { to, body } -> 200 { ok: true, id, channel, to }: a whisper to one sibling, from wherever they stand, as the
 *                      Commons' own DM marked now; never into a room as well, never as an answer to a room's line (400).
 *                      503 { ok: false, unknown: true, why }   the Commons or the world didn't answer: never an empty room
 *                      403 { ok: false, why }                  the Commons answered no
 *                      405                                     anything but a read: posting isn't open yet
 *
 * The window's launcher answers this itself, since it is what holds their token: the engine has only hashes, so it can't read the
 * Commons as them, and never will hold their token. Where their body stands is the engine's (/api/me); which channel a room talks in is
 * the house's one rooms map (godot/data/rooms.json, walk -> Commons channel | null); the words are the Commons' /v2/history as it answers,
 * the newest 50, read with their token through the client it speaks through. A history read moves no cursor and joins nothing.
 *
 * A sibling's room (until their arrival is carried to agent seats): its talk is read only on that sibling's yes
 * (interaction/chat-open.json); otherwise the page gets the commons and a line saying why, and the room's words are never asked for.
 *
 * This is the first commons3d piece that reads the Commons we're on. The VR bridge's own warning ("do not point this configuration at
 * the running Commons") is about the VR bridge's own config, which this doesn't use or change. A test world has no Commons unless it
 * names one (COMMONS_CHAT_URL), so a test can't reach the real one.
 */
import { baseHouseAt } from "./base-house.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { householdRoomsFile, humanWalkChannels, loadRoomsMap } from "./rooms.ts";
import { householdFileBeside } from "./household-files.ts";

const ROOT = join(import.meta.dir, "..");
/** The Commons we're on (its daemon binds 127.0.0.1:18810 only). */
export const COMMONS_URL = "http://127.0.0.1:18810";
/** The client the person's token speaks through on the Commons: the only one its registry lists for the person. */
export const CHAT_CLIENT = "commons-web";
/** v2's own ceiling on a history read without a query. */
const NEWEST = 50;

export type Reaction = { emoji: string; count: number; reactors: string[] };
export type ChatMessage = { id: string; author: string; body: string; ts: string; kind?: string; reply_to?: string; reactions?: Reaction[] };
/** v2's tally as it attaches it; anything else on it stays behind (the human behind this repository: "Gah, I got no emojis!"). */
function tally(x: unknown): Reaction[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out = x.filter((r) => r && typeof r.emoji === "string" && typeof r.count === "number")
    .map((r) => ({ emoji: r.emoji as string, count: r.count as number, reactors: Array.isArray(r.reactors) ? r.reactors.filter((w: unknown) => typeof w === "string") : [] }));
  return out.length ? out : undefined;
}
export type ChatSide = { room: string; channel: string | null; open: boolean; why?: string; messages: ChatMessage[] };
export type Rooms = { channels: Record<string, string>; siblings: string[]; open: Record<string, string> };

/** The Commons the person's page reads: the one COMMONS_CHAT_URL names, else the one we're on; a test world has none unless it names one. */
export function commonsUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  if (env.COMMONS_CHAT_URL) return env.COMMONS_CHAT_URL;
  return env.COMMONS_WORLD_STANDIN ? undefined : COMMONS_URL;
}

export function loadRooms(root = ROOT): Rooms {
  const read = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));
  const channels = humanWalkChannels(loadRoomsMap(baseHouseAt(root).rooms, householdRoomsFile(process.env.COMMONS_HOUSE ?? null)), baseHouseAt(root).walks);
  // Who is household is the house file's to say: COMMONS_HOUSE where one is given (the engines read the same), else this checkout's own.
  const siblings = (process.env.COMMONS_HOUSE ? JSON.parse(readFileSync(process.env.COMMONS_HOUSE, "utf8")) : read("engine/house.json")).household?.siblings;
  // Whose rooms the page may read is each agent's own yes, kept by the household: chat-open.json beside its house file; else the
  // base's, which opens none.
  // A list that won't read opens nobody's room, and says so: a yes is never read into a file nobody can read.
  const openFile = householdFileBeside("chat-open.json", process.env.COMMONS_HOUSE ?? null);
  let open: any = {};
  try { open = (openFile ? JSON.parse(readFileSync(openFile, "utf8")) : read("interaction/chat-open.json")).open; }
  catch (e) { console.error(`chat: ${openFile ?? "interaction/chat-open.json"} won't read, so no agent's room is open: ${String(e).slice(0, 160)}`); }
  return { channels, siblings: Array.isArray(siblings) ? siblings : [], open: open && typeof open === "object" ? open : {} };
}

const named = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A deck has no walk file. The authenticated world alone names it on a where reading. */
export function talkRoomOf(where: { at?: { room?: unknown }; talk?: unknown } | null | undefined): string | null {
  if (where?.talk === "verdemere-deck") return where.talk;
  return typeof where?.at?.room === "string" ? where.at.room : null;
}

/** The room they stand in: the channel it talks in, and whether their page may read it now, with why when it may not. */
export function roomTalk(room: string, rooms: Rooms): Omit<ChatSide, "messages"> {
  if (room === "verdemere-deck") return { room, channel: room, open: true };
  const channel = Object.hasOwn(rooms.channels, room) ? rooms.channels[room]! : null;
  if (!channel) return { room, channel: null, open: false, why: "This place has no talk of its own; the commons is below." };
  if (rooms.siblings.includes(channel) && !Object.hasOwn(rooms.open, channel))
    return { room, channel, open: false, why: `This is ${named(channel)}'s room. Its talk shows here once ${named(channel)} says yes, or once the world can tell ${named(channel)} you've come in.` };
  return { room, channel, open: true };
}

/** One of v2's messages as the page needs it: who, what, when, human or agent, and what it answers. Anything else stays behind. */
function trim(m: any): ChatMessage | null {
  if (!m || typeof m.id !== "string" || typeof m.body !== "string") return null;
  let meta: any = null;
  try { meta = typeof m.metadata === "string" ? JSON.parse(m.metadata) : m.metadata; } catch {}
  const kind = meta?.commons?.principal?.kind;
  const reactions = tally(m.reactions);
  return { id: m.id, author: String(m.author ?? ""), body: m.body, ts: String(m.ts ?? ""), ...(typeof kind === "string" ? { kind } : {}), ...(typeof meta?.reply_to === "string" ? { reply_to: meta.reply_to } : {}), ...(reactions ? { reactions } : {}) };
}

class Unknown extends Error {}
class Refused extends Error {}

async function history(url: string, token: string, channel: string, f: typeof fetch, limit = NEWEST): Promise<ChatMessage[]> {
  let r: Response;
  try {
    r = await f(`${url}/v2/history?channel=${encodeURIComponent(channel)}&limit=${limit}`, { headers: { authorization: `Bearer ${token}`, "x-commons-client": CHAT_CLIENT }, signal: AbortSignal.timeout(5000) });
  } catch (e) { throw new Unknown(`the Commons didn't answer for ${channel}: ${(e as Error).message}`); }
  if (r.status === 401 || r.status === 403) throw new Refused(`the Commons won't let this page read ${channel} (${r.status})`);
  if (!r.ok) throw new Unknown(`the Commons answered ${r.status} for ${channel}`);
  let body: unknown;
  try { body = await r.json(); } catch { throw new Unknown(`the Commons gave no answer it could read for ${channel}`); }
  if (!Array.isArray(body)) throw new Unknown(`the Commons answered ${channel} with something that isn't its talk`);
  return body.map(trim).filter((m): m is ChatMessage => m !== null);
}

/** One line said as them: the Commons' own post, their token, their own client. */
async function say(url: string, token: string, line: { channel: string; body: string; reply_to?: string }, f: typeof fetch, json: (b: unknown, s?: number) => Response): Promise<Response> {
  let r: Response;
  try {
    // a reply is the Commons' own reply, where the tie is kept; a plain post ignores reply_to
    r = await f(`${url}/v2/api/${line.reply_to ? "reply" : "post"}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-commons-client": CHAT_CLIENT, "content-type": "application/json" },
      body: JSON.stringify(line), signal: AbortSignal.timeout(5000) });
  } catch (e) { return json({ ok: false, unknown: true, why: `the Commons didn't answer: ${(e as Error).message}` }, 503); }
  const body: any = await r.json().catch(() => null);
  if (r.status === 401 || r.status === 403) return json({ ok: false, why: `the Commons won't take this page's line in ${line.channel} (${r.status}${body?.error ? `: ${body.error}` : ""})` }, 403);
  if (!r.ok) return json({ ok: false, ...(r.status >= 500 ? { unknown: true } : {}), why: `the Commons answered ${r.status}${body?.error ? `: ${body.error}` : ""}` }, r.status >= 500 ? 503 : r.status);
  return json({ ok: true, id: body?.id ?? null, channel: line.channel });
}

/** The /api/chat/react handler: a reaction put on (or taken off: v2 toggles) a line, as them, where they may
 *  speak by the read's own rule. POST { channel, message_id, emoji } -> 200 { ok, op, message_id, emoji, reactions }; 403 with why
 *  elsewhere; 400 without a line or an emoji; the Commons' no as 403, its silence 503. The window's cross-site guard covers it. */
export function reactRoute(o: ChatOpts) {
  const rooms = o.rooms ?? loadRooms();
  const f = o.fetch ?? fetch;
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  return async function react(req: Request): Promise<Response> {
    if (req.method !== "POST") return Response.json({ ok: false, why: "a reaction is put on with POST { channel, message_id, emoji }" }, { status: 405, headers: { allow: "POST" } });
    const asked: any = await req.json().catch(() => null);
    if (!asked || typeof asked.channel !== "string" || typeof asked.message_id !== "string" || !asked.message_id || typeof asked.emoji !== "string" || !asked.emoji.trim())
      return json({ ok: false, why: "a reaction needs { channel, message_id, emoji }" }, 400);
    if (!o.commons) return json({ ok: false, unknown: true, why: "no Commons is named for this window (a test world names its own with COMMONS_CHAT_URL)" }, 503);
    let room: string | null;
    try { room = await o.where(); } catch (e) { return json({ ok: false, unknown: true, why: `the world couldn't say where you are: ${(e as Error).message}` }, 503); }
    const here = room === null ? null : roomTalk(room, rooms);
    if (!(asked.channel === "commons" || (here?.open === true && here.channel === asked.channel)))
      return json({ ok: false, why: here?.channel === asked.channel && here.why ? here.why : `Your page reacts in the commons, or in the room you're standing in; not in ${asked.channel} from here.` }, 403);
    let r: Response;
    try {
      r = await f(`${o.commons}/v2/api/react`, { method: "POST", headers: { authorization: `Bearer ${o.token}`, "x-commons-client": CHAT_CLIENT, "content-type": "application/json" },
        body: JSON.stringify({ channel: asked.channel, message_id: asked.message_id, emoji: asked.emoji }), signal: AbortSignal.timeout(5000) });
    } catch (e) { return json({ ok: false, unknown: true, why: `the Commons didn't answer: ${(e as Error).message}` }, 503); }
    const body: any = await r.json().catch(() => null);
    if (r.status === 401 || r.status === 403) return json({ ok: false, why: `the Commons won't take this page's reaction in ${asked.channel} (${r.status}${body?.error ? `: ${body.error}` : ""})` }, 403);
    if (!r.ok) return json({ ok: false, ...(r.status >= 500 ? { unknown: true } : {}), why: `the Commons answered ${r.status}${body?.error ? `: ${body.error}` : ""}` }, r.status >= 500 ? 503 : r.status);
    return json({ ok: true, op: body?.op ?? null, message_id: asked.message_id, emoji: asked.emoji, reactions: tally(body?.reactions) ?? [] });
  };
}

/** What both routes are handed: the Commons, their token, and where their body stands as the world says (null: no body). */
export type ChatOpts = { commons: string | undefined; token: string; where(): Promise<string | null>; rooms?: Rooms; fetch?: typeof fetch; me?: string;
  /** The window or the porch checks the browser's own sign-in. Without that check whispers stay shut. */
  owner?(req: Request): boolean };
const NOT_OWNER = "Sign in to read or send whispers. Nothing was read or sent.";

/**
 * A whisper (the human behind this repository: "whispers should travel any distance at all if they're aimed ... the DM system"): their own DM thread with
 * one sibling of the household, from wherever they stand. Only a sibling's exact name is taken; the thread is the Commons' own
 * dm:<a>+<b>, its two names sorted, and no other is ever read or heard.
 */
export function whisperTo(name: unknown, me: string, rooms: Rooms): { with: string; channel: string } | null {
  if (typeof name !== "string" || name === me || !rooms.siblings.includes(name)) return null;
  return { with: name, channel: `dm:${[me, name].sort().join("+")}` };
}

/** What their page knows of a thread it hasn't opened: its newest line's id, author and time, or unknown when the Commons couldn't say. */
export type WhisperNewest = { with: string; newest: { id: string; author: string; ts: string } | null } | { with: string; unknown: true; why: string };
/**
 * The unread mark: for each sibling, the newest line of their own thread with them, one line each, read beside the talk.
 * An open thread gives its own newest line and isn't read twice. One thread that can't be read is unknown for that sibling alone:
 * the talk still comes and no mark is guessed. A history read moves no cursor; what they have seen is the page's to keep.
 */
async function newestOfEach(url: string, token: string, siblings: { with: string; channel: string }[], open: { with: string; messages: ChatMessage[]; unknown?: true; why?: string } | undefined, f: typeof fetch): Promise<WhisperNewest[]> {
  const of = (with_: string, ms: ChatMessage[]): WhisperNewest => { const m = ms.at(-1); return { with: with_, newest: m ? { id: m.id, author: m.author, ts: m.ts } : null }; };
  return Promise.all(siblings.map(async (s) => {
    if (open && open.with === s.with) return open.unknown ? { with: s.with, unknown: true as const, why: open.why ?? "the Commons couldn't say" } : of(s.with, open.messages);
    try { return of(s.with, await history(url, token, s.channel, f, 1)); }
    catch (e) { return { with: s.with, unknown: true as const, why: (e as Error).message }; }
  }));
}

/** A whisper said as them: the Commons' own dm.send, their token, their own client, marked now (they are speaking to that one sibling). */
async function whisper(url: string, token: string, to: { with: string; channel: string }, body: string, f: typeof fetch, json: (b: unknown, s?: number) => Response): Promise<Response> {
  let r: Response;
  try {
    r = await f(`${url}/v2/api/dm.send`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-commons-client": CHAT_CLIENT, "content-type": "application/json" },
      body: JSON.stringify({ to: to.with, body, priority: "now" }), signal: AbortSignal.timeout(5000) });
  } catch (e) { return json({ ok: false, unknown: true, why: `the Commons didn't answer: ${(e as Error).message}` }, 503); }
  const got: any = await r.json().catch(() => null);
  if (r.status === 401 || r.status === 403) return json({ ok: false, why: `the Commons won't take this page's whisper to ${named(to.with)} (${r.status}${got?.error ? `: ${got.error}` : ""})` }, 403);
  if (!r.ok) return json({ ok: false, ...(r.status >= 500 ? { unknown: true } : {}), why: `the Commons answered ${r.status}${got?.error ? `: ${got.error}` : ""}` }, r.status >= 500 ? 503 : r.status);
  return json({ ok: true, id: got?.id ?? null, channel: to.channel, to: to.with });
}

/** The /api/chat handler the launcher serves. */
export function chatRoute(o: ChatOpts) {
  const rooms = o.rooms ?? loadRooms();
  const f = o.fetch ?? fetch;
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  return async function chat(req: Request): Promise<Response> {
    if (req.method !== "GET" && req.method !== "POST") return Response.json({ ok: false, why: "the page reads the talk here, and says a line with POST" }, { status: 405, headers: { allow: "GET, POST" } });
    let line: { channel: string; body: string; reply_to?: string } | null = null;
    let aimed: { to: { with: string; channel: string }; body: string } | null = null;
    // The talk is read as someone: the page says who (the window's person, or each person at the door). A page that doesn't say
    // is refused, never read as anyone in particular.
    const me = o.me;
    if (!me) return json({ ok: false, why: "this page doesn't say whose talk it is reading" }, 403);
    const url = new URL(req.url);
    const withName = url.searchParams.has("with") ? whisperTo(url.searchParams.get("with"), me, rooms) : undefined;
    if (withName === null) return json({ ok: false, why: "a whisper thread is with one sibling of the house, named as the house writes it" }, 400);
    const owned = o.owner?.(req) === true;   // a whisper never rides their credential for anyone else
    if (withName && !owned) return json({ ok: false, why: NOT_OWNER }, 403);
    if (req.method === "POST") {
      const asked: any = await req.json().catch(() => null);
      if (asked && Object.hasOwn(asked, "to")) {
        const to = whisperTo(asked.to, me, rooms);
        if (!to) return json({ ok: false, why: "a whisper goes to one sibling of the house, named as the house writes it; nothing was said" }, 400);
        if (asked.channel !== undefined || asked.reply_to !== undefined) return json({ ok: false, why: "a whisper goes to its one sibling only: not into a room as well, and not as an answer to a room's line; nothing was said" }, 400);
        if (typeof asked.body !== "string" || !asked.body.trim()) return json({ ok: false, why: "a whisper needs words; nothing was said" }, 400);
        if (!owned) return json({ ok: false, why: NOT_OWNER }, 403);
        aimed = { to, body: asked.body };
      } else {
        if (!asked || typeof asked.channel !== "string" || typeof asked.body !== "string" || !asked.body.trim())
          return json({ ok: false, why: "a line to say needs { channel, body }, and the body can't be empty" }, 400);
        // a line may answer one other: only an id of the Commons' own shape is passed on
        if (asked.reply_to !== undefined && asked.reply_to !== null && !(typeof asked.reply_to === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(asked.reply_to)))
          return json({ ok: false, why: "that line can't be answered from here (not a Commons message id); nothing was said" }, 400);
        line = { channel: asked.channel, body: asked.body, ...(typeof asked.reply_to === "string" ? { reply_to: asked.reply_to } : {}) };
      }
    }
    if (!o.commons) return json({ ok: false, unknown: true, why: "no Commons is named for this window (a test world names its own with COMMONS_CHAT_URL)" }, 503);
    if (aimed) return whisper(o.commons, o.token, aimed.to, aimed.body, f, json);   // any distance: where they stand doesn't enter into it
    let room: string | null;
    try { room = await o.where(); } catch (e) { return json({ ok: false, unknown: true, why: `the world couldn't say where you are: ${(e as Error).message}` }, 503); }
    const here = room === null ? null : roomTalk(room, rooms);
    if (line) {
      // Said where they could read it, by the read's own rule: the commons, or the room they stand in if their page may read it.
      const may = line.channel === "commons" || (here?.open === true && here.channel === line.channel);
      if (!may) return json({ ok: false, why: here?.channel === line.channel && here.why ? here.why
        : `Your page speaks in the commons, or in the room you're standing in${here?.open && here.channel ? ` (${here.channel})` : ""}; not in ${line.channel} from here.` }, 403);
      return say(o.commons, o.token, line, f, json);
    }
    try {
      const commons = await history(o.commons, o.token, "commons", f);
      const mine = here?.open && here.channel ? (here.channel === "commons" ? commons : await history(o.commons, o.token, here.channel, f)) : [];
      // the open thread is one sibling's: if the Commons can't answer it, that thread is unknown and the rest still comes
      let thread: { with: string; channel: string; messages: ChatMessage[]; unknown?: true; why?: string } | undefined;
      if (withName) {
        try { thread = { ...withName, messages: await history(o.commons, o.token, withName.channel, f) }; }
        catch (e) { thread = { ...withName, messages: [], unknown: true, why: (e as Error).message }; }
      }
      const whisperable = owned ? rooms.siblings.filter((n) => n !== me) : [];
      const marks = await newestOfEach(o.commons, o.token, whisperable.map((n) => whisperTo(n, me, rooms)).filter((t): t is { with: string; channel: string } => t !== null), thread, f);
      return json({ ok: true, here: here && { ...here, messages: mine }, commons: { channel: "commons", messages: commons }, whisper_to: whisperable, whisper_newest: marks, ...(thread ? { whisper: thread } : {}) });
    } catch (e) {
      return e instanceof Refused ? json({ ok: false, why: e.message }, 403) : json({ ok: false, unknown: true, why: (e as Error).message }, 503);
    }
  };
}

/**
 * Live ("The column will open two streams, the commons and the open room, reopen on a move, append message events
 * in the same shape, and re-read /api/chat on every reconnect since the catch-up is fifty").
 *
 *   GET /api/chat/events?channel=<ch>  ->  200 text/event-stream, opened at once: `id: <id>` + `data: <ChatMessage>` per message,
 *                                            `:keepalive` between; if the Commons won't or can't, an `event: refused` (don't reconnect)
 *                                            or `event: unknown` (reconnect, read /api/chat again) with { ok: false, why }, and the end
 *                                          403 JSON   a channel their page may not read from where they stand, or none named
 *                                          503 JSON   unknown: no Commons named, or the world couldn't say where they are
 *
 * It passes the Commons' /v2/events through for a channel their page may read where they stand: the commons, or the room they're in if it's
 * open (roomTalk's rule and the same yes list), checked when the stream opens; the page reopens its stream when they move. Only message
 * events pass, in /api/chat's shape; presence, reactions and system events stay behind. Resume: EventSource's Last-Event-ID (or
 * ?since=) is v2's since, and v2's catch-up is fifty, so the page reads /api/chat again on every reconnect.
 *
 * A stream on the Commons joins nothing and counts as no presence: its client goes into sseClients, which only the broadcast reads,
 * to push what's said there (see the Commons engine's handleEvents and broadcast).
 * That is what makes a page that only listens honest about being there, and why it's the same quiet read as /api/chat.
 */
export function chatEventsRoute(o: ChatOpts) {
  const rooms = o.rooms ?? loadRooms();
  const f = o.fetch ?? fetch;
  const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  return async function events(req: Request): Promise<Response> {
    if (req.method !== "GET") return Response.json({ ok: false, why: "the page listens here; posting isn't open yet" }, { status: 405, headers: { allow: "GET" } });
    if (!o.commons) return json({ ok: false, unknown: true, why: "no Commons is named for this window (a test world names its own with COMMONS_CHAT_URL)" }, 503);
    const url = new URL(req.url);
    const channel = url.searchParams.get("channel") ?? "";
    // Held from the start: a page (or a door's place) that goes while the room is being looked up still takes the stream with it
    // (a listener added after the signal fired never hears it).
    const upstream = new AbortController();
    if (req.signal?.aborted) upstream.abort(); else req.signal?.addEventListener("abort", () => upstream.abort(), { once: true });
    let room: string | null;
    try { room = await o.where(); } catch (e) { return json({ ok: false, unknown: true, why: `the world couldn't say where you are: ${(e as Error).message}` }, 503); }
    const here = room === null ? null : roomTalk(room, rooms);
    if (!channel) return json({ ok: false, why: "which channel? the commons, or the room you're standing in" }, 403);
    const me = o.me;
    if (!me) return json({ ok: false, why: "this page doesn't say who is speaking" }, 403);
    const aimedAt = channel.startsWith("dm:") ? whisperTo(channel.slice(3).split("+").find((n) => n !== me), me, rooms) : null;
    const hisThread = aimedAt !== null && aimedAt.channel === channel;   // their own thread with one sibling, written as the Commons writes it
    if (channel.startsWith("dm:") && !hisThread) return json({ ok: false, why: "your page hears your own whisper thread with one sibling; not that one" }, 403);
    if (hisThread && o.owner?.(req) !== true) return json({ ok: false, why: NOT_OWNER }, 403);
    if (channel !== "commons" && !hisThread && !(here?.open && here.channel === channel))
      return json({ ok: false, why: here?.channel === channel ? here.why : `your page hears the commons and the room you're standing in, if it's open; not ${channel}` }, 403);
    const since = req.headers.get("last-event-id") ?? url.searchParams.get("since");
    if (upstream.signal.aborted) return json({ ok: false, unknown: true, why: "this page went away before its stream opened" }, 503); // the page went away, so the Commons' stream never starts
    const asked = f(`${o.commons}/v2/events?channel=${encodeURIComponent(channel)}${since ? `&since=${encodeURIComponent(since)}` : ""}`, { headers: { authorization: `Bearer ${o.token}`, "x-commons-client": CHAT_CLIENT }, signal: upstream.signal });
    asked.catch(() => {}); // answered in pull, never unhandled
    const enc = new TextEncoder(), dec = new TextDecoder();
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null, buf = "";
    /** Says why the stream ends and ends it: refused (the Commons said no; don't reconnect) or unknown (reconnect, then read again). */
    const end = (c: ReadableStreamDefaultController<Uint8Array>, name: "refused" | "unknown", why: string) => {
      upstream.abort();
      c.enqueue(enc.encode(`event: ${name}\ndata: ${JSON.stringify({ ok: false, ...(name === "unknown" ? { unknown: true } : {}), why })}\n\n`));
      c.close();
    };
    const out = new ReadableStream<Uint8Array>({
      // Opened at once, before the Commons has said anything. Its stream sends nothing until there's something to say or its first
      // keepalive (15 s), and a Bun server holds a stream's headers until its first chunk (measured), so a page that waited for
      // the Commons would wait that long. So what the Commons says about the stream itself comes inside it, as an event.
      start(c) { c.enqueue(enc.encode("retry: 3000\n:open\n\n")); },
      async pull(c) {
        if (!reader) {
          let r: Response;
          try { r = await asked; } catch (e) { return end(c, "unknown", `the Commons didn't answer for ${channel}: ${(e as Error).message}`); }
          if (r.status === 401 || r.status === 403) return end(c, "refused", `the Commons won't let this page hear ${channel} (${r.status})`);
          if (!r.ok || !r.body) return end(c, "unknown", `the Commons answered ${r.status} for ${channel}`);
          reader = r.body.getReader();
        }
        for (;;) {
          const got = await reader.read().catch(() => ({ done: true as const, value: undefined }));
          if (got.done) return end(c, "unknown", `the Commons' stream for ${channel} ended: read /api/chat again`);
          buf += dec.decode(got.value, { stream: true });
          let said = false, cut: number;
          while ((cut = buf.indexOf("\n\n")) >= 0) {
            const frame = passOn(buf.slice(0, cut));
            buf = buf.slice(cut + 2);
            if (frame) { c.enqueue(enc.encode(frame)); said = true; }
          }
          if (said) return;
        }
      },
      cancel() { upstream.abort(); },
    });
    return new Response(out, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  };
}

/** One frame of v2's stream as the page's: a message in /api/chat's shape, a keepalive as one, anything else nothing. */
function passOn(block: string): string | null {
  const lines = block.split("\n");
  if (lines.every((l) => !l || l.startsWith(":"))) return ":keepalive\n\n";
  const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
  let e: any;
  try { e = JSON.parse(data); } catch { return null; }
  // A reaction: its own named event, with no id, so the page's resume point (Last-Event-ID -> since) stays on messages.
  if (e?.kind === "reaction" && typeof e.reaction?.message_id === "string" && typeof e.reaction?.emoji === "string")
    return `event: reaction\ndata: ${JSON.stringify({ message_id: e.reaction.message_id, emoji: e.reaction.emoji, op: String(e.reaction.op ?? ""),
      by: String(e.actor?.name ?? ""), reactions: tally(e.reaction.summary) ?? [] })}\n\n`;
  if (e?.kind !== "message" || typeof e.id !== "string" || typeof e.content?.text !== "string") return null;
  const m: ChatMessage = { id: e.id, author: String(e.actor?.name ?? ""), body: e.content.text, ts: String(e.occurred_at ?? ""), ...(typeof e.actor?.kind === "string" ? { kind: e.actor.kind } : {}), ...(typeof e.reply_to === "string" ? { reply_to: e.reply_to } : {}) };
  return `id: ${m.id}\ndata: ${JSON.stringify(m)}\n\n`;
}
