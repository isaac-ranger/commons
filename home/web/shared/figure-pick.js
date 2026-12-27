// Pure figure catalog loading and selection shared by bodies.js and avatar-picker.js (zero Three.js dependency).

/** Somewhere you pass through and don't settle: the halls, the stairs, the gallery round the Commons. One who walks in another body
 *  keeps it on there, in the picture and in the words alike (interaction/mind-forms.ts asks this too). */
export const passingThrough = (room, place) => room === "halls" || room === "stairs" || (room === "commons" && typeof place === "string" && /^gallery/.test(place));

/** One choice, a different shape when settled at home. The page and the walk
 *  read the same optional record. It has no identity, owner or walker of its own. */
export function homeShapeOf(f) {
  const home = f?.homeShape;
  if (!home || !f.of || f.kind !== "shape" || f.when !== "seated" || f.walksAs !== f.of ||
      !Array.isArray(f.atHome) || !f.atHome.some((id) => typeof id === "string" && id.trim()) ||
      typeof home.file !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*[.]glb$/.test(home.file) ||
      typeof home.as !== "string" || !home.as.trim()) return null;
  return {
    file: home.file, as: home.as.trim(), look: typeof home.look === "string" ? home.look.trim() || null : null,
    lift: Number.isFinite(home.lift) ? home.lift : 0, facing: Number.isFinite(home.facing) ? home.facing : 0,
  };
}

/** The figures a page can dress people in: the base's, then the household's over them by name. Neither file is required. */
export async function loadFigures(base = new URL("../built/avatars/", import.meta.url), fetchFn = fetch) {
  const read = (u) => fetchFn(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [mine, ours] = await Promise.all([read(new URL("bodies.json", base)), read(new URL("household/bodies.json", base))]);
  const figures = {};
  const put = (list, dir) => {
    for (const [id, f] of Object.entries(list?.figures ?? {})) {
      const home = homeShapeOf(f);
      figures[id] = {
        ...f,
        ...(f.homeShape !== undefined ? { homeShape: home && { ...home, url: new URL(home.file, dir).href } } : {}),
        id,
        url: f.file ? new URL(f.file, dir).href : `figure:${id}`,   // some are drawn by the page and have no file
        ...(f.motion ? { motionUrl: new URL(f.motion, dir).href } : {}),
        ...(f.thumb ? { thumbUrl: new URL(f.thumb, dir).href } : {}),
      };
    }
  };
  put(mine, base);
  put(ours, new URL("household/", base));
  // A shape that can't walk names the figure that does its walking (`walksAs`), so both come on together.
  for (const f of Object.values(figures)) if (f.walksAs && Object.hasOwn(figures, f.walksAs) && f.walksAs !== f.id) f.walker = figures[f.walksAs];
  const source = Array.isArray(ours?.generic) ? ours : mine;
  const generic = (source?.generic ?? []).filter((id) => Object.hasOwn(figures,id));
  return { figures, generic, defaultSlots: source?.defaultSlots ?? mine?.defaultSlots };
}

/** Which figure a name wears: their chosen one, if it's generic or a second figure of their own (`of` in its record says whose it
 *  is, and nobody else is ever drawn in it), else their own by name, else the house's one default, the same for everybody
 *  (`defaultSlots` in bodies.json, or a household's own list in its place). When the default isn't among the figures offered, none:
 *  they stand in the house as their light and their name until they pick one. `hands`: they need hands where they are (at a ship's wheel), so never a second figure. */
export function figureFor(name, { figures = {}, generic = [], defaultSlots } = {}, preferred = null, { hands = false } = {}) {
  const eligible = generic.filter((id) => Object.hasOwn(figures,id));
  if (preferred && !hands && Object.hasOwn(figures,preferred) && figures[preferred].of === name) return figures[preferred];
  if (preferred && eligible.includes(preferred)) return figures[preferred];
  if (Object.hasOwn(figures,name) && !figures[name].of && !generic.includes(name)) return figures[name];   // a shared figure is nobody's own, whatever they're called
  if (!eligible.length || !defaultSlots?.length) return null;
  let h = 2166136261;
  for (const c of String(name ?? "")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  // A list of one is the same for everybody. A household may name several for its own people, and each keeps the one they're given.
  const usual = defaultSlots[(h >>> 0) % defaultSlots.length];
  return eligible.includes(usual) ? figures[usual] : null;
}
