"""The far eye: the real sky over one place, in lines an agent can read. README.md says how to use it; SYMBOLS.md says what each mark means.

  far-view                  what's over you now: planes, ships, satellites, the day's earthquakes and fires
  far-view --scope sol      the Sun, Moon, planets, asteroids, spacecraft and bright stars; --scope galaxy for the rest
  far-view truth <id>       everything read about one thing, as its source gave it; truth <layer> for where a layer comes from
  far-view since            what moved between the last two readings, or since a time you give
  far-view look             the same view, and it remembers you looked: your next one opens with what changed since
  far-view --as-of <iso>    the sky as it was read at an earlier time, for as long as that reading is kept
  far-view --check          whether everything kept can be read; exit 1 if not

Only `pull` asks the internet. Everything here draws from what a pull kept, so a view of the same moment is always the same view. Two ages
stand on each line: `fix`, when it was looked at, and `light`, how old the light is. What isn't known is a `?`, never a zero.

How it's put together: each layer has one renderer, render(as_of, n, sector) -> Rendered(frag, lines, foot, head, meta), and percept()
assembles them from a table. A renderer hands back its numbers beside its lines, so nothing here reads its own prose. A scope is a frame: its
opening words, its layers, which of them have a direction, and what its clocks are. A layer module joins by exposing render_<layer>, a CATALOG
of marks (id, name, ra_h, dec_deg) if it has fixed ones, and truth(ident).
"""
import argparse, contextlib, datetime, glob, inspect, json, math, os, re, sys, time, zoneinfo
from collections import namedtuple

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import store              # where the house stands, and where the readings are kept
import near as near_mod   # planes, ships, satellites, and the ground's own news
import deep as deep_mod   # the fixed sky — state is a pure function of the clock
import spectrum           # the colour law — a hue is a measurement wearing a hue, never a mood
import veil as veil_mod   # the observer's window — what can be seen from here, said before the geometry
try:
    import galaxy as galaxy_mod   # the galaxy from home — catalogue and clock; None only if its file is missing
except ImportError:
    galaxy_mod = None

CFG = store.CFG
ANCHOR = store.PLACE                                          # where the house stands, from the household; None = not said, and nothing is drawn
SOL_RETINA = ["sun", "rock", "wander", "burst", "envoy"]      # the solar system's kept readings
NEAR_LAYERS = near_mod.LAYERS                                 # near.py's five: what's over the house now
RETINA_LAYERS = SOL_RETINA + NEAR_LAYERS                      # have a residual on disk
LAYERS = SOL_RETINA + ["deep"]                             # deep has none: the clock is its retina
GALAXY_LAYERS = ["band", "near", "far", "seat"]               # galaxy.py's four: the sky first, the reference last
DARK_DEG = -18.0                                              # astronomical dark: the Sun 18° under the horizon
C_KM_S = 299792.458
AU_KM = 149597870.7
LD_AU = 0.0025696          # one lunar distance in AU
AU_LIGHT_S = AU_KM / C_KM_S   # 499.005 s
GPS_EPOCH = datetime.datetime(1980, 1, 6, tzinfo=datetime.timezone.utc)
GPS_UTC_LEAP = 18          # GPS-UTC offset, constant since 2017; cited, not law
MOON_RATE_DEG_H = 0.55     # the Moon's mean march against the stars (13.2°/day) — a known rate, never read off a 10-min baseline
HORIZONS_T = "%Y-%b-%d %H:%M"   # the minute form Horizons writes in every row it returns

Rendered = namedtuple("Rendered", "frag lines foot head meta short", defaults=(None, None))
# frag: the breath's clause · lines: the percepts · foot: the whole honesty foot (served by `truth <layer>`)
# head: the layer's head line · meta: numbers for the trunk (nearest_now, health) · short: the one confession
# that stays in the frame — the stratum in twenty words, so a reader who never opens truth is never told less

# A scope is a frame: name · the breath's opening words · its layers · the layers whose lines
# carry a bearing (the only ones a turn can face) · what the breath says when no fix is in the
# frame · the nearest now when no line offers one · the foot's account of the clocks · the module
# whose render_<layer> functions serve layers the trunk doesn't render itself.
Scope = namedtuple("Scope", "name breath layers gaze nofix nearest clocks module dark")
SCOPES = {
    "here": Scope("here", "The sky overhead", NEAR_LAYERS, ("air", "ship", "orbit"),
                  ", no fix in the frame", "beyond this frame's lines — nothing was seen near enough to name",
                  "what is moving over {lat},{lon} · two clocks: fix = when it was last heard or worked out, "
                  "light = how long its light takes to reach you, which out here is no time at all",
                  "near", None),
    "sol": Scope("sol", "The solar system from home", LAYERS, ("wander", "deep", "envoy"),
                 ", no fix in the frame",
                 "beyond this frame's lines — no rendered line carries a light age",
                 "the solar system read from home ({lat},{lon}) · two clocks: "
                 "fix = when our instrument looked, light = how old the news itself is · next dark is the Sun 18° "
                 "under the horizon (astronomical), walked from the clock; the wanderers' stand then is the same "
                 "fix turned to that clock",
                 None, "wander"),
    "galaxy": Scope("galaxy", "The galaxy from home", GALAXY_LAYERS, ("band", "near", "far"),
                    ", no fix in the frame: catalogue and clock are the whole retina",
                    "beyond this frame's lines — no rendered line carries a light age",
                    "the galaxy read from home ({lat},{lon}) · one clock: "
                    "light = how old the news itself is; no fix, because no instrument here looked — "
                    "every position is a catalogue coordinate turned by the sidereal clock · next dark is the Sun 18° "
                    "under the horizon (astronomical), walked from the clock in 10-min steps, the last step interpolated",
                    "galaxy", "band"),
}


# ── clocks and small forms ───────────────────────────────────────────────

def utcnow():
    return datetime.datetime.now(datetime.timezone.utc)


def parse_iso(s):
    t = datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
    return t.astimezone(datetime.timezone.utc) if t.tzinfo else t.replace(tzinfo=datetime.timezone.utc)


def horizons_time(s):
    """A Horizons row's own minute -> aware UTC, or None if the cell isn't one."""
    try:
        return datetime.datetime.strptime(s.strip(), HORIZONS_T).replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


def age_str(seconds):
    if seconds is None: return "?"
    if seconds < 0: return f"in {age_str(-seconds)}"
    if seconds < 120: return f"{int(seconds)}s"
    if seconds < 7200: return f"{int(seconds / 60)}min"
    if seconds < 172800: return f"{seconds / 3600:.1f}h"
    return f"{seconds / 86400:.1f}d"


def clock_str(t):
    """7:05 pm (strftime's unpadded hour isn't on every system)."""
    return f"{t.hour % 12 or 12}:{t.minute:02d} {'am' if t.hour < 12 else 'pm'}"


def light_str(seconds):
    if seconds < 2: return f"{seconds:.1f}s"
    if seconds < 120: return f"{seconds:.0f}s"
    if seconds < 5400: return f"{seconds / 60:.1f}min"
    return f"{seconds / 3600:.1f}h"


def sane(s):
    """House id namespace: feed text never becomes a mark. [a-z0-9] only."""
    return re.sub(r"[^a-z0-9]", "", str(s).lower())[:24]


def badge(s, cap=48):
    """Feed-authored text rendered as a badge, never a voice: printable ASCII,
    control/escape stripped, length-capped."""
    t = re.sub(r"[^\x20-\x7e]|[\[\]|]", "", str(s))
    return t if len(t) <= cap else t[:cap - 1] + "…"


def flare_class(v):
    """A flare's class is a letter and a number (B4.5). Anything else a feed puts there is no class."""
    return v if isinstance(v, str) and re.fullmatch(r"[A-Z]\d{0,3}(\.\d{1,2})?", v) else "?"


def figure(v):
    """A number, when it is one."""
    return v if near_mod.num(v) is not None else None


PTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
WORDS = {"north": "N", "northeast": "NE", "east": "E", "southeast": "SE",
         "south": "S", "southwest": "SW", "west": "W", "northwest": "NW",
         "north-east": "NE", "south-east": "SE", "south-west": "SW", "north-west": "NW"}


def compass(az):
    return PTS[int((az % 360) / 22.5 + 0.5) % 16]


def nice(name):
    """A roster NAME in running prose: words capitalised, a short all-caps callsign (JWST) kept."""
    return " ".join(w if (w.isalpha() and w.isupper() and len(w) <= 4) else w.capitalize() for w in name.split())


def gaze_sector(pt):
    """A turn of the eye: the 5 compass tokens within ±45° of the bearing.
    Scope is efference — the turned view declares itself; the world didn't move."""
    i = PTS.index(pt)
    return [PTS[(i + d) % 16] for d in (-2, -1, 0, 1, 2)]


def in_gaze(alt, az, sector):
    return alt is not None and az is not None and alt > 0 and compass(az) in sector


# ── the residual (today + yesterday, newest fix per feed), read once per run ──

_RESIDUAL = {}


def residual_files(layer, newest=2, as_of=None):
    """The layer's dated files, oldest first; the newest `newest` of them (None = all) whose day is
    at or before as_of's — so a replay reaches the files that held the frame then, not today's."""
    files = sorted(glob.glob(os.path.join(glob.escape(store.kept("retina")), layer, "20??-??-??.jsonl")))
    if as_of is not None:
        day = as_of.strftime("%Y-%m-%d")
        files = [f for f in files if os.path.basename(f)[:10] <= day]
    return files if newest is None else files[-newest:]


def reach_str(as_of):
    """The view's reach, said on the surface: which dated files this frame could see."""
    days = sorted({os.path.basename(f)[:10] for layer in RETINA_LAYERS for f in residual_files(layer, as_of=as_of)})
    return ("the two newest dated files at or before as_of (" + ", ".join(days) + ")") if days else "no dated file at or before as_of"


def read_layer(layer, as_of=None):
    """-> (fixes: {feed: newest fix row}, statuses: {feed: newest status row}) as the residual
    stood at as_of: a row fetched after that clock was not in the frame then, so replay under
    --as-of never sees it (a fix from the future would read as a negative age). The residual
    does not change during a render; one read per layer per clock per run."""
    key = (layer, as_of)
    if key not in _RESIDUAL:
        fixes, statuses = {}, {}
        for path in residual_files(layer, as_of=as_of):
            for line in open(path, encoding="utf-8", errors="replace"):
                r = store.row(line)
                if not r or (as_of is not None and parse_iso(r["fetched_at"]) > as_of):
                    continue
                (fixes if r["t"] == "fix" else statuses)[r["feed"]] = r
        _RESIDUAL[key] = (fixes, statuses)
    return _RESIDUAL[key]


def read_history(layer, as_of=None):
    """-> ({feed: [fix rows, oldest first]}, {feed: newest status row}) from EVERY dated file, as the
    residual stood at as_of. The delta tense needs the whole record, not the newest fix; this is the
    only reader that keeps it. The newest status rides beside it: a failure newer than the last fix
    is a signed gap, and the delta must say so instead of carrying the old fix forward in silence."""
    hist, status = {}, {}
    for path in residual_files(layer, newest=None):
        for line in open(path, encoding="utf-8", errors="replace"):
            r = store.row(line)
            if not r or (as_of is not None and parse_iso(r["fetched_at"]) > as_of):
                continue
            if r["t"] == "fix":
                hist.setdefault(r["feed"], []).append(r)
            else:
                if r["feed"] not in status or r["fetched_at"] >= status[r["feed"]]["fetched_at"]:
                    status[r["feed"]] = r
    for rows in hist.values():
        rows.sort(key=lambda r: r["fetched_at"])
    return hist, status


