import { request as fetch } from "../shared/service.js";
// The visitor's page. The house first, at its hour; then the place you stand in, its talk beside it, and a rail of
// the places you may walk to and the whispers waiting for you. Who, where, the talk and walking are ../shared/common.js, the same
// code under the owner's own page; the picture is ../built/world.js and life.js. What a visitor is never shown: the owner's fridge
// and asks, who is in a room they aren't standing in, and anything behind a shut door.
import { createWorld, THREE } from "../built/world.js";
import { createLife } from "../built/life.js";
import { loadFigures } from "../shared/figure-pick.js";
import { $, cap, safe, FLOOR, ROOM_LIGHT, ask, createHome, setLightFallback, setNameOf, lightOf } from "../shared/common.js";
import { initAvatarPicker, loadStoredAvatar } from "../shared/avatar-picker.js";
import { renderVerdemerePanel } from "./verdemere-map.js";
import { nearForPage } from "../shared/near.js";
import { createLibrary } from "./library.js";

// Lights for a household's own people: one from the name, from a warm set, so a name keeps its colour on every page and visit.
const WARM = ["#e8a96b", "#9fc79e", "#a8b5ef", "#e59fb4", "#d9c27a", "#8fc8cf", "#c7a3e0", "#e6b48f"];
setLightFallback((name = "") => { let h = 7; for (const c of name) h = (h * 31 + c.codePointAt(0)) >>> 0; return WARM[h % WARM.length]; });

// A name as a person reads it: a visitor is "a visitor" with a number only to tell two apart, never an id.
const nameOf = (n = "") => { const v = /^visitor-(\d+)$/.exec(n); return v ? `Visitor ${v[1]}` : cap(n); };
setNameOf(nameOf);

const FIX = new URL("./fixtures/", import.meta.url);
const fx = (name) => new URL(name, FIX).href;
const home = createHome({
  shelf: false, overview: false, me: "jo", fixtures: FIX,
  board: { notLive: "A sample house: Jo and Ellis are made up, and nothing said here goes anywhere.", elsewhere: "Nobody has said anything here yet." },
  paintPeople: (s, m) => paintPeople(s, m),
  arrangeTalk: arrange,
  // one name for a place on the whole page: the rail's, which is the keepers' settled name
  labelOf: (id) => { const p = rail?.places?.find((x) => x.room === id); return p ? cap(p.label) : undefined; },
});
const { state, q } = home;
window.home = home;

// ---------------------------------------------------------------------------------------------------------------------------------
// Words for where you are. The house's places carry ids; a person reads names.
const SPOT_WORDS = {
  "commons/porch": "On the porch", "commons/entry": "In the entry bay", "commons/middle": "On the red rug", "commons/board": "At the noticeboard",
  "commons/benches": "By the benches", "grounds/front-footbridge": "On the front footbridge", "grounds/north-gate": "At the north gate",
};
const NEAR_WORDS = {
  "commons/porch": "the porch", "commons/entry": "the entry bay", "commons/middle": "the red rug", "commons/board": "the noticeboard",
  "commons/benches": "the benches", "grounds/front-footbridge": "the footbridge", "halls/g-north-west": "the west arch", "halls/g-north-east-arch": "the east arch",
};
// One name per place: the house's own, as the look gives it (page.name), remembered for each place once heard. The hand-made words
// are only for before the house has said it (the sample house, or the first moment at a new place).
const placeNames = new Map();
const spotWords = (at) => placeNames.get(`${at.room}/${at.place}`) ?? SPOT_WORDS[`${at.room}/${at.place}`] ?? cap(String(at.place ?? "").replaceAll("-", " "));
const nearWords = (to, from) => NEAR_WORDS[`${to.room}/${to.place}`] ?? (to.room === from.room ? String(to.place).replaceAll("-", " ") : home.roomLabel(to.room));
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** Range and bearing between two places, from the house's own measures: east is +x, south is +z. */
function between(a, b) {
  const P = state.house.places, p = P[`${a.room}/${a.place}`], r = P[`${b.room}/${b.place}`];
  if (!p || !r || !("x" in p) || !("x" in r)) return null;
  const dx = r.x - p.x, dz = r.z - p.z, m = Math.hypot(dx, dz);
  if (m < 0.5) return { m: 0, dir: "" };
  return { m: Math.max(1, Math.round(m)), dir: COMPASS[Math.round(((Math.atan2(dx, -dz) * 180) / Math.PI + 360) / 45) % 8] };
}
const hourWord = (el) => (el > 8 ? "Day" : el > 0 ? "Evening" : el > -6 ? "Dusk" : "Night");

// ---------------------------------------------------------------------------------------------------------------------------------
// The picture. Composed views are chosen by hand; a place without one is looked into from above.
let world = null;
try { world = createWorld($("#view")); }
catch (e) { console.warn("The 3D view could not start.", e); }
window.world = world;
const needsPicture = (m) => m === "picture" || m === "above";
let pictureFailed = !world, lost = false;
const canDraw = () => !pictureFailed && !lost;

// The porch still and the choice to come in work even without a 3D view.
// Stay in this tab so a draft or a whisper survives a lost context.
function pictureChanged() {
  const status = $("#picture-status");
  if (!status) return;   // a closed door
  const available = canDraw();
  $("#views-3d").hidden = !available;
  $("#views-flat").hidden = available;
  status.hidden = available;
  status.textContent = available ? "" : "The 3D view is unavailable. You can still walk the plan and talk.";
  for (const button of document.querySelectorAll("#modes [data-mode]"))
    if (needsPicture(button.dataset.mode)) button.hidden = !available;
  if (!available) {
    $("#loading").hidden = true;
    document.body.classList.remove("drawn");
    if (!document.body.classList.contains("approaching") && needsPicture(document.body.dataset.mode)) setMode("plan", false);
  }
}
pictureChanged();
if (world) {
  $("#view").addEventListener("webglcontextlost", () => { lost = true; pictureChanged(); });
  $("#view").addEventListener("webglcontextrestored", () => {
    lost = false;
    pictureChanged();
    world.mirror.stale();
    world.wake();
  });
}
const COMPOSED = {
  approach: { target: [-8.8, 4.6, -7.2], az: 0.64, el: 0.21, dist: 36, fov: 34 },            // the whole house from the east, at dusk
  // at eye height, 1.65 m, near plane close so walls and ferns hold
  "commons/porch": { target: [-9.6, 1.55, -5.7], az: 0.06, el: 0.02, dist: 6.2, fov: 50, near: 0.25 },     // the fanlight, the firewood, through the doors to the rug
  "commons/entry": { target: [-9.6, 2.5, 0.8], az: 0.06, el: -0.13, dist: 5.5, fov: 58, near: 0.25 },      // the galleries rising, the lanterns, the roundel
  "commons/middle": { target: [-7.6, 1.9, 0.6], az: -0.95, el: 0.01, dist: 4.5, fov: 58, near: 0.25 },     // the rug, the noticeboard between the east windows
  "commons/board": { target: [-6.73, 1.55, -0.65], az: -1.52, el: 0.03, dist: 2.55, fov: 50, near: 0.25 }, // the board itself, so the card lands on the wall
};
const STILLS = { dusk: "stills/A1-approach-east-dusk.jpg", day: "stills/A6-bridge-porch-morning.jpg" };
let life = null, vis = null;
function frame(v, seconds = 0) {
  if (!canDraw()) return;
  const crossing = world.showPocket(v.pocket ?? null);
  life?.setFocus?.(null);
  world.camera.fov = v.fov ?? 40; world.camera.near = v.near ?? 1; world.camera.updateProjectionMatrix();
  const to = { target: new THREE.Vector3(...v.target), dist: v.dist, el: v.el, az: v.az };
  world.fly(to, crossing ? 0 : seconds);
}
const boxOf = (r) => { const fs = r.floors ?? [r.floor]; return new THREE.Box3(new THREE.Vector3(r.x, Math.min(...fs) * FLOOR, r.z), new THREE.Vector3(r.x + r.w, (Math.max(...fs) + 1) * FLOOR, r.z + r.d)); };
/** A crossing is a cut (the house's own rule): the picture dims, the camera is set down, it comes back up. */
/** A step at eye level is a plain cut to where you now stand: no fade to dark between (the human behind this repository: "an odd flicker as I move
 *  through the house"). From above, the view glides to the room you're in instead. */
function cut(v) { if (aboveOn()) return lookFromAbove(0.9); frame(v); }
/** The house's own camera frames (home/web/built/approach-frames.json, keyed room/place). A frame someone has looked
 *  at on the GPU wins over one marked looked: false; either wins over the page's own eye-height guess. The view from above is Plan's. */
let FRAMES = { ...COMPOSED };
async function loadFrames() {
  try {
    const f = await (await fetch("../built/approach-frames.json", { cache: "no-cache" })).json(), seen = {}, draft = {};
    for (const [section, list] of Object.entries(f)) {
      if (!list || typeof list !== "object" || section === "wind") continue;
      for (const [key, v] of Object.entries(list)) if (Array.isArray(v?.target) && Number.isFinite(v.az)) (v.looked === false ? draft : seen)[key] = v;
    }
    FRAMES = { ...draft, ...COMPOSED, ...seen };
  } catch { /* the page's own six stand */ }
}
/** Where a place has no frame: your own eyes, 1.65 m up where you stand, looking toward the middle of the room (or on along your
 *  last step, outside). Never the sky. */
let lastFrom = null, framedAt = null;
function eyeFrame(at) {
  const s = home.spotOf(at, (x, z) => world.groundAt(x, z)); if (!s) return null;
  const r = home.roomOf(at.room), from = lastFrom && home.spotOf(lastFrom, (x, z) => world.groundAt(x, z));
  let fx = 0, fz = -1;
  const cx = r && r.x + r.w / 2 - s.x, cz = r && r.z + r.d / 2 - s.z;
  const hasCentre = r && Math.hypot(cx, cz) > 0.6;
  if ((s.outside || !hasCentre) && from && Math.hypot(s.x - from.x, s.z - from.z) > 0.3) { fx = s.x - from.x; fz = s.z - from.z; }
  else if (hasCentre) { fx = cx; fz = cz; }
  const n = Math.hypot(fx, fz); fx /= n; fz /= n;
  const reach = 5;
  return { target: [s.x + fx * reach, s.y + 1.6, s.z + fz * reach], az: Math.atan2(-fx, fz), el: 0.03, dist: reach, fov: 60, near: 0.25 };
}
/** The second view (the human behind this repository: "a more optimized isometric view, similar to what we had before but improved"): the house from
 *  above at Built's own angle (about 35 degrees down, the bearing Built opens on, a long lens so it reads nearly flat), the roof and
 *  the floors above lifted off the room you're in, you and whoever is with you drawn with your names. It follows you room to room. */
const ABOVE = { az: 2.5, el: 0.62, fov: 28, nearSide: 14 };
const aboveOn = () => document.body.dataset.mode === "above";
/** Standing in a hall, the stretch of it round you, as a room-shaped box for the view from above: the hall's own width and 4 m
 *  either way along it, short of its ends. A hall is no room on the plan, so From above had no cut there and showed the roofs
 *  and rooms over it. */
