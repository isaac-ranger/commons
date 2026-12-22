#!/usr/bin/env python3
"""groundpack.py: read the world's one ground from a pack the engine bakes. It makes no ground of its own.

The maker is engine/src/world/ground.ts: a document of declared pieces, baked by packOf into a
JSON header (x.ground.json) and a binary of grids (x.ground.bin). The header's "read" says the whole reading rule and its
"points" are answers every reader has to give back; check() holds this reader to them. Axes here are the pack's own, house
metres: x east, z south, y up. place() turns them for the air (x east, y north).

    python3 -I groundpack.py X.ground.json [more ...]      checks each pack's points; exit 1 on any miss

For air.py."""
import array
import hashlib
import json
import math
import sys

READS = 5            # the pack version whose "read" this file follows. v rises whenever the rule changes:
                     # 1 was corners only; 2 is shore marks, easing on the spot's own side, and None where the pack cannot tell;
                     # 3 adds waters that fill (the sea): wet only where the land lies below their level;
                     # 4: a water that fills shares the land's side, so only a real bank is kept sharp;
                     # 5: a water may lie in parts, each a piece of it.
                     # Older packs that use none of what came after them read the same under 5's rule, and are read: a version
                     # 4 pack, and a version 3 pack in which no water fills. Any other is refused.


def in_ring(ring, x, z):
    """The pack's point_rule: even-odd crossing, edges (i, j = i - 1)."""
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, zi = ring[i]
        xj, zj = ring[j]
        if (zi > z) != (zj > z) and x < xi + (z - zi) * (xj - xi) / (zj - zi):
            inside = not inside
        j = i
    return inside


def holds(w, x, z):
    """Is the spot inside a water: inside its outline and none of its holes, or so inside one of its parts."""
    for piece in [w] + list(w.get("parts") or []):
        if in_ring(piece["outline"], x, z) and not any(in_ring(ho, x, z) for ho in piece.get("holes") or []):
            return True
    return False


def surface(w):
    """A water's surface in m2: its outline less its holes, and the same for each of its parts."""
    def ring(r):
        n = len(r)
        return abs(sum(r[i][0] * r[(i + 1) % n][1] - r[(i + 1) % n][0] * r[i][1] for i in range(n))) / 2.0
    return sum(ring(p["outline"]) - sum(ring(ho) for ho in p.get("holes") or []) for p in [w] + list(w.get("parts") or []))


