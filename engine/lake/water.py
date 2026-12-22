#!/usr/bin/env python3
"""water.py: what the wind does to a water, for any water that has a shore and a depth. It names no water of its own.

The lake's rule, taken out of the lake as air.py was: waves grow with the wind and with the open
water that lies upwind (the fetch), and can stand no higher than half the depth under them. The lake asks it about the
lake; the bridge asks it about whatever water the world's ground holds.

And what coming and going does to a water: its still level over a span of the calendar, from what flows in, what rain
falls on it, and an outlet that is closed or a weir. That one is new (the lake itself was a datum with a fixed river
drawn through it); it is written the way summit.py and life.py are, a pure step whose host keeps the state and the clock.

And what a frost does to a fresh water: where it lays a skin of ice and how thick, from the depth under a spot and
the wind over it (skin, for the house's winter: "wherever the world's depth and wind say so").

Metres, seconds; x east, y north."""
import json
import math

G = 9.81


def grain(half):
    """How finely to feel upwind for a water's far shore, given its half-breadth (the radius of a round water of the same
    area): a fifteenth of it, never coarser than 60 m, never finer than half a metre. A lake a mile across is felt in
    60 m steps, as the lake always was; a 12 m pond in steps of a metre or two."""
    return min(60.0, max(0.5, half / 15.0))


def fetch(on, x, y, wu, wv, step=60.0, limit=2400.0):
    """How much open water lies upwind of (x, y), in metres: walked upwind a step at a time until on(x, y) says the water
    has ended, or the limit. The wind is (wu, wv), where the air is going. Nothing in a calm (under 0.3 m/s)."""
    sp = math.hypot(wu, wv)
    if sp < 0.3:
        return 0.0
    ux, uy = wu / sp, wv / sp
    f = 0.0
    while f < limit:
        f += step
        if not on(x - ux * f, y - uy * f):
            break
    return f


def chop(sp, f, depth=None):
    """The wind's own waves: (height m, period s, word) from the wind's speed over the water, the fetch, and the depth
    (None where it is not known: then nothing caps the height)."""
    hs = 0.0016 * sp * math.sqrt(f / G)
    if depth is not None:
        hs = min(hs, 0.5 * depth)
    tp = 0.286 * sp / G * (G * f / max(sp * sp, 0.01)) ** (1 / 3) if sp > 0.3 else 0.0
    word = "glassy" if hs < 0.012 else "rippled" if hs < 0.05 else "a small chop" if hs < 0.12 else "choppy" if hs < 0.25 else "a short steep chop"
    return hs, tp, word


# ---- the level -------------------------------------------------------------------------------------------------------
WEIR = 1.7            # a broad-crested weir, SI: m3/s = WEIR * width * head ** 1.5
FINE = 0.02           # over a weir the level is stepped by this share of its own settling time, however the span is cut
MOST = 200000         # steps; a span that wants more than this is refused, not guessed


def over(outlet, level):
    """m3/s leaving over the outlet with the water at this level. An outlet is None or {"kind": "closed"}, or
    {"kind": "weir", "crest_m", "width_m", "coef" (1.7 unless said)}."""
    kind = (outlet or {}).get("kind", "closed")
    if kind == "closed":
        return 0.0
    if kind == "weir":
        head = level - outlet["crest_m"]
        return outlet.get("coef", WEIR) * outlet["width_m"] * head ** 1.5 if head > 0 else 0.0
    raise ValueError(f"an outlet of kind {kind!r}; this rule knows closed and weir")


