/** Only visual, measured state crosses the spectator boundary. All Hands can
 * turn a yard or exchange two hands between position fixes. Keep this small,
 * separate from fixes (which control checkpointing) and from private events. */
import type { Fix } from "./kinds/lake-craft.ts";

type RecordLike = Record<string, unknown>;
const record = (x: unknown): x is RecordLike => !!x && typeof x === "object" && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const tuple = (x: unknown, n: number): x is number[] => Array.isArray(x) && x.length === n && x.every(finite);
const stations = ["helm", "navigator", "fore_sheets", "main_braces", "spanker", "lookout"];
const sails = ["jib", "fore", "main", "mizzen"];
const states = new Set(["full", "drawing", "pushing", "stalled", "shivering", "luffing", "aback", "furled", "hanging"]);

function numbers(r: RecordLike, keys: string[]) {
  const out: Record<string, number> = {};
  for (const k of keys) {
    const n = r[k];
    if (!finite(n)) return null;
    out[k] = n;
  }
  return out;
}

// Only replace the visual pose. Leave the kernel's original fixes alone
// so changing a yard never becomes a reason to checkpoint the entire lake.
export function atTheWheel(fixes: unknown[], decks: unknown, now: number) {
  if (!Array.isArray(decks) || !decks.length) return fixes;
  return fixes.map(f => {
    if (!record(f) || !record(f.hands)) return f;
    const d = decks.find(d => record(d) && d.id === f.id);
    if (!d || !record(d.pose)) return f;
    const pose = numbers(d.pose, ["at", "x", "y", "z", "hdg", "east_m_s", "north_m_s", "up_m_s", "turn_deg_s", "speed_m_s"]);
    if (!pose || !finite(now) || Math.abs(now - 1000 * pose.at!) > 1000 ||
        (finite(f.at) && pose.at! < f.at - .01)) return f;
    return { ...f, ...pose };
  });
}

function canvas(d: unknown) {
  if (!record(d) || !record(d.rig)) return null;
  const rig: Record<string, RecordLike> = {};
  for (const name of sails) {
    const part = d.rig[name];
    if (!record(part) || typeof part.state !== "string" || !states.has(part.state)) return null;
    const values = numbers(part, ["angle", "set", "drive", "side", "wind"]);
    if (!values) return null;
    rig[name] = { ...values, state: part.state };
  }
  const hull = numbers(d, ["heel", "beam", "helm", "stw", "awa", "wind", "from", "depth", "waves", "period"]);
  if (!hull || !tuple(d.air, 2)) return null;
  const gusts = Array.isArray(d.gusts) ? d.gusts.slice(0, 8).filter(g => tuple(g, 6) && g[3]! > 0) : [];
  return { ...hull, air: d.air, gusts, rig };
}

export function visibleDecks(fixes: unknown, decks: unknown, at: number) {
  if (!Array.isArray(fixes)) return [];
  return fixes.flatMap(f => {
    if (!record(f) || typeof f.id !== "string" || !record(f.hands)) return [];
    const hands: Record<string, string> = {};
    for (const station of stations) {
      const who = f.hands[station];
      if (typeof who === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(who)) hands[station] = who;
    }
    const appearance = Array.isArray(decks) ? decks.find(d => record(d) && d.id === f.id) : null;
    return [{ id: f.id, at_ms: at, hands, ...canvas(appearance) }];
  });
}

export function dressDecks(craft: Fix[], decks: ReturnType<typeof visibleDecks>, figureOf: (name: string) => string | null) {
  return craft.map(c => {
    const deck = decks.find(d => d.id === c.id);
    if (!deck) return c;
    const avatars: Record<string, string> = {};
    for (const who of Object.values(deck.hands)) {
      const figure = figureOf(who);
      if (figure) avatars[who] = figure;
    }
    return { ...c, deck: { ...deck, avatars } };
  });
}