function hallAround(at, s) {
  if (at?.room !== "halls" || !s || s.outside) return undefined;
  const f = Math.round(s.y / FLOOR), REACH = 4;
  const h = (home.state?.house?.layout?.halls ?? []).find((h) => (h.floor ?? 0) === f && s.x >= h.x - 0.2 && s.x <= h.x + h.w + 0.2 && s.z >= h.z - 0.2 && s.z <= h.z + h.d + 0.2);
  if (!h) return undefined;
  const long = h.w >= h.d, a0 = long ? h.x : h.z, a1 = long ? h.x + h.w : h.z + h.d, c = long ? s.x : s.z;
  const lo = Math.max(a0, Math.min(c - REACH, a1 - 2 * REACH)), hi = Math.min(a1, lo + 2 * REACH);
  return long ? { x: lo, z: h.z, w: hi - lo, d: h.d, floor: f } : { x: h.x, z: lo, w: h.w, d: hi - lo, floor: f };
}
/** The floor of a room's own scene, where it is known: people beside you at eye level stand on it, not at the house's height
 *  for that room. Not a list of anything else. */
const SCENE_FLOOR = { scaffold: 0.04 };
function lookFromAbove(seconds = 0) {
  const at = home.mine()?.at; if (!at || !world.scene) return;
  const leavingPocket = world.showPocket(null);
  // outside, the land's own height under you (on the ridge you stand 30 m up, and the view aimed at 1 m)
  const s = home.spotOf(at, (x, z) => (world.standAt ?? world.groundAt)(x, z)), r = home.roomOf?.(at.room) ?? hallAround(at, s);
  life?.setFocus?.(at.room);                           // looking into your room: each name sits by its person
  world.camera.fov = ABOVE.fov; world.camera.near = 1; world.camera.updateProjectionMatrix();
  let target, dist;
  if (r && !s?.outside && r.w) {
    const b = boxOf(r);
    // the cut opens past the room's own walls on the side the camera looks from, so the rooms between you and the eye are cut down
    // to the same height and don't stand in front of yours ("I see the outside of a wall ... I can't see the rug")
    const ex = Math.sin(ABOVE.az), ez = -Math.cos(ABOVE.az), open = ABOVE.nearSide;
    world.lookInto({ x0: b.min.x - 0.35 - (ex < 0 ? open : 0), x1: b.max.x + 0.35 + (ex > 0 ? open : 0),
      z0: b.min.z - 0.35 - (ez < 0 ? open : 0), z1: b.max.z + 0.35 + (ez > 0 ? open : 0), ceiling: (s?.y ?? b.min.y) + FLOOR - 0.75, floorY: s?.y ?? b.min.y, light: ROOM_LIGHT[at.room] });
    target = new THREE.Vector3(r.x + r.w / 2, (s?.y ?? b.min.y) + 1, r.z + r.d / 2); dist = Math.max(r.w, r.d) * 3.2 + 14;
  } else {
    world.lookInto(null);
    target = new THREE.Vector3(s?.x ?? 0, (s?.y ?? 0) + 1, s?.z ?? 0); dist = 60;
  }
  const to = { target, dist, el: ABOVE.el, az: ABOVE.az };
  world.fly(to, leavingPocket ? 0 : seconds);
}
const frameFor = (at) => FRAMES[`${at.room}/${at.place}`] ?? eyeFrame(at) ?? FRAMES.approach;
function viewFor(at) {
  world.lookInto(null);   // no roof is lifted in Picture: a room is seen from where you stand in it
  return frameFor(at);
}
/** Rooms Godot draws as scenes of their own (World_<id>, parked 1 km apart). The page's house
 *  holds only their outer box where the plan puts them, so eyes set at a place inside one look at its walls (the human behind this repository: "I end
 *  up in walls"). Until a room's scene is baked or framed, a place in one, or standing inside one's box on the plan
 *  (the dory under the jetty is in the river's), is seen from above, as "From above" sees it. A composed frame always wins. */
const SCENES_ELSEWHERE = ["river", "lookout", "observatory", "trailhead", "after-rain", "scaffold"];
function inSceneElsewhere(at) {
  if (!at) return false;
  const composed = FRAMES[`${at.room}/${at.place}`];
  if (composed) return !!composed.pocket && !world.hasPocket(composed.pocket);
  if (SCENES_ELSEWHERE.includes(at.room)) return true;
  const s = home.spotOf(at); if (!s) return false;
  // the same floor too: the arcade's bill recess (floor 1) stands over the trailhead's footprint (floor 0) and was sent above
  // at eye level
  const f = Math.round(s.y / FLOOR);
  return SCENES_ELSEWHERE.some((id) => { const r = home.roomOf(id); return r && (r.floors ?? [r.floor]).includes(f) && s.x >= r.x && s.x <= r.x + r.w && s.z >= r.z && s.z <= r.z + r.d; });
}
/** Where you stand, in Picture: your eyes there, or from above where the page has no picture of the inside. */
function lookWhere(at, cutting = false) {
  if (!canDraw()) return;
  // A view into a keeper's room that hasn't come yet sends for it (world.loadPocket): from above until it stands, then the view, if you
  // are still there and still at eye level.
  const v = at && FRAMES[`${at.room}/${at.place}`];
  if (v?.pocket && !world.hasPocket(v.pocket) && world.loadPocket) world.loadPocket(v.pocket).then((ok) => {
    const now = home.mine()?.at;
    if (ok && now && now.room === at.room && now.place === at.place && !aboveOn() && !planOn()) frame(viewFor(now));
  });
  if (aboveOn() || inSceneElsewhere(at)) return lookFromAbove(cutting ? 0.9 : 0);
  if (cutting) cut(viewFor(at)); else frame(viewFor(at));
}
/** Someone who shares your place stands beside you, a step ahead at the edge of what you see, never where your own eyes are
 *  (Jo on the rug had Ellis and a visitor filling the middle of her view). Elsewhere life.js stands them as it always has. */
function besideMe() {
  const at = home.mine()?.at, v = at && frameFor(at); if (!v?.target) return undefined;
  const floor = v.pocket ? SCENE_FLOOR[at.room] : undefined;   // in a room's own scene, its floor, not the house's
  const c = Math.cos(v.el ?? 0), cx = v.target[0] + Math.sin(v.az) * c * v.dist, cz = v.target[2] - Math.cos(v.az) * c * v.dist;
  let fx = v.target[0] - cx, fz = v.target[2] - cz; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
  let k = 0;
  return (w) => {
    if (w.at?.room !== at.room || w.at?.place !== at.place) return null;
    const side = k % 2 ? 1 : -1, rank = Math.floor(k++ / 2), ahead = 2.3 + rank * 0.8, out = side * (1.05 + rank * 0.5);
    return [cx + fx * ahead - fz * out, cz + fz * ahead + fx * out, ...(floor === undefined ? [] : [floor])];
  };
}
const drawPeople = () => (aboveOn() ? life?.setPeople(peopleHere(), state.me, { quiet: false }) : life?.setPeople(others(), state.me, { quiet: true, placeOf: besideMe() }));
/** Who is with you: the people the world says share your room (a visitor is never told the whole house), you first. */
let company = [];
const peopleHere = () => {
  const at = home.mine()?.at; if (!at) return [];
  const seen = new Set(), out = [];
  for (const w of [home.mine(), ...state.walkers.filter((x) => x.at?.room === at.room), ...company]) if (w?.at && !seen.has(w.name)) { seen.add(w.name); out.push(w); }
  return out;
};

let avatarPicker = null;
function applyMyAvatar(id) {
  state.myAvatar = id || null;
  const mine = home.mine?.();
  if (mine) { if (state.myAvatar) mine.avatar = state.myAvatar; else delete mine.avatar; }
  life?.setAvatar(state.me, state.myAvatar);
  drawPeople();
}
home.view = {
  show() {
    avatarPicker?.sync(state.myAvatar);
    // the picture follows the body: wherever you have actually come to is framed, one cut a step (a crossing is a cut)
    const at = home.mine()?.at;
    if (at && (at.room !== framedAt?.room || at.place !== framedAt?.place) && !document.body.classList.contains("approaching")) {
      lastFrom = framedAt;
      framedAt = { room: at.room, place: at.place };
      lookWhere(at, true);
      $("#closer").hidden = true;
      $("#notice").textContent = "";
    }
    drawPeople(); paintNear(); paintVerdemere(); if (planOn()) drawPlan(); lookAgain(); railAgain(); },   // the header waits for the new place's look
  lookAt() {},   // where you mean to go is not where you are: show() frames where the body arrives
  setSky(sky) {
    world?.setSun(sky.elevation_deg, sky.azimuth_deg); life?.setDusk(Math.max(0, Math.min(1, (8 - sky.elevation_deg) / 16))); world?.wake();
    state.el = sky.elevation_deg; paintClock();
  },
  setFire(lit) { life?.setFire(lit); drawFire(lit); },
  setAir(air) { vis = air.vis; world?.wind.set(air.wind); life?.setAir(air); },
  setGarden(garden) { life?.setGarden(garden); },
  setBrook(brook) { life?.setBrook(brook); },
  setThings(t, atKey) { thingsAt = atKey; things = t; life?.setTheatre(t); paintBoard(); inkTheBoard(); paintVerdemere(); paintNear(); if (t.live) { const at = home.mine()?.at; library.refresh(shelvesHere(), !at || at.room === "library"); } lookSoon(); },   // the bell rang, or a minute passed: who is with you may have changed
};

/** The picture is your own eyes: everyone with you is drawn, you are not. */
const others = () => peopleHere().filter((w) => w.name !== state.me && w.at);
window.__others = () => others(); window.__company = () => company;

// ---------------------------------------------------------------------------------------------------------------------------------
// The clock, and who you are.
function clockWords(el, separator) {
  const step = state.sky?.season;
  return [hourWord(el), step === "late-fall" ? "late autumn" : step === "fall" ? "autumn" : step].filter(Boolean).join(separator);
}
function paintClock() {
  const el = state.el ?? state.sky?.elevation_deg ?? 30;
  $("#clock").textContent = clockWords(el, " · ");
  $("#approach-hour").textContent = clockWords(el, ", ");
  const lit = el < 4;          // lamps keep their own hours: lit at dusk whoever is in, and never a word about who is
  $("#approach-line").textContent = lit ? "The porch lamps are lit." : "The front doors stand open.";
  $("#approach-under").textContent = lit ? "Over the brook and up the step, the doors stand open. Nobody needs to know you're coming." : "Over the brook and up the step. Nothing is asked of you to come in.";
}
function paintYou() {
  const y = state.you, visitor = y?.role ? y.role === "visitor" : /^visitor-/.test(state.me);
  $("#you-line").innerHTML = visitor ? `You're a visitor here.` : `You're signed in as <b>${safe(y?.display_name ?? cap(state.me))}</b>.`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The rail: the hall board, bounded by doors. A visitor sees the open shared places only, with nobody's name on them. A resident sees
// who is in each open place and what is unread there. A shut place, or one that isn't yours to know, says nothing about who's inside.
let rail = { places: [] };
function paintDoors() {
  const at = home.mine()?.at;
  let wasOutside = false;
  $("#doors").innerHTML = rail.places.map((p) => {
    const head = p.outside && !wasOutside ? `<li class="sub">Outside</li>` : ""; wasOutside = wasOutside || !!p.outside;
    const here = at?.room === p.room, who = here ? others().map((w) => w.name) : Array.isArray(p.here) ? p.here.filter((n) => n !== state.me) : [];
    return head + `<li class="${here ? "here" : ""}${p.outside ? " outside" : ""}${p.own ? " own" : ""}" data-room="${safe(p.room)}"><button type="button" title="${here ? "You're here" : `Walk to ${safe(p.label)}`}">`
      + `<span class="door" aria-hidden="true"></span><span class="label">${safe(cap(p.label))}</span>`
      + (p.unread ? `<span class="unread" title="${p.unread} unread">${p.unread}</span>` : who.length ? `<span class="who">${who.length}</span>` : "<span></span>")
      + `</button></li>`;
  }).join("");
}
$("#doors").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-room]"); if (!li) return;
  const p = rail.places.find((x) => x.room === li.dataset.room); if (!p) return;
  if (home.mine()?.at?.room === p.room) return;
  li.classList.add("walking");
  home.go(p.room, p.arrive);
});

