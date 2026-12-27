// Every lamp the page draws by, on a rail of one length.
//
// three.js writes the number of lamps into every material's program, so a lamp that arrives, or is hidden, has every material on the page
// made again. The page did that three times over on the way to a chair by the fire: 37 programs for eleven lamps while it loaded, 54 for
// fourteen when the garden brought the theatre's three (dark, sixty metres off), 43 for fifteen when the fire was lit. A lamp turned down to nothing costs a little; a new number of lamps costs a stop.
//
// So the drawing sees these and no others, always this many, from the first frame. Whoever makes a lamp goes on moving it, turning it up and
// hiding it as before, and hangs it here once: it leaves the drawing's sight, though not what's hung on it (a halo), and each frame the
// rail takes on whichever of them are lit and standing somewhere visible.

/** As many as are ever lit together at home: the house's ten, the theatre's three, and a room's bulb or its fire. With more than that (a
 *  keeper's own room, parked kilometres off, while the house's are on) the ones that do least where the eye is are left out. */
export const RAIL = 14;

export function createRail(THREE, scene, length = RAIL) {
  const hung = new Set(), at = new THREE.Vector3(), eye = new THREE.Vector3(), near = new Map();
  const rail = Array.from({ length }, () => { const l = new THREE.PointLight("#ffffff", 0, 1, 2); l.name = "lamp-rail"; scene.add(l); return l; });
  function lit(l) {
    if (!(l.intensity > 0)) return false;
    for (let o = l; o; o = o.parent) { if (!o.visible) return false; if (o === scene) return true; }
    return false;   // taken down
  }
  return {
    hang(l) { l.layers.disableAll(); hung.add(l); return l; },
    /** Called before anything is drawn, with the page's own eye. */
    fill(camera) {
      let on = [...hung].filter(lit);
      if (on.length > length) {
        eye.setFromMatrixPosition(camera.matrixWorld);
        for (const l of on) near.set(l, l.intensity / Math.max(1, l.getWorldPosition(at).distanceToSquared(eye)));
        on = on.sort((a, b) => near.get(b) - near.get(a)).slice(0, length);
      }
      rail.forEach((r, i) => {
        const l = on[i]; if (!l) { r.intensity = 0; return; }
        l.getWorldPosition(r.position); r.color.copy(l.color); r.intensity = l.intensity; r.distance = l.distance; r.decay = l.decay;
      });
    },
  };
}
