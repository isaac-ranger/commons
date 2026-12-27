/** The television in the den (kinds/television.ts): the household's one set, asked after while somebody's awake in the room. The lines are free to change. */
import { baseHouseAt } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore } from "../src/world/core.ts";
import { dialOf, ID, line, sipOf, televisionAt, televisionKind, wallWords, type Answer, type Want } from "../src/world/kinds/television.ts";

const WALKS = baseHouseAt(join(import.meta.dir, "../..")).walks;
const open: WorldCore[] = [], dirs: string[] = [];
afterEach(() => { for (const c of open.splice(0)) try { c.close(); } catch {} for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const settle = () => new Promise((r) => setTimeout(r, 4));

/** A set that's on 12.1 and says something new each time it's asked, unless the test says otherwise. */
function world(homes: Record<string, string>, say?: (want: Want, now: number, n: number, since: number) => Answer | Promise<Answer>) {
  const dir = mkdtempSync(join(tmpdir(), "tv-")), file = join(dir, "homes.json"); dirs.push(dir); writeFileSync(file, JSON.stringify({ homes }));
  let now = Date.UTC(2026, 11, 25, 5); const asks: Want[] = []; let on = "12.1";
  const answer = say ?? ((want: Want) => { if (want?.op === "on") on = want.station; if (want?.op === "off") on = ""; return on ? telly(on, now, asks.length) : { off: true }; });
  const tv = televisionKind({ set: () => async (want, since) => { asks.push(want); return answer(want, now, asks.length, since); }, dial: () => dialOf("12.1 PBS, 9.1 CBS, nonsense, 69.2") });
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes: file, kinds: [tv], now: () => now, realClock: false, log: () => {} });
  core.start(); open.push(core);
  const act = (who: string, op: string, more = {}) => { const e = core.entity(who)!; return core.apply(who, { op, id: ID, ...more }, { seen: { rev: e.rev, acts: e.acts } }) as any; };
  const words = (who: string, at: string) => { const [room, place] = at.split("/"); return core.describeFor(who, { room: room!, place: place! }).find((d) => d.id === ID)?.words; };
  const pass = async (ms: number, step = 1000) => { for (const end = now + ms; now < end; ) { const to = Math.min(end, now + step); core.advanceTo(to); now = to; await settle(); } };
  const ear = (who: string) => { const heard: any[] = []; core.listen(who, (t: any) => { if (t.event.world.kind === "television") heard.push({ at: now, words: t.event.world.words, ring: t.ring }); }); return heard; };
  const up = (...who: string[]) => { for (const x of who) expect(act(x, "television.on").ok).toBe(true); };   // a body that has done nothing yet is asleep
  const page = () => tv.share!(core.entity(ID)!, { who: "jo", room: "den", place: "sofa", page: true }, { now } as never)!.state as any;
  return { core, page, up, act, words, pass, asks, ear, data: () => core.entity(ID)!.data, at: () => televisionAt(core.entity(ID) as any, now) };
}
const telly = (station: string, now: number, n: number): Answer => ({ light: { station, name: "WREN", title: "Arthur", began_at: new Date(now - 12_000).toISOString(), every_ms: 250, light: Array(48).fill("a08f76") }, heard: { n, kind: "seen", line: `Arthur does thing ${n}.`, at: "12:31", image: "/tmp/tv/00012.jpg" }, still: "data:image/jpeg;base64,AAAA" });

test("what comes off the air is letters on one short line, or it isn't kept", () => {
  expect(sipOf({ light: "blue" })).toBeNull();
  expect(sipOf({ ...telly("12.1", 0, 1).light, title: "<b>one</b>\n“two” " + "x".repeat(400) })!.title.length).toBeLessThanOrEqual(90);
  expect(line("Yeah, it‘s for always + $5 #1")).toBe("Yeah, it’s for always + $5 #1");
  expect(wallWords([...Array(8).fill("a08f76"), ...Array(8).fill("1f3f5c")])).toBe("straw, then dark blue");
});

test("there's a new line of it about once a minute, for the den's voice to say, and a look gives that same one", async () => {
  const w = world({ wren: "den/sofa", ash: "den/steps", jay: "library/north-door" }), a = w.ear("wren"); w.up("wren", "ash");
  const lines: string[] = []; for (let i = 0; i < 60; i++) { await w.pass(5000); const l = w.at().line; if (l && l.words !== lines.at(-1)) lines.push(l.words); }
  expect(lines.length).toBeGreaterThanOrEqual(5); expect(lines.length).toBeLessThanOrEqual(7); expect(lines[0]).toMatch(/^Arthur does thing \d+\.$/);
  expect(a).toEqual([]);                                       // the world doesn't tell it as well: one voice, not two
  expect(w.at()).toMatchObject({ on: true, station: "12.1 WREN", title: "Arthur" });
  expect(w.words("jay", "den/door")).toContain(lines.at(-1)!); expect(w.act("ash", "television.look").words).toContain(lines.at(-1)!);
  expect(w.words("jay", "halls/s-north-den")).toContain("straw"); expect(w.words("jay", "living/sofa")).toBeUndefined();
});

