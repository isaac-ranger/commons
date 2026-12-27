// Bodies: one for each resident, kept for as long as the page is open, whatever it is made of.
//
// Every body answers the same four calls, whether it has a skeleton or is a stack of stones:
//   idle(t, dt)          every frame: breathe, blink, let the light warm; a skeleton's mixer runs here
//   move(points, opts)   walk the way given, spot by spot, at a walking pace, facing the way it goes
//   settle(posture)      at rest: "stand", "sit", "lie" or "crouch" (the place says which; asleep is "lie")
//   lookAt(point)        turn toward a point in the world (a head turns, a stack leans); null lets go
//
// The page decides where and how fast (the world says only where, the human behind this repository: "it doesn't hurt to SEE where each sibling is. Just
// not what they're doing."); the rig decides what that looks like. Three rigs, chosen by the figure's own record:
//   peg         today's cylinder and ball in the person's light; every body starts as one and stays one if its figure can't load
//   skeletal    a .glb or .vrm with a skeleton and clips (idle, walk, sit, lie, wave), played through an AnimationMixer
//   procedural  a .glb with no skeleton assumed: named parts lean toward what it looks at, one part glows (e.g. a stack of stones)
//   shape       a .glb that only plays its own loop, for somebody's other self.
//               It stays put: with `walksAs` in its record, that figure does the walking, and the shape is back when they've stopped
//   circles     circles of lamplight that walk by lighting the next one (circles.js)
//
// Figures (avatars/README.md): the base's generic figures in avatars/bodies.json, a household's own in avatars/household/bodies.json,
// laid over by name. Someone with a figure of their own wears it; anyone else wears one of the generics, the same one every visit.
import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { loadFigures as loadFiguresFrom, figureFor, passingThrough } from "../shared/figure-pick.js";
import { circlesRig } from "./circles.js";

export { figureFor };
export const loadFigures = (base = new URL("./avatars/", import.meta.url), fetchFn = fetch) => loadFiguresFrom(base, fetchFn);

export const PACE = 1.4;            // metres a second: a walk, not a glide
const LONGEST = 12;                 // seconds: a long way across the house is walked briskly rather than watched for half a minute
const POSTURES = new Set(["stand", "sit", "lie", "crouch"]);
/** A record names a part as the file does ("mixamorig:Head"); the loader keeps it without ":" "." "/" "[" "]" ("mixamorigHead"). */
const nodeName = (n) => THREE.PropertyBinding.sanitizeNodeName(n);

let dot = null;                    // one soft round light, shared by every lit figure
function softDot() {
  if (dot) return dot;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.3, "rgba(255,255,255,0.5)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return (dot = new THREE.CanvasTexture(c));
}
/** A figure's own light (`light` in its record): a glow held at a bone, faint by day and up at dusk. A texture can't glow, so the
 *  page hangs it (for example, a lamp's bulb under the shade, hue 175). `offset` is metres in the figure's own frame as it was made
 *  (y up, z the way it was made to face), carried round with the bone as it turns from rest; a bone's own axes point anywhere
 *  (a Mixamo head's +z is not its face). Made before any clip poses the bones, so its rest is the figure's rest. */
function lightFor(fig, scene, obj) {
  const L = fig.light; if (!L) return null;
  let bone = null; scene.traverse((o) => { if (!bone && o.name === nodeName(L.bone ?? "")) bone = o; });
  if (!bone) return null;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot(), color: L.color ?? "#3fe0cf", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.setScalar(L.size ?? 0.35); obj.add(s);
  const inObj = (q) => { obj.updateWorldMatrix(true, false); bone.updateWorldMatrix(true, false); return obj.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(bone.getWorldQuaternion(q)); };
  const rest = inObj(new THREE.Quaternion()).invert(), off = new THREE.Vector3(...(L.offset ?? [0, 0, 0])), at = new THREE.Vector3(), q = new THREE.Quaternion();
  return {
    place(dusk) {                                    // after the clip and the head turn have posed the bone
      s.position.copy(obj.worldToLocal(bone.getWorldPosition(at))).add(off.clone().applyQuaternion(inObj(q).multiply(rest)));
      s.material.opacity = 0.35 + 0.6 * dusk; s.scale.setScalar((L.size ?? 0.35) * (0.8 + 0.5 * dusk));
    },
    sprite: s,
    anchor: (v) => bone.getWorldPosition(v),
    dispose() { s.material.dispose(); s.removeFromParent(); },
  };
}

/** A figure's veil (`veil` in its record): a dark disc held in an opening (such as a hood), thick from across the room and thinning as
 *  the eye comes close, so one mesh with a lit face is a shadow far off and a face at the table.
 *  `far` and `near` are metres from the eye; the offset is as for a light. */
function veilFor(fig, scene, obj) {
  const V = fig.veil; if (!V) return null;
  const lit = lightFor({ light: { bone: V.bone, offset: V.offset, size: V.size ?? 0.26, color: "#000000" } }, scene, obj);
  if (!lit) return null;
  const s = lit.sprite;
  s.material.blending = THREE.NormalBlending; s.material.color.set(V.color ?? "#050403");
  const far = V.far ?? 6, near = V.near ?? 2, at = new THREE.Vector3(), from = new THREE.Vector3(), out = new THREE.Vector3(), look = new THREE.Vector3();
  return {
    place(eye) {
      lit.place(0); s.scale.setScalar(V.size ?? 0.26);
      s.getWorldPosition(at);
      const d = eye ? at.distanceTo(eye) : far;
      // only looking into the opening: the disc always turns to the eye, so from the side it would hang in front of the face; it
      // fades as the eye goes round, by how squarely the eye looks along the way out of the opening (bone to disc)
      let into = 1;
      if (eye) { out.copy(at).sub(lit.anchor(from)).normalize(); look.copy(eye).sub(at).normalize(); into = THREE.MathUtils.clamp((out.dot(look) - 0.55) / 0.35, 0, 1); }
      s.material.opacity = (V.most ?? 0.92) * into * THREE.MathUtils.clamp((d - near) / (far - near), 0, 1);
    },
    dispose() { lit.dispose(); },
  };
}

const bytes = new Map();            // one fetch per file; each wearer parses their own copy, so two people never share a skeleton
async function loadGltf(url) {
  if (!bytes.has(url)) bytes.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }));
  const buf = await bytes.get(url);
  return new Promise((ok, no) => new GLTFLoader().parse(buf.slice(0), url.replace(/[^/]*$/, ""), ok, no));
}

/** Stand a loaded scene on the ground at its own middle, as tall as its record says. */
function standUp(obj, height) {
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const k = size.y > 0 ? height / size.y : 1;
  obj.scale.multiplyScalar(k);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  const holder = new THREE.Group(); holder.add(obj); return holder;
}

// ---- the rigs: each answers idle, move (a speed, 0 is stopped), settle, lookAt (a point in its own frame, or null) ----

export function pegRig(color, opts = {}) {
  const skin = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55, roughness: 0.6 });
  const body = new THREE.Mesh(opts.bodyGeo ?? new THREE.CylinderGeometry(0.16, 0.3, 1.1, 12), skin);
  const head = new THREE.Mesh(opts.headGeo ?? new THREE.SphereGeometry(0.25, 16, 12), skin);
  const obj = new THREE.Group(); obj.add(body, head);
  let posture = "stand", walking = 0, phase = Math.random() * 6.28;
  const pose = () => {
    // lying along the way it faces and about its middle, as a figure lies (the page lays sleepers so, life.js spreadAt): across, at its
    // point and its head 0.75 m to one side, a peg at the workshop's door reached 10 cm through the east wall
    if (posture === "lie") { body.rotation.set(Math.PI / 2, 0, 0); body.position.set(0, 0.3, -0.2); head.position.set(0, 0.3, 0.6); }
    else { const low = posture === "sit" ? 0.35 : posture === "crouch" ? 0.25 : 0; body.rotation.set(0, 0, 0); body.position.set(0, 0.55 - low, 0); head.position.set(0, 1.32 - low * 1.2, 0); }
  };
  pose();
  return {
    obj, height: 1.6, kind: "peg",
    idle(t) { skin.emissiveIntensity = posture === "lie" ? 0.15 : 0.55; if (walking) obj.position.y = 0.04 * Math.abs(Math.sin(t * 7 + phase)); else obj.position.y = 0; },
    move(speed) { walking = speed; if (speed) { posture = "stand"; pose(); } },
    settle(p) { posture = p; pose(); },
    lookAt() {},   // a peg has no face to turn
    dispose() { skin.dispose(); if (!opts.bodyGeo) body.geometry.dispose(); if (!opts.headGeo) head.geometry.dispose(); },
  };
}

const CLIP = { idle: /idle|stand|breath/i, walk: /walk/i, sit: /sit/i, lie: /lie|lying|sleep/i, crouch: /crouch|kneel/i, wave: /wave/i };
/** Which clip is which: the record's name for it, else a clip called just that ("Idle"), else one whose name says it, and never one
 *  that says another verb too: Mixamo's "Chair_Sit_Idle" is a sit, not an idle. */