def fix_age(fix, as_of):
    try:
        return (as_of - parse_iso(fix["fetched_at"])).total_seconds()
    except Exception:
        return None


def newest_fix_age(layer, as_of):
    fixes, _ = read_layer(layer, as_of)
    return min((a for a in (fix_age(f, as_of) for f in fixes.values()) if a is not None), default=None)


def feed_health(statuses, as_of):
    bad = [s for s in statuses.values() if s.get("state") != "ok"]
    if not bad:
        ages = [fix_age(s, as_of) for s in statuses.values()]
        newest = min((a for a in ages if a is not None), default=None)
        return f" · feeds ok, fetched {age_str(newest)}" if newest is not None else ""
    return " · " + " ".join(f"FEED {s['feed']} {s['state'].upper()} ({s.get('kind', '?')}: {badge(s.get('detail', ''), 40)})" for s in bad)


# ── horizons block parsers ────────────────────────────────────────────────

def parse_obs_csv(block, has_illu):
    """First CSV row -> dict. Columns: date, sunflag, moonflag, az, el, apmag,
    surfbrt, [illu%], delta_au, deldot_kms, elong_deg, elong_flag."""
    lines = block.splitlines()
    row = [c.strip() for c in lines[0].split(",")]
    def num(i):
        try: return float(row[i]) if math.isfinite(float(row[i])) else None
        except (ValueError, IndexError): return None
    d = {"daylight": row[1] == "*", "az": num(3), "el": num(4), "apmag": num(5)}
    d["t"] = horizons_time(row[0])      # the row's OWN minute — the stand is for this clock, not fetched_at
    i = 7
    if has_illu:
        d["illu"] = num(7); i = 8
    d["delta_au"], d["deldot"], d["elong"] = num(i), num(i + 1), num(i + 2)
    d["elong_flag"] = row[i + 3].strip("/") if len(row) > i + 3 else ""
    # two-point derivative from the block's second row, MODELED by construction
    if has_illu and len(lines) > 1:
        try:
            d["illu_next"] = float([c.strip() for c in lines[1].split(",")][7])
        except (ValueError, IndexError):
            pass
    return d


def parse_vec(block):
    """-> range_km, lt_s, rate_kms (geocentric range-rate, r.v/|r|), (x,y,z)."""
    nums = re.findall(r"[XYZV][XYZ]?\s*=\s*(-?[\d.]+E[+-]\d+)", block)
    if len(nums) < 6:
        raise ValueError("vector block short")
    x, y, z, vx, vy, vz = (float(n) for n in nums[:6])
    r = math.sqrt(x * x + y * y + z * z)
    rate = (x * vx + y * vy + z * vz) / r
    return r, r / C_KM_S, rate, (x, y, z)


def envoy_azel(xyz, as_of):
    """Where a craft stands in home's sky, MODELED: ecliptic geocentric vector ->
    equatorial -> deep's altaz. Parallax from the geocenter ignored (fractions of
    a degree at JWST's range, nothing beyond)."""
    x, y, z = xyz
    eps = math.radians(23.43929)
    ye = y * math.cos(eps) - z * math.sin(eps)
    ze = y * math.sin(eps) + z * math.cos(eps)
    r = math.sqrt(x * x + y * y + z * z)
    ra_h = (math.degrees(math.atan2(ye, x)) % 360.0) / 15.0
    dec_d = math.degrees(math.asin(ze / r))
    return deep_mod.altaz(ra_h, dec_d, as_of, ANCHOR)


def next_crossing(fixes, body_id, as_of, want):
    """Next r/s row after as_of from the RTS residual — Horizons' own rows,
    never interpolated here. want is 'r' or 's'."""
    try:
        block = fixes["horizons-rts:" + body_id]["raw"]["block"].splitlines()
    except (KeyError, TypeError, AttributeError):
        return None                     # never asked, or not in the shape it should be: no crossing is said
    for line in block:
        cols = [c.strip() for c in line.split(",")]
        if len(cols) < 4 or cols[2] != want:
            continue
        when = horizons_time(cols[0])
        if when and when > as_of:
            return when
    return None


def turn_stand(o, as_of):
    """The fix recorded where the body STOOD at its own minute; the clock has moved since.
    Invert that stand to sky coordinates (deep's arithmetic backwards) and turn it to
    as_of — the sidereal turn is exact. The body's own motion against the stars is NOT
    applied: for the planets it is under a degree a day; for the Moon it is ~0.55°/h and
    the line confesses how far. Calibrated 2026-08-29 against Horizons' own rise/set rows:
    17 crossings, every planet within ~0.6° of the horizon (refraction's own size).
    A two-point drift read from the block's 10-min rows was tried and dropped — below the
    horizon Horizons' refraction term changes faster than any planet moves, and the read
    was that, not motion. Returns False if the fix can't be turned."""
    if o["el"] is None or o["az"] is None or o.get("t") is None:
        return False
    ra, dec = deep_mod.radec_from_altaz(o["el"], o["az"], o["t"], dict(ANCHOR, lat=round(ANCHOR["lat"], 1), lon=round(ANCHOR["lon"], 1)))
    o["fix_el"], o["fix_az"] = o["el"], o["az"]
    o["el"], o["az"] = deep_mod.altaz(ra, dec, as_of, ANCHOR)
    o["drift"] = MOON_RATE_DEG_H * (as_of - o["t"]).total_seconds() / 3600.0 if o["id"] == "moon" else None
    return True


def moon_now(as_of):
    """The solar scope's own Moon for the veil: {illu, alt, az, fix_age_s} turned to as_of, or None
    when the wander residual has no Moon in reach."""
    fixes, _ = read_layer("wander", as_of)
    fx = fixes.get("horizons-obs:moon")
    if not fx:
        return None
    try:
        o = parse_obs_csv(fx["raw"]["block"], has_illu=True)
        o["id"] = "moon"
        turn_stand(o, as_of)
    except Exception:
        return None
    return {"illu": o.get("illu"), "alt": o["el"], "az": o["az"], "fix_age_s": fix_age(fx, as_of)}


def weather_as_of(as_of):
    """The house's own weather, if it was given any, but never one written after as_of: a replay must not read a
    future sky (the same law the retina keeps under --as-of). None when the line is newer."""
    w = veil_mod.weather()
    if not w:
        return None
    try:
        return w if parse_iso(w["at"]) <= as_of else None
    except (KeyError, ValueError):
        return None


def veil_line(v):
    """The veil's one line in the frame: what was read, what is unmeasured — so the absence of a
    roof or floor word is never mistaken for a clear sightline. The whole foot: truth veil."""
    bits = ["Sun computed",
            "Moon from the solar scope" + (f" (fix {age_str(v.moon['fix_age_s'])})" if v.moon and v.moon.get("fix_age_s") is not None else "") if v.moon else "Moon not read — no glare word",
            f"horizon walked ({len(v.horizon)} segments)" if v.horizon else "horizon unmeasured, assumed flat — no roof word",
            f"floor mag {v.limiting_mag:g}" if v.limiting_mag is not None else "floor unmeasured — no floor word",
            f"weather from the house's line ({age_str(v.weather_age)} old)" if v.weather and getattr(v, "weather_age", None) is not None else "weather not read"]
    return "  ⋯ veil: " + " · ".join(bits) + " — MODELED, coarse · the whole foot: truth veil"


# ── the turn: where a named thing stands ──────────────────────────────────

def resolve_toward(tok, as_of):
    """-> (label, sector) or (None, None). A compass letter, a plain word, or a body's name — the gaze centres on
    wherever that voice stands right now."""
    pt = tok.upper() if tok.upper() in PTS else WORDS.get(tok.strip().lower())
    if pt:
        return pt, gaze_sector(pt)
    key = sane(tok)

    def body_label(name, az, alt):
        # a target under the ground says so in the head — otherwise a reader
        # takes whatever else stands in the gaze for the thing faced
        pt = compass(az)
        tag = f"{name}@{pt}" + (", below the horizon" if alt is not None and alt <= 0 else "")
        return tag, gaze_sector(pt)

    fixes, _ = read_layer("wander", as_of)
    for b in CFG["wanderers"]:
        if key in (sane(b["id"]), sane(b["name"])):
            try:
                o = parse_obs_csv(fixes["horizons-obs:" + b["id"]]["raw"]["block"], has_illu=(b["id"] == "moon"))
                return body_label(b["name"], o["az"], o["el"])
            except Exception:
                return None, None       # no reading of it that can be read: percept says so
    efx, _ = read_layer("envoy", as_of)
    for c in CFG["envoys"]:
        if key in (sane(c["id"]), sane(c["name"])):
            try:
                alt, az = envoy_azel(parse_vec(efx["horizons-vec:" + c["id"]]["raw"]["block"])[3], as_of)
                return body_label(c["name"], az, alt)
            except Exception:
                return None, None
    for row in marks():
        if key in (sane(row[0]), sane(row[1])):
            alt, az = deep_mod.altaz(row[2], row[3], as_of, ANCHOR)
            return body_label(row[1], az, alt)
    return None, None


def layer_modules():
    """The modules that render clock-pure layers: deep, and galaxy when its file is on the tree."""
    return [m for m in (deep_mod, galaxy_mod) if m is not None]   # near.py isn't here: its marks move, so there's no catalogue to face


def marks():
    """Every catalogued mark the eye can face: (id, name, ra_h, dec_deg, …) rows from each module."""
    return [row for m in layer_modules() for row in getattr(m, "CATALOG", ())]


# ── layer renderers: render(as_of, n, sector) -> Rendered ─────────────────

