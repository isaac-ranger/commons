// The wind as a field: what the air is doing at any spot on the grounds at any moment, worked out from one reading.
//
// The world tells a page one wind (the airport's: where it blows from, how fast, how hard it gusts). A single wind is a constant,
// and nothing alive moves to a constant. So the page lays gusts over it: broad patches of harder and softer air that travel downwind
// at the wind's own pace, so the gust that bends the maples by the gate is the same one that crosses the meadow a few seconds later
// and then darkens the river. The reading is real. Where each gust is at this second is the page's drawing of it.
//
// This file is the rule alone, with no drawing in it: plain numbers in, plain numbers out, so the page's own script and its shaders
// can both follow it and a test can hold them to it (interaction/test/wind-field.test.js). The shader text below is built from the
// same constants, so there is one copy of every number.

/** Metres a second in one knot. */
export const KN = 0.514444;
/** A broad gust is about this many metres across, and the smaller ones riding in it this many. */
export const BROAD_M = 54, FINE_M = 18;
/** How much of a gust's shape is the broad patch; the rest is the fine ones. */
export const BROAD_SHARE = 0.62;
/** The field repeats after this many patches, far further than anyone will watch one wind blow. A power of two: the shaders mask with it. */
export const PERIOD = 4096;
/** In a lull the air moves at this share of the steady wind; at a gust's peak, at the reading's own gust over its speed. */
export const LULL = 0.62;
/** With no gust reported, what a gust's peak is taken to be, as a multiple of the steady wind: light air is the fitful kind. */
export const USUAL_PEAK = 1.4;
/** Gusts travel at about the wind's speed; near the ground a little slower. */
export const TRAVEL = 0.9;
/** Under this the air is drawn still: half a knot, in metres a second. */
export const STILL_MS = 0.26;
/** The sways' clock wraps at this many seconds; every sway is a whole number of turns in that time, so the wrap never shows. */
export const TURN_S = 600;
/** Between these the gust noise is stretched to a full lull and a full gust, so both are met often and neither is the rule. */
export const SHAPE_LO = 0.30, SHAPE_HI = 0.78;
/** Where the fine patches sit against the broad ones, so the two never line up cell for cell. */
export const FINE_SHIFT = [17.3, -9.1];

const MASK = PERIOD - 1;

/** A steady random number, 0 to 1, for a whole-numbered spot. Whole-number arithmetic only, so a shader gets the same bits. */
export function lattice(ix, iy) {
  let h = (Math.imul(ix & MASK, 0x9e3779b1) ^ Math.imul(iy & MASK, 0x85ebca77)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 8) / 16777216;
}

/** Smooth noise, 0 to 1, over the plane: the lattice's numbers blended between their corners. */
export function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy), b = lattice(ix + 1, iy), c = lattice(ix, iy + 1), d = lattice(ix + 1, iy + 1);
  const top = a + (b - a) * sx, bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

const smooth = (lo, hi, v) => { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

/**
 * How far into a gust a spot is, 0 (a lull) to 1 (the peak). `travelled` is how far the gusts have blown so far, in metres:
 * { bx, bz } for the broad patches and { fx, fz } for the fine ones (see `travel`).
 */
export function gustAt(x, z, travelled) {
  const n = BROAD_SHARE * noise((x - travelled.bx) / BROAD_M, (z - travelled.bz) / BROAD_M)
    + (1 - BROAD_SHARE) * noise((z - travelled.fz) / FINE_M + FINE_SHIFT[1], (x - travelled.fx) / FINE_M + FINE_SHIFT[0]);
  return smooth(SHAPE_LO, SHAPE_HI, n);
}

/** The air's speed at a spot, in metres a second: the steady wind eased down in a lull and up to its peak in a gust. */
export function speedAt(x, z, wind, travelled) {
  return wind.speed * (LULL + (wind.peak - LULL) * gustAt(x, z, travelled));
}

/** Carry the gusts on by `dt` seconds of this wind. The fine patches also drift a little on their own, so a gust changes as it goes. */
export function travel(travelled, wind, dt, seconds) {
  const step = wind.speed * TRAVEL * dt, wrapB = BROAD_M * PERIOD, wrapF = FINE_M * PERIOD;
  const wrap = (v, w) => ((v % w) + w) % w;
  travelled.bx = wrap(travelled.bx + wind.dx * step, wrapB); travelled.bz = wrap(travelled.bz + wind.dz * step, wrapB);
  travelled.fx = wrap(travelled.fx + wind.dx * step + 0.37 * dt, wrapF); travelled.fz = wrap(travelled.fz + wind.dz * step - 0.23 * dt, wrapF);
  travelled.clock = seconds % TURN_S;
  return travelled;
}

/**
 * A reading as the page is told it ({ from: degrees it blows from, kn, gust: knots or null }, or null when the world doesn't
 * know) made into the wind the field is drawn from: the way the air moves (dx, dz: east and south are positive, as on the page),
 * its speed in metres a second, and its gusts' peak as a multiple of that speed. A wind not known is no wind: it is never guessed.
 * A calm is known and has no heading (dx and dz are both nought).
 */
export function windOf(reading) {
  if (reading && reading.kn === 0) return { dx: 0, dz: 0, speed: 0, peak: USUAL_PEAK, known: true };   // a calm: known, and from nowhere
  if (!reading || !Number.isFinite(reading.kn) || !Number.isFinite(reading.from)) return { dx: 0, dz: 0, speed: 0, peak: USUAL_PEAK, known: false };
  const to = ((reading.from + 180) * Math.PI) / 180, speed = Math.max(0, reading.kn) * KN;
  const peak = Number.isFinite(reading.gust) && reading.gust > reading.kn && reading.kn > 0 ? Math.min(2.2, reading.gust / reading.kn) : USUAL_PEAK;
  return { dx: Math.sin(to), dz: -Math.cos(to), speed, peak, known: true };
}

/** The Beaufort force of a wind in knots, 0 to 12: what a sailor or a gardener would call it. */
export function beaufort(kn) {
  const starts = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];   // the knots at which force 1, 2, 3... begin
  const f = starts.findIndex((start) => kn < start);
  return f < 0 ? 12 : f;
}

