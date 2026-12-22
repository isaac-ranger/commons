#!/usr/bin/env python3
"""The lake's world: ground, air and water, each a function of place and the lake's clock.

The human behind this repository: "There is more at play than simply water, and there are
multiple pleasant forms of fluid dynamics to consider... accurate, pleasant wind, interesting tides and currents, and
all sorts of layers of physics at play".

Conventions, everywhere: metres, seconds, x east, y north, z up from the lake's still level. A bearing is degrees
clockwise from north. A wind is named for where it comes FROM; a current for where it goes TO, as sailors do.

Layers, each one small and each one real:
  air    gradient wind (wanders, strengthens and veers with height) + the sun's breeze (onshore low by day with a
         return flow above it, offshore and shallow by night) + the hill (lift on the windward face, sink and a wind
         shadow in its lee) + gust and lull cells that walk across the water + thermals over warm ground.
  water  a seiche (the lake's honest tide: wind piles the water up, lets go, and the whole lake rocks for an hour) and
         the current that goes with it + wind drift + the river from the Inflow to the Weir + fetch-grown waves + a
         lock that draws water when it works.
Nothing here knows about craft. craft.py asks this file what the fluids are doing where a part is.
"""
import math, random

import air as _air                        # the air itself: handed a place, an hour and a weather; it names none of its own
import flight                             # the staircase's water as a pure step (beside this file)
import water as _water                    # what the wind does to any water with a shore: fetch and chop
from air import vec, bearing_of, wrap180, clamp, sun, day_breeze, night_breeze

G, RHO_A, RHO_W = 9.81, 1.2, 1000.0
A, B = 1200.0, 700.0                      # the lake's half-lengths, east-west and north-south
DAY_RATE = 24.0                           # the lake's sun: a whole day in one hour of the lake's own clock
T_AMB = 288.0


# ---- ground ----------------------------------------------------------------------------------------------------------
def _shore_k(th):
    return 1 + 0.06 * math.cos(2 * th + 0.6) + 0.05 * math.cos(3 * th - 1.1) + 0.03 * math.cos(5 * th + 2.0)


def lake_s(x, y):
    """Under 1 on the lake, 1 at the shore, over 1 on land."""
    r = math.hypot(x / A, y / B)
    return r / _shore_k(math.atan2(y / B, x / A)) if r > 1e-9 else 0.0


def off_shore(x, y):
    """Roughly how far to the nearest lake shore (positive on the water, negative inland)."""
    s = lake_s(x, y)
    if s < 1e-6:
        return B
    if s >= 1 and 0 < x < QUAY_X and abs(y) <= QUAY_HALF:
        return min(QUAY_X - x, QUAY_HALF - abs(y) + 1.0)
    return min(B, math.hypot(x, y) * (1 / s - 1))


def _shore_y(x, north=True):
    lo, hi = 0.0, 1400.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if lake_s(x, mid if north else -mid) < 1:
            lo = mid
        else:
            hi = mid
    return lo if north else -lo


def _shore_x(y, east=True):
    lo, hi = 0.0, 2000.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if lake_s(mid if east else -mid, y) < 1:
            lo = mid
        else:
            hi = mid
    return lo if east else -lo


ISLAND = (150.0, 220.0, 45.0)              # the Stone: x, y, radius of dry rock
SHOAL = (-350.0, -300.0, 95.0, 0.35)       # the Shallows: x, y, radius, least depth
CUT_X, CUT_W = 600.0, 9.0                  # the Cut runs due north from the north shore
CUT_Y0 = _shore_y(CUT_X) - 25.0
LOCK_Y0 = CUT_Y0 + 325.0
LOCK_LEN, LOCK_W, LOCK_RISE = 23.0, 2.5, 2.4
LOCK_Y1 = LOCK_Y0 + LOCK_LEN
POUND_Y1 = LOCK_Y1 + 250.0                 # the upper pound ends in the winding hole
WIND_HOLE = (CUT_X, POUND_Y1, 16.0)
QUAY_X = max(_shore_x(y) for y in range(-420, 421, 20))       # the east shore is a straight stone quay, 840 m of it,
QUAY_HALF = 420.0                                             # so the Reach lies right along the Long Field
FIELD_X0 = QUAY_X + 14.0
FIELD = (FIELD_X0, FIELD_X0 + 120.0, -380.0, 380.0)        # the Long Field: x0, x1, y0, y1; it runs north-south
REACH_X = QUAY_X - 45.0
STRAND = (0.0, _shore_y(0.0, north=False))
INFLOW = (-700.0, _shore_y(-700.0) - 4.0)
WEIR = (900.0, _shore_y(900.0, north=False) + 4.0)
HILL = (-1620.0, 60.0, 260.0, 640.0, 190.0)                # the Brow: x, y, half-widths, height


# ---- canals ----------------------------------------------------------------------------------------------------------
def _unit(bearing):
    """vec(), with the square bearings exact: a canal lying due north must hand x and y back untouched."""
    def snap(v):
        return 0.0 if abs(v) < 1e-12 else 1.0 if abs(v - 1.0) < 1e-12 else -1.0 if abs(v + 1.0) < 1e-12 else v
    x, y = vec(bearing)
    return snap(x), snap(y)