class Pack:
    def __init__(self, header_path):
        self.path = header_path
        self.h = h = json.load(open(header_path))
        if h.get("v") not in (READS, 4) and not (h.get("v") == 3 and not any(w.get("fills") for w in h.get("waters", []))):
            raise ValueError(f"{header_path}: a pack of version {h.get('v')!r}; this reader knows version {READS}")
        if not header_path.endswith(".json"):
            raise ValueError(f"{header_path}: the header is x.ground.json, with x.ground.bin beside it")
        data = open(header_path[:-5] + ".bin", "rb").read()
        if h.get("bin_sha256") and hashlib.sha256(data).hexdigest() != h["bin_sha256"]:
            # the header names the binary it was baked with (a header with another bake's
            # binary, five cells different, read as whole). A pack with no such word is read as before.
            raise ValueError(f"{header_path}: the binary beside it is not the one this header was baked with")
        tiles = []
        for order, t in enumerate(h["tiles"]):
            n = t["nx"] * t["nz"]
            bed = array.array("f")
            bed.frombytes(data[t["bed"]:t["bed"] + 4 * n])
            if sys.byteorder == "big":
                bed.byteswap()
            cells = (t["nx"] - 1) * (t["nz"] - 1)
            tiles.append((t["cell"], order, t, bed, data[t["water"]:t["water"] + n], data[t["cover"]:t["cover"] + n], data[t["shore"]:t["shore"] + cells]))
        tiles.sort(key=lambda q: (q[0], q[1]))           # the smallest cell first, the first of equals
        self.tiles = [q[2:] for q in tiles]
        self.waters = h["waters"]
        self.covers = h["covers"]
        self.boxes = [(t["x0"], t["z0"], t["x0"] + (t["nx"] - 1) * t["cell"], t["z0"] + (t["nz"] - 1) * t["cell"]) for t, *_ in self.tiles]

    def _at(self, x, z):
        """The spot's cell, as the header's "read" has it: (tile, its corners that speak for the spot as (index, weight,
        nearness), the spot's water as a number, whether a shore runs through the cell, all four corners). None off every
        tile."""
        for q in self.tiles:
            t = q[0]
            if t["x0"] <= x <= t["x0"] + (t["nx"] - 1) * t["cell"] and t["z0"] <= z <= t["z0"] + (t["nz"] - 1) * t["cell"]:
                break
        else:
            return None
        nx = t["nx"]
        u, v = (x - t["x0"]) / t["cell"], (z - t["z0"]) / t["cell"]
        i, k = min(nx - 2, math.floor(u)), min(t["nz"] - 2, math.floor(v))
        fu, fv = u - i, v - k
        four = [(ck * nx + ci, w, math.hypot(ci - u, ck - v)) for ci, ck, w in
                ((i, k, (1 - fu) * (1 - fv)), (i + 1, k, fu * (1 - fv)), (i, k + 1, (1 - fu) * fv), (i + 1, k + 1, fu * fv))]
        ids = q[2]
        if q[4][k * (nx - 1) + i] != 1:                  # no shore in this cell: the four corners agree on the water
            return q, four, ids[four[0][0]], False, four
        # a corner's bed comes from a water's own bed (its number), or from the land (0): dry ground, or a water that fills
        src = lambda n: n if n and not self.waters[n - 1].get("fills") else 0
        water, eased = 0, None
        for n, w in enumerate(self.waters):
            if holds(w, x, z):
                if w.get("fills"):                       # a water that fills is wet only where the land lies below its level
                    if eased is None:
                        live = [c for c in four if c[1] > 0 and src(ids[c[0]]) == 0]
                        total = sum(c[1] for c in live)
                        eased = sum(q[1][c[0]] * c[1] for c in live) / total if total else float("nan")
                    if not eased < w["level"]:
                        continue
                water = n + 1
                break
        return q, [c for c in four if src(ids[c[0]]) == src(water)], water, True, four      # only the corners on the spot's side of a bank

    def bed(self, x, z):
        """The top of the solid ground: the land, or the bed under a water. None off every tile, and None where a shore
        cell has no corner on the spot's side (the pack cannot tell)."""
        a = self._at(x, z)
        if a is None or not a[1]:
            return None
        vals, mine = a[0][1], a[1]
        live = [c for c in mine if c[1] > 0]
        total = sum(c[1] for c in live)
        if total == 0:
            near = mine[0]
            for c in mine[1:]:
                if c[2] < near[2]:
                    near = c
            b = vals[near[0]]
        else:
            b = sum(vals[c[0]] * c[1] for c in live) / total
        return b if math.isfinite(b) else None

    def _water(self, x, z):
        a = self._at(x, z)
        return self.waters[a[2] - 1] if a is not None and a[2] else None

    def wet(self, x, z):
        """The name of the water at a spot, or None on dry land and off every tile."""
        w = self._water(x, z)
        return None if w is None else w["name"]

    def water(self, x, z):
        """None on dry land (and off every tile); over water its name, its still level and the depth here."""
        w = self._water(x, z)
        if w is None:
            return None
        b = self.bed(x, z)
        return {"name": w["name"], "level": w["level"], "depth": None if b is None else max(0.0, w["level"] - b)}

    def top(self, x, z):
        """What the air meets: a water's surface where the level stands above the bed, the land elsewhere."""
        b = self.bed(x, z)
        if b is None:
            return None
        w = self._water(x, z)
        return max(b, w["level"]) if w is not None else b

    def cover(self, x, z):
        a = self._at(x, z)
        if a is None or not a[1]:
            return None
        near = a[1][0]
        for c in a[1][1:]:
            if c[2] < near[2]:
                near = c
        n = a[0][3][near[0]]
        return self.covers[n] if n < len(self.covers) else None

    def shore(self, x, z):
        a = self._at(x, z)
        return None if a is None else a[3]

    def check(self, tol=1e-4):
        """The header's points against this reader: a list of misses, empty when every answer is given back."""
        same = lambda got, want: (got is None and want is None) or (got is not None and want is not None and abs(got - want) <= tol)
        miss = []
        for p in self.h["points"]:
            x, z = p["x"], p["z"]
            w = self.water(x, z)
            got = {"bed": self.bed(x, z), "top": self.top(x, z), "water": w["name"] if w else None, "cover": self.cover(x, z), "shore": self.shore(x, z)}
            if not (same(got["bed"], p["bed"]) and same(got["top"], p["top"]) and all(got[k] == p[k] for k in ("water", "cover", "shore") if k in p)):
                miss.append((p, got))
        return miss

    def looked(self, x, z):
        """The top the air is taken to meet at a spot it only LOOKS toward (upwind for shelter, or to feel a slope). Never
        None, and never an answer about the spot itself: where the pack cannot tell (a shore cell with no corner on the
        spot's side) it is the bed eased over all four corners, under the water's level if the spot is wet; off every tile it
        is the ground as it stands at the nearest edge of the nearest tile."""
        a = self._at(x, z)
        if a is None:
            best = None
            for x0, z0, x1, z1 in self.boxes:
                cx, cz = min(max(x, x0), x1), min(max(z, z0), z1)
                d = math.hypot(x - cx, z - cz)
                if best is None or d < best[0]:
                    best = (d, cx, cz)
            x, z = best[1], best[2]
            a = self._at(x, z)
        b = self.bed(x, z)
        if b is None:
            live = [c for c in a[4] if c[1] > 0]
            b = sum(a[0][1][c[0]] * c[1] for c in live) / (sum(c[1] for c in live) or 1)
        return max(b, self.waters[a[2] - 1]["level"]) if a[2] else b

    def place(self, **more):
        """This ground as the air is handed a place: x east, y north. The air asks a place about the spot it stands on and
        about spots it only looks toward, and a Place cannot tell the two apart, so every height here is looked(); whoever
        asks about a spot (the bridge) asks top() first and gives no reading where that is None. A water's holes are not in
        its Basin: the shore breeze reads the outer ring alone. A water that fills (the sea) is given no Basin: its ring is not
        its shore, and its breeze is already in the weather."""
        import air

        def height(x, y):
            return self.looked(x, -y)

        def water(x, y):
            w = self._water(x, -y)
            return None if w is None else w["level"]

        basins = [air.Basin([(px, -pz) for px, pz in w["outline"]], level=w["level"], name=w["name"]) for w in self.waters if not w.get("fills")]
        breaks = []
        for b in self.h.get("breaks", []):
            (ax, az), (bx, bz) = b["at"], b.get("to") or b["at"]
            n = max(1, math.ceil(math.hypot(bx - ax, bz - az) / max(b["width"], 1.0)))       # a wall is a row of its own widths
            for j in range(n + 1 if n > 1 or (ax, az) != (bx, bz) else 1):
                k = j / n
                breaks.append(air.Break(ax + (bx - ax) * k, -(az + (bz - az) * k), r=b["width"] / 2.0, top=b["height"], shelter=0.6 * (1.0 - b.get("porous", 0.0))))
        return air.Place(height, water, waters=basins, breaks=breaks, **more)


if __name__ == "__main__":
    bad = 0
    for path in sys.argv[1:]:
        pk = Pack(path)
        miss = pk.check()
        bad += len(miss)
        print(f"{'ok  ' if not miss else 'MISS'} {path}: {len(pk.h['points']) - len(miss)} of {len(pk.h['points'])} points given back")
        for p, got in miss[:5]:
            print(f"     at ({p['x']}, {p['z']}): gave {got}, the pack says " + str({k: p.get(k) for k in got}))
    sys.exit(1 if bad else 0)