test("two people talking are two people: each in their own quote marks, and never half a word", async () => {
  let talk = "What’s happened to your face?\n  Huh?   My beard?\n";
  const w = world({ wren: "den/sofa" }, (_want, now, n) => ({ ...telly("22.3", now, 1), heard: { n, kind: "said", line: talk, at: "2:43", image: null } })); w.up("wren"); await w.pass(3000);
  expect(w.at().line!.words).toBe("“What’s happened to your face?” “Huh? My beard?”"); expect(w.words("wren", "den/sofa")).toContain("“Huh? My beard?”");
  talk = "Well, hell, don’t run off. IT’S ME."; await w.pass(60_000); expect(w.at().line!.words).toBe("“Well, hell, don’t run off. IT’S ME.”");
  talk = "And another thing ".repeat(16) + "\nAlex, you were just leaving.\nRight, Dad."; await w.pass(60_000); expect(w.at().line!.words).toBe("“Alex, you were just leaving.” “Right, Dad.”");   // the last is the one it picked
  talk = "And another thing ".repeat(20) + "is on the table."; await w.pass(60_000); expect(w.at().line!.words).toMatch(/^“… (And|another|thing) .*is on the table\.”$/); expect(w.at().line!.words.length).toBeLessThan(265);   // Birch
});

test("a minute of a film is what was seen and what was said, in the order it went, and it's asked for from where the den left off (Jeremiah, 2:45 and 3:12)", async () => {
  const asked: number[] = [], minutes = [
    { n: 9, shows: [7], parts: [{ kind: "look", words: "He looks down with a slight smile." }, { kind: "said", words: "Well, hell, don’t run off. IT’S ME.\nWell, what-- skin this." }] },
    { n: 14, shows: [12, 14], parts: [{ kind: "look", words: "Jeremiah bends over the person on the furs." }, { kind: "look", words: "The log cabin behind him erupts in bright flames." }] },
  ];
  const w = world({ wren: "den/sofa" }, (_want, now, _n, since) => { asked.push(since); return { ...telly("22.3", now, 1), heard: { ...(minutes.find((m) => m.n > since) ?? {}), at: "2:45", image: null } }; }); w.up("wren"); await w.pass(3000);
  expect(w.at().line).toMatchObject({ shows: [7], words: "Looks like he looks down with a slight smile. “Well, hell, don’t run off. IT’S ME.” “Well, what-- skin this.”" });
  await w.pass(60_000); expect(asked).toContain(9); expect(w.at().line).toMatchObject({ n: 14, shows: [12, 14], words: "Looks like Jeremiah bends over the person on the furs. Then the log cabin behind him erupts in bright flames." });
  expect(w.act("wren", "television.look").words).toContain("Then the log cabin");
  expect(w.page().line.words).toBe("Looks like the log cabin behind him erupts in bright flames.");   // along the bottom of Jo's screen, only the end of it
});

test("one of the adverts is told out of a break, and it's called one (Jo: \"a snapshot in time\")", async () => {
  const w = world({ wren: "den/sofa" }, (_want, now) => ({ ...telly("22.3", now, 1), heard: { n: 9, parts: [{ kind: "advert", words: "LoveShriners: a woman hugs a boy in a wheelchair." }, { kind: "said", words: "But grandma, why are these pages blank?" }], at: "3:28", image: null } })); w.up("wren"); await w.pass(3000);
  expect(w.at().line!.words).toBe("The adverts are on. LoveShriners: a woman hugs a boy in a wheelchair. “But grandma, why are these pages blank?”");
});

test("a break has its one advert and no more, however it falls across the asking, and the next break has its own", async () => {
  const advert = (words: string) => [{ kind: "advert", words }], look = (words: string) => [{ kind: "look", words }];
  const minutes = [{ n: 580, parts: advert("Hands in yellow gloves lift a copper kettle.") }, { n: 1060, parts: advert("Purple suspenders over rubber shoes.") }, { n: 1540, parts: look("A woman opens a gate.") }, { n: 2020, parts: advert("A dog in a bow tie.") }];
  const w = world({ wren: "den/sofa" }, (_want, now, _n, since) => { const m = minutes.find((x) => x.n > since); return { ...telly("12.1", now, 1), heard: m ? { ...m, title: "Arthur", at: "5:07", image: null } : {} }; }); w.up("wren");
  const heard: string[] = []; for (let i = 0; i < 50; i++) { await w.pass(5000); const l = w.at().line; if (l && l.words !== heard.at(-1)) heard.push(l.words); }
  expect(heard).toEqual(["The adverts are on. Hands in yellow gloves lift a copper kettle.", "Looks like a woman opens a gate.", "The adverts are on. A dog in a bow tie."]);
});

