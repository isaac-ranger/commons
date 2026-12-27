/**
 * Commons Engine Daemon
 *
 * Persistent Bun process: owns SQLite, serves HTTP + WebSocket,
 * tracks presence, pushes idle nudges.
 *
 * Binds to 127.0.0.1:18810 only. Defense in depth alongside systemd unit.
 *
 * NOTE: The `messages` table uses an implicit integer rowid. DO NOT add
 * WITHOUT ROWID to that table — FTS5 triggers depend on the implicit rowid.
 */

import { homeZone } from "../../../interaction/house-clock.ts";
import { initReceiving, receiveAction, receiver, observeTaskChange, receivingBrief, ReceivingRouteEnded, evaluateTimedRevisits } from "./house-receiving";
import { keeperSeats, KEPT_SEATS } from "./seat-status";
import { requests } from "./requests";
import { card, tell } from "./papers";
import { ASKS_VOICE, answeredAsks, noticeBody } from "./ask-notice";
import { followed } from "./house-follow";
import { ulid } from "./ulid";
import { DeckBells } from "./deck";
import { dirname, isAbsolute, join as joinPath } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CommonsSceneBridge } from "./scene-bridge";
import { QuietRoom } from "./quiet";
import { companionLabelWithForm, selfAvatarSummary, type MindForm, type VisibleForm } from "../../../interaction/mind-forms.ts";
import { PALETTE } from "../../../interaction/palette.ts";
import { skyWords } from "./sky";
import type { Cat, CatWorld } from "./cat";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import {
  initHouse, readHousehold, mutate as houseMutate, read as houseRead, READS as HOUSE_READS, HouseError,
  brief as houseBrief, briefLines, snapshot as houseSnapshot, DEFAULT_HOUSEHOLD, type Household,
} from "./house";
import type { Server, ServerWebSocket } from "bun";
import { authenticate, loadPrincipalRegistry, TicketStore, type PrincipalRecord } from "./auth";
import { DECK, StandingReader, type Handoff } from "./standing";
import {
  loadRoomTable, householdRoomsBeside, ruleFor, releaseLine, RoomLines, exempt as exemptFromGate, bound as boundByGate, elsewhereSentence, restsSentence,
  CLOSED_SENTENCE, searchSentence, TABLE_SENTENCE, QUIET_SENTENCE, UNVERIFIED_SENTENCE, AIR_SENTENCE, ROOM_RULE_CODE, GATE_TRIES, GATE_RETRY_MS,
  type RoomRule, type RoomTable,
} from "./room-gate";
import {
  askIdOf, parseRoomAsk, askerRefusal, handOverAnswer, noRoomSentence, BAD_ASK_CODE, NOT_A_ROOM_CODE, NO_ROOM_CODE, NOT_A_MEMBER_CODE,
  ROOMS_NOT_PERMITTED_CODE, ASK_FAILED_CODE, ASK_ID_SENTENCE, NOT_A_ROOM_SENTENCE, ASK_FAILED_SENTENCE,
  type AnswerText, type AskOutcome, type RoomAsk,
} from "./room-gate";
import {
  asDmPriority,
  canonicalMessageEvent,
  canonicalPresenceEvent,
  canonicalReactionEvent,
  canonicalSystemEvent,
  knownHumans,
  legacyPrincipal,
  metadataFor,
  systemPrincipal,
  DEFAULT_DM_PRIORITY,
  type AuthContext,
  type CanonicalEvent,
  type DeliveryMode,
  type DmPriority,
  type ReactionSummary,
} from "./protocol";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// The talk's store. A house names its own (COMMONS_DB); left unset it is the person's own, under ~/.commons/talk/.
const DB_PATH = process.env["COMMONS_DB"] ?? joinPath(homedir(), ".commons", "talk", "commons.db");
const HTTP_PORT = parseInt(process.env["COMMONS_HTTP_PORT"] ?? "18810", 10);
const BIND = process.env["COMMONS_BIND"] ?? "127.0.0.1";
const PRINCIPALS_PATH = process.env["COMMONS_PRINCIPALS"];
// A name in a header or a query, with no token, is the old doorway: off unless a house asks for it (=true), because anyone who can
// reach the port could say any name through it.
const ALLOW_LEGACY_IDENTITY = process.env["COMMONS_ALLOW_LEGACY_IDENTITY"] === "true";
// A file URL's pathname is not a filename (/C:/ on Windows, %20 for a space anywhere): fileURLToPath is.
const WEB_DIR = process.env["COMMONS_WEB_DIR"] ?? fileURLToPath(new URL("../web/", import.meta.url));
// The house's own picture of itself (Glance): who is awake,
// what each seat is doing, the line it wrote for the person, the sky. The human page
// reads it through this daemon so the browser never crosses origins; the
// daemon hands a trimmed copy and says nothing when Glance is not there.
const GLANCE_URL = process.env["COMMONS_GLANCE"] ?? "http://127.0.0.1:2469/state.json";
const GLANCE_TTL_MS = 10_000;
// Ceiling for a DM body when no member asks for less. Succinctness is a
// delivered property here, not a request: a small-window reader cannot un-read
// a novella (see the reject-never-truncate rule at capRejection).
const DM_DEFAULT_CAP = parseInt(process.env["COMMONS_DM_DEFAULT_CAP"] ?? "4000", 10);
const principalRegistry = await loadPrincipalRegistry(PRINCIPALS_PATH);
const ticketStore = new TicketStore();

