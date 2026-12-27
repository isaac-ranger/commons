// The rug runs along the fire. The ordinary row at a wall points a sleeper across the fender,
// especially while the page is still reading the floor. Only the drawing changes position.
const byFire = new Set(["basket-side", "irons-side", "hearthrug", "cushions"]);
export function onHearthrug(at, places) {
  if (at.room !== "living" || !byFire.has(at.place)) return null;
  const rug = places["living/hearthrug"];
  if (!Number.isFinite(rug?.x) || !Number.isFinite(rug?.z)) return null;
  // The sleeping clip reaches 80 cm towards the hood and 112 towards the boots.
  // Centre it along the braid and leave a sleeve's width to the edge of the granite.
  return { x: rug.x - 0.14, z: rug.z + 0.15, ux: 1, uz: 0, rug: true };
}

// A figure that cannot sit stands in front of the rocker, where the sleeper’s
// chest would be. Reserve that mark for seated feet too, even if the sleeper
// comes first in name order.
export function rockerMarks(places, many) {
  const key = "living/rocking-chair";
  if (!many[key]) return [];
  return (places[key]?.stands ?? []).map(({ at: [x, z] }) => ({ x, z }));
}

// Only one person fits on the braid. Try the open boards east of the circle before
// searching around the tea table, including while the floor scan is still running.
export function* besideRug(first, room) {
  const x = room.x + room.w - 1.75;
  for (const row of [0, 1, -1, 2, -2]) yield { ...first, x, z: first.z + row * 0.93 };
}

// Leave room for the whole sleeper, and for anyone standing beside an occupied hearth mark.
// The slab extends 8 cm past each jamb and 4 cm past the front and back of the plan.
export function clearOfHearth(c, fireplace) {
  const dx = Math.abs(c.x - (fireplace.x + fireplace.w / 2));
  const dz = Math.abs(c.z - (fireplace.z + fireplace.d / 2));
  return dx >= fireplace.w / 2 + 0.08 + (c.lying && c.ux ? 1.15 : 0.42)
    || dz >= fireplace.d / 2 + 0.04 + (c.lying && c.uz ? 1.15 : 0.42);
}
