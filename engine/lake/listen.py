"""listen.py: the lake's sound above the water. What can be heard from a place, and what is said of it.

The human behind this repository: "Need to make
sure it's giving you plenty of ambient information as you sail". Four of five accounts of one day's outing say the
same thing: above the water the lake was silent ("Oars, water at the bow, the luffing sail, Eddy's oars 50 m
ahead: the boat is silent").

PURE, like brow.py: it reads the world and the craft and returns words. It moves nothing, saves nothing, and puts nothing
on the lake's map. Nothing imports it but the one join in server.py. Under water the phones stay under.py's.

THE RULE. A source has a loudness at one metre. What reaches a listener is that, less distance (6 dB a doubling, and AIR
for each metre), less what the pines soak up on the way, plus or minus the wind: a little gained downwind, much lost
upwind. She hears it if it stands above the noise at her own ear, which is still air, the wind on her, and whatever
she is doing herself. So shipping her oars is how she listens.

WHAT IS SAID. A kind of sound, how plain, and a side: round herself for a boat, a compass point for someone on foot.
Never a name and never a distance, as the hydrophone. On change only: a sound comes, or goes, or draws near. A hail
is the one sound with words, the hailer's own, and it loses them when it arrives faint.

Every number below is a GUESS from what such things are like, and all of them are here.
"""
import math
from collections import namedtuple

import world as W
import sense as S
from craft import Refused

try:
    import forest as F
except Exception:      # noqa: BLE001   no forest, no pines: the lake is still heard
    F = None

AIR = 0.005                 # dB lost to the air for each metre, beyond spreading
TREES = 0.08                # dB for each metre of the way that lies through the pines' bowl
STILL = 22.0                # dB at an ear in still air, at night, on open water
WIND_EAR, WIND_EAR_TOP = 4.0, 10.0      # dB at her ear for each m/s of wind on her, up to this many m/s
PINES = 0.5                 # in the bowl the trunks take the wind off her, and the boughs above make half its noise back
DOWN_GAIN, DOWN_MAX = 0.5, 3.0          # downwind: dB gained for each m/s, and the most
UP_LOSS, UP_MAX, UP_GROW = 3.0, 25.0, 200.0     # upwind: dB lost for each m/s, the most, and the metres over which the shadow grows
COME, GO = 0.0, -3.0        # dB over her ear at which a sound is first heard, and under which it is lost: 3 dB apart, so nothing flickers
CLEAR, LOUD = 8.0, 20.0     # dB over her ear: faint below CLEAR, clear below LOUD, loud above
BAND_BACK = 3.0             # a sound must fall this far under a band's edge before rising through it is news again
WORDS_AT = CLEAR            # a hail's words are made out only when it is at least clear
OVERHEAD = 50.0             # degrees up from her, above which a sound is "overhead"
CLOSE_RING = 150.0          # sense.Ears already says a craft "is close" inside this: a sound first heard there wakes nobody
CLOSING = 0.2               # m/s: a sound wakes her only if what makes it is under way and the water between them is shrinking this fast
WAKE_EVERY = 30.0           # lake seconds between sounds that may end a wait, hails excepted
REVEAL, REVEAL_S = 6.0, 20.0     # her own noise must have fallen (or risen) this many dB inside this many lake seconds for what comes
                                 # in (or is lost) to be told as her own doing: "with her own oars still", "over her own oars"
HAIL_DB, HAIL_S, HAIL_MAX, HAIL_EVERY = 90.0, 4.0, 80, 10.0     # a shout at 1 m; how long it hangs; characters; lake s between hails

WEIR_DB, BROOK_DB, LOCK_DB, PADDLE_DB = 100.0, 70.0, 95.0, 95.0
OARS_DB, HISS_DB, BIRDS_DB = 65.0, 60.0, 70.0
BOW_DB, BOW_PER = 38.0, 7.0  # water at the bow of a hull going slower than a hiss: dB at 1 m, and for each m/s
OWN_OARS = 55.0

EXTRA = []                  # callables (w) -> [Source]: a sound some other piece of the lake makes (the Round's bell).
                            # One that faults is left out and named, as a craft is

