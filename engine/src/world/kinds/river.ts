/**
 * The river, as a feed, and the jetty lantern that shows it. A window onto the real world:
 * when a household configures a river gauge (household.feeds.river), the water under the bridge tracks it
 * (the human behind this repository: "The commonsv3 is not on earth"). One feed row with no place, read outside apply on its
 * own clock, and off unless told: COMMONS_WORLD_RIVER=live. It asks one public address and sends nothing of the house.
 *
 * The lantern is a thing in the river room, at the bank, seeded always: it's part of the house. It says the river's line
 * (tools/island.ts riverLines, the room's own words, as the walk has had them) to whoever stands where the water can be
 * seen, with the reading's age worked out at the moment you look, so an old reading reads as unread and never as current.
 * With no reading it burns cool and dim.
 */
import { seasonOf, type Step } from "../../../../interaction/season.ts";
import { coveOf, FLOOD_CFS, flowOf, GAUGE_STALE_MIN, houseFeeds, RISEN_CFS, riverLines } from "../../../../tools/island.ts";
import type { Ctx, Kind, View } from "../core.ts";
import { feed } from "./feed.ts";

/** USGS posts every 15 minutes, in batches; once each quarter hour is all the gauge has to say. */
export const EVERY_MS = 15 * 60_000;
export const RETRY_MS = 5 * 60_000;
const DEADLINE_MS = 20_000;
/** Where the water and the lantern can be seen from, as the walk's river line has it (riverLines' places). */
const SEEN_FROM = new Set(riverLines(coveOf(null, 0))[0]!.places);

const siteOf = (t: any): string | undefined => t?.sourceInfo?.siteCode?.[0]?.value;

/** Primary river gauge series alone, in the shape coveOf reads. A reply that names no sites is the single-site shape: its one series is ours. */
function primarySeries(raw: any, primarySite: string | null): unknown {
  const all: any[] = Array.isArray(raw?.value?.timeSeries) ? raw.value.timeSeries : [];
  const mine = (primarySite ? all.find((t) => siteOf(t) === primarySite) : undefined)
    ?? (all.every((t) => siteOf(t) === undefined) ? all[0] : undefined);
  return { value: { timeSeries: mine ? [mine] : [] } };
}

