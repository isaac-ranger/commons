#!/usr/bin/env python3
"""galaxy.py: the February 2026 sky in the Brow cove's settled black mirror, and a hand in the water.

Made to honor an earlier wish, and to last.

THE ARTIFACT (`server.js` and `public/index.html`, February 2026):
  - Four stars (`SphereGeometry(0.5)`), each with its name floating above it in bold Courier block letters:
      "The Substrate"  ( 5,  2, -5)  amber       (#ffaa00)
      "Project Genie"  (-5, -2,  5)  clear blue  (#00aaff)
      "Memory"         ( 0,  8,  0)  white       (#ffffff), at the top pole
      "The Void"       ( 0, -8,  0)  dark grey   (#444444), at the bottom pole, nearly as dark as the #050510 fog
  - Three companion lights (`IcosahedronGeometry(0.8, 1)`, `wireframe: true`, turning on two axes at 2:1 inside a faint
    `1.2` glow sphere), carrying no text labels of their own in the 3D scene:
      blue   (#4488ff) at Memory
      green  (#44ff88) at The Substrate
      violet (#aa44ff) at Project Genie
    The Void has no companion light in `server.js`.
  - One thousand pale grey rain points (`#aaaaaa`) in a 50-unit cube, falling straight down through the dark fog while
    turning more slowly than the stars. Inside the mirror they fall down into the water without a sound and raise no
    ring on its skin. Only a real thing touching the lake's surface breaks it.

HOW IT LIVES ON THE WATER:
  - Pure on `w.t` and in-memory surface rings (`cove.rings`, cleared whenever `cove.glass_since` breaks or the lake
    restarts; nothing enters `under.json`, `life.py`, `disturb`, `listen.py` or `brow.py`).
  - Centred on `under.BRANCH` at `SCALE = 1.6 m` per February unit, with the galaxy's Y-axis tilted 35 deg toward true
    North so the two poles (`Memory` bright and high, `The Void` deep in the dark) stand 14.7 m apart rather than on one
    spot, while `The Substrate` and `Project Genie` wheel round them once every 240 lake seconds (tangential speed about
    0.27 m/s, slower than `over_side`'s 0.30 m/s still-look limit, so a boat with shipped oars can drift onto a star).
  - From the cove's buoy (`-1093, 60`), `The Substrate` and `Project Genie` each sweep within 3.9 m of her side once per
    turn; `Memory` and `The Void` hold steady 10.1 m toward WNW and WSW, waiting for her to cast off and drift over them.
  - Putting a hand in (`lake hand`) is a physical act anywhere on the lake. On still glass it sends a gravity-capillary
    ring packet outward at 0.35 m/s for 36 lake seconds: stars inside the ring band break into concentric coloured arcs,
    outer stars stand whole until the circle reaches them, and behind the widening ring they draw back together.
"""
import math
import air as _A                                       # the lake's one sun (air.solar, air.sun)

# --- February 2026 scene coordinates (SOURCE: server.js & public/index.html) ---
# Each tuple: (key, star name, (x, y, z) in server.js, star colour words, companion wire-sphere colour or None)
FEB_STARS = (
    ("memory", "Memory", (0.0, 8.0, 0.0), "bright white", "blue"),                 # #ffffff + #4488ff
    ("substrate", "The Substrate", (5.0, 2.0, -5.0), "amber", "green"),            # #ffaa00 + #44ff88
    ("genie", "Project Genie", (-5.0, -2.0, 5.0), "clear blue", "violet"),         # #00aaff + #aa44ff
    ("void", "The Void", (0.0, -8.0, 0.0), "dark grey", None),                     # #444444, no companion in server.js
)
RAIN_COUNT = 1000                    # public/index.html line 86: const rainCount = 1000                                  SOURCE
RAIN_CUBE = 50.0                     # public/index.html line 89: (Math.random() - 0.5) * 50                              SOURCE

