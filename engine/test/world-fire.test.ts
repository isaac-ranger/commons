/**
 * The fire's own tests, beside the frozen acceptance test: written by the executor
 * seat for what the spec left to the build, each pinned so a reviewer can flip a decision in one place and see what moves. fire.py's
 * strict floors, a log on embers, which places face the hearth, one fire in words on both sides, a route that knows no kind, and the
 * moments the hearth hears. Through the real doors: the engine's intent for a look, core.apply for an act, windowRoute for the page.
 */
import { baseHouseAt } from "../../interaction/base-house.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import kinds from "../src/world/kinds/index.ts";
import { HEARTHS, POPS, SETTLE, WOODPILE, hearthsAt } from "../src/world/kinds/fire.ts";
import { intent } from "../src/world/intent.ts";
import { windowRoute } from "../src/world/window-route.ts";

const ROOT = join(import.meta.dir, "../.."), WALKS = baseHouseAt(ROOT).walks, MIN = 60_000, T0 = Date.UTC(2026, 10, 6, 20);
const FIRE = "living-fire";
const open: WorldCore[] = [], dirs: string[] = [];
afterEach(() => { for (const c of open.splice(0)) try { c.close(); } catch {} for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(homes: Record<string, string> = { reed: "living/hearthrug", jo: "living/armchair" }, use: Kind[] = kinds) {
  const dir = mkdtempSync(join(tmpdir(), "fire-own-")); dirs.push(dir);
  const file = join(dir, "homes.json");
  writeFileSync(file, JSON.stringify({ homes }));
  let now = T0;
  const logs: string[] = [];
  const core = new WorldCore({ folder: join(dir, "world"), walks: WALKS, homes: file, kinds: use, now: () => now, realClock: false, log: (l) => logs.push(l) });
  core.start(); open.push(core);
  const seen = (who: string) => { const e = core.entity(who)!; return { rev: e.rev, acts: e.acts }; };
  const route = (name: string, body: unknown) => intent(core, name, body as any, null);
  const http = windowRoute(core, route, WALKS, join(dir, "empty-live"));
  const request = async (who: string, path: string, body?: unknown, method?: string) => {
    const r = await http(who, path, new Request("http://fixture" + path, { method: method ?? (body === undefined ? "GET" : "POST"), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    return { status: r.status, ...(await r.json() as any) };
  };
  /** The fire's line in an agent's look (a seat's, so it keeps them awake), or undefined. */
  const line = async (who: string) => ((await route(who, { verb: "look", route: "seat" })).view.here as any[]).find((h) => h.kind === "fire");
  /** The fire as the person's page lists it for `who`, or undefined. */
  const page = async (who: string) => ((await request(who, "/api/things")).things as any[]).find((t) => t.kind === "fire");
  const lay = (who: string) => core.apply(who, { op: "fire.lay", id: FIRE }, { seen: seen(who) });
  /** Every loud line told to each of `names`, as it's sent: when (minutes from T0), the words, and whether it rang. */
  const ears = (names: string[]) => {
    const heard: Record<string, { min: number; words: string; ring: boolean }[]> = {};
    for (const n of names) { heard[n] = []; core.listen(n, (t) => { if (t.event.world.kind === "fire") heard[n]!.push({ min: (t.at - T0) / MIN, words: String(t.event.world.words), ring: t.ring }); }); }
    return heard;
  };
  return { core, logs, seen, request, line, page, lay, ears, at(min: number) { now = T0 + min * MIN; core.advanceTo(now); } };
}

test("fire.py's floors are strict, on both sides: two logs read burning at exactly 60 minutes left, low at 25, embers at 5, cold exactly an hour after the last flame", async () => {
  const w = world();
  expect(w.lay("reed").ok).toBe(true);
  expect(w.lay("reed").ok).toBe(true); // 90 minutes of fuel, laid at T0: the last flame dies at +90
  for (const [min, phase, words] of [[29, "roaring", /^A big fire, 2 logs on the grate: /], [30, "burning", /^A steady fire, 2 logs on the grate: /],
    [64, "burning", /^A steady fire, 1 log on the grate: /], [65, "low", /^Low flames on the last log: /], [84, "low", /^Low flames/],
    [85, "embers", /^Down to embers: /], [90, "embers", /^Down to embers: /], [149, "embers", /^Down to embers: /], [150, "cold", /^The grate is dark beside the basket of split oak\.$/]] as const) {
    w.at(min);
    expect([min, (await w.page("jo")).state.phase]).toEqual([min, phase]);
    expect([min, (await w.line("reed")).words]).toEqual([min, expect.stringMatching(words)]);
    // since/sure: when the phase began, by the fire's own clock, the same on both sides
    if (min === 30) expect((await w.page("jo")).state).toEqual({ phase: "burning", logs: 2, fuel: 60, ember: 60, since: T0 + 30 * MIN, sure: true });
    if (min === 90) expect((await w.page("jo")).state).toEqual({ phase: "embers", logs: 0, fuel: 0, ember: 60, since: T0 + 85 * MIN, sure: true });
  }
});

test("a log on embers catches rather than lights, burns 45 minutes from when it's laid, and the coals glow a full hour after its last flame", async () => {
  const w = world();
  expect(w.lay("reed").words).toBe("You lay a fire and light it. Kindling crackles, then the first log catches."); // a cold hearth: laid and lit
  w.at(50); // the last flame died at +45
  expect((await w.page("jo")).state).toEqual({ phase: "embers", logs: 0, fuel: 0, ember: 55, since: T0 + 40 * MIN, sure: true });
  const again = w.lay("reed");
  expect(again).toMatchObject({ ok: true, id: FIRE, phase: "burning" });
  expect(again.words).not.toMatch(/light/);
  expect((await w.page("jo")).state).toEqual({ phase: "burning", logs: 1, fuel: 45, ember: 60, since: T0 + 50 * MIN, sure: true }); // burning from the lay
  w.at(50 + 45 + 59);
  expect((await w.page("jo")).state.phase).toBe("embers");
  w.at(50 + 45 + 60);
  expect((await w.page("jo")).state.phase).toBe("cold");
});

test("only the fire's side of the living room: every place that faces it reads it, lists it and may lay on it; the north doorway behind the chimney breast and the hall outside get none of it", async () => {
  const walk = JSON.parse(readFileSync(join(WALKS, "living.json"), "utf8"));
  const places = Object.keys(walk.places), faces = HEARTHS.find((h) => h.id === FIRE)!.faces;
  // the hearth's places are the walk's own: real places that see the fire, every one of them but the doorway behind the breast
  expect(faces.filter((p) => !places.includes(p))).toEqual([]);
  // and the doorway's own look agrees: its words put the hearth's room side behind the breast, so it lists neither the fire nor
  // the mantel ("the fire is listed as in view, while the words say the hearth is on the
  // chimney's far side")
  expect(places.filter((p) => walk.places[p].see?.includes("fire") && !faces.includes(p))).toEqual([]);
  expect(walk.places["north-door"].see).not.toContain("mantel");
  const homes: Record<string, string> = { hall: "halls/g-north-living" };
  for (const p of places) homes[`at-${p}`] = `living/${p}`;
  const w = world(homes);
  for (const [who, at] of Object.entries(homes)) {
    const near = at.startsWith("living/") && faces.includes(at.slice("living/".length));
    // the chimney shows to everyone's page; only the hearth's own places get its state and may lay
    const p = await w.page(who);
    expect([who, !!(await w.line(who)), !!p, typeof p?.state?.phase === "string", w.lay(who).ok]).toEqual([who, near, true, near, near]);
  }
});

test("the chimney, seen from outside (the human behind this repository: \"It should show to humans and to agents\"): smoke or none, to every page and to anyone in the garden or the glade, and nothing else of the room", async () => {
  const w = world({ reed: "living/hearthrug", garden: "grounds/" + Object.keys(JSON.parse(readFileSync(join(WALKS, "grounds.json"), "utf8")).places)[0], hall: "halls/g-north-living" });
  // cold: no smoke, and the garden reads nothing of the fire
  expect((await w.page("garden")).state).toEqual({ chimney: "none" });
  expect(await w.line("garden")).toBeUndefined();
  expect(w.lay("reed").ok).toBe(true);
  // lit: the page from the garden and from the hall says smoke and nothing more; the garden's look says so; the hall's says nothing
  for (const who of ["garden", "hall"]) {
    const p = await w.page(who);
    expect(p.state).toEqual({ chimney: "smoke" });
    expect(p.acts).toEqual([]);
  }
  expect(String((await w.line("garden"))?.text ?? (await w.line("garden"))?.words ?? "")).toContain("chimney");
  expect(await w.line("hall")).toBeUndefined();
  expect(w.lay("garden").ok).toBe(false);
  // a walker's own things read (not a page): the garden has the chimney, the hall none of the fire
  const own = async (who: string) => (((await intent(w.core, who, { verb: "things", route: "seat" } as any, null)) as any).things as any[]).find((t) => t.kind === "fire");
  expect((await own("garden"))?.state).toEqual({ chimney: "smoke" });
  expect(await own("hall")).toBeUndefined();
});

test("the page and the look say the same words at the same moment; the texture moves with the minutes, never with looking", async () => {
  const w = world();
  w.lay("reed"); w.lay("reed"); // roaring until +30
  const roaring = new Set<string>();
  for (let min = 0; min < 60; min += 3) {
    w.at(min);
    const look = (await w.line("reed")).words, onPage = (await w.page("jo")).words, again = (await w.line("reed")).words;
    expect([min, onPage]).toEqual([min, look]); // one fire in words, on both sides at once
    expect(again).toBe(look); // a second look in the same minute reads the same: looking moves nothing
    if (min < 30) roaring.add(look);
  }
  expect(roaring.size).toBeGreaterThan(1); // the same phase and logs, and the sound and light still change as it burns
});

test("every shared thing by one route: a kind the route has never heard of is listed and acted on through /api/things, and a share that throws or tries to write is left out and changes nothing", async () => {
  const bench: Kind = {
    kind: "bench",
    seeds: () => [{ id: "test-bench", room: "living", place: "sofa", data: { sat: 0 } }],
    describe: (e, viewer) => (viewer.room === e.room && viewer.place === e.place ? `A bench, sat on ${e.data.sat} times.` : undefined),
    share: (e, viewer) => (viewer.room === e.room && viewer.place === e.place ? { state: { sat: e.data.sat }, acts: ["sit"] } : undefined),
    verbs: { "bench.sit": { seen: "acts", requireSeen: true, run: (_actor, args, ctx) => { const b = ctx.entity(String(args.id)); return ctx.update(b.id, { sat: b.data.sat + 1 }).ok ? { ok: true, words: "You sit." } : { ok: false, why: "no" }; } } },
  };
  const broken: Kind = { kind: "broken", seeds: () => [{ id: "test-broken", room: "living", place: "sofa", data: {} }], share: () => { throw new Error("splinters"); } };
  const greedy: Kind = { kind: "greedy", seeds: () => [{ id: "test-greedy", room: "living", place: "sofa", data: { n: 0 } }], share: (_e, _v, ctx) => { ctx.set({ n: 1 }); return { state: {}, acts: [] }; } };
  const w = world({ sitter: "living/sofa", away: "library/window" }, [bench, broken, greedy]);
  const greedyRow = JSON.stringify(w.core.entity("test-greedy"));
  const read = await w.request("sitter", "/api/things");
  expect(read.status).toBe(200);
  expect(read.things).toEqual([{ id: "test-bench", kind: "bench", at: { room: "living", place: "sofa" }, state: { sat: 0 }, words: "A bench, sat on 0 times.", acts: ["sit"], seen: w.seen("sitter") }]);
  expect(w.logs.filter((l) => /test-(broken|greedy)/.test(l)).length).toBe(2); // each left out, and said why
  expect(JSON.stringify(w.core.entity("test-greedy"))).toBe(greedyRow);
  const sat = await w.request("sitter", "/api/things", { id: "test-bench", act: "sit", seen: read.things[0].seen });
  expect([sat.status, sat.ok, sat.words]).toEqual([200, true, "You sit."]);
  expect(w.core.entity("test-bench")!.data.sat).toBe(1);
  // only what it offers, only where it reaches, and only by GET or POST
  expect((await w.request("sitter", "/api/things", { id: "test-bench", act: "lay", seen: w.seen("sitter") })).status).toBe(409);
  expect((await w.request("away", "/api/things", { id: "test-bench", act: "sit", seen: w.seen("away") })).status).toBe(409);
  expect((await w.request("sitter", "/api/things", undefined, "PUT")).status).toBe(405);
  expect(w.core.entity("test-bench")!.data.sat).toBe(1);
  for (const f of ["engine/src/world/window-route.ts", "interaction/window-api.ts"]) expect([f, /fire/i.test(readFileSync(join(ROOT, f), "utf8"))]).toEqual([f, false]); // the route names no kind
});

test("the hearth hears its moments: the others awake there hear who laid a log, the fire settling and its pops; the layer, a sleeper, the north doorway and the library hear none, and none rings", async () => {
  const w = world({ reed: "living/hearthrug", jo: "living/armchair", wren: "living/sofa", door: "living/north-door", faraway: "library/window" });
  const heard = w.ears(["reed", "jo", "wren", "door", "faraway"]);
  for (const who of ["reed", "jo", "door", "faraway"]) await w.line(who); // they look, so they're awake (jo too, so they could hear their own log); wren sleeps on the sofa
  const laid = w.lay("jo"); // a cold hearth, laid and lit: jo is told in the reply, the hearth in the room
  expect(laid.words).toBe("You lay a fire and light it. Kindling crackles, then the first log catches.");
  expect(heard.reed).toEqual([{ min: 0, words: "Jo lays a fire and lights it. Kindling crackles, then the first log catches.", ring: false }]);
  for (let min = 5; min <= 45; min += 5) { w.at(min); await w.line("reed"); } // reed stays and looks now and then; jo just sits
  const said = (who: string) => heard[who]!.map((h) => h.words);
  // one log at T0: burning to +20, low to +40, then embers. Reed hears each drop as it comes, and the moments between
  expect(heard.reed!.find((h) => h.min === 20)?.words).toBeOneOf([...SETTLE.low!]);
  expect(heard.reed!.find((h) => h.min === 40)?.words).toBeOneOf([...SETTLE.embers!]);
  const moments = heard.reed!.filter((h) => ![0, 20, 40].includes(h.min));
  expect(moments.length).toBeGreaterThan(0);
  for (const m of moments) expect(m.words).toBeOneOf([...POPS[m.min < 20 ? "burning" : "low"]!, ...WOODPILE[m.min < 20 ? "burning" : "low"]!]);
  expect(said("jo").some((s) => s.startsWith("Jo lays"))).toBe(false); // never their own log back
  expect(heard.jo!.length).toBeGreaterThan(0); // but the hearth while they're awake beside it (for half an hour after they last looked or acted)
  expect([heard.wren, heard.door, heard.faraway]).toEqual([[], [], []]);
  expect(Object.values(heard).flat().some((h) => h.ring)).toBe(false);
});

test("moments are dealt like a deck: none comes back before the rest of its stage has had a turn, none twice running, and Ash's woodpile lines are dealt in", async () => {
  const w = world();
  for (let i = 0; i < 10; i++) expect(w.lay("reed").ok).toBe(true); // 450 minutes of fuel: roaring until +390
  const heard = w.ears(["reed"]);
  for (let min = 10; min < 390; min += 10) { w.at(min); await w.line("reed"); } // reed sits by it, awake, the whole time
  const dealt = heard.reed!.map((h) => h.words);
  const pool = [...POPS.roaring!, ...WOODPILE.roaring!];
  expect(dealt.length).toBeGreaterThan(3 * pool.length);
  for (const d of dealt) expect(d).toBeOneOf(pool);
  for (let i = 0; i + pool.length <= dealt.length; i += pool.length) expect(new Set(dealt.slice(i, i + pool.length)).size).toBe(pool.length); // each deck whole
  for (let i = 1; i < dealt.length; i++) expect([i, dealt[i]]).not.toEqual([i, dealt[i - 1]]);
  for (const ash of WOODPILE.roaring!) expect(dealt).toContain(ash);
}, 60_000);

test("the hearths as the house outside the room can know them: the same phase and since as the page, and no hand", async () => {
  const w = world();
  const hearths = () => hearthsAt((id) => w.core.entity(id) as any, w.core.now());
  expect(hearths()).toEqual(HEARTHS.map((h) => ({ id: h.id, room: h.room, phase: "cold", since: null, logs: 0, fuel: 0, ember: 0, laid: 0 })));
  expect(w.lay("reed").ok).toBe(true);
  w.at(30);
  const page = (await w.page("jo")).state;
  const living = hearths().find((h) => h.id === FIRE)!;
  expect(living).toEqual({ id: FIRE, room: "living", phase: page.phase, since: page.since, logs: page.logs, fuel: page.fuel, ember: page.ember, laid: 1 });
  expect(JSON.stringify(hearths())).not.toContain("reed");   // who laid it stays in the row
  w.at(30 + 45 + 60);
  expect(hearths().find((h) => h.id === FIRE)!.phase).toBe("cold");
});