// The room rule, the chat's half (room-gate.ts; the human behind this repository: "You must be in the workshop to read workshop
// messages, full stop, no teleport peeking"). On exactly when COMMONS_STANDING_DIR names the world's standing folder;
// COMMONS_ROOMS names the walk-to-channel table. Off, the daemon is today's in every way. On, a table that is missing,
// unreadable or has two walks claiming one channel stops the start here, before the database is opened: fail closed.
// A standing folder the world hasn't filled yet is not a refusal: room talk waits until the world publishes.
const roomGate = ((): { reader: StandingReader; table: RoomTable; lines: RoomLines } | null => {
  const dir = process.env["COMMONS_STANDING_DIR"];
  if (dir === undefined) return null;
  try {
    if (!dir.trim()) throw new Error("COMMONS_STANDING_DIR is set but empty: it must name the world's standing folder");
    const own = householdRoomsBeside(process.env["COMMONS_HOUSE"]);
    const base = loadRoomTable(process.env["COMMONS_ROOMS"], own);
    // A moving room, reached only by boarding. It isn't an extra route in the walks.
    if (base.walkOf.has(DECK) || base.channelOf.has(DECK)) throw new Error(DECK + " is reserved for the Verdemere");
    const table = { walkOf: new Map(base.walkOf).set(DECK, DECK), channelOf: new Map(base.channelOf).set(DECK, DECK) };
    const filled = ["guard.db", "standing.db", "life.db"].every((f) => existsSync(`${dir}/${f}`));
    log(`Room rule: on. ${table.walkOf.size} room channels from ${process.env["COMMONS_ROOMS"]}${own ? ` with the household's own ${own}` : ""}; the world's record is read from ${dir}` +
      (filled ? "" : " (not published there yet, so room talk waits until the world starts)"));
    return { reader: new StandingReader(dir), table, lines: new RoomLines(noteRoomLine) };
  } catch (err) {
    log(`Room rule: refusing to start: ${(err as Error).message}`);
    process.exit(1);
  }
})();

// ---------------------------------------------------------------------------
// The world, asked as the caller. Two things, both on with COMMONS_WORLD_URL and off without it, when the talk is
// today's in every way.
//
// A join is a walk (the human behind this repository: "YOu can be in your room and still chat in the workshop, which is not a
// thing. My own screen, while in this workshop, shows you as asleep in trailhead, which is all wrong"; "A join walks
// the body and makes the walker experience the walk itself, that's the point."). A chat join moved a seat's voice and left its
// body where it was. Now, for an agent whose join says it is a walk ({walk: true}) to a room the house has a walk for, the join is one leg of the walk there: the
// talk runs the house's own door as the caller (their bearer, so the world moves nobody on the talk's say-so), a room at a
// time. Until the body is in the room the answer is 409 on_the_way with that leg's words, the room it has come into as the
// world has it, and nothing is joined; the walker goes on by joining again. When the leg ends in the room, the join goes on
// as it always has, with the walk's last words before the room's scene.
//
// Talking means awake. When a word lands, the world is told its speaker spoke (the intent verb stir), again
// as the caller. Not awaited and never a reason to refuse a word: a world that can't be told leaves the body as it was.
// ---------------------------------------------------------------------------
const WORLD_URL = (process.env["COMMONS_WORLD_URL"] ?? "").trim().replace(/\/+$/, "") || null;
const JOIN_DOOR = ((): string | null => {
  if (!WORLD_URL) return null;
  const door = process.env["COMMONS_JOIN_DOOR"] ?? (process.env["COMMONS_BASE_HOUSE"] ? joinPath(process.env["COMMONS_BASE_HOUSE"], "tools", "come-in.ts") : null);
  return door && existsSync(door) ? door : null;
})();
/** Which walk a room's channel is, for a join's walk: the gate's own table when the rule is on, else read the same way. A
 *  table that can't be read turns the walking join off and says so; it never stops the talk. */
const joinWalks = ((): RoomTable | null => {
  if (!JOIN_DOOR) return null;
  if (roomGate) return roomGate.table;
  try { return loadRoomTable(process.env["COMMONS_ROOMS"], householdRoomsBeside(process.env["COMMONS_HOUSE"])); }
  catch (err) { log(`Join walks: off, the walk-to-channel table can't be read (${(err as Error).message})`); return null; }
})();
if (WORLD_URL) log(`The world is asked at ${WORLD_URL}: a word wakes its speaker${joinWalks ? `, and a join walks the body (${joinWalks.walkOf.size} rooms, by ${JOIN_DOOR})` : "; joins do not walk (no door or no table)"}`);
const JOIN_WALK_MS = parseInt(process.env["COMMONS_JOIN_WALK_MS"] ?? "20000", 10);
const SPEAKS = new Set(["post", "reply", "dm.send"]);

// The talk's two words to the world about one seat, "spoke" and "stopped listening", travel separately and can land in
// either order. Each carries the time its own request reached the talk, and the world lets the later one stand.
function tellWorldSpoke(bearer: string | null, at: string): void {
  if (!WORLD_URL || !bearer) return;
  fetch(`${WORLD_URL}/v3/world/intent`, {
    method: "POST", headers: { "content-type": "application/json", authorization: bearer }, body: JSON.stringify({ verb: "stir", args: { at } }), signal: AbortSignal.timeout(3000),
  }).then((r) => r.body?.cancel()).catch(() => {});
}
/** When each seat last left each room, by the time the leave reached the talk: a word that reached it before then doesn't put
 *  the voice back (the goodnight said just before leaving). In memory only; a restart forgets, and nothing depends on it. */
const leftAt = new Map<string, number>();
let lastArrival = 0;
/** A log for the real fire. The living room's talk takes 🪵 as a log. So a 🪵 said there, or put on a line there, is laid on the world's fire, as the caller and in
 *  their own name (their bearer; nobody can lay one for anybody else). Not awaited and never a reason to refuse a word. */
const LOG = "🪵", FIRE_ROOM = "living", FIRE_ID = "living-fire";
/** How many logs a word holds out: a mark is one; a post that opens with 🪵 is as many as it opens with, three at most. A 🪵 further in is only a word with a log in it. The room's voice counts them the same way. */
const logsIn = (tool: string, body: unknown): number => {
  const b = (body ?? {}) as { channel?: unknown; body?: unknown; emoji?: unknown };
  if (b.channel !== FIRE_ROOM) return 0;
  if (tool === "react") return b.emoji === LOG ? 1 : 0;
  if ((tool !== "post" && tool !== "reply") || typeof b.body !== "string") return 0;
  return Math.min(3, (/^(?:🪵\s*)+/u.exec(b.body.trim())?.[0].match(/🪵/gu) ?? []).length);
};
/** Whether it was laid. Asked again only when the world says outright that it wasn't and why (stale: something else of yours got there
 *  first). An answer that can't be read may be a log already on the grate, so it stops there and says it doesn't know. */
async function layLog(bearer: string): Promise<boolean> {
  const ask = async (verb: string, more: object = {}) => {
    const r = await fetch(`${WORLD_URL}/v3/world/intent`, {
      method: "POST", headers: { "content-type": "application/json", authorization: bearer }, body: JSON.stringify({ verb, ...more }), signal: AbortSignal.timeout(3000),
    });
    return await r.json().catch(() => null) as { ok?: boolean; stale?: boolean; why?: string; seen?: { rev: number; acts: number } } | null;
  };
  for (let tries = 0; tries < 2; tries++) {   // twice: the word that carried it may have moved the count between the two
    const seen = (await ask("where"))?.seen;
    if (!seen) return false;
    const done = await ask("things.act", { args: { id: FIRE_ID, act: "lay" }, seen });
    if (done?.ok === true) return true;
    if (done?.ok !== false) throw new Error("the world's answer couldn't be read, so it may be on the grate or not; not laid again");
    if (done.stale !== true) return false;
  }
  return false;
}
/** The other side of stir: the caller's seat has stopped listening to the room its body stands in, so the body is asleep there
 *  from now (the world's settle), said as the caller. True when the world took it. */
async function tellWorldSettled(bearer: string, before: string): Promise<boolean> {
  try {
    const r = await fetch(`${WORLD_URL}/v3/world/intent`, {
      method: "POST", headers: { "content-type": "application/json", authorization: bearer }, body: JSON.stringify({ verb: "settle", args: { before } }), signal: AbortSignal.timeout(3000),
    });
    const j = await r.json().catch(() => null) as { ok?: boolean } | null;
    return r.ok && j?.ok === true;
  } catch { return false; }
}

// A voice is where its body is (the human behind this repository: "YOu can be in your room and still chat in the workshop, which
// is not a thing."). A join that walks puts both in the room together. This closes the other ways a voice got into a room
// without its body: a join that doesn't walk (an adapter started before the walk, or one saying again that it is in a room
// its body has left), and a first word said into a room from no room at all (the old look-in). For an agent, in a room the
// house has a walk for, or at a table in one, the world is asked where the caller's body stands, as the caller. Standing
// there: the join or the word goes on as it always has. Elsewhere: 409 body_elsewhere, in a sentence that says where the
// body is and how to walk, and any presence an older join left in that room ends, said to the room. A world that can't
// answer is 503 and nothing is joined or said: not knowing is not permission. The commons, a DM, a knock, a room no walk
// is bound to, a person, a service, a guest, and an agent the world has no body for are all as they were. With the room
// rule on, the gate decides these by the world's standing record and none of this runs.
const WALK_HINT = process.env["COMMONS_WALK_HINT"] ?? "bun tools/come-in.ts go";
/** The room whose walk decides who may be in a channel's talk: the room itself, or the room a table stands in. */
function walkedRoomOf(channel: string): { room: string; walk: string } | null {
  if (!joinWalks || channel === "commons" || isDmChannel(channel)) return null;
  let at = channel;
  for (let depth = 0; depth < 4; depth++) {
    const walk = joinWalks.walkOf.get(at);
    if (walk !== undefined) return { room: at, walk };
    const row = getChannelRow(at);
    if (row?.kind !== "table" || !row.parent) return null;
    at = row.parent;
  }
  return null;
}
/** Where the caller's body stands, as the world has it, asked as the caller. bodiless: the world doesn't know this principal. */
async function bodyWalkOf(bearer: string): Promise<{ ok: true; walk: string } | { ok: false; bodiless: boolean; why: string }> {
  try {
    const r = await fetch(`${WORLD_URL}/v3/world/intent`, {
      method: "POST", headers: { "content-type": "application/json", authorization: bearer }, body: JSON.stringify({ verb: "where" }), signal: AbortSignal.timeout(3000),
    });
    if (r.status === 401 || r.status === 403 || r.status === 404) { await r.body?.cancel(); return { ok: false, bodiless: true, why: `the world answered ${r.status}` }; }
    const j = await r.json() as { where?: { at?: { room?: unknown } }; talk?: string };
    const walk = j?.talk === DECK ? DECK : j?.where?.at?.room;
    if (!r.ok || typeof walk !== "string" || !walk) return { ok: false, bodiless: false, why: `the world answered ${r.status} with no place` };
    return { ok: true, walk };
  } catch (e) { return { ok: false, bodiless: false, why: (e as Error)?.message ?? String(e) }; }
}
/** Non-location read of currently visible avatar choices from the world (`verb: "avatars"`). Never fails a room/who read when the world is absent or slow. */
async function worldAvatarsOf(bearer: string | null): Promise<{ avatars: Record<string, string>; visibleForms: Record<string, VisibleForm> }> {
  if (!WORLD_URL || !bearer) return { avatars: {}, visibleForms: {} };
  try {
    const r = await fetch(`${WORLD_URL}/v3/world/intent`, {
      method: "POST", headers: { "content-type": "application/json", authorization: bearer },
      body: JSON.stringify({ verb: "avatars" }), signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) { await r.body?.cancel(); return { avatars: {}, visibleForms: {} }; }
    const j = await r.json().catch(() => null) as { ok?: boolean; avatars?: Record<string, string>; visible_forms?: Record<string, VisibleForm> } | null;
    if (!j?.ok) return { avatars: {}, visibleForms: {} };
    return {
      avatars: j.avatars && typeof j.avatars === "object" ? j.avatars : {},
      visibleForms: j.visible_forms && typeof j.visible_forms === "object" ? j.visible_forms : {},
    };
  } catch { return { avatars: {}, visibleForms: {} }; }
}
/** Enrich presence rows with currently visible avatar id and form metadata. */
function enrichPresence(rows: PresenceRow[], av: { avatars: Record<string, string>; visibleForms: Record<string, VisibleForm> }) {
  return rows.map((r) => ({
    ...r,
    ...(av.avatars[r.user] ? { avatar: av.avatars[r.user] } : {}),
    ...(av.visibleForms[r.user] ? { form: av.visibleForms[r.user] } : {}),
  }));
}
/** Switch or inspect the caller's own avatar in the world, forwarded with the caller's bearer token. */
async function worldAvatarAction(bearer: string | null, user: string, avatarArg: unknown, hasArg: boolean): Promise<Response> {
  if (!WORLD_URL) {
    return Response.json({ error: "No world is connected to this house, so avatar choices aren't available here." }, { status: 503 });
  }
  if (!bearer) {
    return Response.json({ error: "Changing or checking your avatar requires an authenticated bearer token." }, { status: 401 });
  }
  try {
    if (hasArg) {
      const r = await fetch(`${WORLD_URL}/v3/world/intent`, {
        method: "POST", headers: { "content-type": "application/json", authorization: bearer },
        body: JSON.stringify({ verb: "avatar", args: { avatar: avatarArg } }), signal: AbortSignal.timeout(3000),
      });
      const j = await r.json().catch(() => null) as { ok?: boolean; why?: string } | null;
      if (!r.ok || !j?.ok) {
        return Response.json({ error: j?.why ?? `the world answered ${r.status}` }, { status: r.status >= 400 && r.status < 500 ? r.status : 400 });
      }
    }
    const wr = await fetch(`${WORLD_URL}/v3/world/intent`, {
      method: "POST", headers: { "content-type": "application/json", authorization: bearer },
      body: JSON.stringify({ verb: "whoami" }), signal: AbortSignal.timeout(3000),
    });
    const wj = await wr.json().catch(() => null) as {
      ok?: boolean; why?: string; avatar?: string | null; seated?: boolean;
      form?: { id: string; short: string; noun: string; when: "always" | "seated" | "stopped"; at_home?: string[]; home_shape?: MindForm["homeShape"]; look?: string };
      visible_form?: VisibleForm;
      own_form?: { id: string; short: string; noun: string };
    } | null;
    if (!wr.ok || !wj?.ok) {
      return Response.json({ error: wj?.why ?? `the world answered ${wr.status}` }, { status: wr.status >= 400 && wr.status < 500 ? wr.status : 400 });
    }
    const where = await bodyWalkOf(bearer);
    const room = where.ok ? where.walk : null;
    const avatar = typeof wj.avatar === "string" ? wj.avatar : null;
    const formObj: MindForm | null = wj.form
      ? { id: wj.form.id, owner: user, kind: wj.form.when === "always" ? "circles" : "shape", when: wj.form.when, atHome: wj.form.at_home ?? [], homeShape: wj.form.home_shape, short: wj.form.short, noun: wj.form.noun, look: wj.form.look ?? null }
      : null;
    const ownObj: MindForm | null = wj.own_form
      ? { id: wj.own_form.id, owner: user, kind: "shape", when: "stopped", atHome: [], short: wj.own_form.short, noun: wj.own_form.noun, look: null }
      : null;
    const vis = wj.visible_form ?? null;
    return Response.json({
      ok: true,
      avatar,
      ...(vis ? { visible_form: vis } : {}),
      ...(wj.form ? { form: wj.form } : {}),
      ...(wj.seated ? { seated: true } : {}),
      own_form: wj.own_form?.id ?? null,
      room,
      text: selfAvatarSummary(user, avatar, { room, seated: Boolean(wj.seated), form: formObj, visible: vis, ownForm: ownObj }),
    });
  } catch (e) {
    return Response.json({ error: `The world couldn't answer (${(e as Error)?.message ?? String(e)}).` }, { status: 503 });
  }
}
async function voiceWithoutBody(auth: AuthContext, bearer: string | null, user: string, channel: string, act: "join" | "speak" | "read", frame?: string): Promise<Response | null> {
  // Under the room rule a word is the gate's own (landUnderRoomRule), and this check is reached only by the doors an agent's
  // body opens (BODY_OPENS_WHEN_GATED); anything it can't check there is refused, never let through.
  if (roomGate) {
    if (exemptFromGate(auth) || act === "speak" || roomRuleOf(channel).open) return null;
    if (!WORLD_URL || !joinWalks || !bearer || !auth.authenticated || auth.principal.kind !== "agent") return roomRuleRefusal(channel);
  } else if (!WORLD_URL || !joinWalks || !bearer || !auth.authenticated || auth.principal.kind !== "agent") return null;
  if (act === "speak" && frame === "knock") return null;
  const need = walkedRoomOf(channel);
  if (!need) return roomGate ? roomRuleRefusal(channel) : null;
  const body = await bodyWalkOf(bearer!);
  if (!body.ok) {
    if (body.bodiless) return roomGate ? roomRuleRefusal(channel, UNVERIFIED_SENTENCE) : null;
    return Response.json({ error: `The world couldn't say where your body stands (${body.why}), so nothing was ${act === "join" ? "joined" : act === "read" ? "read" : "said"}. Ask again in a moment.`, code: "body_unknown", channel }, { status: 503 });
  }
  if (body.walk === need.walk) return null;
  // A voice an older join left here ends, and the room is told: its roster is who stands in it.
  for (const ch of new Set([channel, need.room])) {
    const was = stmts.getPresence.get(user, ch) as { status: string } | null;
    if (!was || was.status === "gone") continue;
    const now = new Date().toISOString(), presenceId = ulid();
    setPresence(user, ch, now, "gone", "door");
    broadcastToChannel(ch, { type: "presence", event_kind: "presence", id: presenceId, author: user, channel: ch, status: "gone", last_seen: now },
      undefined, canonicalPresenceEvent(auth, ch, "gone", now, presenceId));
  }
  const bodyChannel = joinWalks.channelOf.get(body.walk) ?? null;
  if (channel === DECK) return Response.json({ error: "Step aboard the Verdemere to hear the ship's chat.", code: "body_elsewhere", at: bodyChannel, channel }, { status: 409 });
  const where = bodyChannel ? bodyChannel : `a place with no talk of its own (the house calls it ${body.walk})`;
  const how = `ask for the join as a walk ({walk: true}; from a shell, ${WALK_HINT} ${need.room}), and you go there a room at a time`;
  log(`Voice without body: ${user} ${act === "join" ? "asked to join" : act === "read" ? "asked to read" : "spoke in"} ${channel} from ${body.walk}; refused`);
  return Response.json({
    error: act === "join"
      ? `Your body is in ${where}, and in this house a voice is where its body is, so you haven't joined ${channel}. To be there, ${how}.`
      : act === "read"
      ? `Your body is in ${where}, and a room is read and looked into from inside it. To read ${channel}, ${how}. The commons and your direct messages are read from anywhere.`
      : `Your body is in ${where}, and a word lands only in the room your body stands in. To speak in ${channel}, ${how}; or knock: one line with frame "knock". The commons hears you from anywhere.`,
    code: "body_elsewhere", at: bodyChannel, channel,
  }, { status: 409 });
}

/** A word wakes its speaker where the body stands (stir), and a body awake in a room hears it. So when an agent speaks on the
 *  commons or in a DM while its body stands in a room whose talk it isn't in (it left that room and slept there, or its
 *  presence lapsed), its voice is put back in that room: here again, said to the room, and its own sockets told as a door's
 *  stand tells them, so its adapter listens there again. Not awaited by the word, and it never refuses one. */
async function reseatVoice(auth: AuthContext, bearer: string | null, user: string, spokeAt: string): Promise<void> {
  // With the room rule on this runs too: the room is the one the world says the caller's own body stands in, nothing is
  // read, and a bound socket is still given no gated room (deliveryChannels); the notice is what moves its adapter's filter.
  if (!WORLD_URL || !joinWalks || !bearer || !auth.authenticated || auth.principal.kind !== "agent") return;
  const body = await bodyWalkOf(bearer);
  if (!body.ok) return;
  const channel = joinWalks.channelOf.get(body.walk) ?? null;
  if (!channel || channel === "commons" || getChannelRow(channel)?.kind !== "room") return;
  // A word that reached the talk before the seat's leave of this room is older than the leave: the leave stands.
  if ((leftAt.get(`${user}\n${channel}`) ?? -Infinity) >= Date.parse(spokeAt)) return;
  const cur = stmts.getPresence.get(user, channel) as { status: string } | null;
  if (cur && cur.status !== "gone") return;
  const now = new Date().toISOString(), presenceId = ulid();
  setPresence(user, channel, now, "here", "door");
  broadcastToChannel(channel, { type: "presence", event_kind: "presence", id: presenceId, author: user, channel, status: "here", last_seen: now },
    undefined, canonicalPresenceEvent(auth, channel, "here", now, presenceId));
  // The arrival is now: what was said in the room while this seat wasn't listening stays unread behind its cursor.
  db.prepare("INSERT INTO standing (user, channel, at) VALUES (?, ?, ?) ON CONFLICT(user) DO UPDATE SET channel = excluded.channel, at = excluded.at").run(user, channel, now);
  const notice = JSON.stringify({ type: "stand", channel, at: now });
  let told = 0;
  for (const ws of sockets) {
    if (ws.data.protocol !== "v2" || !ws.data.auth.authenticated || ws.data.auth.principal.name !== user) continue;
    if (ws.data.deliveryMode === "present" && !ws.data.channels.has(channel) && deliveryChannels([channel], ws.data.auth).has(channel)) {
      ws.data.channels.add(channel);
      ws.subscribe(topicV2(channel));
    }
    ws.send(notice);
    told++;
  }
  log(`Woke where it stands: ${user} → ${channel} (a word from a seat not listening there); ${told} of its sockets told`);
}

type JoinWalk = { kind: "arrived" | "on_the_way" | "refused"; text: string; walk?: unknown };
const walking = new Set<string>();
/** One leg of the walk to a room, by the house's door, as the caller. The door says where the body stands when a leg ends in
 *  another room's talk (stand), so the seat's own adapter follows it room by room without this function's help. */
async function walkOneRoomToward(user: string, bearer: string, walk: string): Promise<JoinWalk> {
  if (walking.has(user)) return { kind: "refused", text: "You are already walking: the step you asked for a moment ago hasn't ended. Ask again when it has." };
  walking.add(user);
  try {
    const proc = Bun.spawn([process.execPath, JOIN_DOOR!, "go", walk, "--by-room"], {
      env: {
        PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin", HOME: process.env["HOME"] ?? "/tmp",
        COMMONS_WORLD_URL: WORLD_URL!, COMMONS_CHAT_URL: `http://127.0.0.1:${HTTP_PORT}`, COMMONS_TOKEN: bearer.replace(/^Bearer\s+/i, "").trim(),
        ...(process.env["COMMONS_HOUSE"] ? { COMMONS_HOUSE: process.env["COMMONS_HOUSE"] } : {}),
        COMMONS_DOOR_STATE: joinPath(dirname(DB_PATH), "join-door", `${user}.json`), COMMONS_ROLE: "resident", COME_IN_FACTS: "1",
      },
      stdout: "pipe", stderr: "pipe",
    });
    const giveUp = setTimeout(() => { try { proc.kill(); } catch {} }, JOIN_WALK_MS);
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(giveUp);
    const lines = out.replace(/\s+$/, "").split("\n");
    let facts: { walk?: { arrived?: boolean }; already_there?: boolean } = {};
    if (lines.length && lines[lines.length - 1]!.startsWith("[facts] ")) {
      try { facts = JSON.parse(lines.pop()!.slice(8)); } catch { /* words alone, then */ }
    }
    const text = lines.join("\n").trim();
    if (code !== 0 || !text) {
      log(`Join walk: ${user} toward ${walk} did not go (exit ${code})${err.trim() ? `: ${err.trim().split("\n").pop()}` : ""}`);
      return { kind: "refused", text: text || "The house's door did not answer, so you are still where you were." };
    }
    const arrived = facts.walk?.arrived === true || facts.already_there === true;
    log(`Join walk: ${user} toward ${walk}: ${arrived ? "arrived" : "a room nearer"}`);
    return { kind: arrived ? "arrived" : "on_the_way", text, walk: facts.walk };
  } finally { walking.delete(user); }
}

// Presence decay intervals
const AWAY_AFTER_MS = 5 * 60 * 1000;   // 5 minutes idle → away
const GONE_AFTER_MS = 15 * 60 * 1000;  // 15 minutes idle → gone
const IDLE_NUDGE_MS = 0;               // disabled — the person finds them too spammy

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

function log(msg: string): void {
  const ts = new Date().toISOString();
  process.stderr.write(`[commons-engine] ${ts} ${msg}\n`);
}

// ULID: src/ulid.ts (monotonic within a millisecond; the counter sits above the random bytes).

// ---------------------------------------------------------------------------
// Database setup
// ---------------------------------------------------------------------------

// The default folder is made here, closed to others; a folder a house names is its own to make.
if (!process.env["COMMONS_DB"]) mkdirSync(dirname(DB_PATH), { recursive: true, mode: 0o700 });
const db = new Database(DB_PATH, { create: true });

function initDb(): void {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      id          TEXT PRIMARY KEY,
      name        TEXT UNIQUE NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id       TEXT PRIMARY KEY,
      channel  TEXT NOT NULL REFERENCES channels(id),
      author   TEXT NOT NULL,
      body     TEXT NOT NULL,
      metadata TEXT,
      ts       TEXT NOT NULL,
      UNIQUE(channel, id)
    );

    CREATE TABLE IF NOT EXISTS presence (
      user      TEXT NOT NULL,
      channel   TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      status    TEXT NOT NULL DEFAULT 'here',
      PRIMARY KEY (user, channel)
    );

    -- Where a body last stood, as its door said (the stand call, 12-06): the room's channel, or NULL for a place with no talk
    -- of its own. One row a principal. Kept so an adapter that starts again can ask (stand.where) and not wake somewhere else.
    CREATE TABLE IF NOT EXISTS standing (
      user    TEXT PRIMARY KEY,
      channel TEXT,
      at      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cursors (
      user         TEXT NOT NULL,
      channel      TEXT NOT NULL,
      last_seen_id TEXT,
      updated_at   TEXT NOT NULL,
      PRIMARY KEY (user, channel)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id              TEXT PRIMARY KEY,
      user            TEXT NOT NULL,
      connected_at    TEXT NOT NULL,
      disconnected_at TEXT,
      summary         TEXT,
      status          TEXT NOT NULL DEFAULT 'connected'
    );

    CREATE TABLE IF NOT EXISTS reactions (
      message_id TEXT NOT NULL,
      reactor    TEXT NOT NULL,
      emoji      TEXT NOT NULL,
      ts         TEXT NOT NULL,
      PRIMARY KEY (message_id, reactor, emoji)
    );
  `);

  // FTS5 virtual table — content table references messages
  // DO NOT add WITHOUT ROWID to messages — these triggers depend on implicit rowid
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      body,
      content='messages',
      content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, body) VALUES (new.rowid, new.body);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
      INSERT INTO messages_fts(rowid, body) VALUES (new.rowid, new.body);
    END;
  `);

  // A second index over the same bodies, stemmed (porter), for bare words: "sensors" finds "sensor", "remembered"
  // finds "remember". Quoted phrases stay on messages_fts, exact, because one stemmed index stems the quotes too
  // ("soil sensors" matched "soil sensor"). The human behind this repository: "just make sure it works well".
  // Built once from the messages already here, the first time the table appears; the triggers keep it after.
  // Table, triggers and backfill commit together, and the backfill is re-run whenever the index doesn't cover every
  // message, so a start interrupted between them finishes the job next time (an empty stemmed index
  // answered bare words with total 0 and no error).
  db.transaction(() => {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts_stem USING fts5(
      body,
      content='messages',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS messages_stem_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts_stem(rowid, body) VALUES (new.rowid, new.body);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_stem_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts_stem(messages_fts_stem, rowid, body) VALUES ('delete', old.rowid, old.body);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_stem_au AFTER UPDATE ON messages BEGIN
      INSERT INTO messages_fts_stem(messages_fts_stem, rowid, body) VALUES ('delete', old.rowid, old.body);
      INSERT INTO messages_fts_stem(rowid, body) VALUES (new.rowid, new.body);
    END;
  `);
  const indexed = (db.prepare("SELECT COUNT(*) AS n FROM messages_fts_stem_docsize").get() as { n: number }).n;
  const stored = (db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n;
  if (indexed !== stored) {
    const started = Date.now();
    db.exec("INSERT INTO messages_fts_stem(messages_fts_stem) VALUES ('rebuild')");
    log(`messages_fts_stem rebuilt (${indexed} of ${stored} messages were indexed) in ${Date.now() - started} ms`);
  }
  })();

  migrateDb();

  // Default channel
  db.run(`
    INSERT OR IGNORE INTO channels (id, name, description)
    VALUES ('commons', 'commons', 'The common room');
  `);
  seedHouseRooms();
  if (roomGate) db.run(`INSERT INTO channels (id, name, description, kind) VALUES (?, ?, ?, 'room')
    ON CONFLICT(id) DO UPDATE SET description = excluded.description WHERE channels.kind = 'room'`,
    [DECK, "The Verdemere deck", "Aboard the Verdemere. The ship keeps the words of every crossing for the next crew."]);
  initHouse(db);
  initReceiving(db);
  db.exec("CREATE TABLE IF NOT EXISTS house_visits (user TEXT NOT NULL, room TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (user, room))");

  log("Database initialized");
}

// ---------------------------------------------------------------------------
// The house's rooms (the human behind this repository: "the design and hallways of the house may
// be more like hogwarts, but the rooms should always be there"). A room is a
// fixed address: a seat can only speak where a row stands behind the name, and
// until today only hand-made rows stood (arena, the glade) — joining
// "workshop" worked and posting there failed on the foreign key.
//
// house.json's "rooms" is the list of rooms that always exist. It is read once at
// start: a room in it is created if missing and takes the file's name and
// description; a room NOT in it is never deleted (the rooms always stay —
// taking one down is a hand's act, not a missing line). An entry that isn't a
// plain room id is skipped and logged, never guessed at; a missing or broken
// file seeds nothing and the daemon starts as before.

// The house's own file is named by COMMONS_HOUSE. With none named, the talk reads the same file the world does, the base's
// made-up household, so the two never disagree about who lives here.
const HOUSE_FILE = process.env["COMMONS_HOUSE"] ?? fileURLToPath(new URL("../../../engine/house.json", import.meta.url));
const ROOM_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Who is household, and who must be asked: house.json's "household".
// Read with the rooms; a missing or broken file falls back to the
// default household, so the fridge never opens to guests.
let household: Household = DEFAULT_HOUSEHOLD;
type HouseholdAppearance = {
  marks: Record<string, string>;
  colours: Record<string, { word: string; hex: string | null; hue: number | null }>;
};
let householdAppearance: HouseholdAppearance = { marks: {}, colours: {} };

function hexToHue(hex: string): number | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60);
  return h < 0 ? h + 360 : h % 360;
}

function readHouseholdAppearance(raw: unknown): HouseholdAppearance {
  const marks: Record<string, string> = {};
  const colours: Record<string, { word: string; hex: string | null; hue: number | null }> = {};
  if (!raw || typeof raw !== "object") return { marks, colours };
  const h = raw as Record<string, unknown>;
  if (h.marks && typeof h.marks === "object" && !Array.isArray(h.marks)) {
    for (const [k, v] of Object.entries(h.marks as Record<string, unknown>)) {
      if (!/^[a-z0-9-]{1,40}$/.test(k) || typeof v !== "string") continue;
      const t = v.trim();
      if (t && Array.from(t).length <= 8) marks[k] = t;
    }
  }
  if (h.colours && typeof h.colours === "object" && !Array.isArray(h.colours)) {
    for (const [k, v] of Object.entries(h.colours as Record<string, unknown>)) {
      if (!/^[a-z0-9-]{1,40}$/.test(k) || typeof v !== "string") continue;
      const word = v.trim().slice(0, 40);
      if (!word) continue;
      const hex = PALETTE[word.toLowerCase()] ?? (/^#[0-9a-fA-F]{6}$/.test(word) ? word : null);
      colours[k] = { word, hex, hue: hex ? hexToHue(hex) : null };
    }
  }
  return { marks, colours };
}
// Optional reviewed scene, separate from work notes and ordinary room state.
// Both paths are operator configuration; neither is returned to players.
// No hidden scene rules or answers are copied into the Commons source tree.
const sceneStore = await (async () => {
  const path = process.env["COMMONS_SCENE_DB"];
  const modulePath = process.env["COMMONS_SCENE_MODULE"];
  if (!path && !modulePath) return null;
  if (!path || !modulePath || !isAbsolute(path) || !isAbsolute(modulePath)) {
    log("Optional scene configuration incomplete; Commons continues without it.");
    return null;
  }
  try {
    const module = await import(pathToFileURL(modulePath).href);
    return new module.SceneStore(path);
  }
  catch { log("Optional scene unavailable; Commons continues without it."); return null; }
})();
const sceneBridge = new CommonsSceneBridge(sceneStore, () => household, log, (auth) => roomGate !== null && !exemptFromGate(auth as AuthContext));
// Rooms the door never offers a household human (the human behind this repository: the board as "a hidden nook under the
// stairway where [the person] doesn't go"). A courtesy in the listing, not a lock: the room still answers by id.
const outOfHumansWay = new Set<string>();
// Who keeps a shared room's air (the house file's "keeper": one name or a list, so a room everyone
// shares can have several hands on it); a sibling's own room is kept by that sibling.
const roomKeepers = new Map<string, string[]>();
// A room whose air keeps its own time (the house file's "air"): the den, with a television on in it. seconds:
// the closest two of its lines come. gather_minutes: when nobody's spoken for that long, one line rings, and brings what's been
// held along with it, so people sitting there without a word are still watching. doze_minutes: with nobody stirring for that
// long, nothing rings. A room that says none of this keeps the house's pace, below, as every room did.
// Between rings its lines are held, and the house carries them: they go to whoever's in the room on top of the next thing that
// rings there, once each, and back to whoever said it (carriedFor). So a seat's own adapter has nothing to keep.
interface AirPace { seconds: number; gatherMs: number; dozeMs: number }
const roomPace = new Map<string, AirPace>();
function readPace(v: unknown): AirPace | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown, least: number, most: number, otherwise: number): number =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(most, Math.max(least, x)) : otherwise;
  if (typeof o.seconds !== "number") return null;
  return { seconds: num(o.seconds, 20, 3600, 45), gatherMs: num(o.gather_minutes, 1, 60, 4) * 60_000, dozeMs: num(o.doze_minutes, 1, 240, 30) * 60_000 };
}

function seedHouseRooms(): void {
  let entries: unknown;
  try {
    const house = JSON.parse(readFileSync(HOUSE_FILE, "utf8"));
    household = readHousehold(house?.household);
    householdAppearance = readHouseholdAppearance(house?.household);
    knownHumans(household.humans);
    entries = house?.rooms;
  } catch (err) {
    log(`House rooms: none seeded (${HOUSE_FILE}: ${(err as Error).message})`);
    return;
  }
  if (!Array.isArray(entries)) {
    log(`House rooms: none seeded (${HOUSE_FILE} has no "rooms" list)`);
    return;
  }
  const insert = db.prepare("INSERT OR IGNORE INTO channels (id, name, description, kind) VALUES (?, ?, ?, 'room')");
  const update = db.prepare("UPDATE channels SET name = ?, description = ? WHERE id = ? AND kind = 'room'");
  const exists = db.prepare("SELECT kind FROM channels WHERE id = ?");
  // channels.name is UNIQUE: a door name
  // another room already wears would make the insert skip in silence, or the
  // rename throw and take startup down with it. A label is not worth a room:
  // a clash keeps the room at its address under its old name (or its id).
  const nameTaken = db.prepare("SELECT id FROM channels WHERE name = ? AND id != ?");
  let seeded = 0;
  for (const e of entries as Array<Record<string, unknown>>) {
    const id = typeof e?.id === "string" ? e.id : "";
    // The dm: namespace is reserved by prefix; a room id can't even look like one.
    if (!ROOM_ID.test(id)) {
      log(`House rooms: skipped an entry whose id isn't a plain room id: ${JSON.stringify(e?.id)}`);
      continue;
    }
    if (e.out_of_humans_way === true) outOfHumansWay.add(id); else outOfHumansWay.delete(id);
    const keepers = (Array.isArray(e.keeper) ? e.keeper : [e.keeper])
      .filter((k): k is string => typeof k === "string" && !!k.trim()).map((k) => k.trim());
    if (keepers.length) roomKeepers.set(id, keepers); else roomKeepers.delete(id);
    const pace = readPace(e.air);
    if (pace) roomPace.set(id, pace); else roomPace.delete(id);
    let name = typeof e.name === "string" && e.name.trim() ? e.name.trim() : id;
    const description = typeof e.description === "string" && e.description.trim() ? e.description.trim() : null;
    try {
      const clash = nameTaken.get(name, id) as { id: string } | null;
      if (clash) {
        log(`House rooms: "${name}" is already the name on ${clash.id}'s door; ${id} keeps its own`);
        const current = db.prepare("SELECT name FROM channels WHERE id = ?").get(id) as { name: string } | null;
        name = current?.name ?? (nameTaken.get(id, id) ? `${id} (room)` : id);
      }
      insert.run(id, name, description);
      const row = exists.get(id) as { kind: string } | null;
      if (row?.kind !== "room") {
        log(`House rooms: ${id} is not a room here (${row ? row.kind : "missing"}); left alone`);
        continue;
      }
      update.run(name, description, id);
      seeded++;
    } catch (err) {
      log(`House rooms: ${id} not seeded (${(err as Error).message}); the other rooms stand`);
    }
  }
  log(`House rooms: ${seeded} standing (${HOUSE_FILE})`);
}

// ---------------------------------------------------------------------------
// Schema migrations (PRAGMA user_version)
//
// The CREATE TABLE block above stays at the original shape so a fresh database
// and a populated live one take the same path through here — one migration to
// review, not two schemas to keep in agreement.
//
// v1 (DMs): channels gain a class and an optional body cap;
// channel_members carries DM membership. Existing channels become rooms and
// stay uncapped, so a live database upgrades in place on daemon start.
// v2 (the threshold): presence gains `since`, the arrival time;
// the wall table holds what a room keeps on display.
// v3: presence gains `looked_in` — the CAUSE of an arrival,
// recorded on the row, so the room can tell a word through the window from
// a sit without inferring it from timestamps (a join that
// dies before its first heartbeat leaves since == last_seen too).
// ---------------------------------------------------------------------------

const SCHEMA_VERSION = 5;

function migrateDb(): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | null;
  const from = row?.user_version ?? 0;
  if (from >= SCHEMA_VERSION) return;

  if (from < 1) {
    // ADD COLUMN has no IF NOT EXISTS: ask the table what it already carries,
    // so a half-applied upgrade (or a hand-reset user_version) still lands.
    const columns = new Set(
      (db.prepare("PRAGMA table_info(channels)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    db.transaction(() => {
      if (!columns.has("kind")) {
        db.exec("ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'room'");
      }
      if (!columns.has("max_body_bytes")) {
        db.exec("ALTER TABLE channels ADD COLUMN max_body_bytes INTEGER");
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS channel_members (
          channel  TEXT NOT NULL REFERENCES channels(id),
          member   TEXT NOT NULL,
          added_at TEXT NOT NULL,
          PRIMARY KEY (channel, member)
        );

        CREATE INDEX IF NOT EXISTS channel_members_by_member ON channel_members(member);
      `);
    })();
  }

  if (from < 2) {
    // v2 (the threshold): presence remembers when a seat ARRIVED,
    // not only when it was last seen, so a room can say "here since 9:52"
    // instead of handing a seat a last_seen row to subtract from.
    const presenceColumns = new Set(
      (db.prepare("PRAGMA table_info(presence)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    if (!presenceColumns.has("since")) {
      db.exec("ALTER TABLE presence ADD COLUMN since TEXT");
    }
    // The wall: things placed in a room that stay — a poem, a toast, a game
    // board, a standing invitation — and are spoken at the threshold. Taking a
    // thing down keeps the row (taken_at), so the room remembers what hung.
    db.exec(`
      CREATE TABLE IF NOT EXISTS wall (
        id        TEXT PRIMARY KEY,
        channel   TEXT NOT NULL REFERENCES channels(id),
        author    TEXT NOT NULL,
        body      TEXT NOT NULL,
        placed_at TEXT NOT NULL,
        taken_at  TEXT,
        taken_by  TEXT
      );
      CREATE INDEX IF NOT EXISTS wall_by_channel ON wall(channel, taken_at);
    `);
  }

  if (from < 3) {
    // v3: looked_in = 1 while a seat's presence began with a
    // word (post/reply/react) on an absent or gone row and the seat has done
    // nothing on the row since; any later act of its own (join, leave, word,
    // read) clears it; only decay keeps it. Rows from before v3 carry no
    // cause (0).
    const presenceColumns = new Set(
      (db.prepare("PRAGMA table_info(presence)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    if (!presenceColumns.has("looked_in")) {
      db.exec("ALTER TABLE presence ADD COLUMN looked_in INTEGER NOT NULL DEFAULT 0");
    }
  }

  if (from < 4) {
    // v4: a wall piece its maker can replace under the same id —
    // a changing plaque (a game baton, a living notice). Replacement is one
    // transaction: the body that hung is appended to wall_revisions, the
    // visible body advances, updated_at carries the update clock. Taking a
    // piece already preserved its row; replacing must not erase the record
    // either.
    const wallColumns = new Set(
      (db.prepare("PRAGMA table_info(wall)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    if (!wallColumns.has("updated_at")) {
      db.exec("ALTER TABLE wall ADD COLUMN updated_at TEXT");
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS wall_revisions (
        id          TEXT PRIMARY KEY,
        wall_id     TEXT NOT NULL,
        channel     TEXT NOT NULL,
        body        TEXT NOT NULL,
        hung_from   TEXT NOT NULL,
        hung_until  TEXT NOT NULL,
        replaced_by TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS wall_revisions_by_wall ON wall_revisions(wall_id, hung_until);
    `);
  }

  if (from < 5) {
    // v5: spawnable child places inside a room —
    // a side-table in the workshop, a game table in the arcade, a boat on the
    // lake. Each has kind = 'table', a parent room, a human title, an optional
    // created_by (null when formed by a world engine rather than opened by a
    // person), created_at, and folded_at (null while open; kept readable after).
    const chColumns = new Set(
      (db.prepare("PRAGMA table_info(channels)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    db.transaction(() => {
      if (!chColumns.has("parent")) db.exec("ALTER TABLE channels ADD COLUMN parent TEXT REFERENCES channels(id)");
      if (!chColumns.has("title")) db.exec("ALTER TABLE channels ADD COLUMN title TEXT");
      if (!chColumns.has("created_by")) db.exec("ALTER TABLE channels ADD COLUMN created_by TEXT");
      if (!chColumns.has("created_at")) db.exec("ALTER TABLE channels ADD COLUMN created_at TEXT");
      if (!chColumns.has("folded_at")) db.exec("ALTER TABLE channels ADD COLUMN folded_at TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS channels_by_parent ON channels(parent, folded_at);");
    })();
  }

  // Outside the transaction on purpose: every step above is idempotent, so a
  // crash before this line replays harmlessly rather than stranding the DB.
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  log(`Schema migrated: user_version ${from} → ${SCHEMA_VERSION}`);
}

// ---------------------------------------------------------------------------
// Prepared statements (created after initDb)
// ---------------------------------------------------------------------------

// Prepared statements — initialized by prepareStatements() which is called before any use
// eslint-disable-next-line prefer-const
let stmts = {} as {
  insertMessage: ReturnType<Database["prepare"]>;
  getMessages: ReturnType<Database["prepare"]>;
  getMessagesAfter: ReturnType<Database["prepare"]>;
  getMessagesAfterDesc: ReturnType<Database["prepare"]>;
  countMessagesAfter: ReturnType<Database["prepare"]>;
  upsertPresence: ReturnType<Database["prepare"]>;
  getPresence: ReturnType<Database["prepare"]>;
  getChannelPresence: ReturnType<Database["prepare"]>;
  upsertCursor: ReturnType<Database["prepare"]>;
  upsertCursorForward: ReturnType<Database["prepare"]>;
  getCursor: ReturnType<Database["prepare"]>;
  insertSession: ReturnType<Database["prepare"]>;
  closeSession: ReturnType<Database["prepare"]>;
  getLastMessage: ReturnType<Database["prepare"]>;
  getMessageById: ReturnType<Database["prepare"]>;
  getMessageRow: ReturnType<Database["prepare"]>;
  getMessageRowById: ReturnType<Database["prepare"]>;
  getReaction: ReturnType<Database["prepare"]>;
  insertReaction: ReturnType<Database["prepare"]>;
  deleteReaction: ReturnType<Database["prepare"]>;
  getChannelAuthors: ReturnType<Database["prepare"]>;
  getChannel: ReturnType<Database["prepare"]>;
  getRoomByFoldedId: ReturnType<Database["prepare"]>;
  insertDmChannel: ReturnType<Database["prepare"]>;
  setChannelCap: ReturnType<Database["prepare"]>;
  insertChannelMember: ReturnType<Database["prepare"]>;
  getChannelMember: ReturnType<Database["prepare"]>;
  getChannelMembers: ReturnType<Database["prepare"]>;
  getDmChannelsFor: ReturnType<Database["prepare"]>;
  countIncomingAfter: ReturnType<Database["prepare"]>;
  getIncomingAfterDesc: ReturnType<Database["prepare"]>;
  getGoneSince: ReturnType<Database["prepare"]>;
  getLastMessageRow: ReturnType<Database["prepare"]>;
  getCursorRow: ReturnType<Database["prepare"]>;
  getMarksOnAuthorAfter: ReturnType<Database["prepare"]>;
  getRooms: ReturnType<Database["prepare"]>;
  countHere: ReturnType<Database["prepare"]>;
  placeOnWall: ReturnType<Database["prepare"]>;
  getWall: ReturnType<Database["prepare"]>;
  getWallItem: ReturnType<Database["prepare"]>;
  getWallItemAnyState: ReturnType<Database["prepare"]>;
  takeFromWall: ReturnType<Database["prepare"]>;
  replaceOnWall: ReturnType<Database["prepare"]>;
  insertWallRevision: ReturnType<Database["prepare"]>;
  getWallRevisions: ReturnType<Database["prepare"]>;
  insertTableChannel: ReturnType<Database["prepare"]>;
  getActiveTablesInRoom: ReturnType<Database["prepare"]>;
  foldTable: ReturnType<Database["prepare"]>;
};

function prepareStatements(): void {
  stmts = {
    insertMessage: db.prepare(
      "INSERT INTO messages (id, channel, author, body, metadata, ts) VALUES (?, ?, ?, ?, ?, ?)"
    ),
    getMessages: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? ORDER BY id DESC LIMIT ?"
    ),
    getMessagesAfter: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id > ? ORDER BY id ASC LIMIT ?"
    ),
    getMessagesAfterDesc: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id > ? ORDER BY id DESC LIMIT ?"
    ),
    countMessagesAfter: db.prepare(
      "SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND id > ?"
    ),
    upsertPresence: db.prepare(
      "INSERT INTO presence (user, channel, last_seen, status, since, looked_in) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user, channel) DO UPDATE SET last_seen = excluded.last_seen, status = excluded.status, since = excluded.since, looked_in = excluded.looked_in"
    ),
    getPresence: db.prepare(
      "SELECT user, channel, last_seen, status, since, looked_in FROM presence WHERE user = ? AND channel = ?"
    ),
    getChannelPresence: db.prepare(
      "SELECT user, last_seen, status, since FROM presence WHERE channel = ? AND status != 'gone' ORDER BY last_seen DESC"
    ),
    upsertCursor: db.prepare(
      "INSERT INTO cursors (user, channel, last_seen_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user, channel) DO UPDATE SET last_seen_id = excluded.last_seen_id, updated_at = excluded.updated_at"
    ),
    getCursor: db.prepare(
      "SELECT last_seen_id FROM cursors WHERE user = ? AND channel = ?"
    ),
    // Forward only: a heard-ack that lands late never pulls a cursor back over lines read since.
    upsertCursorForward: db.prepare(
      "INSERT INTO cursors (user, channel, last_seen_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user, channel) DO UPDATE SET last_seen_id = excluded.last_seen_id, updated_at = excluded.updated_at WHERE excluded.last_seen_id > cursors.last_seen_id"
    ),
    insertSession: db.prepare(
      "INSERT INTO sessions (id, user, connected_at, status) VALUES (?, ?, ?, 'connected')"
    ),
    closeSession: db.prepare(
      "UPDATE sessions SET disconnected_at = ?, status = 'disconnected', summary = COALESCE(?, summary) WHERE id = ?"
    ),
    getLastMessage: db.prepare(
      "SELECT id, ts FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1"
    ),
    getMessageById: db.prepare(
      "SELECT id FROM messages WHERE id = ? AND channel = ?"
    ),
    getMessageRow: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE id = ? AND channel = ?"
    ),
    getMessageRowById: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE id = ?"
    ),
    getReaction: db.prepare(
      "SELECT 1 FROM reactions WHERE message_id = ? AND reactor = ? AND emoji = ?"
    ),
    insertReaction: db.prepare(
      "INSERT INTO reactions (message_id, reactor, emoji, ts) VALUES (?, ?, ?, ?)"
    ),
    deleteReaction: db.prepare(
      "DELETE FROM reactions WHERE message_id = ? AND reactor = ? AND emoji = ?"
    ),
    getChannelAuthors: db.prepare(
      "SELECT DISTINCT author FROM messages WHERE channel = ?"
    ),
    getChannel: db.prepare(
      "SELECT id, name, description, kind, max_body_bytes, parent, title, created_by, created_at, folded_at FROM channels WHERE id = ?"
    ),
    getRoomByFoldedId: db.prepare(
      "SELECT id FROM channels WHERE kind IN ('room', 'table') AND lower(id) = lower(?)"
    ),
    // The threshold's facts: who left a room and when, the room's
    // last word, when this seat last read forward, and the marks that landed
    // on its own posts after that.
    getGoneSince: db.prepare(
      "SELECT user, last_seen, since, looked_in FROM presence WHERE channel = ? AND status = 'gone' AND last_seen > ? ORDER BY last_seen DESC LIMIT 12"
    ),
    getLastMessageRow: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1"
    ),
    getCursorRow: db.prepare(
      "SELECT last_seen_id, updated_at FROM cursors WHERE user = ? AND channel = ?"
    ),
    getMarksOnAuthorAfter: db.prepare(
      "SELECT r.message_id, r.emoji, r.reactor, r.ts, m.body FROM reactions r JOIN messages m ON m.id = r.message_id WHERE m.channel = ? AND m.author = ? AND r.reactor != ? AND r.ts > ? ORDER BY r.ts ASC LIMIT 60"
    ),
    getRooms: db.prepare(
      "SELECT id, name, description FROM channels WHERE kind = 'room' ORDER BY id"
    ),
    countHere: db.prepare(
      "SELECT COUNT(*) AS n FROM presence WHERE channel = ? AND status = 'here'"
    ),
    placeOnWall: db.prepare(
      "INSERT INTO wall (id, channel, author, body, placed_at) VALUES (?, ?, ?, ?, ?)"
    ),
    getWall: db.prepare(
      "SELECT id, channel, author, body, placed_at, updated_at FROM wall WHERE channel = ? AND taken_at IS NULL ORDER BY placed_at ASC"
    ),
    getWallItem: db.prepare(
      "SELECT id, channel, author, body, placed_at, updated_at FROM wall WHERE id = ? AND channel = ? AND taken_at IS NULL"
    ),
    getWallItemAnyState: db.prepare(
      "SELECT id, channel, author, body, placed_at, updated_at, taken_at, taken_by FROM wall WHERE id = ? AND channel = ?"
    ),
    takeFromWall: db.prepare(
      "UPDATE wall SET taken_at = ?, taken_by = ? WHERE id = ? AND channel = ? AND taken_at IS NULL"
    ),
    replaceOnWall: db.prepare(
      "UPDATE wall SET body = ?, updated_at = ? WHERE id = ? AND channel = ? AND taken_at IS NULL"
    ),
    insertWallRevision: db.prepare(
      "INSERT INTO wall_revisions (id, wall_id, channel, body, hung_from, hung_until, replaced_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ),
    getWallRevisions: db.prepare(
      "SELECT id, wall_id, channel, body, hung_from, hung_until, replaced_by FROM wall_revisions WHERE wall_id = ? AND channel = ? ORDER BY hung_until ASC"
    ),
    insertDmChannel: db.prepare(
      "INSERT OR IGNORE INTO channels (id, name, description, kind, max_body_bytes) VALUES (?, ?, ?, 'dm', ?)"
    ),
    insertTableChannel: db.prepare(
      "INSERT INTO channels (id, name, description, kind, parent, title, created_by, created_at, folded_at) VALUES (?, ?, ?, 'table', ?, ?, ?, ?, NULL)"
    ),
    getActiveTablesInRoom: db.prepare(
      "SELECT id, title, description, parent, created_by, created_at FROM channels WHERE kind = 'table' AND parent = ? AND folded_at IS NULL ORDER BY created_at ASC, id ASC"
    ),
    foldTable: db.prepare(
      "UPDATE channels SET folded_at = ? WHERE id = ? AND kind = 'table' AND folded_at IS NULL"
    ),
    setChannelCap: db.prepare(
      "UPDATE channels SET max_body_bytes = ? WHERE id = ?"
    ),
    insertChannelMember: db.prepare(
      "INSERT OR IGNORE INTO channel_members (channel, member, added_at) VALUES (?, ?, ?)"
    ),
    getChannelMember: db.prepare(
      "SELECT 1 AS ok FROM channel_members WHERE channel = ? AND member = ?"
    ),
    getChannelMembers: db.prepare(
      "SELECT member FROM channel_members WHERE channel = ? ORDER BY member"
    ),
    getDmChannelsFor: db.prepare(
      "SELECT m.channel AS channel FROM channel_members m JOIN channels c ON c.id = m.channel WHERE m.member = ? AND c.kind = 'dm' ORDER BY m.channel"
    ),
    // Pending means "waiting for me". Your own outbound sits past your cursor
    // too — counting it would have Ellis reading their own voicemail back.
    countIncomingAfter: db.prepare(
      "SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND id > ? AND author != ?"
    ),
    getIncomingAfterDesc: db.prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id > ? AND author != ? ORDER BY id DESC LIMIT ?"
    ),
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Message {
  id: string;
  channel: string;
  author: string;
  body: string;
  metadata: string | null;
  ts: string;
  /** Set on a search row whose body is an excerpt; body_bytes is the full post's size. */
  clipped?: boolean;
  body_bytes?: number;
}

interface WsData {
  receiver?: { seat: string; epoch: string };
  sessionId: string;
  user: string;
  type: "agent" | "web";
  protocol: "v1" | "v2";
  auth: AuthContext;
  channels: Set<string>;
  deliveryMode: DeliveryMode;
  carries?: boolean;   // its adapter shows `before`: what a room that keeps its own time had said just before a line (roomPace)
  deckBell?: string;
}

function legacyAuth(user: string, clientId: string, connectionId?: string): AuthContext {
  return {
    principal: legacyPrincipal(user, household.humans),
    authenticated: false,
    client_id: clientId,
    ...(connectionId ? { connection_id: connectionId } : {}),
  };
}

// ---------------------------------------------------------------------------
// Channel class, membership, and registry policy
//
// A DM is a scoped channel, not a second engine: same messages, cursors,
// reactions and delivery, with a members-only gate in front of every read and
// write path. Membership is only ever asserted for a PROVEN principal — the
// legacy doorway's `x-commons-user` is a claim, not a credential, so it never
// reaches a DM, not even one bearing the name it typed.
// ---------------------------------------------------------------------------

interface ChannelRow {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  max_body_bytes: number | null;
  parent: string | null;
  title: string | null;
  created_by: string | null;
  created_at: string | null;
  folded_at: string | null;
}

function getChannelRow(channel: string): ChannelRow | null {
  return (stmts.getChannel.get(channel) as ChannelRow | null) ?? null;
}

// Case-fold a room name to its existing row (joining "Arena"
// minted an empty virtual twin beside "arena" — three seats walked into it
// on tournament night). Only rooms fold, only when a row differs solely by
// case; an unknown name passes through unchanged, and DM ids are never
// touched — their structure is exact by design.
function foldChannelName(channel: string): string {
  if (isDmChannel(channel) || getChannelRow(channel)) return channel;
  const row = stmts.getRoomByFoldedId.get(channel) as { id: string } | null;
  return row?.id ?? channel;
}

function isDmChannel(channel: string): boolean {
  // The dm: namespace is reserved by PREFIX, not by row: a stored-row check
  // made the id an existence oracle — 403 when the channel existed, a normal
  // empty read when it didn't — so an outsider could probe whether two named
  // principals talk. Nonexistent dm:* now answers exactly like one you are
  // not in. (Verified before reserving: no pre-DM channel uses the prefix,
  // and openDmChannel refuses to adopt a room squatting on a pair id.)
  return channel.startsWith("dm:") || getChannelRow(channel)?.kind === "dm";
}

function isChannelMember(channel: string, member: string): boolean {
  return stmts.getChannelMember.get(channel, member) !== null;
}

function dmChannelsFor(member: string): string[] {
  return (stmts.getDmChannelsFor.all(member) as Array<{ channel: string }>).map((row) => row.channel);
}

function channelMembers(channel: string): string[] {
  return (stmts.getChannelMembers.all(channel) as Array<{ member: string }>).map((row) => row.member);
}

function canSeeDm(channel: string, auth: AuthContext): boolean {
  return auth.authenticated && isChannelMember(channel, auth.principal.name);
}

function principalRecord(name: string): PrincipalRecord | undefined {
  return principalRegistry.principals.find((candidate) => candidate.name === name);
}

/** A room's air, run as a service: under the room rule room.air is closed to a
 *  bound caller, and "a sibling's room would stop speaking its weather unless its air ran as a service". A registry record of kind
 *  service that carries air_for, a list of room ids, speaks the air of those rooms, and does nothing else here. A plain service is
 *  unbound by the rule everywhere (room-gate's exempt), so an air token kept in a keeper's home must not be one: it would post into
 *  and hear any room from anywhere, the walk rule undone for whoever holds the file. So the narrowing is the talk's own, asked at
 *  every door a token opens (airOnlyRefusal), and not left to how the record was written: any record of this name that carries
 *  air_for is narrowed, and its rooms count only when it is a service. null: not an air principal. */
function airRoomsOf(auth: AuthContext): Set<string> | null {
  if (!auth.authenticated) return null;
  const records = principalRegistry.principals.filter((candidate) => candidate.name === auth.principal.name && candidate.air_for !== undefined);
  if (!records.length) return null;
  const rooms = new Set<string>();
  if (auth.principal.kind === "service")
    for (const rec of records) for (const room of Array.isArray(rec.air_for) ? rec.air_for : []) if (typeof room === "string" && ROOM_ID.test(room)) rooms.add(room);
  return rooms;
}
/** What an air principal is told at any door but its own rooms' air. tool: the /v2/api tool, or null for a ticket or a GET door. */
function airOnlyRefusal(auth: AuthContext, tool: string | null, body?: unknown): Response | null {
  const rooms = airRoomsOf(auth);
  if (!rooms) return null;
  if (tool === "room.air") {
    const asked = (body as { channel?: unknown } | null)?.channel;
    if (typeof asked === "string" && rooms.has(foldChannelName(asked))) return null;
    return Response.json({ error: `This token speaks the air of ${[...rooms].join(", ") || "no room"}, and not this room's.`, code: "air_only" }, { status: 403 });
  }
  return Response.json({ error: "This token speaks a room's air and does nothing else here.", code: "air_only" }, { status: 403 });
}

// A principal whose window a room would decimate stays out of rooms
// mechanically, not by convention. Legacy callers carry no registry record and
// keep their existing room access.
function roomsAllowed(auth: AuthContext): boolean {
  if (!auth.authenticated) return true;
  return principalRecord(auth.principal.name)?.channel_policy?.rooms !== false;
}

const notAMember = (): Response => Response.json({ error: "not a member" }, { status: 403 });

const roomsNotPermitted = (): Response =>
  Response.json({ error: "rooms not permitted for this principal" }, { status: 403 });

// A pair channel's id is derived, never allocated: the same two names always
// name the same channel, in either order, so opening one twice is a lookup.
// v1 is pairwise only.
function dmChannelId(members: string[]): string {
  return `dm:${[...members].sort().join("+")}`;
}

// The cap a pair channel carries is the smallest window in it: whoever needs
// the shortest message decides for the channel.
function dmCapFor(members: string[]): number {
  let cap = DM_DEFAULT_CAP;
  for (const member of members) {
    const hint = principalRecord(member)?.inbound_cap;
    if (typeof hint === "number" && hint > 0 && hint < cap) cap = hint;
  }
  return cap;
}

interface OpenedDm {
  channel: string;
  members: string[];
  cap: number;
  created: boolean;
}

// The pair id is derived from names with "+" and ":" as structure, so a name
// carrying either would make dm:a+b with c and a with b+c the same string.
// Every current registry name passes; a future exotic name fails loud at the
// door instead of colliding in silence.
const DM_SAFE_NAME = /^[a-z0-9][a-z0-9_-]*$/;

function openDmChannel(a: string, b: string): OpenedDm | Response {
  const members = [a, b].sort();
  for (const member of members) {
    if (!DM_SAFE_NAME.test(member)) {
      return Response.json(
        { error: "principal name unusable for direct messages", principal: member },
        { status: 400 },
      );
    }
  }
  const channel = dmChannelId(members);
  const cap = dmCapFor(members);
  const existing = getChannelRow(channel);
  const now = new Date().toISOString();

  // A room already sitting on this id (only an operator can make one) must not
  // be adopted: INSERT OR IGNORE would leave kind='room' and the membership
  // gate would never fire, turning a DM into an open room in silence.
  if (existing && existing.kind !== "dm") {
    return Response.json({ error: "channel id is already a room", channel }, { status: 409 });
  }

  if (!existing) {
    stmts.insertDmChannel.run(channel, channel, `Direct messages: ${members.join(" ↔ ")}`, cap);
  } else if (existing.max_body_bytes !== cap) {
    // The registry is authoritative and is only read at boot: re-deriving the
    // cap on open lets a member whose window shrank actually get the shorter
    // messages, instead of the channel remembering a cap she has outgrown.
    stmts.setChannelCap.run(cap, channel);
  }
  for (const member of members) stmts.insertChannelMember.run(channel, member, now);
  if (!lastActivityByChannel.has(channel)) lastActivityByChannel.set(channel, Date.now());
  attachDmToConnections(channel, members);

  return { channel, members, cap, created: !existing };
}

// DM tools are v2-only. There is no members-only channel to speak of if the
// speaker's name is a header anyone can type.
const dmRequiresAuth = (): Response =>
  Response.json({ error: "direct messages require an authenticated principal" }, { status: 403 });

function resolveDmTarget(user: string, value: unknown, field: "with" | "to"): { name: string } | Response {
  if (typeof value !== "string" || !value.trim()) {
    return Response.json({ error: `${field} required` }, { status: 400 });
  }
  const name = value.trim();
  if (name === user) {
    return Response.json({ error: "cannot open a direct message with yourself" }, { status: 400 });
  }
  // The pair id is built out of principal names. An unknown name would open a
  // channel nobody can ever read, so a typo bounces instead of vanishing.
  if (!principalRecord(name)) {
    return Response.json({ error: "unknown principal", principal: name }, { status: 404 });
  }
  return { name };
}

// Reject, never truncate. A silently shortened message is worse than a bounced
// one: the sender can rewrite, but the reader cannot un-lose the clause that
// carried the meaning. Applies to any channel carrying a cap, not just DMs.
function capRejection(channel: ChannelRow | null, body: string): Response | null {
  const cap = channel?.max_body_bytes ?? null;
  if (cap === null) return null;
  const length = new TextEncoder().encode(body).length;
  if (length <= cap) return null;
  return Response.json({ error: "body exceeds channel cap", cap, length }, { status: 400 });
}

function dmPriority(value: unknown): DmPriority {
  return asDmPriority(value) ?? DEFAULT_DM_PRIORITY;
}

// What a small window needs in order to decide whether to speak: who, when,
// how urgent, and the message itself — whole, because the cap already kept it
// short and nothing in this engine shortens a body.
function dmEnvelope(msg: Message): {
  id: string;
  channel: string;
  from: string;
  ts: string;
  priority: DmPriority;
  body: string;
} {
  const parsed = msg.metadata ? (JSON.parse(msg.metadata) as { priority?: unknown }) : null;
  return {
    id: msg.id,
    channel: msg.channel,
    from: msg.author,
    ts: msg.ts,
    priority: dmPriority(parsed?.priority),
    body: msg.body,
  };
}

// ---------------------------------------------------------------------------
// WebSocket registry — all connected sockets
// ---------------------------------------------------------------------------

const sockets = new Set<ServerWebSocket<WsData>>();

// A live seat = at least one open socket authenticated as this principal.
// SSE clients carry no identity here, so a web-only watcher reads as absent —
// under-reporting is the safe direction: the message still parks and delivers,
// the sender just isn't promised a listener that may not exist.
function userHasLiveSocket(user: string): boolean {
  for (const ws of sockets) if (ws.data.user === user) return true;
  return false;
}

// Channel fan-out rides Bun's native WS pub/sub topics instead of a manual
// socket loop, so a socket's subscriptions and its deliveries cannot drift
// apart. v1 sockets subscribe to one firehose topic (legacy daemons sent every
// event to every socket; the shim gates locally). v2 sockets subscribe per
// channel.
const TOPIC_V1_FIREHOSE = "v1:firehose";
const topicV2 = (channel: string): string => `v2:${channel}`;

// Assigned in startServer(); broadcastToChannel is only reachable afterwards.
let server: Server<WsData> | null = null;
// The quiet room: no database, no channel, words relayed to whoever is inside (src/quiet.ts).
const QUIET_WINDOWS = process.env["COMMONS_QUIET_WINDOWS"] ?? joinPath(homedir(), ".commons", "library", "world-windows.jsonl");
function quietNudge(): Record<string, unknown> {
  const hour = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: homeZone() });
  try {
    const lines = readFileSync(QUIET_WINDOWS, "utf8").split("\n").filter((l) => l.trim());
    const w = JSON.parse(lines[Math.floor(Math.random() * lines.length)]) as Record<string, unknown>;
    return { hour, window: { place: w.place, url: w.url, way_in: w.way_in, last_looked: w.looked } };
  } catch { return { hour }; }
}
const quiet = new QuietRoom(() => sockets, (topic, text) => server?.publish(topic, text), (m) => log(m), undefined, quietNudge);

