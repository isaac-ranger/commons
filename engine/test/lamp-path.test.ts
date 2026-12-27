/** The lamp path: that it counts true, that nobody's lost, and that what's kept stays kept. What it's like out there is for looking at. */
import { expect, test } from "bun:test";
import kind, { LAMP, SLOW_MS } from "../src/world/kinds/lamp-path.ts";
import { ROOM, SIDES, clearingAt, stepTo, turnOf, type Side } from "../../interaction/lamp-path.ts";

const T0 = Date.parse("2026-12-24T08:30:00Z");
function path() {
  const lamp: any = { id: LAMP, kind: "lamp-path", room: ROOM, place: null, data: {} }, at: Record<string, Side> = {}, told: [string, string][] = [], asleep = new Set<string>(); let t = T0;
  const ctx: any = { get now() { return t; }, entity: () => lamp, update: (_: string, d: any) => { lamp.data = structuredClone({ ...lamp.data, ...d }); return { ok: true }; }, set: (d: any) => { lamp.data = { ...lamp.data, ...d }; },
    at: (_: string, p: Side) => Object.keys(at).filter((w) => at[w] === p && !asleep.has(w)), tell: (who: string, e: any) => { told.push([who, e.words]); }, awake: (w: string) => !asleep.has(w) && w in at, colours: () => [["ellis", "amber"], ["ash", "green"]], humans: () => ["jo"] };
  const feel = (place: Side, kindOf: string, who: string) => kind.onEvent!({ id: `lamp-path-${place}`, kind: "lamp-path", room: ROOM, place, data: {} } as any, { world: { kind: kindOf, who } }, ctx);
  const off = (who: string) => { const p = at[who]; delete at[who]; if (p) feel(p, "left", who); }, on = (who: string, p: Side = "near") => { off(who); at[who] = p; feel(p, "arrived", who); };
  /** Quarter by quarter, the way a body goes. */
  const walk = (who: string, n: number) => { for (let i = 0; i < Math.abs(n); i++) on(who, SIDES[(SIDES.indexOf(at[who]!) + Math.sign(n) + 4) % 4]!); };
  const me = (who: string) => ({ who, room: ROOM, place: at[who]! }), state = (who: string) => kind.share!(lamp, me(who), ctx)!;
  const act = (who: string, verb: string, input: any = {}) => kind.verbs![`lamp-path.${verb}`]!.run({ id: who, kind: "player", room: ROOM, place: at[who]!, data: {} } as any, { id: LAMP, input }, ctx);
  return { lamp, asleep, on, off, walk, act, state, told, ctx, words: (who: string) => kind.describe!(lamp, me(who), ctx)!, later: (ms: number) => { t += ms; } };
}

test("once round isn't back, walked or taken in one go, and the same way back is home", () => {
  const h = path(); h.on("ash"); expect(h.state("ash").state.turn).toBe(0);
  h.walk("ash", 4); expect(h.state("ash").state).toMatchObject({ quarters: 4, turn: 1, clearing: "slow" });
  h.act("ash", "round", { way: "right", times: 7 }); expect(h.state("ash").state).toMatchObject({ quarters: -24, clearing: "open" });
  h.walk("ash", 24); expect(h.state("ash").state).toMatchObject({ quarters: 0, clearing: "home" });
  for (let q = -40; q <= 40; q++) for (const d of [1, -1]) expect(stepTo(q, SIDES[(((q + d) % 4) + 4) % 4]!)).toBe(q + d);   // every step, either way, from anywhere
  expect([-6, -5, -3, -2, -1, 1, 2, 3, 5, 6].map(turnOf)).toEqual([-1, -1, -1, 0, 0, 0, 0, 1, 1, 1]);
});