class Canal:
    """A straight narrow water, told in its own two numbers so that it can lie any way round (made for the
    staircase on the Brow; the Cut is the first one and is where it always was).

    `along` is metres up it from its foot. `across` is metres off its middle line, positive to the right hand of a boat
    going up it. Its reaches lie foot to head, touching: (along0, along1, kind, half width), kind 'cut', 'chamber' or
    'pound'. A chamber owns both its gate lines. `gate_at` says where the gates stand: {the reach below them: gate number},
    -1 for gates at the foot itself. `hole` is a round basin (x, y, radius) that is part of the last reach.
    What the water in it is doing, and which gates stand open, is not here: ask Water (level, current, gate_open)."""

    def __init__(self, name, x0, y0, bearing, width, reaches, gate_at, gate_names, hole=None, deep=1.4, land_from=None, heights=None, piled=None):
        self.name, self.x0, self.y0, self.bearing = name, x0, y0, bearing % 360.0
        self.ux, self.uy = _unit(bearing)              # up it
        self.rx, self.ry = _unit(bearing + 90.0)       # across it, to the right hand going up
        self.width, self.half, self.deep = width, width / 2, deep
        self.reaches, self.s1 = tuple(reaches), reaches[-1][1]
        self._chambers = tuple(i for i, r in enumerate(reaches) if r[2] == "chamber")
        self.narrow = min(2 * r[3] for r in reaches)
        self.gate_at, self.gate_names, self.hole = dict(gate_at), tuple(gate_names), hole
        # A canal dug at the lake's own level is a slot in the land: ground() says 0 over its water, as it always has for the Cut.
        # One that climbs is built up out of the land: from `land_from` along, ground() keeps the land's own height under its
        # water, and `heights` gives each reach's water its usual height above the lake (for the air, which measures from it).
        self.land_from, self.heights = land_from, heights
        # A canal cut through land has banks: the land itself stops a boat. A channel laid out through open shallows has none,
        # only a line of piles each side, with the lake's water beyond them. `piled` is (from, to) along it where that is so.
        # The piles are not land and not stone: nothing the air, the brow or the depth reads is changed by them. They are a
        # line a hull can't cross, from either side (found by hand: the Flight's approach said "ON THE SOUTH PILES" in
        # a boat's row while she went through them onto the shallows).
        self.piled = piled
        self.gate_list = tuple(sorted((0.0 if b < 0 else reaches[b][1], g) for b, g in self.gate_at.items()))   # (along, gate number)

    def along(self, x, y):
        return (x - self.x0) * self.ux + (y - self.y0) * self.uy

    def across(self, x, y):
        return (x - self.x0) * self.rx + (y - self.y0) * self.ry

    def at(self, along, across=0.0):
        return self.x0 + along * self.ux + across * self.rx, self.y0 + along * self.uy + across * self.ry

    def index(self, along):
        """Which reach a point this far along lies in: -1 below the foot, the last one from there on up."""
        if along < 0.0:
            return -1
        for i in self._chambers:
            if self.reaches[i][0] <= along <= self.reaches[i][1]:
                return i
        for i, r in enumerate(self.reaches):
            if along <= r[1]:
                return i
        return len(self.reaches) - 1

    def in_hole(self, x, y):
        """In its round basin, and above the gates the basin stands over: the basin is part of the last reach, so it ends on
        that reach's own gate line, in a straight wall the gates are set in. (the Flight's basin is swung to 320, so a
        piece of its circle lay below the summit gates' line; the water picks a reach by distance along alone, so that piece
        was chamber 5 to it: shut summit gates stopped a boat right across the pound, and open ones let her float in the pound
        at chamber 5's level and depth.)"""
        return (self.hole is not None and math.hypot(x - self.hole[0], y - self.hole[1]) <= self.hole[2]
                and self.along(x, y) >= self.reaches[-1][0])

    def kind(self, x, y):
        """This canal's water at a point: its kind; None for the stone beside a chamber; False if the point is not its."""
        dx, dy = x - self.x0, y - self.y0
        if abs(dx * self.rx + dy * self.ry) <= self.half:
            s = dx * self.ux + dy * self.uy
            if 0.0 <= s <= self.s1:
                r = self.reaches[self.index(s)]
                return r[2] if abs(dx * self.rx + dy * self.ry) <= r[3] else None
        if self.in_hole(x, y):
            return self.reaches[-1][2]
        return False

    def piles_stop(self, x0, y0, x1, y1, m=0.0):
        """Would this small move take a hull's middle onto or through one of this canal's lines of piles? `m` is half her
        beam: from inside her side meets them when her middle is `m` short of the line, and from outside the same. A move
        along them, or away from them, is never stopped; nor is one past the ends of the piled length (the mouth)."""
        if self.piled is None or not self.piled[0] <= self.along(x1, y1) <= self.piled[1]:
            return False
        c0, c1 = abs(self.across(x0, y0)), abs(self.across(x1, y1))
        if c0 <= self.half:
            return c1 > self.half - m and c1 > c0
        return c1 < self.half + m and c1 < c0

    def piles_ease(self, x, y, m=0.0):
        """Metres across (signed) that would bring a hull's middle just clear of the piles she is nearer than her half beam to;
        0 if she is clear of them or not alongside them. A hull can come to be there without crossing anything: in at the
        mouth a little wide (once her side lay 0.3 m through the line and she was told nothing)."""
        if self.piled is None or not self.piled[0] <= self.along(x, y) <= self.piled[1]:
            return 0.0
        off = self.across(x, y)
        lim = self.half - m if abs(off) <= self.half else self.half + m
        touching = (abs(off) > lim) if abs(off) <= self.half else (abs(off) < lim)
        return (lim - abs(off)) * (1.0 if off >= 0 else -1.0) if touching else 0.0

    def piles_cross(self, x0, y0, x1, y1):
        """Does the straight line between two points cross one of its lines of piles? For a look ahead, at any length."""
        if self.piled is None:
            return False
        a0, a1 = self.along(x0, y0), self.along(x1, y1)
        for side in (self.half, -self.half):
            c0, c1 = self.across(x0, y0) - side, self.across(x1, y1) - side
            if c0 * c1 < 0 and self.piled[0] <= a0 + (a1 - a0) * c0 / (c0 - c1) <= self.piled[1]:
                return True
        return False

    def keeps_land(self, x, y):
        return self.land_from is not None and (self.in_hole(x, y) or self.along(x, y) >= self.land_from)

    def height(self, x, y):
        """The usual height of its water here above the lake's still level (0 for a canal at the lake's level)."""
        return 0.0 if self.heights is None else self.heights[self.index(self.along(x, y))]

    def crossed(self, a, b):
        """The gates between two points along it, by number."""
        ia, ib = self.index(a), self.index(b)
        if ia == ib:
            return ()
        return tuple(self.gate_at[r] for r in range(min(ia, ib), max(ia, ib)) if r in self.gate_at)

    def near_gate(self, x, y, across, along):
        """Is the point within `across` of its middle line and `along` of one of its gate lines?"""
        if abs(self.across(x, y)) >= across:
            return False
        s = self.along(x, y)
        return any(abs(s - g) < along for g, _ in self.gate_list)