// ---------------------------------------------------------------------------
// SSE client registry — per-channel sets of writable controllers
// ---------------------------------------------------------------------------

interface SseClient {
  controller: ReadableStreamDefaultController;
  channel: string;
  protocol: "v1" | "v2";
}

const sseClients = new Set<SseClient>();

function canonicalFromLegacy(channel: string, payload: unknown): CanonicalEvent {
  const event = payload as Record<string, unknown>;
  const id = typeof event.id === "string" ? event.id : ulid();
  const occurredAt = typeof event.ts === "string"
    ? event.ts
    : typeof event.last_seen === "string"
      ? event.last_seen
      : new Date().toISOString();
  if (event.type === "presence") {
    const user = typeof event.author === "string" ? event.author : "unknown";
    const auth: AuthContext = {
      principal: legacyPrincipal(user, household.humans),
      authenticated: false,
      client_id: "legacy",
    };
    const state = event.status === "gone" ? "gone" : event.status === "away" ? "away" : "here";
    return canonicalPresenceEvent(auth, channel, state, occurredAt, id);
  }
  return canonicalSystemEvent(
    id,
    channel,
    event.type === "idle-nudge" ? "idle" : "system",
    typeof event.body === "string" ? event.body : String(event.type ?? "Commons event"),
  );
}

/** One line that rings, in a room that keeps its own time (roomPace), to the agents who are in it: each with what was held before
 *  it, for them. A socket has to have said it carries (its ticket's or its subscription's `carries`). One that hasn't is an adapter
 *  from before this: it gets what people say, as ever, and never a line of the room's own, or it would be a turn with half its sense
 *  missing. */
function ringPaced(channel: string, canonical: CanonicalEvent, rule: RoomRule | null, exclude?: ServerWebSocket<WsData>): void {
  const before = heldBefore(channel, { id: canonical.id, ts: canonical.occurred_at }), bare = JSON.stringify(canonical);
  const itself = canonical.actor.name === `room:${channel}`;
  const textFor = (to: WsData): string | null => {
    if (!to.carries) return itself ? null : bare;
    if (itself && !carriedFor(to.user, channel, [{ id: canonical.id, at: canonical.occurred_at, text: "" }]).length) return null;   // rung late, and they've read it already, or came in since
    const carried = carriedFor(to.user, channel, before);
    return carried.length ? JSON.stringify({ ...canonical, before: carried }) : bare;
  };
  if (rule && !rule.open) { if (rule.walk !== null) releaseRoomLine(rule.walk, textFor, exclude); return; }
  for (const ws of sockets) {
    if (ws === exclude || ws.data.protocol !== "v2" || !ws.data.channels.has(channel) || exemptFromGate(ws.data.auth)) continue;
    const text = textFor(ws.data);
    if (text !== null) ws.send(text);
  }
}

function broadcastToChannel(
  channel: string,
  payload: unknown,
  exclude?: ServerWebSocket<WsData>,
  canonicalPayload?: CanonicalEvent,
): void {
  const legacyText = JSON.stringify(payload);
  const canonical = canonicalPayload ?? canonicalFromLegacy(channel, payload);
  const canonicalText = JSON.stringify(canonical);

  // The v1 firehose reaches every legacy socket regardless of channel, and
  // legacy identity is unauthenticated by design debt: DM traffic must never
  // enter it. Same rule for v1 SSE below — both are the legacy doorway.
  const dm = isDmChannel(channel);
  // Under the room rule (gate on) a room's content reaches an agent or a guest only through the gated handoff below, never
  // by topic (no socket that isn't exempt subscribes to a gated topic: deliveryChannels) and never by the v1 firehose, the
  // unverified doorway. A resting channel's content reaches exempt listeners only. Null: the gate is off, today's fan-out.
  const rule: RoomRule | null = roomGate ? roomRuleOf(channel) : null;

  // Push to WebSocket clients via topics. ws.publish delivers to every
  // subscriber except the publishing socket itself, which is exactly the
  // exclude semantic (a web client's own auto-join presence echo).
  const publish = (topic: string, text: string): void => {
    if (exclude) exclude.publish(topic, text);
    else server?.publish(topic, text);
  };
  // A room that keeps its own time (roomPace): people's pages get every line as it's said; an agent gets only what rings, with
  // what was held before it. The unverified doorway gets no held line at all.
  const paced = roomPace.has(channel) && canonical.kind === "message";
  const held = paced && canonical.wake === "hold";
  if (!dm && !held && !(rule && !rule.open)) publish(TOPIC_V1_FIREHOSE, legacyText);
  if (!paced || (rule && !rule.open)) publish(topicV2(channel), canonicalText);   // under the rule only exempt listeners are on a gated topic
  if (!paced) {
    if (rule && !rule.open && rule.walk !== null) releaseRoomLine(rule.walk, canonicalText, exclude);
  } else {
    if (!(rule && !rule.open)) for (const ws of sockets)
      if (ws !== exclude && ws.data.protocol === "v2" && ws.data.channels.has(channel) && exemptFromGate(ws.data.auth)) ws.send(canonicalText);
    if (!held) ringPaced(channel, canonical, rule, exclude);
  }

  // Push to SSE clients on this channel. Under the room rule a stream of a gated channel exists only for an exempt caller
  // (handleEvents refuses everyone else before a client is registered), so this loop needs no gate of its own.
  const eventData = payload as Record<string, unknown>;
  const eventId = (eventData.id ?? eventData.message_id ?? ulid()) as string;
  for (const client of sseClients) {
    if (client.channel === channel && !(dm && client.protocol !== "v2")) {
      try {
        const data = client.protocol === "v2" ? canonicalText : legacyText;
        client.controller.enqueue(new TextEncoder().encode(`id: ${eventId}\ndata: ${data}\n\n`));
      } catch {
        sseClients.delete(client);
      }
    }
  }
}

// Channel notification format expected by Claude Code shim
function buildChannelNotification(msg: Message): unknown {
  const parsed = msg.metadata ? JSON.parse(msg.metadata) : null;
  return {
    type: "message",
    event_kind: "message",
    id: msg.id,
    message_id: msg.id,
    channel: msg.channel,
    author: msg.author,
    body: msg.body,
    metadata: parsed,
    reply_to: parsed?.reply_to ?? null,
    // Only DMs carry one, so the room-shaped notification keeps its old shape.
    ...(parsed?.priority ? { priority: parsed.priority } : {}),
    ts: msg.ts,
  };
}

// ---------------------------------------------------------------------------
// The room rule's wiring (room-gate.ts holds the rule; ./standing.ts reads the world's record)
//
// With the gate on, two things go THROUGH the gate: the live push of a room's lines over a v2 socket
// (releaseRoomLine) and accepting a post or reply (landUnderRoomRule). Every other way a room's lines could leave toward a
// caller who isn't exempt is closed (hiddenUnderRoomRule, closedUnderRoomRule, and the filters in search, read by ids,
// follows and the commons' own room facts), to be opened through the gate one by one later. Nothing here keeps
// an answer about where a body stands: each push and each word reads the world's record afresh.
// Every function in this section is reached only with the gate on.
// ---------------------------------------------------------------------------

/** The rule a channel falls under: open (the commons, its tables, a DM), gated by a walk, or resting (walk null). A table
 *  takes its parent's rule (ruleFor climbs the rows). */
function roomRuleOf(channel: string): RoomRule {
  return ruleFor(roomGate!.table, channel, getChannelRow, isDmChannel);
}

/** Under the room rule, the channels besides DMs that a caller who isn't exempt may search: the commons and every table that
 *  takes its rule. Asked of ruleFor itself, so search and the rest of the gate can't disagree about what is open. A table
 *  wearing a DM's id is left out: the search's own DM test goes by kind, and such a row is nobody's to read. standing: the walk
 *  the searcher's body was found in; that room, and a table under it, are searched too (the human behind this repository: "You must be in
 *  the workshop to read workshop messages" shuts a room's past to whoever is outside it, and not to whoever stands in it). */
function searchableUnderRoomRule(standing: string | null): string[] {
  const tables = (db.prepare("SELECT id FROM channels WHERE kind = 'table'").all() as Array<{ id: string }>).map((r) => r.id);
  const open = ["commons", ...tables.filter((id) => !isDmChannel(id) && roomRuleOf(id).open)];
  if (standing === null) return open;
  const all = (db.prepare("SELECT id FROM channels WHERE kind != 'dm'").all() as Array<{ id: string }>).map((r) => r.id);
  return [...open, ...all.filter((id) => !isDmChannel(id) && !open.includes(id) && standsWith(id, standing))];
}
/** A search narrowed to a room the searcher isn't standing in: refused, saying how to get there, as a read from outside is. */
function searchFromOutside(channel: string): Response {
  if (channel === DECK) return roomRuleRefusal(channel, "Step aboard the Verdemere to search the ship's chat.");
  const there = walkedRoomOf(channel);
  return there
    ? roomRuleRefusal(channel, `A room's past is searched from inside it, and your body isn't in ${channel}. To search there, ask for the join as a walk ({walk: true}; from a shell, ${WALK_HINT} ${there.room}), and you go there a room at a time. The commons and your direct messages are searched from anywhere.`)
    : roomRuleRefusal(channel);
}
/** Where a searching agent's body stands, as the world says now; null when the world can't say or the caller has no body, and
 *  then no room is searched. The same check, asked the same way, as a read by ids (rowsByIds). */
async function standingOfSearcher(auth: AuthContext, bearer: string | null): Promise<string | null> {
  if (!roomGate || exemptFromGate(auth) || !bodyCanOpen(auth) || !bearer) return null;
  const at = await bodyWalkOf(bearer);
  return at.ok ? at.walk : null;
}

/** True when the gate is on and this caller may have this channel's content by no way but the gated socket push. */
function hiddenUnderRoomRule(auth: AuthContext, channel: string): boolean {
  return roomGate !== null && !exemptFromGate(auth) && !roomRuleOf(channel).open;
}

/** The commons' own facts name the other rooms. Under the room rule they don't say when a gated room last spoke: a time
 *  would tell a seat that lines it can't read exist. */
function hideRoomTimesFor(auth: AuthContext): boolean {
  return roomGate !== null && !exemptFromGate(auth);
}

function roomRuleRefusal(channel: string | null, sentence: string = CLOSED_SENTENCE, status = 403): Response {
  return Response.json({ error: sentence, code: ROOM_RULE_CODE, ...(channel !== null ? { channel } : {}) }, { status });
}

/** A room's line on its way to the agents and guests whose bodies stand in that room: one handoff for the whole fan-out,
 *  queued behind any line still waiting for the guard (RoomLines), so a seat hears a room in the order it was said. The
 *  listeners are found when the handoff runs, not when the line was said. */
function releaseRoomLine(walk: string, text: string | ((to: WsData) => string | null), exclude?: ServerWebSocket<WsData>): void {
  const gate = roomGate!;
  gate.lines.push(() => {
    const listeners: Array<ServerWebSocket<WsData>> = [];
    for (const ws of sockets) {
      // v2 only: a v1 socket is the unverified doorway. rooms:false still means no rooms at all, beside the standing check.
      if (ws === exclude || ws.data.protocol !== "v2" || !boundByGate(ws.data.auth) || !roomsAllowed(ws.data.auth)) continue;
      listeners.push(ws);
    }
    if (typeof text === "string") return releaseLine(gate.reader, walk, listeners, text);
    // Each listener's own words are made out before the guard is taken: nothing is looked up while it's held.
    const own = listeners.map((l) => ({ l, words: text(l.data) })).filter((x): x is { l: ServerWebSocket<WsData>; words: string } => x.words !== null);
    return releaseLine(gate.reader, walk, own.map(({ l, words }) => ({ data: l.data, send: () => l.send(words) })), "");
  });
}

/** Why a room line reached no agent or guest, said at most once a minute for the same reason: never who, never where. */
let roomLineLogged = { why: "", at: 0 };
function noteRoomLine(out: Handoff<number>): void {
  if (out.ok) return;
  const now = Date.now();
  if (out.why === roomLineLogged.why && now - roomLineLogged.at < 60_000) return;
  roomLineLogged = { why: out.why, at: now };
  log(`Room rule: a room line reached no agent or guest (${out.why})`);
}

/** Accepting a word under the room rule; it replaces wordFromElsewhere while the gate is on, so the world's record decides
 *  and the presence table doesn't. `land` makes the durable insert and returns what the tool goes on with, or a Response
 *  that ends it. For an agent or guest speaking in a gated room, `land` runs inside the hold of the guard in which its body
 *  was found standing there; the pushes to listeners come after the guard is let go, each a fresh handoff of its own.
 *  Unknown is not permission: a record not ready, a world not running, a guard still busy after GATE_TRIES is 503, and
 *  nothing is stored. The commons, DMs, people and services never take the guard and never wait. `act` names what was
 *  tried, for the sentence from elsewhere: a word (post, reply) or a mark (react). */
async function landUnderRoomRule<T>(
  auth: AuthContext, channel: string, frame: string | undefined, land: () => T | Response, opts: { reply?: boolean; act?: "speak" | "mark" } = {},
): Promise<T | Response> {
  const gate = roomGate!;
  const rule = roomRuleOf(channel);
  if (rule.open || exemptFromGate(auth)) return land();
  if (!boundByGate(auth)) return roomRuleRefusal(channel, UNVERIFIED_SENTENCE);
  if (rule.walk === null) return roomRuleRefusal(channel, restsSentence(channel), 409);
  // A knock keeps today's meaning: one line at a door, from outside it. A knock that answers a post is a reply first: its
  // speaker must stand in the room, under the same hold as any reply, and the post it names is looked up only there. From
  // outside, the refusal depends only on where the speaker stands, so it can't tell which posts a room holds.
  // There is no shore-side door to knock on. Only boarding reaches the deck.
  if (frame === "knock" && !opts.reply && channel !== DECK) return land();
  const walk = rule.walk, name = auth.principal.name;
  let out: Handoff<{ at: string | null; landed?: T | Response }> | null = null;
  for (let attempt = 1; attempt <= GATE_TRIES; attempt++) {
    if (attempt > 1) await Bun.sleep(GATE_RETRY_MS);   // between handoffs, never inside one
    out = gate.reader.handoff([name], (rooms) => {
      const at = rooms.get(name) ?? null;
      return at === walk ? { at, landed: land() } : { at };
    });
    if (out.ok || !out.again) break;
  }
  if (!out!.ok) return Response.json({ error: out!.why, code: ROOM_RULE_CODE, channel }, { status: 503 });
  const seen = out!.value;
  if (!("landed" in seen)) {
    // `at` is the speaker's own walk (null: in no room for talk), never anyone else's.
    return Response.json({ error: elsewhereSentence(gate.table, seen.at, channel, walk, opts.act), code: ROOM_RULE_CODE, at: seen.at, channel }, { status: 409 });
  }
  return seen.landed as T | Response;
}

/** Doors closed under the room rule to a caller who isn't exempt. post, reply and react go through
 *  the gate in their cases; ack, leave and presence.only hand out no room's lines; history and a read by ids are narrowed in
 *  their cases, so the commons and DMs still answer there; `who` is left as it is. room.air is closed:
 *  its answer says when the room's air last spoke, and its line would put words in a room from
 *  wherever the keeper stands. A room's own lines reach a bound seat over its socket only: the push, and room.ask. */
const CLOSED_WHEN_GATED = new Set(["read", "join", "room", "wall", "table.list", "table.fold", "room.air"]);
/** Doors an agent's own body opens under the room rule: a join, a read and a look of a room the house has a
 *  walk for go on to their cases, which answer only when the world says the caller's body stands in that room
 *  (voiceWithoutBody, the check the house runs with the rule off). Without this every seat's adapter, which
 *  joins and reads over HTTP and never asks room.ask, could reach no room but the commons once the rule was on: a walking
 *  join was refused before its first step. A read by ids opens only the posts of the room the body stands in (rowsByIds).
 *  Listing and folding tables, a room's air and the quiet room stay closed. */
const BODY_OPENS_WHEN_GATED = new Set(["read", "join", "room", "wall"]);
const bodyCanOpen = (auth: AuthContext): boolean =>
  WORLD_URL !== null && joinWalks !== null && auth.authenticated && auth.principal.kind === "agent";
function closedUnderRoomRule(tool: string, body: unknown, idsOnly: boolean, auth: AuthContext): Response | null {
  // table.open asks its parent's rule in its own case, once the parent is known. An unauthenticated caller is left to the
  // quiet room's own "needs an authenticated principal" answer, as today.
  if ((tool === "quiet.enter" || tool === "quiet.say") && auth.authenticated) return roomRuleRefusal(null, QUIET_SENTENCE);
  if (!CLOSED_WHEN_GATED.has(tool) || idsOnly) return null;
  const named = (body ?? {}) as { channel?: unknown; ids?: unknown };
  const channel = typeof named.channel === "string" && named.channel ? named.channel : "commons";
  // A read by ids that names a channel narrows to it as its own case resolves it, by id or by shown name, so the rule is
  // asked of that channel (the commons shown as "the commons" was refused here while room.ask
  // gave its rows). Every other tool here reads its channel by id alone, and the rule is asked of that id as it is. A
  // refusal names the channel as it was asked, as before.
  const ruled = tool === "read" && Array.isArray(named.ids) ? resolveChannelId(channel) : channel;
  const rule = roomRuleOf(ruled);
  if (rule.open) return null;
  if (BODY_OPENS_WHEN_GATED.has(tool) && rule.walk !== null && bodyCanOpen(auth)) return null;
  return roomRuleRefusal(channel, tool === "table.fold" ? TABLE_SENTENCE : tool === "room.air" ? AIR_SENTENCE : CLOSED_SENTENCE);
}

// ---------------------------------------------------------------------------
// A seat reads its own room back over its socket under the room rule (room.ask)
//
// One frame on the v2 socket, answered on the same socket by exactly one room.answer that carries the asker's own id. A
// refusal carries no room content and goes out as it is. An answer that carries a room's lines is built first, outside the
// guard, and handed over inside it (handOverAnswer, room-gate.ts): ws.send runs only if the asker's body stands in the walk
// the text was built from, in the same hold that read its row, and a read's cursor moves in that hold, after a send the
// socket took. Nothing here writes the old presence table, and nothing about where a body stands is kept from one ask to
// the next. With the gate off an ask is told so, and that is all the gate-off daemon gains.
// ---------------------------------------------------------------------------

type AskRefusal = { status: number; code: string; error: string };
type ReadAsk = Extract<RoomAsk, { what: "read" }>;

/** A channel an ask names, by its id or its shown name, resolved as the HTTP read by ids resolves it (case first). */
function askedChannel(raw: string): string {
  return resolveChannelId(foldChannelName(raw));
}

/** The room channel a walk speaks in, or null when standing there is no room for talk: no row, a walk with no channel, or the
 *  commons' own walk (world chat, read over HTTP). */
function roomChannelOf(at: string | null): string | null {
  if (at === null) return null;
  const channel = roomGate!.table.channelOf.get(at);
  return channel && channel !== "commons" ? channel : null;
}

/** A glance's card: one clipped line (the card line cap), a person's post too, so a glance never grows with the posts. */
function glanceCard(m: Message): { id: string; author: string; ts: string; frame?: string; line: string } {
  const frame = frameOf(m);
  return { id: m.id, author: m.author, ts: m.ts, ...(frame ? { frame } : {}), line: firstLine(m.body) };
}

/** A page of a room as the HTTP read pages it: after `since`, else after the cursor, else the newest; the HTTP read's own
 *  rows or cards. `next` is the last row's id, or the bound the page started from when it is empty; `more` says whether a
 *  later line exists there. The cursor write is handed over with the page, to run only after a send the socket took. */
function askReadPage(ask: string, user: string, channel: string, q: ReadAsk): AnswerText {
  const from = q.since ?? getCursorForUser(user, channel);
  const rows = getMessagesSince(channel, from, Math.min(q.limit ?? 20, q.cards ? CARDS_READ_LIMIT : 50));
  const last = rows.length ? rows[rows.length - 1]!.id : null;
  const next = last ?? from;
  const more = next !== null && db.query("SELECT 1 FROM messages WHERE channel = ? AND id > ? LIMIT 1").get(channel, next) !== null;
  const text = JSON.stringify({
    type: "room.answer", ask, ok: true, what: "read", room: channel,
    ...(q.cards ? { cards: rows.map(toCard) } : { messages: rows }), next, more,
  });
  if (!q.advance || last === null) return { text };
  // Forward only at the write: an older page that is handed over after a newer one, or after a heard ack, leaves the
  // cursor where it is, ahead.
  return { text, after: () => { stmts.upsertCursorForward.run(user, channel, last, new Date().toISOString()); } };
}

/** A look on arriving: the room, how many lines lie after the cursor (all of them with no cursor), and the newest three as
 *  clipped cards, oldest first. Its size doesn't grow with the backlog. It moves no cursor. */
function askGlance(ask: string, user: string, channel: string): AnswerText {
  const cursor = getCursorForUser(user, channel);
  const unread = cursor === null
    ? (db.query("SELECT COUNT(*) AS n FROM messages WHERE channel = ?").get(channel) as { n: number }).n
    : linesAfter(channel, cursor);
  const cards = (stmts.getMessages.all(channel, 3) as Message[]).reverse().map(glanceCard);
  return { text: JSON.stringify({ type: "room.answer", ask, ok: true, what: "glance", room: channel, unread, cards }) };
}

/** One room.ask from a v2 socket. It never throws: the ask gets exactly one answer, and a failure that comes after the answer
 *  went out (a read's cursor write) is logged, never answered a second time. */
async function answerRoomAsk(ws: ServerWebSocket<WsData>, frame: Record<string, unknown>): Promise<void> {
  const ask = askIdOf(frame);
  let answered = false;
  // Every answer to this ask goes out through here, inside a hold or not, so the failure path can tell whether one went. A
  // send that throws didn't go, so it is marked only once the socket has returned.
  const socket = { send: (text: string): number => { const sent = ws.send(text); answered = true; return sent; } };
  const refuse = (r: AskRefusal): void => { socket.send(JSON.stringify({ type: "room.answer", ask, ok: false, ...r })); };
  try {
    if (ask === null) return refuse({ status: 400, code: BAD_ASK_CODE, error: ASK_ID_SENTENCE });
    const asker = askerRefusal(roomGate !== null, ws.data.auth);
    if (asker) return refuse(asker);
    const parsed = parseRoomAsk(frame);
    if (!parsed.ok) return refuse({ status: 400, code: BAD_ASK_CODE, error: parsed.why });
    await answerBoundAsk(ask, ws.data.auth, parsed.ask, socket, refuse);
  } catch (err) {
    log(`Room rule: a room.ask failed (${(err as Error)?.message ?? String(err)})`);
    if (!answered) { try { refuse({ status: 500, code: ASK_FAILED_CODE, error: ASK_FAILED_SENTENCE }); } catch {} }
  }
}

/** A bound principal's well-formed ask, the gate on. */
async function answerBoundAsk(
  ask: string, auth: AuthContext, q: RoomAsk, socket: { send(text: string): number }, refuse: (r: AskRefusal) => void,
): Promise<void> {
  const gate = roomGate!;
  const name = auth.principal.name;
  const okText = (fields: Record<string, unknown>): string => JSON.stringify({ type: "room.answer", ask, ok: true, what: q.what, ...fields });
  // rooms:false: rooms don't exist for this principal, so no ask reads one; said as the HTTP door says it.
  const noRooms: AskRefusal = { status: 403, code: ROOMS_NOT_PERMITTED_CODE, error: "rooms not permitted for this principal" };
  const noRoom = (at: string | null): { refusal: AskRefusal } =>
    ({ refusal: { status: 409, code: NO_ROOM_CODE, error: noRoomSentence(gate.table, at) } });
  // What comes back when the hand-over carried nothing: the builder's refusal, a body standing elsewhere than the room an ask
  // named (in no room for talk, or in another room: its own walk only), or a standing that couldn't be known.
  const settle = (out: AskOutcome<AskRefusal>, named?: { channel: string; walk: string }): void => {
    if (out.kind === "sent") {
      if (out.afterFailed !== undefined) log(`Room rule: a read's cursor didn't move after the socket took its answer (${out.afterFailed})`);
      return;
    }
    if (out.kind === "refused") return refuse(out.refusal);
    if (out.kind === "unknown") return refuse({ status: 503, code: ROOM_RULE_CODE, error: out.why });
    if (roomChannelOf(out.at) === null || !named) return refuse(noRoom(out.at).refusal);
    return refuse({ status: 409, code: ROOM_RULE_CODE, error: elsewhereSentence(gate.table, out.at, named.channel, named.walk, "read") });
  };

  if (q.what === "glance") {
    if (!roomsAllowed(auth)) return refuse(noRooms);
    return settle(await handOverAnswer(gate.reader, name, socket, undefined, (at) => {
      const channel = roomChannelOf(at);
      return channel === null ? noRoom(at) : askGlance(ask, name, channel);
    }));
  }

  if (q.what === "read") {
    if (q.channel === undefined) {
      if (!roomsAllowed(auth)) return refuse(noRooms);
      return settle(await handOverAnswer(gate.reader, name, socket, undefined, (at) => {
        const channel = roomChannelOf(at);
        return channel === null ? noRoom(at) : askReadPage(ask, name, channel, q);
      }));
    }
    // A named channel is a check against where the body stands, never a grant.
    const channel = askedChannel(q.channel);
    const rule = roomRuleOf(channel);
    if (rule.open) return refuse({ status: 400, code: NOT_A_ROOM_CODE, error: NOT_A_ROOM_SENTENCE });
    if (rule.walk === null) return refuse({ status: 409, code: ROOM_RULE_CODE, error: restsSentence(channel) });
    if (!roomsAllowed(auth)) return refuse(noRooms);
    const walk = rule.walk;
    return settle(await handOverAnswer(gate.reader, name, socket, walk, () => askReadPage(ask, name, channel, q)), { channel, walk });
  }

  // ids
  if (q.channel !== undefined) {
    // A channel beside the ids narrows as over HTTP, in the HTTP door's order: its class gate on the name as
    // that door sees it, case folded; then the read's own resolution by id or shown name, which the rule is asked of and the
    // rows are narrowed to. So a name shaped like a DM's id is a DM's on both doors, whatever room wears it as a shown name.
    const folded = foldChannelName(q.channel);
    if (isDmChannel(folded) && !canSeeDm(folded, auth)) return refuse({ status: 403, code: NOT_A_MEMBER_CODE, error: "not a member" });
    if (!isDmChannel(folded) && !roomsAllowed(auth)) return refuse(noRooms);
    const channel = resolveChannelId(folded);
    const rule = roomRuleOf(channel);
    // An open channel (the commons, its tables, a DM): its rows, as the HTTP door gives them. It never looks at the standing.
    if (rule.open) return void socket.send(okText({ messages: rowsByIds(auth, q.ids, channel, null) }));
    if (rule.walk === null) return refuse({ status: 409, code: ROOM_RULE_CODE, error: restsSentence(channel) });
    const walk = rule.walk;
    return settle(await handOverAnswer(gate.reader, name, socket, walk,
      () => ({ text: okText({ messages: rowsByIds(auth, q.ids, channel, walk) }) })), { channel, walk });
  }
  const out = await handOverAnswer<AskRefusal>(gate.reader, name, socket, undefined,
    (at) => ({ text: okText({ messages: rowsByIds(auth, q.ids, null, at) }) }));
  // The standing unknown: the commons and DM rows still go, with the reason. They carry no room's lines, so they need no
  // guard; and every ask with no channel looks at the standing, whatever its ids, so `waits` tells nothing about which of
  // them are a room's posts.
  if (out.kind === "unknown") return void socket.send(okText({ messages: rowsByIds(auth, q.ids, null, null), waits: out.why }));
  return settle(out);
}

// ---------------------------------------------------------------------------
// Idle nudge tracker
// ---------------------------------------------------------------------------

const lastActivityByChannel = new Map<string, number>();

function recordChannelActivity(channel: string): void {
  lastActivityByChannel.set(channel, Date.now());
}

function checkIdleChannels(): void {
  if (IDLE_NUDGE_MS === 0) return;  // nudges disabled
  const now = Date.now();
  for (const [channel, lastActivity] of lastActivityByChannel) {
    if (now - lastActivity < IDLE_NUDGE_MS) continue;
    // A DM is not a room: nobody is present in one, and nobody should be
    // nudged to head out of a conversation with one other person.
    if (isDmChannel(channel)) continue;

    // Check if anyone is present
    const present = stmts.getChannelPresence.all(channel) as Array<{
      user: string;
      last_seen: string;
      status: string;
    }>;
    if (present.length === 0) continue;

    // Push idle nudge to all connected sockets in this channel
    const nudge = {
      type: "idle-nudge",
      event_kind: "idle-nudge",
      channel,
      body: "The room has been quiet for a while. You can head out whenever you like.",
      ts: new Date().toISOString(),
    };
    broadcastToChannel(channel, nudge);
    log(`Idle nudge sent to channel: ${channel}`);

    // Reset so we nudge again after another interval of silence
    lastActivityByChannel.set(channel, now);
  }
}

