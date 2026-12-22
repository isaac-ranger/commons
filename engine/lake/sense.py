#!/usr/bin/env python3
"""What a pilot perceives on the lake, in words, for minds that read.

The human behind this repository: "make a fun sandbox with their perception first... amazing ambient, agent-first sensory feedback, so
they don't have to remember to prompt themselves during the whole voyage if they fall out of a loop."

Two things live here.
  look()   the helm view: one composed percept on one clock. What you feel comes first (it is now), then what you see
           near (now), middle distance (now, coarser), and far (from the far glass, which is only refreshed every half
           minute or when you `scan`: each far line says how old it is). The wind comes as its marks: a dark patch
           walking on the water, a flag, smoke, a cloud, another craft's drift. One thing to a line; no tables.
  Ears     the lake speaking first. Shaped like a sailplane's vario: it sounds on CHANGE, with a sign, and is silent in
           steady air. Every line is something that just became different for this craft. Priority 2 is urgent,
           1 is ordinary, 0 rides along with the next thing said.
"""
import math
import world as _W
import air as _A                                       # the lake's one sun (air.solar)
from craft import LAYER
import island as _ISL
from world import (PLACES, FIELD, HILL, LOCK_Y0, LOCK_Y1, CUT_X, CUT_Y0, STRAND, G, vec, bearing_of, wrap180, clamp, ground, where, CANALS,
                   water_kind, in_field, point, sky_words, nearest_place, lake_s, off_shore, day_breeze, sun)

FAR_EVERY = 30.0
NEAR, MID = 220.0, 750.0


def _in_forest(c):
    try:
        import forest_visit as FV
        return FV.in_forest(c)
    except Exception:
        return False


def rel(b):
    a, side = abs(b), ("starboard" if b > 0 else "port")
    if a < 8:
        return "dead ahead"
    if a < 35:
        return f"fine on the {side} bow"
    if a < 70:
        return f"on the {side} bow"
    if a < 110:
        return f"on the {side} beam"
    if a < 150:
        return f"on the {side} quarter"
    if a < 172:
        return f"fine on the {side} quarter"
    return "dead astern"