CUT = Canal("the Cut", CUT_X, CUT_Y0, 0.0, CUT_W,
            [(0.0, LOCK_Y0 - CUT_Y0, "cut", CUT_W / 2), (LOCK_Y0 - CUT_Y0, LOCK_Y1 - CUT_Y0, "chamber", LOCK_W / 2),
             (LOCK_Y1 - CUT_Y0, POUND_Y1 - CUT_Y0, "pound", CUT_W / 2)],
            {0: 0, 1: 1}, ("the bottom gates", "the top gates"), hole=WIND_HOLE)
CANALS = [CUT]

# The Flight: the staircase on the Brow's north toe.
# A piled approach 45 m out through the shallows, then five of the Cut's own chambers end to end due west up the slope,
# each one's top gates the next one's bottom gates, then a round basin kept on its weir by a feeder from the tarn.
# Gates are numbered by the chamber under them: gates 0 the foot gates, gates n the top gates of chamber n, gates 5 the summit.
FLIGHT_Y, FLIGHT_APPROACH, FLIGHT_N, BASIN_R = 440.0, 45.0, 5, 18.0
FLIGHT_SHORE_X = _shore_x(FLIGHT_Y, east=False)
FLIGHT_DESC = {"name": "the Flight", "chambers": FLIGHT_N, "rise_m": LOCK_RISE, "length_m": LOCK_LEN, "width_m": LOCK_W, "depth_m": 1.4, "paddle": 0.028}
FLIGHT_TOP = FLIGHT_N * LOCK_RISE
_head = FLIGHT_APPROACH + FLIGHT_N * LOCK_LEN
# The basin's middle lies toward 320 from the summit gates (measured: swung that far north its uphill cut is 1.3 m and its
# downhill bank 2.5 m, a boat's top is in sight from the brow's stand on about three quarters of it, and there are still
# 23 m of water straight ahead of the gates; due west of them the stand sees almost none of it)
BASIN = (FLIGHT_SHORE_X - FLIGHT_N * LOCK_LEN + vec(320.0)[0] * (BASIN_R - 1.0), FLIGHT_Y + vec(320.0)[1] * (BASIN_R - 1.0), BASIN_R)
FLIGHT = Canal("the Flight", FLIGHT_SHORE_X + FLIGHT_APPROACH, FLIGHT_Y, 270.0, CUT_W,
               [(0.0, FLIGHT_APPROACH, "cut", CUT_W / 2)]
               + [(FLIGHT_APPROACH + LOCK_LEN * i, FLIGHT_APPROACH + LOCK_LEN * (i + 1), "chamber", LOCK_W / 2) for i in range(FLIGHT_N)]
               + [(_head, _head + 2.0, "pound", LOCK_W / 2)],
               {i: i for i in range(FLIGHT_N + 1)},
               ("the foot gates",) + tuple(f"gates {i}" for i in range(1, FLIGHT_N)) + ("the summit gates",),
               hole=BASIN, land_from=FLIGHT_APPROACH, heights=(0.0,) + tuple(LOCK_RISE * i for i in range(1, FLIGHT_N + 1)) + (FLIGHT_TOP,),
               piled=(0.0, FLIGHT_APPROACH))
CANALS.append(FLIGHT)
PILED = [cn for cn in CANALS if cn.piled is not None]     # the canals with a line of piles somewhere along them


def piles_between(x0, y0, x1, y1):
    """Does the straight line between two points cross any canal's line of piles? For every way a hull is moved that is not
    her own steered step: a capsized drift, a boat hauled off the ground (both once went through them)."""
    return any(cn.piles_cross(x0, y0, x1, y1) for cn in PILED)

