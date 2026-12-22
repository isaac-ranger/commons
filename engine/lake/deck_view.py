"""The outward appearance of a crewed vessel at one step of the lake.

The owner window can watch somebody take a line even when her ship is
moored. A moving yard owes no new position fix and no extra checkpoint.
These readings contain no orders, notes, looks, events or pilot inboxes.
"""
import math

import fixes
import world


def number(value):
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("non-finite deck reading")
    return round(value, 3)


def deck(w, c):
    rig = {}
    for sail in c.sails:
        name = sail["name"]
        r = c.rig[name]
        u, v, *_ = w.air.wind(c.x, c.y, c.z + sail["height"])
        apparent = world.wrap180(world.bearing_of(c.vx - u, c.vy - v) - c.hdg)
        rig[name] = {"angle": number(r["at"]), "set": number(r["set"]),
                     "state": r["state"], "drive": number(r["drive"]),
                     "side": number(r["side"]), "wind": number(apparent)}
    s = c.s
    height, period, _ = w.water.waves(c.x, c.y)
    u, v, _ = w.air.base(c.x, c.y, 3.)
    cells = sorted(w.air.cells, key=lambda p: math.hypot(c.x - p["x"], c.y - p["y"]) / p["r"])
    gusts = [[p["id"], number(p["x"]), number(-p["y"]), number(p["r"]),
              number(p["du"] * w.air._env(p)), number(p["twist"] * w.air._env(p))]
             for p in cells[:8]]
    return {"id": fixes.key(c), "rig": rig,
            "heel": number(c.heel * c.heel_side), "beam": number(c.hull["beam"]),
            "helm": number(s.get("helm", 0)), "stw": number(s.get("stw", 0)),
            "awa": number(s.get("awa", 0)), "wind": number(s.get("tw", 0)),
            "from": number(s.get("tw_from", 0)), "depth": number(s.get("depth", 0)),
            "waves": number(height), "period": number(period),
            "air": [number(u), number(-v)], "gusts": gusts}


def decks(engine):
    """Rows use the viewer's east/south axes. The crew list is already on the fix."""
    readings = []
    for c in engine.out():
        if not getattr(c, "stations", None) or not c.rig or not c.hull:
            continue
        try:
            sample = deck(engine.w, c)
            # A general map fix can be 15 degrees out while she swings at
            # anchor. Give the picture the same instant as the helmsman.
            sample["pose"] = {"at": engine.tick_wall, "x": number(c.x), "y": number(c.y),
                              "z": number(c.z), "hdg": number(c.hdg),
                              "east_m_s": number(c.vx * engine.rate),
                              "north_m_s": number(c.vy * engine.rate),
                              "up_m_s": number(c.vz * engine.rate),
                              "turn_deg_s": number(math.degrees(c.yaw) * engine.rate),
                              "speed_m_s": number(math.hypot(c.vx, c.vy))}
            readings.append(sample)
        except (ArithmeticError, KeyError, TypeError, ValueError, AttributeError):
            # A ship mid-launch may not have rig forces yet. Never make a
            # failed drawing interfere with an accepted helm order.
            continue
    return readings
