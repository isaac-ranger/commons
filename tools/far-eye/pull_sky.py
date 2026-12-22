"""Far Eye, the solar system's readings: one poll of each feed, kept as it was given. Every feed is free and wants no key.

  sun     NOAA SWPC: X-ray flares, planetary K, the solar wind, the aurora oval
  rock    JPL close approaches, ten lunar distances
  burst   GraceDB's public superevents (gravitational waves); a test event is never called production
  envoy   JPL Horizons, geocentric vectors for five far craft
  wander  JPL Horizons, the Moon and planets from the house's place (rounded), and their rise, transit and set as Horizons' own rows

The view never fetches; this never renders.
"""
import datetime, json, time, urllib.parse

from store import CFG, asked_place, failure, fetch, fix, given_up, iso, poll, prune, status, utcnow

HORIZONS = "https://ssd.jpl.nasa.gov/api/horizons.api"
POLITE_S = 1   # one question at a time, a second apart: Horizons is everyone's

SUN_FEEDS = [   # small SWPC feeds, one fix row each (ovation is the heavy one, ~1MB raw)
    ("swpc-flare",      "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json"),
    ("swpc-kp",         "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json"),
    ("swpc-wind-speed", "https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json"),
    ("swpc-wind-mag",   "https://services.swpc.noaa.gov/products/summary/solar-wind-mag-field.json"),
    ("swpc-kp-1m",      "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json"),
    ("swpc-mag-1m",     "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json"),
    ("swpc-scales",     "https://services.swpc.noaa.gov/products/noaa-scales.json"),
    ("swpc-xray6h",     "https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json"),
    ("swpc-ovation",    "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"),
]
BURST_FEEDS = [   # two questions of the same ledger, each its own feed row:
    # the newest rows whatever they are, and the last Production candidate
    ("gracedb-superevents", "https://gracedb.ligo.org/apiweb/superevents/?format=json&count=15"),
    ("gracedb-production",  "https://gracedb.ligo.org/apiweb/superevents/?format=json&count=3&query=category%3A%20production"),
]


def hz_minute(dt):
    """The minute form Horizons takes: 'YYYY-MM-DD HH:MM'."""
    return iso(dt)[:16].replace("T", " ")


# ── horizons: one caller, three questions ─────────────────────────────────

def horizons(params):
    qs = urllib.parse.urlencode({"format": "json", **params})
    body, ms = fetch(HORIZONS + "?" + qs, timeout=45)
    d = json.loads(body)
    if "result" not in d:
        raise ValueError("horizons: no result field: " + body[:150])
    return d["result"], ms


def hz_reach(result):
    """Horizons confesses its own trajectory coverage; carry the sentence."""
    for line in result.splitlines():
        if "PREDICTS->" in line or ("Trajectory" in line and "TO" in line):
            return line.strip()[:160]
    return None


def hz_block(result):
    if "$$SOE" not in result:
        raise ValueError("horizons: no $$SOE ephemeris block")
    return result.split("$$SOE")[1].split("$$EOE")[0].strip()


def poll_horizons(layer, feed, params, raw_of, **named):
    """One Horizons question -> one fix row (raw shaped by raw_of(result)) + one status row,
    then the polite pause. The same failure grammar as every other feed."""
    try:
        result, ms = horizons(params)
        raw = raw_of(result)
    except Exception as e:
        status(layer, feed, *failure(e))
    else:
        fix(layer, feed, ms, raw, **named)
        status(layer, feed, "ok")
    if not given_up(HORIZONS):
        time.sleep(POLITE_S)


def site():
    """The observer's place in Horizons' own parameters: a tenth of a degree, never closer."""
    lat, lon = asked_place()
    return {"CENTER": "'coord@399'", "COORD_TYPE": "'GEODETIC'", "SITE_COORD": f"'{lon},{lat},0'"}


def poll_envoys(now):
    """Geocentric state vectors, 10 min of them, per craft — range, light, rate, and where it stands."""
    for craft in CFG["envoys"]:
        poll_horizons("envoy", "horizons-vec:" + craft["id"], {
            "COMMAND": f"'{craft['horizons']}'", "OBJ_DATA": "'NO'", "MAKE_EPHEM": "'YES'",
            "EPHEM_TYPE": "'VECTORS'", "CENTER": "'500@399'", "VEC_TABLE": "'2'",
            "START_TIME": f"'{hz_minute(now)}'", "STOP_TIME": f"'{hz_minute(now + datetime.timedelta(minutes=10))}'",
            "STEP_SIZE": "'10m'"},
            lambda result: {"block": hz_block(result), "reach": hz_reach(result)}, craft=craft)


def poll_wanderers(now):
    """Observer az/el/mag/range/rate/elongation from home, refracted; illumination for the Moon."""
    for body in CFG["wanderers"]:
        q = "'4,9,10,20,23'" if body["id"] == "moon" else "'4,9,20,23'"
        poll_horizons("wander", "horizons-obs:" + body["id"], {
            "COMMAND": f"'{body['horizons']}'", "OBJ_DATA": "'NO'", "MAKE_EPHEM": "'YES'",
            "EPHEM_TYPE": "'OBSERVER'", **site(),
            "START_TIME": f"'{hz_minute(now)}'", "STOP_TIME": f"'{hz_minute(now + datetime.timedelta(minutes=10))}'",
            "STEP_SIZE": "'10m'", "QUANTITIES": q, "CSV_FORMAT": "'YES'", "APPARENT": "'REFRACTED'"},
            lambda result, q=q: {"block": hz_block(result), "quantities": q}, body=body)


def planet_feeds():
    """Every question the Moon and planets take. The planets have been asked when all of these have."""
    return [f"horizons-{what}:{body['id']}" for what in ("obs", "rts") for body in CFG["wanderers"]]


def poll_rts(now):
    """Rise/transit/set as Horizons' OWN rows (R_T_S_ONLY), the next 26 hours — no interpolation."""
    for body in CFG["wanderers"]:
        poll_horizons("wander", "horizons-rts:" + body["id"], {
            "COMMAND": f"'{body['horizons']}'", "OBJ_DATA": "'NO'", "MAKE_EPHEM": "'YES'",
            "EPHEM_TYPE": "'OBSERVER'", **site(),
            "START_TIME": f"'{hz_minute(now)}'", "STOP_TIME": f"'{hz_minute(now + datetime.timedelta(hours=26))}'",
            "STEP_SIZE": "'1m'", "QUANTITIES": "'4'", "R_T_S_ONLY": "'TVH'", "CSV_FORMAT": "'YES'"},
            lambda result: {"block": hz_block(result)}, body=body)


LAYERS = ["sun", "rock", "burst", "envoy", "wander"]


def pull():
    """One capture of everything: about a minute, most of it waiting politely."""
    ran = utcnow()
    poll_wanderers(ran)   # the Moon and planets first: they're what most looks are for
    poll_rts(ran)
    for feed, url in SUN_FEEDS:
        poll("sun", feed, url)
    w0, w1 = CFG["rock_window_days"]
    d0, d1 = ((ran + datetime.timedelta(days=d)).strftime("%Y-%m-%d") for d in (w0, w1))
    poll("rock", "jpl-cad",
         f"https://ssd-api.jpl.nasa.gov/cad.api?dist-max={CFG['rock_dist_max']}&date-min={d0}&date-max={d1}&sort=date")
    for feed, url in BURST_FEEDS:
        poll("burst", feed, url)
    poll_envoys(ran)
    for layer in LAYERS:
        prune(layer)
