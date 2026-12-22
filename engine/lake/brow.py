"""The brow of the Brow: one place ashore to stand and see the whole lake at once.

The human behind this repository: "Try to make it only a few layers deep when you
start and then add on." This is the first layer: a look, and nothing else. It adds no state to the lake.

The lake's own hill is the mountain (world.HILL, the Brow, 190 m). Its true summit is the wrong place to stand: the
hill's round crown hides the near third of the water. Sixty metres east and ten down, at STAND, the whole lake is one
look 71 degrees wide. What stays hidden from there is the water under the hill's own bluff (the cove's weed) and the
water down in the Cut. A craft there is not told: a thing you can miss.

Pure: view(w, crafts) reads the world and returns rows in the lake's marks (SYMBOLS.md). sees() is a straight line
from the eye, tested every 5 m against world.ground(): no trees, no haze, no curve of the earth.
"""
import math

import world as W
import sense as S
import stairs
import island as ISL
import under

STAND = (-1560.0, 60.0)         # 60 m east of the summit, about 186 m over the water
SUMMIT = (W.HILL[0], W.HILL[1])
EYE = 1.7                       # m, a walker's eye above the ground
MOON = 0.52                     # degrees: the yardstick for how big a far thing looks
STEP = 5.0                      # m between the points a sight-line is tested at
MAX_PATCHES = 6


def eye(at=STAND):
    return at[0], at[1], W.ground(at[0], at[1]) + EYE


def sees(x, y, z=0.0, at=STAND):
    """Is the point (x, y, z above the lake) in a straight line of sight from the eye at `at`?"""
    ex, ey, ez = eye(at)
    d = math.hypot(x - ex, y - ey)
    n = max(2, int(d / STEP))
    for i in range(1, n):
        f = i / n
        if ez + (z - ez) * f <= W.ground(ex + (x - ex) * f, ey + (y - ey) * f):
            return False
    return True


def angle(down):
    """How far below or above the eye's own level, in whole degrees; within half a degree it is level."""
    return "level with you" if abs(down) < 0.5 else f"{abs(down):.0f}° {'down' if down > 0 else 'up'}"


def tall(c):
    """How much of her stands up to be seen, in metres, and what to call it."""
    if c.env:
        return 2.0 * (3.0 * c.env["volume"] / (4.0 * math.pi)) ** (1.0 / 3.0), "her envelope"
    if c.wing:
        return c.wing["span"], "her wings"
    if c.sail:
        return c.sail["height"], "her sail"
    return 1.2, "her hull"


def dark(w):
    return W.sky_words(w.hour) == "night"


def lit(c):
    """What of her shows in the dark, or None."""
    if c.env and c.c.get("burn", 0) > 0:
        return "a burner's flare"
    if c.c.get("lamp") and "lamp" in c.parts and c.where in ("water", "under") and -c.z <= c.parts["lamp"]["reach"]:
        return "a lamp" if c.where == "water" else "a glow under the water"
    return None


def craft_row(w, c, at=STAND, crafts=None):
    """One row for a craft the eye can see, or None. Nothing is told of one it can't."""
    if c.where == "ashore":
        return None
    h, what = tall(c)
    night = dark(w)
    glow = lit(c)
    if night and not glow:
        return None
    if c.where == "under" and not (night and glow):
        return None
    top = max(c.z, 0.0) + (0.0 if night else h)
    if not sees(c.x, c.y, top, at):
        return None
    ex, ey, ez = eye(at)
    d = math.hypot(c.x - ex, c.y - ey)
    b = W.bearing_of(c.x - ex, c.y - ey)
    down = math.degrees(math.atan2(ez - max(c.z, 0.0), d))
    where = f"{S.place_words(c.x, c.y)} · {S.rnd(d)} m {W.point(b)} ({b:.0f}) · {angle(down)}"
    if night:
        if c.where == "water" and glow == "a lamp" and math.hypot(c.x - under.BRANCH[0], c.y - under.BRANCH[1]) <= under.REACH:
            wind = under.cove_wind(w)
            way = under.way_on(crafts if crafts is not None else (c,))
            if wind < under.LID[0][0] and not way:
                return f"{glow} · {where} · a still twin under it in the water"
            if wind < under.LID[1][0]:
                return f"{glow} · {where} · its twin drawn out into a short streak"
        return f"{glow} · {where}"
    if c.where == "air":
        doing = f"{c.z:.0f} m up, " + ("drifting" if c.env else "flying") + f" toward {W.point(c.s.get('cog', c.hdg))}"
    elif c.where == "water":
        sp = c.s.get("sog", 0)
        doing = "lying still" if sp < 0.3 else f"under way toward {W.point(c.s.get('cog', c.hdg))} at {sp:.1f} m/s"
    else:
        doing = {"capsized": "capsized, on her side", "aground": "aground", "ground": "on the ground",
                 "ditched": "down in the water, afloat on her wings", "bent": "down and bent"}.get(c.where, c.where)
    moons = math.degrees(math.atan2(h, d)) / MOON
    size = "a fleck" if moons < 0.15 else "small and plain" if moons < 0.6 else "plain to see"
    return f"{c.name} [{c.owner}] · {where} · {doing} · {what} {size}, {moons:.2f} of a moon tall"


