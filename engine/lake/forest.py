#!/usr/bin/env python3
"""forest.py: the mist forest. A bowl among old pines beyond the Inflow, where mist can carry a small boat.

This file holds the bowl's shape, the mist's rule, what a hull feels in it, and the hulls kept in its trees.
The other side (the visitor on foot, what is seen and heard, the `lake forest` verb) reads the same tables.

Three things to know before reading further.

  * The forest is LAND to the lake's map. world.py is not changed: `where()` says None here and `ground()` is what it
    was, so the air, the Brow, the canals and every aircraft meet ordinary ground. Mist is weather over that land. Only
    a hull's own step (craft._surface) asks this file whether the mist will hold her up.
  * The mist's buoyancy is AUTHORED, and it is not physics: a hull lies LIES times as deep in mist as she does in
    water. Everything else follows from that one number. The depth this file hands a hull is already in water terms
    (metres of mist / LIES), so her own draft, her board and the lake's grounding rules work here as they do afloat.
  * The mist follows the lake's own sun: a pure function of the hour, the same at every opening, with nothing kept.
    What IS kept is a hull made fast in a fork (run/forest.json), on our calendar, across any close.

The bowl's relief is this file's own floor() under the canopy. The air goes on reading world.ground(), which is what a
wind over a pine wood meets anyway. Every number here is authored; the ones a test or another file leans on say so.

Run:  python3 -I forest.py [hour]     prints the bowl as it stands at that hour of the lake's day; writes nothing
"""
import collections
import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import world as W  # noqa: E402
import air as _A  # noqa: E402

# ---- the bowl -------------------------------------------------------------------------------------------------------
CX, CY = -700.0, 820.0          # its middle ("the first bowl around (-700, 820), beyond the Inflow")
RX, RY = 62.0, 46.0             # half-widths east-west and north-south: 124 m by 92 m of old pines
RIM = 8.0                       # m in from the edge over which the hollow shelves up to the land outside
FLAT = 3.2                      # m above the lake's still level: the needle floor between the channels
BED = 1.2                       # the floor along a channel's middle line
POCKET_BED = 0.7                # the floor of the quiet pocket, the lowest place in the bowl
HOLLOW_BED = 0.9                # the floor of the sitting hollow under each forked pine
CH_W, POCKET_W, HOLLOW_W, RIDGE_W = 3.5, 6.0, 2.6, 2.5      # how wide each of those is (the width of its bell, m)

LIES = 4.0                      # AUTHORED: a hull lies four times as deep in mist as in water
FULL, LOW = 3.6, 0.5            # the mist's top at its fullest, and "none": below every floor in the bowl
FILL, BRIM, FALL, DRY = 17.0, 21.0, 8.0, 9.0   # hours of the lake's equinox day (sunrise 6, sunset 18; air.solar lays the real day
                                # onto it): filling from an hour before sunset to three after, full to two hours after
                                # sunrise, falling for an hour, dry until the next evening
                                # (after a probe at dawn: "keep the mist full through 08:00, then let it draw off to
                                # 09:00 ... I want an unhurried morning visit". It was 06 to 09, and a boat in at dawn could no longer tie)
FULL_HOUR = 0.0                 # an hour at which it is always full
REACH = 4.0                     # m from a hull's middle to a fork for her painter to reach it
FORK_Z = 2.5                    # m above the lake's still level where a keel rests in a fork ("set the forks at 2.5 m,
                                # leaving about 1.6 m to sit beneath the keel"). It was 2.8: only the last 0.1 m of mist reached it
CLEAR = 0.10                    # m (water terms) a hull needs under her to come off the floor: the lake's own figure
LIGHT_TURN = 48.0               # lake seconds for the low light to go once round
LIGHT_HALF, LIGHT_RANGE = 5.0, 95.0            # half the beam's width in degrees, and how far it carries between the trunks


def _l(u, v):
    """A place told from the bowl's middle (u east, v north) → the lake's own x, y."""
    return (CX + u, CY + v)


