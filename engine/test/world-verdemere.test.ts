/**
 * Verdemere — Quantum Exploration Island walkthrough.
 *
 * Craft-first, real-mudlib verification (vehicle + verdemere + weather together):
 * 1. Crossing law: only the Verdemere boat lands on island/shingle (no dory shortcut), requires
 *    2–6 hands aboard outbound, and opens Expedition #1 once on landing.
 * 2. Quantum collapse & emergent geography across two expeditions:
 *    - Expedition #1 (Wren & Birch sail over): light unfinished glimpse -> co-authored witness & name ->
 *      refracted disagreement left open without a forced vote -> physical leaf tucked into wet ground
 *      uphill -> per-expedition cap holds quietly -> sail home and tie up.
 *    - Expedition #2 (Ash & Ellis sail back): the leaf tucked uphill on Expedition #1 has washed
 *      down the emergent watershed onto the shingle between the Two Quills; revisiting an earlier hex
 *      evolves it to Depth 2; shared motifs awaken as living currents; atlas & hex SVG stay clean and
 *      private (no observer surveillance).
 * 3. Alone-safety & empty-boat tide:
 *    - Crewmate awake aboard the Verdemere alongside Two Quills counts as beach company for the first
 *      person stepping ashore (a rider out at sea does not).
 *    - When a companion falls asleep leaving one explorer alone ashore past the grace window, that lone
 *      explorer awakes at `lighthouse/foot` with salt drying on one sleeve and a lingering glimpse (even
 *      through `come_in`), and the wholly empty boat rides the tide home to her berth while closing the
 *      expedition. Anyone still aboard stays in command.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldCore, type Kind } from "../src/world/core.ts";
import { intent } from "../src/world/intent.ts";
import { AgentDoorClient } from "../src/agent-door.ts";
import kinds from "../src/world/kinds/index.ts";
import vehicle from "../src/world/kinds/vehicle.ts";
import wall from "../src/world/kinds/wall.ts";
import verdemere, { ALONE_GRACE_MS, ISLAND_FOOTPRINT, isOpenSea, VERDEMERE_ID } from "../src/world/kinds/verdemere.ts";
import islandWeather, { islandBearing } from "../src/world/kinds/island.ts";
import { renderVerdemerePanel, renderVerdemereSvg } from "../../home/web/visit/verdemere-map.js";

const WALKS = join(import.meta.dir, "../../godot/data/walk");
const T0 = Date.parse("2026-12-01T21:00:00Z");

function feeds(clock: () => number, o: { fogM?: number | null; cfs?: number | null; windKn?: number } = {}): Kind[] {
  const obsAt = () => new Date(clock() - 10 * 60_000).toISOString();
  return [
    { kind: "fog", seeds: () => [{ id: "fog", room: null, place: null, data: o.fogM ? { reading: { observed_at: obsAt(), visibility_m: o.fogM } } : {} }] },
    { kind: "river-gauge", seeds: () => [{ id: "river-gauge", room: null, place: null, data: o.cfs !== undefined ? { reading: { observed_at: obsAt(), cfs: o.cfs } } : {} }] },
    { kind: "wind", seeds: () => [{ id: "wind", room: null, place: null, data: { reading: { observed_at: obsAt(), speed_kn: o.windKn ?? 12, from_deg: 280, gust_kn: 16, known: true, source: "KXYZ", age_min: 10, words: "" } } }] },
  ];
}

function makeWorld(homesMap: Record<string, string>, opts: { fogM?: number | null; cfs?: number | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "quantum-verdemere-"));
  const homes = join(dir, "homes.json");
  writeFileSync(homes, JSON.stringify({ homes: homesMap }));
  let clock = T0;
  const core = new WorldCore({
    folder: join(dir, "world"),
    walks: WALKS,
    homes,
    kinds: [vehicle, verdemere, islandWeather, islandBearing, ...feeds(() => clock, opts)],
    now: () => clock,
    comeInFor: Object.keys(homesMap),
    displayName: (id) => id[0]!.toUpperCase() + id.slice(1),
    log: () => {},
  });
  core.start();
  const where = (who: string) => (core.apply(who, { op: "where" }) as any).where as { at: { room: string; place: string }; rev: number };
  const step = (who: string, room: string, place: string) => core.apply(who, { op: "step", from: where(who), to: { room, place } });
  const advance = (ms: number) => { clock += ms; core.advanceTo(clock); };
  const rowAll = (crew: string[]) => {
    for (let i = 0; i < 20; i++) {
      let pulled = false;
      for (const m of crew) {
        const r = core.apply(m, { op: "pull" });
        if (r.ok) pulled = true;
      }
      if (!pulled) break;
    }
  };
  const sailToIsland = (crew: string[]) => {
    for (const m of crew) expect(core.apply(m, { op: "aboard" }).ok).toBe(true);
    const helm = crew[0]!;
    expect(core.apply(helm, { op: "boat.raise" }).ok).toBe(true);
    expect(core.apply(helm, { op: "boat.untie" }).ok).toBe(true);
    expect(core.apply(helm, { op: "boat.course", edge: "out-to-the-pool" }).ok).toBe(true);
    rowAll(crew);
    expect(core.apply(helm, { op: "boat.course", edge: "down-the-reach" }).ok).toBe(true);
    rowAll(crew);
    expect(core.apply(helm, { op: "boat.course", edge: "across-the-lake" }).ok).toBe(true);
    advance(25 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "through-the-cut" }).ok).toBe(true);
    advance(15 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "out-to-sea" }).ok).toBe(true);
    advance(10 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "into-the-cove" }).ok).toBe(true);
    advance(10 * 60_000);
    expect(core.apply(helm, { op: "boat.land" }).ok).toBe(true);
    // Arrival rings every rider aboard; crew checks the cove as she comes alongside.
    for (const m of crew) core.apply(m, { op: "notice", from: where(m) });
  };
  const sailHome = (crew: string[]) => {
    for (const m of crew) {
      const ent = core.entity(m);
      if (!ent?.carried_by) expect(core.apply(m, { op: "aboard" }).ok).toBe(true);
    }
    const helm = crew[0]!;
    expect(core.apply(helm, { op: "boat.course", edge: "out-of-the-cove" }).ok).toBe(true);
    advance(10 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "home-to-the-bar" }).ok).toBe(true);
    advance(10 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "in-through-the-cut" }).ok).toBe(true);
    advance(15 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "up-the-lake" }).ok).toBe(true);
    advance(25 * 60_000);
    expect(core.apply(helm, { op: "boat.course", edge: "up-the-reach" }).ok).toBe(true);
    rowAll(crew);
    expect(core.apply(helm, { op: "boat.course", edge: "home-to-the-berth" }).ok).toBe(true);
    rowAll(crew);
    expect(core.apply(helm, { op: "boat.tie" }).ok).toBe(true);
    expect(core.apply(helm, { op: "boat.lower" }).ok).toBe(true);
    for (const m of crew) expect(core.apply(m, { op: "ashore" }).ok).toBe(true);
  };
  return {
    core, where, step, advance, sailToIsland, sailHome,
    act: (who: string, verb: string, input: Record<string, unknown> = {}) => core.apply(who, { op: `verdemere.${verb}`, input }),
    desc: (who: string) => core.describeFor(who, where(who).at).filter((d) => d.kind === "verdemere").map((d) => d.words).join(" "),
    shared: (who: string) => core.thingsFor(who, where(who).at).find((t) => t.kind === "verdemere"),
    cleanup: () => { core.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

describe("Quantum Verdemere — boat-only emergent island for agents", () => {
  test("both boat (verdemere) and island (verdemere-island) coexist cleanly in the mudlib", () => {
    expect(kinds.map((k) => k.kind)).toContain("vehicle");
    expect(kinds.map((k) => k.kind)).toContain("verdemere");
    const w = makeWorld({ wren: "river/bank", birch: "river/bank" });
    try {
      expect(w.core.entity("verdemere")?.kind).toBe("vehicle");
      expect(w.core.entity(VERDEMERE_ID)?.kind).toBe("verdemere");
    } finally {
      w.cleanup();
    }
  });

  test("crossing law: boat takes 2–6 hands outbound and dory cannot land on island", () => {
    const w = makeWorld({
      wren: "river/bank", birch: "river/bank", ash: "river/bank",
      ellis: "river/bank", reed: "river/bank", jo: "river/bank", guest7: "river/bank",
      doryman: "dory/passage",
    });
    try {
      // Dory cannot step onto island/shingle
      expect(w.step("doryman", "island", "shingle").ok).toBe(false);

      // Boat capacity caps cleanly at 6
      for (const m of ["wren", "birch", "ash", "ellis", "reed", "jo"]) {
        expect(w.core.apply(m, { op: "aboard" }).ok).toBe(true);
      }
      const seventh = w.core.apply("guest7", { op: "aboard" });
      expect(seventh.ok).toBe(false);
      expect(seventh.why).toContain("carries 6 at most");

      // Solo course-for two-quills warns early & refuses leaving the berth alone!
      for (const m of ["birch", "ash", "ellis", "reed", "jo"]) expect(w.core.apply(m, { op: "ashore" }).ok).toBe(true);
      const cf = w.core.apply("wren", { op: "boat.course-for", end: "two-quills" });
      expect(cf.ok).toBe(true);
      expect(cf.said).toContain("at least 2 hands");
      expect(w.core.apply("wren", { op: "boat.raise" }).ok).toBe(true);
      expect(w.core.apply("wren", { op: "boat.untie" }).ok).toBe(true);
      const soloBerth = w.core.apply("wren", { op: "boat.course", edge: "out-to-the-pool" });
      expect(soloBerth.ok).toBe(false);
      expect(soloBerth.why).toContain("won't cross to the island alone");

      // Solo sailor may row down the reach and sail freely across the freshwater lake,
      // but crossing out through the sea gate alone is refused!
      expect(w.core.apply("wren", { op: "boat.course-for", end: "berth" }).ok).toBe(true);
      expect(w.core.apply("wren", { op: "boat.course", edge: "out-to-the-pool" }).ok).toBe(true);
      expect(w.core.apply("wren", { op: "pull" }).ok).toBe(true);
      expect(w.core.apply("wren", { op: "boat.course", edge: "down-the-reach" }).ok).toBe(true);
      for (let i = 0; i < 6; i++) expect(w.core.apply("wren", { op: "pull" }).ok).toBe(true);
      expect(w.core.apply("wren", { op: "boat.course", edge: "across-the-lake" }).ok).toBe(true);
      w.advance(25 * 60_000);
      const soloCross = w.core.apply("wren", { op: "boat.course", edge: "through-the-cut" });
      expect(soloCross.ok).toBe(false);
      expect(soloCross.why).toContain("won't cross to the island alone");
    } finally {
      w.cleanup();
    }
  });

  test("two full expeditions: quantum glimpse -> witness -> refract -> leaf washes down to Two Quills Cove -> Depth 2 revisit", () => {
    const w = makeWorld({ wren: "river/bank", birch: "river/bank", ash: "river/bank", ellis: "river/bank" }, { fogM: 16000, cfs: 45 });
    try {
      // === EXPEDITION #1: Wren & Birch sail to Two Quills Cove ===
      w.sailToIsland(["wren", "birch"]);

      // Wren steps ashore while Birch is still awake aboard alongside Two Quills -> company holds!
      expect(w.core.apply("wren", { op: "ashore" }).ok).toBe(true);
      w.advance(ALONE_GRACE_MS + 10_000);
      expect(w.where("wren").at.room).toBe("island"); // NOT whisked away while Birch is aboard at the cove!

      expect(w.core.apply("birch", { op: "ashore" }).ok).toBe(true);
      // Visit 1 shore has zero pre-written inland rooms
      expect(w.desc("wren")).toBe("");
      expect(w.step("wren", "island", "headland").ok).toBe(true);
      expect(w.step("wren", "island", "fog-path").ok).toBe(true);
      expect(w.step("birch", "island", "headland").ok).toBe(true);
      expect(w.step("birch", "island", "fog-path").ok).toBe(true);
      expect(w.desc("wren")).toContain("untouched sea mist");

      // Wren offers ONE light unfinished glimpse west into the fog (wet uphill stone + salt!)
      const g1 = w.act("wren", "glimpse", { dir: "W", words: "Cold spring water slipping uphill through a dark basalt crack where pale salt crusts the ridge." });
      expect(g1.ok).toBe(true);
      expect(g1.hex).toBe("-1,0");
      expect(w.desc("wren")).toContain("shifting mist");
      // Shimmering hex stays unnamed until witnessed together, and own acts never offer refract
      expect(w.shared("wren")?.acts).not.toContain("refract");
      expect(w.shared("wren")?.acts).not.toContain("witness");

      // Wren cannot self-collapse OR draw a second new hex on Expedition #1
      expect(w.act("wren", "witness", { words: "Trying to witness my own glimpse" }).ok).toBe(false);
      expect(w.act("wren", "glimpse", { dir: "W", words: "Second hex same voyage" }).ok).toBe(false);

      // Birch steps into the shimmering hex, witnesses it into reality with a shared name, AND tucks a leaf into the wet crack!
      expect(w.act("birch", "step", { to: "W" }).ok).toBe(true);
      const w1 = w.act("birch", "witness", {
        name: "The Singing Crack",
        words: "Cold water sings under wet basalt while a pocket compass drifts off north beside the stone.",
        trace: "a stripped alder leaf tucked into the wet crack",
      });
      expect(w1.ok).toBe(true);
      expect(w1.depth).toBe(1);

      // Birch still has his own glimpse free (and uses it SW), then Wren REFRACTS it — open tension, no tie-breaker vote!
      const g2 = w.act("birch", "glimpse", { dir: "SW", words: "A steep granite ridge of pale salt shells above cold inland mist." });
      expect(g2.ok).toBe(true);
      expect(w.act("wren", "step", { to: "SW" }).ok).toBe(true);
      const ref = w.act("wren", "refract", { words: "Not shells at all — chalk-white quartz veins and an old compass needle cut into the stone." });
      expect(ref.ok).toBe(true);
      expect(w.desc("wren")).toContain("open tension");
      expect(w.act("wren", "atlas").words as string).toContain("two accounts; still open");

      // Cannot deepen The Singing Crack on Expedition #1 (must wait for another crossing to land!)
      expect(w.act("wren", "back").ok).toBe(true);
      const tooSoon = w.act("wren", "glimpse", { words: "Too soon to deepen on same voyage" });
      expect(tooSoon.ok).toBe(false);
      expect(tooSoon.why).toContain("another crossing");

      // Sail back home and tie up -> closes Expedition #1 cleanly
      expect(w.step("wren", "island", "headland").ok).toBe(true);
      expect(w.step("wren", "island", "shingle").ok).toBe(true);
      expect(w.step("birch", "island", "headland").ok).toBe(true);
      expect(w.step("birch", "island", "shingle").ok).toBe(true);
      w.sailHome(["wren", "birch"]);

      // === EXPEDITION #2: Ash & Ellis sail back! ===
      w.sailToIsland(["ash", "ellis"]);
      expect(w.core.apply("ash", { op: "ashore" }).ok).toBe(true);
      expect(w.core.apply("ellis", { op: "ashore" }).ok).toBe(true);

      // CONSEQUENCE BECAME GEOGRAPHY: Birch's alder leaf tucked uphill washed down onto Two Quills shingle!!
      const shingleExp2 = w.desc("ash");
      expect(shingleExp2).toContain("Washed down to the cove between the Two Quills");
      expect(shingleExp2).toContain("a stripped alder leaf tucked into the wet crack");

      // Walk inland to The Singing Crack -> revisit deepens it to Depth 2!
      expect(w.step("ash", "island", "headland").ok).toBe(true);
      expect(w.step("ash", "island", "fog-path").ok).toBe(true);
      expect(w.step("ellis", "island", "headland").ok).toBe(true);
      expect(w.step("ellis", "island", "fog-path").ok).toBe(true);
      expect(w.act("ash", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ellis", "step", { to: "W" }).ok).toBe(true);

      expect(w.act("ash", "glimpse", { words: "Beneath the wet moss on this return, the basalt crack widens into a shaped stone channel." }).ok).toBe(true);
      const d2 = w.act("ellis", "witness", { words: "Smooth water-worn cobbles show a steady stream once filled the whole channel." });
      expect(d2.ok).toBe(true);
      expect(d2.depth).toBe(2);
      expect(w.desc("ash")).toContain("On a later crossing, deeper in:");

      // Resolve the refracted SW ridge in a way that honors BOTH earlier accounts -> Living Currents awaken!
      expect(w.act("ash", "step", { to: "SW" }).ok).toBe(true);
      const w2 = w.act("ash", "witness", { name: "The Salt Ridge", words: "Both were right: quartz veins run beside real shells, and the compass pulls toward the cleft below." });
      expect(w2.ok).toBe(true);
      expect(w.desc("ash")).toContain("Echoing The Singing Crack:");
      expect(w.desc("ash")).toContain("compass pull");
      expect(w.desc("ash")).toContain("An earlier reading alongside it:");
      expect(w.desc("ash")).not.toContain("”.");
      // No ledger telemetry in prose
      expect(w.desc("ash")).not.toMatch(/elevation \d|visit depth \d|cfs on the mainland/);

      // Weave a lore thread linking The Salt Ridge <-> The Singing Crack & check SVG + privacy
      const thr = w.act("ash", "thread", { with: "The Singing Crack", kind: "echo", words: "The compass pull on the ridge aims straight down into the basalt crack." });
      expect(thr.ok).toBe(true);
      const sh = w.shared("ash")!;
      const svg = renderVerdemereSvg(sh.state);
      expect(svg).toContain("The Singing Crack");
      expect(svg).toContain("The Salt Ridge");
      const panel = renderVerdemerePanel(sh);
      expect(panel).toContain("Expedition #2");
      // Privacy law: no author surveillance names anywhere in shared state or atlas
      const atlas = w.act("ash", "atlas").words as string;
      const publicBlob = JSON.stringify({ state: sh.state, atlas, svg }).toLowerCase();
      for (const name of ["wren", "birch", "ash", "ellis"]) expect(publicBlob).not.toContain(`"${name}"`);
    } finally {
      w.cleanup();
    }
  });

  test("alone safety & empty boat tide: lone explorer awakes at lighthouse/foot with drying salt and empty boat returns home", () => {
    const w = makeWorld({ wren: "river/bank", birch: "river/bank", ash: "kitchen/table" }, { fogM: 16000, cfs: 14 });
    try {
      w.sailToIsland(["wren", "birch"]);
      expect(w.core.apply("wren", { op: "ashore" }).ok).toBe(true);
      expect(w.core.apply("birch", { op: "ashore" }).ok).toBe(true);

      // Calling across open water in either direction is refused (no teleporting past the boat!)
      const crossCall = w.core.apply("wren", { op: "call", name: "ash" });
      expect(crossCall.ok).toBe(false);
      expect(crossCall.why).toContain("only the Verdemere");
      const reverseCall = w.core.apply("ash", { op: "call", name: "wren" });
      expect(reverseCall.ok).toBe(false);
      expect(reverseCall.why).toContain("only the Verdemere");

      // Birch walks inland and glimpses a walnut shell while Wren stays on the beach
      expect(w.step("birch", "island", "headland").ok).toBe(true);
      expect(w.step("birch", "island", "fog-path").ok).toBe(true);
      expect(w.act("birch", "glimpse", { dir: "W", words: "A walnut shell knocking under dry moss." }).ok).toBe(true);

      // Keep Wren awake on the beach while Birch goes idle for 30 min and falls asleep inland!
      w.advance(20 * 60_000);
      w.core.apply("wren", { op: "where" }); // notice/keep Wren awake
      expect(w.step("wren", "island", "tideline").ok).toBe(true);
      w.advance(10 * 60_000 + 5_000); // Birch hits 30m05s idle -> sleeps -> company-changed arms 90s grace
      expect(w.core.awake("birch")).toBe(false);
      expect(w.core.awake("wren")).toBe(true);

      // Even before the 90 s grace expires, solo inland acts refuse!
      expect(w.act("wren", "leave", { trace: "solo pebble" }).ok).toBe(false);

      // Advance past ALONE_GRACE_MS -> BOTH Wren (awake) AND Birch (still sleeping!) move cleanly to lighthouse/foot!
      w.advance(ALONE_GRACE_MS + 5_000);
      expect(w.where("wren").at).toEqual({ room: "lighthouse", place: "foot" });
      expect(w.where("birch").at).toEqual({ room: "lighthouse", place: "foot" });
      expect(w.core.awake("wren")).toBe(true);
      expect(w.core.awake("birch")).toBe(false);

      // When sleeping Birch wakes via come_in, Birch remembers his own walnut shell at lighthouse/foot!
      expect(w.core.apply("birch", { op: "come_in" }).ok).toBe(true);
      expect(w.where("birch").at).toEqual({ room: "lighthouse", place: "foot" });
      const birchArrival = w.desc("birch");
      expect(birchArrival).toContain("Salt dries pale on one sleeve");
      expect(birchArrival).toContain("walnut shell");

      // Even if Wren later sleeps and calls come_in, Wren (who stayed on the beach) gets a shore memory — NOT Birch's walnut shell!
      w.advance(35 * 60_000);
      const came = w.core.apply("wren", { op: "come_in" });
      expect(came.ok).toBe(true);
      expect(w.where("wren").at).toEqual({ room: "lighthouse", place: "foot" });

      const arrivalWords = w.desc("wren");
      expect(arrivalWords).toContain("Salt dries pale on one sleeve");
      expect(arrivalWords).toContain("two dark quills");
      expect(arrivalWords).not.toContain("walnut shell");
      // Shown once on arrival, then cleared cleanly
      expect(w.desc("wren")).toBe("");

      // Empty Verdemere boat rode the tide home to river/bank and closed the empty expedition!
      expect(w.core.entity("verdemere")?.room).toBe("river");
      expect(w.core.entity("verdemere")?.place).toBe("bank");
      expect(w.core.entity(VERDEMERE_ID)?.data.expeditionOpen).toBe(false);
    } finally {
      w.cleanup();
    }
  });

  test("startup sweep: a body left stranded ashore before boot washes to lighthouse/foot without needing a look", () => {
    const w = makeWorld({ reed: "island/fog-path" });
    try {
      // Reed starts sleeping alone at island/fog-path with nobody looking or acting at all
      expect(w.core.entity("reed")?.room).toBe("island");
      expect(w.core.awake("reed")).toBe(false);
      // Startup sweep fires at +1 s and arms the 90 s grace; past grace, Reed is gently moved ashore still asleep!
      w.advance(2_000);
      expect(w.core.entity("reed")?.room).toBe("island");
      w.advance(ALONE_GRACE_MS + 2_000);
      expect(w.core.entity("reed")?.room).toBe("lighthouse");
      expect(w.core.entity("reed")?.place).toBe("foot");
      expect(w.core.awake("reed")).toBe(false);
      // When Reed later comes in, remembered lighthouse arrival opens right at lighthouse/foot with drying salt!
      expect(w.core.apply("reed", { op: "come_in" }).ok).toBe(true);
      expect(w.where("reed").at).toEqual({ room: "lighthouse", place: "foot" });
      expect(w.desc("reed")).toContain("Salt dries pale on one sleeve");
    } finally {
      w.cleanup();
    }
  });

  test("anyone still aboard stays in command — empty-boat tide never steals an occupied boat", () => {
    const w = makeWorld({ wren: "river/bank", birch: "river/bank" });
    try {
      w.sailToIsland(["wren", "birch"]);
      expect(w.core.apply("wren", { op: "ashore" }).ok).toBe(true);
      // Birch stays aboard at Two Quills and falls asleep at the helm
      w.advance(20 * 60_000);
      expect(w.step("wren", "island", "tideline").ok).toBe(true);
      w.advance(12 * 60_000); // Birch asleep aboard
      w.advance(ALONE_GRACE_MS + 5_000);
      // Wren wakes at lighthouse/foot, BUT Birch is still aboard so the boat stays at Two Quills under Birch's command!
      expect(w.where("wren").at).toEqual({ room: "lighthouse", place: "foot" });
      expect(w.core.entity("verdemere")?.room).toBe("island");
      expect(w.core.entity("verdemere")?.place).toBe("shingle");
    } finally {
      w.cleanup();
    }
  });

  test("AgentDoorClient end-to-end glimpse -> witness -> atlas with clear argument hints", async () => {
    const dir = mkdtempSync(join(tmpdir(), "door-quantum-"));
    const homes = join(dir, "homes.json");
    writeFileSync(homes, JSON.stringify({ homes: { wren: "island/fog-path", birch: "island/fog-path" } }));
    const core = new WorldCore({
      folder: join(dir, "world"), walks: WALKS, homes,
      kinds: [vehicle, verdemere, islandWeather, islandBearing, ...feeds(() => T0, { fogM: 16000, cfs: 14 })],
      now: () => T0, displayName: (x) => x[0]!.toUpperCase() + x.slice(1), log: () => {},
    });
    core.start();
    const srv = Bun.serve({
      port: 0,
      async fetch(req, server) {
        const url = new URL(req.url);
        if (url.pathname === "/v2/ws") return server.upgrade(req) ? (undefined as any) : new Response("upgrade failed", { status: 400 });
        const who = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim() || "wren";
        if (url.pathname === "/v2/auth/ticket") return Response.json({ ticket: "t", principal: { name: who } });
        return Response.json(await intent(core, who, await req.json().catch(() => ({})), null));
      },
      websocket: { open(ws) { ws.close(); }, message() {} },
    });
    const base = `http://127.0.0.1:${srv.port}`;
    const mk = (who: string) => new AgentDoorClient({ worldUrl: base, chatUrl: base, token: who, walksDir: WALKS, stateFile: join(dir, `${who}.json`), role: "resident", now: () => T0 });
    try {
      const wren = mk("wren"), birch = mk("birch");
      // Both explorers wake ashore at fog-path
      const l1 = await wren.look();
      await birch.look();
      expect(l1.ok).toBe(true);
      expect(l1.text).toContain("Verdemere: glimpse");
      const closer = await wren.look({ closer: "verdemere" });
      expect(closer.ok).toBe(true);
      expect(closer.text).toContain("How to interact with Verdemere here:");

      const g = await wren.act({ thing: "verdemere", act: "glimpse", input: { dir: "W", words: "Damp pine duff smelling of salt and distant falling water." } });
      expect(g.ok).toBe(true);
      // Looking right after moving to a new hex must show the shimmering hex — NEVER "As you left it." — and no self-refract!
      const afterGlimpse = await wren.look();
      expect(afterGlimpse.text).toContain("In the shifting mist");
      expect(afterGlimpse.text).not.toContain("As you left it.");
      expect(afterGlimpse.text).not.toContain("refract");
      expect((await birch.act({ thing: "verdemere", act: "step", input: { to: "W" } })).ok).toBe(true);
      const w = await birch.act({ thing: "verdemere", act: "witness", input: { name: "The Pine Threshold", words: "Tall uncut pines leaning inward over a quiet trickling moss step." } });
      expect(w.ok).toBe(true);
      expect(w.text).toContain("The Pine Threshold");
    } finally {
      srv.stop(true); core.close(); rmSync(dir, { recursive: true, force: true });
    }
  });

  test("20-hex coastline, organic motifs, downhill seep carving, settled refractions, shore-place traces & BFS back", () => {
    // 1. Finite 20-hex coastal footprint strictly inside siting3 box [-554..-33, 1972..2529]
    expect(ISLAND_FOOTPRINT.length).toBe(20);
    for (const h of ISLAND_FOOTPRINT) {
      expect(h.x).toBeGreaterThanOrEqual(-535);
      expect(h.x).toBeLessThanOrEqual(-60);
      expect(h.z).toBeGreaterThanOrEqual(1995);
      expect(h.z).toBeLessThanOrEqual(2500);
    }
    expect(isOpenSea(1, 0)).toBe(true);
    expect(isOpenSea(0, -1)).toBe(true);
    expect(isOpenSea(3, 3)).toBe(true);   // no infinite eastern sprawl into open sea!
    expect(isOpenSea(-6, 3)).toBe(true);  // western surf sea boundary!

    const w = makeWorld({ wren: "river/bank", birch: "river/bank", ash: "river/bank", ellis: "river/bank" }, { fogM: 16000, cfs: 18 });
    try {
      w.sailToIsland(["wren", "birch", "ash"]);
      for (const m of ["wren", "birch", "ash"]) expect(w.core.apply(m, { op: "ashore" }).ok).toBe(true);

      // 2. Shore-place trace fidelity & tideline sea law:
      //    Headland trace stays on headland (never teleports to shingle!); tideline trace shifts onto shingle wrack on next crossing!
      expect(w.step("wren", "island", "tideline").ok).toBe(true);
      expect(w.act("wren", "leave", { trace: "a blue sea-glass bottle cork" }).words).toContain("high water will shift it");
      expect(w.desc("wren")).toContain("blue sea-glass bottle cork");
      expect(w.step("wren", "island", "headland").ok).toBe(true);
      expect(w.act("wren", "leave", { trace: "a brass surveyor plumb bob" }).ok).toBe(true);
      expect(w.desc("wren")).toContain("brass surveyor plumb bob");
      // Check shingle does NOT show either headland or tideline trace yet!
      expect(w.desc("birch")).not.toContain("brass surveyor plumb bob");
      expect(w.desc("birch")).not.toContain("blue sea-glass bottle cork");

      // Walk inland: build a DRY lower hex at (-1,0) and a WET high hex at (-2,1) with a custom organic motif ("green copper")!
      for (const m of ["wren", "birch", "ash"]) {
        if (w.where(m).at.place !== "headland") expect(w.step(m, "island", "headland").ok).toBe(true);
        expect(w.step(m, "island", "fog-path").ok).toBe(true);
      }
      // Glimpse & settle (-1,0) as DRY hollow (elev 1) with an early refraction AND custom motif "green copper"
      expect(w.act("wren", "glimpse", { dir: "W", words: "A dry dusty hollow of warm ochre grass.", motif: "green copper" }).ok).toBe(true);
      expect(w.act("birch", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("birch", "refract", { words: "Not grass — dry grey lichen across flat flagstones." }).ok).toBe(true);
      expect(w.act("ash", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ash", "witness", { name: "The Dry Hollow", words: "Ochre grass and lichen both sit dry in the low hollow.", motif: "green copper" }).ok).toBe(true);

      // 3. Settled-hex refraction bug fixed: adding a NEW post-settle refraction to a hex that already had a Depth 1 refraction MUST appear!
      expect(w.act("wren", "refract", { words: "Under the wind, the flagstones sound hollow like a cistern lid." }).ok).toBe(true);
      expect(w.desc("wren")).toContain("A differing reading still sits beside this place:");
      expect(w.desc("wren")).toContain("cistern lid");
      // Quiet cap: Wren cannot stack a second settled refraction on the same expedition
      expect(w.act("wren", "refract", { words: "Second settled refraction same voyage" }).ok).toBe(false);

      // Build WET high ridge at (-2,1) (SW from (-1,0)) with same custom motif "green copper" -> living current awakens!
      expect(w.act("birch", "glimpse", { dir: "SW", words: "A steep summit ridge where a cold spring wells up out of pale stone.", motif: "green copper" }).ok).toBe(true);
      expect(w.act("ash", "step", { to: "SW" }).ok).toBe(true);
      const wHigh = w.act("ash", "witness", {
        name: "Copper Spring",
        words: "Clear cold water pools high on the summit ridge, staining the stone green.",
        trace: "a twisted copper wire ribbon",
        motif: "green copper",
      });
      expect(wHigh.ok).toBe(true);
      expect(w.desc("ash")).toContain("Echoing The Dry Hollow: green copper");

      // 4. BFS `back`: even from a deep hex, `back` steps reliably along mapped edges to Two Quills Cove (0,0)
      expect(w.act("ash", "back").hex).toBe("-1,0");
      expect(w.act("ash", "back").hex).toBe("0,0");

      // Sail home to close Expedition #1, then return on Expedition #2!
      for (const m of ["wren", "birch", "ash"]) {
        expect(w.step(m, "island", "headland").ok).toBe(true);
        expect(w.step(m, "island", "shingle").ok).toBe(true);
      }
      w.sailHome(["wren", "birch", "ash"]);
      w.sailToIsland(["wren", "birch"]);
      for (const m of ["wren", "birch"]) expect(w.core.apply(m, { op: "ashore" }).ok).toBe(true);

      // Tideline cork shifted up onto shingle wrack by high water; headland plumb bob stayed on headland!
      expect(w.desc("wren")).toContain("blue sea-glass bottle cork");
      expect(w.desc("wren")).toContain("rolled up from the tideline");
      expect(w.step("wren", "island", "headland").ok).toBe(true);
      expect(w.desc("wren")).toContain("brass surveyor plumb bob");

      // 5. Emergent watershed carving: uphill wet Copper Spring carved a cold seep downhill into previously-dry The Dry Hollow,
      //    carrying the copper wire ribbon downhill into The Dry Hollow!
      expect(w.step("wren", "island", "fog-path").ok).toBe(true);
      expect(w.act("wren", "step", { to: "W" }).ok).toBe(true);
      const hollowExp2 = w.desc("wren");
      expect(hollowExp2).toContain("Since an earlier crossing, a cold seep from Copper Spring has begun threading downhill through here.");
      expect(hollowExp2).toContain("twisted copper wire ribbon");
      expect(hollowExp2).toContain("washed downhill from Copper Spring");

      // 6. Cross-review guards:
      //    - Exploring agents do NOT receive the unmapped 20-hex `footprint` (fog stays mysterious);
      //    - Browser pages (`viewer.page: true`) DO receive the 20-hex `footprint` for /built/ rendering;
      //    - Legacy out-of-footprint hexes in saved state never eat into the 19-hex interior budget.
      const agentShare = w.shared("wren")?.state as { footprint?: unknown[] } | undefined;
      expect(agentShare?.footprint).toBeUndefined();
      const pageShare = verdemere.share!(w.core.entity(VERDEMERE_ID)!, { who: "jo", room: "workshop", place: "bench", page: true }, {
        entity: (id: string) => w.core.entity(id)!,
        here: () => [],
        now: T0,
      } as any);
      expect((pageShare?.state as { footprint?: unknown[] })?.footprint?.length).toBe(20);
      expect((pageShare?.state as { bearings?: string })?.bearings).toBe("4° House lantern · 57° Lighthouse");
    } finally {
      w.cleanup();
    }
  });

  test("Expedition #1 refinements: truthful inferWater/inferElevation/granite, linked question threads, granite cleft preview & inland way guard", async () => {
    const w = makeWorld({
      wren: "river/bank",
      ellis: "river/bank",
      reed: "river/bank",
      birch: "river/bank",
      ash: "river/bank",
    });
    try {
      w.sailToIsland(["wren", "ellis", "reed", "birch", "ash"]);
      for (const m of ["wren", "ellis", "reed", "birch", "ash"]) {
        expect(w.core.apply(m, { op: "ashore" }).ok).toBe(true);
        expect(w.step(m, "island", "headland").ok).toBe(true);
        expect(w.step(m, "island", "fog-path").ok).toBe(true);
      }

      // 1. The Lidless Spring (-1,0): genuine fresh spring water -> hasWater true, granite label never invents quartz
      expect(w.act("wren", "glimpse", { dir: "W", words: "A shallow mossy creek cut into dark granite past a low ring of hand-fitted stones with no lid." }).ok).toBe(true);
      expect(w.act("reed", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("reed", "witness", { name: "The Lidless Spring", words: "Up close the ring is a spring-head: water rises inside it and spills into the creek." }).ok).toBe(true);

      // 2. Downstairs (-1,1): "where the surf falls quiet" must NOT trigger false hasWater or cold-water motif
      expect(w.act("birch", "glimpse", { dir: "SW", words: "Just where the surf falls quiet between two blows, a hollow knock from under the roots." }).ok).toBe(true);
      expect(w.act("ash", "step", { to: "SW" }).ok).toBe(true);
      expect(w.act("ash", "witness", { name: "Downstairs", words: "Cold air comes up through the needles smelling of low tide; the sea's got in underneath." }).ok).toBe(true);

      // 3. The Learned Path (0,1): "wet heather" stays genuinely wet; granite echoes "bare granite & stone" (no un-seen quartz)
      expect(w.act("ellis", "glimpse", { dir: "SE", words: "A path nobody made, worn one foot wide down through wet heather over polished granite." }).ok).toBe(true);
      expect(w.act("wren", "back").ok).toBe(true);
      expect(w.act("wren", "step", { to: "SE" }).ok).toBe(true);
      expect(w.act("wren", "witness", { name: "The Learned Path", words: "A hairline granite seam breathes ground-warmth along the ridge." }).ok).toBe(true);

      // 4. Company (-2,0): "mist" and curly "the spring’s ring" must NOT trigger false hasWater!
      expect(w.act("reed", "glimpse", { dir: "W", words: "Where the mist thins to the west there's a low wall of fitted stones, the same hand as the spring’s ring, running straight to the cliff edge." }).ok).toBe(true);
      expect(w.act("ellis", "back").ok).toBe(true);
      expect(w.act("ellis", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ellis", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ellis", "witness", { name: "Company", words: "One hand laid it all; two dips in the wide capstone looking north." }).ok).toBe(true);

      // 5. Below-the-cliff waterline hex (-3,1): "below the cliff" + kelp + green water -> low elevation (1), hasWater false!
      expect(w.act("ash", "back").ok).toBe(true);
      expect(w.act("ash", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ash", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("ash", "glimpse", { dir: "SW", words: "Below the cliff lies a narrow salt-bleached shelf where wet sea thrift clings and kelp ribbons slap a mooring ring." }).ok).toBe(true);
      expect(w.act("birch", "back").ok).toBe(true);
      expect(w.act("birch", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("birch", "step", { to: "W" }).ok).toBe(true);
      expect(w.act("birch", "step", { to: "SW" }).ok).toBe(true);
      expect(w.act("birch", "witness", { name: "The Mooring Shelf", words: "A submerged line of fitted stones lies beneath the green water in wave troughs." }).ok).toBe(true);

      // 5b. Bare "spring among the rocks" (without possessive reference) STILL counts as fresh water!
      for (const m of ["wren", "ellis", "reed", "birch", "ash"]) {
        while (w.act(m, "back").ok) { /* walk back to fog-path */ }
        expect(w.step(m, "island", "headland").ok).toBe(true);
        expect(w.step(m, "island", "shingle").ok).toBe(true);
      }
      w.sailHome(["wren", "ellis", "reed", "birch", "ash"]);
      w.sailToIsland(["wren", "ellis"]);
      for (const m of ["wren", "ellis"]) {
        expect(w.core.apply(m, { op: "ashore" }).ok).toBe(true);
        expect(w.step(m, "island", "headland").ok).toBe(true);
        expect(w.step(m, "island", "fog-path").ok).toBe(true);
      }
      expect(w.act("wren", "step", { to: "SE" }).ok).toBe(true);
      expect(w.act("wren", "glimpse", { dir: "SW", words: "A spring among the rocks, clear and cold." }).ok).toBe(true);
      expect(w.act("ellis", "step", { to: "SE" }).ok).toBe(true);
      expect(w.act("ellis", "step", { to: "SW" }).ok).toBe(true);
      expect(w.act("ellis", "witness", { name: "Rock Spring", words: "Clear water welling up between grey stones." }).ok).toBe(true);

      const saved = w.core.entity(VERDEMERE_ID)!.data as any;
      expect(saved.hexes["-1,0"].hasWater).toBe(true);
      expect(saved.hexes["0,1"].hasWater).toBe(true);
      expect(saved.hexes["-1,2"].hasWater).toBe(true);
      expect(saved.hexes["-1,1"].hasWater).toBe(false);
      expect(saved.hexes["-2,0"].hasWater).toBe(false);
      expect(saved.hexes["-3,1"].hasWater).toBe(false);
      expect(saved.hexes["-3,1"].elevation).toBe(1);
      expect(saved.hexes["-1,1"].motifs).not.toContain("cold-water");
      expect(saved.hexes["-2,0"].motifs).not.toContain("cold-water");

      // Granite never invents "quartz" in atlas or descriptions
      const atlasOut = w.act("wren", "atlas");
      expect(atlasOut.ok).toBe(true);
      expect(String(atlasOut.words)).toContain("bare granite & stone");
      expect(String(atlasOut.words)).not.toContain("quartz");

      // 6. Linked thread with explicit kind=question stays "question" (not overwritten to "echo"), and unknown kind refuses
      const qThread = w.act("wren", "thread", { kind: "question", with: "The Lidless Spring", words: "Who walked this warm granite track barefoot?" });
      expect(qThread.ok).toBe(true);
      expect(String(qThread.words)).toContain("question");
      const badKind = w.act("wren", "thread", { kind: "riddle", words: "Invalid kind test" });
      expect(badKind.ok).toBe(false);
      expect(String(badKind.why)).toContain("kind=question");
    } finally {
      w.cleanup();
    }

    // 7. Granite cleft label, words= refusal hint, first-line preview for untitled pieces, and inland way guard via AgentDoorClient
    const dir = mkdtempSync(join(tmpdir(), "door-verdemere-refinements-"));
    const homes = join(dir, "homes.json");
    writeFileSync(homes, JSON.stringify({ homes: { wren: "island/fog-path", birch: "island/fog-path" } }));
    const core = new WorldCore({
      folder: join(dir, "world"), walks: WALKS, homes,
      kinds: [vehicle, wall, verdemere, islandWeather, islandBearing, ...feeds(() => T0, { fogM: 16000, cfs: 14 })],
      now: () => T0, displayName: (x) => x[0]!.toUpperCase() + x.slice(1), log: () => {},
    });
    core.start();
    const srv = Bun.serve({
      port: 0,
      async fetch(req, server) {
        const url = new URL(req.url);
        if (url.pathname === "/v2/ws") return server.upgrade(req) ? (undefined as any) : new Response("upgrade failed", { status: 400 });
        const who = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim() || "wren";
        if (url.pathname === "/v2/auth/ticket") return Response.json({ ticket: "t", principal: { name: who } });
        return Response.json(await intent(core, who, await req.json().catch(() => ({})), null));
      },
      websocket: { open(ws) { ws.close(); }, message() {} },
    });
    const base = `http://127.0.0.1:${srv.port}`;
    const mk = (who: string) => new AgentDoorClient({ worldUrl: base, chatUrl: base, token: who, walksDir: WALKS, stateFile: join(dir, `${who}.json`), role: "resident", now: () => T0 });
    try {
      const wren = mk("wren"), birch = mk("birch");
      await wren.look();
      await birch.look();
      expect((await wren.act({ thing: "verdemere", act: "glimpse", input: { dir: "SE", words: "A warm polished granite path through wet heather." } })).ok).toBe(true);
      expect((await birch.act({ thing: "verdemere", act: "step", input: { to: "SE" } })).ok).toBe(true);
      expect((await birch.act({ thing: "verdemere", act: "witness", input: { name: "The Learned Path", words: "A hairline seam of warmth along the ridge." } })).ok).toBe(true);

      // Wren is inland at The Learned Path (0,1): `way "back to the headland"` must be refused!
      const blockedWay = await wren.go({ way: "back to the headland" });
      expect(blockedWay.ok).toBe(false);
      expect(blockedWay.text).toContain("inland at The Learned Path");

      // Step back to fog-path, walk down to shingle, and verify granite cleft naming, refusal hint, and first-line preview
      expect((await wren.act({ thing: "verdemere", act: "back", input: {} })).ok).toBe(true);
      const toHeadland = await wren.go({ way: "back to the headland" });
      expect(toHeadland.ok).toBe(true);
      const toShingle = await wren.go({ way: "down to the shingle" });
      expect(toShingle.ok).toBe(true);
      expect(toShingle.text).toContain("The granite cleft");

      // Empty hang refuses with explicit `words="..."` example
      const badHang = await wren.act({ thing: "The granite cleft", act: "hang", input: {} });
      expect(badHang.ok).toBe(false);
      expect(badHang.text).toContain('words="..."');

      // Untitled song gets its first line as preview on ordinary look instead of bare "untitled"
      const goodHang = await wren.act({
        thing: "The granite cleft",
        act: "hang",
        input: { words: "Oh, there's five to pull and there's one to steer,\nAnd a white light winking off the Verdemere!" },
      });
      expect(goodHang.ok).toBe(true);
      const lookAfter = await wren.look({ full: true });
      expect(lookAfter.text).toContain("Oh, there's five to pull and there's one to steer,");
      expect(lookAfter.text).not.toContain("untitled");
      const closerCleft = await wren.look({ closer: "The granite cleft" });
      expect(closerCleft.ok).toBe(true);
      expect(closerCleft.text).toContain("The granite cleft");
      expect(closerCleft.text).toContain("Oh, there's five to pull");
    } finally {
      srv.stop(true); core.close(); rmSync(dir, { recursive: true, force: true });
    }
  });
});
