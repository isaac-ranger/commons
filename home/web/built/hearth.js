/** The living room's fire as the page draws it once you're inside: a low light at the hearth, the coals, and flames on the grate, by
 *  the phase the world gives (engine kinds/fire.ts). A cold grate is dark: nothing here burns unless the world's fire does. */
const PHASE = {   // the light it throws, how many tongues stand on the grate and how tall, and how bright the coals are
  roaring: { light: 13, tongues: 6, tall: 0.72, coals: 1 }, burning: { light: 9, tongues: 4, tall: 0.56, coals: 0.85 },
  low: { light: 4.6, tongues: 2, tall: 0.3, coals: 0.7 }, embers: { light: 1.6, tongues: 0, tall: 0, coals: 0.5 },
  // all the page has been told is that the chimney smokes (anywhere the fire can't be seen from). Smoke means live coals and no more than that, so no flames
  smoke: { light: 1.6, tongues: 0, tall: 0, coals: 0.5 }, cold: { light: 0, tongues: 0, tall: 0, coals: 0 },
};
function soft(THREE, tall) {   // a round glow, or a tongue: narrow, bright low down, gone at the tip
  const c = document.createElement("canvas"); c.width = 64; c.height = 128; const g = c.getContext("2d");
  if (!tall) { const r = g.createRadialGradient(32, 64, 0, 32, 64, 32); g.save(); g.translate(0, -64); g.scale(1, 2); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.35, "rgba(255,255,255,0.32)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 128); g.restore(); return new THREE.CanvasTexture(c); }
  for (let y = 0; y < 128; y++) {
    const k = 1 - y / 127, w = 27 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.84 * k) ) ** 0.8 * (1 - 0.55 * k), a = Math.min(1, (1 - k) * 1.5) * Math.min(1, k * 9 + 0.1);
    const r = g.createLinearGradient(32 - w, 0, 32 + w, 0); r.addColorStop(0, "rgba(255,255,255,0)"); r.addColorStop(0.5, `rgba(255,255,255,${a.toFixed(3)})`); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(32 - w, y, 2 * w, 1);
  }
  return new THREE.CanvasTexture(c);
}
export function createHearth(world, at) {
  const { THREE } = world, group = new THREE.Group(); group.name = "hearth-fire"; group.position.set(at.x, at.y, at.z); group.visible = false; world.scene.add(group);
  // the colour is one of four tried from the sofa: redder turned the walls maroon, and paler read as a lamp
  const light = new THREE.PointLight("#ff9d58", 0, 14, 1.6); light.position.set(0, 0.7, 0.95); group.add(world.hangLamp?.(light) ?? light);
  const round = soft(THREE, false), tongue = soft(THREE, true);
  const glow = (map, color, w, h) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 })); s.scale.set(w, h, 1); group.add(s); return s; };
  const coals = [-0.2, 0.02, 0.22].map((x, i) => { const s = glow(round, i === 1 ? "#ff5a18" : "#e8420e", 0.42, 0.2); s.position.set(x, 0.2, 0); return s; });
  // Where each tongue stands. The two logs lie crossed with their tops at 0.33 and their front at 0.16 before the middle, so a flame
  // that starts on the hearth among them only shows its tip: the first and the fifth stand on the coals in front, feet and all, and the
  // others come off the top of the wood.
  const SEAT = [{ x: 0.06, y: 0.19, z: 0.2 }, { x: -0.17, y: 0.3, z: 0.02 }, { x: 0.2, y: 0.3, z: 0.04 }, { x: -0.04, y: 0.31, z: -0.04 }, { x: -0.24, y: 0.19, z: 0.19 }, { x: 0.33, y: 0.29, z: 0 }];
  const flames = Array.from({ length: 6 }, (_, i) => { const s = glow(tongue, ["#ff8a2a", "#ffb04a", "#ff6a1c"][i % 3], 0.2, 0.4); s.center.set(0.5, 0); Object.assign(s.userData, { ...SEAT[i], p: i * 2.4, r: 0.8 + 0.13 * i }); return s; });
  let phase = "cold", inside = false, k = 0; const now = { light: 0, tall: 0, coals: 0 };
  return {
    /** The world's phase, and whether the page is inside the room the fire is in. */
    set(p, open) { phase = PHASE[p] ? p : "cold"; inside = open; },
    /** Whether it moves in the picture just now, so the page draws often enough for flames to be flames. */
    get alive() { return inside && phase !== "cold"; },
    update(t, dt) {
      const to = PHASE[phase], e = 1 - Math.exp(-dt * 1.8); k += ((inside ? 1 : 0) - k) * (1 - Math.exp(-dt * 4));
      for (const f of ["light", "tall", "coals"]) now[f] += (to[f] - now[f]) * e;
      world.setHearth?.(now.coals);                // the logs and coals of the bake itself glow by the same phase, seen from anywhere
      group.visible = k > 0.01 && now.coals > 0.01; if (!group.visible) { light.intensity = 0; return; }
      const breath = 0.86 + 0.09 * Math.sin(t * 5.1) + 0.05 * Math.sin(t * 11.7 + 1) + 0.04 * Math.sin(t * 1.3);   // the walls move with it, a little
      light.intensity = now.light * k * breath;
      coals.forEach((s, i) => { s.material.opacity = k * now.coals * (0.62 + 0.2 * Math.sin(t * (0.9 + 0.2 * i) + i * 2)); });
      flames.forEach((s, i) => {
        const { x, y, z, p, r } = s.userData, on = i < to.tongues ? 1 : 0, lick = 0.62 + 0.24 * Math.sin(t * 6.3 * r + p) + 0.14 * Math.sin(t * 13.1 * r + p * 2), h = now.tall * lick * (i ? 0.82 : 1);
        s.userData.on = (s.userData.on ?? 0) + (on - (s.userData.on ?? 0)) * e;
        s.material.opacity = k * s.userData.on * 0.85; s.scale.set(0.13 + h * 0.34, Math.max(0.01, h), 1); s.material.rotation = 0.1 * Math.sin(t * 2.7 * r + p);
        s.position.set(x + 0.02 * Math.sin(t * 3.7 * r + p), y, z);
      });
    },
  };
}
