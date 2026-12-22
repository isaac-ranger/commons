// Built: the house as built, mesh for mesh, standing in its grounds. This file is only the picture; who, where, the talk and going
// are common.js, shared with Thin.
import { createWorld, THREE } from "./world.js";
import { createLife } from "./life.js";
import { loadFigures } from "../shared/figure-pick.js";
import { $, cap, FLOOR, ROOM_LIGHT, createHome, pictureUnavailable } from "../shared/common.js";
import { initAvatarPicker, loadStoredAvatar } from "../shared/avatar-picker.js";
import { renderVerdemerePanel } from "../visit/verdemere-map.js";
import { lakeMenu } from "./lake-menu.js";

const step = window.__drawStep ?? (() => {});
step("modules", "The drawing code loaded. Starting WebGL.");
const home = createHome(), { state, q } = home;
const lakeChoices = lakeMenu(document, () => state.lakeCraft);
// The talk must keep working when the house can't be drawn (with no WebGL, Built threw here and
// the page never loaded its room, its lines or Needs you). Without a graphics card the page goes to Thin, as the chooser at
// home/web/index.html does: the same talk, and the house drawn without one.
let world;
try { world = createWorld($("#view")); }
catch (e) { step("WebGL", "The 3D view could not start. Opening Thin.", false); console.warn("Built can't draw here, so Thin:", e); location.replace("../thin/index.html" + location.search); await new Promise(() => {}); }
// A tab can lose its drawing buffer after the talk is live, even while the meshes keep arriving.
// Leave the drafts (including tucked-away whispers) in this tab. Three asks the browser to restore the context.
const canvas = $("#view"), paused = $("#view-paused");
let readyToCheck = false;
function checkNextFrame() {
  if (!readyToCheck) return;
  let next = 0;
  world.afterDraw = (renderer) => {
    if (performance.now() < next) return;
    next = performance.now() + 3000;
    if (checkFrame(renderer)) world.afterDraw = null;
  };
}
// Sample after drawing, before the browser clears the buffer. Keep the pixels local to this check.
function checkFrame(renderer) {
  const gl = renderer.getContext();
  if (gl.isContextLost()) return false;
  if (!gl.drawingBufferWidth || !gl.drawingBufferHeight) {
    step("canvas", "The 3D pane has no drawing area. Try a larger window.", false);
    return false;
  }
  let different = false;
  try {
    const sample = document.createElement("canvas");
    sample.width = 32; sample.height = 20;
    const ctx = sample.getContext("2d");
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
    for (let i = 4; i < data.length; i += 4) {
      if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 9) { different = true; break; }
    }
  } catch {
    // A browser can decline readback and still display the live view. Leave it in place.
    step("unchecked", "This browser does not allow a picture check. The 3D view is still running.", false, true);
    return true;
  }
  if (!different) {
    step("pixels", "The models arrived, but the browser returned a blank frame.", false);
    return false;
  }
  const size = gl.drawingBufferWidth + " × " + gl.drawingBufferHeight;
  step("frame", "The browser returned a picture (" + size + "). If the pane stays blank, choose “Show picture” beside Home.", true, true);
  return true;
}

