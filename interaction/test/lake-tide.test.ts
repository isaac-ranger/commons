import { atSea, home } from "./at-sea.ts";
import { expect, test } from "bun:test";
import { DAY, HOUR, MIN, QUIET_MS, RING_MS, RISES_BACK, TELLING_MS, TIDE_BACK, alone, came, fittingWatch, forget, fresh, heldBetween, highsBetween, look, ringsAt, risesBetween, tideCm, wordsOf, type Found, type LakeWatch } from "../lake-tide.ts";
import { moonOverYard } from "../moon.ts";
import { sunOverYard } from "../sun.ts";

atSea();

// The lake tide's promises: it follows the real moon and sun over the yard, it is a few centimetres and no more, a gap's
// highest water is the same whoever works it out and however the gap is cut, and fish rise only in a gap, by the clock and not by dice.

const best = (day: number) => Math.max(...highsBetween(home(12, day, -6), home(12, day, 18)).map((h) => h.cm));

test("a few centimetres, and two highs to a day of the moon's", () => {
  let lo = Infinity, hi = -Infinity;
  for (let t = home(11, 1); t < home(11, 1) + 60 * DAY; t += 20 * MIN) { const c = tideCm(t); lo = Math.min(lo, c); hi = Math.max(hi, c); }
  expect(lo).toBeGreaterThan(-3); expect(hi).toBeLessThan(5); expect(hi - lo).toBeGreaterThan(4);
  const month = highsBetween(home(12, 1), home(12, 1) + 29.53 * DAY).length; // 57 lunar half-days in a round of the moon
  expect(month).toBeGreaterThanOrEqual(56); expect(month).toBeLessThanOrEqual(58);
});

test("springs at new and full, neaps at the quarters: December 2026 was new on the 8th, full on the 23rd", () => {
  expect(Math.min(best(8), best(23))).toBeGreaterThan(3.5);
  expect(Math.max(best(16), best(30))).toBeLessThan(2.2);
});

test("the big high is the moon's own: at midnight into Christmas Eve she stood nearly overhead, full, with the sun underfoot", () => {
  const high = highsBetween(home(12, 23, 18), home(12, 24, 6)).reduce((a, b) => (b.cm > a.cm ? b : a));
  expect(Math.abs(high.at - home(12, 24))).toBeLessThan(30 * MIN);
  expect(moonOverYard(high.at).alt).toBeGreaterThan(75);
  expect(sunOverYard(high.at).elevation_deg).toBeLessThan(-75);
  for (const d of [-20, 20]) expect(tideCm(high.at + d * MIN)).toBeLessThan(high.cm); // it is a top
});

test("a gap's highest water is where the weed lies: never under either end or any high in it, and the same however the gap is cut", () => {
  const from = home(12, 20, 9, 14), to = home(12, 24, 9, 1), mid = home(12, 22, 3, 3);
  const whole = heldBetween(from, to), a = heldBetween(from, mid), b = heldBetween(mid, to);
  expect(whole).toEqual(heldBetween(from, to));
  expect(whole.top.cm).toBeGreaterThanOrEqual(Math.max(tideCm(from), tideCm(to), ...highsBetween(from, to).map((h) => h.cm)));
  expect(whole.top.cm).toBeCloseTo(Math.max(a.top.cm, b.top.cm), 6);
  expect(whole.highs).toBe(a.highs + b.highs);
  expect(whole.now).toBe(tideCm(to)); expect(b.now).toBe(whole.now);
});

test("a short gap on a falling tide: the top is where the water stood when the last one looked away", () => {
  const from = home(12, 24, 0, 53), to = home(12, 24, 9, 1); // the night my own seat stopped
  const h = heldBetween(from, to);
  expect(h.highs).toBe(0); expect(h.top.at).toBe(from); expect(h.top.cm).toBeGreaterThan(h.now + 4);
  expect(heldBetween(to, to)).toMatchObject({ highs: 0, top: { at: to } });
});

