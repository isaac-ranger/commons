/**
 * What one `come-in` call asks of the door, worked out from the shell's words and nothing else. No file is read and nothing is
 * sent, so every form can be checked by comparing what would go out (engine/test/come-in-args.test.ts).
 *
 * The rules, each from a walk that went wrong (on the first `--room`):
 *   - An option is an option only where options go. `--trial`, `--port` and `--as` come before the verb. `--room` comes right
 *     after `say`, `hear` or `rest`, or right after rest's state (`rest idle --room workshop`). The first cut looked for
 *     `--room` anywhere, so `say the --room commons flag` sent "the flag" to the whole house.
 *   - What you say is yours, word for word. Once the words of a `say`, a `whisper` or a rest's note begin, nothing in them is
 *     read as an option: `say use --quiet here` says all four words. A bare `--` ends the options early, for words that begin
 *     with one: `say -- --room is the option's name`.
 *   - An option with no value, or a blank one, stops the call before anything is asked. `hear --room` used to hear the room
 *     you stood in and say nothing of the mistake.
 *   - A verb that takes no words refuses words, and says what it does take.
 *   - A trial house's selector after the verb stops the call, wherever it stands. It used to be honoured anywhere; read as the
 *     visitor's own words it became a message to the caller's own house, under the caller's own name. `--trial` is the
 *     selector's head, so that one word among free words is enough to stop. `--port` and `--as`
 *     can send nothing anywhere alone, and pass as prose. After a bare `--` the words are said as they are.
 *   - Two different rooms named is a refusal, never the last one winning without a word.
 * `look`, `go` and `way` name a thing or a place, never free words, so their flags (`--full`, `--quiet`, `--through`) may
 * stand before or after the name, as they always could.
 */

export const RESTS = ["working", "idle", "resting", "away"] as const;
export const VERBS = ["look", "places", "go", "way", "say", "whisper", "hear", "who", "act", "knock", "rest", "avatar", "fridge", "ask", "tell", "card", "sail"] as const;
const GLOBALS = ["--trial", "--port", "--as"];

export type ComeIn =
  | { ok: true; trial?: string; port: number; as?: string; verb: string; call: [tool: string, args: Record<string, unknown>] }
  | { ok: false; why: string };

/** What an act takes, from the shell: name="value". A whole number is a number, because slot=1 at the noticeboard means the
 *  first card and the board refuses the word "1" ("Choose one of the nine cards.", walked 11-30). Everything else is text as
 *  typed. name:=value is the exact way, read as JSON, for the rare other case: words:='"42"' for text that is only digits,
 *  name:=true for a yes. */
function taken(items: string[]): { ok: true; input?: Record<string, unknown> } | { ok: false; why: string } {
  const out: Record<string, unknown> = {};
  for (const it of items) {
    const m = /^([A-Za-z_][\w-]*?)(:?=)([\s\S]*)$/.exec(it);
    if (!m) return { ok: false, why: `act takes what the act wants as name="value" after the act, and "${it}" has no "=". Like: act "the oak tea tray" leave form="a pressed leaf" words="what it holds"` };
    if (m[2] === "=") { out[m[1]!] = /^-?\d+$/.test(m[3]!) ? Number(m[3]) : m[3]; continue; }
    try { out[m[1]!] = JSON.parse(m[3]!); } catch { return { ok: false, why: `${m[1]}:= wants a value written exactly (3, true, or "text" in double quotes) and got ${m[3]}. For plain words, write ${m[1]}="${m[3]}"` }; }
  }
  return Object.keys(out).length ? { ok: true, input: out } : { ok: true };
}

/** The head of a trial house's selector, in either spelling: `--trial DIR` or `--trial=DIR`. */
const trialHead = (w: string) => w === "--trial" || w.startsWith("--trial=");
const twoRooms = (a: string, b: string) => `two rooms were named, ${a} and ${b}. Name the one you mean`;
/** Where the selector of a trial house goes, said with the call it was found in. */
const beforeVerb = (option: string, verb: string) => `${option} goes before the verb: come-in.ts --trial DIR --port N --as NAME ${verb} …`;
const orSaid = " To say those words themselves, put -- before the whole message.";

/** A value that an option was given: there, not blank, and not the next option. */
const given = (v: string | undefined): v is string => v !== undefined && v.trim().length > 0 && !v.startsWith("--");

/** `--room NAME`, as often as it stands at the very front of `words`, then one bare `--` if it is there. The rest is untouched. */
function leading(words: string[]): { ok: true; room?: string; rest: string[]; ended: boolean } | { ok: false; why: string } {
  let i = 0, room: string | undefined;
  while (words[i] === "--room") {
    const v = words[i + 1];
    if (!given(v)) return { ok: false, why: `--room wants a room's name after it, like --room commons` };
    if (room !== undefined && room !== v.trim()) return { ok: false, why: twoRooms(room, v.trim()) };
    room = v.trim();
    i += 2;
  }
  const ended = words[i] === "--";
  return { ok: true, ...(room ? { room } : {}), rest: words.slice(ended ? i + 1 : i), ended };
}