PLACES = {
    # name: (x, y, kind, a line about it)
    "the Strand": (STRAND[0], STRAND[1] + 6, "beach", "a sand beach on the south shore, shelving gently; a flag on a pole"),
    "the Long Field": ((FIELD[0] + FIELD[1]) / 2, 0.0, "field", "760 m of mown grass along the east shore, lying north-south; a windsock mid-field"),
    "the Field's south end": ((FIELD[0] + FIELD[1]) / 2, FIELD[2] + 40, "field", "the south threshold of the Long Field"),
    "the Field's north end": ((FIELD[0] + FIELD[1]) / 2, FIELD[3] - 40, "field", "the north threshold of the Long Field"),
    "the Reach": (REACH_X, 0.0, "water", "800 m of open water along the stone quay of the east shore, north-south, a buoy at each end"),
    "the south buoy": (REACH_X, -400.0, "mooring", "the Reach's south mark; a mooring"),
    "the north buoy": (REACH_X, 400.0, "mooring", "the Reach's north mark; a mooring"),
    "the Wharf": (CUT_X - 2.6, CUT_Y0 + 70.0, "wharf", "a timber wharf on the west bank of the Cut, 70 m in from the lake"),
    "the Cut's mouth": (CUT_X, CUT_Y0 + 25.0, "water", "where the Cut leaves the north shore; 9 m wide, 1.4 m deep"),
    "the Lock": (CUT_X, (LOCK_Y0 + LOCK_Y1) / 2, "lock", "one narrow lock, 23 m by 2.5 m, a rise of 2.4 m; a cottage with a chimney"),
    "the winding hole": (WIND_HOLE[0], WIND_HOLE[1], "water", "the head of the upper pound, wide enough to turn a long boat"),
    "the Stone": (ISLAND[0], ISLAND[1], "island", "a low rock island with one pine; shoal all round it"),
    "the Shallows": (SHOAL[0], SHOAL[1], "shoal", "a sand bar in the south-west; it dries a little when the lake leans away"),
    "the Brow": (HILL[0], HILL[1], "hill", "a long hill behind the west shore, 190 m, lying north-south"),
    "the Brow cove": (-1093.0, 60.0, "mooring", "a mooring buoy in a weedy cove in the Brow's lee on the west shore: waterweed on the slope west of it in three to four metres, a pale branch under the water just west of the buoy. `lake over` looks down"),
    "the Inflow": (INFLOW[0], INFLOW[1], "water", "the river comes in here, in the north-west"),
    "the Weir": (WEIR[0], WEIR[1], "water", "the river leaves here, in the south-east, over a weir: keep clear of the lip"),
    "the Flight's approach": (FLIGHT_SHORE_X + FLIGHT_APPROACH + 12.0, FLIGHT_Y, "water", "the mouth of a piled channel on the west shore, 45 m in through the shallows to the Flight's foot gates; 9 m wide, 1.4 m deep"),
    "the Flight": (FLIGHT_SHORE_X - FLIGHT_N * LOCK_LEN / 2, FLIGHT_Y, "lock", "a staircase of five narrow locks up the Brow's north toe, 12 m in 115, each chamber's top gates the next one's bottom gates; worked by hand, on the tarn's water. `lake flight` reads its board"),
    "the summit pound": (BASIN[0], BASIN[1], "pound", "a basin at the head of the Flight, round but for the straight wall its gates are set in, 12 m above the lake and 36 m across: room to wind a long boat. No launching here: it is climbed to"),
}
HOTSPOTS = [  # where warm ground breeds thermals: x, y, weight, name
    ((FIELD[0] + FIELD[1]) / 2, 60.0, 1.0, "the Long Field"),
    (-1500.0, -260.0, 1.0, "the Brow's sunny flank"),
    (930.0, 1010.0, 0.6, "the knoll by the Lock"),
    (300.0, -930.0, 0.7, "the dunes behind the Strand"),
    (-300.0, 1000.0, 0.8, "the dark plough north of the lake"),
]


def in_field(x, y, margin=0.0):
    return FIELD[0] - margin <= x <= FIELD[1] + margin and FIELD[2] - margin <= y <= FIELD[3] + margin


def ground(x, y):
    """Height of the land above the lake's still level. Zero over water at the lake's level. A canal that climbs is different:
    the hill's own height is kept under all of its water, chambers and basin alike, so that nothing the air reads off the
    land (its slope, its shelter) is changed by the Flight being there. Measured: with the basin's land set to the
    basin's own level instead, the cove-air count at the Brow cove's buoy moved by one glass-break in 360 lake hours (a wind
    blowing over the basin toward the cove met 2 m less hill). So the basin's bank is not in the land: where the hill stands
    higher than the pound's water, on its south-west side, a boat close under it is hidden from the brow, as under a bank."""
    k, cn = where(x, y)
    if k and not (cn is not None and cn.keeps_land(x, y)):
        return 0.0
    if in_field(x, y, 15):
        return 2.0
    hx, hy, sx, sy, hh = HILL
    h = hh * math.exp(-((x - hx) / sx) ** 2 - ((y - hy) / sy) ** 2)
    h += 35.0 * math.exp(-((x - 930) / 200) ** 2 - ((y - 1010) / 200) ** 2)
    h += 9.0 * math.exp(-((x - 300) / 500) ** 2 - ((y + 930) / 120) ** 2)
    return h + 2.0 + min(22.0, 0.012 * max(0.0, -off_shore(x, y)))


