#!/usr/bin/env python3
"""stand.py: where the lake stands in the world, and the world's ground handed to the lake's air.

The human behind this repository: "Make sure the engine the lake runs on gets integrated into the
world engine as a whole, as well as the ecology". The lake had a ground of its own (world.py: a 190 m Brow, a plain round it).
In the house's world it lies under a mountain of 480 m, with a sea beyond a barrier, and whatever is built round it later. So
under a world (kernel.py) the lake's AIR reads the world's one ground, from the pack the engine bakes (groundpack.py): the
land the wind comes over, the lee it leaves on the water, the cold air that drains off it after dark, and anything that stands
in the wind which the world names (a wall, a wood: its "breaks"), built or not yet built.

What stays the lake's own words: its bed, its shore, its works (the Cut, the Flight, their levels) and the Stone. The world's
ground was made FROM those words, so the two must agree where they meet; held() measures that across the whole lake, and a pack
they do not agree with is refused (this is not the ground this lake lies in, or not where the frame says).

The frame is the world's ground document's (base/ground/world.json, frames, "the lake"): the lake's middle at house
(1100, 1000), east +1, south -1, nothing turned or scaled. The lake's heights are above its own still level; the pack says
where that level stands in house metres (the water at the lake's middle: -0.30 m as baked).

    python3 -I stand.py X.ground.json      hold the lake's own words to that pack and print what was found; exit 1 on a refusal
"""
import hashlib
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))

ORIGIN = (1100.0, 1000.0)            # the lake's middle, house metres (x east, z south)
DATUM = -0.30                        # the lake's still level in house metres, when no pack is in hand to say
BROAD = 0.25                         # another water of the pack raises a breeze the lake's air feels only if it is this broad
                                     # (air.Basin.breadth: a quarter is 375 m square). A river or a pond raises none worth the asking.
# What a pack must give back to be this lake's ground. The pack's bed is the lake's own depth() on a 10 m grid, eased between
# corners, so open water agrees to centimetres and the misses are all at edges the grid cannot draw: the quay's dredged wall,
# the Stone's foot, the Shallows' rim. Measured on one bake; see held().
WET_AGREE, DEPTH_MEDIAN_M, DEPTH_OPEN_M = 0.97, 0.10, 0.5