# The two channels, as middle lines. A runs from the carry-in north through the bowl's middle to the pocket; B loops out
# east and comes back to it. They are the hollows the mist fills first and leaves last.
CHANNEL_A = [_l(6, -30), _l(2, -16), _l(0, 0), _l(0, 14), _l(6, 26), _l(12, 32)]
CHANNEL_B = [_l(2, -16), _l(20, -10), _l(30, 4), _l(26, 20), _l(12, 32)]
POCKET = _l(12, 32)
# The root ridge: the high path. It keeps the land's own height along its whole length, above the fullest mist.
RIDGE = [_l(-26, -36), _l(-12, -14), _l(-10, 10), _l(-10, 26)]

Fork = collections.namedtuple("Fork", "name x y z foot")
# Five forked pines on the west bank of channel A, each with its ladder's foot on the ridge. `x, y` is where a kept hull
# lies; `z` is where her keel rests; `foot` is where her person steps off the ladder.
def _on_ridge(x, y):
    """The point of the ridge nearest a place: where a forked pine's ladder comes down to the high path."""
    best = None
    for (ax, ay), (bx, by) in zip(RIDGE, RIDGE[1:]):
        dx, dy = bx - ax, by - ay
        k = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
        px, py = ax + k * dx, ay + k * dy
        if best is None or math.hypot(x - px, y - py) < best[0]:
            best = (math.hypot(x - px, y - py), px, py)
    return best[1], best[2]


FORKS = tuple(Fork(name, *_l(u, v), FORK_Z, _on_ridge(*_l(u, v))) for name, u, v in (
    ("the leaning pine", -4.5, -12.0),
    ("the twin pine", -4.5, -3.0),
    ("the brook pine", -4.5, 6.0),
    ("the heron pine", -4.5, 15.0),
    ("the lantern pine", 0.5, 24.0),
))

# Every trunk a hull can meet: (x, y, radius, name). The five forked pines first, then the old trees that stand between
# and beside the channels. None stands nearer than 4 m to a channel's middle line (checked by test_forest.py).
TRUNKS = tuple((f.x, f.y, 0.45, f.name) for f in FORKS) + tuple((*_l(u, v), r, None) for u, v, r in (
    (9.0, -22.0, 0.55), (-6.0, -24.0, 0.50), (8.5, -6.0, 0.60), (7.0, 7.0, 0.50), (7.5, 18.0, 0.55),
    (14.0, -18.0, 0.50), (24.0, -16.0, 0.60), (36.0, -2.0, 0.55), (22.0, 3.0, 0.65), (34.0, 14.0, 0.50),
    (19.0, 16.0, 0.55), (22.0, 30.0, 0.50), (3.0, 34.0, 0.60), (-18.0, 2.0, 0.60), (-20.0, -22.0, 0.55),
    (-30.0, 12.0, 0.65), (40.0, -20.0, 0.60), (-38.0, -8.0, 0.55),
))

# What the walker and the boat both call things. The four route names are fixed (a frozen visitor check walks
# edge, channel, fork, pocket). `high` places are on the ridge; the pocket is low and the mist closes it.
NODES = {
    "edge": (*_l(-26, -36), "high", "where the footpath comes in under the first pines, on the bowl's south rim"),
    "channel": (*_l(-12, -14), "high", "the root ridge above the long channel: the needle floor falls away east of it"),
    "fork": (*_l(-10, 10), "high", "the ridge among the forked pines, a ladder of branch stubs at each one"),
    "pocket": (*POCKET, "low", "the quiet pocket at the head of both channels, the lowest ground in the bowl"),
}
LIGHT = (*_l(36, 28), 2.0)      # the low light: x, y, and its height above the ground it stands on (the north-east rim)
SITE = {"name": "the mist forest", "x": CX, "y": CY, "rx": RX, "ry": RY,
        "about": "a bowl of old pines beyond the Inflow: 124 m by 92 m, two channels, five forked pines, a low light"}


def inside(x, y):
    """Is this place in the bowl? Cheap: it is asked on every step of every hull."""
    u, v = (x - CX) / RX, (y - CY) / RY
    return u * u + v * v < 1.0


def _seg_d(x, y, a, b):
    """Metres from a point to the piece of line between a and b."""
    ax, ay, bx, by = a[0], a[1], b[0], b[1]
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    k = 0.0 if L2 < 1e-12 else max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L2))
    return math.hypot(x - ax - k * dx, y - ay - k * dy)