test("a gap longer than a round of springs is read as its last fifteen days", () => {
  const to = home(12, 24, 9);
  expect(heldBetween(to - 90 * DAY, to)).toEqual(heldBetween(to - TIDE_BACK, to));
});

test("rises belong to the clock: after the gap begins, up to now, and the same rises however the gap is cut", () => {
  const from = home(12, 23, 15), to = home(12, 23, 19), mid = from + 97 * MIN + 13_000;
  const all = risesBetween(from, to);
  expect(all.length).toBeGreaterThan(10);
  for (const r of all) { expect(r.at).toBeGreaterThan(from); expect(r.at).toBeLessThanOrEqual(to); expect(r.out).toBeGreaterThanOrEqual(0); expect(r.out).toBeLessThan(1); }
  expect([...risesBetween(from, mid), ...risesBetween(mid, to)]).toEqual(all);
  expect(all.map((r) => r.at)).toEqual([...all.map((r) => r.at)].sort((x, y) => x - y));
  expect(risesBetween(to, to)).toEqual([]);
  expect(risesBetween(to - 30 * DAY, to)).toEqual(risesBetween(to - RISES_BACK, to));
});

test("they rise in the half light: more in the hour round sunset than in an hour of noon, and fewest in the dead of night", () => {
  const count = (h: number, m = 0) => { let n = 0; for (let d = 1; d <= 20; d++) n += risesBetween(home(12, d, h, m), home(12, d, h, m) + HOUR).length; return n; };
  const dusk = count(16, 30), noon = count(12), night = count(1);
  expect(dusk).toBeGreaterThan(noon * 1.5); expect(noon).toBeGreaterThan(night);
});

test("rings: only from rises in the gap, gone in a minute and a half, widest first, and no ring for whoever was watching", () => {
  const day = risesBetween(home(12, 23, 6), home(12, 23, 18)), r = day[Math.floor(day.length / 2)]!;
  const just = ringsAt(r.at - HOUR, r.at + 10_000);
  expect(just.at(-1)).toMatchObject({ out: r.out, across: 5 });           // ten seconds old, five metres across
  expect(ringsAt(r.at, r.at + 10_000).some((g) => g.across === 5)).toBe(false); // it rose as the gap began: that one was seen, so it didn't
  expect(ringsAt(r.at - HOUR, r.at + RING_MS + 1).some((g) => g.out === r.out)).toBe(false);
  for (let t = home(12, 23, 6); t < home(12, 23, 18); t += 7 * MIN) {
    const rings = ringsAt(t - HOUR, t);
    expect(ringsAt(t, t)).toEqual([]);
    expect(rings.map((g) => g.across)).toEqual([...rings.map((g) => g.across)].sort((x, y) => y - x));
    for (const g of rings) expect(g.across).toBeLessThanOrEqual(45);
  }
});

test("a top in the last minutes of an interval is found, and one that falls on a cut is counted once", () => {
  const top = highsBetween(home(12, 24, 6), home(12, 24, 18))[0]!.at, near = highsBetween(top - 66 * MIN, top + MIN);
  expect(near.length).toBe(1); expect(Math.abs(near[0]!.at - top)).toBeLessThanOrEqual(2 * MIN);
  const a = home(12, 23, 6), b = home(12, 25, 6), mid = highsBetween(a, b)[1]!.at;
  expect(highsBetween(a, mid).length + highsBetween(mid, b).length).toBe(highsBetween(a, b).length);
});

// The watching. The tide is told from the last look to this one,
// whoever was there. The fish know who is there: they rise only in the quiet between the last watcher going and the next one coming.
// What a look finds is told once; whoever comes up in the same minute is told the same; whoever looks again is told nothing.

const T0 = home(12, 24, 9, 1);
/** Somebody looked at a time and left at once. */
const gone = (s: LakeWatch, who: string, at: number) => { look(s, who, at); alone(s, at); };
const A_RISE = (() => { const day = risesBetween(home(12, 23, 6), home(12, 23, 18)); return day[Math.floor(day.length / 2)]!; })();

