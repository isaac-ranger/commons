/**
 * The person's window tells the talk where they stand (the human behind this repository: "you did not see me arrive, but [an agent] saw you arrive
 * and didn't see me"). An agent's walk is told by its door (engine/src/agent-door.ts, tellTheTalkWhereIStand); the person's walk goes through
 * their window, which holds their token, so the window tells it ("hook it in the window, not the page"). The
 * talk's own `stand` does the rest: here in the room they walked into, gone from the one they left (messaging/engine/src/daemon.ts).
 *
 * Whenever the world says which room they are in (a step's answer, a read of the talk), the window is told with `at`. It speaks only
 * after they have stood in that room's talk for a pause, so the room picker's walk through three rooms says the last one and never the
 * two they crossed, and a step out and straight back says nothing. A place with no talk of its own is said as null: the commons.
 * An agent's room is said like any other; whether their page may read its talk is another rule (chat-open.json) and isn't touched.
 *
 * What the window hears can arrive out of order: a read of the talk that asked the world where they were, then waited, lands after the
 * walk that followed it. The world counts their moves (a Where's rev, interaction/whereabouts.ts),
 * so each word comes with that count, and one older than the newest heard is dropped. A count that falls and stays fallen is a world
 * put back from a copy, not a late word: after STALE_MS of nothing newer, the lower count is believed.
 *
 * A talk that can't be told is never their walk's problem: nothing here is awaited by a step. What it was last told stays as it was,
 * one line says so in their terminal, and the next time the world says where they stand it is tried again.
 */
import { CHAT_CLIENT, loadRooms, roomTalk, type Rooms } from "./chat.ts";

export type StandOpts = { commons: string | undefined; token: string; rooms?: Rooms; fetch?: typeof fetch;
  /** How long they stand somewhere before the talk hears of it. */
  pauseMs?: number; say?: (line: string) => void };

/** No word about where they stood is older than this when it arrives (a read waits on the Commons 5 s at most, twice). */
const STALE_MS = 30_000;

export function standTeller(o: StandOpts) {
  const rooms = o.rooms ?? loadRooms();
  const f = o.fetch ?? fetch, pause = o.pauseMs ?? 1500, say = o.say ?? ((l: string) => console.log(l));
  /** told: what the talk last took from this window (undefined: nothing yet). want: where the world last said they stand. */
  let told: string | null | undefined, want: string | null | undefined, timer: ReturnType<typeof setTimeout> | null = null;
  let sending: Promise<void> = Promise.resolve(), lastWhy = "", newest = -1, newestAt = 0;
  const arm = (ms: number) => { timer = setTimeout(() => { timer = null; const c = want as string | null; sending = sending.then(() => send(c)); }, ms); };
  const send = async (channel: string | null): Promise<void> => {
    if (channel === told) return;                     // they came back while an earlier word was still on its way
    try {
      const r = await f(`${o.commons}/v2/api/stand`, { method: "POST", signal: AbortSignal.timeout(5000), body: JSON.stringify({ channel }),
        headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json", "x-commons-client": CHAT_CLIENT } });
      if (!r.ok) throw new Error(`the talk answered ${r.status}`);
      told = channel; lastWhy = "";
      // They moved on while this word was on its way, and came to rest where the talk had them before it landed: say where they are.
      if (want !== undefined && want !== told && !timer) arm(0);
    } catch (e) {
      const why = (e as Error).message;
      if (why !== lastWhy) say(`the talk wasn't told that you're in ${channel ?? "a place with no talk of its own"} (${why}); it's tried again as you move`);
      lastWhy = why;
    }
  };
  return {
    /** The world has said they are in this room, as of this count of their moves (rev). */
    at(room: string, rev: number): void {
      if (!o.commons) return;
      if (rev < newest && Date.now() - newestAt < STALE_MS) return;     // asked before a walk already heard of, answered after it
      newest = rev; newestAt = Date.now();
      const channel = roomTalk(room, rooms).channel;
      if (channel === want && (timer || channel === told)) return;      // still there: the pause runs from when they arrived
      want = channel;
      if (timer) { clearTimeout(timer); timer = null; }
      if (channel === told) return;                                     // out and straight back: nothing to say
      arm(pause);
    },
  };
}
