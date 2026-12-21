// The land past the garden, and its waters, drawn from the world's one ground (the human behind this repository: "Make the
// water look good, and you're in great shape. Make sure the engine the lake runs on gets integrated into the world engine as a
// whole"). The page used to sketch the country as one flat sheet and the sea as a plane under everything. Now both come from what
// the world says (base/ground, baked for the page): the land is the ground's own heights, and each
// water the page doesn't already draw (the lake, the river's new mouth, the cut, the Weir's river, the sea near the land) is a sheet
// at its own level over that land. The page never makes the ground again: it reads the pack (ground-pack.js).
//
// What the page draws itself (the garden's beds, the mountain: pieces marked drawn: "page") is left to the page: a cell all of whose
// corners are the page's is not drawn here, and where a cell is partly the page's its corners there are tucked under the page's land.
// The lake carries its true depth on every corner (its kind reads depth from the corner, not the garden's sounding), so it thins at
// the Strand, shows its bed over the Shallows and goes dark over its 14 m.
import { inRing, loadPack, readPack } from "./ground-pack.js";

/** What covers the world's land, in the words base/ground says it with (the Long Field mown, the Strand
 *  and the sea's beaches sand, the dunes behind the Strand, the plough north of the lake, the Stone's rock, the quay's stone; the rest
 *  grass). Each corner carries one of these as a weight of one, in two vec4s, so a cell between two covers blends them, never a third. */
const COVERS = ["grass", "mown", "sand", "dune", "plough", "rock", "paved"];
const FAR_M = 1e4;   // "no water, no garden anywhere near": what a corner says when nothing is

/** The land's look, from its cover, its slope and how near the water it lies, in the house's season (the human behind this repository: "The water looks
 *  amazing, it's so good it's making the ground textures look bad"; "We're in winter now as of Dec 1. How cold it is there
 *  (any ice? frosted) is your artistic decision"). Winter here is a cold coast's: rime in patches that lies longer on north faces and
 *  high ground and never on sand the water wets; grass gone olive and tawny; the plough dark. Every pattern smaller than a few pixels
 *  fades to its own mean, so the far land is calm and the near land has its grain. `frost` is the dresser's (1 in a winter bake). */
export function groundMaterial(THREE, { frost = { value: 0 } } = {}) {
  const photo = new THREE.TextureLoader().load(new URL("./ground/ground.jpg", import.meta.url).href);
  photo.wrapS = photo.wrapT = THREE.RepeatWrapping; photo.colorSpace = THREE.SRGBColorSpace; photo.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, metalness: 0 });
  m.customProgramCacheKey = () => "world-land";
  m.onBeforeCompile = (s) => {
    s.uniforms.uFrost = frost; s.uniforms.uPhoto = { value: photo };
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
      attribute vec4 coverA; attribute vec4 coverB; attribute vec3 aWhere;
      varying vec3 vW; varying vec3 vUp; varying vec4 vCoverA; varying vec4 vCoverB; varying vec3 vWhere;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
      vW = (modelMatrix * vec4(transformed, 1.0)).xyz; vUp = normalize(mat3(modelMatrix) * objectNormal);
      vCoverA = coverA; vCoverB = coverB; vWhere = aWhere;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
${LAND_HEAD}`).replace("#include <color_fragment>", `#include <color_fragment>
${LAND_LOOK}`).replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
${LAND_RELIEF}`);
  };
  return m;
}

/** Laid stone for the world's built faces (a quay's wall, a gate's): courses 0.55 m high of blocks about 1.3 m long, broken joint,
 *  each block its own shade, the mortar lost where a pixel holds a joint or more; below its water's line and a hand above it, where
 *  the water works at it, darker and green. Each corner says metres along its face and its height (aMas), and the water's line (aLine). */