def _line_d(x, y, line):
    return min(_seg_d(x, y, line[i], line[i + 1]) for i in range(len(line) - 1))


def _bell(d, w):
    return math.exp(-(d / w) ** 2)


def floor(x, y):
    """The forest floor, metres above the lake's still level. Outside the bowl, and along the ridge, it is the land's own
    height (world.ground). Inside it is the needle flat with the channels, the pocket and the sitting hollows let into
    it, shelving up to the land over the last RIM metres so that the mist is held in."""
    g = W.ground(x, y)
    if not inside(x, y):
        return g
    bed = FLAT - (FLAT - BED) * max(_bell(_line_d(x, y, CHANNEL_A), CH_W), _bell(_line_d(x, y, CHANNEL_B), CH_W))
    bed = min(bed, FLAT - (FLAT - POCKET_BED) * _bell(math.hypot(x - POCKET[0], y - POCKET[1]), POCKET_W))
    for f in FORKS:
        bed = min(bed, FLAT - (FLAT - HOLLOW_BED) * _bell(math.hypot(x - f.x - 1.0, y - f.y), HOLLOW_W))
    bed = min(bed, g)
    u, v = (x - CX) / RX, (y - CY) / RY
    k = min(1.0, (1.0 - math.hypot(u, v)) * min(RX, RY) / RIM)       # 0 at the edge, 1 from RIM metres in
    k = k * k * (3 - 2 * k)
    k *= 1.0 - _bell(_line_d(x, y, RIDGE), RIDGE_W)                   # and nothing is let into the ridge
    return g - (g - bed) * k


# ---- the mist -------------------------------------------------------------------------------------------------------
def _ease(k):
    k = max(0.0, min(1.0, k))
    return k * k * (3 - 2 * k)


def mist_top(hour):
    """The mist's top, metres above the lake's still level, at an hour of the lake's day. AUTHORED, and the whole rule:
    on the equinox day it gathers from 17:00, is full from 21:00 to 08:00, draws off until 09:00 and is gone until 17:00.
    The hour is the real day's laid onto that one (air.solar), so in December it gathers an hour before the real sunset,
    not two hours after it. At LOW there is none anywhere. It rises and falls level, so the
    hollows fill first and empty last."""
    h = _A.solar(hour) % 24.0
    if FILL <= h < BRIM:
        return LOW + (FULL - LOW) * _ease((h - FILL) / (BRIM - FILL))
    if h >= BRIM or h < FALL:
        return FULL
    if FALL <= h < DRY:
        return LOW + (FULL - LOW) * (1.0 - _ease((h - FALL) / (DRY - FALL)))
    return LOW


def mist_depth(x, y, hour):
    """Real metres of mist standing over the floor at a place. Zero outside the bowl and on the ridge."""
    if not inside(x, y):
        return 0.0
    return max(0.0, mist_top(hour) - floor(x, y))


def trend(hour):
    """Metres the mist's top is moving in a lake minute (negative: drawing off)."""
    dh = 0.01
    return (mist_top(hour + dh) - mist_top(hour - dh)) / (2 * dh) * (W.DAY_RATE / 60.0)


def depth(x, y, hour):
    """What a hull is handed: the mist's depth here in WATER terms (metres of mist / LIES)."""
    return mist_depth(x, y, hour) / LIES


def needs(draft, clear=CLEAR):
    """Real metres of mist a hull drawing `draft` (in water) needs under her to float clear of the floor."""
    return (draft + clear) * LIES


def level(x, y, hour, draft):
    """Where a hull's waterline lies, metres above the lake's still level: riding in the mist, or resting on the floor."""
    return max(floor(x, y) + draft, mist_top(hour) - (LIES - 1.0) * draft)


def keel(hour, draft):
    """Where the keel of a hull riding free in the mist lies, metres above the lake's still level."""
    return mist_top(hour) - LIES * draft


def when_top(height, hour):
    """(what, lake seconds): when the mist's top next crosses a height. what is 'rises' (it is below now and will reach
    it), 'falls' (it is at or above now and will drop under it) or 'never'. Pure: found by walking the rule forward."""
    now = mist_top(hour) >= height
    step = 0.02
    for i in range(1, int(24 / step) + 2):
        if (mist_top(hour + i * step) >= height) != now:
            return ("falls" if now else "rises"), i * step * 3600.0 / W.DAY_RATE
    return "never", float("inf")


