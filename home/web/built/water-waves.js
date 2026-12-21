// The waves the wind raises on open water: how big, how long and which way, from the wind's speed and how far it has blown
// over the water (its fetch). The rule alone, with no drawing in it, so the page's shaders can follow it and a test can hold it
// (interaction/test/water-waves.test.js).
//
// The water is drawn true to the wind and no more. The sizes come from the fetch-limited growth laws oceanographers fitted to
// measured seas (the JONSWAP relations, Hasselmann et al. 1973, as tabulated in the Shore Protection Manual), capped by the fully
// arisen sea of Pierson and Moskowitz (1964). On a pond forty metres across, five knots raises ripples a hand long and a
// centimetre high; the same wind on three kilometres of open sea raises waves of a few metres' length and a hand's height.
// How rough the surface is at the finest scale (its glitter) follows Cox and Munk's measurements of sun glitter (1954).

/** Gravity, metres a second squared. */
export const G = 9.81;
/** The waves' clock wraps at this many seconds; each wave turns a whole number of times in it, so the wrap never shows. */
export const WRAP_S = 600;

/**
 * The sea a wind of `u` metres a second raises over `fetch` metres of water: its significant height `hs` (metres, the mean
 * of the highest third), its peak wave's turning rate `wp` (radians a second) and length `lp` (metres).
 */
export function seaState(u, fetch) {
  if (!(u > 0.05) || !(fetch > 0)) return { hs: 0, wp: Infinity, lp: 0 };
  const grown = { hs: 0.21 * u * u / G, wp: 0.877 * G / u };                                  // the fully arisen sea: no fetch can raise more
  const hs = Math.min(grown.hs, 0.0016 * u * Math.sqrt(fetch / G));                           // young seas grow with the root of the fetch
  const wp = Math.max(grown.wp, 22 * Math.cbrt(G * G / (u * fetch)));                         // and their peak slows as they grow
  return { hs, wp, lp: 2 * Math.PI * G / (wp * wp) };
}

/** The mean square slope of a wind-roughened surface, all scales together (Cox and Munk: sun glitter over the open sea). */
export const meanSquareSlope = (u) => 0.003 + 0.00512 * Math.max(0, u);

/** A small steady random, so the same seed lays the same waves every time. */
const rnd = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

/**
 * A bank of plane waves to draw any sea from: every length in `lengths` (metres) heading each of `headings` ways round the
 * compass, each nudged a little so no two keep step. Each wave has its number (kx, kz: radians a metre, east and south), its
 * turning rate `w` (deep water: w squared is g k; rounded to a whole number of turns in WRAP_S), and a starting phase. The
 * bank never changes; a sea is drawn from it by how high each wave stands (`heights`).
 */
export function makeBank(lengths, headings = 8, seed = 7) {
  const next = rnd(seed), bank = [];
  for (const length of lengths) for (let h = 0; h < headings; h++) {
    const l = length * (0.82 + 0.36 * next()), heading = ((h + 0.15 + 0.7 * next()) / headings) * 2 * Math.PI;
    const k = 2 * Math.PI / l, turns = Math.max(1, Math.round(Math.sqrt(G * k) * WRAP_S / (2 * Math.PI)));
    bank.push({ length: l, heading, k, kx: k * Math.sin(heading), kz: -k * Math.cos(heading), w: turns * 2 * Math.PI / WRAP_S, phase: next() * 2 * Math.PI, band: length });
  }
  return bank;
}

/**
 * The share of a sea's energy carried by waves that turn slower than `w` radians a second, when its peak turns at `wp`: the
 * Pierson-Moskowitz shape, summed from the longest wave up to that one. (None of it is in waves much longer than the peak;
 * half of it is in waves up to about a tenth quicker than the peak.)
 */
export const shareBelow = (w, wp) => (w > 0 && Number.isFinite(wp) ? Math.exp(-1.25 * Math.pow(wp / w, 4)) : 0);

/**
 * How high each wave of the bank stands (its amplitude, metres) in the sea raised by a wind blowing toward (dx, dz) at `u`
 * metres a second over `fetch` metres. Each length in the bank stands for all the waves from a quarter-octave shorter to a
 * quarter-octave longer than itself (in turning rate), and carries exactly their share of the sea's energy; that share is
 * dealt among the headings about the wind (most of it within some 60 degrees of downwind, none against it). What the bank
 * has no length for it leaves out: a pond's sea is all shorter than the bank's shortest wave, and every wave here stands at
 * nought on it; an open sea's is mostly within the bank. So the bank never stands higher than the sea it is drawn from.
 */
export function heights(bank, dx, dz, u, fetch, out = new Float32Array(bank.length)) {
  const sea = seaState(u, fetch);
  if (!(sea.hs > 0)) return out.fill(0);
  const downwind = Math.atan2(dx, -dz), spread = (c) => Math.pow(Math.max(0, Math.cos((c.heading - downwind) / 2)), 8), dealt = new Map();
  for (const c of bank) dealt.set(c.band, (dealt.get(c.band) ?? 0) + spread(c));
  // significant height is four times the root of the surface's variance, and a wave of amplitude a carries a squared over two
  const variance = (sea.hs / 4) ** 2, edge = Math.pow(2, 0.25);
  for (let i = 0; i < bank.length; i++) {
    const c = bank[i], w = Math.sqrt(G * 2 * Math.PI / c.band), share = shareBelow(w * edge, sea.wp) - shareBelow(w / edge, sea.wp), all = dealt.get(c.band);
    out[i] = all > 0 ? Math.sqrt(2 * variance * share * spread(c) / all) : 0;
  }
  return out;
}

/** The mean square slope the bank's waves carry at those heights: the rest of a surface's roughness is finer than the bank. */
export function bankSlope(bank, h) {
  let s = 0;
  for (let i = 0; i < bank.length; i++) s += (h[i] * bank[i].k) ** 2 / 2;
  return s;
}
