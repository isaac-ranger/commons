// What rides on the stream and stands by it: its banks, the leaves it carries, the falls at the springs, the wakes behind its
// boulders, and the lanterns' light on it after dark.
//
// Godot draws each of these with a shader of its own, which a glTF can't carry: the bake leaves a plain stand-in of one colour
// (godot/tests/bake_gltf.gd `_standin`), so the page drew grey squares for leaves, a beige square for every wake, an orange slab
// for every lantern's glint, and no banks at all (they are wound face down). Each is found here by the name or the stand-in the
// bake gave it and drawn as the house means it (godot/scripts/watercourse.gd), in the page's own light.
import * as THREE from "./vendor/three.module.min.js";
import { SHOWN_GLSL, FLOW_PACE, MARGIN_PACE } from "./water.js";

/** The leaves' own colours, in the order the house deals them (watercourse.gd `_build_leaves`). */
const LEAF_COLOURS = ["#c9782f", "#a8521f", "#d9a441", "#8a3a1e", "#b8862e", "#7a4e24"];
/** A leaf is this wide, metres; it rides this far over the water; near the stream's two ends it shrinks away over this many metres. */
const LEAF_M = 0.16, LEAF_OVER_M = 0.012, LEAF_ENDS_M = 1.2;

const steady = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

/** A see-through thing drawn flat in the page's light, with the page's fog and its cut for looking into a room. */
function flat(name, shared, fragment, { blending = THREE.NormalBlending, fog = true } = {}) {
  const m = new THREE.ShaderMaterial({ name, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog, clipping: true, blending,
    uniforms: Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), shared),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #include <clipping_planes_pars_vertex>
      varying vec2 vUv; varying vec3 vAt;
      void main() {
        vUv = uv;
        vec3 transformed = position;
        #include <project_vertex>
        #include <clipping_planes_vertex>
        #include <fog_vertex>
        vAt = (modelMatrix * vec4(position, 1.0)).xyz;
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      #include <clipping_planes_pars_fragment>
      uniform sampler2D uCaustics; uniform float uClock, uNight; uniform vec3 uLevelLight;
      varying vec2 vUv; varying vec3 vAt;
      ${SHOWN_GLSL}
      // moving water's own mottle: the light-under-ripples picture, drawn out and run past (every run a whole number of turns
      // in the clock's wrap, so the wrap never shows)
      float run(vec2 uv) { return texture2D(uCaustics, uv).r * 3.0; }
      void main() {
        #include <clipping_planes_fragment>
        ${fragment}
        #include <fog_fragment>
      }` });
  return m;
}

/**
 * A maple leaf's material: five lobes and a stalk cut out of a square, its edge softened to the pixel so a far leaf fades and
 * does not flicker, a vein down its middle. Each leaf's colour is its own (the mesh's colour for each copy). The stream's
 * leaves are wet and shine a little; `roughness` nearer one is a dry leaf in the air.
 */
export function leafMaterial({ roughness = 0.48 } = {}) {
  const leafPaint = new THREE.MeshStandardMaterial({ name: "water:leaf", color: "#ffffff", roughness, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
  leafPaint.customProgramCacheKey = () => "water-leaf";
  leafPaint.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vLeaf;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLeaf = uv * 2.0 - 1.0;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vLeaf;")
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
      // five lobes and a stalk (leaf_shader), its edge softened to the pixel so a far leaf fades, not flickers
      vec2 lf = vLeaf; lf.y -= 0.12; float lfAng = atan(lf.x, lf.y), lfRad = length(lf);
      float lfIn = (0.56 + 0.24 * cos(lfAng * 5.0) - 0.10 * cos(lfAng * 2.0)) * (0.85 + 0.25 * lf.y) - lfRad, lfSoft = fwidth(lfRad) + 0.0001;
      float lfBlade = smoothstep(-lfSoft, lfSoft, lfIn) * step(-0.72, lf.y);
      float lfStalk = smoothstep(lfSoft, -lfSoft, abs(lf.x - 0.03 * lf.y) - 0.038) * step(lf.y, -0.35) * step(-0.95, lf.y);
      diffuseColor.a = max(lfBlade, lfStalk); if (diffuseColor.a <= 0.0) discard;
      diffuseColor.rgb *= 0.92 - 0.18 * lfRad + exp(-abs(lf.x) * 28.0) * step(-0.4, lf.y) * 0.25;`);
  };
  return leafPaint;
}