if (window.__drawReport) {
  const gl = world.renderer.getContext(), info = gl.getExtension("WEBGL_debug_renderer_info");
  window.__drawReport.gl = {
    renderer: gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    vendor: gl.getParameter(info?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR),
    version: gl.getParameter(gl.VERSION), maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  };
}
step("WebGL", "The 3D view started. Waiting for the house to answer.");
if (paused) {
  const checkView = () => { paused.hidden = !world.renderer.getContext().isContextLost(); };
  canvas.addEventListener("webglcontextlost", () => { paused.hidden = false; step("WebGL lost", "The browser interrupted 3D. Waiting for it to return.", false); });
  canvas.addEventListener("webglcontextrestored", () => {
    world.renderer.shadowMap.needsUpdate = true;
    world.mirror.stale();
    step("WebGL restored", "3D is back. Waiting for a new frame.");
    checkNextFrame();
    world.wake();
    checkView();
  });
  checkView();
}
// The talk first, the house beside it, live, and opened whole with one button ("the small picture is a door
// into it, not a stand-in"). The page always starts at the talk.
// A name over the house has its line in the list: hovering or focusing one (a tap, on a touch screen) lights the other.
const lightLine = (who) => { for (const li of document.querySelectorAll("#people li")) li.classList.toggle("lit", !!who && li.dataset.who === who); };
for (const [ev, on] of [["pointerover", true], ["focusin", true], ["pointerout", false], ["focusout", false]])
  $("#stage")?.addEventListener(ev, (e) => { const t = e.target.closest?.(".tag.person, .stall-pin"); if (t) lightLine(on ? t.dataset.who : null); });
const openHouse = (open) => {
  document.body.classList.toggle("house-open", open); document.body.classList.toggle("talk-first", !open);
  // On a phone the page is one column: bring what was chosen into view. Wider, everything is in view already, and scrolling to it pushed
  // the page up past the "While you were out" band and left a black strip below. Back at the talk, the cursor goes in its box.
  if (matchMedia("(max-width: 740px)").matches) $(open ? "#stage" : "#talk").scrollIntoView({ block: "start" });
  if (!open) $("#say [name=words]")?.focus({ preventScroll: true });
};
// The small picture is the house and nobody's name. Pointing at someone in the list under it, tabbing to them or opening them lights them on it.
const callOut = (li) => {
  // Keep the selected name on the map if opening the actions moves a different name under the pointer.
  const who = ($("#people li.picked") ?? li)?.dataset.who;
  for (const t of $("#tags").querySelectorAll(".tag.person")) t.toggleAttribute("data-called", !!who && t.dataset.who === who);
  world?.wake();   // their line up from the house comes and goes with the name
};
for (const on of ["pointerover", "focusin"]) $("#people").addEventListener(on, (e) => callOut(e.target.closest("li[data-who]")));
for (const off of ["pointerleave", "focusout"]) $("#people").addEventListener(off, () => callOut());
$("#people").addEventListener("click", () => callOut());   // after the list has answered the click
$("#openhouse")?.addEventListener("click", () => openHouse(true));
$("#backtotalk")?.addEventListener("click", () => openHouse(false));
// Opening the house is a look you take, not where the page starts (the human behind this repository: "My default view should be chat on
// the left, large"); the page used to come back house-first for anyone who had once opened it.
try { localStorage.removeItem("home:house-open"); } catch {}
window.world = world; window.home = home; window.go = home.go;
const HOME = { az: 0.42, el: 0.4, dist: 124, target: new THREE.Vector3(3, 8, 0) }, LAND = { az: 2.25, el: 0.5, dist: 1150, target: new THREE.Vector3(230, 0, 90) };
// The mountain stands 1.3 km to the south-west and 480 m high: from the house's own view it is just above the top of the
// picture, and the land's view looks the other way. This one stands low, a kilometre north-east of the house, and looks across it at the whole of it.
const MOUNTAIN = { az: 0.52, el: 0.1, dist: 1150, target: new THREE.Vector3(3, 70, 1) };
// The lake from over it, north up, all of it in the picture, its craft where the lake tells them (the human behind this repository:
// "an overhead view of the lake where I can see the ships and vehicles you all drive as you drive them").
const LAKE = { az: Math.PI, el: 1.45,   // az π: north at the top (az 0 had the house, north of the lake, at the bottom)
  dist: 3500, target: new THREE.Vector3(1112, 0, 1030) };