Source = namedtuple("Source", "key kind x y z db moving words r vx vy", defaults=(None, 0.0, 0.0, 0.0))
At = namedtuple("At", "x y z hdg own own_words rides key vx vy", defaults=(0.0, 0.0))     # a listener: hdg None on foot; own is her own noise in dB
Heard = namedtuple("Heard", "key kind margin bearing elev around moving words dist closing")


# ------------------------------------------------------------------------------------------------ the rule
def _wind_db(along, d):
    """What the wind does over d metres, when it blows `along` m/s from the source toward the listener (negative: against)."""
    if along >= 0:
        return min(DOWN_MAX, DOWN_GAIN * along)
    return -min(UP_MAX, UP_LOSS * -along * min(1.0, d / UP_GROW))


def _through_trees(x0, y0, x1, y1):
    """Metres of the straight way between two places that lie inside the pines' bowl. In the bowl's own units the bowl is
    a circle of radius one, so this is a chord, worked out and not walked: it is asked for every sound and every ear."""
    if F is None:
        return 0.0
    ax, ay = (x0 - F.CX) / F.RX, (y0 - F.CY) / F.RY
    dx, dy = (x1 - F.CX) / F.RX - ax, (y1 - F.CY) / F.RY - ay
    qa, qb, qc = dx * dx + dy * dy, 2.0 * (ax * dx + ay * dy), ax * ax + ay * ay - 1.0
    disc = qb * qb - 4.0 * qa * qc
    if qa < 1e-12 or disc <= 0.0:
        return 0.0
    r = math.sqrt(disc)
    t0, t1 = max(0.0, (-qb - r) / (2.0 * qa)), min(1.0, (-qb + r) / (2.0 * qa))
    return max(0.0, t1 - t0) * math.hypot(x1 - x0, y1 - y0)


def _spread(s, at):
    """(horizontal metres to the source's edge, whole metres, the way from source to listener east and north)."""
    dx, dy = at.x - s.x, at.y - s.y
    h = max(0.0, math.hypot(dx, dy) - s.r)
    return h, max(1.0, math.hypot(h, at.z - s.z)), dx, dy


def level(w, s, at):
    """dB of source s at the listener's place, before her own ear is asked."""
    h, d, dx, dy = _spread(s, at)
    out = s.db - 20.0 * math.log10(d) - AIR * d
    if s.r <= 0:                    # a sound that is all through the pines (the birds) is not soaked up by them on its way out
        out -= TREES * _through_trees(s.x, s.y, at.x, at.y)
    if h >= 1.0:
        u, v = w.air.wind((s.x + at.x) / 2.0, (s.y + at.y) / 2.0, (s.z + at.z) / 2.0 + 2.0)[:2]
        n = math.hypot(dx, dy)
        out += _wind_db((u * dx + v * dy) / n, h)
    return out


def ear(w, at):
    """dB of noise at her own ear: still air, the wind on her, and what she is doing herself."""
    tw = 0.0
    if not at.rides:
        u, v = w.air.wind(at.x, at.y, at.z)[:2]
        tw = math.hypot(u, v) * (PINES if F is not None and F.inside(at.x, at.y) else 1.0)
    air = STILL + WIND_EAR * min(tw, WIND_EAR_TOP)
    if at.own <= 0:
        return air
    return 10.0 * math.log10(10 ** (air / 10.0) + 10 ** (at.own / 10.0))


def reach(db, floor, along=0.0):
    """How many metres off a source this loud at one metre is still heard over this much noise, in open air."""
    d = 1.0
    while d < 6000.0 and db - 20.0 * math.log10(d + 1.0) - AIR * (d + 1.0) + _wind_db(along, d + 1.0) >= floor:
        d += 1.0
    return d


def plain(margin):
    return "faint" if margin < CLEAR else "clear" if margin < LOUD else "loud"


def _band(margin):
    return 0 if margin < CLEAR else 1 if margin < LOUD else 2


# ------------------------------------------------------------------------------------------------ who is listening
def craft_key(c):
    return f"craft:{c.owner}:{c.name}"


