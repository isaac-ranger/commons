"""The rooted island.

A small island on the end of a line made fast to the lake bed. One law: its lift follows its warmth, and its warmth
follows the sun, late. Cold, it rests on the water and sits still. Warmed, it rises on its root, and the wind at its
own height lays it over. Nobody steers it and it has no controls. The root is the lake's own rope with one end made
fast, and for this first layer it holds: no weak link, on this rope only.

Nothing here knows about craft or pilots. server.py steps it with the lake's clock; frame.py and sense.py ask words()
what to say of it, and seen() whether the one looking can see it at all.

ASSUMED, and open to argument: LMAX, CDA and MASS. They were chosen on paper so that it stands
between about 40 and 52 m by day at its mooring and pulls well under what parts a tow rope.
"""
import math

import world as W
from craft import Rope, ROPE_LEN, WEAK_LINK

MOORING = (-750.0, 300.0)       # read as 7.8 to 9.1 m under the whole lean, 131 m off the nearest straight road
ROOT_LEN = ROPE_LEN             # the lake's rope, 60 m, bed to island
LMAX = 2000.0                   # N of spare lift when it is as warm as the sun can make it
CDA = 40.0                      # m2 of drag area the wind has to push on
MASS = 400.0                    # kg the wind and the root have to move
QC = 0.30                       # the warmth at which it weighs nothing
LAG = 300.0                     # s: its warmth follows the sun two lake hours late
LIFT_OFF = 20.0                 # N of spare lift before it leaves the water, so it does not chatter at the threshold
STEP_MAX = 0.25                 # s: the longest piece of time it is ever moved through at once (the lake's own tick)
SIGHT = 2500.0                  # m it can be seen from at noon; a twenty-fifth of that in the dark (the pibal's rule)


class Root(Rope):
    """The island's own rope. It holds: the tow ropes keep their weak link, this one has none."""
    link = None


class Bed:
    """The made-fast end: a point on the lake bed that goes nowhere and says nothing."""

    def __init__(self, x, y):
        self.name = "the lake bed"
        self.x, self.y = x, y
        self.depth = W.depth(x, y)
        self.z = -self.depth
        self.vx = self.vy = self.vz = 0.0
        self.rope, self.rope_f = None, (0.0, 0.0, 0.0)

    def say(self, *a, **k):
        pass


class Island:
    name = "the island"

    def __init__(self, mx=MOORING[0], my=MOORING[1]):
        self.mx, self.my = mx, my
        self.bed = Bed(mx, my)
        self.x, self.y, self.z = mx, my, 0.0
        self.vx = self.vy = self.vz = 0.0
        self.q, self.t, self.where = 0.0, 0.0, "water"
        self.rope, self.rope_f = None, (0.0, 0.0, 0.0)
        self.news = []                        # (lake time, words): what a watcher could be told has changed
        self.root = Root(self.bed, self)

    def say(self, *a, **k):                   # what its rope says to a craft (slack, taut) is not news to an island
        pass

    def lift(self):
        """Newtons of spare lift. Below nothing when it is cold: then it weighs on the water."""
        return LMAX * (self.q - QC) / (1.0 - QC)

    def step(self, w, dt):
        """One step of the lake's clock. A long step is cut into pieces no longer than STEP_MAX here, so no caller has to
        know how fine the island needs its time: at 1.0 s whole it ran away (seed 1, lake hour 13.92)."""
        n = max(1, math.ceil(dt / STEP_MAX - 1e-9))
        for _ in range(n):
            self._piece(w, dt / n)

    def _piece(self, w, dt):
        self.t = w.t
        self.q += (W.sun(w.hour) - self.q) * dt / LAG
        lift = self.lift()
        if self.where == "water":
            if lift < LIFT_OFF:
                return                        # resting, it sits still (swinging to its rode is a later layer)
            self.where = "air"
            self.news.append((w.t, "the island lifted off the water"))
        u, v, wz, _ = w.air.wind(self.x, self.y, max(self.z, 1.0))
        rx, ry, rz = u - self.vx, v - self.vy, wz - self.vz
        k = 0.5 * W.RHO_A * CDA * math.sqrt(rx * rx + ry * ry + rz * rz)      # the air drags it toward the air's own motion
        self.root.step(w.t)
        fx, fy, fz = self.rope_f
        self.vx += (k * rx + fx) / MASS * dt
        self.vy += (k * ry + fy) / MASS * dt
        self.vz += (k * rz + fz + lift) / MASS * dt
        self.x += self.vx * dt
        self.y += self.vy * dt
        self.z += self.vz * dt
        if self.z <= 0.0:
            self.z = 0.0
            if lift < LIFT_OFF:               # cooled: it comes down onto the water where the wind had laid it, and stays
                self.vx = self.vy = self.vz = 0.0
                self.where = "water"
                self.rope_f, self.bed.rope_f = (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)
                self.root.tension = 0.0
                self.news.append((w.t, "the island settled onto the water"))
            else:
                self.vz = max(self.vz, 0.0)


def attach(w, mx=MOORING[0], my=MOORING[1]):
    """Put the island in this world, where frame.py and sense.py look for it."""
    w.island = Island(mx, my)
    return w.island


def seen(isl, c, w):
    """Can the one looking see it? By day from across the lake; in the dark only from close by."""
    off = math.sqrt((isl.x - c.x) ** 2 + (isl.y - c.y) ** 2 + (isl.z - c.z) ** 2)
    return off <= SIGHT * (0.04 + 0.96 * W.sun(w.hour))


def words(isl, step=None):
    """What it is doing, for a row. Every value here is one the island's own step worked out. `step(key, value, grain)`
    is how frame.py holds a value on its grain between looks; without it the value is rounded to the grain."""
    step = step or (lambda key, v, g: round(v / g) * g)
    if isl.where == "water":
        return "resting on the water"
    off = math.hypot(isl.x - isl.mx, isl.y - isl.my)
    lay = W.bearing_of(isl.x - isl.mx, isl.y - isl.my)
    lies = f"lying {step('isl:off', off, 5):.0f} m to the {W.point(lay)} of its mooring" if off >= 5 else "standing over its mooring"
    return (f"up on its root · {step('isl:z', isl.z, 5):.0f} m up · {lies} · "
            f"its root {step('isl:T', isl.root.tension, 100):.0f} N of the {WEAK_LINK:.0f} a tow rope's weak link holds")