function faceMaterial(THREE) {
  const m = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.95, metalness: 0 });
  m.customProgramCacheKey = () => "world-stone-faces";
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
      attribute vec2 aMas; attribute float aLine; varying vec2 vMas; varying float vLine;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
      vMas = aMas; vLine = aLine;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 vMas; varying float vLine;`).replace("#include <color_fragment>", `#include <color_fragment>
      {
        const float COURSE = 0.55, BLOCK = 1.3;
        float row = floor(vMas.y / COURSE), along = vMas.x + mod(row, 2.0) * BLOCK * 0.5, col = floor(along / BLOCK);
        vec2 in_ = vec2(fract(along / BLOCK) * BLOCK, fract(vMas.y / COURSE) * COURSE);
        float joint = min(min(in_.x, BLOCK - in_.x), min(in_.y, COURSE - in_.y));
        float px = length(fwidth(vMas)), seen = 1.0 - smoothstep(0.03, 0.12, px);
        float mortar = (1.0 - smoothstep(0.015, 0.035, joint)) * seen;
        float hsh = fract(sin(dot(vec2(row, col), vec2(127.1, 311.7))) * 43758.5453);
        vec3 c = vec3(0.27, 0.26, 0.235) * mix(1.0, 0.8 + 0.35 * hsh, seen);
        c = mix(c, vec3(0.12, 0.115, 0.105), mortar * 0.8);
        float wet = 1.0 - smoothstep(vLine + 0.05, vLine + 0.5, vMas.y);
        c = mix(c, c * vec3(0.42, 0.5, 0.4), wet);
        diffuseColor.rgb = c;
      }`);
  };
  return m;
}

/** Give a sheet with no corners of its own (world.js's country past the ground's square) the land's plain answer: grass, far from
 *  every water and the garden. */
export function asCountry(THREE, g) {
  const n = g.getAttribute("position").count, a = new Float32Array(n * 4), b = new Float32Array(n * 4), w = new Float32Array(n * 3).fill(FAR_M);
  for (let v = 0; v < n; v++) a[v * 4] = 1;
  g.setAttribute("coverA", new THREE.BufferAttribute(a, 4)); g.setAttribute("coverB", new THREE.BufferAttribute(b, 4)); g.setAttribute("aWhere", new THREE.BufferAttribute(w, 3));
  return g;
}

const LAND_HEAD = /* glsl */ `
varying vec3 vW; varying vec3 vUp; varying vec4 vCoverA; varying vec4 vCoverB; varying vec3 vWhere;
uniform float uFrost; uniform sampler2D uPhoto;
float lh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ln2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(lh2(i), lh2(i + vec2(1, 0)), f.x), mix(lh2(i + vec2(0, 1)), lh2(i + vec2(1, 1)), f.x), f.y); }
float lSpan;   // metres a pixel covers here
float lHeight;   // the small relief the light picks out: clumps, furrows, tufts (metres, roughly)
// how much of a pattern f times a metre can be seen: none where a pixel holds more than a few of its cycles (it would only sparkle)
float lAa(float f) { return 1.0 - smoothstep(0.12, 0.4, f * lSpan); }
float ln(vec2 p, float f, float o) { return mix(0.5, ln2(p * f + o), lAa(f)); }`;

const LAND_LOOK = /* glsl */ `
      lSpan = sqrt(length(dFdx(vW.xz)) * length(dFdy(vW.xz)));   // the pixel's mean width: at a grazing look the long side alone smeared everything
      vec2 p = vW.xz;
      // the cover, its edges broken by the ground's own variation rather than following the cells
      float edge = ln(p, 0.07, 3.0) * 0.6 + ln(p, 0.31, 9.0) * 0.4;
      vec4 ca = smoothstep(0.15, 0.85, vCoverA + (edge - 0.5) * 0.55), cb = smoothstep(0.15, 0.85, vCoverB + (edge - 0.5) * 0.55);
      float total = dot(ca, vec4(1.0)) + dot(cb, vec4(1.0));
      if (total < 1e-3) { ca = vec4(1.0, 0.0, 0.0, 0.0); total = 1.0; }
      ca /= total; cb /= total;
      float big = ln2(p * 0.004) * 0.45 + ln2(p * 0.017 + 5.0) * 0.35 + ln(p, 0.06, 11.0) * 0.2;
      float mid = ln(p, 0.11, 21.0) * 0.6 + ln(p, 0.45, 37.0) * 0.4;
      // the photographed ground's grain, as light and dark only (the colour is the cover's), where it can be seen
      vec3 ph = mix(texture2D(uPhoto, p / 2.0).rgb, texture2D(uPhoto, p.yx / 5.3).rgb, 0.5);
      float grain = mix(1.0, clamp(dot(ph, vec3(0.3, 0.59, 0.11)) / 0.252, 0.4, 1.8), lAa(0.35) * 0.7);
      float slope = 1.0 - vUp.y, dFresh = vWhere.x, dSalt = vWhere.y;
      // grass in winter: olive and tawny, dead grass in patches, rushes darker in the damp hollows
      vec3 grass = mix(vec3(0.135, 0.155, 0.06), vec3(0.22, 0.185, 0.085), smoothstep(0.35, 0.75, big * 0.6 + mid * 0.4));
      grass = mix(grass, vec3(0.07, 0.085, 0.035), smoothstep(0.62, 0.8, ln(p, 0.025, 51.0)) * 0.6);
      // and scrub standing in it, gorse and bramble in clumps a few metres across, more of it up the slopes
      float thicket = smoothstep(0.5, 0.8, ln2(p * 0.006 + 95.0)) + 0.5 * smoothstep(0.04, 0.2, slope), clump = ln(p, 0.12, 91.0) * 0.7 + ln(p, 0.5, 93.0) * 0.3;
      float scrub = smoothstep(0.86 - 0.18 * thicket, 0.94 - 0.18 * thicket, clump) * lAa(0.12);
      grass = mix(grass, mix(vec3(0.045, 0.055, 0.028), vec3(0.09, 0.06, 0.035), ln(p, 0.3, 97.0)), scrub * 0.8);
      // mown: shorter, even, greener; the mower's stripes north and south, 10 m wide
      float stripe = mix(0.5, smoothstep(0.42, 0.58, abs(fract(p.x / 20.0) - 0.5) * 2.0), lAa(0.05));
      vec3 mown = vec3(0.12, 0.155, 0.055) * (0.93 + 0.14 * stripe) * (0.9 + 0.2 * mid);
      // sand: dry and pale, damp and dark toward the water; a line of wrack where the sea's high water left it
      float damp = max(1.0 - smoothstep(4.0, 16.0, dSalt), 1.0 - smoothstep(1.5, 7.0, dFresh));
      vec3 sand = mix(vec3(0.40, 0.355, 0.25), vec3(0.21, 0.18, 0.12), damp) * (0.92 + 0.16 * mid);
      sand = mix(sand, vec3(0.11, 0.09, 0.06), (1.0 - smoothstep(0.0, 1.2, abs(dSalt - 18.0 - 6.0 * ln(p, 0.03, 61.0)))) * 0.55 * lAa(0.6));
      // dunes: sand under marram, its tawny tufts thicker in the hollows
      float tuft = smoothstep(0.35, 0.7, ln(p, 0.9, 71.0) * 0.6 + ln(p, 0.2, 73.0) * 0.4);
      vec3 dune = mix(vec3(0.40, 0.355, 0.25), vec3(0.25, 0.21, 0.10), tuft * (0.55 + 0.45 * big)) * (0.85 + 0.3 * ln(p, 0.05, 75.0));   // and its hummocks
      // the plough: dark turned earth in furrows running east and west, the ridges catching the light
      float furrow = mix(0.5, 0.5 + 0.5 * sin(p.y * 4.19), lAa(0.67));
      vec3 plough = mix(vec3(0.085, 0.056, 0.034), vec3(0.15, 0.105, 0.068), furrow) * (0.9 + 0.2 * big);
      vec3 rock = vec3(0.19, 0.185, 0.17) * (0.8 + 0.4 * mid);
      vec3 paved = vec3(0.24, 0.23, 0.21) * (0.92 + 0.12 * mid);
      vec3 c = grass * ca.x + mown * ca.y + sand * ca.z + dune * ca.w + plough * cb.x + rock * cb.y + paved * cb.z;
      // the lake's margin where it isn't sand: grey shingle and bare earth that the water works at
      float margin = (1.0 - smoothstep(2.0, 7.0 + 4.0 * mid, dFresh)) * (1.0 - ca.z);
      c = mix(c, vec3(0.17, 0.155, 0.13) * (0.85 + 0.3 * mid), margin * 0.85);
      // rock where it's steep, whatever covers the easier ground
      float steepRock = smoothstep(0.24, 0.4, slope + (mid - 0.5) * 0.1);
      c = mix(c, rock, steepRock);
      c *= (0.84 + 0.32 * big) * grain;
      // at the mountain's foot the land takes the mountain's own green, so where its mesh meets the 10 m land (in steps) green meets
      // green; its grass holds less rime there, as its own lower slopes do
      float foot = (1.0 - smoothstep(5.0, 35.0, vWhere.z + (mid - 0.5) * 14.0)) * (1.0 - steepRock);
      c = mix(c, vec3(0.085, 0.15, 0.055) * (0.85 + 0.3 * big), foot * 0.85);
      // winter: a rime over everything that grows, thicker in patches and hollows, lying longer on real north slopes (a cell's own
      // tilt is noise, so only a slope of some degrees has a side) and on high ground; never on sand the water wets
      float north = clamp(-vUp.z / max(1e-3, length(vUp.xz)), -1.0, 1.0) * smoothstep(0.03, 0.12, slope);
      float rime = ln(p, 0.06, 81.0) * 0.4 + ln(p, 0.25, 83.0) * 0.35 + ln(p, 1.1, 87.0) * 0.25;
      float held = clamp(0.15 - 0.15 * foot + 0.55 * (1.0 - 0.6 * foot) * smoothstep(0.45, 0.75, rime) + 0.25 * north + 0.003 * max(vW.y, 0.0) - 0.6 * damp - 0.15 * ca.z - 0.1 * cb.y, 0.0, 1.0);
      held *= 1.0 - cb.x * (0.5 + 0.45 * (1.0 - furrow)) - 0.5 * scrub * ca.x;   // on the plough it lies along the ridges; the scrub sheds it
      // and at the mountain's foot none of the winter's fading or rime at all: the model's own lower slopes carry neither, and where the
      // land and the model cross at a shallow angle the line between them is ragged at any scale; green on green, it doesn't show
      held *= 1.0 - foot;
      c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))) * vec3(1.12, 1.0, 0.8), 0.25 * uFrost * (1.0 - foot));
      c = mix(c, vec3(0.45, 0.46, 0.42), uFrost * held * 0.6);
      lHeight = 0.9 * scrub * ca.x + 0.35 * (mid - 0.5) + 0.18 * furrow * cb.x + 0.35 * tuft * ca.w;
      diffuseColor.rgb = c;`;

/** The relief, as a bump on the land's own normal (the derivative method three's bump map uses; the relief needs no picture). */
const LAND_RELIEF = /* glsl */ `
      {
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1) * (gl_FrontFacing ? 1.0 : -1.0);
        normal = normalize(abs(det) * normal - sign(det) * (dFdx(lHeight) * r1 + dFdy(lHeight) * r2));
      }`;

/** The kinds the page dresses the ground's waters as: fresh (the lake's kind, depth on every corner) or salt (the sea's). A water mostly
 *  on the page's own land (the brook, the springs, the river's reach) is the page's already. */
const KIND_OF = { lake: "lake", salt: "sea" };
const TUCK_M = 0.3;   // how far under the page's own land a shared corner goes
const SKIRT_M = 1.0;   // how far a water drawn from its ring hangs its edge down: past the 0.3 m the waters lower the land beside it, and past the bed of the mountain's own leat channel (0.7 m under its level)
const SKIRT_RUN_M = 1.5;   // and how far out it goes doing so: a bank of about 34 degrees
const SMALL_M2 = 5000;   // a water smaller than this is drawn from its ring, not from the ground's cells
const NARROW_M = 6;      // and so is one narrower than this (its area over its shore's length): the lake's Cut, 9 m wide, on 10 m cells
/** A water thinner than this (twice its area over its shore's length) is a channel a cell can't hold: the tarn's leat, not the Cut or the river above the house. */
const THIN_M = 2;
/** How far out a thin water's bank goes: past the channel the world's ground carries beside it, to land that is its own again. */
const BANK_OUT_M = 3;
/** Its outer lip is fitted to the land every LIP_STEP_M along it, and kept LIP_UNDER_M under the land there. */
const LIP_STEP_M = 0.5, LIP_UNDER_M = 0.03;
/** A fitted lip's height at f (0 to 1 along its edge), from its points [[f, y], ...]. */
const lipAt = (lip, f) => { for (let m = 1; m < lip.length; m++) if (f <= lip[m][0]) { const [f0, y0] = lip[m - 1], [f1, y1] = lip[m]; return y0 + ((y1 - y0) * (f - f0)) / ((f1 - f0) || 1); } return lip[lip.length - 1][1]; };
const thin = (w) => !(w.parts ?? []).length && (2 * ringArea(w.outline)) / ringLength(w.outline) < THIN_M;   // a ribbon w wide: 2wL / 2L
/** Whether a water is drawn from its own ring (small or narrow) rather than from the ground's cells. */
const byRing = (w) => { const a = ringArea(w.outline) + (w.parts ?? []).reduce((s, p) => s + ringArea(p.outline), 0); return a < SMALL_M2 || a / (ringLength(w.outline) + (w.parts ?? []).reduce((s, p) => s + ringLength(p.outline), 0)) < NARROW_M; };
/** How far (x, z) is from the nearest edge of a ring. */
function edgeDistance(r, x, z) {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-12;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    best = Math.min(best, Math.hypot(x - ax - u * dx, z - az - u * dz));
  }
  return best;
}
/** The nearest point of a ring's edges to (x, z): how far, which edge (from corner i to the next) and how far along it (0 to 1). */
function nearestEdge(r, x, z) {
  let best = { d: Infinity, i: -1, u: 0 };
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-12;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)), d = Math.hypot(x - ax - u * dx, z - az - u * dz);
    if (d < best.d) best = { d, i, u };
  }
  return best;
}
const ringLength = (r) => r.reduce((s, [x, z], i) => { const [x2, z2] = r[(i + 1) % r.length]; return s + Math.hypot(x2 - x, z2 - z); }, 0);
const ringArea = (r) => Math.abs(r.reduce((s, [x, z], i) => { const [x2, z2] = r[(i + 1) % r.length]; return s + x * z2 - x2 * z; }, 0)) / 2;

/**
 * Build the land and its waters. `water` is the page's water (water.js), `material` the land's (the country's), `base` the pack's
 * path without its ending. Returns { land, waters: [{ mesh, name }], extent: [x0, z0, x1, z1] } to add to the scene; nothing is added here.
 */
/** The seam at the mountain's foot as baked for this pack; null if the page has none. A binary that
 *  isn't its header's own, a seam made with another pack, or for another tile, is refused (and the land drawn on its 10 m corners). */
export async function loadSeam(base, pack) {
  const t = pack.header.tiles[0];
  const h = await fetch(`${base}.seam.json`).then((r) => (r.ok ? r.json() : null));
  if (!h) return null;
  const data = await fetch(`${base}.seam.bin`).then((r) => (r.ok ? r.arrayBuffer() : null));
  if (!data) throw new Error(`${base}.seam.bin isn't there`);
  if (h.tile?.x0 !== t.x0 || h.tile?.z0 !== t.z0 || h.tile?.cell !== t.cell) throw new Error("it was made for another tile");
  if (h.pack_sha256 !== pack.header.bin_sha256) throw new Error(`it was made with another pack (${String(h.pack_sha256).slice(0, 12)}, this pack is ${String(pack.header.bin_sha256).slice(0, 12)})`);
  if (h.bin_sha256 && globalThis.crypto?.subtle) {
    const got = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (got !== h.bin_sha256) throw new Error(`its binary isn't the one its header was made with (${got.slice(0, 12)}, header says ${h.bin_sha256.slice(0, 12)})`);
  }
  const per = (h.sub + 1) * (h.sub + 1);
  return { h, heights: new Float32Array(data, h.heights, h.cells.length * per), gap: new Float32Array(data, h.gap, h.cells.length * per) };
}