def next_change(hour, draft=0.15, bed=BED):
    """(what, lake seconds): when a hull of this draft will next be carried, or next stop being carried, over a floor at
    `bed` (a channel's middle by default). what is 'carries', 'thins' or 'never'."""
    what, secs = when_top(bed + needs(draft), hour)
    return {"rises": "carries", "falls": "thins"}.get(what, what), secs


def can_fork(draft, hour):
    """Could a hull of this draft be made fast in a fork at this hour? (Every fork stands at the same height.)"""
    return keel(hour, draft) >= max(f.z for f in FORKS) + CLEAR


def fork_time(draft, hour):
    """Lake seconds for which the mist will still lift a hull of this draft into a fork (0 if it does not now)."""
    if not can_fork(draft, hour):
        return 0.0
    what, secs = when_top(max(f.z for f in FORKS) + CLEAR + LIES * draft, hour)
    return secs if what == "falls" else float("inf")


def lifts(f, draft, hour):
    """Does the mist hold a hull of this draft clear of this fork at this hour? The one test for making fast, for
    boarding and for casting off, so that a hull that can be tied can always be let go again at the mist's fullest."""
    return keel(hour, draft) >= f.z + CLEAR


def shelter(x, y):
    """How much of the wind reaches a hull here: under the boughs, a seventh of it."""
    return 0.15 if inside(x, y) else 1.0


def blocked(x0, y0, x1, y1, half=0.0):
    """Does a move from one place to another bring a hull of this half-beam against a trunk? Returns that trunk
    (x, y, radius, name) or None. A move that takes her away from a trunk she is already against is never blocked."""
    for tr in TRUNKS:
        tx, ty, r = tr[0], tr[1], tr[2] + half
        if _seg_d(tx, ty, (x0, y0), (x1, y1)) < r and math.hypot(x1 - tx, y1 - ty) < math.hypot(x0 - tx, y0 - ty):
            return tr
    return None


def carries(craft):
    """(yes or no, the reason): is this a hull the forest's carry-in and its mist can take? Judged with her board up,
    since she is carried in with it raised. The reasons are physical and are meant to be said to her pilot."""
    hull = getattr(craft, "hull", None)
    if getattr(craft, "env", None) or not hull:
        return False, "a balloon has no hull for the mist to carry, and no way down between the boughs"
    if getattr(craft, "wing", None):
        return False, f"her wings will not pass between the trunks: the channels are {2 * CH_W:.0f} m wide"
    if "ballast" in getattr(craft, "parts", {}):
        return False, "she is built to go under water, and there is none here: the mist is 3 m deep at its fullest and lifts a quarter of what water does"
    d = hull["draft"]
    if hull["length"] > 6.0 or craft.mass > 450.0:
        return False, (f"she is {hull['length']:g} m long and {craft.mass:,.0f} kg: the way in is a footpath, and two people carry a boat along it. "
                       "Up to 6 m and 450 kg can be brought")
    if BED + needs(d) > FULL:
        return False, (f"she draws {d:.2f} m, and a hull lies {LIES:g} times as deep in mist: she would need {needs(d):.1f} m of it "
                       f"and the channels hold {FULL - BED:.1f} m at their fullest")
    if not can_fork(d, FULL_HOUR):
        return False, (f"she draws {d:.2f} m, and a hull lies {LIES:g} times as deep in mist: at its fullest it would float her with her keel "
                       f"{keel(FULL_HOUR, d):.1f} m above the lake, and the forks stand at {FORK_Z:.1f} m. She could never be made fast in a tree, "
                       "and a hull that cannot be made fast is left on the needles every morning")
    if not any(e.get("medium") == "water" for e in getattr(craft, "engines", [])):
        return False, "she has no oars and no screw, and under the boughs no wind reaches a sail"
    return True, (f"she draws {d:.2f} m with her board up, so she needs {needs(d):.1f} m of mist to float clear; "
                  f"the channels hold {FULL - BED:.1f} m at their fullest")