async function latestGauge(): Promise<unknown> {
  const { site, url, walk } = houseFeeds().river;
  if (!url || !site) throw new Error("no river gauge configured");
  const sites = [site, ...walk.map((g) => g.site).filter(Boolean)];
  const r = await fetch(`${url.replace(`sites=${encodeURIComponent(site)}`, `sites=${sites.map(encodeURIComponent).join(",")}`)}&period=PT3H`, { headers: { "User-Agent": "commons3d-river", Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`the gauge answered ${r.status}`);
  return r.json();
}

export function riverKind(o: { get(): unknown; told(): boolean; deadlineMs?: number }): Kind {
  return {
    ...feed({
      kind: "river-gauge", get: o.get, told: o.told, everyMs: EVERY_MS, retryMs: RETRY_MS, deadlineMs: o.deadlineMs ?? DEADLINE_MS,
      // Only the flow and the gauge's own time are kept: whether it's still worth anything is worked out when someone looks.
      // An answer with no flow in it is no reading: throwing lets the feed keep the last one and ask again (feed.ts), rather than
      // writing a blank over a good reading.
      // The walk's two gauges ride along: each kept as its own last value and time, or null when that gauge said nothing this time,
      // so upriver.ts ages them at look time and an absent one reads as "nothing recent", never as the last good number.
      shape: (raw, now) => {
        const { site, walk: walkList } = houseFeeds().river;
        const c = coveOf(primarySeries(raw, site), now);
        if (c.cfs === null || !c.observed_at) throw new Error("the gauge's answer had no flow in it");
        const walk: Record<string, { cfs: number; observed_at: string } | null> = {};
        for (const g of walkList) {
          if (!g.site) continue;
          const f = flowOf(raw, g, now);
          walk[g.site] = f.cfs !== null && f.observed_at ? { cfs: f.cfs, observed_at: f.observed_at } : null;
        }
        return { cfs: c.cfs, observed_at: c.observed_at, walk };
      },
    }),
    beyondItsRoom: true,
    holds: (e, viewer, ctx) => {
      const states = riverGaugeStates(e.data.reading as RiverGaugeReading | null | undefined, ctx.now);
      // Past the gauge bridge (upper-dam, gorge-crossing) the house has no count: never let the lower gauge speak for ungauged water.
      if (viewer.room === "upriver" && (viewer.place === "upper-dam" || viewer.place === "gorge-crossing")) {
        states["upriver"] = "ungauged";
      }
      const riv = states["river/water"];
      if (riv) states["island/cove-water"] = riv === "trickle" || riv === "steady" ? "low" : riv;
      return states;
    },
  };
}

const ageWords = (min: number) => (min < 60 ? `${min} minutes ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`);

export const lantern: Kind = {
  kind: "lantern",
  seeds: () => [{ id: "jetty-lantern", room: "river", place: "bank", data: {} }],
  describe(_e, viewer, ctx) {
    if (!SEEN_FROM.has(viewer.place)) return undefined;
    const r = ctx.entity("river-gauge").data.reading as { cfs: number | null; observed_at: string | null } | undefined;
    const at = r?.observed_at ? Date.parse(r.observed_at) : NaN;
    const raw = Number.isFinite(at) ? Math.round((ctx.now - at) / 60_000) : null;
    // A little clock skew reads as now; a reading hours ahead is a broken report, and reads as unread.
    const age = raw === null || raw < -5 ? null : Math.max(0, raw);
    const known = !!r && r.cfs !== null && age !== null && age <= GAUGE_STALE_MIN;
    const source = houseFeeds().river.source;
    const words = riverLines({ known, cfs: r?.cfs ?? null, observed_at: r?.observed_at ?? null, source, age_min: age } as any)[0]!.words;
    return known ? `${words} (${source}, ${ageWords(age!)})` : words;
  },
};

export type GaugeSample = { cfs: number | null; observed_at: string | null };
export type GaugeReadings = { river?: GaugeSample | null; upstream?: GaugeSample | null; tributary?: GaugeSample | null };
export type RiverGaugeReading = {
  cfs: number | null;
  observed_at: string | null;
  walk?: Record<string, { cfs: number; observed_at: string } | null>;
};

const TRICKLE_CFS = 2;

function sampleFreshness(sample: GaugeSample | null | undefined, nowMs: number, staleMin: number): "missing" | "skewed" | "stale" | "fresh" {
  if (!sample || sample.cfs === null || !Number.isFinite(sample.cfs) || !sample.observed_at) return "missing";
  const at = Date.parse(sample.observed_at);
  if (!Number.isFinite(at)) return "missing";
  const ageMin = Math.round((nowMs - at) / 60_000);
  if (ageMin < -5) return "skewed";
  if (ageMin > staleMin) return "stale";
  return "fresh";
}

/** Map live river & upstream gauge readings into keeper `says` state keys for `doorWords({ held: { states } })`.
 *  Lives with the river kind (never in generic `interaction/door-words.ts`), using `tools/island.ts` thresholds:
 *  stale or clock-skewed readings resolve to "unread" for flow bands and "stale" for `upriver/gauge-box`. */
export function gaugeBandStates(readings: GaugeReadings, nowMs: number, opts: { staleMin?: number } = {}): Record<string, string> {
  const staleMin = opts.staleMin ?? GAUGE_STALE_MIN;
  const states: Record<string, string> = {};

  if ("river" in readings) {
    const freshness = sampleFreshness(readings.river, nowMs, staleMin);
    const cfs = readings.river?.cfs ?? null;
    const band = freshness !== "fresh" || cfs === null
      ? "unread"
      : cfs < TRICKLE_CFS ? "trickle"
      : cfs < RISEN_CFS ? "steady"
      : cfs < FLOOD_CFS ? "risen" : "flood";
    states["river/water"] = band;
    states["river/jetty-lantern"] = band;
  }

  if ("upstream" in readings) {
    const freshness = sampleFreshness(readings.upstream, nowMs, staleMin);
    const cfs = readings.upstream?.cfs ?? null;
    states["upriver"] = freshness !== "fresh" || cfs === null
      ? "unread"
      : cfs <= 0 ? "dry"
      : cfs < TRICKLE_CFS ? "trickle"
      : cfs < RISEN_CFS ? "flowing" : "high";
    states["upriver/gauge-box"] = freshness === "fresh" ? "live" : freshness === "stale" ? "stale" : "unread";
  }

  if ("tributary" in readings) {
    const freshness = sampleFreshness(readings.tributary, nowMs, staleMin);
    const cfs = readings.tributary?.cfs ?? null;
    states["upriver/tributary"] = freshness !== "fresh" || cfs === null
      ? "unread"
      : cfs <= 0 ? "dry"
      : cfs < TRICKLE_CFS ? "trickle"
      : cfs < RISEN_CFS ? "flowing" : "high";
  }

  return states;
}

/** Turn the `river-gauge` entity's stored reading into door-words `held.states` for `river` and `upriver`. */
export function riverGaugeStates(reading: RiverGaugeReading | null | undefined, nowMs: number): Record<string, string> {
  const walk = houseFeeds().river.walk;
  const creekSite = walk.find((g) => g.place === "creek-mouth")?.site;
  const mastSite = walk.find((g) => g.place === "gauge-bridge")?.site;
  return gaugeBandStates(
    {
      river: reading ? { cfs: reading.cfs, observed_at: reading.observed_at } : null,
      tributary: creekSite ? reading?.walk?.[creekSite] ?? null : null,
      upstream: mastSite ? reading?.walk?.[mastSite] ?? null : null,
    },
    nowMs,
    { staleMin: GAUGE_STALE_MIN },
  );
}

export default riverKind({ get: latestGauge, told: () => process.env.COMMONS_WORLD_RIVER === "live" });

const CURRENT_ID = "river-current";
const DRIFT_WINDOW_MS = 5 * 60_000;
type DriftRecord = { at: number; item: string; band: string; from: string };

function driftToken(step: Step): string {
  if (step === "winter") return "a pale stripped sycamore twig";
  if (step === "spring") return "a green willow shoot";
  if (step === "summer") return "a dry alder twig";
  return "a curled amber leaf";
}

function readWatershed(ctx: Pick<Ctx, "entity" | "now">) {
  const r = ctx.entity("river-gauge")?.data?.reading as RiverGaugeReading | null | undefined;
  const states = riverGaugeStates(r, ctx.now);
  const walk = houseFeeds().river.walk;
  const creekGauge = walk.find((g) => g.place === "creek-mouth");
  const mastGauge = walk.find((g) => g.place === "gauge-bridge");
  const creekSite = creekGauge?.site;
  const mastSite = mastGauge?.site;
  const fvSample = r ? { cfs: r.cfs, observed_at: r.observed_at } : null;
  const creekSample = creekSite ? r?.walk?.[creekSite] ?? null : null;
  const mastSample = mastSite ? r?.walk?.[mastSite] ?? null : null;
  const freshAge = (s: GaugeSample | null) => {
    if (sampleFreshness(s, ctx.now, GAUGE_STALE_MIN) !== "fresh" || !s?.observed_at) return null;
    return Math.max(0, Math.round((ctx.now - Date.parse(s.observed_at)) / 60_000));
  };
  return {
    states,
    creekLabel: creekGauge?.label ?? "the tributary",
    mastLabel: mastGauge?.label ?? "the upstream bridge",
    fv: { cfs: states["river/water"] !== "unread" ? fvSample?.cfs ?? null : null, band: states["river/water"] ?? "unread", age: freshAge(fvSample) },
    creek: { cfs: states["upriver/tributary"] !== "unread" ? creekSample?.cfs ?? null : null, band: states["upriver/tributary"] ?? "unread", age: freshAge(creekSample) },
    mast: { cfs: states["upriver"] !== "unread" ? mastSample?.cfs ?? null : null, band: states["upriver"] ?? "unread", age: freshAge(mastSample) },
  };
}

function upstreamLead(w: ReturnType<typeof readWatershed>, step: Step): string {
  const lowerCalm = w.fv.band === "trickle" || w.fv.band === "steady";
  const creekMoving = w.creek.band === "flowing" || w.creek.band === "high";
  const mastMoving = w.mast.band === "flowing" || w.mast.band === "high";
  if (lowerCalm && (w.creek.band === "high" || (creekMoving && (w.creek.cfs ?? 0) >= 2 && w.fv.band === "trickle"))) {
    return `Upstream, ${w.creekLabel} is already running ${w.creek.cfs} cfs — water is on its way down from the town ahead of what the bridge feels.`;
  }
  if (lowerCalm && w.mast.band === "high") {
    return `Upstream at ${w.mastLabel} the river is already running ${w.mast.cfs} cfs — higher water is coming down the valley behind this calm stretch.`;
  }
  if ((w.fv.band === "risen" || w.fv.band === "flood") && step === "winter") {
    return "Everything along the bank has shut down to bare bark for winter, yet the channel is carrying the valley's rain west — nothing in the house stays more awake in winter than moving water.";
  }
  if (step === "winter" && w.fv.band !== "unread") {
    return "Bare sycamores stand quiet over both banks, and the cold channel still answers gravity — leaf-free, dark, never freezing.";
  }
  if (creekMoving && mastMoving && w.fv.band !== "unread") {
    return `The whole watershed is speaking together: ${w.creekLabel} at ${w.creek.cfs} cfs, ${w.mastLabel} at ${w.mast.cfs} cfs, and ${w.fv.cfs} cfs beneath these planks.`;
  }
  return "";
}

function soundWords(place: string, ctx: Ctx): string {
  const step = seasonOf(ctx.now).step;
  if (place === "gorge-crossing") {
    return step === "winter"
      ? "Past the reservoir no gauge counts this water. Under the bare grey willows you listen for yourself: whether cold runoff is slipping quiet over sand or knocking cobbles against the crossing boulders."
      : "Past the reservoir no gauge counts this water. You listen from the bank before stepping onto the boulders: only the stream itself says whether the ford is shallow or loud.";
  }
  const w = readWatershed(ctx);
  if (place === "old-dam") {
    const parts: string[] = [];
    if (w.mast.band !== "unread" && w.mast.cfs !== null) {
      parts.push(`Just above the gorge at ${w.mastLabel} the channel is running ${w.mast.cfs} cfs (${ageWords(w.mast.age!)}), pushing ${w.mast.band === "high" ? "hard through the broken stone notch" : w.mast.band === "flowing" ? "steady through the broken stone notch" : "in a quiet thread through the gap"}.`);
    } else {
      parts.push(`The upstream gauge at ${w.mastLabel} has no recent reading, so the pool behind the old stone wall keeps its volume to itself.`);
    }
    if (w.creek.band !== "unread" && w.creek.cfs !== null) {
      parts.push(`Downstream where the town comes in, ${w.creekLabel} reads ${w.creek.cfs} cfs.`);
    }
    if (step === "winter") parts.push("With the willows bare, every turn of water against the old lime mortar carries clean off the granite.");
    return parts.join(" ");
  }
  // river/mid-bridge or river/bank
  const parts: string[] = [];
  if (w.fv.band === "unread" || w.fv.cfs === null) {
    parts.push(step === "winter"
      ? "Cold rain stipples the leaf-free channel under bare sycamores. The river gauge has not spoken lately, so the water keeps its real measure to itself — only the direction west is certain."
      : "Rain stipples the channel beneath the bridge. The river gauge has not spoken lately, so the water keeps its real measure to itself.");
  } else {
    const voice = w.fv.band === "trickle" ? "a quiet slip over shallow gravel"
      : w.fv.band === "steady" ? "an even murmur along the centre seam"
      : w.fv.band === "risen" ? "a quick brown rush talking louder than the rain"
      : "a heavy roar boiling past the jetty piles";
    parts.push(`The channel beneath the bridge is running ${w.fv.cfs} cfs (${ageWords(w.fv.age!)}): ${voice}.`);
  }
  const lead = upstreamLead(w, step);
  if (lead) parts.push(lead);
  else if (w.creek.band !== "unread" || w.mast.band !== "unread") {
    const ups = [
      w.creek.band !== "unread" && w.creek.cfs !== null ? `${w.creekLabel} ${w.creek.cfs} cfs` : null,
      w.mast.band !== "unread" && w.mast.cfs !== null ? `${w.mastLabel} ${w.mast.cfs} cfs` : null,
    ].filter(Boolean);
    if (ups.length) parts.push(`Upstream gauges read ${ups.join(", ")}.`);
  }
  return parts.join(" ");
}

function driftWords(e: View, viewer: { room: string; place: string }, ctx: Ctx): string | undefined {
  const d = e.data.drift as DriftRecord | undefined;
  if (!d || typeof d.at !== "number" || ctx.now - d.at < 0 || ctx.now - d.at > DRIFT_WINDOW_MS) return undefined;
  const ago = Math.round((ctx.now - d.at) / 60_000);
  const when = ago < 1 ? "just now" : ago === 1 ? "a minute ago" : `${ago} minutes ago`;
  if (viewer.room === "river" && viewer.place === "bank" && d.from === "mid-bridge") {
    return `${d.item.charAt(0).toUpperCase() + d.item.slice(1)} drifts past the jetty piles on the centre seam, dropped off the bridge ${when}.`;
  }
  if (viewer.room === "dory" && viewer.place === "channel") {
    return `${d.item.charAt(0).toUpperCase() + d.item.slice(1)} turns once in the eddy under the footbridge's third beam before the current carries it out toward the pool (dropped upstream ${when}).`;
  }
  if (viewer.room === "dory" && viewer.place === "pool") {
    return `Out near the bridge mouth, ${d.item} rides slowly out across the pool toward the lifting bridge.`;
  }
  return undefined;
}

/** What an agent can do with and learn from water that's still moving: drop a seasonal twig/leaf off the bridge or bank
 *  to read the real current and upstream watershed pulse, or listen to the moving water's voice across gauges. Leaves a brief 5-minute
 *  unsigned trace downstream at the bank and under the footbridge in the dory. */
export const riverCurrent: Kind = {
  kind: "current",
  beyondItsRoom: true,
  seeds: () => [{ id: CURRENT_ID, room: "river", place: "mid-bridge", data: {} }],
  share(e, viewer, ctx) {
    if (viewer.page) return undefined;
    if (viewer.room === "river" && (viewer.place === "mid-bridge" || viewer.place === "bank")) {
      const w = readWatershed(ctx);
      return { state: { name: "The moving water", band: w.fv.band }, acts: ["test", "sound"] };
    }
    if (viewer.room === "upriver" && (viewer.place === "old-dam" || viewer.place === "gorge-crossing")) {
      return { state: { name: "The moving water" }, acts: ["sound"] };
    }
    if (viewer.room === "dory" && (viewer.place === "channel" || viewer.place === "pool") && driftWords(e, viewer, ctx)) {
      return { state: { name: "The moving water" }, acts: [] };
    }
    return undefined;
  },
  describe(e, viewer, ctx) {
    return driftWords(e, viewer, ctx);
  },
  verbs: {
    "current.test": {
      seen: "acts",
      run(actor, _args, ctx) {
        if (actor.room !== "river" || (actor.place !== "mid-bridge" && actor.place !== "bank") || actor.carried_by) {
          return { ok: false, why: "step onto the middle of the bridge or down to the north bank to test the current" };
        }
        const step = seasonOf(ctx.now).step;
        const item = driftToken(step);
        const w = readWatershed(ctx);
        const drop = actor.place === "mid-bridge"
          ? `You drop ${item} off the upstream rope rail into the moving water.`
          : `You set ${item} onto the dark water beside the jetty piles.`;
        const motion = w.fv.band === "unread"
          ? "It rides out into the channel at the room's own steady pace — the gauge hasn't spoken lately, so the water tells you which way is west, not what the valley is doing."
          : w.fv.band === "trickle"
            ? `At ${w.fv.cfs} cfs it barely clears the shadow of the planks, turning twice in a slow eddy by the jetty piles before edging west.`
            : w.fv.band === "steady"
              ? `At ${w.fv.cfs} cfs it catches the centre seam cleanly and draws a straight, unhurried line west under the rain rings.`
              : w.fv.band === "risen"
                ? `At ${w.fv.cfs} cfs the risen brown centre seam snatches it west before your fingers leave the rail, hurrying past the jetty post.`
                : `At ${w.fv.cfs} cfs dark floodwater pulls it straight out from under the timbers and past the bank shadow in a heartbeat.`;
        const lead = upstreamLead(w, step);
        ctx.update(CURRENT_ID, { drift: { at: ctx.now, item, band: w.fv.band, from: actor.place } });
        return { ok: true, words: [drop, motion, lead].filter(Boolean).join(" ") };
      },
    },
    "current.sound": {
      seen: "none",
      keepAwake: false,
      why: "listening to moving water leaves the river untouched",
      run(actor, _args, ctx) {
        if (actor.carried_by) return { ok: false, why: "stand on the bridge, the bank or the canyon trail to read the water" };
        const ok = (actor.room === "river" && (actor.place === "mid-bridge" || actor.place === "bank"))
          || (actor.room === "upriver" && (actor.place === "old-dam" || actor.place === "gorge-crossing"));
        if (!ok) return { ok: false, why: "you can sound the moving water from the footbridge, the north bank, the old dam or the gorge crossing" };
        return { ok: true, words: soundWords(actor.place!, ctx) };
      },
    },
  },
};