function clipFor(verb, anims, named) {
  if (named) return anims.find((a) => a.name === named) ?? null;
  const others = Object.entries(CLIP).filter(([v]) => v !== verb).map(([, re]) => re);
  return anims.find((a) => a.name.toLowerCase() === verb) ?? anims.find((a) => CLIP[verb].test(a.name) && !others.some((re) => re.test(a.name))) ?? anims.find((a) => CLIP[verb].test(a.name) && verb !== "idle") ?? null;
}
/** The outside of each foot, as points carried by its bone: for every bone in `feet` with skin of its own (more than half its weight),
 *  the skin's farthest vertex each of 26 ways. A figure whose shoes are weighted to none of them keeps the bones themselves. */
export function solesOf(feet, skins) {
  const ways = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) ways.push(new THREE.Vector3(x, y, z).normalize());
  const best = new Map(), p = new THREE.Vector3(), m = new THREE.Matrix4();
  for (const skin of skins) {
    const { skinIndex: at, skinWeight: weight, position } = skin.geometry.attributes, { bones, boneInverses } = skin.skeleton;
    for (let i = 0; i < position.count; i++) for (let c = 0; c < 4; c++) {
      if (weight.getComponent(i, c) <= 0.5) continue;
      const b = at.getComponent(i, c); if (!feet.includes(bones[b])) continue;
      p.fromBufferAttribute(position, i).applyMatrix4(m.multiplyMatrices(boneInverses[b], skin.bindMatrix));
      let far = best.get(bones[b]); if (!far) best.set(bones[b], far = ways.map(() => ({ d: -Infinity, p: new THREE.Vector3() })));
      ways.forEach((w, n) => { const d = w.dot(p); if (d > far[n].d) { far[n].d = d; far[n].p.copy(p); } });
    }
  }
  if (!best.size) return feet.map((bone) => ({ bone, points: [new THREE.Vector3()] }));
  return [...best].map(([bone, far]) => ({ bone, points: far.map((f) => f.p) }));
}

