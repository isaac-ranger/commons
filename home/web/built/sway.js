// Plants that move with the wind: the trees, the brush, the grass and the stream's reeds, bent by the page's one wind (wind.js).
//
// Nothing is built again and nothing is moved in the bake. Each plant is the baked one, found by the name the house gave it; its
// shader is given the wind, and the plant bends by it where it stands. What a plant needs to know about itself to bend well (how
// high each part is above its foot, how far out from the stem, which bits are single leaves) is read off its own shape once, when
// the piece loads.
//
// The amounts follow the Beaufort scale's own words for what wind does on land, so a wind looks like itself and no more:
//   force 2 (4 to 6 kn)    leaves rustle
//   force 3 (7 to 10 kn)   leaves and small twigs in constant motion
//   force 4 (11 to 16 kn)  small branches move
//   force 5 (17 to 21 kn)  small trees in leaf begin to sway
//   force 6 (22 to 27 kn)  large branches in motion
//   force 7 (28 to 33 kn)  whole trees in motion
import * as THREE from "./vendor/three.module.min.js";
import { WIND_GLSL, lattice } from "./wind-field.js";

/**
 * How each kind of plant answers the wind.
 *   lean   how easily the whole plant leans: how far its top travels, as a share of its height, per (m/s) squared. Up the plant
 *          it grows with the square of the height, as a pole's bend does, so the top travels and the foot not at all.
 *   bough  how far a branch's end swings: metres per metre out from the stem, per (m/s) squared
 *   leaf   how far a single leaf turns on its stalk at most, in radians; a leafy mass shivers by a part of it
 *   reach  the share of the wind that gets to a plant of this kind: grass lies in the lee of everything
 *   rate   its own sway, in turns a second for a plant one metre tall (a taller one is slower, by the root of its height);
 *          `fixed` gives one rate whatever the height
 *   swing  how much of the lean comes and goes at that rate
 *   shine  how much lighter it shows when bent over, as grass does when the wind lays it down
 *   leaves true when the model is a trunk with leaves as loose pieces around it: each loose piece then turns as one leaf
 */
const PLAN = {
  broadleaf: { lean: 4e-4, bough: 6e-4, leaf: 0.6, reach: 0.9, rate: 1.2, swing: 0.35, shine: 0, leaves: true },
  conifer: { lean: 3.2e-4, bough: 3.5e-4, leaf: 0.35, reach: 1, rate: 1.1, swing: 0.3, shine: 0 },
  // A built conifer is two meshes, a stem and its tiers of boughs. They must lean as one, so neither has a sway of its own and
  // both lean as a tree of STANDING_M would, whatever each mesh's own height.
  tiers: { lean: 3.2e-4, bough: 3.5e-4, leaf: 0.3, reach: 1, fixed: 0.4, swing: 0, shine: 0 },
  stem: { lean: 3.2e-4, bough: 0, leaf: 0, reach: 1, fixed: 0.4, swing: 0, shine: 0 },
  brush: { lean: 2e-3, bough: 8e-4, leaf: 0.5, reach: 0.5, rate: 1.2, swing: 0.4, shine: 0.1 },
  grass: { lean: 0.12, bough: 0, leaf: 0, reach: 0.3, rate: 1.2, swing: 0.5, shine: 0.3 },
  meadow: { lean: 0.07, bough: 0, leaf: 0, reach: 0.4, rate: 1.2, swing: 0.5, shine: 0.35 },
  reeds: { lean: 0.06, bough: 0, leaf: 0, reach: 0.45, rate: 1.3, swing: 0.5, shine: 0.2 },
  fern: { lean: 0.02, bough: 0.02, leaf: 0.5, reach: 0.3, rate: 1.4, swing: 0.4, shine: 0.1 },
};
/** The height, in metres, a two-mesh conifer is taken to stand for its lean. */
const STANDING_M = 9;
/** A loose piece of a tree with no more corners than this is one leaf; a bigger one is a leafy mass. */
const LEAF_MOST = 36;
/**
 * A tree stands on the ground. The November 18 bake planted 19 of the grounds' maples by the middle of their trunks, so their
 * feet hang up to 3.5 m over the lawn; the scene was corrected on November 20 to seat each model by its mesh's bottom,
 * and a bake made since has them right. Until the page is given such a bake, the
 * same rule is kept here: a tree whose foot hangs more than HANGS_M above what is under it is set down where it stands, its foot
 * ROOTED_M into the ground, as the corrected scene has it. A tree already on the ground is not touched, so a good bake passes through.
 * One hanging further than FAR_M is left alone: that is no planting slip, and nothing here knows what it is.
 */