export async function buildLand(THREE, { water, material, base, frost = { value: 0 } }) {
  const pack = await loadPack(base);
  const drawn = new Uint8Array(await (await fetch(`${base}.drawn.u8`)).arrayBuffer());
  // the ice the world's frost lays on the lake, shown in the house's winter; none if the page has no answer
  const iceRaw = await fetch(`${base}.ice.u8`).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? new Uint8Array(b) : null)).catch(() => null);
  const t = pack.header.tiles[0], n = t.nx * t.nz;
  const bed = Float32Array.from(new Float32Array(pack.data, t.bed, n)), wid = Uint8Array.from(new Uint8Array(pack.data, t.water, n));   // copies: drawing changes a few
  const stone = await fetch(`${base}.stone.json`).then((r) => (r.ok ? r.json() : { stone: [] })).catch(() => ({ stone: [] }));
  const seam = await loadSeam(base, pack).catch((e) => { console.warn(`land: the seam at the mountain's foot isn't drawn finer: ${e.message}`); return null; });
  if (drawn.length !== n) throw new Error(`land: the drawn mask holds ${drawn.length} corners where the pack's tile has ${n}`);
  const X = (i) => t.x0 + i * t.cell, Z = (k) => t.z0 + k * t.cell, at = (i, k) => k * t.nx + i;
  // A skin along a beach is often narrower than a cell (under 0.4 m of water is 11 m of the Strand), so the corners along a shore
  // that crosses the cells slantwise come in and out of it in turn, and it drew as a dashed line. For drawing, each skinned corner
  // lends 0.7 of its ice to its neighbours, smoothed once: one band, about a cell wider than the world's answer, never in open water.
  const iceAt = iceRaw && iceRaw.length === n ? (() => {
    const grown = new Float32Array(n), out = new Float32Array(n);
    for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) {
      let v = iceRaw[at(i, k)];
      for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) { const ii = i + di, kk = k + dk; if (ii >= 0 && kk >= 0 && ii < t.nx && kk < t.nz) v = Math.max(v, 0.7 * iceRaw[at(ii, kk)]); }
      grown[at(i, k)] = v;
    }
    for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) {
      let v = 0, w = 0;
      for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= t.nx || kk >= t.nz) continue; const q = (2 - Math.abs(di)) * (2 - Math.abs(dk)); v += q * grown[at(ii, kk)]; w += q; }
      out[at(i, k)] = v / w;
    }
    return out;
  })() : null;
  const waters = pack.header.waters;

  // --- the land: every corner at the ground's own height, tucked under the page's own land where they meet ---
  const pos = new Float32Array(n * 3);
  for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) {
    const a = at(i, k);
    pos[a * 3] = X(i); pos[a * 3 + 1] = bed[a] - (drawn[a] ? TUCK_M : 0); pos[a * 3 + 2] = Z(k);
  }
  // a small water (the summit pound, 18 m round) is drawn from its own ring (fromRing below); the 10 m corners round it can't make its
  // bowl, and the toe's 13 m stood through its west side. For drawing only, the land within 6 m outside its ring stands just under its
  // level, so its edge is its own round one.
  // which waters the page draws itself (most of their corners are the page's own land): the garden's
  const seamOf = new Map((seam?.h.cells ?? []).map(([i, k], m) => [at(i, k), m]));
  const lowered = [];                                                   // the waters drawn from their rings, for the seam's own points below
  const pages = new Set();
  // (on the garden's land, not the mountain's: the mountain's model draws no water of its own, and the tarn and its leat lie on it)
  waters.forEach((w, n0) => { let c = 0, mine = 0; for (let q = 0; q < n; q++) if (wid[q] === n0 + 1) { c++; if (drawn[q] && drawn[q] !== 2) mine++; } if (c && mine > c / 2) pages.add(n0 + 1); });
  for (const [n0, w] of waters.entries()) {
    if (!byRing(w) || w.fills || pages.has(n0 + 1)) continue;
    { const rings = [w.outline, ...(w.parts ?? []).map((pp) => pp.outline)], xs = rings.flat().map((q) => q[0]), zs = rings.flat().map((q) => q[1]);
      lowered.push({ w, rings, box: [Math.min(...xs) - 6, Math.max(...xs) + 6, Math.min(...zs) - 6, Math.max(...zs) + 6] }); }
    for (const ring of [w.outline, ...(w.parts ?? []).map((p) => p.outline)]) {
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      const i0 = Math.max(0, Math.floor((Math.min(...xs) - 6 - t.x0) / t.cell)), i1 = Math.min(t.nx - 1, Math.ceil((Math.max(...xs) + 6 - t.x0) / t.cell));
      const k0 = Math.max(0, Math.floor((Math.min(...zs) - 6 - t.z0) / t.cell)), k1 = Math.min(t.nz - 1, Math.ceil((Math.max(...zs) + 6 - t.z0) / t.cell));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        const x = X(i), z = Z(k);
        if (!inRing(ring, x, z) && edgeDistance(ring, x, z) > 6) continue;
        const q = at(i, k); pos[q * 3 + 1] = Math.min(pos[q * 3 + 1], w.level - 0.3);
      }
      // a thin water (the tarn's leat, 1.5 m) can cross a cell with all four of its corners more than 6 m off, and the land drawn
      // across it stood over its water: every corner of every cell its ring passes through stands under it too
      if (thin(w)) for (let j = 0; j < ring.length; j++) {
        const [ax, az] = ring[j], [bx, bz] = ring[(j + 1) % ring.length], steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
        for (let m = 0; m <= steps; m++) {
          const ci = Math.floor((ax + ((bx - ax) * m) / steps - t.x0) / t.cell), ck = Math.floor((az + ((bz - az) * m) / steps - t.z0) / t.cell);
          if (ci < 0 || ck < 0 || ci >= t.nx - 1 || ck >= t.nz - 1 || seamOf.has(at(ci, ck))) continue;   // a seam cell is drawn every 2 m: the 6 m rule reaches it there
          for (const q of [at(ci, ck), at(ci + 1, ck), at(ci, ck + 1), at(ci + 1, ck + 1)]) pos[q * 3 + 1] = Math.min(pos[q * 3 + 1], w.level - 0.3);
        }
      }
    }
  }
  // A corner beside a stone face, on its water's side, that the pack calls dry: the quay's two ends lie on the 10 m lines z 580 and 1420,
  // so the corner 4 m in front of each end of its face is on the lake's own edge and read dry at the lake's level, and the triangle from
  // it to the land behind the quay stood 0.75 m over the water in front of the stone (from z 1412 to 1420; and a bank
  // over the sea gate's face). For drawing only, a dry corner within a cell of a stone ring, outside it, lower than its top, with a
  // water beside it, is that water's, at that water's bed.
  for (const sl of stone.stone ?? []) {
    if (sl.water == null) continue;
    const xs = sl.outline.map((q) => q[0]), zs = sl.outline.map((q) => q[1]);
    const i0 = Math.max(1, Math.floor((Math.min(...xs) - t.cell - t.x0) / t.cell)), i1 = Math.min(t.nx - 2, Math.ceil((Math.max(...xs) + t.cell - t.x0) / t.cell));
    const k0 = Math.max(1, Math.floor((Math.min(...zs) - t.cell - t.z0) / t.cell)), k1 = Math.min(t.nz - 2, Math.ceil((Math.max(...zs) + t.cell - t.z0) / t.cell));
    const turn = [];
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
      const a = at(i, k), x = X(i), z = Z(k);
      if (wid[a] || bed[a] >= sl.top || inRing(sl.outline, x, z) || edgeDistance(sl.outline, x, z) >= t.cell) continue;
      const wet = [at(i - 1, k), at(i + 1, k), at(i, k - 1), at(i, k + 1)].filter((q) => wid[q] && waters[wid[q] - 1].level === sl.water && !waters[wid[q] - 1].fills);
      if (wet.length) { const q = wet.reduce((m, q) => (bed[q] < bed[m] ? q : m)); turn.push([a, wid[q], bed[q]]); }
    }
    for (const [a, id, b] of turn) { wid[a] = id; bed[a] = b; pos[a * 3 + 1] = b; }
    // and inside it, where nobody sees the land (the slab is closed over it): a corner with water beside it goes down to that water's
    // bed, so the triangle from it to the water passes under the face, not out in front of it (the sea gate, 8 m across on 10 m
    // cells: land 1.15 m in front of its face). Not where dry land outside stands near its top: behind the quay's back
    // edge that would dig a trench.
    const sink = [];
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
      const a = at(i, k);
      if (!inRing(sl.outline, X(i), Z(k))) continue;
      let low = Infinity, held = false;
      for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) {
        const q = at(i + di, k + dk);
        if ((!di && !dk) || inRing(sl.outline, X(i + di), Z(k + dk))) continue;
        if (wid[q]) low = Math.min(low, bed[q]); else if (bed[q] > sl.top - 0.3) held = true;
      }
      if (low < Infinity && !held) sink.push([a, low]);
    }
    for (const [a, low] of sink) pos[a * 3 + 1] = Math.min(pos[a * 3 + 1], low);
  }
  const fills = (id) => id > 0 && waters[id - 1].fills;
  const index = [];
  /** Whether a 10 m cell is drawn from its own four corners: not the page's own, not open sea, not a seam cell drawn finer. */
  const chorded = (i, k) => {
    if (i < 0 || k < 0 || i >= t.nx - 1 || k >= t.nz - 1) return false;
    const c = [at(i, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1)];
    if (c.every((a) => drawn[a])) return false;                          // the page's own land
    if (c.every((a) => fills(wid[a]) && bed[a] < waters[wid[a] - 1].level - 1)) return false;   // open sea: its surface covers the floor
    return !seamOf.has(at(i, k));
  };
  for (let k = 0; k < t.nz - 1; k++) for (let i = 0; i < t.nx - 1; i++) {
    if (!chorded(i, k)) continue;
    const c = [at(i, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1)];
    index.push(c[0], c[2], c[1], c[1], c[2], c[3]);
  }
  // --- what lies on each corner: its cover, and how far it is from fresh water, salt water and the garden's own land ---
  const coverA = new Float32Array(n * 4), coverB = new Float32Array(n * 4), where = new Float32Array(n * 3);
  const coverOf = pack.header.covers.map((name) => (name === "water" ? COVERS.indexOf("sand") : Math.max(0, COVERS.indexOf(name))));
  const cov = new Uint8Array(pack.data, t.cover, n);
  for (let a = 0; a < n; a++) { const c = coverOf[cov[a]] ?? 0; (c < 4 ? coverA : coverB)[a * 4 + (c % 4)] = 1; }
  // each corner's cover shared a little with its neighbours (1 4 6 4 1, across and down), so an edge between two covers curves
  // as the ground does instead of stepping along the 10 m cells
  for (const arr of [coverA, coverB]) {
    const tmp = new Float32Array(arr.length), W5 = [1, 4, 6, 4, 1].map((w) => w / 16);
    for (const [di, dk, from, to] of [[1, 0, arr, tmp], [0, 1, tmp, arr]]) {
      for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let j = -2; j <= 2; j++) { const ii = Math.min(t.nx - 1, Math.max(0, i + j * di)), kk = Math.min(t.nz - 1, Math.max(0, k + j * dk)); v += W5[j + 2] * from[at(ii, kk) * 4 + c]; }
        to[at(i, k) * 4 + c] = v;
      }
    }
  }
  const fresh = distanceFrom((a) => wid[a] > 0 && !waters[wid[a] - 1].salt), salt = distanceFrom((a) => wid[a] > 0 && !!waters[wid[a] - 1].salt), mountain = distanceFrom((a) => drawn[a] === 2);   // 2: the mountain's own mesh
  for (let a = 0; a < n; a++) { where[a * 3] = fresh[a]; where[a * 3 + 1] = salt[a]; where[a * 3 + 2] = mountain[a]; }
  /** Metres from each corner to the nearest corner that `seed` holds (two passes over the grid, straight and diagonal steps). */
  function distanceFrom(seed) {
    const d = new Float32Array(n).fill(FAR_M), s1 = t.cell, s2 = t.cell * Math.SQRT2;
    for (let a = 0; a < n; a++) if (seed(a)) d[a] = 0;
    for (let k = 0; k < t.nz; k++) for (let i = 0; i < t.nx; i++) {
      const a = at(i, k); let v = d[a];
      if (i > 0) v = Math.min(v, d[a - 1] + s1);
      if (k > 0) { v = Math.min(v, d[a - t.nx] + s1); if (i > 0) v = Math.min(v, d[a - t.nx - 1] + s2); if (i < t.nx - 1) v = Math.min(v, d[a - t.nx + 1] + s2); }
      d[a] = v;
    }
    for (let k = t.nz - 1; k >= 0; k--) for (let i = t.nx - 1; i >= 0; i--) {
      const a = at(i, k); let v = d[a];
      if (i < t.nx - 1) v = Math.min(v, d[a + 1] + s1);
      if (k < t.nz - 1) { v = Math.min(v, d[a + t.nx] + s1); if (i < t.nx - 1) v = Math.min(v, d[a + t.nx + 1] + s2); if (i > 0) v = Math.min(v, d[a + t.nx - 1] + s2); }
      d[a] = v;
    }
    return d;
  }
  // --- the seam at the mountain's foot, drawn finer: each of its cells from the world's own ground every seam.h.step metres, tucked under
  // the mountain's model by how near the model stands to the ground there (none where it is a metre or more under, all of TUCK_M where it
  // is within 0.3 m), so the line where the two cross is a contour across the squares and not their steps (a tuck that was all or
  // nothing drew a 2 m comb); a small square the model stands over at all four points is left to the model. An
  // edge shared with a cell drawn from its four corners keeps that cell's straight edge, so nothing opens between them; what the waters
  // did to the corners for drawing is done again at each point, as the corners have it (within 6 m of a water's ring, under its level):
  // carried straight across a 10 m cell it tilted the land against the model's own leat channel in teeth every 10 m.
  // Points shared by two seam cells are one vertex, so the land's light runs smooth across them.
  const extra = { pos: [], a: [], b: [], w: [] }, seamPts = new Map(), seamEdged = new Set();
  if (seamOf.size) {
    const S = seam.h.sub, per = (S + 1) * (S + 1), shared = seamPts, rowW = (t.nx - 1) * S + 1;
    const lerp4 = (arr, size, c, u, v, out) => { for (let j = 0; j < size; j++) out.push(arr[c[0] * size + j] * (1 - u) * (1 - v) + arr[c[1] * size + j] * u * (1 - v) + arr[c[2] * size + j] * (1 - u) * v + arr[c[3] * size + j] * u * v); };
    for (const [cellA, m] of seamOf) {
      const i = cellA % t.nx, k = (cellA - i) / t.nx, c = [at(i, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1)];
      const y = c.map((a) => pos[a * 3 + 1]);
      const chord = (u, v) => (u + v <= 1 ? y[0] + (y[1] - y[0]) * u + (y[2] - y[0]) * v : y[3] + (y[2] - y[3]) * (1 - u) + (y[1] - y[3]) * (1 - v));
      const vtx = [], own = [];
      for (let sk = 0; sk <= S; sk++) for (let si = 0; si <= S; si++) {
        const q = m * per + sk * (S + 1) + si, u = si / S, v = sk / S;
        if ((si === 0 || si === S) && (sk === 0 || sk === S)) { const a = c[(sk ? 2 : 0) + (si ? 1 : 0)]; vtx.push(a); own.push(drawn[a]); continue; }
        const gq = seam.gap[q], tuck = Number.isNaN(gq) ? 0 : TUCK_M * Math.min(1, Math.max(0, (gq + 1.0) / 0.7));
        own.push(gq >= -0.3);
        const key = (k * S + sk) * rowW + i * S + si;
        if (shared.has(key)) { vtx.push(shared.get(key)); continue; }
        const edged = (sk === 0 && chorded(i, k - 1)) || (sk === S && chorded(i, k + 1)) || (si === 0 && chorded(i - 1, k)) || (si === S && chorded(i + 1, k));
        const px = X(i) + u * t.cell, pz = Z(k) + v * t.cell;
        let h = edged ? chord(u, v) : seam.heights[q] - tuck;
        if (!edged) for (const { w, rings, box } of lowered) {
          if (h <= w.level - 0.3 || px < box[0] || px > box[1] || pz < box[2] || pz > box[3]) continue;
          if (rings.some((ring) => inRing(ring, px, pz) || edgeDistance(ring, px, pz) <= 6)) h = w.level - 0.3;
        }
        const id = n + extra.pos.length / 3;
        extra.pos.push(px, h, pz);
        lerp4(coverA, 4, c, u, v, extra.a); lerp4(coverB, 4, c, u, v, extra.b); lerp4(where, 3, c, u, v, extra.w);
        shared.set(key, id); vtx.push(id); if (edged) seamEdged.add(id);
      }
      for (let sk = 0; sk < S; sk++) for (let si = 0; si < S; si++) {
        const p0 = sk * (S + 1) + si, sq = [p0, p0 + 1, p0 + S + 1, p0 + S + 2];
        if (sq.every((j) => own[j])) continue;                              // the model's own: it draws itself here
        index.push(vtx[sq[0]], vtx[sq[2]], vtx[sq[1]], vtx[sq[1]], vtx[sq[2]], vtx[sq[3]]);
      }
    }
  }
  // --- a thin water's bank, out to land that is its own again ---
  // The world's ground carries a thin water's channel (the leat's, 1.5 m wide and about 1 m deep in its 1 m hollow), and the land's
  // 2 m points fall in and out of it: 11.0 to 11.5 in turn within 1.5 m of the leat's edge, smooth from 2.5 m out. A triangle from a
  // point in the channel to one out of it can't lie smooth beside a ribbon that crosses the cells slantwise, and the bank's face, 1.5 m
  // wide, was cut by them in steps. So a thin water's bank goes out BANK_OUT_M, to the land there as drawn, and the land's
  // seam points under that standing over the bank go just under it (not the 10 m corners: a cell beside them keeps its straight edge).
  const plans = new Map();                                              // ring -> { out, banked, foot }: fromRing draws the bank from it
  const landAt = (x, z) => {                                            // the land as drawn, before the bank tucks it (the same diagonals)
    const fi = (x - t.x0) / t.cell, fk = (z - t.z0) / t.cell, i = Math.floor(fi), k = Math.floor(fk);
    if (i < 0 || k < 0 || i >= t.nx - 1 || k >= t.nz - 1) return NaN;
    let ys, u, v;
    if (seamOf.has(at(i, k))) {
      const S = seam.h.sub, rowW = (t.nx - 1) * S + 1, gi = Math.min(i * S + S - 1, Math.floor(fi * S)), gk = Math.min(k * S + S - 1, Math.floor(fk * S));
      const hAt = (a, b) => { if (a % S === 0 && b % S === 0) return pos[at(a / S, b / S) * 3 + 1]; const id = seamPts.get(b * rowW + a); return id === undefined ? NaN : extra.pos[(id - n) * 3 + 1]; };
      u = fi * S - gi; v = fk * S - gk; ys = [hAt(gi, gk), hAt(gi + 1, gk), hAt(gi, gk + 1), hAt(gi + 1, gk + 1)];
    } else { u = fi - i; v = fk - k; ys = [at(i, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1)].map((a) => pos[a * 3 + 1]); }
    return u + v <= 1 ? ys[0] + (ys[1] - ys[0]) * u + (ys[2] - ys[0]) * v : ys[3] + (ys[2] - ys[3]) * (1 - u) + (ys[1] - ys[3]) * (1 - v);
  };
  /** Whether the page's own land (the mountain's model, the garden's) is the ground at (x, z): a 10 m cell all of whose corners are the
   *  page's, or in a seam cell the model standing within a metre of the world's ground at the nearest point (where the seam tucks). */
  const modelNear = (x, z) => {
    const fi = (x - t.x0) / t.cell, fk = (z - t.z0) / t.cell, i = Math.floor(fi), k = Math.floor(fk);
    if (i < 0 || k < 0 || i >= t.nx - 1 || k >= t.nz - 1) return true;
    const m = seamOf.get(at(i, k));
    if (m === undefined) return [at(i, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1)].every((a) => drawn[a]);
    const S = seam.h.sub, si = Math.round((fi - i) * S), sk = Math.round((fk - k) * S), gq = seam.gap[m * (S + 1) * (S + 1) + sk * (S + 1) + si];
    return !Number.isNaN(gq) && gq >= -1.0;
  };
  const thinOnes = lowered.filter(({ w }) => thin(w));
  for (const { w, rings } of thinOnes) for (const ring of rings) {
    const plan = bankPlan(w, ring);
    // only where the land out there is no higher than the 0.3 m under the level the waters keep beside them, and is the land's own: where
    // the mountain's model is the ground, a bank 3 m out and 0.3 m down stood through the model's surface in lumps
    plan.foot = ring.map(([x, z], i) => {
      const fx = x + plan.out[i][0] * BANK_OUT_M, fz = z + plan.out[i][1] * BANK_OUT_M, y = landAt(fx, fz);
      return Number.isFinite(y) && y < w.level - 0.25 && !modelNear(fx, fz) ? y : NaN;
    });
    // and along the ring in stretches: an edge from a bank 3 m out on the land to one 1.5 m out under it stood out as a pale spike,
    // so a gap of up to 3 corners in a long stretch is long too (its foot from the two either side), a stretch of under 3 is short, and
    // where a stretch ends the bank comes back to the short one over 3 corners (no land is tucked there: it would be cut under the land)
    const N = ring.length, foot = plan.foot, isLong = (q) => Number.isFinite(foot[q]);
    if (foot.some((_, q) => isLong(q)) && !foot.every((_, q) => isLong(q))) {
      const start = foot.findIndex((_, q) => isLong(q) && !isLong((q + N - 1) % N));   // a corner where a long stretch begins
      const runs = []; let q = start;                                                  // [first, length, long] round the ring from there
      do { const lg = isLong(q); let len = 0; while (len < N && isLong((q + len) % N) === lg) len++; runs.push([q, len, lg]); q = (q + len) % N; } while (q !== start);
      for (const [first, len, lg] of runs) if (!lg && len <= 3) {
        const a = foot[(first + N - 1) % N], b = foot[(first + len) % N];
        for (let m = 0; m < len; m++) foot[(first + m) % N] = a + ((b - a) * (m + 1)) / (len + 1);
      }
      for (const [first, len, lg] of runs) if (lg && len < 3 && !isLong((first + N - 1) % N) && !isLong((first + len) % N)) for (let m = 0; m < len; m++) foot[(first + m) % N] = NaN;
    }
    plan.run = ring.map((_, q) => (isLong(q) ? BANK_OUT_M : SKIRT_RUN_M)); plan.low = ring.map((_, q) => (isLong(q) ? foot[q] : w.level - SKIRT_M));
    for (let q = 0; q < N; q++) if (isLong(q)) for (const dir of [1, -1]) for (let m = 1; m <= 3; m++) {
      const r = (q + dir * m + N * 4) % N; if (isLong(r)) break;
      const tt = 1 - m / 4; if ((plan.run[r] - SKIRT_RUN_M) / (BANK_OUT_M - SKIRT_RUN_M) >= tt) continue;
      plan.run[r] = SKIRT_RUN_M + (BANK_OUT_M - SKIRT_RUN_M) * tt; plan.low[r] = w.level - SKIRT_M + (foot[q] - (w.level - SKIRT_M)) * tt;
    }
    plans.set(ring, plan);
  }
  if (thinOnes.length) {
    const tucked = [];
    for (const id of seamPts.values()) {
      if (seamEdged.has(id)) continue;
      const o = (id - n) * 3, px = extra.pos[o], pz = extra.pos[o + 2];
      if (lowered.some(({ rings, box }) => px >= box[0] && px <= box[1] && pz >= box[2] && pz <= box[3] && rings.some((r) => inRing(r, px, pz)))) continue;
      let best = null;
      for (const { w, rings, box } of thinOnes) {
        if (px < box[0] - BANK_OUT_M || px > box[1] + BANK_OUT_M || pz < box[2] - BANK_OUT_M || pz > box[3] + BANK_OUT_M) continue;
        for (const ring of rings) { const e = nearestEdge(ring, px, pz); if (e.d < BANK_OUT_M && (!best || e.d < best.d)) best = { ...e, w, ring }; }
      }
      if (!best) continue;
      const plan = plans.get(best.ring);
      if (!plan.banked[best.i]) continue;                               // a water's mouth into another: no bank there to go under
      const foot = plan.foot[best.i] * (1 - best.u) + plan.foot[(best.i + 1) % best.ring.length] * best.u;
      if (!Number.isFinite(foot)) continue;                             // a short bank's edge (or half of one): the land there is its own, over it
      const bank = best.w.level + (foot - best.w.level) * (best.d / BANK_OUT_M);
      if (extra.pos[o + 1] > bank - 0.05) tucked.push([o + 1, bank - 0.05]);
    }
    for (const [o, y] of tucked) extra.pos[o] = y;
  }
  for (const [ring, plan] of plans) {
    const N = ring.length;
    // A long bank's outer lip, fitted to the land between its corners: drawn straight from one corner's foot to the next, it stood over
    // the land where the land dips between them (previously 12.2 cm open under the lip at the leat's head bend).
    // Every LIP_STEP_M along it the lip goes to the land there less LIP_UNDER_M, if that is lower; the land is read after the tuck above, so it is the land as drawn. A point depends only on where it is, so two edges meeting at a corner agree there.
    plan.lip = ring.map(([ax, az], i) => {
      const j = (i + 1) % N, [bx, bz] = ring[j];
      if (!plan.banked[i] || (plan.run[i] <= SKIRT_RUN_M && plan.run[j] <= SKIRT_RUN_M)) return null;
      const alx = ax + plan.out[i][0] * plan.run[i], alz = az + plan.out[i][1] * plan.run[i], blx = bx + plan.out[j][0] * plan.run[j], blz = bz + plan.out[j][1] * plan.run[j];
      const n = Math.max(1, Math.ceil(Math.hypot(blx - alx, blz - alz) / LIP_STEP_M));
      return Array.from({ length: n + 1 }, (_, m) => {
        const f = m / n, y = plan.low[i] + (plan.low[j] - plan.low[i]) * f, l = landAt(alx + (blx - alx) * f, alz + (blz - alz) * f);
        return [f, Number.isFinite(l) ? Math.min(y, l - LIP_UNDER_M) : y];
      });
    });
  }
  /** A ring's way out at each corner (the mean of its two edges' outsides) and which of its edges have a bank: none where the water
   *  goes on into another whose surface the bank would cut (the leat's mouth into the summit pound). */
  function bankPlan(w, ring) {
    const others = waters.filter((o) => o !== w && o.level > w.level - SKIRT_M).map((o) => { const rings = [o.outline, ...(o.parts ?? []).map((q) => q.outline)], xs = rings.flat().map((q) => q[0]), zs = rings.flat().map((q) => q[1]);
      return { rings, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] }; });
    const ccw = ring.reduce((s, [x, z], i) => { const [x2, z2] = ring[(i + 1) % ring.length]; return s + x * z2 - x2 * z; }, 0) > 0, N = ring.length, sg = ccw ? 1 : -1;
    // an edge (dx, dz) has (dz, -dx) on its outside when the ring's area in (x, z) is positive
    const out = ring.map((_, i) => {
      const [px, pz] = ring[(i + N - 1) % N], [x, z] = ring[i], [nx, nz] = ring[(i + 1) % N];
      const e1 = Math.hypot(x - px, z - pz) || 1, e2 = Math.hypot(nx - x, nz - z) || 1;
      const ox = sg * ((z - pz) / e1 + (nz - z) / e2), oz = sg * (-(x - px) / e1 - (nx - x) / e2), L = Math.hypot(ox, oz) || 1;
      return [ox / L, oz / L];
    });
    const banked = ring.map(([ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % N], el = Math.hypot(bx - ax, bz - az);
      if (!el) return false;
      const mx = (ax + bx) / 2 + (sg * (bz - az) / el) * 0.1, mz = (az + bz) / 2 - (sg * (bx - ax) / el) * 0.1;
      return !others.some(({ box, rings }) => mx >= box[0] && mx <= box[1] && mz >= box[2] && mz <= box[3] && rings.some((r) => inRing(r, mx, mz)));
    });
    return { ccw, out, banked, run: ring.map(() => SKIRT_RUN_M), low: ring.map(() => w.level - SKIRT_M) };
  }
  const grow = (arr, more) => { if (!more.length) return arr; const out = new Float32Array(arr.length + more.length); out.set(arr); out.set(more, arr.length); return out; };
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(grow(pos, extra.pos), 3));
  g.setAttribute("coverA", new THREE.BufferAttribute(grow(coverA, extra.a), 4)); g.setAttribute("coverB", new THREE.BufferAttribute(grow(coverB, extra.b), 4)); g.setAttribute("aWhere", new THREE.BufferAttribute(grow(where, extra.w), 3));
  g.setIndex(index.length > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
  g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere();
  const land = new THREE.Mesh(g, material);
  land.name = "world-land"; land.receiveShadow = true; land.castShadow = false;
  // --- the world's built stone (the quay, the sea gate: baked with the pack), as slabs from their own rings ---
  // On 10 m corners the quay's 2 m wall was a slope across a cell, a pale shore sliding into the lake. Its top is paved, a hair over the
  // land's own corners there so the two never flicker; its faces go down to the lowest bed along its edge, steep, so the land's look
  // reads them as rock; far from every water to that look, so neither is the shingle of a lake's margin.
  const masonry = stone.stone?.length ? faceMaterial(THREE) : null;
  for (const s of stone.stone ?? []) {
    const ring = s.outline.map(([x, z]) => new THREE.Vector2(x, z)), p = [];
    const ccw = ring.reduce((sum, v, i) => { const q = ring[(i + 1) % ring.length]; return sum + v.x * q.y - q.x * v.y; }, 0) > 0;
    const top = s.top + 0.03;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring, [])) {
      const [u, v, w] = [ring[a], ring[b], ring[c]];
      const up = (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x) < 0;   // facing up (x east, z south)
      for (const q of up ? [u, v, w] : [u, w, v]) p.push(q.x, top, q.y);
    }
    const sg = new THREE.BufferGeometry(), nv = p.length / 3, sa = new Float32Array(nv * 4), sb = new Float32Array(nv * 4), sw = new Float32Array(nv * 3).fill(FAR_M);
    for (let v = 0; v < nv; v++) sb[v * 4 + 2] = 1;                                       // paved
    sg.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    sg.setAttribute("coverA", new THREE.BufferAttribute(sa, 4)); sg.setAttribute("coverB", new THREE.BufferAttribute(sb, 4)); sg.setAttribute("aWhere", new THREE.BufferAttribute(sw, 3));
    sg.computeVertexNormals(); sg.computeBoundingBox(); sg.computeBoundingSphere();
    const slab = new THREE.Mesh(sg, material);
    slab.name = `world-stone:${s.name}`; slab.receiveShadow = true; slab.castShadow = true;
    // its faces are laid stone, not the ground's look (sampled by x and z, a vertical face ran in streaks): courses along each face,
    // metres along it and down from its top, and the water's mark on it
    const f = [], uv = [];
    let run = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], [u, v] = ccw ? [b, a] : [a, b], len = a.distanceTo(b);   // each face looking out of the ring
      const [r0, r1] = ccw ? [run + len, run] : [run, run + len];
      f.push(u.x, top, u.y, u.x, s.foot, u.y, v.x, top, v.y, v.x, top, v.y, u.x, s.foot, u.y, v.x, s.foot, v.y);
      uv.push(r0, top, r0, s.foot, r1, top, r1, top, r0, s.foot, r1, s.foot);
      run += len;
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.Float32BufferAttribute(f, 3)); fg.setAttribute("aMas", new THREE.Float32BufferAttribute(uv, 2));
    fg.setAttribute("aLine", new THREE.Float32BufferAttribute(new Float32Array(f.length / 3).fill(s.water ?? -1e3), 1));
    fg.computeVertexNormals(); fg.computeBoundingBox(); fg.computeBoundingSphere();
    const faces = new THREE.Mesh(fg, masonry);
    faces.name = `world-stone-faces:${s.name}`; faces.receiveShadow = true; faces.castShadow = true;
    slab.add(faces);
    land.add(slab);
  }

  // --- the waters the page doesn't already draw: one sheet each at its level, over every cell it touches ---
  const out = [];
  waters.forEach((w, n0) => {
    const id = n0 + 1;
    let corners = 0, mine = 0;
    for (let a = 0; a < n; a++) if (wid[a] === id) { corners++; if (drawn[a] && drawn[a] !== 2) mine++; }
    if (!corners || mine > corners / 2) return;                          // nothing here, or the page draws it (the garden's; 2 is the mountain's model)
    // a small water (the summit pound, 18 m round) is drawn from its own shore ring: on 10 m cells it came out a square
    if (byRing(w) && !w.fills) { out.push(fromRing(w, id)); return; }
    // fresh water the ground draws is all one water to the eye (the river's mouth runs into the lake at its level): the lake's kind,
    // its depth on every corner; salt water is the sea's (a boundary between two kinds followed the cells, blocky, at the Inflow)
    const kindName = w.salt ? KIND_OF.salt : KIND_OF.lake;
    const k = water.kind(kindName), byCorner = !!k.userData.water.kind.corner;
    const p = [], deeps = [], ice = [];
    for (let kk = 0; kk < t.nz - 1; kk++) for (let i = 0; i < t.nx - 1; i++) {
      const c = [[i, kk], [i + 1, kk], [i, kk + 1], [i + 1, kk + 1]];
      if (!c.some(([ci, ck]) => wid[at(ci, ck)] === id)) continue;
      // a cell two waters share is drawn once, for the one that holds more of its corners (the first of equals): the cut's salt water
      // seen through the lake at the sea gate came of drawing both
      const count = new Map(); for (const [ci, ck] of c) { const v = wid[at(ci, ck)]; if (v) count.set(v, (count.get(v) ?? 0) + 1); }
      const most = Math.max(...count.values()), owner = [...count.entries()].filter(([, v]) => v === most).map(([k]) => k).sort((a, b) => a - b)[0];
      if (owner !== id) continue;
      for (const q of [0, 2, 1, 1, 2, 3]) {
        const [ci, ck] = c[q], a = at(ci, ck), deep = Math.max(0, w.level - bed[a]);
        p.push(X(ci), w.level, Z(ck)); deeps.push(deep); ice.push(iceAt ? iceAt[a] : 0);
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    if (byCorner) {
      wg.setAttribute("cornerDepth", new THREE.Float32BufferAttribute(deeps, 1));   // the lake's kind reads its depth here
      wg.setAttribute("cornerWind", new THREE.Float32BufferAttribute(new Float32Array(deeps.length).fill(1), 1));   // the open wind until the air says
      wg.setAttribute("cornerIce", new THREE.Float32BufferAttribute(ice, 1));
      k.uniforms.uIceOn = frost;                                                     // the season's own switch, the land's frost
    }
    wg.computeBoundingBox(); wg.computeBoundingSphere();
    const mesh = new THREE.Mesh(wg, k);
    mesh.name = `world-water:${w.name}`; mesh.renderOrder = water.ORDER; mesh.receiveShadow = true;
    out.push({ mesh, name: w.name });
  });
  /** A small water as its own ring, triangulated, each corner at its depth over the ground's bed. */
  function fromRing(w, id) {
    const tris = [];
    for (const ring of [w.outline, ...(w.parts ?? []).map((q) => q.outline)]) {
      const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
      for (const tri of THREE.ShapeUtils.triangulateShape(contour, [])) tris.push(tri.map((i) => contour[i]));
    }
    const reader = readPack(pack.header, pack.data), k = water.kind(w.salt ? KIND_OF.salt : KIND_OF.lake), p = [], deeps = [];
    // one depth all over, read at its middle: a walled pound's bed is flat, and read at the ring it was the bank's
    const cx = w.outline.reduce((s, q) => s + q[0], 0) / w.outline.length, cz = w.outline.reduce((s, q) => s + q[1], 0) / w.outline.length;
    const mid = reader.bed(cx, cz), deep = Math.max(0.05, w.level - (Number.isFinite(mid) ? mid : w.level - 1));
    for (const t of tris) {
      const [a, b, c] = t;
      const order = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0 ? [a, b, c] : [a, c, b];   // facing up
      for (const v of order) { p.push(v.x, w.level, v.y); deeps.push(deep); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    if (k.userData.water.kind.corner) {
      wg.setAttribute("cornerDepth", new THREE.Float32BufferAttribute(deeps, 1));
      wg.setAttribute("cornerWind", new THREE.Float32BufferAttribute(new Float32Array(deeps.length).fill(1), 1));
      wg.setAttribute("cornerIce", new THREE.Float32BufferAttribute(new Float32Array(deeps.length), 1));
      k.uniforms.uIceOn = frost;
    }
    wg.computeBoundingBox(); wg.computeBoundingSphere();
    const mesh = new THREE.Mesh(wg, k);
    mesh.name = `world-water:${w.name}`; mesh.renderOrder = water.ORDER; mesh.receiveShadow = true;
    // A skirt down and out from the sheet's edge, drawn as the bank: the land within 6 m of the ring stands 0.3 m under the
    // level (so no triangle of it pokes through the sheet), and from the bank, low, one looked under the sheet's edge at the bed. Along
    // the leat that was the mountain's own dry channel, dark, in teeth every few metres (each dark pixel is the model's
    // channel inside the ring at 11.1 to 11.4, and the ray to it crosses the water's level 3.2 m out, over the lowered bank).
    // A thin water's bank goes out BANK_OUT_M to the land there where the land falls away (its plan, above); elsewhere, and every other
    // water's, SKIRT_RUN_M out and SKIRT_M down, under the land beside it.
    const sk = [];
    for (const ring of [w.outline, ...(w.parts ?? []).map((q) => q.outline)]) {
      // each corner's way out of the ring: the bank goes down that way, a slope, not a wall (a wall caught the low sun as a bright band)
      const { ccw, out, banked, run, low, lip } = plans.get(ring) ?? bankPlan(w, ring), N = ring.length;
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N, [ax, az] = ring[i], [bx, bz] = ring[j];
        // no bank where the water goes on into another whose surface it would cut: the leat's mouth into the summit pound drew one
        // across it, down through the pound's surface, a dry strip. (A water far below, the sea round the whole map, isn't.)
        if (!banked[i]) continue;
        const top = w.level, alx = ax + out[i][0] * run[i], alz = az + out[i][1] * run[i], blx = bx + out[j][0] * run[j], blz = bz + out[j][1] * run[j];
        // one strip of the bank, or one for each of its fitted lip's steps: the water's edge and the lip cut at the same fractions
        const fs = lip?.[i] ?? [[0, low[i]], [1, low[j]]];
        for (let m = 1; m < fs.length; m++) {
          const [f0, y0] = fs[m - 1], [f1, y1] = fs[m];
          const A = [ax + (bx - ax) * f0, top, az + (bz - az) * f0], B = [ax + (bx - ax) * f1, top, az + (bz - az) * f1];
          const Al = [alx + (blx - alx) * f0, y0, alz + (blz - alz) * f0], Bl = [alx + (blx - alx) * f1, y1, alz + (blz - alz) * f1];
          // (A, B, B low) faces out of the ring and up when the ring's area is positive; the other way round when it isn't
          for (const v of ccw ? [A, B, Bl, A, Bl, Al] : [A, Bl, B, A, Al, Bl]) sk.push(...v);
        }
      }
    }
    // drawn as the land there is drawn (its cover, how far the mountain and the sea are), at the fresh water's own edge
    const sa = [], sb = [], sw = [];
    for (let v = 0; v < sk.length; v += 3) {
      const fi = Math.min(t.nx - 1.001, Math.max(0, (sk[v] - t.x0) / t.cell)), fk = Math.min(t.nz - 1.001, Math.max(0, (sk[v + 2] - t.z0) / t.cell));
      const i = Math.floor(fi), kk = Math.floor(fk), u = fi - i, vv = fk - kk, c = [at(i, kk), at(i + 1, kk), at(i, kk + 1), at(i + 1, kk + 1)];
      const lerp = (arr, size, j) => arr[c[0] * size + j] * (1 - u) * (1 - vv) + arr[c[1] * size + j] * u * (1 - vv) + arr[c[2] * size + j] * (1 - u) * vv + arr[c[3] * size + j] * u * vv;
      for (let j = 0; j < 4; j++) { sa.push(lerp(coverA, 4, j)); sb.push(lerp(coverB, 4, j)); }
      sw.push(0, lerp(where, 3, 1), lerp(where, 3, 2));
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(sk, 3));
    sg.setAttribute("coverA", new THREE.Float32BufferAttribute(sa, 4)); sg.setAttribute("coverB", new THREE.Float32BufferAttribute(sb, 4)); sg.setAttribute("aWhere", new THREE.Float32BufferAttribute(sw, 3));
    sg.computeVertexNormals(); sg.computeBoundingSphere();
    // A thin water's bank shaded smooth along it: each of its triangles had its own flat normal, so the fitted lip's steps, each a
    // little steeper or gentler than the next, drew as stripes in a low sun. Every place two of its triangles share gets their
    // mean. (Other waters' banks are as they were.)
    if (thin(w)) {
      const P = sg.attributes.position, Nn = sg.attributes.normal, sum = new Map(), key = (q) => `${P.getX(q).toFixed(3)},${P.getY(q).toFixed(3)},${P.getZ(q).toFixed(3)}`;
      for (let q = 0; q < P.count; q++) { const k = key(q), m = sum.get(k) ?? [0, 0, 0]; m[0] += Nn.getX(q); m[1] += Nn.getY(q); m[2] += Nn.getZ(q); sum.set(k, m); }
      for (let q = 0; q < P.count; q++) { const [x, y, z] = sum.get(key(q)), L = Math.hypot(x, y, z) || 1; Nn.setXYZ(q, x / L, y / L, z / L); }
      Nn.needsUpdate = true;
    }
    const skirt = new THREE.Mesh(sg, material);
    skirt.name = `world-water-skirt:${w.name}`; skirt.receiveShadow = true; mesh.add(skirt);
    return { mesh, name: w.name, id };
  }
  /**
   * The world's wind over its waters (the air kind's sheet, engine/src/world/kinds/air.ts): each corner of a water that reads its own
   * wind gets the speed there as a share of the open wind over that water (the strongest tenth of its corners), so its waves and ripples
   * lie down in a hill's lee and stand up out in the open. No sheet, or one that isn't known: every corner has the open wind again.
   */
  function setWind(sheet) {
    const speed = sheet && sheet.speed_dm_s ? Uint8Array.from(atob(sheet.speed_dm_s), (c) => c.charCodeAt(0)) : null;
    const at = (x, z) => {
      const i = Math.round((x - sheet.x0) / sheet.cell), k = Math.round((z - sheet.z0) / sheet.cell);
      if (i < 0 || k < 0 || i >= sheet.nx || k >= sheet.nz) return null;
      const b = speed[k * sheet.nx + i];
      return b === 255 ? null : b / 10;                              // 255 is no answer (air.ts NO_ANSWER): not a calm
    };
    for (const { mesh } of out) {
      const g = mesh.geometry, wind = g.getAttribute("cornerWind");
      if (!wind) continue;
      const pos = g.getAttribute("position"), here = new Float32Array(pos.count);
      for (let v = 0; v < pos.count; v++) here[v] = speed ? at(pos.getX(v), pos.getZ(v)) ?? NaN : NaN;
      const known = Array.from(here).filter(Number.isFinite).sort((a, b) => a - b), open = known.length ? Math.max(0.5, known[Math.floor(known.length * 0.9)]) : 0;
      for (let v = 0; v < pos.count; v++) wind.setX(v, open && Number.isFinite(here[v]) ? here[v] / open : 1);
      wind.needsUpdate = true;
    }
  }
  return { land, waters: out, setWind, levels: Object.fromEntries(waters.map((w) => [w.name, w.level])), extent: [t.x0, t.z0, t.x0 + (t.nx - 1) * t.cell, t.z0 + (t.nz - 1) * t.cell] };
}
