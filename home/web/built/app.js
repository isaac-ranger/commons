// Built: the house as built, mesh for mesh, standing in its grounds. This file is only the picture; who, where, the talk and going
// are common.js, shared with Thin.
import { createWorld, THREE } from "./world.js";
import { createLife } from "./life.js";
import { loadFigures } from "../shared/figure-pick.js";
import { request as fetch } from "../shared/service.js";
import { createHearth } from "./hearth.js";
import { nextRunAt } from "./television.js";
import { createDen, POCKET as DEN_POCKET, ROOM as DEN } from "./den.js";
import { $, cap, FLOOR, ROOM_LIGHT, SEAT_LIGHT, createHome, pictureUnavailable } from "../shared/common.js";
import { initAvatarPicker, loadStoredAvatar } from "../shared/avatar-picker.js";
import { renderVerdemerePanel } from "../visit/verdemere-map.js";
import { lakeMenu } from "./lake-menu.js";
import { createDoHere } from "../shared/do-here.js";
import { createWhoHere } from "../shared/who-here.js";
import { ceilingOf, roomUnderRay, spotUnderRay } from "./room-pick.js";
import { readParked } from "./parked.js";
import { createLampPath, POCKET as LAMP_POCKET, ROOM as LAMP_PATH } from "./lamp-path.js";

const step = window.__drawStep ?? (() => {});
step("modules", "The drawing code loaded. Starting WebGL.");
const home = createHome(), { state, q } = home;
const doHere = createDoHere(home, $("#do-here"), $("#do-form"));
createWhoHere(home, $("#whohere"), { turnTo: (name) => home.view.turnTo(name) });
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
window.world = world; window.home = home;  window.go = home.go;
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

const lampPath = createLampPath(world); window.lampPath = lampPath;
let companyWas = null, walkingView = false, avatarPicker = null, frameWas = null, seatWas = "", wetWas = false;
function applyMyAvatar(id) {
  state.myAvatar = id || null;
  const mine = home.mine?.();
  if (mine) { if (state.myAvatar) mine.avatar = state.myAvatar; else delete mine.avatar; }
  life?.setAvatar(state.me, state.myAvatar);
}
function showPeople() {
  avatarPicker?.sync(state.myAvatar);
  const listed = state.walkers.filter(home.listed);   // whom the list names, the house draws (a seat kept for something else isn't either)
  // On your own page you're drawn awake. The world calls a body asleep after half an hour of sitting still and lays it down on the rug, but
  // whoever is reading by the fire hasn't moved: they keep their chair, their eyes and their turn of the head. The house
  // still knows who's asleep, and nobody else's page is any different.
  // On the lamp path somebody can be on your very spot and not be there: they've been round more times than you.
  const elsewhere = (w) => inside?.room === LAMP_PATH && w.at?.room === LAMP_PATH && w.name !== state.me && !lampPath.sees(w.name);
  const people = (walkingView ? listed.filter((person) => person.name !== state.me) : listed.map((w) => (w.name === state.me && w.asleep ? { ...w, asleep: false } : w))).filter((w) => !elsewhere(w));
  life?.setPeople(people, state.me);
}
function setWalkingView(on) {
  if (on) sitIn(false);
  if (walkingView === on) return;
  walkingView = on;
  world.camera.fov = on ? 62 : 28;
  world.camera.updateProjectionMatrix();
  showPeople();
}

