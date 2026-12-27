/** The den's television, as the page draws it: not the programme, only the light off it
 *  (engine kinds/television.ts). The world tells the average colour of each quarter second of a dozen seconds of whatever's really on, and
 *  this plays them at the pace they went out, about a quarter of a minute behind the people who are watching. The walls, the ceiling and
 *  whoever's in the way of it go that colour. With nothing coming it's snow, and off it's a dark glass.
 *
 *  Its lamp is a half-round of light off the front of the glass, so nothing behind the set is lit and there's a dark corner at its back. It's
 *  hung once, before anything's drawn, and only ever turned up and down (lamp-rail.js says why: one that comes and goes stops the page).
 *
 *  From outside: the room's own windows give on a slot of a light court that nobody can stand in. But its north arch has no door in it, and
 *  straight across the hall is a tall window onto the front garden. So after dark it's that window that goes cold and warm by turns (`HALL`),
 *  and the one along from it a little, for whoever's coming up the front path. */
const DEG = Math.PI / 180, BRIGHT = 38, REACH = 11, SNOW = 0.34;
/** The panes of the front hall's two windows, laid just outside their glass (it's smoky and amber, and behind it a blue light goes green): the middle of each across the wall, and how much of the light gets that far. */
const HALL = [], FRONT = -5.73,   // (it was in the living room then, and showed in [-0.97, 1] and [1.72, 0.3], downstairs. The den is upstairs: its window's still to be found and measured)
  PANES = [[2.125, 0.51], [1.35, 0.84]];
