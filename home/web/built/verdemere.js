// Verdemere in the built view: Two Quills Cove and the quantum island that emerges out of coastal fog as explorers
// glimpse, refract, and witness it together.
//
// Anchored at the exact world coordinates of verdemere.ts and verdemere_far.gd:
//   Two Quills Cove (0, 0) = (-162.4, -1.4, 2042.1), cove mouth facing 35° NE (the reverse of sailing in on 215°),
//   strictly inside siting3's reserved sea box x ∈ [-554..-33], z ∈ [1972..2529].
//
// Day 1 shows only what is permanent in the canon: the two dark basalt leaning quills at the cove's mouth, the shingle
// crescent, the granite east headland with low winter pines, and a drifting coastal fog bank swallowing the unwalked
// interior. As explorers collapse hexes in verdemere.ts, the fog recedes hex by hex, ridges rise to their true elevation
// and cover, conifers seed the lower woods, and downhill watershed creeks carve their way into the cove.

const COVE = { x: -162.4, z: 2042.1 };
const SEA_Y = -1.4;
const HEX_R = 56;
const SQRT3 = Math.sqrt(3);
const AXIS_RAD = (35 * Math.PI) / 180;
const UX = Math.sin(AXIS_RAD);
const UZ = -Math.cos(AXIS_RAD);
const PX = Math.cos(AXIS_RAD);
const PZ = Math.sin(AXIS_RAD);

const DEFAULT_COORDS = [
  [-2, 0], [-1, 0], [0, 0],
  [-3, 1], [-2, 1], [-1, 1], [0, 1],
  [-4, 2], [-3, 2], [-2, 2], [-1, 2],
  [-5, 3], [-4, 3], [-3, 3], [-2, 3],
  [-5, 4], [-4, 4], [-3, 4],
  [-5, 5], [-4, 5],
];

function axialToWorld(q, r) {
  return {
    x: COVE.x + HEX_R * SQRT3 * (q + r * 0.5),
    z: COVE.z + HEX_R * 1.5 * r,
  };
}

const DEFAULT_FOOTPRINT = DEFAULT_COORDS.map(([q, r]) => {
  const { x, z } = axialToWorld(q, r);
  return { key: `${q},${r}`, q, r, x, z, coast: q === 0 && r === 0 ? "cove" : null };
});

function toCoveFrame(x, z) {
  const dx = x - COVE.x;
  const dz = z - COVE.z;
  return { a: dx * UX + dz * UZ, b: dx * PX + dz * PZ };
}