/** The rail is read again when you come into another place: who is there is told only for where you stand. */
let railFor = null;
async function railAgain(force = false) {
  const room = home.mine()?.at?.room; if (!room || (!force && room === railFor) || !state.live) return;
  railFor = room;
  const r = await ask("/api/rail", fx("rail.fixture.json")).catch(() => null);
  if (r?.live && Array.isArray(r.places)) { rail = { ...r, places: r.places.filter((p) => p.room !== "nook") }; paintDoors(); if (planOn()) drawPlan(); }
}

/** Whispers: one line for each person you have a thread with, a mark where one waits unread. */
let marks = { whisperable: () => false, whisperUnread: () => false };
function paintWhispers() {
  const threads = new Set((state.chat?.whisper_newest ?? []).filter((n) => n.newest).map((n) => n.with));
  if (state.whisperTo) threads.add(state.whisperTo);
  const list = [...threads];
  $("#whispers").innerHTML = list.length ? list.map((n) => {
    const u = marks.whisperUnread(n);
    return `<li class="${state.tab === "whisper" && state.whisperTo === n ? "on" : ""}" data-who="${safe(n)}"><button type="button" style="--who:${lightOf(n)}"><span class="dot"></span><span>${safe(nameOf(n))}</span>${u ? `<span class="unread" title="Unread">•</span>` : "<span></span>"}</button></li>`;
  }).join("") : `<li class="none">Nothing yet. To whisper, choose someone where you are.</li>`;
  const waiting = list.some((n) => marks.whisperUnread(n));
  $("#rail-toggle").classList.toggle("unread", waiting);
  $("#rail-toggle").setAttribute("aria-label", waiting ? "Places and whispers: a whisper is waiting" : "Places and whispers");
}
$("#whispers").addEventListener("click", (e) => { const li = e.target.closest("li[data-who]"); if (li) home.startWhisper(li.dataset.who); });

/** Who will hear what you say, said under the box in plain words ("tell whether anyone else will hear, and talk to
 *  her without learning a command"): the people here, the one you whisper to, or the whole house. */
function paintHears() {
  const el = $("#hears"); if (!el) return;
  const names = peopleHere().filter((w) => w.name !== state.me && !w.asleep).map((w) => nameOf(w.name));
  const list = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  el.textContent = state.tab === "whisper" && state.whisperTo ? `Only ${nameOf(state.whisperTo)} hears this, wherever they are.`
    : state.tab === "commons" || home.mine()?.at?.room === "commons" ? "Everyone in the house hears this." // the commons is heard in every room, so is a word said in it
    : names.length ? `${list(names)} ${names.length === 1 ? "hears" : "hear"} you here.` : "Nobody else is here to hear you yet.";
}
new MutationObserver(() => paintHears()).observe($("#to") ?? document.createElement("i"), { childList: true, characterData: true, subtree: true });
/** The people where you stand, at the head of the talk, each with a way to whisper to them. */
function paintHerePeople() {
  const here = peopleHere();
  $("#here-people").innerHTML = here.map((w) => {
    const me = w.name === state.me, can = !me && marks.whisperable(w.name), u = can && marks.whisperUnread(w.name);
    return `<li class="${me ? "me" : ""}" style="--who:${lightOf(w.name)}" data-who="${safe(w.name)}"><span class="d"></span>${safe(nameOf(w.name))}${me ? " (you)" : ""}`
      + (can ? `<button type="button" class="whisper${u ? " unread" : ""}" title="Only ${safe(nameOf(w.name))} hears it">${u ? "whispered to you" : "whisper"}</button>` : "") + `</li>`;
  }).join("");
  paintHears();
}
$("#here-people").addEventListener("click", (e) => { const b = e.target.closest("button.whisper"), li = e.target.closest("li[data-who]"); if (b && li) home.startWhisper(li.dataset.who); });

function paintPeople(_state, m) {
  if (m) marks = m;
  paintDoors(); paintWhispers(); paintHerePeople();
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The place: its name, the spot you're at, its words, and what is near you, nearest first.
function paintPlace() {
  const at = home.mine()?.at; if (!at) return;
  $("#place-name").textContent = home.roomLabel(at.room);
  $("#spot").textContent = spotWords(at);
}
/** What the house says where you stand (GET /api/look): the place's own words, what is near and how far, the ways on, and who is
 *  with you. Read again whenever you have moved; the newest answer for the place you're still in is the one shown. */
let look = null, lookFor = null, lookTurn = 0, lookKey = null;
async function lookAgain(force = false) {
  const at = home.mine()?.at; if (!at) return;
  const key = `${at.room}/${at.place}`; if (!force && key === lookFor) return;
  lookFor = key; const turn = ++lookTurn;
  const r = await ask("/api/look", fx("look.fixture.json")).catch(() => null);
  if (turn !== lookTurn || !r) return;
  const now = home.mine()?.at, got = r.where?.at;
  if (r.live && got && now && (got.room !== now.room || got.place !== now.place)) return;   // the body moved again meanwhile
  look = r.live || !got || (now && got.room === now.room && got.place === now.place) ? r : null;
  lookKey = look && now ? `${now.room}/${now.place}` : null;
  company = (look?.page?.here ?? []).map((c) => (typeof c === "string" ? { name: c } : c)).filter((c) => c?.name && c.name !== state.me && !(c.asleep && /^visitor-/.test(c.name)))
    .map((c) => ({ name: c.name, at: { ...now }, asleep: !!c.asleep, ...(c.avatar ? { avatar: c.avatar } : {}) }));   // (the filter: a visitor asleep is a browser that has gone, or never came)
  drawPeople(); paintHerePeople(); paintNear(); if (planOn()) drawPlan();
  showNews(look?.page?.news);
}
/** The fourth way to look: what an agent standing where you stand is told, from the agent door's own renderer with this
 *  browser's own history ("As you left it." and all), word for word. Without a door that can say it, the room's own text,
 *  and the page says which. */
let hearTurn = 0, heardAt = null;
/** full: the whole place, as on pressing the button; otherwise as the door would say it on arriving ("As you left it." on a return). */
async function hearAgain(full = true) {
  const turn = ++hearTurn, pre = $("#heard pre"), head = $("#heard .heard-head"), at = home.mine()?.at;
  heardAt = at ? `${at.room}/${at.place}` : null;
  let r = null; try { const x = await fetch(`/api/heard${full ? "?full" : ""}`, { headers: { accept: "application/json" } }); r = await x.json(); } catch { /* none */ }
  if (turn !== hearTurn) return;
  if (r?.ok && typeof r.text === "string") { head.textContent = "What an agent standing where you stand is told, word for word."; pre.textContent = r.text; return; }
  head.textContent = r?.why ? `The agent's door couldn't say: ${r.why}. The room's own words instead:` : "No agent's door here. The room's own words instead:";
  pre.textContent = String(look?.page?.text ?? look?.text ?? "") || "The house said nothing here.";
}

/** What the house tells you since you last looked ("Ellis is here.", a voice to follow): said once, in the place's own column, then
 *  let go after a while. Never kept as a log; the talk is where words are kept. */
function showNews(list) {
  const ul = $("#news"); if (!Array.isArray(list) || !list.length) return;
  for (const words of list.slice(-3)) {
    const li = document.createElement("li"); li.textContent = words; ul.append(li);
    setTimeout(() => { li.classList.add("gone"); setTimeout(() => li.remove(), 1200); }, 25000);
  }
  while (ul.children.length > 3) ul.firstChild.remove();
}
let lookTimer = 0;
const lookSoon = () => { clearTimeout(lookTimer); lookTimer = setTimeout(() => lookAgain(true), 300); };
setInterval(() => { if (state.live && !document.hidden) lookAgain(true); }, 15000);
/** What is near, as data (page.near: nearData, the same list an agent reads as Far Eye lines), said for a person: "The
 *  fanlight, 1.5 m south, 2.2 m above". Nothing is read back out of rendered text. */
const nearOf = (look) => nearForPage(look?.page?.near);   // the shaping is ../shared/near.js, pure and checked from the tests
function paintNear() {
  const at = home.mine()?.at, ul = $("#near ul");
  const whole = String(look?.page?.text ?? look?.text ?? ""), words = look?.page?.words ?? whole.split("\n")[0];
  if (document.body.dataset.mode === "heard" && at && `${at.room}/${at.place}` !== heardAt) hearAgain(false);   // a new place: told as an agent arriving would be
  if (state.live && at && lookKey !== `${at.room}/${at.place}`) { $("#near").hidden = true; return; }
  if (at && look?.page?.name) placeNames.set(`${at.room}/${at.place}`, look.page.name);
  paintPlace();
  if (words) $("#placewords").textContent = words;   // the keeper's paragraph for the place: prose, not a mark
  // what the things here are doing arrives with the place, unasked: each living thing in its own words, as the look's data
  const doing = look?.page?.kinds ?? [];
  $("#doing").innerHTML = doing.map((k) => `<li>${safe(k)}</li>`).join("");
  const read = nearOf(look);
  const ways = look?.ways ?? (at ? (state.house.graph[`${at.room}/${at.place}`] ?? []).map((to) => ({ label: cap(nearWords(to, at)), to })) : []);
  const near = read?.things ?? [];
  $("#near").hidden = !near.length && !ways.length;
  $("#near h3").textContent = "Near you";   // names only: a person sees where things are, and how the house knows is our bookkeeping
  ul.innerHTML = (read?.doubt && !near.length ? `<li><span class="thing doubt">Not measured here: ${safe(read.doubt)}.</span></li>` : "")
    + near.slice(0, 6).map((n) => `<li><span class="thing"${n.id ? ` role="button" tabindex="0" data-thing="${safe(n.id)}" title="Look closer"` : ""}>${safe(cap(n.what))}</span></li>`).join("")
    + (near.length > 6 ? `<li><span class="thing doubt">and ${near.length - 6} more, further off</span></li>` : "")
    + (read?.unplaced ? `<li><span class="thing doubt">Also here: ${safe(read.unplaced)}.</span></li>` : "")
    + actsHere().map((a) => `<li><button type="button" class="act" data-act-id="${safe(a.id)}" data-act="${safe(a.act)}" title="${safe(a.who)}">${safe(a.label)}</button></li>`).join("")
    + ways.filter((w) => w.to?.room).map((w) => `<li><button type="button" data-room="${safe(w.to.room)}" data-place="${safe(w.to.place)}" title="Walk: ${safe(w.label)}">${safe(cap(w.label))}</button></li>`).join("");
  fitStage();
}
/** The stage gives the place's words and Near you a row each (visit.css). When the two, whole, would leave less than SCENE px of the
 *  place between them, the stage goes tight: words in two lines, the ways only. Measured whole each time, so a short place keeps its
 *  list on a window where a long one can't (the entry bay fits at 800 x 1000 with 79 px of scene, the rug doesn't). */
const SCENE = 80;
function fitStage() {
  const stage = $("#stage"), place = stage.querySelector(".place"), near = $("#near");
  stage.classList.remove("tight"); stage.style.removeProperty("--place-row");
  const need = place.scrollHeight + (near.hidden ? 0 : near.scrollHeight + 20) + SCENE;
  if (need <= stage.clientHeight) return;
  // Tight: the words keep all of themselves (two lines and the first thing going on), short of the first row of ways and a sliver
  // of the place; the ways scroll (the slip saying which house is playing was cut below the words on a phone).
  stage.classList.add("tight");
  const ways = near.hidden ? 0 : Math.min(near.scrollHeight + 8, 52);
  stage.style.setProperty("--place-row", `${Math.max(0, Math.min(place.scrollHeight, stage.clientHeight - 48 - ways))}px`);
}
new ResizeObserver(() => fitStage()).observe($("#stage"));
// The board's ways-only (paintBoard) and a change of mode (Plan's 64 px) change Near you's height without a paint of the place
// so refit on those too. fitStage touches only #stage, so this can't feed itself.
new MutationObserver(() => fitStage()).observe($("#near"), { attributes: true, attributeFilter: ["class", "hidden"] });
new MutationObserver(() => fitStage()).observe(document.body, { attributes: true, attributeFilter: ["data-mode"] });

// Everything placed, as the house reads it (the door's /api/placed: the base's things with a household's own laid over them, the
// one list the agent is told is near). Served from a plain file server, the base's file is all there is.
let placedThings = null;
const thingsFile = () => (placedThings ??= fetch("/api/placed").then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => fetch("/base/things.json").then((r) => r.json()))
  .then((j) => j.things ?? []).catch(() => []));
