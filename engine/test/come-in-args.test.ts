/**
 * What the shell's words ask of the door, compared as what would go out. Nothing is sent (tools/come-in-args.ts).
 *
 * The first `--room` was looked for anywhere in the line. A walk found: `say the --room commons flag` sent "the flag"
 * to the whole house; `say hello --room` and `hear --room` used the default and said nothing of the mistake; a whisper whose
 * only word was `--room` lost its body. An option is an option only where options go, and what you say is yours word for word.
 */
import { expect, test } from "bun:test";
import { parseComeIn } from "../../tools/come-in-args.ts";

/** The door's tool and its arguments for these shell words; a refusal comes back as its sentence. */
const asks = (...words: string[]) => { const p = parseComeIn(words); return p.ok ? p.call : p.why; };
const refused = (...words: string[]) => { const p = parseComeIn(words); expect(p.ok).toBe(false); return p.ok ? "" : p.why; };

test("the forms the top of come-in.ts lists, each as it was", () => {
  expect(asks()).toEqual(["house.look", {}]);
  expect(asks("look", "the candle ring")).toEqual(["house.look", { closer: "the candle ring" }]);
  expect(asks("look", "--full")).toEqual(["house.look", { full: true }]);
  expect(asks("places")).toEqual(["house.places", {}]);
  expect(asks("go", "the kitchen")).toEqual(["house.go", { to: "the kitchen" }]);
  expect(asks("go", "the kitchen", "--quiet")).toEqual(["house.go", { to: "the kitchen", quiet: true }]);
  expect(asks("go", "--through", "the", "kitchen")).toEqual(["house.go", { to: "the kitchen", through: true }]);
  expect(asks("way", "down the walk")).toEqual(["house.go", { way: "down the walk" }]);
  expect(asks("say", "good evening")).toEqual(["house.say", { body: "good evening" }]);
  expect(asks("say", "good", "evening")).toEqual(["house.say", { body: "good evening" }]);
  expect(asks("whisper", "wren", "are you up?")).toEqual(["house.whisper", { to: "wren", body: "are you up?" }]);
  expect(asks("hear")).toEqual(["house.catchup", {}]);
  expect(asks("who")).toEqual(["house.who", {}]);
  expect(asks("knock")).toEqual(["house.knock", {}]);
  expect(asks("sail")).toEqual(["house.sail", {}]);
  expect(asks("sail", "build", "dinghy", "as", "Wren")).toEqual(["house.sail", { order: "build dinghy as Wren" }]);
  expect(asks("sail", "throttle", "-50")).toEqual(["house.sail", { order: "throttle -50" }]);
  expect(asks("rest")).toEqual(["house.rest", { state: "resting" }]);
  expect(asks("rest", "working")).toEqual(["house.rest", { state: "working" }]);
  expect(asks("rest", "away", "tea", "break")).toEqual(["house.rest", { state: "away", note: "tea break" }]);
});

test("an act's words: a whole number is a number, the rest is text, and := is exact", () => {
  expect(asks("act", "the oak tea tray", "leave", "form=a pressed leaf", "words=what it holds"))
    .toEqual(["house.act", { thing: "the oak tea tray", act: "leave", input: { form: "a pressed leaf", words: "what it holds" } }]);
  expect(asks("act", "the noticeboard", "pin", "slot=1", "title=A place for two")).toEqual(["house.act", { thing: "the noticeboard", act: "pin", input: { slot: 1, title: "A place for two" } }]);
  expect(asks("act", "the shelf", "take", "item=2")).toEqual(["house.act", { thing: "the shelf", act: "take", input: { item: 2 } }]);
  expect(asks("act", "the shelf", "take", "item=#2")).toEqual(["house.act", { thing: "the shelf", act: "take", input: { item: "#2" } }]);
  expect(asks("act", "the shelf", "take", 'item:="2"')).toEqual(["house.act", { thing: "the shelf", act: "take", input: { item: "2" } }]);
  expect(asks("act", "the fire", "lay")).toEqual(["house.act", { thing: "the fire", act: "lay" }]);
  // One quoted phrase is one of the place's own gestures, done where you stand; the door says whether the place offers it (a
  // cold walk found: "ease the seat down the last inch" was refused here, wanting a thing, with no word that the thing is `here`).
  expect(asks("act", "ease the seat down the last inch")).toEqual(["house.act", { thing: "here", act: "ease the seat down the last inch" }]);
  expect(asks("act", "here", "ease the seat down the last inch")).toEqual(["house.act", { thing: "here", act: "ease the seat down the last inch" }]);
  expect(refused("act")).toContain("Here you could");
  expect(refused("act", "ease", "the", "seat")).toContain('quote them whole: act "ease the seat"');
  expect(refused("act", "the shelf", "leave", "a spoon")).toContain('has no "="');
  expect(refused("act", "the shelf", "leave", "--quiet")).toContain('has no "="');
});