// Verdemere in the southern sea: framed from the NE sailor's approach looking straight through the Two Quills across the fog-veiled island,
// shifted gently left of the Atlas card so both quills, the cove, and emergent ridges stay completely unobstructed.
const VERDEMERE = { az: 0.60, el: 0.39, dist: 1120, target: new THREE.Vector3(-345, 12, 2175) };
const VIEWS = { home: HOME, land: LAND, mountain: MOUNTAIN, lake: LAKE, verdemere: VERDEMERE };
Object.assign(world.view, { az: HOME.az, el: HOME.el, dist: HOME.dist }); world.view.target.copy(HOME.target);
let life = null, focus = null, vis = null;      // vis: the airport's visibility in metres, when the world tells a page
const boxOf = (r) => { const fs = r.floors ?? [r.floor]; return new THREE.Box3(new THREE.Vector3(r.x, Math.min(...fs) * FLOOR, r.z), new THREE.Vector3(r.x + r.w, (Math.max(...fs) + 1) * FLOOR, r.z + r.d)); };

let walkingView = false, avatarPicker = null;
function applyMyAvatar(id) {
  state.myAvatar = id || null;
  const mine = home.mine?.();
  if (mine) { if (state.myAvatar) mine.avatar = state.myAvatar; else delete mine.avatar; }
  life?.setAvatar(state.me, state.myAvatar);
}
function showPeople() {
  avatarPicker?.sync(state.myAvatar);
  const listed = state.walkers.filter(home.listed);   // whom the list names, the house draws (a seat kept for something else isn't either)
  const people = walkingView ? listed.filter((person) => person.name !== state.me) : listed;
  life?.setPeople(people, state.me);
}
function setWalkingView(on) {
  if (walkingView === on) return;
  walkingView = on;
  world.camera.fov = on ? 62 : 28;
  world.camera.updateProjectionMatrix();
  showPeople();
}

/** Look into a room: the roof over it lifts away and the view comes down to it. The rest of the house stays whole. */
function lookIn(room) {
  const r = home.roomOf(room), b = boxOf(r);
  focus = room; life.setFocus(room);
  world.lookInto({ x0: b.min.x - 0.35, x1: b.max.x + 0.35, z0: b.min.z - 0.35, z1: b.max.z + 0.35, ceiling: b.max.y - 0.75, floorY: b.min.y, light: ROOM_LIGHT[room] });
  // stand on the room's own side of the house, so nothing taller is between you and it; a room in the middle is looked at from above
  const cx = r.x + r.w / 2, cz = r.z + r.d / 2, dx = cx - 3, dz = cz - 0, out = Math.hypot(dx, dz) > 6;
  world.fly({ target: new THREE.Vector3(cx, b.min.y + 1, cz), dist: Math.max(r.w, r.d) * 3.6 + 12, el: out ? 1.05 : 1.32, ...(out ? { az: Math.atan2(dx, -dz) } : {}) }, 1.6);
  $("#back").hidden = false;
}
let pendingLook = null;
function wholeHouse(view = HOME) {
  pendingLook = null;
  if (!life) return;
  setWalkingView(false); focus = null; life.setFocus(null); world.lookInto(null);
  if (view !== LAKE) { lakeView = false; paintLake(); }
  if (view !== VERDEMERE) { verdemereView = false; paintVerdemere(); }
  world.fly(view, 1.8); $("#back").hidden = true;
}