/** What you can do where you stand: every living thing here that offers an act, by its name in the house's one list (the record
 *  whose lives_as is the thing), so a person by the hearth can lay the fire an agent can. The noticeboard
 *  has its own card table and is left to it. An act's words come from its kind when the kind says them; until then, the act and
 *  the thing's name ("Lay the fire"). */
const OWN_TABLE = new Set(["noticeboard", "verdemere"]);
let placedList = [];
thingsFile().then((l) => { placedList = l; if (look) paintNear(); });
function recordOf(t) { return placedList.find((r) => r.lives_as === t.id || r.id === t.id || (t.room && r.id === `${t.room}/${t.id}`)) ?? null; }
// A keeping place says the name its thing goes by ("The dory"), not its entity id ("dory-boat").
function thingName(t) { if ((t.state?.fixture || t.state?.keeping) && t.state.name) return t.state.name; return recordOf(t)?.name ?? t.name ?? cap(String(t.id).replaceAll("-", " ")); }
/** An act's own words: its keeper's, else its kind's. Taking with nothing of yours to change (take without replace, at a wall or an open
 *  keeping place) is a household hand on someone else's thing, so its words never say you left it. */
function actWords(t, act) {
  const acts = t.acts ?? [];
  if (act === "take" && ["kept", "wall"].includes(t.kind) && !t.state?.shut && !acts.includes("replace")) return t.kind === "wall" ? "Take down something hung here" : "Take something from {name}";
  return t.state?.ask?.[act] ?? t.say?.[act];
}
/** The same words as a button, naming the thing: the list, the card you write on and the closer look all say it this way. */
function actLabel(t, act, name = thingName(t)) {
  const said = actWords(t, act), the = String(name).replace(/^The /, "the ");
  return said ? cap(said.replaceAll("{name}", the)) : `${cap(act)} ${the}`;
}
function actsHere() {
  // On a long walk the old choices can outlive the place. Wait for the things at this stop.
  if (state.live ? thingsAt !== lookKey : !things) return [];
  return (things?.things ?? []).filter((t) => (t.acts ?? []).length && !OWN_TABLE.has(t.kind)).flatMap((t) => (t.kind === "shelves" ? [t.acts.includes("open") ? "open" : t.acts[0]] : t.acts).map((act) => {   // the shelves' panel has the rest of what they do
    const name = thingName(t);
    // An act's words are its whole button in this flat list, so a kind written for every room names its thing with {name} (for
    // keeping places and walls: "Give {name} a shake" says which place, where "Give it a shake" would not).
    if (t.kind === "shelves" && t.state?.at) return { id: t.id, act, label: "Browse the shelves", who: "The shelves: read a book, ask for one, or shelve your own" };
    if (t.kind === "shelves" && t.state?.table) return { id: t.id, act, label: "Read what's open here", who: "The book lying open on the table" };
    return { id: t.id, act, label: actLabel(t, act, name),
      who: t.perceived_by?.[act] ? `Who will know: ${t.perceived_by[act]}` : `${name}: ${act}` };
  }));
}
/** What an act takes from the person doing it, when it takes anything (the page sent
 *  every act with nothing in it, so a hand at the cue desk could take a part and never set a cue, and the cold pane only ever took
 *  the default crescent). The cue desk shows the hand at its own station the controls of this beat and the round (theatre.ts); the
 *  pane's trace takes the shape, a few words on one line (window-glass.ts). Every other act takes nothing and is done at once. */
function actInput(t, act) {
  const st = t.state ?? {};
  if (t.kind === "register" && act === "sign") return { kind: "fields", submit: "Sign the register",
    lead: "The register keeps your name and today’s date. You can sign once a day.",
    fields: [{ field: "note", prompt: "A line for the next climber (optional)", max: st.maxNote, optional: true }] };
  if (t.kind === "paper" && act === "draw") return { kind: "fields", submit: "Draw this place",
    lead: "You can draw one place each day. It stays on the paper for others to find, without your name.",
    fields: [{ field: "way", prompt: "How do you get there from here?", max: st.maxWay },
      { field: "name", prompt: "What is the place called?", max: st.maxName },
      { field: "words", prompt: "What do you find there?", max: st.maxWords }] };
  if (t.kind === "paper" && act === "go") return { kind: "choice", submit: "Walk there",
    controls: [{ field: "way", prompt: "Which line?", choices: st.ways.map(w => ({ value: w.way, label: w.way + " — " + w.name })) }] };
  if (t.kind === "theatre" && act === "cue" && Array.isArray(st.controls) && st.controls.length && Number.isInteger(st.round))
    return { kind: "cue", round: st.round, controls: st.controls.filter((c) => c && typeof c.field === "string" && Array.isArray(c.choices) && c.choices.length) };
  // What you leave, hang or ask is yours to write: the same fields an agent's act carries (kept.ts, wall.ts, shelves.ts). Taking or
  // changing one names it from what the look here shows.
  if (t.kind === "slip-box" && act === "leave") return { kind: "fields", submit: "Drop it in", fields: [{ field: "words", prompt: "What would you ask, if the right book were here?", max: st.max ?? 300 }] };
  if (t.kind === "slip-box" && act === "take" && t.slips?.length) return { kind: "choice", submit: "Take it out", controls: [{ field: "slip", prompt: "Which one?", choices: t.slips.map((x) => ({ value: String(x.slip), label: x.words })) }] };
  if (t.kind === "kept" || t.kind === "wall") {
    const kept = t.kind === "kept", mine = t.pieces ?? [];
    const write = kept ? [{ field: "form", prompt: st.ask?.form ?? "What is it, in a few words?", max: 200 }, { field: "words", prompt: st.ask?.words ?? "What does it say or hold? (if anything)", max: 2000, long: true, optional: true }]
      : [{ field: "title", prompt: "A title (if you like)", max: 120, optional: true }, { field: "words", prompt: "What you hang here", max: 2000, long: true }];
    const which = [{ field: "piece", prompt: "Which one?", choices: mine.map((x) => ({ value: String(x.id), label: x.label })) }];
    if (act === "leave" || act === "hang") return { kind: "fields", submit: kept ? "Leave it" : "Hang it", lead: st.how ? `${cap(st.how)}.` : st.invitation ?? "", fields: write };
    if (act === "take" && mine.length) return { kind: "choice", submit: kept ? "Take it" : "Take it down", controls: which };
    if (act === "replace" && mine.length) return { kind: "fields", submit: "Change it", controls: which, fields: write.map((f) => ({ ...f, optional: f.field === "form" || f.optional })) };
  }
  if (t.kind === "window-glass" && act === "trace") return { kind: "text", field: "shape", max: 64, prompt: "What do you trace with one finger? A few words." };
  if (t.kind === "verdemere") {
    if (act === "glimpse") {
      const dirs = Array.isArray(st.fogDirs) ? st.fogDirs : [];
      const canDeepen = st.hex && st.hex !== "0,0" && (st.hexes ?? []).some((h) => h.key === st.hex && h.status === "settled");
      const choices = [...dirs.map((d) => ({ value: d.dir, label: `${d.label} [${d.dir}]` })), ...(canDeepen ? [{ value: "", label: "Deepen this place (revisit on a later voyage)" }] : [])];
      const controls = choices.length ? [{ field: "dir", prompt: "Where does this impression reach?", choices }] : [];
      return { kind: "fields", submit: "Glimpse", controls, fields: [{ field: "words", prompt: "One unfinished impression of what takes shape here", max: 420 }] };
    }
    if (act === "witness") return { kind: "fields", submit: "Witness together", fields: [
      { field: "words", prompt: "What your own eyes catch here", max: 420 },
      { field: "name", prompt: "Shared place name (optional)", max: 48, optional: true },
      { field: "trace", prompt: "Optional physical trace left in the ground here", max: 140, optional: true },
    ] };
    if (act === "refract") return { kind: "fields", submit: "Hold both readings", fields: [{ field: "words", prompt: "What differs from the other reading? Both stay held in open tension", max: 420 }] };
    if (act === "step" && Array.isArray(st.ways) && st.ways.length > 1)
      return { kind: "choice", submit: "Walk there", controls: [{ field: "to", prompt: "Which way onward?", choices: st.ways.map((w) => ({ value: w.to, label: `${w.name} [${w.dir}]` })) }] };
    if (act === "leave") return { kind: "fields", submit: "Leave trace", fields: [{ field: "trace", prompt: "What physical thing do you set or tuck into the ground here?", max: 140 }] };
    if (act === "thread") return { kind: "fields", submit: "Remember here", fields: [
      { field: "words", prompt: "Open question, echo, or contradiction remembered here", max: 260 },
      { field: "with", prompt: "Optional second place to link with (name)", max: 48, optional: true },
    ] };
  }
  return null;
}
/** The act's own control, in the closer panel (the near list is repainted as the house moves, and would take a half-typed shape
 *  with it). Nothing is sent until the person says so; "Not yet" puts it down. */
