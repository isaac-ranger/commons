// The line a body walks from one place to the next (clipping sweep: Jo's torso went through a
// garage cabinet, the Stair's central divider and the guest room's open door, each on a straight line between two right spots).
// Pure, with no page in it, so the page (life.js) and the sweep's probe walk the same line.
//
// Three things bend the straight line:
//   - a way's own bends: a place's walk file may say, for a way out of it, the points to pass on the way, in order
//     (`"bends": { "<the way's target as written>": [[x, z], [x, z, y]] }`, metres on the plan; y only where the height
//     isn't the floor you're on or the land, as on a flight of stairs). Walked the other way, they're taken in reverse;
//   - a seat is come to from its front and left by it: SEAT_FRONT in front of where the sitter faces, never through the chair
//     (the last step, into the seat, is sitting down, and says so: `sit: true`), unless its row says where `from`: at a table, the front is the table;
//   - out of doors, on the land, the feet stay on it: the line is walked in steps of LAND_STEP, each at the land's height
//     there (a deck over the land counts as the land, as standAt reads it, and the deck you're on wins over the water under
//     it), so nobody walks through a bank, floats over a hollow, or drops off a bridge into the stream.
//   - on every leg, indoors and out, what the line would go into is stepped onto instead: a threshold, a platform's edge, a stair's
//     tread, a stone's bevel. `along(a, b)` says where a foot's line from a to b meets something drawn, and the footing is read
//     along it besides; the walker rises at the front of what is there to the height on it and goes on from it (the arcade's
//     platform, the ridge stair's treads, the theatre's tiers: 44 lines the sweep's probe found under a face, and the theatre
//     stone's bevel).
// A way whose bends are "cut" goes where no body can be watched going (a hatch, a ladder the house has no rungs for): the page
// leaves and arrives, as it does for a way it didn't see.
export const SEAT_FRONT = 0.7, LAND_STEP = 0.5, EDGE = 0.05;
// Stepping onto what the line meets: a rise of more than TOE and no more than RISE (a stair's tread, not a table or a wall), read
// PAST the meeting, its front sought back from BACK before it; the footing read every SAMPLE along the line besides.
export const TOE = 0.004, SAMPLE_TOE = 0.015, RISE = 0.35, BACK = 0.01, PAST = 0.02, SAMPLE = 0.25, DROP = 0.05;
// SAMPLE_TOE: a reading along the line rises for no less than 1.5 cm (a rug's 1 to 2 cm cost the library half a second a walk);
// where the line meets something, 4 mm (1.49 cm under the theatre stone's tread at 15, 2 mm readback).

/** A seat's front, where a sitter stands before sitting: seat.at [x, z], seat.face in degrees (0 toward +z, 90 toward +x). */
export function frontOf(seat) {
  const f = (seat.face * Math.PI) / 180;
  if (seat.from) return { x: seat.from[0], z: seat.from[1] };   // there's a table in front of it: its row says which side you come in
  return { x: seat.at[0] + Math.sin(f) * SEAT_FRONT, z: seat.at[1] + Math.cos(f) * SEAT_FRONT };
}

/** The seat of `key` that a body standing at (x, z) is in, if any (within 5 cm of its middle). */
export function seatAt(places, key, x, z) {
  return (places[key]?.seats ?? []).find((s) => Math.hypot(s.at[0] - x, s.at[1] - z) < 0.05) ?? null;
}

/** Whether the way between two places is a cut (its bends say "cut", from either end). */
export function isCut(places, from, to) {
  const short = (a, b) => (a.split("/")[0] === b.split("/")[0] ? b.split("/")[1] : b);
  const a = places[from]?.bends, b = places[to]?.bends;
  return [a?.[to], a?.[short(from, to)], b?.[from], b?.[short(to, from)]].includes("cut");
}