// The living room's fire, drawn on the grate once you're inside (hearth.js): the world's phase, and dark when the grate is.
const hearth = createHearth(world, { x: -1.26, y: 0, z: -1.73 });
let firePhase = "cold";
const opened = (room, b, seated) => world.lookInto({ x0: b.min.x - 0.35, x1: b.max.x + 0.35, z0: b.min.z - 0.35, z1: b.max.z + 0.35, ceiling: ceilingOf(b), floorY: b.min.y, light: seated ? SEAT_LIGHT[room] : ROOM_LIGHT[room], room, seated });
const paintHearth = () => hearth.set(firePhase, focus === "living");
// The den (den.js) and the television in it (television.js): its light, off whatever's really on. While it's on, the page asks after it when the
// next dozen seconds are due, because nothing rings for a colour. Now and then a line of it goes along the bottom of the room, the same line and the same
// moment as everybody else in there has been told; and if you look up, there's the picture it came from.
const den = createDen(world), { television } = den; window.television = television; window.den = den;
let tellyAsk = null, tellyLine = null, tellyFade = null;
function paintTelly(state) {
  const el = $("#telly-line"), l = inside?.room === DEN ? state?.line : null; if (!el || !l || l.at === tellyLine) return;
  const first = tellyLine === null; tellyLine = l.at; el.textContent = l.words; el.hidden = false; requestAnimationFrame(() => el.classList.add("on"));
  clearTimeout(tellyFade); tellyFade = setTimeout(() => { el.classList.remove("on"); tellyFade = setTimeout(() => { el.hidden = true; }, 1500); }, (first ? 6 : 5) * 1000 + l.words.length * 45);
}
async function lookUp() {
  const j = await fetch("/api/thing?id=den-television").then((r) => r.json()).catch(() => null), s = j?.now?.state; if (!s?.still) return;
  const box = $("#telly-still"); box.querySelector("img").src = s.still; box.querySelector("img").alt = s.still_line; box.querySelector("figcaption").textContent = `${s.still_line}  ${s.still_of}`; box.hidden = false; box.focus();
}
$("#telly-still")?.addEventListener("click", (e) => { e.currentTarget.hidden = true; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { const b = $("#telly-still"); if (b) b.hidden = true; } });
function askTelly(state) {
  clearTimeout(tellyAsk); if (!state?.on) return;
  tellyAsk = setTimeout(() => { if (document.hidden) askTelly(state); else home.refreshThings?.(); }, state.light ? Math.max(3000, nextRunAt(state.light) - Date.now()) : 4000);
}

/** You look out of your own eyes, in the room your body is in, until you ask for the house. Your body walks and your eyes go with it, through the doors
 *  too; a drag turns your head. `out` is your asking for the house, and nothing else sets it: not a click that missed, not the walk menu,
 *  not your body dozing off in the chair (each of those used to pull the view out over the roof). One button goes out, the same one back in. */
let seated = false, faced = null, out = false, turning = null, eyeRoom = null, lit = null;
/** The keepers' own rooms (parked.js). `inside` is the real one your eyes are in now; `aim` is the way its keeper has you look, held till
 *  you've come to a stop there, unless your own hand is on the view. */
const CUT = 1e-6;   // seconds: no easing across six kilometres
let parked = null, inside = null, want = null, aim = null, placeWas = null;
readParked(world).then((p) => { parked = p; const baked = p.open; p.rooms.set(LAMP_PATH, LAMP_POCKET); p.rooms.set(DEN, DEN_POCKET); p.open = (room, places) => (room === LAMP_PATH ? lampPath.open(places) : baked(room, places)); if (seated && !inside) eyesIn(eyeRoom); }).catch((e) => console.warn("the keepers' rooms can't be opened; their boxes on the plan stand in", e));
/** Into a keeper's own room, or (null) back to the house. A crossing is a cut, never a walk or a turn: the room is kilometres away. */
function crossTo(room) {
  if (inside === room) return;
  if (inside?.room === LAMP_PATH) world.eye.fov = 62;
  inside = room; aim = null; faced = null; placeWas = null;
  television.open(room?.room === DEN); if (room?.room !== DEN) { tellyLine = null; const l = $("#telly-line"); if (l) l.hidden = true; }
  life.setWithin(room); world.showPocket(room?.pocket ?? null); showPeople(); paintClearing();
  if (seated) world.lookFrom(true, CUT);
}
const mayIn = () => !!home.mine?.()?.at && !!life?.eyeOf(state.me);
function paintSeat() {
  if (seated && !mayIn()) sitIn(false);
  const b = $("#seatview"); b.hidden = !mayIn();
  if (!b.hidden) b.textContent = seated ? "↑ The whole house" : `Back to ${home.roomLabel(home.mine().at.room).replace(/^The /, "the ")}`;
}
/** Your eyes are in this room now: its light, its names, its fire. A place with no walls of its own (the halls, the land) has none of them. */
function eyesIn(room) {
  eyeRoom = room; turning = null; focus = home.roomOf(room) ? room : null;
  crossTo(null);
  // A keeper's own room is big, so it's sent for the first time it's wanted, while you walk there; till it stands you're in the box on the plan.
  want = parked?.rooms.has(room) ? room : null; if (want) world.loadPocket(parked.rooms.get(room));
  life.setFocus(focus); paintHearth();
  lit = undefined; lightRound(life.eyeOf(state.me));
}
/** The lamps that are on are the ones round your eyes. Your place is where you're bound for the moment you set off, so going by that lit the
 *  chair by the fire and left the stairs on the way to it dark. Come to a stop, it's your room's again, whatever its walls say. */