function askForAct(t, act, spec) {
  const el = $("#closer"), label = actLabel(t, act);
  const choiceHtml = (c) => `<fieldset class="act-choice"><legend>${safe(c.prompt ?? cap(c.field))}</legend>`
    + c.choices.map((w) => {
      const val = typeof w === "string" ? w : w.value, text = typeof w === "string" ? w : w.label;
      return `<label><input type="radio" name="${safe(c.field)}" value="${safe(val)}" required> ${safe(text)}</label>`;
    }).join("") + `</fieldset>`;
  const fields = spec.kind === "cue" || spec.kind === "choice"
    ? spec.controls.map(choiceHtml).join("")
    : spec.kind === "fields"
      ? (spec.controls ?? []).map(choiceHtml).join("")
        + spec.fields.map((f) => `<label class="act-text">${safe(f.prompt)}${f.long ? `<textarea name="${safe(f.field)}" maxlength="${f.max}"${f.optional ? "" : " required"}></textarea>` : `<input type="text" name="${safe(f.field)}" maxlength="${f.max}" autocomplete="off"${f.optional ? "" : " required"}>`}</label>`).join("")
      : `<label class="act-text">${safe(spec.prompt)}<input type="text" name="${safe(spec.field)}" maxlength="${spec.max}" autocomplete="off" required></label>`;
  // The hand's card above its choices: what the desk says to the hand at its station, less the desk's own "Cue 1. … fly, shelter."
  // line, which the choices below are (the first form offered "fly" and "shelter" with the card unread).
  const card = spec.kind === "cue" ? String(t.detail ?? "").split("\n\n").filter((p) => !/^Cue \d+\./.test(p.trim())).join("\n\n").trim() : "";
  const btnLabel = spec.submit ?? (spec.kind === "cue" ? "Set the cue" : safe(cap(act)));
  el.innerHTML = `<button type="button" class="shut" title="Put it down (Esc)">×</button><h3>${safe(label)}</h3>`
    + (card || spec.lead ? `<p class="detail act-card">${safe(card || spec.lead)}</p>` : "")
    + `<form class="act-input">${fields}<p class="why" role="status"></p><p class="acts"><button type="submit">${safe(btnLabel)}</button>`
    + `<button type="button" class="not-yet">Not yet</button></p></form>`;
  el.hidden = false;
  const form = el.querySelector("form.act-input");
  el.querySelector(".not-yet").addEventListener("click", () => { el.hidden = true; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = new FormData(form), input = {};
    if (spec.kind === "cue") { input.round = spec.round; for (const c of spec.controls) input[c.field] = String(data.get(c.field) ?? ""); }
    else if (spec.kind === "choice") { for (const c of spec.controls) input[c.field] = String(data.get(c.field) ?? ""); }
    else if (spec.kind === "fields") {
      for (const c of spec.controls ?? []) input[c.field] = String(data.get(c.field) ?? "");
      for (const f of spec.fields) { const v = String(data.get(f.field) ?? "").trim(); if (v || !f.optional) input[f.field] = v; }
    }
    else input[spec.field] = String(data.get(spec.field) ?? "").trim();
    const submit = form.querySelector("button[type=submit]");
    if (submit.disabled) return;
    // A refusal is said on the card they're writing on, beside what they'd change; the notice would sit behind it.
    const why = form.querySelector(".why"); why.textContent = "";
    const keepOpen = await doAct(t.id, act, submit, input, (w) => { if (el.contains(form) && !el.hidden) why.textContent = w; else home.say(w); });
    if (el.contains(form)) { el.hidden = !keepOpen; submit.disabled = false; }
  });
  (form.querySelector("input") ?? form.querySelector("button"))?.focus();
  return true;
}
async function doAct(id, act, button, input, refused = (w) => home.say(w)) {
  const t = (things?.things ?? []).find((x) => x.id === id); if (!t) return false;
  if (!state.live) { home.say("A sample house: nothing here can be done for real."); return false; }
  if (t.kind === "shelves" && input === undefined) { $("#closer").hidden = true; library.show(t, act); return true; }
  // Which of the things here to take or change is told by a closer look, asked for only now that someone means to.
  if (input === undefined && ["take", "replace"].includes(act) && ["kept", "wall", "slip-box"].includes(t.kind)) await nameWhatsHere(t);
  const spec = input === undefined ? actInput(t, act) : null;
  if (spec) return askForAct(t, act, spec);
  const origin = framedAt;
  button.disabled = true;
  let confirmed = false, reading = false;
  try {
    const r = await fetch("/api/things", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, act, seen: t.seen ?? things.seen, input: input ?? {} }) });
    const j = await r.json().catch(() => null);
    confirmed = r.ok && j?.ok === true;
    // These are pages one can spend time reading. A brief notice would disappear halfway through.
    if (confirmed && (t.kind === "paper" || t.kind === "far-eye" || (t.kind === "register" && act === "read"))) {
      const el = $("#closer");
      if (origin === framedAt && (el.hidden || el.contains(button))) {
        el.innerHTML = `<button type="button" class="shut" title="Put it down (Esc)">×</button><h3>${safe(t.state?.name ?? thingName(t))}</h3>`
          + `<p class="detail act-card${t.kind === "far-eye" ? " marks" : ""}">${safe(j.words ?? "")}</p>`;
        el.hidden = false;
        el.scrollTop = 0;
        el.querySelector(".shut").focus();
        reading = true;
      }
    } else if (confirmed) home.say(j.words ?? "Done.");
    else if (r.status >= 400 && r.status < 500) refused(j?.why ? cap(j.why) : "The house refused that act.");
    else refused("The house couldn’t confirm what happened. Look again before repeating the act.");
  } catch { refused("The house couldn’t confirm what happened. Look again before repeating the act."); }
  await home.refreshThings(); lookAgain(true);
  return !confirmed || reading;
}
/** What rests, hangs or waits here, each by what a person would call it: the pieces of a wall, the things at a keeping place, the slips
 *  in the box. Whose it is stays the world's to judge: a hand on someone else's is refused in the world's own words. */