export async function skeletalRig(fig) {
  const gltf = await loadGltf(fig.url), height = fig.height ?? 1.7;
  const obj = standUp(gltf.scene, height);
  obj.rotation.y = THREE.MathUtils.degToRad(fig.facing ?? 0);   // a figure made facing -Z (VRM 0.x) says so: facing 180
  const mixer = new THREE.AnimationMixer(gltf.scene), clips = {};
  for (const verb of Object.keys(CLIP)) { const named = fig.clips?.[verb], clip = clipFor(verb, gltf.animations, Array.isArray(named) ? named[0] : named); if (clip) clips[verb] = mixer.clipAction(clip); }
  // A posture's clip loops, as Mixamo's seated and sleeping idles do; one the record names in `once` is a way into a pose, played
  // once and held on its last frame. The wave is always once.
  for (const v of [...(fig.once ?? []), "wave"]) if (clips[v]) { clips[v].setLoop(THREE.LoopOnce, 1); clips[v].clampWhenFinished = v !== "wave"; }
  // The head to turn: the record's, else VRM's humanoid head, else a bone called head.
  let head = null;
  const vrmHead = gltf.parser.json.extensions?.VRMC_vrm?.humanoid?.humanBones?.head?.node ?? gltf.parser.json.extensions?.VRM?.humanoid?.humanBones?.find?.((b) => b.bone === "head")?.node;
  if (Number.isInteger(vrmHead)) head = await gltf.parser.getDependency("node", vrmHead);
  // A bone called just Head (Mixamo's "mixamorig:Head"), never the skull's tip ("HeadTop_End") or a marker ("headfront").
  if (!head) { const bones = []; gltf.scene.traverse((o) => { if (fig.head ? o.name === nodeName(fig.head) : o.isBone) bones.push(o); });
    head = fig.head ? bones[0] ?? null : bones.find((o) => /(^|[:_. ]|mixamorig)head$/i.test(o.name)) ?? bones.find((o) => /head/i.test(o.name) && !/top|end|front|tip/i.test(o.name)) ?? null; }
  // The hips, so a seated body sits on its seat: a sitting clip moves the hips back from the feet (Mixamo's Chair_Sit_Idle_M by
  // 0.33 m, measured on a Mixamo figure), and the seat is where the hips go, not the feet.
  let hips = null; gltf.scene.traverse((o) => { if (!hips && o.isBone && (fig.hips ? o.name === nodeName(fig.hips) : /hips$/i.test(o.name))) hips = o; });
  const hipAt = new THREE.Vector3(), footAt = new THREE.Vector3(), feet = [];
  // the posed mesh's lowest point, over the figure's own floor (a lying body rests on it): every vertex is skinned on the CPU, so
  // it reads a sample of about 1,500 a mesh, a few times a second, only while lying
  const skins = [], sv = new THREE.Vector3(); let lowAt = Infinity, lowT = 0;
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skins.push(o); });
  const lowestSkin = () => { let low = Infinity; for (const m of skins) { const n = m.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / 1500));
    for (let i = 0; i < n; i += step) { m.getVertexPosition(i, sv); sv.applyMatrix4(m.matrixWorld); obj.parent.worldToLocal(sv); if (sv.y < low) low = sv.y; } } return low; };
  gltf.scene.traverse((o) => { if (o.isBone && /(Foot|ToeBase|Toe_End)$/i.test(o.name)) feet.push(o); });
  // A foot bone is a joint inside the shoe, so each one carries its sole: the outermost points, 26 ways round, of the skin that follows
  // it, where they lie from the bone. By the joints alone, all four figures had a shoe 15 to 27 mm under the floor on the kitchen's bench.
  const soles = solesOf(feet, skins);
  let onStep = false;
  // A chair that goes back takes its sitter with it, boots and all. The
  // clip sits them; then the spine, the thighs and the shins are each turned about the body's own right-hand side, from wherever the
  // clip has them to where the chair does, by how far back it's gone. Mixamo's names, as the hips and the feet are.
  const bone = (re) => { let b = null; gltf.scene.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; };
  const spine = bone(/(^|[:_. ]|mixamorig\d*)spine$/i), limbs = ["Left", "Right"].map((s) => [bone(new RegExp(`${s}UpLeg$`, "i")), bone(new RegExp(`${s}Leg$`, "i")), bone(new RegExp(`${s}Foot$`, "i"))]);
  const canLean = !!(spine && hips && limbs.every((l) => l.every(Boolean))), pa = new THREE.Vector3(), pb = new THREE.Vector3(), side = new THREE.Vector3(), rq = new THREE.Quaternion(), tq = new THREE.Quaternion(), RAD = Math.PI / 180;
  /** Turn a bone so the way to `to` stands at `deg` over level, forward of the body (90 is straight up), `k` of the way from the clip. */
  const pitch = (b, to, deg, k) => {
    const inv = rq.copy(obj.parent.getWorldQuaternion(tq)).invert(); b.updateWorldMatrix(true, true);
    pa.setFromMatrixPosition(b.matrixWorld); pb.setFromMatrixPosition(to.matrixWorld).sub(pa).applyQuaternion(inv);
    let by = deg * RAD - Math.atan2(pb.y, pb.z); by = Math.atan2(Math.sin(by), Math.cos(by)) * k;
    side.set(-1, 0, 0).applyQuaternion(tq); b.getWorldQuaternion(rq).premultiply(tq.setFromAxisAngle(side, by));
    b.parent.getWorldQuaternion(tq); b.quaternion.copy(tq.invert().multiply(rq)); b.updateWorldMatrix(false, true);
  };
  const canStep = limbs.every((l) => l.every(Boolean)), hip = new THREE.Vector3(), knee = new THREE.Vector3(), ankle = new THREE.Vector3(), aimed = new THREE.Vector3(), n = new THREE.Vector3(), fq = new THREE.Quaternion(), gq = new THREE.Quaternion();
  const turnBy = (b, axis, angle) => { b.getWorldQuaternion(fq).premultiply(gq.setFromAxisAngle(axis, angle)); b.parent.getWorldQuaternion(gq); b.quaternion.copy(gq.invert().multiply(fq)); b.updateWorldMatrix(false, true); };
  // At a table: the clips sit people down in the open, with their hands out in front, and at the kitchen's they were in the wood.
  // So at a seat that's exact the forearms come down toward the lap, by this many degrees. From the elbow: from the shoulder the elbows went through the chair's back.
  const HANDS_DOWN = 28, arms = ["Left", "Right"].map((s) => bone(new RegExp(`${s}ForeArm$`, "i"))).filter(Boolean), armRest = arms.map((b) => b.quaternion.clone()); let down = 0;
  /** Move an ankle straight up by `by` metres: the knee bends for it in the plane it was already bent in, and the foot keeps its own
   *  tilt. Both legs get the same, so a crossed leg stays crossed the way the clip has it. */
  const step = ([thigh, shin, foot], by) => {
    if (Math.abs(by) < 5e-4) return;
    foot.updateWorldMatrix(true, false); const flat = foot.getWorldQuaternion(new THREE.Quaternion());
    hip.setFromMatrixPosition(thigh.matrixWorld); knee.setFromMatrixPosition(shin.matrixWorld); ankle.setFromMatrixPosition(foot.matrixWorld); aimed.copy(ankle); aimed.y += by;
    const a = hip.distanceTo(knee), b = knee.distanceTo(ankle), d = Math.min(0.999 * (a + b), Math.max(Math.abs(a - b) + 0.01, hip.distanceTo(aimed)));
    n.copy(knee).sub(hip).cross(pa.copy(ankle).sub(knee)); if (n.lengthSq() < 1e-8) n.set(1, 0, 0).applyQuaternion(obj.parent.getWorldQuaternion(gq)); n.normalize();
    const bend = (x) => Math.acos(THREE.MathUtils.clamp((a * a + b * b - x * x) / (2 * a * b), -1, 1));   // the angle inside the knee
    turnBy(shin, n, bend(hip.distanceTo(ankle)) - bend(d));
    foot.updateWorldMatrix(true, false); ankle.setFromMatrixPosition(foot.matrixWorld).sub(hip).normalize(); aimed.sub(hip).normalize();
    n.copy(ankle).cross(aimed); const far = Math.atan2(n.length(), ankle.dot(aimed)); if (far > 1e-6) turnBy(thigh, n.normalize(), far);
    foot.parent.getWorldQuaternion(gq); foot.quaternion.copy(gq.invert().multiply(flat)); foot.updateWorldMatrix(false, true);
  };
  const lowSole = () => {
    let low = Infinity;
    for (const { bone, points } of soles) {
      bone.updateWorldMatrix(true, false);
      for (const p of points) low = Math.min(low, obj.parent.worldToLocal(footAt.copy(p).applyMatrix4(bone.matrixWorld)).y);
    }
    return low;
  };
  /** Between one pose and the next nobody's feet are where either pose has them, and a shoe went 5 to 9 cm through the floor for a third of
   *  a second, sitting down and getting up. So the legs take it up: `share` of it, nought to one. */
  let rising = false;
  const mindFeet = (share, down = false) => { if (!canStep) return; obj.updateMatrixWorld(true); const by = (0.004 - lowSole()) * share; if ((by > 0 || down) && Number.isFinite(by)) for (const l of limbs) step(l, by); };
  // How far the hip joint really is above what the body rests on: read off the posed skin, the lowest of it under and behind the hips
  // (the thighs in front may slope away, and aren't what a body sits on).
  const under = () => { obj.updateMatrixWorld(true); const c = obj.worldToLocal(hips.getWorldPosition(new THREE.Vector3())), ahead = new THREE.Vector3(0, 0, 1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -obj.rotation.y); let low = Infinity;
    for (const m of skins) { m.skeleton.update(); for (let i = 0; i < m.geometry.attributes.position.count; i += 2) { m.getVertexPosition(i, sv); obj.worldToLocal(sv.applyMatrix4(m.matrixWorld)); const y = sv.y; if (y < low && Math.hypot(sv.x -= c.x, sv.z -= c.z) < 0.165 && sv.setY(0).dot(ahead) < 0.03) low = y; } }
    return Number.isFinite(low) ? c.y - low : 0.05 * height; };
  // A record may list several sits: each was made for a seat of its own height (where it rests the hips, less a twentieth of the
  // figure's height), and a body sits in the one made nearest the seat it's on (e.g. Sit_Cross_Legged for the kitchen's 0.45 m
  // bench, Sitting_Answering_Questions for a 0.55 m chair).
  const lamp = lightFor(fig, gltf.scene, obj), veil = veilFor(fig, gltf.scene, obj), headRest = head ? head.quaternion.clone() : null;   // all before any clip poses a bone
  const sits = [];
  if (hips && clips.sit) {
    for (const c of Array.isArray(fig.clips?.sit) ? fig.clips.sit.map((n) => gltf.animations.find((a) => a.name === n)) : [clips.sit.getClip()]) {
      if (!c) continue;
      const a = mixer.clipAction(c); mixer.stopAllAction(); a.reset().play(); let over = 0;
      for (const at of [0.1, 0.3, 0.5, 0.7, 0.9]) { mixer.setTime(c.duration * at); over += under() / 5; }   // a sitter breathes and shifts
      mixer.setTime(c.duration / 2); obj.updateMatrixWorld(true);
      sits.push({ action: a, over, seat: obj.worldToLocal(hips.getWorldPosition(new THREE.Vector3())).y - 0.05 * height });
    }
    mixer.stopAllAction(); mixer.setTime(0);
  }
  let onIt = false, now = null, look = null, posture = "stand", speed = 0, seatH = null, lean = null, laid = 0, sat = 0, dusk = 0, eye = null;
  const play = (verb) => {
    const next = clips[verb] ?? clips.idle ?? null; if (next === now) return;
    next?.reset().fadeIn(0.3).play(); now?.fadeOut(0.3); now = next;
  };
  play("idle");
  // The turn is measured from the body's own forward, not from which way the bone happens to point in the file: the clip poses the
  // head, and the turn is laid on top, eased in and out, never more than a neck goes.
  const NECK = Math.PI / 3, turn = new THREE.Quaternion(), aim = new THREE.Quaternion(), dir = new THREE.Vector3();
  const at = new THREE.Vector3(), wq = new THREE.Quaternion(), pq = new THREE.Quaternion(), ID = new THREE.Quaternion(), eul = new THREE.Euler();
  return {
    obj, height, kind: "skeletal", pace: fig.pace, clips: Object.keys(clips), get laid() { return laid; }, get busy() { return canLean && ((laid > 0 && laid < 1) || (sat > 0 && sat < 1.4)); },
    idle(t, dt) {
      if (now === clips.walk && now) now.timeScale = speed / (fig.stride ?? PACE);
      // The head back to its own pose before the clip runs: a clip that never moves the head may have no channel for it (an exporter
      // can drop a channel that never changes), and then last frame's turn would be turned again, and again.
      if (head) head.quaternion.copy(headRest);
      if (down > 0) arms.forEach((b, i) => b.quaternion.copy(armRest[i]));   // and the forearms, for the same reason
      mixer.update(dt);
      const lap = onIt && posture === "sit" && !speed ? 1 : 0; down = Math.abs(lap - down) < 0.01 ? lap : down + (lap - down) * Math.min(1, dt * 7);   // down as they sit, and back as they get up, never in one frame
      if (down > 0 && obj.parent) { obj.updateMatrixWorld(true); side.set(1, 0, 0).applyQuaternion(obj.parent.getWorldQuaternion(tq)); for (const b of arms) turnBy(b, side, HANDS_DOWN * RAD * down); }
      // They sit a moment first, and then it goes back; getting up, it has come up under them by the time they've turned to go.
      sat = posture === "sit" && !speed && lean ? sat + dt : 0;
      laid = Math.min(1, Math.max(0, laid + (sat > 1.2 ? dt / 1.6 : sat ? 0 : -dt / 0.5)));
      if (laid > 0 && canLean && obj.parent && lean) {
        const k = laid * laid * (3 - 2 * laid);
        pitch(spine, head ?? spine.children[0], 90 + lean.back, k);
        for (const [thigh, shin, foot] of limbs) { pitch(thigh, shin, lean.thighs ?? 4, k); pitch(shin, foot, -lean.legs, k); }
      }
      if (hips && obj.parent) {                      // seated: slide the figure so its hips are over the seat, and rest on it
        const k = Math.min(1, dt * 4);
        if (posture === "sit" && !speed) {
          obj.parent.worldToLocal(hips.getWorldPosition(hipAt)); obj.position.x -= hipAt.x * k; obj.position.z -= hipAt.z * k;
          // the hip joint sits about a twentieth of the figure's height above what it sits on (at 1.74 m: 0.09 over a 0.45 bench)
          // ...but never set down so far that a foot goes through the floor: a tall figure on a low bench (at 1.86 m on the
          // kitchen's 0.45) keeps its feet on the ground and sits a little high, where the cloak or the bench's edge covers it.
          if (seatH !== null) {
            const low = lowSole(), feet = Number.isFinite(low) ? low - 0.004 : Infinity;   // 4 mm: skin shared between two bones bends a little past the points
            // On a bench so low that the feet would hold the whole body up in the air over it (5 and 7 cm over the one under the garden
            // window), the body goes on down till it's sitting, and the knees come up, as anybody's do.
            const air = hipAt.y - feet - (seatH + (sits.find((q) => q.action === now)?.over ?? Infinity));
            // A seat that says it's exact is sat right on, up or down, in the first way of sitting the figure has; both feet go with it.
            // So is a chair with a footrest, by the body's own measure: by the twentieth, its hips were 15 cm down in the leather. The feet
            // reach for the floor till the footrest has them.
            const rests = !!lean && lean.legs < 45;
            obj.position.y -= onIt || rests ? (feet + air * now.getEffectiveWeight()) * k : Math.min(hipAt.y - (seatH + 0.05 * height), feet + (canStep && air > 0 ? air * now.getEffectiveWeight() : 0)) * k;   // no faster than the pose comes
            if (rests) mindFeet(1 - laid, true); else mindFeet(1, onIt); rising = true;
          }
        } else if (onStep && posture === "stand" && !speed && soles.length) {
          // At an authored standing mark the floor is the top of the step. The idle clip
          // can put the soles through it (green knit, 27 mm). Allow 5 mm for the skin shared with other bones.
          obj.position.x -= obj.position.x * k; obj.position.z -= obj.position.z * k;
          const low = lowSole();
          if (Number.isFinite(low)) obj.position.y += (0.005 - low) * k;
          lowT = 0; lowAt = Infinity;
        } else if (posture === "lie" && !speed && skins.length) {
          // lying: the clip lays the figure into what it lies on (skinned samples under the boards measured 7.7 cm into the
          // stone, deepest at the shoes). Rest it on its own lowest point, read off the posed mesh a few times a second: a hip
          // height guessed for one figure put another's feet 14 cm into the floor. Every sleeper lies so.
          obj.position.x -= obj.position.x * k; obj.position.z -= obj.position.z * k;
          if ((lowT -= dt) <= 0) { obj.updateMatrixWorld(true); for (const m of skins) m.skeleton.update(); lowAt = lowestSkin(); lowT = 0.3; }
          if (Number.isFinite(lowAt)) { const lift = (0.012 - lowAt) * k; obj.position.y += lift; lowAt += lift; }   // 12 mm: the sample can miss a shoe's lowest few mm (wayfarer 4.8 mm under at 5 mm)
        } else {
          obj.position.x -= obj.position.x * k; obj.position.y -= obj.position.y * k; obj.position.z -= obj.position.z * k; lowT = 0; lowAt = Infinity;
          // getting up, till the pose has come and the body's back at its own height; after that the clip's feet are its own affair
          if (rising) { const still = Math.max(Math.min(1, 8 * (1 - (now?.getEffectiveWeight() ?? 1))), Math.min(1, Math.max(0, -obj.position.y - 0.002) / 0.03)); if (still > 0) mindFeet(still); else rising = false; }
        }
      }
      if (!head) { lamp?.place(dusk); veil?.place(eye); return; }
      aim.copy(ID);
      if (look) {                                    // a neck turns, then nods: yaw about the body's up, then pitch, each within reach
        head.getWorldPosition(at); (obj.parent ?? obj).getWorldQuaternion(wq);
        dir.copy(look).sub(at).applyQuaternion(pq.copy(wq).invert());   // the way to the point, in the body's own frame
        const yaw = THREE.MathUtils.clamp(Math.atan2(dir.x, dir.z), -NECK, NECK), pitch = THREE.MathUtils.clamp(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), -0.5, 0.5);
        aim.setFromEuler(eul.set(-pitch, yaw, 0, "YXZ")).premultiply(wq).multiply(pq);   // from the body's frame into the world's
      }
      turn.slerp(aim, Math.min(1, dt * 5));
      head.getWorldQuaternion(wq); wq.premultiply(turn);            // the clip's head, turned in the world
      head.parent.getWorldQuaternion(pq); head.quaternion.copy(pq.invert().multiply(wq));
      lamp?.place(dusk); veil?.place(eye);
    },
    setWhere(w) { onStep = !!w?.standingMark; },
    setDusk(d) { dusk = d; },
    setEye(e) { eye = e; },
    move(s) { speed = s; play(s > 0 ? "walk" : posture === "stand" ? "idle" : posture); },
    settle(p, seat = null, top = null, tips = null, exact = false) {
      posture = p; lean = tips; onIt = exact && canStep && seat !== null; seatH = Number.isFinite(seat) ? seat : null;
      if (p === "sit" && sits.length > 1) { if (onIt) clips.sit = sits[0].action; else { const want = seatH ?? 0.45; clips.sit = sits.reduce((a, b) => (Math.abs(b.seat - want) < Math.abs(a.seat - want) ? b : a)).action; } }
      if (!speed) play(p === "stand" ? "idle" : p);
    },
    /** Which clip it sits in, and the seat height each of its sits was made for (to read, never to set). */
    get sitting() { return { clip: clips.sit?.getClip().name ?? null, made: sits.map((t) => [t.action.getClip().name, +t.seat.toFixed(2)]) }; },
    lookAt(p) { look = p ? p.clone() : null; },
    wave() { if (clips.wave) { clips.wave.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.2).play(); } },
    dispose() { mixer.stopAllAction(); lamp?.dispose(); veil?.dispose(); gltf.scene.traverse((o) => { o.geometry?.dispose(); }); },
  };
}

