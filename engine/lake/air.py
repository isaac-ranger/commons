#!/usr/bin/env python3
"""air.py: the air over a place. It is handed the ground, the hour and the weather, and names no place of its own.

The human behind this repository: "Wind, water, all fluid dynamics. It need not be complicated, but it should be well
crafted". And: "so the basic world can have effects that make sense on things not built yet."

This is the lake's air, taken out of the lake. The rules are the same ones, in the same order and with
the same numbers; what changed is who they ask. They used to ask the lake's ellipse, the Stone and the Long Field by name.
Now they ask a Place, and the lake is one Place among whatever is built next.

Conventions, as the lake's: metres, seconds, x east, y north, z up. A bearing is degrees clockwise from north. A wind is
named for where it comes FROM. House metres (x east, z south) turn at the door: north is minus z.

What the air does, each part small:
  the weather   a low wind and an upper wind, from a Sky: told (a reading from outside) or made by the sun's own rule.
  the profile   wind grows with height above the surface, faster over smooth water than over rough land.
  shore breeze  every broad water breathes: out over its shores by day, low; back by night, lower and weaker.
  drainage      cold air runs downhill after dark.
  the turn      under about 250 m the low wind, over about 420 m the upper wind; between them light, restless air.
  the lee       a place is sheltered by how high the ground upwind stands over it; small things that stand in the wind
                (a rock with a pine, a wall, a clump of trees) shelter a patch behind them.
  gusts, lulls  cells that are born upwind and walk across.
  rising air    lift on a windward slope, sink in a lee, thermals over warm ground by day, a broad water's slow sink
                by day and the warmth it gives back in the evening.
Nothing here knows about craft, and nothing here knows about the lake.
"""
import math
import random
import time


def vec(bearing, mag=1.0):
    """A vector pointing TOWARD a bearing."""
    r = math.radians(bearing)
    return (mag * math.sin(r), mag * math.cos(r))


def bearing_of(dx, dy):
    return math.degrees(math.atan2(dx, dy)) % 360.0


def wrap180(a):
    return (a + 180.0) % 360.0 - 180.0


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


# ---- the sun ---------------------------------------------------------------------------------------------------------
# The lake's day is drawn as an equinox day: the sun up at 6 and down at 18. Everything that reads the sun reads it on that
# day (sun, the breezes, the evening's warmth, the water's light in under.py, the sky's words in world.py, the hunter's hours),
# and solar() lays a real hour onto it: the day between the real sunrise and sunset is stretched or squeezed onto 6 to 18, and
# the night between them onto 18 to 30, so neither end jumps. Left alone the day IS the equinox's and solar() changes nothing,
# which is the day every test world and every old reading was made on. The kernel hands in the real day (set_day, sun_day).
# Why: at 17:50 in the Strand, an hour after a December sunset, the helm said "evening" and the water said "high sun".
# The lake read the real hour, and none of its four suns knew the month.
SUNRISE, SUNSET = 6.0, 18.0


def set_day(rise, set_):
    """Hand in a day's sunrise and sunset, local clock hours. A day outside 2..22 hours long is refused, never half-taken."""
    global SUNRISE, SUNSET
    rise, set_ = float(rise), float(set_)
    if not (0.0 < rise < set_ < 24.0 and 2.0 <= set_ - rise <= 22.0):
        raise ValueError(f"not a day: sunrise {rise}, sunset {set_}")
    SUNRISE, SUNSET = rise, set_


