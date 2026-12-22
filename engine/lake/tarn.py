#!/usr/bin/env python3
"""tarn.py: the tarn above the Flight. The water the staircase climbs on, kept on our calendar in one file.

The store is summit.py's pure step, unchanged: rain in, the flight's draws out,
evaporation, and what the tarn can't hold going over its crest and down its gully to the lake. (This once said
"to the spring the house brook starts from". On the house's ground the spring is half a
kilometre off across open country and has sources of its own, and the gully falls to the lake.) It swings
3 m between its sluice and its crest, which is why it is a tarn up the hill and not the summit pound itself: the pound
at the head of the Flight is a small basin a feeder keeps on its weir. It holds 20
lockfuls to work with where the guessed tarn held 47: in the authored year it gives every passage asked at four a
month, and by the end of September it has not one to spare until October's rain; at five a month it refuses from August.

It keeps OUR calendar, like the cove under the Brow: it goes on raining and drying while the lake is shut. The lake never
steps it by its own fast sun.

What is real and what is not, said once here and again on the Flight's board:
  * the lockfuls taken are real: every one a boat's crew drew through the summit paddles (world.Stair calls draw()).
  * the rain is AUTHORED: the shape of a dry-summer year by month (RAIN_MM), spread evenly through each month. It is not
    a gauge and not tonight's weather. The seam for a real one is rain_between(): one function, two times in, millimetres
    out. The house already reads a real river gauge and a real sky; joining them is a later layer and the house's to open.
  * the tarn's size, its reserve and its catchment are measured on the house's ground; the lockful is
    the lake's own lock; the share of the rain that runs off and what the air takes are still guesses.
  * a fresh tarn starts SETTLED, not full: eight authored years with no boats, read at today's date (a full
    pound isn't where a year leaves it).

Run:  python3 -I tarn.py [file]      prints the tarn as the board would, from a file or freshly settled; writes nothing
"""
import calendar
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import summit  # noqa: E402
from water import Table  # noqa: E402,F401   the tarn's level-to-volume table: it lives with the level rule that steps by it

DESC = {
    "name": "the tarn above the Flight",
    # The tarn is a place on the house's ground and its numbers are measured there, where every one was once
    # a guess: a corrie cut into the gully at house (-378.5, 431.5), floor +11.0, with 7 m of stone dam on the water's own
    # edge where the gully is low, 2.4 m high at its deepest, its whole crest a spillway at +15.0, and a leat leaving
    # through a sluice at the dam's foot at +11.93 and running 376 m at 1 in 1635 to the summit pound's +11.70 (the
    # cut, measured every half metre on the baked model itself: bake 26, godot/scripts/tarn.gd.
    # The first figures, from a shape then changed, were 3,225, 1,096 and 547).
    # The guessed tarn was 4,000 m2 and 8,000 m3 with
    # 6,500 to work with; no shelf on the mountain could hold it. What a tarn can give is the band between its crest and
    # where the leat leaves it, times its area.
    "cap_m3": 3435.1,          # to the crest at +15.0: the last row of the measured table (base/ground/tarn-table.json,
                               # bake 27d; it was 3,435.0 by bake 26's half-metre measure)                               MEASURED
    "catchment_m2": 88000.0,   # the gully above it, 0.088 km2: every cell of the house's ground that drains through its
                               # site (counted at house (-370, 410), 20 m from the cut's centre). It was a guessed 0.3 km2.CHECKED
    "runoff_share": 0.5,       # of the rain on that gully, the share that reaches it: steep rock and thin turf shed
                               # about half. It was 0.15 on the guessed flank; at 0.15 the gully as measured brings
                               # 3,500 m3 a year against what the air takes, and the Flight would be chained all year.  GUESS
    "surface_m2": 1168.0,      # open water at the crest, for evaporation (852 m2 at +13, 692 at the sluice)              MEASURED (bake 26)
    "evap_mm_day": 3.0,        # off open water in a dry-summer climate, year-round mean                               GUESS
    "lockful_m3": 138.0,       # 23 x 2.5 x 2.4 m: the lake's own lock                                                 CHECKED (that lock)
    "reserve_m3": 584.16,      # the water under the sluice at +11.93, which the leat can never have: the table's own
                               # V(11.93). Rounded to 584 it gave a tarn 137.90 m3 over its sluice a whole lockful it
                               # did not have                                                                            MEASURED
}
RAIN_MM = [50, 55, 45, 20, 5, 2, 1, 2, 5, 15, 25, 40]     # Jan..Dec, 265 mm a year. AUTHORED: a shape, not a station's normals
RAIN_WORDS = "rain: the authored year by month, not a gauge"
DAY = 86400.0
V = 1


def rain_between(t0, t1):
    """Millimetres of rain between two wall-clock times. AUTHORED: each month's figure spread evenly over its days.
    This is the seam: a real gauge replaces this one function."""
    mm, t = 0.0, t0
    while t < t1:
        lt = time.localtime(t)
        days = calendar.monthrange(lt.tm_year, lt.tm_mon)[1]
        nxt = min(t1, time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)) + DAY)   # the next local midnight
        if nxt <= t:
            nxt = min(t1, t + DAY)
        mm += RAIN_MM[lt.tm_mon - 1] / days * (nxt - t) / DAY
        t = nxt
    return mm