test("the first look there has ever been reads as far back as the weed could tell, and a look a minute later finds nothing has moved", () => {
  const s = fresh(), f = look(s, "ellis", T0)!;
  expect(f).toMatchObject({ first: true, gap_ms: TIDE_BACK, from: T0 - TIDE_BACK }); expect(f.held).toEqual(heldBetween(T0 - TIDE_BACK, T0));
  expect(look(s, "ellis", T0 + MIN)).toBeUndefined();
  expect(look(s, "ellis", T0 + 3 * MIN)).toBeUndefined();
  expect(s.looked_at).toBe(T0 + 3 * MIN);
});

test("watch it and it doesn't move: a look every four minutes for three hours is never told anything; go away for three, and it is told once", () => {
  const s = fresh(); look(s, "ellis", T0);
  let t = T0; for (; t < T0 + 3 * HOUR; t += 4 * MIN) expect(look(s, "ellis", t + 4 * MIN)).toBeUndefined();
  alone(s, t);
  const back = t + 3 * HOUR, f = look(s, "ellis", back)!;
  expect(f).toMatchObject({ first: false, gap_ms: 3 * HOUR, from: t }); expect(f.held).toEqual(heldBetween(t, back));
  expect(f.rises).toBe(risesBetween(t + QUIET_MS, back).length); expect(f.rises).toBeGreaterThan(5);
  expect(look(s, "ellis", back + 2 * MIN)).toBeUndefined();
  expect(look(s, "ellis", back + 8 * MIN)).toMatchObject({ rises: 0, rings: [], gap_ms: 6 * MIN }); // still there: that quiet was told, and there has been none since
});

test("Birch's row: one comes out awake and never asks what's there; twelve minutes on a second looks, and no fish has risen for the first", () => {
  const r = A_RISE, s = fresh(); gone(s, "wren", r.at - 3 * HOUR);
  came(s, r.at - 12 * MIN);                                        // the first rower, by an ordinary step, and stays
  came(s, r.at - 10 * MIN); came(s, r.at - 8 * MIN);               // the two-minute stamps while they sit there change nothing
  const f = look(s, "second", r.at + 6_000)!;
  expect(f.rings.some((g) => g.out === r.out)).toBe(false);
  expect(f.rings).toEqual([]);
  expect(f.rises).toBe(risesBetween(r.at - 3 * HOUR + QUIET_MS, r.at - 12 * MIN).length);
  expect(f.held).toEqual(heldBetween(r.at - 3 * HOUR, r.at + 6_000)); // the tide is told all the same: nobody had looked
});

test("whoever comes alone still finds the rings from before they came, and none from after", () => {
  const r = A_RISE, before = fresh(); gone(before, "wren", r.at - 3 * HOUR);
  came(before, r.at + 4_000);
  expect(look(before, "birch", r.at + 10_000)!.rings.at(-1)).toMatchObject({ out: r.out, across: 5 });
  const after = fresh(); gone(after, "wren", r.at - 3 * HOUR);
  came(after, r.at - 4_000);
  expect(look(after, "birch", r.at + 10_000)!.rings.some((g) => g.out === r.out)).toBe(false);
});

test("the water takes five minutes to forget you: a rise in the first five of a quiet never happened", () => {
  const r = A_RISE, s = fresh(); gone(s, "wren", r.at - HOUR); gone(s, "wren", r.at - 2 * MIN); // left two minutes before it would have risen
  const f = look(s, "ash", r.at + 10_000 + QUIET_MS)!;
  expect(risesBetween(r.at - 2 * MIN, r.at + 10_000).length).toBeGreaterThan(0);
  expect(f.rises).toBe(risesBetween(r.at - 2 * MIN + QUIET_MS, r.at + 10_000 + QUIET_MS).length);
  expect(f.gap_ms).toBe(QUIET_MS + 2 * MIN + 10_000);
});