async function nameWhatsHere(t) {
  const got = await fetch(`/api/thing?id=${encodeURIComponent(t.id)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null), st = got?.now?.state ?? {};
  t.slips = st.slips ?? [];
  t.pieces = t.kind === "wall" ? (st.pieces ?? []).map((p) => ({ id: p.id, label: p.title || String(p.words ?? "").split("\n")[0].slice(0, 80) }))
    : (st.things ?? []).filter((x) => !String(x.key).startsWith("example:")).map((x) => ({ id: x.key, label: x.form }));
}
/** The library's shelves where you stand, and the panel they open in. */
const shelvesHere = () => (things?.things ?? []).find((t) => t.kind === "shelves" && (t.acts ?? []).length) ?? null;
const library = createLibrary($("#library"), { safe, say: (w) => home.say(w ?? "Done."), leave: () => [...document.querySelectorAll("#near button.act")].find((b) => b.dataset.actId === shelvesHere()?.id)?.focus(), send: async (act, input) => {
  const t = shelvesHere(); if (!t) return { ok: false, why: "The house has lost sight of you at the shelves. What you have here is safe: walk back to them and go on." };
  if (!state.live) return { ok: false, why: "A sample house: its books are painted on." };
  try {
    const r = await fetch("/api/things", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: t.id, act, seen: t.seen ?? things.seen, input }) });
    const j = await r.json().catch(() => null);
    if (act === "shelve" || act === "take") await home.refreshThings();
    return j ? { ...j, ok: r.ok && j.ok === true, ...(j.why ? { why: cap(j.why) } : {}) } : { ok: false, why: "The house couldn’t say what happened. Look at the shelves again before you repeat it." };
  } catch { return { ok: false, why: "The house didn’t answer. Look at the shelves again before you repeat it." }; }
} });
/** Looking closer at a thing (the human behind this repository: "the metadata associated with it on a look should be accurate and meaningful"): its own
 *  record in the house's things file, the keepers' words for it, and where it is from you. One record for the page and the agent. */
async function lookCloser(id) {
  const at = home.mine()?.at, n = nearOf(look)?.things.find((t) => t.id === id); if (!at || !n) return;
  const books = shelvesHere(); if (books?.state?.at && recordOf(books)?.id === `${at.room}/${id}`) { $("#closer").hidden = true; return library.show(books); }
  // The house's own answer for one thing (GET /api/thing: lookAtThing, the same answer an agent's closer look reads): its
  // record, how it is now, what it offers and keeps, and what isn't known and why. A sample house, or a world that can't say, has
  // the record alone.
  const got = state.live ? await fetch(`/api/thing?id=${encodeURIComponent(id)}`).then((r) => r.json()).catch(() => null) : null;
  const ok = !!got?.ok, rec = ok ? got.thing : (await thingsFile()).find((t) => t.id === `${at.room}/${id}` || t.id === id);
  const name = ok ? got.name : rec?.name ?? n.what, detail = ok ? got.detail : rec?.detail, nowWords = ok ? got.now?.detail ?? got.now?.words : null;   // the closer look, when the thing has one (e.g. the fire's logs and their times)
  const liveId = got?.now?.id ?? rec?.lives_as ?? id, live = (things?.things ?? []).find(t => t.id === liveId);
  const acts = ok && live ? got.acts ?? [] : [];
  const el = $("#closer");
  el.innerHTML = `<button type="button" class="shut" title="Put it down (Esc)">×</button><h3>${safe(cap(name))}</h3>`
    + (nowWords ? `<p class="now">${safe(nowWords)}</p>` : "")
    + `<p class="detail">${detail ? safe(detail) : "The house has no more words for it yet."}</p>`
    + (ok && got.keeps ? `<p class="keeps">${safe(got.keeps)}</p>` : "")
    + (acts.length ? `<p class="acts">${acts.map((a) => `<button type="button" class="act" data-act-id="${safe(liveId)}" data-act="${safe(a)}">${safe(actLabel(live, a, name))}</button>`).join("")}</p>` : "")
    ;   // where it is and how the house knows it are ours; a person is looking at it
  el.hidden = false;
}
$("#closer").addEventListener("click", async (e) => {
  if (e.target.closest(".shut")) { $("#closer").hidden = true; return; }
  const b = e.target.closest("button.act"); if (b) { if (!(await doAct(b.dataset.actId, b.dataset.act, b))) $("#closer").hidden = true; }
});
addEventListener("keydown", (e) => { if (e.key === "Escape") $("#closer").hidden = true; });
$("#near").addEventListener("keydown", (e) => { const t = e.target.closest("[data-thing]"); if (t && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); lookCloser(t.dataset.thing); } });
$("#near").addEventListener("click", async (e) => {
  const thing = e.target.closest("[data-thing]"); if (thing) return lookCloser(thing.dataset.thing);
  const act = e.target.closest("button.act"); if (act) return doAct(act.dataset.actId, act.dataset.act, act);
  const b = e.target.closest("button[data-place]"); if (!b) return;
  const to = { room: b.dataset.room, place: b.dataset.place }, from = home.mine()?.at;
  if (!state.live) return home.go(to.room, to.place, true);
  if (await home.walkTo(to.room, to.place, true)) home.view.lookAt(to.room, to, from);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The noticeboard: nine cards in a cedar frame. From the rug you see that there is ink, not what it says; at the
// board you can read every card, and write on a blank one. The audience is said before you pin.
let things = null, thingsAt = null, boardShut = false, writing = null, boardWhy = "";
const boardOf = () => (things?.things ?? []).find((t) => t.id === "noticeboard" || t.kind === "noticeboard");
/** Who signed each card, and what is kept off the board, come only on a closer read naming the board (the
 *  ordinary share at the board carries titles and words unsigned). On the page, standing at the board is that deliberate
 *  look: the closer read is asked once per visit to the board, and again whenever the cards change while you stand there. */
let signed = { key: null, bySlot: new Map(), kept: [] }, boardVisit = 0, wasAtBoard = false;
async function readSigned(b, key) {
  signed.key = key;
  const got = await fetch(`/api/thing?id=${encodeURIComponent(b.id)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (signed.key !== key) return;                     // a newer read was asked meanwhile
  // A failed read isn't an answer: what was signed stays as it was (each name still checked against its card), and the key is left
  // unread, so the board's next ordinary refresh asks again. No repaint here, so a failure never asks again by itself.
  if (!got?.ok) { signed.key = null; return; }
  const st = got.now?.state ?? {};
  signed = { key, bySlot: new Map((st.cards ?? []).map((c) => [c.slot, c])), kept: Array.isArray(st.kept) ? st.kept : [] };
  paintBoard();
}
function paintBoard() {
  const at = home.mine()?.at, el = $("#board"), b = boardOf();
  const atBoard = at?.room === "commons" && at.place === "board", onRug = at?.room === "commons" && at.place === "middle";
  if (atBoard && !wasAtBoard) boardVisit++;
  wasAtBoard = atBoard;
  if (!b || !atBoard || boardShut || !planOff()) { el.hidden = true; $("#near").classList.remove("ways-only"); return; }
  const s = b.state ?? {}, slots = s.slots ?? 9, cards = atBoard ? (s.cards ?? []) : [], pinned = s.pinned ?? (s.cards ?? []).length;
  // a card's version: the wall piece and its revision when the world gives them, else everything the card shows (a card
  // taken and re-pinned in one slot in the same millisecond, same title, new words, kept the old writer's name)
  const ver = (c) => (c.piece != null ? `${c.piece}#${c.rev ?? ""}` : JSON.stringify([c.at ?? "", c.title ?? "", c.words ?? ""]));
  const key = `${boardVisit}|${cards.map((c) => `${c.slot}:${ver(c)}`).join(",")}`;
  if (state.live && signed.key !== key) readSigned(b, key);
  // a signature only for the card it was read for: a slot reused while a closer read is on its way keeps no one's name
  const signer = (c) => { const got = signed.bySlot.get(c.slot), sc = got && ver(got) === ver(c) ? got : null;
    return sc?.authorLabel ?? (sc?.author ? nameOf(sc.author) : c.author ? nameOf(c.author) : null); };
  const canPin = atBoard && (b.acts ?? []).includes("pin");
  const bySlot = new Map(cards.map((c) => [c.slot, c]));
  // from the rug: which slots carry ink isn't told, only how many; the first ones are drawn inked, the rest blank
  const cells = Array.from({ length: slots }, (_, i) => {
    const slot = i + 1, c = bySlot.get(slot);
    if (writing === slot) return "";
    if (c) return `<div class="card ink" data-slot="${slot}"><b>${safe(c.title)}</b><span class="words">${safe(c.words)}</span>${signer(c) ? `<span class="by">— ${safe(signer(c))}</span>` : ""}</div>`;
    if (!atBoard && i < pinned) return `<div class="card ink far" aria-label="A card with writing on it"><b>········</b><span class="words">··· ····· ···· ····</span></div>`;
    return `<button type="button" class="card blank${canPin ? " can" : ""}" data-slot="${slot}" ${canPin ? `title="Write on this card"` : "disabled"}>${canPin ? "A blank card" : ""}</button>`;
  }).join("");
  const form = writing ? `<form class="write" data-slot="${writing}">
      <input name="title" maxlength="100" placeholder="A title" aria-label="The card's title" required>
      <textarea name="words" maxlength="2000" placeholder="In your own words" aria-label="What the card says" required></textarea>
      <p class="audience">Anyone who comes to the board can read it.</p>
      <div class="row"><span class="why">${safe(boardWhy)}</span><button type="button" class="cancel">Not now</button><button class="pin">Pin it</button></div></form>` : "";
  el.innerHTML = `<div class="board-head"><h3>The noticeboard</h3><p>${atBoard ? `${pinned} of ${slots} written on` : ""}</p><button type="button" class="shut" title="Put it out of the way">×</button></div>`
    // a new household's first board says how to use it, in the board's own words (state.invitation, at a blank board only,
    // to someone standing at it; the human behind this repository: "it offers an invitation to place things that help them remember, with how to do it")
    + (atBoard && s.invitation ? `<p class="invitation">${safe(s.invitation)}</p>` : "")
    + `<div class="cards">${writing ? form : ""}${cells}</div>`
    // what was taken down stays in the room's memory (room-memory: nothing is deleted), shown on the closer read only
    + (signed.kept.length ? `<details class="kept"><summary>Kept off the board (${signed.kept.length})</summary><ul>${signed.kept.map((k) =>
      `<li><b>${safe(k.title ?? "")}</b><span class="words">${safe(k.words ?? "")}</span>${k.by || k.at ? `<span class="by">${k.by ? `— ${safe(nameOf(k.by))}` : ""}${k.at ? `${k.by ? ", " : ""}${safe(k.clock ?? k.at)}` : ""}</span>` : ""}</li>`).join("")}</ul></details>` : "")
    + (onRug ? `<p class="far-note">${pinned ? "There's ink on the board between the east windows. You can read it at the board." : "Nine pale cards catch the light between the east windows."} <button type="button" class="go-board">Walk over</button></p>` : "");
  el.classList.toggle("full", atBoard); el.classList.toggle("far", !atBoard);
  $("#near").classList.toggle("ways-only", atBoard);
  el.hidden = false;
  if (writing) el.querySelector("input[name=title]").focus();
}
$("#board").addEventListener("click", async (e) => {
  if (e.target.closest(".shut")) { boardShut = true; writing = null; return paintBoard(); }
  if (e.target.closest(".cancel")) { writing = null; boardWhy = ""; return paintBoard(); }
  if (e.target.closest(".go-board")) { const from = home.mine()?.at; const to = { room: "commons", place: "board" }; if (!state.live) return home.go("commons", "board", true); if (await home.walkTo("commons", "board", true)) home.view.lookAt("commons", to, from); return; }
  const blank = e.target.closest(".card.blank.can"); if (blank) { writing = Number(blank.dataset.slot); boardWhy = ""; paintBoard(); }
});
$("#board").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, slot = Number(f.dataset.slot), title = f.title.value.trim(), words = f.words.value.trim(), b = boardOf();
  if (!title || !words || !b) return;
  if (!state.live) {          // a sample house: the card stays on this page only
    b.state.cards = [...(b.state.cards ?? []), { id: `noticeboard-${slot}`, slot, title, words, author: state.me, at: new Date().toISOString() }];
    b.state.pinned = b.state.cards.length; writing = null; home.say("Pinned, on this sample page only. In a real house anyone who comes to the board can read it."); return paintBoard();
  }
  f.querySelector("button.pin").disabled = true;
  try {
    const r = await fetch("/api/things", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: b.id, act: "pin", seen: b.seen ?? things.seen, input: { slot, title, words } }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok !== false) { writing = null; boardWhy = ""; home.say(j.words ?? "Pinned."); await home.refreshThings(); return; }
    boardWhy = j.why ? cap(j.why) : `The board didn't take it (${r.status}).`;
    if (j.stale) await home.refreshThings();
  } catch { boardWhy = "The house didn't answer; your card is still in your hand."; }
  const keep = { title, words }; paintBoard();
  const g = $("#board form.write"); if (g) { g.title.value = keep.title; g.words.value = keep.words; }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Verdemere's living Cartographer's Field Map: shown when standing ashore on island, synced to the engine's `verdemere` shared thing.
// On narrow phone screens start tucked behind the "Open Verdemere chart" pill so the place's words always come first.
let verdemereShut = typeof window !== "undefined" && window.matchMedia?.("(max-width: 900px)").matches;
const verdemereOf = () => (things?.things ?? []).find((t) => t.kind === "verdemere") ?? null;
function paintVerdemere() {
  const at = home.mine()?.at, el = $("#verdemere"), reopen = $("#verdemere-open"), v = verdemereOf();
  if (!el) return;
  const onIsland = at?.room === "island" && !!v && planOff();
  if (!onIsland) { el.hidden = true; if (reopen) reopen.hidden = true; return; }
  if (verdemereShut) { el.hidden = true; if (reopen) reopen.hidden = false; return; }
  if (reopen) reopen.hidden = true;
  el.innerHTML = renderVerdemerePanel(v);
  el.hidden = false;
}
$("#verdemere")?.addEventListener("click", async (e) => {
  if (e.target.closest(".shut")) { verdemereShut = true; return paintVerdemere(); }
  const act = e.target.closest("button.act");
  if (act) return doAct(act.dataset.actId, act.dataset.act, act);
  const fogNode = e.target.closest("[data-glimpse-dir]");
  if (fogNode) {
    const v = verdemereOf();
    if (!v) return;
    const spec = actInput(v, "glimpse");
    if (spec && askForAct(v, "glimpse", spec)) {
      const radio = $(`#closer form.act-input input[name="dir"][value="${CSS.escape(fogNode.dataset.glimpseDir)}"]`);
      if (radio) radio.checked = true;
      $("#closer form.act-input input[name=\"words\"]")?.focus();
    }
    return;
  }
  const stepNode = e.target.closest("[data-step]");
  if (stepNode) { const v = verdemereOf(); if (v) return doAct(v.id, "step", stepNode, { to: stepNode.dataset.step }); }
  const backNode = e.target.closest("[data-back]");
  if (backNode) { const v = verdemereOf(); if (v) return doAct(v.id, "back", backNode, {}); }
});
$("#verdemere")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const node = e.target.closest("[data-step], [data-back], [data-glimpse-dir]");
  if (!node) return;
  e.preventDefault();
  node.click();
});
$("#verdemere-open")?.addEventListener("click", () => { verdemereShut = false; paintVerdemere(); });

