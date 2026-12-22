"""The near sky: what's moving over this house right now. Planes, ships and satellites, and under them the ground's own news
(earthquakes, fires seen from orbit). One scope of the far eye, in the same marks (SYMBOLS.md).

  air    aircraft within 60 nautical miles, from adsb.lol: what each plane broadcasts about itself. No key.
  ship   ships in and round Finnish waters, from Fintraffic's open feed: what each ship broadcasts about itself. No key. Everywhere else
         it's dark and says so: the one free worldwide source closed to new keys, and ends on 31 December 2026.
  orbit  satellites, from CelesTrak's elements, carried forward here (SGP4). MODELED by construction. No key.
  quake  earthquakes of the last day, from the USGS. No key.
  fire   heat seen by the VIIRS instruments, from NASA FIRMS. No key.

pull() asks the feeds. The render_ functions only read what was kept, and never the network.
"""
import csv, io, json, math, os, re, sys, time
from datetime import datetime, timedelta, timezone

import deep
import store
from store import CFG, PLACE

LAYERS = ["air", "ship", "orbit", "quake", "fire"]
NM, FT, R_E, C = 1.852, 0.0003048, 6371.0, 299792.458     # km in a nautical mile, km in a foot, km, km/s
PTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
SIZE = {"A1": "light", "A2": "small", "A3": "large", "A4": "large", "A5": "heavy", "A6": "fast", "A7": "helicopter",
        "B1": "glider", "B2": "balloon", "B3": "parachutist", "B4": "ultralight", "B6": "drone", "B7": "spacecraft"}
EMERGENCY = {"7500": "hijack", "7600": "radio failure", "7700": "emergency"}
NAV = {0: "under way", 1: "at anchor", 2: "not under command", 3: "restricted", 4: "held by her draught", 5: "moored", 6: "aground",
       7: "fishing", 8: "under sail"}
NO_SHIPS = ("ships are dark here: the open feed this uses covers Finnish waters and the seas beside them, and nothing asks about "
            "ships anywhere else")
SHIP_KEPT_S = 1800                                        # a ship not heard for half an hour is no longer drawn


def compass(az):
    return PTS[int((az % 360) / 22.5 + 0.5) % 16]


NAMELESS = "no name sent"


def said(s, cap=24):
    """What a plane, a ship or a feed wrote, made safe to print: plain characters, no marks of ours, capped."""
    t = re.sub(r"[^A-Za-z0-9 .,()/&'+-]", "", str(s or "")).strip()
    return t if len(t) <= cap else t[:cap - 1] + "…"


def lifted(name):
    """A source's name for a thing, inside a sentence of ours: it wears the source's marks, so it can never be read as our words."""
    return "one that sent no name" if name == NAMELESS else f"«{name}»"


def ident(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())[:16]


def num(v):
    try:
        return float(v) if isinstance(v, (int, float)) and math.isfinite(v) else None
    except OverflowError:                                 # a whole number too long for any reading
        return None


def each(rows):
    """The rows of a feed's list that are rows: one that isn't costs itself, and not the rest."""
    return [r for r in rows or [] if isinstance(r, dict)]


def age(s):
    if s is None: return "?"
    if s < 120: return f"{max(0, int(s))}s"
    if s < 7200: return f"{int(s / 60)}min"
    return f"{s / 3600:.1f}h" if s < 172800 else f"{s / 86400:.1f}d"


def light(km):
    s = km / C
    return f"{s * 1e6:.0f}µs" if s < 1e-3 else f"{s * 1e3:.1f}ms"


def ecef(lat, lon, h):
    a, f = 6378.137, 1 / 298.257223563
    e2, p, l = f * (2 - f), math.radians(lat), math.radians(lon)
    n = a / math.sqrt(1 - e2 * math.sin(p) ** 2)
    return (n + h) * math.cos(p) * math.cos(l), (n + h) * math.cos(p) * math.sin(l), (n * (1 - e2) + h) * math.sin(p)