class Stand:
    """One pack, read and held to the lake's own words. Raises ValueError, in words, if it is not this lake's ground."""

    def __init__(self, header_path, origin=None, sha256=None):
        import groundpack
        self.path = header_path
        self.sha256 = hashlib.sha256(open(header_path, "rb").read()).hexdigest()
        if sha256 and sha256 != self.sha256:
            raise ValueError(f"the file at {header_path} is not the pack the world named (its header's sha256 is {self.sha256[:12]}, the world said {str(sha256)[:12]})")
        self.pack = pk = groundpack.Pack(header_path)
        miss = pk.check()
        if miss:
            raise ValueError(f"the reader gives back {len(pk.h['points']) - len(miss)} of the pack's {len(pk.h['points'])} own points")
        self.ox, self.oz = (float(origin[0]), float(origin[1])) if origin else ORIGIN
        w = pk._water(self.ox, self.oz)
        if w is None or w.get("fills"):
            raise ValueError(f"the pack has no water of its own at the lake's middle, house ({self.ox:g}, {self.oz:g})")
        self.water, self.datum = w["name"], float(w["level"])
        self.found = self.held()
        f = self.found
        if f["wet_agree"] < WET_AGREE or f["depth_median_m"] > DEPTH_MEDIAN_M or f["depth_open_worst_m"] > DEPTH_OPEN_M:
            raise ValueError(f"the pack's {self.water!r} is not this lake as its own words have it: wet or dry agrees at {f['wet_agree']:.1%} of spots (wants {WET_AGREE:.0%}), "
                             f"depth differs by {f['depth_median_m']:.2f} m at the middle spot (wants {DEPTH_MEDIAN_M}) and by {f['depth_open_worst_m']:.2f} m at worst in open water (wants {DEPTH_OPEN_M})")

    # ---- the frame -------------------------------------------------------------------------------------------------------------
    def house(self, x, y):
        """A lake point (x east, y north) in house metres (x east, z south)."""
        return self.ox + x, self.oz - y

    def up(self, y_house):
        """A house height as the lake counts height: above its own still level."""
        return y_house - self.datum

    # ---- the lake's words against the pack -----------------------------------------------------------------------------------
    def held(self, step=25.0):
        """The lake's own wet-or-dry and depth against the pack's, on a grid across the lake and 50 m beyond its shore.
        OPEN water is everything the lake calls lake that is 30 m or more from anything its own words draw sharper than a
        10 m grid can: the shore, the quay's wall, the Stone, the Shallows."""
        import world as W
        pk = self.pack
        n = agree = 0
        diffs, open_worst, worst_at, edge_worst = [], 0.0, None, 0.0
        y = -W.B - 50.0
        while y <= W.B + 50.0:
            x = -W.A - 50.0
            while x <= W.A + 50.0:
                mine = W.water_kind(x, y) == "lake"
                hx, hz = self.house(x, y)
                theirs = pk.wet(hx, hz) == self.water
                if mine or theirs:
                    n += 1
                    agree += mine == theirs
                if mine and theirs:
                    d = pk.water(hx, hz)["depth"]
                    if d is not None:
                        miss = abs(d - W.depth(x, y))
                        diffs.append(miss)
                        sharp = (W.lake_s(x, y) > 0.96 or (x > W.QUAY_X - 40.0 and abs(y) <= W.QUAY_HALF + 30.0)
                                 or math.hypot(x - W.ISLAND[0], y - W.ISLAND[1]) < W.ISLAND[2] + 100.0
                                 or math.hypot(x - W.SHOAL[0], y - W.SHOAL[1]) < W.SHOAL[2] + 30.0)
                        if sharp:
                            edge_worst = max(edge_worst, miss)
                        elif miss > open_worst:
                            open_worst, worst_at = miss, (x, y)
                x += step
            y += step
        diffs.sort()
        return {"spots": n, "wet_agree": agree / n if n else 0.0, "both_wet": len(diffs), "depth_median_m": diffs[len(diffs) // 2] if diffs else float("inf"),
                "depth_p99_m": diffs[int(len(diffs) * 0.99)] if diffs else float("inf"), "depth_open_worst_m": open_worst, "depth_open_worst_at": worst_at,
                "depth_edge_worst_m": edge_worst}

    # ---- the place the air is handed -------------------------------------------------------------------------------------------
    def place(self):
        """The world's ground as the lake's air is handed a place (air.Place), in the lake's own frame and heights.

        height   the world's top: its land, its waters' surfaces. The air looks as far upwind as a world with a mountain
                 in it wants (air.LOOK, to 3.3 km; the lake alone looked 900 m).
        water    the lake's own words first (the lake, the Cut, a chamber, a pound: its works keep levels the pack cannot
                 know from second to second), then any other water of the world's.
        waters   the lake's own shore, by its formula, for its breeze; and any other water of the pack broad enough to raise
                 one (BROAD). A water that fills (the sea) raises none here: its breeze is already in the world's wind.
        breaks   the Stone as the lake has it; and whatever else the world says stands in the wind, anywhere.
        warm, gusts   the lake's own: its thermals' ground and where its gusts are born."""
        import air
        import world as W
        pk, ox, oz, datum = self.pack, self.ox, self.oz, self.datum

        def height(x, y):
            return pk.looked(ox + x, oz - y) - datum

        def water(x, y):
            lv = W._surface(x, y)
            if lv is not None:
                return lv
            w = pk._water(ox + x, oz - y)
            return None if w is None else w["level"] - datum

        theirs = pk.place()                                      # the pack's own reading of its waters and breaks, house x east and y north
        waters = [W._LakeShore()]
        for b in theirs.waters:
            if b.name != self.water and b.breadth >= BROAD:
                waters.append(air.Basin([(px - ox, py + oz) for px, py in b.ring], level=b.level - datum, name=b.name))
        breaks = list(W.PLACE.breaks)
        for b in theirs.breaks:
            bx, by = b.x - ox, b.y + oz
            if math.hypot(bx - W.ISLAND[0], by - W.ISLAND[1]) <= W.ISLAND[2]:
                continue                                         # the Stone: the lake's own words stand for it
            breaks.append(air.Break(bx, by, r=b.r, top=b.top, shelter=b.shelter, lead=b.lead, reach=b.reach))
        return air.Place(height, water, waters=waters, breaks=breaks, warm=W.PLACE.warm, look=air.LOOK, gusts=W.PLACE.gusts)


if __name__ == "__main__":
    bad = 0
    for path in sys.argv[1:]:
        try:
            s = Stand(path)
        except (ValueError, OSError) as e:
            print(f"REFUSED {path}: {e}")
            bad += 1
            continue
        f = s.found
        at = f["depth_open_worst_at"]
        print(f"ok   {path}\n     the lake is the pack's {s.water!r}, its still level {s.datum:+.2f} m in house metres; header sha256 {s.sha256[:16]}")
        print(f"     wet or dry agrees at {f['wet_agree']:.2%} of {f['spots']} spots; over {f['both_wet']} spots both call the lake, depth differs by "
              f"{f['depth_median_m']:.3f} m at the middle spot, {f['depth_p99_m']:.2f} m at the 99th in a hundred")
        print(f"     worst in open water {f['depth_open_worst_m']:.2f} m" + (f" at lake ({at[0]:.0f}, {at[1]:.0f})" if at else "") + f"; worst at an edge the grid cannot draw {f['depth_edge_worst_m']:.2f} m")
        p = s.place()
        print(f"     the air is handed: {len(p.waters)} water{'s' if len(p.waters) != 1 else ''} that breathe ({', '.join(getattr(b, 'name', None) or 'the lake' for b in p.waters)}), {len(p.breaks)} thing{'s' if len(p.breaks) != 1 else ''} standing in the wind, {len(p.look)} looks upwind to {p.look[-1][0]:.0f} m")
    sys.exit(1 if bad else 0)