def _own(c):
    """Her own noise at her own ear: (dB, what it is called, how she quiets it)."""
    thr = abs(c.c.get("throttle") or 0.0)
    s = c.s or {}
    out = [(0.0, "")]
    if thr > 0.05:
        for e in c.engines:
            nm = str(e.get("name", "")).lower()
            if e.get("medium") == "air":
                out.append((95.0, "her own engine"))
            elif c.where == "water":
                out.append((OWN_OARS, "her own oars") if any(k in nm for k in ("oar", "scull", "paddle")) else
                           (45.0 + 10.0 * thr, "her own motor") if "electric" in nm else (70.0 + 15.0 * thr, "her own engine"))
    burn = s.get("burn", c.c.get("burn") or 0.0) or 0.0
    if c.env and burn > 0.05:
        out.append((80.0 + 15.0 * burn, "her own burner"))
    if c.where == "air" and c.wing:
        out.append((45.0 + s.get("ias", s.get("sog", 0.0)), "the air rushing past her"))
    if c.where == "water":
        stw = abs(s.get("stw", 0.0))
        if stw > 0.5:
            out.append((20.0 + 9.0 * min(stw, 5.0), "the water along her side"))
        if c.sail and s.get("drawing") == "luffing" and s.get("tw", 0.0) >= 1.5:
            out.append((50.0 + 4.0 * min(s.get("tw", 0.0), WIND_EAR_TOP), "her own sail shaking"))
    return max(out)


def at_craft(w, c):
    """The listener a craft's pilot is, or None where the air's sound does not reach her: ashore at the yard, or under water."""
    if c is None or c.where in ("ashore", "under"):
        return None
    own, words = _own(c)
    return At(c.x, c.y, c.z + 1.0, c.hdg, own, words, c.where == "air", craft_key(c), c.vx, c.vy)


def at_foot(x, y, key="foot"):
    return At(x, y, W.ground(x, y) + 1.7, None, 0.0, "", False, key)


def at_visit(owner, v):
    """A visitor in the mist forest, at the place forest_visit.py says she stands, sits or lies aboard."""
    import forest_visit as FV
    if FV.F is None:                 # no forest, nowhere to stand
        return None
    x, y = FV._visitor_xy(v)
    at = at_foot(x, y, "foot:" + owner)
    return at._replace(z=FV.F.FORK_Z + 1.0) if v.get("posture") == "aboard" else at


# ------------------------------------------------------------------------------------------------ what is sounding
def _of_craft(c):
    if c.where in ("ashore", "under"):
        return []
    k, s, out = craft_key(c), c.s or {}, []
    thr = abs(c.c.get("throttle") or 0.0)
    if thr > 0.05:
        for e in c.engines:
            nm = str(e.get("name", "")).lower()
            if e.get("medium") == "air":
                out.append(Source(k + ":engine", "an aircraft engine", c.x, c.y, c.z, 105.0 - 10.0 * (1.0 - min(thr, 1.0)), True, None, 0.0, c.vx, c.vy))
            elif c.where == "water":
                if any(x in nm for x in ("oar", "scull", "paddle")):
                    out.append(Source(k + ":oars", "oars", c.x, c.y, c.z, OARS_DB, True, None, 0.0, c.vx, c.vy))
                elif "electric" in nm:
                    out.append(Source(k + ":motor", "an electric whine", c.x, c.y, c.z, 52.0 + 8.0 * min(thr, 1.0), True, None, 0.0, c.vx, c.vy))
                else:
                    out.append(Source(k + ":engine", "an engine", c.x, c.y, c.z,
                                      78.0 + 14.0 * min(1.0, e.get("thrust", 0.0) / 2200.0) - 10.0 * (1.0 - min(thr, 1.0)), True, None, 0.0, c.vx, c.vy))
    burn = s.get("burn", c.c.get("burn") or 0.0) or 0.0
    if c.env and burn > 0.05:
        out.append(Source(k + ":burner", "a burner", c.x, c.y, c.z, 95.0 + 15.0 * min(burn, 1.0), True, None, 0.0, c.vx, c.vy))
    if c.where == "water":
        if c.sail and s.get("drawing") == "luffing" and s.get("tw", 0.0) >= 1.5:
            out.append(Source(k + ":sail", "a shaking sail", c.x, c.y, c.z, 55.0 + 4.0 * min(s.get("tw", 0.0), WIND_EAR_TOP), True, None, 0.0, c.vx, c.vy))
        stw = abs(s.get("stw", 0.0))
        if stw > 3.0:
            out.append(Source(k + ":hull", "a hissing hull", c.x, c.y, c.z, HISS_DB + (6.0 if s.get("plane") else 0.0), True, None, 0.0, c.vx, c.vy))
        elif stw > 0.5:              # slower than that she is heard only close to: the water at her bow
            out.append(Source(k + ":hull", "water at a bow", c.x, c.y, c.z, BOW_DB + BOW_PER * stw, True, None, 0.0, c.vx, c.vy))
    return out