/** A way shorter than this (world metres) is shuffled, not flipped, when the motion file doesn't say: its
 *  `which.shuffle_under`, 1.6 (it was 1.5, where two flips at a pace under 0.71 grazed). The file's number wins. */
const SHUFFLE_UNDER = 1.6;

/** How many flips a Slinky takes over a way of `w` of the figure's own metres (`flips_for_a_way` in the motion file): the even
 *  count nearest w / pace_length whose pace is at least the floor of `pace_range`, and at least 2. A way between two counts takes the
 *  fewer flips and runs long, never short: under 0.71 the wide stones pass through each other mid-flip (checked across
 *  every pace). Earlier the count was the even one nearest, and 58 of 131 ways from 1.5 to 8 m flipped under 0.71. */
export function slinkyFlips(w, SL) {
  const floor = SL.pace_range?.[0] ?? 0.71;
  let flips = 2, best = Infinity;
  for (let n = 2; n === 2 || w / n >= floor; n += 2) {
    const d = Math.abs(w / n - SL.pace_length);
    if (d < best) { best = d; flips = n; }
  }
  return flips;
}

/** How a stack of stones walks, from its motion numbers (`motion` in its record).
 *  A short way is a shuffle: the stack rocks side to side from the ground up, each stone riding the one under it, the base lifting
 *  off its low edge and the whole turning a little at the foot. A long way is the Slinky: the stones leave one at a time from the
 *  top, tumble half a turn and stack a pace ahead, so the cairn stands on its head for a flip and comes right on the next; always an
 *  even number of flips. When it stops it comes to rest from the bottom up. Every place here is in the figure file's own metres, the
 *  frame its parts sit in; `k` turns metres walked in the world into them. */