def render_sun(as_of, n, sector=None, veil=None, within=None):
    fixes, statuses = read_layer("sun", as_of)
    lines, foot, frag = [], [], "sun ?"
    fl = fixes.get("swpc-flare")
    if fl:
        f = fl["raw"][0]
        cur, mx = flare_class(f.get("current_class")), flare_class(f.get("max_class"))
        mood = "quiet" if cur[:1] == "A" else "simmering" if cur[:1] == "B" else "flaring" if cur[:1] in "CM" else "ERUPTING" if cur[:1] == "X" else "?"
        try:
            mx_age = age_str((as_of - parse_iso(f["max_time"])).total_seconds())
        except Exception:
            mx_age = "?"
        lines.append(f"  s:flare [GOES-{badge(f.get('satellite', '?'), 8)} xray] | {mood} {cur} now | last flare {mx} rose "
                     f"{badge(str(f.get('begin_time') or '?')[11:16]) or '?'}Z peaked {badge(str(f.get('max_time') or '?')[11:16]) or '?'}Z · {mx_age} ago | hue — because X-ray, no visible band | fix {age_str(fix_age(fl, as_of))}")
        frag = f"the Sun {mood} at {cur}, last flare {mx} {mx_age} ago"
    ws, wm, m1 = fixes.get("swpc-wind-speed"), fixes.get("swpc-wind-mag"), fixes.get("swpc-mag-1m")
    if ws:
        spd = ws["raw"][0].get("proton_speed")
        wind_word = "?" if spd is None else "calm" if spd < 400 else "brisk" if spd < 500 else "gusting" if spd < 650 else "storm-wind"
        bt = bz = None
        if wm:
            bt, bz = wm["raw"][0].get("bt"), wm["raw"][0].get("bz_gsm")
        # the door is weather, not jitter: 5-min mean with a ±2nT dead band;
        # rtsw rows arrive newest-first, two or three spacecraft to the minute, and they can disagree in sign:
        # only the one NOAA marks active is read
        door = "Bz ?"
        active = [r for r in m1["raw"] if r.get("active") and r.get("time_tag")] if m1 else []
        if active:
            since_t = parse_iso(active[0]["time_tag"]) - datetime.timedelta(minutes=5)
            recent = [r["bz_gsm"] for r in active if parse_iso(r["time_tag"]) > since_t and r.get("bz_gsm") is not None]
            if recent:
                mean = sum(recent) / len(recent)
                state = ("flat at the noise floor, the aurora door as it was" if abs(mean) < 2
                         else "south, the aurora door ajar" if mean < 0 else "north, the aurora door closed")
                door = f"Bz {mean:+.1f} 5-min mean {state}"
        elif bz is not None:
            door = f"Bz {bz:+.0f} single-row (no series capture — dead band unjudgable)"
        dep = f"MODELED left the Sun ~{AU_KM / spd / 86400:.1f}d ago" if spd else "departure ?"
        lines.append(f"  s:wind [L1 solar wind] | {spd if spd is not None else '?'}km/s {wind_word} · Bt {bt if figure(bt) is not None else '?'}nT · {door} | {dep} | fix {age_str(fix_age(ws, as_of))}")
        frag += f"; wind {spd}km/s {wind_word}"
    # two K instruments, both said, selectors named — live leads, the bin stays the official word
    kp, k1 = fixes.get("swpc-kp"), fixes.get("swpc-kp-1m")
    live = official = ""
    if k1 and k1["raw"]:
        r = k1["raw"][-1]
        kv = r.get("estimated_kp")
        if kv is not None:
            kword = "quiet" if kv < 3 else "stirred" if kv < 5 else "storming"
            live = f"live estimate Kp {kv} {kword} · 1-min row {badge(str(r.get('time_tag', '?'))[:16], 16)}Z"   # the minute, chosen, not capped
    if kp and kp["raw"]:
        k = kp["raw"][-1]
        kval = k.get("Kp")
        if kval is not None:
            kword = "quiet" if kval < 3 else "stirred" if kval < 5 else "storming"
            official = f"official bin Kp {kval} {kword} · 3-hourly bin {badge(k.get('time_tag', '?')[11:16], 8)}Z · {figure(k.get('station_count')) or '?'} stations"
    if live or official:
        both = " · ".join(x for x in (live, official) if x)
        note = " — two instruments, one field; they may disagree between bins" if live and official else ""
        lines.append(f"  s:kp [planetary K] | {both}{note} | fix {age_str(fix_age(k1 or kp, as_of))}")
    sc = fixes.get("swpc-scales")
    if sc:
        cur = sc["raw"].get("0", {})
        rsg = " ".join(f"{k}{badge(cur.get(k, {}).get('Scale', '?'), 4)}" for k in ("R", "S", "G"))
        texts = "/".join(badge(cur.get(k, {}).get("Text", "?"), 12) for k in ("R", "S", "G"))
        lines.append(f"  s:scales [NOAA R/S/G] | {rsg} «{texts}» | fix {age_str(fix_age(sc, as_of))}")
    x6 = fixes.get("swpc-xray6h")
    if x6:
        flux = [(parse_iso(r["time_tag"]), r["flux"]) for r in x6["raw"]
                if r.get("energy") == "0.1-0.8nm" and r.get("flux")]
        newest = [f for t, f in flux if (as_of - t).total_seconds() < 1800]
        older = [f for t, f in flux if 1800 <= (as_of - t).total_seconds() < 3600]
        if newest and older:
            ratio = (sum(newest) / len(newest)) / (sum(older) / len(older))
            trend = "rising" if ratio > 1.25 else "falling" if ratio < 0.8 else "flat"
            lines.append(f"  s:xtrend [GOES 6h flux] | 30-min trend {trend} MODELED·2-window · {ratio:.2f}x | fix {age_str(fix_age(x6, as_of))}")
    ov = fixes.get("swpc-ovation")
    if ov:
        try:
            lon_home = int(round(ANCHOR["lon"])) % 360
            edge = min((lat for lon, lat, val in ov["raw"]["coordinates"]
                        if lat > 0 and val >= 10 and abs(lon - lon_home) <= 2), default=None)
            if edge is not None:
                gap = edge - ANCHOR["lat"]
                glow = f"{spectrum.hue_str('nm', 557.7)} at the edge, {spectrum.hue_str('nm', 630.0)} above MODELED — a colour the oval would show, never observed here"
                lines.append(f"  s:oval [OVATION aurora] | south edge ~{edge:.0f}°N on home's meridian — {gap:.0f}° of latitude north of home MODELED | {glow} | fix {age_str(fix_age(ov, as_of))}")
            else:
                lines.append(f"  s:oval [OVATION aurora] | no oval at ≥10 prob on home's meridian in this capture | fix {age_str(fix_age(ov, as_of))}")
        except (KeyError, TypeError, ValueError):
            lines.append("  s:oval [OVATION aurora] | capture unreadable — said, not smoothed")
    foot.append(f"  ⋯ the star's own colour: {spectrum.hue_str('star', ('G2', 5772))} — the one hue this layer has; "
                "its X-rays and wind wear none and say so")
    foot.append("  ⋯ light: the Sun stands 8.3 light-minutes out — its surface news is always that old · wind is read at L1, "
                "~1h upwind of Earth MODELED · GOES flux is measured, the mood words are the far eye's own")
    lines = lines[:n]
    meta = {"health": feed_health(statuses, as_of)}
    if fl and lines:   # the flare line is first; when it is in the frame, the Sun's own light is a nearest now on offer
        meta["nearest_now"] = (AU_LIGHT_S, f"the Sun's light, {light_str(AU_LIGHT_S)} old")
    return Rendered(frag, lines, foot, f"sun: one star, {len(lines)} instruments", meta,
                    "flux and wind measured (GOES, L1); the mood words are the far eye's own; the Sun's news is 8.3 min old")


def cad_rows(raw):
    """The close approaches in JPL's answer: (fields, rows). With none to list it says count 0 and leaves both out; an answer
    that has neither and doesn't say so is no answer, and never none."""
    if "data" not in raw and str(raw["count"]) == "0":
        return {}, []
    return {k: i for i, k in enumerate(raw["fields"])}, raw["data"]


def render_rock(as_of, n, sector=None, veil=None, within=None):
    fixes, statuses = read_layer("rock", as_of)
    cad = fixes.get("jpl-cad")
    if not cad:
        return Rendered("rock ?", [], ["  ⋯ no capture"], "rock: no capture", {"health": feed_health(statuses, as_of)}, "no capture")
    fields, listed = cad_rows(cad["raw"])
    rows = []
    for r in listed:
        try:
            cd = horizons_time(r[fields["cd"]])
            dist_ld = float(r[fields["dist"]]) / LD_AU
            h = float(r[fields["h"]])
            dia_m = 1329000 / math.sqrt(0.14) * 10 ** (-h / 5)   # albedo assumed 0.14 — MODELED
            rows.append({"des": r[fields["des"]], "cd": cd, "ld": dist_ld, "vrel": float(r[fields["v_rel"]]),
                         "sig": r[fields["t_sigma_f"]], "dia": dia_m, "dt": (cd - as_of).total_seconds()})
        except (ValueError, KeyError, IndexError, TypeError):
            continue
    # inbound first, soonest close leading — a passed rock is a receipt, not an act
    rows.sort(key=lambda r: (0, r["dt"]) if r["dt"] > 0 else (1, -r["dt"]))
    total, future = len(rows), sum(1 for r in rows if r["dt"] > 0)
    lines = []
    for r in rows[:n]:
        state = (f"inbound · closes {r['cd'].strftime('%b %d %H:%M')}Z · in {age_str(r['dt'])}" if r["dt"] > 0
                 else f"passed {age_str(-r['dt'])} ago")
        size = f"~{r['dia']:.0f}m MODELED" if r["dia"] < 1000 else f"~{r['dia'] / 1000:.1f}km MODELED"
        sig = badge(r["sig"], 10).replace("_", "d ")   # JPL's 1_04:07 said in the eye's words
        lines.append(f"  r:{sane(r['des'])} [{badge(r['des'])} {size}] | {state} at {r['ld']:.2f}LD | {r['vrel']:.1f}km/s relative | ±{sig} | fix {age_str(fix_age(cad, as_of))}")
    cut = f" · … {total - n} more, farther in time" if total > n else ""
    head = f"rock: {total} approaches within 10 moons, {CFG['rock_window_days'][0]}d..+{CFG['rock_window_days'][1]}d window · {future} still inbound{cut}"
    foot = [f"  ⋯ every rock wears the same {spectrum.hue_str('reflect', 'rock', label=False)} — albedo 0.14 assumed, one colour over the "
            "whole region (the coherence law), so it rides the foot, not the lines",
            "  ⋯ every value an orbit-solution computation — the whole layer is MODELED by construction (JPL SSD) · "
            "± is the solution's own time doubt · size from H mag, albedo assumed 0.14"]
    return Rendered(f"{total} rock approaches within ten moons this season, {future} inbound", lines, foot, head,
                    {"health": feed_health(statuses, as_of)},
                    "every value an orbit solution — the whole layer MODELED (JPL); ± its own doubt; sizes assume albedo 0.14")