def seen_from(anchor, xyz):
    """-> (altitude°, bearing°, km) of an earth-fixed point, from the house."""
    o = ecef(anchor["lat"], anchor["lon"], anchor.get("alt_km", 0))
    dx, dy, dz = (xyz[i] - o[i] for i in range(3))
    p, l = math.radians(anchor["lat"]), math.radians(anchor["lon"])
    e = -math.sin(l) * dx + math.cos(l) * dy
    n = -math.sin(p) * math.cos(l) * dx - math.sin(p) * math.sin(l) * dy + math.cos(p) * dz
    u = math.cos(p) * math.cos(l) * dx + math.cos(p) * math.sin(l) * dy + math.sin(p) * dz
    r = math.sqrt(dx * dx + dy * dy + dz * dz) or 1e-9
    return math.degrees(math.asin(max(-1, min(1, u / r)))), math.degrees(math.atan2(e, n)) % 360, r


def ground_km(a_lat, a_lon, b_lat, b_lon):
    p, q = math.radians(a_lat), math.radians(b_lat)
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b_lon - a_lon) / 2) ** 2
    return 2 * R_E * math.asin(min(1, math.sqrt(h)))


def health(states, as_of):
    bad = [r for r in states.values() if r.get("state") != "ok"]
    if bad:
        return " · " + " ".join(f"FEED {r['feed']} {r['state'].upper()} ({r.get('kind', '?')}: {said(r.get('detail'), 40)})" for r in bad)
    ages = [store.age_s(r, as_of) for r in states.values()]
    return f" · feeds ok, asked {age(min(ages))} ago" if ages else ""


def nothing(layer, states, as_of, why=None):
    """A layer with no reading: dark, with its reason, never a zero."""
    if why is None:
        why = ("the feed was asked, and hasn't given anything that could be read" if states else "nothing's been asked yet")
    h = health(states, as_of)
    return (f"{layer} ?", [], [f"  ⋯ {layer}: no reading, so no count{h}"], f"{layer}: ? because {why}",
            {"confession": "no reading here, which isn't the same as nothing there", "health": h})


# How long an answer speaks for now. After that it can't say there's nothing there, so the layer goes dark and says how old it is.
SPEAKS_S = {"ship": SHIP_KEPT_S, "quake": 4 * 3600, "fire": 4 * 3600}


def gone_quiet(layer, f, states, as_of):
    old = store.age_s(f, as_of)
    return nothing(layer, states, as_of, f"the last answer is {age(old)} old, and nobody's been heard from since") if old > SPEAKS_S[layer] else None


def frame(items, n, more):
    """The lines, cut to n, with the cut counted."""
    return [i[-1] for i in items[:n]] + ([f"  … {len(items) - n} more, {more}"] if len(items) > n else [])


# ── air ──

def render_air(as_of, n, anchor, sector=None, veil=None):
    fixes, states = store.newest("air", as_of)
    f = fixes.get("adsb.lol")
    if not f:
        return nothing("air", states, as_of)
    base, up, ground, items = store.age_s(f, as_of), 0, 0, []
    for a in each(f["raw"]["ac"]):                       # an answer without its list is no answer, and never none
        lat, lon = num(a.get("lat")), num(a.get("lon"))
        if lat is None or lon is None:
            continue
        alt = a.get("alt_baro")
        if alt == "ground":
            ground += 1
            continue
        alt = num(alt) if num(alt) is not None else num(a.get("alt_geom"))
        up += 1
        el, az, km = seen_from(anchor, ecef(lat, lon, (alt or 0) * FT))
        if sector and compass(az) not in sector:
            continue
        sq = str(a.get("squawk") or "")
        cry = EMERGENCY.get(sq) or (said(a.get("emergency")) if a.get("emergency") not in (None, "none") else None)
        name = said(a.get("flight")) or said(a.get("r")) or NAMELESS
        rate = num(a.get("baro_rate")) if num(a.get("baro_rate")) is not None else num(a.get("geom_rate"))
        climb = "climb ?" if rate is None else "level" if abs(rate) < 64 else f"{'↑' if rate > 0 else '↓'}{abs(rate):.0f}fpm"
        trk, gs = num(a.get("track")), num(a.get("gs"))
        what = " ".join(x for x in (SIZE.get(a.get("category")), f"«{said(a.get('t'))}»" if said(a.get("t")) else "",
                                    f"«{said(a.get('r'))}»" if said(a.get("r")) and said(a.get("r")) != name else "",
                                    "military" if int(num(a.get("dbFlags")) or 0) & 1 else "") if x) or "?"
        model = " MODELED" if re.search("mlat|tisb", str(a.get("type"))) else ""
        old = base + (num(a.get("seen_pos")) or 0)
        items.append((0 if cry else 1, -el, (km, name), f"  a:{ident(a.get('hex'))} [{name}{' · says ' + cry if cry else ''}] | "
                      f"{'up' if el > 0 else 'under'} {abs(el):.0f}° {compass(az)} · {km / NM:.1f}nm off{model} | "
                      f"{'height ?' if alt is None else f'{alt:.0f}ft'} {climb} | {'trk ?' if trk is None else f'trk {trk:.0f}° {compass(trk)}'} · "
                      f"{'?' if gs is None else f'{gs:.0f}'}kn | {what} | fix {age(old)} · light {light(km)}"))
    items.sort(key=lambda i: i[:2])
    h = health(states, as_of)
    near = min((i[2] for i in items), default=None)
    head = f"air: {up} in the air within {CFG['air_radius_nm']}nm, {ground} on the ground" + (f" · {len(items)} this way" if sector else "")
    meta = {"confession": "each plane's own broadcast; a plane that sends nothing isn't here; highest in your sky first", "health": h}
    if near:
        meta["nearest_now"] = (near[0] / C, f"{lifted(near[1])}, {light(near[0])} ago")
    return (f"{up} plane{'' if up == 1 else 's'} up" + (f", {lifted(items[0][2][1])} highest" if items else ""), frame(items, n, "lower in the sky"),
            [f"  ⋯ air: adsb.lol's receivers, asked about a point rounded to a tenth of a degree · heights are pressure heights, uncorrected · "
             f"«» = the registry's or the plane's own words, cleaned · MODELED = a position the network worked out{h}"], head, meta)