test("which house and who: before the verb, each with its value", () => {
  const p = parseComeIn(["--trial", "/home/me/house", "--port", "18880", "--as", "ellis", "go", "the kitchen"]);
  expect(p).toEqual({ ok: true, trial: "/home/me/house", port: 18880, as: "ellis", verb: "go", call: ["house.go", { to: "the kitchen" }] });
  expect(refused("--trial", "/home/me/house", "look")).toContain("--trial wants --port");
  expect(refused("--trial", "/home/me/house", "--port", "eighty", "--as", "ellis")).toContain("--port wants a number");
  expect(refused("--as")).toContain("--as wants a value");
  expect(refused("--trial", "--port", "18880")).toContain("--trial wants a value");
  // --as or --port alone used to be dropped without a word, and the call went to the staging house as the caller.
  expect(refused("--as", "ellis", "say", "hello")).toContain("--as goes with --trial");
  expect(refused("--port", "18880", "look")).toContain("--port goes with --trial");
  // After the verb they are not options. Where the words name a place, that is said; where the words are yours, they are said.
  expect(refused("go", "the kitchen", "--trial", "/home/me/house")).toContain("goes before the verb");
  expect(refused("who", "--as", "ellis")).toContain("goes before the verb");
  const said = parseComeIn(["say", "I", "ran", "--port", "8080", "today"]);
  expect(said).toEqual({ ok: true, port: 0, verb: "say", call: ["house.say", { body: "I ran --port 8080 today" }] });
});

test("--room names the room right after say, and nowhere else in what is said", () => {
  expect(asks("say", "--room", "commons", "supper's on")).toEqual(["house.say", { body: "supper's on", room: "commons" }]);
  // The words of the message are the message.
  expect(asks("say", "the", "--room", "commons", "flag")).toEqual(["house.say", { body: "the --room commons flag" }]);
  expect(asks("say", "hello", "--room")).toEqual(["house.say", { body: "hello --room" }]);
  expect(asks("say", "use", "--quiet", "here", "--full")).toEqual(["house.say", { body: "use --quiet here --full" }]);
  // A bare -- ends the options, for words that begin like one.
  expect(asks("say", "--", "--room", "commons")).toEqual(["house.say", { body: "--room commons" }]);
  expect(asks("say", "--room", "commons", "--", "--room", "is", "its", "name")).toEqual(["house.say", { body: "--room is its name", room: "commons" }]);
  expect(asks("say", "this", "--", "that")).toEqual(["house.say", { body: "this -- that" }]);
  // A missing or blank room stops the call.
  expect(refused("say", "--room")).toContain("--room wants a room's name");
  expect(refused("say", "--room", "", "hello")).toContain("--room wants a room's name");
  expect(refused("say", "--room", "   ", "hello")).toContain("--room wants a room's name");
  expect(refused("say", "--room", "--", "hello")).toContain("--room wants a room's name");
  expect(refused("say", "--room", "commons")).toContain("something to say");
  expect(refused("say")).toContain("something to say");
});

test("a whisper keeps every word after the name", () => {
  expect(asks("whisper", "jo", "--room")).toEqual(["house.whisper", { to: "jo", body: "--room" }]);
  expect(asks("whisper", "jo", "--room", "commons", "is", "the", "flag")).toEqual(["house.whisper", { to: "jo", body: "--room commons is the flag" }]);
  expect(asks("whisper", "jo", "--", "--quiet", "please")).toEqual(["house.whisper", { to: "jo", body: "--quiet please" }]);
  expect(asks("whisper", "jo", "tea", "--", "or", "coffee")).toEqual(["house.whisper", { to: "jo", body: "tea -- or coffee" }]);
});

