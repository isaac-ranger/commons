// The keepers' own rooms, from inside. A river, a lookout, a scaffold, a trailhead, an observatory and After Rain are worlds of their own,
// parked kilometres from the house (home/README.md). On the plan each is a plain box with a few light pieces in it, so that it isn't empty
// from above, and seen from inside that box a room that's all view would have four blank
// walls. Here your body is stood in the real one, and your eyes with it.
//
// Where each place is, and which way it looks, is what its keeper chose for the visitors' page (approach-frames.json, "pocket"): the frame's
// camera is where you stand. What's under your feet, who fits beside whom, and which steps can be walked, the page reads off the room itself.
// A place its keeper hasn't chosen an eye for yet is still in the room: you stand beside the nearest place that has one, looking its way.
// A place to sit says where in the same frame: "seats", as in a walk file ({ at: [x, z], face, h, top }), but measured in the room's own scene,
// because the walk file's are on the plan, and what stands in the box there isn't the thing itself (the lookout's stool is 9 cm higher).
import * as THREE from "three";
import { frontOf } from "./route.js";

const EYE = 1.6, STEP = 0.4;
const DOWN = new THREE.Vector3(0, -1, 0);

export async function readParked(world, url = new URL("./approach-frames.json", import.meta.url)) {
  return parkedFrom(world, await (await fetch(url, { cache: "no-cache" })).json());
}

/** The visitor's page has already loaded this file to choose its views. */
export function parkedFrom(world, file) {
  const frames = new Map(), rooms = new Map();   // "lookout/stool" → its eye; "lookout" → "World_lookout"
  for (const list of Object.values(file)) {
    if (!list || typeof list !== "object") continue;
    for (const [key, v] of Object.entries(list)) {
      if (!v?.pocket || !Array.isArray(v.target) || !Number.isFinite(v.az)) continue;
      const room = key.split("/")[0], el = v.el ?? 0, c = Math.cos(el) * v.dist;
      if (rooms.has(room) && rooms.get(room) !== v.pocket) continue;
      frames.set(key, { x: v.target[0] + Math.sin(v.az) * c, y: v.target[1] + Math.sin(el) * v.dist, z: v.target[2] - Math.cos(v.az) * c, az: v.az, tilt: -el, seats: seatsIn(v), sleepers: sleepersIn(v), dozes: v.dozes === true, floor: Number.isFinite(v.floor) ? v.floor : null, stands: standsIn(v) });
      rooms.set(room, v.pocket);
    }
  }
  // A scene is one room's. The ridge's cab door borrows an eye in the lookout's, but the ridge itself is out on the land, and stays there.
  const eyes = (room) => [...frames.keys()].filter((key) => key.startsWith(room + "/")).length;
  for (const [room, pocket] of [...rooms]) if ([...rooms].some(([o, p]) => o !== room && p === pocket && eyes(o) > eyes(room))) rooms.delete(room);
  return { rooms, frames, open: (room, places) => openRoom(world, rooms.get(room), room, frames, places) };
}

const seatsIn = (v) => (Array.isArray(v.seats) ? v.seats : []).filter((s) => Array.isArray(s?.at) && s.at.length === 2 && [...s.at, s.face, s.h].every(Number.isFinite));

const standsIn = (v) => (Array.isArray(v.stands) ? v.stands : []).filter((s) => Array.isArray(s) && s.length === 2 && s.every(Number.isFinite));

// A standing mark leaves room for a pair of feet. To lie down, a keeper can give long
// stretches of open floor in the order to use them. Face points towards the boots.
const sleepersIn = (v) => (Array.isArray(v.sleepers) ? v.sleepers : []).filter((s) => Array.isArray(s?.at) && s.at.length === 2 && [...s.at, s.face].every(Number.isFinite));