test("two come up together: the second is told the same as the first, the first isn't told twice, and a third who is late finds still water", () => {
  const r = A_RISE, at = r.at + 10_000;
  const s = fresh(); gone(s, "wren", at - 3 * HOUR);
  const one = look(s, "birch", at)!, two = look(s, "reed", at + 20_000)!;
  expect(one.rings.at(-1)).toMatchObject({ out: r.out, across: 5 });
  expect(two).toMatchObject({ held: one.held, rises: one.rises, gap_ms: one.gap_ms, from: one.from, first: false });
  expect(two.rings.map((g) => g.out)).toEqual(one.rings.filter((g) => g.across <= 35).map((g) => g.out)); // the same rings, twenty seconds wider; any past ninety are gone
  expect(two.rings.at(-1)).toMatchObject({ out: r.out, across: 15 });
  expect(look(s, "birch", at + 30_000)).toBeUndefined();
  expect(s.heard).toEqual(["birch", "reed"]);
  expect(look(s, "ash", at + TELLING_MS + 1)).toBeUndefined();
  expect(s.heard).toEqual([]); // nobody's name is kept past the telling
  const w = fresh(); gone(w, "wren", r.at - 3 * HOUR); look(w, "birch", r.at - 10_000); // the first is there ten seconds before a fish would have risen
  expect(look(w, "reed", r.at + 10_000)!.rings.some((g) => g.out === r.out)).toBe(false); // so it doesn't, and the second has no ring of it
});

test("a name goes when its telling is a minute old, with no second look needed", () => {
  const s = fresh(); look(s, "ellis", T0);
  forget(s, T0 + 30_000); expect(s.heard).toEqual(["ellis"]);
  forget(s, T0 + TELLING_MS); expect(s.heard).toEqual([]);
});

test("a row that isn't a watch is not read as one, and one that is comes back whole and its own", () => {
  const ok = fresh();
  for (const bad of [null, {}, { ...ok, looked_at: "then" }, { ...ok, from: NaN }, { ...ok, heard: undefined }, { ...ok, quiet_to: undefined }, { ...ok, told_quiet: [1] }]) expect(fittingWatch(bad)).toBeNull();
  const s = fresh(); look(s, "ellis", T0);
  const back = fittingWatch({ ...JSON.parse(JSON.stringify(s)), check_at: 5 })!;
  expect(back).toEqual(s); back.heard.push("x"); back.told_quiet![0] = 0; expect(s.heard).toEqual(["ellis"]); expect(s.told_quiet![0]).not.toBe(0);
  expect(fittingWatch(fresh())).toEqual(fresh());
});

// The words: the reach reads the water by its reeds and the lake has only the water; rings want still water and some light;
// unread weather says less; and nothing ever says what made a ring.

const after = (lastLook: number, at: number, who = "ellis") => { const s = fresh(); gone(s, "wren", lastLook); return look(s, who, at)!; };
const DAYLIGHT = { phase: "day", still: true } as const, UNREAD = { phase: "day", still: null } as const;

test("the morning after the night my seat stopped: three fingers of wet reed, said as a fall somebody saw the top of", () => {
  const f = after(home(12, 24, 0, 53), T0);
  expect(wordsOf(f, "reach", T0, UNREAD)).toBe("The reed stems at the lake's mouth are dark and wet three fingers above the water: it has gone down that far since anyone last looked. It's on its way back up.");
  expect(wordsOf(f, "lake", T0, UNREAD)).toBeUndefined(); // out there, there's nothing to read it by
  expect(wordsOf(f, "jetty", T0, DAYLIGHT)).toBeUndefined();
  expect(wordsOf(f, "reach", T0, { phase: "night", still: null })).toBeUndefined(); // and in the dark, nothing to read it with
});