/** The field's rule as shader text, for any material that should move with the wind. One copy of the numbers: they are written in from above. */
export const WIND_GLSL = /* glsl */ `
uniform vec2 uWindDir;   // the way the air moves over the ground (x east, y south), a unit
uniform vec3 uWind;      // x: steady speed, m/s; y: a gust's peak as a multiple of it; z: the sways' clock, seconds (wraps at ${TURN_S})
uniform vec4 uWindGone;  // how far the gusts have travelled, metres: xy the broad patches, zw the fine
float windLattice(ivec2 p) {
  uvec2 q = uvec2(p & ${MASK});
  uint h = (q.x * 0x9E3779B1u) ^ (q.y * 0x85EBCA77u);
  h ^= h >> 15; h *= 0x2C1B3C6Du;
  h ^= h >> 12; h *= 0x297A2D39u;
  h ^= h >> 15;
  return float(h >> 8) * (1.0 / 16777216.0);
}
float windNoise(vec2 p) {
  vec2 i = floor(p), f = p - i, s = f * f * (3.0 - 2.0 * f);
  ivec2 c = ivec2(i);
  float a = windLattice(c), b = windLattice(c + ivec2(1, 0)), d = windLattice(c + ivec2(0, 1)), e = windLattice(c + ivec2(1, 1));
  return mix(mix(a, b, s.x), mix(d, e, s.x), s.y);
}
// how far into a gust a spot on the ground is: 0 a lull, 1 the peak
float windGust(vec2 xz) {
  float n = ${BROAD_SHARE.toFixed(2)} * windNoise((xz - uWindGone.xy) / ${BROAD_M.toFixed(1)})
    + ${(1 - BROAD_SHARE).toFixed(2)} * windNoise((xz.yx - uWindGone.wz) / ${FINE_M.toFixed(1)} + vec2(${FINE_SHIFT[1].toFixed(1)}, ${FINE_SHIFT[0].toFixed(1)}));
  return smoothstep(${SHAPE_LO.toFixed(2)}, ${SHAPE_HI.toFixed(2)}, n);
}
// the air's speed there, m/s
float windSpeed(vec2 xz) { return uWind.x * mix(${LULL.toFixed(2)}, uWind.y, windGust(xz)); }
// the angle of a sway of about hz turns a second: rounded to a whole number of turns in the clock's wrap, so the wrap never shows
float windTurn(float hz) { return 6.2831853 * (floor(hz * ${TURN_S.toFixed(1)} + 0.5) / ${TURN_S.toFixed(1)}) * uWind.z; }
// a restless sway of about hz turns a second, between -1 and 1: three beats that never fall in step, so nothing keeps time like a clock
float windSway(float hz, float phase) {
  return 0.6 * sin(windTurn(hz) + phase) + 0.3 * sin(windTurn(hz * 1.73) + phase * 2.3 + 1.0) + 0.1 * sin(windTurn(hz * 2.9) + phase * 3.1 + 2.0);
}
`;