# ── ships ──

KIND = [(30, "fishing"), (31, "towing"), (32, "towing"), (35, "military"), (36, "sailing"), (37, "pleasure"), (50, "pilot"), (51, "rescue"),
        (52, "tug"), (55, "police")]


def ship_kind(t):
    if not isinstance(t, int): return ""
    return dict(KIND).get(t) or {4: "fast", 6: "passenger", 7: "cargo", 8: "tanker"}.get(t // 10, "")


def ships_heard_here(lat, lon):
    """Where Fintraffic's receivers reach: the Finnish coast, the Gulf of Finland, the Sea of Åland and the Gulf of Bothnia."""
    return 58.5 <= lat <= 66 and 17 <= lon <= 31


def not_a_ship(mmsi):
    """The number says what's speaking: some that broadcast on the ships' channel are a buoy, a mast or an aircraft."""
    m = str(mmsi).zfill(9)
    return "a buoy or a light" if m[:2] == "99" else "a shore station" if m[:2] == "00" else "a rescue aircraft" if m[:3] == "111" else "a distress beacon" if m[:2] == "97" else None


def render_ship(as_of, n, anchor, sector=None, veil=None):
    fixes, states = store.newest("ship", as_of)
    f = fixes.get("fintraffic")
    if not ships_heard_here(anchor["lat"], anchor["lon"]):
        return nothing("ship", {}, as_of, NO_SHIPS)
    if not f:
        return nothing("ship", states, as_of)
    if quiet := gone_quiet("ship", f, states, as_of):
        return quiet
    items = []
    for mmsi, s in f["raw"].items():
        at, lat, lon = num(s.get("at")), num(s.get("lat")), num(s.get("lon"))
        if at is None or lat is None or lon is None:
            continue
        old = as_of.timestamp() - at
        if not 0 <= old + 5 <= SHIP_KEPT_S:
            continue
        el, az, km = seen_from(anchor, ecef(lat, lon, 0))
        if sector and compass(az) not in sector:
            continue
        sog, cog = num(s.get("sog")), num(s.get("cog"))
        name, to = said(s.get("name")) or NAMELESS, said(s.get("to"))
        kind = not_a_ship(mmsi) or ship_kind(s.get("type"))
        going = NAV.get(s.get("nav"), "") if s.get("nav") != 0 or (sog or 0) > 0.5 else "stopped"
        items.append((km, name, f"  v:{ident(mmsi)} [{name}] | {km / NM:.1f}nm off {compass(az)} | {'?' if sog is None or sog > 100 else f'{sog:.1f}'}kn"
                      f"{'' if cog is None or cog >= 360 or not sog or sog < 0.5 else f' toward {compass(cog)}'}"
                      f" | {' · '.join(x for x in (kind, going, f'bound for «{to}»' if to else '') if x) or '?'}"
                      f" | fix {age(max(0, old))} · light {light(km)}"))
    items.sort(key=lambda i: i[:2])
    h = health(states, as_of)
    meta = {"confession": "each ship's own broadcast; one that sends nothing, or sails out of the receivers' reach, isn't here; nearest first", "health": h}
    if items:
        meta["nearest_now"] = (items[0][0] / C, f"{lifted(items[0][1])}, {light(items[0][0])} ago")
    return (f"{len(items)} ship{'' if len(items) == 1 else 's'} heard" + (f", {lifted(items[0][1])} nearest" if items else ""), frame(items, n, "farther off"),
            [f"  ⋯ ship: Fintraffic / digitraffic.fi, CC BY 4.0 · within {CFG['ship_radius_km']}km of a point rounded to a tenth of a degree · "
             f"names and destinations are typed by crews{h}"], f"ship: {len(items)} heard in the last half hour" + (" this way" if sector else ""), meta)


# ── satellites ──

def sats(as_of):
    """-> ([(name, id, model)], seconds since the elements were fetched, states)."""
    fixes, states = store.newest("orbit", as_of)
    sys.path.insert(0, os.path.join(store.HERE, "lib"))
    from sgp4.api import Satrec
    out, seen = [], set()
    for feed in ("gp-stations", "gp-visual"):
        lines = [l.rstrip() for l in str((fixes.get(feed) or {}).get("raw", "")).splitlines() if l.strip()]
        for i in range(0, len(lines) - 2, 3):
            if lines[i + 1][:2] == "1 " and lines[i + 2][:2] == "2 " and lines[i + 1][2:7] not in seen:
                seen.add(lines[i + 1][2:7])
                out.append((said(lines[i]), ident(lines[i + 1][2:7]), Satrec.twoline2rv(lines[i + 1], lines[i + 2])))
    # the elements' own age is when they were true, not when they were fetched: the middle one of the list
    ages = sorted(old_of(s[2], as_of) for s in out)
    return out, ages[len(ages) // 2] if ages else None, states


def sat_at(sat, when, anchor):
    """-> (altitude°, bearing°, km from you, km above the ground, lit by the Sun) or None when the elements won't carry that far."""
    from sgp4.api import jday
    jd, fr = jday(when.year, when.month, when.day, when.hour, when.minute, when.second + when.microsecond / 1e6)
    bad, r, _ = sat.sgp4(jd, fr)
    if bad:
        return None
    th = math.radians((280.46061837 + 360.98564736629 * (jd + fr - 2451545.0)) % 360)
    xyz = (math.cos(th) * r[0] + math.sin(th) * r[1], -math.sin(th) * r[0] + math.cos(th) * r[1], r[2])
    el, az, km = seen_from(anchor, xyz)
    # the Sun's direction (mean elements, a hundredth of a degree), and whether the Earth stands between
    d = jd + fr - 2451545.0
    g = math.radians(357.529 + 0.98560028 * d)
    lam = math.radians(280.459 + 0.98564736 * d + 1.915 * math.sin(g) + 0.020 * math.sin(2 * g))
    eps = math.radians(23.439)
    s = (math.cos(lam), math.cos(eps) * math.sin(lam), math.sin(eps) * math.sin(lam))
    along = sum(a * b for a, b in zip(r, s))
    off = math.sqrt(max(0, sum(a * a for a in r) - along * along))
    return el, az, km, math.sqrt(sum(a * a for a in r)) - R_E, along > 0 or off > R_E


def old_of(sat, as_of):
    return (as_of.timestamp() / 86400 + 2440587.5 - sat.jdsatepoch - sat.jdsatepochF) * 86400


def next_pass(sat, as_of, anchor, hours=24, least=15):
    """The next time it climbs past `least`°, on a half-minute walk: (rises, highest°, when highest, from, to)."""
    cur = None
    for i in range(hours * 120):
        t = as_of + timedelta(seconds=30 * i)
        p = sat_at(sat, t, anchor)
        if p is None:
            return None
        if p[0] > 0:
            if cur is None:
                cur = [t, p[0], t, p[1], p[1], i > 0, p[4]]
            if p[0] > cur[1]:
                cur[1], cur[2], cur[6] = p[0], t, p[4]
            cur[4] = p[1]
        elif cur:
            if cur[5] and cur[1] >= least:
                return cur
            cur = None
    return None


def render_orbit(as_of, n, anchor, sector=None, veil=None):
    all_, old, states = sats(as_of)
    if not all_:
        return nothing("orbit", states, as_of)
    sun = deep.sun_altaz(as_of, anchor)[0]
    dark, items, crewed = sun < -6, [], []
    for name, sid, sat in all_:
        p = sat_at(sat, as_of, anchor)
        if p and p[0] > 10 and (not sector or compass(p[1]) in sector):
            soon = sat_at(sat, as_of + timedelta(seconds=30), anchor)
            eye = "an eye could catch it" if dark and p[4] else "in the Earth's shadow" if not p[4] else "sunlit, but your sky's too bright"
            items.append((0 if dark and p[4] else 1, -p[0], (p[2], name), f"  o:{sid} [{name}] | up {p[0]:.0f}° {compass(p[1])} · "
                          f"{'climbing' if soon and soon[0] > p[0] else 'sinking'} | {p[2]:.0f}km off, {p[3]:.0f}km high | {eye} | fix {age(old_of(sat, as_of))} (elements) · light {light(p[2])}"))
        if re.match(r"ISS \(ZARYA|CSS \(TIANHE", name) and not sector:
            crewed.append((name, sid, next_pass(sat, as_of, anchor)))
    items.sort(key=lambda i: i[:2])
    lines = []
    for name, sid, c in crewed:
        if not c:
            lines.append(f"  o:{sid} [{name} · people aboard] | no pass over 15° in the next 24h")
            continue
        s = deep.sun_altaz(c[2], anchor)[0]
        eye = "an eye could catch it" if s < -6 and c[6] else "in the Earth's shadow at its highest" if not c[6] else "in daylight"
        lines.append(f"  o:{sid} [{name} · people aboard] | rises at {c[0]:%H:%MZ} · in {age((c[0] - as_of).total_seconds())} {compass(c[3])} → {compass(c[4])}, "
                     f"highest {c[1]:.0f}° at {c[2]:%H:%MZ} | {eye}")
    h = health(states, as_of)
    meta = {"confession": f"every place MODELED: the elements are {age(old)} old in the middle of the list, carried forward here; no brightness is claimed", "health": h}
    if items:
        near = min(i[2] for i in items)
        meta["nearest_now"] = (near[0] / C, f"{lifted(near[1])}, {light(near[0])} ago")
    return (f"{len(items)} of {len(all_)} bright satellites over 10°", lines + frame(items, max(1, n - len(lines)), "lower, or not lit"),
            [f"  ⋯ orbit: CelesTrak's stations and brightest lists · positions MODELED (SGP4), off by a few km for each day of the elements' age · "
             f"lit = the Sun reaches it, worked out with a plain round shadow{h}"],
            f"orbit: {len(items)} of {len(all_)} on the brightest list stand over 10°" + (" this way" if sector else "") + f" · your sky is {'dark enough for them' if dark else 'too bright for them'}", meta)


# ── the ground's news ──

def render_quake(as_of, n, anchor, sector=None, veil=None):
    fixes, states = store.newest("quake", as_of)
    f = fixes.get("usgs-day")
    if not f:
        return nothing("quake", states, as_of)
    if quiet := gone_quiet("quake", f, states, as_of):
        return quiet
    near, world = [], []
    for q in each(f["raw"]["features"]):
        p, g = q.get("properties") or {}, (q.get("geometry") or {}).get("coordinates") or []
        m, t = num(p.get("mag")), num(p.get("time"))
        if m is None or t is None or not 0 < t < 1e13 or len(g) < 3 or num(g[0]) is None or num(g[1]) is None or p.get("type") != "earthquake":
            continue
        ago = (as_of - datetime.fromtimestamp(t / 1000, timezone.utc)).total_seconds()
        if not 0 <= ago <= 86400:
            continue
        km = ground_km(anchor["lat"], anchor["lon"], g[1], g[0])
        az = seen_from(anchor, ecef(g[1], g[0], 0))[1]
        line = lambda role: (f"  q:{ident(q.get('id'))} [M{m:.1f}{role}] | {km:.0f}km off {compass(az)} · {'depth ?' if num(g[2]) is None else f'{num(g[2]):.0f}km down'} | «{said(p.get('place'), 48)}» | "
                             f"{age(ago)} ago | fix {age(store.age_s(f, as_of))}")
        world.append((-m, line(" · the day's strongest anywhere")))
        if km <= CFG["quake_radius_km"]:
            near.append((-m, line("")))
    near.sort(); world.sort()
    h = health(states, as_of)
    r = CFG["quake_radius_km"]
    return (f"{len(near)} earthquake{'' if len(near) == 1 else 's'} within {r}km today" if near else f"no earthquake listed within {r}km today",
            frame(near, n, "smaller") + ([world[0][1]] if world else []),
            [f"  ⋯ quake: the USGS list for the last 24 hours. It misses small ones far from its instruments, so none listed isn't none{h}"],
            f"quake: {len(near)} within {r}km in the last day, {len(world)} listed in the world",
            {"confession": "the USGS list; small ones far from its instruments are missed; strongest first", "health": h})


def heat_mark(lat, lon):
    return ident(f"{lat:.3f}{lon:.3f}".replace("-", "m").replace(".", ""))


def render_fire(as_of, n, anchor, sector=None, veil=None):
    fixes, states = store.newest("fire", as_of)
    f = fixes.get("firms-viirs")
    if not f:
        return nothing("fire", states, as_of)
    if quiet := gone_quiet("fire", f, states, as_of):
        return quiet
    items = []
    for d in f["raw"]:
        try:
            t = datetime.strptime(f"{d['acq_date']} {int(d['acq_time']):04d}", "%Y-%m-%d %H%M").replace(tzinfo=timezone.utc)
            lat, lon, mw = float(d["latitude"]), float(d["longitude"]), float(d["frp"] or 0)
        except (KeyError, TypeError, ValueError):
            continue                                      # one row that can't be read costs itself, and not the rest
        ago = (as_of - t).total_seconds()
        km = ground_km(anchor["lat"], anchor["lon"], lat, lon)
        if not 0 <= ago <= 100_000 or km > CFG["fire_radius_km"]:
            continue
        az = seen_from(anchor, ecef(lat, lon, 0))[1]
        items.append((km, f"  x:{heat_mark(lat, lon)} [heat] | {km:.0f}km off {compass(az)} | {mw:.1f}MW | "
                      f"confidence «{said(d.get('confidence'))}» | seen {age(ago)} ago | fix {age(store.age_s(f, as_of))}"))
    items.sort()
    h = health(states, as_of)
    r = CFG["fire_radius_km"]
    return (f"{len(items)} hot spot{'' if len(items) == 1 else 's'} within {r}km" if items else f"no hot spot seen within {r}km", frame(items, n, "farther off"),
            [f"  ⋯ fire: NASA FIRMS, VIIRS on NOAA-20, a few passes a day. Heat isn't always a fire, and cloud or a gap between passes hides one. Never a warning system{h}"],
            f"fire: {len(items)} hot spot{'' if len(items) == 1 else 's'} within {r}km in the last day",
            {"confession": "heat seen from orbit a few times a day; it can miss a fire, and it isn't a warning; nearest first", "health": h})


def truth(mark, as_of=None):
    """What the source itself sent about one mark in this view, from the newest answer that has it; None if nothing does."""
    letter, _, key = mark.partition(":")
    layer = {"a": "air", "v": "ship", "o": "orbit", "q": "quake", "x": "fire"}.get(letter)
    if not layer or not key:
        return None
    def found(raw):
        if layer == "air":
            return next((a for a in each(raw.get("ac")) if ident(a.get("hex")) == key), None)
        if layer == "ship":
            return raw.get(key)
        if layer == "quake":
            return next((q for q in each(raw.get("features")) if ident(q.get("id")) == key), None)
        if layer == "fire":
            return next((d for d in raw if heat_mark(float(d["latitude"]), float(d["longitude"])) == key), None)
        lines = raw.splitlines()
        return next((lines[i - 1:i + 2] for i in range(1, len(lines) - 1) if lines[i].startswith("1 ") and ident(lines[i][2:7]) == key), None)
    limit = store.iso(as_of) if as_of else "9"
    for r in reversed(store.rows(layer)):
        if r.get("t") == "fix" and r.get("fetched_at", "9") <= limit:
            try:
                it = found(r["raw"])
            except (AttributeError, KeyError, OverflowError, TypeError, ValueError):
                continue
            if it:
                return {"mark": mark, "asked_of": r["feed"], "at": r["fetched_at"], "it_sent": it}
    return None


# ── asking ──

# NASA's regional files (its own names), by a box each fits; anywhere the boxes don't settle it asks for the whole world's.
REGIONS = [("USA_contiguous_and_Hawaii", 24, 49, -125, -67), ("Alaska", 52, 72, -170, -141), ("Canada", 50, 72, -141, -52), ("Europe", 36, 70, -12, 30),
           ("Australia_NewZealand", -48, -11, 112, 179), ("South_America", -56, 5, -82, -34)]


def fire_url():
    lat, lon = store.asked_place()
    at = next((n for n, s, w_n, w, e in REGIONS if s + 2 <= lat <= w_n - 2 and w + 2 <= lon <= e - 2), "Global")
    return f"https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_{at}_24h.csv"


def close_fires(body):
    """Only the rows near here are kept: the file is a whole region's."""
    lat, lon = store.asked_place()
    got = csv.DictReader(io.StringIO(body))
    if "frp" not in (got.fieldnames or []):
        raise ValueError("not the fires' file")
    near = []
    for r in got:
        try:
            if ground_km(lat, lon, float(r["latitude"]), float(r["longitude"])) <= CFG["fire_radius_km"] + 15:
                near.append(r)
        except (TypeError, ValueError):
            continue                                      # a row cut short
    return near


def tle(body):
    if "\n1 " not in body:
        raise ValueError("no elements in it")
    return body


def ask_ships():
    """Who's been heard near here in the last half hour, and what each calls itself."""
    lat, lon = store.asked_place()
    if not ships_heard_here(lat, lon) or store.asked_to_wait("ship", "fintraffic"):
        return
    api, t0 = "https://meri.digitraffic.fi/api/ais/v1", time.monotonic()
    try:
        at = json.loads(store.fetch(f"{api}/locations?latitude={lat}&longitude={lon}&radius={CFG['ship_radius_km']}&from={int((time.time() - SHIP_KEPT_S) * 1000)}")[0])
        who = {str(v.get("mmsi")): v for v in each(json.loads(store.fetch(f"{api}/vessels")[0]))}
        out = {}
        for s in each(at["features"]):
            try:
                mmsi, p, (lo, la) = str(s["mmsi"]), s["properties"], s["geometry"]["coordinates"][:2]
                w = who.get(mmsi, {})
                out[mmsi] = {"lat": la, "lon": lo, "at": int(p["timestampExternal"] / 1000), "sog": p.get("sog"), "cog": p.get("cog"), "nav": p.get("navStat"),
                             "name": said(w.get("name")), "type": w.get("shipType"), "to": said(w.get("destination"))}
            except (KeyError, OverflowError, TypeError, ValueError):
                continue                                  # one ship that can't be read costs itself, and not the rest
    except Exception as e:
        return store.status("ship", "fintraffic", *store.failure(e), wait_s=store.wait_for(e))
    store.fix("ship", "fintraffic", int((time.monotonic() - t0) * 1000), out)
    store.status("ship", "fintraffic", "ok")


# how old a reading may be before a pull asks again: a plane moves in seconds, and CelesTrak asks for no more than one look every few hours
STALE_S = {"air": 45, "ship": 90, "quake": 900, "fire": 3 * 3600, "orbit": 6 * 3600}


ORBIT_LISTS = ("stations", "visual")


def pull(force=False):
    lat, lon = store.asked_place()
    old = {l: store.capture_age(l, [f"gp-{g}" for g in ORBIT_LISTS] if l == "orbit" else None) for l in LAYERS}
    due = [l for l in LAYERS if old[l] is None or old[l] > STALE_S[l] or (force and l in ("air", "ship"))]
    if "air" in due:
        store.poll("air", "adsb.lol", f"https://api.adsb.lol/v2/point/{lat}/{lon}/{CFG['air_radius_nm']}", timeout=15)
    if "orbit" in due:
        for g in ORBIT_LISTS:                              # each by its own age: one that got a no isn't asked again because the other never got out
            old_one = store.capture_age("orbit", [f"gp-{g}"])
            if old_one is not None and old_one <= STALE_S["orbit"]:
                continue
            store.poll("orbit", f"gp-{g}", f"https://celestrak.org/NORAD/elements/gp.php?GROUP={g}&FORMAT=TLE", tle)
    if "quake" in due:
        store.poll("quake", "usgs-day", "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson")
    if "fire" in due:
        store.poll("fire", "firms-viirs", fire_url(), close_fires, timeout=60)
    if "ship" in due:
        ask_ships()
    for l in due:
        store.prune(l)
    return due