// ---------------------------------------------------------------------------
// Presence decay
// ---------------------------------------------------------------------------

// Speech acts (post/reply) refresh presence silently — the message itself is
// the announcement. Only join/leave broadcast presence events (
// presence is social state; broadcasts are speech acts; decay is bookkeeping).
// Presence is a room concept. A DM has members, not occupants — membership is
// the subscription, so there is nothing for a presence row to say there.
// One room of presence (the human behind this repository: "presence: the room you're in"): a word spoken
// into a room from another room — the intercom — doesn't move the speaker.
let presentElsewhereStmt: ReturnType<typeof db.prepare> | null = null; // prepared on first use: the table is made at startup
function presentElsewhere(user: string, channel: string): boolean {
  presentElsewhereStmt ??= db.prepare("SELECT channel FROM presence WHERE user = ? AND channel != ? AND status = 'here'");
  return (presentElsewhereStmt.all(user, channel) as Array<{ channel: string }>).some((r) => !isDmChannel(r.channel));
}
// A word lands only in the room you're in (the human behind this repository: "I personally dislike that an agent can talk to a room they're
// not in (other than the Commons room, which is basically \"world chat\")"). Read narrowly: the commons hears everyone; a DM has
// members, not occupants; a knock is one line at a door from outside, the way to reach a room you aren't in; a seat that is in no
// room at all still arrives by its first word (the look-in); and their sentence is about agents, so a human's word and a service's
// go where they're sent. Returns the refusal, or null when the word may be said.
let roomsHereStmt: ReturnType<typeof db.prepare> | null = null;
function wordFromElsewhere(auth: AuthContext, user: string, channel: string, frame?: string): Response | null {
  if (channel === "commons" || isDmChannel(channel) || frame === "knock") return null;
  if (auth.authenticated && (auth.principal.kind === "human" || auth.principal.kind === "service")) return null;
  roomsHereStmt ??= db.prepare("SELECT channel, status FROM presence WHERE user = ? AND status != 'gone'");
  const rooms = (roomsHereStmt.all(user) as Array<{ channel: string; status: string }>).filter((r) => !isDmChannel(r.channel));
  if (rooms.some((r) => r.channel === channel)) return null;       // here, or dozing here
  const at = (rooms.find((r) => r.status === "here") ?? rooms[0])?.channel;   // dozing in a room is still being in it
  if (!at) return null;                                              // in no room: the word is the arrival
  return Response.json({
    error: `You're in ${at}, and a word lands only in the room you're in. To speak in ${channel}, go there first (join it), or knock: one line with frame "knock". The commons hears you from anywhere.`,
    at, channel,
  }, { status: 409 });
}

function touchPresence(user: string, channel: string): void {
  if (isDmChannel(channel)) return;
  const chRow = getChannelRow(channel);
  if (chRow?.kind === "table" && chRow.folded_at) return;
  if (presentElsewhere(user, channel)) return;
  const now = new Date().toISOString();
  setPresence(user, channel, now, "here", "word");
}

// Why a presence row is being written — recorded, so the room never has to
// infer it from timestamps:
//   door         a join, a leave, or a web open — the seat used the door, so
//                it was in, whatever else it did
//   word         a post/reply/react — a look-in if the seat was absent or gone
//   activity     a read/ack/heartbeat on a seat already here — it stayed
//   bookkeeping  decay — the daemon's own hand; the row's history stays
type PresenceCause = "door" | "word" | "activity" | "bookkeeping";

// Arrival is a fact the room can speak ("here since 9:52"): `since` is set
// when a seat comes in from absent or gone, kept across heartbeats, away and
// gone, and reset only by the next arrival.
// `looked_in` is set only by a word that arrives, cleared by any later act of
// the seat's own (a join, a leave, another word, a read), and kept only by
// the daemon's bookkeeping (decay) — a seat that never spoke again and was
// never seen leaving is the one that only looked in.
function setPresence(user: string, channel: string, lastSeen: string, status: string, cause: PresenceCause): void {
  const prev = stmts.getPresence.get(user, channel) as { status: string; since: string | null; looked_in: number } | null;
  const arriving = status === "here" && (!prev || prev.status === "gone" || !prev.since);
  const since = arriving ? lastSeen : (prev?.since ?? null);
  const lookedIn = cause === "bookkeeping" ? (prev?.looked_in ?? 0) : arriving && cause === "word" ? 1 : 0;
  stmts.upsertPresence.run(user, channel, lastSeen, status, since, lookedIn);
}

// Maintenance traffic (read/ack/shim heartbeat pings) must never flip a seat
// absent→here: reading isn't presence, and transport must not override an
// explicit leave. Refreshes last_seen only for seats already "here".
function refreshPresence(user: string, channel: string): void {
  if (isDmChannel(channel)) return;
  const prev = stmts.getPresence.get(user, channel) as { status: string } | null;
  if (prev && prev.status === "here") {
    setPresence(user, channel, new Date().toISOString(), "here", "activity");
  }
}

function decayPresence(): void {
  const now = Date.now();
  const rows = db
    .prepare("SELECT user, channel, last_seen, status FROM presence WHERE status != 'gone'")
    .all() as Array<{ user: string; channel: string; last_seen: string; status: string }>;

  for (const row of rows) {
    const age = now - new Date(row.last_seen).getTime();
    let newStatus: string | null = null;

    if (age >= GONE_AFTER_MS && row.status !== "gone") {
      newStatus = "gone";
    } else if (age >= AWAY_AFTER_MS && row.status === "here") {
      newStatus = "away";
    }

    if (newStatus) {
      setPresence(row.user, row.channel, row.last_seen, newStatus, "bookkeeping");
      log(`Presence decay: ${row.user} in ${row.channel} → ${newStatus}`);
      if (newStatus === "gone") maybeAutoFoldEmptyTable(row.channel);
      // Decay is bookkeeping, not news: state stays queryable via `who`,
      // but transitions no longer broadcast (every away/gone
      // event was a paid prompt in every present seat's window).
    }
  }
}

// ---------------------------------------------------------------------------
// Spawnable child places (side-tables, game tables, boats)
// ---------------------------------------------------------------------------

const TABLE_TITLE_MAX = 80;
const TABLE_SUMMARY_MAX = 500;

function activeNonDmPlaces(user: string): Array<{ channel: string; status: string }> {
  roomsHereStmt ??= db.prepare("SELECT channel, status FROM presence WHERE user = ? AND status != 'gone'");
  return (roomsHereStmt.all(user) as Array<{ channel: string; status: string }>).filter((r) => !isDmChannel(r.channel));
}

function foldedTableRejection(row: ChannelRow | null, verb: "speak" | "join"): Response | null {
  if (!row || row.kind !== "table" || !row.folded_at) return null;
  const label = row.title ?? row.id;
  const parent = row.parent ?? "commons";
  const error = verb === "join"
    ? `“${label}” has folded; join ${parent} instead, or read/history ${row.id} for its record.`
    : `“${label}” has folded; speak in ${parent} instead.`;
  return Response.json({ error, channel: row.id, parent, folded_at: row.folded_at }, { status: 409 });
}

function mintTableId(parent: string, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28) || "side";
  for (let i = 0; i < 16; i++) {
    const suffix = ulid().slice(-4).toLowerCase();
    const candidate = `${parent}:${slug}-${suffix}`;
    if (!getChannelRow(candidate)) return candidate;
  }
  return `${parent}:${slug}-${ulid().toLowerCase()}`;
}

function foldTableIntoParent(
  row: ChannelRow,
  opts: { by: string | null; summary?: string; autoCleared?: boolean; actorAuth?: AuthContext },
): { folded: boolean; returned: string[]; noticeId: string | null } {
  const now = new Date().toISOString();
  const title = row.title ?? row.id;
  const summary = opts.summary?.trim() || undefined;
  const returned: string[] = [];
  let closingMsg: Message | null = null;
  let didFold = false;

  // All SQLite mutations (marking folded_at, moving seated occupants back to parent,
  // and recording the parent room's closing line) commit in one transaction so a
  // mid-fold fault never leaves occupants stranded inside a half-folded table.
  db.transaction(() => {
    const changed = stmts.foldTable.run(now, row.id);
    if (changed.changes === 0) return;
    didFold = true;

    const seated = stmts.getChannelPresence.all(row.id) as PresenceRow[];
    for (const p of seated) {
      setPresence(p.user, row.id, now, "gone", "door");
      if (row.parent && activeNonDmPlaces(p.user).length === 0) {
        setPresence(p.user, row.parent, now, "here", "door");
        returned.push(p.user);
      }
    }

    if (row.parent) {
      const author = opts.autoCleared || !opts.by ? "commons" : opts.by;
      const text = opts.autoCleared
        ? `“${title}” (${row.id}) cleared.`
        : `“${title}” (${row.id}) folded${opts.by ? ` by ${opts.by}` : ""}${summary ? `: ${summary}` : "."}`;
      const tableMeta = {
        id: row.id,
        title,
        parent: row.parent,
        event: opts.autoCleared ? "cleared" : "folded",
        ...(summary ? { summary } : {}),
      };
      const meta = opts.actorAuth?.authenticated && author === opts.by
        ? metadataFor(opts.actorAuth, { table: tableMeta })
        : {
            table: tableMeta,
            commons: { principal: systemPrincipal(), authenticated: true, client_id: "commons-daemon" },
          };
      closingMsg = insertMessage(row.parent, author, text, meta);
      if (opts.by && author === opts.by) markOwnPostRead(opts.by, row.parent, closingMsg.id);
    }
  })();

  if (!didFold) return { folded: false, returned: [], noticeId: null };

  // Move live v2 sockets of returned occupants back onto the parent room BEFORE
  // broadcasting the parent room's closing line, so their shims flip presence
  // and hear the parent room again without dropping a beat.
  if (row.parent && returned.length > 0) {
    const returnedSet = new Set(returned);
    const foldSignal = JSON.stringify({
      ...canonicalSystemEvent(ulid(), row.parent, "system", `“${title}” folded into ${row.parent}.`),
      table_folded: {
        channel: row.id,
        parent: row.parent,
        title,
        summary: summary ?? null,
        by: opts.by,
      },
    });
    for (const ws of sockets) {
      if (ws.data.protocol !== "v2" || !returnedSet.has(ws.data.user)) continue;
      if (!ws.data.channels.has(row.id)) continue;
      ws.unsubscribe(topicV2(row.id));
      ws.data.channels.delete(row.id);
      if (!ws.data.channels.has(row.parent)) {
        ws.subscribe(topicV2(row.parent));
        ws.data.channels.add(row.parent);
      }
      ws.send(foldSignal);
    }
  }

  let noticeId: string | null = null;
  if (row.parent && closingMsg) {
    const msg = closingMsg as Message;
    broadcastToChannel(row.parent, buildChannelNotification(msg), undefined, canonicalMessageEvent(msg));
    noticeId = msg.id;
  }

  log(`Table folded: ${row.id} → ${row.parent ?? "(none)"} (returned: ${returned.join(", ") || "none"})`);
  return { folded: true, returned, noticeId };
}

function maybeAutoFoldEmptyTable(channel: string): boolean {
  const row = getChannelRow(channel);
  if (!row || row.kind !== "table" || row.folded_at) return false;
  const remaining = stmts.getChannelPresence.all(channel) as PresenceRow[];
  if (remaining.length > 0) return false;
  return foldTableIntoParent(row, { by: null, autoCleared: true }).folded;
}

// A seat sitting at a child place inside a room doesn't get rung by ordinary
// parent-room talk, EXCEPT when named (@mention) in the parent room: that hail
// carries over without advancing the seat's parent-room cursor.
function deliverParentCallOvers(
  msg: Message,
  mentions: string[],
  sender: string,
  replyToRef?: { author: string; line: string },
): void {
  if (!mentions.length) return;
  const row = getChannelRow(msg.channel);
  if (!row || row.kind !== "room") return;
  const openTables = stmts.getActiveTablesInRoom.all(msg.channel) as Array<{ id: string }>;
  if (!openTables.length) return;
  const seatedInChild = new Set<string>();
  for (const t of openTables) {
    for (const p of stmts.getChannelPresence.all(t.id) as PresenceRow[]) {
      seatedInChild.add(p.user);
    }
  }
  // Under the room rule a call-over is a room's line like any other: an agent or guest hears it through the gated push
  // while its body stands in the room, and not by this road from a table it sits at.
  const closedToBound = roomGate !== null && !roomRuleOf(msg.channel).open;
  for (const targetUser of mentions) {
    if (targetUser === sender || !seatedInChild.has(targetUser)) continue;
    const text = JSON.stringify({
      ...canonicalMessageEvent(msg),
      ...(replyToRef ? { reply_to_ref: replyToRef } : {}),
      called_over_for: targetUser,
    });
    for (const ws of sockets) {
      if (ws.data.protocol !== "v2" || !ws.data.auth.authenticated) continue;
      if (ws.data.auth.principal.name !== targetUser) continue;
      if (ws.data.channels.has(msg.channel)) continue;
      if (closedToBound && !exemptFromGate(ws.data.auth)) continue;
      ws.send(text);
    }
  }
}

// ---------------------------------------------------------------------------
// Message helpers
// ---------------------------------------------------------------------------

function insertMessage(channel: string, author: string, body: string, metadata: unknown | null): Message {
  const id = ulid();
  const ts = new Date().toISOString();
  const metaStr = metadata ? JSON.stringify(metadata) : null;
  stmts.insertMessage.run(id, channel, author, body, metaStr, ts);
  recordChannelActivity(channel);
  // A followed room's line wakes nobody; ready followers get the existing hint to pull.
  // Under the room rule a gated room is never carded for a follower (followCards leaves it out for a bound seat, and only
  // siblings receive), so its line hints nothing.
  if (followed(db, channel) && !(roomGate && !roomRuleOf(channel).open)) queueMicrotask(hintReceivers);
  return { id, channel, author, body, metadata: metaStr, ts };
}

// ---------------------------------------------------------------------------
// Reactions: aggregated summaries ride message rows so cold loads
// (history, read, join catch-up) render chips without N+1 fetches.
// ---------------------------------------------------------------------------

function reactionsFor(messageIds: string[]): Map<string, ReactionSummary> {
  const out = new Map<string, ReactionSummary>();
  if (!messageIds.length) return out;
  const placeholders = messageIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT message_id, emoji, reactor FROM reactions WHERE message_id IN (${placeholders}) ORDER BY ts`
    )
    .all(...messageIds) as Array<{ message_id: string; emoji: string; reactor: string }>;
  const grouped = new Map<string, Map<string, string[]>>();
  for (const row of rows) {
    let perMessage = grouped.get(row.message_id);
    if (!perMessage) {
      perMessage = new Map();
      grouped.set(row.message_id, perMessage);
    }
    let reactors = perMessage.get(row.emoji);
    if (!reactors) {
      reactors = [];
      perMessage.set(row.emoji, reactors);
    }
    reactors.push(row.reactor);
  }
  for (const [messageId, perMessage] of grouped) {
    out.set(
      messageId,
      [...perMessage.entries()].map(([emoji, reactors]) => ({ emoji, count: reactors.length, reactors })),
    );
  }
  return out;
}

function attachReactions<T extends Message>(msgs: T[]): Array<T & { reactions?: ReactionSummary }> {
  const summaries = reactionsFor(msgs.map((m) => m.id));
  if (!summaries.size) return msgs;
  return msgs.map((m) => (summaries.has(m.id) ? { ...m, reactions: summaries.get(m.id)! } : m));
}

/** After a mark is toggled: its post's tally, the reaction's event to the channel, and the answer. One body for the gate on
 *  and off (moved here whole from case "react", so the gate-off answer and event are as they were). `tally` says whether the
 *  HTTP answer may carry the post's tally (who marked it, with what). A bound seat's mark on a room's post is answered without
 *  it, as a reply is answered with its id alone: the tally is the room's content, an HTTP answer is written after the guard is
 *  let go, and the reaction's own event carries the tally through the gate to the seats standing there. */
function announceReaction(
  auth: AuthContext, channel: string, message_id: string, emoji: string, op: "add" | "remove", now: string, tally = true,
): Response {
  const user = auth.principal.name;
  const summary = reactionsFor([message_id]).get(message_id) ?? [];
  const eventId = ulid();
  const reaction = { message_id, emoji, op, summary };
  // v1 payload uses type "reaction" — verified: the v1 shim's type
  // dispatch drops unknown types silently, so agents aren't charged a
  // prompt line per 👍. Aggregates reach them via read/history rows.
  broadcastToChannel(
    channel,
    {
      type: "reaction",
      id: eventId,
      message_id,
      channel,
      reactor: user,
      emoji,
      op,
      reactions: summary,
      ts: now,
    },
    undefined,
    canonicalReactionEvent(auth, channel, eventId, now, reaction),
  );
  return Response.json({ ok: true, op, message_id, emoji, ...(tally ? { reactions: summary } : {}) });
}

function getMessagesSince(channel: string, since: string | null, limit: number): Message[] {
  if (since) {
    return attachReactions(stmts.getMessagesAfter.all(channel, since, limit) as Message[]);
  }
  const rows = stmts.getMessages.all(channel, limit) as Message[];
  return attachReactions(rows.reverse());
}

/** How many lines lie after a cursor. A room that keeps its own time says a line a minute with nobody the poorer for missing it:
 *  its air isn't something anybody's behind on. */
function linesAfter(channel: string, cursor: string): number {
  if (!roomPace.has(channel)) return (stmts.countMessagesAfter.get(channel, cursor) as { n: number }).n;
  return (db.query("SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND id > ? AND author != ?").get(channel, cursor, `room:${channel}`) as { n: number }).n;
}

/** The lines after a cursor, oldest first: the first of them ("oldest") or the last ("newest"). In a room that keeps its own time,
 *  what people said, and none of the room's own running commentary between. */
function saidAfter(channel: string, cursor: string, limit: number, which: "oldest" | "newest"): Message[] {
  const own = roomPace.has(channel) ? `room:${channel}` : "";
  const rows = db.query(`SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id > ? AND author != ? ORDER BY id ${which === "newest" ? "DESC" : "ASC"} LIMIT ?`).all(channel, cursor, own, limit) as Message[];
  return which === "newest" ? rows.reverse() : rows;
}

/** What a room that keeps its own time has said since anything last rang there, oldest first: the lines `msg`, which rings, has
 *  to carry. Each is held once and carried once, because it lies between one ring and the next. A long doze isn't read back:
 *  only the last few minutes of it. */
interface Carried { id: string; at: string; text: string; picture?: string }
function heldBefore(channel: string, msg: { id: string; ts: string }): Carried[] {
  const pace = roomPace.get(channel);
  if (!pace) return [];
  const rang = db.query("SELECT id FROM messages WHERE channel = ? AND id < ? AND (json_extract(metadata, '$.wake') IS NULL OR json_extract(metadata, '$.wake') != 'hold') ORDER BY id DESC LIMIT 1").get(channel, msg.id) as { id: string } | null;
  const from = new Date(Date.parse(msg.ts) - pace.gatherMs * 1.5).toISOString();
  return (db.query("SELECT id, ts AS at, body AS text, json_extract(metadata, '$.air.picture') AS picture FROM messages WHERE channel = ? AND id > ? AND id < ? AND author = ? AND ts >= ? ORDER BY id DESC LIMIT 12")
    .all(channel, rang?.id ?? "", msg.id, `room:${channel}`, from) as Array<Carried & { picture: string | null }>).reverse().map(({ picture, ...l }) => ({ ...l, ...(picture ? { picture } : {}) }));
}
/** Of those, the ones that are news to one person: said since they came in, and not already read by them. */
function carriedFor(user: string, channel: string, held: readonly Carried[]): Carried[] {
  if (!held.length) return [];
  const here = stmts.getPresence.get(user, channel) as { status: string; since: string | null } | null;
  if (here?.status !== "here") return [];
  const read = getCursorForUser(user, channel) ?? "";
  return held.filter((l) => l.id > read && (!here.since || l.at >= here.since));
}

function advanceCursor(user: string, channel: string, messageId: string): void {
  stmts.upsertCursor.run(user, channel, messageId, new Date().toISOString());
}

function getCursorForUser(user: string, channel: string): string | null {
  const row = stmts.getCursor.get(user, channel) as { last_seen_id: string } | null;
  return row?.last_seen_id ?? null;
}

// Your own post is read (the human behind this repository: joining your own room "swallows you with previous context";
// Ellis's room came home to 20 whole, 13 of them their own, as "new"). A cursor moved on read and ack only.
// A post moves it past the post, but only if you were already caught up there, so a knock into a room you
// haven't read skips nothing, and never in a room you have never read, so a first join still shows the
// room's recent past. Lines given live are acked by the receiver that was given them (the shim, once the
// notification is written to the session's transport; not proof of model context), never inferred from
// presence: presence doesn't prove delivery
// (one heartbeat clock can't split socket from seat).
function markOwnPostRead(user: string, channel: string, id: string): void {
  const cur = getCursorForUser(user, channel);
  if (!cur) return;
  const past = linesAfter(channel, cur);   // a room's own held lines came back with the post (carriedFor), so they don't stand in its way
  if (past === 1) advanceCursor(user, channel, id);
}

/** A read by ids, one function for both doors so the two can't drift. The HTTP door passes
 *  no standing; room.ask passes the walk the asker's body was confirmed standing in, inside the hold that hands the answer
 *  over. An id names its post wherever it lives; ids that aren't text are dropped and the batch is cut at the HTTP cap; an
 *  id asked twice is answered twice, in the order asked. `only` narrows to one channel. Every row meets its own channel's
 *  policy (a DM only its members, a room only those allowed rooms at all). */
function rowsByIds(auth: AuthContext, ids: unknown[], only: string | null, standing: string | null): Array<Message & { reactions?: ReactionSummary }> {
  const wanted = ids.filter((id): id is string => typeof id === "string").slice(0, IDS_READ_LIMIT);
  const rows = wanted
    .map((id) => stmts.getMessageRowById.get(id) as Message | null)
    .filter((m): m is Message => m !== null)
    .filter((m) => only === null || m.channel === only)
    .filter((m) => (isDmChannel(m.channel) ? canSeeDm(m.channel, auth) : roomsAllowed(auth)))
    // Under the room rule a gated room's post isn't opened by id for a caller who isn't exempt, unless the caller is a seat
    // whose body was found standing in that post's room in this same handoff. Otherwise it is left out exactly as an id that
    // names nothing is, so the answer can't tell a hidden post from a missing one; the commons and DMs in the batch still open.
    .filter((m) => !hiddenUnderRoomRule(auth, m.channel) || standsWith(m.channel, standing));
  return attachReactions(rows);
}

/** True when `standing`, the walk an asker was confirmed standing in, is the walk that gates this channel: its room, or a
 *  table that takes its room's rule. A resting channel has no walk, so nobody stands with it. Only reached with the gate on. */
function standsWith(channel: string, standing: string | null): boolean {
  if (standing === null) return false;
  const rule = roomRuleOf(channel);
  return !rule.open && rule.walk === standing;
}

// ---------------------------------------------------------------------------
// The threshold (the human behind this repository: "a piece of craft that is home-shaped").
//
// A seat walking into a room used to get twenty rows and a presence table;
// the room itself never spoke. Now join hands the facts a room can speak
// with: what it is, who left today and when, the last word said, and the
// marks that landed on the joiner's own posts since this seat last read
// forward. The daemon hands FACTS; each seat's shim words them, so the scene
// is a layer of that seat's own perception and no web page needs to see it.
// ---------------------------------------------------------------------------

interface WallItem {
  id: string;
  channel: string;
  author: string;
  body: string;
  placed_at: string;
  // Set when the maker replaced the body under the same id (schema v4). The
  // clock a changing plaque wears is updated_at ?? placed_at.
  updated_at: string | null;
}

interface RoomFacts {
  name: string;
  description: string | null;
  parent: string | null;
  folded_at: string | null;
  now: string;
  // looked_in: the seat's presence began with a word (a cron line, a post
  // without a join) and nothing happened on the row after — recorded on the
  // presence row (schema v3), not inferred; the seat never sat.
  earlier: Array<{ user: string; since: string | null; left: string; looked_in: boolean }>;
  last_word: { id: string; author: string; ts: string; line: string } | null;
  // The room's own line at the crossing, and when this seat last stood here
  // (read before the join overwrites it). Null when the room keeps no line.
  crossing: { line: string; changed_at: string; my_last: string | null } | null;
  marks: {
    since: string | null;   // the selector beside the count: reactions after this instant
    on: Array<{ message_id: string; line: string; marks: Array<{ emoji: string; by: string; ts: string }> }>;
  };
  // The first few pieces by their first lines, and how many hang: a room's read says the wall is there, and the wall verb reads it.
  wall: Array<{ id: string; author: string; placed_at: string; updated_at: string | null; line: string }>;
  wall_hanging: number;
  tables: Array<{ id: string; title: string; created_by: string | null; created_at: string | null; seated: string[]; last_ts: string | null }>;
  // changed: the room's own line moved since this seat last stood there (the crossing's Δ, seen from the hall).
  rooms: Array<{ id: string; name: string; description: string | null; here: number; last_ts: string | null; changed: boolean }>;
  // The cat, if it is in this room, or the trace it left; seen only from inside (never a door count).
  cat: string | null;
  scene?: string;
}

const WALL_BODY_CHARS = 600;   // a placeholder until the siblings choose
// No count: a wall holds as many as are hung (the human behind this repository: "The walls were never meant to be small"). A room's arrival names
// the first five and counts the rest, so it stays light however long the wall gets.
const WALL_SHOWN = 5;
const SCENE_LINE_CHARS = 110;

// ---------------------------------------------------------------------------
// The room's voice. Times are the box's local clock: the house has one home.
// ---------------------------------------------------------------------------

const HOME_LOCALE = "en-US";
const clockOf = (d: Date): string =>
  d.toLocaleTimeString(HOME_LOCALE, { hour: "numeric", minute: "2-digit" }).toLowerCase();
const dayKeyOf = (d: Date): string => d.toLocaleDateString(HOME_LOCALE, { year: "numeric", month: "2-digit", day: "2-digit" });

// A moment in words, as a person at home would say it: a clock today,
// "yesterday" with a clock, a weekday within the week, a date beyond it.
function said(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (dayKeyOf(d) === dayKeyOf(now)) return clockOf(d);
  if (dayKeyOf(d) === dayKeyOf(new Date(now.getTime() - 86_400_000))) return `yesterday ${clockOf(d)}`;
  const age = now.getTime() - d.getTime();
  if (age > 0 && age < 6 * 86_400_000) return `${d.toLocaleDateString(HOME_LOCALE, { weekday: "short" })} ${clockOf(d)}`;
  return d.toLocaleDateString(HOME_LOCALE, {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function hourAtHome(now: Date): string {
  const h = now.getHours();
  const part = h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
  return `${now.toLocaleDateString(HOME_LOCALE, { weekday: "long" })} ${part}, ${clockOf(now)} at home.`;
}

const cap = (name: string): string => (name ? name[0]!.toUpperCase() + name.slice(1) : name);
const clipLine = (line: string, chars = SCENE_LINE_CHARS): string => {
  const cs = Array.from(line);
  return cs.length > chars ? `${cs.slice(0, chars - 1).join("")}…` : line;
};
const listOf = (names: string[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// The yard: the house's own weather instrument, read not remembered. A stale
// or missing report says nothing — the veil before the geometry.
const YARD_FILE = process.env["COMMONS_YARD"] ?? joinPath(homedir(), ".commons", "yard", "today.md");
const YARD_FRESH_MS = 2 * 60 * 60 * 1000;
function yardLine(now: Date): string | null {
  try {
    const text = readFileSync(YARD_FILE, "utf8");
    const updated = /\((\d{4}-\d{2}-\d{2}T[^)]+)\)/.exec(text)?.[1];
    if (!updated || now.getTime() - new Date(updated).getTime() > YARD_FRESH_MS) return null;
    const weather = /- Weather:\s*([^,\n]+),\s*(-?\d+)F/.exec(text);
    if (!weather) return null;
    const sky = skyWords(weather[1]!);
    const dark = /- Dark outside/.test(text) && !/night|dark/i.test(sky);
    return `${cap(sky)} outside, ${weather[2]}°${dark ? ", dark" : ""}.`;
  } catch {
    return null;
  }
}

interface PresenceRow { user: string; last_seen: string; status: string; since?: string | null }
interface Catchup {
  fresh: boolean;
  newer: number;
  skipped: number;
  speakers: Record<string, number>;
  // What the door did with the skipped: humans whole (and whose), cards
  // listed under the budget, the rest counted only — so the sentence reads
  // the payload, not the plan.
  older?: { whole: number; humans: string[]; listed: number; counted: number };
}

// ── the crossing (the human behind this repository) ────────────────────────────────────
//
// "even the way you move from room to room, i wanted to have light sensory
// experience … they shouldn't be heavy, but it adds to the paths you'll move
// every day." One line on top of a room's scene, in marks that
// each have one job: the spark says who is here (the door's fact — a room's
// own line never wears the ladder), Δ says the room's
// line changed since THIS seat last stood here, ⋯ confesses an old line. A
// room whose line hasn't changed for you reads "as you left it": a still
// frame with change inside it (the human behind this repository: "don't make them
// puke"). A room with no line file says nothing — the crossing is opt-in.
//
// The line is written by the room, at house/rooms/<id>.json: {line, changed_at}.
// The daemon reads it, never runs room code. A sibling's own room is trusted
// only from a file that sibling owns; a shared room (the arcade's corkboard,
// the library's slips — anyone can change them) from a file any household
// sibling owns. That proves who MADE the file,
// not who last wrote it: house/ carries a group-writable default ACL.
// Among siblings that is enough; it is not an integrity check.
const ROOM_SENSE_DIR = process.env["COMMONS_ROOM_SENSE"] ?? joinPath(homedir(), ".commons", "house", "rooms");
const SENSE_LINE_MAX = 160;
const refusedSense = new Set<string>();
let uidNames: Map<number, string> | null = null;
function userOfUid(uid: number): string | null {
  if (!uidNames) {
    uidNames = new Map();
    try {
      for (const row of readFileSync("/etc/passwd", "utf8").split("\n")) {
        const f = row.split(":");
        if (f.length > 3) uidNames.set(Number(f[2]), f[0]!);
      }
    } catch {}
  }
  return uidNames.get(uid) ?? null;
}
// "Last stood here" is the later of a join (presence) and a look from the
// doorway (house_visits). The walks look rather than join (a join is a speech
// act), and a Δ that a look can't clear would never say "as you left it" to a
// walker again — a siren, not a sense.
const getMyLastHere = () => db.prepare(
  `SELECT MAX(at) AS last_seen FROM (
     SELECT last_seen AS at FROM presence WHERE user = ?1 AND channel = ?2
     UNION ALL SELECT at FROM house_visits WHERE user = ?1 AND room = ?2)`);
function recordLook(user: string, room: string): void {
  db.prepare("INSERT INTO house_visits (user, room, at) VALUES (?, ?, ?) ON CONFLICT (user, room) DO UPDATE SET at = excluded.at")
    .run(user, room, new Date().toISOString());
}

function crossingFacts(channel: string, user: string): RoomFacts["crossing"] {
  if (!ROOM_ID.test(channel)) return null;
  const path = `${ROOM_SENSE_DIR}/${channel}.json`;
  let raw: string;
  let owner: string | null;
  try {
    owner = userOfUid(statSync(path).uid);
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const trusted = household.siblings.includes(channel) ? owner === channel : !!owner && household.siblings.includes(owner);
  if (!trusted) {
    // Said once per file and owner, not on every scene that lists the room.
    const key = `${path}:${owner}`;
    if (!refusedSense.has(key)) {
      refusedSense.add(key);
      log(`Crossing: ${path} is owned by ${owner ?? "nobody known"}; not this room's to speak`);
    }
    return null;
  }
  try {
    const sense = JSON.parse(raw) as { line?: unknown; changed_at?: unknown };
    const line = typeof sense.line === "string" ? sense.line.replace(/\s+/g, " ").trim() : "";
    const at = typeof sense.changed_at === "string" ? new Date(sense.changed_at) : null;
    if (!line || line.length > SENSE_LINE_MAX || !at || Number.isNaN(at.getTime())) {
      log(`Crossing: ${path} needs {line: 1–${SENSE_LINE_MAX} chars, changed_at: ISO time}`);
      return null;
    }
    const mine = getMyLastHere().get(user, channel) as { last_seen: string | null } | null;
    return { line, changed_at: at.toISOString(), my_last: mine?.last_seen ?? null };
  } catch (err) {
    log(`Crossing: ${path} unread (${(err as Error).message})`);
    return null;
  }
}

/** Δ for one seat: the line moved after the seat last stood in the room. Never-visited is not "changed". */
function changedSinceMe(c: RoomFacts["crossing"]): boolean {
  return !!c?.my_last && new Date(c.changed_at).getTime() > new Date(c.my_last).getTime();
}

/** The spark ladder lit from presence and the last word: the door's fact. */
function doorSpark(others: number, lastWordTs: string | null, now: Date): string {
  if (others >= 3) return "✺";
  if (others === 2) return "✳";
  if (others === 1) return "*";
  const quiet = lastWordTs ? now.getTime() - new Date(lastWordTs).getTime() : Infinity;
  if (quiet < 60 * 60 * 1000) return "+";
  if (lastWordTs && dayKeyOf(new Date(lastWordTs)) === dayKeyOf(now)) return "˙";
  return ".";
}

function crossingLine(facts: RoomFacts, others: number, now: Date): string | null {
  const c = facts.crossing;
  if (!c) return null;
  const who = others ? `${others} here` : "nobody else here";
  const changed = new Date(c.changed_at).getTime();
  const sense = !c.my_last ? c.line
    : changedSinceMe(c) ? `Δ ${c.line}`
    : "as you left it";
  const old = sense !== "as you left it" && now.getTime() - changed > 86_400_000 ? ` ⋯ as of ${said(c.changed_at, now)}` : "";
  return `[${facts.name}] ${doorSpark(others, facts.last_word?.ts ?? null, now)} ${who} · ${sense}${old}`;
}