def launch_spot():
    """(x, y, heading): where a hull carried in along the footpath is set down, at the foot of channel A."""
    (x0, y0), (x1, y1) = CHANNEL_A[0], CHANNEL_A[1]
    return x0, y0, W.bearing_of(x1 - x0, y1 - y0)


def fork(name):
    for f in FORKS:
        if f.name == name:
            return f
    return None


def beside(f):
    """(x, y, heading): a place in the channel within a painter's reach of this fork, clear of every trunk, where a
    hull lies to make fast or is set afloat again."""
    return f.x + 3.0, f.y, 0.0


def nearest_fork(x, y):
    """(the fork, metres to it) nearest a place."""
    f = min(FORKS, key=lambda k: math.hypot(k.x - x, k.y - y))
    return f, math.hypot(f.x - x, f.y - y)


# ---- the low light --------------------------------------------------------------------------------------------------
def light_bearing(t):
    """Where the low light points at a moment of the lake's clock, degrees clockwise from north. It turns once in
    LIGHT_TURN lake seconds and never stops; whether anyone can see it is the looker's business."""
    return (t * 360.0 / LIGHT_TURN) % 360.0


def lit(x, y, t):
    """Is this place in the beam at this moment? In the bowl, within its range, within half its width, and with no
    trunk between the light and the place."""
    if not inside(x, y):
        return False
    dx, dy = x - LIGHT[0], y - LIGHT[1]
    d = math.hypot(dx, dy)
    if d > LIGHT_RANGE or (d > 0.5 and abs(W.wrap180(W.bearing_of(dx, dy) - light_bearing(t))) > LIGHT_HALF):
        return False
    return not any(_seg_d(tx, ty, (LIGHT[0], LIGHT[1]), (x, y)) < r and math.hypot(tx - x, ty - y) > r + 0.5 for tx, ty, r, _ in TRUNKS)


# ---- what a hull's own step asks (craft._surface) -------------------------------------------------------------------
class Mist:
    """What craft._surface asks of water, answered by the mist for one hull at one hour: level, depth (in water terms)
    and current. `real` is the mist's depth in its own metres, for words. A fault in here answers "no mist": the hull
    settles where she is and the lake goes on (a fault takes the forest out, never the lake)."""

    def __init__(self, w, craft):
        self.hour, self.draft = w.hour, craft.draft
        self.shelter = shelter(craft.x, craft.y)

    def level(self, x, y):
        try:
            return level(x, y, self.hour, self.draft())
        except Exception:                  # noqa: BLE001
            return W.ground(x, y)

    def depth(self, x, y):
        try:
            return depth(x, y, self.hour)
        except Exception:                  # noqa: BLE001
            return 0.0

    def real(self, x, y):
        return self.depth(x, y) * LIES

    def current(self, x, y):
        return 0.0, 0.0                    # the mist rises and falls; it does not run


# ---- the hulls kept in the trees ------------------------------------------------------------------------------------
V = 1
KEYS = {"owner", "name", "fork", "hdg", "since"}
NEEDLES_CM_DAY, NEEDLES_CM_MOST = 0.4, 12.0        # AUTHORED: what falls into an open boat under pines, and where it stops


class Refused(Exception):
    """Raised with words for her pilot. craft.Refused if craft.py is importable (it is the lake's own), else this."""


try:
    from craft import Refused  # noqa: E402,F811   the lake's own refusal, so server.py's handler catches it as it does the rest
except Exception:               # noqa: BLE001   forest.py still reads and prints on its own
    pass


def _set_aside(path, now):
    """Move a file we cannot read to a name of its own beside it, and return that name. Never onto another file: two
    bad files in one second each keep their bytes (once the second took the first one's name)."""
    base = f"{path}.unread-{int(now)}"
    for n in range(10000):
        aside = base if n == 0 else f"{base}-{n}"
        try:
            os.link(path, aside)            # a hard link fails if the name is taken, where a rename would overwrite it
        except FileExistsError:
            continue
        except OSError:                     # a filesystem with no hard links: look, then rename
            if os.path.exists(aside):
                continue
            os.replace(path, aside)
            return aside
        os.unlink(path)
        return aside
    raise OSError(f"no free name to set {path} aside under")


