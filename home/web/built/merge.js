// Fewer draws. The bake keeps every board, slate and stone as its own mesh (ten thousand of them), and a graphics card is slowed far
// more by how many things it is asked to draw than by how many triangles they hold. Nothing in the house moves, so within each piece
// every mesh that shares a material is joined into one, in place. What it looks like does not change at all.
import * as THREE from "./vendor/three.module.min.js";
import { mergeGeometries } from "./vendor/utils/BufferGeometryUtils.js";

/** Two materials that would draw the same thing: the exporter writes one for every surface, so most of the house's are twins. */
const tex = (t) => (t ? [t.source?.uuid, t.repeat.x, t.repeat.y, t.offset.x, t.offset.y, t.wrapS, t.wrapT, t.channel].join("/") : "-");
const ids = new WeakMap(); let next = 0;
function same(mat) {
  if (!mat.isMeshStandardMaterial || mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) { if (!ids.has(mat)) ids.set(mat, "own" + next++); return ids.get(mat); }   // made here (lawn, water, slate): only itself
  return [mat.type, mat.color.getHexString(), tex(mat.map), tex(mat.normalMap), tex(mat.roughnessMap), tex(mat.metalnessMap), tex(mat.aoMap), tex(mat.emissiveMap), mat.emissive.getHexString(), mat.emissiveIntensity,
    mat.roughness, mat.metalness, mat.side, mat.alphaTest, mat.vertexColors, mat.flatShading, mat.normalScale?.x, mat.envMapIntensity, mat.clippingPlanes ? "c" : "-"].join("|");
}

/**
 * Painted surfaces. A good half of what is left after the twins are joined is plain paint: no picture on it, no glow, only a colour
 * and how rough or metal it is, and a material of its own for each shade (a shelf of books is forty). Those numbers can ride on the
 * corners instead of on the material: then every painted thing in a piece is one mesh with one material, and it looks exactly as
 * it did, because each corner still carries its own surface's colour, roughness and metalness.
 */
const isPaint = (m) => m.type === "MeshStandardMaterial" && m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile && !m.map && !m.normalMap && !m.roughnessMap && !m.metalnessMap
  && !m.aoMap && !m.emissiveMap && !m.alphaMap && !m.envMap && !m.lightMap && !m.bumpMap && !m.displacementMap && !(m.emissive.getHex() && m.emissiveIntensity > 0) && m.opacity === 1 && !m.wireframe;
const paintKey = (m) => ["paint", m.side, m.alphaTest, m.flatShading, m.envMapIntensity, m.depthWrite, m.depthTest, m.polygonOffset, m.fog, m.toneMapped, m.clippingPlanes ? "c" : "-"].join("|");
const paints = new Map();
/** The one material for every painted surface of a kind: white, so the corners' own colour is the colour, and their own roughness and metalness the shine. */
function paintFor(like) {
  const key = paintKey(like); let m = paints.get(key); if (m) return m;
  m = new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: 1, metalness: 1, side: like.side, alphaTest: like.alphaTest, flatShading: like.flatShading, envMapIntensity: like.envMapIntensity,
    depthWrite: like.depthWrite, depthTest: like.depthTest, fog: like.fog, toneMapped: like.toneMapped });
  m.name = "paint"; m.clippingPlanes = like.clippingPlanes; m.clipIntersection = like.clipIntersection;      // the house's own cut, the very planes, so it still moves
  m.customProgramCacheKey = () => "joined-paint";
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 aShine; varying vec2 vShine;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvShine = aShine;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vShine;")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor *= vShine.x;").replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= vShine.y;");
  };
  paints.set(key, m); return m;
}
/** A painted mesh's geometry with its material's colour and shine written onto every corner (times any colour the corners already had). */
function painted(g, m) {
  const n = g.attributes.position.count, had = m.vertexColors ? g.attributes.color : null, color = new Float32Array(n * 3), shine = new Float32Array(n * 2), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    if (had) c.fromBufferAttribute(had, i).multiply(m.color); else c.copy(m.color);
    color.set([c.r, c.g, c.b], i * 3); shine.set([m.roughness, m.metalness], i * 2);
  }
  g.setAttribute("color", new THREE.BufferAttribute(color, 3)); g.setAttribute("aShine", new THREE.BufferAttribute(shine, 2));
  return g;
}

/** Take out what draws nothing: the bake's empty nodes, left behind once their meshes were joined, and its lights, which the page never lights. Walking them costs a frame real time. */
export function pruneEmpty(root) {
  let gone = 0;
  const walk = (o) => {
    for (const c of [...o.children]) walk(c);
    if (o !== root && o.children.length === 0 && ((o.isLight && !o.visible) || !(o.isMesh || o.isLine || o.isPoints || o.isSprite || o.isLight || o.isCamera))) { o.removeFromParent(); gone++; }
  };
  walk(root);
  return gone;
}

export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), buckets = new Map();
  let emptySlots = 0;
  root.traverse((m) => {
    if (!m.isMesh || m.isInstancedMesh || m.isSkinnedMesh || m.children.length || !m.material || Array.isArray(m.material) || m.material.transparent || m.userData.keep) return;
    for (let p = m; p; p = p.parent) if (!p.visible) return;
    // Skipped MultiMesh slots in the Glade's leaf litter have zero scale in the exported bake.
    // Keep their nodes and skip the empty color and shadow draws for older bakes.
    // Remove this guard when the next Glade bake with packed leaf instances reports emptySlots === 0.
    if (root.name === "glade" && /^_?MultiMeshInstance3D(?:_|$)/.test(m.parent.name) &&
        m.matrixWorld.getMaxScaleOnAxis() === 0 &&
        m.material.isMeshStandardMaterial && m.material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile &&
        !m.material.wireframe && !m.customDepthMaterial && !m.customDistanceMaterial) {
      m.visible = false;
      emptySlots++;
      return;
    }
    if (m.matrixWorld.determinant() <= 0) return;                 // singular or reflected: keep its original draw
    const g = m.geometry; if (!g.attributes.position || Object.keys(g.morphAttributes ?? {}).length) return;
    const paint = isPaint(m.material);
    const parts = []; for (const k of Object.keys(g.attributes).sort()) { const a = g.attributes[k]; if (a.isInterleavedBufferAttribute) return; if (paint && k === "color") continue; parts.push(k + a.itemSize + a.array.constructor.name + (a.normalized ? "n" : "")); }
    const key = [paint ? paintKey(m.material) : same(m.material), parts.join(","), g.index ? "i" : "n", m.castShadow, m.receiveShadow, m.renderOrder].join("|");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(m);
  });
  let before = 0, after = 0;
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const paint = isPaint(meshes[0].material);
    const parts = meshes.map((m) => { const g = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)); return paint ? painted(g, m.material) : g; });
    let joined = null; try { joined = mergeGeometries(parts, false); } catch { joined = null; }
    for (const p of parts) p.dispose();
    if (!joined) continue;                                         // something in the bucket didn't fit: leave those as they were
    const first = meshes[0], one = new THREE.Mesh(joined, paint ? paintFor(first.material) : first.material);
    one.name = "joined:" + (paint ? "paint" : first.material.name || first.name); one.castShadow = first.castShadow; one.receiveShadow = first.receiveShadow; one.renderOrder = first.renderOrder;
    for (const m of meshes) m.removeFromParent();
    root.add(one); before += meshes.length; after++;
  }
  return { before, after, emptySlots };
}