function stackGait(mo, byName, scene, obj, faceRad, glowPart, hatPart) {
  const NAMES = ["stone-1", "stone-2", "stone-3", "stone-4", "stone-5"], parts = NAMES.map((n) => byName(n));
  if (parts.some((o) => !o) || !mo.parts || !mo.shuffle || !mo.slinky) return null;
  const k = scene.scale.x, SEAM = 0.008, P = mo.parts, SH = mo.shuffle, SL = mo.slinky, TAU = 2 * Math.PI;
  const ease = (u) => u * u * (3 - 2 * u), clamp = (u) => Math.min(1, Math.max(0, u)), rad = THREE.MathUtils.degToRad;
  const restOf = (o) => ({ p: o.position.clone(), q: o.quaternion.clone() });
  const S = NAMES.map((n, i) => { const c = new THREE.Vector3(...P[n].centre); return { n, o: parts[i], rest: restOf(parts[i]), c, b: new THREE.Vector3(c.x, c.y - P[n].height / 2, c.z) }; });
  const piled = (order) => { let y = 0; const out = {}; for (const n of order) { out[n] = y + P[n].height / 2; y += P[n].height + SEAM; } return out; };
  const up = Object.fromEntries(NAMES.map((n) => [n, P[n].centre[1]])), inv = piled(SL.launch.order_flip_A);
  obj.updateMatrixWorld(true);
  const hands = ["hand-left", "hand-right"].map((n) => {   // each hand swings about its own top
    const o = byName(n); if (!o) return null;
    const box = new THREE.Box3().setFromObject(o), top = scene.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2));
    return { n, o, rest: restOf(o), top, swing: SH.hands?.swing?.[n] ?? 0 };
  }).filter(Boolean);
  const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1), R = new THREE.Quaternion(), v = new THREE.Vector3();
  const core = glowPart && { o: glowPart, rest: restOf(glowPart) };
  // The hat, tossed over each flip of a Slinky: it rests worn on the top stone, or on the pile that stands on its
  // head with its rim on the base stone's top; its middle and rim measured here, on the mesh, as it sits worn.
  const hatG = hatPart && typeof SL.hat === "object" && (() => { const b = new THREE.Box3().setFromObject(hatPart, true), lo = scene.worldToLocal(b.min.clone()).y;
    const c = scene.worldToLocal(b.getCenter(new THREE.Vector3())); return { o: hatPart, rest: restOf(hatPart), c, worn: c.y, rim: c.y - lo }; })();
  // How far the base must rise at each roll so its low edge stays on the floor, measured on its own mesh rather than the file's 0.20
  // (a box's number): the lowest point of the rolled stone, every half degree to 10.
  const base = S[0], verts = [];
  base.o.traverse((m) => { const a = m.geometry?.attributes?.position; if (!a) return; m.updateWorldMatrix(true, false);
    const toScene = new THREE.Matrix4().copy(scene.matrixWorld).invert().multiply(m.matrixWorld);
    for (let i = 0; i < a.count; i += Math.max(1, Math.floor(a.count / 1500))) verts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(toScene)); });
  const low0 = Math.min(...verts.map((w) => w.y)), LIFT = [];
  for (let d = 0; d <= 20; d++) for (const sg of [1, -1]) {
    R.setFromAxisAngle(Z, rad(sg * d / 2)); let low = Infinity;
    for (const w of verts) low = Math.min(low, v.copy(w).sub(base.b).applyQuaternion(R).add(base.b).y);
    LIFT[d * 2 + (sg > 0 ? 0 : 1)] = Math.max(0, low0 - low);
  }
  const liftAt = (a) => { const deg = THREE.MathUtils.radToDeg(a), d = Math.min(20, Math.abs(deg) * 2), i = Math.floor(d), f = d - i, sg = deg >= 0 ? 0 : 1;
    const at = (j) => LIFT[Math.min(20, j) * 2 + sg] ?? 0; return verts.length ? at(i) + (at(i + 1) - at(i)) * f : 0.2 * Math.abs(Math.sin(a)); };
  const M = S.map(() => ({ R: new THREE.Quaternion(), c: new THREE.Vector3(), c2: new THREE.Vector3() }));
  // a part's rest turned by R about c, then moved so c lands on c2
  const pose = (o, r, q, c, c2) => { o.quaternion.copy(q).multiply(r.q); o.position.copy(r.p).sub(c).applyQuaternion(q).add(c2); };
  const ride = (o, r, m) => pose(o, r, m.R, m.c, m.c2);
  function shuffle(phase, amt, loose) {
    for (let i = 0; i < 5; i++) {
      const s = S[i], r = SH.roll[s.n], a = rad(r.amp * Math.sin(TAU * (phase - r.lag))) * amt(i), m = M[i];
      m.R.setFromAxisAngle(Z, a); m.c.copy(s.b);
      if (i === 0) m.c2.copy(s.b).add(v.set(0, liftAt(a), 0));                              // the low edge stays on the floor
      else { const pm = M[i - 1]; m.c2.copy(s.b).sub(pm.c).applyQuaternion(pm.R).add(pm.c2); m.c2.y += SH.loose.each_seam_opens * loose(i); }
      ride(s.o, s.rest, m);
    }
    const m2 = M[1];                                   // the hands ride stone-2 and swing
    for (const h of hands) { R.setFromAxisAngle(X, rad(h.swing * Math.sin(TAU * phase)) * amt(1)); pose(h.o, h.rest, R.premultiply(m2.R), h.top, v.copy(h.top).sub(m2.c).applyQuaternion(m2.R).add(m2.c2)); }
    if (core) ride(core.o, core.rest, M[2]);
    const y = SH.yaw?.whole_figure; obj.rotation.y = faceRad + (y ? rad(y.amp * Math.sin(TAU * (phase - y.lag))) * amt(0) : 0);
  }
  function slinky(flip, tau, pace) {
    const B = flip % 2 === 1, order = B ? SL.launch.order_flip_B : SL.launch.order_flip_A, from = B ? inv : up, to = B ? up : inv;
    const [w0, w1] = SL.flight.turn_window, first = SL.launch.first ?? 0; let air = 0;
    order.forEach((n, j) => {
      const i = NAMES.indexOf(n), s = S[i], m = M[i];
      const u = clamp((tau - first - j * SL.launch.every) / SL.launch.flight), e = ease(u), e2 = ease(clamp((u - w0) / (w1 - w0)));
      m.R.setFromAxisAngle(X, rad(180 * (B ? 1 : 0) + 180 * e2)); m.c.copy(s.c);
      // the pile it leaves stays put on the floor while the figure's own place goes on at the walking pace
      m.c2.set(s.c.x, from[n] + (to[n] - from[n]) * e + SL.flight.arc * Math.sin(Math.PI * u), s.c.z + pace * e - pace * tau);
      ride(s.o, s.rest, m);
      if (u > 0 && u < 1) air = Math.max(air, Math.sin(Math.PI * u));
    });
    for (const h of hands) { h.o.quaternion.copy(h.rest.q); h.o.position.copy(h.rest.p); h.o.position.y += 0.08 * air; }   // upright, rising as a stone passes over
    // the amber is dark for a Slinky: it fades over the first tenth of the first flip and the part is hidden until the stack is whole
    glowK = flip === 0 ? 1 - clamp(tau / 0.1) : 0;
    if (core) { core.o.quaternion.copy(core.rest.q); core.o.position.copy(core.rest.p); core.o.visible = glowK > 0; }
    obj.rotation.y = faceRad; at = { flip, tau, pace };
    return air > 0;
  }
  function toss(o, r) {                                // straight up off the old pile, once round, down on the new after its last stone
    const { flip, tau, pace } = at, H = SL.hat, headstand = inv["stone-1"] + P["stone-1"].height / 2 + hatG.rim;
    const [a, b] = flip % 2 === 0 ? [hatG.worn, headstand] : [headstand, hatG.worn], e = ease(tau);
    R.setFromAxisAngle(X, rad(360 * ease(clamp((tau - 0.1) / 0.8))));
    pose(o, r, R, hatG.c, v.set(hatG.c.x, a + (b - a) * e + (H.toss ?? 0.4) * Math.pow(Math.sin(Math.PI * tau), 0.35), hatG.c.z + pace * e - pace * tau));
  }
  let mode = null, len = 0, flips = 2, pace = SL.pace_length, walked = 0, stopAt = null, phase = 0, inAir = false, glowK = 1, at = { flip: 0, tau: 0, pace }, landed = false;
  return {
    pace: mo.pace?.world_metres_a_second,
    get mode() { return mode; }, get inAir() { return inAir; }, get glow() { return glowK; },
    /** A Slinky tosses the hat over each flip. */
    get tossing() { return mode === "slinky" && stopAt === null && !!hatG; },
    toss,
    start(L) {                                         // a new way: which walk, and for the Slinky how many flips of what pace
      len = L; walked = 0; stopAt = null; landed = false; mode = L < (mo.which?.shuffle_under ?? SHUFFLE_UNDER) ? "shuffle" : "slinky"; glowK = 1; if (core) core.o.visible = true;
      const w = L / k; flips = slinkyFlips(w, SL); pace = w / flips;
    },
    stop(t) { if (mode) stopAt = t; },
    /** Pose the stack for this frame; true while the walk (or its settle) holds it. */
    frame(t, dt, speed) {
      if (speed > 0 && mode) {
        walked += speed * dt;
        if (mode === "shuffle") { phase = walked / k / SH.stride; const a = ease(clamp(phase / 0.25)); shuffle(phase, () => a, () => 1); inAir = false; glowK = 1; return true; }
        const d = Math.min(walked, len) / k, f = Math.min(flips - 1, Math.floor(d / pace));
        inAir = slinky(f, clamp(d / pace - f), pace); return true;
      }
      if (stopAt === null) return false;
      inAir = false;
      if (mode === "slinky") {                         // the last flip has landed it home; the amber comes back as it settles
        const s = t - stopAt, D = mo.settle?.done_by ?? {}, end = D["stone-5"] ?? 0.9;
        if (!landed) { slinky(flips - 1, 1, pace); landed = true; }   // the walk's last frame may stop just short of it
        glowK = ease(clamp(s / end)); if (core) core.o.visible = true;
        if (s > end) { glowK = 1; mode = null; stopAt = null; }
        return false;
      }
      const s = t - stopAt, D = mo.settle?.done_by ?? {}, f = (i) => 1 - ease(clamp(s / (D[NAMES[i]] ?? 0.5)));
      shuffle(phase, f, f);
      if (s > (D["stone-5"] ?? 0.5)) { shuffle(0, () => 0, () => 0); mode = null; stopAt = null; return false; }
      return true;
    },
    /** A worn hat rides the top stone. */
    wear(o, r) { ride(o, r, M[4]); },
  };
}