def settled(now, years=8):
    """A tarn nobody has drawn on, where the authored years leave it on this date. Returns a summit state."""
    lt = time.localtime(now)
    start = time.mktime((lt.tm_year - years, lt.tm_mon, lt.tm_mday, lt.tm_hour, 0, 0, 0, 0, -1))
    st, t = summit.fresh(DESC), start
    while t < now:
        nxt = min(now, t + 10 * DAY)
        st, _, _, _ = summit.step(DESC, st, (nxt - t) / DAY, {"rain_mm": rain_between(t, nxt)})
        t = nxt
    return st


class Tarn:
    """The tarn in one file. spare(), chained() and draw() are what the staircase asks (world.Stair); catch_up() is the
    engine's, on our clock; words() is the board's."""

    # Under a world the tarn is a row of the world's waters: the world rains on it and dries it, and this calendar stands down
    # (kernel.py sets this before the tarn is opened, from its checkpoint, and again at the world's first word of it. Once
    # a restart with that word withheld resumed the private rain and raised 586 m3 to 693).
    kept_by_world = False

    def __init__(self, path=None, now=None):
        self.path, self.dirty = path, False
        now = time.time() if now is None else now
        d = None
        if path and os.path.exists(path):
            try:
                d = json.load(open(path))
                if d.get("v") != V or set(d["state"]) != {"v", "m3", "days"} or not 0 <= d["state"]["m3"] <= 8000.0 + 1e-6:
                    raise ValueError("not a tarn file")
                over = d["state"]["m3"] - DESC["cap_m3"]
                if over > 1e-6:
                    # a file from the guessed tarn (to 8,000 m3), read by the measured one: what the smaller tarn can't hold
                    # goes over its crest and down the gully, once, and is counted there. Nothing drawn is forgotten.
                    d["state"]["m3"] = DESC["cap_m3"]
                    d["spring_m3"] = d.get("spring_m3", 0.0) + over
                    self.note = f"the tarn is the measured one now, smaller than its file knew: {over:.0f} m3 went over the crest and down the gully"
                    self.dirty = True
            except Exception as e:                      # noqa: BLE001   a file we can't read is kept aside, never overwritten blind
                os.replace(path, f"{path}.unread-{int(now)}")
                self.note = f"the tarn's file could not be read ({type(e).__name__}); it is kept beside the new one"
                d = None
        if d is None:
            d = {"v": V, "state": settled(now), "wall": now, "drawn_m3": 0.0, "spring_m3": 0.0, "since": now,
                 "how": "settled: eight authored years with no boats, read at this date"}
            self.dirty = True
        self.d = d
        self.catch_up(now)

    @property
    def st(self):
        return self.d["state"]

    def spare(self):
        return summit.spare(DESC, self.st)

    def chained(self):
        return summit.chained(DESC, self.st)

    def lockfuls(self):
        """Whole lockfuls the flight could still draw."""
        return int(self.spare() // DESC["lockful_m3"])

    def draw(self, m3):
        """The flight took m3 through the summit paddles (it gives it back if m3 is negative)."""
        took = min(m3, self.spare())
        self.d["state"] = summit.draw(DESC, self.st, took)
        self.d["drawn_m3"] += took                     # what left the tarn, exactly: under a world this count is the receipt its row is debited by (kernel.py)
        self.dirty = True

    def catch_up(self, now):
        """Rain, sun and the crest since it was last stepped, on our calendar. Steps of a day at most."""
        if self.kept_by_world:
            return
        t = self.d["wall"]
        if now <= t:
            return
        while t < now:
            nxt = min(now, t + DAY)
            self.d["state"], out, _, _ = summit.step(DESC, self.st, (nxt - t) / DAY, {"rain_mm": rain_between(t, nxt)})
            self.d["spring_m3"] += out["spring_m3"]    # what went over the crest. The key keeps its old name; the water goes to the lake
            t = nxt
        self.d["wall"], self.dirty = now, True

    def save(self):
        if self.path and self.dirty:
            tmp = self.path + ".tmp"
            with open(tmp, "w") as f:
                json.dump(self.d, f)
            os.replace(tmp, self.path)
            self.dirty = False

    def words(self):
        lf = DESC["lockful_m3"]
        below = (DESC["cap_m3"] - self.st["m3"]) / DESC["surface_m2"]
        if self.chained():
            head = (f"THE SUMMIT IS CHAINED: the tarn has {self.spare() / lf:.1f} of a lockful to spare above its reserve, and the summit paddles "
                    "stay down until it has a whole one. Rain will open them")
        else:
            n = self.lockfuls()
            head = f"the tarn: {n} lockful{'s' if n != 1 else ''} to spare above its reserve"
        return (f"{head} · it stands {below:.1f} m under its crest" + (", and is spilling down its gully to the lake" if below < 0.005 else "")
                + f" · {self.d['drawn_m3'] / lf:.0f} drawn since {time.strftime('%m-%d', time.localtime(self.d['since']))} · {RAIN_WORDS}")


if __name__ == "__main__":
    t = Tarn(sys.argv[1] if len(sys.argv) > 1 else None)
    print(t.words())
    print(f"  {t.st['m3']:.0f} m3 of {DESC['cap_m3']:.0f}, reserve {DESC['reserve_m3']:.0f}; over its crest to the lake since then: {t.d['spring_m3']:.0f} m3; {t.d['how']}")