function fromCoveFrame(a, b, y = 0) {
  return {
    x: COVE.x + UX * a + PX * b,
    y: SEA_Y + y,
    z: COVE.z + UZ * a + PZ * b,
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(ix, iz) {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x, z) {
  return (
    noise2(x, z) * 0.54
    + noise2(x * 2.07 + 13.4, z * 2.07 - 7.1) * 0.30
    + noise2(x * 4.19 - 5.2, z * 4.19 + 19.3) * 0.16
  );
}

/** Volumetric coastal marine-layer fog canopy shader: zero sprite clipping, soft undulating billows, smooth recession around settled hexes. */
function makeFogCanopyMaterial(THREE) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color("#dce6ec") },
      uShadow: { value: new THREE.Color("#8ea2b0") },
      uDensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aCover;
      uniform float uTime;
      varying float vCover;
      varying vec3 vWorld;
      varying float vBillow;
      float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float fn(vec2 p){
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), f.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p){ return fn(p) * 0.55 + fn(p * 2.1 + 7.3) * 0.30 + fn(p * 4.3 - 3.9) * 0.15; }
      void main(){
        vCover = aCover;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec2 drift = vec2(uTime * 0.018, -uTime * 0.012);
        float b = fbm(wp.xz * 0.013 + drift);
        float b2 = fbm(wp.xz * 0.029 - drift * 1.4 + 4.1);
        vBillow = b * 0.65 + b2 * 0.35;
        wp.y += (vBillow - 0.35) * 16.0 * aCover;
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uShadow;
      uniform float uDensity;
      varying float vCover;
      varying vec3 vWorld;
      varying float vBillow;
      float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float fn(vec2 p){
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), f.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main(){
        vec2 drift = vec2(uTime * 0.022, -uTime * 0.016);
        float wisp = fn(vWorld.xz * 0.024 + drift) * 0.6 + fn(vWorld.xz * 0.062 - drift * 1.3) * 0.4;
        float edge = smoothstep(0.06, 0.68, vCover + (wisp - 0.5) * 0.28);
        float alpha = clamp(edge * (0.72 + 0.24 * vBillow) * uDensity, 0.0, 0.90);
        if (alpha < 0.01) discard;
        vec3 col = mix(uShadow, uColor, smoothstep(0.20, 0.82, vBillow * 0.72 + wisp * 0.28));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/** Soft radial glow sprite texture for shimmering / refracted hexes and dusk cairns. */
function makeGlowTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,0.92)");
  gr.addColorStop(0.32, "rgba(255,255,255,0.40)");
  gr.addColorStop(0.68, "rgba(255,255,255,0.10)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Build a terrain StandardMaterial matching land.js's winter coastal reflectance with subtle procedural rock/grass grain. */
function makeTerrainMaterial(THREE) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
  });
  m.customProgramCacheKey = () => "verdemere-terrain";
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vVmW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvVmW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vVmW;
        float vmH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vmN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(vmH(i), vmH(i + vec2(1, 0)), f.x), mix(vmH(i + vec2(0, 1)), vmH(i + vec2(1, 1)), f.x), f.y); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          float g1 = vmN(vVmW.xz * 0.055) * 0.55 + vmN(vVmW.xz * 0.19 + 7.3) * 0.30 + vmN(vVmW.xz * 0.52 - 4.1) * 0.15;
          diffuseColor.rgb *= (0.76 + 0.48 * g1);
        }`);
  };
  return m;
}

/** Sculpt one leaning craggy coastal basalt sea stack (the Two Quills at the mouth of the cove). */
function buildQuillGeometry(THREE, b0, height, lean, seed) {
  const rings = 11;
  const sides = 9;
  const positions = [];
  const colors = [];
  const indices = [];
  const col = new THREE.Color();

  // Linear reflectance tuned to land.js winter lighting (dark wet coastal basalt)
  const colWet = new THREE.Color().setRGB(0.014, 0.019, 0.016);
  const colBasalt = new THREE.Color().setRGB(0.032, 0.031, 0.029);
  const colCrest = new THREE.Color().setRGB(0.068, 0.066, 0.060);

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const yRel = -5.5 + t * (height + 5.5);
    // Chunky rugged base tapering into an expressive leaning basalt spire with stratified rock shelves
    const shelf = 1.0 + 0.09 * Math.sin(t * Math.PI * 5.0 + seed);
    const scale = (Math.pow(1 - t, 0.78) * 0.80 + 0.20) * shelf;
    const radA = 7.4 * scale;
    const radB = 9.0 * scale;
    const aCenter = 45.0 + t * 3.4;
    const bCenter = b0 + lean * Math.pow(t, 1.18);

    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2 + seed * 0.5;
      const flute = 0.72 + 0.46 * noise2(Math.cos(ang) * 2.1 + seed, t * 5.1 + Math.sin(ang) * 2.1);
      const a = aCenter + Math.cos(ang) * radA * flute;
      const b = bCenter + Math.sin(ang) * radB * flute;
      const p = fromCoveFrame(a, b, yRel);
      positions.push(p.x, p.y, p.z);

      if (yRel < 2.2) col.copy(colWet).lerp(colBasalt, smoothstep(-1.0, 2.2, yRel));
      else col.copy(colBasalt).lerp(colCrest, smoothstep(0.55, 1.0, t) * 0.75);
      const shade = 0.80 + 0.36 * hash2(s + seed * 7, r * 3);
      colors.push(col.r * shade, col.g * shade, col.b * shade);
    }
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const sNext = (s + 1) % sides;
      const i0 = r * sides + s;
      const i1 = r * sides + sNext;
      const i2 = (r + 1) * sides + sNext;
      const i3 = (r + 1) * sides + s;
      indices.push(i0, i1, i2, i0, i2, i3);
    }
  }

  // Chiselled natural rock peak
  const apexIdx = positions.length / 3;
  const apex = fromCoveFrame(48.4, b0 + lean * 1.03, height + 2.0);
  positions.push(apex.x, apex.y, apex.z);
  colors.push(colCrest.r, colCrest.g, colCrest.b);
  const topBase = rings * sides;
  for (let s = 0; s < sides; s++) {
    indices.push(topBase + s, topBase + ((s + 1) % sides), apexIdx);
  }

  const raw = new THREE.BufferGeometry();
  raw.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  raw.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  raw.setIndex(indices);
  const faceted = raw.toNonIndexed();
  raw.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

/** Low jagged dark basalt skerry crouching at the outer foot of each quill (never round snowballs). */
function buildSkerryGeometry(THREE, a0, b0, rx, rz, height, seed) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const center = fromCoveFrame(a0, b0, 0);
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const n = 0.65 + 0.55 * noise2(ux * 2.3 + seed, uz * 2.3 - seed);
    const lx = ux * rx * n;
    const lz = uz * rz * n;
    const ly = uy > 0 ? Math.pow(uy, 1.35) * height * n : uy * 3.8 - 1.2;
    pos.setXYZ(i, center.x + lx, center.y + ly, center.z + lz);
    // Dark wet linear basalt reflectance matching Quill bases
    const wet = smoothstep(-0.6, 2.4, ly);
    const shade = 0.8 + 0.35 * hash2(i, seed);
    cols[i * 3] = (0.015 + wet * 0.028) * shade;
    cols[i * 3 + 1] = (0.018 + wet * 0.026) * shade;
    cols[i * 3 + 2] = (0.017 + wet * 0.025) * shade;
  }
  g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  const out = g.toNonIndexed();
  g.dispose();
  out.computeVertexNormals();
  return out;
}

/** Single-draw stylized coastal pine geometry (trunk + 3 stacked tiered foliage cones, linear dark conifer palette). */
function buildPineGeometry(THREE) {
  const parts = [];
  const addCone = (rBot, rTop, h, yBase, segs, rgb) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, false);
    g.translate(0, yBase + h * 0.5, 0);
    const nonIdx = g.toNonIndexed();
    g.dispose();
    const count = nonIdx.attributes.position.count;
    const arr = new Float32Array(count * 3);
    const pos = nonIdx.attributes.position;
    for (let i = 0; i < count; i++) {
      const shade = 0.80 + 0.30 * clamp((pos.getY(i) - yBase) / h, 0, 1);
      arr[i * 3] = rgb[0] * shade;
      arr[i * 3 + 1] = rgb[1] * shade;
      arr[i * 3 + 2] = rgb[2] * shade;
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    parts.push(nonIdx);
  };

  addCone(0.32, 0.18, 2.0, 0, 5, [0.055, 0.036, 0.022]);
  addCone(2.25, 0.68, 2.9, 1.5, 6, [0.018, 0.042, 0.020]);
  addCone(1.68, 0.44, 2.7, 3.5, 6, [0.024, 0.054, 0.025]);
  addCone(1.02, 0.06, 2.5, 5.4, 6, [0.030, 0.066, 0.030]);

  let totalVerts = 0;
  for (const p of parts) totalVerts += p.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, off * 3);
    norm.set(p.attributes.normal.array, off * 3);
    col.set(p.attributes.color.array, off * 3);
    off += p.attributes.position.count;
    p.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return merged;
}

function signatureOf(st) {
  if (!st) return "empty";
  const hexes = (st.hexes ?? [])
    .map((h) => `${h.key}:${h.status}:${h.elevation}:${h.depth}:${h.hasWater ? 1 : 0}:${h.hasRefraction ? 1 : 0}:${(h.motifs ?? []).join(",")}`)
    .sort()
    .join("|");
  const flows = (st.flows ?? []).map((f) => `${f.from}>${f.to}`).sort().join("|");
  const fogBand = st.weather?.fogBand ?? "unread";
  const coveCfs = Math.round((st.weather?.coveCfs ?? -1) / 25);
  return `${st.expedition ?? 1}#${fogBand}#${coveCfs}#${hexes}#${flows}`;
}