test("how a film ends is told before the next thing begins, under its own name (Jeremiah, 3:59)", async () => {
  let on = "Jeremiah Johnson", since_ = 0;
  const minutes = [
    { n: 9, title: "Jeremiah Johnson", parts: [{ kind: "said", words: "I hope...you will fare well." }] },
    { n: 14, title: "Jeremiah Johnson", parts: [{ kind: "look", words: "He raises his right hand, palm open." }, { kind: "said", words: "♪ and some folks say / he’s up there still ♪" }] },
    { n: 20, title: "The Godchild", parts: [{ kind: "said", words: "Open the gate!" }] },
  ];
  const w = world({ wren: "den/sofa" }, (_want, now, _n, since) => { since_ = since; const t = telly("22.3", now, 1); return { light: { ...t.light, title: on }, heard: { ...(minutes.find((m) => m.n > since) ?? {}), at: "3:59", image: null }, still: null }; }); w.up("wren"); await w.pass(3000);
  expect(w.at()).toMatchObject({ title: "Jeremiah Johnson", line: { n: 9 } });
  on = "The Godchild"; const heard: string[] = []; for (let i = 0; i < 30; i++) { await w.pass(5000); const x = w.at(), said = `${x.title}: ${x.line?.words}`; if (x.line && said !== heard.at(-1)) heard.push(said); }
  expect(heard).toEqual(["Jeremiah Johnson: “I hope...you will fare well.”", "Jeremiah Johnson: Looks like he raises his right hand, palm open. “♪ and some folks say / he’s up there still ♪”", "The Godchild: “Open the gate!”"]); expect(since_).toBe(20);
});

test("a goodbye of three letters, or one said twice, or one with no words in it, doesn't keep the next programme from being heard", async () => {
  // As a set answers: the old one's ending goes first and by itself, and it's all it will say until it's asked from past it.
  for (const [first, bye, told] of [["Well?", "No.", ["“Well?”", "“No.”", "“All aboard!”"]], ["Goodbye, now.", "Goodbye, now.", ["“Goodbye, now.”", "“All aboard!”"]], ["Well?", "?!", ["“Well?”", "“All aboard!”"]]] as const) {
    let on = "Old Railway"; const minutes = [{ n: 150, title: "Old Railway", words: first }, { n: 480, title: "Old Railway", words: bye }, { n: 1520, title: "The Night Mail", words: "All aboard!" }];
    const w = world({ wren: "den/sofa" }, (_want, now, _n, since) => { const t = telly("12.1", now, 1), m = minutes.find((x) => x.n > since && (x.n === 150 || on !== "Old Railway")); return { light: { ...t.light, title: on }, heard: m ? { n: m.n, title: m.title, parts: [{ kind: "said", words: m.words }], at: "5:06", image: null } : {} }; });
    w.up("wren"); await w.pass(15_000); on = "The Night Mail";
    const heard: string[] = []; for (let i = 0; i < 40; i++) { const l = w.at().line; if (l && l.words !== heard.at(-1)) heard.push(l.words); await w.pass(5000); }
    expect(heard).toEqual([...told]); expect(w.at()).toMatchObject({ title: "The Night Mail", line: { n: 1520 } });
  }
});

test("a minute with nothing in it is let go by", async () => {
  const w = world({ wren: "den/sofa" }, (_want, now) => ({ ...telly("12.1", now, 7) })), a = w.ear("wren"); w.up("wren");
  await w.pass(4 * 60_000); expect(a).toEqual([]); expect(w.at().line!.n).toBe(7); expect(w.words("wren", "den/sofa")).toContain("Arthur does thing 7.");
});

