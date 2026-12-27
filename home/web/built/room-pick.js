// A room opened from above has its ceiling and the floors above it cut away.
// The same ray decides what lights up on hover and where a click will take you.
export const ceilingOf = (box) => box.max.y - 0.75;

export function roomUnderRay(ray, rooms, focus, boxOf, hit) {
  const open = focus && rooms.find((r) => r.id === focus && r.id !== "nook");
  if (open) {
    const inside = boxOf(open);
    inside.max.y = ceilingOf(inside);
    // From the room's own eye, or through its opening, choose the room we can
    // see. The library directly over the living room used to win every chair.
    if (inside.containsPoint(ray.origin) || ray.intersectsBox(inside)) return open;
  }
  let best = null, bestD = Infinity;
  for (const r of rooms) {
    if (r.id === "nook") continue;
    const p = ray.intersectBox(boxOf(r), hit);
    if (!p) continue;
    const d = p.distanceTo(ray.origin);
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}

/** One set of marks for both the pointer and the names that must leave it room. */
export function targetsIn(places, room, floor) {
  const targets = [], prefix = room + "/";
  for (const [key, p] of Object.entries(places)) {
    if (!key.startsWith(prefix) || !("x" in p) || p.outside) continue;
    const base = p.y ?? (p.level ?? p.floor ?? 0) * floor;
    const spot = { place: key.slice(prefix.length), name: p.name, sit: p.posture === "sit" };
    // Any cushion of the sofa takes you to the sofa. The room assigns the free seats.
    if (p.seats?.length) {
      for (const s of p.seats) targets.push({ spot, x: s.at[0], y: base + (s.h ?? 0.45), z: s.at[1] });
    } else targets.push({ spot, x: p.x, y: base + 0.15, z: p.z });
  }
  return targets;
}

/** Nearest on the screen, within a stride of the ray. Keep a 16 px allowance for the small picture.
 *  Measuring a stride by projecting a point above the seat made a door beside the viewer stretch
 *  across the whole picture when the upper point passed close to the camera plane. */
export function spotUnderRay(ray, point, { places, room, floor, project, at }, px, py) {
  let best = null, bestD = Infinity;
  for (const { spot, x, y, z } of targetsIn(places, room, floor)) {
    const q = project(x, y, z);
    if (!q.front) continue;
    const d = Math.hypot(q.x - px, q.y - py);
    if (d < bestD && (d < 16 || ray.distanceToPoint(point.set(x, y, z)) < 0.7)) {
      bestD = d;
      best = spot;
    }
  }
  // Decide which chair first. Skipping your own in the loop would offer its neighbour instead.
  return best && at?.room === room && at.place === best.place ? null : best;
}

/** From a chair, a sleeper's name belongs just above the chest. Using standing height put
 *  the label over somebody else's head. A walker and a figure that stays upright keep their height. */
export function nameFromSeat(project, body, posture) {
  const { x, y, z } = body.root.position;
  if (posture === "lie" && !body.moving) {
    const { rig } = body;
    if (rig.kind === "skeletal" && rig.clips.includes("lie")) {
      // The sleep clip has the hood behind the hips. Use a stable point a little towards it,
      // so the words don't follow every breath or turn of the head.
      const yaw = body.root.rotation.y, back = body.height / 8;
      return project(x - Math.sin(yaw) * back, y + 0.65, z - Math.cos(yaw) * back);
    }
    if (rig.kind === "peg") return project(x, y + 0.65, z);
  }
  return project(x, y + body.height + 0.3, z);
}

/** The bottom of a name, still over its person. Move it up just enough to leave
 *  a finger's width around the marks. Try below if the header leaves no room above. */
export function clearName(x, bottom, width, height, occupied, limit) {
  const l = x - width / 2 - 3, r = x + width / 2 + 3;
  const column = occupied.filter((o) => o.l < r && l < o.r).sort((a, b) => b.b - a.b);
  let y = bottom;
  for (const o of column) if (y > o.t && y - height < o.b) y = o.t - 3;
  if (y < height && bottom > 0) {
    y = bottom;
    for (const o of column.sort((a, b) => a.t - b.t)) if (y > o.t && y - height < o.b) y = o.b + height + 3;
  }
  if (y < height || y > limit) return null;
  occupied.push({ l, r, t: y - height, b: y });
  return y;
}