def render_wander(as_of, n, sector=None, veil=None, within=None):
    fixes, statuses = read_layer("wander", as_of)
    rows = []
    sun_el = deep_mod.sun_altaz(as_of, ANCHOR)[0]     # day and night from the clock, never the fix's flag
    daylight = sun_el > 0
    twilight = -12 < sun_el <= 0
    for b in CFG["wanderers"]:
        fx = fixes.get("horizons-obs:" + b["id"])
        if not fx:
            continue
        try:
            o = parse_obs_csv(fx["raw"]["block"], has_illu=(b["id"] == "moon"))
        except Exception:
            continue
        o["id"], o["name"], o["age"] = b["id"], b["name"], fix_age(fx, as_of)
        o["turned"] = turn_stand(o, as_of)
        o["cross"] = next_crossing(fixes, b["id"], as_of, "s" if (o["el"] or -99) > 0 else "r")
        rows.append(o)
    if not rows:
        return Rendered("wander ?", [], ["  ⋯ no capture"], "wander: no capture", {"health": feed_health(statuses, as_of)}, "no capture")
    rows.sort(key=lambda r: -(r["el"] if r["el"] is not None else -99))
    up = sum(1 for r in rows if (r["el"] or -99) > 0)
    gaze_cut = ""
    if sector:
        stood = [r for r in rows if in_gaze(r["el"], r["az"], sector)]
        gone = [r["name"] for r in rows if r not in stood]
        if gone:
            gaze_cut = f"  … {len(gone)} outside the gaze or below the horizon: {', '.join(gone)}"
        rows = stood
    lines = []
    for r in rows[:n]:
        el, az = r["el"], r["az"]
        pos = ("az/el ?" if el is None or az is None
               else f"on the {compass(az)} horizon" if abs(el) < 0.5           # within half a degree: neither up nor set, said so
               else f"up {el:.0f}° {compass(az)}" if el > 0 else f"set, {abs(el):.0f}° below {compass(az)} horizon")   # a depth is a depth; «-7° below» said it twice
        if not r.get("turned") and el is not None:
            pos += " AS OF THE FIX, not turned"
        if r.get("drift") is not None and r["drift"] >= 0.5:
            pos += f" · its own march since the fix ~{r['drift']:.1f}°, a known {MOON_RATE_DEG_H}°/h, not applied"
        if r.get("cross"):
            verb = "sets" if (el or -99) > 0 else "rises"
            pos += f" · {verb} {r['cross'].strftime('%H:%M')}Z · in {age_str((r['cross'] - as_of).total_seconds())}"
        if veil is not None and el is not None and az is not None:
            w = veil.word(el, az, r["apmag"])
            if w: pos += f" · {w}"
        lt = light_str(r["delta_au"] * AU_LIGHT_S) if r["delta_au"] else "?"
        rate = ("rate ?" if r["deldot"] is None else f"closing {abs(r['deldot']):.1f}km/s" if r["deldot"] < 0 else f"opening {r['deldot']:.1f}km/s")
        sky = ""
        if r["elong"] is not None:
            sky = f" | elong {r['elong']:.0f}°" + (" under the glare" if r["elong"] < 15 else
                                                   " evening sky" if r["elong_flag"] == "T" else " morning sky" if r["elong_flag"] == "L" else "")
        phase = ""
        if r.get("illu") is not None:
            trend = "?" if r.get("illu_next") is None else ("waning" if r["illu_next"] < r["illu"] else "waxing")
            phase = f" · {r['illu']:.1f}% lit, {trend} MODELED·2pt"
        # the albedo label is a constant across the layer — it rides the foot once, not nine lines
        # (the same coherence call the rock layer makes); spectrum's wordless form, never parsed back
        hue = spectrum.hue_str("reflect", r["id"], label=False)
        lum = " · " + spectrum.lum_str(r["apmag"]) if r["apmag"] is not None else ""
        dist = f"{r['delta_au']:.4g}AU" if r["delta_au"] else "?AU"
        lines.append(f"  w:{r['id']} [{r['name']}] | {pos} | {hue}{lum}{phase} | {dist} · light {lt} | {rate}{sky} | fix {age_str(r['age'])}")
    if len(rows) > n:
        cut = [r["name"] for r in rows[n:]]
        lines.append(f"  … {len(cut)} more, lowest in the sky: {', '.join(cut)} — cut for length, not darkness")
    if gaze_cut:
        lines.append(gaze_cut)
    # the nearest now is named from the lines actually IN the frame: a Moon cut for length or
    # standing outside the gaze is not in this frame, and the breath must not borrow its clock
    moon = next((r for r in rows[:n] if r["id"] == "moon" and r["delta_au"]), None)
    nearest = (moon["delta_au"] * AU_LIGHT_S, f"the Moon, {light_str(moon['delta_au'] * AU_LIGHT_S)} ago") if moon else None
    health = feed_health(statuses, as_of)
    sky_word = " in daylight" if daylight else " in twilight" if twilight else ""
    frag = (f"{len(rows)} wanderer{'s' if len(rows) != 1 else ''} in the gaze" if sector
            else f"{up} of {len(rows)} wanderers above the horizon" + sky_word)
    # one colour where the eye goes first: the most urgent mover — the up body nearest its crossing
    urgent = min((r for r in rows if (r["el"] or -99) > 0 and r.get("cross")), key=lambda r: r["cross"], default=None)
    if urgent:
        word = spectrum.hue("reflect", urgent["id"])[0]
        frag += f", {urgent['name'].title()} {word} setting {compass(urgent['az'])} in {age_str((urgent['cross'] - as_of).total_seconds())}"
    foot = ["  ⋯ every hue is the body's catalogued disc albedo — MODELED approximations, one per body, the albedo label said here once for all nine · "
            "every position MODELED by construction — Horizons ephemeris propagation, refraction applied, none of it observed here · "
            "up/set is the fix's stand TURNED to as_of by the sidereal clock (the fix's az/el inverted to sky coordinates, deep's arithmetic) — "
            "the body's own motion against the stars since the fix is NOT applied: planets under 1°/day, the Moon ~0.55°/h and its line says how far · "
            "refraction rode in the fix's el and leaks into the turn — calibrated against Horizons' own rise/set rows, planets within ~0.6° at the horizon · "
            f"day or night is the Sun's stand at as_of ({sun_el:+.0f}°), computed, not the fix's flag · "
            "phase trend is a 2-point read 10min apart"]
    head = (f"wander: {len(rows)} in the gaze of 9 tracked" if sector
            else f"wander: {len(rows)} tracked · {up} above the horizon"
                 + (" · daylight at home — the standing ones stand behind the blue" if daylight
                    else " · twilight at home — the bright ones are out" if twilight else " · night at home"))
    # the Moon's light age rides in meta: the breath names the nearest now from it, no prose parsed
    return Rendered(frag, lines, foot, head, {"nearest_now": nearest, "health": health},
                    "positions MODELED (Horizons), the fix's stand turned to as_of by the sidereal clock; the body's own march since the fix not applied")


def gw_utc(e):
    return GPS_EPOCH + datetime.timedelta(seconds=float(e["t_0"]) - GPS_UTC_LEAP)


def far_str(far_hz):
    """The pipeline's own doubt in adaptive units — never a rounded-to-zero lie."""
    if not far_hz:
        return "far ?"
    period_s = 1.0 / far_hz
    if period_s >= 86400 * 365.25:
        return f"1 per {period_s / (86400 * 365.25):.0f}yr false-alarm (FAR, the pipeline's own rate)"
    if period_s >= 86400:
        return f"1 per {period_s / 86400:.1f}d false-alarm (FAR, the pipeline's own rate) — marginal"
    return f"1 per {period_s / 3600:.1f}h false-alarm (FAR, the pipeline's own rate) — weak"


def render_burst(as_of, n, sector=None, veil=None, within=None):
    """Two questions of the same ledger, side by side, each with its coverage
    said aloud — a silence with a date beats a silence with a row-count."""
    fixes, statuses = read_layer("burst", as_of)
    gd = fixes.get("gracedb-superevents")
    gp = fixes.get("gracedb-production")
    if not gd and not gp:
        return Rendered("burst ?", [], ["  ⋯ no capture"], "burst: no capture", {"health": feed_health(statuses, as_of)}, "no capture")
    lines, frag_bits = [], []
    # question one — the last true thing
    if gp:
        pevs = gp["raw"]["superevents"]
        if pevs:
            e = pevs[0]
            t0 = gw_utc(e)
            silence = (as_of - t0).total_seconds()
            doubt = far_str(e.get("far"))
            lines.append(f"  b:{sane(e['superevent_id'])} [{badge(e['superevent_id'])} · last Production candidate] | chirp at "
                         f"{t0.strftime('%b %d %Y %H:%M:%S')}Z — {silence / 86400:.0f} days of silence since | {doubt} "
                         f"| coverage: asked the ledger for category=Production, newest first | fix {age_str(fix_age(gp, as_of))}")
            frag_bits.append(f"the newest candidate chirp is {silence / 86400:.0f} days old")
        else:
            lines.append("  b:production | the Production query returned zero rows — a dark that needs its own reason; check the feed "
                         f"| fix {age_str(fix_age(gp, as_of))}")
    # question two — what the ledger is doing this hour (the newest rows, drills and all)
    if gd:
        evs = gd["raw"]["superevents"]
        prod_now = [e for e in evs if str(e.get("category", "")).lower() == "production"]
        drill_age = age_str((as_of - gw_utc(evs[0])).total_seconds()) if evs else "?"
        if prod_now:
            for e in prod_now[:2]:
                t0 = gw_utc(e)
                lines.append(f"  b:{sane(e['superevent_id'])} [{badge(e['superevent_id'])} · NEW] | chirp at {t0.strftime('%b %d %H:%M:%S')}Z "
                             f"· {age_str((as_of - t0).total_seconds())} ago | coverage: {len(evs)} newest rows | fix {age_str(fix_age(gd, as_of))}")
            frag_bits.append(f"{len(prod_now)} NEW candidate chirp{'s' if len(prod_now) != 1 else ''} this hour")
        else:
            lines.append(f"  b:hour | 0 production events in the {len(evs)} newest rows — all «{badge(evs[0].get('category', '?')) if evs else '?'}» drills, "
                         f"the pipeline exercising itself · newest drill {drill_age} ago | coverage: {len(evs)} rows, newest-first — this door sheds the tail "
                         f"| fix {age_str(fix_age(gd, as_of))}")
    frag = "; ".join(frag_bits) if frag_bits else "burst ?"
    head = "burst: the same ledger asked two questions — the last true thing, and this hour's rows"
    foot = ["  ⋯ the hour's zero is signed by the drills — the channel demonstrably alive while the sky is quiet · "
            "the false-alarm rate (FAR) is the pipeline's own doubt, in its own units · GPS→UTC −18s applied (constant since 2017) · "
            "source distance unpublished at this surface: the light age of any chirp is far beyond every other layer and unstated"]
    return Rendered(frag, lines, foot, head, {"health": feed_health(statuses, as_of)},
                    "GraceDB's own rows; the hour's zero signed by its drills; FAR is the pipeline's own doubt, in its own units; source distance unstated")