def sun_day(year, month, day, lat, lon, offset_h):
    """Sunrise and sunset in the house's own clock hours, on one of its dates. offset_h is how far that clock stands from Greenwich at
    that date's noon, so the day is the same whichever instant of it asks. NOAA's general solar position formulas (the fractional-year
    series) with the standard 90.833 degree zenith; good to a minute or two, which is far finer than anything here reads. Where the
    sun doesn't rise, or doesn't set, the day is as short or as long as set_day takes."""
    import datetime as _dt
    yday = _dt.date(year, month, day).timetuple().tm_yday
    g = 2 * math.pi / (366 if year % 4 == 0 and (year % 100 or year % 400 == 0) else 365) * (yday - 1)
    eqt = 229.18 * (0.000075 + 0.001868 * math.cos(g) - 0.032077 * math.sin(g) - 0.014615 * math.cos(2 * g) - 0.040849 * math.sin(2 * g))
    dec = (0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g) - 0.006758 * math.cos(2 * g) + 0.000907 * math.sin(2 * g)
           - 0.002697 * math.cos(3 * g) + 0.00148 * math.sin(3 * g))
    la = math.radians(clamp(lat, -89.0, 89.0))
    ha = math.degrees(math.acos(clamp(math.cos(math.radians(90.833)) / (math.cos(la) * math.cos(dec)) - math.tan(la) * math.tan(dec), -1.0, 1.0)))
    noon = clamp((720.0 - 4.0 * lon - eqt) / 60.0 + offset_h, 2.0, 22.0)
    half = clamp(ha / 15.0, 1.0, min(11.0, noon - 0.01, 23.99 - noon))
    return noon - half, noon + half


def solar(hour):
    """The hour laid onto the lake's equinox day (see above): sunrise is 6, sunset is 18, and the night runs 18 to 30 (6)."""
    h, rise, set_ = hour % 24.0, SUNRISE, SUNSET
    if rise == 6.0 and set_ == 18.0:
        return h
    if rise <= h <= set_:
        return 6.0 + 12.0 * (h - rise) / (set_ - rise)
    night = 24.0 - (set_ - rise)
    return (18.0 + 12.0 * ((h - set_) % 24.0) / night) % 24.0


def sun(hour):
    """0 at night, 1 at noon."""
    return max(0.0, math.sin(math.pi * (solar(hour) - 6.0) / 12.0))


THERMAL_SUN = 0.15      # how much sun warm ground needs before it breeds a thermal (the kernel asks this too, of a fresh lake's spin)


def day_breeze(hour):
    """A water's breeze lags the sun: nothing till 8, most at 14, gone by 20 (of the lake's day, solar())."""
    return max(0.0, math.sin(math.pi * (solar(hour) - 8.0) / 12.0))


def night_breeze(hour):
    hour = solar(hour)
    h = hour if hour >= 12 else hour + 24
    return max(0.0, math.sin(math.pi * (h - 21.0) / 9.0)) if 21 <= h <= 30 else 0.0


# ---- the hour and the weather ----------------------------------------------------------------------------------------
class Sky:
    """The hour and the two winds. Left alone it makes its own weather by the sun: a sea wind from about 262 that is
    nearly nothing at dawn and most in mid-afternoon, a light land wind back out by night, and above them a land wind
    from about 78 all day; each wanders a little on slow phases. Told a reading, the low wind is the reading, steady,
    until it is untold; no feed gives the upper wind, so that stays the rule.

    hour0 is the hour at t = 0 and day_rate how many hours of sun pass in one hour of t: 1 under the world's sun, 24
    under the lake's own."""

    def __init__(self, rng, hour0=9.0, day_rate=1.0):
        self.hour0 = hour0
        self.day_rate = day_rate
        self.told = None                                         # (from, speed in m/s at 10 m) or None
        self._ph = [rng.uniform(0, 6.283) for _ in range(8)]

    def tell(self, from_deg, speed):
        """The low wind as read somewhere outside (an airport's report). tell(None, None) goes back to the rule."""
        self.told = None if from_deg is None or speed is None else (from_deg % 360.0, max(0.0, speed))

    def hour(self, t):
        return (self.hour0 + t * self.day_rate / 3600.0) % 24.0

    def low(self, t):
        if self.told is not None:
            return self.told
        p = self._ph
        h = self.hour(t)
        wob = 1 + 0.22 * math.sin(6.283 * t / 1310 + p[3]) + 0.13 * math.sin(6.283 * t / 431 + p[4]) + 0.07 * math.sin(6.283 * t / 173 + p[5])
        d = 262 + 16 * math.sin(6.283 * t / 1740 + p[0]) + 9 * math.sin(6.283 * t / 617 + p[1]) + 4 * math.sin(6.283 * t / 233 + p[2])
        wx, wy = vec(d + 180, (0.8 + 5.4 * day_breeze(h)) * wob)
        ex, ey = vec(d + 355, 2.0 * night_breeze(h) * wob)
        return bearing_of(-(wx + ex), -(wy + ey)), math.hypot(wx + ex, wy + ey)

    def upper(self, t):
        p = self._ph
        d = 78 + 14 * math.sin(6.283 * t / 2100 + p[6]) + 6 * math.sin(6.283 * t / 700 + p[7])
        return d % 360.0, (2.4 + 2.2 * day_breeze(self.hour(t))) * (1 + 0.15 * math.sin(6.283 * t / 900 + p[2]))


