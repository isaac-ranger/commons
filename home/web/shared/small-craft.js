// Boats, planes and balloons, drawn from what the lake says of them: what kind she is, how long, how wide her wings are and whose.
// A craft with a model of its own in built/craft/ is drawn with that. Every other one is drawn here, so a boat somebody built five
// minutes ago looks like the boat it is: her sail stands to the wind she has, her propeller turns when she moves, and whoever has
// her sits to windward in their own colour. The little sailor is the same for everyone, after the house's default figure (Green knit).
//
// Metres. The bow is toward -z, starboard is +x, and y 0 is the water she floats on (or the ground she stands on).
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const turn = (to, from) => ((to - from + 540) % 360 + 360) % 360 - 180;
function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; }

const HULLS = [0x2f7a80, 0xa8412f, 0x35629b, 0xe9dfc6, 0x5b8a55, 0x51616e], SAILS = ["#efe4c8", "#b5562f", "#e8dcc0", "#8f3a2c", "#dfe6e4"];
const GORES = [[0xb63a2b, 0xf0d9a0, 0x1f5a63], [0x24476e, 0xf2e6c4, 0xc9742f], [0x5c2f5e, 0xf0c36a, 0x2c7a6f]];

export function smallCraft(T, c, colour = "#ffd28a") {
  const root = new T.Group(), n = hash(String(c.id ?? c.name ?? "")), moves = [];
  const paint = (color, roughness = 0.65, metalness = 0, more = {}) => new T.MeshStandardMaterial({ color, roughness, metalness, ...more });
  const wood = paint(0x9a6a3c, 0.7), dark = paint(0x4d3422, 0.8), brass = paint(0xd0a24c, 0.35, 0.75), iron = paint(0x23272a, 0.6, 0.3), cream = paint(0xeee2c6, 0.6);
  const glass = paint(0xa9d3d6, 0.08, 0.1, { transparent: true, opacity: 0.42, side: T.DoubleSide });
  const add = (geometry, material, x = 0, y = 0, z = 0, to = root) => {
    const m = new T.Mesh(geometry, material); m.position.set(x, y, z); m.castShadow = !material.transparent; m.receiveShadow = true; to.add(m); return m;
  };
  const box = (w, h, d, material, x, y, z, to) => add(new T.BoxGeometry(w, h, d), material, x, y, z, to);
  const bar = (p, q, r, material, to = root, r2 = r) => {
    const a = new T.Vector3(...p), b = new T.Vector3(...q), d = b.clone().sub(a);
    const m = add(new T.CylinderGeometry(r2, r, d.length(), 10), material, 0, 0, 0, to);
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()); return m;
  };
  /** A skin over rings of points, each ring as long as the next. */
  const skin = (rings, ends = false) => {
    const at = [], face = [], w = rings[0].length;
    for (const r of rings) for (const p of r) at.push(...p);
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j + 1 < w; j++) { const a = i * w + j, b = a + w; face.push(a, a + 1, b, a + 1, b + 1, b); }
    if (ends) for (const [i, flip] of [[0, true], [rings.length - 1, false]]) for (let j = 1; j + 1 < w; j++) face.push(i * w, ...(flip ? [i * w + j + 1, i * w + j] : [i * w + j, i * w + j + 1]));
    const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(at, 3)); g.setIndex(face); g.computeVertexNormals(); return g;
  };
  /** An open hull. u runs from the stern, 0, to the stem, 1. */
  function hull({ L, B, draft, free, transom = 0.72, full = 2.3, rake = 0.06, spring = 0.4 }) {
    const half = (u) => (B / 2) * mix(transom, 1, smooth(0, 0.42, u)) * (u < 0.5 ? 1 : Math.max(0.004, 1 - ((u - 0.5) / 0.5) ** full));
    const sheer = (u) => free * (1 + spring * Math.max(0, (u - 0.35) / 0.65) ** 2 + 0.1 * Math.max(0, 0.25 - u) / 0.25);
    const keel = (u) => -draft * (1 - 0.9 * Math.max(0, (u - 0.66) / 0.34) ** 2.4 - 0.45 * Math.max(0, (0.2 - u) / 0.2) ** 2);
    const z = (u, y) => L / 2 - u * L - rake * L * clamp((y + draft) / (free + draft), 0, 1.4) * u ** 5;
    const rings = [];
    for (let i = 0; i <= 26; i++) {
      const u = i / 26, ring = [];
      for (let j = 0; j <= 16; j++) {
        const s = (j / 8 - 1), a = Math.abs(s) * Math.PI / 2, y = mix(keel(u), sheer(u), 1 - Math.cos(a));
        ring.push([Math.sign(s) * half(u) * Math.sin(a) ** 0.72, y, z(u, y)]);
      }
      rings.push(ring);
    }
    return { half, sheer, keel, z, rings, L, B };
  }
  function planked(h, outside, inside) {
    const g = skin(h.rings), stern = skin([h.rings[0], h.rings[0].map(([, , z]) => [0, h.sheer(0), z])]);
    add(g, outside); add(stern, outside); outside.side = T.BackSide;
    const lining = inside.clone(); lining.side = T.FrontSide; add(g, lining); add(stern, lining);
    for (const s of [0, 16]) add(new T.TubeGeometry(new T.CatmullRomCurve3(h.rings.map((r) => new T.Vector3(...r[s]))), 40, 0.022 + h.B * 0.008, 6), wood);
    bar(h.rings[0][0], h.rings[0][16], 0.03, wood);
  }
  /** A floor or a deck inside the hull, from one u to another at one height or along the sheer. */
  const decking = (h, from, to, height, inset, material) => {
    const rows = [];
    for (let i = 0; i <= 14; i++) { const u = mix(from, to, i / 14), y = height ?? h.sheer(u) - 0.02, w = h.half(u) * inset; rows.push([[-w, y, h.z(u, y)], [w, y, h.z(u, y)]]); }
    material.side = T.DoubleSide; add(skin(rows), material);
  };
  function person(x, y, z, { standing = false, to = root } = {}) {
    const g = new T.Group(); g.position.set(x, y, z); to.add(g);
    const coat = paint(colour, 0.8), skinTone = paint(0xeec3a2, 0.7), hair = paint(0x4a2c1d, 0.85), trousers = paint(0x2c3a44, 0.9), hip = standing ? 0.86 : 0.1;
    const body = add(new T.CapsuleGeometry(0.155, 0.36, 4, 12), coat, 0, hip + 0.33, 0, g); body.scale.z = 0.78;
    add(new T.SphereGeometry(0.115, 16, 12), skinTone, 0, hip + 0.78, 0, g);
    const top = add(new T.SphereGeometry(0.125, 16, 8, 0, TAU, 0, Math.PI / 2), hair, 0, hip + 0.8, 0.01, g); top.scale.y = 0.85;
    for (const s of [-1, 1]) {
      if (standing) bar([s * 0.08, 0.05, 0], [s * 0.08, hip + 0.1, 0], 0.075, trousers, g);
      else { bar([s * 0.09, hip, 0], [s * 0.1, hip + 0.02, -0.4], 0.075, trousers, g); bar([s * 0.1, hip + 0.02, -0.4], [s * 0.1, hip - 0.32, -0.44], 0.065, trousers, g); }
      bar([s * 0.17, hip + 0.52, 0], [s * 0.2, hip + 0.24, -0.16], 0.048, coat, g); bar([s * 0.2, hip + 0.24, -0.16], [s * 0.12, hip + 0.24, -0.38], 0.042, coat, g);
    }
    return g;
  }
  /** A turning propeller, facing along z. */
  function propeller(x, y, z, r, blades, material, to = root) {
    const g = new T.Group(); g.position.set(x, y, z); to.add(g); add(new T.SphereGeometry(r * 0.16, 12, 8), material, 0, 0, 0, g);
    for (let i = 0; i < blades; i++) { const b = new T.Group(); b.rotation.z = i * TAU / blades; g.add(b); const blade = box(r * 0.2, r, 0.025, material, 0, r * 0.52, 0, b); blade.rotation.y = 0.5; }
    moves.push((s, dt) => { g.rotation.z += dt * clamp((s.speed ?? 0) * 9, 0, 26); });
  }
  /** Letters on a panel: her own name, where she'd carry it. */
  function name(w, h, ink, x, y, z, ry) {
    const cv = document.createElement("canvas"), p = cv.getContext("2d"), text = String(c.name ?? ""); cv.width = 512; cv.height = Math.round(512 * h / w);
    let px = cv.height * 0.74; p.font = `600 ${px}px Georgia, serif`; px *= Math.min(1, 480 / Math.max(1, p.measureText(text).width));
    p.font = `600 ${px}px Georgia, serif`; p.fillStyle = ink; p.textAlign = "center"; p.textBaseline = "middle"; p.fillText(text, 256, cv.height / 2);
    const map = new T.CanvasTexture(cv); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 4;
    const m = add(new T.PlaneGeometry(w, h), new T.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6 }), x, y, z); m.rotation.y = ry; m.castShadow = false; return m;
  }

  /** A sail on a boom, let out to leeward as far as the wind asks. */
  function sail(at, height, foot, up) {
    const swing = new T.Group(); swing.position.set(0, up, at); root.add(swing);
    bar([0, 0, 0.03], [0, 0, foot + 0.1], 0.028, wood, swing);
    const cv = document.createElement("canvas"), p = cv.getContext("2d"); cv.width = cv.height = 512;
    p.fillStyle = SAILS[(n >>> 5) % SAILS.length]; p.fillRect(0, 0, 512, 512);
    for (let i = 1; i < 9; i++) { p.fillStyle = "rgba(60,38,20,.16)"; p.fillRect(0, i * 57, 512, 3); p.fillStyle = "rgba(255,255,255,.10)"; p.fillRect(0, i * 57 + 3, 512, 5); }
    p.strokeStyle = "rgba(50,34,20,.35)"; p.lineWidth = 6; for (const y of [120, 250, 375]) { p.beginPath(); p.moveTo(512, y); p.lineTo(330, y + 10); p.stroke(); }
    const map = new T.CanvasTexture(cv); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 4;
    const g = new T.PlaneGeometry(1, 1, 12, 16), at2 = g.getAttribute("position"), uv = g.getAttribute("uv");
    add(g, new T.MeshStandardMaterial({ map, roughness: 0.85, side: T.DoubleSide }), 0, 0, 0, swing).name = "sail";
    let belly = null, out = 0.15, side = 1;
    const cut = (b, shake) => {
      for (let i = 0; i < at2.count; i++) {
        const u = uv.getX(i), v = uv.getY(i), chord = foot * ((1 - v) ** 0.9 + 0.09 * Math.sin(Math.PI * v));
        at2.setXYZ(i, chord * (b * 0.17 * Math.sin(Math.PI * u ** 0.75) * (1 - 0.35 * v) + shake * 0.05 * Math.sin(u * 9 + v * 5)), 0.1 + v * height, 0.03 + u * chord);
      }
      at2.needsUpdate = true; g.computeVertexNormals();
    };
    let t = 0;
    moves.push((s, dt) => {
      t += dt;
      const awa = s.awa ?? 60, off = Math.abs(awa), full = clamp((s.wind ?? 3) / 4, 0.25, 1), luffing = off < 32 ? 1 - off / 32 : 0;
      const k = 1 - Math.exp(-dt / 0.55); side = mix(side, awa >= 0 ? 1 : -1, k);
      out = mix(out, off < 32 ? off * 0.6 * Math.PI / 180 : clamp((off - 32) * 0.56 + 9, 9, 82) * Math.PI / 180, k);
      swing.rotation.y = -out * side;                                   // the wind over her starboard side sends the boom to port
      const b = -side * full * (1 - luffing), shake = luffing * Math.sin(t * 17);
      if (belly === null || Math.abs(b - belly) > 0.015 || luffing) { cut(b, shake); belly = b; }
    });
    return swing;
  }

  function dinghy({ L = clamp(c.length ?? 4.2, 2, 9), mast = true } = {}) {
    const h = hull({ L, B: L * 0.36, draft: 0.16, free: 0.13 * L * 0.8 }), y = 0.02;
    planked(h, paint(HULLS[n % HULLS.length], 0.45), wood); decking(h, 0.04, 0.86, y, 0.8, paint(0xb98a55, 0.8));
    decking(h, 0.8, 0.985, null, 0.96, paint(0xa87443, 0.6));
    for (const u of [0.2, 0.5]) box(h.half(u) * 1.72, 0.035, 0.24, wood, 0, h.sheer(u) * 0.62, h.z(u, 0));
    const stern = L / 2;
    box(0.03, 0.62, 0.26, dark, 0, -0.06, stern + 0.12); bar([0, h.sheer(0) + 0.05, stern + 0.1], [0, h.sheer(0) + 0.12, stern - 0.75], 0.018, wood);
    for (const s of [-1, 1]) { bar([s * h.half(0.3) * 0.62, h.sheer(0.4) * 0.72, stern - 0.35], [s * h.half(0.6) * 0.5, h.sheer(0.5) * 0.74, stern - 0.35 - L * 0.55], 0.02, cream); }
    const hand = person(0, h.sheer(0.2) * 0.62, h.z(0.2, 0) - 0.02);
    if (!mast) return;
    const at = h.z(0.7, 0), tall = L * 1.22;
    bar([0, -0.05, at], [0, tall + 0.35, at], 0.042, wood, root, 0.024); box(0.03, 0.3, L * 0.2, wood, 0, h.sheer(0.5) * 0.45, h.z(0.5, 0));
    sail(at, tall - 0.62, L * 0.58, 0.72);
    for (const s of [-1, 1]) bar([s * h.half(0.62) * 0.97, h.sheer(0.62), h.z(0.62, 0)], [0, tall * 0.92, at], 0.006, iron);
    bar([0, h.sheer(0.98), h.z(0.98, h.sheer(1))], [0, tall * 0.92, at], 0.006, iron);
    let lean = 0;
    moves.push((s, dt) => { lean = mix(lean, (s.awa ?? 60) >= 0 ? 1 : -1, 1 - Math.exp(-dt / 0.7)); hand.position.x = lean * h.half(0.2) * 0.72; hand.rotation.y = lean * 0.75; });
  }

  function narrowboat() {
    const L = clamp(c.length ?? 14, 9, 30), h = hull({ L, B: clamp(L * 0.15, 1.9, 3.2), draft: 0.6, free: 0.62, transom: 0.66, full: 5.5, rake: 0.012, spring: 0.32 });
    planked(h, paint(0x15191b, 0.55), dark); decking(h, 0.02, 0.99, null, 0.97, paint(0x59534a, 0.85));
    const from = L * 0.31, to = -L * 0.31, w = h.B * 0.4, low = 0.58, wall = low + 0.86, side = paint([0x1c4a3a, 0x20395e, 0x6a2622][n % 3], 0.5), trim = paint(0xc9a24a, 0.5);
    const across = [[-w, low], [-w * 0.93, wall], [-w * 0.55, wall + 0.12], [0, wall + 0.16], [w * 0.55, wall + 0.12], [w * 0.93, wall], [w, low]];
    side.side = T.DoubleSide; add(skin([across.map(([x, y]) => [x, y, from]), across.map(([x, y]) => [x, y, to])], true).toNonIndexed(), side).geometry.computeVertexNormals();
    box(w * 1.9, 0.03, from - to + 0.1, paint(0x8a2f26, 0.7), 0, wall + 0.012, (from + to) / 2);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const z = mix(from - 0.8, to + 0.8, i / 4), x = s * (w * 0.965 + 0.012);
        if (i === 2) { name(2.5, 0.5, "#f3dca0", s * (w * 0.965 + 0.03), low + 0.45, z, s * Math.PI / 2); continue; }
        const pane = add(new T.CircleGeometry(0.17, 24), paint(0xffd58c, 0.25, 0, { emissive: 0xffb84f, emissiveIntensity: 0.25 }), x, low + 0.48, z); pane.rotation.y = s * Math.PI / 2;
        const ring = add(new T.TorusGeometry(0.18, 0.025, 8, 24), brass, x, low + 0.48, z); ring.rotation.y = Math.PI / 2;
      }
      box(0.02, 0.035, from - to - 0.1, trim, s * (w * 0.93 + 0.02), wall - 0.06, (from + to) / 2);
      box(0.03, 0.09, L * 0.86, cream, s * h.half(0.5) * 1.004, h.sheer(0.45) - 0.09, 0);
    }
    const flue = to + L * 0.16; bar([w * 0.5, wall + 0.05, flue], [w * 0.5, wall + 0.72, flue], 0.075, iron); bar([w * 0.5, wall + 0.52, flue], [w * 0.5, wall + 0.57, flue], 0.085, brass);
    bar([-w * 0.45, wall + 0.2, from - 1.2], [-w * 0.4, wall + 0.2, to + 1.4], 0.022, cream); box(0.26, 0.04, L * 0.2, wood, -w * 0.15, wall + 0.19, 0.4);
    for (const z of [0.9, 1.6]) { bar([w * 0.35, wall + 0.12, from - z], [w * 0.35, wall + 0.34, from - z], 0.12, paint(0xb5552f, 0.8), root, 0.15); add(new T.IcosahedronGeometry(0.2, 1), paint(0x4d7a3a, 0.9), w * 0.35, wall + 0.46, from - z); }
    const stern = L / 2; bar([0, 0.5, stern - 0.12], [0, 1.3, stern - 0.3], 0.035, paint(0xb33a2c, 0.5)); bar([0, 1.3, stern - 0.3], [0, 1.42, stern - 1.25], 0.026, brass);
    person(0, h.sheer(0.1), stern - 1.45, { standing: true });
  }

  function submersible() {
    const L = clamp(c.length ?? 2.6, 1.8, 8), r = L * 0.25, coat = paint([0xe2ad2f, 0xd0693a, 0x3b7f86][n % 3], 0.38, 0.1), mid = r * 0.42;
    const shell = add(new T.CapsuleGeometry(r, L - 2 * r, 10, 28), coat, 0, mid, 0); shell.rotation.x = Math.PI / 2;
    add(new T.SphereGeometry(r * 0.78, 28, 18), glass, 0, mid + r * 0.1, -L / 2 + r * 0.72); const ring = add(new T.TorusGeometry(r * 0.76, r * 0.07, 10, 32), brass, 0, mid + r * 0.08, -L / 2 + r * 0.6); ring.rotation.x = 0.06;
    bar([0, mid + r * 0.8, 0.05], [0, mid + r * 1.5, 0.05], r * 0.5, coat, root, r * 0.44); add(new T.SphereGeometry(r * 0.44, 20, 12, 0, TAU, 0, Math.PI / 2), glass, 0, mid + r * 1.5, 0.05);
    const lip = add(new T.TorusGeometry(r * 0.45, r * 0.055, 8, 28), brass, 0, mid + r * 1.5, 0.05); lip.rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) {
      bar([s * r * 0.7, mid - r * 1.1, -L * 0.3], [s * r * 0.7, mid - r * 1.1, L * 0.3], r * 0.07, iron); for (const z of [-0.18, 0.18]) bar([s * r * 0.7, mid - r * 1.1, L * z], [s * r * 0.62, mid - r * 0.6, L * z], r * 0.05, iron);
      const port = add(new T.TorusGeometry(r * 0.24, r * 0.05, 8, 24), brass, s * r * 0.97, mid + r * 0.12, L * 0.12); port.rotation.y = Math.PI / 2; const pane = add(new T.CircleGeometry(r * 0.22, 24), paint(0x173238, 0.1), s * r * 1.005, mid + r * 0.12, L * 0.12); pane.rotation.y = s * Math.PI / 2;
      box(r * 0.75, r * 0.06, r * 0.5, coat, s * r * 1.1, mid, L * 0.38);
    }
    box(r * 0.07, r * 0.95, r * 0.55, coat, 0, mid + r * 0.55, L * 0.42); const shroud = add(new T.TorusGeometry(r * 0.5, r * 0.05, 8, 28), iron, 0, mid, L / 2 + r * 0.16); propeller(0, mid, L / 2 + r * 0.16, r * 0.42, 3, brass); shroud.scale.z = 2.4;
    bar([0, mid - r * 0.55, -L / 2 + r * 0.1], [0, mid - r * 0.55, -L / 2 - r * 0.15], r * 0.13, iron); const bulb = add(new T.SphereGeometry(r * 0.12, 12, 8), paint(0xfff1c4, 0.2, 0, { emissive: 0xffe39a, emissiveIntensity: 0 }), 0, mid - r * 0.55, -L / 2 - r * 0.18);
    const beam = new T.PointLight(0xffe2a0, 0, 9); beam.position.set(0, mid - r * 0.5, -L / 2 - 0.6); root.add(beam);
    moves.push((s) => { bulb.material.emissiveIntensity = s.lamp ? 3 : 0; beam.intensity = s.lamp ? 9 : 0; });
    person(0, mid - r * 0.42, -L * 0.1).scale.setScalar(clamp(r * 1.35, 0.6, 1));
  }

  function balloon() {
    const R = 7.6, colours = GORES[n % GORES.length].map((x) => new T.Color(x)), rows = 34, gores = 24, at = [], ink = [], face = [];
    for (let i = 0; i <= rows; i++) {
      const v = i / rows, a = mix(0.19, 1, v) * Math.PI, r = R * Math.sin(a) ** 0.92 * (v < 0.42 ? mix(0.72, 1, smooth(0, 0.42, v)) : 1), y = 3.9 + R * 1.12 * (1 - Math.cos(a)) - R * 0.2;
      for (let j = 0; j <= gores * 2; j++) { const q = j / (gores * 2) * TAU, puff = 1 + 0.018 * Math.abs(Math.sin(q * gores / 2)); at.push(Math.cos(q) * r * puff, y, Math.sin(q) * r * puff); }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < gores * 2; j++) { const a = i * (gores * 2 + 1) + j, b = a + gores * 2 + 1; face.push(a, b, a + 1, a + 1, b, b + 1); }
    let g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(at, 3)); g.setIndex(face); g.computeVertexNormals(); g = g.toNonIndexed();
    for (let i = 0; i < rows; i++) for (let j = 0; j < gores * 2; j++) { const band = i > 14 && i < 19, k = band ? 1 + (((j >> 1) + i) % 2) : (j >> 2) % 2 ? 1 : 0, q = colours[k]; for (let m = 0; m < 6; m++) ink.push(q.r, q.g, q.b); }
    g.setAttribute("color", new T.Float32BufferAttribute(ink, 3));
    add(g, paint(0xffffff, 0.72, 0, { vertexColors: true, side: T.DoubleSide }));
    const wicker = paint(0xa87a45, 0.95), hem = paint(0x5b3a22, 0.7), flame = add(new T.ConeGeometry(0.28, 1.9, 14, 1, true), new T.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.75, depthWrite: false, blending: T.AdditiveBlending }), 0, 3.3, 0);
    for (const s of [-1, 1]) { box(1.5, 1.05, 0.09, wicker, 0, 0.56, s * 0.62); box(0.09, 1.05, 1.24, wicker, s * 0.72, 0.56, 0); bar([-0.76, 1.1, s * 0.62], [0.76, 1.1, s * 0.62], 0.06, hem); bar([s * 0.74, 1.1, -0.64], [s * 0.74, 1.1, 0.64], 0.06, hem); }
    box(1.5, 0.08, 1.3, hem, 0, 0.06, 0); const mouth = R * Math.sin(0.19 * Math.PI) ** 0.92 * 0.72, hang = 3.9 + R * 1.12 * (1 - Math.cos(0.19 * Math.PI)) - R * 0.2;
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { bar([x * 0.7, 1.1, z * 0.6], [x * 0.5, 2.25, z * 0.44], 0.026, iron); bar([x * 0.5, 2.25, z * 0.44], [x * mouth * 0.7, hang, z * mouth * 0.7], 0.012, iron); bar([x * 0.5, 2.25, z * 0.44], [-x * 0.5, 2.25, z * 0.44], 0.02, iron); }
    bar([0, 2.1, 0], [0, 2.45, 0], 0.16, brass); person(0.25, 0.1, 0.05, { standing: true });
    let burn = 0, t = 0; const glow = new T.PointLight(0xffa04a, 0, 26); glow.position.set(0, 4.6, 0); root.add(glow);
    moves.push((s, dt) => { t += dt; burn = mix(burn, (s.climb ?? 0) > 0.15 ? 1 : 0, 1 - Math.exp(-dt / 0.4)); flame.visible = burn > 0.05; flame.scale.set(1, burn * (0.85 + 0.15 * Math.sin(t * 31)), 1); glow.intensity = burn * 60; });
  }

  /** One wing panel each side, thin, tapering, a little up at the tips. */
  function wings(span, chord, tip, y, z, rise, material, sweep = 0) {
    for (const s of [-1, 1]) {
      const rings = [0, 0.35, 0.7, 0.93, 1].map((v) => {
        const k = mix(chord, tip, v ** 1.25) * (v === 1 ? 0.72 : 1), x = s * v * span / 2, h = y + rise * v * v, thick = k * 0.065, at = z + sweep * v;
        const ring = [[-0.32, 0], [-0.2, 1], [0.1, 0.95], [0.68, 0.06], [0.1, -0.35], [-0.2, -0.5], [-0.32, 0]].map(([q, t]) => [x, h + t * thick, at + q * k]); return s > 0 ? ring : ring.reverse();
      });
      add(skin(rings, true), material);
    }
  }
  function fuselage(L, w, h, y, z, material, profile) {
    const rings = []; for (let i = 0; i <= 30; i++) { const u = i / 30, r = profile(u), ring = []; for (let j = 0; j <= 20; j++) { const a = j / 20 * TAU; ring.push([Math.cos(a) * w / 2 * r, y + Math.sin(a) * h / 2 * r + (u > 0.45 ? (u - 0.45) * h * 0.42 : 0), z - L / 2 + u * L]); } rings.push(ring); }
    add(skin(rings, true), material);
  }
  function sailplane() {
    const L = clamp(c.length ?? 6.6, 4, 10), span = clamp(c.span ?? 15, 8, 26), white = paint(0xf4f3ec, 0.25, 0.02, { side: T.DoubleSide }), band = paint([0xb83a2b, 0x24508a, 0x2f7f62][n % 3], 0.35);
    fuselage(L, 0.62, 0.86, 0.62, 0, white, (u) => (u < 0.3 ? Math.sin(Math.PI / 2 * clamp(u / 0.3, 0.02, 1)) ** 0.62 : mix(1, 0.2, smooth(0.3, 0.82, u))));
    const canopy = add(new T.SphereGeometry(0.5, 24, 14), glass, 0, 0.9, -L * 0.27); canopy.scale.set(0.52, 0.62, 1.55);
    wings(span, 0.98, 0.42, 0.92, -L * 0.06, span * 0.035, white); for (const s of [-1, 1]) box(0.36, 0.02, 0.42, band, s * span * 0.455, 0.95 + span * 0.03, -L * 0.045);
    const tail = L / 2; box(0.05, 1.15, 0.62, white, 0, 1.42, tail - 0.3); box(0.054, 0.3, 0.63, band, 0, 1.78, tail - 0.3); wings(2.5, 0.52, 0.32, 2.02, tail - 0.3, 0.02, white);
    const wheel = add(new T.TorusGeometry(0.15, 0.055, 8, 20), iron, 0, 0.16, -L * 0.12); wheel.rotation.y = Math.PI / 2; person(0, 0.42, -L * 0.24).scale.setScalar(0.82);
    if (c.kind === "aeroplane") propeller(0, 0.68, -L / 2 - 0.05, 0.85, 2, dark);
  }
  function seaplane() {
    const F = clamp(c.length ?? 5.2, 3.5, 10), L = F * 1.32, span = clamp(c.span ?? 10.6, 7, 20), body = paint([0xd8442f, 0xf0c13d, 0x2f6f9a][n % 3], 0.35, 0.05), pale = paint(0xf3efe2, 0.4, 0, { side: T.DoubleSide }), up = 1.75;
    for (const s of [-1, 1]) {
      const h = hull({ L: F, B: 0.62, draft: 0.26, free: 0.24, transom: 0.35, full: 2.6, rake: 0.02, spring: 0.3 }), g = new T.Group(); g.position.x = s * 1.05; root.add(g);
      const shell = pale.clone(); shell.side = T.DoubleSide; add(skin(h.rings), shell, 0, 0, 0, g); const rows = []; for (let i = 0; i <= 14; i++) { const u = i / 14, y = h.sheer(u) - 0.004; rows.push([[-h.half(u), y, h.z(u, y)], [0, y + 0.07 * (1 - u ** 4), h.z(u, y)], [h.half(u), y, h.z(u, y)]]); } add(skin(rows), shell, 0, 0, 0, g);
      for (const z of [-F * 0.2, F * 0.14]) bar([s * 1.05, 0.26, z], [s * 0.36, up - 0.4, z + 0.05], 0.035, iron);
      bar([s * 0.4, up - 0.38, -L * 0.07], [s * span * 0.27, up + 0.66, -L * 0.1], 0.032, pale);
    }
    for (const z of [-F * 0.2, F * 0.14]) bar([-1.05, 0.26, z], [1.05, 0.26, z], 0.028, iron);
    fuselage(L, 0.98, 1.16, up, 0.12, body, (u) => (u < 0.16 ? mix(0.62, 1, Math.sin(Math.PI / 2 * u / 0.16)) : mix(1, 0.13, smooth(0.34, 1, u) ** 0.9)));
    const cabin = add(new T.BoxGeometry(0.86, 0.48, 1.35), glass, 0, up + 0.42, -L * 0.1); cabin.scale.x = 0.95; wings(span, 1.62, 1.25, up + 0.72, -L * 0.1, 0.16, pale);
    for (const s of [-1, 1]) box(0.5, 0.03, 1.1, body, s * span * 0.45, up + 0.86, -L * 0.06);
    const tail = L / 2 + 0.02; box(0.06, 1.05, 0.85, body, 0, up + 0.82, tail - 0.2); wings(3.1, 0.82, 0.55, up + 0.42, tail - 0.3, 0.01, pale); add(new T.CylinderGeometry(0.42, 0.46, 0.4, 20), iron, 0, up, 0.02 - L / 2).rotation.x = Math.PI / 2; propeller(0, up, -L / 2 - 0.2, 0.98, 2, dark);
    person(0, up - 0.22, -L * 0.1).scale.setScalar(0.9);
  }

  const long = c.length ?? 4;
  if (c.kind === "balloon") balloon();
  else if (c.kind === "glider" || c.kind === "aeroplane") sailplane();
  else if (c.kind === "seaplane" || (c.span ?? 0) > 1) seaplane();
  else if (c.kind === "submersible") submersible();
  else if (c.kind === "motor boat" && long >= 9) narrowboat();
  else dinghy({ mast: c.kind === "sailing boat" || c.kind === "land yacht" });

  let last = null;
  /** Once a frame, with what is known of her: her heading, the wind she has, her speed, climb and lamp. */
  function pose(s, dt) {
    const awa = Number.isFinite(s.from) && Number.isFinite(s.hdg) ? turn(s.from, s.hdg) : last?.awa ?? 60;
    last = { ...s, awa }; for (const m of moves) m(last, dt);
  }
  pose({}, 5);
  return { root, pose };
}
