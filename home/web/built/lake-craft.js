// The lake's craft on a page: where to draw each one this frame, worked out from the fixes the world shares.
//
// The lake does not send a boat's place every frame. It sends a fix, which is where she was at one second and how she was moving and
// turning, and a new one only when that has stopped being true (the world's kind is
// engine/src/world/kinds/lake-craft.ts, and a page gets its row as state.lake_craft). Between fixes the page carries her on by her
// own way, the way a chart plotter does, and she is never more than a few metres from where the lake has her. When a new fix comes
// she may be a boat's length off it, so the page eases her over to it and does not jump her.
//
// This file is the rule alone, with no drawing in it: plain numbers in, plain numbers out, so the page's script can follow it and a
// test can hold it (interaction/test/lake-craft.test.js). House metres: x east, z south, up above the lake's still level. A heading
// is degrees clockwise from north, and north is -z.
//
// For the human behind this repository: "an overhead view of the lake where I can see
// the ships and vehicles you all drive as you drive them".

/** How long she takes to close most of the gap to a new fix, in seconds. Shorter and a correction shows as a twitch; longer and she
 *  lags her own helm. */
export const EASE_S = 0.6;
/** Further than this from where she is drawn, a new place is not a correction but a move (recovered, set down elsewhere): she is put
 *  there at once. */
export const SNAP_M = 25;

const wrap = (d) => ((d % 360) + 360) % 360;
/** The short way round from heading a to heading b, in degrees, -180 to 180. */
export const turnTo = (a, b) => ((b - a + 540) % 360) - 180;

/** Is the lake telling, so her fix may be carried on? Only while it is open and its last word is fresh. */
export const carrying = (lc, nowMs) => !!lc && lc.known === true && lc.open === true && nowMs <= lc.fresh_until_ms;

/** Where her fix puts her at nowMs. While the lake is telling she is carried on by her way and her rate of turn. Once it has gone
 *  quiet she stays where she had been carried to when it did, and is not run on across the water by a fix nobody is renewing. With
 *  the lake shut she lies where her last fix left her (the lake lays every craft still as it closes). */
export function poseOf(fix, lc, nowMs) {
  const until = lc && lc.known === true && lc.open === true ? Math.min(nowMs, lc.fresh_until_ms) : fix.at_ms;
  const dt = Math.max(0, (until - fix.at_ms) / 1000);
  return { x: fix.x + fix.east_m_s * dt, z: fix.z + fix.south_m_s * dt, up: fix.up + fix.up_m_s * dt, heading_deg: wrap(fix.heading_deg + (fix.turn_deg_s ?? 0) * dt) };
}

/** One step of easing a drawn pose toward where she should be, dtS seconds on. Null or far off: she is put there. */
export function easeTo(drawn, target, dtS) {
  if (!drawn || Math.hypot(target.x - drawn.x, target.z - drawn.z) > SNAP_M) return { ...target };
  const k = 1 - Math.exp(-Math.max(0, dtS) / EASE_S);
  return { x: drawn.x + (target.x - drawn.x) * k, z: drawn.z + (target.z - drawn.z) * k, up: drawn.up + (target.up - drawn.up) * k,
    heading_deg: wrap(drawn.heading_deg + turnTo(drawn.heading_deg, target.heading_deg) * k) };
}

/**
 * One frame. \`shown\` is a Map the page keeps between frames (a craft's id to the pose it last drew); \`lc\` is state.lake_craft;
 * dtS is the time since the last frame. Returns what to draw: every craft of the reading with her pose, who she is, and whether she
 * is only last known (the lake shut or gone quiet), which a page should show as such and not as a boat under way. A craft that has
 * left the reading (she is ashore) is dropped from \`shown\`. With nothing known it returns [] and keeps nothing: an unknown lake is
 * drawn with no boats and SAID to be unknown by whoever calls this; it is not an empty lake.
 */
export function frame(shown, lc, nowMs, dtS) {
  if (!lc || lc.known !== true || !Array.isArray(lc.craft)) { shown.clear(); return []; }
  const live = carrying(lc, nowMs), ids = new Set(lc.craft.map((c) => c.id)), out = [];
  for (const id of [...shown.keys()]) if (!ids.has(id)) shown.delete(id);
  for (const c of lc.craft) {
    const pose = easeTo(shown.get(c.id), poseOf(c, lc, nowMs), dtS);
    shown.set(c.id, pose);
    // craft.moving needs the way and rate of turn to pace the overhead between fixes.
    out.push({ id: c.id, name: c.name, owner: c.owner, kind: c.kind, length_m: c.length_m, span_m: c.span_m, where: c.where, anchored: c.anchored, lamp: c.lamp,
      east_m_s: live ? c.east_m_s : 0, south_m_s: live ? c.south_m_s : 0, up_m_s: live ? c.up_m_s : 0,
      turn_deg_s: live ? c.turn_deg_s ?? 0 : 0, ...pose, last_known: !live });
  }
  return out;
}
