// What is near you, shaped for a person's page from the house's near data (interaction/room-distances.ts nearData). Pure: no page,
// no fetch, so it is checked from the tests (interaction/test/along-out-of-view.test.ts) and read by visit/visit.js.
//
// A person understands what is within 3 m by looking: there the name is enough, and only a height past it is said.
// Agents keep every distance; this is the person's page only. Nothing is read back out of rendered text.
const OVERHEAD = 1.9;
const BY_LOOKING = 3;
const metres = (m) => `${Math.abs(m) < 10 ? Math.round(Math.abs(m) * 10) / 10 : Math.round(Math.abs(m))} m`;
const upWords = (f) => (Math.abs(f.dy_m) >= OVERHEAD ? `${metres(f.dy_m)} ${f.dy_m > 0 ? "above" : "below"}` : "");

/** One thing's whereabouts: each fix's range and way, then its height once (a pair of lamps at one height says it once). */
export function whereWords(t) {
  // It runs along where you stand (a wall round a garden): beside you, in words, and never a range nobody measured.
  if (t.along) return "beside you, running along here";
  const ups = [...new Set(t.fixes.filter((f) => Math.abs(f.dy_m) >= BY_LOOKING).map(upWords).filter(Boolean))];
  if (t.all_round) return ["all round you", ...ups].join(", ");
  const ways = t.fixes.filter((f) => f.range_m >= BY_LOOKING).map((f) => `${metres(f.range_m)} ${f.way}`);
  const over = !ways.length && ups.length && t.fixes.some((f) => f.range_m < 0.15) ? ["over you"] : [];
  return [...over, ...ways, ...ups].join(", ");
}

/** The page's list: nearest first, each with its name, its roles and its whereabouts in words; what the plan doesn't place, by
 *  name; and the house's doubt when it can't say. `n` is the look's near data; null when the look carries none. */
export function nearForPage(n) {
  if (!n) return null;
  const shape = (t) => ({
    id: t.id, what: t.name, also: (t.roles ?? []).filter((r) => r !== "beside you").join(", "),
    far: whereWords(t) + (t.beyond ? `, beyond ${t.beyond.replace(/^The /, "the ")}` : ""),
  });
  // A place nobody has measured still says what runs along it, and nothing else.
  if (n.state !== "on") return { things: (n.along ?? []).map(shape), unplaced: "", doubt: n.why ?? "the house can't say", how: "" };
  // What you stand on ("beside you": the spot itself) is left out, as it always was. What runs along here is beside you too, and
  // is kept: it is a thing to see and to click, not the ground under you (the wall's name and its click were lost).
  const listed = n.things.filter((t) => t.along || !t.roles?.includes("beside you"));
  // the room's anchor (its doorway, say) is near you too: in the list by its distance, as the agent's lines have it
  // one thing, however its keeper wrote its name: the trailhead's anchor is "the gap in the wall" and the thing "The gap in the
  // wall", and the page listed it twice
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (n.anchor && !listed.some((t) => same(t.name, n.anchor.name))) listed.push({ name: n.anchor.name, roles: [], fixes: [n.anchor.fix] });
  const order = (t) => (t.along ? -1 : t.all_round ? 1e9 : Math.min(...t.fixes.map((f) => f.range_m)));
  listed.sort((x, y) => order(x) - order(y));
  return { things: listed.map(shape), unplaced: (n.unplaced ?? []).map((u) => u.name.replace(/^The /, "the ")).join(", "), doubt: "", how: /MODELED/.test(n.known ?? "") ? "From the house's plan, not seen" : "" };
}