home.view = {
  show: showPeople,
  /** The view goes to a place: into a room through its roof, or out over the land to somewhere past the wall. */
  lookAt(room, at, from) {
    // Walk immediately. When the camera is ready it only needs the last destination.
    if (!life) { pendingLook = [room, at, from]; return; }
    if (from) {
      const spot = life.spotOf(at), previous = life.spotOf(from);
      if (spot && previous && (spot.outside || room === "glade")) {
        if (room !== "island") { lakeView = false; paintLake(); verdemereView = false; paintVerdemere(); }
        setWalkingView(true);
        focus = null;
        life.setFocus(null);
        world.lookInto(null);
        // Stand at the arrival and face along the last step. An overhead orbit
        // at the woods gate puts the visitor's eye inside the trees.
        const dx = spot.x - previous.x, dz = spot.z - previous.z;
        const az = dx || dz ? Math.atan2(-dx, dz) : world.view.az;
        const distance = 9, tilt = 0.035, reach = distance * Math.cos(tilt);
        const target = new THREE.Vector3(spot.x - Math.sin(az) * reach,
          spot.y + 1.65 - Math.sin(tilt) * distance, spot.z + Math.cos(az) * reach);
        world.fly({ target, dist: distance, el: tilt, az }, 0.6);
        $("#back").hidden = false;
        return;
      }
    }
    setWalkingView(false);
    if (room === "island") {
      lakeView = false; paintLake();
      verdemereView = true; verdemereTucked = false; paintVerdemere();
      focus = null; life.setFocus(null); world.lookInto(null); $("#back").hidden = false;
      world.fly(VERDEMERE, 2.0);
      return;
    }
    lakeView = false; paintLake();
    verdemereView = false; paintVerdemere();
    if (home.roomOf(room)) return lookIn(room);
    const s = life.spotOf(at);
    focus = null; life.setFocus(null); world.lookInto(null); $("#back").hidden = false;
    if (s) world.fly({ target: new THREE.Vector3(s.x, s.y + 2, s.z), dist: room === "grounds" ? 70 : 120, el: 0.42 }, 2.2);
  },
  setSky(sky) { world.setSun(sky.elevation_deg, sky.azimuth_deg); life?.setDusk(Math.max(0, Math.min(1, (8 - sky.elevation_deg) / 16))); world.wake(); },
  setFire(lit) { life?.setFire(lit); world?.setHearth?.(lit); },   // the baked logs and coals glow only with a lit fire (world.js)
  setThings(t) {
    theatreThings = t;
    life?.setTheatre(t);
    const vm = (t?.things ?? []).find((x) => x.kind === "verdemere") ?? null;
    verdemereThing = vm;
    world.setVerdemere?.(vm);
    paintVerdemere();
  },
  setAir(air) { vis = air.vis; world.wind.set(air.wind); world.setWindSheet?.(air.over ?? null); life?.setAir(air); paintWind(); },
  setGarden(garden) { life?.setGarden(garden); },
  setBrook(brook) { life?.setBrook(brook); $("#brooklook").hidden = !life?.brookView(); },
  setLakeCraft(lc) { world.setLakeCraft?.(lc); lakeChoices.refresh(lc); paintLake(); },
};
// In the lake's view, a line saying what the lake is telling of its craft: how many are out, or that it isn't telling (never an
// empty lake for an unknown one).
let lakeView = false;
let verdemereView = false, verdemereTucked = false, verdemereThing = null;
function paintLake() { const el = $("#lakewords"); if (!el) return; el.hidden = !lakeView; if (lakeView) el.textContent = world.craftWords?.() ?? ""; }
function paintVerdemere() {
  const card = $("#verdemere-card"), toggle = $("#verdemere-toggle");
  if (!card || !toggle) return;
  if (!verdemereView) { card.hidden = true; toggle.hidden = true; return; }
  const fallback = { id: "verdemere", state: { expedition: 1, settled: 0, shimmering: 0, hexes: [], flows: [], currents: [], tracesHere: [], threadsHere: [] }, acts: [] };
  const src = verdemereThing ?? fallback;
  const viewThing = { ...src, state: { ...(src.state ?? {}), showFootprint: true }, acts: [] };
  card.innerHTML = renderVerdemerePanel(viewThing);
  card.hidden = verdemereTucked;
  toggle.hidden = !verdemereTucked;
}
$("#verdemere-card")?.addEventListener("click", (e) => {
  if (e.target.closest(".shut")) { verdemereTucked = true; paintVerdemere(); }
});
$("#verdemere-toggle")?.addEventListener("click", () => { verdemereTucked = false; paintVerdemere(); });
setInterval(() => { if (lakeView) paintLake(); }, 2000);
// While the lake is open, and this page is being looked at, its craft are asked after every 5 s: the lake's word of a boat holds for
// 25 s (twice its 10 s beat and a little), and the page's own minute let a craft go to "last known" mid-reach. Shut, or
// in a window nobody is looking at, the minute and the world's bell are enough.
setInterval(() => { if ((lakeView || home.state.lakeCraft?.open) && document.visibilityState === "visible") home.refreshThings?.(); }, 5000);   // on The lake even while it is shut, so its reopening shows inside 5 s
window.setSky = (e, a) => home.setHour("custom", { elevation_deg: e, azimuth_deg: a });