def patch_rows(w, at=STAND):
    """The wind walking on the water: every gust and lull on the lake that the eye can see, nearest first."""
    ex, ey, _ = eye(at)
    out = []
    for cell in w.air.cells:
        if W.lake_s(cell["x"], cell["y"]) > 1.05 or w.air._env(cell) < 0.3 or not sees(cell["x"], cell["y"], 0.0, at):
            continue
        hard = abs(cell["du"])
        what = ("dark patch, a gust, " + ("a hard one, the water near black" if hard > 2.0 else "a fresh one" if hard > 1.0 else "a light one")
                if cell["du"] > 0 else "glassy patch, a lull")
        u, v, _ = w.air.base(cell["x"], cell["y"], 30.0)
        d = math.hypot(cell["x"] - ex, cell["y"] - ey)
        out.append((d, f"{what} · {S.place_words(cell['x'], cell['y'])} · {S.rnd(2 * cell['r'])} m across · walking {W.point(W.bearing_of(u, v))}"))
    out.sort()
    return [r for _, r in out]


def island_row(w, at=STAND):
    """The rooted island (island.py), if this world has one and the eye can see it. By day only: in the dark it is seen
    from a hundred metres, and the brow is far more than that from anywhere it can be."""
    isl = getattr(w, "island", None)
    if isl is None or dark(w) or not sees(isl.x, isl.y, max(isl.z, 0.0) + 2.0, at):
        return None
    ex, ey, ez = eye(at)
    d = math.hypot(isl.x - ex, isl.y - ey)
    b = W.bearing_of(isl.x - ex, isl.y - ey)
    down = math.degrees(math.atan2(ez - max(isl.z, 0.0), d))
    return (f"the island · {S.place_words(isl.x, isl.y)} · {S.rnd(d)} m {W.point(b)} ({b:.0f}) · "
            f"{angle(down)} · {ISL.words(isl)}")


def view(w, crafts, at=STAND):
    """The whole water, as it is this instant, from the brow. Rows in the lake's marks."""
    ex, ey, ez = eye(at)
    night = dark(w)
    crafts = tuple(crafts)
    rows = [f"the Brow · on its brow, {ez - EYE:.0f} m over the water, 60 m east of the summit · lake clock {S.mmss(w.t)} · sun {S.clock(w.hour).replace(':', 'h')}, {W.sky_words(w.hour)}",
            "the whole lake lies below you in one look, NE (53) round to SE (124)" if not night else
            "it is night: the lake is a darker dark below you, and only what carries a light shows"]
    seen = [r for r in (craft_row(w, c, at, crafts) for c in crafts) if r]
    rows.append(f"in sight {len(seen)}" + ("" if seen else " · nobody you can see from here"))   # never how many are out: the hidden stay hidden
    rows += ["  " + r for r in seen]
    isl = island_row(w, at)
    if isl:
        rows.append(isl)
    # the staircase on the north toe. A fault in its row loses that row, never the look
    rows += stairs.quietly(w, "the brow's row", [], lambda: stairs.brow_rows(w, lambda x, y, z: sees(x, y, z, at), eye(at), night))
    if not night:
        patches = patch_rows(w, at)
        rows.append(f"the wind on the water {len(patches)}" + ("" if patches else " · no gust or lull is walking on it"))
        rows += ["  " + r for r in patches[:MAX_PATCHES]]
        if len(patches) > MAX_PATCHES:
            rows.append(f"  … {len(patches) - MAX_PATCHES} more, farther off (cut for length)")
        rows.append("the air · " + " · ".join(S.far_marks(w, _Eye(at), [])[:3]))
    rows.append("⋯ every row is of this instant · from here the hill hides the water under its own bluff, up to about 100 m off the west shore "
                "(the cove's weed), and the water down in the Cut: a craft there is not told, and nor is one under the water · "
                "how tall a thing looks is worked out from how far it is, not seen")
    rows.append("next: `lake brow` again, when you want to see what has moved · `lake launch` to go down to it")
    return rows


class _Eye:
    """Enough of a craft for sense.far_marks: where the one looking stands."""

    def __init__(self, at):
        self.x, self.y, self.z = eye(at)
        self.hdg, self.where, self.name, self.owner, self.rope, self.vx, self.vy = 0.0, "shore", "", "", None, 0.0, 0.0