function lightRound(e) {
  if (inside) return;                                // a keeper's own room has its own light
  const { rooms, halls = [] } = state.house.layout, under = (r, m = 0) => { const b = boxOf(r); return e.x > b.min.x - m && e.x < b.max.x + m && e.z > b.min.z - m && e.z < b.max.z + m && e.y + 0.5 > b.min.y && e.y + 0.5 < b.max.y; };
  const room = e?.walking ? rooms.find((r) => under(r)) : focus && home.roomOf(focus), hall = !room && e && halls.find((h) => under(h, 0.3)), now = room || hall || null;   // the plan draws a hall 0.3 m narrow
  if (now === lit) return;
  lit = now;
  if (room) opened(room.id, boxOf(room), true);
  else if (hall) { const b = boxOf(hall); world.lookInto({ x0: b.min.x - 0.35, x1: b.max.x + 0.35, z0: b.min.z - 0.35, z1: b.max.z + 0.35, floorY: b.min.y, ceiling: b.min.y + FLOOR - 1, light: 6, seated: true, hall: true }); }
  else world.lookInto(null);
}
/** You've come through the door of a keeper's room, and the real one is standing: you're in it. */
function comeIn(e) {
  const r = home.roomOf(want); if (!world.hasPocket(parked.rooms.get(want))) return false;
  if (r && e.walking && !boxOf(r).expandByScalar(0.3).containsPoint(new THREE.Vector3(e.x, e.y, e.z))) return false;
  const room = parked.open(want, state.house.places); want = null; if (!room) return false;
  crossTo(room); life.setFocus(focus); world.lookInto(null);   // it has its own light
  return true;
}
/** Where your eyes start when they open: the way your chair faces, and from a spot that faces no way of its own, toward the people in the
 *  room with you, or the middle of it when you're alone. (Opened at the south door, the page looked out at the hall wall.) */
function firstLook(e) {
  const at = home.mine().at, spot = state.house.places[`${at.room}/${at.place}`], r = home.roomOf(at.room);
  if (inside) return inside.eyeAt(at)?.az ?? null;   // the way its keeper has you look
  if (e.walking || Number.isFinite(spot?.face) || [...(spot?.seats ?? []), ...(spot?.stands ?? [])].some((s) => Number.isFinite(s.face))) return null;
  const them = state.walkers.filter((w) => w.name !== state.me && w.at?.room === at.room).map((w) => life.eyeOf(w.name)).filter(Boolean);
  const mid = (k, side) => (them.length ? them.reduce((sum, t) => sum + t[k], 0) / them.length : r ? r[k] + r[side] / 2 : NaN);
  const dx = mid("x", "w") - e.x, dz = mid("z", "d") - e.z;
  return Math.hypot(dx, dz) > 0.3 ? Math.atan2(-dx, dz) : null;   // NaN out on the land, alone: false, so null
}
function followEye(dt) {
  if (!out && !seated && mayIn()) sitIn(true);
  if (seated && !home.mine()?.at) return;   // a reply lost you for a moment: the next one, or paintSeat, puts it right
  if (seated && home.mine().at.room !== eyeRoom) { eyesIn(home.mine().at.room); paintSeat(); }
  let e = seated && life.eyeOf(state.me); if (!e) return;
  if (want && comeIn(e)) e = life.eyeOf(state.me);
  lightRound(e);
  const going = inside?.room === LAMP_PATH ? lampPath.eyes() : null;   // the whole way round, without your body leaving its place
  if (going) { const { eye } = world; eye.at.set(going.x, going.up, going.z); eye.az = going.az; const g = 1 - Math.exp(-dt * 4); eye.tilt += (going.tilt - eye.tilt) * g; eye.fov += (62 - eye.fov) * g; eye.up = 1.6; faced = e.face; aim = inside.eyeAt(home.mine().at); return; }
  const here = home.mine().at, keeper = inside?.eyeAt(here); if (keeper && !e.walking) e.up = keeper.up;
  if (inside && placeWas !== here.place) { if (placeWas !== null) aim = keeper; placeWas = here.place; }
  const { eye } = world, k = faced === null ? 1 : 1 - Math.exp(-dt * 6), round = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const still = !e.walking && faced !== null && Math.abs(round(e.face - faced)) < 0.002;
  if (faced === null) { eye.az = firstLook(e) ?? -e.face; eye.tilt = keeper?.tilt ?? (e.up < 1.5 ? -0.06 : -0.1); eye.fov = keeper?.fov ?? eye.fov; eye.up = e.up; }
  else eye.az -= round(e.face - faced);   // your body turns, and your eyes with it
  if (turning) {
    const here = state.walkers.find((w) => w.name === turning)?.at?.room === eyeRoom, you = here && life.eyeOf(turning), dx = you && you.x - e.x, dz = you && you.z - e.z, flat = you ? Math.hypot(dx, dz) : 0;
    if (!you || flat < 0.2) turning = null;
    else {
      aim = null;   // you asked for them, so the place doesn't get to turn you back to its own view once you're there
      const az = round(Math.atan2(-dx, dz) - eye.az), tilt = Math.max(-0.7, Math.min(0.5, Math.atan2(you.y + you.up - e.y - eye.up, flat))) - eye.tilt;
      eye.az += az * k; eye.tilt += tilt * k; world.wake();
      // held till you've stopped and settled: let go mid-walk, and sitting down swung your eyes 173° off them
      if (still && Math.abs(az) < 0.01 && Math.abs(tilt) < 0.01) turning = null;
    }
  }
  if (aim && !turning && still) {   // you've come to a stop: look the way this place looks
    aim = keeper ?? aim;   // as it is now you're here, not as it was when you set off
    const az = round(aim.az - eye.az), tilt = aim.tilt - eye.tilt, fov = (aim.fov ?? eye.fov) - eye.fov;
    eye.az += az * k; eye.tilt += tilt * k; eye.fov += fov * k; world.wake();
    if (Math.abs(az) < 0.01 && Math.abs(tilt) < 0.01 && Math.abs(fov) < 0.1) aim = null;
  }
  faced = e.face; eye.up += (e.up - eye.up) * k; eye.at.set(e.x, e.y + eye.up, e.z);
  if (e.walking) world.wake();
}
function sitIn(on) {
  if (on === seated || (on && !mayIn())) return;
  const away = !!inside;
  if (on) { setWalkingView(false); lakeView = false; paintLake(); verdemereView = false; paintVerdemere(); $("#back").hidden = true; clearHover(); }
  seated = on; faced = null; turning = null;
  document.body.classList.toggle("seated", on); life.setUnseen(on ? state.me : null);
  if (on) { eyesIn(home.mine().at.room); followEye(0); }
  else { eyeRoom = null; want = null; crossTo(null); if (focus) opened(focus, boxOf(home.roomOf(focus)), false); }
  world.lookFrom(on, away || inside ? CUT : undefined); paintSeat();
}
$("#seatview").addEventListener("click", () => { if (seated) wholeHouse(); else { out = false; sitIn(true); } });