export async function proceduralRig(fig) {
  const gltf = await loadGltf(fig.url), height = fig.height ?? 1.0;
  const obj = standUp(gltf.scene, height);
  obj.rotation.y = THREE.MathUtils.degToRad(fig.facing ?? 0);
  const byName = (n) => gltf.scene.getObjectByName(nodeName(n));
  // The parts that lean, from the ground up: each leans a little further than the one under it, about the figure's own foot (its
  // origin, where a stack stands), so the whole leans like a stack and the top goes furthest.
  // `leanAs: "one"` leans them all the same, as one piece (so whoever it listens to still sees the light in
  // its seams); `leanFrom` names a part that stays put, and the lean pivots on the middle of its top (the base stone, flat on the
  // ground, where a lean from the foot would lift one edge of it 8 cm and sink the other).
  const one = fig.leanAs === "one", base = fig.leanFrom ? byName(fig.leanFrom) : null;
  const pivot = new THREE.Vector3();
  if (base) { obj.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(base); b.getCenter(pivot); pivot.y = b.max.y; base.parent.worldToLocal(pivot); }
  const lean = (fig.lean ?? []).map(byName).filter(Boolean).map((o, i, all) => ({ o, rest: o.quaternion.clone(), at: o.position.clone(), share: one ? 1 : (i + 1) / all.length }));
  const glow = fig.glow ? byName(fig.glow) : null, glowMats = [];
  // a glow's own colour (`glowColor`), at a strength that keeps the colour
  glow?.traverse((o) => { if (o.material?.emissive) { o.material = o.material.clone(); if (fig.glowColor) { o.material.emissive.set(fig.glowColor); o.material.emissiveIntensity = fig.glowStrength ?? 1.2; } glowMats.push({ m: o.material, base: o.material.emissiveIntensity || 1 }); } });
  const most = THREE.MathUtils.degToRad(fig.leanMost ?? 9), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), p = new THREE.Vector3(), up = new THREE.Vector3(), d = new THREE.Vector3();
  for (const l of lean) l.axis = new THREE.Vector3();
  // Parts that go with a leaning part rather than lean on their own (`carry`: hands with the stones they rest by).
  // A hat that comes off indoors (`hat`: "hat on in the workshop and out on the grounds, and off indoors, hung by the
  // door or set down beside me"). Worn, it rides the part it sits on (`on`) through a lean; off, it rests on the ground `beside` it
  // ([x, z] metres in its own frame, else just clear of its widest stone), or with `off: "peg"` on a peg by the room's door, where the
  // page gives one ("hang it on a peg by the door, please. A hat on a peg reads as a
  // hat, and nobody will try to carve it"); on the way somewhere it's off, it goes in a hand (`held`).
  const hatRec = typeof fig.hat === "string" ? { part: fig.hat } : fig.hat ?? null, hat = hatRec ? byName(hatRec.part ?? "hat") : null;
  const carry = { ...(fig.carry ?? {}), ...(hat && hatRec.on && !lean.some((l) => l.o === hat.parent) ? { [hat.name]: hatRec.on } : {}) };
  const carried = Object.entries(carry).map(([part, by]) => ({ o: byName(part), by: lean.find((l) => l.o.name === nodeName(by)) })).filter((c) => c.o && c.by)
    .map((c) => ({ ...c, rest: c.o.quaternion.clone(), at: c.o.position.clone() }));
  let hatAs = "on", where = { room: null, outside: true }, hatSet = null, pegNow = null, pegMesh = null;
  const wq = new THREE.Quaternion(), tq = new THREE.Quaternion(), pc = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const hatHome = hat?.parent, hatRest = hat && { p: hat.position.clone(), q: hat.quaternion.clone(), s: hat.scale.clone() };
  const hand = hat && hatRec.held ? byName(hatRec.held) : null, hp = new THREE.Vector3(), hb = new THREE.Box3();
  if (hat) {                                         // the hat as it sits on him, in the figure's own frame, and how far its middle is off its rim
    obj.updateMatrixWorld(true);
    const m = new THREE.Matrix4().copy(obj.matrixWorld).invert().multiply(hat.matrixWorld), box = new THREE.Box3().setFromObject(hat), all = new THREE.Box3().setFromObject(obj);
    hatSet = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }; m.decompose(hatSet.p, hatSet.q, hatSet.s);
    // (a part's origin needn't be at its middle: an export with its transforms applied puts every part's origin at the foot)
    hatSet.c = obj.worldToLocal(box.getCenter(new THREE.Vector3())).sub(hatSet.p); hatSet.half = (box.max.y - box.min.y) / 2;
    hatSet.drop = hatSet.p.y - box.min.y; hatSet.r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    const [bx, bz] = hatRec.beside ?? [-(Math.max(-all.min.x, all.max.x) + hatSet.r + 0.06), 0.08];
    hatSet.beside = new THREE.Vector3(bx - hatSet.c.x, hatSet.drop, bz - hatSet.c.z);
  }
  const wear = (as) => {
    if (!hat || as === hatAs) return;
    if (as === "on") { hatHome.add(hat); hat.position.copy(hatRest.p); hat.quaternion.copy(hatRest.q); hat.scale.copy(hatRest.s); }
    else { if (hatAs === "on") obj.add(hat); hat.quaternion.copy(hatSet.q); hat.scale.copy(hatSet.s); if (as === "off") hat.position.copy(hatSet.beside); }
    if (pegMesh) pegMesh.visible = as === "peg";
    hatAs = as;
  };
  // On a peg: a short dowel out of the wall, and the hat on it with its crown tipped a little off the wall. The peg is the world's
  // (it stays put when he walks about the room); the hat is kept in his own frame, so it's set from the world's place every frame.
  const hang = (peg) => {
    if (!pegMesh) { pegMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.12, 8), new THREE.MeshStandardMaterial({ color: "#6b4a2e", roughness: 0.8 })); obj.add(pegMesh); }
    obj.updateWorldMatrix(true, false); obj.getWorldQuaternion(wq);
    const n = new THREE.Vector3(peg.nx, 0, peg.nz), along = new THREE.Vector3().crossVectors(UP, n);
    pegMesh.position.copy(obj.worldToLocal(new THREE.Vector3(peg.x, peg.y, peg.z).addScaledVector(n, 0.06)));
    pegMesh.quaternion.copy(wq).invert().multiply(tq.setFromUnitVectors(UP, n)); pegMesh.visible = true;
    // the hat's turn in his frame: hung by its inside, so its crown faces the room and its opening the wall (tipped about the wall's
    // own line, from the way it sits when worn)
    tq.setFromAxisAngle(along, 1.15);
    hat.quaternion.copy(wq).invert().multiply(tq).multiply(wq).multiply(hatSet.q);
    const c = hatSet.c.clone().applyQuaternion(hatSet.q.clone().invert()).applyQuaternion(hat.quaternion);
    pc.set(peg.x, peg.y - hatSet.r * 0.35, peg.z).addScaledVector(n, hatSet.half * 1.1 + 0.02);
    hat.position.copy(obj.worldToLocal(pc)).sub(c);
  };
  const mo = fig.motionUrl ? await fetch(fig.motionUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  const gait = mo ? stackGait(mo, byName, gltf.scene, obj, obj.rotation.y, glow, hat) : null;
  // at rest, once in a while one stone (never the base) turns a degree and a half about its own up and back
  let look = null, speed = 0, posture = "stand", amount = 0, clock = 0, twitch = null, nextTwitch = null;
  return {
    obj, height, kind: "procedural", pace: gait?.pace,
    idle(t, dt) {
      clock = t;
      const posed = gait ? gait.frame(t, dt, speed) : false;
      for (const g of glowMats) g.m.emissiveIntensity = g.base * (posture === "lie" ? 0.5 : 1) * (1 + 0.15 * Math.sin(t * 1.1)) * (gait ? gait.glow : 1);
      amount += ((look ? 1 : 0) - amount) * Math.min(1, dt * 2);   // a stack takes a moment to lean, and a moment to come back
      const sway = speed && !gait ? 0.02 * Math.sin(t * 5) : 0;
      if (!posed) for (const l of lean) {
        if (look) {                                    // tip the part's up toward the point, in its own parent's frame
          l.o.getWorldPosition(p); d.copy(look).sub(p); d.y = 0;
          if (d.lengthSq() > 1e-6) {
            l.o.parent.getWorldQuaternion(pq).invert();
            up.set(0, 1, 0).applyQuaternion(pq); d.normalize().applyQuaternion(pq);
            l.axis.crossVectors(up, d).normalize();
          }
        }
        q.setFromAxisAngle(l.axis.lengthSq() ? l.axis : up.set(0, 1, 0), l.axis.lengthSq() ? most * amount * l.share + sway * l.share : 0);
        l.q = (l.q ?? new THREE.Quaternion()).copy(q);
        l.o.quaternion.copy(l.rest).premultiply(q); l.o.position.copy(l.at).sub(pivot).applyQuaternion(q).add(pivot);   // about the pivot (the foot, unless a base is named)
      }
      if (!posed && gait && lean.length > 1) {
        if (nextTwitch === null) nextTwitch = t + 40 + Math.random() * 50;
        if (!twitch && t >= nextTwitch) twitch = { l: lean[Math.floor(Math.random() * lean.length)], at: t };
        if (twitch) {
          const u = (t - twitch.at) / 1.2;
          if (u >= 1) { twitch = null; nextTwitch = t + 40 + Math.random() * 50; }
          else twitch.l.o.quaternion.multiply(q.setFromAxisAngle(up.set(0, 1, 0), THREE.MathUtils.degToRad(1.5) * Math.sin(Math.PI * u)));
        }
      }
      if (hat) {                                     // worn where he says, else set down; carried in a hand while he walks
        const worn = where.outside || (hatRec.wornIn ?? []).includes(where.room), byPeg = hatRec.off === "peg";
        // a peg is kept while he stays in its room (walking about the room leaves the hat where it hangs); a new room gets a new one
        if (byPeg && !speed && where.peg && pegNow?.room !== where.room) pegNow = where.peg;
        const onPeg = byPeg && pegNow && pegNow.room === where.room;
        const tossed = speed > 0 && gait?.tossing && !onPeg;   // a Slinky tosses the hat over each flip, worn or not (unless it hangs here)
        wear(worn || tossed ? "on" : onPeg ? "peg" : speed ? (hand ? "held" : "on") : "off");
        if (hatAs === "peg") hang(pegNow);
        if (hatAs === "held") {                      // its middle just outside the hand, never through the floor
          obj.updateWorldMatrix(true, true); obj.worldToLocal(hb.setFromObject(hand).getCenter(hp));
          hat.position.set(hp.x + Math.sign(hp.x || -1) * hatSet.r * 0.9, Math.max(hp.y, hatSet.half + 0.02), hp.z).sub(hatSet.c);
        }
      }
      if (!posed) for (const c of carried) { if (c.o === hat && hatAs !== "on") continue; c.o.quaternion.copy(c.rest).premultiply(c.by.q); c.o.position.copy(c.at).sub(pivot).applyQuaternion(c.by.q).add(pivot); }
      else if (hat && hatAs === "on") { if (speed > 0 && gait.tossing) gait.toss(hat, hatRest); else gait.wear(hat, hatRest); }
    },
    move(s, len) { const was = speed; speed = s; if (gait) { if (s > 0) gait.start(len ?? 0); else if (was > 0) gait.stop(clock); } },
    get gait() { return gait?.mode ?? null; },
    /** Where the figure is: the room, and whether it's out of doors (a hat goes on or comes off by it). */
    setWhere(w) { where = w; },
    get hatOn() { return hat ? hatAs === "on" : null; },
    settle(p) { posture = p; },   // a stack of stones sits the way it stands
    lookAt(p) { look = p ? p.clone() : null; },
    dispose() { gltf.scene.traverse((o) => { o.geometry?.dispose(); }); hat?.traverse((o) => { o.geometry?.dispose(); }); pegMesh?.geometry.dispose(); pegMesh?.material.dispose(); for (const g of glowMats) g.m.dispose(); },
  };
}