# ---- the place -------------------------------------------------------------------------------------------------------
# How far upwind the air looks for ground that shelters it, and how much it believes what it sees there. A bare distance
# is believed wholly. The lake looks five times, to 900 m, as it always has: no ground of its own is high enough to
# shelter further. A world with a mountain in it must look further or the mountain's lee ends in a line 900 m behind it
# (seen on the first picture of the real world); and the further off the ground, the less its shelter counts:
# wholly to 900 m, then less with every hundred metres, to nothing at 3.3 km. The far looks stand close together so the
# lee thins out evenly; four far looks left it lying across the water in stripes.
LOOK = (120.0, 250.0, 420.0, 650.0, 900.0) + tuple((float(d), (3300.0 - d) / 2400.0) for d in range(1000, 3201, 100))
ROUGH_LAND, ROUGH_WATER = 0.08, 0.005            # roughness lengths, metres


class Break:
    """Something small that stands in the wind and shelters a patch behind it: a rock with a pine, a wall, a clump of
    trees. x, y, its half-width r and its top above the surface around it. The patch is a disc lying downwind: centred
    lead metres behind it (two half-widths unless said) and reach metres across its own half (r and twice its top unless
    said), deepest in the middle, felt only below the top."""

    def __init__(self, x, y, r, top, shelter=0.6, lead=None, reach=None):
        self.x, self.y, self.r, self.top, self.shelter = x, y, r, top, shelter
        self.lead = 2.0 * r if lead is None else lead
        self.reach = r + 2.0 * top if reach is None else reach


class Basin:
    """A broad water given by its shore: a ring of (x, y) points, and the level of its surface. What the air wants of a
    water is how far out toward the shore a place lies and which way the water breathes there:
        shore(x, y) -> (s, nx, ny)     s is 0 in the middle, 1 at the shore, more than 1 inland; n points outward.
    A water breathes out from its middle: outward is taken from the water's whole shape (its middle, and how long and how
    wide it lies), never from the nearest stretch of bank, so the breeze turns smoothly round the water and does not
    break along the lines where one bank becomes nearer than another. Its strength is nothing at the middle, most at the
    shore, and fades inland with distance from the shore.
    breadth is how much of a breeze of its own the water can raise, 0 to 1: a lake a mile across raises all of it, a pond
    next to none. A water with a better account of its own shape (the lake's is a formula) hands the air its own shore()
    and breadth and needs none of this."""

    def __init__(self, ring, level=0.0, name=None):
        self.ring = r = [(float(x), float(y)) for x, y in ring]
        self.level, self.name = level, name
        n = len(r)
        a2 = cx = cy = ixx = iyy = ixy = 0.0
        for i in range(n):
            (x0, y0), (x1, y1) = r[i], r[(i + 1) % n]
            c = x0 * y1 - x1 * y0
            a2 += c
            cx += (x0 + x1) * c
            cy += (y0 + y1) * c
            iyy += c * (x0 * x0 + x0 * x1 + x1 * x1)
            ixx += c * (y0 * y0 + y0 * y1 + y1 * y1)
            ixy += c * (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0)
        if a2 == 0:
            raise ValueError("a water's ring encloses nothing")
        self.area = abs(a2) / 2.0
        self.half = math.sqrt(self.area / math.pi)               # the radius of a round water of the same area
        self.breadth = clamp(math.sqrt(self.area) / 1500.0, 0.0, 1.0)
        self.mid = mx, my = cx / (3 * a2), cy / (3 * a2)         # its middle
        sxx, syy, sxy = iyy / (6 * a2) - mx * mx, ixx / (6 * a2) - my * my, ixy / (12 * a2) - mx * my      # how it lies about its middle
        det = sxx * syy - sxy * sxy
        self._inv = (syy / det, -sxy / det, sxx / det)           # for an ellipse this gives its own x / a^2, y / b^2 (over 4)
        self.near = 0.25 * self.half                             # within this of the bank, the water side comes up to the shore's 1
        xs, ys = [p[0] for p in r], [p[1] for p in r]
        self.box = (min(xs), min(ys), max(xs), max(ys))

    def inside(self, x, y):
        x0, y0, x1, y1 = self.box
        if not (x0 <= x <= x1 and y0 <= y <= y1):
            return False
        r, n, c = self.ring, len(self.ring), False
        for i in range(n):
            (ax, ay), (bx, by) = r[i], r[(i + 1) % n]
            if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
                c = not c
        return c

    def off(self, x, y):
        """Metres to the nearest point of the shore."""
        r, n, best = self.ring, len(self.ring), float("inf")
        for i in range(n):
            (ax, ay), (bx, by) = r[i], r[(i + 1) % n]
            dx, dy = bx - ax, by - ay
            L2 = dx * dx + dy * dy
            k = clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0.0, 1.0) if L2 > 0 else 0.0
            d = (x - ax - k * dx) ** 2 + (y - ay - k * dy) ** 2
            if d < best:
                best = d
        return math.sqrt(best)

    def shore(self, x, y):
        qx, qy = x - self.mid[0], y - self.mid[1]
        a, b, c = self._inv
        gx, gy = a * qx + b * qy, b * qx + c * qy
        g = math.hypot(gx, gy)
        nx, ny = (gx / g, gy / g) if g > 1e-12 else (0.0, 0.0)
        d = self.off(x, y)
        if self.inside(x, y):
            return max(min(math.sqrt(max(0.0, qx * gx + qy * gy)) / 2.0, 1.0), 1.0 - d / self.near), nx, ny
        return 1.0 + d / self.half, nx, ny