let theatreThings = null;  // the engine can answer before the scene loads

// The wind switch: the real wind as the world reads it, or one chosen to see the garden in it. The real one's button says what it is.
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function paintWind() {
  const w = state.air?.wind, real = $("#wind [data-wind=live]"); if (!real) return;
  real.textContent = !w ? "The real wind · not known" : w.kn < 1 ? "The real wind · still" : `The real wind · ${Math.round(w.kn)} kn ${COMPASS[Math.round(w.from / 45) % 8]}`;
  document.querySelectorAll("#wind button").forEach((b) => b.classList.toggle("on", b.dataset.wind === world.wind.choice));
}
function setWind(choice) { world.wind.choose(choice); paintWind(); world.wake(); }
$("#wind")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setWind(b.dataset.wind); });
/** A wind of one's own, from the console: a name on the switch, or where it blows from in degrees, its knots, and its gusts' knots. */
window.setWind = (from, kn, gust = null) => setWind(typeof from === "string" ? from : { from, kn, gust });

// pointing at the house: the room under the pointer is named and outlined; a click goes in
const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: "#fff6dd", transparent: true, opacity: 0.75, depthTest: false, fog: false }));
outline.visible = false; outline.renderOrder = 8; world.scene.add(outline);
const hit = new THREE.Vector3();
function roomAt(e) {
  const ray = world.rayAt(e.clientX, e.clientY); let best = null, bestD = Infinity;
  for (const r of state.house.layout.rooms) { if (r.id === "nook") continue; const p = ray.intersectBox(boxOf(r), hit); if (p) { const d = p.distanceTo(ray.origin); if (d < bestD) { bestD = d; best = r; } } }
  return best;
}
let hoverAt = 0;
world.onHover((e) => {
  if (!state.house || performance.now() - hoverAt < 40) return; hoverAt = performance.now();
  const r = roomAt(e);
  outline.visible = !!r && r.id !== focus;
  if (!r) { $("#hover").textContent = ""; return; }
  const b = boxOf(r); b.getCenter(outline.position); b.getSize(outline.scale);
  const who = state.walkers.filter((w) => w.at.room === r.id && home.listed(w)).map((w) => cap(w.name));
  $("#hover").textContent = `${home.roomLabel(r.id)}${who.length ? `: ${who.join(", ")}` : ", empty"}. Click to go in.`;
});
world.onClick((e) => { const r = roomAt(e); if (r && r.id === focus) return; if (r) home.go(r.id); else if (focus) wholeHouse(); });
$("#tags").addEventListener("click", (e) => {
  const t = e.target.closest(".tag"); if (!t) return;
  if (t.dataset.gardenPatch) {
    const c = life?.gardenCenter(t.dataset.gardenPatch);
    if (c) { lakeView = false; paintLake(); verdemereView = false; paintVerdemere(); setWalkingView(false); focus = null; life.setFocus(null); world.lookInto(null); world.fly({ target: new THREE.Vector3(c.x, c.y + 0.15, c.z), dist: 7.5, el: 0.62, az: Math.atan2(c.x - 3, -c.z) }, 1.1); $("#back").hidden = false; }
    return;
  }
  if (t.dataset.go === "house") return wholeHouse();
  if (t.dataset.who) return home.goTo(t.dataset.who);
  home.go(t.dataset.go, t.dataset.place);
});
// On the bridge, with a reading of the brook: over the rail and down. The eye stays on the deck and the view turns to the water.
$("#brooklook").addEventListener("click", () => {
  const v = life?.brookView(); if (!v) return;
  const dx = v.target.x - v.eye.x, dz = v.target.z - v.eye.z, flat = Math.hypot(dx, dz), drop = v.eye.y - v.target.y;
  lakeView = false; paintLake(); verdemereView = false; paintVerdemere();
  setWalkingView(true); focus = null; life.setFocus(null); world.lookInto(null);
  world.fly({ target: new THREE.Vector3(v.target.x, v.target.y, v.target.z), dist: Math.hypot(flat, drop), el: Math.atan2(drop, flat), az: Math.atan2(-dx, dz) }, 0.9);
  $("#back").hidden = false;
});
$("#views").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) {
    lakeView = b.dataset.view === "lake"; paintLake();
    verdemereView = b.dataset.view === "verdemere"; if (verdemereView) verdemereTucked = false; paintVerdemere();
    // the whole lake in the picture, whatever shape the window: 2,523 by 1,373 m (the world's ground), a tenth spare all round
    if (lakeView) { const c = $("#view"), aspect = c.clientWidth / Math.max(1, c.clientHeight), t = Math.tan((world.camera.fov * Math.PI) / 360) * 2;
      LAKE.dist = Math.max(1510 / t, 2780 / (t * aspect)); } wholeHouse(VIEWS[b.dataset.view] ?? HOME); } });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) wholeHouse(); });