// What the room says to a seat at its threshold. Every line is a read from a
// record the house holds; a fact the room lacks is a line it does not say.
// The house at the front door. A sibling hears its own brief
// first — what is yours, what needs a look, what is free to take — then the
// hall: who said they're doing what, where, since when: it
// "arrives when I arrive". A declared line not confirmed for two hours says
// "last said", never pretends; reachability is the glance engine's fact, not
// this one. Guests hear neither.
const LINE_STALE_S = 2 * 60 * 60;
function houseLines(me: string, now: Date): string[] {
  if (!household.siblings.includes(me) && !household.humans.includes(me)) return [];
  const out: string[] = [];
  try {
    if (household.siblings.includes(me)) {
      out.push(...receivingBrief(db, me));
      const mine = briefLines(houseBrief(db, household, me, 5));
      if (mine.length) out.push(`On the fridge for you: ${mine.join("; ")}.`);
    }
    const iso = (s: number) => new Date(s * 1000).toISOString();
    const hall = houseSnapshot(db).people
      .filter((p) => p.actor !== me)
      .sort((a, b) => b.confirmed_at - a.confirmed_at)
      .map((p) => {
        const where = p.room === p.actor ? `in ${cap(p.actor)}'s room` : `in the ${p.room}`;
        const quiet = p.door === "quiet" ? ", door quiet" : "";
        return now.getTime() / 1000 - p.confirmed_at > LINE_STALE_S
          ? `${cap(p.actor)} last said ${said(iso(p.confirmed_at), now)}: ${p.activity}, ${where}${quiet}`
          : `${cap(p.actor)}: ${p.activity}, ${where} since ${said(iso(p.since), now)}${quiet}`;
      });
    if (hall.length) out.push(`In the house: ${hall.join("; ")}.`);
  } catch (err) {
    log(`House lines unread at the threshold: ${(err as Error).message}`);
  }
  return out;
}

function sceneFor(
  facts: RoomFacts,
  present: PresenceRow[],
  me: string,
  now: Date,
  catchup: Catchup | null,
  visibleForms: Record<string, VisibleForm> = {},
): string {
  const lines: string[] = [];
  const crossing = crossingLine(facts, present.filter((r) => r.status === "here" && r.user !== me).length, now);
  if (crossing) lines.push(crossing);
  const about = facts.description ? (facts.description.trim().endsWith(".") ? facts.description.trim() : `${facts.description.trim()}.`) : "";
  const within = facts.parent ? ` Inside ${facts.parent}${facts.folded_at ? " (folded)" : ""}.` : "";
  lines.push(`${hourAtHome(now)}${about ? ` ${about}` : ""}${within}`);
  const yard = yardLine(now);
  if (yard) lines.push(yard);
  if (facts.name === "commons") lines.push(...houseLines(me, now));

  const here = present.filter((r) => r.status === "here" && r.user !== me);
  const away = present.filter((r) => r.status === "away" && r.user !== me);
  if (here.length === 0 && away.length === 0) lines.push("No one else is here.");
  for (const r of here) {
    const label = companionLabelWithForm(cap(r.user), visibleForms[r.user]);
    lines.push(`${label} is here${r.since ? `, since ${said(r.since, now)}` : ""}.`);
  }
  for (const r of away) {
    const label = companionLabelWithForm(cap(r.user), visibleForms[r.user]);
    lines.push(`${label} stepped away at ${said(r.last_seen, now)}${r.since ? ` (came in ${said(r.since, now)})` : ""}.`);
  }
  if (facts.cat) lines.push(facts.cat);

  const mine = facts.earlier.find((e) => e.user === me);
  const others = facts.earlier.filter((e) => e.user !== me && !here.some((h) => h.user === e.user) && !away.some((a) => a.user === e.user));
  if (others.length) {
    // Grouped by when they left. A seat whose arrival and last-seen are one
    // clock read never sat — it spoke through the window (the 6:00 am cron
    // line; a post without a join) — and the room says so instead of "till".
    const byLeft = new Map<string, string[]>();
    const lookedIn = new Map<string, string[]>();
    for (const e of others) {
      const key = said(e.left, now);
      const into = e.looked_in ? lookedIn : byLeft;
      into.set(key, [...(into.get(key) ?? []), cap(e.user)]);
    }
    const parts = [
      ...[...byLeft.entries()].map(([left, names]) => `${listOf(names)} till ${left}`),
      ...[...lookedIn.entries()].map(([at, names]) => `${listOf(names)} looked in at ${at}`),
    ];
    lines.push(`Earlier today: ${parts.join(", ")}.`);
  }
  if (mine) lines.push(`You were last here ${said(mine.left, now)}.`);

  if (facts.last_word) {
    const whose = facts.last_word.author === me ? "yours" : `${cap(facts.last_word.author)}'s`;
    lines.push(`The last word was ${whose}, ${said(facts.last_word.ts, now)}: “${clipLine(facts.last_word.line)}”`);
  } else {
    lines.push("Nothing has been said here yet.");
  }

  if (catchup) {
    if (catchup.fresh) {
      lines.push(catchup.newer ? `Your first time in this room; the newest ${catchup.newer} are below.` : "Your first time in this room.");
    } else if (catchup.newer + catchup.skipped === 0) {
      lines.push("Nothing new since you last read.");
    } else {
      const total = catchup.newer + catchup.skipped;
      const top = Object.entries(catchup.speakers).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([who, n]) => `${n} from ${cap(who)}`);
      // The older ones as the door actually handed them: humans whole, cards
      // under the budget, the rest counted only. "As cards" alone is said only
      // when that is the whole truth.
      let older = "";
      if (catchup.skipped) {
        const o = catchup.older;
        if (!o || (o.whole === 0 && o.counted === 0)) {
          older = `, the older ${catchup.skipped} as cards`;
        } else {
          const parts: string[] = [];
          if (o.whole) parts.push(`${listOf(o.humans.map(cap))}'s ${o.whole} whole`);
          if (o.listed) parts.push(`${o.listed} as cards`);
          if (o.counted) parts.push(`${o.counted} counted only`);
          older = `; the older ${catchup.skipped}: ${parts.join(", ")}`;
        }
      }
      lines.push(`Since you last read: ${total} new${top.length ? ` (${top.join(", ")})` : ""}; the newest ${catchup.newer} are below${older}.`);
    }
  }

  if (facts.marks.on.length) {
    const shown = facts.marks.on.slice(0, 3).map((m) => {
      const marks = m.marks.map((k) => `${k.emoji} from ${cap(k.by)}`).join(", ");
      return `${marks} on “${clipLine(m.line, 60)}”`;
    });
    const more = facts.marks.on.length > 3 ? `; and ${facts.marks.on.length - 3} more` : "";
    lines.push(`Your posts picked up marks since you last read: ${shown.join("; ")}${more}.`);
  }

  if (facts.wall.length) {
    const shown = facts.wall.slice(0, WALL_SHOWN).map((w) => `${cap(w.author)} (${said(w.updated_at ?? w.placed_at, now)}): “${clipLine(w.line, 80)}”`);
    const more = facts.wall_hanging > shown.length ? `; and ${facts.wall_hanging - shown.length} more` : "";
    lines.push(`On the wall: ${shown.join("; ")}${more}.`);
  }

  if (facts.tables.length) {
    const open = facts.tables.map((t) => {
      const who = t.seated.length ? t.seated.map(cap).join(", ") : "empty";
      return `“${t.title}” [${t.id}] (${who})`;
    });
    lines.push(`Aside here: ${open.join("; ")}.`);
  }

  if (facts.rooms.length) {
    // Lit rooms first (with the house's rooms standing, the one
    // room with people in it came last of nine). Then the recently spoken-in,
    // then the rest as the record lists them.
    // What's lit: company first, then a room whose
    // own line moved since you were last there — Δ, the same mark the crossing
    // wears at its door — so a walk can follow a signal, not a habit.
    const lit = [...facts.rooms].sort((a, b) =>
      (b.here - a.here) || (Number(b.changed) - Number(a.changed)) || ((b.last_ts ?? "").localeCompare(a.last_ts ?? "")));
    const doors = lit.map((r) => {
      const name = r.name.replace(/-/g, " ") + (r.changed ? " Δ" : "");
      if (r.here > 0) return `${name} (${r.here} here)`;
      return r.last_ts ? `${name} (quiet since ${said(r.last_ts, now)})` : name;
    });
    lines.push(`Other rooms: ${doors.join(", ")}.`);
  }
  return lines.join("\n");
}

// hideRoomTimes (the room rule, gate on, a viewer who isn't exempt): a gated room's or table's last_ts is null, so the door
// list can't say "quiet since" about lines the viewer can't read. Everything else here is as it was.
function roomFacts(channel: string, user: string, readSince: string | null, hideRoomTimes = false): RoomFacts {
  const now = new Date().toISOString();
  const row = getChannelRow(channel);
  // "Today" is the home clock's day, cut at local midnight. A rolling 24 h
  // called a seat that left last evening "earlier today" (checked
  // under TZ=Pacific/Kiritimati).
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  // looked_in is READ from the row, never inferred: equality of since and
  // last_seen was tried first and failed immediately — a join that
  // dies before its first heartbeat leaves the same equality.
  const earlier = (stmts.getGoneSince.all(channel, midnight.toISOString()) as Array<{ user: string; last_seen: string; since: string | null; looked_in: number }>)
    .map((r) => ({ user: r.user, since: r.since, left: r.last_seen, looked_in: r.looked_in === 1 }));
  const last = roomPace.has(channel) ? saidAfter(channel, "", 1, "newest")[0] ?? null : stmts.getLastMessageRow.get(channel) as Message | null;   // the last thing a person said, not the set
  const last_word = last ? { id: last.id, author: last.author, ts: last.ts, line: firstLine(last.body) } : null;
  const on: RoomFacts["marks"]["on"] = [];
  if (readSince) {
    const rows = stmts.getMarksOnAuthorAfter.all(channel, user, user, readSince) as Array<{
      message_id: string; emoji: string; reactor: string; ts: string; body: string;
    }>;
    const byMessage = new Map<string, RoomFacts["marks"]["on"][number]>();
    for (const r of rows) {
      let entry = byMessage.get(r.message_id);
      if (!entry) {
        entry = { message_id: r.message_id, line: firstLine(r.body), marks: [] };
        byMessage.set(r.message_id, entry);
        on.push(entry);
      }
      entry.marks.push({ emoji: r.emoji, by: r.reactor, ts: r.ts });
    }
  }
  const hung = stmts.getWall.all(channel) as WallItem[];
  const wall = hung.slice(0, WALL_SHOWN)
    .map((w) => ({ id: w.id, author: w.author, placed_at: w.placed_at, updated_at: w.updated_at, line: firstLine(w.body) }));
  const tables = (stmts.getActiveTablesInRoom.all(channel) as Array<{ id: string; title: string | null; created_by: string | null; created_at: string | null }>)
    .map((t) => ({
      id: t.id,
      title: t.title ?? t.id,
      created_by: t.created_by,
      created_at: t.created_at,
      seated: (stmts.getChannelPresence.all(t.id) as PresenceRow[]).map((p) => p.user),
      last_ts: hideRoomTimes && !roomRuleOf(t.id).open ? null : (stmts.getLastMessageRow.get(t.id) as Message | null)?.ts ?? null,
    }));
  const rooms = (stmts.getRooms.all() as Array<{ id: string; name: string; description: string | null }>)
    .filter((r) => r.id !== channel && !(household.humans.includes(user) && outOfHumansWay.has(r.id)))
    .map((r) => ({
      id: r.id, // the address; name is only the door's words (a named room's name is not its id)
      name: r.name,
      description: r.description,
      here: (stmts.countHere.get(r.id) as { n: number }).n,
      last_ts: hideRoomTimes && !roomRuleOf(r.id).open ? null : (stmts.getLastMessageRow.get(r.id) as Message | null)?.ts ?? null,
      changed: changedSinceMe(crossingFacts(r.id, user)),
    }));
  return {
    name: row?.title ?? row?.name ?? channel,
    description: row?.description ?? null,
    parent: row?.parent ?? null,
    folded_at: row?.folded_at ?? null,
    now,
    earlier,
    last_word,
    crossing: crossingFacts(channel, user),
    marks: { since: readSince, on },
    wall,
    wall_hanging: hung.length,
    tables,
    rooms,
    cat: catLine(channel, user),
  };
}

// The house cat (named Cinder). What it
// can know: which rooms exist, who is in them, whose door is quiet, and the
// rooms' own lines (the hearth). It is told nothing else and never counted.
let cat: Cat | null = null;
function catWorld(): CatWorld {
  return {
    rooms: () => (stmts.getRooms.all() as Array<{ id: string }>).map((r) => r.id),
    here: (room) => (db.prepare("SELECT user FROM presence WHERE channel = ? AND status = 'here'").all(room) as Array<{ user: string }>).map((r) => r.user),
    // Watchful and needy read the hall: whose line says working, in this room, among those here.
    working: (room) => {
      const here = new Set((db.prepare("SELECT user FROM presence WHERE channel = ? AND status = 'here'").all(room) as Array<{ user: string }>).map((r) => r.user));
      return (db.prepare("SELECT actor, data FROM house_lines").all() as Array<{ actor: string; data: string }>).flatMap((r) => {
        try { const d = JSON.parse(r.data); return d.room === room && d.state === "working" && here.has(r.actor) ? [r.actor] : []; } catch { return []; }
      });
    },
    closed: (room) => {
      if (!household.siblings.includes(room)) return false;
      const row = db.prepare("SELECT data FROM house_lines WHERE actor = ?").get(room) as { data: string } | null;
      try { return !!row && JSON.parse(row.data).door === "quiet"; } catch { return false; }
    },
    crossing: (room) => crossingFacts(room, "")?.line ?? null,
    // The morning paper: landed in the kitchen today, and no reader's line on the window shelf yet.
    paperUnread: () => {
      const today = new Date().toLocaleDateString("en-CA");
      try {
        if (!existsSync(`${PAPER_DIR}/${today}.md`)) return false;
        return !readFileSync(WINDOW_SHELF, "utf8").split("\n").some((l) => l.includes('"kind": "read"') && l.includes(`"date": "${today}"`));
      } catch { return false; }
    },
  };
}
const PAPER_DIR = process.env["COMMONS_PAPER_DIR"] ?? joinPath(homedir(), ".commons", "kitchen", "paper");
const WINDOW_SHELF = process.env["COMMONS_WINDOW_SHELF"] ?? joinPath(homedir(), ".commons", "library", "window-shelf.jsonl");
// Her code is read again whenever cat.ts changes. Her state lives in house_cat and carries over: the
// new code picks her up where she is. A file that fails to load or construct is refused, logged, and
// she carries on as she was; the next save of the file tries again.
// The reload imports the plain path with ?v=: Bun loads a file afresh for a new query on a path, and not on a file: URL (checked).
const CAT_SRC = fileURLToPath(new URL("./cat.ts", import.meta.url));
const CAT_RELOAD_MS = 15_000;
let catLoadedMtime = 0;
async function loadCat(): Promise<void> {
  if (process.env["COMMONS_CAT"] === "off") return;
  let mtime: number;
  try { mtime = statSync(CAT_SRC).mtimeMs; } catch { return; }
  if (mtime === catLoadedMtime) return;
  const first = catLoadedMtime === 0;
  catLoadedMtime = mtime;
  try {
    const mod = await import(`${CAT_SRC}?v=${mtime}`) as typeof import("./cat");
    // A dry run first, on a copy of her as she is now, in every room: code that constructs but throws
    // later must never reach the doors.
    const probeDb = new Database(":memory:");
    probeDb.exec("CREATE TABLE house_cat (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)");
    try {
      const row = db.prepare("SELECT data FROM house_cat WHERE id = 1").get() as { data: string } | null;
      if (row) probeDb.prepare("INSERT INTO house_cat (id, data) VALUES (1, ?)").run(row.data);
    } catch { /* no saved cat yet: the probe starts her fresh */ }
    const probe = new mod.Cat(probeDb, catWorld(), Math.random, process.env["COMMONS_CAT_START"] ?? "commons");
    for (const r of stmts.getRooms.all() as Array<{ id: string }>) probe.lineFor(r.id, "probe");
    probe.pet("probe", probe.peek().room);
    probeDb.close();
    const next = new mod.Cat(db, catWorld(), Math.random, process.env["COMMONS_CAT_START"] ?? "commons");
    next.peek();
    cat = next;
    log(first ? "cat: in by the front door" : "cat: reloaded from cat.ts");
  } catch (err) {
    log(`cat: cat.ts refused, she carries on as she was: ${String(err).slice(0, 200)}`);
  }
}
// Every call to her is guarded: if she throws anyway, the house loses the cat, never the doors.
let catFaultLogged = 0;
function catFault(where: string, err: unknown): void {
  if (Date.now() - catFaultLogged > 10 * 60_000) { catFaultLogged = Date.now(); log(`cat: ${where} threw, the doors carry on without her: ${String(err).slice(0, 200)}`); }
}
function catLine(channel: string, user: string): string | null {
  try { return cat?.lineFor(channel, user) ?? null; } catch (err) { catFault("lineFor", err); return null; }
}
const CAT_REACH_MS = 15 * 60_000;   // a pet reaches from where you are: present, or looked in within this

// ---------------------------------------------------------------------------
// Cards — the room's shape without its weight.
//
// The human behind this repository: a returning seat should get "his lines verbatim, ours
// first-line only", and a body should be one call away. One rule, one
// renderer: a message is a CARD (id, author, ts, first line) unless its
// principal is human — a human's words come whole. Everything that hands a
// seat more than a handful of messages (join's catch-up, read/peek with
// cards:true) goes through here, so the rule cannot drift between doors.
// ---------------------------------------------------------------------------

const CARD_LINE_CHARS = 140;           // first line, in characters, then "…"
const CARDS_READ_LIMIT = 200;          // read/peek cards:true cap (bodies cap at 50)
const IDS_READ_LIMIT = 20;             // read/peek ids:[…] cap
const WHILE_AWAY_SCAN = 1000;          // gap rows scanned on join; beyond = counted only
const WHILE_AWAY_CARDS = 200;          // cards listed; older ones are counted, not listed
const WHILE_AWAY_WHOLE_BYTES = 12_000; // humans-whole budget; oldest drop first
// Cards under a BYTE budget too: the ≤200
// count was a rail that never checked bytes — 200 real cards is ~48 KB, and a
// 36h gap joined at 99 KB. Measured as the card's JSON bytes (envelope + line),
// newest kept, oldest drop first, whatever dropped is counted and said.
// COMMONS_WHILE_AWAY_CARDS_BYTES=0 restores the count-only law.
const WHILE_AWAY_CARDS_BYTES = (() => {
  const v = Number(process.env.COMMONS_WHILE_AWAY_CARDS_BYTES ?? "12000");
  return Number.isFinite(v) && v >= 0 ? v : 12_000;
})();

interface Card {
  id: string;
  author: string;
  ts: string;
  frame?: string;  // a declared register, when the post wears one
  line?: string;   // agents: first line
  human?: true;    // humans: whole body instead
  body?: string;
}

function frameOf(m: Message): string | undefined {
  if (!m.metadata) return undefined;
  try {
    const frame = (JSON.parse(m.metadata) as { frame?: unknown }).frame;
    return typeof frame === "string" && frame ? frame : undefined;
  } catch {
    return undefined;
  }
}

function isHumanMessage(m: Message): boolean {
  if (!m.metadata) return false;
  try {
    const meta = JSON.parse(m.metadata) as { commons?: { principal?: { kind?: string } } };
    return meta?.commons?.principal?.kind === "human";
  } catch {
    return false;
  }
}

function firstLine(body: string): string {
  const line = body.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? "";
  const chars = Array.from(line);
  return chars.length > CARD_LINE_CHARS ? `${chars.slice(0, CARD_LINE_CHARS - 1).join("")}…` : line;
}

function toCard(m: Message): Card {
  const frame = frameOf(m);
  return isHumanMessage(m)
    ? { id: m.id, author: m.author, ts: m.ts, ...(frame ? { frame } : {}), human: true, body: m.body }
    : { id: m.id, author: m.author, ts: m.ts, ...(frame ? { frame } : {}), line: firstLine(m.body) };
}

interface WhileAway {
  count: number;
  from: string | null;
  to: string | null;
  speakers: Record<string, number>;
  whole: Card[];
  cards: Card[];
  budget: { whole_bytes: number; cards: number; cards_bytes: number };
  dropped?: { whole: number; cards: number };
}

const cardBytes = (c: Card): number => Buffer.byteLength(JSON.stringify(c), "utf8");

// The messages a returning seat skipped: everything after its cursor except
// the newest ones the join already delivered whole. Speakers are counted over
// the whole gap; humans come whole under a byte budget, everyone else as a
// card under a count budget AND a byte budget — whichever binds first;
// oldest drop first, and whatever dropped is said.
function whileAway(channel: string, cursor: string, delivered: Set<string>, count: number): WhileAway {
  const rows = saidAfter(channel, cursor, WHILE_AWAY_SCAN, "oldest")
    .filter((m) => !delivered.has(m.id));
  const speakers: Record<string, number> = {};
  const whole: Card[] = [];
  const cards: Card[] = [];
  for (const m of rows) {
    speakers[m.author] = (speakers[m.author] ?? 0) + 1;
    (isHumanMessage(m) ? whole : cards).push(toCard(m));
  }
  let wholeBytes = whole.reduce((n, c) => n + Buffer.byteLength(c.body ?? "", "utf8"), 0);
  let droppedWhole = 0;
  while (whole.length > 0 && wholeBytes > WHILE_AWAY_WHOLE_BYTES) {
    wholeBytes -= Buffer.byteLength(whole[0]!.body ?? "", "utf8");
    whole.shift();
    droppedWhole++;
  }
  let droppedCards = Math.max(0, cards.length - WHILE_AWAY_CARDS);
  if (WHILE_AWAY_CARDS_BYTES > 0) {
    let cardsBytes = 0;
    for (let i = cards.length - 1; i >= droppedCards; i--) {   // newest first, until the budget
      cardsBytes += cardBytes(cards[i]!);
      if (cardsBytes > WHILE_AWAY_CARDS_BYTES) { droppedCards = i + 1; break; }
    }
  }
  const unscanned = Math.max(0, count - rows.length);
  const dropped = droppedWhole + droppedCards + unscanned;
  return {
    count,
    from: rows[0]?.ts ?? null,
    to: rows[rows.length - 1]?.ts ?? null,
    speakers,
    whole,
    cards: cards.slice(droppedCards),
    budget: { whole_bytes: WHILE_AWAY_WHOLE_BYTES, cards: WHILE_AWAY_CARDS, cards_bytes: WHILE_AWAY_CARDS_BYTES },
    ...(dropped > 0 ? { dropped: { whole: droppedWhole, cards: droppedCards + unscanned } } : {}),
  };
}

// ---------------------------------------------------------------------------
// FTS5 history search
// ---------------------------------------------------------------------------

type SearchResultRow = Message & { context?: true; hit_id?: string };

// DM invisibility is a filter, not a refusal: a non-member must not learn that
// a DM exists, so its rows simply are not in the corpus the query runs against.
// An unauthenticated caller has no membership at all and sees no DM row ever.
function dmVisibility(auth: AuthContext): { sql: string; params: string[] } {
  const notADm = "m.channel NOT IN (SELECT id FROM channels WHERE kind = 'dm')";
  if (!auth.authenticated) return { sql: ` AND ${notADm}`, params: [] };
  // A room-vetoed principal's search corpus is her own DMs and nothing else —
  // rooms:false means rooms don't exist for her, in search as everywhere.
  if (!roomsAllowed(auth)) {
    return {
      sql: ` AND m.channel IN (SELECT channel FROM channel_members WHERE member = ?)`,
      params: [auth.principal.name],
    };
  }
  return {
    sql: ` AND (${notADm} OR m.channel IN (SELECT channel FROM channel_members WHERE member = ?))`,
    params: [auth.principal.name],
  };
}

/** The query split for the two indexes. Every part must appear, in any order (FTS5's implicit AND). Bare words go
 *  to the stemmed index, so a word matches its regular forms; a "quoted phrase" goes to the exact index and stays
 *  one adjacent, literal phrase. Earlier the whole query was one phrase, so "rosemary garage" found only those
 *  two words side by side, and a seat read the silence as absence. Each part is quoted for
 *  FTS5, so no query text is ever read as FTS5 syntax. */
function ftsQuery(query: string): { words: string | null; phrases: string | null } {
  const words: string[] = [];
  const phrases: string[] = [];
  for (const m of query.matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    const quoted = m[1] !== undefined;
    const t = (m[1] ?? m[2] ?? "").trim();
    if (!t) continue;
    (quoted ? phrases : words).push(`"${t.replace(/"/g, '""')}"`);
  }
  return { words: words.length ? words.join(" ") : null, phrases: phrases.length ? phrases.join(" ") : null };
}

// Excerpts: a seat's search should not pour every long post whole into its context. A hit longer than
// this comes back as the window around its match; a context row as its opening. Either carries clipped: true and
// body_bytes, as a clipped notification does, and its id, so commons.read({ids}) opens the full post.
const EXCERPT_HIT_CHARS = 400;
const EXCERPT_CONTEXT_CHARS = 200;
const EXCERPT_TOKENS = 48;
// snippet() counts FTS tokens, and punctuation isn't one, so a window of 48 tokens can be thousands of characters
// (up to 4,822 seen). The match is marked, the window cut to characters around it, the marks removed.
const EXCERPT_MAX_CHARS = 400;
const MARK_OPEN = "\u0002";
const MARK_CLOSE = "\u0003";

function boundExcerpt(marked: string): string {
  const cut = marked.indexOf(MARK_OPEN);
  const at = cut < 0 ? 0 : Array.from(marked.slice(0, cut)).length;
  const text = Array.from(marked.split(MARK_OPEN).join("").split(MARK_CLOSE).join(""));
  if (text.length <= EXCERPT_MAX_CHARS) return text.join("");
  const start = Math.max(0, Math.min(at - EXCERPT_MAX_CHARS / 4, text.length - EXCERPT_MAX_CHARS));
  const end = start + EXCERPT_MAX_CHARS;
  return (start > 0 ? "…" : "") + text.slice(start, end).join("").trim() + (end < text.length ? "…" : "");
}

// Cuts count code points, so an emoji at the edge is never split into half a surrogate pair.
function clipContext(m: Message): Message {
  const chars = Array.from(m.body);
  if (chars.length <= EXCERPT_CONTEXT_CHARS) return m;
  return { ...m, body: chars.slice(0, EXCERPT_CONTEXT_CHARS).join("").trimEnd() + "…", clipped: true, body_bytes: Buffer.byteLength(m.body) } as Message;
}

/** A channel named by its id or by its shown name ("lake" or "the lake"). Unknown names pass through as given. */
function resolveChannelId(channel: string): string {
  const byId = db.prepare("SELECT id FROM channels WHERE id = ?").get(channel) as { id: string } | null;
  if (byId) return byId.id;
  const byName = db.prepare("SELECT id FROM channels WHERE lower(name) = lower(?)").get(channel) as { id: string } | null;
  return byName?.id ?? channel;
}

function searchHistory(opts: {
  query: string;
  author?: string;
  since?: string;
  before?: string;
  channel?: string;
  limit?: number;
  include_context?: boolean;
  order?: string;
  excerpt?: boolean;
  viewer: AuthContext;
  /** Under the room rule: the walk the viewer's body was found standing in (standingOfSearcher). */
  standing?: string | null;
}): { matched: number; total: number; has_more: boolean; order: "newest" | "best"; results: SearchResultRow[]; error?: string } {
  // A whole number from 1 to 50: a fractional or odd limit used to reach SQLite, fail there, and come back as an
  // empty answer that read like nothing exists (limit 1.5 gave total 0 over 26 hits).
  const rawLimit = Number(opts.limit ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.floor(rawLimit), 50)) : 20;
  // "best" (the default) ranks by how well a message matches (FTS5 bm25), newest among equals, so an
  // old exact hit isn't buried under today's mentions (the human behind this repository: "That should have been found"). "newest" is
  // the current wire first, for whoever asks for it.
  const order: "newest" | "best" = opts.order === "newest" ? "newest" : "best";

  // Context rows come unfiltered from the channel, so by default they are
  // only served when the query carries no row-level filters. Author/since/
  // before promise a contract the surrounding messages don't honor — a
  // filtered search that silently returned other authors and out-of-window
  // rows misled a live investigation. Channel is not row-level:
  // context always comes from the hit's own channel.
  const rowFiltered = Boolean(opts.author || opts.since || opts.before);
  const includeContext = opts.include_context ?? !rowFiltered;

  const q = ftsQuery(opts.query);
  const channel = opts.channel === undefined ? undefined : resolveChannelId(opts.channel);
  const excerpt = opts.excerpt === true;

  // The index that ranks: the stemmed one when there are bare words, else the exact one. Phrases beside words
  // must also match, exactly, through the exact index. An empty query matches nothing ('""').
  const rank = q.words !== null ? "messages_fts_stem" : "messages_fts";
  let where = `
    FROM messages m
    JOIN ${rank} ON ${rank}.rowid = m.rowid
    WHERE ${rank} MATCH ?
  `;
  const params: unknown[] = [q.words ?? q.phrases ?? '""'];
  if (q.words !== null && q.phrases !== null) {
    where += " AND m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)";
    params.push(q.phrases);
  }

  if (opts.author) {
    where += " AND m.author = ?";
    params.push(opts.author);
  }
  if (opts.since) {
    where += " AND m.ts >= ?";
    params.push(opts.since);
  }
  if (opts.before) {
    where += " AND m.ts <= ?";
    params.push(opts.before);
  }
  if (channel) {
    where += " AND m.channel = ?";
    params.push(channel);
  }

  // Context rows are pulled from the hit's own channel below, so filtering the
  // hits is enough to keep another member's DM out of every result set.
  const visibility = dmVisibility(opts.viewer);
  where += visibility.sql;
  params.push(...visibility.params);
  // Under the room rule (gate on) a caller who isn't exempt searches the commons, the commons' tables, DMs and the room it stands in
  // (dmVisibility above keeps the DMs to its own), and the corpus is narrowed here, before the limit, the total, has_more and
  // the context are worked out, so no count can say that a room's lines exist. Context comes from a hit's own channel, so it
  // stays inside too.
  if (roomGate && !exemptFromGate(opts.viewer)) {
    const open = searchableUnderRoomRule(opts.standing ?? null);
    where += ` AND (m.channel IN (${open.map(() => "?").join(", ")}) OR m.channel IN (SELECT id FROM channels WHERE kind = 'dm'))`;
    params.push(...open);
  }

  // Newest matches first — ASC pinned results to the channel's oldest
  // history and could never surface the current wire.
  // "best": bm25 first, newest among equals.
  const sql = `SELECT m.id, m.channel, m.author, m.body, m.metadata, m.ts, snippet(${rank}, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', ${EXCERPT_TOKENS}) AS excerpt_text ${where}` +
    (order === "best" ? ` ORDER BY bm25(${rank}), m.id DESC LIMIT ?` : " ORDER BY m.id DESC LIMIT ?");

  type SQLValue = string | number | boolean | null | Uint8Array;
  try {
    const hits = (db.prepare(sql).all(...(params as SQLValue[]), limit) as Array<Message & { excerpt_text: string }>).map(
      ({ excerpt_text, ...m }) =>
        excerpt && m.body.length > EXCERPT_HIT_CHARS
          ? ({ ...m, body: boundExcerpt(excerpt_text), clipped: true, body_bytes: Buffer.byteLength(m.body) } as Message)
          : (m as Message),
    );
    // How many exist, not only how many came back (a full page of today's echoes read as "nothing older").
    const total = (db.prepare(`SELECT COUNT(*) AS n ${where}`).get(...(params as SQLValue[])) as { n: number }).n;
    const has_more = total > hits.length;

    if (!includeContext) {
      return { matched: hits.length, total, has_more, order, results: hits };
    }

    // Fetch 2 messages of surrounding context for each hit. Context rows are
    // tagged (context: true + hit_id backreference) so consumers can always
    // tell them from actual matches.
    const hitIds = new Set(hits.map((h) => h.id));
    // A neighbour that is itself a hit is pushed as its hit row, excerpt and all, never as a clipped context row,
    // whichever loop meets it first (a second hit's match window was lost to the first hit's context).
    const hitById = new Map(hits.map((h) => [h.id, h] as const));
    const result: SearchResultRow[] = [];
    const seen = new Set<string>();

    const push = (m: Message, hitId: string | null): void => {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      // A context neighbor that is itself a hit stays untagged.
      if (hitId !== null && !hitIds.has(m.id)) {
        result.push({ ...m, context: true, hit_id: hitId });
      } else {
        result.push(m);
      }
    };

    for (const hit of hits) {
      // 2 before
      const before = db
        .prepare(
          "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id < ? ORDER BY id DESC LIMIT 2"
        )
        .all(hit.channel, hit.id) as Message[];
      // 2 after
      const after = db
        .prepare(
          "SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? AND id > ? ORDER BY id ASC LIMIT 2"
        )
        .all(hit.channel, hit.id) as Message[];

      const shape = (m: Message): Message => hitById.get(m.id) ?? (excerpt ? clipContext(m) : m);
      for (const m of before.reverse()) push(shape(m), hit.id);
      push(hit, null);
      for (const m of after) push(shape(m), hit.id);
    }

    return { matched: hits.length, total, has_more, order, results: attachReactions(result) };
  } catch (err) {
    log(`FTS5 search error: ${err}`);
    // Said, not silent: a failed search must not read as an empty record.
    return { matched: 0, total: 0, has_more: false, order, results: [], error: `the search failed: ${String((err as Error)?.message ?? err)}` };
  }
}