class Place:
    """What the air is handed about the ground it blows over.

    height(x, y)   the top the air meets there, in metres above the place's datum: the land, or a water's surface.
    water(x, y)    None on land; over water, the level of its surface. Heights above the surface are measured from it.
    waters         the broad waters, each with shore(x, y) and breadth (see Basin).
    breaks         the small things that stand in the wind (see Break).
    warm           warm ground that breeds thermals by day: (x, y, weight, name) each.
    look           how far upwind the air looks for sheltering ground, each a distance or (distance, how much it is
                   believed). A coarse look misses a hill narrower than its steps; a finer one costs a height asked at
                   every step.
    gusts          where gusts and lulls live: (cx, cy, upwind, across, edge). They are born upwind metres to windward
                   of (cx, cy), up to across metres to either side, and are let go beyond edge metres from it."""

    def __init__(self, height, water=None, waters=(), breaks=(), warm=(), look=LOOK, gusts=(0.0, 0.0, 1500.0, 850.0, 2600.0)):
        self.height = height
        self.water = water if water is not None else (lambda x, y: None)
        self.waters, self.breaks, self.warm = list(waters), list(breaks), list(warm)
        self.look = tuple(d if isinstance(d, tuple) else (d, 1.0) for d in look)       # (metres upwind, how much it is believed)
        self.gusts = tuple(gusts)

    def slope(self, x, y, d=25.0):
        h = self.height
        return ((h(x + d, y) - h(x - d, y)) / (2 * d), (h(x, y + d) - h(x, y - d)) / (2 * d))

    @classmethod
    def over(cls, ground, basins=(), **more):
        """A place made from a solid ground (bed and all) and waters given as Basins: over a water the air meets its
        surface, wherever the bed lies under it."""
        basins = list(basins)

        def water(x, y):
            for b in basins:
                if b.inside(x, y):
                    return b.level
            return None

        def height(x, y):
            lv = water(x, y)
            return ground(x, y) if lv is None else lv

        return cls(height, water, waters=basins, **more)