/** Look into a room: the roof over it lifts away and the view comes down to it. The rest of the house stays whole. */
function lookIn(room) {
  const r = home.roomOf(room), b = boxOf(r);
  if (focus === room) return;   // you're already looking in, from wherever you've put the view: it stays there
  sitIn(false);
  focus = room; life.setFocus(room); paintHearth();
  opened(room, b, false); setTimeout(paintSeat, 0);
  // stand on the room's own side of the house, so nothing taller is between you and it; a room in the middle is looked at from above
  const cx = r.x + r.w / 2, cz = r.z + r.d / 2, dx = cx - 3, dz = cz - 0, out = Math.hypot(dx, dz) > 6;
  world.fly({ target: new THREE.Vector3(cx, b.min.y + 1, cz), dist: Math.max(r.w, r.d) * 3.6 + 12, el: out ? 1.05 : 1.32, ...(out ? { az: Math.atan2(dx, -dz) } : {}) }, 1.6);
  $("#back").hidden = false;
}
let pendingLook = null;
function wholeHouse(view = HOME) {
  pendingLook = null;
  if (!life) return;
  out = true; sitIn(false);
  setWalkingView(false); focus = null; life.setFocus(null); world.lookInto(null);
  if (view !== LAKE) { lakeView = false; paintLake(); }
  if (view !== VERDEMERE) { verdemereView = false; paintVerdemere(); }
  world.fly(view, 1.8); $("#back").hidden = true;
}