def level_step(area_m2, level_m, span_s, in_m3_s=0.0, outlet=None, rain_mm=0.0, evap_mm_day=0.0, draw_m3=0.0, floor_m=None):
    """A water's still level after a span, and where its water went. Pure: the same call gives the same answer.

    area_m2      its surface, taken as the same at every level (steep banks over the range the level moves)
    in_m3_s      what flows in, as a mean over the span;  rain_mm  rain over the whole span, on its own surface
    evap_mm_day  what the air takes;  draw_m3  what is drawn off over the span (lockfuls), spread evenly
    floor_m      its bed, if the level may not go under it: at the bed the air and the draws share only what comes in,
                 the air first. (Felt under the outlet's crest, where a bed is.)

    Returns (level_m, book) with book = {"in_m3", "rain_m3", "over_m3", "air_m3", "draw_m3"}, and the book balances:
    area * (new level - old level) = in + rain - over - air - draw, to rounding.

    HOW THE SPAN IS CUT DOES NOT MATTER (a first version stepped by the minute, and one minute against
    two half minutes differed by 1.9 mm and 3.6 m3 on a small pond with a wide weir). With nothing leaving, the level moves
    in a straight line and is exact. Over a weir it is stepped by its own clock, a fiftieth of the time it would take to
    settle from where it stands, fourth order, so one span and the same span in pieces agree to far under a millimetre;
    once it stands on the level where the weir passes what comes in, it stays."""
    if not (area_m2 > 0 and span_s >= 0):
        raise ValueError("a water has a surface of more than nothing, and a span does not run backward")
    book = {"in_m3": 0.0, "rain_m3": 0.0, "over_m3": 0.0, "air_m3": 0.0, "draw_m3": 0.0}
    if span_s == 0:
        return level_m, book
    kind = (outlet or {}).get("kind", "closed")
    if kind not in ("closed", "weir"):
        raise ValueError(f"an outlet of kind {kind!r}; this rule knows closed and weir")
    weir = kind == "weir"
    crest = float(outlet["crest_m"]) if weir else 0.0
    k = outlet.get("coef", WEIR) * outlet["width_m"] if weir else 0.0
    A = float(area_m2)
    gain = in_m3_s + rain_mm / 1000.0 * A / span_s                                 # m3/s: the river and the rain
    air_r = evap_mm_day / 1000.0 * A / 86400.0
    draw_r = draw_m3 / span_s
    net = gain - air_r - draw_r                                                    # m3/s, before the outlet
    h, left = float(level_m), float(span_s)
    for _ in range(MOST):
        if left <= 0:
            break
        head = h - crest
        if weir and k > 0 and (head > 1e-12 or (head >= -1e-12 and net > 0)):       # water is going over, or is about to
            head = max(head, 0.0)
            settled = (net / k) ** (2.0 / 3.0) if net > 0 else 0.0                 # the head at which the weir passes what comes in
            if net > 0 and abs(head - settled) <= 1e-10 * max(1.0, settled):
                dt, new = left, h
            else:
                dt = min(left, FINE * A / (1.5 * k * math.sqrt(max(head, settled))))
                f = lambda x: (net - k * max(0.0, x - crest) ** 1.5) / A
                k1 = f(h)
                k2 = f(h + dt / 2 * k1)
                k3 = f(h + dt / 2 * k2)
                k4 = f(h + dt * k3)
                new = h + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
            book["over_m3"] += max(0.0, net * dt - (new - h) * A)                  # what the level did not keep went over
            book["air_m3"] += air_r * dt
            book["draw_m3"] += draw_r * dt
            h, left = new, left - dt
            continue
        # nothing is leaving: the level moves in a straight line until it meets the crest, the bed, or the end of the span
        if net < 0 and floor_m is not None and h <= floor_m:                       # at the bed: only what comes in can be taken
            air = min(air_r, gain)
            book["air_m3"] += air * left
            book["draw_m3"] += min(draw_r, gain - air) * left
            h, left = float(floor_m), 0.0
            break
        dt, new = left, None
        if net > 0 and weir and k > 0 and (crest - h) * A / net < left:
            dt, new = (crest - h) * A / net, crest
        elif net < 0 and floor_m is not None and (h - floor_m) * A / -net < left:
            dt, new = (h - floor_m) * A / -net, float(floor_m)
        book["air_m3"] += air_r * dt
        book["draw_m3"] += draw_r * dt
        h, left = (h + net * dt / A if new is None else new), left - dt
    else:
        raise ValueError(f"the level did not get through its span in {MOST} steps; refused, not guessed")
    book["in_m3"] = in_m3_s * span_s
    book["rain_m3"] = rain_mm / 1000.0 * A
    return h, book