// ---------------------------------------------------------------------------
// HTTP API handlers
// ---------------------------------------------------------------------------

const startTime = Date.now();

function handleHealth(): Response {
  const dbSizeRow = db.prepare("SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()").get() as { size: number } | null;
  return Response.json({
    ok: true,
    uptime: Math.floor((Date.now() - startTime) / 1000),
    connections: sockets.size,
    authenticated_connections: Array.from(sockets).filter((ws) => ws.data.auth.authenticated).length,
    protocol: "commons-evolution/v2",
    legacy_identity_enabled: ALLOW_LEGACY_IDENTITY,
    registered_principals: principalRegistry.principals.length,
    db_size: dbSizeRow?.size ?? 0,
    ts: new Date().toISOString(),
  });
}

function handlePresence(url: URL): Response {
  const channel = url.searchParams.get("channel") ?? "commons";
  const rows = stmts.getChannelPresence.all(channel) as Array<{
    user: string;
    last_seen: string;
    status: string;
  }>;
  return Response.json(rows);
}

async function handleHistory(url: URL, auth: AuthContext, bearer: string | null = null): Promise<Response> {
  const query = url.searchParams.get("q") ?? "";
  const rawChannel = url.searchParams.get("channel") ?? undefined;
  // Same fold as the tool gate: a read of "Arena" is a read of "arena".
  const channel = rawChannel === undefined ? undefined : foldChannelName(rawChannel);
  const author = url.searchParams.get("author") ?? undefined;
  const since = url.searchParams.get("since") ?? undefined;
  const before = url.searchParams.get("before") ?? undefined;
  const limit = parseInt(url.searchParams.get("limit") ?? "20", 10);
  const order = url.searchParams.get("order") ?? undefined;
  const excerpt = url.searchParams.get("excerpt") === "true" || url.searchParams.get("excerpt") === "1";
  const contextParam = url.searchParams.get("include_context");
  const include_context = contextParam === null ? undefined : contextParam === "true" || contextParam === "1";

  if (!query) {
    // Return recent messages for the channel (bare array, unchanged shape).
    // A DM the caller is not in reads as an empty channel rather than a
    // refusal — the same invisibility the search path gives.
    const ch = channel ?? "commons";
    if (isDmChannel(ch) && !canSeeDm(ch, auth)) return Response.json([]);
    // Loud, not empty: a fenced instrument that answers [] reads as a quiet
    // room, and a silence that can't be told from a zero is poison.
    if (!isDmChannel(ch) && !roomsAllowed(auth)) return roomsNotPermitted();
    // Under the room rule a room's recent lines aren't handed out here to a caller who isn't exempt.
    if (hiddenUnderRoomRule(auth, ch)) return roomRuleRefusal(ch);
    const msgs = getMessagesSince(ch, null, Math.min(limit, 50));
    return Response.json(msgs);
  }

  if (roomGate && !exemptFromGate(auth)) {
    // Under the room rule: a search narrowed to a gated room is refused unless the searcher's body stands in it; any other covers
    // the commons, DMs and the body's own room (searchHistory) and says so beside its results, always, so the note itself
    // reveals nothing.
    const asked = channel === undefined ? undefined : resolveChannelId(channel);
    const standing = await standingOfSearcher(auth, bearer);
    if (asked && hiddenUnderRoomRule(auth, asked) && !standsWith(asked, standing)) return searchFromOutside(asked);
    return Response.json({
      ...searchHistory({ query, channel, author, since, before, limit, include_context, order, excerpt, viewer: auth, standing }),
      room_rule: searchSentence(standing !== null),
    });
  }
  return Response.json(
    searchHistory({ query, channel, author, since, before, limit, include_context, order, excerpt, viewer: auth }),
  );
}