home.view = {
  /** Something was just done here and the world said yes: a pebble goes where you threw it. */
  did(thing, act) { if (thing.kind === "television" && act === "look") return void lookUp(); if (thing.kind === "lamp-path" && act === "throw" && inside?.room === LAMP_PATH) lampPath.toss(world.eye); },
  show: showPeople,
  /** The view goes to a place: into a room through its roof, or out over the land to somewhere past the wall. */
  lookAt(room, at, from) {
    if (!out) return;   // your eyes go there with you, on foot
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
    if (!home.roomOf(room)) sitIn(false);   // out of the chair first: leaving it a frame later would call off the flight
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
  /** Turn your eyes to somebody in the room with you, without getting up. False when they can't be seen from here. */
  turnTo(name) {
    const them = state.walkers.find((w) => w.name === name);
    if (!seated || name === state.me || !them || them.at.room !== home.mine()?.at.room || !life.eyeOf(name)) return false;
    turning = name; world.wake(); return true;
  },
  setSky(sky) { world.setSun(sky.elevation_deg, sky.azimuth_deg); television.dusk(Math.max(0, Math.min(1, (4 - sky.elevation_deg) / 10))); life?.setDusk(Math.max(0, Math.min(1, (8 - sky.elevation_deg) / 16))); world.wake(); },
  setFire(lit, phase) { life?.setFire(lit); firePhase = phase ?? (lit ? "smoke" : "cold"); paintHearth(); },
  setThings(t) {
    doHere.set(t);
    theatreThings = t;
    life?.setTheatre(t);
    const vm = (t?.things ?? []).find((x) => x.kind === "verdemere") ?? null;
    verdemereThing = vm;
    world.setVerdemere?.(vm);
    world.setThings?.(t?.blip ? undefined : t?.things);
    if (!t?.blip) { const tv = (t?.things ?? []).find((x) => x.kind === "television")?.state; television.set(tv, inside?.room === DEN); paintTelly(tv); askTelly(tv); }
    if (!t?.blip) { const lamp = (t?.things ?? []).find((x) => x.kind === "lamp-path"); lampPath.set(lamp, seated && inside?.room === LAMP_PATH); if (inside?.room === LAMP_PATH) showPeople(); paintClearing(); }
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
/** What the clearing you're in is like, in the world's own words, along the bottom of the picture. */
function paintClearing() { const el = $("#clearing"); if (!el) return; const words = seated && inside?.room === LAMP_PATH ? lampPath.words : ""; if (el.textContent !== words) el.textContent = words; el.hidden = !words; el.classList.toggle("aside", !!words && lampPath.wet()); }   // off the water, where the lamp is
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
function pickAt(e) {
  if (!state.house) return {};
  const ray = world.rayAt(e.clientX, e.clientY);
  const room = inside ? home.roomOf(inside.room) : roomUnderRay(ray, state.house.layout.rooms, focus, boxOf, hit);
  if (!room || room.id !== focus) return { room };
  const box = $("#view").getBoundingClientRect();
  const spot = spotUnderRay(ray, hit, { places: inside?.places ?? state.house.places, room: focus, floor: FLOOR, project: world.project, at: home.mine()?.at },
    e.clientX - box.left, e.clientY - box.top);
  return { room, spot };
}
let hoverAt = null, hoverFrame = 0;
function clearHover() {
  hoverAt = null;
  outline.visible = false;
  $("#hover").removeAttribute("data-spot"); $("#hover").textContent = ""; $("#view").style.cursor = "";
}
// Use the last position of the frame. Dropping a fast pointer's last move could leave
// the previous chair named over this one, even after a click or a turn of the head.
function paintHover() {
  hoverFrame = 0;
  const e = hoverAt;
  if (!state.house || !e) return;
  const { room: r, spot } = pickAt(e);
  outline.visible = !!r && r.id !== focus;
  $("#hover").toggleAttribute("data-spot", !!spot); $("#view").style.cursor = spot ? "pointer" : "";
  if (spot) { $("#hover").textContent = `${cap(spot.name || spot.place.replaceAll("-", " "))}. Click to ${spot.sit ? "sit" : "go"} there.`; return; }
  if (!r || r.id === focus || seated) { outline.visible = false; $("#hover").textContent = ""; return; }
  const b = boxOf(r); b.getCenter(outline.position); b.getSize(outline.scale);
  const who = state.walkers.filter((w) => w.at.room === r.id && home.listed(w)).map((w) => cap(w.name));
  $("#hover").textContent = `${home.roomLabel(r.id)}${who.length ? `: ${who.join(", ")}` : ", empty"}. Click to go in.`;
}
world.onHover((e) => {
  hoverAt = e;
  if (!hoverFrame) hoverFrame = requestAnimationFrame(paintHover);
});
for (const event of ["pointerleave", "pointerdown", "wheel"]) $("#view").addEventListener(event, clearHover);
$("#view").addEventListener("pointerdown", () => { turning = null; aim = null; });   // your own hand on the view wins
world.onClick((e) => {
  const { room: r, spot } = pickAt(e);
  if (r && r.id === focus) { if (spot) (state.live ? home.walkTo : home.go)(focus, spot.place); return; }   // the view stays where you've put it; you go
  if (r && !seated) home.go(r.id);   // a click that lands on nothing does nothing; in a room, nor does one on the wall
});
$("#tags").addEventListener("click", (e) => {
  const t = e.target.closest(".tag"); if (!t) return;
  if (t.dataset.gardenPatch) {
    const c = life?.gardenCenter(t.dataset.gardenPatch);
    if (c) { out = true; sitIn(false); lakeView = false; paintLake(); verdemereView = false; paintVerdemere(); setWalkingView(false); focus = null; life.setFocus(null); world.lookInto(null); world.fly({ target: new THREE.Vector3(c.x, c.y + 0.15, c.z), dist: 7.5, el: 0.62, az: Math.atan2(c.x - 3, -c.z) }, 1.1); $("#back").hidden = false; }
    return;
  }
  if (t.dataset.go === "house") return wholeHouse();
  if (t.dataset.who) return seated ? void home.view.turnTo(t.dataset.who) : home.goTo(t.dataset.who);
  home.go(t.dataset.go, t.dataset.place);
});
// On the bridge, with a reading of the brook: over the rail and down. The eye stays on the deck and the view turns to the water.
$("#brooklook").addEventListener("click", () => {
  const v = life?.brookView(); if (!v) return;
  const dx = v.target.x - v.eye.x, dz = v.target.z - v.eye.z, flat = Math.hypot(dx, dz), drop = v.eye.y - v.target.y;
  lakeView = false; paintLake(); verdemereView = false; paintVerdemere();
  out = true; setWalkingView(true); focus = null; life.setFocus(null); world.lookInto(null);
  world.fly({ target: new THREE.Vector3(v.target.x, v.target.y, v.target.z), dist: Math.hypot(flat, drop), el: Math.atan2(drop, flat), az: Math.atan2(-dx, dz) }, 0.9);
  $("#back").hidden = false;
});
$("#views").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && b.id !== "seatview") {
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
    world.lookInto({ x0: b.min.x - 0.35, x1: b.max.x + 0.35, z0: b.min.z - 0.35, z1: b.max.z + 0.35, ceiling: ceilingOf(b), floorY: b.min.y, light: ROOM_LIGHT[room] });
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
  home.openSky();                                 // the sky before the house: every material is built for having one, and those that came first were built twice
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
  showPeople();
  life.setPlaces([["lighthouse", "foot", "The lighthouse"], ["hammock", "camp", "The hammock"], ["ridge", "cab-door", "The lookout trail"], ["farside", "far-cab", "The far side"], ["grounds", "north-gate", "The north gate"], ["house", null, "Home"]]);
  life.addLamp("lighthouse/lamp-room");   // it may turn up somewhere you don't expect. That's meant: look twice before you mend it
  life.addSmoke("hearth", -1.26, -3.14);           // the living-room hearth's stack: it smokes when the world says the fire is lit
  life.setTheatre(theatreThings);
  world.onFrame((t) => {
    const d = world.view.dist, thick = vis !== null && vis < 8000;   // real fog closes the distance in; otherwise only the far haze
    world.scene.fog.near = thick ? d * 0.4 : 200 + d * 1.6; world.scene.fog.far = thick ? d + Math.max(60, vis * 0.5) : 2400 + d * 4; life.update(t);
    const dt = Math.min(0.25, Math.max(0, t - (frameWas ?? t))); frameWas = t;
    lampPath.update(t, dt, inside?.room === LAMP_PATH); if (inside?.room === LAMP_PATH && companyWas !== lampPath.company()) { companyWas = lampPath.company(); showPeople(); }
    // The still water's looked at its own way, however you came to be in it: on foot, the whole way round, or by opening the page there.
    const wet = inside?.room === LAMP_PATH && lampPath.wet(); if (wet !== wetWas) { wetWas = wet; paintClearing(); if (wet && !turning && home.mine?.()?.at) aim ??= inside.eyeAt(home.mine().at); }
    followEye(dt); paintHearth(); hearth.update(t, dt); television.update(t, dt); world.hearthLit = hearth.alive;
    const seat = `${seated}|${mayIn()}|${home.mine?.()?.at?.room}`; if (seat !== seatWas) { seatWas = seat; paintSeat(); }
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
