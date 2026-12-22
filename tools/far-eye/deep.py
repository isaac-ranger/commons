"""Far Eye · the deep layer — the fixed sky, with the distance its light has come.

No retina: state here is a pure function of the clock (the sky lane's first law —
the world is alive because time passes). A twelve-object catalogue of J2000 positions,
turned by the sidereal clock over the home anchor; every line's light clock is the
distance in years, the light clock at full stretch. The galactic center rises and
sets on a schedule like any wanderer — and its news is 26,700 years old (R0, GRAVITY 2019).

The catalogue IS this layer's residual: no feed ever wrote a row for a deep mark, so
`truth(ident)` serves the catalogue row raw — every field, the kelvin the line hides,
and the catalogue's own assembled date (a static value needs its own clock).

MODELED by construction, said on the foot: precession since J2000 (~0.4° by 2026)
is not applied; refraction is not applied; horizon crossings are found by walking
the clock in 10-min steps and interpolating the last step — a computation of a
computation, never a feed's word.

Interface, in the trunk's renderer shape:
    render_deep(as_of, n=8, anchor=None, sector=None) -> (frag, lines, foot, head, meta)
        sector: the gaze — compass tokens the eye faces (the trunk's gaze_sector); a mark is in
        the gaze when it is above the horizon and its compass token is in the sector
        meta: nearest_now = (light seconds, words) from the lines actually rendered — so a frame
        with only this layer names its nearest now from a line that is really there
    truth(ident) -> dict | None   the catalogue row for 'd:sgra' / 'sgra' / 'SGR A*'
"""
import math, os, re, sys
from datetime import timedelta
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store
import spectrum                                    # SPECTRUM.md: a hue is a measurement wearing a colour

ANCHOR = store.PLACE                              # where the house stands; the view passes it too

CATALOGUE = ("typed from published values (SIMBAD; Hipparcos–Gaia distances), assembled 2026-08-29; "
             "proper motion not applied — under 0.1° since J2000 for every mark here")   # the catalogue's own clock

CATALOG = [  # id, name, RA hours (J2000), Dec deg, light-distance in years, what it is, (hue kind, value), mag
    # hue kinds are SPECTRUM.md's four sources: star (class, measured kelvin) · nm (emission line) · bv (integrated colour) · none
    ("sgra",     "SGR A*",        17.7611, -29.0078, 26_700,    "the galactic center — the black hole the whole sky turns on", ("unknown", "behind 30 magnitudes of dust — radio and infrared only"), None),   # a colour exists; this surface cannot see through the dust   # R0 8.178 kpc (GRAVITY 2019) — the same number the galaxy scope's seat wears
    ("m31",      "ANDROMEDA",      0.7123,  41.2690, 2_500_000, "M31, the nearest great galaxy",                              ("bv", 0.92), 3.4),
    ("acen",     "ALPHA CEN",     14.6600, -60.8350, 4.37,      "the nearest star system",                                    ("star", ("G2", 5790)), -0.27),
    ("sirius",   "SIRIUS",         6.7525, -16.7161, 8.6,       "the brightest star",                                         ("star", ("A1", 9940)), -1.46),
    ("vega",     "VEGA",          18.6156,  38.7837, 25,        "the summer's high star",                                     ("star", ("A0", 9600)), 0.03),
    ("arcturus", "ARCTURUS",      14.2610,  19.1824, 37,        "the spring's red giant",                                     ("star", ("K1.5", 4290)), -0.05),
    ("polaris",  "POLARIS",        2.5303,  89.2641, 433,       "the pole star, the one that does not move",                  ("star", ("F7", 6015)), 1.98),
    ("m45",      "PLEIADES",       3.7900,  24.1167, 444,       "M45, the seven sisters",                                     ("star", ("B7", 12300)), 1.6),
    ("betel",    "BETELGEUSE",     5.9195,   7.4071, 550,       "Orion's shoulder, the star that will go supernova",          ("star", ("M2", 3500)), 0.5),
    ("antares",  "ANTARES",       16.4901, -26.4320, 550,       "the Scorpion's heart",                                       ("star", ("M1.5", 3500)), 1.0),
    ("m42",      "ORION NEBULA",   5.5881,  -5.3911, 1_344,     "M42, where stars are being born",                            ("nm", (656.3, 500.7)), 4.0),
    ("m1",       "CRAB",           5.5756,  22.0145, 6_500,     "M1, the 1054 supernova's remnant",                           ("nm", (656.3,)), 8.4),
]

_PTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
def compass(az): return _PTS[int((az % 360) / 22.5 + 0.5) % 16]