/** One of those rooms, once it stands in the scene; null while it doesn't. */
function openRoom(world, pocket, room, frames, places) {
  const root = pocket && world.hasPocket(pocket) && world.scene.getObjectByName(pocket); if (!root) return null;
  const mine = [...frames].filter(([key]) => key.startsWith(room + "/"));
  // Rays are only thrown at what stands near where people do: a trailhead's far trees are millions of triangles nobody can bump into.
  const near = new THREE.Box3(); for (const [, f] of mine) near.expandByPoint(new THREE.Vector3(f.x, f.y, f.z));
  near.expandByScalar(4);
  const solid = [], box = new THREE.Box3(); root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isMesh && !o.isSprite && box.setFromObject(o).intersectsBox(near)) solid.push(o); });
  const ray = new THREE.Raycaster(), at = new THREE.Vector3(), to = new THREE.Vector3();
  const first = (reach) => { ray.near = 0; ray.far = reach; return ray.intersectObjects(solid, false)[0] ?? null; };
  /** The floor under a point: the first thing below knee height over where feet would be. */
  const under = (x, y, z) => { ray.set(at.set(x, y, z), DOWN); const h = first(2.6); return h ? h.point.y : null; };
  const floorUnder = (x, eye, z) => under(x, eye - EYE + 0.55, z);
  /** Nothing in the way between two people-sized points: at the shin and at the chest. */
  function clear(a, b) {
    for (const h of [0.35, 1.15]) {
      at.set(a.x, a.y + h, a.z); to.set(b.x - a.x, b.y - a.y, b.z - a.z); const l = to.length(); if (l < 0.01) continue;
      ray.set(at, to.multiplyScalar(1 / l)); if (first(l + 0.2)) return false;
    }
    return true;
  }
  /** The place whose eye serves at `key`: its own, or the nearest on the plan, in this room, that has one. */
  const lent = new Map();
  function eyeFor(key) {
    if (frames.has(key)) return key;
    if (!lent.has(key)) {
      const p = places[key], far = (k) => { const d = Math.hypot(places[k]?.x - p?.x, places[k]?.z - p?.z); return Number.isFinite(d) ? d : Infinity; };
      lent.set(key, key.startsWith(room + "/") ? mine.map(([k]) => k).reduce((a, b) => (far(b) < far(a) ? b : a)) : null);
    }
    return lent.get(key);
  }
  const feet = new Map(), spots = new Map();   // key → the place itself; key → that, then room for whoever else comes. Each worked out once, when asked
  function footOf(key) {
    // A keeper may choose an eye lower than a standing one (the trees' is under a metre up): then the floor is what's under the eye itself.
    // Over a deep seat what's under the eye is the cushion, and its height would be counted twice: there the frame says where the floor is.
    if (!feet.has(key)) { const f = frames.get(key); feet.set(key, { x: f.x, y: f.floor ?? floorUnder(f.x, f.y, f.z) ?? under(f.x, f.y, f.z) ?? f.y - EYE, z: f.z }); }
    return feet.get(key);
  }
  function standsAt(key) {
    if (spots.has(key)) return spots.get(key);
    const f = frames.get(key), me = footOf(key), y = me?.y, list = [me];
    // Where a keeper has said it: for whoever's come to a seat and can't sit, out of the way of what everybody's looking at.
    if (f.stands.length) { list.push(...f.stands.map(([x, z]) => ({ x, y, z }))); spots.set(key, list); return list; }
    const fx = -Math.sin(f.az), fz = Math.cos(f.az);   // the way this place looks; to its right is (-fz, fx)
    const offsets = [[1.6, 0.8], [1.6, -0.8], [2.3, 0.5], [2.3, -0.5], [0.8, 1.2], [0.8, -1.2], [0, 1], [0, -1], [-0.8, 0.8], [-0.8, -0.8], [-1.1, 0]];
    // At a window most of the points ahead are out through the glass. Try the room behind the viewer, too.
    if (f.seats.length) offsets.push([-2, 0.62], [-2, -0.55], [-2.6, 1.25], [-2.6, -1.25], [-2.8, 0]);
    for (const [ahead, side] of offsets) {
      const x = f.x + fx * ahead - fz * side, z = f.z + fz * ahead + fx * side, fl = floorUnder(x, y + EYE, z);
      if (fl === null || Math.abs(fl - y) > STEP || list.some((q) => Math.hypot(q.x - x, q.z - z) < 0.7)) continue;
      const p = { x, y: fl, z }; if (clear(me, p)) list.push(p);
    }
    spots.set(key, list); return list;
  }
  /** On foot from one place to the next, over whatever is underfoot, or null where the straight way goes through something or over nothing. */
  function walk(from, end) {
    // A seat is come to from its front and left by it: the last step is sitting down, and the stool is no wall to it.
    const up = seatUnder(from), down = seatUnder(end), a = up ? frontOf(up) : from, b = down ? frontOf(down) : end;
    if (up) a.y = from.y; if (down) b.y = end.y;
    if (up && up === down) return [new THREE.Vector3(end.x, end.y, end.z)];
    const way = onFoot(a, b); if (!way) return null;
    return [...(up ? [new THREE.Vector3(a.x, a.y, a.z)] : []), ...way, ...(down ? [new THREE.Vector3(end.x, end.y, end.z)] : [])];
  }
  const seatUnder = (q) => mine.flatMap(([, f]) => f.seats).find((s) => Math.hypot(s.at[0] - q.x, s.at[1] - q.z) < 0.05) ?? null;
  function onFoot(from, end) {
    const n = Math.max(1, Math.ceil(Math.hypot(end.x - from.x, end.z - from.z) / 0.5)), pts = [];
    let last = from;
    for (let i = 1; i <= n; i++) {
      const k = i / n, x = from.x + (end.x - from.x) * k, z = from.z + (end.z - from.z) * k;
      const y = i === n ? end.y : floorUnder(x, last.y + EYE, z); if (y === null || Math.abs(y - last.y) > STEP) return null;
      const p = new THREE.Vector3(x, y, z); if (!clear(last, p)) return null;
      pts.push(p); last = p;
    }
    return pts;
  }
  // Read each strip of floor only once. The seated eye may be over a rug or raised
  // platform, so take the height at the sleeper's own mark. Keep standing feet clear.
  const beds = new Map();
  function floorFor(key, taken, index) {
    if (!beds.has(key)) {
      const ground = footOf(key).y;
      beds.set(key, frames.get(key).sleepers.flatMap(({ at: [x, z], face }) => {
        const y = floorUnder(x, ground + EYE, z);
        return y === null || Math.abs(y - ground) > STEP ? [] : [{ x, z, y, face: THREE.MathUtils.degToRad(face) }];
      }));
    }
    const clear = beds.get(key).filter(s => !taken.some(p => {
      const ux = Math.sin(s.face), uz = Math.cos(s.face);
      const a = Math.max(-0.9, Math.min(1.1, (p.x - s.x) * ux + (p.z - s.z) * uz));
      return Math.hypot(p.x - s.x - a * ux, p.z - s.z - a * uz) < 0.63;
    }));
    return clear[index];
  }
  const here = {};   // the room's places as the pointer and the names need them: where they really are
  const beside = (key, k) => {
    if (!k) return footOf(key);
    const list = standsAt(key);
    // Keep the first seat free of standing figures even when the list wraps.
    if (frames.get(key).seats.length && list.length > 1) return list[1 + (k - 1) % (list.length - 1)];
    return list[k % list.length];
  };
  for (const key of Object.keys(places)) if (key.startsWith(room + "/")) {
    const { seats, stands, ...rest } = places[key], s = beside(eyeFor(key), frames.has(key) ? 0 : 1), sit = frames.get(key)?.seats ?? [];
    here[key] = { ...rest, x: s.x, y: s.y, z: s.z, outside: undefined, ...(sit.length ? { seats: sit } : {}) };
  }
  return {
    room, pocket, places: here,
    /** Where `w` is. At a place to sit the seats go to awake sitters first.
     *  The fourth entry is the seat, or for a sleeper a spot and a direction on the floor. Where a place says it `dozes`, somebody
     *  who falls asleep in a chair stays in it: they're still a sitter, after those who are awake. */
    standAt(w, walkers, me, canSit = () => true) {
      const own = `${w.at.room}/${w.at.place}`, key = w.at.room === room ? eyeFor(own) : null; if (!key) return null;
      const lentTo = (o) => !frames.has(`${o.at.room}/${o.at.place}`);
      const same = walkers.filter((o) => o.at?.room === room && eyeFor(`${room}/${o.at.place}`) === key)
        .sort((a, b) => lentTo(a) - lentTo(b) || (a.name === me ? -1 : b.name === me ? 1 : a.name < b.name ? -1 : 1));
      const { seats, dozes } = frames.get(key), able = same.filter((o) => !lentTo(o) && (dozes || !o.asleep) && canSit(o.name));
      // With more people than chairs, whoever's awake sits. Whoever does sit keeps the order they came in with, so nobody changes cushions because somebody nodded off.
      const chosen = new Set([...able.filter((o) => !o.asleep), ...able.filter((o) => o.asleep)].slice(0, seats.length)), sitters = able.filter((o) => chosen.has(o));
      const sat = sitters.findIndex((o) => o.name === w.name);
      if (sat >= 0) { const { at: [x, z], face, h, top, lean } = seats[sat]; return [x, z, footOf(key).y, { x, z, face: THREE.MathUtils.degToRad(face), h, top, lean }]; }
      const up = same.filter((o) => !sitters.includes(o));
      if (frames.get(key).sleepers.length) {
        // Give people standing here stable marks first, even if the sleeper sorts before them.
        up.sort((a, b) => Number(!!a.asleep) - Number(!!b.asleep));
        if (w.asleep) {
          const first = up.findIndex(o => o.asleep), index = up.findIndex(o => o.name === w.name) - first;
          const taken = up.slice(0, first).map((o, i) => beside(key, i + 1));
          for (const other of walkers) {
            if (other.at?.room !== room) continue;
            const there = eyeFor(`${room}/${other.at.place}`);
            if (there && there !== key) taken.push(footOf(there));
          }
          const spot = floorFor(key, taken, index);
          if (spot) return [spot.x, spot.z, spot.y, spot];
        }
      }
      const s = beside(key, up.findIndex((o) => o.name === w.name) + (seats.length || lentTo(up[0] ?? w) ? 1 : 0));
      return [s.x, s.z, s.y];
    },
    /** Count the camera as a sitter, without ever drawing the visitor in their own view. */
    besideVisitor(at, me, others, canSit = () => true) {
      const group = [{ at, name: me }, ...others];
      return w => this.standAt(w, group, me, name => name === me || canSit(name));
    },
    walk,
    /** The eye its keeper chose there, over the floor it stands on. */
    eyeAt(at) { const key = at.room === room ? eyeFor(`${room}/${at.place}`) : null, f = key && frames.get(key); return f ? { up: f.y - footOf(key).y, az: f.az, tilt: f.tilt } : null; },
    solid: solid.length,
  };
}