def slope(x, y, d=25.0):
    return ((ground(x + d, y) - ground(x - d, y)) / (2 * d), (ground(x, y + d) - ground(x, y - d)) / (2 * d))


def where(x, y):
    """(kind, canal): ('cut' | 'chamber' | 'pound', its canal); (None, its canal) on the stone beside a chamber;
    ('lake', None); (None, None) on dry land."""
    for cn in CANALS:
        k = cn.kind(x, y)
        if k is not False:
            return k, cn
    if (lake_s(x, y) < 1.0 or (0 < x < QUAY_X and abs(y) <= QUAY_HALF)) and math.hypot(x - ISLAND[0], y - ISLAND[1]) > ISLAND[2]:
        return "lake", None
    return None, None


def water_kind(x, y):
    """'lake', 'cut', 'chamber', 'pound' or None for dry land."""
    return where(x, y)[0]


def depth(x, y):
    """Still-water depth. Zero on land."""
    k, cn = where(x, y)
    if k is None:
        return 0.0
    if cn is not None:
        return cn.deep
    s = min(lake_s(x, y), 1.0)
    d = 14.0 * (1 - s * s) ** 0.8
    if 0 < x < QUAY_X and abs(y) <= QUAY_HALF:
        d = max(d, 2.5)                      # dredged along the quay
    elif y < 0:                                # the south shore shelves gently: a beach wants shallow water a long way out
        d = min(d, 0.05 + 0.035 * max(0.0, off_shore(x, y)) + d * 0.5)
    di = math.hypot(x - ISLAND[0], y - ISLAND[1]) - ISLAND[2]
    if di < 70:
        d = min(d, 0.1 + di / 70 * 4.0)
    ds = math.hypot(x - SHOAL[0], y - SHOAL[1])
    if ds < SHOAL[2]:
        d = min(d, SHOAL[3] + (ds / SHOAL[2]) ** 2 * 3.0)
    return max(0.02, d)


# ---- the sun ---------------------------------------------------------------------------------------------------------
def hour_at(t, hour0):
    return (hour0 + t * DAY_RATE / 3600.0) % 24.0


def sky_words(hour):
    """The sky in a word, on the lake's day (air.solar): the same sun the water and the air read, so the helm and the water agree."""
    hour = _air.solar(hour)
    for upto, w in ((5, "night"), (6.5, "first light"), (9, "morning"), (11.5, "late morning"), (13.5, "midday"),
                    (16.5, "afternoon"), (18.5, "evening"), (20, "dusk"), (24.1, "night")):
        if hour < upto:
            return w


# ---- air -------------------------------------------------------------------------------------------------------------
# The air's rules live in air.py and know no place. Here is the place they are handed for the lake: its ground, its
# waters' levels, the lake as a broad water that breathes, the Stone as a thing that stands in the wind, and its warm ground.
class _LakeShore:
    """The lake as the air knows a broad water: how far out toward its shore a place lies (lake_s), and which way the shore
    faces there (straight out across the ellipse). A whole lake's breeze."""
    breadth = 1.0

    def shore(self, x, y):
        n = math.hypot(x / A ** 2, y / B ** 2) or 1.0
        return lake_s(x, y), x / A ** 2 / n, y / B ** 2 / n


def _surface(x, y):
    """None on land; over water the level of its surface: the lake's still level, or a canal's own."""
    k, cn = where(x, y)
    return None if k is None else cn.height(x, y) if cn is not None else 0.0


PLACE = _air.Place(ground, _surface, waters=[_LakeShore()],
                   breaks=[_air.Break(ISLAND[0], ISLAND[1], r=ISLAND[2], top=12, reach=70)],     # the Stone and its one pine
                   warm=HOTSPOTS, look=(120, 250, 420, 650, 900), gusts=(0.0, 0.0, 1500, 850, 2600))


class Air(_air.Air):
    """The lake's air: air.py's rules over the lake's own place, under the lake's own sun (a day in an hour of its clock),
    making its own weather. Low, under about 250 m: the sun's sea wind, up the valley from the west; nearly nothing at dawn,
    most in mid-afternoon, and a light land wind back out by night. Upper, over about 420 m: the land wind, from the east,
    all day. Between them the turn."""

    def __init__(self, seed=1, hour0=9.0):
        rng = random.Random(seed)
        super().__init__(PLACE, _air.Sky(rng, hour0, DAY_RATE), rng)

    @property
    def hour0(self):
        return self.sky.hour0

    @hour0.setter
    def hour0(self, v):
        self.sky.hour0 = v


# ---- water -----------------------------------------------------------------------------------------------------------
SEICHE_W = 2 * math.pi / 480.0             # the lake rocks end to end every eight minutes
SEICHE_Z = 0.045