class Table:
    """The tarn's level against its wet area and its volume, as measured on the house's ground (base/ground/tarn-table.json:
    81 rows of [level_m, area_m2, volume_m3] every 5 cm from the floor to the crest; straight between rows).
    One area across three metres of head would credit 3,586 m3 above the sluice where 2,851 was measured,
    more than five lockfuls; so the table is used both ways."""

    def __init__(self, doc):
        rows = doc.get("rows") if isinstance(doc, dict) else None
        if not isinstance(rows, list) or len(rows) < 2 or any(not (isinstance(r, list) and len(r) == 3 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in r)) for r in rows):
            raise ValueError("a tarn's table is rows of [level_m, area_m2, volume_m3]")
        if any(b[0] <= a[0] or b[2] < a[2] for a, b in zip(rows, rows[1:])):
            raise ValueError("a tarn's table rises row by row: level always, volume never falling")
        self.rows = [tuple(float(v) for v in r) for r in rows]
        self.floor_m, self.crest_m, self.cap_m3 = self.rows[0][0], self.rows[-1][0], self.rows[-1][2]
        self.sluice_m = float(doc["sluice_m"]) if isinstance(doc.get("sluice_m"), (int, float)) else None

    @classmethod
    def read(cls, path):
        with open(path) as f:
            return cls(json.load(f))

    def _between(self, x, col):
        rows = self.rows
        if x <= rows[0][col]:
            return rows[0], rows[0], 0.0
        if x >= rows[-1][col]:
            return rows[-1], rows[-1], 0.0
        lo, hi = 0, len(rows) - 1
        while hi - lo > 1:
            mid = (lo + hi) // 2
            lo, hi = (mid, hi) if rows[mid][col] <= x else (lo, mid)
        a, b = rows[lo], rows[hi]
        return a, b, (x - a[col]) / (b[col] - a[col]) if b[col] > a[col] else 0.0

    # Over its top row the water stands straight up on the top row's surface: that is the head over a dam's crest, which a
    # weir needs. (Clamped there, a tarn in flood held its level at the crest and the water that came in went nowhere.)
    # Under its first row there is nothing.
    def volume(self, level_m):
        if level_m > self.crest_m:
            return self.cap_m3 + (level_m - self.crest_m) * self.rows[-1][1]
        a, b, k = self._between(level_m, 0)
        return a[2] + (b[2] - a[2]) * k

    def area(self, level_m):
        a, b, k = self._between(level_m, 0)
        return a[1] + (b[1] - a[1]) * k

    def level(self, volume_m3):
        if volume_m3 > self.cap_m3 and self.rows[-1][1] > 0:
            return self.crest_m + (volume_m3 - self.cap_m3) / self.rows[-1][1]
        a, b, k = self._between(volume_m3, 2)
        return a[0] + (b[0] - a[0]) * k