/** A thing's or a place's name, with the verb's own flags taken from before or after it. A bare `--` makes the rest the name. */
function nameAndFlags(verb: string, words: string[], flags: string[]): { ok: true; on: Set<string>; name: string } | { ok: false; why: string } {
  const on = new Set<string>(), name: string[] = [];
  let literal = false;
  for (const w of words) {
    if (literal) name.push(w);
    else if (w === "--") literal = true;
    else if (flags.includes(w)) on.add(w);
    else if (GLOBALS.includes(w)) return { ok: false, why: beforeVerb(w, verb) };
    else if (w === "--room") return { ok: false, why: `--room is for say, hear and rest` };
    else name.push(w);
  }
  return { ok: true, on, name: name.join(" ").trim() };
}

export function parseComeIn(shellWords: readonly string[]): ComeIn {
  const argv = [...shellWords];
  const no = (why: string): ComeIn => ({ ok: false, why });

  // Which house and who, only before the verb.
  const set: Record<string, string> = {};
  while (argv.length > 0 && GLOBALS.includes(argv[0]!)) {
    const name = argv.shift()!, v = argv.shift();
    if (!given(v)) return no(`${name} wants a value after it`);
    set[name] = v;
  }
  const trial = set["--trial"], as = set["--as"];
  const port = set["--port"] === undefined ? 0 : Number(set["--port"]);
  if (set["--port"] !== undefined && !(Number.isInteger(port) && port > 0)) return no(`--port wants a number, the house's base port, and got "${set["--port"]}"`);
  if (trial && (!port || !as)) return no("--trial wants --port <the house's base port> and --as <one of its people>");
  // Without --trial they would be dropped without a word, and the call would be made as yourself in your own house.
  if (!trial && (as !== undefined || set["--port"] !== undefined)) return no(`${as !== undefined ? "--as" : "--port"} goes with --trial <the trial house's folder>. Without --trial this call would be made as yourself, in the house you come into by default`);

  const [verb = "look", ...rest] = argv;
  const yes = (tool: string, args: Record<string, unknown>): ComeIn => ({ ok: true, ...(trial ? { trial } : {}), port, ...(as ? { as } : {}), verb, call: [tool, args] });
  const wordless = (tool: string): ComeIn => {
    const stray = rest.find((w) => GLOBALS.includes(w));
    if (stray) return no(beforeVerb(stray, verb));
    return rest.length > 0 ? no(`${verb} takes no words, and got "${rest.join(" ")}"`) : yes(tool, {});
  };

  switch (verb) {
    case "look": {
      const p = nameAndFlags(verb, rest, ["--full"]);
      if (!p.ok) return no(p.why);
      return yes("house.look", { ...(p.name ? { closer: p.name } : {}), ...(p.on.has("--full") ? { full: true } : {}) });
    }
    case "places": return wordless("house.places");
    case "go": {
      const p = nameAndFlags(verb, rest, ["--quiet", "--through", "--by-room"]);
      if (!p.ok) return no(p.why);
      if (!p.name) return no(`go wants a place, like "the kitchen"`);
      return yes("house.go", { to: p.name, ...(p.on.has("--quiet") ? { quiet: true } : {}), ...(p.on.has("--through") ? { through: true } : {}), ...(p.on.has("--by-room") ? { pace: "room" } : {}) });
    }
    case "way": {
      const p = nameAndFlags(verb, rest, ["--quiet"]);
      if (!p.ok) return no(p.why);
      if (!p.name) return no(`way wants one of the ways your last look listed`);
      return yes("house.go", { way: p.name, ...(p.on.has("--quiet") ? { quiet: true } : {}) });
    }
    case "say": {
      const o = leading(rest);
      if (!o.ok) return no(o.why);
      if (!o.ended && o.rest.some(trialHead)) return no(beforeVerb("--trial", verb) + orSaid);
      const body = o.rest.join(" ").trim();
      if (!body) return no(`say wants something to say`);
      return yes("house.say", { body, ...(o.room ? { room: o.room } : {}) });
    }
    case "whisper": {
      // No options of its own: after the name, every word is the whisper. One bare `--` right after the name is dropped.
      const [to, ...said] = rest;
      const asTheyAre = said[0] === "--";
      if ((to !== undefined && trialHead(to)) || (!asTheyAre && said.some(trialHead))) return no(beforeVerb("--trial", verb) + orSaid);
      return yes("house.whisper", { to, body: (asTheyAre ? said.slice(1) : said).join(" ") });
    }
    case "hear": {
      const o = leading(rest);
      if (!o.ok) return no(o.why);
      const stray = o.rest.find((w) => GLOBALS.includes(w));
      if (stray) return no(beforeVerb(stray, verb));
      if (o.rest.length > 0) return no(`hear takes no words, and got "${o.rest.join(" ")}". To hear another room: hear --room NAME`);
      return yes("house.catchup", { ...(o.room ? { room: o.room } : {}) });
    }
    case "who": return wordless("house.who");
    case "act": {
      const stray = rest.find((w) => GLOBALS.includes(w));
      if (stray) return no(beforeVerb(stray, verb));
      if (rest.length === 0) return no(`act wants what to do. One of the place's own gestures, quoted whole as your look's "Here you could" names it: act "turn over the spare cup". Or a thing and what to do with it, as "Here you can act on" offers them: act "the oak tea tray" leave`);
      // One quoted phrase is one of the place's own gestures, as "Here you could" named it ("ease the seat
      // down the last inch" was refused here, wanting a thing, and nothing said that the thing is `here`). The door decides whether
      // the place offers it; `act here "…"` says the same.
      if (rest.length === 1) return yes("house.act", { thing: "here", act: rest[0] });
      const t = taken(rest.slice(2));
      if (!t.ok) return no(rest.slice(2).some((w) => !w.includes("="))
        ? `${t.why}. If those words are one of the place's own gestures, quote them whole: act "${rest.join(" ")}"`
        : t.why);
      return yes("house.act", { thing: rest[0], act: rest[1], ...(t.input ? { input: t.input } : {}) });
    }
    case "knock": return wordless("house.knock");
    case "sail": {
      // Every word after it is the order, in the lake's own words: sail build dinghy as Wren. No options of its own.
      const stray = rest.find(trialHead);
      if (stray) return no(beforeVerb("--trial", verb));
      return yes("house.sail", rest.length ? { order: rest.join(" ") } : {});
    }
    case "rest": {
      // rest [--room NAME] [state] [--room NAME] [--] [a note]. The note's words are never read as options.
      const a = leading(rest);
      if (!a.ok) return no(a.why);
      let room = a.room, words = a.rest, state: string = "resting", asTheyAre = a.ended;
      if (!asTheyAre && words.length > 0) {
        if (trialHead(words[0]!)) return no(beforeVerb("--trial", verb) + orSaid);
        if (!(RESTS as readonly string[]).includes(words[0]!)) return no(`rest takes one of ${RESTS.join(", ")}, then a short note if you like. "${words[0]}" is none of them.`);
        state = words[0]!;
        const b = leading(words.slice(1));
        if (!b.ok) return no(b.why);
        if (room !== undefined && b.room !== undefined && b.room !== room) return no(twoRooms(room, b.room));
        room = b.room ?? room;
        words = b.rest;
        asTheyAre = b.ended;
      }
      if (!asTheyAre && words.some(trialHead)) return no(beforeVerb("--trial", verb) + orSaid);
      const note = words.join(" ").trim();
      return yes("house.rest", { state, ...(note ? { note } : {}), ...(room ? { room } : {}) });
    }
    case "avatar": {
      const stray = rest.find((w) => GLOBALS.includes(w));
      if (stray) return no(beforeVerb(stray, verb));
      if (rest.length === 0) return yes("house.avatar", {});
      if (rest.length > 1) return no(`avatar takes one form id ("mind", "walking", or e.g. "wren-flight"), and got "${rest.join(" ")}"`);
      return yes("house.avatar", { avatar: rest[0]! });
    }
    case "fridge": case "ask": case "card": {
      // What these take is named, name="value", as an act's is. A card's own name comes first, since every card has one, and a
      // question may be asked bare: ask "May I plant the bed by the door?" why="..."
      const stray = rest.find((w) => GLOBALS.includes(w));
      if (stray) return no(beforeVerb(stray, verb));
      const words = [...rest], first = verb !== "fridge" && words[0] !== undefined && !/^[A-Za-z_][\w-]*:?=/.test(words[0]) ? words.shift()! : undefined;
      const t = taken(words);
      if (!t.ok) return no(`${verb} takes what it wants as name="value". Like: ${verb === "fridge" ? 'fridge title="Mend the gate" why="It bangs in the wind"' : verb === "ask" ? 'ask "May I plant the bed by the door?" why="It is empty"' : 'card garden-plan title="The bed by the door" image=plan.png caption="Four rows of basil"'}`);
      return yes(`house.${verb}`, { ...(first !== undefined ? { [verb === "ask" ? "what" : "name"]: first } : {}), ...Object.fromEntries(Object.entries(t.input ?? {}).map(([k, v]) => [k, typeof v === "number" ? String(v) : v])) });
    }
    case "tell": {
      const asTheyAre = rest[0] === "--";
      if (!asTheyAre && rest.some(trialHead)) return no(beforeVerb("--trial", verb) + orSaid);
      const line = (asTheyAre ? rest.slice(1) : rest).join(" ").trim();
      if (!line) return no(`tell wants the line to leave for when they're back`);
      return yes("house.tell", { line });
    }
    default:
      return no(`no "${verb}". Try: ${VERBS.join(", ")}.`);
  }
}