def mmss(t):
    t = int(t)
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}" if t >= 3600 else f"{t // 60}:{t % 60:02d}"


def clock(hour):
    """HH:MM of an hour. The whole minute count is floored with a hair of tolerance: hour % 1 * 60 put 17:50 just under 50 and printed
    17:49, one minute early for 622 of a day's 1,440 minutes (one look read "sun 17h49" at 17:50)."""
    h, m = divmod(math.floor(hour * 60.0 + 1e-6) % 1440, 60)
    return f"{h:02d}:{m:02d}"


def rnd(d):
    return int(round(d / 10.0) * 10) if d >= 100 else int(round(d / 5.0) * 5) if d > 20 else int(round(d))


def place_words(x, y):
    name, d, brg = nearest_place(x, y)
    return f"at {name}" if d < 25 else f"{rnd(d)} m {point(brg + 180)} of {name}"


def from_me(c, x, y):
    dx, dy = x - c.x, y - c.y
    b = bearing_of(dx, dy)
    return math.hypot(dx, dy), b, rel(wrap180(b - c.hdg))


def ahead(w, c):
    """What lies on her present track, if she holds it: (metres, seconds, what) or None."""
    sog = c.s.get("sog", 0.0)
    if sog < 0.3 or c.where not in ("water", "air"):
        return None
    ux, uy = vec(c.s.get("cog", c.hdg))
    if c.where == "water":
        if _in_forest(c):
            try:
                import forest_visit as FV
                obs = FV.ahead_obs(w, c)
                return (obs[0], obs[0] / sog, obs[1]) if obs else None
            except Exception:
                return None
        k0, cn = where(c.x, c.y)
        if cn is not None and k0 and abs(math.cos(math.radians(c.hdg - cn.bearing))) > 0.85:
            # in the channel a steerer looks along the channel, not along a track that is crabbing a few degrees
            up = 1.0 if math.cos(math.radians(c.hdg - cn.bearing)) > 0 else -1.0
            off, a0 = cn.across(c.x, c.y), cn.along(c.x, c.y)
            bx, by = (c.x - off * cn.rx, c.y - off * cn.ry) if abs(off) < 1.25 else (c.x, c.y)     # near the middle she looks down the middle
            d, pa = 2.0, a0
            while d <= 520:
                x, y = bx + up * cn.ux * d, by + up * cn.uy * d
                a = cn.along(x, y)
                for g, i in cn.gate_list:
                    if (pa < g) != (a < g) and abs(cn.across(x, y)) <= cn.half and not w.water.gate_open(cn, i):     # wide of its own strip (out on the pound) that line is a wall, not gates
                        return abs(g - a0), abs(g - a0) / sog, f"{cn.gate_names[i]}, shut"
                k = water_kind(x, y)
                if k is None:
                    at_lock = abs(cn.across(x, y)) <= cn.half and any(cn.reaches[i][0] - 4 < a < cn.reaches[i][1] + 4 for i in cn._chambers)
                    return d, d / sog, ("the lock's stone shoulder: she is not lined up on the gate" if at_lock else "the head of the pound" if a > cn.gate_list[-1][0] else "the bank")
                if k == "lake":
                    return None
                pa, d = a, d + (4.0 if d < 60 else 20.0)
            return None
        d, px, py = 10.0, c.x, c.y
        while d <= 520:
            x, y = c.x + ux * d, c.y + uy * d
            for q in _W.PILED:                          # a line of piles is not open water, from either side of it
                if q.piles_cross(px, py, x, y):
                    # which side the TRACK comes at them from, not where she lies now: a boat off the mouth whose track goes in by
                    # it meets them from inside (once she was told the way in was the mouth she was using)
                    if abs(q.across(px, py)) <= q.half:
                        side = {"N": "north", "E": "east", "S": "south", "W": "west"}.get(_W.point(q.bearing + (90 if q.across(x, y) > 0 else -90)), "far")
                        return d, d / sog, f"the {side} piles of {q.name}'s approach"
                    return d, d / sog, f"a line of {q.name}'s piles: the way in is its mouth"
            px, py = x, y
            k, cq = where(x, y)
            if k is None:
                at_lock = any(q.near_gate(x, y, 5, 16) for q in CANALS)
                return d, d / sog, ("the lock" if at_lock else "the bank" if k0 != "lake" else "the shore")
            if k == "chamber" and k0 != "chamber" and not w.water.gates_open(cq, cq.along(c.x, c.y), cq.along(x, y)):
                return d, d / sog, "the lock gates, shut"
            if k == "lake" and w.water.depth(x, y) < c.draft() + 0.05:
                return d, d / sog, f"shoal water ({w.water.depth(x, y):.1f} m; she draws {c.draft():.1f})"
            d += 10.0 if d < 150 else 25.0
        return None
    d = 60.0
    while d <= 1800:
        x, y = c.x + ux * d, c.y + uy * d
        if ground(x, y) > 30 and ground(x, y) > c.z - 15:
            return d, d / sog, ("the Brow, higher than you are" if x < -1000 else "high ground, higher than you are")
        d += 60.0
    return None


def sun_at(w, t):
    """The lake's sun-time at a moment of its own clock. The wind obeys the sun, so this is the clock a reading of the air goes stale by."""
    return (w.hour - (w.t - t) * _W.DAY_RATE / 3600.0) % 24.0


def trail_words(c, now):
    """A balloon's motion in one frame (the trail field, pointed at a basket): how her rise or sink is changing, and how her drift
    is turning. Each is a closed word, one quantity, and the window it was watched over. Empty until there is enough to say."""
    tr = [p for p in c.trail if now - p[0] <= 40.0]
    if len(tr) < 4 or tr[-1][0] - tr[0][0] < 8.0:
        return "", ""
    span = tr[-1][0] - tr[0][0]
    v0, v1 = tr[0][1], tr[-1][1]
    if abs(v1 - v0) < 0.25:
        vert = f"steady ×{span:.0f}s"
    elif v0 * v1 < 0:
        vert = f"turned from {'sinking' if v0 < 0 else 'rising'} ×{span:.0f}s"
    else:
        vert = ("gathering" if abs(v1) > abs(v0) else "easing") + f" {abs(v1 - v0) / span * 10:.1f} m/s per 10 s ×{span:.0f}s"
    turn = wrap180(tr[-1][2] - tr[0][2])
    if min(tr[0][3], tr[-1][3]) < 0.7:
        drift = ""
    elif abs(turn) < 8:
        drift = "steady"
    else:
        rate = abs(turn) / span * 60
        drift = ("veering" if turn > 0 else "backing") + (f" {rate:.0f}°/min" if rate <= 60 else ", fast: she is in the turn of the air")
    return vert, drift


def air_rows(c, w):
    """The air a balloon knows, drawn as it stands: one layer a row, the highest first, the same order at every look, and her own band
    among them, so that her going up or down is a step along a still ladder (glyphside 5 and 7). A band she has never read, lying between
    bands she has, is a row too: unknown is never left out. Each reading wears the sun's time when it was made, and where."""
    mine = int(c.z // LAYER) * LAYER if c.where == "air" else None
    known = sorted(c.layers)
    if not known and mine is None:
        return []
    top, runs, z = max(known + ([mine] if mine is not None else [])), [], 0
    while z <= top:
        r = runs[-1] if runs else None
        if z == mine:
            runs.append(dict(z=z, top=z + LAYER, kind="you"))
        elif z in c.layers:
            b, v, at, how, rx, ry = c.layers[z]
            if r and r["kind"] == how and abs(v - r["v"]) < 1.5 and (abs(wrap180(b - r["b"])) < 25 or max(v, r["v"]) < 0.7):
                r.update(top=z + LAYER, new=max(r["new"], at), old=min(r["old"], at), n=r["n"] + 1, sx=r["sx"] + rx, sy=r["sy"] + ry)
            else:
                runs.append(dict(z=z, top=z + LAYER, kind=how, b=b, v=v, new=at, old=at, n=1, sx=rx, sy=ry))
        elif r and r["kind"] == "?":
            r["top"] = z + LAYER
        else:
            runs.append(dict(z=z, top=z + LAYER, kind="?"))
        z += LAYER
    rows = []
    for r in reversed(runs):
        span = f"{r['z']}-{r['top']} m" if r["z"] else f"to {r['top']} m"
        if r["kind"] == "you":
            going = "nearly still" if c.s.get("sog", 0) < 0.7 else f"toward {point(c.s.get('cog', 0))} {c.s.get('sog', 0):.0f} m/s"
            rows.append(f"{span} | {going} | felt now | YOU, at {c.z:.0f} m")
        elif r["kind"] == "?":
            rows.append(f"{span} | ? because never read this flight")
        else:
            # the degrees beside the point: "toward E" hid the north in 78, and the north put the field out of reach
            going = "nearly still" if r["v"] < 0.7 else f"toward {point(r['b'])} ({round(r['b'] / 5.0) * 5 % 360:.0f}) {r['v']:.0f} m/s"
            a, b = clock(sun_at(w, r["old"])).replace(":", "h"), clock(sun_at(w, r["new"])).replace(":", "h")
            row = f"{span} | {going} | {r['kind']} sun {a}" + (f" → {b}" if b != a else "") + f" | {place_words(r['sx'] / r['n'], r['sy'] / r['n'])}"
            if r["z"] == 0:
                # the bottom rung wears what the windsock says now: the far glass had the truth about the low wind while this rung held
                # a memory hours old, six lines apart with nothing joining them
                u, v, _, _ = w.air.wind((FIELD[0] + FIELD[1]) / 2, 0.0, 8.0)
                sp = math.hypot(u, v)
                row += " | the Long Field's windsock now: " + ("drooping" if sp < 1.0 else f"{'half full' if sp < 3.5 else 'straight out'} toward {point(bearing_of(u, v))} ({round(bearing_of(u, v) / 5.0) * 5 % 360:.0f})")
            rows.append(row)
    return rows


def way_down(c):
    """Where a balloon would meet the ground if she started down now, through the air she KNOWS: her memory of each layer, not the
    truth of it. Returns (x, y, rate, (when the oldest layer used was read, how far off the farthest was read), seconds it takes) or
    (None, None, rate, the band she has no reading of, None)."""
    s = c.s
    rate = clamp(-c.vz, 1.0, 4.0) if c.vz < -1.0 else 1.8   # 1.8 is what her own hands come down at
    x, y, z, secs = c.x, c.y, c.z, 0.0
    here = vec(s.get("cog", 0), s.get("sog", 0))
    if c.vz > -1.0:                                   # she answers slowly: most of half a minute more of this air before she is really sinking
        x, y, secs = x + here[0] * 25.0, y + here[1] * 25.0, 25.0
    mine, oldest, far = int(z // LAYER) * LAYER, None, 0.0
    while z > ground(x, y) + 0.5:
        band = int((z - 0.01) // LAYER) * LAYER
        if band == mine:
            u, v = here
        elif band in c.layers:
            cog, sog, at, _, rx, ry = c.layers[band]
            u, v = vec(cog, sog)
            oldest, far = at if oldest is None else min(oldest, at), max(far, math.hypot(rx - c.x, ry - c.y))
        else:
            return None, None, rate, band, None
        took = (z - max(band, ground(x, y))) / rate
        x, y, z, secs = x + u * took, y + v * took, float(band), secs + took
    return x, y, rate, (oldest, far), secs


def stale_words(w, read):
    """The confession under a way down: her memory of the air below is only as good as it is fresh, by the sun, and near."""
    at, far = read
    if at is None:
        return ""
    return (f"the oldest air in that sum was read at sun {clock(sun_at(w, at))}, {(w.t - at) * _W.DAY_RATE / 3600.0:.1f} h of sun ago, "
            f"and the farthest {rnd(far)} m from here")


def field_spot(x, y):
    return f"{rnd(FIELD[3] - y)} m in from its north end" if y > 0 else f"{rnd(y - FIELD[2])} m in from its south end"


def miss_words(x, y):
    """Where a point lies from the Long Field, for a balloon that would miss it. Empty if it is on the field."""
    dx, dy = x - clamp(x, FIELD[0], FIELD[1]), y - clamp(y, FIELD[2], FIELD[3])
    bits = ([f"{rnd(abs(dx))} m {'east' if dx > 0 else 'west'}"] if abs(dx) >= 1 else []) + ([f"{rnd(abs(dy))} m {'north' if dy > 0 else 'south'}"] if abs(dy) >= 1 else [])
    return (" and ".join(bits) + " of the Long Field" + (", in the lake" if water_kind(x, y) == "lake" else "")) if bits else ""


def spot_words(c, now, x, y):
    """How the end of her way down is moving over the ground, and what that walk will do next against the Long Field: the shape of the
    next change before it arrives. Level, the spot walks with her. Coming down it should hold still; if it slips, the air she is in is not
    the air she remembered, and the slip is by how much."""
    sp = [p for p in c.spots if now - p[0] <= 30.0]
    if len(sp) < 2 or sp[-1][0] - sp[0][0] < 6.0:
        return ""
    took = sp[-1][0] - sp[0][0]
    vx, vy = (sp[-1][1] - sp[0][1]) / took, (sp[-1][2] - sp[0][2]) / took
    v = math.hypot(vx, vy)
    if v < 0.5:
        return "the spot is holding still"
    words = f"the spot is {'slipping' if c.vz < -1.0 else 'walking'} {point(bearing_of(vx, vy))} at {v:.1f} m/s"
    on, px, py, t_in, t_out = in_field(x, y), x, y, None, None
    for i in range(1, 301):                           # ten minutes of that walk, two seconds a step
        px, py = px + vx * 2.0, py + vy * 2.0
        inside = in_field(px, py)
        if t_in is None and inside and not on:
            t_in = i * 2
        if (on or t_in is not None) and not inside:
            t_out = i * 2
            break
    if on:
        return words + (f": on the Long Field now, off it in {mmss(t_out)}" if t_out else ": on the Long Field and staying on it")
    if t_in is not None:
        return words + f": onto the Long Field in {mmss(t_in)}" + (f", across and off it {mmss(t_out - t_in)} later" if t_out else "")
    return words + ": not toward the Long Field"


def down_rows(c, w):
    """The helm's lines for a balloon in the air: the way down from here, said as what it is (MODELED), with its confession under it."""
    x, y, rate, read, secs = way_down(c)
    if x is None:
        return [f"the way down ? because you have no reading of the air at {read}-{read + LAYER} m this flight"]
    d, b = math.hypot(x - c.x, y - c.y), bearing_of(x - c.x, y - c.y)
    spot = f"on the Long Field, {field_spot(x, y)}" if in_field(x, y) else miss_words(x, y)
    # (the spot's "walk" is cut: it misled a pilot three ways in one flight. spot_words stays for whoever wants to mend it)
    rows = [f"the way down MODELED·from the air you know, not the air as it is | {mmss(secs)} to the ground at {rate:.1f} m/s, touching at sun "
            f"{clock((w.hour + secs * _W.DAY_RATE / 3600.0) % 24.0)} | " + ("right under you" if d < 30 else f"{rnd(d)} m toward {point(b)} ({b:.0f})")
            + f" | {spot}"]
    if stale_words(w, read):
        rows.append("⋯ " + stale_words(w, read))
    return rows


def field_reach(w, c):
    """For a wing in the air: (distance to the Long Field, metres of height in hand on a best glide). Negative: out of reach."""
    fx, fy = clamp(c.x, FIELD[0] + 20, FIELD[1] - 20), clamp(c.y, FIELD[2] + 60, FIELD[3] - 60)
    d = math.hypot(fx - c.x, fy - c.y)
    if d < 1:
        return 0.0, c.z - 2.0
    vb = c.v_best()
    sink = c.drag(vb) * vb / (c.mass * G)
    tx, ty = (fx - c.x) / d, (fy - c.y) / d
    wu, wv = vec(c.s.get("tw_from", 0) + 180, c.s.get("tw", 0))
    gs = max(5.0, vb + wu * tx + wv * ty)
    return d, (c.z - 2.0) - d / gs * sink


def field_words(c, d):
    """Where the Long Field lies from a wing, said the way a pilot needs it to line up."""
    cx = (FIELD[0] + FIELD[1]) / 2
    if in_field(c.x, c.y):
        # ahead and behind are hers, by the way she is going (flying south I was told "610 m behind to the south, 150 m ahead to the north")
        south = math.cos(math.radians(c.s.get("cog", c.hdg))) < 0
        ahead, behind = (c.y - FIELD[2], FIELD[3] - c.y) if south else (FIELD[3] - c.y, c.y - FIELD[2])
        return (f"the Long Field is under you: {ahead:.0f} m of it ahead to the {'south' if south else 'north'}, {behind:.0f} m behind you, "
                f"{abs(c.x - cx):.0f} m {'east' if c.x > cx else 'west'} of its centreline")
    _, b, r = from_me(c, clamp(c.x, FIELD[0] + 20, FIELD[1] - 20), clamp(c.y, FIELD[2] + 60, FIELD[3] - 60))
    lie = (f"you are {FIELD[2] - c.y:.0f} m south of its south end" if c.y < FIELD[2] else f"you are {c.y - FIELD[3]:.0f} m north of its north end" if c.y > FIELD[3] else "you are abeam it")
    return (f"the Long Field: {rnd(d)} m {r} ({b:.0f}); the strip runs north-south, 760 m by 120 m; {lie}, "
            f"{abs(c.x - cx):.0f} m {'EAST' if c.x > cx else 'west'} of its centreline")


def aim(c):
    """Where a descending wing touches down if nothing changes: (words, on_the_field) or None."""
    va, sog = c.s.get("vario", 0.0), c.s.get("sog", 0.0)
    hf = c.z - 2.0
    if va > -0.25 or hf > 220 or hf < 4 or sog < 3:
        return None
    t = hf / -va
    ux, uy = vec(c.s.get("cog", c.hdg))
    px, py = c.x + ux * sog * t, c.y + uy * sog * t
    if not in_field(px, py, 500):
        return None                                   # nowhere near the field: she is not on an approach
    if in_field(px, py):
        if uy < 0:                                    # landing south: measured from the end she comes in over
            return f"aiming point: held like this she touches down in about {t:.0f} s, {FIELD[3] - py:.0f} m down the field from its north end, {py - FIELD[2]:.0f} m short of its south end", True
        return f"aiming point: held like this she touches down in about {t:.0f} s, {py - FIELD[2]:.0f} m up the field from its south end, {FIELD[3] - py:.0f} m short of its north end", True
    how = []
    south = uy < 0                                    # which end is the far one depends on which way she is landing
    over, under = "(too high: more brake, more speed, or a turn to use up height)", "(too low: brakes in, best glide)"
    if py > FIELD[3]:
        how.append(f"{py - FIELD[3]:.0f} m " + (f"SHORT of its north end {under}" if south else f"BEYOND its north end {over}"))
    if py < FIELD[2]:
        how.append(f"{FIELD[2] - py:.0f} m " + (f"BEYOND its south end {over}" if south else f"SHORT of its south end {under}"))
    if px > FIELD[1]:
        how.append(f"{px - FIELD[1]:.0f} m EAST of it")
    if px < FIELD[0]:
        how.append(f"{FIELD[0] - px:.0f} m WEST of it" + (", in the water" if px < FIELD[0] - 14 else ""))
    return f"aiming point: held like this she touches down in about {t:.0f} s, off the field: " + " and ".join(how), False


def craft_line(w, me, o, far=False):
    d, b, r = from_me(me, o.x, o.y)
    if o.where == "air":
        doing = f"{o.z:.0f} m up, " + ("drifting" if o.env else "flying") + f" toward {point(o.s.get('cog', o.hdg))}"
    elif o.where == "water":
        sp = o.s.get("sog", 0)
        doing = "lying still" if sp < 0.3 else f"under way toward {point(o.s.get('cog', o.hdg))} at {sp:.1f} m/s" + (f", heeled {o.heel:.0f}" if o.sail and o.heel > 12 and not far else "")
    else:
        doing = {"capsized": "capsized, on her side", "aground": "aground", "ground": "on the ground", "ditched": "down in the water, afloat on her wings",
                 "bent": "down and bent"}.get(o.where, o.where)
    return f"{o.name} ({o.owner}): {rnd(d)} m {r} ({b:.0f}), {doing}"


def far_marks(w, me, crafts):
    """The far glass: signs of the air and the far craft, as they were at this moment. Refreshed rarely; aged in the look."""
    out = []
    a = w.air
    u, v, _, _ = a.wind(STRAND[0], STRAND[1], 6.0)
    sp = math.hypot(u, v)
    out.append("the flag on the Strand " + ("hangs limp" if sp < 0.7 else f"{'lifts' if sp < 2.5 else 'streams' if sp < 6 else 'cracks'} toward {point(bearing_of(u, v))}"))
    u, v, _, _ = a.wind((FIELD[0] + FIELD[1]) / 2, 0.0, 8.0)
    sp = math.hypot(u, v)
    out.append("the windsock on the Long Field " + ("droops" if sp < 1.0 else f"{'half fills' if sp < 3.5 else 'stands out straight'} toward {point(bearing_of(u, v))}"))
    u, v, _, _ = a.wind(CUT_X + 20, LOCK_Y0, 12.0)
    u2, v2, _, _ = a.wind(CUT_X + 20, LOCK_Y0, 480.0)
    lo, hi = math.hypot(u, v), math.hypot(u2, v2)
    out.append("smoke from the lock cottage " + ("goes straight up" if lo < 0.7 else f"leans toward {point(bearing_of(u, v))}") +
               (f", then high up it is carried back toward {point(bearing_of(u2, v2))}" if hi > 1.0 and abs(wrap180(bearing_of(u, v) - bearing_of(u2, v2))) > 70 else ""))
    for th in a.thermals:
        age = a.t - th["born"]
        d, b, _ = from_me(me, th["x"], th["y"])
        if age < 150:
            out.append(f"two buzzards have begun to circle over {th['src']}, {rnd(d)} m {point(b)} ({b:.0f}): something is rising there")
        elif th["life"] - age > 90:
            off = math.hypot(th["x"] - th["hx"], th["y"] - th["hy"])
            out.append(f"a cumulus stands {rnd(d)} m {point(b)} ({b:.0f}), " + (f"over {th['src']}" if off < 250 else f"drifted {rnd(off)} m off {th['src']}") + f", base near {th['top']:.0f} m" + (", still building" if age < 0.5 * th["life"] else ", going ragged at the edges"))
    if 17.0 <= _A.solar(w.hour) <= 20.0:              # the evening, on the lake's one sun (air.py's own evening gift reads the same)
        out.append("the water has gone smooth and bright mid-lake: the evening air is rising off it, wide and soft")
    for o in crafts:
        if o is not me and o.where != "ashore":
            d, _, _ = from_me(me, o.x, o.y)
            if d > MID:
                out.append(craft_line(w, me, o, far=True))
    return out


def look(w, me, crafts, far, scan=False):
    """The helm view. `far` is this pilot's far glass: {'t': when, 'lines': [...]}; it is refreshed here when stale or scanned."""
    c, s = me, me.s
    in_f = _in_forest(c)
    out = [f"the lake · {sky_words(w.hour)}, {clock(w.hour)} by its sun · lake clock {mmss(w.t)}"]
    state = {"water": "afloat", "air": "in the air", "ground": "on the ground", "ashore": "ashore", "capsized": "CAPSIZED", "aground": "AGROUND",
             "ditched": "DITCHED (afloat on her wings)", "bent": "DOWN AND BENT"}[c.where]
    if in_f:
        try:
            import forest_visit as FV
            loc = FV.place_label(c)
        except Exception:
            loc = "in the mist forest"
    else:
        loc = place_words(c.x, c.y) + (f", {rnd(off_shore(c.x, c.y))} m off the shore" if water_kind(c.x, c.y) == "lake" and 0 < off_shore(c.x, c.y) < 300 else "")
    out.append(f"{c.name} ({c.owner}) · {state} · {loc}")
    if c.where == "ashore":
        out.append(f"she is at {c.home}, not launched. `lake launch` puts her out.")
        return out
    tw, twf = s.get("tw", 0.0), s.get("tw_from", 0.0)
    if c.env:
        air = c.where == "air"
        vert, drift = trail_words(c, w.t) if air else ("", "")
        line = (f"height {c.z:.0f} m ({s.get('agl', 0):.0f} m over the {'water' if s.get('over') != 'land' else 'ground'}) · "
                + ("level" if abs(c.vz) <= 0.15 else f"{'rising' if c.vz > 0 else 'sinking'} {abs(c.vz):.1f} m/s") + (f", {vert}" if vert else ""))
        st = s.get("settle", c.vz)
        if air and abs(st - c.vz) >= 0.4 and c.c["height"] is None:   # (not while her own hands hunt a height: it chatters) her rate is old news; her heat is where she is going (Far Eye's two clocks, for a flame)
            line += (" · at this heat she settles " + ("level" if abs(st) < 0.15 else f"{'RISING' if st > 0 else 'SINKING'} {abs(st):.1f} m/s")
                     + f", there in about {max(5, round(s.get('settle_in', 10) / 5) * 5):.0f} s")
        out.append(line + (f" · the air itself is {'rising' if s.get('air_up', 0) > 0 else 'sinking'} {abs(s.get('air_up', 0)):.1f}" if abs(s.get("air_up", 0)) > 0.3 else ""))
        heat = s.get("heat", 0.0)
        out.append(f"envelope {s.get('temp', 15):.0f} C, " + ("holding" if abs(heat) < 0.05 else f"{'warming' if heat > 0 else 'cooling'} {abs(heat):.1f} C/s")
                   + f" (she floats level at {s.get('t_neutral', 60):.0f}; limit 120) · flame {s.get('burn', 0) * 100:.0f}% ({s.get('level', 0) * 100:.0f}% holds her heat at level) · vent {s.get('vent', 0) * 100:.0f}%"
                   + (" · RIPPED OUT, lying where she landed" if c.ripped else " · hands on the basket are holding her down (`let go`)" if c.held else "")
                   + (f" · her hands are holding for {c.c['height']:.0f} m" if c.c["height"] is not None else "") + f" · fuel {c.fuel:.0f} kg, about {c.fuel * 46000 / c.env['burner'] / 60:.0f} min of flame")
        out.append("drift: " + ("none, the air is still here" if s.get("sog", 0) < 0.4 else f"toward {point(s.get('cog', 0))} ({s.get('cog', 0):.0f}) at {s.get('sog', 0):.1f} m/s")
                   + (f", {drift}" if drift else "") + ". You feel no wind: you are the wind")
        rows = air_rows(c, w)
        if rows:
            out.append("the air you know, highest first · felt: you were in it · seen: your pibal went through it · then the sun's time when it was read, and where:")
            out += ["  " + r for r in rows]
        if c.pibal:
            pd, pb = math.hypot(c.pibal["x"] - c.x, c.pibal["y"] - c.y), bearing_of(c.pibal["x"] - c.x, c.pibal["y"] - c.y)
            out.append(f"your pibal: {c.pibal['z']:.0f} m up, " + ("right over you" if pd < 15 else f"{rnd(pd)} m off toward {point(pb)}"))
        if air and s.get("agl", 0) > 30:
            out += down_rows(c, w)
    elif c.where == "air":
        out.append(f"height {c.z:.0f} m ({s.get('agl', 0):.0f} m over the {'water' if s.get('over') != 'land' else 'ground'}) · airspeed {s.get('ias', 0):.0f} m/s (stall {c.v_stall(s.get('n', 1)):.0f}) · "
                   f"heading {c.hdg:.0f}, bank {abs(c.bank):.0f} {'left' if c.bank < -2 else 'right' if c.bank > 2 else 'level'}")
        va, au = s.get("vario", 0), s.get("air_up", 0)
        tip = s.get("tip", 0)
        out.append(f"vario {va:+.1f} m/s: she {'climbs' if va > 0.15 else 'sinks' if va < -0.15 else 'holds her height'}; the air here is {'rising' if au > 0.15 else 'sinking' if au < -0.15 else 'still'} {au:+.1f}"
                   + (f"; your {'left' if tip > 0 else 'right'} wing is being pushed up: better air that side" if abs(tip) > 0.25 else "")
                   + (f"; rough air ({'the turn' if 250 < c.z < 450 else 'rotor'})" if s.get("rough", 0) > 0.3 else ""))
        out.append(f"over the ground: {s.get('sog', 0):.0f} m/s toward {s.get('cog', 0):.0f}: the air at this height comes from {point(twf)} ({twf:.0f}) at {tw:.1f} m/s"
                   + (f" · engine {s.get('thr', 0) * 100:.0f}%" if c.engines else "") + (f" · brakes {c.c['brakes'] * 100:.0f}%" if c.wing["brakes"] and c.c["brakes"] else ""))
        d, spare = field_reach(w, c)
        if not c.engines or s.get("thr", 0) < 0.05:
            out.append(field_words(c, d) + ("; on a best glide you'd arrive with " + format(spare, ".0f") + " m in hand" if spare > 0 else f"; OUT of glide by {-spare:.0f} m of height"))
            ap = aim(c)
            if ap and (d < 1500 or in_field(c.x, c.y)):
                out.append(ap[0])
    else:
        if c.where == "capsized":
            out.append("she lies on her side in the mist, drifting slowly. `right` stands you on the board and brings her up" if in_f
                       else "she lies on her side with the sail on the water, drifting slowly. `right` stands you on the board and brings her up, head to wind")
        if c.where == "aground":
            if in_f:
                try:
                    import forest as _F
                    md = _F.mist_depth(c.x, c.y, w.hour)
                    out.append(f"she rests on the pine needles: {md:.1f} m of mist here where she needs {_F.needs(c.draft()):.1f} m to float"
                               + (" · lift the board" if c.board and c.c["board"] > 0 else ""))
                except Exception:
                    out.append("she rests on the pine needles in thin mist")
            else:
                out.append(f"she is stuck: {s.get('depth', 0):.2f} m of water where she draws {c.draft():.2f}" + (" · lift the board" if c.board and c.c["board"] > 0 else "") +
                           (" · go astern" if any(e["medium"] == "water" and e["thrust"] > 300 for e in c.engines) else "") + f" · the lake is {'rising' if w.water.trend(c.x) > 0.3 else 'falling' if w.water.trend(c.x) < -0.3 else 'standing'} here")
        aw, awa = s.get("aw", tw), s.get("awa", wrap180(twf - c.hdg))
        if aw < 0.6:
            out.append("feel: no wind on your face to speak of")
        else:
            out.append(f"feel: wind {rel(awa)}, {aw:.1f} m/s across the deck ({abs(awa):.0f} off the bow); the true wind is from {point(twf)} ({twf:.0f}) at {tw:.1f} m/s")
        if c.sail and c.where == "water":
            dr = s.get("drawing")
            words = {"luffing": "LUFFING: the sail shakes and gives nothing (sheet in, or bear away)", "drawing": "drawing well",
                     "stalled": "STALLED: sheeted too hard for this wind angle, all heel and little drive (ease it)",
                     "pushing": "square to the wind and pushing", None: "slack"}[dr]
            out.append(f"sail: sheet {s.get('sheet', 0):.0f}{' (her crew trims it)' if c.c['sheet'] == 'trim' else ''}, {words}" + (f" · reef {c.c['reef']}" if c.c["reef"] else "") +
                       f" · heel {c.heel:.0f} to {'port' if c.heel_side < 0 else 'starboard'}" + (f", hiked {c.c['hike'] * 100:.0f}%" if c.crew else "") +
                       (" · board up" if c.board and c.c["board"] < 0.1 else ""))
        if c.where in ("water", "ground"):
            h = abs(s.get("helm", 0))
            st = c.c["steer"]
            order = "helm by hand" if st is None else f"holding {st[1]:.0f}" if st[0] == "hdg" else f"holding the wind {abs(st[1]):.0f} off the {'starboard' if st[1] > 0 else 'port'} bow"
            out.append(f"helm: {'light' if h < 0.25 else 'firm' if h < 0.6 else 'heavy' if h < 0.95 else 'hard over'}, {order}"
                       + ("; not enough way on to tack, so she is bearing off to gather speed first" if s.get("gather") else "")
                       + ("" if s.get("steerage", True) or c.where == "ground" else " · NO STEERAGE WAY: a rudder needs water moving past it") +
                       "".join(f" · {e['name']} {c.c['throttle'] * 100:+.0f}%" for e in c.engines if c.c["throttle"]))
            cu, cv = s.get("cur", (0, 0))
            cs = math.hypot(cu, cv)
            med = "mist" if in_f else "water"
            out.append(f"rolling at {s.get('sog', 0):.1f} m/s along {c.hdg:.0f}, {'braking' if c.c['brakes'] > 0.1 else 'brakes off'}" if c.where == "ground" else
                       f"way: {s.get('stw', 0):.1f} m/s through the {med} heading {c.hdg:.0f}; over the ground {s.get('sog', 0):.1f} m/s toward {s.get('cog', c.hdg):.0f}"
                       + (f" (leeway {abs(s.get('lee', 0)):.0f})" if abs(s.get("lee", 0)) > 3 and s.get("stw", 0) > 0.3 else "")
                       + (f"; the water itself is moving {point(bearing_of(cu, cv))} at {cs:.2f} m/s" if cs > 0.07 else "")
                       + (" · PLANING" if s.get("plane") else "") + (f" · on the step, {s.get('lift_frac', 0) * 100:.0f}% of her weight on the wing" if c.wing and s.get("lift_frac", 0) > 0.15 else ""))
        if c.where == "ground":
            out.append("she sits on the grass" + (", wings level, rolling" if s.get("sog", 0) > 1 else ""))
        k = water_kind(c.x, c.y)
        if in_f:
            try:
                import forest_visit as FV
                out.append(FV.water_words(w, c))
                out.extend(FV.afloat_senses(w, c))
            except Exception:
                out.append("mist over the pine needles")
        elif k == "lake":
            hs, tp, word = w.water.waves(c.x, c.y)
            tr = w.water.trend(c.x)
            out.append(f"water: {word}" + (f" ({hs:.2f} m)" if hs > 0.05 else "") + f", {s.get('depth', 0):.1f} m deep here; the lake's level here stands {w.water.level(c.x, c.y) * 100:+.0f} cm and is "
                       + ("rising" if tr > 0.4 else "falling" if tr < -0.4 else "at the turn") + f" ({tr:+.1f} cm/min)" if abs(tr) > 0.4 else f"water: {word}" + (f" ({hs:.2f} m)" if hs > 0.05 else "") + f", {s.get('depth', 0):.1f} m deep here; level {w.water.level(c.x, c.y) * 100:+.0f} cm, at the turn")
        elif k and where(c.x, c.y)[1] is not CANALS[0]:
            import stairs                                   # the Flight's own sentences (it imports nothing of ours)
            out.append(stairs.quietly(w, "her plain row", stairs.ROW_LOST, lambda: stairs.row(w, c)))
            view = stairs.quietly(w, "the view from the pound", None, lambda: stairs.view_row(w, c))
            if view:
                out.append(view)
        elif k:
            lk = w.water.lock
            dl = LOCK_Y0 - c.y if c.y < LOCK_Y0 else c.y - LOCK_Y1 if c.y > LOCK_Y1 else 0
            out.append(f"water: the {'Cut' if k == 'cut' else 'lock chamber' if k == 'chamber' else 'upper pound'}, {abs(c.x - CUT_X):.1f} m {'east' if c.x > CUT_X else 'west'} of mid-channel"
                       + (" · your wash is breaking along the bank: she is dragging the canal with her, ease off" if s.get("canal_wash") else "")
                       + (f" · the lock is {dl:.0f} m {'ahead' if abs(wrap180((0 if c.y < LOCK_Y0 else 180) - c.hdg)) < 90 else 'astern'}: {lk.words()}" if k != "chamber" and dl < 200 else "")
                       + (f" · chamber level {lk.level:.1f} m of 2.4: {lk.words()}" if k == "chamber" else ""))
    if c.rope:
        o = c.rope.other(c)
        d, b, r = from_me(c, o.x, o.y)
        out.append(f"rope: {c.rope.state}" + (f", {c.rope.tension:.0f} N" if c.rope.tension else "") + f"; {o.name} is {rnd(d)} m {r}" + (f", {o.z - c.z:+.0f} m {'above' if o.z > c.z else 'below'} you" if abs(o.z - c.z) > 3 else ""))
    hz = ahead(w, c)
    if hz:
        out.append(f"ahead on this track: {hz[2]} in {rnd(hz[0])} m, about {hz[1]:.0f} s")
    # near and middle distance: now
    near, mid = [], []
    if in_f:
        try:
            import forest_visit as FV
            near = [msg for _, _, msg in FV.ring_marks(w, c, crafts)]
            far_line = FV.far_words(w)
        except Exception:
            near = []
            far_line = "the pines close the view beyond the channels"
        far["t"], far["lines"], far["forest"] = w.t, [far_line], True
        if near:
            out.append("near (now): " + " · ".join(near[:6]))
        out.append("far (just now): " + " · ".join(far["lines"]))
        return out
    for cell in w.air.cells:
        if lake_s(cell["x"], cell["y"]) > 1.05:
            continue
        d, b, r = from_me(c, cell["x"], cell["y"])
        env = w.air._env(cell)
        if d > MID + cell["r"] or env < 0.3:
            continue
        what = "a dark patch (a gust)" if cell["du"] > 0 else "a glassy patch (a lull)"
        u, v, _ = w.air.base(cell["x"], cell["y"], 30.0)
        mv = bearing_of(u, v)
        if d < cell["r"]:
            near.append(f"you are inside {what}, {2 * cell['r']:.0f} m across, moving {point(mv)}")
        elif d < NEAR + cell["r"]:
            closing = -((u * 1.1 - c.vx) * (cell["x"] - c.x) + (v * 1.1 - c.vy) * (cell["y"] - c.y)) / d
            near.append(f"{what} {rnd(d - cell['r'])} m {r} ({b:.0f}), {2 * cell['r']:.0f} m across, walking {point(mv)}" +
                        (f": on you in about {(d - cell['r']) / closing:.0f} s" if closing > 0.5 and (d - cell["r"]) / closing < 90 else ", not coming your way"))
        else:
            mid.append(f"{what} {rnd(d)} m {point(b)} ({b:.0f}), walking {point(mv)}")
    for o in crafts:
        if o is not c and o.where != "ashore":
            d, _, _ = from_me(c, o.x, o.y)
            if d <= NEAR:
                near.append(craft_line(w, c, o))
            elif d <= MID:
                mid.append(craft_line(w, c, o))
    isl = getattr(w, "island", None)
    if isl is not None and _ISL.seen(isl, c, w):        # the rooted island (island.py): said only to one who can see it
        d, b, r = from_me(c, isl.x, isl.y)
        if d <= MID:
            (near if d <= NEAR else mid).append(f"the island: {rnd(d)} m {r if d <= NEAR else point(b)} ({b:.0f}), {_ISL.words(isl)}")
    for name, (px, py, kind, _) in PLACES.items():
        d, b, r = from_me(c, px, py)
        if 25 <= d <= NEAR:
            near.append(f"{name}: {rnd(d)} m {r} ({b:.0f})")
    if c.where == "water":
        wk = [wp for wp in w.water.wakes if wp[4] != c.name and w.t - wp[2] < 60 and math.hypot(wp[0] - c.x, wp[1] - c.y) < 80]
        if wk:
            d, b, r = from_me(c, wk[-1][0], wk[-1][1])
            near.append(f"{wk[-1][4]}'s wake lies {rnd(d)} m {r}, still spreading")
    if near:
        out.append("near (now): " + " · ".join(near[:6]))
    if mid:
        out.append("middle distance (now): " + " · ".join(mid[:6]))
    if scan or far.get("t") is None or far.get("forest") or w.t - far["t"] >= FAR_EVERY:
        far["t"], far["lines"], far["forest"] = w.t, far_marks(w, c, crafts), False
        if isl is not None and _ISL.seen(isl, c, w) and from_me(c, isl.x, isl.y)[0] > MID:
            d, b, _ = from_me(c, isl.x, isl.y)         # past the middle distance it is a far mark, to one who can see it by this light. A balloon's
            far["lines"].append(f"the island: {rnd(d)} m {point(b)} ({b:.0f}), {_ISL.words(isl)}")     # helm is this look: at noon, 1,700 m off, mine was told nothing
    age = w.t - far["t"]
    lines = [ln for ln in far["lines"] if not (ln.startswith("the island: ") and isl is not None and from_me(c, isl.x, isl.y)[0] <= MID)]     # never far and middle at once
    out.append(("far (just now): " if age < 2 else f"far (as it was {age:.0f} s ago; `scan` looks again): ") + " · ".join(lines))
    return out


def chart(me=None):
    out = ["the lake, 2.4 km east-west by 1.4 km: sea wind low from the west by day, land wind from the east above about 400 m, and a restless turn between"]
    for name, (x, y, kind, about) in PLACES.items():
        if me is not None and me.where != "ashore":
            d, b, _ = from_me(me, x, y)
            out.append(f"{name}: {rnd(d)} m {point(b)} ({b:.0f}) of you. {about}")
        else:
            out.append(f"{name} ({x:.0f} E, {y:.0f} N of mid-lake): {about}")
    try:
        import forest as F
        s = F.SITE
        if me is not None and me.where != "ashore":
            d, b, _ = from_me(me, s["x"], s["y"])
            out.append(f"{s['name']}: {rnd(d)} m {point(b)} ({b:.0f}) of you. {s['about']}")
        else:
            out.append(f"{s['name']} ({s['x']:.0f} E, {s['y']:.0f} N of mid-lake): {s['about']}")
    except Exception:
        pass
    return out


class Ears:
    """One pilot's hearing. hear() is called every tick and returns the lines that just became true: (words, priority)."""

    def __init__(self):
        self.last = {}
        self.told = set()

    def reset(self):
        self.last, self.told = {}, set()

    def hear(self, w, c, crafts):
        out, s, L = [], c.s, self.last
        for t, words, urgent in c.events:
            out.append((words, 2 if urgent else 1))
        c.events.clear()
        if c.where in ("ashore", "bent", "ditched"):
            return out
        if "tw" not in s:                              # the tick she surfaces, or first floats: nothing felt yet, so nothing to tell
            return out
        tw, twf = s.get("tw", 0.0), s.get("tw_from", 0.0)
        flying = c.where == "air"
        # the wind changing where she is
        if "tw" not in L:
            L["tw"], L["twf"] = tw, twf
        dsp, ddir = tw - L["tw"], wrap180(twf - L["twf"])
        big = abs(dsp) >= max(1.2, 0.3 * L["tw"])
        if flying:
            # In the air this line is for a change of direction worth the name (60 degrees) or of 3 m/s, never for the restless
            # numbers inside the turn, and at most once in half a lake minute: the ladder and the wind row carry the rest.
            # Whose doing (glyphside 5): is she going up or down, or across the ground at a wing's pace? Then SHE went into other
            # air. Only a craft holding still in the sky can say the air changed around her. (On one flight this fired
            # fifteen times through the turn and was wrong about whose doing five times, because it compared heights, not motion.)
            if ((abs(ddir) >= 60 and tw > 1.0) or abs(dsp) >= 3.0) and w.t - L.get("air_said", -1e9) >= 30.0:
                vz = c.vz if c.env else s.get("vario", 0.0)
                if c.env:
                    lead = f"you have {'risen' if vz > 0 else 'sunk'} into different air" if abs(vz) >= 0.5 else "the air around you has changed"
                else:
                    lead = "you have flown into different air" if s.get("sog", 0) > 8 else "the air around you has changed"
                out.append((f"{lead} at {c.z:.0f} m: it now comes from {point(twf)} ({twf:.0f}) at {tw:.1f} m/s" +
                            (", so you drift " + point(twf + 180) if c.env else ""), 1))
                L["air_said"] = w.t
                L["tw"], L["twf"] = tw, twf
        elif big or (abs(ddir) >= 15 and tw > 1.0):
            if False:
                pass
            else:
                bits = []
                if big:
                    bits.append(f"the wind {'freshens' if dsp > 0 else 'eases'} to {tw:.1f} m/s")
                if abs(ddir) >= 15:
                    side = wrap180(L["twf"] - c.hdg)
                    eff = "" if not c.sail else ": a header, it comes more on the nose" if (ddir > 0) == (side < 0) and abs(side) < 100 else ": a lift, it frees you" if abs(side) < 100 else ""
                    bits.append(f"{'it' if bits else 'the wind'} {'veers' if ddir > 0 else 'backs'} {abs(ddir):.0f} to {point(twf)} ({twf:.0f}){eff}")
                # the wind is a sailing boat's business. To a boat under oars or a motor, or lying to her anchor, a shift or a puff
                # is worth telling at her next look and not worth waking her wait for, short of 3 m/s (the Plumb under oars:
                # five waits in a row cut short by the wind backing a few degrees)
                wakes = (c.sail and not c.c.get("anchor") and not (c.c.get("throttle") or 0)) or abs(dsp) >= 3.0
                out.append((" and ".join(bits), 1 if wakes else 0))
            L["tw"], L["twf"] = tw, twf
        if c.env and flying:
            c.know(c.z, s.get("cog", 0), s.get("sog", 0), w.t, "felt")
            L.setdefault("air_z", c.z)
            if s.get("agl", 0) > 40:                # the field coming under her way down, or slipping out from under it
                wd = way_down(c)
                if wd[0] is not None:
                    if not c.spots or w.t - c.spots[-1][0] >= 4.0:
                        c.spots.append((w.t, wd[0], wd[1]))
                        del c.spots[:-8]
                    on = in_field(wd[0], wd[1], 15 if L.get("down_on") else -15)
                    if "down_on" in L and on != L["down_on"]:
                        out.append(("the Long Field has come under your way down: start down now, and by the air you know she comes to the grass "
                                    f"{field_spot(wd[0], wd[1])}, in {mmss(wd[4])}. MODELED, so fairly sure" + (": " + stale_words(w, wd[3]) if stale_words(w, wd[3]) else ""), 2) if on else
                                   (f"the Long Field has slipped out from under your way down, which now ends {miss_words(wd[0], wd[1])}", 1))
                    L["down_on"] = on
        # another craft coming close is said once per pass (from one at anchor: "I was listening, not looking, when you crossed, and
        # the lake's voice didn't say you were there")
        in_f = _in_forest(c)
        for o in crafts:
            if o is c or o.where == "ashore" or (in_f and not _in_forest(o)):
                continue
            d, _, r = from_me(c, o.x, o.y)
            key = "close:" + o.name
            if d < 150 and not L.get(key):
                L[key] = True
                up = o.z - c.z
                doing = "in the air" if o.where == "air" else "on the water" if o.where == "water" else "on the ground"
                out.append((f"{o.name} ({o.owner}) is close, {doing}: {rnd(d)} m {r}" + (f", {abs(up):.0f} m {'above' if up > 0 else 'below'} you" if abs(up) > 5 else ""), 1))
            elif d > 300:
                L[key] = False
        # patches walking toward a craft on the water
        if c.where == "water" and not in_f:
            for cell in w.air.cells:
                if cell["id"] in self.told or w.air._env(cell) < 0.5:
                    continue
                dx, dy = cell["x"] - c.x, cell["y"] - c.y
                d = math.hypot(dx, dy)
                if d > 450 or d < cell["r"]:
                    continue
                u, v, _ = w.air.base(cell["x"], cell["y"], 30.0)
                rvx, rvy = u * 1.1 - c.vx, v * 1.1 - c.vy
                closing = -(rvx * dx + rvy * dy) / d
                if closing < 0.5:
                    continue
                eta = (d - cell["r"]) / closing
                miss = abs(rvx * dy - rvy * dx) / (math.hypot(rvx, rvy) or 1)
                if eta < 40 and miss < cell["r"] * 0.9:
                    self.told.add(cell["id"])
                    b = bearing_of(dx, dy)
                    if cell["du"] > 0:
                        out.append((f"a dark patch is walking toward you across the water, {rel(wrap180(b - c.hdg))}: on you in about {eta:.0f} s, and it is {'a hard one' if cell['du'] > 0.55 else 'a fair puff'} (the water is {'near black' if cell['du'] > 0.55 else 'darker'})", 1))
                    else:
                        out.append((f"a glassy patch is drifting onto you, {rel(wrap180(b - c.hdg))}: a lull, on you in about {eta:.0f} s", 1))
        # heel
        if c.sail and c.where == "water":
            hb = 0 if c.heel < 28 else 1 if c.heel < 42 else 2
            if hb > L.get("heel", 0):
                out.append((f"she is heeling hard, {c.heel:.0f} degrees, the lee rail near the water: ease the sheet, hike, or luff up" if hb == 1 else
                            f"the rail is under at {c.heel:.0f} degrees: she will go over unless the sheet is let fly now", 2))
            L["heel"] = hb
            dr = s.get("drawing")
            if dr != L.get("draw") and dr in ("luffing", "stalled") and s.get("stw", 0) < 1.5 and c.c["sheet"] != "trim" and not (c.c.get("throttle") or 0):
                out.append(("the sail is luffing: it shakes and gives no drive" if dr == "luffing" else "the sail has stalled: sheeted too hard for this angle", 1))
            L["draw"] = dr
        # way
        if c.where != "water":
            L["mv_on"] = False
        if c.where == "water":
            st = s.get("stw", 0.0)
            mv = 0 if abs(st) < 0.2 else 1 if abs(st) > 0.4 else L.get("mv", 0)      # two lines apart, so 0.3 m/s is not told as stopped twice
            # only a craft that was on the water the tick before can lose her way: the tick she touches down has no water
            # speed yet ("lies stopped" was once said at 16.5 m/s)
            if mv < L.get("mv", 0) and not c.c["anchor"] and L.get("mv_on") and "stw" in s:
                thr = c.c.get("throttle") or 0.0
                # stopped with the engine driving is held, not drifting ("lost her way" at 70% ahead, pressed on a bank).
                # But a throttle that asks for a creep, or one backed to stop her, is the pilot's own doing and is not news
                # ("she is held ... the bank, the bottom or the wind has her" two seconds after an astern order
                # in open water; and once 5% of throttle became a real creep, every slow approach would have been told as held)
                wet = [e["top"] for e in c.engines if e["medium"] == "water"]
                asks = max(wet) * thr if wet else (1.0 if thr > 0.1 and c.engines else 0.0)      # the speed this throttle asks of her
                if asks > 0.5:
                    out.append((f"she is held where she is with her engine at {thr * 100:+.0f}%: the bank, the bottom or the wind has her", 1))
                elif abs(thr) < 0.02 or not c.engines:
                    out.append(("she has lost her way and lies stopped" + ("" if s.get("steerage", True) else ": no steerage"), 1))
            L["mv"] = mv if "stw" in s else L.get("mv", 0)
            L["mv_on"] = True
            pl = bool(s.get("plane"))
            if pl != L.get("plane", False):
                out.append((f"she lifts onto the plane at {st:.1f} m/s: the hull hums and the wake goes flat" if pl else "she comes down off the plane", 1))
            L["plane"] = pl
            cw = bool(s.get("canal_wash"))
            if cw and not L.get("cw"):
                out.append(("your wash is breaking along the bank: she is dragging the canal with her. Ease off and she will go as fast for less", 0))
            L["cw"] = cw
            for wp in w.water.wakes[-40:] if not in_f else ():
                if wp[4] != c.name and w.t - wp[2] < 60 and math.hypot(wp[0] - c.x, wp[1] - c.y) < 12 and w.t - L.get("wake_t", -99) > 25:
                    L["wake_t"] = w.t
                    out.append((f"you cross {wp[4]}'s wake: she rocks twice and settles", 0))
                    break
            tr = w.water.trend(c.x)
            sg = 1 if tr > 0.5 else -1 if tr < -0.5 else L.get("seiche", 0)
            if sg != L.get("seiche", 0) and water_kind(c.x, c.y) == "lake":
                if L.get("seiche", 0) != 0:
                    out.append((f"the lake has begun to lean back: the level here is now {'rising' if sg > 0 else 'falling'}, and the slow current turns with it", 0))
                L["seiche"] = sg
        # what lies ahead
        hz = ahead(w, c)
        hb = 0 if not hz or hz[1] > 50 else 1 if hz[1] > 16 else 2
        if hb > L.get("hz", 0) and not (c.where == "air" and c.s.get("agl", 99) < 15):
            out.append((f"{hz[2]} {rnd(hz[0])} m ahead on this track: about {hz[1]:.0f} s", 2 if hb == 2 else 1))
        L["hz"] = hb if hz else 0
        # the vario
        if flying:
            va, au = s.get("vario", 0.0), s.get("air_up", 0.0)
            x = au if (c.engines or c.env) else va
            vb = 0 if x < -2.5 else 1 if x < -1.2 else 2 if x < -0.3 else 3 if x < 0.3 else 4 if x < 1.5 else 5
            if vb != L.get("vb_now", vb):
                L["vb_since"] = w.t
            L["vb_now"] = vb
            if vb != L.get("vb", 2 if not (c.engines or c.env) else 3) and w.t - L.get("vb_since", w.t) >= 3.0:
                tip = s.get("tip", 0.0)
                words = ["heavy sink", "sink", "the steady glide again", "zero sink: the air is holding her up", "lift", "strong lift"][vb] if not (c.engines or c.env) else \
                    ["the air is falling hard", "the air is sinking", "the air is sinking a little", "the air is still again", "the air is rising", "the air is rising strongly"][vb]
                out.append((f"{words}: {'vario ' + format(va, '+.1f') + ', ' if not c.env else ''}the air itself {au:+.1f} m/s"
                            + (f"; your {'left' if tip > 0 else 'right'} wing is being pushed up, so the better air is to your {'left' if tip > 0 else 'right'}" if abs(tip) > 0.25 and not c.env else ""), 1))
                L["vb"] = vb
            agl = s.get("agl", 999.0)
            if c.wing and not c.engines:
                d, spare = field_reach(w, c)
                hf = c.z - 2.0                        # height above the Long Field, not above whatever is underneath
                gate = 0 if hf > 300 else 1 if hf > 150 else 2 if hf > 60 else 3
                if gate > L.setdefault("gate", gate):
                    reach = field_words(c, d) + ", " + (f"within glide with {spare:.0f} m in hand" if spare > 0 else f"OUT of glide by {-spare:.0f} m")
                    out.append(([None, f"300 m: {reach}", f"150 m: time to commit. {reach}", "60 m: " + ("over the field: brakes as you need, hold your speed, let her settle" if in_field(c.x, c.y, 80) else f"not over the field. {reach}")][gate], 2 if gate > 1 else 1))
                L["gate"] = gate
                ap = aim(c) if hf < 150 else None
                if ap and ap[1] != L.get("aim") and (d < 1200 or in_field(c.x, c.y)):
                    out.append((("your aiming point has come onto the field. " if ap[1] else "your aiming point has left the field. ") + ap[0], 2))
                    L["aim"] = ap[1]
                ok = spare > 0
                if "reach" in L and ok != L["reach"] and hf > 60:
                    out.append(("the Long Field has come back within glide" if ok else f"the Long Field has slipped out of glide: {-spare:.0f} m short. Find lift or turn for it", 1 if ok else 2))
                L["reach"] = ok
            if c.env:
                if agl < 80 and c.vz < -2.0 and not L.get("drop"):
                    out.append((f"coming down at {-c.vz:.1f} m/s with {agl:.0f} m left: burn now if you mean to arrest it (she answers slowly)", 2))
                L["drop"] = agl < 80 and c.vz < -2.0
        if c.env:
            fb = 0 if c.fuel > 0.25 * c.env["fuel"] else 1 if c.fuel > 0.1 * c.env["fuel"] else 2
            if fb > L.get("fuel", 0):
                out.append((f"fuel is down to {c.fuel:.0f} kg: " + ("a quarter left, think about where you'll come down" if fb == 1 else "nearly out: land while you still have a burn in hand"), 2 if fb == 2 else 1))
            L["fuel"] = fb
            hot = s.get("temp", 0) > 112
            if hot and not L.get("hot"):
                out.append((f"the envelope is at {s['temp']:.0f} C, near its limit of 120: she can't lift much more than this", 1))
            L["hot"] = hot
        # company
        for o in crafts:
            if o is c or o.where == "ashore" or (c.rope and c.rope.other(c) is o):
                continue
            d = math.sqrt((o.x - c.x) ** 2 + (o.y - c.y) ** 2 + (o.z - c.z) ** 2)
            key = "near_" + o.name
            if d < 90 and not L.get(key):
                _, b, r = from_me(c, o.x, o.y)
                out.append((f"{o.name} ({o.owner}) is close: {rnd(d)} m {r}" + (f", {abs(o.z - c.z):.0f} m {'above' if o.z > c.z else 'below'}" if abs(o.z - c.z) > 10 else ""), 1))
            L[key] = d < (140 if L.get(key) else 90)
        return out


def state_line(w, c):
    """One line of where she is and what she is doing, for the end of anything the lake says unasked."""
    s = c.s
    if c.where == "air" and c.env:
        return f"{c.name}: {s.get('agl', c.z):.0f} m over the {'water' if s.get('over') != 'land' else 'ground'}, {c.vz:+.1f} m/s, drifting {point(s.get('cog', 0))} at {s.get('sog', 0):.1f} m/s, {place_words(c.x, c.y)}"
    if c.where == "air":
        return f"{c.name}: {c.z:.0f} m up, vario {s.get('vario', 0):+.1f}, {s.get('ias', 0):.0f} m/s heading {c.hdg:.0f}, {place_words(c.x, c.y)}"
    if c.where == "water":
        return f"{c.name}: {s.get('stw', 0):.1f} m/s heading {c.hdg:.0f}" + (f", heel {c.heel:.0f}" if c.sail else "") + f", {place_words(c.x, c.y)}"
    if c.where == "under":
        return f"{c.name}: under, keel {c.zd:.1f} m down, {s.get('stw', 0):.1f} m/s heading {c.hdg:.0f}, {place_words(c.x, c.y)}"
    return f"{c.name}: {c.where}, {place_words(c.x, c.y)}"