def level_step_table(table, level_m, span_s, in_m3_s=0.0, outlet=None, rain_mm=0.0, evap_mm_day=0.0, draw_m3=0.0):
    """level_step for a water whose surface is NOT the same at every level: a tarn in a corrie, wide at its crest and narrow
    at its sluice. `table` is a Table (or its rows): level against wet area and volume, from its floor up. The same book,
    and it balances in volume: V(new level) - V(old level) = in + rain - over - air - draw, to rounding.

    Worked in volume, so a draw of 138 m3 takes 138 m3 whatever the level (one area across three metres
    of head credited a tarn with five lockfuls it did not hold). Rain falls on the surface it has at the time and the air
    takes from that surface; the outlet's weir is felt at its crest as in level_step. The table's first row is the bed:
    with nothing in it, the air and the draws share only what comes in, the air first. Stepped fourth order, never by more
    than a quarter of a table row's rise and, over the weir, by the weir's own clock, so one span and the same span in
    pieces agree to well under a millimetre."""
    tb = table if isinstance(table, Table) else Table({"rows": table})
    if span_s < 0:
        raise ValueError("a span does not run backward")
    book = {"in_m3": 0.0, "rain_m3": 0.0, "over_m3": 0.0, "air_m3": 0.0, "draw_m3": 0.0}
    if span_s == 0:
        return float(level_m), book
    kind = (outlet or {}).get("kind", "closed")
    if kind not in ("closed", "weir"):
        raise ValueError(f"an outlet of kind {kind!r}; this rule knows closed and weir")
    weir = kind == "weir"
    crest = float(outlet["crest_m"]) if weir else 0.0
    k = outlet.get("coef", WEIR) * outlet["width_m"] if weir else 0.0
    draw_r = draw_m3 / span_s
    quarter = min(b[0] - a[0] for a, b in zip(tb.rows, tb.rows[1:])) / 4.0
    least = max(1.0, tb.rows[1][1] * 0.02)                         # m2: the surface is never taken as less than this when a step is sized

    def rates(v):
        """(rain, air, over) in m3/s for a volume, and its level and surface."""
        h = tb.level(max(v, 0.0))
        a = tb.area(h)
        return rain_mm / 1000.0 * a / span_s, evap_mm_day / 1000.0 * a / 86400.0, (k * max(0.0, h - crest) ** 1.5 if weir else 0.0), h, a

    v, left = tb.volume(float(level_m)), float(span_s)
    for _ in range(MOST):
        if left <= 0:
            break
        rain, air, over, h, a = rates(v)
        net = in_m3_s + rain - air - draw_r - over
        if v <= 1e-9 and net < 0:                                   # at the bed: only what comes in can be taken, the air first
            came = in_m3_s + rain
            took = min(air, came)
            book["rain_m3"] += rain * left
            book["air_m3"] += took * left
            book["draw_m3"] += min(draw_r, came - took) * left
            v, left = 0.0, 0.0
            break
        dt = min(left, quarter * max(a, least) / max(abs(net), 1e-12))
        if weir and k > 0 and h >= crest - 1e-9:
            settled = (max(in_m3_s + rain - air - draw_r, 0.0) / k) ** (2.0 / 3.0)
            dt = min(dt, FINE * max(a, least) / (1.5 * k * math.sqrt(max(h - crest, settled, 1e-6))))
        if net < 0:
            dt = min(dt, 0.9 * v / -net)                            # toward the bed, never through it
        parts = [0.0, 0.0, 0.0]                                     # rain, air, over, each summed by the same weights as the volume
        def f(x, w):
            r_, a_, o_, _, _ = rates(x)
            parts[0] += w * r_
            parts[1] += w * a_
            parts[2] += w * o_
            return in_m3_s + r_ - a_ - draw_r - o_
        k1 = f(v, 1.0)
        k2 = f(v + dt / 2 * k1, 2.0)
        k3 = f(v + dt / 2 * k2, 2.0)
        k4 = f(v + dt * k3, 1.0)
        v = max(0.0, v + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4))
        book["rain_m3"] += dt / 6 * parts[0]
        book["air_m3"] += dt / 6 * parts[1]
        book["over_m3"] += dt / 6 * parts[2]
        book["draw_m3"] += draw_r * dt
        left -= dt
    else:
        raise ValueError(f"the level did not get through its span in {MOST} steps; refused, not guessed")
    book["in_m3"] = in_m3_s * span_s
    return tb.level(v), book


# ---- the skin of ice -------------------------------------------------------------------------------------------------
LOSE = 25.0                       # W/m2 a still water gives a clear night for each degree it is warmer than the air over it
STORE = 4.18e6                    # J/m3/K: what a cubic metre of water gives up in cooling one degree
FREEZE = 917.0 * 334000.0         # J/m3: what a cubic metre of ice gave up in freezing
THROUGH = 2.2                     # W/m/K: ice carrying the frost down to the water under it
DENSEST = 4.0                     # C: fresh water is heaviest here; warmer, it turns over as its top cools; colder, the cold lies on top
LID = 0.15                        # m: the layer a frost has to take from DENSEST to freezing in dead air
STIR = 0.5                        # m more of that layer for each (m/s) squared of wind over the water
STIRRED = 2.5                     # m/s, 2 m over the water: at this and over the surface is kept moving and no skin holds
BEARS = 0.10                      # m of clear ice that carries a walker
STRIDE = 0.75                     # m: a step. Ice is judged this far round a foot, never at the foot alone