class Lock:
    """One narrow lock. `level` is the chamber's water above the lake's still level; gates open only on a level."""

    def __init__(self):
        self.level, self.lower_open, self.upper_open, self.paddle, self.rate = 0.0, True, False, None, 0.0
        self.news = []

    def want(self, what, low):
        """what: 'up' (fill, then open the top gates) or 'down' (empty, then open the bottom gates)."""
        self.lower_open = self.upper_open = False
        self.paddle = "fill" if what == "up" else "empty"
        self.news.append("the gates swing shut and the paddles are wound up: the chamber starts to " + ("fill" if what == "up" else "empty"))

    def step(self, dt, low):
        self.rate = 0.0
        if self.paddle == "fill":
            head = LOCK_RISE - self.level
            self.rate = 0.028 * math.sqrt(max(head, 0.0))
            self.level = min(LOCK_RISE, self.level + self.rate * dt)
            if head < 0.02:
                self.level, self.paddle, self.upper_open = LOCK_RISE, None, True
                self.news.append("the chamber makes a level with the upper pound and the top gates ease open")
        elif self.paddle == "empty":
            head = self.level - low
            self.rate = -0.028 * math.sqrt(max(head, 0.0))
            self.level = max(low, self.level + self.rate * dt)
            if head < 0.02:
                self.level, self.paddle, self.lower_open = low, None, True
                self.news.append("the chamber makes a level with the Cut and the bottom gates ease open")
        elif self.lower_open:
            self.level = low

    # the three things Water asks of any canal's works: by reach number (0 the Cut, 1 the chamber, 2 the upper pound)
    def gate_open(self, i):
        return self.lower_open if i == 0 else self.upper_open

    def reach_level(self, ri):
        """The reach's water above the lake's still level, or None where it simply stands at the lake's own."""
        return None if ri <= 0 else self.level if ri == 1 else LOCK_RISE

    def reach_depth(self, ri):
        """The water under a boat in the reach, or None where the canal's own depth stands."""
        return None

    def reach_flow(self, ri, along):
        """Metres a second the reach's water moves up the canal (negative: down it)."""
        if ri == 1:
            return 0.25 if self.paddle == "fill" else -0.12 if self.paddle == "empty" else 0.0
        if ri <= 0:
            return -0.04 + (self.rate * 4.5 if self.paddle == "empty" else 0.0) * math.exp(-(CUT.reaches[1][0] - along) / 120.0)
        return -(self.rate * 4.5 if self.paddle == "fill" else 0.0) * math.exp(-(along - CUT.reaches[1][1]) / 120.0)

    def words(self):
        if self.paddle:
            return f"{'filling' if self.paddle == 'fill' else 'emptying'}, {abs((LOCK_RISE if self.paddle == 'fill' else 0) - self.level):.1f} m to go"
        return "bottom gates open, set for a boat from the lake" if self.lower_open else \
            "top gates open, set for a boat from the upper pound" if self.upper_open else "all gates shut"


class NoTarn:
    """What the staircase draws on when nothing has been attached above it: a pound that never runs short. The engine hangs
    the real tarn here (server.Tarn, on summit.py); a bare World() in a test has this one."""

    def spare(self):
        return 1e9

    def chained(self):
        return False

    def draw(self, m3):
        pass