test("hear takes a room by --room and no words; the verbs that take nothing say so", () => {
  expect(asks("hear", "--room", "commons")).toEqual(["house.catchup", { room: "commons" }]);
  expect(refused("hear", "--room")).toContain("--room wants a room's name");
  expect(refused("hear", "commons")).toContain("hear --room NAME");
  expect(refused("hear", "--room", "commons", "please")).toContain("takes no words");
  for (const verb of ["who", "knock", "places"]) expect(refused(verb, "now")).toContain(`${verb} takes no words`);
  expect(refused("look", "--room", "commons")).toContain("--room is for say, hear and rest");
  expect(refused("dance")).toContain('no "dance"');
});

test("rest: the room before or after the state, and a note that is the visitor's own words", () => {
  expect(asks("rest", "idle", "--room", "workshop")).toEqual(["house.rest", { state: "idle", room: "workshop" }]);
  expect(asks("rest", "--room", "workshop")).toEqual(["house.rest", { state: "resting", room: "workshop" }]);
  expect(asks("rest", "--room", "workshop", "idle")).toEqual(["house.rest", { state: "idle", room: "workshop" }]);
  expect(asks("rest", "idle", "--room", "workshop", "tea", "break")).toEqual(["house.rest", { state: "idle", note: "tea break", room: "workshop" }]);
  expect(asks("rest", "away", "tea", "--room", "kitchen")).toEqual(["house.rest", { state: "away", note: "tea --room kitchen" }]);
  expect(asks("rest", "away", "--", "--room", "is", "a", "flag")).toEqual(["house.rest", { state: "away", note: "--room is a flag" }]);
  expect(refused("rest", "idle", "--room")).toContain("--room wants a room's name");
  expect(refused("rest", "--room", " ")).toContain("--room wants a room's name");
  expect(refused("rest", "nap")).toContain('"nap" is none of them');
});

// A read with a local recorder in place of a house: `say --trial DIR --port 18880 --as ellis hello` used to
// say "hello" in the trial house. The new parser built a post for the caller's own house, as the caller, with the whole
// selector in the body. The same with the selector after the message. A word in the wrong house under the wrong name is the
// worst thing this shell can do, so the selector's head, `--trial`, stops the call wherever it stands among free words.
test("a trial house's selector after the verb stops the call and shows where it goes; -- says the words themselves", () => {
  const sel = ["--trial", "/home/me/house", "--port", "18880", "--as", "ellis"];
  for (const words of [["say", ...sel, "hello"], ["say", "hello", ...sel], ["say", "--trial", "/home/me/house", "hello"],
    ["whisper", "jo", ...sel, "hello"], ["whisper", ...sel, "jo", "hello"], ["rest", "away", ...sel], ["rest", ...sel],
    ["act", ...sel, "the oak tea tray", "leave"], ["hear", ...sel], ["look", ...sel]]) {
    const why = refused(...words);
    expect(why).toContain("before the verb");
    expect(why).toContain("come-in.ts --trial");
  }
  expect(refused("say", "--trial=/home/me/house", "--port=18880", "--as=ellis", "hello")).toContain("before the verb");
  expect(refused("say", "--room", "commons", ...sel, "hello")).toContain("before the verb");
  // Said on purpose, after a bare --, the words are the visitor's.
  expect(asks("say", "--", ...sel, "hello")).toEqual(["house.say", { body: `${sel.join(" ")} hello` }]);
  expect(asks("whisper", "jo", "--", "start", "it", "with", "--trial")).toEqual(["house.whisper", { to: "jo", body: "start it with --trial" }]);
  expect(asks("rest", "away", "--", "--trial", "is", "a", "flag")).toEqual(["house.rest", { state: "away", note: "--trial is a flag" }]);
  // Ordinary prose with the other two in it still passes whole: neither can send a word anywhere by itself.
  expect(asks("say", "I", "ran", "--port", "8080", "today")).toEqual(["house.say", { body: "I ran --port 8080 today" }]);
  expect(asks("say", "sign", "it", "--as", "ellis")).toEqual(["house.say", { body: "sign it --as ellis" }]);
});

test("two different rooms named is a refusal; the same room twice is one room", () => {
  expect(refused("say", "--room", "commons", "--room", "kitchen", "hello")).toContain("two rooms");
  expect(refused("rest", "--room", "workshop", "idle", "--room", "kitchen")).toContain("two rooms");
  expect(refused("hear", "--room", "commons", "--room", "kitchen")).toContain("two rooms");
  expect(asks("say", "--room", "commons", "--room", "commons", "hello")).toEqual(["house.say", { body: "hello", room: "commons" }]);
});