def skin(depth_m, air_c, span_s, wind_m_s=0.0, water_c=DENSEST):
    """The ice one frost lays on a spot of fresh water: (thickness m, the second it froze over or None, word).

    depth_m   the water under the spot;  air_c  the air over it through the frost (at 0 and over, nothing freezes)
    span_s    how long the frost lasts;  wind_m_s  the wind 2 m over the spot through it
    water_c   how warm the water is, top to bottom, when the frost begins

    Three things have to happen, each worked out whole, so nothing is stepped:
    1. Warmer than 4 degrees a water turns over as its top cools, so the frost has to cool ALL of it to 4. This is where
       depth tells: a reed edge is there in an hour or two, ten metres of lake wants weeks.
    2. From 4 degrees down the colder water is the lighter and stays on top, so only a lid has to reach freezing: 15 cm of
       it in dead air, deeper by the square of the wind, never more than the water there is. This is where shelter tells.
    3. Then ice grows down from the top, slower as it thickens, since the frost has to come through it.
    A wind of 2.5 m/s and over keeps the surface moving and no skin holds, however shallow the water.

    It is one frost's whole work on open water and it keeps nothing. A host that wants last night's ice to last the
    morning, or a cold week to add up, keeps the thickness and the water's warmth itself; that wants a step, and this is
    not one. Salt water is not this rule (it freezes lower and turns over all the way down): ask it of fresh waters."""
    if depth_m is None or depth_m <= 0 or air_c >= 0 or span_s <= 0 or wind_m_s >= STIRRED:
        return 0.0, None, "open"
    frost = -float(air_c)
    froze, top = 0.0, max(0.0, float(water_c))
    if top > DENSEST:
        froze += STORE * depth_m / LOSE * math.log((top + frost) / (DENSEST + frost))
        top = DENSEST
    lid = min(depth_m, LID + STIR * wind_m_s * wind_m_s)
    froze += STORE * lid / LOSE * math.log((top + frost) / frost)
    if froze >= span_s:
        return 0.0, None, "open"
    # FREEZE * (h / LOSE + h * h / (2 * THROUGH)) = frost * (the time left): the air's own slowness, then the ice's
    h = THROUGH * (math.sqrt(1.0 / (LOSE * LOSE) + 2.0 * frost * (span_s - froze) / (THROUGH * FREEZE)) - 1.0 / LOSE)
    h = min(h, depth_m)
    return h, froze, "a skin of ice" if h < 0.01 else "thin ice" if h < BEARS else "ice"


def bears(ices):
    """Can ice carry a walker? This rule can only ever say NO. It is False when the thinnest ice within a stride of the
    step (0 or None where the water lies open) is under BEARS, 10 cm of clear ice. Otherwise it is None: thick by the
    frost, and NOT KNOWN, because a rule that feels round a foot at a handful of spots cannot see a hole an auger left,
    a spring, or yesterday's boat track, and those are the places that matter (open water 0.3 m from
    a spot nine samples had called sound). Nothing may take None for leave to cross: a way over ice has to be proved by
    whoever opens it. The human behind this repository: "Don't let people walk onto thin ice"."""
    ices = [0.0 if h is None else float(h) for h in ices]
    return False if (not ices or min(ices) < BEARS) else None


def footing(thick_m, carries):
    """What to tell someone about to step on it, or None where there is no ice to be mistaken about."""
    if not thick_m or thick_m <= 0:
        return None
    if carries is False:
        return ("a skin of ice" if thick_m < 0.01 else "thin ice" if thick_m < BEARS else "ice, thin within a stride") + ": it will not hold you"
    return "thick ice by the frost, and unproved: nothing here can promise it whole"