test("a high that came and went between two looks is a high water nobody saw; a fall from the last look is not", () => {
  expect(wordsOf(after(home(12, 23, 15), T0), "reach", T0, UNREAD)).toBe("The reed stems at the lake's mouth are dark and wet three fingers above the water, from a high water nobody saw. It's on its way back up.");
  const fall = after(home(12, 24, 14, 1), home(12, 24, 16, 1));   // his case: two hours of a falling tide, no high in it
  expect(fall.held.highs).toBe(0);
  expect(wordsOf(fall, "reach", home(12, 24, 16, 1), UNREAD)).toBe("The reed stems at the lake's mouth are dark and wet a finger's width above the water: it has gone down that far since anyone last looked. It's still going down.");
});

test("a tide that came up while nobody looked is said as that, and a gap too short to move it says nothing of the reeds", () => {
  const top = home(12, 24), up = after(top - 5 * HOUR, top - 10 * MIN);
  expect(wordsOf(up, "reach", top - 10 * MIN, UNREAD)).toContain("higher among the reed stems");
  expect(wordsOf(after(T0 - 20 * MIN, T0), "reach", T0, UNREAD)).toBeUndefined();
});

test("rings: said by where and how wide, only on still water that somebody has read, and in the dark only heard, and only just after", () => {
  const r = A_RISE, at = r.at + 6_000, f = after(r.at - 20 * MIN, at);
  const said = wordsOf(f, "lake", at, DAYLIGHT)!;
  expect(said).toMatch(/^(Close by the boat|A little way off|Far out), a ring is spreading on the water, still small and sharp/);
  expect(said).toMatch(/Whatever made (it|them) isn't there now\.$/);
  expect(wordsOf(f, "lake", at, { phase: "day", still: false })).toBeUndefined();
  expect(wordsOf(f, "lake", at, UNREAD)).toBeUndefined();
  expect(wordsOf(f, "lake", at, { phase: "night", still: true })).toContain("something touched the surface, once");
  const old: Found = { ...f, rings: [{ out: 0.5, across: 25 }] };
  expect(wordsOf(old, "lake", at, { phase: "night", still: true })).toBeUndefined();
});

test("two rings: the older is wider, and it is said to lie where it rose, not beyond because it is older", () => {
  const f = after(T0 - HOUR, T0), say = (rings: Found["rings"]) => wordsOf({ ...f, rings }, "lake", T0, DAYLIGHT)!;
  expect(say([{ out: 0.258, across: 30 }, { out: 0.706, across: 3 }])).toBe("Far out, a ring is spreading on the water, still small and sharp, and an older one is fading nearer in. Whatever made them isn't there now.");
  expect(say([{ out: 0.9, across: 30 }, { out: 0.2, across: 3 }])).toContain("Close by the boat, a ring is spreading on the water, still small and sharp, and an older one is fading beyond it.");
  expect(say([{ out: 0.9, across: 40 }, { out: 0.1, across: 20 }, { out: 0.5, across: 3 }])).toContain("and older ones are fading here and there. Whatever made them");
  expect(say([{ out: 0.5, across: 3 }])).toBe("A little way off, a ring is spreading on the water, still small and sharp. Whatever made it isn't there now.");
});

test("three days of looks, every twenty-three minutes from both places: whole sentences, and never a word for what made the ring", () => {
  const said = new Set<string>();
  for (let t = home(12, 20, 5), n = 0; t < home(12, 23, 5); t += 23 * MIN, n++) {
    const w = wordsOf(after(t - 23 * MIN, t), n % 2 ? "lake" : "reach", t, { phase: sunOverYard(t).phase, still: true });
    if (!w) continue;
    said.add(w.replace(/^(Close by the boat|A little way off|Far out)/, "Somewhere"));
    expect(w).toMatch(/^[A-Z][^]*\.$/); expect(w).not.toMatch(/,,|,\.|\.\.|null|undefined|NaN|fish|trout|pike|roach/i);
  }
  expect(said.size).toBeGreaterThan(5);
});