class Keeper:
    """The hulls made fast in the forest's forks, in one file (run/forest.json). A record is
    {"owner", "name", "fork", "hdg", "since"}: whose she is, her name as built, which pine, how she lies, and when (our
    time). Written at every change, tmp then rename. A file that cannot be read is set aside, never overwritten.

    The methods take the owner's name. Who is aboard, and whose active slot is free, is the engine's business."""

    def __init__(self, path=None, engine=None, now=None):
        self.path, self.engine, self.note = path, engine, None
        self.recs = []
        if path and os.path.exists(path):
            try:
                with open(path) as fh:
                    d = json.load(fh)
                recs = d["kept"]
                if d.get("v") != V or not isinstance(recs, list):
                    raise ValueError("not a forest file")
                forks, hulls = set(), set()
                for r in recs:
                    if not isinstance(r, dict) or set(r) != KEYS:
                        raise ValueError("not a kept hull")
                    if not all(isinstance(r[k], str) and r[k].strip() for k in ("owner", "name", "fork")) or fork(r["fork"]) is None:
                        raise ValueError("a kept hull with no owner, no name or no such fork")
                    if not all(isinstance(r[k], (int, float)) and not isinstance(r[k], bool) and math.isfinite(r[k]) for k in ("hdg", "since")) or r["since"] < 0:
                        raise ValueError("a kept hull whose heading or date is not a number")
                    who = (r["owner"], r["name"].lower())
                    if r["fork"] in forks or who in hulls:
                        raise ValueError("two hulls in one fork, or one hull in two")
                    forks.add(r["fork"])
                    hulls.add(who)
                self.recs = recs
            except Exception as e:          # noqa: BLE001
                aside = _set_aside(path, time.time() if now is None else now)
                self.note = (f"the forest's file of kept hulls could not be read ({type(e).__name__}); it is set aside as "
                             f"{os.path.basename(aside)} and nothing in it has been changed. The forks stand empty until it is mended")

    # -- reading
    def kept(self):
        return [dict(r) for r in sorted(self.recs, key=lambda r: r["since"])]

    def kept_of(self, owner):
        return [r for r in self.kept() if r["owner"] == owner]

    def at_fork(self, name):
        for r in self.recs:
            if r["fork"] == name:
                return dict(r)
        return None

    def find(self, owner, name):
        for r in self.recs:
            if r["owner"] == owner and r["name"].lower() == str(name).lower():
                return r
        return None

    def hour(self):
        return self.engine.w.hour if self.engine is not None else 12.0

    # -- changing: each writes before it answers
    def save(self):
        if not self.path:
            return
        tmp = self.path + ".tmp"
        try:
            with open(tmp, "w") as f:
                json.dump({"v": V, "kept": self.recs}, f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, self.path)
        finally:
            if os.path.exists(tmp):         # a write that failed leaves no half file beside the whole one
                os.unlink(tmp)

    def _commit(self, recs, what):
        """The one way the kept list changes: the new list is saved, and only then is it the list. If the file cannot
        be written the old list stands, in memory as on disk, and the pilot is told nothing was changed (once
        a failed save left a hull kept in memory and not on disk, and a failed recover the other way round)."""
        old = self.recs
        self.recs = recs
        try:
            self.save()
        except Exception as e:              # noqa: BLE001
            self.recs = old
            raise Refused(f"the forest's file of kept hulls could not be written ({type(e).__name__}: {e}), so {what}. Nothing has been changed") from e

    def tie(self, owner, craft, now=None, hour=None):
        """Make a hull fast in the fork nearest her. Returns the new record. She must be a hull the forest carries, in
        the bowl, all but stopped, within a painter's reach of a fork nobody has, and riding high enough to lie in it."""
        hour = self.hour() if hour is None else hour
        ok, why = carries(craft)
        if not ok:
            raise Refused(f"{craft.name} cannot be kept in a fork: {why}")
        if craft.where not in ("water", "aground") or not inside(craft.x, craft.y):
            raise Refused(f"{craft.name} is not in the mist forest. A hull is made fast from afloat, beside a forked pine")
        if self.find(owner, craft.name):
            raise Refused(f"{craft.name} is already made fast, in {self.find(owner, craft.name)['fork']}")
        f, d = nearest_fork(craft.x, craft.y)
        if d > REACH:
            raise Refused(f"no fork within reach: {f.name} is the nearest, {d:.0f} m off, and her painter reaches {REACH:g} m. "
                          "Bring her alongside it and stop her")
        sog = (getattr(craft, "s", None) or {}).get("sog", math.hypot(getattr(craft, "vx", 0.0), getattr(craft, "vy", 0.0)))
        if sog > 0.3:
            raise Refused(f"she is still moving at {sog:.1f} m/s: stop her beside {f.name} first")
        there = self.at_fork(f.name)
        if there:
            free = [k.name for k in FORKS if not self.at_fork(k.name)]
            raise Refused(f"{there['name']} ({there['owner']}) lies in {f.name}: a fork takes one hull. "
                          + (f"Free: {', '.join(free)}" if free else "Every fork in the bowl is taken"))
        if not lifts(f, craft.hull["draft"], hour):
            raise Refused(f"she rides {f.z + CLEAR - keel(hour, craft.hull['draft']):.1f} m too low to lie in the fork of {f.name}: the mist has to lift her keel clear of it, "
                          f"{f.z:.1f} m above the lake. " + self._when(craft.hull["draft"], hour, f))
        rec = {"owner": owner, "name": craft.name, "fork": f.name, "hdg": float(craft.hdg), "since": float(time.time() if now is None else now)}
        self._commit(self.recs + [rec], f"{craft.name} is not made fast and is still under your hands")
        return dict(rec)

    def _when(self, draft, hour, f):
        if mist_top(FULL_HOUR) - LIES * draft < f.z + CLEAR:
            return f"A hull drawing {draft:.2f} m is never lifted that high: the mist's fullest top is {FULL:.1f} m"
        what, secs = when_top(f.z + CLEAR + LIES * draft, hour)
        return f"It will lift her that high in about {secs / 60:.0f} lake minutes" if what == "rises" else "It is lifting her now"

    def afloat(self, rec, hour=None):
        """Is this kept hull lifted off her fork by the mist now? Needs her draft, so it asks the engine for her spec."""
        hour = self.hour() if hour is None else hour
        return lifts(fork(rec["fork"]), self._draft(rec), hour)

    def _spec(self, rec):
        if self.engine is None:
            return None
        return self.engine.pilot(rec["owner"]).fleet.get(rec["name"].lower())

    def _draft(self, rec):
        spec = self._spec(rec)
        for part in (spec or {}).get("parts", []):
            if part.get("part") == "hull":
                return float(part.get("draft", 0.15))
        return 0.15

    def state_of(self, rec, hour=None):
        """("in the fork", 0.0) or ("afloat on her painter", metres her keel has lifted above the fork)."""
        hour = self.hour() if hour is None else hour
        up = keel(hour, self._draft(rec)) - fork(rec["fork"]).z
        return ("afloat on her painter", up) if up >= CLEAR else ("in the fork", 0.0)

    def board(self, owner, name, hour=None):
        """Her owner climbs aboard. Returns the kept record and changes nothing: she is still on her painter. Refused
        unless the mist is carrying her, with when it next will."""
        rec = self.find(owner, name)
        if rec is None:
            raise Refused(self._none(owner, name))
        hour = self.hour() if hour is None else hour
        if not self.afloat(rec, hour):
            f = fork(rec["fork"])
            raise Refused(f"{rec['name']} lies in the fork of {f.name} with no mist under her: she cannot be boarded to sail until it lifts her. "
                          + self._when(self._draft(rec), hour, f) + ". She can be sat under, or `lake forest recover " + rec["name"] + "` brings her home")
        return dict(rec)

    def castoff(self, owner, name, hour=None):
        """Let her go from her fork into her owner's hands. Returns the Craft, afloat beside the fork on the heading
        she was left on, board up. The record is consumed and saved first. Refused unless the mist is carrying her."""
        rec = self.find(owner, name)
        if rec is None:
            raise Refused(self._none(owner, name))
        hour = self.hour() if hour is None else hour
        f = fork(rec["fork"])
        if not self.afloat(rec, hour):
            raise Refused(f"{rec['name']} is not afloat: she lies in the fork of {f.name}. " + self._when(self._draft(rec), hour, f))
        spec = self._spec(rec)
        if spec is None:
            raise Refused(f"the yard has no drawing of {rec['name']} any more, so she cannot be put under your hands. `lake forest recover {rec['name']}` brings her home")
        from craft import Craft
        c = Craft(spec, owner)
        x, y, _ = beside(f)
        c.place(x, y, rec["hdg"], "water")
        c.c["board"] = 0.0
        self._commit([r for r in self.recs if r is not rec], f"{rec['name']} is still made fast in {f.name}")
        return c

    def recover(self, owner, name):
        """Her owner has her lowered from her fork and carried home by the footpath. Returns the consumed record."""
        rec = self.find(owner, name)
        if rec is None:
            raise Refused(self._none(owner, name))
        self._commit([r for r in self.recs if r is not rec], f"{rec['name']} is still in the fork of {rec['fork']}")
        return dict(rec)

    def _none(self, owner, name):
        mine = [r["name"] for r in self.recs if r["owner"] == owner]
        return (f"you have no hull called {name!r} kept in the forest" if name else "you have no hull kept in the forest") + (f". Yours there: {', '.join(mine)}" if mine else "")

    def needles(self, rec, now=None):
        """(centimetres, words): what has gathered in a kept hull. AUTHORED: 4 mm a day of ours since she was made fast,
        to 12 cm, where an open boat under pines is full enough that the rest slides off."""
        days = max(0.0, ((time.time() if now is None else now) - rec["since"]) / 86400.0)
        cm = min(NEEDLES_CM_MOST, NEEDLES_CM_DAY * days)
        words = ("a few needles on her thwarts" if cm < 0.5 else "a scatter of needles in her bottom boards" if cm < 2 else
                 "a brown drift of needles along her keelson" if cm < 6 else "needles deep in her, bow to stern, and cones among them")
        return cm, words