class Stair:
    """The Flight's own water: flight.py's state, stepped on the lake's clock. flight.py holds every rule (water moves from the
    higher side to the lower through a wound paddle, gates move only on a level, a full chamber spills over its bottom gates,
    the pound gives only its spare); this class is the lake's hand on it and answers a canal's four questions."""

    def __init__(self):
        self.cn, self.d = FLIGHT, {k: v for k, v in FLIGHT_DESC.items()}
        self.n = self.d["chambers"]
        self.st = flight.fresh(self.d, "up")
        self.tarn = NoTarn()
        self.news = []
        self.rate = [0.0] * (self.n + 1)     # m3/s going down past each set of gates over the last step (negative: up)
        self.over = [0.0] * self.n           # m3/s going over each chamber's bottom gates
        self.standing_by = set()             # gates a crew is standing at with the paddles up, to push open when the level is made
        self.q0 = self.d["paddle"] * flight.area(self.d) * math.sqrt(self.d["rise_m"])    # a paddle's flow under one rise of head
        self.fault = None                    # why it is out of use, once its water has faulted; None while it works
        self.faults = []                     # lines owed to the lake's journal: the engine takes them (one a site, never one a tick)
        self.noted = set()
        self.found = []                      # the gates whose paddles the keeper dropped at the open, until a hand next works the flight

    def step(self, dt, lake_m):
        """One step of its water: the whole step or none of it. Everything is worked out beside the state and the tarn is
        charged last, so a fault anywhere leaves the water standing as it was and the tarn charged for exactly what moved."""
        if dt <= 0 or self.fault:
            return
        lake = clamp(lake_m, -0.5, 0.5)
        st, out, news = flight.step(self.d, self.st, dt, {"lake_m": lake, "spare_m3": max(0.0, self.tarn.spare())})
        # flight.py names gates by the chambers each side; a pilot knows them by the chamber under them. And where a crew is
        # standing by, the level is told once, when they push the gates open, not twice
        told = [self.said(ln) for ln in news if not ("makes a level" in ln and any(flight.gate_name(self.d, j) in ln for j in self.standing_by))]
        by = set(self.standing_by)
        for j in sorted(by):
            if not st["paddles"][j]:                                   # dropped by hand, or by the keeper: nobody is waiting on these now
                by.discard(j)
            elif abs(flight.head(self.d, st, j, lake)) < flight.LEVEL / 4:      # the last hand of water has settled
                st["gates"][j], st["paddles"][j] = True, False
                by.discard(j)
                beyond = flight.depth_in(self.d, st, j + 1) if j < self.n else self.cn.deep
                told.append(f"{self.said(flight.gate_name(self.d, j))} are pushed open on the level and their paddles dropped"
                            + (f": but there is only {beyond:.1f} m of water beyond them. The chamber above was not full" if beyond < 1.0 else ""))
        net = out["from_pound_m3"] - out["to_pound_m3"]
        if net:
            self.tarn.draw(net)                                        # the last thing that can refuse: nothing of ours has moved yet
        self.st, self.standing_by = st, by
        self.rate = [v / dt for v in out["through_m3"]]
        self.over = [v / dt for v in out["over_m3"]]
        self.news += told

    OUT = ("THE FLIGHT IS OUT OF USE: its water has faulted and stands as it was. No paddle or gate will be worked until the "
           "lake is next opened; the keeper has it in the journal. A boat shut in a chamber can be brought home with `lake recover`")

    def failed(self, e):
        """Its water has faulted (the island's rule). The Flight goes out of use and the lake goes on:
        the water and the gates stand exactly as they were, nothing flows, nobody stands by, and every hand is refused in
        words until the lake is next opened. Told once to whoever is in it or at its foot, and once to the journal."""
        self.fault = f"{type(e).__name__}: {e}"
        self.rate, self.over, self.standing_by = [0.0] * (self.n + 1), [0.0] * self.n, set()
        self.news.append(self.OUT)
        self.note("its water", e)

    def note(self, site, e):
        """A fault at one of the Flight's seams, for the lake's journal: one line a site for as long as the lake is open."""
        if site not in self.noted:
            self.noted.add(site)
            self.faults.append(f"flight fault ({site}): {type(e).__name__}: {e}"
                               + (" · the Flight is out of use until the lake is next opened" if site == "its water" else " · that telling is left out; its water goes on"))

    def kept(self):
        """What a close keeps of it: the water and the gates, and which flight it is the water of."""
        st = flight.check_state(self.d, self.st)
        return {"v": 1, "desc": dict(self.d), "state": {k: (list(v) if isinstance(v, list) else v) for k, v in st.items()}}

    def restore(self, kept):
        """Take back what a close kept, or raise and leave the flight as it is. The water and the gates come back as they
        stood. The paddles do not: nothing is afloat when the lake opens and no crew is at any gate, so whatever was left up
        the keeper has dropped. Returns which gates those were, and keeps them for the board until a hand next works it."""
        if not isinstance(kept, dict) or kept.get("v") != 1 or set(kept) != {"v", "desc", "state"}:
            raise flight.Bad("a kept flight is {'v': 1, 'desc', 'state'}")
        if kept["desc"] != self.d:
            raise flight.Bad("it is the water of a differently built flight")
        st = flight.check_state(self.d, kept["state"])
        up = [j for j, b in enumerate(st["paddles"]) if b]
        self.st = dict(st, levels=[float(x) for x in st["levels"]], gates=list(st["gates"]), paddles=[False] * (self.n + 1), over=list(st["over"]))
        self.standing_by, self.found = set(), up
        return up

    def said(self, words):
        """flight.py's words in a pilot's numbering: 'the gates between chambers 2 and 3' are gates 2."""
        for j in range(1, self.n):
            words = words.replace(f"the gates between chambers {j} and {j + 1}", f"gates {j}")
        return words

    # the hand's verbs: each returns nothing or raises flight.Refused with the reason in words
    def paddle(self, j, up):
        if self.fault:
            raise flight.Refused(self.OUT)
        self.st = flight.set_paddle(self.d, self.st, j, up, chained=self.tarn.chained())
        self.found = []
        if not up:
            self.standing_by.discard(j)

    def gate(self, j, want_open, lake_m=0.0, in_gateway=False):
        if self.fault:
            raise flight.Refused(self.OUT)
        self.st = flight.set_gate(self.d, self.st, j, want_open, clamp(lake_m, -0.5, 0.5), in_gateway)
        self.found = []

    # what Water asks of any canal's works: reach 0 the approach, 1..n the chambers, n+1 the summit pound
    def gate_open(self, i):
        return self.st["gates"][i]

    def reach_level(self, ri):
        return None if ri <= 0 else self.st["levels"][ri - 1] if ri <= self.n else FLIGHT_TOP

    def reach_depth(self, ri):
        return flight.depth_in(self.d, self.st, ri) if 1 <= ri <= self.n else None

    def reach_flow(self, ri, along):
        if ri <= 0:            # what the foot paddles let out pushes down the approach, fading away from the gates
            return -self.rate[0] / (self.cn.width * self.cn.deep) * math.exp(-(self.cn.gate_list[0][0] - along) / 120.0)
        if ri <= self.n:       # a chamber's water is drawn toward the gates it is coming in through, and toward the ones it leaves by
            return 0.25 * clamp(self.rate[ri] / self.q0, -1.0, 1.0) - 0.12 * clamp(self.rate[ri - 1] / self.q0, -1.0, 1.0)
        return self.rate[self.n] / (2 * BASIN_R * self.cn.deep) * math.exp(-(along - self.cn.gate_list[-1][0]) / 30.0) * -1.0