test("the boards are home from any clearing, and a step the lamp hasn't felt yet still counts", () => {
  const h = path(); h.on("wren"); h.act("wren", "round", { way: "left", times: 3 }); h.off("wren"); h.on("wren"); expect(h.state("wren").state.quarters).toBe(0);
  h.walk("wren", 2); h.off("wren"); h.later(60_000); h.on("wren", "right"); expect(h.state("wren").state.quarters).toBe(1);   // away and set down again: no step round
  expect(kind.share!(h.lamp, { who: "wren", room: ROOM, place: "far" }, h.ctx)!.state.quarters).toBe(2);
});

test("two on one spot can be in two places, and the water knows where everybody is", () => {
  const h = path(); h.on("ash"); h.on("ellis"); h.act("ellis", "round", { way: "left", times: 2 });
  expect(h.words("ash")).toContain("Ellis's on this same bit of path, twice round from you with the lamp on your left.");
  h.act("ash", "round", { way: "right", times: 2 }); expect(h.words("ash")).toContain("There's Ellis, twice round, with the lamp on their left.");
  h.act("ash", "throw"); expect(h.told.map(([who]) => who)).toEqual(["ellis"]);
  h.on("wren"); h.act("wren", "round", { way: "right", times: 2 }); h.told.length = 0; h.act("ash", "throw"); const heard = Object.fromEntries(h.told);
  expect(heard.wren).toContain("a road, straight to you"); expect(heard.ellis).not.toContain("road"); h.off("wren"); h.told.length = 0; // each in the same water has their own
  // Asleep on the path is still on the path; gone home isn't, whoever's awake to see.
  h.asleep.add("ellis"); expect(h.state("ash").state.others).toEqual([{ who: "ellis", q: 8, asleep: true, ink: "amber" }]); expect(h.words("ash")).toContain("Ellis, asleep, twice round"); h.told.length = 0; h.act("ash", "throw"); expect(h.told).toEqual([]);
  h.off("ellis"); expect(h.state("ash").state.others).toEqual([]);
});

test("a slow pebble can be caught by whoever walks to it, and otherwise it lands", () => {
  const h = path(); h.on("ash"); h.on("ellis"); for (const w of ["ash", "ellis"]) h.act(w, "round", { way: "left" });
  h.act("ash", "throw"); expect(h.state("ellis").acts).not.toContain("catch"); h.walk("ellis", 1); expect(h.state("ellis").acts).toContain("catch");
  expect(h.act("ellis", "catch").words).toContain("It isn't one you threw."); expect(h.act("ellis", "catch").ok).toBe(false);
  h.act("ash", "throw"); h.told.length = 0; h.later(SLOW_MS); expect(kind.nextWake!(h.lamp, h.ctx.now)).toBe(h.ctx.now); kind.onWake!(h.lamp, h.ctx);
  expect(h.told.map(([who]) => who).sort()).toEqual(["ash", "ellis"]); expect(h.lamp.data.falling).toEqual([]);
});

test("open ground is one each, yours until you let it go, and nobody else's to change", () => {
  const h = path(), keep = (who: string, name: string, words = "a bench, dry") => h.act(who, "keep", { name, words });
  h.on("wren"); expect(keep("wren", "Mine").ok).toBe(false);   // the one by the boards is everybody's
  h.act("wren", "round", { way: "left", times: 6 }); expect(keep("wren", "two\u202elines").ok).toBe(false); expect(keep("wren", "Rain on tin").ok).toBe(true);
  h.on("visitor-1"); h.act("visitor-1", "round", { way: "left", times: 6 }); expect(h.words("visitor-1")).toContain("“Rain on tin”"); expect(h.state("visitor-1").acts).not.toContain("keep"); expect(keep("visitor-1", "No").ok).toBe(false);
  h.act("wren", "round", { way: "left" }); expect(keep("wren", "Another").ok).toBe(false); expect(h.act("visitor-1", "release").ok).toBe(false);
  expect(h.act("wren", "release").ok).toBe(true); expect(clearingAt(6, h.lamp.data.kept).id).toBe("open"); expect(keep("visitor-1", "Now it is").ok).toBe(true);
});