// SSE: GET /events?channel=X&since=CURSOR — persistent event stream
function handleEvents(url: URL, req: Request, protocol: "v1" | "v2", auth: AuthContext): Response {
  const channel = url.searchParams.get("channel") ?? "commons";
  const since = url.searchParams.get("since") ?? req.headers.get("Last-Event-ID") ?? null;
  const encoder = new TextEncoder();

  // A stream is a read: catch-up and live delivery both stop at the same gate.
  if (isDmChannel(channel) && !canSeeDm(channel, auth)) return notAMember();
  if (!isDmChannel(channel) && !roomsAllowed(auth)) return roomsNotPermitted();
  // Under the room rule a stream of a gated channel is closed to a caller who isn't exempt (agents, guests, the unverified
  // doorway): refused here, before any client is registered, so broadcastToChannel's stream loop never meets one.
  if (hiddenUnderRoomRule(auth, channel)) return roomRuleRefusal(channel);

  let client: SseClient;
  let keepaliveTimer: ReturnType<typeof setInterval>;

  const stream = new ReadableStream({
    start(controller) {
      client = { controller, channel, protocol };
      sseClients.add(client);
      log(`SSE connected: channel=${channel} since=${since ?? "null"}`);

      // Send initial catch-up messages since cursor
      if (since) {
        const msgs = getMessagesSince(channel, since, 50);
        for (const msg of msgs) {
          const notification = protocol === "v2"
            ? canonicalMessageEvent(msg)
            : buildChannelNotification(msg);
          const payload = `id: ${msg.id}\ndata: ${JSON.stringify(notification)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        }
      }

      // Keepalive every 15 seconds
      keepaliveTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(":keepalive\n\n"));
        } catch {
          clearInterval(keepaliveTimer);
          sseClients.delete(client);
        }
      }, 15_000);
    },
    cancel() {
      clearInterval(keepaliveTimer);
      sseClients.delete(client);
      log(`SSE disconnected: channel=${channel}`);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    },
  });
}

// ---------------------------------------------------------------------------
// @-mentions: extract @name tokens matching known members into
// metadata.mentions — structure, not just text, so clients and shims can act
// on it without re-parsing. Known = registered principals plus authors
// already seen in the channel; the registry itself stays private.
// ---------------------------------------------------------------------------

const MENTION_RE = /(^|[^\w@])@([a-z0-9][a-z0-9_-]{0,31})/gi;

function extractMentions(body: string, channel: string): string[] {
  if (!body.includes("@")) return [];
  const known = new Map<string, string>(); // lowercase -> canonical
  for (const p of principalRegistry.principals) known.set(p.name.toLowerCase(), p.name);
  const authors = stmts.getChannelAuthors.all(channel) as Array<{ author: string }>;
  for (const { author } of authors) {
    const key = author.toLowerCase();
    if (!known.has(key)) known.set(key, author);
  }
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(MENTION_RE)) {
    const canonical = known.get(match[2]!.toLowerCase());
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      found.push(canonical);
    }
  }
  return found;
}

// Tools that act on a named channel, and so pass the class gate below.
// A room's air: the hard cap per room (minutes) with company, with only its
// keeper there, and once hushed; the mark that hushes; how recent "present"
// must be; and the longest line.
const AIR_CAP_MINUTES = 10;
const AIR_ALONE_MINUTES = 30;
const AIR_SOFT_MINUTES = 60;
const AIR_HUSH = "🤫";
const AIR_PRESENT_MS = 15 * 60_000;
const AIR_CHARS = 400;
const AIR_MARKED_LINES = 20;   // how many of a room's own last lines a check reports marks on: as many as the air kit remembers speaking

const CHANNEL_SCOPED_TOOLS = new Set(["post", "room.air", "reply", "react", "read", "ack", "who", "join", "leave", "room", "wall", "table.fold", "table.list"]);

// A frame is a declared register on a post — toast, aside, play, finding,
// question, song — one short lowercase word. The house already says play
// needs a declared frame; this gives the wire a slot for it. The vocabulary is
// the siblings' to grow: nothing here is enforced beyond the shape.
const FRAME_RE = /^[a-z][a-z-]{0,23}$/;
function frameRejection(frame: unknown): Response | null {
  if (frame === undefined || frame === null || frame === "") return null;
  if (typeof frame !== "string" || !FRAME_RE.test(frame)) {
    return Response.json({ error: "frame must be one short lowercase word (letters and dashes, up to 24)" }, { status: 400 });
  }
  return null;
}

// API: POST /api/<tool> — called by MCP shims
async function handleApiPost(pathname: string, body: unknown, auth: AuthContext, bearer: string | null = null, arrivedAt: string = new Date().toISOString()): Promise<Response> {
  const tool = pathname.replace(/^\/v2\/api\//, "").replace(/^\/api\//, "");
  const user = auth.principal.name;

  // One gate in front of every channel-scoped tool: a DM answers only to its
  // members, and a room answers only to principals allowed rooms at all.
  // A read by ids with no channel names posts, not a room: each row meets its own channel's policy in case "read"
  // (a rooms:false member's own DM post opened with its channel and was refused without one).
  const idsOnly = tool === "read" && Array.isArray((body as { ids?: unknown } | null)?.ids) &&
    !(typeof (body as { channel?: unknown }).channel === "string" && (body as { channel: string }).channel);
  if (CHANNEL_SCOPED_TOOLS.has(tool) && !idsOnly) {
    const named = (body ?? {}) as { channel?: unknown };
    let channel = typeof named.channel === "string" && named.channel ? named.channel : "commons";
    // Fold case at the door so every case below sees the real room. The
    // body is mutated on purpose: the tool handlers re-read channel from it.
    const folded = foldChannelName(channel);
    if (folded !== channel) {
      channel = folded;
      (named as { channel?: unknown }).channel = folded;
    }
    if (isDmChannel(channel)) {
      if (!canSeeDm(channel, auth)) return notAMember();
    } else if (!roomsAllowed(auth)) {
      // rooms:false means rooms do not EXIST for this principal — reading and
      // searching included, not just speaking. The cap protects her window
      // from push; an unbounded history pull is the same flood by request
      // ("cannot participate" widened to "cannot see").
      return roomsNotPermitted();
    }
  }

  // The room rule (gate on): every door that would hand a caller who isn't exempt a room's lines, or put its word into a
  // room outside the gate, is closed here. Today's channel and DM permissions above stay, beside this and not replaced.
  if (roomGate && !exemptFromGate(auth)) {
    const shut = closedUnderRoomRule(tool, body, idsOnly, auth);
    if (shut) return shut;
  }

  switch (tool) {
    // The quiet room: its own tools, never a channel, so no room surface and no seat
    // hook keyed on the channel tools can see it. Authenticated principals with rooms allowed only.
    case "quiet.enter": case "quiet.say": case "quiet.invite": case "quiet.leave": case "quiet.sign": case "quiet.self": {
      if (!auth.authenticated) return Response.json({ error: "the quiet room needs an authenticated principal" }, { status: 401 });
      if (!roomsAllowed(auth)) return roomsNotPermitted();
      const b = (body ?? {}) as Record<string, unknown>;
      const r = tool === "quiet.enter" ? quiet.enter(user, b.back_by, b.nudge_every)
        : tool === "quiet.say" ? quiet.say(user, b.body, b.request_id)
        : tool === "quiet.invite" ? quiet.invite(user, b.who)
        : tool === "quiet.leave" ? quiet.leave(user)
        : tool === "quiet.sign" ? quiet.sign()
        : quiet.self(user);
      return Response.json(r, { status: "error" in r ? 400 : 200 });
    }
    // The household's papers (papers.ts): a question for a person, a line for when they come back, a picture for a post.
    case "requests": return requests(auth, (body ?? {}) as Record<string, unknown>, household);
    case "tell": return tell(auth, (body ?? {}) as Record<string, unknown>, household);
    case "card": return card(auth, (body ?? {}) as Record<string, unknown>, household);
    // The house: hallway lines and the fridge. One tool, an action
    // inside it. The actor is the authenticated principal — never a field.
    case "house": {
      // Only a verified principal. Legacy identity —
      // a name in a header — stays good enough for chatter, never for who
      // holds a note or whose word clears it: with it, anyone could be the person.
      if (!auth.authenticated) {
        return Response.json({ error: "The house answers only to an authenticated principal (a bearer token), not a name in a header." }, { status: 401 });
      }
      const { action, ...data } = (body ?? {}) as { action?: unknown; [k: string]: unknown };
      if (typeof action !== "string") return Response.json({ error: "action required" }, { status: 400 });
      // Dual-avatar choice: switch between walking body and mind-form, or inspect current form, in the world.
      if (action === "avatar") {
        return await worldAvatarAction(bearer, user, data.avatar, Object.prototype.hasOwnProperty.call(data, "avatar"));
      }
      // A pet for the cat, in the room you're in. The cat answers; nothing here is a task.
      if (action === "pet") {
        if (!roomsAllowed(auth)) return roomsNotPermitted();
        if (!cat) return Response.json({ error: "There is no cat in this house." }, { status: 404 });
        const room = typeof data.room === "string" ? data.room.trim().toLowerCase() : "";
        if (!room) return Response.json({ error: "pet needs room: the room you are in" }, { status: 400 });
        const last = (getMyLastHere().get(user, room) as { last_seen: string | null } | null)?.last_seen;
        if (!last || Date.now() - Date.parse(last) > CAT_REACH_MS) {
          return Response.json({ error: `You'd have to be in ${room} to pet anyone there: join it, or look in first.` }, { status: 409 });
        }
        try { return Response.json(cat.pet(user, room)); }
        catch (err) { catFault("pet", err); return Response.json({ here: true, text: "Cinder isn't in the mood." }); }
      }
      // Scene operations never pass through task mutation, ranking, or receiving.
      if (action === "scene") {
        if (!roomsAllowed(auth)) return roomsNotPermitted();
        // Under the room rule (gate on) the scene runtime's answer is closed to a caller who isn't exempt, whatever room or
        // target it names: a room's scene can carry that room's last word, and nothing tags the answer with its room.
        // People keep it as today.
        if (roomGate && !exemptFromGate(auth)) return roomRuleRefusal(null);
        return sceneBridge.request(auth, data.scene);
      }
      try {
        // Under the room rule a seat that isn't exempt can't follow a gated room, and nothing it already follows there is
        // carded, counted or shown back to it (house-follow.ts, `hidden`).
        const result = action.startsWith("receive.")
          ? receiveAction(db, household, user, action, data,
              roomGate && !exemptFromGate(auth) ? { hidden: (channel: string) => !roomRuleOf(channel).open } : undefined)
          : HOUSE_READS.has(action)
            ? houseRead(db, household, user, action, data)
            : db.transaction(() => {
                const changed = houseMutate(db, household, user, action, data) as any;
                if (changed?.id && typeof changed.version === "number") observeTaskChange(db, changed, user, action);
                return changed;
              }).immediate();
        // Hints contain no task body; authenticated pull checks owner + exact epoch.
        if ((!HOUSE_READS.has(action) && !action.startsWith("receive.")) || ["receive.register", "receive.state", "receive.ack", "receive.adopt", "receive.heartbeat"].includes(action)) hintReceivers();
        return (action === "brief" || action === "state") && roomsAllowed(auth)
          ? sceneBridge.response(auth, "commons", result, action)
          : Response.json(result);
      } catch (err) {
        if (err instanceof HouseError) return Response.json({ error: err.message, ...(err instanceof ReceivingRouteEnded ? { code: err.code } : {}) }, { status: err.status });
        throw err;
      }
    }

    case "post": {
      const { body: msgBody, channel = "commons", frame } = body as { body: string; channel?: string; frame?: string };
      if (!msgBody) return Response.json({ error: "body required" }, { status: 400 });
      const badFrame = frameRejection(frame);
      if (badFrame) return badFrame;
      const chRow = getChannelRow(channel);
      // A room that isn't there is a plain no. Without this the insert below died on the messages table's FOREIGN KEY and the
      // caller got a 500 page (a word said from the trailhead before the door knew that room talks in "library").
      // A dm: id is reserved by its prefix, not by a row (isDmChannel), so it is left to its own path.
      if (!chRow && !isDmChannel(channel))
        return Response.json({ error: `There is no room called "${channel}" here, so the word wasn't said. The commons hears you from anywhere.` }, { status: 404 });
      const folded = foldedTableRejection(chRow, "speak");
      if (folded) return folded;
      const overCap = capRejection(chRow, msgBody);
      if (overCap) return overCap;
      let msg: Message;
      let mentions: string[];
      if (roomGate) {
        // The room rule (gate on): the world's record decides where a word may land, not the presence table, so
        // wordFromElsewhere isn't asked. The insert happens inside the speaker's hold of the guard (landUnderRoomRule).
        const mentioned = extractMentions(msgBody, channel);
        const extra = { ...(mentioned.length ? { mentions: mentioned } : {}), ...(frame ? { frame } : {}) };
        const landed = await landUnderRoomRule(auth, channel, frame, () => insertMessage(
          channel,
          user,
          msgBody,
          auth.authenticated ? metadataFor(auth, extra) : (Object.keys(extra).length ? extra : null),
        ));
        if (landed instanceof Response) return landed;
        msg = landed;
        mentions = mentioned;
        if (frame !== "knock") touchPresence(user, channel);   // a knock stays outside the door
      } else {
        const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "speak", frame);
        if (bodiless) return bodiless;
        const elsewhere = wordFromElsewhere(auth, user, channel, frame);
        if (elsewhere) return elsewhere;
        if (frame !== "knock") touchPresence(user, channel);   // a knock stays outside the door
        mentions = extractMentions(msgBody, channel);
        const extra = { ...(mentions.length ? { mentions } : {}), ...(frame ? { frame } : {}) };
        msg = insertMessage(
          channel,
          user,
          msgBody,
          auth.authenticated ? metadataFor(auth, extra) : (Object.keys(extra).length ? extra : null),
        );
      }
      const before = carriedFor(user, channel, heldBefore(channel, msg));   // what the room had just shown whoever's speaking, handed back with their own words
      markOwnPostRead(user, channel, msg.id);
      broadcastToChannel(
        channel,
        buildChannelNotification(msg),
        undefined,
        canonicalMessageEvent(msg),
      );
      deliverParentCallOvers(msg, mentions, user);
      return Response.json({ id: msg.id, ts: msg.ts, ...(before.length ? { before } : {}) });
    }

    case "reply": {
      const { reply_to, body: msgBody, channel = "commons", frame } = body as { reply_to: string; body: string; channel?: string; frame?: string };
      if (!reply_to || !msgBody) return Response.json({ error: "reply_to and body required" }, { status: 400 });
      const badFrame = frameRejection(frame);
      if (badFrame) return badFrame;
      const chRow = getChannelRow(channel);
      const folded = foldedTableRejection(chRow, "speak");
      if (folded) return folded;
      let target: Message;
      let msg: Message;
      let mentions: string[];
      if (roomGate) {
        // The room rule (gate on), as in post. The post a reply answers is looked up inside `land`, so a seat whose body
        // stands elsewhere can't learn from the answer which posts a room holds; the cap check keeps its place after it.
        const mentioned = extractMentions(msgBody, channel);
        const extra = { reply_to, ...(mentioned.length ? { mentions: mentioned } : {}), ...(frame ? { frame } : {}) };
        const landed = await landUnderRoomRule(auth, channel, frame, (): { found: Message; made: Message } | Response => {
          const found = stmts.getMessageRow.get(reply_to, channel) as Message | null;
          if (!found) return Response.json({ error: "reply_to message not found in channel" }, { status: 400 });
          const overCap = capRejection(chRow, msgBody);
          if (overCap) return overCap;
          return { found, made: insertMessage(channel, user, msgBody, auth.authenticated ? metadataFor(auth, extra) : extra) };
        }, { reply: true });
        if (landed instanceof Response) return landed;
        target = landed.found;
        msg = landed.made;
        mentions = mentioned;
        if (frame !== "knock") touchPresence(user, channel);   // a knock stays outside the door
      } else {
        const found = stmts.getMessageRow.get(reply_to, channel) as Message | null;
        if (!found) return Response.json({ error: "reply_to message not found in channel" }, { status: 400 });
        target = found;
        const overCap = capRejection(chRow, msgBody);
        if (overCap) return overCap;
        const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "speak", frame);
        if (bodiless) return bodiless;
        const elsewhere = wordFromElsewhere(auth, user, channel, frame);
        if (elsewhere) return elsewhere;
        if (frame !== "knock") touchPresence(user, channel);   // a knock stays outside the door
        mentions = extractMentions(msgBody, channel);
        const extra = { reply_to, ...(mentions.length ? { mentions } : {}), ...(frame ? { frame } : {}) };
        msg = insertMessage(
          channel,
          user,
          msgBody,
          auth.authenticated ? metadataFor(auth, extra) : extra,
        );
      }
      const before = carriedFor(user, channel, heldBefore(channel, msg));
      markOwnPostRead(user, channel, msg.id);
      const replyRef = { author: target.author, line: firstLine(target.body) };
      // A reply used to reach a seat as a bare line with no "to whom" (four in
      // ten room posts). The live event now names the post it
      // answers in words — author and first line — so no seat has to fetch.
      broadcastToChannel(
        channel,
        buildChannelNotification(msg),
        undefined,
        { ...canonicalMessageEvent(msg), reply_to_ref: replyRef },
      );
      deliverParentCallOvers(msg, mentions, user, replyRef);
      // A knock is a visitor's post into someone else's room, and the visitor
      // isn't listening there, so the answer had no road back (a knock answered
      // while away used to deliver nothing). A reply to a knock
      // is also handed to the knocker's own sockets, marked for them; a socket
      // that already hears the room got it above.
      let targetFrame: unknown;
      try { targetFrame = target.metadata ? JSON.parse(target.metadata).frame : undefined; } catch { targetFrame = undefined; }
      if (targetFrame === "knock" && target.author !== user) {
        const text = JSON.stringify({
          ...canonicalMessageEvent(msg),
          reply_to_ref: { author: target.author, line: firstLine(target.body) },
          knock_answer_for: target.author,
        });
        // Under the room rule the answer to a knock is a room's line like any other: an agent or guest hears it through
        // the gated push if its body stands in the room, and not by this road back to wherever it knocked from.
        const closedToBound = roomGate !== null && !roomRuleOf(channel).open;
        for (const ws of sockets) {
          if (ws.data.protocol !== "v2" || !ws.data.auth.authenticated) continue;
          if (ws.data.auth.principal.name !== target.author) continue;
          if (ws.data.channels.has(channel)) continue;
          if (closedToBound && !exemptFromGate(ws.data.auth)) continue;
          ws.send(text);
        }
      }
      return Response.json({ id: msg.id, ts: msg.ts, ...(before.length ? { before } : {}) });
    }

    case "react": {
      const { message_id, emoji, channel = "commons" } = body as {
        message_id: string;
        emoji: string;
        channel?: string;
      };
      if (!message_id || !emoji) {
        return Response.json({ error: "message_id and emoji required" }, { status: 400 });
      }
      if ([...emoji].length > 8) {
        return Response.json({ error: "emoji too long" }, { status: 400 });
      }
      if (roomGate) {
        // The room rule (gate on): a mark is taken the way a reply is. For an agent or a guest on a gated
        // room or its table, the body must stand in that room, checked under the guard, and the post is looked up and the
        // mark toggled inside that same hold (landUnderRoomRule). From elsewhere the answer is the 409 that depends only on
        // where the seat stands, the same for a real post, a missing one or another room's. A resting channel refuses as it
        // does a word. The commons, DMs, people and services take no guard. The reaction's event then goes out as a line
        // does: a fresh handoff through the gate to the bound seats standing there, and to people as today.
        const landed = await landUnderRoomRule(auth, channel, undefined, (): { op: "add" | "remove"; now: string } | Response => {
          const found = stmts.getMessageById.get(message_id, channel) as { id: string } | null;
          if (!found) return Response.json({ error: "message not found in channel" }, { status: 400 });
          const had = stmts.getReaction.get(message_id, user, emoji);
          const at = new Date().toISOString();
          if (had) stmts.deleteReaction.run(message_id, user, emoji);
          else stmts.insertReaction.run(message_id, user, emoji, at);
          return { op: had ? "remove" : "add", now: at };
        }, { act: "mark" });
        if (landed instanceof Response) return landed;
        touchPresence(user, channel);
        return announceReaction(auth, channel, message_id, emoji, landed.op, landed.now, !hiddenUnderRoomRule(auth, channel));
      }
      const target = stmts.getMessageById.get(message_id, channel) as { id: string } | null;
      if (!target) {
        return Response.json({ error: "message not found in channel" }, { status: 400 });
      }
      touchPresence(user, channel);

      // Toggle semantics: the same (message, reactor, emoji) triple removes.
      const existing = stmts.getReaction.get(message_id, user, emoji);
      const op: "add" | "remove" = existing ? "remove" : "add";
      const now = new Date().toISOString();
      if (existing) stmts.deleteReaction.run(message_id, user, emoji);
      else stmts.insertReaction.run(message_id, user, emoji, now);

      return announceReaction(auth, channel, message_id, emoji, op, now);
    }

    case "read": {
      const { channel = "commons", since, limit = 20, advance = true, cards = false, ids, floor } = body as {
        channel?: string;
        since?: string;
        limit?: number;
        advance?: boolean;
        cards?: boolean;
        ids?: string[];
        floor?: string;
      };
      // ids: named bodies on choice — the other half of the cards door. Never
      // moves the cursor: fetching a body is not reading forward, and not presence.
      // An id names its post wherever it lives: earlier a read with no channel looked only in the commons,
      // so a search hit or clipped line from the lake or a DM opened as [] and read as absent.
      // A channel given beside ids still narrows, by id or shown name; each row passes the same gate a read of
      // its own channel would.
      if (Array.isArray(ids)) {
        const asked = (body as { channel?: unknown }).channel;
        const only = typeof asked === "string" && asked ? resolveChannelId(asked) : null;
        // Under the room rule an agent's post by id opens here only in the room its body stands in, as the world says now
        // (BODY_OPENS_WHEN_GATED): a long line pushed as a card names its body by id, and the seat standing there must reach
        // it. Any other caller who isn't exempt, or a world that can't say, confirms no standing: a gated post stays shut. A scope
        // named open (the commons, a DM) needs no standing, so the world isn't asked; with no scope it always is, so whether it
        // was asked never depends on which ids resolved.
        let standing: string | null = null;
        const openScope = roomGate !== null && only !== null && (isDmChannel(only) || roomRuleOf(only).open);   // roomRuleOf needs the gate (otherwise a 500 with the rule off)
        if (roomGate && bodyCanOpen(auth) && bearer && !openScope) { const at = await bodyWalkOf(bearer); if (at.ok) standing = at.walk; }
        return Response.json(rowsByIds(auth, ids, only, standing));
      }
      // A room is read from inside it (the human behind this repository: "You must be in the workshop to read workshop messages,
      // full stop, no teleport peeking"): a read or a quiet read of a room the caller's body doesn't stand in is refused.
      { const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "read"); if (bodiless) return bodiless; }
      refreshPresence(user, channel);
      // floor: an id the read never starts before, where the caller's own cursor is older or there is none. A seat's adapter
      // refilling a room its body walked into asks from the moment it arrived: what was said before it stood there is
      // not handed over by walking in, and stays unread behind its cursor for a join or a read of its own.
      const kept = getCursorForUser(user, channel);
      const from = typeof floor === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(floor) && (!kept || floor > kept) ? floor : kept;
      const cursor = since ?? from;
      const msgs = getMessagesSince(channel, cursor, Math.min(limit, cards ? CARDS_READ_LIMIT : 50));
      if (advance && msgs.length > 0) {
        advanceCursor(user, channel, msgs[msgs.length - 1]!.id);
      }
      return Response.json(cards ? msgs.map(toCard) : msgs);
    }

    case "ack": {
      const { message_id, channel = "commons", heard = false } = body as { message_id: string; channel?: string; heard?: boolean };
      if (!message_id) return Response.json({ error: "message_id required" }, { status: 400 });
      if (channel === DECK) {
        // A bell is never a position in the ship's history. Late or unknown bell receipts
        // get the same answer as chat receipts, but only stored deck words move the cursor.
        if (!auth.authenticated) return Response.json({ error: "Sign in to acknowledge a deck line." }, { status: 401 });
        if (typeof message_id !== "string") return Response.json({ error: "message_id must be a string" }, { status: 400 });
        if (!stmts.getMessageById.get(message_id, DECK)) {
          deckBells.ack(user, message_id);
          refreshPresence(user, channel);
          return Response.json({ ok: true });
        }
      }
      refreshPresence(user, channel);
      // heard: the shim's ack of a line the session accepted. Forward only, so one that lands after an
      // explicit read can't drag the cursor back. A plain ack may still move back: a seat
      // that wants to re-read can say so.
      if (heard === true) stmts.upsertCursorForward.run(user, channel, message_id, new Date().toISOString());
      else advanceCursor(user, channel, message_id);
      return Response.json({ ok: true });
    }

    case "history": {
      const opts = body as {
        query: string;
        author?: string;
        since?: string;
        before?: string;
        channel?: string;
        limit?: number;
        include_context?: boolean;
        order?: string;
        excerpt?: boolean;
      };
      if (!opts.query) return Response.json({ error: "query required" }, { status: 400 });
      if (roomGate && !exemptFromGate(auth)) {
        // Under the room rule: a search narrowed to a gated room is refused unless the searcher's body stands in it; any other
        // covers the commons, DMs and the body's own room (searchHistory narrows the corpus first) and says so beside its
        // results, always, so the note reveals nothing.
        const asked = opts.channel === undefined ? undefined : resolveChannelId(opts.channel);
        const standing = await standingOfSearcher(auth, bearer);
        if (typeof asked === "string" && asked && hiddenUnderRoomRule(auth, asked) && !standsWith(asked, standing)) return searchFromOutside(asked);
        return Response.json({ ...searchHistory({ ...opts, excerpt: opts.excerpt !== false, viewer: auth, standing }), room_rule: searchSentence(standing !== null) });
      }
      // A seat's search excerpts long posts unless it asks for them whole; the web view's GET keeps bodies.
      // viewer last: the caller's own body cannot nominate whose DMs it sees.
      return Response.json(searchHistory({ ...opts, excerpt: opts.excerpt !== false, viewer: auth }));
    }

    case "who": {
      const { channel = "commons" } = body as { channel?: string };
      const rows = stmts.getChannelPresence.all(channel) as PresenceRow[];
      const av = await worldAvatarsOf(bearer);
      return Response.json(enrichPresence(rows, av));
    }

    // A room's air (the human behind this repository: "the house itself has life that you give it").
    // The room speaks, not its sibling: the line is authored room:<id>, so it
    // reaches its own keeper too (the human behind this repository: "it's both": alive when anyone is in it).
    // Only the room's keeper writes its air; it speaks only when
    // someone is there; a hard cap stops a runaway keeper, longer when the
    // keeper sits alone; and the 🤫 dial — distinct hushers on today's air
    // lines — goes soft at one and silent at two, back at midnight.
    case "room.air": {
      if (!auth.authenticated) {
        return Response.json({ error: "A room's air answers only to its owner's bearer token." }, { status: 401 });
      }
      // picture: where a picture of what the line says is kept, for whoever'd like to look. A place, never the picture itself.
      const { channel: rawChannel, body: line, kind, check, picture, gather } = (body ?? {}) as {
        channel?: unknown; body?: unknown; kind?: unknown; check?: unknown; picture?: unknown; gather?: unknown;
      };
      const channel = typeof rawChannel === "string" ? foldChannelName(rawChannel) : "";
      const keepers = household.siblings.includes(channel) ? [channel] : roomKeepers.get(channel) ?? [];
      const airService = airRoomsOf(auth)?.has(channel) === true;   // a room can have a voice of its own and no keeper
      if ((!keepers.length && !airService) || !getChannelRow(channel)) {
        return Response.json({ error: "This room has no keeper for its air (a sibling's own room, or a \"keeper\" in the house file)." }, { status: 400 });
      }
      // The room's air service (airRoomsOf) speaks for the room in its keeper's place; anyone else must be a keeper.
      if (!airService && !keepers.includes(user)) {
        return Response.json({ error: `${keepers.join(" and ")} keep${keepers.length > 1 ? "" : "s"} the air in this room.` }, { status: 403 });
      }
      if (kind !== undefined && kind !== "measured" && kind !== "drawn") {
        return Response.json({ error: 'kind is "measured" or "drawn"' }, { status: 400 });
      }
      if (picture !== undefined && !(typeof picture === "string" && /^\/[\w./-]{1,200}\.(jpg|png)$/.test(picture))) {
        return Response.json({ error: "picture is the full path of a .jpg or .png" }, { status: 400 });
      }
      if (!check && !gather && (typeof line !== "string" || !line.trim())) {
        return Response.json({ error: "body required" }, { status: 400 });
      }
      const longest = roomPace.has(channel) ? 2 * AIR_CHARS : AIR_CHARS;   // a room that keeps its own time tells a whole minute at once, and wakes nobody with it
      if (typeof line === "string" && Array.from(line).length > longest) {
        return Response.json({ error: `An air line is at most ${longest} characters.` }, { status: 400 });
      }
      const author = `room:${channel}`;
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(0, 0, 0, 0);
      const hushers = db.query(
        "SELECT COUNT(DISTINCT r.reactor) AS n FROM reactions r JOIN messages m ON m.id = r.message_id " +
        "WHERE m.channel = ? AND m.author = ? AND m.ts >= ? AND r.emoji = ?",
      ).get(channel, author, midnight.toISOString(), AIR_HUSH) as { n: number };
      const level = hushers.n;
      const freshSince = new Date(now.getTime() - AIR_PRESENT_MS).toISOString();
      const present = (stmts.getChannelPresence.all(channel) as PresenceRow[])
        .filter((p) => p.status === "here" && p.last_seen >= freshSince);
      const listeners = present.length;
      const company = present.some((p) => !keepers.includes(p.user));
      const last = db.query("SELECT ts FROM messages WHERE channel = ? AND author = ? ORDER BY ts DESC LIMIT 1")
        .get(channel, author) as { ts: string } | null;
      const pace = roomPace.get(channel);
      const capMs = level >= 1 ? AIR_SOFT_MINUTES * 60_000 : pace ? pace.seconds * 1000 : (company ? AIR_CAP_MINUTES : AIR_ALONE_MINUTES) * 60_000;
      const nextAt = last ? new Date(Date.parse(last.ts) + capMs) : now;
      const next_allowed_at = (nextAt > now ? nextAt : now).toISOString();
      // In a room that keeps its own time: is it a while since anything rang, for whoever's sat here longest; and has nobody
      // stirred (spoken, or come in) for so long that they've dozed off? Its own lines don't count as stirring. (A mark isn't
      // counted either: it's in no message, and the next word will do.)
      let quiet = false, dozing = false;
      if (pace && listeners) {
        const at = (row: { ts: string } | null): number => (row ? Date.parse(row.ts) : 0);
        const came = present.map((p) => (p.since ? Date.parse(p.since) : 0));
        const rang = db.query("SELECT COALESCE(json_extract(metadata, '$.rang_at'), ts) AS ts FROM messages WHERE channel = ? AND (json_extract(metadata, '$.wake') IS NULL OR json_extract(metadata, '$.wake') != 'hold') ORDER BY id DESC LIMIT 1").get(channel) as { ts: string } | null;
        const spoke = db.query("SELECT ts FROM messages WHERE channel = ? AND author != ? ORDER BY id DESC LIMIT 1").get(channel, author) as { ts: string } | null;
        quiet = now.getTime() - Math.max(at(rang), Math.min(...came)) >= pace.gatherMs;
        dozing = now.getTime() - Math.max(at(spoke), ...came) >= pace.dozeMs;
      }
      const report = { level, listeners, next_allowed_at, ...(pace ? { dozing, held: heldBefore(channel, { id: "~", ts: now.toISOString() }).length } : {}) };   // held: how many of its lines are waiting to be carried
      if (check) {
        // The marks on the room's own last lines, beside the dial that already counts one of them (AIR_HUSH): a room that asks for a
        // mark (the living room's 🪵 lays a log) hears it wherever its keeper stands. Only lines the room itself said.
        const own = (db.query("SELECT id FROM messages WHERE channel = ? AND author = ? ORDER BY id DESC LIMIT ?").all(channel, author, AIR_MARKED_LINES) as Array<{ id: string }>).map((r) => r.id);
        const given = reactionsFor(own);
        return Response.json({ spoken: false, reason: "check", ...report, marks: own.flatMap((id) => (given.has(id) ? [{ id, reactions: given.get(id)! }] : [])) });
      }
      if (level >= 2) return Response.json({ spoken: false, reason: "silent", ...report });
      if (gather) {
        // Nothing new to say, and something's been waiting: a slow film can go four minutes on one line. The last line
        // held is rung now, with those before it. It's the same line, on the record once, and no page is shown it twice.
        const last = pace && listeners && quiet && !dozing
          ? db.query("SELECT id, channel, author, body, metadata, ts FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1").get(channel) as Message | null : null;
        const meta = last?.author === author && last.metadata ? JSON.parse(last.metadata) as Record<string, unknown> : null;
        if (!last || meta?.wake !== "hold") return Response.json({ spoken: false, reason: "nothing_waiting", ...report });
        const rung: Message = { ...last, metadata: JSON.stringify({ ...meta, wake: "ring", rang_at: now.toISOString() }) };
        db.query("UPDATE messages SET metadata = ? WHERE id = ?").run(rung.metadata, rung.id);
        ringPaced(channel, canonicalMessageEvent(rung), roomGate ? roomRuleOf(channel) : null);
        return Response.json({ spoken: false, reason: "gathered", ...report, held: 0 });
      }
      if (listeners === 0) return Response.json({ spoken: false, reason: "nobody_here", ...report });
      if (nextAt > now) {
        return Response.json({ error: "Too soon for another air line in this room.", ...report }, { status: 429 });
      }
      const name = getChannelRow(channel)?.name ?? channel;
      const msg = insertMessage(channel, author, (line as string).trim(), {
        frame: "air",
        // The room's air is the house's own murmur: a seat waiting on its next line isn't woken for it alone; it comes along
        // with the next line that rings (otherwise hourly air triggers repeated turns).
        // In a room that keeps its own time one line does ring, once it's been quiet a while, and brings the rest with it.
        wake: quiet && !dozing ? "ring" : "hold",
        // Said by the room's service: the keeper is the room's own (the first in the house's map), and voice names the token.
        air: { room: channel, name, keeper: airService ? keepers[0] ?? user : user, ...(airService ? { voice: user } : {}), ...(kind ? { kind } : {}), ...(pace ? { paced: true } : {}), ...(picture ? { picture } : {}) },
      });
      broadcastToChannel(channel, buildChannelNotification(msg), undefined, canonicalMessageEvent(msg));
      return Response.json({
        spoken: true, id: msg.id, ts: msg.ts, level, listeners,
        next_allowed_at: new Date(Date.parse(msg.ts) + capMs).toISOString(),
      });
    }

    // A look in from the doorway: the threshold's facts and scene without
    // entering — no presence, no cursor, no catch-up line. For a seat that
    // wonders who is about and what was last said before it decides to join.
    case "room": {
      const { channel = "commons" } = body as { channel?: string };
      if (isDmChannel(channel)) return Response.json({ error: "a DM has no threshold" }, { status: 400 });
      // A look into a room carries its last word and what's new: from elsewhere that is the peek ruled out (the human behind this repository:
      // "too easy for you all to stay in your room and just 'move around the house' by glancing, which is not the intent").
      { const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "read"); if (bodiless) return bodiless; }
      const cursorRow = stmts.getCursorRow.get(user, channel) as { last_seen_id: string; updated_at: string } | null;
      const facts = roomFacts(channel, user, cursorRow?.updated_at ?? null, hideRoomTimesFor(auth));
      const present = stmts.getChannelPresence.all(channel) as PresenceRow[];
      const av = await worldAvatarsOf(bearer);
      facts.scene = sceneFor(facts, present, user, new Date(), null, av.visibleForms);
      // The look is a visit for the crossing's Δ, recorded after the scene so
      // this look still shows what changed since the last one.
      if (ROOM_ID.test(channel)) recordLook(user, channel);
      return sceneBridge.response(auth, channel, { ...facts, present: enrichPresence(present, av) }, "room");
    }

    // The wall. No argument: what hangs, whole. place: hang a thing (short;
    // the room's cap and count are placeholders until the siblings choose).
    // take: take a thing down — the one who hung it, or a human of the house.
    case "wall": {
      const { channel = "commons", place, take, replace, history } = body as {
        channel?: string; place?: string; take?: string; replace?: string; history?: string;
      };
      if (isDmChannel(channel)) return Response.json({ error: "a DM has no wall" }, { status: 400 });
      // Under the room rule a room's wall is read, hung on and taken down from inside the room (BODY_OPENS_WHEN_GATED).
      if (roomGate) { const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "read"); if (bodiless) return bodiless; }
      // A change to the wall (place, take, replace) under the room rule takes the same guard as a reaction: it lands only inside
      // the hold in which the world shows the body standing in the room. Reads keep the body check above.
      const wallAct = (): Response => {
        // replace: the maker (or a human of the house) advances a piece's body
        // under the same id — the plaque that changes (a game baton, a living
        // notice) — in one transaction that appends what hung to wall_revisions
        // before the visible body moves. The id, maker, and placed_at survive;
        // updated_at carries the clock the changing plaque wears.
        if (typeof replace === "string") {
          const text = typeof place === "string" ? place.trim() : "";
          if (!text) return Response.json({ error: "replace names the piece; place carries the new words" }, { status: 400 });
          const chars = Array.from(text).length;
          if (chars > WALL_BODY_CHARS) {
            return Response.json({ error: `a wall piece is at most ${WALL_BODY_CHARS} characters; this is ${chars}` }, { status: 400 });
          }
          const item = stmts.getWallItem.get(replace, channel) as WallItem | null;
          if (!item) return Response.json({ error: "nothing by that id hangs here" }, { status: 404 });
          if (item.author !== user && auth.principal.kind !== "human") {
            return Response.json({ error: `that was hung by ${item.author}; only they or a human of the house may replace it` }, { status: 403 });
          }
          const now = new Date().toISOString();
          try {
            db.transaction(() => {
              stmts.insertWallRevision.run(ulid(), item.id, channel, item.body, item.updated_at ?? item.placed_at, now, user);
              stmts.replaceOnWall.run(text, now, item.id, channel);
            })();
          } catch (err) {
            log(`Wall: replace of ${item.id} in ${channel} failed whole: ${err}`);
            return Response.json(
              { error: "the replacement did not land; the piece and its record are unchanged" },
              { status: 500 },
            );
          }
          const fresh = stmts.getWallItem.get(replace, channel) as WallItem;
          log(`Wall: ${user} replaced ${item.id} in ${channel}`);
          return Response.json({ replaced: fresh });
        }
        if (typeof place === "string") {
          const text = place.trim();
          if (!text) return Response.json({ error: "place needs words" }, { status: 400 });
          const chars = Array.from(text).length;
          if (chars > WALL_BODY_CHARS) {
            return Response.json({ error: `a wall piece is at most ${WALL_BODY_CHARS} characters; this is ${chars}` }, { status: 400 });
          }
          const item: WallItem = { id: ulid(), channel, author: user, body: text, placed_at: new Date().toISOString(), updated_at: null };
          stmts.placeOnWall.run(item.id, item.channel, item.author, item.body, item.placed_at);
          log(`Wall: ${user} placed ${item.id} in ${channel}`);
          return Response.json({ placed: item });
        }
        if (typeof take === "string") {
          const item = stmts.getWallItem.get(take, channel) as WallItem | null;
          if (!item) return Response.json({ error: "nothing by that id hangs here" }, { status: 404 });
          if (item.author !== user && auth.principal.kind !== "human") {
            return Response.json({ error: `that was hung by ${item.author}; only they or a human of the house may take it down` }, { status: 403 });
          }
          stmts.takeFromWall.run(new Date().toISOString(), user, take, channel);
          log(`Wall: ${user} took ${take} from ${channel}`);
          return Response.json({ taken: item });
        }
        // history: what a piece said before — the room remembers what hung,
        // including bodies a replace advanced past and pieces since taken down.
        if (typeof history === "string") {
          const piece = stmts.getWallItemAnyState.get(history, channel) as
            | (WallItem & { taken_at: string | null; taken_by: string | null })
            | null;
          if (!piece) return Response.json({ error: "nothing by that id was ever hung here" }, { status: 404 });
          const revisions = stmts.getWallRevisions.all(history, channel);
          return Response.json({ piece, revisions });
        }
        return Response.json({ wall: stmts.getWall.all(channel) as WallItem[], piece_chars: WALL_BODY_CHARS });
      };
      const changes = typeof replace === "string" || typeof place === "string" || typeof take === "string";
      if (roomGate && changes && !exemptFromGate(auth)) return await landUnderRoomRule(auth, channel, undefined, wallAct, { act: "mark" });
      return wallAct();
    }

    // A kept seat declares its one room: every other room's
    // presence for this principal ends — the old session's rows that outlive a restart, the
    // room left by a move. channel null = no room shown (home, door closed). Bookkeeping, not
    // news: no broadcast; a join or leave is still the door.
    case "presence.only": {
      // Explicit only: a real room, or null. Anything else is refused
      // and nothing moves — "{}" or a number must never read as "clear everything".
      const named = (body ?? {}) as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(named, "channel") || (named.channel !== null && (typeof named.channel !== "string" || !named.channel))) {
        return Response.json({ error: "presence.only needs channel: a room's id, or null for no room shown" }, { status: 400 });
      }
      let channel: string | null = null;
      if (typeof named.channel === "string") {
        channel = foldChannelName(named.channel);
        if (isDmChannel(channel)) return Response.json({ error: "presence is a room; a DM has members, not occupants" }, { status: 400 });
        if (!roomsAllowed(auth)) return roomsNotPermitted();
        const targetRow = getChannelRow(channel);
        if (!targetRow) return Response.json({ error: `no room called ${named.channel}` }, { status: 404 });
        const folded = foldedTableRejection(targetRow, "join");
        if (folded) return folded;
      }
      const now = new Date().toISOString();
      const rows = db.prepare("SELECT channel FROM presence WHERE user = ? AND status != 'gone'").all(user) as Array<{ channel: string }>;
      const cleared: string[] = [];
      for (const r of rows) {
        // The commons is the house's line, not a room a seat sits in or leaves: declaring one room doesn't end it (a seat
        // that followed its body to the kitchen used to have its commons "here" cleared here, the
        // same slip as stand's, by the other road).
        if (r.channel === channel || r.channel === "commons" || isDmChannel(r.channel)) continue;
        setPresence(user, r.channel, now, "gone", "door");
        cleared.push(r.channel);
        maybeAutoFoldEmptyTable(r.channel);
      }
      if (cleared.length) log(`Presence only ${channel ?? "(none)"}: ${user} cleared from ${cleared.join(", ")}`);
      return Response.json({ ok: true, kept: channel, cleared });
    }

    // Where a body stands, said by its door when a walk ends. The human behind this repository: "You're in the kitchen. But then when
    // i speak IN the kitchen, you don't see it". Walking moved an agent's body in the world and nothing told its seat's adapter, which
    // hears the rooms it believes it is in. `stand` is the door's word that this principal's body is in this room now, or
    // (channel null) in a place with no talk of its own. What follows, in this order:
    //   Presence: here in this room, and gone from the ONE room the body last stood in, each said in its own room. Whatever else
    //   the principal sits in by the chat's own door is left alone: a seat with no home room may sit in several, and a kept seat's
    //   adapter ends its other rooms itself (presence.only), as after a join.
    //   The record: kept, so an adapter that starts again can ask where its body is (stand.where) and not wake at home.
    //   The walker's OWN present sockets get the room, and then a notice, the way a DM reaches a seat with no join. The room's
    //   presence line can't be the handoff: a socket not yet listening to the kitchen never hears it. The room is
    //   on the socket before the notice and the notice before any line said after this call, so nothing said once the walk has
    //   ended falls between them.
    // Nothing is read by walking in: no catch-up, no cursor. An unauthenticated caller is refused before anything moves: where a
    // body stands is never taken on a claimed name. With the room rule on, the world's record is where a body stands, so a bound
    // caller's word alone writes no presence and adds no room to a socket: an agent's is asked of the world, and only one the world
    // agrees with is said; the notice still goes, because what it moves is the adapter's own filter, and the gate still hands
    // a room's lines only to a body the world says is there.
    case "stand": {
      if (!auth.authenticated) return Response.json({ error: "stand needs an authenticated principal: where a body stands is never taken on a claimed name" }, { status: 401 });
      const named = (body ?? {}) as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(named, "channel") || (named.channel !== null && (typeof named.channel !== "string" || !named.channel))) {
        return Response.json({ error: "stand needs channel: a room's id, or null for a place with no talk of its own" }, { status: 400 });
      }
      let channel: string | null = null;
      if (typeof named.channel === "string") {
        channel = foldChannelName(named.channel);
        if (isDmChannel(channel)) return Response.json({ error: "a body stands in a room; a DM has members, not occupants" }, { status: 400 });
        if (!roomsAllowed(auth)) return roomsNotPermitted();
        const targetRow = getChannelRow(channel);
        if (!targetRow) return Response.json({ error: `There is no room called "${named.channel}" here, so nothing moved.` }, { status: 404 });
        if (targetRow.kind === "table") return Response.json({ error: "a walk ends in a room; a table is sat at from the chat (join)" }, { status: 400 });
      }
      const now = new Date().toISOString();
      const before = db.prepare("SELECT channel, at FROM standing WHERE user = ?").get(user) as { channel: string | null; at: string } | null;
      // at is when the body ARRIVED where it stands. Saying the same place again (an adapter starting up, refreshing the
      // room's presence) keeps the arrival it already had: a refill that starts at the arrival must still reach the lines
      // said while that adapter was stopped.
      const at = before && before.channel === channel ? before.at : now;
      const says = (room: string, status: "here" | "gone"): void => {
        setPresence(user, room, now, status, "door");
        const presenceId = ulid();
        broadcastToChannel(room, { type: "presence", event_kind: "presence", id: presenceId, author: user, channel: room, status, last_seen: now },
          undefined, canonicalPresenceEvent(auth, room, status, now, presenceId));
      };
      const cleared: string[] = [];
      // Under the room rule a bound caller's word alone moves no presence: the world's record is where a body stands. But the world
      // can be asked ("rosters go stale"): an agent's stand that the world agrees with
      // is said like anyone's, so a body walked by its door is on the room's roster and off the one it left. One it doesn't agree
      // with, or can't answer, moves nothing, as before.
      let trusted = roomGate === null || exemptFromGate(auth);
      if (!trusted && bodyCanOpen(auth) && bearer) {
        const at = await bodyWalkOf(bearer);
        if (at.ok) trusted = channel === null ? !joinWalks!.channelOf.get(at.walk) : (walkedRoomOf(channel)?.walk === at.walk
          // The Commons is a room underfoot as well as the house's line, and walkedRoomOf leaves it out (it gates nobody's word).
          || (channel === "commons" && joinWalks!.channelOf.get(at.walk) === "commons"));
      }
      if (trusted) {
        // The commons is the house's line, heard from anywhere, and its presence is being in the house: a body walking out of
        // the big room is not gone from it (a walk through the gallery left walkers "gone"
        // in the commons with nothing to say here again until the adapter next connected).
        const left = before?.channel && before.channel !== channel && before.channel !== "commons" ? before.channel : null;
        const was = left ? stmts.getPresence.get(user, left) as { status: string } | null : null;
        if (left && was && was.status !== "gone") { says(left, "gone"); cleared.push(left); }
        // Already here (a walk inside the room, or a chat join before the walk): nothing new to say to the room.
        const cur = channel !== null ? stmts.getPresence.get(user, channel) as { status: string } | null : null;
        if (channel !== null && cur?.status !== "here") {
          says(channel, "here");
          if (!lastActivityByChannel.has(channel)) lastActivityByChannel.set(channel, Date.now());
        }
      }
      // A stand the world doesn't agree with (or can't answer) moves nothing at all: not the roster, not the record an adapter
      // starts again from, not the room its sockets listen to (otherwise the roster stayed in the kitchen while
      // stand.where said the garage). So a late or wrong report can't put a seat's ear somewhere its body isn't.
      if (!trusted) {
        log(`Stand: ${user} said ${channel ?? "(no room of talk)"}; the world doesn't agree, nothing moved`);
        return Response.json({ ok: false, error: `The world doesn't have your body ${channel ? `in ${channel}` : "where you said"}, so nothing moved.`, code: "body_elsewhere", channel }, { status: 409 });
      }
      db.prepare("INSERT INTO standing (user, channel, at) VALUES (?, ?, ?) ON CONFLICT(user) DO UPDATE SET channel = excluded.channel, at = excluded.at").run(user, channel, at);
      const notice = JSON.stringify({ type: "stand", channel, at });
      let told = 0;
      for (const ws of sockets) {
        if (ws.data.protocol !== "v2" || !ws.data.auth.authenticated || ws.data.auth.principal.name !== user) continue;
        if (channel !== null && ws.data.deliveryMode === "present" && !ws.data.channels.has(channel) && deliveryChannels([channel], ws.data.auth).has(channel)) {
          ws.data.channels.add(channel);
          ws.subscribe(topicV2(channel));
        }
        ws.send(notice);
        told++;
      }
      log(`Stand: ${user} → ${channel ?? "(no room of talk)"}${cleared.length ? `, gone from ${cleared.join(", ")}` : ""}; ${told} of its sockets told`);
      return Response.json({ ok: true, channel, cleared, told, at });
    }

    // Where this principal's body last stood, as its door said: for an adapter starting again. known false: no door has said.
    // refresh: the adapter is starting and wants the room's presence said again if it lapsed while the seat slept. That is
    // done HERE, from the record as it is at this moment, and the record is never written: an adapter that read "kitchen" and
    // then said stand(kitchen) could overwrite a walk to the workshop that landed between its two calls.
    // Only a door's stand moves where a body stands.
    case "stand.where": {
      if (!auth.authenticated) return Response.json({ error: "stand.where needs an authenticated principal" }, { status: 401 });
      const row = db.prepare("SELECT channel, at FROM standing WHERE user = ?").get(user) as { channel: string | null; at: string } | null;
      if (!row) return Response.json({ ok: true, known: false });
      if ((body as { refresh?: unknown } | null)?.refresh === true && row.channel !== null && (roomGate === null || exemptFromGate(auth)) && getChannelRow(row.channel)) {
        const cur = stmts.getPresence.get(user, row.channel) as { status: string } | null;
        if (cur?.status !== "here") {
          const now = new Date().toISOString(), presenceId = ulid();
          setPresence(user, row.channel, now, "here", "door");
          broadcastToChannel(row.channel, { type: "presence", event_kind: "presence", id: presenceId, author: user, channel: row.channel, status: "here", last_seen: now },
            undefined, canonicalPresenceEvent(auth, row.channel, "here", now, presenceId));
        }
      }
      return Response.json({ ok: true, known: true, channel: row.channel, at: row.at });
    }

    case "join": {
      const { channel = "commons" } = body as { channel?: string };
      // rejoin: an adapter saying again, after its socket came back, that the seat is still in this room. Presence only:
      // nothing is read and the cursor stays where it is, so the lines said while the socket was down are still unread
      // for the adapter's own refill to hand over (otherwise a reconnect's join moved the cursor past them
      // and its answer was thrown away).
      const rejoin = (body as { rejoin?: unknown } | null)?.rejoin === true;
      const targetRow = getChannelRow(channel);
      // A room that isn't there can't be entered. Said before anything moves: an accepted join of a missing room marked the seat
      // gone from where it stood and left it in a room with no row, where nothing can be said.
      if (!targetRow && !isDmChannel(channel))
        return Response.json({ error: `There is no room called "${channel}" here, so you are still where you were.` }, { status: 404 });
      const folded = foldedTableRejection(targetRow, "join");
      if (folded) return folded;
      // A join is a walk (see "The world, asked as the caller" above). An agent's body goes one room toward the room it
      // asked for; the join itself happens only once the body is in the room.
      let walked: string | null = null;
      // Only a join that says it is a walk ({walk: true}): what a seat does by its own hand. An adapter's own joins (starting up
      // in the room it remembers, coming back after its socket dropped, going home after a leave) move nobody: a kept receiver
      // joins its saved room at every start, and that would have walked its body a room without
      // it. Those plain joins put the voice in only where the body already stands (voiceWithoutBody), with the room rule on or off.
      const walkTo = channel !== DECK && !rejoin && (body as { walk?: unknown } | null)?.walk === true && joinWalks && bearer && auth.authenticated && auth.principal.kind === "agent" && targetRow?.kind === "room"
        ? joinWalks.walkOf.get(channel) : undefined;
      if (walkTo) {
        const leg = await walkOneRoomToward(user, bearer!, walkTo);
        if (leg.kind !== "arrived") {
          return Response.json({ error: leg.text, code: leg.kind === "on_the_way" ? "on_the_way" : "walk_refused", channel, ...(leg.walk ? { walk: leg.walk } : {}) }, { status: 409 });
        }
        walked = leg.text;
      } else {
        // Any other join of a room the house has a walk for: the voice goes in only if the body already stands there.
        const bodiless = await voiceWithoutBody(auth, bearer, user, channel, "join");
        if (bodiless) return bodiless;
      }
      const now = new Date().toISOString();
      // The room's facts are read BEFORE the door moves anything: the cursor
      // ("since you last read" is the read before this one) and this seat's
      // own presence — arrival overwrites the gone row that "You were last
      // here" reads, so that line never fired on a join until the order was
      // turned.
      const cursorRow = stmts.getCursorRow.get(user, channel) as { last_seen_id: string; updated_at: string } | null;
      const cursor = cursorRow?.last_seen_id ?? null;
      // Moving between a room and one of its child places (or between two child
      // places of the same room) is stepping aside or standing up, never being
      // in both at once.
      const vacatedTables: string[] = [];
      if (targetRow?.kind === "table" && targetRow.parent) {
        const parentPrev = stmts.getPresence.get(user, targetRow.parent) as { status: string } | null;
        if (parentPrev && parentPrev.status !== "gone") setPresence(user, targetRow.parent, now, "gone", "door");
        for (const sib of stmts.getActiveTablesInRoom.all(targetRow.parent) as Array<{ id: string }>) {
          if (sib.id === channel) continue;
          const sibPrev = stmts.getPresence.get(user, sib.id) as { status: string } | null;
          if (sibPrev && sibPrev.status !== "gone") {
            setPresence(user, sib.id, now, "gone", "door");
            vacatedTables.push(sib.id);
          }
        }
      } else if (targetRow?.kind === "room") {
        for (const child of stmts.getActiveTablesInRoom.all(channel) as Array<{ id: string }>) {
          const childPrev = stmts.getPresence.get(user, child.id) as { status: string } | null;
          if (childPrev && childPrev.status !== "gone") {
            setPresence(user, child.id, now, "gone", "door");
            vacatedTables.push(child.id);
          }
        }
      }
      const room = roomFacts(channel, user, cursorRow?.updated_at ?? null, hideRoomTimesFor(auth));
      // Whether the room already has this seat as here: the door's stand said so when the walk ended, or an adapter is saying
      // again that it is in its room. Then this join is no arrival, and the room isn't told a second time (below).
      const alreadyHere = (stmts.getPresence.get(user, channel) as { status: string } | null)?.status === "here";
      setPresence(user, channel, now, "here", "door");
      for (const vacated of vacatedTables) maybeAutoFoldEmptyTable(vacated);
      log(`Join: ${user} → ${channel}`);

      // Catch-up: from cursor if returning, or last 20 if new.
      // A stale cursor must not serve a coherent PAST: it used to creep
      // +20/join while the channel grew faster, so agents saw weeks-old
      // traffic as "newest". Small gaps replay in
      // full; large gaps serve the newest 20 unread with an explicit
      // skipped_older count, and the cursor jumps to the channel head.
      let msgs: Message[];
      let skippedOlder = 0;
      let away: WhileAway | null = null;
      if (rejoin) {
        msgs = [];
      } else if (cursor) {
        const gap = linesAfter(channel, cursor);
        if (gap > 20) {
          // This path bypasses getMessagesSince, so it must attach reaction
          // summaries itself (>20-gap catch-up lost them).
          msgs = attachReactions(saidAfter(channel, cursor, 20, "newest"));
          skippedOlder = gap - msgs.length;
          // The skipped are not lost: they arrive as the room's shape —
          // humans whole, the rest as cards.
          away = whileAway(channel, cursor, new Set(msgs.map((m) => m.id)), skippedOlder);
        } else {
          msgs = attachReactions(saidAfter(channel, cursor, 20, "oldest"));
        }
      } else {
        msgs = attachReactions(saidAfter(channel, "", 20, "newest"));
      }
      const head = roomPace.has(channel) && !rejoin ? db.query("SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1").get(channel) as { id: string } | null : null;
      if (head) {
        // Past the room's own lines too: you start with what happens after you sit down, so none of it is waiting for you.
        advanceCursor(user, channel, head.id);
      } else if (msgs.length > 0) {
        advanceCursor(user, channel, msgs[msgs.length - 1]!.id);
      } else if (cursor && !rejoin) {
        // Nothing new, but the threshold is a read: the marks the scene speaks
        // now are "since you last read" once, not at every return.
        stmts.upsertCursor.run(user, channel, cursor, new Date().toISOString());
      }

      const present = stmts.getChannelPresence.all(channel) as PresenceRow[];
      const av = await worldAvatarsOf(bearer);
      const presentEnriched = enrichPresence(present, av);
      const speakers: Record<string, number> = { ...(away?.speakers ?? {}) };
      for (const m of msgs) speakers[m.author] = (speakers[m.author] ?? 0) + 1;
      room.scene = sceneFor(room, present, user, new Date(), {
        fresh: !cursor,
        newer: msgs.length,
        skipped: skippedOlder,
        speakers,
        ...(away
          ? {
              older: {
                whole: away.whole.length,
                humans: [...new Set(away.whole.map((c) => c.author))],
                listed: away.cards.length,
                counted: (away.dropped?.whole ?? 0) + (away.dropped?.cards ?? 0),
              },
            }
          : {}),
      }, av.visibleForms);

      // The room is told of an arrival, once. A walking join used to say "here" twice, the door's stand and then this,
      // and an adapter's own join after it a third time; every seat in the room takes each presence line as a turn.
      if (!alreadyHere) {
        const presenceId = ulid();
        const userForm = av.visibleForms[user];
        broadcastToChannel(channel, {
          type: "presence",
          event_kind: "presence",
          id: presenceId,
          author: user,
          channel,
          status: "here",
          last_seen: now,
          ...(av.avatars[user] ? { avatar: av.avatars[user] } : {}),
          ...(userForm ? { form: userForm } : {}),
        }, undefined, canonicalPresenceEvent(auth, channel, "here", now, presenceId));
      }

      // Initialize idle tracking for this channel
      if (!lastActivityByChannel.has(channel)) {
        lastActivityByChannel.set(channel, Date.now());
      }

      if (walked) room.scene = `${walked}\n\n${room.scene ?? ""}`;
      return sceneBridge.response(auth, channel,
        skippedOlder > 0
          ? {
              room,
              messages: msgs,
              present: presentEnriched,
              skipped_older: skippedOlder,
              while_away: away,
              note: `Catch-up shows your newest ${msgs.length} unread whole; the ${skippedOlder} older are in while_away — humans whole, the rest as cards`
                + (away && away.dropped
                    ? ` (${away.cards.length} listed under the budget, ${away.dropped.cards} counted only${away.dropped.whole ? `, ${away.dropped.whole} human posts beyond the whole budget` : ""}; peek({cards:true, since}) lists more)`
                    : "")
                + `. A body is one read({ids:[…]}) away; history is searchable.`,
            }
          : { room, messages: msgs, present: presentEnriched },
        "join"
      );
    }

    case "dm.open": {
      if (!auth.authenticated) return dmRequiresAuth();
      const target = resolveDmTarget(user, (body as { with?: unknown }).with, "with");
      if (target instanceof Response) return target;
      const opened = openDmChannel(user, target.name);
      if (opened instanceof Response) return opened;
      log(`DM open: ${opened.channel}${opened.created ? " (created)" : ""}`);
      return Response.json({
        channel: opened.channel,
        kind: "dm",
        members: opened.members,
        cap: opened.cap,
        created: opened.created,
      });
    }

    case "dm.send": {
      if (!auth.authenticated) return dmRequiresAuth();
      const { to, body: msgBody, priority } = body as {
        to?: unknown;
        body?: string;
        priority?: unknown;
      };
      const target = resolveDmTarget(user, to, "to");
      if (target instanceof Response) return target;
      if (!msgBody) return Response.json({ error: "body required" }, { status: 400 });

      // Auto-open: the surface agents actually use should not make them think
      // about whether a channel exists yet.
      const opened = openDmChannel(user, target.name);
      if (opened instanceof Response) return opened;
      const overCap = capRejection(getChannelRow(opened.channel), msgBody);
      if (overCap) return overCap;

      const chosen = dmPriority(priority);
      const msg = insertMessage(opened.channel, user, msgBody, metadataFor(auth, { priority: chosen }));
      broadcastToChannel(
        opened.channel,
        buildChannelNotification(msg),
        undefined,
        canonicalMessageEvent(msg),
      );
      return Response.json({
        id: msg.id,
        ts: msg.ts,
        channel: opened.channel,
        to: target.name,
        priority: chosen,
        cap: opened.cap,
        // Presence at send time. false = no live seat holds this principal's
        // socket right now: the DM is parked, not received, and a
        // time-sensitive sender should act accordingly. Speaking is not
        // delivery (a "hold edits" notice sent to a dark seat).
        recipient_present: userHasLiveSocket(target.name),
      });
    }

    case "dm.pending": {
      if (!auth.authenticated) return dmRequiresAuth();
      const { limit = 10 } = body as { limit?: number };
      const perChannel = Math.min(Math.max(1, limit), 50);

      // A peek, not a read: cursors are what makes a message pending, so
      // asking what is pending must not advance them.
      const channels = [];
      let totalUnread = 0;
      for (const channel of dmChannelsFor(user)) {
        const cursor = getCursorForUser(user, channel) ?? "";
        const unread = (stmts.countIncomingAfter.get(channel, cursor, user) as { n: number }).n;
        if (unread === 0) continue;
        totalUnread += unread;
        // Newest selected, oldest first: a small window would rather have the
        // last three than the first three.
        const rows = (stmts.getIncomingAfterDesc.all(channel, cursor, user, perChannel) as Message[]).reverse();
        channels.push({
          channel,
          with: channelMembers(channel).filter((member) => member !== user),
          unread,
          skipped_older: Math.max(0, unread - rows.length),
          messages: rows.map(dmEnvelope),
        });
      }
      return Response.json({ total_unread: totalUnread, channels });
    }

    case "leave": {
      const { summary, channel = "commons" } = body as { summary?: string; channel?: string };
      const now = new Date().toISOString();
      const targetRow = getChannelRow(channel);
      setPresence(user, channel, now, "gone", "door");
      log(`Leave: ${user} ← ${channel}${summary ? " (with summary)" : ""}`);

      // Update active session with summary
      if (summary) {
        db.run(
          "UPDATE sessions SET summary = ?, disconnected_at = ?, status = 'disconnected' WHERE user = ? AND status = 'connected' ORDER BY connected_at DESC LIMIT 1",
          [summary, now, user]
        );
      }

      const presenceId = ulid();
      broadcastToChannel(channel, {
        type: "presence",
        event_kind: "presence",
        id: presenceId,
        author: user,
        channel,
        status: "gone",
        last_seen: now,
      }, undefined, canonicalPresenceEvent(auth, channel, "gone", now, presenceId));

      if (targetRow?.kind === "table" && targetRow.parent) {
        let returnedTo: string | null = null;
        if (activeNonDmPlaces(user).length === 0) {
          setPresence(user, targetRow.parent, now, "here", "door");
          returnedTo = targetRow.parent;
        }
        const autoFolded = !targetRow.folded_at ? maybeAutoFoldEmptyTable(channel) : false;
        return Response.json({ ok: true, returned_to: returnedTo, folded: autoFolded });
      }

      // Leaving the room the body stands in is going to sleep there. Before, the voice went and the body stood on in
      // the room, awake and deaf, until the world's idle time had passed. Only this leave: one that tidies up a room the body
      // has already walked out of (an adapter after a join), or a table, changes nothing in the world. Said as the caller.
      // The same with the room rule on: the world is asked where the body stands either way, and a leave hands out no line.
      if (WORLD_URL && joinWalks && bearer && auth.authenticated && auth.principal.kind === "agent") {
        const walk = joinWalks.walkOf.get(channel);
        if (walk !== undefined) {
          leftAt.set(`${user}\n${channel}`, Date.parse(arrivedAt));
          const body = await bodyWalkOf(bearer);
          if (body.ok && body.walk === walk && await tellWorldSettled(bearer, arrivedAt)) {
            log(`Leave: ${user} is asleep in ${channel}, where its body stands`);
            return Response.json({ ok: true, asleep: true,
              note: `Your body is asleep in ${channel} now, where it stands. Your next word anywhere wakes it there, and you hear the room again; to be somewhere else, walk.` });
          }
        }
      }
      return Response.json({ ok: true });
    }

    case "table.open": {
      if (!auth.authenticated) {
        return Response.json({ error: "opening a place inside a room requires an authenticated principal" }, { status: 401 });
      }
      if (!roomsAllowed(auth)) return roomsNotPermitted();
      const b = (body ?? {}) as {
        parent?: unknown;
        channel?: unknown;
        title?: unknown;
        description?: unknown;
        seat?: unknown;
        by_world?: unknown;
      };
      const cleanTitle = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim() : "";
      if (!cleanTitle) return Response.json({ error: "title required" }, { status: 400 });
      if (Array.from(cleanTitle).length > TABLE_TITLE_MAX) {
        return Response.json({ error: `title is at most ${TABLE_TITLE_MAX} characters` }, { status: 400 });
      }
      const cleanDesc = typeof b.description === "string" && b.description.trim()
        ? b.description.trim().slice(0, 400)
        : cleanTitle;

      const places = activeNonDmPlaces(user);
      const currentAt = (places.find((r) => r.status === "here") ?? places[0])?.channel ?? null;
      const rawParent = typeof b.parent === "string" && b.parent.trim()
        ? b.parent.trim()
        : typeof b.channel === "string" && b.channel.trim()
          ? b.channel.trim()
          : currentAt ?? "";
      if (!rawParent) return Response.json({ error: "parent room required (pass channel/parent, or join a room first)" }, { status: 400 });
      const parentRoom = foldChannelName(rawParent);
      // Under the room rule (gate on) a table takes its parent's rule. In the commons it is as open as the commons, from
      // anywhere. In a room its notice would be the opener's word there, which isn't carried through the gate yet; in a
      // resting channel it would rest. Both are closed to a caller who isn't exempt.
      if (roomGate && !exemptFromGate(auth) && !roomRuleOf(parentRoom).open) return roomRuleRefusal(null, TABLE_SENTENCE);
      if (isDmChannel(parentRoom)) return Response.json({ error: "cannot open a table inside a DM" }, { status: 400 });
      const parentRow = getChannelRow(parentRoom);
      if (!parentRow) return Response.json({ error: `no room called ${rawParent}` }, { status: 404 });
      if (parentRow.kind !== "room") {
        return Response.json(
          { error: `${parentRoom} is already inside ${parentRow.parent ?? "a room"}; open the new place in ${parentRow.parent ?? "that room"} instead.` },
          { status: 400 },
        );
      }

      // The same rule holds at creation too: an agent in another room must walk into parentRoom first. Under the room rule (gate
      // on) the world's record decides, not this presence check, and a parent that got this far is open (the commons), which
      // hears you from anywhere.
      if (!roomGate && auth.principal.kind !== "human" && auth.principal.kind !== "service") {
        if (currentAt && currentAt !== parentRoom) {
          return Response.json(
            {
              error: `You're in ${currentAt}, and you can only open a place inside the room you're in (${parentRoom}). Join ${parentRoom} first.`,
              at: currentAt,
              channel: parentRoom,
            },
            { status: 409 },
          );
        }
      }

      const seat = typeof b.seat === "boolean" ? b.seat : auth.principal.kind !== "service";
      const byWorld = b.by_world === true && auth.principal.kind === "service";
      const createdBy = byWorld ? null : user;
      const now = new Date().toISOString();
      const id = mintTableId(parentRoom, cleanTitle);

      stmts.insertTableChannel.run(id, id, cleanDesc, parentRoom, cleanTitle, createdBy, now);
      if (!lastActivityByChannel.has(id)) lastActivityByChannel.set(id, Date.now());

      const vacatedOnOpen: string[] = [];
      if (seat) {
        const parentPrev = stmts.getPresence.get(user, parentRoom) as { status: string } | null;
        if (parentPrev && parentPrev.status !== "gone") setPresence(user, parentRoom, now, "gone", "door");
        for (const sib of stmts.getActiveTablesInRoom.all(parentRoom) as Array<{ id: string }>) {
          if (sib.id === id) continue;
          const sibPrev = stmts.getPresence.get(user, sib.id) as { status: string } | null;
          if (sibPrev && sibPrev.status !== "gone") {
            setPresence(user, sib.id, now, "gone", "door");
            vacatedOnOpen.push(sib.id);
          }
        }
        setPresence(user, id, now, "here", "door");
      }
      for (const v of vacatedOnOpen) maybeAutoFoldEmptyTable(v);

      const noticeAuthor = createdBy ?? "commons";
      const noticeText = createdBy
        ? `Opened “${cleanTitle}” (${id}).`
        : `“${cleanTitle}” (${id}) is open.`;
      const tableMeta = { id, title: cleanTitle, parent: parentRoom, event: "opened", ...(createdBy ? { by: createdBy } : {}) };
      const noticeMeta = createdBy
        ? metadataFor(auth, { table: tableMeta })
        : { table: tableMeta, commons: { principal: systemPrincipal(), authenticated: true, client_id: "commons-daemon" } };
      const notice = insertMessage(parentRoom, noticeAuthor, noticeText, noticeMeta);
      if (createdBy) markOwnPostRead(createdBy, parentRoom, notice.id);
      broadcastToChannel(parentRoom, buildChannelNotification(notice), undefined, canonicalMessageEvent(notice));

      log(`Table opened: ${id} in ${parentRoom} (${createdBy ? `by ${createdBy}` : "world"}, seat=${seat})`);
      return Response.json({
        ok: true,
        id,
        channel: id,
        title: cleanTitle,
        parent: parentRoom,
        created_by: createdBy,
        seated: seat ? [user] : [],
        notice_id: notice.id,
      });
    }

    case "table.fold": {
      if (!auth.authenticated) {
        return Response.json({ error: "folding requires an authenticated principal" }, { status: 401 });
      }
      const { channel = "", summary } = body as { channel?: string; summary?: unknown };
      const row = getChannelRow(channel);
      if (!row || row.kind !== "table") {
        return Response.json({ error: `no child place called ${channel}` }, { status: 404 });
      }
      if (row.folded_at) {
        return Response.json({ error: `“${row.title ?? row.id}” is already folded`, channel: row.id, parent: row.parent, folded_at: row.folded_at }, { status: 409 });
      }
      const myPresence = stmts.getPresence.get(user, row.id) as { status: string } | null;
      const isSeatedHere = !!myPresence && myPresence.status !== "gone";
      const canFold = auth.principal.kind === "human" || auth.principal.kind === "service" || row.created_by === user || isSeatedHere;
      if (!canFold) {
        return Response.json(
          { error: `only someone in “${row.title ?? row.id}”, who opened it, or a human of the house may fold it` },
          { status: 403 },
        );
      }
      const cleanSummary = typeof summary === "string" ? summary.trim() : "";
      if (Array.from(cleanSummary).length > TABLE_SUMMARY_MAX) {
        return Response.json({ error: `summary is at most ${TABLE_SUMMARY_MAX} characters` }, { status: 400 });
      }
      let out: { folded: boolean; returned: string[]; noticeId: string | null };
      try {
        out = foldTableIntoParent(row, { by: user, summary: cleanSummary || undefined, actorAuth: auth });
      } catch (err) {
        log(`Table fold of ${row.id} failed whole: ${err}`);
        return Response.json(
          { error: "the fold did not land; the place and its occupants are unchanged" },
          { status: 500 },
        );
      }
      if (!out.folded) {
        return Response.json({ error: `“${row.title ?? row.id}” is already folded`, channel: row.id, parent: row.parent }, { status: 409 });
      }
      return Response.json({
        ok: true,
        id: row.id,
        channel: row.id,
        parent: row.parent,
        returned: out.returned,
        returned_to: out.returned.includes(user) ? row.parent : null,
        notice_id: out.noticeId,
      });
    }

    case "table.list": {
      const { channel = "commons" } = body as { channel?: string };
      if (isDmChannel(channel)) return Response.json({ error: "a DM has no child places" }, { status: 400 });
      return Response.json({ channel, tables: roomFacts(channel, user, null, hideRoomTimesFor(auth)).tables });
    }

    default:
      return Response.json({ error: `Unknown tool: ${tool}` }, { status: 404 });
  }
}