def _fixed(w):
    out = [Source("the weir", "falling water", W.WEIR[0], W.WEIR[1], 0.0, WEIR_DB, False),
           Source("the brook", "a brook", W.INFLOW[0], W.INFLOW[1], 0.0, BROOK_DB, False)]
    if getattr(w.water.lock, "paddle", None):
        out.append(Source("lock", "rushing water", W.CUT_X, (W.LOCK_Y0 + W.LOCK_Y1) / 2.0, 1.0, LOCK_DB, False))
    st = w.water.stair
    q, j = max((abs(q), j) for j, q in enumerate(st.rate))
    if q > 1e-3 and st.q0 > 0:           # the gates the most water is running through: one sound, from where they stand
        out.append(Source("flight", "rushing water", W.FLIGHT_SHORE_X - j * W.LOCK_LEN, W.FLIGHT_Y, j * W.LOCK_RISE,
                          W.clamp(PADDLE_DB + 10.0 * math.log10(q / st.q0), 70.0, PADDLE_DB + 2.0), False))
    dawn = W._air.solar(w.hour)                                # first light on the lake's one sun (air.solar; was the clock's 5 to 7)
    if F is not None and 5.0 < dawn < 7.0:                     # first light, in the pines: heard from the bowl's rim inward
        out.append(Source("birds", "birdsong", F.CX, F.CY, 8.0, BIRDS_DB - 15.0 * (1.0 - math.sin(math.pi * (dawn - 5.0) / 2.0)), False,
                          None, min(F.RX, F.RY)))
    return out


def sources(w, crafts, hails=(), faults=None):
    """Everything sounding in the air now. A craft that faults is left out and named in `faults`; the rest are still heard."""
    out = _fixed(w)
    for c in crafts:
        try:
            out += _of_craft(c)
        except Exception as e:      # noqa: BLE001
            if faults is not None:
                faults.append((getattr(c, "owner", "?"), f"{type(e).__name__}: {e}"))
    for f in EXTRA:
        try:
            out += f(w)
        except Exception as e:      # noqa: BLE001
            if faults is not None:
                faults.append((getattr(f, "__module__", "a sound"), f"{type(e).__name__}: {e}"))
    return out + [h[1] for h in hails]


def _margins(w, at, srcs):
    """Every source at or above the point where a sound she has is lost, plainest first."""
    floor, out = ear(w, at), []
    for s in srcs:
        if s.key == at.key or s.key.startswith(at.key + ":"):
            continue
        m = level(w, s, at) - floor
        if m < GO:
            continue
        h, d, dx, dy = _spread(s, at)
        n = math.hypot(dx, dy) or 1.0
        under_way = math.hypot(s.vx, s.vy) > CLOSING       # she is not woken for a thing that lies still because she is the one going to it
        out.append(Heard(s.key, s.kind, m, W.bearing_of(-dx, -dy), math.degrees(math.atan2(s.z - at.z, max(h, 0.01))), h < 1.0 and s.r > 0,
                         s.moving, s.words, d, ((s.vx - at.vx) * dx + (s.vy - at.vy) * dy) / n if under_way else 0.0))
    return sorted(out, key=lambda x: -x.margin)


def heard(w, at, srcs):
    """What she can hear now: [Heard], the plainest first."""
    return [h for h in _margins(w, at, srcs) if h.margin >= COME]