/** What gives its own light keeps its own colour, whatever the room's light is doing: lit by a warm evening as well, indigo,
 *  amber and green all came out nearly white. A part gives light if its file says it glows about as bright as it is
 *  (a lamp, a drawn line), or if it's glass. Bark, brass, paper and stone are lit by the room, and lose most of the little
 *  glow the file gave them to be seen by: with both, river-grey stones came out white at dusk. A part whose glow comes as a
 *  picture has it already where it falls, and is left alone: a whole pine was taken for a lamp. */
function ownLight(scene) {
  const done = new Map();
  scene.traverse((o) => {
    const m = o.material; if (!o.isMesh || !m?.emissive || m.emissiveMap) return;
    if (!done.has(m)) {
      const glow = (m.emissive.r + m.emissive.g + m.emissive.b) * m.emissiveIntensity, own = m.color.r + m.color.g + m.color.b;
      const lit = glow >= 0.8 * own || m.transparent; if (!lit) { m.emissiveIntensity *= 0.25; m.color.multiplyScalar(0.5); }
      done.set(m, lit ? new THREE.MeshBasicMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, side: m.side, depthWrite: m.depthWrite, toneMapped: false }) : m);
    }
    o.material = done.get(m);
  });
}

/** Somebody's other self: a .glb that plays its own loop, over and over, and has no way of walking. `lift` is how far its foot is
 *  off the floor when it stands by itself (a lantern hangs, a bowl's light sits on a sill); on a seat it rests on the cushion. Asleep, it
 *  plays at a quarter of its pace. */
export async function shapeRig(fig) {
  const gltf = await loadGltf(fig.url), lift = fig.lift ?? 0.5, size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3()).y, height = fig.height ?? size;
  const up = fig.height ? standUp(gltf.scene, height) : new THREE.Group().add(gltf.scene), obj = new THREE.Group();   // no height given: as big as it was made
  up.rotation.y = THREE.MathUtils.degToRad(fig.facing ?? 0); obj.add(up); up.position.y = lift;
  ownLight(gltf.scene);
  const mixer = new THREE.AnimationMixer(gltf.scene); for (const a of gltf.animations) mixer.clipAction(a).play();
  let want = lift, slow = 1;
  return {
    obj, height: lift + height, kind: "shape", canSit: true,
    idle(t, dt) { mixer.update(dt * slow); up.position.y += (want - up.position.y) * Math.min(1, dt * 3); },
    move() {},
    settle(p, seatH, top) { want = p === "sit" ? (top ?? seatH ?? 0.45) + 0.003 : p === "lie" ? Math.min(lift, 0.1) : lift; slow = p === "lie" ? 0.25 : 1; },
    lookAt() {},                                     // bodies.js turns the whole of it toward what it's looking at
    dispose() { mixer.stopAllAction(); gltf.scene.traverse((o) => { o.geometry?.dispose(); }); },
  };
}

/** Two bodies worn by turns: `still` at rest and `going` on the way somewhere. One draws in as the other comes out, on the spot.
 *  `when: "seated"` in the record keeps `still` for a seat, and they stand, or sleep, as the one that walks; `atHome` names the
 *  rooms where they are `still` whenever they've stopped (e.g. a lantern in the lookout). Nobody changes where people pass
 *  through (halls, stairs), nor in the first second of standing still: a walk said a step at a time pauses at every step. */
export function byTurns(away, going, { when, atHome = [] } = {}, home = null) {
  const obj = new THREE.Group(); obj.add(away.obj, going.obj);
  if (home) { home.obj.visible = false; obj.add(home.obj); }
  let still = away;
  const only = when === "seated";
  let walking = false, posture = "stand", room = null, passing = false, k = only ? 1 : 0, stood = 9;   // k: 0 still, 1 going; stood: seconds since the last step
  const up = () => walking || passing || (only && posture !== "sit" && !atHome.includes(room));
  const show = (leaving = false) => {
    // The destination is known before the first foot moves. Keep the departing
    // shape during its fade so the home one never appears at someone else's table.
    if (home && !walking && !passing && !leaving) {
      still.obj.visible = false;
      still = atHome.includes(room) ? home : away;
    }
    const a = Math.max(0, 1 - 2 * k), b = Math.max(0, 2 * k - 1);
    still.obj.visible = a > 0; going.obj.visible = b > 0;
    still.obj.scale.setScalar(Math.max(0.001, a)); going.obj.scale.setScalar(Math.max(0.001, b));
  };
  show();
  return {
    obj, kind: "byTurns", canSit: still.canSit, pace: going.pace, get height() { return k > 0.5 ? going.height : still.height; }, get busy() { return (k > 0 && k < 1) || (k > 0 && !up()); },
    idle(t, dt, root, leaving) {
      stood = walking ? 0 : stood + dt;
      k = Math.min(1, Math.max(0, k + (up() ? dt : stood < 1 ? 0 : -dt) / 0.5));
      show(leaving);
      if (still.obj.visible) still.idle(t, dt, root);
      if (going.obj.visible) going.idle(t, dt, root);
    },
    way(...a) { going.way?.(...a); },
    move(speed, len) { walking = speed > 0; going.move(speed, len); },
    settle(p, ...on) { posture = p; away.settle(p, ...on); home?.settle(p, ...on); going.settle(p, ...on); },   // they sit down, and then they change
    lookAt(p) { still.lookAt(p); going.lookAt(p); },
    setDusk(d) { still.setDusk?.(d); going.setDusk?.(d); }, setEye(e) { still.setEye?.(e); going.setEye?.(e); }, setWhere(w) { still.setWhere?.(w); going.setWhere?.(w); room = w?.room ?? null; passing = passingThrough(room, w?.place); },
    dispose() { away.dispose(); home?.dispose(); going.dispose(); },
  };
}

const RIGS = {
  skeletal: skeletalRig, procedural: proceduralRig,
  circles: async (fig) => circlesRig(fig, fig.file ? (await loadGltf(fig.url)).scene : undefined, softDot()),
  shape: async (fig) => {
    const still = await shapeRig(fig), w = fig.walker;
    if (!w || !RIGS[w.kind]) return still;
    const going = await RIGS[w.kind](w);
    let home = null;
    if (fig.homeShape?.url) {
      try { home = await shapeRig(fig.homeShape); }
      catch (e) { console.warn(`Home shape ${fig.homeShape.url} unavailable, keeping ${fig.id}: ${e.message}`); }
    }
    return byTurns(still, going, fig, home);
  },
};