/** A way's bends from `from` to `to` (both "room/place"), in walking order; [] when it has none. */
export function bendsOf(places, from, to) {
  const short = (a, b) => (a.split("/")[0] === b.split("/")[0] ? b.split("/")[1] : b);   // a way names a place in its own room by id
  const mine = places[from]?.bends, back = places[to]?.bends;
  const fwd = mine?.[to] ?? mine?.[short(from, to)];
  if (Array.isArray(fwd)) return fwd;
  const rev = back?.[from] ?? back?.[short(to, from)];
  return Array.isArray(rev) ? [...rev].reverse() : [];
}

/** Whether a place stands on the land (outdoors, with no authored height). */
export const onLand = (places, key) => { const s = places[key]; return !!s && !!s.outside && !("y" in s); };

/**
 * The points to walk, after the body's own position: `start` {x, y, z} where it is now, `keys` the places it passes in order
 * (the place it's at first, the place it's going last), `stops` {x, y, z} the point it stands at in each of those after the first
 * (a seat's middle, a standing spot, or the place's spot), and `ground(x, z)` the height of the land there, or null when
 * the caller only wants the line's shape (the probe fills it in). Each point says `land: true` when its height is the land's.
 */
export function routeOf({ places, keys, start, stops, ground = () => null, along = null, middle = ground }) {
  const pts = [];
  // The points between q and p that keep the feet over what the straight line would go into: at each meeting along it, the height
  // just past it, read near the line's own height there; the rise is taken at the front of what is there, and the walk goes on
  // from the top. A meeting with nothing to stand on over the line (a post, a stem) or too high to step onto (a wall, a table) is
  // left to the line: the body's own check is the probe's, not this.
  const seated = new WeakSet();   // getting up from a seat or sitting down into one: the legs go where the chair is, nothing is stepped onto
  const over = (q, p, n = 0) => {
    const d = Math.hypot(p.x - q.x, p.z - q.z);
    if (!along || d < 0.02 || n > 40 || p.sit || seated.has(p) || !Number.isFinite(q.y) || !Number.isFinite(p.y)) return [];
    // Going down a stair from a surface the walk stands on: keep level on it to its edge and step onto the next surface ahead within
    // a step, not hop along it, cut its nose, or drop through an open stair's gap (the Stair's flights went down in 35 hops a tread and
    // cut each nose; the ridge stair's landings were cut 12 cm short, and its gaps showed the flight below, 0.36 m down; 12-03).
    if (p.y < q.y - DROP && (q.y - p.y) / d > 0.2) {
      const land = !!(q.land && p.land);
      const on = (t) => { const r = middle(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, q.y); return Number.isFinite(r) && Math.abs(r - q.y) <= 0.02; };
      // a bend can stand on the very edge (the ridge stair's landings end at -5.0, and so do its bends): the edge is here
      const edgeHere = !on(Math.min(1, 0.01 / d)) && on(0);
      if ((on(Math.min(1, 0.01 / d)) || edgeHere) && !on(1)) {
        let lo2 = 0, hi2 = edgeHere ? 0 : 1;
        for (let k = 0; k < 10 && !edgeHere; k++) { const m = (lo2 + hi2) / 2; if (on(m)) lo2 = m; else hi2 = m; }
        // the edge as the middle of a foot reads it (`middle`): the footing reads under a whole foot, 12 cm past an open stair's edge
        // (the ridge landing's mesh ends at -5.0, and the walk held its height to -4.88, over the open gap, 12-03)
        const ex = q.x + (p.x - q.x) * hi2, ez = q.z + (p.z - q.z) * hi2, e = { x: ex, z: ez, y: q.y, land };
        let sloping = false;   // a reading part way down on the way: a slope, not a step's edge
        for (let k = 1; k <= 8; k++) {
          const u = Math.min(1, hi2 + (0.05 * (k - 1)) / d), fx = q.x + (p.x - q.x) * u, fz = q.z + (p.z - q.z) * u, r = ground(fx, fz, q.y);
          if (Number.isFinite(r) && r < q.y - 0.02 && r > q.y - DROP) sloping = true;
          // a slope's line, if it clears what it runs over: a stone step's tilted top then its face read as a slope, and the line
          // from its edge cut the face's corner, 11.8 mm (the stage door's step, bake 17); else the step's way
          const clear = (tf) => { for (let t = hi2; t < tf; t += 0.01 / d) { const c_ = q.y + (r - q.y) * (t - hi2) / Math.max(1e-9, tf - hi2), m = middle(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, c_);
            if (Number.isFinite(m) && m > c_ + TOE && m < c_ + RISE) return false; } return true; };
          if (Number.isFinite(r) && r <= q.y - DROP && r >= q.y - RISE && sloping && clear(u)) { const f = { x: fx, z: fz, y: r, land }; return [e, f, ...over(f, p, n + 1)]; }
          if (Number.isFinite(r) && r <= q.y - DROP && r >= q.y - RISE) {
            // land past a foot's reach of the edge: 5 cm past it the footing, read under a whole foot, still met the tread left
            // behind, and the walk rose back onto it in place and dropped again (11 times down the ridge flight, 12-03)
            // (down at the edge, then on along the tread below at its height: a line from the edge to there floated over it). Down
            // only where nothing is over the tread below: the edge as read can fall short of a nose, a bevel or a path's lip, and a
            // drop there stood 18 to 20 cm under the step above (the sweep's probe, 12-03). Halfway between, a tie keeps the upper.
            let t0 = hi2;
            for (let i = 0; i < 20 && t0 < 1; i++) {
              const m = middle(q.x + (p.x - q.x) * t0, q.z + (p.z - q.z) * t0, (q.y + r) / 2);
              if (Number.isFinite(m) && m > r + TOE) t0 = Math.min(1, t0 + 0.01 / d); else break;   // within a toe: 2 cm let a foot into the stage door's bevel, 11.8 mm
            }
            t0 = Math.min(1, t0 + 0.02 / d);   // and 2 cm on: at an edge's very line the page and the house can read either side of it
            const e0 = { x: q.x + (p.x - q.x) * t0, z: q.z + (p.z - q.z) * t0, y: q.y, land };
            const w = Math.min(1, Math.max(u, t0 + 0.13 / d)), gx = q.x + (p.x - q.x) * w, gz = q.z + (p.z - q.z) * w, g = ground(gx, gz, r);
            const f = Number.isFinite(g) && Math.abs(g - r) <= 0.02 ? { x: gx, z: gz, y: g, land } : { x: fx, z: fz, y: r, land };
            return [e, ...(t0 > hi2 ? [e0] : []), { x: e0.x, z: e0.z, y: r, land }, ...(f.x !== e0.x || f.z !== e0.z ? [f] : []), ...over(f, p, n + 1)];
          }
          if (u >= 1) break;
        }
      }
    }
    // Going up a stair from a surface the walk stands on, the same: level on it to its front, then up onto the next surface ahead
    // within a step, there. A line climbing off a tread rode up to 12 cm over it before rising at the next riser, and the rule
    // below dropped it back 5 cm on every tread on the way (the Stair and the ridge flights; found reading the bowl join).
    // Only where the next surface comes as a step: a slope rises by less than DROP just past where the feet leave its height,
    // and keeps the straight line; an arch's planks too, so no slope is asked of the line itself, as it is going down.
    if (p.y > q.y + DROP) {
      const land = !!(q.land && p.land);
      // read half a step up: the next tread is nearer that than the one underfoot, and the floor under a stair (18 cm down) is
      // further (read at the tread's own height, the house Stair's floor under each tread said the walk was still on it)
      const on = (t) => { const r = middle(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, q.y + RISE / 2); return Number.isFinite(r) && Math.abs(r - q.y) <= 0.02; };
      if (on(Math.min(1, 0.01 / d))) {
        // march to the first spot off it, then halve: a bend can stand on a riser's very line (the Stair's turn at 9.71), with
        // the tread under it to the last, and the walk rises there
        let lo2 = 0, hi2 = 1;
        for (let s = 0.05; s < d + 0.05; s += 0.05) { const t = Math.min(1, s / d); if (on(t)) lo2 = t; else { hi2 = t; break; } if (t >= 1) break; }
        if (lo2 >= 1 && p.y - q.y <= RISE) return [{ x: p.x, z: p.z, y: q.y, land }];
        for (let k = 0; k < 6 && lo2 < 1; k++) { const m = (lo2 + hi2) / 2; if (on(m)) lo2 = m; else hi2 = m; }
        // rise 2 cm short of the front as read: at its very line the page and the house can read either side of it (a level
        // stretch ended 2 cm under the circuit path's edge, the sweep's probe, 12-03)
        const t1 = Math.max(0, lo2 - 0.02 / d), e = { x: q.x + (p.x - q.x) * t1, z: q.z + (p.z - q.z) * t1, y: q.y, land };
        for (let k = 0; k <= 20 && lo2 < 1; k++) {
          const u = Math.min(1, lo2 + (0.02 * k) / d), fx = q.x + (p.x - q.x) * u, fz = q.z + (p.z - q.z) * u, r = ground(fx, fz, q.y);
          if (Number.isFinite(r) && r > q.y + 0.02) {
            if (r < q.y + DROP || r > q.y + RISE) break;   // a slope, or a wall: the rules below
            // over an open joint (the ridge flight's last tread to its landing, 15 cm): off from the nose, gaining height across,
            // and onto the landing level with it at its front, as the middle of a foot finds it
            let front = -1;
            for (let t = lo2; t < Math.min(1, lo2 + 0.4 / d); t += 0.01 / d) {
              const g = middle(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, q.y + RISE / 2);
              if (Number.isFinite(g) && g >= q.y + DROP && g <= q.y + RISE) { front = t; break; }
              if (Number.isFinite(g) && Math.abs(g - q.y) <= 0.02) continue;   // still on the tread
              front = -2;   // a gap under the middle of the foot
            }
            if (front > lo2 + 0.03 / d) {
              // level with it a centimetre short of where its front reads (the front is within that centimetre), then onto it:
              // reaching its height past the front cut the front's corner from under it
              const tl = Math.min(1, front + 0.01 / d), lx = q.x + (p.x - q.x) * tl, lz = q.z + (p.z - q.z) * tl, lm = middle(lx, lz, r), ly = Number.isFinite(lm) && Math.abs(lm - r) < 0.1 ? lm : r;
              const ta = front - 0.01 / d, nose = { x: q.x + (p.x - q.x) * lo2, z: q.z + (p.z - q.z) * lo2, y: q.y, land };
              const A = { x: q.x + (p.x - q.x) * ta, z: q.z + (p.z - q.z) * ta, y: ly, land }, L = { x: lx, z: lz, y: ly, land };
              return [nose, A, ...(tl < 1 ? [L, ...over(L, p, n + 1)] : [])];
            }
            // the height under the middle of the foot where it lands: under a whole foot the reading met something 5 cm proud of
            // the ridge flight's treads, and the walk rose to it and dropped back (bake 17)
            const v = Math.min(1, u + PAST / d), bx = q.x + (p.x - q.x) * v, bz = q.z + (p.z - q.z) * v, m = middle(bx, bz, r);
            const top = Number.isFinite(m) && m >= q.y + DROP && m <= q.y + RISE && Math.abs(m - r) < 0.1 ? m : r, b = { x: bx, z: bz, y: top, land };
            return [e, { x: e.x, z: e.z, y: top, land }, ...(v < 1 ? [b, ...over(b, p, n + 1)] : [])];
          }
          if (u >= 1) break;
        }
      }
    }
    // where the line meets something, and a reading every SAMPLE along it besides: a thin sheet over the line is never crossed by it
    // (the ridge trail's tread lies 14 cm over the hill, and the line from the last switchback ran under it, 4.7 cm, 12-03)
    const meets = along(q, p).map((h) => [Math.hypot(h.x - q.x, h.z - q.z), TOE]), every = Math.min(SAMPLE, d / 3);
    for (let s = every; s < d - 1e-6; s += every) meets.push([s, SAMPLE_TOE]);
    for (const [s, toe] of meets.sort((a, b) => a[0] - b[0])) {
      const t = Math.min(1, (s + PAST) / d), c = q.y + (p.y - q.y) * t;
      const x = q.x + (p.x - q.x) * t, z = q.z + (p.z - q.z) * t, y = ground(x, z, c);
      // the line over what is under it: a line climbing faster than the floor rode 9 cm over it to a stair's first tread, and 27 cm
      // over the theatre's rim (the sweep's probe, 12-03). Keep its height to the last point with footing, and step down there.
      if (toe === SAMPLE_TOE && Number.isFinite(y) && y < c - DROP && y >= c - RISE) {
        const under = (t) => { const c_ = q.y + (p.y - q.y) * t, r = ground(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, c_);
          return Number.isFinite(r) && r < c_ - DROP && r >= c_ - RISE ? r : null; };
        let lo = 0, hi = t, low = y;
        for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2, r = under(m); if (r !== null) { hi = m; low = r; } else lo = m; }
        const land = !!(q.land && p.land), e = { x: q.x + (p.x - q.x) * hi, z: q.z + (p.z - q.z) * hi, y: q.y + (p.y - q.y) * hi, land };
        const f = { x: e.x, z: e.z, y: low, land };
        return [e, f, ...over(f, p, n + 1)];
      }
      if (!Number.isFinite(y) || y <= c + toe || y > c + RISE) continue;
      // the rise is taken before the front of what was met, not before the meeting: up an open stair the line meets a tread's
      // underside, and 1 cm before that is already under the tread (6.9 cm under the ridge stair's, the sweep's probe 12-03). Halve
      // back toward q for the last point with nothing over the line.
      // The rise goes to the height just past that front, and never down: on a downhill slope the front is well back up it, and a
      // rise to the height read further on went down 3.6 cm into the theatre's trodden path (the sweep's probe, 12-03).
      const read = (t) => { const r = ground(q.x + (p.x - q.x) * t, q.z + (p.z - q.z) * t, q.y + (p.y - q.y) * t), c_ = q.y + (p.y - q.y) * t;
        return Number.isFinite(r) && r > c_ + toe && r <= c_ + RISE ? r : null; };
      let lo = 0, hi = Math.max(0, (s - BACK) / d), top = read(hi);
      if (top !== null) { for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2, r = read(m); if (r !== null) { hi = m; top = r; } else lo = m; } }
      else { lo = hi; top = y; }
      const land = !!(q.land && p.land), a = { x: q.x + (p.x - q.x) * lo, z: q.z + (p.z - q.z) * lo, y: q.y + (p.y - q.y) * lo, land }, b = { x, z, y, land };
      return [...(lo > 0 ? [a] : []), { x: a.x, z: a.z, y: Math.max(top, a.y), land }, ...(t < 1 ? [b, ...over(b, p, n + 1)] : [])];
    }
    return [];
  };
  const lay = (p) => { pts.push(...over(pts.length ? pts[pts.length - 1] : prev, p), p); };
  let prev = { ...start, land: onLand(places, keys[0]) };
  // Over the land, a height that jumps between two samples is a step's edge: a straight line between them ramps through its
  // lip (6.8 cm into the theatre's stone step between two right waypoints). Find the edge by halving, to about
  // 3 cm, and take the step there: up before the edge, down after it, never through it.
  const put = (p) => {
    const q = pts.length ? pts[pts.length - 1] : prev;
    if (p.land && q.land && Number.isFinite(p.y) && Number.isFinite(q.y) && Math.abs(p.y - q.y) > EDGE) {
      let a = q, b = p;
      for (let i = 0; i < 4; i++) {
        const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, y = ground(x, z, a.y);
        if (!Number.isFinite(y)) break;
        if (Math.abs(y - a.y) <= EDGE) a = { x, z, y, land: true }; else b = { x, z, y, land: true };
      }
      // up: the leg itself rises at the edge (over's rules find its real front under the middle of a foot). Split here, the rise
      // came where a whole foot first met the tread above, up to 12 cm short of it, and the leg on from there, in the air,
      // climbed and dropped 5 cm onto each of the ridge flight's treads (bake 17)
      if (b.y > a.y) { /* lay(p) below */ }
      // down: level over the edge at the height above, then down, past anything still over the ground below (read under the
      // middle of a foot, halfway between, within a toe) and 2 cm on. The level point is laid as it is, not walked to: walked,
      // the leg stepped down on its way and the point lifted the walk back up in place (20 cm at each of the theatre aisle's
      // steps and the ridge flight's); left out, the leg from the edge ran straight down through the stage door step's corner,
      // 11.8 mm
      else {
        const L = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
        let tx = b.x, tz = b.z;
        for (let k = 0; k < 30; k++) { const m = middle(tx, tz, (a.y + b.y) / 2); if (Number.isFinite(m) && m > b.y + TOE) { tx += ux * 0.01; tz += uz * 0.01; } else break; }
        tx += ux * 0.02; tz += uz * 0.02;
        lay(a); pts.push({ x: tx, z: tz, y: a.y, land: true }, { x: tx, z: tz, y: b.y, land: true });
      }
    }
    lay(p);
  };
  // walk from prev to v: over the land in steps at its height. Out of doors, the middle of a leg is on the land even when its ends
  // have heights of their own: the line from the hammock's path to the theatre's pines hung 58 cm over the trodden path, and the
  // one from the foyer to the bowl's row 1.75 m over the bowl.
  const step = (v, outdoors = false) => {
    if ((v.land && prev.land) || (outdoors && !seated.has(v) && !v.sit && Number.isFinite(prev.y))) {
      const d = Math.hypot(v.x - prev.x, v.z - prev.z), n = Math.max(1, Math.ceil(d / LAND_STEP));
      for (let k = 1; k < n; k++) {
        const x = prev.x + ((v.x - prev.x) * k) / n, z = prev.z + ((v.z - prev.z) * k) / n;
        put({ x, z, y: ground(x, z, pts.length ? pts[pts.length - 1].y : prev.y) ?? prev.y, land: true });
      }
    }
    // a land bend's height is read when the walk gets there, from the step before it: read from the walk's start, 3 m up the ridge,
    // the first bend to the trailhead found the lychgate's roof, and the next one the stream's bed under its footbridge (12-03)
    if (v.y == null) { const last = pts.length ? pts[pts.length - 1].y : prev.y; v.y = ground(v.x, v.z, last) ?? last; }
    put(v); prev = v;
  };
  // A bend's own height, where its way gives one, is lifted onto what is there if it lies under it by no more than a step: the ridge
  // stair's landings were 7 cm under their treads, and the trail's bends up to 20 cm under its tread (the sweep's probe, 12-03).
  const onTop = (x, z, y) => { const r = ground(x, z, y); return Number.isFinite(r) && r > y + TOE && r <= y + RISE ? r : y; };
  const leaving = seatAt(places, keys[0], start.x, start.z);
  if (leaving) { const f = frontOf(leaving), v = { x: f.x, z: f.z, y: start.y, land: false }; seated.add(v); step(v); }
  for (let i = 1; i < keys.length; i++) {
    // out of doors, a bend with no height of its own is on the land, even between two places with heights of their own (a terrace
    // and a stage door): the way between them goes over the ground, not level through it
    const from = keys[i - 1], to = keys[i], stop = stops[i - 1], out = !!(places[from]?.outside || places[to]?.outside);
    for (const [x, z, y] of bendsOf(places, from, to)) {
      const land = !Number.isFinite(y) && out;
      step({ x, z, y: Number.isFinite(y) ? onTop(x, z, y) : land ? null : prev.y, land }, out);
    }
    const seat = seatAt(places, to, stop.x, stop.z);
    if (seat) { const f = frontOf(seat); step({ x: f.x, z: f.z, y: stop.y, land: false }, out); }
    step({ x: stop.x, y: stop.y, z: stop.z, land: onLand(places, to), ...(seat ? { sit: true } : {}) }, out);   // a stop stands where the page stands it
  }
  return pts;
}