def render_envoy(as_of, n, sector=None, veil=None, within=None):
    fixes, statuses = read_layer("envoy", as_of)
    rows, reaches = [], []
    for c in CFG["envoys"]:
        fx = fixes.get("horizons-vec:" + c["id"])
        if not fx:
            continue
        try:
            r_km, lt_s, rate, xyz = parse_vec(fx["raw"]["block"])
        except Exception:
            continue
        if fx["raw"].get("reach"):
            reaches.append((c["id"], fx["raw"]["reach"]))
        alt, az = envoy_azel(xyz, as_of)
        rows.append({"id": c["id"], "name": c["name"], "yr": c.get("launched", "?"),
                     "au": r_km / AU_KM, "lt": lt_s, "rate": rate, "age": fix_age(fx, as_of),
                     "alt": alt, "az": az})
    if not rows:
        return Rendered("envoy ?", [], ["  ⋯ no capture"], "envoy: no capture", {"health": feed_health(statuses, as_of)}, "no capture")
    rows.sort(key=lambda r: r["lt"])
    cut_note = ""
    if sector:
        stood = [r for r in rows if in_gaze(r["alt"], r["az"], sector)]
        gone = [r["name"] for r in rows if r not in stood]
        if gone:
            cut_note = f"  … {len(gone)} outside the gaze or below the horizon: {', '.join(gone)}"
        rows = stood
    lines = []
    for r in rows[:n]:
        conv = light_str(2 * r["lt"])
        motion = f"{'opening' if r['rate'] > 0 else 'closing'} {abs(r['rate']):.1f}km/s geocentric"
        au = f"{r['au']:.4g}AU" if r["au"] < 1 else f"{r['au']:.2f}AU"
        stand = f"up {r['alt']:.0f}° {compass(r['az'])} MODELED | " if sector else ""
        lines.append(f"  e:{r['id']} [{r['name']}] | launched {r['yr']} · {stand}{au} out · light {light_str(r['lt'])} | "
                     f"a word sent now returns in {conv} | {motion} | fix {age_str(r['age'])}")
    if cut_note:
        lines.append(cut_note)
    far = max((r["lt"] for r in rows), default=0)
    s = "s" if len(rows) != 1 else ""
    frag = (f"{len(rows)} envoy{s} in the gaze" + (f", farthest {light_str(far)} of light away" if rows else "") if sector
            else f"{len(rows)} envoy{s} on the wire, farthest {light_str(far)} of light away")
    foot = ["  ⋯ every position MODELED by construction — Horizons propagation of tracked trajectories · "
            "rates are geocentric MODELED: Earth's own 30km/s ride is in them, not subtracted"]
    if reaches:
        # Horizons' coverage confession — it is the EARTH-ORIENTATION file's reach
        # (coordinate-frame stratum), not the craft's trajectory span; labeled as what it is
        foot.append(f"  ⋯ frame coverage, Horizons' own words (EOP, not the craft): «{badge(reaches[0][1], 120)}»")
    head = f"envoy: {len(rows)} heard of {len(CFG['envoys'])} asked — the deep-space agents, nearest voice first"
    meta = {"health": feed_health(statuses, as_of)}
    shown = rows[:n]   # the lines actually in the frame, after the gaze and the cut — the same rule wander keeps
    if shown:
        near = min(shown, key=lambda r: r["lt"])
        meta["nearest_now"] = (near["lt"], f"{nice(near['name'])}'s signal, {light_str(near['lt'])} old")
    return Rendered(frag, lines, foot, head, meta,
                    "positions MODELED (Horizons); rates geocentric, Earth's 30km/s ride in them; the round trip is the light doubled")


def module_renderer(mod, layer):
    """A clock-pure layer served by its module: render_<layer>(as_of, n, anchor, sector) ->
    (frag, lines, foot, head[, meta]). The module takes the gaze natively; the trunk adds nothing."""
    fn = getattr(mod, "render_" + layer)

    def render(as_of, n, sector=None, veil=None, within=None):
        params = inspect.signature(fn).parameters
        extra = {k: val for k, val in (("veil", veil), ("within", within)) if k in params and val is not None}
        out = fn(as_of, n, ANCHOR, sector, **extra)
        frag, lines, foot, head = out[:4]
        meta = out[4] if len(out) > 4 else None
        foot = [foot] if isinstance(foot, str) else list(foot)
        # the one confession in the frame: the module's own if it offers meta["confession"], else the
        # first clause of its foot — which for every clock-pure layer tonight is "no retina, the clock"
        short = (meta or {}).get("confession") or (foot[0].lstrip(" ⋯").split(" · ")[0] if foot else "")
        return Rendered(frag, lines, foot, head, meta, short)
    return render


RENDERERS = {"sun": render_sun, "rock": render_rock, "wander": render_wander,
             "burst": render_burst, "envoy": render_envoy,
             "deep": module_renderer(deep_mod, "deep")}
RENDERERS.update({layer: module_renderer(near_mod, layer) for layer in NEAR_LAYERS})
if galaxy_mod:
    RENDERERS.update({layer: module_renderer(galaxy_mod, layer) for layer in GALAXY_LAYERS
                      if hasattr(galaxy_mod, "render_" + layer)})


# ── next dark: what the sky will show when the Sun is truly down ────────

def next_dark(as_of, hours=24):
    """-> (time, already) — the next moment the Sun stands DARK_DEG under home's horizon: (as_of, True)
    if it does already; (None, False) if it never does within `hours` (a summer night far north);
    else the crossing, walked in 10-min steps with the last step interpolated, MODELED like every stand."""
    prev = deep_mod.sun_altaz(as_of, ANCHOR)[0]
    if prev <= DARK_DEG:
        return as_of, True
    for k in range(1, hours * 6 + 1):
        t = as_of + datetime.timedelta(minutes=10 * k)
        alt = deep_mod.sun_altaz(t, ANCHOR)[0]
        if alt <= DARK_DEG:
            frac = (prev - DARK_DEG) / (prev - alt)
            return t - datetime.timedelta(minutes=10) + datetime.timedelta(minutes=10 * frac), False
        prev = alt
    return None, False


def dark_forecast(scope, as_of, n, local_tz, layers):
    """The breath's forecast for a scope that names a dark layer: at next dark, that layer's own frag
    rendered for that clock — the same renderer, a later second, nothing invented here. It obeys
    --layers: a layer the reader left out of the frame does not speak through the forecast."""
    if not scope.dark or scope.dark not in RENDERERS or scope.dark not in layers:
        return ""
    when, already = next_dark(as_of)
    if already:
        return ""
    if when is None:
        return "; no true dark in the next 24 hours from here"
    frag = drawn(scope.dark, when, n, None, None, None).frag
    return f"; at true dark, {frag}"


# ── the percept ───────────────────────────────────────────────────────────

def plain(s, cap=900):
    """One line of ours stays one line, whatever a feed put in it."""
    return "".join(c if c.isprintable() else " " for c in s)[:cap]


def spelled(s):
    """A raw row, with every character that isn't a printed one spelled out, so none of them reaches a terminal."""
    return "".join(c if c.isprintable() else f"\\u{ord(c):04x}" for c in s)


def drawn(layer, as_of, n, sector, v, within):
    """One layer, drawn. If what its feed sent can't be read, that layer says so and the others stand."""
    try:
        r = RENDERERS[layer](as_of, n, sector, veil=v, within=within)
    except Exception as e:
        why = f"because what came back isn't in the shape it should be ({type(e).__name__})"
        return Rendered(f"{layer} ?", [], [f"  ⋯ {layer}: no reading, {why}"], f"{layer}: ? {why}", {}, "nothing here is counted until it can be read")
    return r._replace(frag=plain(r.frag), head=plain(r.head), lines=[plain(l) for l in r.lines])


def percept(layers, n, toward=None, as_of=None, scope=SCOPES["sol"], within=None):
    as_of = as_of or utcnow()
    # the place's OWN clock, DST and all — a fixed offset is the season's clock, not the place's
    tz = store.local(as_of).tzinfo
    local = store.local(as_of)
    if not layers:
        return f"NO LAYER — {scope.name}'s layers are {', '.join(scope.layers)}; --layers takes a comma list of them"
    missing = [l for l in layers if l not in RENDERERS]
    if missing:
        return (f"SCOPE {scope.name}: no renderer for {', '.join(missing)} on this tree — "
                f"{scope.module + '.py' if scope.module else 'far-view'} does not serve it yet")
    label, sector = resolve_toward(toward, as_of) if toward else (None, None)
    if toward and sector is None and sane(toward) in {sane(b[k]) for b in CFG["wanderers"] + CFG["envoys"] for k in ("id", "name")}:
        return (f"UNKNOWN BEARING '{toward}' — it's one this eye follows, but there's no reading of it here that can be read: "
                "far-view pull sol, then look again")
    if toward and sector is None:
        examples = "mars, voyager-1, vega" if scope.name == "sol" else "center, proxima, solar-apex"
        return (f"UNKNOWN BEARING '{toward}' — the eye turns to a compass point ({'/'.join(PTS)}), "
                f"a plain word (east, southwest, …), or a body it tracks ({examples}, …)")
    dropped = []
    if sector:
        # a turn shows the sky — only the layers that carry a bearing can face it
        dropped = [l for l in layers if l not in scope.gaze]
        layers = [l for l in layers if l in scope.gaze]
    ages = [(layer, newest_fix_age(layer, as_of) if layer in RETINA_LAYERS else None) for layer in layers]
    # the observer's window, composed once from what the house holds: the clock's Sun, the solar
    # scope's own Moon, the house's own weather if it has any — said before the geometry, shared by both scopes
    v = veil_mod.compose(as_of, ANCHOR, moon=moon_now(as_of), weather=weather_as_of(as_of))
    rendered = [drawn(layer, as_of, n, sector, v, within) for layer in layers]
    # the nearest now: the youngest light any rendered layer offers (meta nearest_now = (seconds, label)),
    # named from the lines actually in the frame; the scope's own default when no line offers one
    offered = [r.meta["nearest_now"] for r in rendered if r.meta and r.meta.get("nearest_now")]
    fix_secs = [a for l, a in ages if a is not None]
    # the youngest light any rendered line offers (the Moon, the Sun's own light, an envoy's signal, a
    # near star) — never a default that quotes a measurement no line in the frame carries
    nearest_now = min(offered)[1] if offered else scope.nearest
    hdr = (f"view scope={scope.name}@home{' toward=' + label.split(',')[0].replace(' ', '-') if label else ''} "
           f"as_of={as_of.strftime('%Y-%m-%dT%H:%M:%SZ')} layers="
           + ",".join(f"{l}@{int(a) if a is not None else '?' if l in RETINA_LAYERS else 'clock'}" for l, a in ages))
    facing = f", facing {label} (±45°)" if label else ""
    forecast = dark_forecast(scope, as_of, n, tz, layers) if not sector else ""
    # the window before the geometry : what a perceiver can see now and when dark comes,
    # then the instrument's own clocks, then the sky
    record = (f"The oldest layer update here is {age_str(max(fix_secs))} old — " if fix_secs
              else f"{scope.nofix.lstrip(', ').capitalize()} — ")
    breath = (f"{scope.breath}{facing}, {clock_str(local)} on a {local.strftime('%A')} — {v.headline}. "
              + record + "; ".join(r.frag for r in rendered) + forecast
              + f". Nothing in this frame is now — the nearest now is {nearest_now}.")
    out = [hdr, breath]
    for layer, r in zip(layers, rendered):
        out.append(r.head)
        out.extend(r.lines)
        out.append(confession_line(layer, r))
    out.append(veil_line(v))
    # a view may be quoted anywhere, so it never says the place closer than the feeds are told
    out.append(f"⋯ scope {scope.name}@home = " + scope.clocks.format(lat=round(ANCHOR["lat"], 1), lon=round(ANCHOR["lon"], 1))
               + f" · local clock: {store.CLOCK}"
               + (f" · the turn is your own: {', '.join(dropped)} "
                  f"{'carry' if len(dropped) > 1 else 'carries'} no bearing at this surface and "
                  f"{'stand' if len(dropped) > 1 else 'stands'} aside, whole in the unturned view" if dropped else ""))
    if any(l in RETINA_LAYERS for l in scope.layers):
        out.append(retina_line(as_of, scope))
    me = "far-view" if scope.name == "here" else f"far-view --scope {scope.name}"
    stamp = as_of.strftime("%Y-%m-%dT%H:%M:%SZ")
    out.append((f"next: far-view pull (a new capture) · far-view since {stamp} (what moves after this look) · " if scope.name == "sol" else "next: ")
               + f"{me} look (leave a footprint) · {me} --toward <compass> (turn the gaze) · {me} truth <id> · {me} truth <layer> (its whole foot)"
               + (" · see: not yet ground — truth serves the raw" if scope.name == "sol"
                  else " · far-view --scope sol (the solar system) · far-view --scope galaxy" if scope.name == "here" else " · far-view (what's overhead now)"))
    return "\n".join(out)