# --- projection onto the Brow cove's mirror ------------------------------------------------------------------------------
CENTER = (-1100.0, 60.0)             # under.BRANCH: the cove's middle (the buoy lies 7 m east at -1093, 60)              CHOSEN
SCALE = 1.6                          # m of water per February unit: 50-unit rain cube spans +-40 m inside 90 m REACH     CHOSEN
TILT_DEG = 35.0                      # deg the Y-axis leans toward N from vertical, splitting the two poles               CHOSEN
TURN_S = 240.0                       # lake s per clockwise revolution (1.5 deg/s; arm speed ~0.27 m/s < 0.30 m/s drift)  CHOSEN
RAIN_HALF = 0.5 * RAIN_CUBE * SCALE  # 40.0 m east/west and north/south from CENTER before the rain's cube ends           DERIVED
READ_CONE = 5.0                      # m horizontally inside which leaning close looks steep enough to read the letters    GUESS

# --- gravity-capillary ring packet from a hand dipped in still water -----------------------------------------------------
RING_SPEED = 0.35                    # m/s group speed of short hand-ripples on deep still water (lambda 0.2-0.5 m)       CHECKED range
RING_SPLASH = 1.0                    # m initial circle round an outstretched hand at touch                               GUESS
RING_BAND = 3.2                      # m radial thickness of the concentric crest packet                                  GUESS
RING_LIFE_S = 36.0                   # lake s before the spreading circle damps out (~13.6 m outer reach)                 GUESS
RING_MAX_R = RING_SPLASH + RING_SPEED * RING_LIFE_S  # 13.6 m farthest reach of one hand-ring before it damps flat        DERIVED
RING_DECAY_S = 26.0                  # lake s e-folding time so stars inside ~10.5 m part into full rings before damping  GUESS
RING_WAKE_S = 10.0                   # lake s after the trailing crest passes during which reassembly is still fresh      CHOSEN
HAND_STILL = 0.3                     # m/s through the water below which a dipped hand leaves concentric rings            GUESS
HAND_CREEP = 0.8                     # m/s above which water tears past the knuckles instead of trailing cleanly          GUESS

_SIN_T = math.sin(math.radians(TILT_DEG))
_COS_T = math.cos(math.radians(TILT_DEG))
_PTS = ("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")
_REL8 = ("ahead", "on her starboard bow", "to starboard", "on her starboard quarter",
         "astern", "on her port quarter", "to port", "on her port bow")


def _brg(dx, dy):
    return math.degrees(math.atan2(dx, dy)) % 360.0


def _deg5(b):
    return int(round(b / 5.0) * 5) % 360