// ---------------------------------------------------------------------------------------------------------------------------------
// The plan: the house's measured shape, the floor you're on. Places you may walk to are named and can be chosen; the rest are walls.
const planOn = () => document.body.dataset.mode === "plan";
const planOff = () => document.body.dataset.mode !== "talk";
let planFloor = null;          // the floor being looked at; looking at another floor never moves you
const FLOORS = ["Ground floor", "Second floor", "Top floor"];
function drawPlan() {
  const svg = $("#plan"), at = home.mine()?.at; if (!state.house || !at) return;
  const L = state.house.layout, me = home.spotOf(at), mine = me ? Math.round(me.y / FLOOR) : 0, floor = planFloor ?? mine;
  const onFloor = (r) => (r.floors ?? [r.floor]).includes(floor);
  const rooms = L.rooms.filter((r) => onFloor(r) && r.id !== "nook" && r.id !== "stairs"), halls = (L.halls ?? []).filter((h) => h.floor === floor);
  const everything = L.rooms.filter((r) => r.id !== "nook");
  if (!rooms.length) return;
  // one frame for every floor, so turning between floors holds the house still; room for the way in to the north
  const x0 = Math.min(...everything.map((r) => r.x)) - 3, x1 = Math.max(...everything.map((r) => r.x + r.w)) + 3;
  const z0 = Math.min(-15, ...everything.map((r) => r.z)) - 2, z1 = Math.max(...everything.map((r) => r.z + r.d)) + 5;
  svg.setAttribute("viewBox", `${x0} ${z0} ${x1 - x0} ${z1 - z0}`);
  const open = new Set(rail.places.map((p) => p.room)), labelOf = (id) => cap(rail.places.find((p) => p.room === id)?.label ?? home.roomLabel(id));
  let s = `<defs><pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="rgba(240,220,180,0.045)" stroke-width="0.03"/></pattern>
    <radialGradient id="lamp"><stop offset="0" stop-color="#f0b357" stop-opacity="0.55"/><stop offset="1" stop-color="#f0b357" stop-opacity="0"/></radialGradient></defs>
    <rect x="${x0}" y="${z0}" width="${x1 - x0}" height="${z1 - z0}" fill="url(#grid)"/>`;
  if (floor === 0) {           // the way in: the front path from the footbridge to the porch, as the plan's own places have them
    const P = state.house.places, fb = P["grounds/front-footbridge"], po = P["commons/porch"];
    if (fb && po) s += `<path class="path" d="M${fb.x} ${fb.z} L${po.x} ${po.z}"/>`
      + `<text class="small" x="${fb.x + 1.2}" y="${fb.z}" style="text-anchor:start;font-size:1.35px">Footbridge</text>`
      + `<text class="small" x="${po.x + 1.2}" y="${po.z}" style="text-anchor:start;font-size:1.35px">Porch</text>`;
  }
  s += halls.map((h) => `<rect class="hall" x="${h.x}" y="${h.z}" width="${h.w}" height="${h.d}"/>`).join("");
  s += rooms.map((r) => `<rect class="room${open.has(r.id) ? " open" : ""}${r.id === at.room ? " here" : ""}" data-room="${safe(r.id)}" x="${r.x}" y="${r.z}" width="${r.w}" height="${r.d}" rx="0.12"><title>${open.has(r.id) && r.id !== at.room ? `Walk to ${safe(labelOf(r.id))}` : ""}</title></rect>`).join("");
  for (const d of (L.doors ?? []).filter((d) => d.floor === floor)) {   // a door is a gap in its wall, at the middle of its side
    const r = rooms.find((x) => x.id === d.room); if (!r) continue;
    const w = (d.width_m ?? 1.2) / 2, cx = r.x + r.w / 2, cz = r.z + r.d / 2;
    const seg = d.side === "north" ? [cx - w, r.z, cx + w, r.z] : d.side === "south" ? [cx - w, r.z + r.d, cx + w, r.z + r.d] : d.side === "west" ? [r.x, cz - w, r.x, cz + w] : [r.x + r.w, cz - w, r.x + r.w, cz + w];
    s += `<line class="door" x1="${seg[0]}" y1="${seg[1]}" x2="${seg[2]}" y2="${seg[3]}"/>`;
  }
  // A map label has the room's height to use too. The title and Places keep
  // the full name. On the plan the first word can stand over the second.
  const letter = 1.6;
  s += rooms.filter((r) => open.has(r.id)).map((r) => {
    const title = labelOf(r.id), name = cap(title.replace(/^the /i, "")), words = name.split(" ");
    const lines = words.length === 2 ? words : [name];
    const x = r.x + r.w / 2, y = r.z + r.d / 2;
    // Keep the lamp clear of the name when you stand in the middle of a room.
    const middle = r.id === at.room && floor === mine && me && Math.abs(me.z - y) < 1.3;
    function lineY(i) {
      if (!middle) return y + (i - (lines.length - 1) / 2) * letter;
      if (lines.length === 2) return y + (i ? 2 : -2);
      return y + (me.z < y + 0.4 ? 1.8 : -1.8);
    }
    return `<text class="map-name" aria-label="${safe(title)}" data-width="${r.w - 0.6}" style="font-size:${letter}px">`
      + lines.map((line, i) => `<tspan x="${x}" y="${lineY(i)}">${safe(line)}</tspan>`).join(" ") + "</text>";
  }).join("");
  if (floor === mine) for (const w of peopleHere()) {
    const p = home.spotOf(w.at); if (!p) continue;
    const onPath = (at.room === "commons" && at.place === "porch") || (at.room === "grounds" && at.place === "front-footbridge");
    s += w.name === state.me ? `<circle cx="${p.x}" cy="${p.z}" r="1.6" fill="url(#lamp)"/><circle class="you" cx="${p.x}" cy="${p.z}" r="0.42"/>`
      + (onPath ? `<text class="small you-label" x="${p.x - 1.1}" y="${p.z}" style="text-anchor:end;font-size:1.35px">you</text>`
        : `<text class="small you-label" x="${p.x}" y="${p.z - 0.9}">you</text>`)
      : `<circle class="other" style="--who:${lightOf(w.name)}" cx="${p.x + 0.9}" cy="${p.z + 0.3}" r="0.3"><title>${safe(nameOf(w.name))}</title></circle>`;
  }
  const bx = x1 - 8, by = z1 - 1.6;   // five metres, and north
  s += `<g class="scale"><line x1="${bx}" y1="${by}" x2="${bx + 5}" y2="${by}"/><line x1="${bx}" y1="${by - 0.25}" x2="${bx}" y2="${by + 0.25}"/><line x1="${bx + 5}" y1="${by - 0.25}" x2="${bx + 5}" y2="${by + 0.25}"/><text class="small" x="${bx + 2.5}" y="${by - 0.6}">5 m</text></g>`;
  s += `<g class="north"><path d="M${x1 - 1.6} ${z0 + 4.2} l0.7 1.8 l-0.7 -0.5 l-0.7 0.5 z"/><text class="small" x="${x1 - 1.6}" y="${z0 + 3.5}">N</text></g>`;
  svg.innerHTML = s;
  // Fit the actual typeface. Read every width before changing the first one.
  const labels = [...svg.querySelectorAll(".map-name")];
  const widths = labels.map(t => Math.max(...Array.from(t.children, line => line.getComputedTextLength())));
  labels.forEach((t, i) => {
    const room = Number(t.dataset.width);
    if (widths[i] > room) t.style.fontSize = (letter * room / widths[i]) + "px";
  });
  // the floors, as tabs on the plan: looking at another floor is a look only
  let tabs = $("#plan-floors");
  if (!tabs) { tabs = Object.assign(document.createElement("nav"), { id: "plan-floors" }); tabs.setAttribute("aria-label", "Floors"); $("#stage").append(tabs);
    tabs.addEventListener("click", (e) => { const b = e.target.closest("button[data-floor]"); if (b) { planFloor = Number(b.dataset.floor); drawPlan(); } }); }
  tabs.innerHTML = FLOORS.map((n, i) => `<button type="button" data-floor="${i}" class="${i === floor ? "on" : ""}">${n}${i === mine ? " · you" : ""}</button>`).join("");
}
$("#plan").addEventListener("click", (e) => {
  const r = e.target.closest("rect.room.open"); if (!r || r.dataset.room === home.mine()?.at?.room) return;
  const p = rail.places.find((x) => x.room === r.dataset.room); home.go(r.dataset.room, p?.arrive);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Three ways to look.
function setMode(m, remember = true) {
  if (!needsPicture(m) && !["plan", "talk", "heard"].includes(m)) m = "picture";
  if (needsPicture(m) && !canDraw()) { m = "plan"; remember = false; }
  document.body.dataset.mode = m;
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  $("#plan").toggleAttribute("hidden", m !== "plan"); $("#heard").hidden = m !== "heard"; if (m === "heard") hearAgain(true); $("#plan-floors")?.toggleAttribute("hidden", m !== "plan");
  if (m === "plan") planFloor = null;     // the plan opens on the floor you're standing on
  (m === "talk" ? $(".talkhead") : $("#stage")).append($("#modes"));   // the switch stays where the eye is
  if (m === "plan") drawPlan();
  if (needsPicture(m)) drawHouse().then(() => {
    if (!canDraw() || document.body.dataset.mode !== m) return;
    if (m === "above") lookFromAbove(0.8);
    else { const at = home.mine()?.at; if (at && !document.body.classList.contains("approaching")) lookWhere(at); }
    drawPeople(); world.wake();
  });
  paintBoard();
  paintVerdemere();
  if (remember) try { localStorage.setItem("visit-mode", m); } catch { /* the mode is only a convenience */ }
}
function resumeView() {
  let m = "picture";
  try { m = localStorage.getItem("visit-mode") ?? m; } catch {}
  setMode(m, false);
}
// On a phone the rail waits behind a button, and going somewhere puts it away again.
const narrowRail = matchMedia("(max-width: 900px)");
const railPanel = $("#rail"), railButton = $("#rail-toggle");
function railOpen(on) {
  const giveBack = !on && narrowRail.matches && railPanel.contains(document.activeElement);
  document.body.classList.toggle("rail-open", on);
  railButton.setAttribute("aria-expanded", String(on));
  railPanel.inert = narrowRail.matches && !on;  // off the screen also means out of the tab order
  if (on) railPanel.querySelector("button:not([hidden])")?.focus();
  else if (giveBack) railButton.focus();
}
narrowRail.addEventListener("change", () => railOpen(false));
railOpen(false);
railPanel.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && narrowRail.matches) { e.stopPropagation(); railOpen(false); }
});
railPanel.addEventListener("focusout", (e) => {
  if (narrowRail.matches && e.relatedTarget?.closest?.("#stage, #talk")) railOpen(false);
});
railButton.addEventListener("click", () => railOpen(!document.body.classList.contains("rail-open")));
railPanel.addEventListener("click", (e) => { if (e.target.closest("button")) railOpen(false); });
$("#modes").addEventListener("click", (e) => { const b = e.target.closest("button[data-mode]"); if (b) setMode(b.dataset.mode); });
addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select") || e.altKey || e.ctrlKey || e.metaKey) return;
  const m = { 1: "picture", 2: "plan", 3: "talk", 4: "heard" }[e.key]; if (m && !document.body.classList.contains("approaching")) setMode(m);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The talk, kept with what it answers: a reply sits under its line, indented, in the order it was said; a run of lines from one
// person shares one name; the room's own voice is set in the book face. common.js paints the lines; this only arranges them.
function arrange(lis, msgs) {
  const byId = new Map(lis.map((li) => [li.dataset.id, li])), kids = new Map(), top = [];
  for (const li of lis) {
    const m = msgs.get(li.dataset.id), p = m?.reply_to;
    li.classList.toggle("reply", !!p);
    li.classList.toggle("orphan", !!p && !byId.has(p));
    if (p && byId.has(p)) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(li); }
    else top.push(li);
  }
  const order = []; const walk = (li) => { order.push(li); for (const k of kids.get(li.dataset.id) ?? []) walk(k); };
  top.forEach(walk);
  let prev = null;
  for (const li of order) {
    const m = msgs.get(li.dataset.id), pm = prev && msgs.get(prev.dataset.id);
    const voice = /^room[:/]/.test(m?.author ?? "") || m?.kind === "room";
    li.classList.toggle("room-voice", voice);
    if (voice) { const by = li.querySelector(".by"); const label = home.roomLabel(String(m.author).split(/[:/]/)[1] ?? ""); if (by && by.textContent !== label) by.textContent = label; }
    const same = pm && !li.classList.contains("reply") && !prev.classList.contains("reply") && pm.author === m?.author && Date.parse(m.ts) - Date.parse(pm.ts) < 5 * 60e3;
    li.classList.toggle("same", !!same);
    prev = li;
  }
  if (state.tab === "here") $("#roomwho").textContent = "";
  if (state.tab === "commons") $("#roomwho").textContent = "A call is heard in every room. You make one from where you stand.";
  paintWhispers(); paintHerePeople();
  return order;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Arriving. The approach is a picture; clicking the porch (or the button) is arriving. Nothing is asked.
function approach() {
  const el = state.sky?.elevation_deg ?? 30, still = $("#still");
  still.src = el < 4 ? STILLS.dusk : STILLS.day; still.hidden = false;
  document.body.classList.add("approaching");
  document.body.dataset.mode = "picture";   // the approach is always a picture; the way you like to look comes back once you're in
  frame(FRAMES.approach);
  $("#arrive").focus({ preventScroll: true });
}
async function arrive() {
  const b = document.body;
  if (!b.classList.contains("approaching")) return;
  try { sessionStorage.setItem("visit-arrived", "1"); } catch { /* arriving again next time is no harm */ }
  // A visitor has no body in the world until now: nobody was told you were coming. Arriving brings you in by the footbridge
  // (interaction/whereabouts.ts, a guest), and then you walk up to the porch like anyone.
  if (state.live && !home.mine()?.at) await home.comeIn();
  const at = home.mine()?.at;
  if (state.live && at && !(at.room === "commons" && at.place === "porch")) await home.walkTo("commons", "porch");
  b.classList.add("arriving");
  cut(FRAMES["commons/porch"]);
  setTimeout(() => { b.classList.remove("approaching", "arriving"); resumeView(); home.show(); }, 280);
}
$("#arrive").addEventListener("click", arrive);
world?.onClick((e) => {
  if (!document.body.classList.contains("approaching")) return;
  const porch = state.house.places["commons/porch"], p = porch && world.project?.(new THREE.Vector3(porch.x, 1.5, porch.z));
  if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) < 160) arrive();
});