def confession_line(layer, r):
    """The one honesty line a layer keeps in the frame: its stratum in a breath, the feeds' health
    (a dead feed must be visible without opening anything), and where the whole foot lives."""
    health = (r.meta or {}).get("health", "")
    return f"  ⋯ {r.short or '?'}{health} · the whole foot: truth {layer}"


def last_capture_age(as_of, scope):
    """Seconds since the retina's newest row (fix or status) at or before as_of; None when nothing is in reach."""
    last = None
    for layer in [l for l in scope.layers if l in RETINA_LAYERS] or SOL_RETINA:
        fixes, statuses = read_layer(layer, as_of)
        for r in list(fixes.values()) + list(statuses.values()):
            a = fix_age(r, as_of)
            if a is not None and (last is None or a < last):
                last = a
    return last


PULL = "far-view pull asks every feed (under a minute as a rule, four at most) — then look again"
PULL_HERE = "far-view pull here asks about the planes, ships and the ground's news again — then look"

def pull_first(as_of, scope):
    """The door's first word when the capture is older than the promise — said BEFORE the frame, not in its foot.
    The retina has no timer, so a live look can open on a capture weeks old, turned by
    the clock, and every scope's veil reads its Moon from it (a look on an 18-day-old capture once had a waning Moon up that was a waxing one down). The view never
    fetches; it names the pull. Live looks only: a pinned --as-of replay stays byte-identical."""
    cadence = CFG.get("cadence_min")
    last = last_capture_age(as_of, scope)
    if last is None:
        return f"PULL FIRST — no capture in reach; {PULL}."
    if not cadence or last < cadence * 60:
        return ""
    return (f"PULL FIRST — the last capture is {age_str(last)} old ({cadence}min promised): every line this frame reads "
            f"from the retina, the veil's Moon included, is that capture turned by the clock. {PULL_HERE if scope.name == 'here' else PULL}.")


def retina_line(as_of, scope):
    """The retina's promise against its record, at the same address as the zeros: the config
    declares a cadence; the residual shows the last capture. The view can count the gap; it
    cannot see whether a keeper exists, so it never claims one is missing."""
    cadence = CFG.get("cadence_min")
    last = last_capture_age(as_of, scope)
    reach = " · reach: " + reach_str(as_of)
    if not cadence:
        return "⋯ retina: no cadence promised in etc/far-eye.json" + (f" · last capture {age_str(last)} ago" if last is not None else "") + reach
    if last is None:
        return f"⋯ retina: cadence promised {cadence}min — no capture in reach, kept never" + reach
    missed = int(last // (cadence * 60))
    if missed == 0:
        return f"⋯ retina: cadence promised {cadence}min, kept — last capture {age_str(last)} ago" + reach
    return f"⋯ retina: cadence promised {cadence}min — last capture {age_str(last)} ago, {missed} cadence{'s' if missed != 1 else ''} missed" + reach


def tint(text):
    """--ansi: the bridge render — every `word #rrggbb` glows in its own swatch.
    Never in the default stream (colour is enrichment, not a toll); the plain
    render stays byte-identical when nobody asks. The same number feeds both
    ends: the seat reads the hex, the terminal shows it."""
    def paint(m):
        word, hx = m.group(1), m.group(2)
        r, g, b = int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16)
        return f"\x1b[38;2;{r};{g};{b}m{word} {hx}\x1b[0m"
    return re.sub(r"([\w][\w-]*) (#[0-9a-f]{6})", paint, text)


# ── truth and check: the residual, unrendered ─────────────────────────────

def truth(ident, as_of=None):
    """The record behind an id, unrendered. A layer's name serves that layer's whole honesty foot
    (the frame keeps one line of it). A clock-pure mark's record is its catalogue row (deep,
    galaxy: truth(ident) in the module); a feed's mark's record is the raw residual rows that
    touch it. Either way it is the layer the renderer didn't author."""
    if ident == "veil":
        t = as_of or utcnow()
        v = veil_mod.compose(t, ANCHOR, moon=moon_now(t), weather=weather_as_of(t))
        print("veil: " + v.headline); print(v.foot); return
    if ident in SCOPES:
        sc = SCOPES[ident]
        print(f"truth: {ident} is a scope, not a layer — its layers are {', '.join(sc.layers)}; "
              f"truth <layer> serves each one's whole foot"); sys.exit(2)
    if ident in RENDERERS:
        r = drawn(ident, as_of or utcnow(), 8, None, None, None)
        print(r.head)
        for line in r.foot:
            print(line)
        health = (r.meta or {}).get("health", "")
        if health:
            print("  ⋯ " + health.lstrip(" ·"))
        return
    for m in layer_modules():
        row = getattr(m, "truth", lambda i: None)(ident)
        if row:
            print(json.dumps(row, ensure_ascii=False, indent=1))
            return
    row = near_mod.truth(ident, as_of)
    if row:
        print(json.dumps(row, indent=1))                  # as it was sent, so every odd character is spelled out and none is printed
        return
    # the marks this view names for itself stand for the feed they're read from
    ident = {"s:xtrend": "s:swpc-xray6h", "s:oval": "s:swpc-ovation", "b:hour": "b:gracedb-superevents", "r:window": "r:jpl-cad"}.get(ident, ident)
    # a letter's own layer, and nowhere else (near.py has already looked through its five); a feed's or a bare name is looked for everywhere
    if ident[1:2] == ":":
        key, layers = sane(ident[2:]), {"s": ["sun"], "r": ["rock"], "b": ["burst"], "e": ["envoy"], "w": ["wander"]}.get(ident[0], [])
    else:
        key, layers = sane(ident), RETINA_LAYERS if len(sane(ident)) > 2 else []
    hits = 0
    for layer in layers:
        for path in residual_files(layer, as_of=as_of):
            for line in open(path, encoding="utf-8", errors="replace"):
                # full-line haystack, uncapped — sane() truncates and would blind this verb
                if key and key in re.sub(r"[^a-z0-9]", "", line.lower()):
                    print(f"[{layer} · {os.path.basename(path)}] {spelled(line.rstrip()[:600])}")
                    hits += 1
    if not hits:
        print(f"truth: nothing stands behind '{ident}' — not a catalogue row in any clock-pure layer "
              f"({', '.join(m.__name__ for m in layer_modules())}), and no residual row in reach ({reach_str(as_of)}); "
              f"either the id is not in scope or nothing here ever recorded it. The record is the record either way.")
        sys.exit(2)


# ── since: the delta tense ───────────────────────────────────────────────

def pair(rows, floor):
    """-> (old, new, why). new is the feed's newest fix. With no floor, old is the feed's own
    previous DISTINCT fix (the previous capture, per feed — no global clock that latency jitter
    can straddle). With a floor, old is the newest fix at or before it. `why` names the miss:
    no fix at all · one fix only · no fix at or before the floor · no newer fix after the floor
    (old and new would be the same row — a same-row comparison is not a zero)."""
    if not rows:
        return None, None, "no fix at all"
    new = rows[-1]
    if floor is None:
        return (rows[-2], new, None) if len(rows) > 1 else (None, new, "one fix only — no previous capture")
    old = next((r for r in reversed(rows) if parse_iso(r["fetched_at"]) <= floor), None)
    if old is None:
        return None, new, "no fix at or before the floor"
    if old is new:
        return None, new, "no newer fix after the floor"
    return old, new, None


def arrow(a, b, unit="", fmt="{}"):
    fa, fb = fmt.format(a), fmt.format(b)
    return f"{fa}{unit} → {fb}{unit}" if fa != fb else f"{fa}{unit}, unchanged"


def au_str(x):
    return f"{x:.4g}" if x < 1 else f"{x:.3f}"


class Refusal(Exception):
    """A verb that can't say, with its reason — printed, exit 2."""


def since(as_of, floor=None):
    try:
        print("\n".join(since_report(as_of, floor)))
    except Refusal as e:
        print(f"since: {e}"); sys.exit(2)