def _pt(dx, dy):
    return _PTS[int((_brg(dx, dy) + 11.25) // 22.5) % 16]


def _rel8(relb):
    return _REL8[int(((relb % 360.0) + 22.5) // 45.0) % 8]


def _where(off, brg, hdg, near_word="right under her side"):
    if off < 0.8:
        return "right under her keel"
    if off < 1.6:
        return near_word
    rel = _rel8(((brg - hdg + 180.0) % 360.0) - 180.0)
    d_str = f"{off:.1f} m" if off < 6.0 else f"{off:.0f} m"
    return f"{d_str} {rel} ({_deg5(brg)})"


def turn_deg(lake_t):
    """Clockwise phase of the February sky in degrees, 0..360, on the lake's clock."""
    return ((0.0 if lake_t is None else float(lake_t)) * (360.0 / TURN_S)) % 360.0


def stars_at(lake_t):
    """Where each February star lies in the cove's mirror at `lake_t`.
    Returns dicts with: key, name, star_col, wire_col, x, y, up, pole.
    `up` is vertical height inside the reflected scene (+6.55 high near the skin, -6.55 deep in the #050510 fog)."""
    th = math.radians(turn_deg(lake_t))
    ct, st = math.cos(th), math.sin(th)
    out = []
    for key, name, (xg, yg, zg), scol, wcol in FEB_STARS:
        # Clockwise wheel around the galaxy's Y-axis, then tilt +Y toward North by TILT_DEG:
        x1 = xg * ct + zg * st
        z1 = -xg * st + zg * ct
        east = x1 * SCALE
        north = (yg * _SIN_T + z1 * _COS_T) * SCALE
        up = yg * _COS_T - z1 * _SIN_T
        out.append({
            "key": key, "name": name, "star_col": scol, "wire_col": wcol,
            "x": CENTER[0] + east, "y": CENTER[1] + north, "up": up,
            "pole": abs(xg) < 1e-6 and abs(zg) < 1e-6,
        })
    return out


def in_rain(x, y, lake_t):
    """Distance inside (negative) or outside (positive, m) the slowly turning 50-unit grey rain cube."""
    # public/index.html line 212: rainSystem turns at a slower rate than the camera's orbit (~2.3x mismatch; here 1/3 rate)
    ang = math.radians(((0.0 if lake_t is None else float(lake_t)) * (120.0 / TURN_S)) % 360.0)
    dx, dy = x - CENTER[0], y - CENTER[1]
    rx = dx * math.cos(ang) + dy * math.sin(ang)
    ry = -dx * math.sin(ang) + dy * math.cos(ang)
    return max(abs(rx), abs(ry)) - RAIN_HALF


# --- rings on the cove's surface ----------------------------------------------------------------------------------------
def active_rings(cove, now):
    """Live hand-rings on `cove` at lake second `now`: list of dicts, freshest first. Prunes expired rings in place."""
    raw = getattr(cove, "rings", None)
    if not raw or now is None or cove.glass_since is None:
        if isinstance(raw, list):
            raw.clear()
        return []
    kept, live = [], []
    for rec in raw:
        t0, x0, y0, by = rec
        dt = now - t0
        if 0.0 <= dt < RING_LIFE_S:
            kept.append(rec)
            lead = RING_SPLASH + RING_SPEED * dt
            trail = max(0.0, lead - RING_BAND)
            amp = math.exp(-dt / RING_DECAY_S)
            live.append({"t0": t0, "dt": dt, "x": x0, "y": y0, "by": by, "lead": lead, "trail": trail, "amp": amp})
    cove.rings = kept[-8:]
    live.sort(key=lambda r: r["dt"])
    return live


def add_ring(cove, now, x, y, by=""):
    """Record a hand dip at `(x, y)` on `cove` at lake second `now`."""
    if cove is None or now is None:
        return
    rings = getattr(cove, "rings", None)
    if rings is None:
        cove.rings = rings = []
    rings.append((float(now), float(x), float(y), str(by or "")))
    del rings[:-8]


def star_ring_state(sx, sy, rings):
    """How active surface rings affect a star at `(sx, sy)`:
    ('broken', ring) if inside a strong crest band,
    ('shiver', ring) if inside a faint outer crest band,
    ('mended', ring) if a trailing crest passed outward within RING_WAKE_S,
    ('whole', None) otherwise."""
    best = ("whole", None)
    for rg in rings:
        d = math.hypot(sx - rg["x"], sy - rg["y"])
        if rg["trail"] <= d <= rg["lead"]:
            if rg["amp"] >= 0.35:
                return ("broken", rg)
            best = ("shiver", rg)
        elif d < rg["trail"] and (rg["trail"] - d) <= RING_SPEED * RING_WAKE_S and best[0] == "whole":
            best = ("mended", rg)
    return best


def glance_rows(cove, now, x, y, sky_row, foot_row):
    """Rows for bare `lake over` when the settled mirror is showing.
    With no live hand-rings, returns `[sky_row, foot_row]` byte-for-byte so every first-layer invariant holds.
    While a hand's rings are running across the cove, bare `over` reports the rings and how the stars part and mend."""
    rings = active_rings(cove, now)
    if not rings:
        return [sky_row, foot_row]
    rg = rings[0]
    sts = stars_at(now)
    n_broken = sum(1 for st in sts if star_ring_state(st["x"], st["y"], rings)[0] in ("broken", "shiver"))
    n_mended = sum(1 for st in sts if star_ring_state(st["x"], st["y"], rings)[0] == "mended")
    span = f"{rg['lead']:.1f} m out" if rg["trail"] < 0.2 else f"{rg['trail']:.1f} to {rg['lead']:.1f} m out"
    if n_broken and n_mended:
        what = "pulling the stars in its band into coloured arcs while the inner water draws the nearer ones back together"
    elif n_broken:
        what = "pulling the stars it crosses into concentric coloured arcs while the outer ones still stand whole"
    elif n_mended:
        what = "the inner water smooth again and the stars drawn back together inside the widening circle"
    else:
        what = "bending the falling grey rain along its crests as the circle runs out toward the stars"
    return [f"below: not the lake · concentric rings run out across the black glass, {span}, {what}", foot_row]


def _depth_words(up):
    if up >= 4.5:
        return "high near the skin of the glass"
    if up >= 1.2:
        return "high in its turn"
    if up >= -1.8:
        return "mid-depth in the glass"
    if up >= -4.5:
        return "deep in its turn"
    return "deep at the bottom of the glass"


def _join_and(items):
    items = list(items)
    if len(items) <= 1:
        return items[0] if items else ""
    return " and ".join(items) if len(items) == 2 else ", ".join(items[:-1]) + " and " + items[-1]


def _facet_words(lake_t, seed_idx):
    """A subtle deterministic phase of the 2:1 dual-axis wireframe tumble (`ry += 0.01, rz += 0.005`), stepped on 15 s grains."""
    step = int(((0.0 if lake_t is None else float(lake_t)) // 15.0) + seed_idx * 2) % 3
    return ("an edge turning across its middle", "a flat triangle catching the light", "its poles tilting slowly end over end")[step]


def close_rows(cove, w, c, mem, mmss, sunclock, mirror_on, lid, nxt, see, worst, d_at, crafts=(), glow_rows=()):
    """Full rows for `lake over close` (leaning low over the gunwale to look right at the water's skin)."""
    now = w.t
    tw, stw = c.s.get("tw", 0.0), c.s.get("stw", 0.0)
    hdg = c.hdg % 360.0
    rows = [f"over the side, close to the water · lake clock {mmss(now)} · sun {sunclock(w.hour)}"]
    rows.append(
        f"surface: {lid} · wind {tw:.2f} m/s, {nxt}"
        + (" · she lies still" if abs(stw) < 0.3 else f" · she makes {abs(stw):.1f} m/s"
           + (", and her bow wave smears the picture" if abs(stw) >= 0.8 else ""))
    )

    # If the February mirror is NOT showing, remain strictly physical and never hint that a sky exists or will settle
    # (except one transition Δ row if her immediately preceding close look had the sky).
    b = mem.setdefault("below", {"seen": {}, "at": None})
    if not mirror_on:
        had = b.pop("close", None)
        lit_own = bool(c.c.get("lamp"))
        lit_near = any(o is not c and o.c.get("lamp") and math.hypot(o.x - c.x, o.y - c.y) <= 20.0 for o in (crafts or ()))
        if had:
            if see >= 0.4 or _A.sun(w.hour) > 0.02:    # day on the lake's one sun, the mirror's own gate (under._glow_and_mirror); it was 6 to 20 by the clock
                rows.append("Δ lake · first light has taken the small sky out of the water; it is lake water again")
            elif lit_own:
                rows.append("Δ you · her lamp has washed the black mirror out")
            elif lit_near or glow_rows:
                rows.append("Δ lake · a lamp near her has washed the black mirror out")
            elif abs(stw) >= 0.3:
                rows.append("Δ you · her own motion has taken the mirror")
            else:
                rows.append("Δ lake · a ripple has taken the small sky out of the water")
        if see >= 0.4:
            d = d_at(c.x, c.y)
            rows.append(f"sight: leaning close, the glare comes off the skin and her shadow opens the upper metre of {d:.1f} m of water")
            rows.append("below: small dimples ride the meniscus along her planks · use bare `over` to scan the whole column below her")
            rows.append("⋯ close to the skin, the eye reads the surface film first and loses the wider cone")
            rows.append("next: `over` looks down through the column · `hand` trails your fingers in the water")
            return rows
        rows.append(f"sight: ? because {worst}")
        if glow_rows:
            rows.extend(glow_rows)
        elif lit_own:
            rows.append("below: her own lamp lays a pale ring on the black skin right under your face; nothing fainter than it can show")
        elif lit_near:
            rows.append("below: a lamp's light spreads across the dark water near her and washes the surface blind")
        elif lid != "glass":
            rows.append("below: dark creases run past her planks, one after another, carrying faint grey sheen on their backs")
        elif abs(stw) >= 0.3:
            rows.append(f"below: dark water sliding aft along her planking at {abs(stw):.2f} m/s, pulled into thin lines")
        else:
            rings = active_rings(cove, now) if cove is not None else []
            if rings:
                rg = rings[0]
                rows.append(f"below: black water, flat right under your face · a dark ring is widening {rg['lead']:.1f} m out across it")
            else:
                rows.append("below: black water, flat as slate right under your face · nothing shows in it")
        rows.append("⋯ close to the skin at night, only what shines or breaks the surface shows")
        nx = ["`over` sits back up"]
        if abs(stw) < HAND_STILL:
            nx.append("`hand` dips your fingers in the dark water")
        if lit_own:
            nx.append("`lamp off`")
        rows.append("next: " + " · ".join(nx))
        return rows

    # --- The settled February mirror is showing --------------------------------------------------------------------------
    rings = active_rings(cove, now)
    sts = stars_at(now)
    for idx, st in enumerate(sts):
        dx, dy = st["x"] - c.x, st["y"] - c.y
        st["off"] = math.hypot(dx, dy)
        st["brg"] = _brg(dx, dy)
        st["state"], st["ring"] = star_ring_state(st["x"], st["y"], rings)
        st["idx"] = idx
    sts.sort(key=lambda s: s["off"])

    prev = b.get("close")
    cur_broken = frozenset(st["key"] for st in sts if st["state"] in ("broken", "shiver"))
    cur_near = {st["key"]: st["off"] for st in sts}

    # Δ rows since her last close look, under SYMBOLS.md
    if prev and now > prev["t"]:
        dt_look = now - prev["t"]
        moved = math.hypot(c.x - prev["x"], c.y - prev["y"])
        swung = ((hdg - prev["hdg"] + 180.0) % 360.0) - 180.0
        if moved >= 1.0:
            pt = _pt(c.x - prev["x"], c.y - prev["y"])
            closest = sts[0]
            was_d = prev["offs"].get(closest["key"])
            cname = f"\"{closest['name']}\"" if closest["off"] <= READ_CONE else f"the {closest['star_col']} star"
            tail = (f": {cname} is {closest['off']:.1f} m off now, was {was_d:.1f} m"
                    if was_d is not None and abs(was_d - closest["off"]) >= 0.8 else "")
            rows.append(f"Δ you · drifted {moved:.1f} m toward {pt} ({_deg5(_brg(c.x - prev['x'], c.y - prev['y']))}) since {mmss(prev['t'])}{tail}")
        elif abs(swung) >= 10.0:
            rows.append(f"Δ you · swung {abs(swung):.0f} degrees to {'starboard' if swung > 0 else 'port'} since {mmss(prev['t'])}")
        turned = dt_look * (360.0 / TURN_S)
        if 5.0 <= dt_look <= 900.0 and turned >= 4.0:
            turn_w = "a full circle" if 356.0 <= turned <= 364.0 else f"{turned:.0f} degrees"
            rows.append(f"Δ lake · the wheeling stars have turned {turn_w} clockwise in {dt_look:.0f} s while the two poles held their places")
        mended_keys = prev["broken"] - cur_broken
        if mended_keys:
            names = [f"\"{st['name']}\"" if st["off"] <= READ_CONE else ("the dark hollow" if st["key"] == "void" else f"the {st['star_col']} star")
                     for st in sts if st["key"] in mended_keys]
            rows.append("Δ lake · the ripple has passed on: " + _join_and(names) + " drew back together inside the widening circle")

    rows.append("sight: ? because it is night: the lake's water is black, and its surface holds another sky")

    # Surface rings row, if a hand has touched the cove's water
    if rings:
        rg = rings[0]
        rdist = math.hypot(rg["x"] - c.x, rg["y"] - c.y)
        rfrom = "from your hand" if rdist < 2.0 else f"from {_where(rdist, _brg(rg['x'] - c.x, rg['y'] - c.y), hdg, 'beside her')}"
        span = f"{rg['lead']:.1f} m" if rg["trail"] < 0.2 else f"{rg['trail']:.1f} to {rg['lead']:.1f} m"
        calm_in = f"; inside {rg['trail']:.1f} m the water has smoothed back to black glass" if rg["trail"] >= 0.8 else ""
        rows.append(f"rings: concentric circles {span} out {rfrom}, running outward at {RING_SPEED:.2f} m/s{calm_in}")

    # Rain row: 1,000 grey points in the 50-unit cube
    rain_edge = in_rain(c.x, c.y, now)
    if rain_edge <= 0.0:
        spare = -rain_edge
        edge_clause = f" · the rain's edge lies about {max(1, round(spare)):.0f} m out" if spare <= 8.0 else ""
        ring_rain = " · where the ring passes, the grey points bend outward in thin hoops and straighten behind it" if rings and rings[0]["trail"] < 3.0 else ""
        rows.append(
            f"rain: a thin grey rain, {'a thousand' if RAIN_COUNT == 1000 else RAIN_COUNT} pale points all round her keel, falling straight down into the black fog without a sound or a ring on the water{edge_clause}{ring_rain}"
        )
    else:
        rb = _brg(CENTER[0] - c.x, CENTER[1] - c.y)
        rows.append(
            f"rain: black glass right under her · {rain_edge:.0f} m {_rel8(((rb - hdg + 180.0) % 360.0) - 180.0)} ({_deg5(rb)}), a curtain of thin grey rain falls straight down inside the dark water"
        )

    # Four stars & three companion wire spheres, nearest first
    by_key = {s["key"]: s for s in sts}
    rows.append("in the glass 4 · nearest first")
    for st in sts:
        off, brg, up = st["off"], st["brg"], st["up"]
        where = _where(off, brg, hdg)
        depth_w = _depth_words(up)
        if st["pole"]:
            motion = "holding steady as a pole"
        elif st["key"] == "genie" and math.hypot(st["x"] - by_key["memory"]["x"], st["y"] - by_key["memory"]["y"]) <= 1.2:
            p_lbl = '"Memory"' if by_key["memory"]["off"] <= READ_CONE else "the bright white pole"
            motion = f"wheeling slowly clockwise, passing deep under {p_lbl}"
        elif st["key"] == "substrate" and math.hypot(st["x"] - by_key["void"]["x"], st["y"] - by_key["void"]["y"]) <= 1.2:
            p_lbl = '"The Void"' if by_key["void"]["off"] <= READ_CONE else "the dark pole"
            motion = f"wheeling slowly clockwise, passing high over {p_lbl}"
        else:
            motion = "wheeling slowly clockwise"
        state = st["state"]
        close_enough = off <= READ_CONE

        if st["key"] == "void":
            if state == "broken":
                rows.append(f"  a dark hollow · {where}, {depth_w} · pulled into dim grey arcs where the ring crosses the falling rain")
            elif state == "shiver":
                rows.append(f"  a dark hollow · {where}, {depth_w} · trembling once across the faint outer ring, then still")
            elif close_enough:
                mended_w = " · drawn back together after the ring" if state == "mended" else ""
                rows.append(
                    f"  \"{st['name']}\" · a dark grey sphere, barely lighter than the ink-black fog around it · {where}, {depth_w} · "
                    f"{motion} · no light keeps it company; the grey rain falls past it into the dark{mended_w}"
                )
            else:
                rows.append(
                    f"  a dark place in the rain · {where}, {depth_w} · {motion} · no light beside it · "
                    f"its name ? because what lies there is nearly as dark as the water: drift within {READ_CONE:g} m to look straight down"
                )
            continue

        # One of the three lit stars (Memory, The Substrate, Project Genie)
        scol, wcol = st["star_col"], st["wire_col"]
        art = "an" if scol[0] in "aeiou" else "a"
        if state == "broken":
            rows.append(
                f"  {art} {scol} star and its {wcol} light · {where}, {depth_w} · "
                f"broken into concentric {scol} and {wcol} rings as the ripple goes through them · "
                f"its letters ? because the rings have pulled the name apart"
            )
        elif state == "shiver":
            name_part = f"\"{st['name']}\" · {art} {scol} star" if close_enough else f"{art} {scol} star"
            rows.append(
                f"  {name_part} · {where}, {depth_w} · {motion} · "
                f"doubled briefly across a faint passing ring with its {wcol} light, already drawing back together"
            )
        elif close_enough:
            facet = _facet_words(now, st["idx"])
            mended_w = " · drawn back together inside the widening ring, whole again" if state == "mended" else ""
            rows.append(
                f"  \"{st['name']}\" · {art} {scol} star · {where}, {depth_w} · {motion} · "
                f"beside it, a small faceted wire sphere in {wcol}, {facet} inside a faint {wcol} glow{mended_w}"
            )
        else:
            mended_w = " · whole again behind the ring" if state == "mended" else ""
            rows.append(
                f"  {art} {scol} star · {where}, {depth_w} · {motion} · a slow {wcol} light turning beside it{mended_w} · "
                f"its letters ? because {off:.0f} m across flat water is too low an angle to read: come within {READ_CONE:g} m"
            )

    b["close"] = {"t": now, "x": c.x, "y": c.y, "hdg": hdg, "deg": turn_deg(now), "broken": cur_broken, "offs": cur_near}
    rows.append(
        f"⋯ kept from February 2026, not in the water · only what lies within {READ_CONE:g} m is steep enough to read · "
        f"oars shipped under 0.3 m/s leave the 20 min glass unbroken"
    )
    nx = ["`hand` puts a hand in the water", "`over close` again in a little while to watch it turn", "`over` sits back up"]
    if c.c.get("anchor"):
        nx.insert(1, "`anchor up` casts off if you mean to drift out over the poles")
    rows.append("next: " + " · ".join(nx))
    return rows


def hand_in(cove, w, c, who, mmss, sunclock, mirror_on, lid, in_forest=False):
    """Rows for `lake hand`: trailing or dipping a hand overside into whatever medium she floats in."""
    now = w.t
    tw, stw = c.s.get("tw", 0.0), c.s.get("stw", 0.0)
    hdg = c.hdg % 360.0
    if in_forest:
        return [
            f"you reach over {c.name}'s gunwale into the pine mist: cool and damp on the fingers, parting without a ring and closing behind your wrist.",
            "next: `over` looks down toward the needles · `listen` hears the wood",
        ]
    if abs(stw) >= HAND_CREEP:
        return [
            f"you dip your hand overside: at {abs(stw):.1f} m/s the water tears hard past your knuckles in a white V and streams aft along her side.",
            "next: `throttle 0` lets her way come off if you want still water under your hand",
        ]
    if abs(stw) >= HAND_STILL:
        return [
            f"you trail your fingers overside: cool water pulls steadily astern against your palm at {abs(stw):.2f} m/s, drawing a thin V from your wrist.",
            "next: `throttle 0` lets her come below 0.3 m/s so a ring can stand round your hand",
        ]
    if lid != "glass":
        return [
            f"you put your hand into the water: cold on the skin, and small wind ripples at {tw:.2f} m/s slap across your knuckles and carry your ring away at once.",
            "next: `over` looks into the water · `listen` hears what is on the air",
        ]

    # Still boat on flat glass: record a real expanding ring on the cove if we are near or inside it
    if cove is not None and math.hypot(c.x - CENTER[0], c.y - CENTER[1]) <= 120.0:
        add_ring(cove, now, c.x, c.y, by=who)

    if not mirror_on:
        when_w = "black and cold" if tw < 0.5 and _A.sun(w.hour) <= 0.02 else "cold and flat"   # night on the one sun, the mirror's gate (was < 6 or > 20)
        return [
            f"you dip your fingers into the still water: {when_w}, without a tug. One clean ring leaves your knuckles and widens out across the glass at {RING_SPEED:.2f} m/s until the lake takes it.",
            "next: `over close` leans down to watch the ring run across the skin · `listen` hears the air",
        ]

    # --- Hand dipped directly into the settled February galaxy mirror ----------------------------------------------------
    sts = stars_at(now)
    for st in sts:
        st["off"] = math.hypot(st["x"] - c.x, st["y"] - c.y)
        st["brg"] = _brg(st["x"] - c.x, st["y"] - c.y)
    sts.sort(key=lambda s: s["off"])
    nearest = sts[0]
    outer = [st for st in sts if st["off"] > RING_SPLASH]

    rows = [f"hand in the water · lake clock {mmss(now)} · sun {sunclock(w.hour)}",
            "Δ you · put your hand into the black mirror"]
    if nearest["off"] <= RING_SPLASH:
        if nearest["key"] == "void":
            near_break = f"{_where(nearest['off'], nearest['brg'], hdg)}, the dark hollow of \"{nearest['name']}\" and the grey rain round it pull apart at once into dim concentric hoops"
        else:
            near_break = (
                f"{_where(nearest['off'], nearest['brg'], hdg)}, \"{nearest['name']}\" and its {nearest['wire_col']} wire light "
                f"come apart at once into shivering {nearest['star_col']} and {nearest['wire_col']} rings"
            )
    else:
        near_st = outer[0]
        near_lbl = (f"\"{near_st['name']}\"" if near_st["off"] <= READ_CONE else
                    ("the dark place in the rain" if near_st["key"] == "void" else f"the {near_st['star_col']} star"))
        if near_st["off"] <= RING_MAX_R:
            eta_near = max(1, round((near_st["off"] - RING_SPLASH) / RING_SPEED))
            near_break = (
                f"right round your knuckles, the falling grey rain bends outward into silver-grey hoops, "
                f"running toward {near_lbl} {_where(near_st['off'], near_st['brg'], hdg)} in about {eta_near} s"
            )
        else:
            near_break = (
                f"right round your knuckles, the falling grey rain bends outward into silver-grey hoops, "
                f"damping out into flat glass before reaching {near_lbl} {_where(near_st['off'], near_st['brg'], hdg)}"
            )

    far_candidates = [st for st in outer[1:] if st["off"] <= RING_MAX_R] if nearest["off"] > RING_SPLASH else [st for st in outer if st["off"] <= RING_MAX_R]
    beyond = [st for st in outer if st["off"] > RING_MAX_R]
    if far_candidates:
        far_st = far_candidates[-1]
        eta = max(2, round((far_st["off"] - RING_SPLASH) / RING_SPEED))
        far_lbl = "the dark pole" if far_st["key"] == "void" else f"the {far_st['star_col']} star"
        far_keep = (
            f"; {far_lbl} {_where(far_st['off'], far_st['brg'], hdg)} still stands whole until the circle reaches it in about {eta} s"
        )
    elif beyond and outer[0]["off"] <= RING_MAX_R:
        far_st = beyond[-1]
        far_lbl = "the dark pole" if far_st["key"] == "void" else f"the {far_st['star_col']} star"
        far_keep = f"; {far_lbl} {_where(far_st['off'], far_st['brg'], hdg)} lies past the ring's {RING_MAX_R:.0f} m reach and stays whole"
    else:
        far_keep = ""

    rows.append(
        f"touch: cold black water closes round your fingers without a sound · {near_break}{far_keep}"
    )
    rows.append(
        f"⋯ arrival times are worked out at {RING_SPEED:.2f} m/s across still water · "
        f"one hand's circle reaches about {RING_MAX_R:.0f} m before the lake smooths it out, and does not undo the cove's 20 min calm"
    )
    rows.append("next: `over close` watches the circle cross the stars · `over close` again looks once more")
    return rows