export function createWaterside(water) {
  const shared = water.shared;
  // --- the falls at the springs: a thin sheet with white streaks running down it, whitest where it lands (cascade_shader) ---
  const fall = flat("water:fall", shared, /* glsl */ `
    float sideways = sin(clamp(vUv.x, 0.0, 1.0) * PI), ends = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
    float streaks = run(vec2(vUv.x * 0.9, vUv.y * 0.22 - uClock * 0.85)) * 0.55 + run(vec2(vUv.x * 1.7 + 0.31, vUv.y * 0.4 - uClock * 1.15)) * 0.45;
    float lands = smoothstep(0.55, 0.88, vUv.y) * smoothstep(1.0, 0.82, vUv.y) * 0.55;
    float white = clamp(streaks * 0.5 * sideways + lands, 0.0, 1.0);
    vec3 col = mix(vec3(0.10, 0.18, 0.20), vec3(0.82, 0.78, 0.70), smoothstep(0.32, 0.78, white)) * uLevelLight;
    gl_FragColor = vec4(shown(col), clamp(sideways * ends * (0.38 + 0.44 * white), 0.0, 0.82));`);
  // --- the wake behind a boulder, and the froth where a fall lands: two arms trailing downstream, broken by the current (wake_shader) ---
  const wake = flat("water:wake", shared, /* glsl */ `
    vec2 q = vUv * 2.0 - 1.0;
    float rim = smoothstep(0.95, 0.48, max(abs(q.x), abs(q.y)));    // nothing reaches the square's own edge
    vec2 w = q - vec2(0.0, -0.28);
    float bow = w.y + 0.12 - w.x * w.x * 1.35;
    float arms = exp(-bow * bow * 42.0) * smoothstep(-0.22, 0.55, w.y) + exp(-pow(bow - 0.18, 2.0) * 55.0) * smoothstep(-0.05, 0.65, w.y) * 0.65;
    float froth = clamp(run(vec2(q.x * 0.55, q.y * 0.4 - uClock * 0.7)) * 0.5, 0.0, 1.0);
    gl_FragColor = vec4(shown(vec3(0.74, 0.70, 0.62) * uLevelLight), clamp(arms * (0.45 + 0.55 * froth) * rim * 0.62, 0.0, 0.58));`);
  // --- a lantern's light lying on the water after dark: a broken, shimmering path (the house's glints, eased so it never blinks) ---
  const glint = flat("water:glint", shared, /* glsl */ `
    float across = 1.0 - abs(vUv.x * 2.0 - 1.0), along = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float broken = smoothstep(0.25, 0.75, run(vec2(vUv.x * 0.08 + 0.3, vUv.y * 0.9 - uClock * 0.25)) * 0.5);
    float wobble = 0.62 + 0.38 * sin(vUv.y * 68.0 - uClock * 3.769911 + sin(vUv.x * 9.0));   // (3.7699: 360 turns in the clock's wrap)
    float a = pow(across, 2.4) * along * (0.35 + 0.65 * broken) * wobble * uNight;
    gl_FragColor = vec4(vec3(1.0, 0.68, 0.34) * 0.62 * a, 1.0);`, { blending: THREE.AdditiveBlending, fog: false });

  // --- the banks: wet cobbles in the bed, a shingle and moss shoulder, feathered out into the lawn (bank_shader) ---
  const bank = new THREE.MeshStandardMaterial({ name: "water:bank", color: "#ffffff", roughness: 0.86, metalness: 0, side: THREE.DoubleSide, transparent: true });
  bank.customProgramCacheKey = () => "water-bank";
  bank.onBeforeCompile = (s) => {
    s.uniforms.uBed = shared.uBed;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vBankAt; varying float vBankT;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBankAt = (modelMatrix * vec4(transformed, 1.0)).xyz; vBankT = uv.y;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", /* glsl */ `#include <common>
      varying vec3 vBankAt; varying float vBankT; uniform sampler2D uBed;
      float bankHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float bankNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(bankHash(i), bankHash(i + vec2(1.0, 0.0)), f.x), mix(bankHash(i + vec2(0.0, 1.0)), bankHash(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
      vec2 bankP = vBankAt.xz;
      float bankEdge = clamp(abs(vBankT * 2.0 - 1.0) + bankNoise(bankP * 0.9) * 0.14 + bankNoise(bankP * 2.4) * 0.07 - 0.10, 0.0, 1.0);   // 0 mid-stream, 1 at the lawn
      float bankStones = 1.0 - smoothstep(0.45, 0.80, bankEdge), bankWet = 1.0 - smoothstep(0.48, 0.76, bankEdge);
      float bankMoss = smoothstep(0.52, 0.74, bankEdge) * (1.0 - smoothstep(0.78, 0.94, bankEdge)) * smoothstep(0.32, 0.72, bankNoise(bankP * 2.1 + 3.7));
      vec3 bankMud = vec3(0.115, 0.095, 0.058) * (0.75 + 0.5 * bankNoise(bankP * 6.0));
      vec3 bankRock = texture2D(uBed, bankP / 1.06).rgb * vec3(0.62, 0.59, 0.53);
      vec3 bankCol = mix(mix(bankMud, bankRock, bankStones), vec3(0.060, 0.115, 0.035), bankMoss * 0.78) * mix(1.0, 0.55, bankWet);
      diffuseColor.rgb = bankCol; diffuseColor.a = 1.0 - smoothstep(0.70, 0.94, bankEdge);
      float bankShine = mix(0.86, 0.3, bankWet);`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = bankShine;");
  };

  // --- the leaves: small maple leaves riding the main stream at the water's own pace, turning as they go ---
  const leafShape = new THREE.PlaneGeometry(LEAF_M, LEAF_M).rotateX(-Math.PI / 2);
  const leafPaint = leafMaterial();
  const leaves = [];                  // each: { n, at (where the bake left it), along, lane, yaw, spin }
  let course = null, drift = null;    // the main stream's own line (see chart), and the one mesh that draws every leaf

  /**
   * The main stream's line, read off its baked ribbon: at each of the bake's stations along it, the mid-stream point, the two
   * margins, the water's level and how quick the bake says it runs. (Each station is a row of the ribbon's corners; a corner's
   * first picture coordinate is how far along the stream it is, its second where across.)
   */
  function chart(mesh) {
    const g = mesh.geometry, pos = g.attributes.position, uv = g.attributes.uv, col = g.attributes.color, v = new THREE.Vector3(), rows = new Map();
    for (let i = 0; i < pos.count; i++) {
      const across = uv.getY(i), which = across < 0.01 ? "l" : across > 0.99 ? "r" : Math.abs(across - 0.5) < 0.01 ? "c" : null; if (!which) continue;
      const along = Math.round(uv.getX(i) * 1000) / 1000; let row = rows.get(along); if (!row) rows.set(along, (row = { along }));
      if (!row[which]) { row[which] = v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).clone(); if (which === "c") row.quick = Math.hypot(col.getX(i) * 2 - 1, col.getY(i) * 2 - 1); }
    }
    const line = [...rows.values()].filter((r) => r.l && r.r && r.c).sort((a, b) => a.along - b.along);
    return line.length > 1 ? { line, length: line[line.length - 1].along } : null;
  }
  /** The stream at a distance along it: the two stations it lies between, and how far from the first to the second. */
  function station(along) {
    const { line } = course; let lo = 0, hi = line.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (line[mid].along <= along) lo = mid; else hi = mid; }
    return [line[lo], line[hi], THREE.MathUtils.clamp((along - line[lo].along) / Math.max(1e-6, line[hi].along - line[lo].along), 0, 1)];
  }
  const A = new THREE.Vector3(), B = new THREE.Vector3(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  /** Where a leaf rides: `lane` runs from -1 at one margin through 0 mid-stream to 1 at the other. */
  function ride(leaf, out) {
    const [a, b, t] = station(leaf.along), side = leaf.lane < 0 ? "l" : "r", k = Math.abs(leaf.lane);
    A.copy(a.c).lerp(a[side], k); B.copy(b.c).lerp(b[side], k);
    return out.copy(A).lerp(B, t);
  }
  /** A leaf's pace: the water's own where it rides (the same rule the stream's surface is carried by, water.js). */
  const paceOf = (leaf) => { const [a, b, t] = station(leaf.along); return FLOW_PACE * (a.quick + (b.quick - a.quick) * t) * (MARGIN_PACE + (1 - MARGIN_PACE) * Math.cos(leaf.lane * Math.PI / 2)); };

  /** Put every leaf the pieces have brought so far on the stream: found on it where the bake left it, then carried from there. */
  function launch(root) {
    if (!course || !leaves.length) return;
    for (const leaf of leaves) if (leaf.along === undefined) {
      let best = 0, bestD = Infinity; course.line.forEach((r, i) => { const d = Math.hypot(r.c.x - leaf.at.x, r.c.z - leaf.at.z); if (d < bestD) { bestD = d; best = i; } });
      const r = course.line[best], side = (leaf.at.x - r.c.x) * (r.r.x - r.c.x) + (leaf.at.z - r.c.z) * (r.r.z - r.c.z) >= 0 ? "r" : "l";
      const span = Math.hypot(r[side].x - r.c.x, r[side].z - r.c.z) || 1, off = ((leaf.at.x - r.c.x) * (r[side].x - r.c.x) + (leaf.at.z - r.c.z) * (r[side].z - r.c.z)) / (span * span);
      leaf.along = r.along; leaf.lane = THREE.MathUtils.clamp(off, 0, 0.8) * (side === "r" ? 1 : -1);
    }
    if (drift && drift.count === leaves.length) return;
    const parent = drift?.parent ?? root;
    if (drift) { drift.removeFromParent(); drift.dispose(); const i = water.wets.indexOf(drift); if (i >= 0) water.wets.splice(i, 1); }   // more leaves have come: one new mesh for them all
    drift = new THREE.InstancedMesh(leafShape, leafPaint, leaves.length);
    drift.name = "DriftingStreamLeaves"; drift.castShadow = false; drift.receiveShadow = true; drift.frustumCulled = false; drift.userData.keep = true; drift.renderOrder = 3;
    const c = new THREE.Color(); leaves.forEach((leaf, i) => drift.setColorAt(i, c.set(LEAF_COLOURS[leaf.n % LEAF_COLOURS.length])));
    drift.instanceColor.needsUpdate = true;
    parent.add(drift); water.wets.push(drift); carry(0);
  }
  /** Carry the leaves on by `dt` seconds. A leaf that reaches the stream's end comes in again at its spring, as the house's do. */
  function carry(dt) {
    if (!drift) return;
    const inv = drift.parent.matrixWorld.clone().invert();
    leaves.forEach((leaf, i) => {
      leaf.along = (leaf.along + paceOf(leaf) * dt) % course.length; leaf.yaw += leaf.spin * dt;
      ride(leaf, A).y += LEAF_OVER_M;
      const ends = THREE.MathUtils.smoothstep(Math.min(leaf.along, course.length - leaf.along), 0, LEAF_ENDS_M);
      drift.setMatrixAt(i, M.compose(A.applyMatrix4(inv), Q.setFromAxisAngle(UP, leaf.yaw), S.setScalar(Math.max(ends, 1e-4))));
    });
    drift.instanceMatrix.needsUpdate = true;
  }

  const gone = [];
  /** One of the water's small things, known by its name or its stand-in: dressed (or taken up, to be drawn here) and answered true. */
  function dress(o, path) {
    const m = Array.isArray(o.material) ? o.material[0] : o.material; if (!m?.color || m.map) return false;
    const hex = m.color.getHexString(), n = o.geometry.attributes.position.count, small = (mat, order) => { o.material = mat; o.castShadow = false; o.receiveShadow = false; o.renderOrder = order; o.userData.keep = true; water.wets.push(o); return true; };
    if (/(?:^|\/)(?:MainWatercourse|CourtyardRill)Banks$/.test(path)) { o.material = bank; o.castShadow = false; o.receiveShadow = true; o.renderOrder = 1; o.userData.keep = true; o.userData.bed = true; water.wets.push(o); return true; }   // (among the wets: the mirror must not hold the bed)
    const leaf = /(?:^|\/)DriftingStreamLeaves_(\d+)$/.exec(path);
    if (leaf) {
      const rnd = steady(1018 + Number(leaf[1]) * 7919);
      leaves.push({ n: Number(leaf[1]), at: o.getWorldPosition(new THREE.Vector3()), yaw: rnd() * Math.PI * 2, spin: (rnd() - 0.5) * 0.7 });
      o.visible = false; gone.push(o); return true;
    }
    if (hex === "1a2e33" && m.transparent && n === 48) return small(fall, 3);
    if (hex === "bdb39e" && m.transparent && n === 4) return small(wake, 3);
    if (hex === "ffad57" && !m.transparent && n === 4) return small(glint, 4);
    return false;
  }
  /** After a piece is dressed: take out what was taken up, find the stream's line if this piece brought it, and launch the leaves. */
  function settle(root) {
    for (const o of gone.splice(0)) o.removeFromParent();
    const main = root.getObjectByName("MainWatercourseWater");
    if (main && !course) { root.updateMatrixWorld(true); course = chart(main); }
    launch(root);
  }
  let was = null;
  function update(seconds) { const dt = was === null ? 0 : Math.min(0.25, Math.max(0, seconds - was)); was = seconds; if (dt > 0) carry(dt); }

  water.also({ dress, settle, update });
  return { dress, settle, update, chart, materials: { fall, wake, glint, bank, leaf: leafPaint }, get course() { return course; }, get leaves() { return leaves; } };
}
