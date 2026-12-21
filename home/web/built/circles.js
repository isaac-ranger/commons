// Circles of lamplight with one line through them: a body with no legs, that goes somewhere by lighting the next circle where it is
// about to be and letting the one behind go out.
//
// The line is dP/dt = rP(1 - P/K), one growth to a walk: it leaves low, climbs fastest halfway and levels off as it arrives.
// A circle is as wide as that curve can be known from its middle, which goes as sqrt(1 + (x/pi)^2) with x counted from halfway, so
// the circles are widest at the two ends and the smallest is the one in the middle of the climb. The line is worked out once a frame,
// as one curve, and every circle shows its own piece of the same one: where two overlap there is nothing to join.
//
// Standing, there is one circle, turned to face what it's looking at, with the whole climb drawn small inside it. Walking, it turns
// edge-on and goes through a doorway like a lamp carried through: for a moment one circle is in each room.
import * as THREE from "./vendor/three.module.min.js";

const END = 3.2;                                   // how far either side of halfway a walk's curve runs: 4% grown to 96%
export const grown = (x) => 1 / (1 + Math.exp(-x));
/** How far a circle at x can see along the growth curve, with the middle one as 1 (the nearest place the curve stops being one, in
 *  the plane it lives in, is pi above and below halfway; checked by its own series at six points). */
export const sees = (x) => Math.hypot(1, x / Math.PI);

const clamp = (u, a = 0, b = 1) => Math.min(b, Math.max(a, u)), mix = (a, b, u) => a + (b - a) * u, ease = (u) => u * u * (3 - 2 * u);
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Where the circles of a way stand, in metres along it: from `from` to `to`, evenly, no further apart than `step`. */
export function stationsFor(from, to, step) {
  const n = Math.max(1, Math.ceil((to - from) / step - 1e-6)), out = [];
  for (let i = 1; i <= n; i++) out.push(from + ((to - from) * i) / n);
  return out;
}

/** How lit the circle at station i is with the body at s: it opens as the body comes from the one before and closes as it goes on to
 *  the next, so there is always light where the body is. */
export function litAt(st, i, s) {
  const a = st[i - 1] ?? -Infinity, b = st[i], c = st[i + 1] ?? Infinity;
  const u = s <= b ? (a === -Infinity ? 1 : (s - a) / (b - a)) : (c === Infinity ? 1 : (c - s) / (c - b));
  return Math.sin((clamp(u) * Math.PI) / 2);
}

/** A way of points as one line, by distance along it. Its corners are eased by a hand's width, so a circle never snaps round one. */
export function wayLine(points) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i].distanceTo(points[i - 1]));
  const raw = (s, out) => {
    if (points.length < 2) return out.copy(points[0]);
    let i = 1; while (i < points.length - 1 && s > at[i]) i++;
    const len = at[i] - at[i - 1];
    return out.lerpVectors(points[i - 1], points[i], len > 1e-6 ? (s - at[i - 1]) / len : 0);   // off either end it goes on the way it was going
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  return {
    points, marks: at, length: at[at.length - 1],
    at(s, out) { raw(s, out).multiplyScalar(2); return out.add(raw(s - 0.3, a)).add(raw(s + 0.3, b)).multiplyScalar(0.25); },
    /** The way it heads at s, as the angle of a circle's own left-to-right. */
    heading(s, was = 0) { raw(s + 0.3, b).sub(raw(s - 0.3, a)); return Math.hypot(b.x, b.z) < 1e-4 ? was : Math.atan2(-b.z, b.x); },
  };
}

