/**
 * The den's voice: what's on the television, said in the room, a line at a time. The door runs it (tools/door.ts) when the house has a set.
 *
 * About once a minute, while somebody's awake in there, the den's set has a sentence or two of what's been seen and said since the last
 * (engine/src/world/kinds/television.ts). This reads that line and says it into the den's own talk, so it lies in order between the things
 * people say to each other. The talk does the rest: a line of the show wakes nobody, it comes on top of the next thing somebody says in
 * there, and after four minutes of nobody talking it comes by itself (the den's "air" in the house file).
 *
 * Its key speaks the den's air and opens nothing else.
 */
export type DenSays = { spoken?: boolean; reason?: string; error?: string; status: number };
export type Showing = { on?: boolean; title?: string | null; station?: string | null; line?: { words?: string } | null };
export type DenDoors = { showing(): Promise<Showing>; say(body: Record<string, unknown>): Promise<DenSays> };

/** One look at the set. Kept between looks: the show last named, whose words were last said and what they were, and whether the den has said anything. */
export function denVoice(doors: DenDoors) {
  let title: string | null | undefined = null, told = "", spoke = false, turn = 0;
  return async (): Promise<string | null> => {
    const s = await doors.showing(), words = s.on ? s.line?.words : undefined;
    const this_ = JSON.stringify([s.station, s.title, words]);   // whose words, as well as what they are: two programmes can both end on "Good night, everyone."
    if (words && this_ !== told) {
      const fresh = s.title && s.title !== title;   // turned over, or the next thing's come on: say what it is, once
      const said = `${fresh ? `(${s.title}, on ${s.station}.) ` : ""}${words}`;
      const r = await doors.say({ channel: "den", body: Array.from(said).slice(0, 800).join(""), kind: "measured" });
      if (r.status !== 429) told = this_;   // spoken, or nobody's in there: it's had its moment. Too soon after the last, and it waits for its turn
      if (r.spoken) { title = s.title; spoke = true; return said; }
      return null;
    }
    if (spoke && turn++ % 4 === 0) await doors.say({ channel: "den", gather: true });   // nothing new: has anything been waiting for somebody to speak? The talk knows, and hands it over if so
    return null;
  };
}

export function startDenVoice(o: { world: string; talk: string; token: string; everyMs?: number }): () => void {
  const look = denVoice({
    showing: async () => await (await fetch(`${o.world}/v3/world/television`, { signal: AbortSignal.timeout(5000) })).json() as Showing,
    say: async (body) => {
      const r = await fetch(`${o.talk}/v2/api/room.air`, { method: "POST", signal: AbortSignal.timeout(10_000), body: JSON.stringify(body),
        headers: { "content-type": "application/json", authorization: `Bearer ${o.token}`, "x-commons-client": "den-voice" } });
      return { ...(await r.json().catch(() => ({}))) as object, status: r.status };
    },
  });
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, was = "";
  const again = async () => {
    try { await look(); was = ""; }
    catch (e) { const why = (e as Error).message; if (why !== was) console.log(`the den's voice: ${why}`); was = why; }   // the world or the talk is down: said once, and asked again
    if (!stopped) timer = setTimeout(again, o.everyMs ?? 5000);
  };
  void again();
  return () => { stopped = true; clearTimeout(timer); };
}