function glass(THREE) {   // a tube is brightest in the middle, and the corners fall away
  const c = document.createElement("canvas"); c.width = 128; c.height = 96; const g = c.getContext("2d"), r = g.createRadialGradient(60, 44, 6, 64, 48, 84);
  r.addColorStop(0, "#fff"); r.addColorStop(0.55, "#d9d9d9"); r.addColorStop(1, "#4a4a4a"); g.fillStyle = r; g.fillRect(0, 0, 128, 96);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function snow(THREE) {
  const w = 128, h = 96, d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = 40 + 215 * Math.random() ** 1.7; d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = v; d[4 * i + 3] = 255; }
  const t = new THREE.DataTexture(d, w, h); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/** Which of a run's colours is on at `ms` into it: the last one holds till the next run comes. */
export const colourAt = (run, ms) => run.colours[Math.max(0, Math.min(run.colours.length - 1, Math.floor(ms / run.every)))];
/** When the next run ought to be here: this one was looked at, then the next, and it took a moment to read. */
export const nextRunAt = (light) => light.at + light.colours.length * light.every + 12_500;

export function createTelevision(world, at) {
  const { THREE } = world, face = new THREE.Vector3(Math.sin(at.turn * DEG), 0, Math.cos(at.turn * DEG));
  const lamp = new THREE.SpotLight("#ffffff", 0, REACH, Math.PI / 2, 1, 1.5); lamp.name = "television";
  lamp.position.set(at.x, at.y + 0.68, at.z).addScaledVector(face, 0.3); lamp.target.position.copy(lamp.position).addScaledVector(face, 3); lamp.target.position.y += 0.5;
  world.scene.add(lamp, lamp.target);
  const outside = new THREE.Group(); outside.name = "television-from-the-garden"; world.scene.add(outside);
  const panes = HALL.map(([x, share]) => {
    const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: 0, opacity: 0 }); m.userData.share = share;
    for (const [y, h] of PANES) for (const side of [-1, 1]) { const o = new THREE.Mesh(new THREE.PlaneGeometry(0.45, h), m); o.position.set(x + side * 0.255, y, FRONT); o.rotation.y = Math.PI; o.renderOrder = 3; o.raycast = () => {}; outside.add(o); }
    return m;
  });
  const front = glass(THREE), noise = snow(THREE), lit = new THREE.MeshBasicMaterial({ map: front, fog: false, toneMapped: true });
  const now = new THREE.Color(0, 0, 0), to = new THREE.Color(0, 0, 0);
  let on = false, run = null, from = null, inside = false, k = 0, screen = null, dark = null, mask = null, dial = null, step = 0, warm = 0, night = 0;
  return {
    lamp,
    /** The model, once it's been set down: which part is the glass, and which is the knob. */
    wear(root) {
      screen = root.getObjectByName("tv-screen"); dial = root.getObjectByName("tv-dial"); mask = root.getObjectByName("tv-cabinet")?.material ?? null; if (!screen) return;
      dark = screen.material; lit.clippingPlanes = dark.clippingPlanes; lit.clipIntersection = dark.clipIntersection; screen.castShadow = false;
    },
    /** What the house told of it (state), and whether the page is inside its room. */
    set(state, open) {
      inside = open; if (!on && state?.on) warm = 0; on = !!state?.on;
      const l = state?.light; if (!l) run = null; else if (run?.at !== l.at) { run = { ...l }; from = null; }
      if (Array.isArray(state?.dial)) step = Math.max(0, state.dial.findIndex((d) => d.station === state.station));
    },
    open(yes) { inside = yes; },
    /** How dark it is out, 0 to 1. */
    dusk(n) { night = n; },
    get on() { return on; },
    update(t, dt) {   // the run goes by the clock and not by the frames, because a quiet page draws few of them; dt only eases
      from ??= t; warm = Math.min(1, warm + dt / 2.5); k += ((inside ? 1 : 0) - k) * (1 - Math.exp(-dt * 5));
      if (!on) to.setRGB(0, 0, 0);
      else if (run) {
        to.set("#" + colourAt(run, (t - from) * 1000));
        const grey = 0.2126 * to.r + 0.7152 * to.g + 0.0722 * to.b;                     // a touch: an average is greyer than what it is an average of
        to.setRGB(...[to.r, to.g, to.b].map((v) => Math.max(0, grey + (v - grey) * 1.15)));
      } else { const v = SNOW * warm * (0.8 + 0.12 * Math.sin(t * 23) + 0.12 * Math.sin(t * 37 + 1)); to.setRGB(v * 0.86, v * 0.94, v * 1.08); }
      const e = 1 - Math.exp(-dt * (on ? 22 : 7)); now.lerp(to, e);                     // a cut is a cut; going off is a moment longer
      const top = Math.max(now.r, now.g, now.b, 1e-4);
      // A dark film with black bars round it averages out at next to nothing, and the set looked switched off. An eye in a dim
      // room opens to that, so the dark end's lifted and the bright end held.
      const seen = top < 0.002 ? 0 : top ** 0.62;
      lamp.color.copy(now).multiplyScalar(1 / top); lamp.intensity = BRIGHT * seen * k;
      outside.visible = night > 0.05 && top > 0.004; if (outside.visible) for (const m of panes) { m.color.copy(now).multiplyScalar(1.15); m.opacity = 0.75 * night * m.userData.share * Math.min(1, top * 2.6); }   // it outshines the candles, it doesn't mix with them: added, blue on amber went green
      if (dial) dial.rotation.z += (-step * 30 * DEG - dial.rotation.z) * (1 - Math.exp(-dt * 9));
      if (!screen) return;
      const glows = on || top > 0.004, want = glows ? lit : dark; if (screen.material !== want) screen.material = want;
      if (!glows) return void mask?.emissive.setRGB(0, 0, 0);
      const map = on && !run ? noise : front; if (lit.map !== map) lit.map = map;
      if (map === noise) { noise.offset.set(Math.random(), Math.random()); lit.color.setRGB(0.62 * warm, 0.68 * warm, 0.76 * warm); }
      else lit.color.copy(now).multiplyScalar(1.25 * seen / top);
      mask?.emissive.copy(lit.color).multiplyScalar(0.8);     // the gold round the glass catches it: the joiner left a glow map in the cabinet for this
    },
  };
}
