// Leaves in the air: the maples letting go of a few, and the wind carrying them.
//
// It is the wind seen where nothing stands to bend. In still air a leaf comes down now and then, rocking as it falls, and lies
// under its tree. In a breeze a couple of dozen are in the air at once, let go where a gust passes and carried off downwind at
// nearly the wind's own pace; in a gale, some scores. Never a storm of them: the trees keep their leaves.
import * as THREE from "./vendor/three.module.min.js";
import { surveyGround } from "./ground-map.js";

/** The leaves' colours: the maples' own autumn. */
const COLOURS = ["#c9782f", "#a8521f", "#d9a441", "#8a3a1e", "#b8862e", "#c8501c"];
/** The most leaves in the air at once, and a leaf's width in metres. */
export const MOST = 160, LEAF_M = 0.15;
/**
 * How many leaves one tree lets go in a second: `STILL` in still air, `FRESH` more in a fresh breeze (6.7 m/s, 13 knots), growing
 * with the square of the wind as the wind's push does, and never more than `AT_MOST`.
 */
export const STILL = 0.012, FRESH = 0.048, FRESH_MS = 6.7, AT_MOST = 0.3;
/** A leaf comes down this fast in still air (metres a second, slowest and quickest), and takes this share of the wind's pace. */
const FALLS = [0.7, 1.2], CARRIED = 0.85;
/** A fallen leaf lies this long, then is gone over this long (seconds). No leaf flies longer than `OLDEST`. */
const LIES_S = 2.5, GOES_S = 0.8, OLDEST_S = 18;
/** A leaf lies this far over what it lands on. */
const LIES_OVER_M = 0.015;
/** The land is charted this far past the outermost tree (a leaf in a gale flies two hundred metres), in a picture this many pixels a side. */
const PAST_M = 220, CHART_PX = 1024;

/** How many leaves a tree lets go in a second in a wind of `u` metres a second. */
export const shedding = (u) => Math.min(AT_MOST, STILL + FRESH * (Math.max(0, u) / FRESH_MS) ** 2);

const steady = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

/**
 * `paint`: the leaf's material (the stream's own leaves use the same: waterside.js). `random`: a source of numbers from 0 to 1,
 * for a test to hold still.
 */