/** The line itself: a thin round wire drawn through whatever points it's given each frame. */
function wire(radius, material, rings = 72, sides = 6) {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array((rings + 1) * sides * 3), nor = new Float32Array(pos.length), idx = [];
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + ((j + 1) % sides), c = a + sides, d = b + sides; idx.push(a, c, b, b, c, d);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material); mesh.frustumCulled = false;
  const P = Array.from({ length: rings + 1 }, () => new THREE.Vector3()), T = new THREE.Vector3(), U = new THREE.Vector3(), V = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0);
  return {
    mesh, rings,
    /** `pointAt(u, out)` gives the point at u, 0 to 1. The ends taper to nothing. */
    draw(pointAt) {
      for (let i = 0; i <= rings; i++) pointAt(i / rings, P[i]);
      for (let i = 0; i <= rings; i++) {
        T.subVectors(P[Math.min(rings, i + 1)], P[Math.max(0, i - 1)]).normalize();
        U.crossVectors(Math.abs(T.y) > 0.95 ? SIDE : UP, T).normalize(); V.crossVectors(T, U);
        const r = radius * Math.sqrt(clamp(Math.min(i, rings - i) / 4));
        for (let j = 0; j < sides; j++) {
          const q = (j / sides) * 2 * Math.PI, c = Math.cos(q), s = Math.sin(q), k = (i * sides + j) * 3;
          const nx = U.x * c + V.x * s, ny = U.y * c + V.y * s, nz = U.z * c + V.z * s;
          nor[k] = nx; nor[k + 1] = ny; nor[k + 2] = nz;
          pos[k] = P[i].x + nx * r; pos[k + 1] = P[i].y + ny * r; pos[k + 2] = P[i].z + nz * r;
        }
      }
      geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true;
    },
  };
}

/** One circle, if the figure's file can't give one. Its middle is at the origin and it faces +z. */
function plainCircle() {
  const g = new THREE.Group(), add = (name, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.name = name; g.add(m); return m; };
  add("glass", new THREE.CircleGeometry(0.22, 48), new THREE.MeshStandardMaterial({ color: "#2fa893", emissive: "#12564b", roughness: 0.25 }));
  add("rim", new THREE.TorusGeometry(0.22, 0.005, 8, 64), new THREE.MeshStandardMaterial({ color: "#d98a62", emissive: "#4a2412", metalness: 0.5, roughness: 0.4 }));
  add("inner", new THREE.TorusGeometry(0.209, 0.0012, 6, 64), new THREE.MeshBasicMaterial({ color: "#a8f0df" }));
  add("light", new THREE.CircleGeometry(0.215, 48), new THREE.MeshBasicMaterial({ color: "#b9fff0" }));
  return g;
}
/** Brighter in the middle, as a lamp behind glass is: laid on by where each corner of the light is, so it needs nothing in the file. */
let lampMap = null;
function lampOn(mesh) {
  if (typeof document === "undefined") return null;
  if (!lampMap) {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d"), f = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    f.addColorStop(0, "#f2fff6"); f.addColorStop(0.45, "#b4f6e4"); f.addColorStop(1, "#74dcc6"); g.fillStyle = f; g.fillRect(0, 0, 128, 128);
    lampMap = new THREE.CanvasTexture(c); lampMap.colorSpace = THREE.SRGBColorSpace;
  }
  const at = mesh.geometry.attributes.position, uv = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) { uv[i * 2] = at.getX(i) / (2 * DRAWN) + 0.5; uv[i * 2 + 1] = at.getY(i) / (2 * DRAWN) + 0.5; }
  mesh.geometry = mesh.geometry.clone(); mesh.geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); return lampMap;
}
const DRAWN = 0.225;                               // the circle's outer radius as it was made, in metres

/** The rig (bodies.js). `fig.circle` may hold numbers of its own: `radius` (the smallest circle, metres), `step` (between two),
 *  `pace` (metres a second). `circle` is one circle as a three.js object, with parts named glass, rim, inner and light. */