/** A plate for Thin: this exact scene from one fixed camera, with no people or page on it, and the camera's numbers to go with it. */
window.plate = async ({ kind, az, room, hour }) => {
  home.setHour(hour);
  let v = { ...HOME, az: az ?? HOME.az };
  if (kind === "land") v = LAND;
  if (kind === "room") {
    const r = home.roomOf(room), b = boxOf(r), cx = r.x + r.w / 2, cz = r.z + r.d / 2, dx = cx - 3, dz = cz, out = Math.hypot(dx, dz) > 6;
    world.lookInto({ x0: b.min.x - 0.35, x1: b.max.x + 0.35, z0: b.min.z - 0.35, z1: b.max.z + 0.35, ceiling: b.max.y - 0.75, floorY: b.min.y, light: ROOM_LIGHT[room] });
    v = { target: new THREE.Vector3(cx, b.min.y + 1, cz), dist: Math.max(r.w, r.d) * 3.6 + 12, el: out ? 1.05 : 1.32, az: out ? Math.atan2(dx, -dz) : HOME.az };
  } else world.lookInto(null);
  Object.assign(world.view, { az: v.az, el: v.el, dist: v.dist }); world.view.target.copy(v.target); world.wake();
  await new Promise((res) => setTimeout(res, kind === "room" || window.plate.was === "room" ? 1900 : 700));
  window.plate.was = kind;
  world.camera.updateMatrixWorld(); world.camera.updateProjectionMatrix();
  const vp = new THREE.Matrix4().multiplyMatrices(world.camera.projectionMatrix, world.camera.matrixWorldInverse);
  return { viewProj: vp.elements.map((n) => +n.toPrecision(7)), w: $("#view").clientWidth, h: $("#view").clientHeight };
};