# ---- air -------------------------------------------------------------------------------------------------------------
class Air:
    def __init__(self, place, sky=None, rng=None, seed=1):
        self.rng = rng if rng is not None else random.Random(seed)
        self.place = place
        self.sky = sky if sky is not None else Sky(self.rng)
        self.t = 0.0
        self.cells = []       # gusts and lulls: dicts id,x,y,r,du,twist,born,life
        self.thermals = []    # dicts id,x,y,r,w0,top,born,life,src
        self._n = 0
        self._shear = 0.0

    # Three layers of air. LOW (under about 250 m): the sky's low wind. UPPER (over about 420 m): its upper wind.
    # Between them THE TURN, where the two cancel and the air is light and restless. So choosing a height is choosing
    # a direction.
    def low(self, t=None):
        return self.sky.low(self.t if t is None else t)

    gradient = low

    def upper(self, t=None):
        return self.sky.upper(self.t if t is None else t)

    @property
    def hour(self):
        return self.sky.hour(self.t)

    def base(self, x, y, z):
        """Horizontal wind before gusts: the low wind + the waters' breezes + the lee. Returns (u, v, shelter)."""
        return self._base(x, y, z)[:3]

    def _base(self, x, y, z):
        pl = self.place
        gd, gs = self.gradient()
        level = pl.water(x, y)
        land = level is None
        h = pl.height(x, y)
        z0 = ROUGH_LAND if land else ROUGH_WATER
        zz = max(1.0, z - (h if land else level))
        prof = min(1.35, math.log(zz / z0 + 1) / math.log(10 / z0 + 1))
        tx, ty = vec(gd + 180, gs * prof)
        hour = self.hour
        # a broad water's breeze: out from the water over the land by day, low; back the other way by night
        db, nb = day_breeze(hour), night_breeze(hour)
        for wa in pl.waters:
            s, ex, ey = wa.shore(x, y)
            m = s if s < 1 else math.exp(-(s - 1) / 0.8)
            hz = clamp((250 - zz) / 100, 0.0, 1.0)
            bd = 1.7 * db * m * hz
            bn = -1.3 * nb * m * clamp((150 - zz) / 90, 0, 1)
            k = (bd + bn) * wa.breadth
            tx += ex * k
            ty += ey * k
        # cold air draining off high ground after dark
        if nb > 0 and zz < 60:
            sx, sy = pl.slope(x, y)
            tx -= sx * 9.0 * nb
            ty -= sy * 9.0 * nb
        # the turn, and the upper wind above it; it rides up over high ground by six tenths of the ground's height
        a = clamp((z - 0.6 * h - 230.0) / 190.0, 0.0, 1.0)
        a = a * a * (3 - 2 * a)
        self._shear = 4 * a * (1 - a)
        if a > 0:
            ud, us = self.upper()
            ux_, uy_ = vec(ud + 180, us)
            tx, ty = tx * (1 - a) + ux_ * a, ty * (1 - a) + uy_ * a
        # shelter: full when the ground upwind stands 1 in 3.5 above this place; and behind whatever stands in the wind
        sp = math.hypot(tx, ty)
        sh = 0.0
        if sp > 0.2:
            ux, uy = tx / sp, ty / sp
            here = h + zz
            for d, trust in pl.look:
                sh = max(sh, trust * clamp((pl.height(x - ux * d, y - uy * d) - here) / (d / 3.5), 0.0, 1.0))
            for b in pl.breaks:
                di = math.hypot(x - ux * b.lead - b.x, y - uy * b.lead - b.y)
                if di < b.reach and zz < b.top:
                    sh = max(sh, b.shelter * (1 - di / b.reach))
            f = 1 - 0.82 * sh
            tx, ty = tx * f, ty * f
        return tx, ty, sh, h

    def wind(self, x, y, z):
        """Air velocity at a point: (u east, v north, w up, rough) where rough is 0..1, how unsettled it is."""
        pl = self.place
        u, v, sh, h = self._base(x, y, z)
        zz = max(1.0, z - h)
        rough = 0.5 * sh + 0.35 * self._shear
        fade = clamp((300 - zz) / 200, 0.0, 1.0)
        if fade > 0:
            for c in self.cells:
                d2 = ((x - c["x"]) ** 2 + (y - c["y"]) ** 2) / (c["r"] ** 2)
                if d2 < 6:
                    g = math.exp(-d2) * fade * self._env(c)
                    a = math.radians(c["twist"] * g)
                    k = 1 + c["du"] * g
                    u, v = k * (u * math.cos(a) + v * math.sin(a)), k * (v * math.cos(a) - u * math.sin(a))
                    rough += 0.3 * g
        # vertical air: the slope, then thermals, then the broad waters' own slow breathing
        sx, sy = pl.slope(x, y)
        w = (u * sx + v * sy) * 0.9 * math.exp(-max(0.0, zz) / 220.0)
        if sh > 0:
            w -= 0.8 * sh * math.exp(-zz / 300.0) * math.hypot(u, v) / 3.0
        hour = self.hour
        su = sun(hour)
        for th in self.thermals:
            d = math.hypot(x - th["x"], y - th["y"])
            if d < 1.7 * th["r"] and z < th["top"]:
                e = self._env(th) * clamp(zz / 50, 0, 1) * clamp((th["top"] - z) / (0.15 * th["top"]), 0, 1)
                if d < th["r"]:
                    w += th["w0"] * e * (1 - (d / th["r"]) ** 2)
                    rough += 0.15 * e
                else:
                    w -= 0.25 * th["w0"] * e * (1 - (d - th["r"]) / (0.7 * th["r"]))
        for wa in pl.waters:
            s = wa.shore(x, y)[0]
            if s < 0.9 and zz < 400:
                w -= 0.25 * su * (1 - s / 0.9) * wa.breadth
                eve = solar(hour)
                if 17.0 <= eve <= 20.0:        # the evening's gift: the water gives the day's warmth back, wide and soft
                    w += 0.75 * math.sin(math.pi * (eve - 17.0) / 3.0) * (1 - s / 0.9) * clamp((500 - zz) / 150, 0, 1) * wa.breadth
        return u, v, w, clamp(rough, 0.0, 1.0)

    def _env(self, c):
        age = self.t - c["born"]
        return clamp(age / 40.0, 0, 1) * clamp((c["life"] - age) / 70.0, 0, 1)

    def step(self, dt):
        self.t += dt
        rng = self.rng
        cx, cy, upwind, across, edge = self.place.gusts
        gd, gs = self.gradient()
        su = sun(self.hour)
        if rng.random() < dt * (0.004 + 0.008 * su) * clamp(gs / 5, 0.3, 1.6) * (across / 850.0):
            ux, uy = vec(gd + 180)
            off = rng.uniform(-across, across)
            self._n += 1
            gust = rng.random() < 0.7
            self.cells.append({"id": self._n, "x": cx + (-ux * upwind - uy * off), "y": cy + (-uy * upwind + ux * off),
                               "r": rng.uniform(40, 110), "du": rng.uniform(0.3, 0.75) if gust else -rng.uniform(0.35, 0.65),
                               "twist": rng.choice((-1, 1)) * rng.uniform(5, 18), "born": self.t, "life": rng.uniform(280, 560)})
        for c in self.cells:
            u, v, _ = self.base(c["x"], c["y"], 30.0)
            sp = math.hypot(u, v)
            if sp < 1.5:                       # a gust doesn't stall in a hill's shadow; it is carried over
                gx, gy = vec(gd + 180, 1.5)
                u, v = gx, gy
            c["x"] += u * 1.1 * dt
            c["y"] += v * 1.1 * dt
        self.cells = [c for c in self.cells if self.t - c["born"] < c["life"] and math.hypot(c["x"] - cx, c["y"] - cy) < edge]
        if su > THERMAL_SUN:
            for hx, hy, wt, name in self.place.warm:
                if rng.random() < dt * wt * su / 300.0 and sum(1 for th in self.thermals if th["src"] == name) < 2:
                    self._n += 1
                    self.thermals.append({"id": self._n, "x": hx + rng.uniform(-120, 120), "y": hy + rng.uniform(-120, 120),
                                          "r": rng.uniform(90, 180), "w0": rng.uniform(1.6, 4.0) * su ** 0.7,
                                          "top": 450 + 900 * su + rng.uniform(-80, 80), "born": self.t,
                                          "life": rng.uniform(380, 760), "src": name, "hx": hx, "hy": hy})
        for th in self.thermals:
            u, v, _ = self.base(th["x"], th["y"], 150.0)
            th["x"] += u * 0.3 * dt
            th["y"] += v * 0.3 * dt
        self.thermals = [th for th in self.thermals if self.t - th["born"] < th["life"]
                         and math.hypot(th["x"] - th["hx"], th["y"] - th["hy"]) < 900]