export function createAirLeaves(wind, { paint, random = steady(20261121) } = {}) {
  const shape = new THREE.PlaneGeometry(LEAF_M, LEAF_M).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(shape, paint, MOST);
  mesh.name = "LeavesInTheAir"; mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false; mesh.userData.keep = true;
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
  const nowhere = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MOST; i++) { mesh.setMatrixAt(i, nowhere); mesh.setColorAt(i, C.set(COLOURS[i % COLOURS.length])); }
  mesh.instanceColor.needsUpdate = true;
  const leaves = Array.from({ length: MOST }, () => ({ flying: false, lying: -1, axis: new THREE.Vector3(), at: new THREE.Vector3(), v: new THREE.Vector3() }));
  const canopies = [];                 // each tree that has leaves to let go: the middle of its crown, how wide it is, and the ground at its foot
  let was = null, owed = 0, land = null, charted = "";

  /**
   * Chart what the leaves can come down on: every mesh under `root` marked `userData.bed` (the ground, the hill, the banks)
   * and every mesh in `waters` (each sheet of water, and the far country's sheet), drawn from above around the trees and kept
   * as a table of heights (ground-map.js); the highest at a spot is what a leaf meets, so over the stream that is the water.
   * Until it is charted a leaf comes down at the height of its own tree's foot; once it is, a leaf carried past the chart's
   * edge is simply gone (it is a speck a quarter of a kilometre off by then). It is charted again only when more land, water
   * or trees have come than last time, so it can be asked for after every piece.
   */
  function chart(renderer, root, waters = []) {
    if (!canopies.length) return false;
    const beds = []; root.traverse((o) => { if (o.isMesh && o.userData.bed) beds.push(o); });
    const key = `${beds.length}/${waters.length}/${canopies.length}`; if (!beds.length || key === charted) return false;
    charted = key;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const c of canopies) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); z0 = Math.min(z0, c.z); z1 = Math.max(z1, c.z); }
    land = surveyGround(renderer, [...beds, ...waters], { x: (x0 + x1) / 2, z: (z0 + z1) / 2, half: Math.max(x1 - x0, z1 - z0) / 2 + PAST_M, px: CHART_PX });
    return true;
  }
  /** What a leaf comes down on at a spot: the land or the water, whichever is higher there. Before the land is charted,
   *  `otherwise`; past the chart's edge, null. */
  function floorAt(x, z, otherwise) { return land ? land.heightAt(x, z) : otherwise; }

  /** Find the leafy trees of one loaded piece (sway.js has marked each plant with its kind). Call after the piece's meshes are batched. */
  function gather(root) {
    root.updateMatrixWorld(true);
    const m = new THREE.Matrix4(), foot = new THREE.Vector3(), top = new THREE.Vector3(); let found = 0;
    root.traverse((o) => {
      if (!o.isMesh || o.userData.plant !== "broadleaf" || !o.material?.map) return;        // (a tree with a picture on it is one in leaf; the bare winter maples are painted on their corners)
      const g = o.geometry.userData; if (!g.plantFoot || !(g.plantTall > 0)) return;
      for (let i = 0, n = o.isInstancedMesh ? o.count : 1; i < n; i++) {
        if (o.isInstancedMesh) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); } else m.copy(o.matrixWorld);
        foot.fromArray(g.plantFoot).applyMatrix4(m); top.set(g.plantFoot[0], g.plantFoot[1] + g.plantTall, g.plantFoot[2]).applyMatrix4(m);
        const tall = top.y - foot.y; if (!(tall > 1.5)) continue;                           // a sapling sheds nothing you would see
        canopies.push({ x: foot.x + (top.x - foot.x) * 0.68, y: foot.y + tall * 0.68, z: foot.z + (top.z - foot.z) * 0.68, r: tall * 0.3, floor: foot.y }); found++;
      }
    });
    return found;
  }

  /** Let one leaf go from a tree: out of the side of its crown, with a pace and a turn of its own. */
  function letGo(leaf, tree) {
    const a = random() * Math.PI * 2, up = random() * 1.3 - 0.3, out = 0.6 + 0.4 * random(), flat = Math.sqrt(Math.max(0, 1 - Math.min(1, up) ** 2));
    leaf.at.set(tree.x + Math.cos(a) * flat * tree.r * out, tree.y + Math.min(1, up) * tree.r * out, tree.z + Math.sin(a) * flat * tree.r * out);
    leaf.v.set(0, 0, 0); leaf.floor = tree.floor; leaf.flying = true; leaf.lying = -1; leaf.age = 0;
    leaf.falls = FALLS[0] + (FALLS[1] - FALLS[0]) * random(); leaf.phase = random() * Math.PI * 2; leaf.rock = 1.6 + 1.4 * random();
    leaf.axis.set(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).normalize(); leaf.turn = random() * Math.PI * 2; leaf.spin = (1.5 + 3 * random()) * (random() < 0.5 ? -1 : 1);
    leaf.size = 0.8 + 0.5 * random();
  }

  /** Move the leaves on to this moment of the page's clock. */
  function update(seconds) {
    const dt = was === null ? 0 : Math.min(0.1, Math.max(0, seconds - was)); was = seconds;
    if (!(dt > 0) || !canopies.length) return;
    const air = wind.now;
    // leaves let go: so many a second over all the trees, each from a tree picked by lot and more readily where a gust is passing
    owed += canopies.length * shedding(air.speed) * dt;
    for (; owed >= 1; owed--) {
      const free = leaves.find((l) => !l.flying && l.lying < 0); if (!free) { owed = 0; break; }
      const tree = canopies[Math.floor(random() * canopies.length) % canopies.length];
      if (air.speed > 0.5 && random() > 0.35 + 0.65 * wind.at(tree.x, tree.z).gust) continue;
      letGo(free, tree);
    }
    for (let i = 0; i < MOST; i++) {
      const l = leaves[i];
      if (l.flying) {
        l.age += dt;
        const here = wind.at(l.at.x, l.at.z), take = Math.min(1, dt * 2.2);                 // a leaf takes up the wind's pace in about half a second
        l.v.x += (here.dx * here.speed * CARRIED - l.v.x) * take; l.v.z += (here.dz * here.speed * CARRIED - l.v.z) * take;
        const rocking = Math.sin(l.age * l.rock + l.phase);
        l.v.y = -l.falls * (0.8 + 0.4 * rocking) + 0.05 * here.speed * Math.sin(l.age * 1.3 + l.phase * 2);   // it sinks in swoops, and a gust tosses it a little
        l.at.x += (l.v.x + Math.cos(l.phase) * rocking * 0.35) * dt; l.at.z += (l.v.z + Math.sin(l.phase) * rocking * 0.35) * dt; l.at.y += l.v.y * dt;
        l.turn += l.spin * (1 + here.speed / 4) * dt;
        const ground = floorAt(l.at.x, l.at.z, l.floor);                                      // the land under it now, not under the tree it left
        if (ground === null || l.age > OLDEST_S) { l.flying = false; mesh.setMatrixAt(i, nowhere); continue; }   // carried off the chart, or still up after all that time: let it go
        if (l.at.y <= ground + LIES_OVER_M) { l.at.y = ground + LIES_OVER_M; l.flying = false; l.lying = 0; l.yaw = l.turn; }
        Q.setFromAxisAngle(l.axis, l.turn); S.setScalar(l.size * Math.min(1, l.age * 3));
        mesh.setMatrixAt(i, M.compose(l.at, Q, S));
      } else if (l.lying >= 0) {
        l.lying += dt;
        const left = 1 - Math.max(0, l.lying - LIES_S) / GOES_S;
        if (left <= 0) { l.lying = -1; mesh.setMatrixAt(i, nowhere); continue; }
        Q.setFromAxisAngle(UP, l.yaw); S.setScalar(l.size * left);
        mesh.setMatrixAt(i, M.compose(l.at, Q, S));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return { mesh, gather, chart, update, canopies, leaves, floorAt, get flying() { return leaves.filter((l) => l.flying).length; }, get land() { return land; }, set land(table) { land = table; } };
}