class Water:
    def __init__(self, air):
        self.air = air
        self.S, self.V = 0.0, 0.0          # the seiche: height at the east end, and how fast that is changing
        self.rise = 0.0                    # how far the lake's still water stands over its own zero. Nothing here moves it: a world the lake
                                           # lies in says where its level stands (kernel.py, from the world's waters), and the seiche rides on it
        self.lock = Lock()
        self.stair = Stair()
        self.works = {CUT.name: self.lock, FLIGHT.name: self.stair}    # each canal's own water: its gates, and the level, depth and flow of each reach
        self.wakes = []                    # (x, y, t, strength, who)

    def step(self, dt):
        gd, gs = self.air.gradient()
        ux, _ = vec(gd + 180, gs)
        s_eq = 0.0020 * ux * abs(gs)
        self.V += (-SEICHE_W ** 2 * (self.S - s_eq) - 2 * SEICHE_Z * SEICHE_W * self.V) * dt
        self.S += self.V * dt
        self.lock.step(dt, self.level(CUT_X, CUT_Y0))
        try:
            self.stair.step(dt, self.level(FLIGHT.x0, FLIGHT.y0))
        except Exception as e:             # noqa: BLE001   a fault in the Flight takes the Flight out, never the lake
            self.stair.failed(e)
        t = self.air.t
        if self.wakes and t - self.wakes[0][2] > 90:
            self.wakes = [w for w in self.wakes if t - w[2] <= 90]

    def level(self, x, y):
        """Water surface above the still level."""
        k, cn = where(x, y)
        if cn is not None and k:
            lv = self.works[cn.name].reach_level(cn.index(cn.along(x, y)))
            if lv is not None:
                return lv
        return self.rise + self.S * clamp(x / A, -1.1, 1.1)

    def gate_open(self, cn, i):
        return self.works[cn.name].gate_open(i)

    def gates_open(self, cn, a, b):
        """Can a boat pass along canal `cn` from `a` to `b` (metres along it)? Every gate between must stand open."""
        return all(self.works[cn.name].gate_open(i) for i in cn.crossed(a, b))

    def trend(self, x):
        """Metres per minute the level is moving at this x."""
        return self.V * clamp(x / A, -1.1, 1.1) * 60.0

    def depth(self, x, y):
        k, cn = where(x, y)
        own = False
        if cn is not None and k:
            wk = self.works[cn.name]
            ri = cn.index(cn.along(x, y))
            dd = wk.reach_depth(ri)
            if dd is not None:
                return max(0.0, dd)
            own = wk.reach_level(ri) is not None       # a chamber or a pound keeps a level of its own, whatever the lake does
        d = depth(x, y)
        if d <= 0:
            return 0.0
        # the lake's own water is as deep as its bed and its level make it; a canal dug at the lake's level rises and falls with
        # the lake's still water (not with the seiche, which does not reach up it)
        return max(0.0, d + (self.level(x, y) if k == "lake" else 0.0 if own else self.rise))

    def current(self, x, y):
        """Water velocity (u east, v north)."""
        k, cn = where(x, y)
        if k is None:
            return 0.0, 0.0
        if cn is not None:
            a = cn.along(x, y)
            f = self.works[cn.name].reach_flow(cn.index(a), a)
            return f * cn.ux, f * cn.uy
        u = -self.V * (A * A - min(x * x, A * A)) / (2 * A * 7.0)
        u *= 1 + 1.6 * math.exp(-((math.hypot(x - ISLAND[0], y - ISLAND[1]) / 160.0) ** 2))
        v = 0.0
        wu, wv, _ = self.air.base(x, y, 10.0)
        a = math.radians(15.0)
        sh = min(1.0, depth(x, y) / 2.0)
        u += 0.025 * sh * (wu * math.cos(a) + wv * math.sin(a))
        v += 0.025 * sh * (wv * math.cos(a) - wu * math.sin(a))
        for (px, py), sign in ((INFLOW, 1.0), (WEIR, -1.0)):
            dx, dy = x - px, y - py
            r = max(6.0, math.hypot(dx, dy))
            q = min(0.7, 40.0 / (math.pi * 4.0 * r)) * sign
            u += q * dx / r
            v += q * dy / r
        return u, v

    def fetch(self, x, y, wu, wv):
        return _water.fetch(lambda px, py: water_kind(px, py) == "lake", x, y, wu, wv, 60.0, 2400.0)

    def waves(self, x, y):
        """(height m, period s, word)."""
        if water_kind(x, y) != "lake":
            return 0.0, 0.0, "flat"
        u, v, _, _ = self.air.wind(x, y, 5.0)
        return _water.chop(math.hypot(u, v), self.fetch(x, y, u, v), depth(x, y))

    def lay_wake(self, x, y, strength, who):
        self.wakes.append((x, y, self.air.t, strength, who))


class World:
    def __init__(self, seed=1, hour0=9.0):
        self.air = Air(seed, hour0)
        self.water = Water(self.air)

    @property
    def t(self):
        return self.air.t

    @property
    def hour(self):
        return self.air.hour

    def step(self, dt):
        self.air.step(dt)
        self.water.step(dt)


def nearest_place(x, y, kinds=None):
    best = None
    for name, (px, py, kind, _) in PLACES.items():
        if kinds and kind not in kinds:
            continue
        d = math.hypot(px - x, py - y)
        if best is None or d < best[1]:
            best = (name, d, bearing_of(px - x, py - y))
    return best


COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]


def point(bearing):
    return COMPASS[int((bearing % 360) / 22.5 + 0.5) % 16]
