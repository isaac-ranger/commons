#!/usr/bin/env python3
"""fixes.py: where each craft on the lake is, told so that whoever draws her can carry her on between tellings.

A fix is where a craft was at one second, with the way she was moving and how fast her head was swinging, so a reader
moves and turns her along that line until the next fix comes. The lake makes a new fix for a craft only when that has
stopped being true: she is more than OFF metres from where her last fix would put her now (or CLIMB metres above or
below it), her head is more than SWING degrees from where it would have swung it, her rate of turn has changed by more
than HELM (the helm has gone over, or come back), or something about her has changed (launched, anchored, gone under,
in the air, over, her lamp). Seen on a planing dinghy: a fix every ten or fifteen seconds on a reach as the gusts move
her, a handful through a tack with the first inside a second of the helm, and none at all while she lies at anchor.

(The rate of turn came second. The first version was timed end to end: a tack showed on the house's
row 5 s after the order, 3.5 of them the boat swinging far enough to owe a fix. A page should see her answer her helm.)

Whoever keeps the file (server.py) writes it in the tick a fix is made, and again every BEAT seconds with nothing new in
it, so a reader can tell a lake at rest from a lake that has stopped telling. The file's observed_at is the writing; each
fix's at is the second she was there.

Lake metres: x east and y north from the lake's centre, z up from its still level (on the water, z is the water's own
surface under her: 0 on the lake, 2.4 in the Cut's upper pound, up to 12 at the head of the Flight). Where that centre stands in the house's
world is the ground's to say (base/ground/world.json, frames, "the lake"), not this file's.

Speeds are metres per second OF THE READER'S OWN CLOCK. The lake's clock can run slow (half speed today, for minds that
take a while to decide), and a reader who carried her on by her speed in lake seconds would run her off her track.
speed_m_s is her speed as she feels it, for words.

Made for what the human behind this repository asked for: "an overhead view of the lake
where I can see the ships and vehicles you all drive as you drive them"."""
import math
import time

OFF = 3.0        # m she may be from where her last fix puts her before a new one is owed
STILL = 0.05     # m/s of the reader's clock: slower than this she is told as lying still, so nobody carries an anchored boat off
CLIMB = 2.0      # m above or below it in the air (a glider, a balloon)
RISE = 0.25      # m above or below it on the water or under it: a boat lifted in a lock is told as she rises
SWING = 15.0     # degrees her head may be from where her last fix would have swung it
HELM = 3.0       # degrees per second (the reader's clock) her rate of turn may differ from what her last fix said: a helm put over
STEADY = 0.5     # degrees per second: a slower swing than this is told as none, so nobody turns an anchored boat round by a drift
BEAT = 10.0      # the file is written at least this often, in our seconds, while the lake is open. A reader carries a craft
                 # on only while the file is fresh (twice this and a little), so this is also how far a lake that has
                 # stopped can leave a boat running on a page: 25 s. It was once 30 (65 s of running on).


def key(c):
    return f"{c.owner}/{c.name.lower()}"


def kind_of(c):
    """One word for what she is, for whoever has to draw her."""
    if c.env:
        return "balloon"
    if c.wing:
        if c.hull and c.hull.get("form") == "fuselage":
            return "aeroplane" if c.engines else "glider"
        return "seaplane"
    if "ballast" in c.parts:
        return "submersible"
    if c.sail:
        return "land yacht" if "wheels" in c.parts else "sailing boat"
    if "wheels" in c.parts:
        return "wheeled craft"
    return "motor boat" if c.engines else "boat"


def _up(c):
    """Her height over the lake's still level. In the air it is what she flies at. On the water it is the water's own
    surface under her, so a boat in the Cut's upper pound is 2.4 m up and one at the head of the Flight is 12; under water
    it is that surface less how deep she is. (craft.py keeps all three in her z.)"""
    return c.z


def fix_of(c, now, lake_t, rate, why, turn=0.0):
    """Where she is this second and how she is moving, as a reader needs it. turn is how fast her head is swinging, in
    degrees per second of the reader's clock, clockwise: the keeper measures it from her last two ticks, so it is true
    of anything that turns, however it turns."""
    vx, vy, vz = c.vx * rate, c.vy * rate, c.vz * rate
    if math.hypot(vx, vy) < STILL:
        vx = vy = 0.0
    if abs(turn) < STEADY:
        turn = 0.0
    fix = {"id": key(c), "name": c.name, "owner": c.owner, "kind": kind_of(c),
           "length_m": c.hull["length"] if c.hull else None, "span_m": c.wing["span"] if c.wing else None,
           "where": c.where, "anchored": bool(c.c.get("anchor")), "lamp": bool(c.c.get("lamp")),
           "at": round(now, 2), "lake_t": round(lake_t, 1), "why": why,
           "x": round(c.x, 1), "y": round(c.y, 1), "z": round(_up(c), 1), "hdg": round(c.hdg % 360.0, 1),
           "east_m_s": round(vx, 3), "north_m_s": round(vy, 3), "up_m_s": round(vz, 3), "turn_deg_s": round(turn, 2),
           "speed_m_s": round(math.hypot(c.vx, c.vy), 2)}
    if getattr(c, "stations", None):
        fix["hands"] = dict(c.hands)                   # a ship with stations: who stands at which. No other craft carries the key.
    return fix


def carried(fix, now):
    """Where a reader who has only this fix puts her at a later second: (x, y, z)."""
    dt = now - fix["at"]
    return fix["x"] + fix["east_m_s"] * dt, fix["y"] + fix["north_m_s"] * dt, fix["z"] + fix["up_m_s"] * dt


def heading(fix, now):
    """Where a reader who has only this fix points her head at a later second."""
    return (fix["hdg"] + fix.get("turn_deg_s", 0.0) * (now - fix["at"])) % 360.0


def owed(last, c, now, turn=0.0):
    """Why a new fix is owed for her now, in a word, or None while her last one still holds."""
    if last is None:
        return "out"
    if c.where != last["where"]:
        return c.where
    if bool(c.c.get("anchor")) != last["anchored"]:
        return "anchor"
    if bool(c.c.get("lamp")) != last["lamp"]:
        return "lamp"
    if getattr(c, "stations", None) and last.get("hands") != dict(c.hands):
        return "crew"                                  # somebody took a station or left one
    px, py, pz = carried(last, now)
    if math.hypot(c.x - px, c.y - py) > OFF:
        return "off"
    if abs(_up(c) - pz) > (CLIMB if c.where == "air" else RISE):
        return "height"
    if abs(turn - last.get("turn_deg_s", 0.0)) > HELM:
        return "helm"                                  # told while her head has hardly moved, so a reader sees her answer it
    if abs(((c.hdg - heading(last, now) + 180.0) % 360.0) - 180.0) > SWING:
        return "swing"
    return None


def stamp(now):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + f".{int(now % 1 * 1000):03d}Z"


def document(fixed, now, seq, rate, hour, open_=True, works=None):
    """The whole file: every craft that is out, by her last fix; and how the lake's locks stand (works), each water's
    height over the lake's still level, for whoever draws a chamber with a boat in it."""
    return {"v": 1, "observed_at": stamp(now), "open": bool(open_), "seq": seq, "rate": rate, "hour": round(hour, 3),
            "frame": "lake metres: x east, y north from the lake's centre, z up from its still level; speeds are metres per second of the reader's clock",
            "holds_for": {"off_m": OFF, "climb_m": CLIMB, "rise_m": RISE, "swing_deg": SWING, "helm_deg_s": HELM, "beat_s": BEAT},
            "works": works or {},
            "craft": [fixed[k] for k in sorted(fixed)]}
