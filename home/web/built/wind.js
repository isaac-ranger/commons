// The page's one wind. Whatever moves with the air (the trees, the grass, the smoke, and later the water) listens to this and to
// nothing else, so they all feel the same gust. The rule is wind-field.js; this file keeps the wind's state for the picture.
import * as THREE from "./vendor/three.module.min.js";
import { windOf, travel, gustAt, speedAt, KN, LULL, STILL_MS, USUAL_PEAK } from "./wind-field.js";

/** Winds a visitor can choose in place of the real one, to see the garden in each: knots, and the gusts' knots. */
export const CHOSEN = { calm: { kn: 0, gust: null }, breeze: { kn: 13, gust: 19 }, gale: { kn: 36, gust: 50 } };
/** A chosen wind blows from where the real one does; with no real one known, from the west. */
const FROM_UNKNOWN = 270;
/** Seconds for most of a change in the wind's strength, and in its direction, to come about: a wind doesn't jump. */
const EASE_SPEED_S = 8, EASE_TURN_S = 12;

export function createWind() {
  const uniforms = { uWindDir: { value: new THREE.Vector2(1, 0) }, uWind: { value: new THREE.Vector3(0, USUAL_PEAK, 0) }, uWindGone: { value: new THREE.Vector4() } };
  const now = { dx: 1, dz: 0, speed: 0, peak: USUAL_PEAK }, travelled = { bx: 0, bz: 0, fx: 0, fz: 0, clock: 0 };
  let reading = null, choice = "live", goal = windOf(null), met = false, was = null;

  function aim() {
    const r = choice === "live" ? reading : typeof choice === "object" ? choice : { from: reading?.from ?? FROM_UNKNOWN, ...CHOSEN[choice] };
    goal = windOf(r);
    if (!met && goal.known) { now.speed = goal.speed; now.peak = goal.peak; if (goal.speed > 0) { now.dx = goal.dx; now.dz = goal.dz; } met = true; }   // the first wind met is simply there (a calm brings no heading)
  }
  /** The world's reading, as the page is told it: { from, kn, gust } or null when it isn't known. */
  function set(r) { reading = r; aim(); }
  /** "live" for the real wind, one of CHOSEN's names, or a wind of one's own as { from, kn, gust }. */
  function choose(c) { choice = c; aim(); }
  /** Be at the wind aimed for at once, with no easing: for a page opened on a chosen wind, and for a look that can't wait. */
  function settle() { now.speed = goal.speed; now.peak = goal.peak; if (goal.speed > 0) { now.dx = goal.dx; now.dz = goal.dz; } }

  /** Bring the wind on to this moment. `seconds` is the page's clock. */
  function update(seconds) {
    const dt = was === null ? 0 : Math.min(0.25, Math.max(0, seconds - was)); was = seconds;
    const k = 1 - Math.exp(-dt / EASE_SPEED_S);
    now.speed += (goal.speed - now.speed) * k; now.peak += (goal.peak - now.peak) * k;
    if (goal.speed > 0) {                             // a wind that has dropped keeps the heading it died on
      const have = Math.atan2(now.dx, -now.dz), want = Math.atan2(goal.dx, -goal.dz);
      const turn = Math.atan2(Math.sin(want - have), Math.cos(want - have)) * (1 - Math.exp(-dt / EASE_TURN_S)), a = have + turn;
      now.dx = Math.sin(a); now.dz = -Math.cos(a);
    }
    travel(travelled, now, dt, seconds);
    uniforms.uWindDir.value.set(now.dx, now.dz);
    uniforms.uWind.value.set(now.speed, now.peak, travelled.clock);
    uniforms.uWindGone.value.set(travelled.bx, travelled.bz, travelled.fx, travelled.fz);
  }

  return {
    uniforms, set, choose, settle, update,
    get choice() { return choice; },
    /** Is there air moving to draw? In a gust's peak, at least half a knot. */
    get moving() { return now.speed * now.peak > STILL_MS || Math.abs(goal.speed - now.speed) > 0.01; },
    /** The wind as it is drawn now: where it blows to (dx, dz), metres a second, the gusts' peak, and its knots. */
    get now() { return { ...now, kn: now.speed / KN, lull: LULL }; },
    /** The air at a spot: its speed in metres a second and how far into a gust it is (0 to 1). */
    at(x, z) { return { speed: speedAt(x, z, now, travelled), gust: gustAt(x, z, travelled), dx: now.dx, dz: now.dz }; },
  };
}