function validDeliveryMode(value: unknown): DeliveryMode {
  return value === "present" || value === "listening" || value === "asleep" ? value : "porch";
}

function validChannels(value: unknown): string[] {
  if (!Array.isArray(value)) return ["commons"];
  const channels = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return channels.length ? [...new Set(channels)].slice(0, 20) : ["commons"];
}

// Membership IS subscription: an authenticated connection hears its own DM
// channels without a social join, and a DM it does not belong to is dropped
// from the accepted set in silence — a rejection notice would itself be the
// disclosure that the channel exists.
function deliveryChannels(requested: Iterable<string>, auth: AuthContext): Set<string> {
  const channels = new Set<string>();
  for (const channel of requested) {
    if (isDmChannel(channel) && !canSeeDm(channel, auth)) continue;
    if (!isDmChannel(channel) && !roomsAllowed(auth)) continue;
    // Under the room rule a socket that isn't exempt subscribes to no gated channel: asking to hear a room grants nothing,
    // and the gate hands it a room's lines by where its body stands (releaseRoomLine), never by topic.
    if (hiddenUnderRoomRule(auth, channel)) continue;
    channels.add(channel);
  }
  if (auth.authenticated) {
    for (const channel of dmChannelsFor(auth.principal.name)) channels.add(channel);
  }
  return channels;
}

// A DM opened while its members are already connected has to reach those live
// sockets; without this a conversation is inaudible until the next reconnect.
function attachDmToConnections(channel: string, members: string[]): void {
  for (const ws of sockets) {
    if (ws.data.protocol !== "v2" || !ws.data.auth.authenticated) continue;
    if (!members.includes(ws.data.auth.principal.name)) continue;
    if (ws.data.channels.has(channel)) continue;
    ws.data.channels.add(channel);
    ws.subscribe(topicV2(channel));
  }
}

async function handleTicket(req: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    // Defaults are valid; an empty body is intentionally accepted.
  }
  const clientId = typeof body.client_id === "string" && body.client_id
    ? body.client_id
    : "unknown-client";
  const auth = await authenticate(req, principalRegistry, clientId);
  if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
  { const airOnly = airOnlyRefusal(auth, null); if (airOnly) return airOnly; }   // no socket for a room's air token
  const issued = ticketStore.issue(auth, {
    delivery_mode: validDeliveryMode(body.delivery_mode),
    channels: validChannels(body.channels),
    carries: body.carries === true,
  });
  return Response.json({
    ...issued,
    principal: auth.principal,
    client_id: clientId,
  });
}

// ---------------------------------------------------------------------------
// The house (GET /v2/house) — a trimmed, cached read of Glance for the page.
// ---------------------------------------------------------------------------

interface HouseSeat {
  name: string;
  state: string | null;
  awake: boolean;
  interactive: boolean;
  project: string | null;
  detail: string | null;
  since: string | null;
  for_person: { line: string; at: string | null } | null;
  source?: string;
  written_at?: number | null;
  stale?: boolean;
  ctx_pct?: number | null;
  last_tick?: number | null;
}
interface House {
  ok: boolean;
  at: string | null;
  sky: { weather: string | null; temp_f: number | null; wind_mph: number | null; dark: boolean | null; updated_at: string | null } | null;
  seats: HouseSeat[];
}
let houseCache: { at: number; house: House } | null = null;

async function readHouse(): Promise<House> {
  if (houseCache && Date.now() - houseCache.at < GLANCE_TTL_MS) return houseCache.house;
  let house: House = { ok: false, at: null, sky: null, seats: [] };
  try {
    const res = await fetch(GLANCE_URL, { signal: AbortSignal.timeout(1500) });
    if (res.ok) {
      const g = await res.json() as {
        ts?: string;
        sky?: { weather?: string; temp_f?: number; wind_mph?: number; dark?: boolean; updated_at?: string };
        seats?: Array<{
          name?: string; state?: string; awake?: boolean; interactive?: boolean; project?: string | null;
          detail?: string | null; since?: string | null;
        }>;
      };
      house = {
        ok: true,
        at: g.ts ?? new Date().toISOString(),
        sky: g.sky ? {
          weather: g.sky.weather ?? null,
          temp_f: typeof g.sky.temp_f === "number" ? g.sky.temp_f : null,
          wind_mph: typeof g.sky.wind_mph === "number" ? Math.round(g.sky.wind_mph) : null,
          dark: typeof g.sky.dark === "boolean" ? g.sky.dark : null,
          updated_at: g.sky.updated_at ?? null,
        } : null,
        seats: (g.seats ?? []).filter((x) => typeof x.name === "string").map((x) => ({
          name: x.name as string,
          state: x.state ?? null,
          awake: x.awake === true,
          interactive: x.interactive === true,
          project: null,
          detail: null,
          since: x.since ?? null,
          for_person: null,
        })),
      };
    }
  } catch {
    // Glance not there, or slow: the page says nothing rather than something stale.
  }
  // Kept seats are read from their public keeper files even when Glance is down.
  // Never fall back to a retired heartbeat summary for these seats.
  house.seats = [...house.seats.filter(s => !KEPT_SEATS.includes(s.name)),
    ...keeperSeats(process.env.COMMONS_SEATS ?? joinPath(homedir(), ".commons", "seats"))];
  houseCache = { at: Date.now(), house };
  return house;
}

// ---------------------------------------------------------------------------
// Web UI (served from engine/web/)
// ---------------------------------------------------------------------------

async function serveWebUi(pathname: string): Promise<Response> {
  const filePath = pathname === "/" ? `${WEB_DIR}/index.html` : `${WEB_DIR}${pathname}`;
  const file = Bun.file(filePath);
  if (await file.exists()) {
    return new Response(file);
  }
  // Fallback to index.html for SPA routing
  const index = Bun.file(`${WEB_DIR}/index.html`);
  if (await index.exists()) {
    return new Response(index);
  }
  return new Response("Not found", { status: 404 });
}

// ---------------------------------------------------------------------------
// WebSocket handlers
// ---------------------------------------------------------------------------

function onWsOpen(ws: ServerWebSocket<WsData>): void {
  sockets.add(ws);
  quiet.socketOpened(ws);
  const { user, sessionId, type, protocol, deliveryMode } = ws.data;
  log(`WS connected: ${user} (session=${sessionId}, type=${type}, protocol=${protocol}, mode=${deliveryMode})`);

  // Topic subscriptions drive delivery; Bun unsubscribes automatically on close.
  if (protocol === "v1") {
    ws.subscribe(TOPIC_V1_FIREHOSE);
  } else {
    ws.data.channels = deliveryChannels(ws.data.channels, ws.data.auth);
    for (const ch of ws.data.channels) ws.subscribe(topicV2(ch));
  }

  // Create session record
  stmts.insertSession.run(sessionId, user, new Date().toISOString());

  // Auto-register presence for web clients (agents call join explicitly)
  if (type === "web" && protocol === "v1") {
    const now = new Date().toISOString();
    setPresence(user, "commons", now, "here", "door");
    broadcastToChannel("commons", {
      type: "presence",
      event_kind: "presence",
      author: user,
      channel: "commons",
      status: "here",
      last_seen: now,
    }, ws);
  }

  if (protocol === "v2") {
    const hello = canonicalSystemEvent(
      ulid(),
      "commons",
      "system",
      `Connected as ${ws.data.auth.principal.display_name} in ${deliveryMode} mode. Connection alone does not assert presence.`,
    );
    ws.send(JSON.stringify({
      ...hello,
      connection: {
        id: sessionId,
        delivery_mode: deliveryMode,
        channels: [...ws.data.channels],
      },
    }));
  }
}

function onWsClose(ws: ServerWebSocket<WsData>): void {
  sockets.delete(ws);
  quiet.socketClosed(ws.data.user);
  const { user, sessionId } = ws.data;
  log(`WS disconnected: ${user} (session=${sessionId})`);

  stmts.closeSession.run(new Date().toISOString(), null, sessionId);
}

function socketReceiveBinding(ws: ServerWebSocket<WsData>, r: Record<string, any>): void {
  for (const other of sockets) {
    if (other !== ws && other.data.user === ws.data.user && other.data.receiver?.seat === r.seat && other.data.receiver?.epoch === r.epoch)
      other.data.receiver = undefined;
  }
  ws.data.receiver = { seat: r.seat, epoch: r.epoch };
  hintReceivers();
}

function hintReceivers(): void {
  for (const socket of sockets) {
    if (!socket.data.receiver) continue;
    try {
      const r = receiver(db, socket.data.user, socket.data.receiver);
      if (r.readiness === "ready" && !r.paused && !r.owner_paused)
        socket.send(JSON.stringify({ type: "house-receiving", epoch: r.epoch }));
    } catch { socket.data.receiver = undefined; }
  }
}

function onWsMessage(ws: ServerWebSocket<WsData>, msg: string | Buffer): void {
  // Shims send heartbeat pings: { type: "heartbeat", user, channel }
  try {
    const data = JSON.parse(typeof msg === "string" ? msg : msg.toString()) as {
      type: string;
      channel?: string;
    };
    if (data.type === "receive.subscribe" && ws.data.protocol === "v2" && ws.data.auth.authenticated) {
      const r = receiver(db, ws.data.user, data as any);
      socketReceiveBinding(ws, r);
    } else if (data.type === "subscribe" && ws.data.protocol === "v2") {
      const request = data as unknown as { channels?: unknown; delivery_mode?: unknown; carries?: unknown };
      if (typeof request.carries === "boolean") ws.data.carries = request.carries;
      // Partial update: an absent field keeps its current value. A channels-only
      // update must not silently reset delivery_mode (a present
      // seat was demoted to porch by updating its channel list).
      if (request.channels !== undefined) {
        const next = deliveryChannels(validChannels(request.channels), ws.data.auth);
        for (const ch of ws.data.channels) {
          if (!next.has(ch)) ws.unsubscribe(topicV2(ch));
        }
        for (const ch of next) {
          if (!ws.data.channels.has(ch)) ws.subscribe(topicV2(ch));
        }
        ws.data.channels = next;
      }
      if (request.delivery_mode !== undefined) {
        ws.data.deliveryMode = validDeliveryMode(request.delivery_mode);
      }
      ws.send(JSON.stringify(canonicalSystemEvent(
        ulid(),
        "commons",
        "system",
        `Subscription updated: ${[...ws.data.channels].join(", ")} (${ws.data.deliveryMode}).`,
      )));
    } else if (data.type === "room.ask" && ws.data.protocol === "v2") {
      // Answered on this socket under the room rule, maybe after a wait for the guard. It never throws.
      void answerRoomAsk(ws, data as unknown as Record<string, unknown>);
    } else if (data.type === "heartbeat") {
      const channel = data.channel ?? "commons";
      // Transport pings must never flip absent→here — a ping after an
      // explicit leave was silently un-saying goodbyes.
      refreshPresence(ws.data.user, channel);
    }
  } catch {
    // ignore malformed messages
  }
}

// ---------------------------------------------------------------------------
// Main server
// ---------------------------------------------------------------------------

function startServer(): void {
  server = Bun.serve<WsData>({
    hostname: BIND,
    port: HTTP_PORT,
    // Must exceed the 15s SSE keepalive interval — Bun's 10s default idle
    // timeout was closing every /events stream before its first keepalive.
    idleTimeout: 32,

    async fetch(req, server) {
      const url = new URL(req.url);
      const pathname = url.pathname;

      if (pathname === "/v2/ws") {
        const ticket = url.searchParams.get("ticket") ?? "";
        const claims = ticketStore.consume(ticket);
        if (!claims) return new Response("valid one-time ticket required", { status: 401 });
        const sessionId = ulid();
        const auth = { ...claims, connection_id: sessionId };
        const upgraded = server.upgrade(req, {
          data: {
            sessionId,
            user: claims.principal.name,
            type: (claims.client_id === "commons-web" ? "web" : "agent") as "web" | "agent",
            protocol: "v2" as const,
            auth,
            channels: new Set(claims.channels),
            deliveryMode: claims.delivery_mode,
            carries: claims.carries === true,
          },
        });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 500 });
      }

      // WebSocket upgrade for web UI
      if (pathname === "/ws") {
        if (!ALLOW_LEGACY_IDENTITY) return new Response("legacy identity disabled", { status: 410 });
        // An old page that doesn't say who it is is the house's first person, if the house names one; otherwise it must say.
        const user = url.searchParams.get("user") ?? household.humans[0];
        if (!user) return new Response("say who you are: /ws?user=<name>", { status: 400 });
        const sessionId = ulid();
        const upgraded = server.upgrade(req, {
          data: {
            sessionId,
            user,
            type: "web" as const,
            protocol: "v1" as const,
            auth: legacyAuth(user, "commons-web", sessionId),
            channels: new Set(["commons"]),
            deliveryMode: "present" as const,
          },
        });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 500 });
      }

      // WebSocket upgrade for agent shims
      if (pathname === "/ws/agent") {
        if (!ALLOW_LEGACY_IDENTITY) return new Response("legacy identity disabled", { status: 410 });
        const user = url.searchParams.get("user");
        if (!user) return new Response("user required", { status: 400 });
        const sessionId = ulid();
        const upgraded = server.upgrade(req, {
          data: {
            sessionId,
            user,
            type: "agent" as const,
            protocol: "v1" as const,
            auth: legacyAuth(user, "claude-channel-shim", sessionId),
            channels: new Set(["commons"]),
            deliveryMode: "present" as const,
          },
        });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 500 });
      }

      // HTTP endpoints
      if (req.method === "GET") {
        if (pathname === "/health") return handleHealth();
        if (pathname === "/v2/health") return handleHealth();
        if (pathname === "/v2/house") {
          const clientId = req.headers.get("x-commons-client") ?? "web";
          const auth = await authenticate(req, principalRegistry, clientId);
          if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
          { const airOnly = airOnlyRefusal(auth, null); if (airOnly) return airOnly; }
          const isMember = auth.authenticated &&
            (household.humans.includes(auth.principal.name) || household.siblings.includes(auth.principal.name));
          return Response.json({ ...(await readHouse()), household: isMember ? householdAppearance : null });
        }
        if (pathname === "/v2/presence" || pathname === "/v2/history") {
          const clientId = req.headers.get("x-commons-client") ?? "api-client";
          const auth = await authenticate(req, principalRegistry, clientId);
          if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
          { const airOnly = airOnlyRefusal(auth, null); if (airOnly) return airOnly; }
          // A room's recent lines by this door are a read like any other: from inside the room (see voiceWithoutBody). A search
          // (q) is not decided here.
          // Under the room rule this door doesn't hand out a gated room's recent lines at all (handleHistory), so the world isn't asked.
          if (pathname === "/v2/history" && !(url.searchParams.get("q") ?? "") && auth.authenticated && !roomGate) {
            const bodiless = await voiceWithoutBody(auth, req.headers.get("authorization"), auth.principal.name, foldChannelName(url.searchParams.get("channel") ?? "commons"), "read");
            if (bodiless) return bodiless;
          }
          return pathname === "/v2/presence" ? handlePresence(url) : await handleHistory(url, auth, req.headers.get("authorization"));
        }
        if (pathname === "/v2/events") {
          const clientId = req.headers.get("x-commons-client") ?? "sse-client";
          const auth = await authenticate(req, principalRegistry, clientId);
          if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
          { const airOnly = airOnlyRefusal(auth, null); if (airOnly) return airOnly; }
          // A stream of a room is a read that goes on: opened from inside the room, or not at all. Under the room rule the stream
          // refuses a gated room itself (handleEvents), so the world isn't asked.
          if (auth.authenticated && !roomGate) {
            const bodiless = await voiceWithoutBody(auth, req.headers.get("authorization"), auth.principal.name, foldChannelName(url.searchParams.get("channel") ?? "commons"), "read");
            if (bodiless) return bodiless;
          }
          return handleEvents(url, req, "v2", auth);
        }
        if (pathname === "/presence" || pathname === "/history" || pathname === "/events") {
          if (!ALLOW_LEGACY_IDENTITY) {
            return Response.json({ error: "legacy identity disabled" }, { status: 410 });
          }
          // The legacy doorway reads as itself: unauthenticated, and therefore
          // a member of nothing.
          const legacy = legacyAuth(req.headers.get("x-commons-user") ?? "unknown", "legacy-http");
          if (pathname === "/presence") return handlePresence(url);
          if (pathname === "/history") return await handleHistory(url, legacy);
          return handleEvents(url, req, "v1", legacy);
        }
        // Web UI
        return serveWebUi(pathname);
      }

      if (req.method === "POST" && pathname === "/v2/auth/ticket") {
        return handleTicket(req);
      }

      if (req.method === "POST" && pathname.startsWith("/v2/api/")) {
        const clientId = req.headers.get("x-commons-client") ?? "api-client";
        const auth = await authenticate(req, principalRegistry, clientId);
        if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
        const body = await req.json() as unknown;
        // A room's air token opens room.air for its own rooms and no other tool (airRoomsOf).
        { const airOnly = airOnlyRefusal(auth, pathname.slice("/v2/api/".length), body); if (airOnly) return airOnly; }
        const bearer = req.headers.get("authorization");
        // When this request reached the talk, a millisecond at least after the one before it: what orders a word against a leave,
        // so two that arrive in the same millisecond are still in the order they came.
        lastArrival = Math.max(Date.now(), lastArrival + 1);
        const arrivedAt = new Date(lastArrival).toISOString();
        const answered = await handleApiPost(pathname, body, auth, bearer, arrivedAt);
        if (answered.ok && auth.authenticated) {
          const tool = pathname.slice("/v2/api/".length);
          // A word, or coming into a room's talk, is being awake; and a word puts the voice back where the body stands.
          if (SPEAKS.has(tool) || tool === "join") tellWorldSpoke(bearer, arrivedAt);
          if (WORLD_URL && bearer && logsIn(tool, body) > 0 && (tool !== "react" || ((await answered.clone().json().catch(() => null)) as { op?: string } | null)?.op === "add"))
            void (async () => { for (let n = logsIn(tool, body); n > 0 && await layLog(bearer); n--); })().catch((err) => log(`Not known whether a log reached the fire: ${(err as Error)?.message ?? err}`));
          if (SPEAKS.has(tool)) void reseatVoice(auth, bearer, auth.principal.name, arrivedAt).catch((err) => log(`Reseat failed: ${(err as Error)?.message ?? err}`));
        }
        return answered;
      }

      if (req.method === "POST" && pathname.startsWith("/api/")) {
        if (!ALLOW_LEGACY_IDENTITY) return Response.json({ error: "legacy identity disabled" }, { status: 410 });
        const user = req.headers.get("x-commons-user") ?? "unknown";
        const body = await req.json() as unknown;
        return handleApiPost(pathname, body, legacyAuth(user, "legacy-http"));
      }

      return new Response("Not found", { status: 404 });
    },

    websocket: {
      open: onWsOpen,
      close: onWsClose,
      message: onWsMessage,
    },
  });

  log(`Listening on ${BIND}:${HTTP_PORT}`);
}

// ---------------------------------------------------------------------------
// Requests: tell the asker when the person has answered (src/ask-notice.ts says why)
// ---------------------------------------------------------------------------

const ASKS_STORE = process.env["COMMONS_ASKS"]?.trim() || joinPath(homedir(), ".commons", "asks");
const ASK_NOTICE_MS = parseInt(process.env["COMMONS_ASK_NOTICE_MS"] ?? "5000", 10);

/** One pass over the answered requests: a private line, in the house's voice, to each asking seat not yet told. */
function tellAskers(): number {
  const voice = principalRecord(ASKS_VOICE);
  if (!voice || voice.kind !== "service") return 0; // this house has no Requests voice: say nothing, in nobody's name
  let told = 0;
  for (const ask of answeredAsks(ASKS_STORE, household.humans)) {
    // The asker's name comes from a file, so it is checked like any name: a known principal, and not the voice itself.
    if (ask.from === ASKS_VOICE || !DM_SAFE_NAME.test(ask.from) || !principalRecord(ask.from)) continue;
    const already = db.query(
      "SELECT 1 FROM messages WHERE channel = ? AND author = ? AND json_extract(metadata, '$.ask.id') = ? LIMIT 1",
    ).get(dmChannelId([ASKS_VOICE, ask.from]), ASKS_VOICE, ask.id);
    if (already) continue;
    const opened = openDmChannel(ASKS_VOICE, ask.from);
    if (opened instanceof Response) continue;
    const body = noticeBody(ask);
    if (capRejection(getChannelRow(opened.channel), body)) {
      log(`Requests: the notice for ${ask.id} is over ${ask.from}'s message cap and was not sent`);
      continue;
    }
    const msg = insertMessage(opened.channel, ASKS_VOICE, body, {
      priority: "now", // the seat is waiting on this answer
      ask: { id: ask.id, choice: ask.choice },
      commons: {
        principal: { id: voice.id, name: voice.name, display_name: voice.display_name, kind: voice.kind },
        authenticated: true,
        client_id: "commons-daemon",
      },
    });
    broadcastToChannel(opened.channel, buildChannelNotification(msg), undefined, canonicalMessageEvent(msg));
    told++;
  }
  return told;
}

// ---------------------------------------------------------------------------
// Periodic tasks
// ---------------------------------------------------------------------------

const deckBells = new DeckBells();

/** An explicit leave, rest or hold takes precedence. Eligibility alone never grants a word.
 * Only the world, under the guard at the point of sending, can confirm the rider. */
function deckListeners() {
  const line = db.query("SELECT json_extract(data, '$.state') AS state FROM house_lines WHERE actor = ?");
  return [...sockets].filter(({ data: d }) => {
    if (d.protocol !== "v2" || !d.auth.authenticated || d.deliveryMode !== "present" || !roomsAllowed(d.auth)) return false;
    const presence = stmts.getPresence.get(d.user, DECK) as { status: string } | null;
    if (presence?.status === "gone" && leftAt.has(`${d.user}\n${DECK}`)) return false;
    const state = (line.get(d.user) as { state: string } | null)?.state;
    return state !== "resting" && state !== "away";
  });
}

function startPeriodicTasks(): void {
  if (roomGate) {
    const here = db.prepare("SELECT 1 FROM standing WHERE channel = ? LIMIT 1");
    setInterval(() => {
      try {
        if (sockets.size && here.get(DECK)) deckBells.ring(roomGate.reader, deckListeners());
      } catch (e) { log("Deck bell waiting: " + (e as Error).message); }
    }, 750);
  }
  // Presence decay: check every minute
  setInterval(() => {
    decayPresence();
    try { if (evaluateTimedRevisits(db)) hintReceivers(); }
    catch { log("Chosen revisit evaluation failed; choices remain pending for retry"); }
  }, 60 * 1000);

  // Idle nudge: check every minute
  setInterval(checkIdleChannels, 60 * 1000);

  // Requests: an answer in the store is told to its asker within a few seconds, including any that landed
  // while the house was down. There is no pass at the moment of start: a notice written
  // 0.8 s after the daemon came up landed a second before its asker's seat had reconnected, so it was parked and
  // not pushed. The first pass is one interval in, when the seats are back. A pass that throws is logged and
  // the next one tries again.
  setInterval(() => {
    try { tellAskers(); } catch (e) { log(`Requests: a notice pass failed: ${(e as Error).message}`); }
  }, ASK_NOTICE_MS);

  log("Periodic tasks started (presence decay + idle nudge)");
}

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

function shutdown(): void {
  log("Shutting down...");
  for (const ws of sockets) {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
  for (const client of sseClients) {
    try {
      client.controller.close();
    } catch {
      // ignore
    }
  }
  sseClients.clear();
  db.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

initDb();
prepareStatements();
// The cat comes in by the front door unless told otherwise; COMMONS_CAT=off keeps a house without one.
// She reloads herself when cat.ts changes, so tuning her never restarts the house.
await loadCat();
setInterval(() => { void loadCat(); }, CAT_RELOAD_MS);

// Seed idle tracking for existing channels
const existingChannels = db.prepare("SELECT id FROM channels").all() as Array<{ id: string }>;
for (const ch of existingChannels) {
  const row = stmts.getLastMessage.get(ch.id) as { id: string; ts: string } | null;
  lastActivityByChannel.set(ch.id, row ? new Date(row.ts).getTime() : Date.now());
}

startServer();
startPeriodicTasks();

log("Commons engine running");