(async () => {
  const { house } = await home.load();
  step("house", "The house answered. Opening the room.");
  if (q.has("plain")) {                            // for making plates: the scene alone
    document.body.classList.remove("talk-first", "house-open");   // the scene alone, not the talk-first columns
    document.body.classList.add("plain");
    await world.loadHouse();
    world.onFrame(() => { world.scene.fog.near = 200 + world.view.dist * 1.6; world.scene.fog.far = 2400 + world.view.dist * 4; });
    window.facts = () => ({ ground: Object.fromEntries(Object.entries(house.places).filter(([, p]) => p.outside && "x" in p).map(([k, p]) => [k, +world.groundAt(p.x, p.z).toFixed(2)])),
      chimney: { x: -1.26, z: -3.14, y: +Math.max(...[-0.8, -0.4, 0, 0.4, 0.8].flatMap((dx) => [-0.8, -0.4, 0, 0.4, 0.8].map((dz) => world.roofAt(-1.26 + dx, -3.14 + dz)))).toFixed(2) } });
    window.__ready = true; return;
  }
  if (state.live && !home.mine()?.at) await home.comeIn();
  const initialAvatar = state.live ? (state.myAvatar ?? null) : loadStoredAvatar(state.me);
  if (!state.live && initialAvatar) applyMyAvatar(initialAvatar);
  const avatarMount = $(".talkhead-tools") ?? $("#tabs")?.parentElement;
  if (avatarMount) {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("../shared/avatar-picker.css", import.meta.url) }));
    avatarPicker = initAvatarPicker({
      mount: avatarMount,
      initial: initialAvatar,
      getMe: () => state.me,
      isLive: () => !!state.live,
      onSelect: (id) => applyMyAvatar(id),
    });
    loadFigures().then((cat) => avatarPicker?.setCatalog(cat)).catch(() => {});
  }
  home.start();
  try {
    step("list", "Waiting for the list of house models.");
    let failed = 0;
    await world.loadHouse((p, n, of, error) => {
      if (error) failed++;
      $("#loading").textContent = `The house is coming into view… ${n} of ${of}`;
      step("pieces", n + " of " + of + " pieces loaded" + (failed ? ", " + failed + " failed." : "."), !error);
    }, "house/", { onManifest: (n) => step("pieces", "0 of " + n + " pieces loaded.") });
    if (!world.pieces.size) throw new Error("No house pieces loaded");
  } catch (e) {
    console.warn("Built could not draw the house", e);
    const why = e.status ? "The list of house models could not load (HTTP " + e.status + ")."
      : e instanceof SyntaxError ? "The list of house models could not be read." : "The house models could not be loaded.";
    canvas.hidden = true;
    pictureUnavailable();
    step("models", why, false);
    window.__ready = true;
    return;
  }
  $("#loading").hidden = true;
  step("models", world.pieces.size + " pieces loaded. Waiting for the first complete frame.");
  readyToCheck = !q.has("plain");
  checkNextFrame();
  life = createLife(world, house, $("#tags"), home.spotOf);
  window.life = life;
  life.onFigures?.((cat) => avatarPicker?.setCatalog(cat));
  if (state.myAvatar) life.setAvatar(state.me, state.myAvatar);
  life.setPeople(state.walkers.filter(home.listed), state.me);
  life.setPlaces([["lighthouse", "foot", "The lighthouse"], ["hammock", "camp", "The hammock"], ["ridge", "cab-door", "The lookout trail"], ["farside", "far-cab", "The far side"], ["grounds", "north-gate", "The north gate"], ["house", null, "Home"]]);
  life.addLamp("lighthouse/lamp-room");
  life.addSmoke("hearth", -1.26, -3.14);           // the living-room hearth's stack: it smokes when the world says the fire is lit
  life.setTheatre(theatreThings);
  world.onFrame((t) => {
    const d = world.view.dist, thick = vis !== null && vis < 8000;   // real fog closes the distance in; otherwise only the far haze
    world.scene.fog.near = thick ? d * 0.4 : 200 + d * 1.6; world.scene.fog.far = thick ? d + Math.max(60, vis * 0.5) : 2400 + d * 4; life.update(t);
  });
  if (state.air) home.view.setAir(state.air);
  if (state.garden) home.view.setGarden(state.garden);
  if (state.brook) home.view.setBrook(state.brook);
  // The sun, hearth and walkers may have changed while the picture loaded.
  home.setHour(state.hour);
  if (state.fire) { life.setFire(state.fire.lit); world.setHearth?.(state.fire.lit); }
  if (pendingLook) { home.view.lookAt(...pendingLook); pendingLook = null; }
  window.__ready = true;
})().catch((err) => {
  console.warn("House startup stopped", err);
  step("startup", "The page stopped during startup. The last step is below.", false);
});