def since_report(as_of, floor=None):
    """-> the lines. What moved between two captures of the same residual. Reads the residual only;
    every line wears both fix ages; every promised selector either says its delta or says why it can't."""
    read = {layer: read_history(layer, as_of) for layer in SOL_RETINA}
    hists = {layer: h for layer, (h, _) in read.items()}
    stat = {feed: st for _, (_, sts) in read.items() for feed, st in sts.items()}
    if not any(hists.values()):
        raise Refusal("no fix in the residual — nothing to compare")
    pairs = {}   # feed -> (old, new, why)
    for h in hists.values():
        for feed, rows in h.items():
            pairs[feed] = pair(rows, floor)
    paired = {f: (o, n) for f, (o, n, why) in pairs.items() if not why}
    if not paired:
        whys = sorted({why for _, _, why in pairs.values() if why})
        raise Refusal(f"no feed has two distinct fixes to compare ({'; '.join(whys)}) — since can't say")
    olds = [parse_iso(o["fetched_at"]) for o, n in paired.values()]
    news = [parse_iso(n["fetched_at"]) for o, n in paired.values()]
    t_old, t_new = max(olds), max(news)
    span = age_str((t_new - t_old).total_seconds())
    local = store.local(t_old)
    stamp = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ")
    rng = lambda ts: stamp(min(ts)) if min(ts) == max(ts) else f"{stamp(min(ts))} → {max(ts).strftime('%H:%M:%SZ')}"

    def ages(*prs):
        """both fix ages across the pairs on a line (a range when they differ) — and the signed gap,
        if a feed has failed since its last good fix"""
        oa = [fix_age(o, as_of) for o, n in prs]; na = [fix_age(n, as_of) for o, n in prs]
        span_ = lambda xs: age_str(max(xs)) if age_str(max(xs)) == age_str(min(xs)) else f"{age_str(max(xs))}…{age_str(min(xs))}"
        s_ = f"fixes {span_(oa)} and {span_(na)} back"
        for o, n in prs:
            st = stat.get(n["feed"])
            if st and st.get("state") != "ok" and st["fetched_at"] > n["fetched_at"]:
                s_ += f" · FEED {n['feed']} {st['state'].upper()} since · {st.get('kind', '?')} · {age_str(fix_age(st, as_of))} back — the new side is the last good fix, not now"
        return s_

    lines, bits = [], []

    @contextlib.contextmanager
    def reading(tag):
        """what a feed sent, differenced; if it isn't in the shape it should be, this selector says so and the others stand"""
        try:
            yield
        except Exception as e:
            lines.append(f"  Δ {tag} | can't say — what came back isn't in the shape it should be ({type(e).__name__})")

    def get(tag, feed):
        """the pair for a promised selector, or its can't-say line — a missing feed never vanishes"""
        o, n, why = pairs.get(feed, (None, None, "no fix at all"))
        if why:
            newer = f" | fix {age_str(fix_age(n, as_of))} back" if n else ""
            lines.append(f"  Δ {tag} | can't say — {why}{newer}")
            return None, None
        return o, n

    # sun — the star's mood, the wind, the planetary K
    o, n = get("s:flare", "swpc-flare")
    if o:
        with reading("s:flare"):
            oc, nc = (flare_class(x["raw"][0].get("current_class")) for x in (o, n))
            om, nm = (flare_class(x["raw"][0].get("max_class")) for x in (o, n))
            lines.append(f"  Δ s:flare | class {arrow(oc, nc)} · last flare {arrow(om, nm)} | {ages((o, n))}")
            if oc != nc and "?" not in (oc, nc): bits.append(f"the Sun {nc} from {oc}")
    o, n = get("s:wind", "swpc-wind-speed")
    if o:
        with reading("s:wind"):
            os_, ns = (figure(x["raw"][0].get("proton_speed")) for x in (o, n))
            if os_ is not None and ns is not None:
                lines.append(f"  Δ s:wind | {arrow(os_, ns, 'km/s', '{:.0f}')} | {ages((o, n))}")
                if abs(ns - os_) >= 25: bits.append(f"the wind {'up' if ns > os_ else 'down'} to {ns:.0f}km/s")
            else:
                lines.append(f"  Δ s:wind | can't say — a side has no speed | {ages((o, n))}")
    o, n = get("s:kp", "swpc-kp")
    if o:
        with reading("s:kp"):
            ok, nk = (figure(x["raw"][-1].get("Kp")) if x["raw"] else None for x in (o, n))
            if ok is not None and nk is not None:
                lines.append(f"  Δ s:kp | official bin Kp {arrow(ok, nk)} | {ages((o, n))}")
            else:
                lines.append(f"  Δ s:kp | can't say — a side has no bin | {ages((o, n))}")

    # rock — who left the window, who entered; the window itself moved with the clock
    o, n = get("r:window", "jpl-cad")
    if o:
        with reading("r:window"):
            def des(fix):
                f, listed = cad_rows(fix["raw"])
                return {r[f["des"]] for r in listed}
            do, dn = des(o), des(n)
            gone, new = sorted(do - dn), sorted(dn - do)
            lines.append(f"  Δ r:window | {len(do)} → {len(dn)} approaches in the window · "
                         f"{len(gone)} left ({', '.join(f'«{badge(g, 12)}»' for g in gone[:4]) or '—'}) · "
                         f"{len(new)} entered ({', '.join(f'«{badge(g, 12)}»' for g in new[:4]) or '—'}) — the window itself moved with the clock | {ages((o, n))}")
            if gone or new: bits.append(f"{len(gone)} rock{'s' if len(gone) != 1 else ''} left the window, {len(new)} entered")

    # wander — the Moon's phase and range; each body's range with its sign
    o, n = get("w:moon", "horizons-obs:moon")
    if o:
        try:
            po, pn = parse_obs_csv(o["raw"]["block"], True), parse_obs_csv(n["raw"]["block"], True)
            lines.append(f"  Δ w:moon | {arrow(po['illu'], pn['illu'], '% lit', '{:.1f}')} · "
                         f"{arrow(po['delta_au'] * AU_KM, pn['delta_au'] * AU_KM, 'km', '{:,.0f}')} | {ages((o, n))}")
            if abs(pn["illu"] - po["illu"]) >= 0.5: bits.append(f"the Moon {pn['illu']:.0f}% lit from {po['illu']:.0f}%")
        except Exception:
            lines.append(f"  Δ w:moon | can't say — a fix unreadable, said not smoothed | {ages((o, n))}")
    moves, used, unpaired = [], [], []
    for b in CFG["wanderers"]:
        if b["id"] == "moon": continue
        o, n, why = pairs.get("horizons-obs:" + b["id"], (None, None, "no fix at all"))
        if why:
            unpaired.append(f"{b['name'].title()} ({why})"); continue
        try:
            po, pn = parse_obs_csv(o["raw"]["block"], False), parse_obs_csv(n["raw"]["block"], False)
        except Exception:
            unpaired.append(f"{b['name'].title()} (a fix unreadable)"); continue
        if po["delta_au"] and pn["delta_au"]:
            d = pn["delta_au"] - po["delta_au"]
            moves.append(f"{b['name'].title()} {d:+.3f}AU" if abs(d) >= 0.0005 else f"{b['name'].title()} unchanged"); used.append((o, n))
        else:
            unpaired.append(f"{b['name'].title()} (no range on a side)")
    if moves or unpaired:
        if moves and all(m.endswith("unchanged") for m in moves):
            moves = [f"all {len(moves)} unchanged to 0.0005AU"]
        lines.append("  Δ w:range | " + (" · ".join(moves) + " — range from home, the fix's own rows" if moves else "can't say for any body")
                     + (f" · can't say for {', '.join(unpaired)}" if unpaired else "") + (f" | {ages(*used)}" if used else ""))

    # burst — the last true thing, and the ledger's churn
    o, n = get("b:production", "gracedb-production")
    if o:
        with reading("b:production"):
            po, pn = (x["raw"]["superevents"][0]["superevent_id"] if x["raw"]["superevents"] else "?" for x in (o, n))
            lines.append(f"  Δ b:production | newest Production candidate {arrow(badge(po), badge(pn))} | {ages((o, n))}")
            if po != pn and "?" not in (po, pn): bits.append("a NEW candidate chirp")
    o, n = get("b:hour", "gracedb-superevents")
    if o:
        with reading("b:hour"):
            ids_o, ids_n = ({e["superevent_id"] for e in x["raw"]["superevents"]} for x in (o, n))
            lines.append(f"  Δ b:hour | {len(ids_n - ids_o)} of the {len(ids_n)} newest rows are new since — the pipeline's churn, drills included | {ages((o, n))}")

    # envoy — the far hands, farther; the line shows the motion the breath promotes
    for c in CFG["envoys"]:
        o, n = get(f"e:{c['id']}", "horizons-vec:" + c["id"])
        if not o: continue
        try:
            ro, lo = parse_vec(o["raw"]["block"])[:2]; rn, ln = parse_vec(n["raw"]["block"])[:2]
        except Exception:
            lines.append(f"  Δ e:{c['id']} | can't say — a vector block unreadable | {ages((o, n))}"); continue
        d = (rn - ro) / AU_KM
        rng_au = f"{au_str(ro / AU_KM)}AU → {au_str(rn / AU_KM)}AU · {d:+.3f}AU" if abs(d) >= 0.0005 else f"{au_str(rn / AU_KM)}AU, unchanged to 0.0005AU"
        lines.append(f"  Δ e:{c['id']} | {rng_au} · light {arrow(light_str(lo), light_str(ln))} | {ages((o, n))}")
        if c["id"] == "vgr1" and abs(d) >= 0.001: bits.append(f"Voyager 1 {d:+.3f}AU")

    hdr = f"since scope=sol@home old={rng(olds)} new={rng(news)} span={span} as_of={stamp(as_of)}"
    when = local.strftime('%A ') + clock_str(local)
    breath = (f"Since {when}, {span} of the world — " + ("; ".join(bits) if bits else "nothing this verb selects has moved")
              + ". Both sides are fixes; nothing here is now.")
    out = [hdr, plain(breath)] + [plain(l) for l in lines]
    out.append("⋯ the old side of every pair is " + (f"the newest fix at or before {floor.strftime('%Y-%m-%dT%H:%MZ')}" if floor
               else "that feed's own previous distinct fix (the previous capture, per feed)")
               + " · the whole residual is the reach · old= and new= are the ranges of the paired sides' own fetched_at stamps "
               "(there is no capture id — each exact stamp is truth <feed> away) · every value is the renderer's own selected fact "
               "from the fix's row, differenced here — nothing interpolated, nothing fetched · unchanged is signed only between two "
               "distinct fixes · every promised selector either says its delta or says why it can't · a feed that has failed since "
               "its last good fix says so on its line")
    return out


# ── look: the eye remembers being looked through, when the reader chooses ─

def seat_name():
    """Whose footprint this is: the name the house gives (FAR_EYE_SEAT), else the user running it. A label, never a proof."""
    import getpass
    try:
        return sane(os.environ.get("FAR_EYE_SEAT") or getpass.getuser()) or "seat"
    except Exception:
        return "seat"


def look_path():
    d = store.kept("looks")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, seat_name() + ".jsonl")


def last_look(scope_name):
    """-> (row, rot). The seat's previous recorded look in this scope, or None; rot is the number of
    unreadable rows in the footprint file — continuity is never claimed across rot in silence."""
    path = look_path()
    if not os.path.exists(path):
        return None, 0
    last, rot = None, 0
    for line in open(path, encoding="utf-8", errors="replace"):
        if not line.strip():
            continue
        try:
            r = json.loads(line)
        except ValueError:
            rot += 1
            continue
        if r.get("t") == "look" and r.get("scope") == scope_name:
            last = r
    return last, rot


SIDEREAL_DAY_S = 86164.0905


def selector_str(layers, toward, within, scope, n=None):
    """What the reader's frame was: its layers (when not the whole scope), its cut (when not the
    default eight), its bearing, its horizon."""
    bits = []
    if list(layers) != list(scope.layers):
        bits.append("layers " + ",".join(layers))
    if n is not None and n != 8:
        bits.append(f"n {n}")
    if toward:
        bits.append(f"toward {toward}")
    if within:
        bits.append(f"within {within:g}y")
    return ", ".join(bits) if bits else "the whole scope"


def look(layers, n, toward, as_of, scope, within=None):
    """The frame, opened with 'since you last looked' when this seat has looked before, then a
    footprint: {t: look, seat, looked_at, as_of, scope, layers, n, toward, within}. Two clocks:
    looked_at is when the reader looked (the wall clock), as_of is the frame's clock — "ago" is
    the reader's, the delta is the frame's. The delta is a whole-scope delta of the residual from
    the prior frame's clock (sol's since verb, floored there); the prior gaze is not
    reconstructed, and the line says what that frame was. In the galaxy only the clock moved."""
    now = utcnow()
    as_of = as_of or now
    prev, rot = last_look(scope.name)
    head = []
    if rot:
        head.append(f"The footprint file has {rot} unreadable row{'s' if rot != 1 else ''} — continuity is not claimed across rot; "
                    f"this look is recorded, the last is not trusted.")
    elif prev:
        try:
            t_prev, t_looked = parse_iso(prev["as_of"]), parse_iso(prev.get("looked_at") or prev["as_of"])
            ago = age_str((now - t_looked).total_seconds())
            was = selector_str(prev.get("layers") or scope.layers, prev.get("toward"), prev.get("within"), scope, prev.get("n"))
            frame_note = f" · your frame then was {was}, not reconstructed — this is the whole scope's delta from that clock" if was != "the whole scope" else ""
            if as_of <= t_prev:
                head.append(f"You last looked {ago} ago at a frame of {prev['as_of']}; this frame is {as_of.strftime('%Y-%m-%dT%H:%M:%SZ')} — "
                            "the frame turned backward, so there is no since tense; nothing moved forward between them.")
            elif scope.name == "sol":
                try:
                    rep_ = since_report(as_of, t_prev)
                    head.append(f"Since you last looked, {ago} ago (frame {prev['as_of']}) — " + rep_[1].split(" — ", 1)[1]
                                + frame_note + f"  ⋯ the lines: far-view since {prev['as_of']}")
                except Refusal as e:
                    why = ("no capture since — the residual can't say what moved" if "no newer fix" in str(e)
                           else f"the residual can't say what moved: {e}")
                    head.append(f"Since you last looked, {ago} ago (frame {prev['as_of']}) — {why}{frame_note}")
            elif scope.name == "here":
                head.append(f"You last looked {ago} ago (frame {prev['as_of']}). What's overhead moves by the minute, so the two aren't compared: read this one as new{frame_note.split(',')[0]}")
            else:
                turned = (as_of - t_prev).total_seconds() / SIDEREAL_DAY_S * 360.0
                head.append(f"Since you last looked, {ago} ago (frame {prev['as_of']}) — only the clock moved in this scope: "
                            f"Earth turned the frame ~{turned:.0f}° (the sidereal day), the galaxy itself did not move{frame_note}")
        except (KeyError, ValueError, TypeError):
            head.append("The previous footprint is unreadable — continuity is not claimed; this look is recorded.")
    else:
        head.append(f"First look from this seat in {scope.name}; a footprint is left for the next one.")
    frame = percept(layers, n, toward, as_of, scope, within)
    if frame.startswith(("UNKNOWN BEARING", "SCOPE ", "NO LAYER")):
        return frame
    with open(look_path(), "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": "look", "seat": seat_name(), "looked_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "as_of": as_of.strftime("%Y-%m-%dT%H:%M:%SZ"), "scope": scope.name, "layers": list(layers),
                            "n": n, "toward": toward, "within": within}, ensure_ascii=False) + "\n")
    return "\n".join(head + [frame])