const HANGS_M = 0.15, ROOTED_M = 0.02, FAR_M = 6;
/** The kinds that are one whole tree in one mesh, and so can be set down by themselves. (A built conifer is two, and stands right.) */
const WHOLE_TREES = new Set(["broadleaf", "conifer"]);
/** The pieces of the bake that stand in the open air. A room is its keeper's own weather. */
const OPEN_AIR = /^(grounds|glade|shell-\d+)$/;
/** Plants by the names the house gave them. A plant with no name of its own is known by sharing its shape with one that has. */
const NAMED = [
  [/(^|\/)autumn_tree\d*(\/|$)/, "broadleaf"], [/(Rim|Path)Maple|Roost(Alder|Oak)|Sycamore|(?:grounds_autumn|spring|summer|winter)_maple|GladeMaple|RiverTreeNear/, "broadleaf"],
  [/(^|\/)(Pines|ChosenPine\d*|pine\d*|grounds_fir\d*|monterey_pine\d*|GladeFir\d*|FieldReturnConifer)(\/|$)/, "conifer"],
  [/WestHillConifers_?\d*$/, "conifer"],
  [/Meadow(Grass|Yarrow)_?\d*$/, "meadow"], [/RiparianReeds_?\d*$/, "reeds"], [/RiparianFerns_?\d*$/, "streamfern"],
];

const pathOf = (o) => { const p = []; for (let n = o; n; n = n.parent) p.unshift(n.name); return p.join("/"); };
const linear = (hex) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

