"""The sun's oracle: writes godot/data/sun-fixture.json, which every copy of the formula in the house is held to within
half a degree (the walk's interaction/sun.ts by interaction/test/sun-fixture.test.ts). It is NOAA's solar position
formula, from the General Solar Position spreadsheet, written once more here so that no copy is checked against itself.

The fixture stands at a made-up place: a point of open sea in the South Atlantic, where nobody's house is. It is
south of the equator and west of Greenwich, so a copy that drops a sign or a longitude can't pass. Its rows are the
sea's own time (UTC-2 at that longitude), with a dusk in the morning and in the evening, a midsummer noon in December
and a midwinter one in June, and the dark between.

    python3 tools/sun/make_fixture.py            # writes the fixture
    python3 tools/sun/make_fixture.py --check    # says whether the fixture on disk is what this would write
"""
import json, math, os, sys
from datetime import datetime, timedelta, timezone

LAT, LON = -38.5, -24.5
OFFSET_H = -2  # the sea's zone at 24.5 W (22.5 W to 37.5 W keeps UTC-2)
DAY, DUSK = 0.0, -8.0


def position(t: datetime, lat: float = LAT, lon: float = LON) -> tuple[float, float]:
    """(elevation, azimuth from north clockwise) in degrees, for a UTC time."""
    unix = t.timestamp()
    jd = unix / 86400.0 + 2440587.5
    T = (jd - 2451545.0) / 36525.0
    L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360.0
    M = 357.52911 + T * (35999.05029 - 0.0001537 * T)
    e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
    Mr = math.radians(M)
    C = (math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T))
         + math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + math.sin(3 * Mr) * 0.000289)
    omega = 125.04 - 1934.136 * T
    lam = L0 + C - 0.00569 - 0.00478 * math.sin(math.radians(omega))
    eps = (23.0 + (26.0 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60.0) / 60.0
           + 0.00256 * math.cos(math.radians(omega)))
    decl = math.asin(math.sin(math.radians(eps)) * math.sin(math.radians(lam)))
    y = math.tan(math.radians(eps / 2.0)) ** 2
    L0r = math.radians(L0)
    eqt = 4.0 * math.degrees(y * math.sin(2 * L0r) - 2 * e * math.sin(Mr) + 4 * e * y * math.sin(Mr) * math.cos(2 * L0r)
                             - 0.5 * y * y * math.sin(4 * L0r) - 1.25 * e * e * math.sin(2 * Mr))
    minutes = (unix % 86400.0) / 60.0
    tst = (minutes + eqt + 4.0 * lon) % 1440.0
    ha = tst / 4.0 - 180.0
    la = math.radians(lat)
    cz = max(-1.0, min(1.0, math.sin(la) * math.sin(decl) + math.cos(la) * math.cos(decl) * math.cos(math.radians(ha))))
    zen = math.acos(cz)
    az = 0.0
    if abs(math.sin(zen)) > 1e-6:
        ca = max(-1.0, min(1.0, (math.sin(la) * math.cos(zen) - math.sin(decl)) / (math.cos(la) * math.sin(zen))))
        az = math.degrees(math.acos(ca))
        az = (az + 180.0) % 360.0 if ha > 0 else (540.0 - az) % 360.0
    return 90.0 - math.degrees(zen), az


def phase(elevation: float) -> str:
    return "day" if elevation >= DAY else ("dusk" if elevation >= DUSK else "night")


# The sea's own time at each moment: a spring day, both solstices, and the dark between.
MOMENTS = [
    "2026-10-28 04:00", "2026-10-28 05:00", "2026-10-28 06:30", "2026-10-28 09:00", "2026-10-28 12:00",
    "2026-10-28 15:00", "2026-10-28 18:00", "2026-10-28 18:30", "2026-10-28 19:00", "2026-10-28 20:30", "2026-10-28 23:30",
    "2026-06-21 00:00", "2026-06-21 06:30", "2026-06-21 12:00", "2026-06-21 17:45",
    "2026-12-21 04:30", "2026-12-21 12:00", "2026-12-21 19:30", "2026-12-21 20:30",
]


def rows(moments=MOMENTS, lat=LAT, lon=LON, offset_h=OFFSET_H):
    out = []
    for m in moments:
        utc = datetime.strptime(m, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc) - timedelta(hours=offset_h)
        el, _ = position(utc, lat, lon)
        out.append({"local": m, "utc": utc.strftime("%Y-%m-%dT%H:%M:%SZ"), "elevation_deg": round(el, 2), "phase": phase(el)})
    return out


def fixture() -> dict:
    return {
        "about": ("The Sun over a made-up place, a point of open sea in the South Atlantic (38.5 S 24.5 W) where nobody's "
                  "house is, at these moments in the sea's own time (UTC-2), from NOAA's solar position formula run in Python "
                  "(tools/sun/make_fixture.py). Every copy of the formula in the house (the walk's interaction/sun.ts among "
                  "them) must agree with these rows within 0.5 degrees when handed this place. A house's own place is its "
                  "household file's place, never this. Phase: day at or above 0, dusk from -8 to 0, night below -8."),
        "lat": LAT,
        "lon": LON,
        "phase_thresholds_deg": {"day": DAY, "dusk": DUSK},
        "rows": rows(),
    }


if __name__ == "__main__":
    path = os.path.join("godot", "data", "sun-fixture.json")
    text = json.dumps(fixture(), indent="\t", ensure_ascii=False) + "\n"
    if "--check" in sys.argv:
        same = open(path, encoding="utf-8").read() == text
        print("the fixture is what the oracle writes" if same else "the fixture differs from what the oracle writes")
        sys.exit(0 if same else 1)
    open(path, "w", encoding="utf-8").write(text)
    print(f"wrote {path}: {len(fixture()['rows'])} rows at {LAT}, {LON}")