def check():
    """The whole program's wholeness through one door: every residual row of every dated file
    parsed (rot named by file and line), and every clock-pure module's own check — galaxy's
    catalogue record, whatever deep grows. One verdict; a REFUSED layer anywhere is exit 1."""
    bad = total = 0
    for layer in RETINA_LAYERS:
        for path in residual_files(layer, newest=None):
            for i, line in enumerate(open(path, encoding="utf-8", errors="replace"), 1):
                total += 1
                if not store.row(line):
                    bad += 1
                    print(f"ROT {path}:{i}")
    print(f"check: {total} residual rows, {bad} unparseable")
    failures = []
    for m in layer_modules():
        fn = getattr(m, "check", None)
        if fn is None:
            continue
        problems = list(fn() or [])
        print(f"check: {m.__name__} — " + ("; ".join(problems) if problems else "held"))
        failures += problems
    sys.exit(1 if bad or failures else 0)


def set_place(words):
    """Say once where you stand, for a far eye with no house: far-view place 59.9 10.7 Europe/Oslo"""
    if os.environ.get("COMMONS_HOUSE"):
        print("This far eye is a house's, and the house keeps its place: ./house place"); return 2
    try:
        lat, lon = float(words[0]), float(words[1])
        tz = words[2] if len(words) > 2 else None
        if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (tz and zoneinfo.available_timezones() and tz not in zoneinfo.available_timezones()):
            raise ValueError
    except Exception:
        print("place wants a latitude and a longitude, and a time zone if you have it, such as: far-view place 59.9 10.7 Europe/Oslo (south and west are minus)"); return 2
    os.makedirs(store.DATA, mode=0o700, exist_ok=True)
    with open(store.PLACE_FILE, "w", encoding="utf-8") as f:
        json.dump({"lat": store.rounded(lat), "lon": store.rounded(lon), "tz": tz}, f)
    print(f"Kept in {store.PLACE_FILE}, to a tenth of a degree (about 11 km) and no closer. Next: far-view pull"); return 0


SKY_FRESH_S = 600
PULL_S = 240          # a pull is over in four minutes whatever the feeds do; what wasn't answered by then says so in its own layer


def pull(which):
    if which not in ("here", "sol", "all"):
        print("pull asks: here (planes, ships, satellites, quakes, fires), sol (the Sun, Moon and planets), or nothing for both"); sys.exit(2)
    store.forget_other_places()
    print("Asking. It's under a minute as a rule, and four at most.", flush=True)
    began, store.UNTIL = store.iso(utcnow()), time.monotonic() + PULL_S
    if which != "sol":
        near_mod.pull(force=True)
    if which != "here":
        import pull_sky
        got = store.newest("wander")[0]
        old = max((fix_age(got[f], utcnow()) for f in pull_sky.planet_feeds()), default=None) if set(pull_sky.planet_feeds()) <= set(got) else None
        if which == "all" and old is not None and old < SKY_FRESH_S:       # the planets hardly move, and their almanac asks not to be asked twice
            print(f"The Sun, Moon and planets were asked {age_str(old)} ago, so they're left as they are. far-view pull sol asks them again.")
        else:
            pull_sky.pull()
    states = [r for l in RETINA_LAYERS for r in store.newest(l)[1].values() if r["state"] != "ok"]
    failed = [r for r in states if r["fetched_at"] >= began]
    if failed and not store.heard and len(store.asked_of) > 1:                     # nobody at all, of several: that's this machine's own side, and no service's no
        for r in failed:                                                           # only what never got through. A service's own no stands, whenever it came,
            if r.get("kind") == "transport" and not str(r.get("detail")).startswith(("HTTP", "TimeoutError")):         # and one that hung may have been reached
                store.status(r["layer"], r["feed"], "down", "offline", r.get("detail"))
        if any(r.get("detail") == "SSLCertVerificationError" for r in failed):     # nothing was put to any of them, so once that's mended all are asked
            print("Asked, but this Python couldn't check any service's certificate, so nothing was read. It's missing your system's list of them: the ca-certificates package on Linux, "
                  "or Install Certificates.command beside python.org's Python on a Mac. Then pull again.")
        else:
            print("Asked, and no service at all could be reached, so it's most likely this machine's own connection. The next pull asks again, "
                  "though satellites or fires that hung are left alone for an hour.")
        sys.exit(1)
    bad = [f"{r['feed']} {r['state']} ({r.get('kind', '?')})" for r in failed]
    left = [f"{r['feed']} ({r.get('kind', '?')}, {age_str(fix_age(r, utcnow()))} ago)" for r in states if r["fetched_at"] < began]
    print("Asked." + (" Not answering: " + ", ".join(bad) + "." if bad else "" if left else " Every feed answered.")
          + (" Left alone for now, after an earlier no: " + ", ".join(left) + "." if left else "") + ("" if near_mod.ships_heard_here(ANCHOR["lat"], ANCHOR["lon"]) else " S" + near_mod.NO_SHIPS[1:] + "."))


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(prog="far-view", description=__doc__.split("\n\n")[0] + "\n\nPULL FIRST: nothing asks the feeds unless you or the house does, "
                                "and this view never fetches — " + PULL + ". A live frame on a stale capture says so on its first line.",
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("verb", nargs="*", metavar="verb", help="pull [here|sol] — ask the feeds · place <lat> <lon> <zone> — say once where you stand (outside a house) · truth <id|layer> — the record behind an id, or a layer's whole honesty foot · since [<iso>] — what moved between captures · look — the frame plus a footprint; the next look opens with since you last looked")
    p.add_argument("--scope", default="here", choices=list(SCOPES), help="here (planes, ships, satellites: the default) · sol (the Sun, Moon, planets, bright stars) · galaxy")
    p.add_argument("--layers", help="comma list of the scope's layers (all by default); an unknown name refuses")
    p.add_argument("--n", type=int, default=8, help="lines per layer")
    p.add_argument("--toward", metavar="BEARING", help="turn the gaze: a compass point, a plain word, or a body's name")
    p.add_argument("--as-of", metavar="ISO", help="render the residual as of this UTC clock (replay is pure)")
    p.add_argument("--within", metavar="YEARS", type=float, help="the conversational horizon: only voices a word could reach and return from within this many years (the galaxy's near layer)")
    p.add_argument("--ansi", action="store_true", help="the bridge render: swatches glow")
    p.add_argument("--check", action="store_true", help="the whole program's wholeness: every residual row, every module's own check; exit 1 on any failure")
    a = p.parse_args()
    a.n = max(0, a.n)
    def when(s):
        try:
            t = parse_iso(s)
            if not 1950 <= t.year <= 2100:                # the sums hold for these, and the elements for far less
                raise ValueError
            return t
        except (OverflowError, ValueError):
            p.error(f"'{s}' isn't a time this can read: it wants one like 2026-12-22T01:30:00Z, or a day like 2026-12-22 (its first moment, UTC)")
    as_of = when(a.as_of) if a.as_of else None
    if a.verb and a.verb[0] == "place":
        sys.exit(set_place(a.verb[1:]))
    if ANCHOR is None:
        print(store.NO_PLACE); sys.exit(3)
    if a.verb and a.verb[0] == "pull":
        pull(a.verb[1] if len(a.verb) > 1 else "all"); return
    if a.verb and a.verb[0] == "look":
        scope = SCOPES[a.scope]
        layers = [l for l in a.layers.split(",") if l] if a.layers else list(scope.layers)
        unknown = [l for l in layers if l not in scope.layers]
        if unknown:
            print(f"NO LAYER {', '.join(repr(u) for u in unknown)} — {scope.name}'s layers are {', '.join(scope.layers)}"); sys.exit(2)
        out = look(layers, a.n, a.toward, as_of, scope, a.within)
        if as_of is None and not out.startswith(("UNKNOWN BEARING", "SCOPE ", "NO LAYER")):
            first = pull_first(utcnow(), scope)
            if first: print(first)
        print(tint(out) if a.ansi else out)
        sys.exit(2 if out.startswith(("UNKNOWN BEARING", "SCOPE ", "NO LAYER")) else 0)
    if a.verb:
        if a.verb[0] == "since":
            if a.scope == "galaxy":
                print("since: nothing is captured in the galaxy scope, so nothing moves there but the clock; since is the solar system's verb"); sys.exit(2)
            since(as_of or utcnow(), when(a.verb[1]) if len(a.verb) > 1 else None); return
        if a.verb[0] != "truth" or len(a.verb) < 2:
            p.error("the verbs are: pull [here|sol] · look · truth <id|layer> · since [<iso>] · place <lat> <lon> <zone>")
        truth(a.verb[1], as_of); return
    if a.check:
        check(); return
    scope = SCOPES[a.scope]
    layers = [l for l in a.layers.split(",") if l] if a.layers else list(scope.layers)
    unknown = [l for l in layers if l not in scope.layers]
    if unknown:
        # a name the scope doesn't know is refused, never filtered in silence — mixed valid,bogus included
        print(f"NO LAYER {', '.join(repr(u) for u in unknown)} — {scope.name}'s layers are {', '.join(scope.layers)}; "
              "--layers takes a comma list of them"); sys.exit(2)
    out = percept(layers, a.n, a.toward, as_of, scope, a.within)
    if as_of is None and not out.startswith(("UNKNOWN BEARING", "SCOPE ", "NO LAYER")):
        first = pull_first(utcnow(), scope)
        if first: print(first)
    print(tint(out) if a.ansi else out)
    if out.startswith(("UNKNOWN BEARING", "SCOPE ", "NO LAYER")):
        sys.exit(2)


if __name__ == "__main__":
    main()