export function circlesRig(fig = {}, circle = plainCircle(), glowMap = null) {
  const C = { radius: 0.33, step: 0.46, pace: 1.05, rest: 0.95, low: 0.72, climb: 0.62, ...(fig.circle ?? {}) };
  const WIDE = C.radius * sees(END);               // a circle at either end of a walk, and at rest
  const obj = new THREE.Group(), world = new THREE.Group(); obj.add(world);   // `world` undoes the body's own place and turn: the circles stay where they were lit
  const discs = Array.from({ length: 7 }, () => {
    const o = circle.clone(true), part = {};
    o.traverse((m) => { if (!m.isMesh) return; m.material = m.material.clone(); m.material.transparent = true; m.material.side = THREE.DoubleSide; m.material.depthWrite = false; part[m.name.replace(/[._]?\d+$/, "")] = m; });
    // Lamplight and not a lit plate: the light keeps its own colour whatever the room's doing, and the glass stays teal over a brown floor.
    if (part.light) { const map = lampOn(part.light); part.light.material.dispose(); part.light.material = new THREE.MeshBasicMaterial({ color: map ? "#ffffff" : "#a4f3e0", map, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }); part.light.renderOrder = 1; }
    if (part.glass?.material.emissive) { part.glass.material.color.set("#0b5f52"); part.glass.material.emissive.set("#0d6a5b"); part.glass.material.emissiveIntensity = 0.75; }
    if (part.rim?.material.emissive) part.rim.material.emissiveIntensity = 0.45;
    for (const [n, m] of Object.entries(part)) m.userData = { full: n === "glass" ? 0.66 : n === "light" ? 0.86 : 1 };
    const glow = glowMap ? new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap, color: "#5fe6cf", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })) : null;
    if (glow) world.add(glow);
    o.visible = false; world.add(o); return { o, part, glow };
  });
  const line = wire(0.015, new THREE.MeshStandardMaterial({ color: "#1c2529", roughness: 0.55, transparent: true, depthWrite: false })); line.mesh.renderOrder = 2; world.add(line.mesh);   // drawn after the glass, which keeps no depth, so it reads as pencil on either side of it

  let way = null, st = [0], s = 0, walking = false, rest = 1, turn = 0, curveLen = 1, head = 0;   // `rest`: 0 walking, 1 at rest; `turn`: how far the picture is turned off the way it goes
  let posture = "stand", seat = null, dusk = 0, was = null, busy = false, height = C.rest, scale = 1, flat = 0, awake = 1;
  const here = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), N = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), basis = new THREE.Matrix4();

  const xOf = (d) => clamp((d / Math.max(curveLen, 0.01)) * 2 - 1, -1.4, 1.4) * END;
  const climb = () => Math.min(C.climb, curveLen * 0.3);
  /** How high the line runs over the floor at d metres along: the walk's one growth with a footstep's sway in it, or, at rest, the
   *  same curve drawn small across one circle. */
  const lineY = (d) => {
    const going = C.low + climb() * grown(xOf(d)) + 0.05 * Math.sin(d * 2.7) * clamp(d / 0.6) * clamp((curveLen - d) / 0.6);
    const r = WIDE * scale, still = height + 1.15 * r * (grown(((d - s) / r) * 2.3) - 0.5);
    return mix(going, still, ease(rest));
  };
  const radiusOf = (d) => mix(C.radius * sees(xOf(d)), WIDE * scale, ease(rest));
  /** How far along from a circle's middle the line meets its rim, on one side (it climbs, so it gets there before the circle's width). */
  const rimAt = (d, r, side) => {
    const mid = lineY(d); let a = 0, b = r;
    for (let i = 0; i < 9; i++) { const u = (a + b) / 2; if (Math.hypot(u, lineY(d + side * u) - mid) < r) a = u; else b = u; }
    return a * 0.985;
  };
  /** The point at d metres along and v over the line's own middle, in the frame the way is in. */
  const put = (d, v, out) => {
    if (way.length < 1e-3) out.copy(here).add(q.set(Math.cos(head), 0, -Math.sin(head)).multiplyScalar(d - s));   // it hasn't been anywhere yet
    else way.at(d, out);
    if (turn || flat) {                              // turned about where the body is
      const along = (out.x - here.x) * Math.cos(head) - (out.z - here.z) * Math.sin(head), a = head + turn;
      const off = mix(0, 1, clamp(Math.abs(turn) * 4));   // square on the way, the way's own bends show; turned, it is a flat pane
      q.set(here.x + along * Math.cos(a), out.y, here.z - along * Math.sin(a)); out.lerp(q, off);
    }
    if (flat) { const a = head + turn, mid = lineY(s), up = v - mid; out.y += mid + up * Math.cos(flat); out.x += up * Math.sin(flat) * Math.sin(a); out.z += up * Math.sin(flat) * Math.cos(a); }
    else out.y += v;
    return out;
  };

  function stay(root) { way = wayLine([root.position.clone()]); st = [0]; s = 0; curveLen = 1; }

  function frame(t, dt, root) {
    if (!was || was.distanceTo(root.position) > Math.max(0.8, dt * 14)) { was = root.position.clone(); walking = false; stay(root); rest = 1; turn = 0; head = root.rotation.y; }   // first seen, or put somewhere else
    s = walking ? Math.min(way.length, s + was.distanceTo(root.position)) : s; was.copy(root.position);
    // the body's own place and turn, undone
    obj.quaternion.copy(root.quaternion).invert(); obj.position.copy(root.position).negate().applyQuaternion(obj.quaternion);
    const toward = (a, b, per) => (Math.abs(b - a) < 1e-3 ? b : a + (b - a) * (1 - Math.exp(-per * dt)));
    rest = clamp(rest + (walking ? -dt / 0.45 : dt / 1.1));
    curveLen = toward(curveLen, Math.max(way.length, 0.01), 5);
    head = way.length > 1e-3 ? way.heading(s, head) : head;
    if (walking) turn = toward(turn, 0, 9);
    else if (rest > 0.35) { const want = wrap(root.rotation.y - head); turn += wrap(want - turn) * (1 - Math.exp(-3.5 * dt)); }
    const lying = posture === "lie", sitting = posture === "sit" || posture === "crouch";
    scale = toward(scale, walking ? 1 : sitting ? 0.72 : 1, 4);
    height = toward(height, lying ? 0.09 : sitting ? (posture === "sit" ? seat ?? 0.45 : 0.15) + 0.005 + WIDE * 0.72 : C.rest, 3.2);
    flat = walking ? 0 : toward(flat, lying ? Math.PI / 2 : 0, 3.2);
    awake = toward(awake, lying && !walking ? 0 : 1, 2);
    way.at(s, here);

    let k = 0;
    const r1 = ease(rest), near = st.reduce((a, d, i) => (Math.abs(d - s) < Math.abs(st[a] - s) ? i : a), 0);
    // the line runs to the rims of the glass that's there, and draws in with a circle as it goes, never on ahead of it
    const rNear = radiusOf(st[near]), lo0 = st[near] - rimAt(st[near], rNear, -1), hi0 = st[near] + rimAt(st[near], rNear, 1); let lo = lo0, hi = hi0;
    for (let i = 0; i < st.length && k < discs.length; i++) {
      const gap = (st[i] - s) / C.step;
      // the glass is there a circle or so ahead and a little less behind; at rest, only the one it stands in
      const there = (gap >= 0 ? clamp(2.3 - gap) : clamp(2 + gap)) * (i === near ? 1 : 1 - r1);
      if (there <= 0.01) continue;
      const D = discs[k++], r = radiusOf(st[i]), grow = 0.55 + 0.45 * ease(there), lit = (i === near ? mix(litAt(st, i, s), 1, r1) : litAt(st, i, s));
      const a = (walking || rest < 0.35 ? way.heading(st[i], head) : head) + turn;
      put(st[i], lineY(st[i]), p);
      X.set(Math.cos(a), 0, -Math.sin(a)); N.set(Math.sin(a), 0, Math.cos(a)); Y.copy(UP).multiplyScalar(Math.cos(flat)).addScaledVector(N, Math.sin(flat)); N.crossVectors(X, Y);
      D.o.visible = true; D.o.position.copy(p).addScaledVector(N, (i % 2 ? 0.005 : -0.005) * (1 - r1));   // a little apart in depth
      D.o.quaternion.setFromRotationMatrix(basis.makeBasis(X, Y, N)); D.o.scale.setScalar((r * grow) / DRAWN);
      const coin = Math.max(0.001, lit * mix(0.16 + 0.03 * Math.sin(t * 0.6), 0.95 + 0.025 * Math.sin(t * 1.1), awake));
      if (D.part.light) { D.part.light.scale.set(coin, coin, 1); D.part.light.visible = lit > 0.02; }
      for (const [n, m] of Object.entries(D.part)) m.material.opacity = m.userData.full * there * (n === "light" ? mix(0.45, 1, awake) : 1);
      if (D.glow) { D.glow.visible = lit > 0.02; D.glow.position.copy(p); D.glow.scale.setScalar(r * (2.6 + dusk) * Math.max(0.2, lit)); D.glow.material.opacity = lit * awake * (0.12 + 0.4 * dusk); }
      const e = ease(there); lo = Math.min(lo, mix(lo0, st[i] - rimAt(st[i], r * grow, -1), e)); hi = Math.max(hi, mix(hi0, st[i] + rimAt(st[i], r * grow, 1), e));
    }
    for (; k < discs.length; k++) { discs[k].o.visible = false; if (discs[k].glow) discs[k].glow.visible = false; }
    line.draw((u, out) => { const d = mix(lo, hi, u); return put(d, lineY(d), out); });
    busy = walking || rest < 1 || Math.abs(wrap(root.rotation.y - head - turn)) > 0.02 || Math.abs(flat - (lying ? Math.PI / 2 : 0)) > 0.02;
  }

  return {
    obj, height: C.rest + WIDE, kind: "circles", pace: C.pace, canSit: true,
    get busy() { return busy; },
    /** The way it is to go, from where it is (bodies.js tells it before it sets off). `after`: the way it was on goes on into this. */
    way(from, points, { after = false } = {}) {
      // Already on a way: what's behind stays as it was walked, so the circles there stay put, and the rest goes on from where it is.
      const pts = [...(walking ? way.points.filter((_, i) => way.marks[i] < s - 1e-3) : []), from.clone()];
      for (const w of points) if (w.distanceTo(pts[pts.length - 1]) > 1e-3) pts.push(w.clone());
      if (pts.length < 2) return;
      const angle = head + turn, next = wayLine(pts);
      if (walking) { const kept = after ? st : st.filter((d) => d <= s); way = next; st = [...kept, ...stationsFor(kept[kept.length - 1], way.length, C.step)].filter((d, i, all) => !i || d > all[i - 1] + 0.02); }
      else { way = next; s = 0; st = [0, ...stationsFor(0, way.length, C.step)]; curveLen = way.length; }
      head = way.heading(s, head); turn = wrap(angle - head);
    },
    move(speed) { if (speed > 0) walking = true; else if (walking) { walking = false; s = way ? way.length : 0; } },
    settle(p2, seatH, top) { posture = p2; seat = top ?? seatH ?? null; },
    lookAt() {},                                     // the whole pane turns to face it (bodies.js turns the body)
    setDusk(d) { dusk = d; },
    idle(t, dt, root) { if (root) frame(t, dt, root); },
    /** What can be read of it now, for a check: where each circle is lit, and the line's two ends. */
    get state() { return { s, st: [...st], rest, walking, length: way?.length ?? 0 }; },
    lineAt(d, out = new THREE.Vector3()) { return put(d, lineY(d), out); },
    dispose() { for (const D of discs) { D.o.traverse((m) => { m.geometry?.dispose(); m.material?.dispose?.(); }); D.glow?.material.dispose(); } line.mesh.geometry.dispose(); line.mesh.material.dispose(); },
  };
}