def _jd(dt): return dt.timestamp() / 86400.0 + 2440587.5
def _gmst_deg(jd): return (280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360.0

def altaz(ra_h, dec_d, dt, anchor):
    lst = (_gmst_deg(_jd(dt)) + anchor["lon"]) % 360.0
    ha = math.radians((lst - ra_h * 15.0 + 540) % 360 - 180)
    dec, lat = math.radians(dec_d), math.radians(anchor["lat"])
    alt = math.asin(math.sin(dec) * math.sin(lat) + math.cos(dec) * math.cos(lat) * math.cos(ha))
    az = math.atan2(-math.sin(ha) * math.cos(dec),
                    math.sin(dec) * math.cos(lat) - math.cos(dec) * math.sin(lat) * math.cos(ha))
    return math.degrees(alt), math.degrees(az) % 360.0

def radec_from_altaz(alt_d, az_d, dt, anchor):
    """The turn run backwards: a body's sky coordinates (RA hours, Dec deg) from where it
    stood in home's sky at dt. Exact arithmetic, altaz inverted — so a retina that recorded
    only az/el at its own minute can still be turned by the clock afterwards."""
    alt, az, lat = (math.radians(v) for v in (alt_d, az_d, anchor["lat"]))
    dec = math.asin(math.sin(alt) * math.sin(lat) + math.cos(alt) * math.cos(lat) * math.cos(az))
    ha = math.atan2(-math.sin(az) * math.cos(alt),
                    math.sin(alt) * math.cos(lat) - math.cos(alt) * math.sin(lat) * math.cos(az))
    lst = (_gmst_deg(_jd(dt)) + anchor["lon"]) % 360.0
    return ((lst - math.degrees(ha)) % 360.0) / 15.0, math.degrees(dec)

def sun_altaz(dt, anchor):
    """Where the Sun stands from the clock alone — the low-precision solar ephemeris
    (USNO form, good to ~0.01° this century), MODELED; day and night decided here, never
    read off a stale flag."""
    d = _jd(dt) - 2451545.0
    g = math.radians((357.529 + 0.98560028 * d) % 360.0)
    lam = math.radians(((280.459 + 0.98564736 * d) + 1.915 * math.sin(g) + 0.020 * math.sin(2 * g)) % 360.0)
    eps = math.radians(23.439 - 0.00000036 * d)
    ra_h = (math.degrees(math.atan2(math.cos(eps) * math.sin(lam), math.cos(lam))) % 360.0) / 15.0
    dec_d = math.degrees(math.asin(math.sin(eps) * math.sin(lam)))
    return altaz(ra_h, dec_d, dt, anchor)

def crossing(ra_h, dec_d, now, anchor, rising=True, hours=24):
    """Next horizon crossing within `hours`: 10-min walk, last step interpolated. (time, az) or None."""
    prev = altaz(ra_h, dec_d, now, anchor)[0]
    for k in range(1, hours * 6 + 1):
        t = now + timedelta(minutes=10 * k)
        alt, az = altaz(ra_h, dec_d, t, anchor)
        if (rising and prev <= 0 < alt) or (not rising and prev > 0 >= alt):
            frac = -prev / (alt - prev)
            return t - timedelta(minutes=10) + timedelta(minutes=10 * frac), az
        prev = alt
    return None

def light_years(ly):
    if ly >= 1_000_000: return f"{ly/1_000_000:.1f} million years"
    if ly >= 1_000: return f"{ly:,.0f} years"
    return f"{ly:g} years"

def hue_of(hk, hv, full=False):
    """A nebula wears its lines, strongest first — "a nebula without the spectrum is not as beautiful"."""
    if hk == "nm":
        return " + ".join(spectrum.hue_str("nm", nm, full) for nm in hv)
    return spectrum.hue_str(hk, hv, full)

def stand(ra_h, dec_d, as_of, anchor):
    """Where a fixed mark stands and what it is DOING — the act, and its rank (a crossing within 2h
    outranks standing; standing outranks set; set outranks never). Shared by every fixed-sky layer."""
    alt, az = altaz(ra_h, dec_d, as_of, anchor)
    s = r = None
    if alt > 0:
        s = crossing(ra_h, dec_d, as_of, anchor, rising=False, hours=6)
        soon = s and (s[0] - as_of).total_seconds() < 7200
        # a mark that is up keeps its altitude even when it is about to set — the one number a person looking would use;
        # within half a degree there is no altitude to keep and «up 0°» is not a stand — the mark is on the horizon, said so (the declared pass, 09-03)
        where = f"on the {compass(az)} horizon" if alt < 0.5 else f"up {alt:.0f}° {compass(az)}"
        act = f"{where} · sets ~{s[0].strftime('%H:%MZ')}" if soon else where
        rank = 3 if soon else 2 + alt / 1000
        never = False
    else:
        r = crossing(ra_h, dec_d, as_of, anchor, rising=True, hours=24)
        soon = r and (r[0] - as_of).total_seconds() < 7200
        never = r is None
        act = (f"rises {compass(r[1])} ~{r[0].strftime('%H:%MZ')}" if soon
               else f"set · rises {compass(r[1])} ~{r[0].strftime('%H:%MZ')}" if r else "never rises from here")
        rank = 3 if soon else 1 if r else 0
    cross = (s[0] if alt > 0 and s else r[0] if alt <= 0 and r else None)     # when it next crosses the horizon, if the walk found it
    return {"alt": alt, "az": az, "pt": compass(az), "act": act, "rank": rank, "never": never, "cross_at": cross}

def rows(as_of, anchor=None):
    """Every catalogue object with its stand — sorted by what it is DOING (crossing within 2h first)."""
    anchor = anchor or ANCHOR
    out = []
    for oid, name, ra, dec, ly, what, (hk, hv), mag in CATALOG:
        out.append({"id": oid, "name": name, **stand(ra, dec, as_of, anchor), "ly": ly, "what": what,
                    "hue": hue_of(hk, hv), "lum": spectrum.lum_str(mag), "mag": mag})
    out.sort(key=lambda d: -d["rank"])
    return out

def line_of(d):
    return f"  d:{d['id']} [{d['name']}] | {d['act']} | {d['hue']} | {d['lum']} | light {light_years(d['ly'])} | {d['what']}"

YEAR_S = 365.25 * 86400

def render_deep(as_of, n=8, anchor=None, sector=None):
    """(frag, lines, foot, head, meta) — the trunk's renderer shape. With a sector the layer is gazed:
    only marks above the horizon whose compass token is in the sector, the rest counted."""
    R = rows(as_of, anchor)
    up = sum(1 for d in R if d["alt"] > 0)
    if sector:
        seen = [d for d in R if d["alt"] > 0 and d["pt"] in sector][:n]
        lines = [line_of(d) for d in seen]
        if len(seen) < len(R):
            lines.append(f"  … {len(R) - len(seen)} marks outside the gaze or below the horizon")
        frag = f"{len(seen)} deep mark{'' if len(seen) == 1 else 's'} in the gaze"
    else:
        seen = R[:n]
        lines = [line_of(d) for d in seen]
        rest = R[n:]
        if rest:
            lines.append("  … " + ", ".join(f"{d['name'].title()} {d['act']}" for d in rest))
        sgr = next(d for d in R if d["id"] == "sgra")
        frag = f"{up} of {len(R)} deep marks up, the galactic center {sgr['act']} with light {light_years(sgr['ly'])} old"
    head = f"deep: {len(R)} fixed marks · {up} above the horizon · light in years — the clock at full stretch"
    foot = ["  ⋯ fix — (clock) on every line: no retina, state is a pure function of the clock — J2000 catalogue positions turned by the sidereal clock over home · "
            f"catalogue {CATALOGUE} · "
            "MODELED by construction: precession since J2000 (~0.4°) and refraction not applied; crossings from a 10-min walk, last step interpolated · "
            "light is the distance its light has come — every line describes the object as it WAS · "
            "hue is a measurement wearing a colour (SPECTRUM.md): the class or the emission line is catalogued, the word and the #swatch are MODELED from its kelvin "
            f"(blackbody fit, saturation ×{spectrum.SAT_STRETCH} so the swatch agrees with the word; the kelvin itself is one `truth d:<id>` away); ✺✳*+˙. is the spark ladder over apparent magnitude, its dim rung ˙ Far Eye's proposal — and the hue is as old as the light"]
    meta = {}
    if seen:                                                    # the nearest now, from the lines actually rendered — never from a mark cut for length
        near = min(seen, key=lambda d: d["ly"])
        meta["nearest_now"] = (near["ly"] * YEAR_S, f"{near['name'].title()}'s light, {light_years(near['ly'])} old")
    return frag, lines, foot, head, meta

def truth(ident):
    """The deep layer's residual is its catalogue — serve the row raw. 'd:sgra', 'sgra' or 'SGR A*'.
    None when the id is not a deep mark (the trunk then says so, and exits 2 as for any unseen id)."""
    key = re.sub(r"[^a-z0-9]", "", ident.split(":", 1)[-1].lower())
    for oid, name, ra, dec, ly, what, (hk, hv), mag in CATALOG:
        if key and key in (oid, re.sub(r"[^a-z0-9]", "", name.lower())):
            return {"id": f"d:{oid}", "name": name, "ra_h_J2000": ra, "dec_deg_J2000": dec, "light_years": ly,
                    "what": what, "hue_kind": hk, "hue_value": hv, "hue": hue_of(hk, hv, full=True), "mag": mag,
                    "catalogue": CATALOGUE, "residual": "none — no feed wrote this row; the catalogue is the record"}
    return None

if __name__ == "__main__":
    import json
    from datetime import datetime, timezone
    if len(sys.argv) > 2 and sys.argv[1] == "truth":
        row = truth(sys.argv[2])
        print(json.dumps(row, ensure_ascii=False, indent=1) if row else f"truth: '{sys.argv[2]}' is not a deep mark")
        sys.exit(0 if row else 2)
    frag, lines, foot, head, meta = render_deep(datetime.now(timezone.utc))
    print(head); print("\n".join(lines)); print("\n".join(foot)); print("frag:", frag, "| meta:", meta)