function disposeGroup(group) {
  while (group.children.length) {
    const child = group.children.pop();
    child.traverse((o) => {
      if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
      if (o.material && !o.userData.sharedMat) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material.dispose();
      }
    });
  }
}

/**
 * Create the live 3D Verdemere island in the Built scene.
 * - `group`: opaque terrain, leaning Two Quills, coastal pines, emergent downhill creeks, and depth cairns.
 * - `overlay`: translucent coastal fog bank & shimmer halos (excluded from planar water mirror in world.js).
 */
export function createVerdemere(THREE, { scene }) {
  const group = new THREE.Group();
  group.name = "verdemere-island";
  scene.add(group);

  const overlay = new THREE.Group();
  overlay.name = "verdemere-fog-overlay";
  scene.add(overlay);

  const permanent = new THREE.Group();
  permanent.name = "verdemere-permanent";
  group.add(permanent);

  const dynamic = new THREE.Group();
  dynamic.name = "verdemere-dynamic";
  group.add(dynamic);

  const fogCanopyMat = makeFogCanopyMaterial(THREE);
  const glowTex = makeGlowTexture(THREE);
  const pineGeo = buildPineGeometry(THREE);

  const basaltMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.03,
  });
  const terrainMat = makeTerrainMaterial(THREE);
  const pineMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });
  const streamMat = new THREE.MeshStandardMaterial({
    color: "#225a6a",
    roughness: 0.16,
    metalness: 0.20,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.88,
  });
  const cairnMat = new THREE.MeshStandardMaterial({
    color: "#4a463f",
    roughness: 0.94,
    metalness: 0.04,
  });

  // --- Permanent Two Quills leaning basalt stacks & jagged skerries ---
  const quillWest = new THREE.Mesh(buildQuillGeometry(THREE, -27.5, 34.5, 15.2, 1.3), basaltMat);
  quillWest.name = "Quill_west";
  quillWest.castShadow = true;
  quillWest.receiveShadow = true;
  quillWest.userData.sharedMat = true;
  permanent.add(quillWest);

  const quillEast = new THREE.Mesh(buildQuillGeometry(THREE, 27.5, 30.8, -14.8, 4.7), basaltMat);
  quillEast.name = "Quill_east";
  quillEast.castShadow = true;
  quillEast.receiveShadow = true;
  quillEast.userData.sharedMat = true;
  permanent.add(quillEast);

  for (const [a, b, rx, rz, h, s] of [
    [53, -41, 8.5, 5.2, 4.2, 2.1],
    [35, -39, 6.2, 4.4, 2.9, 3.4],
    [52, 41, 7.8, 5.0, 3.8, 5.2],
    [34, 42, 5.8, 4.2, 2.6, 6.8],
  ]) {
    const skerry = new THREE.Mesh(buildSkerryGeometry(THREE, a, b, rx, rz, h, s), basaltMat);
    skerry.castShadow = true;
    skerry.receiveShadow = true;
    skerry.userData.sharedMat = true;
    permanent.add(skerry);
  }

  // Headland bronze Melville marker ("It is not down on any map; true places never are.")
  {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.35, 1.4, 7), cairnMat);
    const p = fromCoveFrame(-16, 48, 17.5);
    plinth.position.set(p.x, p.y, p.z);
    plinth.userData.sharedMat = true;
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.16, 0.78),
      new THREE.MeshStandardMaterial({ color: "#b98a4a", roughness: 0.42, metalness: 0.65 }),
    );
    plate.position.set(p.x, p.y + 0.74, p.z);
    plate.rotation.y = AXIS_RAD;
    permanent.add(plinth, plate);
  }

  // State & animated fog registry
  let lastSig = null;
  let shimmerSprites = [];
  let cairnGlows = [];
  const fogTint = new THREE.Color("#dce6ec");
  const fogShadowTint = new THREE.Color("#8fa2af");
  let nightLevel = 0;

  /** Build terrain, trees, watershed creeks, and drifting coastal fog bank for a given Verdemere state. */
  function rebuild(st) {
    disposeGroup(dynamic);
    disposeGroup(overlay);
    shimmerSprites = [];
    cairnGlows = [];

    const footprint = Array.isArray(st?.footprint) && st.footprint.length ? st.footprint : DEFAULT_FOOTPRINT;
    const hexList = Array.isArray(st?.hexes) ? st.hexes : [];
    const hexByKey = new Map(hexList.map((h) => [h.key, h]));
    const flows = Array.isArray(st?.flows) ? st.flows : [];
    const fogBand = st?.weather?.fogBand ?? "unread";
    const coveCfs = st?.weather?.coveCfs ?? null;

    const fpPoints = footprint.map((f) => ({
      key: f.key,
      q: f.q,
      r: f.r,
      x: typeof f.x === "number" ? f.x : axialToWorld(f.q, f.r).x,
      z: typeof f.z === "number" ? f.z : axialToWorld(f.q, f.r).z,
      coast: f.coast ?? null,
    }));
    const fpByKey = new Map(fpPoints.map((f) => [f.key, f]));

    const activeHexes = hexList.map((h) => {
      const pos = fpByKey.get(h.key) ?? axialToWorld(h.q, h.r);
      return { ...h, x: pos.x, z: pos.z, motifs: Array.isArray(h.motifs) ? h.motifs : [] };
    });

    const flowPaths = flows.map((fl) => {
      const a = fpByKey.get(fl.from) ?? (fl.from === "0,0" ? COVE : null);
      const b = fl.to === "0,0" ? fromCoveFrame(-54, -4, 0) : (fpByKey.get(fl.to) ?? null);
      if (!a || !b) return null;
      return { from: fl.from, to: fl.to, ax: a.x, az: a.z, bx: b.x, bz: b.z };
    }).filter(Boolean);

    /** Continuous height & biome evaluator at any world (x, z), in metres (already offset by SEA_Y). */
    function evalTerrain(x, z) {
      const { a, b } = toCoveFrame(x, z);
      const nBig = fbm2(x * 0.0085 + 3.1, z * 0.0085 - 1.9);
      const nMid = fbm2(x * 0.022 - 9.2, z * 0.022 + 5.7);

      // 1. Organic 20-hex island coastal footprint envelope
      let env = 0;
      for (let i = 0; i < fpPoints.length; i++) {
        const dx = x - fpPoints[i].x;
        const dz = z - fpPoints[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 142 * 142) env += Math.exp(-d2 / (58 * 58));
      }
      const headM = 1 - Math.pow((a - 2) / 64, 2) - Math.pow((b - 78) / 52, 2) + (nBig - 0.5) * 0.24;
      const westM = 1 - Math.pow((a + 26) / 72, 2) - Math.pow((b + 74) / 54, 2) + (nBig - 0.5) * 0.22;
      const backM = 1 - Math.pow((a + 102) / 72, 2) - Math.pow(b / 78, 2) + (nBig - 0.5) * 0.16;

      const landField = Math.max(
        env + (nBig - 0.5) * 0.34,
        headM > 0 ? 0.42 + headM * 0.75 : 0,
        westM > 0 ? 0.42 + westM * 0.65 : 0,
        backM > 0 ? 0.42 + backM * 0.60 : 0,
      );

      let hRel;
      if (landField < 0.30) {
        hRel = -5.4 + 5.0 * smoothstep(0.06, 0.30, landField);
      } else {
        // Low coastal shelf beneath the unmapped interior fog bank
        hRel = 0.2 + 7.0 * smoothstep(0.30, 0.92, landField) + (nMid - 0.5) * 2.4;
      }

      // Permanent granite east headland (~24 m) and west cove bluff (~14 m)
      if (headM > -0.15) {
        const hh = headM >= 0 ? 0.6 + (23.5 + (nMid - 0.5) * 3.8) * smoothstep(0, 0.48, headM) : -5.0;
        hRel = Math.max(hRel, hh);
      }
      if (westM > -0.15) {
        const wh = westM >= 0 ? 0.6 + (13.8 + (nMid - 0.5) * 2.6) * smoothstep(0, 0.52, westM) : -5.0;
        hRel = Math.max(hRel, wh);
      }

      // 2. Emergent quantum hex peaks, ridges, and biome weights
      let wSettled = 0;
      let wOpen = 0;
      let wRefract = 0;
      let hHexNum = 0;
      let hHexDen = 0;
      let wWater = 0;
      let wGranite = 0;
      let wBasalt = 0;
      let wWoods = 0;

      for (let i = 0; i < activeHexes.length; i++) {
        const hx = activeHexes[i];
        const dx = x - hx.x;
        const dz = z - hx.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 142 * 142) continue;
        const w = Math.exp(-d2 / (51 * 51));
        if (hx.status === "settled") {
          const ridge = 0.80 + 0.38 * nMid + (hx.depth >= 2 ? 0.16 * (nBig - 0.5) : 0);
          const peak = (10.5 + hx.elevation * 10.6) * ridge;
          hHexNum += w * peak;
          hHexDen += w;
          wSettled += w;
          if (hx.hasWater) wWater += w;
          const ms = hx.motifs;
          if (ms.includes("quartz-granite") || hx.elevation >= 4) wGranite += w;
          if (ms.includes("dark-basalt")) wBasalt += w;
          if (ms.includes("deep-woods") || (!hx.hasWater && hx.elevation <= 2)) wWoods += w;
        } else {
          const veil = 9.0 + (nMid - 0.5) * 3.0;
          hHexNum += w * veil;
          hHexDen += w;
          wOpen += w;
          if (hx.status === "refracted") wRefract += w;
        }
      }

      if (hHexDen > 0.01 && landField > 0.24) {
        const hexPeak = hHexNum / hHexDen;
        const shoreBlend = smoothstep(0.24, 0.52, landField);
        const pull = clamp(hHexDen * 1.15, 0, 1) * shoreBlend;
        hRel = hRel * (1 - pull) + Math.max(hRel, hexPeak) * pull;
      }

      // Gentle valley gully carving along active downhill streams
      for (let i = 0; i < flowPaths.length; i++) {
        const fp = flowPaths[i];
        const vx = fp.bx - fp.ax;
        const vz = fp.bz - fp.az;
        const len2 = vx * vx + vz * vz || 1;
        const t = clamp(((x - fp.ax) * vx + (z - fp.az) * vz) / len2, 0, 1);
        const px = fp.ax + vx * t;
        const pz = fp.az + vz * t;
        const d = Math.hypot(x - px, z - pz);
        if (d < 24) {
          hRel -= (1 - smoothstep(0, 24, d)) * 3.8 * smoothstep(2.0, 9.0, hRel);
          wWater += (1 - smoothstep(0, 20, d)) * 0.9;
        }
      }

      // 3. Permanent Two Quills Cove water notch & gentle grey shingle beach ramp (never a sheer cliff wall)
      const coveAcross = Math.abs(b);
      if (a > -128 && coveAcross < 54) {
        const inMouth = smoothstep(-60, -38, a) * (1 - smoothstep(25, 42, coveAcross));
        if (inMouth > 0) {
          hRel = hRel * (1 - inMouth) + (-2.4) * inMouth;
        }
        const beachBlend = (1 - smoothstep(-58, -40, a)) * smoothstep(-126, -86, a) * (1 - smoothstep(26, 50, coveAcross));
        if (beachBlend > 0) {
          // Gentle concave pebble beach rising from 0.2 m at waterline to ~8 m up toward the pine fog-path
          const distBack = Math.max(0, -50 - a);
          const beachTarget = 0.25 + distBack * 0.11 + (distBack * distBack) * 0.0005;
          hRel = Math.min(hRel, hRel * (1 - beachBlend) + beachTarget * beachBlend);
        }
      }

      return {
        y: SEA_Y + hRel,
        hRel,
        a,
        b,
        headM,
        westM,
        wSettled,
        wOpen,
        wRefract,
        wWater,
        wGranite,
        wBasalt,
        wWoods,
        nBig,
        nMid,
      };
    }

    // --- 1. Continuous Dynamic Island Terrain Mesh ---
    const X0 = -572, X1 = -28;
    const Z0 = 1958, Z1 = 2534;
    const NX = 104, NZ = 104;
    const vertCount = (NX + 1) * (NZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const samples = new Array(vertCount);

    for (let iz = 0; iz <= NZ; iz++) {
      const z = Z0 + (iz / NZ) * (Z1 - Z0);
      for (let ix = 0; ix <= NX; ix++) {
        const x = X0 + (ix / NX) * (X1 - X0);
        const idx = iz * (NX + 1) + ix;
        const s = evalTerrain(x, z);
        samples[idx] = s;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = s.y;
        positions[idx * 3 + 2] = z;
      }
    }

    const indices = [];
    for (let iz = 0; iz < NZ; iz++) {
      for (let ix = 0; ix < NX; ix++) {
        const i0 = iz * (NX + 1) + ix;
        const i1 = i0 + 1;
        const i2 = i0 + (NX + 1);
        const i3 = i2 + 1;
        if (
          samples[i0].hRel < -3.6
          && samples[i1].hRel < -3.6
          && samples[i2].hRel < -3.6
          && samples[i3].hRel < -3.6
        ) continue;
        indices.push(i0, i2, i1, i1, i2, i3);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    // Linear-space coastal winter reflectance palette calibrated directly against land.js (sun 2.75 + env 0.85)
    const normAttr = geo.attributes.normal;
    const colors = new Float32Array(vertCount * 3);
    const cTmp = new THREE.Color();

    const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b);
    const colSeabed = lin(0.020, 0.042, 0.048);
    const colCoveSand = typeof coveCfs === "number" && coveCfs >= 300
      ? lin(0.095, 0.072, 0.045)
      : lin(0.042, 0.092, 0.086);
    const colShingle = lin(0.175, 0.160, 0.130);
    const colWetRock = lin(0.026, 0.028, 0.027);
    const colHeadGrass = lin(0.095, 0.138, 0.048);
    const colHeadTawny = lin(0.165, 0.142, 0.060);
    const colHeadRock = lin(0.092, 0.088, 0.078);
    const colUnwalked = lin(0.056, 0.076, 0.052);
    const colMeadow = lin(0.102, 0.148, 0.054);
    const colWoods = lin(0.032, 0.068, 0.030);
    const colMossWet = lin(0.038, 0.118, 0.082);
    const colGranite = lin(0.195, 0.188, 0.170);
    const colBasalt = lin(0.036, 0.038, 0.042);
    const colCliff = lin(0.058, 0.055, 0.048);
    const colRime = lin(0.32, 0.34, 0.35);
    const colShimmer = lin(0.16, 0.20, 0.22);
    const colRefract = lin(0.19, 0.15, 0.24);

    for (let i = 0; i < vertCount; i++) {
      const s = samples[i];
      const ny = normAttr.getY(i);
      const nz = normAttr.getZ(i);
      const slope = 1 - ny;

      if (s.hRel < -0.15) {
        const inCoveSand = s.a > -95 && Math.abs(s.b) < 48;
        cTmp.copy(inCoveSand ? colCoveSand : colSeabed);
      } else {
        cTmp.copy(colUnwalked);

        // Permanent winter-grass & granite east headland + west bluff
        const permShore = clamp(Math.max(s.headM * 1.7, s.westM * 1.5), 0, 1);
        if (permShore > 0) {
          const grassTone = colHeadGrass.clone().lerp(colHeadTawny, smoothstep(0.35, 0.72, s.nBig));
          const permCol = s.hRel > 15.5 ? grassTone.lerp(colHeadRock, smoothstep(15.5, 22.0, s.hRel)) : grassTone;
          cTmp.lerp(permCol, permShore);
        }

        // Emergent quantum hex biomes
        if (s.wSettled > 0.04) {
          const biome = colMeadow.clone().lerp(colHeadTawny, smoothstep(0.4, 0.8, s.nBig) * 0.45);
          const normW = Math.max(0.4, s.wSettled);
          if (s.wWoods > 0) biome.lerp(colWoods, clamp(s.wWoods / normW, 0, 1) * 0.88);
          if (s.wWater > 0) biome.lerp(colMossWet, clamp(s.wWater / normW, 0, 1) * 0.86);
          if (s.wBasalt > 0) biome.lerp(colBasalt, clamp(s.wBasalt / normW, 0, 1) * 0.88);
          if (s.wGranite > 0) biome.lerp(colGranite, clamp(s.wGranite / normW, 0, 1) * 0.86);
          cTmp.lerp(biome, clamp(s.wSettled * 1.25, 0, 1));
        } else if (s.wOpen > 0.05) {
          const openCol = s.wRefract > s.wOpen * 0.35 ? colRefract : colShimmer;
          cTmp.lerp(openCol, clamp(s.wOpen * 0.85, 0, 0.74));
        }

        // Grey pebble shingle crescent at Two Quills Cove head
        const isShingle = s.a > -104 && s.a < -40 && Math.abs(s.b) < 42 && s.hRel < 5.0;
        if (isShingle) {
          cTmp.lerp(colShingle, 1 - smoothstep(2.2, 5.0, s.hRel));
        } else if (s.hRel < 2.8) {
          // Outer dark intertidal coastal rock
          cTmp.lerp(colWetRock, 1 - smoothstep(0.2, 2.8, s.hRel));
        }

        // Steep cliff rock faces
        if (slope > 0.13) {
          cTmp.lerp(colCliff, smoothstep(0.13, 0.36, slope) * 0.82);
        }

        // Faint winter rime on high north-facing granite ridges
        if (s.hRel > 32 && nz < -0.18) {
          cTmp.lerp(colRime, smoothstep(32, 52, s.hRel) * clamp(-nz, 0, 1) * 0.34);
        }
      }

      const grain = 0.88 + 0.24 * s.nMid;
      colors[i * 3] = clamp(cTmp.r * grain, 0, 1);
      colors[i * 3 + 1] = clamp(cTmp.g * grain, 0, 1);
      colors[i * 3 + 2] = clamp(cTmp.b * grain, 0, 1);
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.name = "verdemere-terrain";
    terrainMesh.castShadow = true;
    terrainMesh.receiveShadow = true;
    terrainMesh.userData.sharedMat = true;
    dynamic.add(terrainMesh);

    // --- 2. Coastal Pine Clusters (permanent cove slopes + settled wooded hexes) ---
    const pineTransforms = [];
    const pushPine = (tx, tz, scaleMin, scaleMax, seedVal) => {
      const s = evalTerrain(tx, tz);
      if (s.hRel < 3.6) return;
      const sx = evalTerrain(tx + 4, tz).y - evalTerrain(tx - 4, tz).y;
      const sz = evalTerrain(tx, tz + 4).y - evalTerrain(tx, tz - 4).y;
      if (Math.hypot(sx, sz) > 4.4) return;
      const sc = scaleMin + hash2(seedVal, 11.3) * (scaleMax - scaleMin);
      const rotY = hash2(seedVal, 29.7) * Math.PI * 2;
      const tilt = (hash2(seedVal, 43.1) - 0.5) * 0.12;
      pineTransforms.push({ x: tx, y: s.y - 0.35, z: tz, sc, rotY, tilt });
    };

    for (let i = 0; i < 44; i++) {
      const side = i < 24 ? 1 : -1;
      const a = side > 0 ? -12 - hash2(i, 1.7) * 68 : -24 - hash2(i, 2.3) * 72;
      const b = side > 0 ? 34 + hash2(i, 3.1) * 54 : -36 - hash2(i, 4.9) * 54;
      const p = fromCoveFrame(a, b, 0);
      pushPine(p.x, p.z, 0.78, 1.32, i + 101);
    }

    for (let hIdx = 0; hIdx < activeHexes.length; hIdx++) {
      const h = activeHexes[hIdx];
      if (h.status !== "settled") continue;
      const dense = h.motifs.includes("deep-woods");
      const bareRock = h.elevation >= 4 || h.motifs.includes("quartz-granite") || h.motifs.includes("dark-basalt");
      const count = dense ? 26 : bareRock ? 5 : 16;
      for (let j = 0; j < count; j++) {
        const ang = hash2(hIdx * 31 + j, 7.1) * Math.PI * 2;
        const rad = 8 + Math.sqrt(hash2(hIdx * 31 + j, 19.4)) * 42;
        pushPine(h.x + Math.cos(ang) * rad, h.z + Math.sin(ang) * rad, 0.88, 1.58, hIdx * 100 + j);
      }
    }

    if (pineTransforms.length) {
      const pines = new THREE.InstancedMesh(pineGeo, pineMat, pineTransforms.length);
      pines.name = "verdemere-pines";
      pines.castShadow = true;
      pines.receiveShadow = true;
      pines.userData.sharedGeo = true;
      pines.userData.sharedMat = true;
      const m4 = new THREE.Matrix4();
      const qRot = new THREE.Quaternion();
      const euler = new THREE.Euler();
      const vPos = new THREE.Vector3();
      const vSc = new THREE.Vector3();
      for (let i = 0; i < pineTransforms.length; i++) {
        const t = pineTransforms[i];
        vPos.set(t.x, t.y, t.z);
        euler.set(t.tilt, t.rotY, t.tilt * 0.6);
        qRot.setFromEuler(euler);
        vSc.set(t.sc, t.sc * (0.92 + 0.18 * hash2(i, 71.2)), t.sc);
        m4.compose(vPos, qRot, vSc);
        pines.setMatrixAt(i, m4);
      }
      pines.instanceMatrix.needsUpdate = true;
      dynamic.add(pines);
    }

    // --- 3. Emergent Downhill Watershed Creeks (chained smooth Catmull-Rom splines, vertex-draped to terrain) ---
    // Chain contiguous flow edges (e.g. -2,1 -> -1,1 -> -1,0 -> 0,0) so bends curve naturally without kinks
    const outEdge = new Map();
    const inDeg = new Map();
    for (const fp of flowPaths) {
      if (!outEdge.has(fp.from)) outEdge.set(fp.from, []);
      outEdge.get(fp.from).push(fp);
      inDeg.set(fp.to, (inDeg.get(fp.to) ?? 0) + 1);
    }
    const usedEdges = new Set();
    const chains = [];
    const startNodes = flowPaths.map((f) => f.from).filter((k) => !(inDeg.get(k) > 0));
    const walkChain = (startKey) => {
      const edges = outEdge.get(startKey) ?? [];
      for (const first of edges) {
        if (usedEdges.has(first)) continue;
        const nodes = [{ x: first.ax, z: first.az, key: first.from }];
        let cur = first;
        while (cur && !usedEdges.has(cur)) {
          usedEdges.add(cur);
          nodes.push({ x: cur.bx, z: cur.bz, key: cur.to });
          const nextList = (outEdge.get(cur.to) ?? []).filter((e) => !usedEdges.has(e));
          cur = nextList[0] ?? null;
        }
        chains.push(nodes);
      }
    };
    for (const k of startNodes) walkChain(k);
    for (const fp of flowPaths) if (!usedEdges.has(fp)) walkChain(fp.from);

    for (let cIdx = 0; cIdx < chains.length; cIdx++) {
      const nodes = chains[cIdx];
      const ctrl = nodes.map((n, idx) => {
        // Gentle mid-segment offset for organic meander; pin endpoints cleanly (and empty right into cove water)
        const p = idx === nodes.length - 1 && n.key === "0,0" ? fromCoveFrame(-46, 0, 0) : n;
        return new THREE.Vector3(p.x, 0, p.z);
      });
      const curve = new THREE.CatmullRomCurve3(ctrl, false, "centripetal", 0.5);
      const segs = Math.max(24, (nodes.length - 1) * 18);
      const pts = curve.getPoints(segs);
      const endsInCove = nodes[nodes.length - 1].key === "0,0";

      const rPos = [];
      const rIdx = [];
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const p = pts[s];
        const prev = pts[Math.max(0, s - 1)];
        const next = pts[Math.min(segs, s + 1)];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const tl = Math.hypot(tx, tz) || 1;
        const nx = -tz / tl;
        const nz = tx / tl;
        // Taper gracefully from headwater spring (narrow) to broader shingle mouth
        const headTaper = smoothstep(0, 0.08, t);
        const halfW = (1.6 + t * (endsInCove ? 3.2 : 1.4)) * (0.45 + 0.55 * headTaper);
        const lx = p.x - nx * halfW, lz = p.z - nz * halfW;
        const rx = p.x + nx * halfW, rz = p.z + nz * halfW;
        const lift = endsInCove && t > 0.92 ? 0.14 : 0.38;
        const ly = Math.max(SEA_Y + 0.08, evalTerrain(lx, lz).y + lift);
        const ry = Math.max(SEA_Y + 0.08, evalTerrain(rx, rz).y + lift);
        const cy = Math.max(SEA_Y + 0.08, evalTerrain(p.x, p.z).y + lift + 0.08);
        // 3 vertices across stream width (left bank, center channel, right bank) so it hugs sloped valleys without floating
        rPos.push(lx, ly, lz, p.x, cy, p.z, rx, ry, rz);
        if (s < segs) {
          const b0 = s * 3;
          const b1 = (s + 1) * 3;
          rIdx.push(b0, b0 + 1, b1, b0 + 1, b1 + 1, b1);
          rIdx.push(b0 + 1, b0 + 2, b1 + 1, b0 + 2, b1 + 2, b1 + 1);
        }
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
      rGeo.setIndex(rIdx);
      rGeo.computeVertexNormals();
      const creek = new THREE.Mesh(rGeo, streamMat);
      creek.name = `verdemere-flow-${cIdx}`;
      creek.renderOrder = 3;
      creek.receiveShadow = true;
      creek.userData.sharedMat = true;
      dynamic.add(creek);
    }

    // --- 4. Subtle Depth 2+ Cairns & Warm Dusk Landmarks ---
    for (const h of activeHexes) {
      if (h.status !== "settled" || h.depth < 2) continue;
      const g = evalTerrain(h.x, h.z);
      const cairn = new THREE.Mesh(new THREE.ConeGeometry(1.7, 3.2, 6), cairnMat);
      cairn.position.set(h.x, g.y + 1.4, h.z);
      cairn.castShadow = true;
      cairn.userData.sharedMat = true;
      dynamic.add(cairn);

      const glowMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: "#f2c374",
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glow = new THREE.Sprite(glowMat);
      glow.position.set(h.x, g.y + 4.2, h.z);
      glow.scale.set(18, 18, 1);
      glow.renderOrder = 11;
      overlay.add(glow);
      cairnGlows.push({ sprite: glow, phase: h.q * 1.3 + h.r * 2.1 });
    }

    // --- 5. Seamless Volumetric Coastal Fog Canopy Mesh (1 draw call, zero billboard striping) ---
    const densityMul = fogBand === "thick" ? 1.15 : fogBand === "fog" ? 1.06 : fogBand === "clear" ? 0.94 : 1.0;
    fogCanopyMat.uniforms.uDensity.value = densityMul;

    const FNX = 72, FNZ = 72;
    const fCount = (FNX + 1) * (FNZ + 1);
    const fPos = new Float32Array(fCount * 3);
    const fCov = new Float32Array(fCount);
    const fIdx = [];

    for (let iz = 0; iz <= FNZ; iz++) {
      const z = Z0 - 10 + (iz / FNZ) * (Z1 - Z0 + 20);
      for (let ix = 0; ix <= FNX; ix++) {
        const x = X0 - 10 + (ix / FNX) * (X1 - X0 + 20);
        const idx = iz * (FNX + 1) + ix;
        const s = evalTerrain(x, z);

        // Accumulate unobserved fog coverage vs settled clearing
        let wFog = 0;
        let wClear = 0;
        const coveDist2 = (x - COVE.x) * (x - COVE.x) + (z - COVE.z) * (z - COVE.z);
        wClear += Math.exp(-coveDist2 / (78 * 78)) * (fogBand === "thick" ? 0.55 : 1.5);
        if (s.headM > -0.1) wClear += smoothstep(-0.1, 0.35, s.headM) * 1.4;

        for (let k = 0; k < fpPoints.length; k++) {
          const fp = fpPoints[k];
          if (fp.key === "0,0") continue;
          const dx = x - fp.x;
          const dz = z - fp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > 145 * 145) continue;
          const hx = hexByKey.get(fp.key);
          const w = Math.exp(-d2 / (62 * 62));
          if (!hx) wFog += w;
          else if (hx.status === "settled") wClear += w * 1.45;
          else wFog += w * 0.48;
        }

        const cover = clamp(wFog - wClear * 0.95, 0, 1);
        fCov[idx] = cover;
        fPos[idx * 3] = x;
        fPos[idx * 3 + 1] = Math.max(SEA_Y + 9.5, s.y + 8.5 + cover * 12.0);
        fPos[idx * 3 + 2] = z;
      }
    }

    for (let iz = 0; iz < FNZ; iz++) {
      for (let ix = 0; ix < FNX; ix++) {
        const i0 = iz * (FNX + 1) + ix;
        const i1 = i0 + 1;
        const i2 = i0 + (FNX + 1);
        const i3 = i2 + 1;
        if (fCov[i0] < 0.015 && fCov[i1] < 0.015 && fCov[i2] < 0.015 && fCov[i3] < 0.015) continue;
        fIdx.push(i0, i2, i1, i1, i2, i3);
      }
    }

    if (fIdx.length) {
      const fGeo = new THREE.BufferGeometry();
      fGeo.setAttribute("position", new THREE.BufferAttribute(fPos, 3));
      fGeo.setAttribute("aCover", new THREE.BufferAttribute(fCov, 1));
      fGeo.setIndex(fIdx);
      const canopy = new THREE.Mesh(fGeo, fogCanopyMat);
      canopy.name = "verdemere-fog-canopy";
      canopy.renderOrder = 10;
      canopy.userData.sharedMat = true;
      overlay.add(canopy);
    }

    // Soft glowing halos for shimmering & refracted hexes (floating clear above terrain)
    for (let i = 0; i < activeHexes.length; i++) {
      const hx = activeHexes[i];
      if (hx.status === "settled") continue;
      const g = evalTerrain(hx.x, hx.z);
      if (hx.status === "shimmering") {
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTex,
          color: "#edf4f8",
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }));
        halo.position.set(hx.x, g.y + 22, hx.z);
        halo.scale.set(84, 58, 1);
        halo.renderOrder = 11;
        overlay.add(halo);
        shimmerSprites.push({ sprite: halo, bx: hx.x, by: g.y + 22, bz: hx.z, phase: i * 1.7, offset: 0, baseOp: 0.46 });
      } else if (hx.status === "refracted") {
        for (const [colHex, off] of [["#f0c682", -14], ["#c9a4eb", 14]]) {
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({
            map: glowTex,
            color: colHex,
            transparent: true,
            opacity: 0.50,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }));
          halo.position.set(hx.x + off, g.y + 24, hx.z);
          halo.scale.set(80, 56, 1);
          halo.renderOrder = 11;
          overlay.add(halo);
          shimmerSprites.push({ sprite: halo, bx: hx.x, by: g.y + 24, bz: hx.z, phase: i * 1.3 + (off > 0 ? Math.PI : 0), offset: off, baseOp: 0.50 });
        }
      }
    }
  }

  rebuild(null);
  lastSig = "empty";

  return {
    group,
    overlay,
    set(thing) {
      const st = thing?.state ?? null;
      const sig = signatureOf(st);
      if (sig === lastSig) return false;
      lastSig = sig;
      rebuild(st);
      return true;
    },
    setSky({ horizon, night = 0 }) {
      nightLevel = clamp(night, 0, 1);
      if (horizon) {
        fogTint.copy(horizon).lerp(new THREE.Color("#e8eff2"), 0.34 * (1 - nightLevel));
        fogShadowTint.copy(horizon).multiplyScalar(0.62).lerp(new THREE.Color("#2b3648"), nightLevel * 0.45);
        fogCanopyMat.uniforms.uColor.value.copy(fogTint);
        fogCanopyMat.uniforms.uShadow.value.copy(fogShadowTint);
      }
    },
    update(t) {
      fogCanopyMat.uniforms.uTime.value = t;
      for (let i = 0; i < shimmerSprites.length; i++) {
        const s = shimmerSprites[i];
        const pulse = 0.78 + 0.22 * Math.sin(t * 0.9 + s.phase);
        s.sprite.material.opacity = s.baseOp * pulse;
        if (s.offset) {
          const swing = Math.cos(t * 0.45 + s.phase) * Math.abs(s.offset);
          s.sprite.position.x = s.bx + PX * swing;
          s.sprite.position.z = s.bz + PZ * swing;
        }
      }
      for (let i = 0; i < cairnGlows.length; i++) {
        const c = cairnGlows[i];
        const base = 0.18 + 0.56 * nightLevel;
        c.sprite.material.opacity = base * (0.85 + 0.15 * Math.sin(t * 1.6 + c.phase));
      }
    },
  };
}