test("when something else comes on, the last one's line and picture go with it, and its closing words aren't taken for the new one's", async () => {
  let show = { station: "12.1", title: "The Garden", n: 7, line: "A gardener closes the greenhouse.", image: "/tmp/tv/garden.jpg" };
  const w = world({ wren: "den/sofa" }, (_want, now) => ({ light: { ...telly(show.station, now, 1).light, title: show.title }, heard: { n: show.n, kind: "seen", line: show.line, at: "7:21", image: show.image }, still: `data:image/jpeg;base64,${show.title.length}` }));
  w.up("wren"); await w.pass(20_000); expect(w.act("wren", "television.look").words).toContain("garden.jpg");
  show = { ...show, title: "The Orchard", n: 8, line: "She hangs up her hat." }; await w.pass(60_000);            // by the clock: line 8 was still the Garden's
  expect(w.at()).toMatchObject({ on: true, title: "The Orchard", line: null }); expect(w.data().still).toBeNull(); expect(w.act("wren", "television.look").ok).toBe(false);
  show = { ...show, n: 9, line: "An apple falls.", image: "/tmp/tv/apple.jpg" }; await w.pass(20_000); expect(w.at().line).toMatchObject({ words: "An apple falls.", image: "/tmp/tv/apple.jpg" });
  show = { station: "9.1", title: "The Harbour", n: 2, line: "A boat comes in.", image: "/tmp/tv/boat.jpg" }; await w.pass(12_000); expect(w.words("wren", "den/sofa")).not.toContain("apple");   // by the knob: its lines count from one again
  await w.pass(20_000); expect(w.act("wren", "television.look").words).toContain("boat.jpg");
});

test("what a small model takes a picture for is put as a guess", async () => {
  const w = world({ wren: "den/sofa" }, (_want, now) => ({ ...telly("22.3", now, 1), heard: { n: 4, kind: "look", line: "A man on a horse in deep snow.", at: "1:20", image: null } })); w.up("wren"); await w.pass(3000);
  expect(w.at().line!.words).toBe("Looks like a man on a horse in deep snow.");
});

test("everybody who looks up sees the same moment, and only whoever lives here isn't handed a path", async () => {
  const w = world({ wren: "den/sofa", ash: "den/loveseat" }); w.up("wren", "ash"); await w.pass(3000);
  const one = w.act("wren", "television.look"), two = w.act("ash", "television.look");
  expect(one.words).toBe(two.words); expect(one.words).toContain("/tmp/tv/00012.jpg");
});

test("a visitor who looks up hears there's a picture, and not where the owner keeps it", async () => {
  const w = world({ wren: "den/sofa", "visitor-1": "den/loveseat" }); w.up("wren", "visitor-1"); await w.pass(3000);
  const words = w.act("visitor-1", "television.look").words; expect(words).toContain("There's a picture of it."); expect(words).not.toContain("/tmp");
  expect(w.act("wren", "television.look").words).toContain("/tmp/tv/00012.jpg");
});

test("the knob goes to a station by name, the hand on it is whoever's really there, and a set that won't says why to them alone", async () => {
  const w = world({ wren: "den/sofa", ash: "den/loveseat", jay: "library/north-door" }, (want, now, n) => ({ ...telly("12.1", now, n), why: want?.op === "on" ? "ash is watching Arthur. Ask them, or wait for the end." : null })), a = w.ear("wren"), b = w.ear("ash"); w.up("wren", "ash");
  await w.pass(3000); a.length = b.length = 0;
  expect(w.act("jay", "television.turn").ok).toBe(false); expect(w.act("wren", "television.turn", { station: "3" }).why).toContain("PBS, 12.1");
  expect(w.act("wren", "television.turn", { station: "cbs", who: "jo" })).toMatchObject({ ok: true, station: "9.1" }); await w.pass(2000);
  expect(w.asks.find((x) => x?.op === "on" && x.station === "9.1")).toEqual({ op: "on", station: "9.1", who: "wren" });
  expect(a.some((t) => t.words.includes("ash is watching Arthur"))).toBe(true); expect(b.some((t) => t.words.includes("ash is watching"))).toBe(false);
});

test("with nobody awake in it the den asks for nothing and shows nothing, even if they left while it was asking", async () => {
  let let_go = () => {}; const w = world({ wren: "den/door", ash: "halls/s-north-library" }, (_want, now, n) => new Promise((r) => { let_go = () => r(telly("12.1", now, n)); }));
  w.up("wren"); await w.pass(6000); const e = w.core.entity("wren")!;
  expect((w.core.apply("wren", { op: "step", from: w.core.rules.where("wren")!, to: { room: "halls", place: "s-north-den" } } as any, { seen: { rev: e.rev, acts: e.acts } }) as any).ok).toBe(true);
  let_go(); await w.pass(2000); expect(w.data().sip).toBeNull(); expect(w.at()).toEqual({ on: false }); expect(w.words("ash", "halls/s-north-library")).toBeUndefined();
  const n = w.asks.length; await w.pass(10 * 60_000, 5000); expect(w.asks.length).toBe(n);
});