def attach(engine):
    """Open the forest's kept hulls for an engine. Sets engine.forest and returns it. The caller wraps this in a try:
    like the cove and the tarn, the forest must never keep the lake shut."""
    engine.forest = None
    k = Keeper(os.path.join(engine.run, "forest.json"), engine)
    engine.forest = k
    if k.note and hasattr(engine, "at_open"):
        engine.at_open.append(k.note)
    return k


def tick(engine, dt):
    """Once a tick of the lake's clock. Returns news as (owner, words): a kept hull lifting off her fork or settling
    back into it, for whoever is standing under her. The mist itself needs no stepping: it is a function of the hour."""
    k = getattr(engine, "forest", None)
    if k is None:
        return []
    news, seen = [], getattr(k, "_afloat", None)
    now = {r["fork"]: k.afloat(r) for r in k.recs}
    if seen is not None:
        for r in k.recs:
            was = seen.get(r["fork"])
            if was is not None and was != now[r["fork"]]:
                news.append((r["owner"], f"the mist has come up under {r['name']} and lifted her off her fork: she rides on her painter above {r['fork']}"
                             if now[r["fork"]] else f"{r['name']} has settled back into the fork of {r['fork']} as the mist draws off"))
    k._afloat = now
    return news


if __name__ == "__main__":
    hr = float(sys.argv[1]) if len(sys.argv) > 1 else 5.5
    print(f"{SITE['name']}: {SITE['about']}")
    print(f"  at {hr:g} h the mist's top stands {mist_top(hr):.2f} m above the lake, moving {trend(hr):+.3f} m a lake minute")
    for nm, pt in (("the bowl's middle", (CX, CY)), ("the pocket", POCKET), ("the carry-in", launch_spot()[:2]), ("the ridge at `fork`", NODES["fork"][:2])):
        print(f"  {nm}: floor {floor(*pt):.2f} m, land {W.ground(*pt):.2f} m, mist {mist_depth(*pt, hr):.2f} m ({depth(*pt, hr):.2f} in water terms)")
    for f in FORKS:
        print(f"  {f.name}: fork at {f.z:.1f} m, floor under her {floor(f.x + 1.0, f.y):.2f} m, a 0.15 m hull's keel rides at {keel(hr, 0.15):.2f} m")
    print(f"  a hull drawing 0.15 m: {next_change(hr)}")
