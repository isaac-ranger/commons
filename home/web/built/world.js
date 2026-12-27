// The home, standing: the real house as it was built in Godot (baked to glTF), in its own grounds, seen from outside like a
// place in a game. Nothing here is a plan drawn again: every wall, roof, gate and tree is the built one.
import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { instanceRepeatedMeshes } from "./baked-instances.js";
import { shareTextureSources } from "./baked-textures.js";
import { createDresser } from "./dress.js";
import { mergeStatic, pruneEmpty } from "./merge.js";
import { createWind } from "./wind.js";
import { createSway } from "./sway.js";
import { createWater } from "./water.js";
import { createWaterside, leafMaterial } from "./waterside.js";
import { createMirror } from "./mirror.js";
import { createRail } from "./lamp-rail.js";
import { createAirLeaves } from "./air-leaves.js";
import { buildLand, groundMaterial, asCountry } from "./land.js";
import { createCraft } from "./craft.js";
import { createThings } from "./things.js";
import { createVerdemere } from "./verdemere.js";
const apart = new URLSearchParams(location.search).has("apart");   // ?apart leaves every mesh its own draw, to compare

export { THREE };

/** The sky as a dome you stand inside: a deep colour overhead, a pale one at the horizon, and a glow where the sun is. */
function makeSky() {
  const u = { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, night: { value: 0 } };
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: u,
    vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vD; uniform vec3 top, horizon, sunDir, sunCol; uniform float night;
      float h(vec3 p){ return fract(sin(dot(floor(p), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main(){ vec3 d = normalize(vD); float up = clamp(d.y, -0.2, 1.0);
        vec3 c = mix(horizon, top, pow(smoothstep(-0.05, 0.75, up), 0.6));
        float s = max(dot(d, sunDir), 0.0); c += sunCol * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.35);
        float st = step(0.9985, h(d * 420.0)) * night * smoothstep(0.02, 0.3, d.y); c += vec3(st);
        gl_FragColor = vec4(c, 1.0); }` });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 16), m);
  dome.renderOrder = -10; dome.frustumCulled = false;
  return { dome, u };
}

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = true;
  // three.js stops at each program's first use to ask the driver for its build log, and the page waits: 1.8 s of one walk through the house
  // (on the GPU). A house that is served has no use for the log; open the page with ?shaders to have it read again.
  renderer.debug.checkShaderErrors = new URLSearchParams(location.search).has("shaders");
  renderer.shadowMap.autoUpdate = false;          // the house stands still: its shadows are drawn again only when the sun moves

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog("#cfe2ec", 260, 2600);
  const sky = makeSky(); scene.add(sky.dome);
  const pmrem = new THREE.PMREMGenerator(renderer), skyScene = new THREE.Scene();
  skyScene.add(new THREE.Mesh(sky.dome.geometry, sky.dome.material));

  const hemi = new THREE.HemisphereLight("#dcebf7", "#6b7a4a", 0.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight("#fff1d6", 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera; sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75; sc.near = 10; sc.far = 420;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.08;
  scene.add(sun, sun.target);

  // The house's own lights, for when the sun is down: the porch, the hearth, the kitchen, the gate, the landing, the Glade's fire.
  // They cast no shadows, so their warmth spills onto the walls and the lawn around them the way a lit house does at night.
  // Inside the rooms, at their first strength, reaching 30 m and barely falling off, they lit each room evenly from wall to wall,
  // like a bare bulb at noon: the kitchen at night read as an interrogation room. Measured at Eye level in the kitchen at night (frame mean 0.36, of which
  // these lamps were all but 0.07), they are a third as strong and fall off with the square of the distance within 14 m, so a room
  // has a pool of light and dim corners (0.15).
  const LAMP_SCALE = 0.35, rail = createRail(THREE, scene);
  // (`out` says a lamp stands out of doors: in no room of the bake. Those keep their first strength and reach, so the grounds still
  // have their pools of lamplight at night. `room` says whose lamp it is.)
  const OUT = { out: true }, LIVING = { room: "living" };
  const lamps = [[-9.6, 2.9, -7.2, "#ffc983", 70], [-0.6, 1.5, 0.4, "#ff9a4a", 60, LIVING], [-9.6, 4.5, -0.6, "#ffd9a0", 60], [8.1, 2.2, -0.6, "#ffe2b0", 19], [-1.8, 5.6, -0.6, "#ffd08a", 34, LIVING],
    [-7.5, 2.2, 13.3, "#ffc983", 40, OUT], [-9.6, 2.8, -18.2, "#ffb347", 40, OUT], [22.8, 1.2, -1.2, "#ff8a3a", 55, OUT], [12.9, 2.2, 8.1, "#ffd9a0", 28], [-15.6, 2.2, 8.1, "#9fd0e6", 28]]
    .map(([x, y, z, col, base, { out, room } = {}]) => {
      const l = out ? new THREE.PointLight(col, 0, 30, 1.7) : new THREE.PointLight(col, 0, 14, 2);
      l.position.set(x, y, z); const home = { at: l.position.clone(), color: l.color.clone(), reach: l.distance, decay: l.decay };
      Object.assign(l.userData, { base: out ? base : base * LAMP_SCALE, room, out, full: 0, dim: 1, home, here: home, loan: null, share: 1 }); scene.add(l); return rail.hang(l);
    });
  // They light the house for someone looking at it from the garden, and they go through walls. Looked at from inside, two of them hung
  // in the middle of the living room over a bare 48 at the ceiling. Inside,
  // the living room's own two go out, for the hearth to light it (hearth.js), and from a seat every other lamp is far away.
  //
  // Every other room was built with lamps of its own (the kitchen's two pendants, the library's reading lamp, the workshop's three). A
  // page can't afford them all, so loading put them out, and a room you opened was lit by one bare bulb at the ceiling. Where they hang
  // is noted as each piece comes. While a room is open, up to three of the house's indoor lamps are lent to it: each goes out, comes on
  // again where one of the room's own hangs, in that lamp's colour, and goes home when you step back out. So the room has pools of light
  // and dim corners, the way it has in the world, and the page draws no more lamps than it did (three more cost 7% of every frame).
  //
  // A hall has a lantern every six metres and is thirty long, so it's lent the three nearest your eyes, and they're handed on as you walk.
  const OWN_SCALE = 5.5, OWN_MOST = 16, HALL_MOST = 9, FILL = 3, ALONE = 14, ownLamps = [];
  let inside = null;                                // { room, seated, hall, box, own } while a room is open or sat in, or a hall walked down
  const within = (p, b) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1 && p.y > b.floorY && p.y < b.ceiling + 0.9;
  function dimOf({ home, room, loan }) {
    if (!inside || loan) return 1;
    if ((inside.room === "living" && room === "living") || (inside.own && within(home.at, inside.box))) return 0;
    return inside.seated ? 0.1 : 0.4;
  }
  function easeLamps(dt) {
    if (inside?.box.hall) lightOwn(inside.box);
    for (const l of lamps) {
      const u = l.userData, place = u.loan ?? u.home, away = u.here !== place;
      u.dim += ((away ? 0 : dimOf(u)) - u.dim) * Math.min(1, dt * (away ? 9 : 3));
      if (away && u.dim < 0.02) { u.here = place; u.dim = 0; l.position.copy(place.at); l.color.copy(place.color); l.distance = place.reach; l.decay = place.decay; }   // out before it's lit somewhere else
      l.intensity = u.dim * (u.here === u.home ? u.full : u.here.light * u.share * (1 - 0.6 * lastDay));
    }
  }
  function noteLamp(piece, l) {
    if (piece === "living" || !l.parent) return;    // its fire lights the living room (hearth.js)
    ownLamps.push({ at: l.getWorldPosition(new THREE.Vector3()), color: l.color.clone(), light: Math.min(l.intensity, 1.5) * OWN_SCALE, reach: 2.2 * (l.distance || 6), decay: 2 });
  }
  /** Lend the room its lamps (or, with no room, call them home): the ones that carry furthest first, or the nearest in a hall; not a spot over a picture, and never two in one place. How many it has lit. */
  function lightOwn(box) {
    const pick = [], first = box?.hall ? (a, b) => a.at.distanceToSquared(camera.position) - b.at.distanceToSquared(camera.position) : (a, b) => b.light * b.reach - a.light * a.reach;
    if (box) for (const o of ownLamps.filter((o) => within(o.at, box)).sort(first)) if (pick.length < 3 && pick.every((p) => p.at.distanceTo(o.at) > 1)) pick.push(o);
    const share = Math.min(1, (box?.hall ? HALL_MOST : OWN_MOST) / pick.reduce((sum, o) => sum + o.light, 1e-6));   // three lamps in a room share the light, they don't treble it
    const us = lamps.map((l) => l.userData).filter((u) => !u.out);
    for (const u of us) if (u.loan && !pick.includes(u.loan)) u.loan = null;
    if (!pick.length) return 0;
    const mid = new THREE.Vector3((box.x0 + box.x1) / 2, box.floorY, (box.z0 + box.z1) / 2), far = (u) => within(u.home.at, box) ? Infinity : u.home.at.distanceTo(mid);
    const free = us.filter((u) => !u.loan).sort((a, b) => far(b) - far(a));   // the one hung in this very room first (it's out anyway), then the furthest off
    for (const o of pick) { const u = us.find((u) => u.loan === o) ?? free.shift(); u.loan = o; u.share = share; }
    return pick.length;
  }

  const camera = new THREE.PerspectiveCamera(28, 1, 1, 6000);
  const view = { target: new THREE.Vector3(3, 2, 1), az: 2.5, el: 0.62, dist: 150 };   // az: the compass bearing the camera stands at, from north through east
  // Looking out from where someone is, not at the house from over it: the camera stands at their eyes and a drag turns their head.
  const eye = { on: false, at: new THREE.Vector3(), az: 0, tilt: 0 };   // az as the view's own (a face at f looks along az -f); tilt: up is more
  let blend = null;                                // from one way of looking to the other: the picture the camera had, eased into the next
  function lookFrom(on, seconds = 1.3) {
    if (eye.on === on && seconds > 0.01) return;   // no time at all is a cut, and drops whatever was easing
    blend = { p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov, t: 0, seconds };
    eye.on = on; eye.fov = 62; flight = null; wake();
  }
  function placeEye() {
    const c = Math.cos(eye.tilt);
    camera.position.copy(eye.at);
    camera.lookAt(eye.at.x - Math.sin(eye.az) * c, eye.at.y + Math.sin(eye.tilt), eye.at.z + Math.cos(eye.az) * c);
  }
  const wasQ = new THREE.Quaternion(), wasP = new THREE.Vector3();
  function easeBlend(dt) {
    const fov = eye.on ? eye.fov : null;
    if (!blend) { if (fov && camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); } return false; }
    blend.t = Math.min(1, blend.t + dt / blend.seconds);
    const k = blend.t * blend.t * (3 - 2 * blend.t);
    wasP.copy(camera.position); wasQ.copy(camera.quaternion);
    camera.position.lerpVectors(blend.p, wasP, k); camera.quaternion.slerpQuaternions(blend.q, wasQ, k);
    camera.fov = blend.fov + ((fov ?? 28) - blend.fov) * k; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    if (blend.t >= 1) blend = null;
    return true;
  }
  function place() {
    if (eye.on) { placeEye(); camera.updateMatrixWorld(); return; }
    const c = Math.cos(view.el), d = view.dist;
    camera.position.set(view.target.x + Math.sin(view.az) * c * d, view.target.y + Math.sin(view.el) * d, view.target.z - Math.cos(view.az) * c * d);
    camera.lookAt(view.target);
    // lookAt turns the camera but leaves its matrices as they were until the next draw. The name tags are placed between the two, so
    // while the view was being turned they were laid out with last frame's turn and swam against the house.
    camera.updateMatrixWorld();
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight, r = renderer.getPixelRatio();
    // (rounded down, as setSize itself rounds: rounded to the nearest, a display scaled by 1.25 or 1.75 never matched, and the canvas was made anew on every frame)
    if (canvas.width !== Math.floor(w * r) || canvas.height !== Math.floor(h * r)) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    mirror.size(canvas.width, canvas.height);
  }
  /** The sun where the sky says it is: elevation above the horizon and azimuth from north through east, in degrees. Returns 0 (night) to 1 (day). */
  // The sky's light is there from the first frame, before the hour is known: when it arrived later, every material drawn while the house
  // loaded was made again with it (37 of them), as with a lamp (lamp-rail.js).
  let envMap = pmrem.fromScene(skyScene, 0, 1, 5000).texture, houseExposure = renderer.toneMappingExposure, lastNight = 0, lastDay = 1;
  scene.environment = envMap; scene.environmentIntensity = 0.5;
  let privateSky = false, sunAt = 1.3, openAt = 0.5;
  /** Under After Rain's own sky the sun and the sky's light are turned down to nothing, not taken away: taken away, every material was made again (lamp-rail.js). */
  function ownSky() { sun.intensity = privateSky ? 0 : sunAt; scene.environmentIntensity = privateSky ? 0 : openAt; }
  const sunDir = new THREE.Vector3(0, 1, 0), houseAim = new THREE.Vector3();   // where the light comes from, and the ground its shadows are drawn round
  function aimSun() {
    const at = SHADED.get(activePocket) ?? houseAim;
    sun.position.copy(sunDir).multiplyScalar(220).add(at); sun.target.position.copy(at); sun.target.updateMatrixWorld();
  }
  function setSun(elevation, azimuth) {
    const e = THREE.MathUtils.degToRad(elevation < -4 ? 38 : Math.max(elevation, 6)), a = THREE.MathUtils.degToRad(elevation < -4 ? azimuth + 150 : azimuth);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    sunDir.copy(dir); if (activePocket === null) houseAim.copy(view.target);   // only from the house itself: any room's own scene is kilometres off
    aimSun();
    const day = THREE.MathUtils.clamp((elevation + 6) / 16, 0, 1), low = 1 - THREE.MathUtils.clamp(Math.abs(elevation - 2) / 14, 0, 1);
    // by night the same lamp is the moon: lower, bluer, and the house still stands in it
    const night = 1 - day; lastNight = night; lastDay = day;
    for (const [m, base] of dayPanes) m.emissiveIntensity = base * day;
    for (const l of lamps) l.userData.full = l.userData.base * night;
    dresser.setNight(THREE.MathUtils.clamp(-elevation / 4, 0, 1));   // the headset clock's lamps_on: out till the sun is down, full at 4° under
    dresser.setEvening(THREE.MathUtils.clamp((7 - elevation) / 7, 0, 1));
    houseExposure = 1.05;   // it rose to 1.45 by night everywhere, which made every lamp-lit room brighter in the dark than by day; the draw lifts it from far out only
    renderer.toneMappingExposure = privateSky ? 1.05 : houseExposure;
    sunAt = 1.3 + 1.45 * day; openAt = 0.5 + 0.35 * day; ownSky();
    sun.color.set("#7f9be0").lerp(new THREE.Color("#fff1d6"), day).lerp(new THREE.Color("#ff9a4a"), low * 0.8 * day);
    hemi.intensity = 0.5 + 0.08 * day;
    hemi.color.set("#3a4a80").lerp(new THREE.Color("#dcebf7"), day);
    sky.u.top.value.set("#0b1230").lerp(new THREE.Color("#4f8fd0"), day).lerp(new THREE.Color("#6a5a8a"), low * 0.35);
    sky.u.horizon.value.set("#27325c").lerp(new THREE.Color("#d5e6f0"), day).lerp(new THREE.Color("#f2a66a"), low * 0.8);
    sky.u.sunDir.value.copy(new THREE.Vector3(Math.sin(a) * Math.cos(THREE.MathUtils.degToRad(elevation)), Math.sin(THREE.MathUtils.degToRad(elevation)), -Math.cos(a) * Math.cos(THREE.MathUtils.degToRad(elevation))));
    sky.u.sunCol.value.set("#fff3d0").lerp(new THREE.Color("#ffb060"), low).multiplyScalar(day > 0.02 ? 1 : 0);
    sky.u.night.value = 1 - day;
    scene.fog.color.copy(sky.u.horizon.value);
    envMap?.dispose(); envMap = pmrem.fromScene(skyScene, 0, 1, 5000).texture;
    scene.environment = envMap;
    water.setSky({ top: sky.u.top.value, horizon: sky.u.horizon.value, glow: sky.u.sunCol.value, way: sky.u.sunDir.value, open: openAt,
      sun: { color: sun.color, intensity: sunAt, down: dir.y }, night: THREE.MathUtils.clamp(-elevation / 4, 0, 1) });
    verdemere?.setSky({ horizon: sky.u.horizon.value, night });
    renderer.shadowMap.needsUpdate = true; mirror.stale();
    return day;
  }

  // The air: one wind for the whole picture, the water it ruffles (water.js) and the plants that bend by it (wind.js, sway.js).
  const wind = createWind(), water = createWater(wind), waterside = createWaterside(water);
  const mirror = createMirror(renderer, { level: water.LEVEL }); water.setMirror(mirror);   // what the water mirrors (mirror.js)
  const pieces = new Map(), sources = new WeakMap(), dresser = createDresser(water, wind);
  // Pocket rooms have their own authored lights and materials. Keep each World_* subtree
  // out of the main house's scenery, clipping and mesh-merging passes.
  const pockets = new Map(), building = new Set();   // building: come, but not yet ready to be drawn
  let activePocket = null;
  // A room open to the sky, whose own timbers shade its own floor. A pocket stands kilometres from the house, outside the ground the sun's
  // shadows are drawn on, so the scaffold had real sun on its posts and no shadow under them. While someone is in one of these the sun is
  // aimed at the middle of it, and at the house again when they leave. Only the rooms whose keeper has said so: one word to add yours.
  // (The scaffold's lanterns are a noon line: at noon each one's shadow crosses the middle of the walk.)
  // (The lookout stands 18 m over its ground, so a low sun lays the tower a long way out across the trees, and its cab is glass on four
  // sides: whatever can be seen through lets the sun through too, or the panes would shade the cab like boards.)
  const SHADED = new Map([["World_scaffold", null], ["World_river", null], ["World_lookout", null], ["World_trailhead", null]]);
  const seeThrough = (o) => [o.material].flat().some((m) => m?.transparent);
  // A room with a country of its own puts the house's away while someone is in it. The lookout's forest floor is 18 m down and its
  // tallest crown stops at -1.9; the house's far sea lies at -1.4 out to 8 km, so all 900 trees and the freeway were under half a metre
  // of water and more. The sun and the sky are the same ones for everybody and stay.
  const OWN_COUNTRY = new Set(["World_lookout"]);
  /** A pocket that isn't baked: drawn by its own rules under its own sky, and stood here whole (the lamp path, lamp-path.js). */
  const AFTER_RAIN = "World_after-rain", OWN_SKY = new Set([AFTER_RAIN]);
  function standPocket(root) { OWN_SKY.add(root.name); root.traverse((o) => { if (o.isPointLight) rail.hang(o); }); root.visible = root.name === activePocket; scene.add(root); pockets.set(root.name, root); }
  function showPocket(name) {
    if (activePocket === name) return false;
    activePocket = name;
    // After Rain's blue hour belongs to the room, at any hour in the house.
    privateSky = OWN_SKY.has(name);
    for (const outside of [sky.dome, hemi, scene.getObjectByName("country"), scene.getObjectByName("sea"), scene.getObjectByName("world-ground"), verdemere?.group, verdemere?.overlay]) if (outside) outside.visible = !privateSky;
    if (OWN_COUNTRY.has(name)) for (const land of ["country", "sea", "world-ground"]) { const o = scene.getObjectByName(land); if (o) o.visible = false; }
    ownSky();
    renderer.toneMappingExposure = privateSky ? 1.05 : houseExposure;
    aimSun();
    for (const [id, room] of pockets) room.visible = id === name;
    renderer.shadowMap.needsUpdate = true;
    mirror.stale();
    wake();
    return true;
  }
  const sway = createSway(wind, dresser.kit, dresser.terrain, (x, z) => landUnder(x, z));
  const airLeaves = createAirLeaves(wind, { paint: leafMaterial({ roughness: 0.9 }) }); scene.add(airLeaves.mesh);   // the maples' leaves on the wind (air-leaves.js)
  // Past the built ground the land is only sketched: one wide sheet of country running north and west to the horizon, and the sea
  // to the east and south, so that from far up the garden does not end in mid-air. Nothing here is built; it is a backdrop.
  // The land and water inside the world's ground (x -2700..3600, z -1000..2800) are drawn from it (land.js, base/ground):
  // the lake, its new land and barrier, the cut, the Weir's river and the sea near them. Past that the sketch goes on as before: the
  // country north and west, the sea east and south, each a sheet with the ground's square left open.
  const GROUND = [-2700, -1000, 3600, 2800];
  const groundLook = groundMaterial(THREE, { frost: dresser.frost });   // the world's land, as its cover and the season have it (land.js)
  {
    const [gx0, gz0, gx1, gz1] = GROUND, P = (pts) => new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const north = [[-6000, -6000], [3350, -6000], [3350, gz0], [gx0, gz0], [gx0, 860], [-6000, 900]];   // the country, round the ground's square
    const country = new THREE.Mesh(asCountry(THREE, new THREE.ShapeGeometry(P(north))), groundLook);   // the land's own look, so no seam shows
    country.rotation.x = -Math.PI / 2; country.position.y = 1.6; country.receiveShadow = false; country.name = "country";   // the far country, a low plain 1.6 m over the lake as the ground has it, so the river above the house has banks
    const open = P([[-8000, -8000], [8000, -8000], [8000, 8000], [-8000, 8000]]);
    open.holes.push(P([[-6000, -6000], [3350, -6000], [3350, gz0], [gx1, gz0], [gx1, gz1], [gx0, gz1], [gx0, 860], [-6000, 900]]));
    const sea = new THREE.Mesh(new THREE.ShapeGeometry(open), dresser.kit.sea);
    sea.rotation.x = -Math.PI / 2; sea.position.y = -1.4; sea.name = "sea"; sea.renderOrder = water.ORDER; water.wets.push(sea);
    scene.add(country, sea);
  }
  const worldGround = new THREE.Group(); worldGround.name = "world-ground"; scene.add(worldGround);
  let windSheet = null, windOverWater = null;   // the air's sheet of the world's wind, and the land's way of laying it on its waters
  // the lake's craft, where the lake tells the world they are (craft.js; lake-craft.js)
  const craft = createCraft(THREE, { scene, camera });
  // Verdemere island in the southern sea: Two Quills Cove and its emergent quantum interior (verdemere.js)
  const verdemere = createVerdemere(THREE, { scene });
  buildLand(THREE, { water, material: groundLook, frost: dresser.frost, base: new URL("./world-ground/world.ground", import.meta.url).href }).then(({ land, waters, setWind, levels }) => {
    windOverWater = setWind; setWind(windSheet); craft.setLevel(levels?.["the lake"]);
    worldGround.add(land);
    for (const { mesh } of waters) { worldGround.add(mesh); water.wets.push(mesh); }
    // the bake's sheet of sea at the river's old mouth: the lake and its land stand there now
    scene.traverse((o) => { if (o.name === "SeaAtThePoint") o.visible = false; });
    renderer.shadowMap.needsUpdate = true; mirror.stale(); wake();
  }).catch((e) => console.warn("the world's ground couldn't be drawn; the sketch stands", e));
  // Looking in: everything above one room's ceiling, inside that room's own walls, is not drawn. The rest of the house stays whole.
  const P = (x, y, z, c) => new THREE.Plane(new THREE.Vector3(x, y, z), c), OPEN = 60;
  const cut = [P(0, -1, 0, 1e6), P(-1, 0, 0, 0), P(1, 0, 0, 0), P(0, 0, -1, 0), P(0, 0, 1, 0)], cutTo = { y: null };
  const lamp = rail.hang(new THREE.PointLight("#ffd9a0", 0, 26, 1.6)); scene.add(lamp);
  function lookInto(box) {                         // box: { x0, x1, z0, z1, ceiling, floorY, light?, room?, seated?, walls? } or null to close the house again
    // The cut may be wider than the room, to take the near walls down with it (the visitors' page). Then `walls` is the room itself: the
    // lamps and the bulb go by that. By the wide box they went to the rooms next door, and the kitchen was black.
    const walls = box && { ...box, ...box.walls }, own = lightOwn(walls);
    inside = box ? { room: box.room, seated: !!box.seated, box: walls, own } : null; dresser.setIndoors(!!box?.seated);
    lamp.userData.night = own ? FILL : ALONE;       // the bulb's most after dark: a little fill, or all a room with no lamp of its own has
    if (!box) { cutTo.y = OPEN; lamp.userData.to = 0; return; }
    if (box.seated) {                              // from a seat the roof stays on, and only the light is the room's
      cutTo.y = OPEN; lamp.position.set((walls.x0 + walls.x1) / 2, box.floorY + 2.4, (walls.z0 + walls.z1) / 2); lamp.userData.to = box.light ?? 10; return;
    }
    cut[1].constant = box.x0; cut[2].constant = -box.x1; cut[3].constant = box.z0; cut[4].constant = -box.z1;
    if (cut[0].constant > OPEN) cut[0].constant = OPEN;
    cutTo.y = box.ceiling;
    lamp.position.set((walls.x0 + walls.x1) / 2, box.floorY + 2.7, (walls.z0 + walls.z1) / 2); lamp.userData.to = box.light ?? 48;
  }
  function easeCut(dt) {
    easeLamps(dt);
    const bulb = lamp.userData.to ?? 0;
    lamp.intensity += (bulb + (Math.min(bulb, lamp.userData.night ?? ALONE) - bulb) * lastNight - lamp.intensity) * Math.min(1, dt * 3);
    if (cutTo.y === null) return false;
    const d = cutTo.y - cut[0].constant;
    cut[0].constant += d * Math.min(1, dt * 4.5);
    if (Math.abs(d) < 0.02) { cut[0].constant = cutTo.y === OPEN ? 1e6 : cutTo.y; cutTo.y = null; }
    return true;
  }
  const down = new THREE.Raycaster();
  /** How high the house's own top is over a spot: where a chimney ends, for one. Read off the footing's shelf (below), not through every
   *  triangle of every piece: the hearth's smoke asks at 25 spots, and that held the opening page 1.7 s. So a plant, water or a string
   *  of lights isn't a roof, where a line through everything stopped at them. */
  function roofAt(x, z) {
    const box = new THREE.Box3(new THREE.Vector3(x, -1e4, z), new THREE.Vector3(x, 80, z)), here = new Set();
    for (const [id, r] of pieces) if (id !== "grounds" && boundsOf(id, r).intersectsBox(box)) fromShelf(footing(id, r), box, here);
    down.set(new THREE.Vector3(x, 80, z), new THREE.Vector3(0, -1, 0));
    const hit = down.intersectObjects([...here], false)[0];
    return hit ? hit.point.y : 0;
  }
  /** Where someone stands outside: on a flat deck just above the land if there is one (a footbridge, the landing, the stage),
   *  else on the land. People stood on the land under the decks, 0.56 to 0.65 m down through the boards.
   *  The line starts 1.2 m over the land, so tree canopies are never stood on; a face that looks up counts, level or
   *  sloped, and a plant never does. */
  const deckDown = new THREE.Raycaster(), boxOf = new Map(), footingOf = new Map(), SQUARE = 4;
  // What the feet read: every drawn piece of the house whose box holds the spot or the line, not the grounds alone. The porch boards,
  // the gate's threshold and every room's floor are in the house's own pieces, and the page stood people and walked them as if they
  // weren't there, where the sweep's probe saw them.
  // Read on a shelf of parts filed by the 4 m squares they cover, so a foot reads only its own squares. A merged mesh (merge.js: one
  // per material across a whole piece, up to 370 m across) is cut into 4 m squares that share its vertices: a ray down tested all
  // 339,173 of the grounds' merged triangles, 16 ms a ray, and a walk up the ridge's first turn held the page 19 s (measured on the
  // GPU). Each copy of a repeated model is its own part (a ray at the far side tested all 3,567 copies of the hill brush), and
  // a model is in parts too (a foot under the ridge's conifers read 20,000 triangles a tree). Made once, the first time a foot is there.
  const shelf = () => ({ cells: new Map(), wide: [] });
  // Plants are walked through, never on: a slope counts as footing now, and a leaf is a slope (the probe's own list).
  const PLANT = /grass|brush|canopy|fern|flower|reed|leaf|leaves|petal|needle|weed|clover|sedge|rush|heather|bracken|mushroom|blade/i;
  const plant = (o) => { for (let p = o, k = 0; p && k < 6; p = p.parent, k++) if (PLANT.test(p.name)) return true; return [o.material].flat().some((m) => PLANT.test(m?.name ?? "")); };
  // Nor is water stood on (only the bank under it), nor a see-through sheet that isn't the land: the stream's surface held a walker
  // between the north-west stone and the west bridge, and a quad at 70% at the water's height beside the rocks.
  const unfooted = (o) => [o.material].flat().some((m) => m && ((/^water:/.test(m.name ?? "") && m.name !== "water:bank") || (m.transparent && m.opacity < 0.95)));
  function shelve(f, o) {
    if (plant(o) || (unfooted(o) && !dresser.terrain.includes(o))) return;
    const v = new THREE.Vector3(), w = new THREE.Box3();
    // each part goes in the squares its box covers; a part wider than 32 m is read everywhere
    const file = (q, box) => {
      const i0 = Math.floor(box.min.x / SQUARE), i1 = Math.floor(box.max.x / SQUARE), j0 = Math.floor(box.min.z / SQUARE), j1 = Math.floor(box.max.z / SQUARE);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) { f.wide.push(q); return; }
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = i * 100003 + j; const c = f.cells.get(k); if (c) c.push(q); else f.cells.set(k, [q]); }
    };
    const part = (geometry, material, matrix, box) => {
      const q = new THREE.Mesh(geometry, material); q.matrixAutoUpdate = false; q.matrixWorld.copy(matrix); q.userData.of = o;
      q.userData.box = w.copy(box).applyMatrix4(matrix).clone(); file(q, q.userData.box);
    };
    const g = o.geometry, pos = g.attributes.position, idx = g.index, n = (idx ? idx.count : pos.count) / 3;
    if (!g.boundingBox) g.computeBoundingBox();
    o.updateWorldMatrix(true, false);
    if (o.isInstancedMesh) {
      const m = new THREE.Matrix4(), chunks = chunksOf(g);
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); for (const c of chunks) part(c, o.material, m, c.boundingBox); }
      return;
    }
    if (Array.isArray(o.material) || n < 256) { part(g, o.material, o.matrixWorld, g.boundingBox); return; }
    const at = (t, k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k), cells = new Map(), m = o.matrixWorld, mid = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, at(t, k)).applyMatrix4(m); x += v.x / 3; y += v.y / 3; z += v.z / 3; }
      mid[t * 3] = x; mid[t * 3 + 1] = y; mid[t * 3 + 2] = z;
      const key = Math.floor(x / SQUARE) * 100003 + Math.floor(z / SQUARE);
      const c = cells.get(key); if (c) c.push(t); else cells.set(key, [t]);
    }
    // a dense square is cut again, half a metre across and a metre high: the kitchen's paint put 38,185 triangles in one square, and
    // a foot there read 103,036 triangles, 35 ms a reading; and what is still dense is halved (below)
    for (const [key, tris] of [...cells]) {
      if (tris.length <= 400) continue;
      cells.delete(key);
      for (const t of tris) { const k2 = `${Math.floor(mid[t * 3] * 2)},${Math.floor(mid[t * 3 + 1])},${Math.floor(mid[t * 3 + 2] * 2)}`; const c = cells.get(k2); if (c) c.push(t); else cells.set(k2, [t]); }
    }
    for (const tris of [...cells.values()].flatMap((tris) => halved(tris, mid))) {
      const index = new Uint32Array(tris.length * 3), box = new THREE.Box3();
      tris.forEach((t, j) => { for (let k = 0; k < 3; k++) { index[j * 3 + k] = at(t, k); box.expandByPoint(v.fromBufferAttribute(pos, index[j * 3 + k])); } });
      const sub = new THREE.BufferGeometry(); sub.setAttribute("position", pos); sub.setIndex(new THREE.BufferAttribute(index, 1));
      sub.boundingBox = box; sub.boundingSphere = box.getBoundingSphere(new THREE.Sphere());   // its own triangles, not every vertex it shares
      part(sub, o.material, m, box);
    }
  }
  const fromShelf = (f, box, out) => {
    const i0 = Math.floor(box.min.x / SQUARE), i1 = Math.floor(box.max.x / SQUARE), j0 = Math.floor(box.min.z / SQUARE), j1 = Math.floor(box.max.z / SQUARE);
    for (const q of f.wide) if (q.userData.box.intersectsBox(box)) out.add(q);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const q of f.cells.get(i * 100003 + j) ?? []) if (q.userData.box.intersectsBox(box)) out.add(q);
    return out;
  };
  // A part holds at most DENSE triangles: one with more is halved across the middle of the longest side of its triangles' middles,
  // and again, until it doesn't. Cut once to half a metre, the living room's stair wood still held 23,234 triangles in a part and
  // its chairs 4,500 to 10,500, 1 to 2 ms a ray, and a walk from the guest room to the workshop held the person's page up to 6 s.
  // Every triangle is in one part, and a ray's hit lies in its part's box, so a ray meets the same faces as before: the house's 524
  // walks came out the same to the point. (Halved at the median by sorting, the building cost more than the reading saved.)
  const DENSE = 100;
  function halved(tris, mid, depth = 0) {
    if (tris.length <= DENSE || depth > 30) return [tris];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (let a = 0; a < 3; a++) { const u = mid[t * 3 + a]; if (u < lo[a]) lo[a] = u; if (u > hi[a]) hi[a] = u; }
    const ax = [1, 2].reduce((b, a) => (hi[a] - lo[a] > hi[b] - lo[b] ? a : b), 0);
    if (!(hi[ax] - lo[ax] > 1e-4)) return [tris];   // all at one middle: nothing to halve
    const c = (lo[ax] + hi[ax]) / 2, a = [], b = [];
    for (const t of tris) (mid[t * 3 + ax] < c ? a : b).push(t);
    return [...halved(a, mid, depth + 1), ...halved(b, mid, depth + 1)];
  }
  // A model's own triangles in a 4 x 4 x 4 grid of its box, shared by every copy of it (once per model), each cut again if dense.
  const chunked = new WeakMap();
  function chunksOf(g) {
    let out = chunked.get(g); if (out) return out;
    const pos = g.attributes.position, idx = g.index, n = (idx ? idx.count : pos.count) / 3, b = g.boundingBox, size = b.getSize(new THREE.Vector3());
    if (n < 256) { chunked.set(g, (out = [g])); return out; }
    const at = (t, k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k), v = new THREE.Vector3(), cells = new Map();
    const cell = (u, lo, len) => Math.min(3, Math.max(0, Math.floor(((u - lo) / (len || 1)) * 4)));
    const mid = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, at(t, k)); x += v.x / 3; y += v.y / 3; z += v.z / 3; }
      mid[t * 3] = x; mid[t * 3 + 1] = y; mid[t * 3 + 2] = z;
      const key = cell(x, b.min.x, size.x) * 16 + cell(y, b.min.y, size.y) * 4 + cell(z, b.min.z, size.z);
      const c = cells.get(key); if (c) c.push(t); else cells.set(key, [t]);
    }
    out = [...cells.values()].flatMap((tris) => halved(tris, mid)).map((tris) => {
      const index = new Uint32Array(tris.length * 3), box = new THREE.Box3();
      tris.forEach((t, j) => { for (let k = 0; k < 3; k++) { index[j * 3 + k] = at(t, k); box.expandByPoint(v.fromBufferAttribute(pos, index[j * 3 + k])); } });
      const sub = new THREE.BufferGeometry(); sub.setAttribute("position", pos); sub.setIndex(new THREE.BufferAttribute(index, 1));
      sub.boundingBox = box; sub.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); return sub;
    });
    chunked.set(g, out); return out;
  }
  function footingBegun(id, root) {
    let b = footingOf.get(id); if (b) return b;
    b = { f: shelf(), todo: [] }; root.updateWorldMatrix(true, true);
    root.traverse((o) => { if (o.isMesh) b.todo.push(o); });
    footingOf.set(id, b); return b;
  }
  function footing(id, root) { const b = footingBegun(id, root); for (const o of b.todo.splice(0)) shelve(b.f, o); return b.f; }
  const boundsOf = (id, r) => boxOf.get(id) ?? boxOf.set(id, new THREE.Box3().setFromObject(r)).get(id);
  const footingIn = (box) => {
    const out = new Set();
    for (const [id, r] of pieces) if (boundsOf(id, r).intersectsBox(box)) fromShelf(footing(id, r), box, out);
    return [...out];
  };
  /** Make ready the footing of whatever stands in a box (but not the piece named `but`), a mesh at a time for as long as `more()` says there's
   *  time. True once it's all there. Asked for in idle moments before a floor is read: a whole piece at once held the page up to 0.4 s. */
  function footAhead(box, more, but) {
    for (const [id, r] of pieces) {
      if (id === but || !boundsOf(id, r).intersectsBox(box)) continue;
      const b = footingBegun(id, r);
      while (b.todo.length) { if (!more()) return false; shelve(b.f, b.todo.shift()); }
    }
    return true;
  }
  // The land on a shelf of its own (dresser.terrain, a room's own land when it comes in too): the land's height under a foot was one
  // ray through every triangle of it, 4.5 ms, and the most of a walk's 2 ms a step once the rest was shelved.
  // The list of it only grows, so the shelf does too: made anew for each piece that brought land, it was most of a second of the opening.
  const landShelf = shelf(); let landCount = 0;
  function landUnder(x, z) {
    for (; landCount < dresser.terrain.length; landCount++) { const o = dresser.terrain[landCount]; if (o.isMesh) shelve(landShelf, o); }
    return [...fromShelf(landShelf, new THREE.Box3(new THREE.Vector3(x, -1e4, z), new THREE.Vector3(x, 1e4, z)), new Set())];
  }
  const shown = (o) => { for (o = o.userData.of ?? o; o; o = o.parent) if (!o.visible) return false; return true; };
  function standAt(x, z, near) {
    const land = groundAt(x, z), walking = Number.isFinite(near);
    // where its rays start (top, below) and, walking, where they stop: a reading more than 0.6 m from the step before is never kept,
    // and a foot in the library's aisle read the rocking chair a floor down, 12,700 triangles
    const reach = Number.isFinite(near) ? Math.max(land, near) + 0.6 : land + 1.2, floorOf = walking ? Math.max(land - 0.05, near - 0.65) : land - 0.05;
    const here = footingIn(new THREE.Box3(new THREE.Vector3(x - 0.2, floorOf - 0.05, z - 0.2), new THREE.Vector3(x + 0.2, reach + 0.1, z + 0.2)));
    if (!here.length) return land;
    // Walking (near: the height of the step before), the deck you're on wins: a bridge more than 1.2 m over a stream bed is still
    // the bridge, never the bed under the water. Standing, a deck within 1.2 m over the land.
    const top = Number.isFinite(near) ? Math.max(land, near) + 0.6 : land + 1.2;
    deckDown.camera = camera;   // a sprite in the grounds raycasts against the camera, and threw without one; it has no face, so it is never stood on
    // Only what is drawn is stood on: the grounds keep hidden meshes (a flat sheet at +1.72 by the theatre's porch held Jo 0.2 m
    // over the visible ground for 6 m), and a ray meets a hidden mesh as readily as a shown one.
    // A sloped face under a foot is stood on too: the theatre's stone step has a bevel (n.y 0.71) from its toe to its tread, and a
    // walker read the path under it until the flat tread, 4.7 cm into the stone; the ridge's slab and shoulder stood
    // 7 and 11 cm under the trail's sloped tread (the sweep's probe).
    const level = 0.5;
    const read = new Map();   // each foot is read once, however many of the rules below ask about it
    const decks = (dx, dz) => read.get(dx * 7 + dz) ?? read.set(dx * 7 + dz, decksUnder(dx, dz)).get(dx * 7 + dz);
    const decksUnder = (dx, dz) => {
      deckDown.set(new THREE.Vector3(x + dx, top, z + dz), new THREE.Vector3(0, -1, 0)); deckDown.far = top - floorOf;
      return deckDown.intersectObjects(here, false).filter((h) => { const n = h.object.isMesh && h.face?.normal && h.face.normal.clone().transformDirection(h.object.matrixWorld);
        return h.point.y > land + 0.02 && n && n.y > level && (!walking || Math.abs(h.point.y - near) < 0.6) && shown(h.object); }).map((h) => h.point.y)
        // (2 cm over the land is a deck: the north gate's threshold stone stands 3 cm proud, and people stood 3.3 cm into it at 3)
        // under another surface less than 0.9 m over it there is no room for a body: the glade's path stood 3 cm up, under the
        // threshold footbridge's deck at 6.5, and the way onto the landing 22 cm under its boards (the sunk-feet probe).
        // Only in this column: beside a bench the feet that aren't under it still read the floor, and the floor is nearer.
        .filter((y, i, all) => !all.some((o) => o > y + 0.001 && o - y < 0.9));
    };
    if (!Number.isFinite(near)) {
      const mid = decks(0, 0)[0] ?? land;
      // Standing, the middle may fall between two slats (Jo stood in the west footbridge's gap, 25 cm down). A foot each
      // side on one deck above it, east and west or north and south, says so; a bench's edge can't be under both feet and not the middle.
      const foot = (dx, dz) => decks(dx, dz)[0] ?? -Infinity;
      const spans = [[foot(0.12, 0), foot(-0.12, 0)], [foot(0, 0.12), foot(0, -0.12)]].filter(([a, b]) => a > mid + 0.03 && a < mid + 0.35 && Math.abs(a - b) < 0.02);
      return spans.length ? Math.max(...spans.map(([a]) => a)) : mid;
    }
    // Walking: a foot is wider than a slat's gap. Read under it and a hand either side, and keep to the deck nearest the step
    // before (a slatted footbridge let a walker drop through to the stream between its planks, the clipping sweep).
    const mid = decks(0, 0), ys = [...mid, ...decks(0.12, 0), ...decks(-0.12, 0), ...decks(0, 0.12), ...decks(0, -0.12)];
    // The middle in a gap between slats: two opposite feet agree on a deck a little over the middle's own top reading. Readings
    // under it are the gap, never a step down, however near the step before (trees to the west gate came off the floor at 0 and
    // took the gap's -0.122 over the slats' 0.130). Only a little over: a rail or an arch over both feet is no deck.
    const foot = (dx, dz) => decks(dx, dz)[0] ?? -Infinity, top0 = mid[0] ?? land;   // nothing solid under a gap: the land is
    const over = [[foot(0.12, 0), foot(-0.12, 0)], [foot(0, 0.12), foot(0, -0.12)]]
      .filter(([a, b]) => Number.isFinite(a) && Math.abs(a - b) < 0.02 && a > top0 + 0.03 && a < top0 + 0.35).map(([a]) => a);
    const floor = over.length ? Math.max(...over) - 0.03 : -Infinity, kept = ys.filter((y) => y >= floor);
    if (!ys.length) return land;
    // nothing under the middle and one foot on a deck is its edge alongside, and the land is under you; two feet on one deck
    // are on it, over a gap between its boards (the landing from the bank, the sunk-feet probe)
    const feet = [foot(0.12, 0), foot(-0.12, 0), foot(0, 0.12), foot(0, -0.12)].filter(Number.isFinite);
    const onDeck = feet.some((y, i) => feet.some((o, j) => j !== i && Math.abs(o - y) < 0.02));
    const pick = [...(kept.length ? kept : ys), ...(mid.length || onDeck || land < floor ? [] : [land])].reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a));
    // On a slope the feet read either side of the middle, and the one nearest the step before is the downhill one; at a step's
    // edge the middle is over the step. So the height is the middle's, within a step's rise of the feet's (3 to 5 cm sunk on
    // the west trail's tread, 11 cm into the theatre's stone step: the sunk-feet probe).
    return mid.find((y) => y >= floor && Math.abs(y - pick) < 0.25) ?? pick;
  }
  /** Where a walker's feet, `lift` over the straight line from a to b ({x, y, z}), would go into something drawn: each meeting,
   *  nearest first. route.js steps up onto what it meets, at its toe, never through it (the clipping sweep). */
  const footRay = new THREE.Raycaster();
  function footLine(a, b, lift = 0.006) {
    const from = new THREE.Vector3(a.x, a.y + lift, a.z), to = new THREE.Vector3(b.x, b.y + lift, b.z), d = to.clone().sub(from), len = d.length();
    if (len < 1e-4) return [];
    footRay.set(from, d.divideScalar(len)); footRay.far = len; footRay.camera = camera;
    return footRay.intersectObjects(footingIn(new THREE.Box3().setFromPoints([from, to]).expandByScalar(0.05)), false)
      .filter((h) => shown(h.object)).map((h) => ({ x: h.point.x, y: h.point.y, z: h.point.z }));
  }
  /** The surface under the very middle of a spot nearest `near` (within 0.6 m), with no foot's width read either side: where a
   *  stair's tread or a landing really ends (standAt reads 12 cm past it, under a whole foot). NaN when there is none. */
  function middleAt(x, z, near) {
    const land = groundAt(x, z), top = Math.max(land, near) + 0.6;
    const here = footingIn(new THREE.Box3(new THREE.Vector3(x - 0.05, near - 0.7, z - 0.05), new THREE.Vector3(x + 0.05, top + 0.1, z + 0.05)));
    deckDown.camera = camera; deckDown.set(new THREE.Vector3(x, top, z), new THREE.Vector3(0, -1, 0)); deckDown.far = 1.3;
    const ys = deckDown.intersectObjects(here, false).filter((h) => { const n = h.face?.normal && h.face.normal.clone().transformDirection(h.object.matrixWorld);
      return n && n.y > 0.5 && Math.abs(h.point.y - near) < 0.6 && shown(h.object); }).map((h) => h.point.y);
    if (Math.abs(land - near) < 0.6) ys.push(land);
    return ys.length ? ys.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a)) : NaN;
  }
  /** How high the land is at a spot, by dropping a line onto the lawn and hills. */
  function groundAt(x, z) {
    down.set(new THREE.Vector3(x, 300, z), new THREE.Vector3(0, -1, 0));
    const hit = down.intersectObjects(landUnder(x, z), false)[0];
    return hit ? hit.point.y : 0;
  }
  THREE.Cache.enabled = true;                     // one decode for an image many pieces share
  // base: where the baked house sits, for a page in another folder. opts.leaveOut(pieceId) -> boxes (THREE.Box3, metres): a mesh lying
  // wholly inside one is left out of the picture, because a part drawn from the house's own files stands there instead (v3.5).
  // A keeper's room baked where it is parked ("scene-<room>") is heavy (the trailhead's is three
  // million triangles), so it isn't loaded with the house: it comes when a view asks for its pocket (loadPocket), once, and stays.
  const SCENE = /^scene-/, parked = new Map(), coming = new Map();
  // A keeper's lamp that glows in Godot because Godot glows (its environment's bloom), not because anything in it is lit, comes out of
  // the bake as plain metal and glass with a light beside it: the teal sconce read grey by day. Each such light gets
  // a soft halo of its own colour, at every hour, as Godot shows it. Not its light made brighter: x PI washed the teal glass out to
  // white. A light with something already glowing beside it (a lantern) is left as it is. Only the
  // rooms whose keeper has said so: one word to add yours.
  const HALOED = new Set(["World_scaffold", "World_lookout", "World_trailhead"]);   // a keeper's lantern "burns the same whatever the sky does"
  let haloTex = null;
  function haloLamps(room) {
    if (!haloTex) {
      const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,0.45)"); r.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = r; g.fillRect(0, 0, 64, 64); haloTex = new THREE.CanvasTexture(c);
    }
    room.updateMatrixWorld(true);
    const glowing = [], fixtures = [], lamps = [], at = new THREE.Vector3(), size = new THREE.Vector3();
    room.traverse((o) => {
      if (o.isPointLight) { lamps.push(o); return; }
      if (!o.isMesh) return;
      const box = new THREE.Box3().setFromObject(o);
      if (Math.max(...box.getSize(size).toArray()) < 1) fixtures.push(box);   // something small enough to be a lamp, not a wall
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        if (m?.emissive && m.emissiveIntensity > 0 && m.emissive.r + m.emissive.g + m.emissive.b > 0.05) { glowing.push(box); break; }
    });
    for (const l of lamps) {
      l.getWorldPosition(at);
      // a fill light with no lamp beside it (the lookout's warm air) would put a glow in empty air
      if (glowing.some((g) => g.distanceToPoint(at) < 0.4) || !fixtures.some((f) => f.distanceToPoint(at) < 0.35)) continue;
      // a shade deeper than the light itself, at the same brightness: drawn as it was, the amber read cream on the night
      const top = Math.max(l.color.r, l.color.g, l.color.b, 1e-4), deep = (v) => top * (v / top) ** 1.5;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: new THREE.Color(deep(l.color.r), deep(l.color.g), deep(l.color.b)), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      s.scale.setScalar(0.3 + 0.15 * Math.sqrt(l.intensity)); s.renderOrder = 4; s.name = "lamp-halo"; l.add(s);
    }
  }
  // Small things set down in the rooms (things/things.json): they throw and take shade, and are cut away with the walls round them.
  const things = createThings(THREE, { placed(root) {
    root.traverse((o) => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; for (const m of [o.material].flat()) if (!m.clippingPlanes) { m.clippingPlanes = cut; m.clipIntersection = true; } });
    renderer.shadowMap.needsUpdate = true; mirror.stale(); wake();
  }, changed() { renderer.shadowMap.needsUpdate = true; wake(); }, groundAt: (x, z) => groundAt(x, z) });
  let late = null;   // the loader, folder and options loadHouse was given, for a scene that comes later
  async function loadHouse(onPiece = () => {}, base = "house/", opts = {}) {
    const response = await fetch(base + "manifest.json");
    if (!response.ok) throw Object.assign(new Error("Could not load house list"), { status: response.status });
    const manifest = await response.json();
    const loader = new GLTFLoader(), queue = manifest.pieces.filter((p) => !SCENE.test(p.id)), total = queue.length;
    for (const p of manifest.pieces) if (SCENE.test(p.id)) parked.set("World_" + p.id.replace(SCENE, ""), p);
    opts.onManifest?.(total);
    late = { loader, base, opts };
    async function next() {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          await addPiece(loader, base, opts, p);
          onPiece(p, pieces.size, total);
        } catch (e) { console.warn("piece failed", p.id, e); onPiece(p, pieces.size, total, e); }
      }
    }
    await Promise.all([next(), next(), next()]);
    dresser.lightGround(scene, groundAt); mirror.stale(); api.wake?.();
    things.arrive("house", scene);   // the small things last, and nothing waits for them
    return manifest;
  }
  /** A pocket by its name (World_river): true once it stands in the scene, false if the bake has no scene for it or it failed. */
  function loadPocket(name) {
    if (pockets.has(name)) {   // one that's drawn by rule is here already; its programs are asked for the first time somebody sets off for it
      const own = pockets.get(name); if (!OWN_SKY.has(name) || own.userData.asked || parked.has(name)) return Promise.resolve(true);
      own.userData.asked = true; building.add(name); return Promise.resolve(own.userData.fetch?.()).then(() => buildAhead(own)).catch(() => {}).then(() => { building.delete(name); wake(); return true; });
    }
    const p = parked.get(name);
    if (!p || !late) return Promise.resolve(false);
    if (!coming.has(name)) building.add(name), coming.set(name, addPiece(late.loader, late.base, late.opts, p).then(async () => {
      const room = pockets.get(name); if (!room) return false;
      shareTextureSources(room, sources); instanceRepeatedMeshes(room);   // the same copies drawn once, as the house's are
      await buildAhead(room); building.delete(name);   // you walk in when it can be drawn, not before
      things.arrive(name, room);
      wake(); return true;
    }).catch((e) => { console.warn("pocket failed", name, e); coming.delete(name); building.delete(name); return false; }));
    return coming.get(name);
  }
  /**
   * A surface the bake left with an empty material is drawn white, glTF's default (and as metal, so it shines). In this bake there are
   * eight, each the face a CSG cut leaves: seven doorway reveals and the living room's firebox. Each takes the material of the surface
   * it was cut from, so a doorway reads as its own wall; the firebox is sooted, as a firebox's inside is.
   */
  const SOOT = new THREE.MeshStandardMaterial({ color: "#181410", roughness: 0.9, metalness: 0, name: "soot" });
  /**
   * The hearth's fire is baked into the living room as glowing logs and embers (orange emissive materials), and they glowed whatever
   * the fire was. Now they follow it: cold until a page says how far alight they are (setHearth, 0 to 1), by the house's own record of
   * the fire and its phase (hearth.js).
   * (The room's own two lamps in the list above are for the house seen from outside. Inside, they go out and the fire does the work.)
   */
  const hearthGlow = [];   // [material, its baked glow]
  let hearthAt = 0;
  function noteHearth(gltf, p) {
    if (!(p.room === "living" || p.id === "living")) return;
    const seen = new Set();
    gltf.scene.traverse((o) => {
      for (const m of o.isMesh ? (Array.isArray(o.material) ? o.material : [o.material]) : []) {
        const e = m?.emissive;
        if (!e || !(m.userData.hearth || (m.emissiveIntensity > 0 && e.r > 0.5 && e.b < 0.3 * e.r))) continue;   // orange glow: the fire's, not a lamp's
        o.userData.keep = true;   // kept out of the merge (merge.js), which would take a cold log for plain paint and lose its glow
        if (seen.has(m) || m.userData.hearth) continue;   // noted once, converted once
        // The bake wrote the fire's colours as they look on a screen, and glTF reads them as linear light: the logs came out tan and the
        // coals cream. Read as what they are, the fire is ember orange, not white.
        const log = m.emissive.r < 0.9;                                                  // the two logs; the forty coals are all full red
        m.emissive.convertSRGBToLinear();
        // Seen from the sofa in a dark room a log glowing the same all over was a heater element, and the coals were flat yellow.
        // A log on the fire is char that's hot, so it keeps a third; the coals are redder, and no two next to each other alike.
        if (!log) m.emissive.g *= 0.55;
        seen.add(m); m.userData.hearth = true;     // the dresser leaves it be (dress.js)
        hearthGlow.push([m, log ? m.emissiveIntensity * 0.33 : 0.3 + 0.4 * ((hearthGlow.length * 0.618) % 1)]);
      }
    });
    glowHearth();
  }
  function glowHearth() { for (const [m, base] of hearthGlow) m.emissiveIntensity = base * hearthAt; }
  function setHearth(k) {                          // called every frame while the fire eases from one phase to the next, so it asks for no frame itself
    if (Math.abs(k - hearthAt) < 0.004 && (k > 0.01 || hearthAt === 0)) return;
    hearthAt = k > 0.01 ? Math.min(1, k) : 0; glowHearth();
  }
  /**
   * Some rooms' windows are opaque inside panes that glow a pale lavender, standing in for daylight (emissive 0.721, 0.677, 0.767 on a
   * dark violet base: the same material in eight rooms). They glowed as brightly at midnight, so by night a room's brightest thing was its window. Their
   * glow follows the day now, and by night they show their dark base.
   */
  const dayPanes = [];   // [material, its baked glow]
  function noteDayPanes(gltf) {
    const seen = new Set();
    gltf.scene.traverse((o) => {
      const m = o.isMesh && !Array.isArray(o.material) ? o.material : null, e = m?.emissive;
      if (!e || !(m.userData.dayPane || (m.emissiveIntensity > 0 && Math.abs(e.r - 0.721) < 0.02 && Math.abs(e.g - 0.677) < 0.02 && Math.abs(e.b - 0.767) < 0.02))) return;
      o.userData.keep = true;   // kept out of the merge, as the hearth's are
      if (seen.has(m) || m.userData.dayPane) return;   // noted once: noted again by night it would keep 0 as its glow
      seen.add(m); m.userData.dayPane = true; dayPanes.push([m, m.emissiveIntensity]);
    });
    for (const [m, base] of dayPanes) m.emissiveIntensity = base * lastDay;
  }
  function fillEmptyMaterials(gltf, p) {
    const { json, associations } = gltf.parser;
    const empty = (i) => i !== undefined && !!json.materials?.[i] && Object.keys(json.materials[i]).length === 0;
    gltf.scene.traverse((o) => {
      if (!o.isMesh || !empty(associations.get(o.material)?.materials)) return;
      const at = associations.get(o), name = at?.meshes !== undefined ? json.meshes?.[at.meshes]?.name : "";
      if ((p.room === "living" || p.id === "living") && name === "_CSGCombiner3D_100102") { o.material = SOOT; return; }
      const from = o.parent?.children.find((c) => c !== o && c.isMesh && !empty(associations.get(c.material)?.materials));
      if (from) o.material = from.material;
    });
  }
  /**
   * Build the programs a piece needs before it's in the picture. Drawn the moment it came, each piece held the page until the driver had
   * built every program it uses, one after another: 8.4 s of the opening, 3.4 s at a stretch (on the GPU, nothing kept from before).
   * Asked for ahead they're built side by side while the page goes on, and the piece comes in when they're done. three.js's compile leaves
   * out the planes a material is cut by and takes whatever the last thing drawn had, so a speck with the same planes is drawn first.
   */
  const speck = new THREE.Mesh(new THREE.PlaneGeometry(1e-6, 1e-6), new THREE.MeshBasicMaterial()), specks = new THREE.Scene(), speckEye = new THREE.PerspectiveCamera();
  const speckOn = new THREE.WebGLRenderTarget(1, 1); speck.frustumCulled = false; specks.add(speck); speck.position.z = -1;
  const drawnBy = (o) => o.isMesh || o.isPoints || o.isLine || o.isSprite, planesOf = (o) => [o.material].flat()[0]?.clippingPlanes ?? null;
  let waitForPrograms = true;
  async function buildAhead(root) {
    if (!waitForPrograms) return;
    const lots = new Map(); let asked = 0, standing = 0;
    root.traverse((o) => { if (drawnBy(o)) { const c = planesOf(o); if (!lots.has(c)) lots.set(c, []); lots.get(c).push(o); } });
    const waits = [];
    for (const [planes, lot] of lots) {
      speck.material.clippingPlanes = planes; speck.material.clipIntersection = !!planes;
      const was = renderer.getRenderTarget(); renderer.setRenderTarget(speckOn); renderer.render(specks, speckEye); renderer.setRenderTarget(was);
      asked++; waits.push(renderer.compileAsync({ traverse: (f) => lot.forEach(f), traverseVisible() {} }, camera, scene).then(() => { standing++; }));   // only what compile asks of a scene: its things, and no lamps of its own
    }
    // a driver that never says it's done keeps the house away once, for eight seconds, and isn't waited for again
    await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(() => { if (standing < asked) waitForPrograms = false; r(); }, 8000))]);
  }
  // Drawn in the bake and left out of the house. The living room had three high windows onto the halls, with three of its ceiling beams ending
  // on the glass. The wall behind them is whole, both sides. Once godot/rooms/living.gd is mended and baked again there's nothing here to leave out.
  const boxAt = (x, y, z, w, h, d) => new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(x, y, z), new THREE.Vector3(w, h, d));
  const TAKEN_OUT = { living: [boxAt(-3.85, 2.94, -3.6, 1.4, 0.48, 0.3), boxAt(1.45, 2.94, -3.6, 1.4, 0.48, 0.3), boxAt(-1.2, 2.94, 3, 1.6, 0.46, 0.3)] };
  async function addPiece(loader, base, opts, p) {
    const gltf = await loader.loadAsync(base + p.file), root = gltf.scene;
    fillEmptyMaterials(gltf, p); noteHearth(gltf, p); noteDayPanes(gltf);
    root.name = p.id; root.updateMatrixWorld(true);
    const interiors = [];
    root.traverse((node) => { if (node.name.startsWith("World_")) interiors.push(node); });
    // In earlier bakes the court's one interior bore a keeper's name.
    if (p.room === "after-rain" && interiors.length === 1) interiors[0].name = AFTER_RAIN;
    for (const room of interiors) {
      scene.attach(room);                       // keep the parking transform from Godot
      if (room.name === AFTER_RAIN) {
        // Godot does not export the camera's Environment. Recreate its local
        // sky and ambient light around the baked court.
        room.traverse((lamp) => { if (lamp.isPointLight) lamp.intensity *= Math.PI; });
        const dusk = makeSky();
        dusk.u.top.value.setRGB(0.055, 0.095, 0.14);
        dusk.u.horizon.value.setRGB(0.19, 0.27, 0.29);
        dusk.u.sunCol.value.setRGB(0, 0, 0);
        dusk.dome.scale.setScalar(0.02);
        dusk.dome.material.depthWrite = true;
        room.add(dusk.dome, new THREE.HemisphereLight("#c3d3dd", "#879296", 1.8));
      }
      if (room.name === "World_river") {
        // bank_south was mirrored across Z in river.glb without flipping faces (0/19,200 triangles upward, mean normal.y -0.984),
        // so backface culling hid the whole south bank and left its trees standing over the house's sea. Flip it right-side-up if inverted.
        const south = room.getObjectByName("bank_south");
        const g = south?.geometry, idx = g?.index, nrm = g?.attributes?.normal;
        if (idx && nrm && nrm.getY(0) < 0) {
          for (let i = 0; i < idx.count; i += 3) { const b = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, b); }
          for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
          idx.needsUpdate = true; nrm.needsUpdate = true;
        }
      }
      if (SHADED.has(room.name)) {
        room.traverse((o) => { if (o.isMesh) { o.castShadow = !seeThrough(o); o.receiveShadow = true; } });
        SHADED.set(room.name, new THREE.Box3().setFromObject(room).getCenter(new THREE.Vector3()).setY(0));
        if (room.name === activePocket) aimSun();
      }
      if (HALOED.has(room.name)) haloLamps(room);
      room.traverse((o) => { if (o.isPointLight) rail.hang(o); });
      room.visible = room.name === activePocket;
      pockets.set(room.name, room);
    }
    const out = [...(TAKEN_OUT[p.id] ?? []), ...(opts.leaveOut?.(p.id) ?? [])];
    if (out.length) { const bb = new THREE.Box3(), gone = []; root.traverse((o) => { if (o.isMesh && out.some((b) => b.containsBox(bb.setFromObject(o)))) gone.push(o); }); for (const o of gone) o.parent?.remove(o); }
    root.traverse((o) => {
      if (o.isLight) { noteLamp(p.id, o); o.visible = false; }
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    if (inside && !inside.own && (inside.own = lightOwn(inside.box))) lamp.userData.night = FILL;   // the room was opened before its lamps had come
    root.userData.did = dresser.dress(root, p);
    root.traverse((o) => { if (o.isPointLight && o.visible) rail.hang(o); });   // the theatre's, which the dresser lights
    root.userData.swayed = sway.attach(root, p);   // before the pass below, so a plant's material is cut with the rest
    // every piece, the grounds too: today's bake files the roofs' ridges and trims under the grounds
    root.traverse((o) => { if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && !m.clippingPlanes) { m.clippingPlanes = cut; m.clipIntersection = true; } });
    shareTextureSources(root, sources);
    instanceRepeatedMeshes(root);
    root.userData.shedders = airLeaves.gather(root);   // the trees in leaf, now that each batch knows where its trees stand
    if (!apart) { root.userData.joined = mergeStatic(root); root.userData.joined.pruned = pruneEmpty(root); }
    root.userData.piece = p;
    await buildAhead(root);
    scene.add(root); pieces.set(p.id, root); renderer.shadowMap.needsUpdate = true;
    water.sound(renderer, scene);                 // how deep the water lies, once the land under it has come
    // and how the land and the water lie, for a leaf to come down on (the far country's sheet with them: it is the ground where nothing else is)
    airLeaves.chart(renderer, scene, [...water.wets.filter((o) => o.material?.userData?.water), scene.getObjectByName("country")]);
    mirror.stale();
  }

  // Moving the view: a flight to somewhere eases every part of the view at once; your own hand on the mouse turns, tilts and zooms.
  let flight = null, active = performance.now();
  const wake = () => { active = performance.now(); };
  function fly(to, seconds = 1.4) {
    if (seconds <= 0) {
      flight = null;
      view.target.copy(to.target);
      view.az = to.az; view.el = to.el; view.dist = to.dist;
      wake();
      return;
    }
    const from = { az: view.az, el: view.el, dist: view.dist, target: view.target.clone() }, goal = { ...from, ...to, target: (to.target ?? view.target).clone() };
    goal.az = from.az + Math.atan2(Math.sin(goal.az - from.az), Math.cos(goal.az - from.az));   // the short way round
    flight = { from, goal, start: performance.now(), seconds }; wake();
  }
  function easeFlight(ms) {
    if (!flight) return false;
    // A slow renderer may show only a few steps of a turn. The turn still ends on time.
    const { from, goal, start, seconds } = flight;
    const t = Math.max(0, Math.min(1, (ms - start) / (1000 * seconds)));
    const k = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    view.az = from.az + (goal.az - from.az) * k; view.el = from.el + (goal.el - from.el) * k;
    view.dist = Math.exp(Math.log(from.dist) + (Math.log(goal.dist) - Math.log(from.dist)) * k);
    view.target.lerpVectors(from.target, goal.target, k);
    if (t >= 1) flight = null;
    return true;
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function rayAt(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); return ray.ray;
  }
  const v3 = new THREE.Vector3();
  /** Where a point in the world falls on the page, in pixels from the stage's corner; `front` is false when it is behind the camera. */
  function project(x, y, z) {
    v3.set(x, y, z).project(camera);
    return { x: (v3.x * 0.5 + 0.5) * canvas.clientWidth, y: (-v3.y * 0.5 + 0.5) * canvas.clientHeight, front: v3.z < 1 };
  }
  let drag = null, onClick = () => {}, onHover = () => {};
  canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button === 2 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); wake(); });
  canvas.addEventListener("pointermove", (e) => {
    wake();
    if (!drag) return onHover(e);
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved < 4) return;
    flight = null;
    if (drag.pan && !eye.on) {                                // slide the ground under the view
      const k = view.dist * 0.0012, s = Math.sin(view.az), c = Math.cos(view.az);
      view.target.x += (c * dx - s * dy) * k; view.target.z += (s * dx + c * dy) * k;
    } else if (eye.on) {                             // the room goes with the hand, and a longer look turns more slowly
      const k = 0.0042 * camera.fov / 62; eye.az -= dx * k; eye.tilt = THREE.MathUtils.clamp(eye.tilt + dy * k, -1.25, 1.25);
    } else { view.az -= dx * 0.005; view.el = THREE.MathUtils.clamp(view.el + dy * 0.004, 0.1, 1.5); }
  });
  canvas.addEventListener("pointerup", (e) => { const d = drag; drag = null; if (d && d.moved < 4) onClick(e); });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); flight = null; if (eye.on) { eye.fov = THREE.MathUtils.clamp(eye.fov * Math.exp(e.deltaY * 0.0007), 24, 74); return wake(); } view.dist = THREE.MathUtils.clamp(view.dist * Math.exp(e.deltaY * 0.0011), 9, 6000); wake(); }, { passive: false });   // 6000: the whole lake from over it, in a narrow window

  // The house stands still, so the page rests too: full pace while something moves or a hand is on it, a slow breath otherwise.
  // When the air moves the garden moves with it, so the page keeps an easy pace for as long as there is wind, and an easier one
  // still while the window isn't the one being looked at. In still air it rests as it always did.
  let frame = () => {}, last = 0, drawn = 0, unmirrored = [];
  // Milliseconds between frames: nothing moving; only the wind or a boat (50: twenty a second, which still reads as leaves moving);
  // and a window nobody is looking at, wind or no wind (the human behind this repository: "flailing the GPU"), with two house tabs drawing
  // at full GPU while they were in another window; at 30 and 60 those two tabs drew about thirty frames a second
  // between them for leaves nobody was watching.
  // A fire you're sitting by: thirty a second. At fifteen, where I first set it, the flames moved in steps.
  const api = { idleGap: 125, livingGap: 50, hearthGap: 31, asideGap: 250 };
  function loop(ms) {
    if (canvas.hidden) return;   // the page gave up the picture and kept the talk
    requestAnimationFrame(loop);
    if (canvas.hasAttribute("data-picture")) { last = ms; return; }   // the picture is showing by choice, ready to switch back
    const real = (ms - last) / 1000, dt = Math.min(0.1, real); last = ms;
    // the roof's cut eases by the time that truly passed: a renderer drawing a frame every few seconds left the roof on for
    // 40 s at the register, catching up 0.1 s a frame
    const moving = easeFlight(ms) | easeCut(real) | !!blend | (performance.now() - active < 1500);
    const looked = document.hasFocus();
    const gap = !looked ? Math.max(api.idleGap, api.asideGap) : api.hearthLit ? Math.min(api.idleGap, api.hearthGap) : wind.moving || craft.moving ? Math.min(api.idleGap, api.livingGap) : api.idleGap;
    // Something moving (a flight, the roof, a hand on it) still draws at once, but no faster than about sixty a second (a screen at
    // 144 Hz gets every third frame, 48), and about thirty while the window is aside. Rough caps on the frame clock, not exact rates.
    if (ms - drawn < (moving ? (looked ? 15 : 30) : gap)) return;   // 15 and 30, not 16.7 and 33.3: a frame that lands a hair early still draws
    drawn = ms; resize(); place(); easeBlend(Math.min(0.25, real)); dresser.time.value = ms / 1000; wind.update(ms / 1000); water.update(ms / 1000); airLeaves.update(ms / 1000); craft.update(ms); verdemere.update(ms / 1000); frame(ms / 1000, dt); rail.fill(camera);
    if (unmirrored.length !== water.wets.length + 3) unmirrored = [sky.dome, craft.overlay, verdemere.overlay, ...water.wets];   // the mirror holds neither the water nor the sky, nor craft marks or fog puffs
    if (privateSky) {
      // Live valley fog belongs outside. The whole rain court stands within its sky dome.
      scene.fog.near = 80; scene.fog.far = 160;
    } else mirror.render(scene, camera, { tilt: eye.on ? 1.5 : view.el, hidden: unmirrored, still: !moving && !wind.moving && !craft.moving });
    water.shared.uMirrorOn.value = privateSky ? 0 : mirror.on.value;
    // The sky stands round the eye, not round the house: a keeper's room is parked kilometres out (the river at x 4,000, the lookout
    // at 6,000), past the dome's 3,500 m, where the camera stood outside it and saw black.
    sky.dome.position.copy(camera.position);
    // the near plane follows the eye's height: a metre on foot, more from far up, so a view of the whole lake doesn't stripe
    const near = eye.on || blend ? 0.08 : Math.min(40, Math.max(1, Math.abs(camera.position.y) / 120)), far = OWN_COUNTRY.has(activePocket) ? 3600 : Math.max(6000, Math.abs(camera.position.y) * 4);   // from the lookout, as far as the sky (3,500): the house, 6 km off, hung over the trees with no sea to stand on. Not hidden, only out of sight: what people stand on is asked of what's visible
    if (camera.near !== near || camera.far !== far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); }
    // Night lifts the picture only from far out: the house from above keeps its evening glow on the grounds, and a room seen at eye
    // level keeps its own dim corners (the lift is gone within 30 m of what the camera looks at, whole from 90 m, and never from a seat).
    if (!privateSky) renderer.toneMappingExposure = houseExposure + (eye.on ? 0 : 0.4 * lastNight * THREE.MathUtils.smoothstep(view.dist, 30, 90));
    renderer.render(scene, camera);
    api.afterDraw?.(renderer);
  }
  requestAnimationFrame(loop);
  /** The world's wind over the ground (the air kind's sheet, or null when it isn't known): laid on the waters that read it. */
  // The world's readings come again every few seconds whether or not anything changed; each woke the page to full pace for 1.5 s.
  // Now a reading wakes it only when it differs from the last one.
  const said = {};
  const differs = (key, value) => { const s = JSON.stringify(value ?? null); if (said[key] === s) return false; said[key] = s; return true; };
  function setWindSheet(sheet) { if (!differs("wind", sheet)) return; windSheet = sheet?.known ? sheet.sheet : null; windOverWater?.(windSheet); wake(); }
  /** The lake's craft as the world tells them (state.lake_craft), or null. */
  // The lake's craft never wake the page: craft.moving sets its pace while a boat is under way, and one that appears or stops shows
  // at the next resting frame. The lake's answer changes on every 5 s read by its freshness stamp alone (fresh_until_ms), so a wake
  // here was a 1.5 s burst at full pace every five seconds, the pulse measured in the person's Chrome (52-66 W peaks).
  function setLakeCraft(lc) { craft.set(lc); }
  /** Verdemere's shared thing as the world tells it, or null. */
  function setVerdemere(thing) { if (verdemere.set(thing)) { renderer.shadowMap.needsUpdate = true; mirror.stale(); wake(); } }
  const setThings = (list) => things.set(list), setLaid = (laid, dt) => things.lean(laid, dt);
  Object.assign(api, { setThings, setLaid, THREE, renderer, scene, camera, view, sun, hemi, pieces, dresser, wind, water, waterside, mirror, airLeaves, hangLamp: rail.hang, setSun, setHearth, loadHouse, showPocket, standPocket, skyNow: () => ({ top: sky.u.top.value, horizon: sky.u.horizon.value, night: sky.u.night.value }), hasPocket: (name) => pockets.has(name) && !building.has(name), loadPocket, lookInto, eye, lookFrom, groundAt, standAt, middleAt, footLine, footAhead, roofAt, fly, rayAt, project, wake, setWindSheet, setLakeCraft, setVerdemere, craftWords: () => craft.words(),
    onFrame(f) { frame = f; }, onClick(f) { onClick = f; }, onHover(f) { onHover = f; } });
  return api;
}