// ---------------------------------------------------------------------------------------------------------------------------------
(async () => {
  const [, r] = await Promise.all([home.load(), ask("/api/rail", fx("rail.fixture.json")), loadFrames()]);
  // A door that answered and said no (the house is full of visitors, say) is never covered over with the sample house.
  if (!state.live && state.you?.why) {
    document.body.className = "closed";
    document.body.innerHTML = `<main class="closed-door"><p class="hour">${safe(clockWords(state.sky?.elevation_deg ?? 30, ", "))}</p><h1>The door didn't open.</h1><p>${safe(cap(state.you.why))}</p><p><a href="">Try again</a></p></main>`;
    return;
  }
  rail = r;
  if (Array.isArray(rail.places)) rail.places = rail.places.filter((p) => p.room !== "nook");   // the nook is never offered (life.js keeps it out too)
  const initialAvatar = state.live ? (state.myAvatar ?? null) : loadStoredAvatar(state.me);
  if (!state.live && initialAvatar) {
    state.myAvatar = initialAvatar;
    const mine = home.mine?.();
    if (mine) mine.avatar = initialAvatar;
  }
  const youSection = $("#you-line")?.parentElement;
  if (youSection) {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("../shared/avatar-picker.css", import.meta.url) }));
    avatarPicker = initAvatarPicker({
      mount: youSection,
      initial: initialAvatar,
      getMe: () => state.me,
      isLive: () => !!state.live,
      onSelect: (id) => applyMyAvatar(id),
    });
    loadFigures(new URL("../built/avatars/", import.meta.url)).then((cat) => avatarPicker?.setCatalog(cat)).catch(() => {});
  }
  paintYou(); paintClock(); paintPeople(); home.paintTalk();   // the talk's title again, now the rail has given the place its name
  if (!state.live) $("#source").textContent = "A sample house: Jo and Ellis are made up, and nothing said here goes anywhere.";
  let arrived = false; try { arrived = sessionStorage.getItem("visit-arrived") === "1"; } catch { /* approach again */ }
  // Not on the land (a visitor who never came in, or who went still long enough to have gone): you are arriving, whatever this tab remembers.
  if ((!arrived && !q.has("in")) || (state.live && !home.mine()?.at)) approach();
  else { document.body.classList.remove("approaching"); resumeView(); }
  paintPlace(); paintNear();
  home.start();
  if (state.live) setInterval(() => { if (!document.hidden) home.refreshTalk(); }, 12000);   // a whisper waiting shows within seconds
  // The drawn house is heavy (a phone, a slow card): it is drawn only once someone looks at it. The approach is a look; so is Picture.
  if (document.body.classList.contains("approaching") || document.body.dataset.mode === "picture") await drawHouse();
  window.__ready = true;
})();

/** A thing from base/things.json drawn as its part (base/parts): set where the file says, facing the way it says. Move it in the
 *  file and it is drawn there; the agent's door measures to the same record. */
const FACE = { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 };
async function placeParts(things, parts) {
  if (!things.length) return;
  const { GLTFLoader } = await import("../built/vendor/loaders/GLTFLoader.js");
  const loader = new GLTFLoader();
  for (const t of things) {
    try {
      const part = parts.parts[t.look], gltf = await loader.loadAsync(`/base/parts/${part.file}`), obj = gltf.scene;
      obj.position.set(t.at[0], (t.floor ?? 0) * FLOOR + (t.y ?? 0), t.at[1]);
      obj.rotation.y = FACE[t.face] ?? 0;
      obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      obj.name = `part:${t.id}`; world.scene.add(obj);
    } catch (e) { console.warn("a part didn't come", t.id, e); }
  }
  world.renderer.shadowMap.needsUpdate = true; world.wake(); inkTheBoard();
}

/** The board on the wall shows ink where a card is written on: the part carries a card-ink-<slot> for each of the nine, and the
 *  board says which slots carry ink (inkedSlots from anywhere it can be seen; the cards themselves at the board). Words never. */
function inkTheBoard() {
  const part = world?.scene.getObjectByName("part:commons/noticeboard"), s = boardOf()?.state; if (!part || !s) return;
  const slots = Array.isArray(s.inkedSlots) ? s.inkedSlots : Array.isArray(s.cards) ? s.cards.map((c) => c.slot) : null;
  if (!slots) return;                              // not told which: leave the board as it is drawn
  const inked = new Set(slots.map(Number));
  part.traverse((o) => { const m = /^card-ink-(\d+)$/.exec(o.name); if (m) o.visible = inked.has(Number(m[1])); });
  world.wake();
}

// One warm, translucent tongue, repeated at different heights. Normal alpha blending
// keeps overlapping tips amber. Adding their light together turned them solid white.
function flameMap() {
  const canvas = document.createElement("canvas");
  canvas.width = 80; canvas.height = 128;
  const x = canvas.getContext("2d");
  const heat = x.createLinearGradient(0, 126, 0, 4);
  heat.addColorStop(0, "rgba(221, 57, 9, 0)");
  heat.addColorStop(0.22, "rgba(255, 145, 31, 0.93)");
  heat.addColorStop(0.42, "rgba(255, 192, 62, 0.9)");
  heat.addColorStop(0.72, "rgba(255, 108, 15, 0.68)");
  heat.addColorStop(1, "rgba(239, 57, 4, 0)");
  x.fillStyle = heat; x.shadowBlur = 9; x.shadowColor = "#fb570a";
  x.beginPath(); x.moveTo(37, 126);
  x.bezierCurveTo(-9, 91, 46, 74, 20, 30);
  x.bezierCurveTo(35, 41, 37, 52, 38, 64);
  x.bezierCurveTo(49, 41, 25, 30, 54, 3);
  x.bezierCurveTo(35, 46, 94, 78, 37, 126);
  x.fill();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

let hearth = null, fireLit = false;
async function drawFire(lit) {
  fireLit = !!lit;
  if (!life) return;                                   // drawn with the house; drawHouseNow asks again once it is
  world?.setHearth?.(fireLit);
  if (!hearth) {
    const things = await thingsFile();
    if (hearth) return;                                // asked twice while the list was on its way
    const fire = things.find((t) => t.kind === "fire" && (t.lives_as === "living-fire" || t.id === "living/fire"));
    if (!fire?.at) return;
    // living/fire marks the room light, out beyond the fender. The crossed logs
    // lie 15 cm forward of the stone hearth's centre, 26 cm above its floor.
    const stone = things.find((t) => t.id === "living/hearth" && t.at);
    const bed = stone ?? fire;
    const logY = stone ? (stone.y ?? 0) + 0.26 : (fire.y ?? 0.26);
    const g = new THREE.Group();
    g.name = "Hearth fire";
    g.position.set(bed.at[0], (bed.floor ?? 0) * FLOOR + logY, bed.at[1] + (stone ? 0.15 : 0));
    const map = flameMap();
    const flames = [0.20, 0.32, 0.24, 0.36, 0.22].map((height, i) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
      sp.center.set(0.5, 0.05);
      sp.position.set((i - 2) * 0.115, 0, (i % 2 ? -1 : 1) * 0.045);
      g.add(sp);
      return { sp, height };
    });
    const light = new THREE.PointLight("#ff8e36", 0, 3.5, 2);
    light.position.set(0, 0.24, 0.18); g.add(light);
    world.scene.add(g); hearth = { g, flames, light };
  }
  hearth.g.visible = fireLit; if (!fireLit) hearth.light.intensity = 0; world.wake();
}
function breatheFire(t) {
  if (!hearth?.g.visible) return;
  const pulse = 0.12 * Math.sin(t * 7.3) + 0.07 * Math.sin(t * 13.7 + 1.1);
  hearth.light.intensity = 3.0 * (1 + pulse);
  hearth.flames.forEach(({ sp, height }, i) => {
    const sway = Math.sin(t * (4.8 + i * 0.3) + i * 2.3);
    const flicker = Math.sin(t * (8 + i) + i * 1.7);
    sp.scale.set(0.155 - 0.03 * flicker, height * (1 + pulse + 0.18 * flicker), 1);
    sp.material.rotation = sway * 0.18;
  });
}

let drawing = null;
async function drawHouse() {
  if (!canDraw()) return;
  return drawing ??= drawHouseNow().catch((e) => {
    console.warn("The 3D house could not be drawn.", e);
    pictureFailed = true;
    pictureChanged();
  });
}
async function drawHouseNow() {
  $("#loading").hidden = false; $("#loading").textContent = "The house is coming into view…";
  // The house's own files first: what the bake drew that a part now stands in for is left out of the bake (baked-out.json).
  const [placed, parts, baked] = await Promise.all([thingsFile().then((things) => ({ things })),
    fetch("/base/parts/parts.json").then((r) => r.json()).catch(() => null), fetch("baked-out.json").then((r) => r.json()).catch(() => null)]);
  const drawnAsParts = (placed?.things ?? []).filter((t) => t.look && parts?.parts?.[t.look] && baked?.out?.[t.id]);
  const leaveOut = (piece) => drawnAsParts.map((t) => baked.out[t.id]).filter((b) => b.piece === piece).map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)));
  await world.loadHouse((p, n, of) => { $("#loading").textContent = `The house is coming into view… ${n} of ${of}`; }, "../built/house/", { leaveOut });
  if (!world.pieces.size) throw new Error("No house pieces loaded");
  await placeParts(drawnAsParts, parts);
  $("#loading").hidden = true;
  life = createLife(world, state.house, $("#tags"), home.spotOf);
  window.life = life;
  life.onFigures?.((cat) => avatarPicker?.setCatalog(cat));
  if (state.myAvatar) life.setAvatar(state.me, state.myAvatar);
  life.setTheatre(things);
  drawPeople();
  life.addLamp?.("lighthouse/lamp-room");
  life.addSmoke?.("hearth", -1.26, -3.14);
  world.onFrame((t) => {
    const d = world.view.dist, thick = vis !== null && vis < 8000;
    world.scene.fog.near = thick ? d * 0.4 : 200 + d * 1.6; world.scene.fog.far = thick ? d + Math.max(60, vis * 0.5) : 2400 + d * 4; life.update(t); breatheFire(t);
  });
  if (state.fire) { life.setFire(!!state.fire.lit); drawFire(!!state.fire.lit); }   // the fire was told before the house was drawn
  if (state.air) home.view.setAir(state.air);
  if (state.sky) home.view.setSky({ elevation_deg: state.sky.elevation_deg ?? 30, azimuth_deg: state.sky.azimuth_deg ?? 180 });
  if (!document.body.classList.contains("approaching")) lookWhere(home.mine()?.at ?? { room: "commons", place: "porch" });
  // the still holds until the live picture has drawn a few frames of the same view, then gives way to it
  let frames = 0; const settle = () => { if (!canDraw()) return; if (++frames > 20) { document.body.classList.add("drawn"); } else requestAnimationFrame(settle); };
  requestAnimationFrame(settle);
}
