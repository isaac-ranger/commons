"""shafthead.py: the top of the Level's shaft, on the Brow.

The shaft's words below say "Somewhere up there is the top of the mountain, and people walking on it who have no idea you
are here." This is the place they walk. A short way along the ridge from the brow's stand there is a ring of fieldstones
round an iron grating, with the hill's cold breath coming up through it. Look down and most of the time it is black. If a
boat lies under the shaft with her lamp lit, there is a spark a very long way down; when it rains, you see the rain go
down to her.

Kept the way the Level is kept: a place you are told about, not a point on the lake's map, and a walk, so only for
someone with no craft out (`lake brow shaft`; the handler is beside `lake brow` in server.py). What it reads is one honest
thing from the Level's own record: a boat whose `at` is the shaft and whose lamp is lit. Never whose. A boat down there in
the dark stays unseen, and a lamp anywhere else in the hill doesn't reach the shaft. A Level that didn't open is a black
shaft, never a fault.
"""
try:
    import level as L
except Exception:                                   # noqa: BLE001   no Level is a dark shaft, not a fault
    L = None

WORDS = {
    "come": "A short walk along the ridge from the brow's stand, a ring of fieldstones stands in the heather "
            "round an iron grating, waist high on the uphill side. Cold air comes up through the bars and smells of wet brick.",
    "come_night": "Along the ridge from the brow's stand you find it by the cold before you find the stones: a ring of them "
                  "round an iron grating, and the hill breathing up through the bars, smelling of wet brick.",
    "star": "Straight overhead there is one star. From the bottom of the shaft it is the only one there is.",
    "black": "Look down through the bars: black, all the way, and a very long way.",
    "spark": "Look down through the bars: black, and at the bottom of it, a very long way down, a spark. It is a lamp on water. "
             "Somebody is under the hill.",
    "rain_heavy": "The rain goes in past you between the bars, and you lose it in the black after a few metres.",
    "rain_heavy_spark": "The rain goes in past you between the bars and down, and at the bottom you see it again, falling into "
                        "the light.",
    "rain_light": "A little rain drifts in through the bars and is gone.",
    "rain_light_spark": "A little rain drifts in through the bars, and far down, now and then, a drop shows for an instant in the light.",
}


def _under(level_st):
    """How many lit lamps lie under the shaft: the only thing the head can know. Never who."""
    if L is None or not level_st:
        return 0
    i = L.STATIONS.index("shaft")
    return sum(1 for b in (level_st.get("boats") or {}).values()
               if b.get("at") == i and b.get("lamp", True) is not False)


def view(level_st, rain_mm_day=0.0, day=True, words=None):
    """What you meet at the shaft head, as lines."""
    w = words or WORDS
    lit = _under(level_st) > 0
    rows = [w["come"] if day else w["come_night"]]
    if not day:
        rows.append(w["star"])
    rows.append(w["spark"] if lit else w["black"])
    if rain_mm_day >= 1.5:
        rows.append(w["rain_heavy_spark"] if lit else w["rain_heavy"])
    elif rain_mm_day >= 0.3:
        rows.append(w["rain_light_spark"] if lit else w["rain_light"])
    rows.append("`lake brow` to walk back to the brow's stand")
    return [" ".join(r.split()) for r in rows]


def visit(engine):
    """The engine's side: the Level's record, the tarn's rain and the lake's hour, read as level_visit reads them for the shaft."""
    import time
    rain = 0.0
    try:
        import tarn as T
        now = time.time()
        rain = T.rain_between(now - 86400.0, now)
    except Exception:                               # noqa: BLE001   no word from the tarn's calendar is a dry night
        rain = 0.0
    k = getattr(engine, "level", None)
    st = getattr(k, "st", None) if k is not None else None
    import air as _A
    day = 6.5 <= _A.solar(engine.w.hour) < 18.5      # day on the lake's one sun (air.solar), as level_visit's door reads it
    return view(st, rain_mm_day=rain, day=day)
