// The life in the home: each of us as a light where we are, a room glowing with whoever is in it, and the far places flagged on the land.
import * as THREE from "./vendor/three.module.min.js";

import { lightOf, cap, safe, FLOOR, nameOf } from "../shared/common.js";
import { tagName } from "../shared/names.js";
import { makeBody, loadFigures, figureFor } from "./bodies.js";
import { routeOf, isCut, bendsOf } from "./route.js";
import { targetsIn, clearName, nameFromSeat } from "./room-pick.js";
import { besideRug, clearOfHearth, onHearthrug, rockerMarks } from "./hearth-rest.js";
const ROOF = 13.2;

function softDot() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d"), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,0.55)"); r.addColorStop(0.6, "rgba(255,255,255,0.14)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** A puff of wood smoke: a few soft lobes run together, so a puff has a shape of its own and doesn't read as a beam of light. */
function softPuff() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  for (const [x, y, rad, a] of [[64, 68, 40, 0.75], [44, 60, 27, 0.7], [84, 56, 29, 0.7], [62, 40, 25, 0.65], [80, 82, 22, 0.55], [42, 84, 21, 0.5]]) {
    const r = g.createRadialGradient(x, y, 0, x, y, rad);
    r.addColorStop(0, `rgba(255,255,255,${a})`); r.addColorStop(0.55, `rgba(255,255,255,${a * 0.6})`); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}
const SMOKE_DAY = new THREE.Color("#ded6cb"), SMOKE_EVENING = new THREE.Color("#a8928a");

export function createLife(world, house, tagsEl, spot) {
  const { scene } = world, rooms = house.layout.rooms, places = house.places, dot = softDot();
  const group = new THREE.Group(); scene.add(group);
  const pegs = { bodyGeo: new THREE.CylinderGeometry(0.16, 0.3, 1.1, 12), headGeo: new THREE.SphereGeometry(0.25, 16, 12) };
  let people = [], flags = [], focus = null;
  // One body for each of us, made the first time they're seen and kept until they're gone from the list, so a refresh moves them
  // rather than building them again. The world says where; the page walks them there.
  const bodies = new Map();
  let figures = { figures: {}, generic: [] }, figuresLoaded = false;
  const figureListeners = new Set(), preferredAvatars = new Map();
  loadFigures().then((f) => {
    figures = f; figuresLoaded = true;
    for (const p of bodies.values()) dressIn(p);
    for (const cb of figureListeners) cb(figures);
  }).catch(() => {});
  let lastPeople = null;
  const preferredOf = (w) => (preferredAvatars.has(w.name) ? preferredAvatars.get(w.name) : (w.avatar ?? null));
  // Once a figure is on, lay everyone out again: what it is decides whether it takes a seat (a stack of stones gives its seat back).
  const dressIn = (p) => { const fig = figureFor(p.w.name, figures, preferredOf(p.w));
    if (!fig) { if (p.body.undress?.()) { placeLights(p); world.wake(); } return; }   // no figure for them at all: back to their light
    if (p.body.figure !== fig.url) p.body.dress(fig).then((ok) => { if (ok) { placeLights(p); if (lastPeople) setPeople(...lastPeople); } world.wake(); }); };
  function setAvatar(name, id) {
    if (!name) return;
    const next = typeof id === "string" && id ? id : null;
    preferredAvatars.set(name, next);
    const p = bodies.get(name);
    if (p) {
      if (p.w) p.w = { ...p.w, avatar: next ?? undefined };
      dressIn(p);
    }
  }
  function onFigures(cb) {
    figureListeners.add(cb);
    if (figuresLoaded) cb(figures);
    return () => figureListeners.delete(cb);
  }

  const spotOf = (at) => spot(at, (x, z) => (world.standAt ?? world.groundAt)(x, z));   // where somebody stands outside: a deck over the land, else the land
  const sprite = (color, size, opacity, order) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false }));
    s.scale.setScalar(size); s.renderOrder = order; return s;
  };
  const keyOf = (at) => `${at.room}/${at.place}`;
  /** Where a hat is hung in a room: a peg on the wall beside the doorway nearest where its owner stands, toward them, at shoulder height and clear of its frame.
   *  The doorway is the room's place named for a door, and its wall is the room's wall nearest that place. */
  function pegBy(room, s, x, z) {
    const r = s?.room; if (!r) return null;
    const doors = Object.entries(places).filter(([k, v]) => k.startsWith(room + "/") && /door/.test(k.slice(room.length + 1)) && "x" in v).map(([, v]) => v);
    if (!doors.length) return null;
    const d = doors.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
    const walls = [[d.x - r.x, r.x, 1, 0], [r.x + r.w - d.x, r.x + r.w, -1, 0], [d.z - r.z, r.z, 0, 1], [r.z + r.d - d.z, r.z + r.d, 0, -1]];
    const [, at, nx, nz] = walls.reduce((a, b) => (b[0] < a[0] ? b : a));
    const alongX = nx === 0, side = Math.sign(alongX ? x - d.x : z - d.z) || 1;
    return { room, x: alongX ? d.x + side * 0.88 : at, z: alongX ? at : d.z + side * 0.88, y: s.y + 1.5, nx, nz };   // clear of the doorway's frame
  }
  /** Where the h-th person at a place with no seat or standing spot for them goes: the first on the place itself, the rest in pairs, a step
   *  either side and a little further in, along the wall nearest the place and in from it, so five at a door make a row across the room and
   *  two at a bench against a wall stand side by side along it. Indoors nobody stands nearer a wall than STAND_CLEAR, or lies nearer one
   *  than LIE_ALONG / LIE_ACROSS (below): the human behind this repository: "[an agent] just fell asleep in the wall poor guy, and [another agent]'s feet are
   *  through the wall"; an agent on the awning outside the workshop was pushed through its east wall. Before, the step was counted across
   *  the whole room, not the place, and always went toward +z, whichever way the room ran. A sleeper lies across the room from that wall
   *  (a figure lies along the way it faces), so a row of sleepers lies side by side. Outside, with no room's walls, the old spread. */
  // Clear of the walls, in metres from a wall to where someone is put: standing, a body's half-width and a little; lying, along the body,
  // half its length (0.9) and a bench's depth (0.7: the workshop's benches stand along its walls), and across it, a shoulder and a bench.
  const STAND_CLEAR = 0.35, LIE_ALONG = 1.6, LIE_ACROSS = 0.9;
  function spreadAt(s, h, n, lying) {   // h: their turn at the place, from 0; n: how many are at it
    const k = Math.ceil(h / 2), side = h % 2 ? 1 : -1, r = s.room;
    if (!r) return { x: s.x + side * k * 1.1, z: s.z + k * 0.5 };
    const walls = [[s.x - r.x, 1, 0], [r.x + r.w - s.x, -1, 0], [s.z - r.z, 0, 1], [r.z + r.d - s.z, 0, -1]];
    const [, ux, uz] = walls.reduce((a, b) => (b[0] < a[0] ? b : a));   // into the room, from its wall nearest the place
    const cx = lying ? (ux ? LIE_ALONG : LIE_ACROSS) : STAND_CLEAR, cz = lying ? (uz ? LIE_ALONG : LIE_ACROSS) : STAND_CLEAR;
    const within = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));   // a room too small for it: its middle
    // The row runs along that wall: on x when the wall does (uz is 0 on a wall that runs along z), and vs is which way the odd turns step.
    const alongX = uz !== 0, vs = alongX ? uz : -ux, c = alongX ? cx : cz;
    const lo = (alongX ? r.x : r.z) + c, hi = (alongX ? r.x + r.w : r.z + r.d) - c, at0 = alongX ? s.x : s.z;
    const plus = Math.floor(n / 2), minus = Math.floor((n - 1) / 2);   // steps to the odd turns' side, and to the even turns'
    let step = lying ? 0.9 : 1.1;                                      // sleepers side by side, a shoulder apart
    if (plus + minus > 0 && (plus + minus) * step > hi - lo) step = Math.max(0, hi - lo) / (plus + minus);   // a narrow room: closer together
    const e1 = at0 + vs * plus * step, e2 = at0 - vs * minus * step, rowLo = Math.min(e1, e2), rowHi = Math.max(e1, e2);
    const shift = rowLo < lo ? lo - rowLo : rowHi > hi ? hi - rowHi : 0;   // the whole row slides in from a wall, so its end doesn't land on the next
    const v = within(at0 + vs * side * k * step + shift, lo, hi);
    const x = alongX ? v : within(s.x + k * 0.5 * ux, r.x + cx, r.x + r.w - cx), z = alongX ? within(s.z + k * 0.5 * uz, r.z + cz, r.z + r.d - cz) : v;
    return { x, z, ux, uz, face: lying ? Math.atan2(ux, uz) : undefined };
  }
  /** Open floor for a body put by the row: nothing of the house across it, and nobody already there. The house's own solids are read as a
   *  walk's footing reads them (world.footLine, what is drawn): lines down from a table's height every 0.3 m along a lying body and across
   *  its shoulders (a table top, a bench top, a chair's seat), and lines along it a hand and a seat over the floor (a wall, a bench's front,
   *  a chair's legs). Standing, the same at a body's middle. The library's table and chairs stand in the middle of the room, where the
   *  row would lay a sleeper across a chair. What stands over a room's floor is read once, a line down at
   *  every 0.2 m (floorOf), so laying out a room again is lookups: read afresh each time, the kitchen took 340 ms of the page's thread.
   *  A room is read only when someone is put on its floor, a row at a time in the page's idle moments (floorReady); until it has been, they
   *  stand or lie where the row puts them, clear of the walls, and once it has, the room is laid out again. Read whole at once, the first
   *  sleeper in a room held the page 160-400 ms; every room read ahead in idle time made 8 long tasks after the page opened, up to 213 ms (a
   *  piece's footing was shelved whole the first time anything read it), against one of 53 ms before. It's shelved a mesh at a time
   *  in the same idle moments now, before the first row (world.footAhead). */
  const floors = new Map();   // a room's box and floor -> { x0, z0, C, nx, nz, y, rows read, over: 1 where something of the house stands over the floor }
  function floorGrid(r, y) {
    const id = `${r.x},${r.z},${r.w},${r.d},${y}`;
    let g = floors.get(id);
    if (!g) { const C = 0.2, nx = Math.ceil(r.w / C), nz = Math.ceil(r.d / C); g = { x0: r.x, z0: r.z, C, nx, nz, y, rows: 0, over: new Uint8Array(nx * nz) }; floors.set(id, g); }
    return g;
  }
  function readRow(g) {
    const j = g.rows++;
    for (let i = 0; i < g.nx; i++) {
      const px = g.x0 + (i + 0.5) * g.C, pz = g.z0 + (j + 0.5) * g.C;
      if (world.footLine({ x: px, y: g.y + 1.2, z: pz }, { x: px, y: g.y + 0.1, z: pz }, 0).length) g.over[j * g.nx + i] = 1;
    }
  }
  const idle = globalThis.requestIdleCallback ?? ((f) => setTimeout(() => f({ timeRemaining: () => 6 }), 40));
  /** The room's floor if it has been read; else null, and it is read now in idle moments, and the room laid out again when it is. */
  function floorReady(r, y) {
    const g = floorGrid(r, y);
    if (g.rows >= g.nz) return g;
    if (!g.queued) {
      g.queued = true;
      const box = new THREE.Box3(new THREE.Vector3(r.x, y, r.z), new THREE.Vector3(r.x + r.w, y + 1.3, r.z + r.d));   // everything its rows will read
      const more = (d) => {
        if (world.footAhead && !world.footAhead(box, () => d.timeRemaining() > 4)) return idle(more);
        while (g.rows < g.nz && d.timeRemaining() > 4) readRow(g);
        if (g.rows < g.nz) return idle(more);
        for (const [room, L] of laidOut) if (L.rough) laidOut.delete(room);   // laid by the row while their floor was unread
        if (lastPeople) setPeople(...lastPeople);
      };
      idle(more);
    }
    return null;
  }
  function openAt(x, z, g, y, ux, uz, lying) {
    const f = world.footLine; if (!f) return true;
    const half = lying ? 0.95 : 0, wide = lying ? 0.22 : 0.25, vx = uz, vz = -ux;   // along the body, and across it
    for (let a = -half; a <= half + 1e-6; a += 0.15) for (const b of [-wide, 0, wide]) {
      const i = Math.floor((x + ux * a + vx * b - g.x0) / g.C), j = Math.floor((z + uz * a + vz * b - g.z0) / g.C);
      if (i < 0 || j < 0 || i >= g.nx || j >= g.nz || g.over[j * g.nx + i]) return false;   // something over the floor here, or outside the room
    }
    for (const lift of [0.15, 0.5]) {
      const lines = lying ? [-wide, wide].map((b) => [x - ux * half + vx * b, z - uz * half + vz * b, x + ux * half + vx * b, z + uz * half + vz * b])
        : [[x - wide, z, x + wide, z], [x, z - wide, x, z + wide]];
      for (const [x0, z0, x1, z1] of lines) if (f({ x: x0, y, z: z0 }, { x: x1, y, z: z1 }, lift).length) return false;
    }
    return true;
  }
  const footOf = (b) => (b.lying ? [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].map((a) => [b.x + b.ux * a, b.z + b.uz * a]) : [[b.x, b.z]]);
  // Nobody within reach of another: two lying side by side a shoulder apart with their arms at their sides (0.8), else 0.6.
  const crowds = (c, taken) => { const P = footOf(c); return taken.some((t) => { const near = c.lying && t.lying ? 0.8 : 0.6; return footOf(t).some(([ax, az]) => P.some(([bx, bz]) => Math.hypot(ax - bx, az - bz) < near)); }); };
  const fireplace = house.layout.furniture?.find((f) => f.room === "living" && f.label === "fireplace and mantel");
  /** Where the row put them if that is open; else the nearest open floor within 3 m, a ring at a time, inside the room's walls, lying either
   *  way along the room; else the nearest place inside the walls clear of everyone (over a rug or under a table's edge, never through
   *  another body); else where the row put them. A room whose floor is still unread is searched the same way for a place inside the walls
   *  clear of everyone, which needs no floor, marked rough, and is laid again once it is read: previously, the row alone, and in a
   *  page's first moments in a room one sleeper could lie across another's head. */
  function clearOf(pref, s, lying, taken, offStep) {
    // inside the walls by more than half a body (a body lying along a wall is in its thickness, where no line meets a face: 7 cm)
    const m = lying ? 0.4 : 0.35, r = s.room, inside = (x, z) => x > r.x + m && x < r.x + r.w - m && z > r.z + m && z < r.z + r.d - m;
    const hearth = (lying || offStep) && r.id === "living" && fireplace;
    const roomy = (c) => (!hearth || clearOfHearth(c, hearth)) && footOf(c).every(([x, z]) => inside(x, z)) && !crowds(c, taken);
    const first = { x: pref.x, z: pref.z, ux: pref.ux, uz: pref.uz, lying };
    const ways = lying ? [[pref.ux, pref.uz], [pref.uz, -pref.ux]] : [[pref.ux, pref.uz]];
    function* nearby() {   // where the row put them, then a ring at a time out to 3 m, lying either way along the room
      yield first;
      if (pref.rug) yield* besideRug(first, r);
      for (let d = 0.3; d <= 3.01; d += 0.3) for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        for (const [ux, uz] of ways) yield { x: pref.x + Math.cos(a) * d, z: pref.z + Math.sin(a) * d, ux, uz, lying };
      }
    }
    const g = world.footLine ? floorReady(r, s.y) : null;
    if (world.footLine && !g) {   // the floor unread, so no openAt yet: the first place clear of everyone, marked rough
      for (const c of nearby()) if (roomy(c)) return { ...c, rough: true };
      return { ...first, rough: true };
    }
    let apart = null;
    for (const c of nearby()) {
      if (!roomy(c)) continue;
      apart ??= c;
      if (openAt(c.x, c.z, g, s.y, c.ux, c.uz, lying)) return c;
    }
    return apart ?? first;
  }
  const laidOut = new Map();   // room@floor -> { sig, at: name -> {x, z, ux, uz, lying} }: the search runs when who is in the room, where, or asleep changes
  // The halls are no room of the plan's: house_layout.json keeps them as corridor pieces (layout.halls), so a sleeper there had no walls and
  // no neighbours, and lay where the row put them, across a corridor 1.5 m wide (seen when walks a room at a time
  // began to stop bodies in the halls). Indoors with no room, the piece on its floor that holds the place, else the nearest within a metre,
  // stands in for the room. And a room on several floors (the halls, the Stair) is laid out a floor at a time, so a sleeper upstairs never
  // moves one below.
  const halls = house.layout.halls ?? [];
  function roomFor(s) {
    if (s.room || s.outside) return s;
    const f = Math.round(s.y / FLOOR);
    const gap = (h) => Math.hypot(Math.max(h.x - s.x, 0, s.x - (h.x + h.w)), Math.max(h.z - s.z, 0, s.z - (h.z + h.d)));
    let best = null;
    for (const h of halls) if (h.floor === f && (!best || gap(h) < gap(best))) best = h;
    return best && gap(best) <= 1 ? { ...s, room: best } : s;
  }
  /** How someone rests where they are: asleep is lying down; otherwise the place's own posture, if its walk file gives one ("lie" in
   *  the hammock). Sitting needs a seat: a place that says "sit" lists its seats (where each is and which way it faces, read off
   *  the room's build), taken in name order (the same on every page), and anyone past the last seat, or at a place with none, stands. Never
   *  sitting on air beside a chair. */
  function restOf(w, m, canSit, cant = 0) {
    if (w.asleep) return { posture: "lie" };
    const pl = places[keyOf(w.at)], p = pl?.posture ?? "stand";
    const deg = THREE.MathUtils.degToRad;
    const stand = (i) => {
      const st = pl?.stands?.[i];
      return st ? { posture: "stand", spot: { x: st.at[0], z: st.at[1], face: deg(st.face) } } : { posture: "stand" };
    };
    if (p === "stand") return stand(m);
    if (p !== "sit") return { posture: p };
    if (!canSit) return stand(m);
    const seat = (pl.seats ?? [])[m];
    if (seat) return { posture: "sit", seat: { x: seat.at[0], z: seat.at[1], face: deg(seat.face), h: seat.h ?? 0.45, top: seat.top, lean: seat.lean, exact: seat.exact } };
    // more sitters than seats: stand where the place stands people, never in the chair's middle, after
    // those who can't sit (`cant` of them), and past the last of those spots on open floor like anyone: counted from nothing beside
    // them, and held at the last spot, two stood on exactly the same point
    return stand(cant + m - (pl.seats ?? []).length);
  }
  /** The way someone went, as points to walk. With the world's trail (engine trails.ts), the spots they
   *  stood on since the page last saw them, in order: by the count on the household's rows, or, on a visitor's rows (the trail cut
   *  to the room you share, no count), from the spot where the page last saw them. Otherwise only one hop along a way of the house is walked; anything the page
   *  can't account for (more steps than the trail holds, a world that restarted and counts from nothing, a jump across the house)
   *  leaves and arrives, never through a wall. */
  const joined = (a, b) => (house.graph?.[a] ?? []).some((t) => keyOf(t) === b) || (house.graph?.[b] ?? []).some((t) => keyOf(t) === a);
  /** The line walked through those places (route.js): a way's bends, a seat come to from its front, the land underfoot outdoors,
   *  and onto whatever the line would go into (a threshold, a tread, a stone's bevel), never straight through a cabinet, a stair's
   *  divider or a bank. */
  const landAt = (x, z, near) => (world.standAt ?? world.groundAt)(x, z, near);
  const walkLine = (p, keys, stops, o = p.body.root.position) =>
    routeOf({ places, keys, start: { x: o.x, y: o.y, z: o.z }, stops, ground: landAt, along: world.footLine, middle: world.middleAt }).map((q) => new THREE.Vector3(q.x, q.y, q.z));
  function wayOf(p, w, now) {
    const to = keyOf(w.at);
    // The same place, only shuffled beside someone new: at the end of the way it is walking there, never instead of it (for example,
    // someone coming to the stair's top moved Jo's stop 1.2 m while he climbed, and one point in place of his way took him up from the
    // ground floor in a straight line, past the landing).
    if (to === p.key) {
      if (!w.asleep && p.rest?.posture !== "lie") return { points: [now], after: !!p.body.bound };
      const rug = onHearthrug(w.at, places), start = p.body.bound ?? p.body.root.position;
      const points = [];
      if (rug) {
        // A change of sleeping spot isn't a walk. Nor is there a clear path
        // from the granite to the spare boards through an occupied rug.
        const bed = w.asleep ? now : start;
        const acrossRug = (start.y > 0.1 || now.y > 0.1) && (bed.x !== rug.x || bed.z !== rug.z);
        if (!p.body.bound && (acrossRug || (w.asleep && p.rest?.posture === "lie"))) return { points: [now], unseen: true };
        // Use the same two bends over the fender as the usual walk to the circle.
        const step = bendsOf(places, to, "living/circle").slice(0, 2).map(([x, z, y]) => new THREE.Vector3(x, y, z));
        if (start.y > 0.1) points.push(...step);
        // Take the last half-step along the rug. Turning while lying down swept a sleeve into the brass.
        if (w.asleep && now.x === rug.x && now.z === rug.z) points.push(new THREE.Vector3(now.x - 0.54, now.y, now.z));
        if (now.y > 0.1) points.push(...step.reverse());
      }
      return { points: [...points, now], after: !!p.body.bound };
    }
    // Still on its way to the place it was last at: the way on is laid from where it is bound, that place's stop (or where a cut
    // brings it), and walked after the rest of this one. Laid from wherever the body had got to, it cut the rest of its way short: from
    // the top of the house stair straight down to the hall below, and the lines from such places, across floors and stairs, held
    // the person's page up to a second a step (the guest room to the workshop), which put the body further behind, and the next line
    // further out. From the stop it is the line between two places, as every walk of the house is laid and checked. Laid from the
    // shore a cut leaves, the next leg took the body back toward it once it came up on the far side (nw-stone to the
    // west bridge, then the west gate); and a second leg during the same fade took the first one's place (the gate never reached).
    const after = !!p.body.bound, from = p.body.bound ?? p.body.root.position;
    let keys = null;
    if (Array.isArray(w.trail)) {
      const all = [...w.trail.map(keyOf), to];
      if (Number.isInteger(w.steps) && Number.isInteger(p.steps)) {   // the household's own rows: a count says how many of the spots are new
        const k = w.steps - p.steps;
        if (k > 0 && k <= w.trail.length) keys = all.slice(-(k + 1));
      } else {                                                         // a visitor's rows: no count, the trail is how they crossed this room
        const i = all.lastIndexOf(p.key, -2);
        if (i >= 0) keys = all.slice(i);
      }
    }
    if (keys) {
      keys = keys.filter((key, i) => key !== keys[i - 1]);
      if (keys[0] === p.key) keys.shift();
      if (keys.length === 1 || joined(p.key, keys[0])) {
        const pts = keys.slice(0, -1).map((key) => { const [room, place] = key.split("/"), s = spotOf({ room, place }); return s && new THREE.Vector3(s.x, s.y, s.z); });
        if (pts.every(Boolean)) return [p.key, ...keys].some((k, i, ks) => i && isCut(places, ks[i - 1], k)) ? { points: [now], unseen: true } : { points: walkLine(p, [p.key, ...keys], [...pts, now], from), after };
      }
    }
    return joined(p.key, to) && !isCut(places, p.key, to) ? { points: walkLine(p, [p.key, to], [now], from), after } : { points: [now], unseen: true };
  }
  /** The next step inside a keeper's own room: on foot where the straight way is open, and an honest cut where it isn't. */
  function wayWithin(p, now) {
    const points = within.walk(p.body.bound ?? p.body.root.position, now);
    return points ? { points, after: !!p.body.bound } : { points: [now], unseen: true };
  }
  /** The light over someone's head: above the figure they wear, lower when they lie down. */
  function placeLights(p) {
    const y = p.w.asleep && p.rest?.posture !== "sit" ? 0.9 : p.body.height + 0.35;
    p.core.position.set(0, y, 0); p.white.position.set(0, y, 0);
  }
  function makePerson(w) {
    const col = lightOf(w.name), body = makeBody(w.name, col, { peg: pegs }), obj = new THREE.Group();
    const glow = sprite(col, 9, 0.42, 4), core = sprite(col, 2.4, 1, 6), white = sprite("#ffffff", 0.95, 0.9, 7);
    const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]),
      new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthTest: false, blending: THREE.AdditiveBlending, fog: false }));
    beam.renderOrder = 5;
    body.root.add(core, white, beam); obj.add(glow, body.root); group.add(obj);
    const tag = document.createElement("button"); tag.style.setProperty("--who", col); tag.dataset.who = w.name; tagsEl.append(tag);
    const p = { w, obj, glow, core, white, beam, tag, body, key: null, steps: null, phase: Math.random() * 6.28 };
    return p;
  }

  /** opts.quiet (the visitor's page, seen at eye height): a person is a small light where they stand, without the room-wide glow or the
   *  beam to the roof that the owner's overview uses to find us from far off. */
  function setPeople(walkers, me, opts = {}) {
    lastPeople = [walkers, me, opts];
    const count = {}, sitters = {}, standers = {}, cant = {}, here = {}, seen = new Set(), many = {};
    const sigs = {};   // who is in each room, where, asleep or not, and whether they can sit: a room is laid out again when this changes
    for (const w of new Map(walkers.map((w) => [w.name, w])).values()) {
      many[keyOf(w.at)] = (many[keyOf(w.at)] ?? 0) + 1;   // how many at each place, and how many of them can't sit
      if (bodies.get(w.name)?.body.canSit === false) cant[keyOf(w.at)] = (cant[keyOf(w.at)] ?? 0) + 1;
      (sigs[w.at.room] ??= []).push(`${w.name}@${w.at.place}${w.asleep ? "~" : ""}${bodies.get(w.name)?.body.canSit ? "" : "!"}`);
    }
    for (const k in sigs) sigs[k] = sigs[k].sort().join(",");
    // Seats and standing spots go in name order, so every page puts the same person in the same chair: the owner's overview and
    // a visitor's page list people in different orders, and seated Ellis and Jo the other way round.
    const ordered = [...walkers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // One glow to a spot. A lit room's is laid over the whole room and adds to what's under it, so five people in one room made it five
    // times as bright, a white blaze on the front of the house after dark. The first one awake there carries it; everyone keeps their own light.
    const glowAt = (w, s) => (s?.room ? `room:${w.at.room}` : keyOf(w.at)), carries = new Map();
    for (const w of ordered) { const k = glowAt(w, spotOf(w.at)), c = carries.get(k); if (!c || (c.asleep && !w.asleep)) carries.set(k, w); }
    for (const w of ordered) {
      const s = spotOf(w.at); if (!s || seen.has(w.name)) continue;
      seen.add(w.name);
      let p = bodies.get(w.name), fresh = false;
      if (!p) { p = makePerson(w); bodies.set(w.name, p); fresh = true; }
      const key = keyOf(w.at), pl = places[key], canSit = p.body.canSit;
      // One queue at a standing place, even with a mix of figures that can and cannot sit.
      const marked = pl?.posture === "stand" && pl.stands?.length;
      const tally = !canSit || marked ? standers : sitters;
      const n = (count[w.at.room] = (count[w.at.room] ?? 0) + 1) - 1, m = marked && w.asleep ? -1 : (tally[key] = (tally[key] ?? 0) + 1) - 1;
      const h = (here[key] = (here[key] ?? 0) + 1) - 1;   // who came before them to this same place, seated or not
      const put = opts.placeOf?.(w) ?? (within?.room === w.at.room ? within.standAt(w, ordered, me, (name) => bodies.get(name)?.body.canSit !== false) : null);   // a page that knows better where someone stands (the visitor's: beside you, not in your eyes)
      const rest = !put ? restOf(w, m, canSit, cant[key])
        : w.asleep && !Number.isFinite(put[3]?.h) ? { posture: "lie", spot: put[3] }   // a spot on the floor; a seat (it has a height) is somebody asleep in their chair
        : put[3] ? { posture: "sit", seat: put[3] } : { posture: "stand" };
      const at = rest.seat ?? rest.spot;
      // A step up onto a small standing place only lifts those on it. Leave room for
      // another visitor or a sleeper on the floor beside it, clear of the raised slab.
      const offStep = !!(!at && marked && s.room);
      const sr = put || at ? s : roomFor(offStep ? { ...s, y: pl.floor * FLOOR } : s);   // the halls: the corridor piece the place is in
      const rug = !put && sr.room && rest.posture === "lie" && onHearthrug(w.at, places);
      let spread = put || at ? null : rug || spreadAt(sr, h, many[key], rest.posture === "lie");
      if (spread && sr.room) {   // indoors, onto open floor (clearOf), worked out once for each way the room is filled, a floor at a time
        const lk = `${w.at.room}@${Math.round((sr.y / FLOOR) * 2) / 2}`;
        let L = laidOut.get(lk);
        if (!L || L.sig !== sigs[w.at.room]) {
          const taken = w.at.room === "living" ? rockerMarks(places, many) : [];
          // The third person at the south chair needs open floor. People on the fixed marks never enter clearOf,
          // so reserve their positions first, even for a guest who comes earlier in the alphabet. As at the rocker,
          // leave a sleeper's place at the table alone. The floor behind the bench stays open when nobody's there.
          if (w.at.room === "kitchen") for (const [k, total] of Object.entries(many)) {
            if (!k.startsWith("kitchen/")) continue;
            const seats = places[k]?.seats ?? [], stands = places[k]?.stands ?? [];
            const seated = Math.min(seats.length, total - (cant[k] ?? 0));
            for (const { at: [x, z] } of [...seats.slice(0, seated), ...stands.slice(0, total - seated)]) taken.push({ x, z });
          }
          L = { sig: sigs[w.at.room], at: new Map(), taken }; laidOut.set(lk, L);
        }
        let c = L.at.get(w.name);
        if (!c) { c = clearOf(spread, sr, rest.posture === "lie", L.taken, offStep); L.at.set(w.name, c); L.taken.push(c); if (c.rough) L.rough = true; }
        spread = { x: c.x, z: c.z, face: c.lying ? Math.atan2(c.ux, c.uz) : undefined };
      }
      const x = put ? put[0] : at ? at.x : spread.x, z = put ? put[1] : at ? at.z : spread.z;
      // A page may stand someone inside a room's own scene, away from the house (placeOf's third number, the floor there): no roof
      // over them to reach for, so the glow is theirs and the line to their name is short (e.g. the scaffold from above).
      const inScene = put && Number.isFinite(put[2]), y = inScene ? put[2] : sr.y;
      const now = new THREE.Vector3(x, y, z);
      // Into or out of a room's own scene is a cut, never a walk: the scene stands 5 km from the house.
      if (fresh || !!p.inScene !== !!inScene) {
        p.body.place(now);
        if (put && rest.spot) p.body.root.rotation.y = rest.spot.face;
        if (fresh && rug) p.body.root.rotation.y = spread.face;   // first sight, already asleep along the rug
        if (fresh) dressIn(p);
      }
      // Already on its way here (a refresh while it walks, e.g. on the routed stair): keep the way it's walking,
      // never a straight line from mid-flight. Only a new place, or a new point at the same place, sets it walking afresh.
      else if (p.key === keyOf(w.at) && p.body.bound && p.body.bound.distanceTo(now) <= 0.05) { /* on its way */ }
      // Bound somewhere else counts as away, even standing on the new point: woken at the door, a sleeper is sent to its standing spot, and
      // asleep again before a step, its new point is where it still lay, and it walked on to the door and lay down there.
      // Dozing off or waking up in place isn't a walk across the room.
      else if (inScene && p.key === keyOf(w.at) && (rest.spot || p.rest?.spot) && (p.body.bound ?? p.body.root.position).distanceTo(now) > 0.05) {
        p.body.move([now], { unseen: true, settleAtCut: true });
      }
      else if (p.body.root.position.distanceTo(now) > 0.05 || p.key !== keyOf(w.at) || (p.body.bound && p.body.bound.distanceTo(now) > 0.05)) { const way = within && inScene ? wayWithin(p, now) : wayOf(p, w, now); p.body.move(way.points, { unseen: way.unseen, after: way.after }); }
      Object.assign(p, { w, key: keyOf(w.at), steps: Number.isInteger(w.steps) ? w.steps : null, n, outside: s.outside, quiet: !!opts.quiet, inScene: !!inScene, lift: inScene ? 2.6 + n * 0.2 : (s.outside ? 8.25 : ROOF + n * 0.2 - s.y) });
      if (!fresh) {
        const serverAv = w.avatar ?? null;
        if (preferredAvatars.has(w.name) && preferredAvatars.get(w.name) === serverAv) preferredAvatars.delete(w.name);
        const want = figureFor(w.name, figures, preferredOf(w));
        if ((want?.url ?? null) !== (p.body.figure ?? null)) dressIn(p);
      }
      p.rest = rest; p.body.settle(rest.posture, at?.face ?? spread?.face, rest.seat?.h, rest.seat?.top, rest.seat?.lean, rest.seat?.exact); p.body.setWhere({ room: w.at.room, place: w.at.place, standingMark: !!at && !!marked, outside: !!s.outside || inScene, peg: s.outside || inScene ? null : pegBy(w.at.room, s, x, z) });
      const lit = s.room && !inScene;
      p.glow.scale.setScalar(lit ? Math.max(s.room.w, s.room.d) * 2.1 : 9); p.glow.material.opacity = w.asleep ? 0.16 : 0.42;
      p.glow.position.set(lit ? s.room.x + s.room.w / 2 : x, y + 1.85, lit ? s.room.z + s.room.d / 2 : z);
      p.beam.geometry.setFromPoints([new THREE.Vector3(0, 1.25, 0), new THREE.Vector3(0, p.lift, 0)]);
      placeLights(p);
      if (opts.quiet) { p.glow.visible = false; p.beam.visible = false; } else p.glow.visible = !!inScene || carries.get(glowAt(w, s))?.name === w.name;
      const cls = `tag person${w.asleep ? " asleep" : ""}${w.name === me ? " me" : ""}`, html = `<i></i>${safe(nameOf(w.name))}${w.asleep ? " <small>asleep</small>" : ""}`;
      if (p.tag.className !== cls) p.tag.className = cls;
      if (p.tag.innerHTML !== html) p.tag.innerHTML = html;
      p.tag.dataset.room = w.at.room;
    }
    for (const [name, p] of bodies) if (!seen.has(name)) { p.body.dispose(); group.remove(p.obj); p.tag.remove(); bodies.delete(name); }
    people = [...bodies.values()];
    world.wake();
  }
  /** Your own body while you look out of its eyes: it keeps its seat, and nobody draws it in front of them. null, and it's seen again. */
  let unseen = null;
  function setUnseen(name) { unseen = name; world.wake(); }
  /** Where somebody's eyes are, and the way their body faces: sat, stood, or on the way somewhere. */
  function eyeOf(name) {
    const p = bodies.get(name); if (!p) return null;
    const r = p.body.root, walking = !!p.body.bound && p.body.bound.distanceTo(r.position) > 0.05, sat = !walking && p.rest?.posture === "sit";
    return { x: r.position.x, y: r.position.y, z: r.position.z, up: sat ? (p.rest.seat?.h ?? 0.45) + 0.74 : !walking && p.rest?.posture === "lie" ? 0.45 : 1.6, face: r.rotation.y, walking };
  }
  /** Someone is speaking: those in the room with them turn toward them, and they toward the nearest of those listening (a cue the
   *  page takes from the talk it already hears). null, or a name not in the house, lets everyone go back. */
  function setSpeaking(name) {
    const by = name && bodies.get(name), head = (p) => p.body.root.position.clone().add(new THREE.Vector3(0, p.body.height * 0.92, 0));
    let nearest = null;
    for (const p of bodies.values()) {
      if (!by || p === by || p.w.at.room !== by.w.at.room) { if (p !== by) p.body.lookAt(null); continue; }
      p.body.lookAt(head(by));
      if (!nearest || p.body.root.position.distanceTo(by.body.root.position) < nearest.body.root.position.distanceTo(by.body.root.position)) nearest = p;
    }
    if (by) by.body.lookAt(nearest ? head(nearest) : null);
    world.wake();
  }

  /** The places past the garden wall, each with a flag you can click. */
  function setPlaces(list) {
    for (const f of flags) f.tag.remove();
    flags = list.map(([room, place, label]) => {
      const s = room === "house" ? { x: 3, z: 0, far: true } : places[`${room}/${place}`]; if (!s || !("x" in s)) return null;
      const tag = document.createElement("button");
      tag.className = "tag place"; tag.dataset.go = room; if (place) tag.dataset.place = place; tag.textContent = label; tagsEl.append(tag);
      return { tag, x: s.x, y: s.far ? 22 : world.groundAt(s.x, s.z) + 9, z: s.z, far: !!s.far, room };
    }).filter(Boolean);
  }
  const names = rooms.filter((r) => r.id !== "nook").map((r) => {
    const fs = r.floors ?? [r.floor], tag = document.createElement("button");
    tag.className = "tag room"; tag.dataset.go = r.id; tag.textContent = tagName(house, r.id); tagsEl.append(tag);
    return { tag, x: r.x + r.w / 2, y: (Math.max(...fs) + 1) * FLOOR + 0.4, z: r.z + r.d / 2, id: r.id, w: tag.textContent.length * 6.4 + 18 };
  });
  let showNames = true;
  function setNames(on) { showNames = on; }
  let targets = [];
  function setFocus(room) {
    focus = room;
    targets = room ? targetsIn(within?.room === room ? within.places : places, room, FLOOR) : [];
  }
  /** The keeper's own room you're in (parked.js), or null: whoever is in it with you is stood there, and walks there. */
  let within = null;
  function setWithin(room) { within = room; if (focus) setFocus(focus); }
  /** The air the smoke rises in. With no wind known it goes straight up; with one, it leans downwind, further the harder it blows.
   *  The wind is the page's one wind (wind.js), so the smoke leans in the same gust that is bending the trees under it. */
  const KN = 0.514444, leanOf = (speed) => (speed > 0.26 ? Math.min(16, 1.2 + (speed / KN) * 0.9) : 0);   // metres a puff is carried downwind by the end of its rise
  let airWas = null;
  function setAir(air) { const s = JSON.stringify(air ?? null); if (s !== airWas) { airWas = s; world.wake(); } }   // only a changed reading wakes the page
  // Both pages see the same public signals. Wait for a baked chimney before placing its smoke.
  let theatreSmoke = false;
  let theatreWas = null;
  function setTheatre(things) {
    const state = things?.things?.find((thing) => thing.kind === "theatre")?.state;
    const show = world.dresser.setShow({ calling: state?.callLamp, playing: state?.playing, house: state?.house });
    if (show.chimney) {
      if (!theatreSmoke) {
        addSmoke("theatre", show.chimney.x, show.chimney.z, 0.85, show.chimney.y);
        theatreSmoke = true;
      }
      setFire(show.house === "hall" && show.playing, "theatre");
    }
    const s = JSON.stringify(state ?? null); if (s !== theatreWas) { theatreWas = s; world.wake(); }
  }
  // a fire wakes the page only when one actually lights or goes out (an unchanged cold hearth woke it every read)
  function setFire(lit, id = "hearth") { let moved = false; for (const sm of smokes) if (sm.id === id && sm.lit !== lit) { sm.lit = lit; moved = true; } if (moved) world.wake(); }
  let dusk = 0;
  function setDusk(d) { dusk = d; }

  /** Nearby garden bed sign: drawn right on the bed's ground while the visitor stands beside it, and cleared when they step away. */
  const gardenGroup = new THREE.Group(); group.add(gardenGroup);
  let gardenSig = "", gardenTags = [], ants = [];
  const gardenCenters = new Map();
  function clearGarden() {
    while (gardenGroup.children.length) {
      const child = gardenGroup.children.pop();
      child.traverse?.((o) => { o.geometry?.dispose?.(); if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.()); else o.material?.dispose?.(); });
    }
    for (const t of gardenTags) t.tag.remove();
    gardenTags = []; ants = []; gardenCenters.clear(); gardenSig = "";
  }
  function setGarden(obs) {
    if (!obs?.patches?.length) {
      if (gardenSig) { clearGarden(); world.wake(); }
      return;
    }
    const sig = JSON.stringify({ at: obs.at, tick: obs.tick, sign: obs.sign, words: obs.words, p: obs.patches.map((p) => [p.id, p.plants.length, p.seedBank.length, p.carries.length, p.hasAnts]) });
    if (sig === gardenSig) return;
    clearGarden();
    gardenSig = sig;
    const gAt = (x, z) => world.groundAt(x, z);
    const leafGeo = new THREE.ConeGeometry(0.08, 0.12, 5), bloomGeo = new THREE.SphereGeometry(0.036, 8, 6);
    const seedGeo = new THREE.SphereGeometry(0.025, 8, 6), speckGeo = new THREE.SphereGeometry(0.014, 6, 5), podRingGeo = new THREE.RingGeometry(0.055, 0.085, 14);
    const pebbleGeo = new THREE.CylinderGeometry(0.16, 0.19, 0.045, 14), antGeo = new THREE.SphereGeometry(0.03, 7, 6);
    for (const p of obs.patches) {
      const [[x0, z0], [x1, z1]] = p.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, cy = gAt(cx, cz);
      gardenCenters.set(p.id, { x: cx, y: cy, z: cz });
      // Mulched bed mat hugging local terrain so the patch reads cleanly from either end of the path.
      const matGeo = new THREE.PlaneGeometry(w, d, 4, 8);
      matGeo.rotateX(-Math.PI / 2);
      const pos = matGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setY(i, gAt(cx + pos.getX(i), cz + pos.getZ(i)) + 0.035);
      matGeo.computeVertexNormals();
      const soil = new THREE.Mesh(matGeo, new THREE.MeshStandardMaterial({ color: "#3d3023", roughness: 0.96, polygonOffset: true, polygonOffsetFactor: -1 }));
      soil.position.set(cx, 0, cz);
      gardenGroup.add(soil);
      const borderColor = p.hasAnts ? "#e6a446" : p.hasPod ? "#ad82e6" : "#86b872";
      const rimPts = [];
      const edgeSteps = 6;
      for (let i = 0; i < edgeSteps; i++) { const x = x0 + (w * i) / edgeSteps; rimPts.push(new THREE.Vector3(x, gAt(x, z0) + 0.07, z0)); }
      for (let i = 0; i < edgeSteps; i++) { const z = z0 + (d * i) / edgeSteps; rimPts.push(new THREE.Vector3(x1, gAt(x1, z) + 0.07, z)); }
      for (let i = 0; i < edgeSteps; i++) { const x = x1 - (w * i) / edgeSteps; rimPts.push(new THREE.Vector3(x, gAt(x, z1) + 0.07, z1)); }
      for (let i = 0; i < edgeSteps; i++) { const z = z1 - (d * i) / edgeSteps; rimPts.push(new THREE.Vector3(x0, gAt(x0, z) + 0.07, z)); }
      gardenGroup.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(rimPts), new THREE.LineBasicMaterial({ color: borderColor, transparent: true, opacity: 0.88 })));
      // Living plants from the engine's patch snapshot.
      const foliageMat = new THREE.MeshStandardMaterial({ color: "#3f753e", roughness: 0.85 });
      const sproutMat = new THREE.MeshStandardMaterial({ color: "#6ba854", roughness: 0.82 });
      const violetMat = new THREE.MeshStandardMaterial({ color: "#8e5de6", emissive: "#3b1f70", emissiveIntensity: 0.35, roughness: 0.65 });
      const podMat = new THREE.MeshStandardMaterial({ color: "#dfd0f2", roughness: 0.7 });
      for (const pl of p.plants) {
        const py = gAt(pl.x, pl.z) + 0.04, scale = pl.stage === "seedling" ? 0.55 : pl.stage === "dormant" ? 0.65 : 1.05;
        const tuft = new THREE.Mesh(leafGeo, pl.stage === "seedling" ? sproutMat : foliageMat);
        tuft.scale.set(scale * 1.2, scale, scale * 1.2);
        tuft.position.set(pl.x, py + 0.05 * scale, pl.z);
        gardenGroup.add(tuft);
        if (pl.species === "sweet-violet" && (pl.stage === "flowering" || pl.stage === "seeding")) {
          for (let b = 0; b < 3; b++) {
            const ang = b * 2.1 + pl.x * 3, bloom = new THREE.Mesh(bloomGeo, pl.stage === "seeding" && b === 2 ? podMat : violetMat);
            bloom.position.set(pl.x + Math.cos(ang) * 0.06, py + 0.13, pl.z + Math.sin(ang) * 0.06);
            gardenGroup.add(bloom);
          }
        }
      }
      // Dispersed seeds from the engine's seed bank: golden-amber for forager-carried, lavender with scatter rings for pod-flung, subtle tan specks for background wind/animal seed.
      const foragerSeedMat = new THREE.MeshStandardMaterial({ color: "#f6ca6e", emissive: "#784c0e", emissiveIntensity: 0.42, roughness: 0.65 });
      const podSeedMat = new THREE.MeshStandardMaterial({ color: "#dfc4fc", emissive: "#572f8f", emissiveIntensity: 0.45, roughness: 0.6 });
      const plainSeedMat = new THREE.MeshStandardMaterial({ color: "#a8987b", roughness: 0.92 });
      const podRingMat = new THREE.MeshBasicMaterial({ color: "#c598f7", transparent: true, opacity: 0.72, side: THREE.DoubleSide });
      for (const s of p.seedBank) {
        const sy = gAt(s.x, s.z) + 0.05;
        const special = s.origin === "forager" || s.origin === "pod";
        const m = new THREE.Mesh(special ? seedGeo : speckGeo, s.origin === "forager" ? foragerSeedMat : s.origin === "pod" ? podSeedMat : plainSeedMat);
        m.position.set(s.x, sy, s.z);
        gardenGroup.add(m);
        if (s.origin === "pod") {
          const ring = new THREE.Mesh(podRingGeo, podRingMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(s.x, sy - 0.008, s.z);
          gardenGroup.add(ring);
        }
      }
      // Foragers: cool flat pebble, three amber ants wandering around it, and a faint dotted seed trail for recent carries.
      if (p.hasAnts && p.home) {
        const hx = p.home.x, hz = p.home.z, hy = gAt(hx, hz) + 0.055;
        const pebble = new THREE.Mesh(pebbleGeo, new THREE.MeshStandardMaterial({ color: "#9da5ac", roughness: 0.86 }));
        pebble.scale.set(1.25, 1, 0.9);
        pebble.position.set(hx, hy, hz);
        gardenGroup.add(pebble);
        const antMat = new THREE.MeshStandardMaterial({ color: "#e38c26", emissive: "#783e06", emissiveIntensity: 0.45, roughness: 0.5 });
        for (let a = 0; a < 3; a++) {
          const ant = new THREE.Group();
          const thorax = new THREE.Mesh(antGeo, antMat), gaster = new THREE.Mesh(antGeo, antMat);
          gaster.scale.setScalar(0.8); gaster.position.set(-0.036, 0, 0);
          ant.add(thorax, gaster);
          gardenGroup.add(ant);
          ants.push({ obj: ant, hx, hz, radius: 0.24 + a * 0.075, speed: 0.55 + a * 0.18, phase: a * 2.15 });
        }
        const trailMat = new THREE.LineDashedMaterial({ color: "#f6c160", dashSize: 0.11, gapSize: 0.07, transparent: true, opacity: 0.92 });
        for (const c of p.carries) {
          const pts = [];
          for (let i = 0; i <= 8; i++) {
            const k = i / 8, tx = c.from.x + (c.to.x - c.from.x) * k, tz = c.from.z + (c.to.z - c.from.z) * k;
            pts.push(new THREE.Vector3(tx, gAt(tx, tz) + 0.08, tz));
          }
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), trailMat);
          line.computeLineDistances();
          gardenGroup.add(line);
          for (let i = 1; i < pts.length; i += 2) {
            const crumb = new THREE.Mesh(seedGeo, foragerSeedMat);
            crumb.scale.setScalar(0.75);
            crumb.position.copy(pts[i]);
            gardenGroup.add(crumb);
          }
        }
      }
      const tag = document.createElement("button");
      tag.className = "tag garden";
      tag.dataset.gardenPatch = p.id;
      tag.dataset.sign = p.sign;
      tag.textContent = `${cap(p.name)} · ${p.label}`;
      tagsEl.append(tag);
      gardenTags.push({ tag, x: cx, y: cy + 0.95, z: cz });
    }
    world.wake();
  }
  const gardenCenter = (id) => gardenCenters.get(id) ?? null;

  /**
   * The brook's bed under the front footbridge, drawn as the world reads it while the visitor stands on the bridge
   * ("an ordinary way to look down from the bridge in local Built and see the actual leaf cover"). The page is told what a
   * walker could see, in bands (the bed seen or not, and why not; leaves bare, some or deep; shrimp only when thick), so the
   * picture has those bands and no more. Seen: cobble under clear water, with that band's leaves on it. Too dark or too brown:
   * the water alone, dark or brown. No reading: nothing is drawn and the baked water stays as it is. It goes when you step off.
   */
  const brookGroup = new THREE.Group(); group.add(brookGroup);
  let brookSig = "", brookSeen = null, shrimps = [];
  const BROOK_AT = "grounds/front-footbridge", REACH = { from: 1.0, to: 4.6, half: 1.4 };   // metres east of the deck's middle, and across the channel
  function clearBrook() {
    while (brookGroup.children.length) { const c = brookGroup.children.pop(); c.geometry?.dispose?.(); c.material?.map?.dispose?.(); c.material?.dispose?.(); }
    brookSeen = null; shrimps = []; brookSig = "";
  }
  /** A small steady random, so the same reading draws the same bed every time it is read. */
  const rnd = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  function bedPicture(r) {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 768;
    const g = c.getContext("2d"), next = rnd(20261120), drawn = { leaves: 0, shrimp: 0 };
    if (r.bed !== "seen") {                          // the water alone: nothing of the bed is shown or implied
      g.fillStyle = r.why === "brown" ? "#6a5238" : "#0a1216"; g.fillRect(0, 0, c.width, c.height);
      for (let i = 0; i < 60; i++) { g.strokeStyle = r.why === "brown" ? `rgba(150,120,84,${0.1 + 0.2 * next()})` : `rgba(40,58,66,${0.1 + 0.2 * next()})`; g.lineWidth = 2 + 5 * next(); const y = next() * c.height, x = next() * c.width; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + 8 * (next() - 0.5), x + 140, y + 8 * (next() - 0.5), x + 200 + 120 * next(), y); g.stroke(); }
      return { canvas: c, drawn };
    }
    g.fillStyle = "#34332e"; g.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 1900; i++) {                 // cobbles, a hand or two across, lit from the south-west
      const x = next() * c.width, y = next() * c.height, a = 9 + 17 * next(), b = a * (0.62 + 0.3 * next()), t = next() * Math.PI, v = 62 + Math.floor(62 * next()), w = Math.floor(16 * next());
      g.save(); g.translate(x, y); g.rotate(t);
      g.fillStyle = "rgba(20,22,22,0.55)"; g.beginPath(); g.ellipse(2, 3, a, b, 0, 0, 7); g.fill();
      g.fillStyle = `rgb(${v + w},${v + w * 0.4},${v - w})`; g.beginPath(); g.ellipse(0, 0, a, b, 0, 0, 7); g.fill();
      g.fillStyle = "rgba(255,255,250,0.13)"; g.beginPath(); g.ellipse(-a * 0.25, -b * 0.3, a * 0.5, b * 0.38, 0, 0, 7); g.fill();
      g.restore();
    }
    if (r.leaves === "deep") { g.fillStyle = "rgba(58,36,20,0.82)"; g.fillRect(0, 0, c.width, c.height); }   // litter under the litter: no stone shows through
    const leafy = { bare: 0, some: 130, deep: 3400 }[r.leaves] ?? 0, tones = ["#7a4a22", "#8c5a26", "#6a3d1c", "#9a6a2c", "#5c3a20", "#a37a34", "#743f20"];
    for (let i = 0; i < leafy; i++) {                // sodden leaves, each about a hand long; `some` lies caught in drifts, `deep` everywhere
      const drift = r.leaves === "some" ? [0.22, 0.61, 0.83][i % 3] : null;
      const x = drift === null ? next() * c.width : (drift + 0.11 * (next() + next() - 1)) * c.width, y = drift === null ? next() * c.height : ((i * 0.37 + next() * 0.5) % 1) * c.height;
      const l = 30 + 22 * next(), wdt = l * (0.42 + 0.2 * next());
      g.save(); g.translate(x, y); g.rotate(next() * Math.PI * 2);
      g.fillStyle = "rgba(14,12,10,0.35)"; g.beginPath(); g.moveTo(-l / 2 + 2, 3); g.quadraticCurveTo(2, -wdt / 2 + 3, l / 2 + 2, 3); g.quadraticCurveTo(2, wdt / 2 + 3, -l / 2 + 2, 3); g.fill();
      g.fillStyle = tones[Math.floor(next() * tones.length)]; g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(0, -wdt / 2, l / 2, 0); g.quadraticCurveTo(0, wdt / 2, -l / 2, 0); g.fill();
      g.strokeStyle = "rgba(40,24,12,0.55)"; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l / 2, 0); g.stroke();
      g.restore(); drawn.leaves++;
    }
    g.fillStyle = "rgba(30,84,92,0.22)"; g.fillRect(0, 0, c.width, c.height);    // the water over it all
    const fade = g.createLinearGradient(0, 0, c.width, 0);                       // and the far end going back into the stream's own colour
    fade.addColorStop(0, "rgba(31,79,99,0)"); fade.addColorStop(0.72, "rgba(31,79,99,0)"); fade.addColorStop(1, "rgba(31,79,99,0.9)");
    g.fillStyle = fade; g.fillRect(0, 0, c.width, c.height);
    return { canvas: c, drawn };
  }
  function setBrook(r) {
    const here = r && r.at === BROOK_AT && places[BROOK_AT] && "x" in places[BROOK_AT] ? places[BROOK_AT] : null;
    if (!here) { if (brookSig) { clearBrook(); world.wake(); } return; }
    const sig = JSON.stringify([r.bed, r.why ?? null, r.leaves ?? null, r.shrimp ?? null]);
    if (sig === brookSig) return;
    clearBrook(); brookSig = sig;
    // Where the stream's own water lies beside the bridge: the patch is laid on it, cell by cell, and nowhere else.
    // The bake's stream faces downward, so it is found from underneath.
    const water = scene.getObjectByName("MainWatercourseWater"), ray = new THREE.Raycaster(), up = new THREE.Vector3(0, 1, 0);
    const nx = 18, nz = 20, x0 = here.x + REACH.from, x1 = here.x + REACH.to, z0 = here.z - REACH.half, z1 = here.z + REACH.half, ys = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      ray.set(new THREE.Vector3(x0 + ((x1 - x0) * i) / nx, -6, z0 + ((z1 - z0) * j) / nz), up);
      const hit = water ? ray.intersectObject(water, false)[0] : null; ys.push(hit ? hit.point.y : null);
    }
    const pos = [], uv = [], at = (i, j) => ys[j * (nx + 1) + i];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]; if (q.some(([a, b]) => at(a, b) === null)) continue;
      for (const k of [0, 3, 1, 1, 3, 2]) { const [a, b] = q[k]; pos.push(x0 + ((x1 - x0) * a) / nx, at(a, b) + 0.02, z0 + ((z1 - z0) * b) / nz); uv.push(a / nx, b / nz); }
    }
    if (!pos.length) { world.wake(); return; }       // this bake has no stream here to lay it on: the words still tell it
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals();
    const pic = bedPicture(r), map = new THREE.CanvasTexture(pic.canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const bed = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, roughness: r.bed === "seen" ? 0.32 : 0.14, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }));
    bed.renderOrder = 3; brookGroup.add(bed);
    const ok = ys.filter((y) => y !== null), level = ok.reduce((a, y) => a + y, 0) / ok.length, cx = (x0 + x1) / 2 - 0.5;
    if (r.bed === "seen" && r.shrimp === "thick") {  // "small grey shapes flick across the open cobble": a few, moving, where the picture is clear
      const speck = new THREE.SphereGeometry(0.009, 5, 4), grey = new THREE.MeshStandardMaterial({ color: "#9aa3a1", roughness: 0.8 }), next = rnd(77);
      for (let i = 0; i < 26; i++) { const m = new THREE.Mesh(speck, grey); m.scale.set(1.9, 0.5, 0.8); brookGroup.add(m); shrimps.push({ obj: m, x: x0 + 0.2 + next() * (x1 - x0 - 1.2), z: here.z + (next() - 0.5) * 1.6, y: level + 0.035, phase: next() * 20, pace: 0.5 + next() }); }
    }
    brookSeen = { eye: { x: here.x + 0.75, y: level + 1.9, z: here.z }, target: { x: cx, y: level, z: here.z }, bed: r.bed, why: r.why ?? null, leaves: r.leaves ?? null, shrimp: r.shrimp ?? null, cells: pos.length / 18, drawn: { ...pic.drawn, shrimp: shrimps.length }, level };
    world.wake();
  }
  /** Where to stand and where to look, to see the bed over the rail; null when nothing is drawn. */
  const brookView = () => brookSeen;

  const PANES = ["#f2a93b", "#58c26b", "#7a7df5", "#2fbdb0", "#ee93a8"].map((c) => new THREE.Color(c));
  let lampSprite = null;
  function addLamp(key, up = 27) {
    const s = places[key]; if (!s || !("x" in s)) return;
    lampSprite = sprite("#ffffff", 46, 0.9, 6); lampSprite.position.set(s.x, world.groundAt(s.x, s.z) + up, s.z); group.add(lampSprite);
  }
  /** Smoke from a chimney: a handful of soft puffs that rise, widen, lean with the air and thin away, over and over. */
  const puff = softPuff(), smokeColor = new THREE.Color();
  const smokes = []; let smokeWas = null;         // the page's clock at the last draw, so the smoke comes and goes by seconds, not by frames
  function addSmoke(id, x, z, strength = 1, atLeast = 0) {
    const puffs = [];
    for (let i = 0; i < 18; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: SMOKE_DAY, transparent: true, opacity: 0, depthWrite: false, fog: false, rotation: i * 2.399 }));
      s.renderOrder = 3; group.add(s); puffs.push(s);
    }
    const sm = { id, x, y: null, z, puffs, strength, wobble: Math.random() * 6, lit: false, on: 0, show: 1 }; smokes.push(sm);
    // How high the stack is gets read in idle moments, and the smoke waits for it: read as the page opened, it held the page half a second.
    const box = new THREE.Box3(new THREE.Vector3(x - 0.8, -1e4, z - 0.8), new THREE.Vector3(x + 0.8, 80, z + 0.8));
    idle(function look(d) {
      if (world.footAhead && !world.footAhead(box, () => d.timeRemaining() > 4, "grounds")) return idle(look);
      let y = atLeast;                             // a flue is hollow, so take the highest thing close by: the rim of the stack
      for (let dx = -0.8; dx <= 0.8; dx += 0.4) for (let dz = -0.8; dz <= 0.8; dz += 0.4) y = Math.max(y, world.roofAt(x + dx, z + dz));
      sm.y = y; world.wake();
    });
  }

  /** What the stage lays over the picture: its header (the name, the sky line, the buttons).
   *  A flag gives way to these rather than sitting on their words (at about 1280 wide "The hammock" ran into "Jo (you)
   *  The Commons"). Read once a frame, before any tag moves. */
  const OVER = ":scope > header";
  function overBoxes() {
    const s = tagsEl.getBoundingClientRect(), out = [];
    for (const e of tagsEl.parentElement?.querySelectorAll(OVER) ?? []) {
      const h = e.getBoundingClientRect(); if (!h.width || !h.height) continue;
      out.push({ l: h.left - s.left - 6, t: h.top - s.top - 6, r: h.right - s.left + 6, b: h.bottom - s.top + 6 });
    }
    return out;
  }
  /** Whether a dressed figure's breathing could be seen: on the page, and near enough to stand taller than a thumbnail (48 px). From
   *  the person's usual height a figure is about 18 px, its breath a pixel or two, and six sleepers held the page at 80 ms for it unseen
   *  (the rule said "in view" and read only whether the figure was switched on). */
  const breathAt = new THREE.Vector3();
  function breathingShows(p, W, H) {
    if (!p.body.figure || !p.body.root.visible) return false;
    p.body.root.getWorldPosition(breathAt);
    const q = world.project(breathAt.x, breathAt.y, breathAt.z), cam = world.camera;
    if (!q.front || q.x < -40 || q.x > W + 40 || q.y < -40 || q.y > H + 120) return false;
    return (H * 1.7) / (2 * cam.position.distanceTo(breathAt) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) >= 48;
  }
  let lifeWas = null;
  function update(t) {
    const W = tagsEl.clientWidth, H = tagsEl.clientHeight, taken = [], over = overBoxes(), small = document.body.classList.contains("talk-first");   // small: one name shows at a time, so none makes room for another
    // The room is clickable even while somebody walks. A moving name could cross the armchair
    // between pointing and pressing. Project the same marks as the picker, reserving their centres.
    const occupied = [...over];
    if (targets.length) {
      for (const mark of targets) {
        const q = world.project(mark.x, mark.y, mark.z);
        if (q.front && q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H)
          occupied.push({ l: q.x - 12, r: q.x + 12, t: q.y - 12, b: q.y + 12 });
      }
      // Read the names together before writing positions. A hidden name has no width yet.
      for (const p of people) {
        p.labelW = p.tag.offsetWidth || Math.max(90, p.tag.textContent.length * 11 + 28);
        p.labelH = p.tag.offsetHeight || 25;
      }
    }
    const dt = Math.min(0.5, Math.max(0, t - (lifeWas ?? t))); lifeWas = t;   // a slow page still walks someone there in about the time it takes
    const laid = new Map();   // the chairs that go back, and how far each one's sitter has gone with it
    for (const p of people) {
      p.body.setDusk(dusk); p.body.setEye(world.camera.position); if (p.body.idle(t, dt)) world.wake();
      if (p.rest?.seat?.lean && !p.body.moving) laid.set(p.key, p.body.laid);
      const breath = p.w.asleep ? 0.5 + 0.1 * Math.sin(t * 0.5 + p.phase) : 1 + 0.12 * Math.sin(t * 1.3 + p.phase);
      const near = focus && p.w.at.room === focus;   // looking into their room, the name sits by the person; from outside it rides above the roof
      // From your own chair a wall is a wall. The lights, lines and names are drawn over everything so the overview can find people
      // from the garden; from the sofa they hung three white lamps in the living room, for three people elsewhere.
      const walled = !!unseen && !near;
      p.glow.material.opacity = near ? 0 : (p.w.asleep ? 0.1 : 0.2 + 0.3 * dusk) * breath; p.core.scale.setScalar((p.quiet ? 0.45 : near ? 0.9 : p.w.asleep ? 1.2 : 1.9) * breath); p.white.scale.setScalar(p.quiet ? 0.2 : near ? 0.4 : p.w.asleep ? 0.5 : 0.95);
      // The line up to a name: on the small picture, where one name shows at a time, only that person's.
      p.beam.visible = !near && !walled && !p.quiet && (!small || p.tag.hasAttribute("data-called"));
      // Lights within three metres of each other lie on one another from here, and add up to white: they share one light's brightness.
      const spotNow = p.body.root.position, beside = near || p.quiet ? 1 : people.reduce((n, o) => n + (o === p || o.body.root.position.distanceTo(spotNow) < 3 ? 1 : 0), 0);
      p.core.material.opacity = 1 / beside; p.white.material.opacity = 0.9 / beside;
      // Looking into their room, someone who has a figure on is seen as themselves: their light, a glow two metres wide up close,
      // steps aside (as when several sit at the kitchen table). From across the house the light still finds them.
      p.core.visible = p.white.visible = !walled && !((near || p.inScene) && p.body.figure);   // in a room's own scene, the same
      const at = p.body.root.position;
      const q = near && unseen ? nameFromSeat(world.project, p.body, p.rest?.posture)
        : world.project(at.x, at.y + (near ? p.body.height + 1 : p.lift), at.z);
      let y = q.y - 6;
      const far = world.view.dist > 420 && !p.outside;   // from far off, everyone indoors is one count on the Home flag
      const me_ = p.w.name === unseen;
      // Walking by someone, you'd have their face for the whole picture, and then the inside of it: nobody stands in your way closer than an
      // arm bent. The next seat on the sofa is further off than that, and a sleeper at your feet is under your eyes, not in front of them.
      const inMyFace = !!unseen && !me_ && p.rest?.posture !== "lie" && Math.hypot(p.body.root.position.x - world.eye.at.x, p.body.root.position.z - world.eye.at.z) < 0.55;
      p.body.root.visible = !me_ && !inMyFace;
      const on = !far && !walled && !me_ && q.front && q.x > -40 && q.x < W + 40 && y > -20 && y < H + 20;
      if (on && targets.length && (!small || p.tag.hasAttribute("data-called"))) {
        y = clearName(q.x, y, p.labelW, p.labelH, occupied, H);
      } else if (!small) {
        for (const o of taken) if (Math.abs(o.x - q.x) < 90 && Math.abs(o.y - y) < 24) y = o.y - 25;
      }
      if (!targets.length || (on && y !== null)) taken.push({ x: q.x, y });
      p.beam.visible = p.beam.visible && !far && !me_; if (me_ || walled) p.glow.material.opacity = 0;
      p.tag.style.display = on && y !== null ? "" : "none";
      if (on && y !== null) p.tag.style.transform = `translate(-50%, -100%) translate(${q.x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    world.setLaid?.(laid, dt);
    const nameable = showNames && !focus && world.view.dist < 230;
    for (const n of names) {
      let on = nameable; const q = on ? world.project(n.x, n.y, n.z) : null;
      // A name gives way when it would sit on another. One that is showing holds on a little longer than a hidden one needs to come
      // back, so two names brushing past each other while the view turns don't flicker; and it fades, where it used to blink.
      const inView = on && q.front && q.x > 20 && q.x < W - 20 && q.y > 90 && q.y < H - 50, slack = n.on ? -5 : 5;
      on = inView && !taken.some((o) => Math.abs(o.x - q.x) < (o.w ?? 90) / 2 + n.w / 2 + 4 + slack && Math.abs(o.y - q.y) < 22 + slack);
      n.on = on;
      n.tag.style.display = inView ? "" : "none"; n.tag.classList.toggle("off", !on);
      if (on) taken.push({ x: q.x, y: q.y, w: n.w });
      if (inView) n.tag.style.transform = `translate(-50%, -50%) translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    }
    const since = Math.min(0.25, Math.max(0, t - (smokeWas ?? t))), wn = world.wind.now, carried = leanOf(wn.speed); smokeWas = t;
    smokeColor.copy(SMOKE_DAY).lerp(SMOKE_EVENING, dusk);
    // With the roof off a room, the stack beside it is cut away as well, and its smoke stood in the room as a white cone from nowhere
    //. From a chair the roof is on, and the smoke is outside over it.
    const open = focus && !unseen ? rooms.find((q) => q.id === focus) : null;
    const roofless = (sm) => !!open && Math.hypot(Math.max(open.x - sm.x, 0, sm.x - open.x - open.w), Math.max(open.z - sm.z, 0, sm.z - open.z - open.d)) < 3;
    for (const sm of smokes) { if (sm.y === null) continue; sm.show += ((roofless(sm) ? 0 : 1) - sm.show) * Math.min(1, since * 4.5); sm.on += ((sm.lit ? 1 : 0) - sm.on) * (1 - Math.exp(-since / 4)); sm.puffs.forEach((s, i) => {
      const k = (t / 13 + i / sm.puffs.length) % 1, sway = Math.sin(t * 0.35 + k * 7 + sm.wobble) * 0.9 * k;
      // each puff rides the air it rose into: one that left the stack in a gust is carried further than the one behind it
      const lean = carried && leanOf(world.wind.at(sm.x + k * k * wn.dx * carried, sm.z + k * k * wn.dz * carried).speed);
      // with no wind to carry it, it still drifts a little to one side and curls, as smoke does on a still evening
      const idle = carried ? 0 : 2.6 * k * k;
      s.position.set(sm.x + k * k * wn.dx * lean + sway + idle, sm.y + 0.2 + k * (8.5 - Math.min(5, lean * 0.3)), sm.z + k * k * wn.dz * lean + Math.cos(t * 0.27 + k * 9 + i) * 0.45 * k + idle * 0.35);
      s.scale.setScalar((0.9 + k * 3.8) * (0.8 + 0.4 * sm.strength));
      s.material.color.copy(smokeColor); s.material.rotation = i * 2.399 + t * 0.12 * (i % 2 ? 1 : -1);
      s.material.opacity = 0.72 * sm.on * sm.show * sm.strength * Math.min(1, k * 14) * (1 - k) ** 1.5;
      s.visible = s.material.opacity > 0.002;     // a puff nobody could see is not drawn: a cold chimney's 18 were drawn every frame, unseen
    }); }
    if (lampSprite) { const k = (t / 3) % 5, i = Math.floor(k); lampSprite.material.color.copy(PANES[i]).lerp(PANES[(i + 1) % 5], Math.max(0, (k - i) * 4 - 3)); lampSprite.scale.setScalar(40 + 14 * dusk + 6 * Math.sin(t * 2.1)); lampSprite.material.opacity = 0.55 + 0.4 * dusk; }
    for (const a of ants) {
      const ang = t * a.speed + a.phase, ax = a.hx + Math.cos(ang) * a.radius, az = a.hz + Math.sin(ang * 1.15) * a.radius * 0.82;
      a.obj.position.set(ax, world.groundAt(ax, az) + 0.065, az);
      a.obj.rotation.y = Math.atan2(Math.sin(ang), Math.cos(ang * 1.15));
    }
    for (const s of shrimps) {                    // a dart, a stop, a dart: each along its own short line
      const k = (t * s.pace + s.phase) % 4, d = k < 0.35 ? k / 0.35 : 1, lap = Math.floor((t * s.pace + s.phase) / 4);
      const a = (lap * 2.399) % 6.283, b = ((lap + 1) * 2.399) % 6.283;
      s.obj.position.set(s.x + 0.22 * (Math.cos(a) + (Math.cos(b) - Math.cos(a)) * d), s.y, s.z + 0.22 * (Math.sin(a) + (Math.sin(b) - Math.sin(a)) * d));
      s.obj.rotation.y = -Math.atan2(Math.sin(b) - Math.sin(a), Math.cos(b) - Math.cos(a));
    }
    for (const g of gardenTags) {
      const q = world.project(g.x, g.y, g.z), on = !unseen && world.view.dist < 160 && q.front && q.x > 0 && q.x < W && q.y > 0 && q.y < H;
      g.tag.style.display = on ? "" : "none";
      if (on) g.tag.style.transform = `translate(-50%, -100%) translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    }
    world.idleGap = smokes.some((sm) => sm.lit) || ants.length > 0 || shrimps.length > 0 || (lampSprite && world.view.dist > 400)
      || people.some((p) => breathingShows(p, W, H)) ? 80 : 125;   // rest more when nothing is drifting; a dressed figure breathes at 80
    for (const f of flags) {
      const d = world.view.dist, q = world.project(f.x, f.y, f.z), half = (f.tag.textContent.length * 7.2 + 24) / 2;
      const underHead = over.some((o) => q.x + half > o.l && q.x - half < o.r && q.y > o.t && q.y - 26 < o.b);
      const on = !unseen && q.front && q.x > 0 && q.x < W && q.y > 0 && q.y < H && !underHead && (f.far ? d > 420 : f.room === "grounds" ? d < 420 : true);
      f.tag.style.display = on ? "" : "none";
      if (f.far) { const n = people.filter((p) => !p.outside).length, text = n ? `Home · ${n} in` : "Home"; if (f.tag.textContent !== text) f.tag.textContent = text; }
      if (on) f.tag.style.transform = `translate(-50%, -100%) translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    }
  }
  return { setPeople, setSpeaking, setUnseen, setWithin, eyeOf, setAvatar, getFigures: () => figures, onFigures, bodyOf: (name) => bodies.get(name)?.body ?? null, setPlaces, setFocus, setFire, setTheatre, setAir, setGarden, gardenCenter, setBrook, brookView, addLamp, setNames, setDusk, addSmoke, update, spotOf };
}