/** Read a plant's shape once: for every corner, its height above the foot, its distance out from the stem, what it is and a phase. */
function measure(g, plan) {
  if (g.attributes.aSway) return;
  const pos = g.attributes.position, n = pos.count;
  g.computeBoundingBox();
  const floor = g.boundingBox.min.y, tall = Math.max(1e-6, g.boundingBox.max.y - floor);
  // where the stem stands: the middle of the plant's lowest slice
  let ax = 0, az = 0, low = 0;
  for (let i = 0; i < n; i++) if (pos.getY(i) <= floor + 0.06 * tall) { ax += pos.getX(i); az += pos.getZ(i); low++; }
  ax /= low; az /= low;
  const sway = new Float32Array(n * 4), pivot = new Float32Array(n * 3), out = (i) => Math.hypot(pos.getX(i) - ax, pos.getZ(i) - az);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), r = out(i);
    // a phase that runs smoothly round the stem and up it, so neighbours on one skin keep nearly the same time
    const round = Math.atan2(z - az, x - ax) / (2 * Math.PI);
    sway.set([y - floor, r, plan.leaf > 0 ? 0.5 * Math.min(1, r / (0.12 * tall)) : 0, (((round * 2 + (y - floor) / tall * 1.3) % 1) + 1) % 1], i * 4);
    pivot.set([x, y, z], i * 3);
  }
  if (plan.leaves) {
    // The model's islands: corners joined by a triangle, or sitting on one another across a seam, are one piece.
    const par = new Int32Array(n).map((_, i) => i), find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    const at = new Map();
    for (let i = 0; i < n; i++) { const k = `${Math.round(pos.getX(i) * 4000)},${Math.round(pos.getY(i) * 4000)},${Math.round(pos.getZ(i) * 4000)}`, j = at.get(k); if (j === undefined) at.set(k, i); else par[find(i)] = find(j); }
    const idx = g.index?.array, tris = (idx ? idx.length : n) / 3;
    for (let t = 0; t < tris; t++) { const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2; par[find(a)] = find(b); par[find(c)] = find(b); }
    const isles = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i); let s = isles.get(r); if (!s) isles.set(r, s = { n: 0, x: 0, y: 0, z: 0, lo: Infinity, hi: -Infinity, id: isles.size });
      const y = pos.getY(i); s.n++; s.x += pos.getX(i); s.y += y; s.z += pos.getZ(i); s.lo = Math.min(s.lo, y); s.hi = Math.max(s.hi, y);
    }
    // the trunk is the piece that stands on the ground and climbs furthest
    let trunk = null;
    for (const s of isles.values()) { s.x /= s.n; s.y /= s.n; s.z /= s.n; if (s.lo <= floor + 0.08 * tall && (!trunk || s.hi - s.lo > trunk.hi - trunk.lo)) trunk = s; }
    if (isles.size > 1) for (let i = 0; i < n; i++) {
      const s = isles.get(find(i)); if (s === trunk) { sway[i * 4 + 2] = 0; continue; }
      const leaf = s.n <= LEAF_MOST;
      sway[i * 4 + 1] = Math.hypot(s.x - ax, s.z - az);         // a loose piece swings by where its middle is: it moves whole
      sway[i * 4 + 2] = leaf ? 1 : 0.5; sway[i * 4 + 3] = lattice(s.id, 7);
      if (leaf) { sway[i * 4] = s.y - floor; pivot.set([s.x, s.y, s.z], i * 3); }
    }
  }
  g.setAttribute("aSway", new THREE.BufferAttribute(sway, 4)); g.setAttribute("aPivot", new THREE.BufferAttribute(pivot, 3));
  g.userData.plantTall = tall; g.userData.plantFoot = [ax, floor, az];     // the model's own foot: the middle of its lowest slice
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 aSway;   // x: height above the plant's foot, y: distance out from its stem (the model's own units); z: 0 wood, 0.5 a leafy mass, 1 a single leaf; w: a phase, 0 to 1
attribute vec3 aPivot;  // the middle of the leaf this corner belongs to (its own place, when it belongs to none)
uniform vec4 uPlantA;   // lean, bough, leaf, reach (sway.js PLAN)
uniform vec4 uPlantB;   // x: sway rate (above 0: for a plant one metre tall; below: fixed), y: shine, z: the model's height, w: swing
varying float vWindLean;
varying vec3 vPlantAt;  // x, y: the model's own picture place; z: how far up the plant, 0 to 1
varying float vPlantOwn;
${WIND_GLSL}
vec3 windRot(vec3 v, vec3 k, float a) { float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
`;
// Before the normal is used: the wind where this plant stands, and each leaf's own small turn on its stalk.
const VERTEX_LEAF = /* glsl */ `
mat4 wM = modelMatrix;
#ifdef USE_INSTANCING
  wM = modelMatrix * instanceMatrix;
#endif
vec3 wFoot = wM[3].xyz;
float wSy = length(wM[1].xyz), wSx = length(wM[0].xyz);
float wU = windSpeed(wFoot.xz) * uPlantA.w;
float wOwn = windLattice(ivec2(floor(wFoot.xz * 2.7)));                       // this plant's own number, so no two keep time
float wPh = aSway.w * 6.2831853;
float wLeaf = step(0.75, aSway.z), wMass = step(0.25, aSway.z) * (1.0 - wLeaf);
float wStir = 1.0 - exp(-max(wU - 1.0, 0.0) / 3.5);                            // nothing under two knots, nearly all of it in a gale
float wTake = 0.55 + 0.45 * sin(windTurn(0.19 + 0.2 * wOwn) + wPh * 5.0);     // leaves take turns
float wAng = wLeaf * uPlantA.z * wStir * wTake * sin(windTurn(2.3 + 2.4 * fract(aSway.w * 7.0)) + wPh * 3.0);
vec3 wAxis = normalize(vec3(cos(wPh * 2.0), 0.35, sin(wPh * 2.0)));
objectNormal = windRot(objectNormal, wAxis, wAng);
`;
// The leaf turned about its own middle, and a leafy mass shivering along its skin.
const VERTEX_TURN = /* glsl */ `
transformed = aPivot + windRot(transformed - aPivot, wAxis, wAng);
// (two beats that never fall in step, so the shiver comes and goes over the mass; a couple of centimetres at most, whatever the plant's size)
float wShiver = sin(windTurn(2.9) + dot(position, vec3(61.0, 43.0, 53.0)) + wOwn * 6.2831853) * sin(windTurn(0.83) + dot(position, vec3(13.0, 29.0, 17.0)) + wOwn * 3.0);
transformed += objectNormal * (wMass * uPlantA.z * 0.02 * wStir * wShiver / max(wSy, 0.001));
vPlantAt = vec3(uv, aSway.x / max(uPlantB.z, 0.0001)); vPlantOwn = wOwn;
`;
// In place of three's own projection: the plant set in the world, then leaned downwind as a pole leans, its boughs swinging.
const VERTEX_LEAN = /* glsl */ `
vec4 wPos = wM * vec4(transformed, 1.0);
float wY = max(aSway.x, 0.0) * wSy, wR = aSway.y * wSx, wTall = max(uPlantB.z * wSy, 0.05);
float wRate = uPlantB.x > 0.0 ? uPlantB.x / sqrt(wTall) : -uPlantB.x, wStands = uPlantB.x > 0.0 ? wTall : ${STANDING_M.toFixed(1)};
float wLean = min(uPlantA.x * wU * wU * wY * wY / wStands * (1.0 + uPlantB.w * windSway(wRate, wOwn * 6.2831853)), 0.85 * wY);
float wBough = uPlantA.y * wU * wU * wR, wBoughRate = clamp(wRate * 1.6, 0.4, 1.8);
vec3 wOff = vec3(uWindDir.x, 0.0, uWindDir.y) * (wLean + wBough * windSway(wBoughRate, wPh * 4.0 + wOwn * 6.2831853));
wOff.y += sqrt(max(wY * wY - wLean * wLean, 0.0)) - wY + 0.6 * wBough * windSway(wBoughRate * 0.87, wPh * 3.0 + wOwn * 4.0 + 1.3);   // what leans keeps its length, so its top comes down a little
wPos.xyz += wOff;
vWindLean = wLean / max(wY, 0.05);
vec4 mvPosition = viewMatrix * wPos;
gl_Position = projectionMatrix * mvPosition;
`;
const VERTEX_WORLD = /* glsl */ `
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  worldPosition.xyz += wOff;
#endif
`;

/** The stream's reeds and ferns lost their colours in the bake (they were Godot shaders). Their look, as watercourse.gd draws them. */
const REED_TIPS = ["#5b6e3a", "#7a6836", "#4a6234", "#8c723c", "#647038"], FERN_TIPS = ["#3d5e2a", "#4d6b2f", "#355424", "#5a6e32"];
const pick = (list) => `${list.map((c, i) => `wOwn5 < ${((i + 1) / list.length).toFixed(3)} ? ${linear(c)} : `).join("")}${linear(list[0])}`;
const LOOKS = {
  reeds: /* glsl */ `
    float wOwn5 = fract(vPlantOwn * 5.0);
    diffuseColor.rgb = mix(vec3(0.16, 0.24, 0.13), ${pick(REED_TIPS)}, smoothstep(0.15, 0.92, vPlantAt.z));`,
  streamfern: /* glsl */ `
    float wOwn5 = fract(vPlantOwn * 5.0), wFx = abs(vPlantAt.x * 2.0 - 1.0), wFy = vPlantAt.y;
    float wEnvelope = sin(clamp(wFy * 1.05, 0.08, 0.98) * 3.14159265), wPinna = 0.55 + 0.45 * cos(wFy * 52.0 - wFx * 6.0);
    if (wFx > wEnvelope * wPinna && wFx >= 0.08) discard;      // the frond's toothed outline
    diffuseColor.rgb = mix(vec3(0.14, 0.25, 0.11), ${pick(FERN_TIPS)}, smoothstep(0.1, 0.9, wFy)) * (0.85 + 0.15 * (1.0 - wFx));`,
};

/** `land`: the meshes of land there are so far. `landUnder(x, z)`: only the parts of them that a line down at a spot could meet, from whoever keeps them filed. */
export function createSway(wind, kit, land = [], landUnder = () => land) {
  const made = new Map(), bare = { reeds: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.78, metalness: 0, side: THREE.DoubleSide }),
    streamfern: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.72, metalness: 0, side: THREE.DoubleSide }) };
  const dressed = new Map([[kit.conifer, "tiers"], [kit.trunk, "stem"], [kit.coniferTinted, "tiers"], [kit.brush, "brush"], [kit.grass, "grass"], [kit.fern, "fern"]]);

  /** The same material, moving with the wind as a plant of this kind and shape does. */
  function windy(source, g, kind) {
    const key = `${source.uuid}/${g.uuid}/${kind}`; let m = made.get(key); if (m) return m;
    const plan = PLAN[kind === "streamfern" ? "fern" : kind], look = LOOKS[kind] ?? "", before = Object.hasOwn(source, "onBeforeCompile") ? source.onBeforeCompile : null;
    m = source.clone(); m.clippingPlanes = null;       // the house's own cut is given to every material after this pass; a copied one would never move
    const a = { value: new THREE.Vector4(plan.lean, plan.bough, plan.leaf, plan.reach) }, b = { value: new THREE.Vector4(plan.fixed ? -plan.fixed : plan.rate, plan.shine, g.userData.plantTall, plan.swing) };
    m.customProgramCacheKey = () => `plant:${kind in LOOKS ? kind : "any"}:${before ? source.uuid : ""}`;
    m.onBeforeCompile = (s, r) => {
      before?.(s, r);
      Object.assign(s.uniforms, wind.uniforms, { uPlantA: a, uPlantB: b });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${VERTEX_HEAD}`)
        .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${VERTEX_LEAF}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX_TURN}`)
        .replace("#include <project_vertex>", VERTEX_LEAN)
        .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>\n${VERTEX_WORLD}`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec4 uPlantB; varying float vWindLean; varying vec3 vPlantAt; varying float vPlantOwn;")
        .replace("#include <color_fragment>", `#include <color_fragment>${look}\n      diffuseColor.rgb *= 1.0 + uPlantB.y * min(vWindLean, 1.0);`);
    };
    made.set(key, m); return m;
  }

  /** Set down the trees of one piece that hang in the air (see HANGS_M). `trees` are still their own meshes, each with its own place. */
  const down = new THREE.Raycaster(), foot = new THREE.Vector3(), at = new THREE.Vector3(), DOWN = new THREE.Vector3(0, -1, 0);
  function seat(root, trees) {
    if (!trees.length) return 0;
    root.updateMatrixWorld(true);
    // what a tree could stand on: the land, and anything of this piece that isn't itself a plant
    const under = new Set(land);
    root.traverse((o) => { if (!o.isMesh || o.userData.plant) return; for (let p = o; p; p = p.parent) if (!p.visible) return; under.add(o); });
    const ground = [...under]; let seated = 0;
    for (const tree of trees) {
      foot.fromArray(tree.geometry.userData.plantFoot).applyMatrix4(tree.matrixWorld);
      down.set(at.set(foot.x, foot.y + 0.3, foot.z), DOWN);
      const lawn = down.intersectObjects(landUnder(foot.x, foot.z), false)[0];
      if (lawn && foot.y - lawn.point.y <= HANGS_M) continue;                        // on the land already, as nearly every tree is: no need to look further
      const hit = down.intersectObjects(ground, false)[0]; if (!hit) continue;       // nothing under it that the page has yet: left as it was baked
      const hangs = foot.y - hit.point.y; if (hangs <= HANGS_M || hangs > FAR_M) continue;   // standing on something that isn't the land (a bank, a stone), or too far up to be a slip
      tree.getWorldPosition(at); at.y -= hangs + ROOTED_M; tree.parent.worldToLocal(at); tree.position.copy(at); tree.updateMatrixWorld(true);
      tree.userData.seated = hangs; seated++;
    }
    return seated;
  }

  /** Find the plants in one loaded piece and give them the wind. Returns how many of each kind it found. */
  function attach(root, piece) {
    const found = {};
    if (!OPEN_AIR.test(piece?.id ?? root.name)) return found;
    const kinds = new Map(), meshes = [];
    root.traverse((o) => {
      if (!o.isMesh || Array.isArray(o.material) || !o.material || !o.visible) return;
      meshes.push(o);
      const p = pathOf(o), kind = dressed.get(o.material) ?? NAMED.find(([r]) => r.test(p))?.[1];
      if (kind && !kinds.has(o.geometry)) kinds.set(o.geometry, kind);
    });
    for (const o of meshes) {
      const kind = kinds.get(o.geometry); if (!kind || !o.geometry.attributes.position) continue;
      measure(o.geometry, PLAN[kind === "streamfern" ? "fern" : kind]);   // a stream fern moves as any fern does; only its colours are its own
      o.material = windy(bare[kind] ?? o.material, o.geometry, kind);
      o.userData.keep = true; o.userData.plant = kind;          // never joined into one still mesh: it has to know where it stands
      found[kind] = (found[kind] ?? 0) + 1;
    }
    const seated = seat(root, meshes.filter((o) => WHOLE_TREES.has(o.userData.plant)));
    if (seated) found.seated = seated;
    return found;
  }
  return { attach, PLAN };
}