# ------------------------------------------------------------------------------------------------ the words
def side(at, h):
    if h.around:
        return "all round"
    if h.elev >= OVERHEAD:
        return "overhead"
    fine = h.margin >= CLEAR
    if at.hdg is None:
        return "to the " + W.point(h.bearing) if fine else "somewhere to the " + ("north", "east", "south", "west")[int((h.bearing % 360.0 + 45.0) // 90.0) % 4]
    a = W.wrap180(h.bearing - at.hdg)
    if fine:
        return S.rel(a)
    return "ahead" if abs(a) < 30 else "astern" if abs(a) > 150 else "to starboard" if a > 0 else "to port"


def _the(kind):
    for a in ("a ", "an "):
        if kind.startswith(a):
            return "the " + kind[len(a):]
    return "the " + kind


def _one(at, h):
    return f"{h.kind}, {plain(h.margin)}, {side(at, h)}"


def _hail_words(at, h):
    if h.margin >= WORDS_AT:
        return f'a hail, {plain(h.margin)}, {side(at, h)}: "{h.words}"'
    return f"a voice, {side(at, h)}, too faint to make out"


class Hearing:
    """One listener's hearing. `on` is what she hears now; `told` is what she was last told she hears. They are kept apart
    so that what comes and goes while nobody is telling her leaves nothing behind: she is owed ONE line, the difference
    between the two, always current ("Repeats that read as a loop"). A hail is the exception: it is words
    said once, and is handed over the second it is heard."""

    def __init__(self):
        self.on = {}                 # key -> {"h": Heard as last heard, "band": 0 faint, 1 clear, 2 loud, "let_in": whose stillness let it in}
        self.told = {}               # key -> {"kind", "band"}: as she was last told
        self.lost = {}               # key -> what of her own drowned it, for sounds she was told of that have gone
        self.hailed = set()          # hails she has been told of
        self.owns = []               # (lake time, dB, what it is called): her own noise over the last REVEAL_S lake seconds
        self.woke = -1e9             # lake time a sound last ended her wait
        self.wake = False            # the line she is owed should end her wait

    def step(self, w, at, srcs):
        """Take in one moment. Returns the hails heard in it, [(words, 1)]; everything else waits in owed()."""
        now, out = w.t, []
        self.owns = [o for o in self.owns if now - o[0] <= REVEAL_S]
        loudest = max(self.owns, key=lambda o: o[1], default=(now, 0.0, ""))
        quietest = min(self.owns, key=lambda o: o[1], default=(now, at.own, ""))
        self.owns.append((now, at.own, at.own_words))
        got = {h.key: h for h in _margins(w, at, srcs)}
        for h in got.values():                          # a hail is said once, and never comes, goes or draws near
            if h.words is not None and h.key not in self.hailed and h.margin >= COME:
                self.hailed.add(h.key)
                out.append((_hail_words(at, h), 1))
        self.hailed &= {s.key for s in srcs}
        got = {k: h for k, h in got.items() if h.words is None}
        for k, h in got.items():
            cur = self.on.get(k)
            if cur is None:
                if h.margin < COME:
                    continue
                let_in = (loudest[1] - at.own >= REVEAL and loudest[2]) or ""
                self.on[k] = {"h": h, "band": _band(h.margin), "let_in": let_in}
                self.lost.pop(k, None)
                if h.moving and h.closing > CLOSING and h.dist > CLOSE_RING and not let_in and k not in self.told and now - self.woke >= WAKE_EVERY:
                    self.wake, self.woke = True, now
                continue
            cur["h"] = h
            b = _band(h.margin)
            if b > cur["band"] or (b < cur["band"] and h.margin < (CLEAR, LOUD)[cur["band"] - 1] - BAND_BACK):
                cur["band"] = b
        for k in [k for k in self.on if k not in got]:
            del self.on[k]
            if k in self.told:
                self.lost[k] = (at.own - quietest[1] >= REVEAL and at.own_words) or ""
        return out

    def owed(self, at):
        """Everything that differs from what she was last told, as one line; None when nothing does."""
        new = sorted((v for k, v in self.on.items() if k not in self.told), key=lambda v: -v["h"].margin)
        near = [v for k, v in self.on.items() if k in self.told and v["h"].moving and v["band"] > self.told[k]["band"]]
        gone = [k for k in self.told if k not in self.on]
        parts = []
        if new:
            lets = {v["let_in"] for v in new}
            parts.append((f"with {min(lets)} still you hear " if len(lets) == 1 and "" not in lets else "you hear ") + "; ".join(_one(at, v["h"]) for v in new))
        parts += [f"{_the(v['h'].kind)}, {side(at, v['h'])}: {'clearer' if v['band'] == 1 else 'loud'} now" for v in near]
        if gone:
            why = {self.lost.get(k, "") for k in gone}
            parts.append((f"over {min(why)} you no longer hear " if len(why) == 1 and "" not in why else "you no longer hear ")
                         + " or ".join(_the(self.told[k]["kind"]) for k in gone))
        return ". ".join(x if i == 0 else x[0].upper() + x[1:] for i, x in enumerate(parts)) or None

    def state(self):
        return {k: {"kind": v["h"].kind, "band": v["band"]} for k, v in self.on.items()}

    def mark(self, told=None):
        """She has been told: `told` is the state the line she was given described (now, if not given)."""
        self.told = self.state() if told is None else told
        self.lost = {k: v for k, v in self.lost.items() if k in self.told}
        self.wake = False

    def tick(self, w, at, srcs):
        """step, and be told at once: [(words, prio)]. For a listener who is asked every moment, and for the checks."""
        out = self.step(w, at, srcs)
        line = self.owed(at)
        if line:
            out.append((line, 1 if self.wake else 0))
        self.mark()
        return out

QUIETS = {"her own oars": "`throttle 0` ships them", "her own motor": "`throttle 0` stops it", "her own engine": "`throttle 0` stops it",
          "her own burner": "between burns she hears more", "her own sail shaking": "sheeted in, or lowered, it is quiet",
          "the water along her side": "lying still she hears more", "the air rushing past her": ""}


def _air_words(w, at):
    if at.rides:
        return "she rides with the air, so none of it moves past her ear"
    tw = math.hypot(*w.air.wind(at.x, at.y, at.z)[:2])
    return "the air is still" if tw < 0.5 else "a light air" if tw < 2.0 else "a breeze in her ears" if tw < 5.0 else "the wind loud in her ears"


def rows(w, at, srcs):
    """`lake listen`: everything she can hear now, the plainest first, and what she is hearing it over."""
    hs = [h for h in heard(w, at, srcs) if h.words is None]
    if at.own_words and at.own > ear(w, at._replace(own=0.0)) - 3.0:      # her own noise is named only when it is what she hears over,
        how = QUIETS.get(at.own_words, "")                                  # not when the wind at her ear is louder than it
        head = f"listening over {at.own_words}" + (f" ({how})" if how else "")
    else:
        head = "listening, making no sound of her own" if at.hdg is not None else "listening, standing still"
    out = [head + " · " + _air_words(w, at)]
    out += ["  " + _one(at, h) for h in hs] or ["  nothing: no sound reaches her over " + ("her own" if "over" in head else "the air's")]
    out.append("⋯ a sound has a kind, how plain it is and a side: never a name, never a distance · `lake hail <words>` shouts")
    return out


# ------------------------------------------------------------------------------------------------ the room the engine holds
MARKS = "`\u00b7\u0394\u22ef"       # a backtick, and the marks the lake's own rows begin with: none of them survives in a hail


def _clean(words):
    """A hail's words as they will be said: one line of plain text, quoted by the lake, that cannot read as the lake
    speaking or as an order to run (it is the one place a pilot's words reach another through the lake)."""
    said = " ".join("".join(ch if ch.isprintable() and ch not in MARKS else " " for ch in str(words)).replace('"', "'").split())
    while said.lower().startswith("next:"):
        said = said[5:].lstrip()
    return said


class Room:
    """What the engine keeps for sound, all of it in memory and none of it saved: the hails still in the air, and each
    pilot's Hearing. A fault in one pilot's hearing, or in one craft's sound, loses only that, and is one line for the journal."""

    def __init__(self):
        self.hails = []              # (lake time, Source)
        self.ears = {}               # owner -> Hearing
        self.said = {}               # owner -> lake time she last hailed
        self.faults = []             # lines owed to the journal: the engine takes them
        self.noted = set()           # owners whose fault has been said (one a site, never one a tick)
        self.slot = {}               # owner -> (her owed entry in the engine's inbox, the state it describes)
        self.logged, self.woken = [], set()     # after each tick: (owner, words) just handed over; owners whose owed line now ends a wait
        self.n = 0

    def at(self, w, p):
        c = p.craft
        if c is not None and c.where != "ashore":
            return at_craft(w, c)
        if getattr(p, "visit", None):
            return at_visit(p.owner, p.visit)
        return None

    def _fault(self, owner, e):
        if owner not in self.noted:
            self.noted.add(owner)
            self.faults.append(f"listen fault for {owner}: {e}")

    def hail(self, engine, p, words):
        """Shout. Returns what the hailer is told; raises Refused, and shouts nothing, when it cannot be."""
        w = engine.w
        at = self.at(w, p)
        if at is None:
            c = p.craft
            raise Refused("under the water a shout goes nowhere: surface first" if c is not None and c.where == "under"
                          else "you are ashore at the yard, out of earshot of the lake: launch, or walk into the forest, and hail from there")
        said = _clean(words)
        if not said:
            raise Refused("hail what? `lake hail <words>`")
        if len(said) > HAIL_MAX:
            raise Refused(f"that is {len(said)} characters and a shout holds {HAIL_MAX}: say less, louder")
        since = w.t - self.said.get(p.owner, -1e9)
        if since < HAIL_EVERY:
            raise Refused(f"you have only just hailed: draw breath for {HAIL_EVERY - since:.0f} lake seconds more")
        self.said[p.owner] = w.t
        self.n += 1
        self.hails.append((w.t, Source(f"{at.key}:hail:{self.n}", "a voice", at.x, at.y, at.z, HAIL_DB, True, said)))
        u, v = w.air.wind(at.x, at.y, at.z)[:2]
        tw = math.hypot(u, v)
        floor = STILL + WIND_EAR * min(tw, WIND_EAR_TOP)
        if tw < 1.0:
            carry = f"In air this still a voice should carry about {S.rnd(reach(HAIL_DB, floor))} m all round, and its words about {S.rnd(reach(HAIL_DB, floor + WORDS_AT))} m"
        else:
            carry = (f"In this wind a voice should carry about {S.rnd(reach(HAIL_DB, floor, tw))} m downwind, to the {W.point(W.bearing_of(u, v))}, "
                     f"and about {S.rnd(reach(HAIL_DB, floor, -tw))} m upwind; its words less far")
        return [f'you hail: "{said}"', carry + ". Whoever hears it is told a side, not who."]

    def tick(self, engine, crafts):
        """Once a lake second. Returns the hails just heard, [(owner, words, 1)], for the engine to say as it says anything.

        Everything else is ONE entry of this room's own in each pilot's inbox (a list of (lake time, words, prio), the
        engine's): the line she is owed, taken out and put back current each second, last in the list, so it is never
        stale and never doubled. When the entry is no longer there the engine has given it to her: she has been told, and
        the words go in `logged` for her log. `woken` names the pilots whose owed line has just become one that ends a wait."""
        w, out = engine.w, []
        self.logged, self.woken = [], set()
        self.hails = [h for h in self.hails if w.t - h[0] <= HAIL_S]
        bad = []
        try:
            srcs = sources(w, crafts, self.hails, bad)
        except Exception as e:      # noqa: BLE001
            self._fault("the lake", f"{type(e).__name__}: {e}")
            return out
        for owner, why in bad:
            self._fault(owner, why)
        for p in list(engine.pilots.values()):
            try:
                at = self.at(w, p)
                if at is None:
                    self.ears.pop(p.owner, None)        # ashore or under: she starts afresh when she is next in the air's reach
                    self.slot.pop(p.owner, None)
                    continue
                h = self.ears.setdefault(p.owner, Hearing())
                was = h.wake
                for words, prio in h.step(w, at, srcs):
                    out.append((p.owner, words, prio))
                inbox, slot = p.inbox, self.slot.pop(p.owner, None)
                if slot is not None:
                    if any(it is slot[0] for it in inbox):
                        inbox[:] = [it for it in inbox if it is not slot[0]]
                    else:                               # the engine has handed it over
                        h.mark(slot[1])
                        self.logged.append((p.owner, slot[0][1]))
                line = h.owed(at)
                if line:
                    entry = (w.t, line, 1 if h.wake else 0)
                    inbox.append(entry)
                    self.slot[p.owner] = (entry, h.state())
                    if h.wake and not was:
                        self.woken.add(p.owner)
            except Exception as e:      # noqa: BLE001
                self._fault(p.owner, f"{type(e).__name__}: {e}")
        return out

    def rows(self, engine, p, crafts):
        w = engine.w
        at = self.at(w, p)
        if at is None:
            c = p.craft
            raise Refused("under the water there are only her phones: `lake` shows what they give" if c is not None and c.where == "under"
                          else "you are ashore at the yard, out of earshot of the lake: launch, or walk into the forest, and listen there")
        return rows(w, at, sources(w, crafts, self.hails))


def attach(engine):
    engine.listen = Room()
    return engine.listen