/** A body: where someone is on the page, and the rig that shows it. It is made once per name and kept across every refresh. */
export function makeBody(name, color, opts = {}) {
  const root = new THREE.Group(); root.name = `body:${name}`;
  let onIt = false, rig = pegRig(color, opts.peg), path = [], speed = PACE, posture = "stand", out = 0, looking = null, gone = null, settleAtCut = null, restFace = null, seatH = null, seatTop = null, lean = null, dusk = 0, where = null;
  const support = () => posture === "sit" ? (seatTop ?? seatH ?? 0.45) + 0.05 * rig.height : 0;
  root.add(rig.obj);
  const body = {
    name, root, figure: null, get rig() { return rig; }, get moving() { return path.length > 0 || gone !== null; },
    /** Where it's going, while it goes: the last point of its way, or, leaving and arriving with nothing after, where it arrives;
     *  else null. */
    get bound() { return path.length ? path[path.length - 1] : gone; },
    get height() { return rig.height; },
    /** Whether it can take a seat: a peg can, a skeleton with a sit can; a stack of stones stands at the table instead. */
    /** How far its chair has laid it back, 0 to 1: the chair goes with it (things.js). */
    get laid() { return rig.laid ?? (lean && posture === "sit" && !this.moving ? 1 : 0); },
    get canSit() { return rig.canSit ?? (rig.kind === "peg" || (rig.kind === "skeletal" && rig.clips.includes("sit"))); },
    /** Put the body somewhere without walking it (a first sight, or in or out of a room parked away from the house). A fade it was in the
     *  middle of is over: left running, it took the body back where the fade was going. */
    place(p) { root.position.copy(p); if (gone || path.length) rig.move(0); path = []; gone = null; settleAtCut = null; out = 0; root.scale.setScalar(1); },
    /** Walk the way given: each point in turn, from where the body is now. A long way is walked briskly, never in a blink.
     *  `after`: the way goes on from the end of the one it is going, which it goes to the end first. Leaving and arriving, the way
     *  waits and is walked from where it arrives (two legs during one fade: the second took the first's place). */
    move(points, o = {}) {
      if (o.unseen) {   // Fade to the new place. A walk cut short here must actually stop.
        if (path.length) rig.move(0);
        gone = points[points.length - 1].clone();
        settleAtCut = o.settleAtCut ? { y: root.position.y, lift: support() } : null;
        out = 0; path = []; return;
      }
      path = [...(o.after ? path : []), ...points.map((p) => p.clone())];
      let len = 0, from = gone ?? root.position; for (const p of path) { len += from.distanceTo(p); from = p; }
      speed = Math.max(o.pace ?? rig.pace ?? PACE, len / LONGEST);   // a figure may walk at its own pace (a stack of stones is slower)
      if (path.length && !gone) rig.way?.(root.position, path, { after: !!o.after });
      rig.move(path.length ? speed : 0, len);
    },
    /** At rest: a posture, and the way to face if the rest has one (a seat faces its table, in radians). `seat` is the height a person's
     *  hips take, and `top` the height of the cushion itself where it isn't the same: what a shape is set down on (measured:
     *  the red armchair's cushion stands 5 cm over its hips, and the rocking chair's rushes sag 6 under). `lean`: how a chair
     *  that goes back lays its sitter, in degrees: { back: from upright, legs: under level }. */
    settle(p, face, seat, top, tips, exact) { lean = tips ?? null; onIt = exact === true; posture = POSTURES.has(p) ? p : "stand"; restFace = Number.isFinite(face) ? face : null; seatH = Number.isFinite(seat) ? seat : null; seatTop = Number.isFinite(top) ? top : seatH; if (!path.length && (!settleAtCut || out >= 1)) rig.settle(posture, seatH, seatTop, lean, onIt); },
    lookAt(p) { looking = p; rig.lookAt(p); },
    /** How far into the evening it is (0 day, 1 night): a figure's own light comes up with it. */
    setDusk(d) { dusk = d; rig.setDusk?.(d); },
    /** Which room it's in, and whether that's out of doors: `{ room, outside }`. */
    setWhere(w) { where = w; rig.setWhere?.(w); },
    /** Where the eye looking at it is (the page's camera): a veil thins as it comes close. */
    setEye(e) { rig.setEye?.(e); },
    /** Every frame. True while anything about it is still changing, so the page knows not to rest. */
    idle(t, dt) {
      if (gone) {                                    // shrink away, move, grow back
        const before = out < 1;
        out += dt / 0.35; const k = out < 1 ? 1 - out : out < 2 ? out - 1 : 1;
        if (out >= 1 && !root.position.equals(gone)) root.position.copy(gone);
        // Changing from the bench to a sleeping spot: never lie down at the old
        // mark, or spin the length of a sleeper through the furniture at the new one.
        if (settleAtCut) {
          if (before && out >= 1 && !path.length) {
            if (restFace !== null) root.rotation.y = restFace;
            rig.settle(posture, seatH, seatTop, lean, onIt);
          }
          // Shrink toward seated hips, a twentieth of the figure above the cushion.
          root.position.y = out < 1 ? settleAtCut.y + settleAtCut.lift * (1 - k) : gone.y + support() * (1 - k);
        }
        root.scale.setScalar(Math.max(0.001, k));
        if (settleAtCut) root.updateMatrixWorld(true);
        if (out >= 2) {
          gone = null; settleAtCut = null; root.scale.setScalar(1); rig.settle(posture, seatH, seatTop, lean, onIt);
          if (path.length && rig.way) { let len = 0, from = root.position; for (const q of path) { len += from.distanceTo(q); from = q; } rig.way(root.position, path); rig.move(speed, len); }   // the way that waited
        }
      } else if (path.length) {
        const to = path[0], d = to.distanceTo(root.position), step = speed * dt;
        const dx = to.x - root.position.x, dz = to.z - root.position.z;
        if (dx * dx + dz * dz > 1e-4) root.rotation.y = turnToward(root.rotation.y, Math.atan2(dx, dz), dt * 8);   // facing the way it goes
        if (d <= step) { root.position.copy(to); path.shift(); if (!path.length) { rig.move(0); rig.settle(posture, seatH, seatTop, lean, onIt); } }
        else root.position.addScaledVector(to.clone().sub(root.position), step / d);
      } else if (restFace !== null) {
        root.rotation.y = turnToward(root.rotation.y, restFace, dt * 4);   // sitting down the way the seat faces
      } else if (looking && posture === "stand" && rig.kind !== "procedural") {
        const dx = looking.x - root.position.x, dz = looking.z - root.position.z;   // standing, the whole body turns a little toward it too
        if (dx * dx + dz * dz > 0.04) root.rotation.y = turnToward(root.rotation.y, Math.atan2(dx, dz), dt * 1.5);
      }
      rig.idle(t, dt, root, !!gone && out < 1);   // before the midpoint of a fade the body is still in the old room
      // A walk or a fade wakes the page to full pace. A dressed figure's breathing, lean or settle keeps changing too,
      // but it plays at the page's resting pace (life.js asks for 80 ms while one stands in view): waking on it every
      // frame held the page at the screen's full rate for as long as one figure was dressed (the human behind this repository:
      // "flailing the GPU").
      return this.moving || !!rig.busy;             // and the second or so a rig takes to change or to come to rest (it ends by itself)
    },
    /** Put on a figure (once it has loaded); the peg stays if it can't. */
    async dress(fig) {
      const make = fig && RIGS[fig.kind];
      if (!make || body.figure === fig.url) return false;
      body.figure = fig.url;
      try {
        const next = await make(fig);
        if (body.figure !== fig.url) { next.dispose(); return false; }   // dressed in something else meanwhile
        root.remove(rig.obj); rig.dispose(); rig = next; root.add(rig.obj);
        rig.settle(posture, seatH, seatTop, lean, onIt); rig.setDusk?.(dusk); if (where) rig.setWhere?.(where); if (path.length) { let len = 0, from = root.position; for (const p of path) { len += from.distanceTo(p); from = p; } rig.way?.(root.position, path); rig.move(speed, len); } if (looking) rig.lookAt(looking);
        return true;
      } catch (e) { body.figure = null; console.warn(`body ${name}: ${fig.url} didn't load, so a peg: ${e.message}`); return false; }
    },
    /** Back to the plain peg it began as, when there's no figure for them any more. Clearing `figure` first also sends any
     *  figure still loading away when it lands (dress checks it). */
    undress() {
      if (!body.figure) return false;
      body.figure = null;
      const next = pegRig(color, opts.peg);
      root.remove(rig.obj); rig.dispose(); rig = next; root.add(rig.obj);
      rig.settle(posture, seatH, seatTop); rig.setDusk?.(dusk); if (where) rig.setWhere?.(where);
      return true;
    },
    dispose() { rig.dispose(); root.removeFromParent(); },
  };
  return body;
}

function turnToward(a, b, k) {
  let d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return a + d * Math.min(1, k);
}
