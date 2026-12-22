"""Far Eye · the galaxy scope — the Milky Way and what lies beyond it, read from home.

scope galaxy@home. No retina anywhere in this scope: every line is catalogue × clock, MODELED
by construction and said once on the foot. The fix clock has nothing to say here — `fix —
(clock)` — so the light clock does all the work: years, thousands, millions, billions.

The catalogue is READ, not remembered. Every position, class, parallax, radial velocity,
redshift, B and V, and every distance measurement comes from one SIMBAD answer whose query and
raw text sit beside this file in etc/catalogue/simbad-<date>/ — the scope's residual. The typed
part of the catalogue is only: which objects, their ids and names, a hue override where the
physics is not a blackbody (emission lines; no visible light), and one clause of prose each.
`check()` refuses if the residual is missing, short, or disagrees with the ids asked.

Four layers, each in the trunk's renderer shape — (frag, lines, foot, head, meta):

  seat  — where home sits: distance from the center, height above the plane, the arm we ride,
          and three motions in three FRAMES that are never summed into one arrow (the lap,
          galactocentric · the solar apex, against the local standard of rest · the dipole of
          the solar-system barycentre, against the cosmic background). Every motion verb names
          its frame and its reference.
  band  — the Milky Way's plane as it stands in home's sky at as_of. A great circle: half of it
          is always up, and this line says WHICH half — from which horizon, cresting how high and
          where, down to which horizon. The plane itself never rises; the named points on it do
          (center · anticenter · north galactic pole · the apex of rotation) and get the verbs.
          Then the dark structure of the band: where the Great Rift's dust lane stands now, from
          Ophiuchus through Aquila to Cygnus (coarse geometry by longitude, said so), and that the
          Coalsack never rises from this latitude. What a dark night actually shows.
  near  — every known system within 13 light-years, 28 of them: stand, hue by class, the spark
          glyph, light in years with the conversational horizon at full stretch, closing or
          opening from the catalogued radial velocity, and what it is. The unturned view is a
          SPAN OF EXEMPLARS, each line wearing the role that put it there (nearest voice, brightest,
          fastest radial, coldest, highest now, next to set, next to rise, the edge); the gaze shows what
          is there. Earth's rotation is context, not the galaxy's most meaningful activity.
  far   — landmarks of structure, one exemplar of each kind in the unturned view: an arm nursery,
          an arm cluster, a halo globular, a satellite (even one that never rises here), a Local
          Group spiral, the nearest group beyond, a cluster, the quasar. Every far mark wears its
          galactic longitude and latitude — the galaxy's own compass, read off the lines. Past
          z 0.01, `light` is lookback time under a named cosmology, never a distance.

Symbology added to the house grammar: ℓ and b (galactic longitude and latitude, J2000) — and
nothing else. They are physical coordinates, so they earn a glyph; beauty alone does not.

Interface (the trunk's door — far-view --scope galaxy):
    render_seat / render_band / render_near / render_far (as_of, n=8, anchor=None, sector=None, veil=None)
        -> (frag, lines, foot, head, meta)   meta may carry nearest_now = (light_seconds, words) and confession
        veil: the observer's window (veil.py) — the trunk hands the full one; a Sun-only one is composed if none
    render_near(..., within=<years>)   the affordance question: which conversations fit inside a horizon —
        every system a reply could return from within that many years, nearest first, worded as possibility
    CATALOG   rows beginning (id, NAME, ra_h, dec_deg, …) — every mark and anchor, so
              --toward center / --toward proxima / --toward solar-apex turn through one door
    truth(ident) -> dict | None   every visible id has one row: n: f: g:
    check() -> [str]              the arithmetic's and the residual's falsifiers; empty = held
"""
import glob, json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deep, spectrum, veil as veil_mod

ROOT = os.path.dirname(os.path.abspath(__file__))
ANCHOR = deep.ANCHOR
LY_PER_PC = 3.26156
YEAR_S = 365.25 * 86400

# ---------------------------------------------------------------- the residual: one SIMBAD answer, read once
RESIDUAL = sorted(glob.glob(os.path.join(glob.escape(ROOT), "etc", "catalogue", "simbad-*")))[-1:]          # the newest read
RESIDUAL = RESIDUAL[0] if RESIDUAL else None
def _meta():
    try: return json.load(open(os.path.join(RESIDUAL, "meta.json")))
    except Exception: return {}
_FETCHED = _meta().get("fetched_at", "never")
READ_AT = _FETCHED if isinstance(_FETCHED, str) else " / ".join(f"{k} {v}" for k, v in _FETCHED.items())

def whole(part):
    """Is this half of the residual fit to draw from? -> (ok, why). A signed error is a refusal, never a row:
    the raw answer must exist, carry a ::data section, carry no ::error block and no stack trace, and answer
    every query it was asked, one line or block per query, in order."""
    if not RESIDUAL: return False, "no residual under etc/catalogue/simbad-*/ — nothing has been read"
    try:
        raw = open(os.path.join(RESIDUAL, f"{part}.raw.txt"), errors="replace").read()
        asked = asked_ids(f"{part}.query.txt")
    except OSError as e:
        return False, f"{part}: {e.strerror} — the residual is missing a file"
    if "::error" in raw: return False, f"{part}.raw.txt carries a ::error block — a signed error cannot be counted away"
    if "Exception" in raw or "\tat " in raw: return False, f"{part}.raw.txt carries a stack trace"
    body = raw.split("::data", 1)[-1].lstrip("::").lstrip(":\n ") if "::data" in raw else raw
    if not body.lstrip().startswith("ASKED="): return False, f"{part}.raw.txt does not begin with an answer (no ASKED= line, no ::data section)"
    answers = raw.count("\nASKED=") + raw.startswith("ASKED=")
    if answers != len(asked): return False, f"{part}: {answers} answers for {len(asked)} queries — the order key is broken"
    return True, f"{part}: {answers} answers for {len(asked)} queries, no error text"


SOURCE = (f"SIMBAD, read {READ_AT} by sim-script — query and raw answer in {os.path.relpath(RESIDUAL, ROOT) if RESIDUAL else 'etc/catalogue/ (missing)'}: "
          "positions (J2000), classes, parallaxes, radial velocities, redshifts, B and V, distance measurements with their bibcodes")

def _num(s):
    s = s.strip().rstrip("~").strip()
    try: return float(s)
    except ValueError: return None

def asked_ids(query_file):
    """The identifiers a sim-script asked, in order — the answer comes back one line per query, in that order."""
    if not RESIDUAL: return []
    return [line[len("query id "):].strip() for line in open(os.path.join(RESIDUAL, query_file)) if line.startswith("query id ")]

def read_basic():
    """The basic answer -> {identifier asked: row}. Keyed by what was asked, never by position."""
    rows = {}
    if not RESIDUAL: return rows
    asked = asked_ids("basic.query.txt")
    lines = [l for l in open(os.path.join(RESIDUAL, "basic.raw.txt"), errors="replace") if l.startswith("ASKED=")]
    for a, line in zip(asked, lines):
        f = dict(kv.split("=", 1) for kv in line.rstrip("\n").split("|"))
        rows[a] = {"main_id": f["ASKED"].strip(), "ra_deg": _num(f["RA"]), "dec_deg": _num(f["DEC"]), "sp": f["SP"].strip().rstrip("~"),
                   "plx": _num(f["PLX"]), "plx_err": _num(f["PLXERR"]), "rv": _num(f["RV"]), "z": _num(f["Z"]), "V": _num(f["V"]), "B": _num(f["B"]),
                   "pmra": _num(f.get("PMRA", "")), "pmdec": _num(f.get("PMDEC", ""))}
    rows["__lines__"] = len(lines); rows["__asked__"] = len(asked)
    return rows

METHOD_RANK = {"plx": 0, "paral": 1, "Cep": 2, "SBF": 3, "PM": 4, "TRGB": 5, "Mult": 5, "T-F": 6, "kin": 7, "redshift": 8, "": 9}
UNIT_LY = {"pc": LY_PER_PC, "kpc": LY_PER_PC * 1e3, "Mpc": LY_PER_PC * 1e6}

def read_distances():
    """The distance answer -> {identifier asked: [{value, unit, method, bibcode, figures}]}."""
    out, blocks, cur = {}, [], None
    if not RESIDUAL: return out
    for line in open(os.path.join(RESIDUAL, "distance.raw.txt"), errors="replace"):
        if line.startswith("ASKED="):
            cur = []; blocks.append(cur); continue
        if cur is None or not line.startswith("distance  |"): continue
        cells = [c.strip() for c in line.split("|")]
        raw = cells[1].split()
        if len(raw) < 2: continue
        val, unit = raw[0], raw[1]
        cur.append({"value": float(val), "unit": unit, "method": cells[3], "bibcode": cells[4],
                    "figures": len(val.replace(".", "").lstrip("0")) or 1})
    asked = asked_ids("distance.query.txt")
    out = dict(zip(asked, blocks)); out["__blocks__"] = len(blocks); out["__asked__"] = len(asked)
    return out

def pick_distance(rows):
    """One measurement: the best method first, the newest year second. None when the ledger is empty."""
    if not rows: return None
    return sorted(rows, key=lambda r: (METHOD_RANK.get(r["method"], 9), -int(r["bibcode"][:4]) if r["bibcode"][:4].isdigit() else 0))[0]

def sig(x, figures):
    """Round to the source's own figures (never fewer than 2, never more than 3) — a distance has no fourth."""
    if x == 0: return 0
    f = max(2, min(3, figures))
    return float(f"{x:.{f}g}")

# ---------------------------------------------------------------- the cosmology for lookback (named on the foot)
H0, OMEGA_M, COSMO_REF = 67.4, 0.315, "Planck 2018 flat ΛCDM (H0 67.4, Ωm 0.315)"
def lookback_gyr(z, steps=400):
    """Lookback time in Gyr: (1/H0) ∫0^z dz' / ((1+z') E(z')), Simpson's rule."""
    E = lambda zz: math.sqrt(OMEGA_M * (1 + zz) ** 3 + (1 - OMEGA_M))
    f = lambda zz: 1.0 / ((1 + zz) * E(zz))
    h = z / steps
    s = f(0) + f(z) + sum((4 if i % 2 else 2) * f(i * h) for i in range(1, steps))
    t_h = 977.8 / H0          # Hubble time in Gyr for H0 in km/s/Mpc
    return t_h * s * h / 3

# ---------------------------------------------------------------- the galaxy's own compass (J2000)
NGP_RA, NGP_DEC, L_NCP = 192.85948, 27.12825, 122.93192     # north galactic pole; longitude of the celestial pole

def gal_from_radec(ra_h, dec_d):
    """(ℓ, b) in degrees from a J2000 RA (hours) and Dec (degrees)."""
    a, d = math.radians(ra_h * 15.0 - NGP_RA), math.radians(dec_d)
    dg = math.radians(NGP_DEC)
    b = math.asin(math.sin(d) * math.sin(dg) + math.cos(d) * math.cos(dg) * math.cos(a))
    l = math.radians(L_NCP) - math.atan2(math.cos(d) * math.sin(a),
                                        math.sin(d) * math.cos(dg) - math.cos(d) * math.sin(dg) * math.cos(a))
    return math.degrees(l) % 360.0, math.degrees(b)

def radec_from_gal(l_d, b_d):
    """(RA hours, Dec degrees) J2000 from galactic (ℓ, b) — the compass run backwards."""
    l, b, dg = math.radians(L_NCP - l_d), math.radians(b_d), math.radians(NGP_DEC)
    dec = math.asin(math.sin(dg) * math.sin(b) + math.cos(dg) * math.cos(b) * math.cos(l))
    ra = math.radians(NGP_RA) + math.atan2(math.cos(b) * math.sin(l),
                                           math.cos(dg) * math.sin(b) - math.sin(dg) * math.cos(b) * math.cos(l))
    return (math.degrees(ra) % 360.0) / 15.0, math.degrees(dec)

def lb_str(l, b):
    return f"ℓ {l:.0f}° b {b:+.0f}°"

# the band's neighbourhoods by longitude — coarse, b = 0 only, a word for where the plane runs
BAND_NAMES = [(0, "Sagittarius"), (16, "Scutum"), (32, "Aquila"), (52, "Vulpecula"), (64, "Cygnus"), (94, "Lacerta"),
              (100, "Cepheus"), (116, "Cassiopeia"), (136, "Perseus"), (158, "Auriga"), (186, "Gemini"),
              (200, "Monoceros"), (226, "Canis Major"), (238, "Puppis"), (258, "Vela"), (280, "Carina"),
              (296, "Crux"), (304, "Centaurus"), (320, "Norma"), (334, "Ara"), (340, "Scorpius"), (352, "Sagittarius")]
def band_name(l):
    l %= 360.0
    return [n for start, n in BAND_NAMES if start <= l][-1]

# the dark structure of the band — coarse geometry by longitude, from the star atlases, not a catalogue coordinate:
# the Great Rift is foreground dust splitting the band from Cygnus (near Deneb) down through Aquila to Ophiuchus
RIFT_L = (355.0, 88.0)          # ℓ from Sagittarius/Ophiuchus, through Aquila, to the Cygnus Rift — NASA: "Cygnus to Sagittarius"; walked in increasing ℓ (wrapping)
RIFT_REF_SHORT = "NASA, 'Shadow of the Dark Rift' 2012 and Night Sky Notes 2025"                 # the eye's label on the line, both dates kept
RIFT_REF = RIFT_REF_SHORT + ": the lane runs Cygnus→Sagittarius and wants a dark sky and dark-adapted eyes — read 2026-09-01"
COALSACK_RADEC = (12.5233, -63.7597)   # RA 12h31m24s Dec −63°45′35″ (ESO eso1539a, read 2026-09-01) — its own position, not a b=0 guess
def rift_points(pts):
    """The band's sampled points that lie on the Rift's stretch of longitude."""
    a, b = RIFT_L
    return [p for p in pts if (p[0] >= a or p[0] <= b)]

# ---------------------------------------------------------------- the seat: literature constants, each beside its reference
R0_KPC, R0_REF = 8.178, "GRAVITY 2019"
THETA0_KMS, THETA0_REF = 236.0, "Reid 2019"
Z_SUN_PC, Z_REF = 20.8, "Bennett & Bovy 2019"
UVW_LSR, APEX_REF = (11.1, 12.24, 7.25), "Schönrich 2010"                # the Sun's velocity against the local standard of rest
DIPOLE_KMS, DIPOLE_LB, DIPOLE_REF = 369.82, (264.021, 48.253), "Planck 2018"   # measured in the solar-system barycentre frame
SUN_AGE_MYR, SUN_AGE_REF = 4570, "meteorite ages"
ARMS_REF = "Reid 2019"
SEAT_SOURCE = (f"literature constants, each named beside its number: {R0_REF} (R0), {THETA0_REF} (Θ0, arm distances), {Z_REF} (z⊙), "
               f"{APEX_REF} (solar motion), {DIPOLE_REF} (dipole); the lap and the laps computed from R0 and Θ0")

R0_LY = R0_KPC * 1000 * LY_PER_PC
LAP_MYR = 2 * math.pi * R0_KPC * 3.0857e16 / THETA0_KMS / 3.15576e13
LAPS = SUN_AGE_MYR / LAP_MYR
APEX_KMS = math.sqrt(sum(v * v for v in UVW_LSR))
APEX_LB = (math.degrees(math.atan2(UVW_LSR[1], UVW_LSR[0])) % 360.0, math.degrees(math.asin(UVW_LSR[2] / APEX_KMS)))

# ---------------------------------------------------------------- anchors: directions, not things — (id, NAME, (ℓ, b), frame, what)
ANCHORS = [
    ("center",     "GALACTIC CENTER",     (0.0, 0.0),   "a direction on the sky", "Sagittarius — Sgr A* itself is d:sgra in the deep layer; every year of that light came through dust"),
    ("anticenter", "ANTICENTER",          (180.0, 0.0), "a direction on the sky", "Auriga — the disk thins out this way; the Perseus arm lies out here (Reid 2019), the Outer arm beyond"),
    ("ngp",        "NORTH GALACTIC POLE", (0.0, 90.0),  "a direction on the sky", "Coma Berenices — straight out of the disk, where the dust is thinnest: the window to Virgo and Coma"),
    ("rotation",   "APEX OF ROTATION",    (90.0, 0.0),  "galactocentric",         "Cygnus, near Deneb — where the whole neighbourhood is headed on its lap; the seat's g:lap points here"),
    ("solar-apex", "SOLAR APEX",          APEX_LB,      "local standard of rest", "Hercules, west of Vega — where the Sun drifts through its neighbours"),
    ("dipole",     "DIPOLE APEX",         DIPOLE_LB,    "cosmic background",      "Crater, by Leo — the direction of the solar-system barycentre's motion against the background light; a reference, not a fall"),
]
BAND_ANCHORS = ANCHORS[:4]

# ---------------------------------------------------------------- near: id, SIMBAD identifier asked, NAME, hue override, what
# every number on a near line comes from the residual; the hue is the catalogued class letter unless overridden
NEAR = [
    ("proxima",      "GJ 551",                    "PROXIMA CEN",          None, "the nearest star, a flare star, with planets"),
    ("acen",         "* alf Cen",                 "ALPHA CEN A+B",        None, "the Sun's twin and its orange partner, in a long orbit around each other"),
    ("barnard",      "GJ 699",                    "BARNARD'S STAR",       None, "the fastest-moving star in the sky, with planets"),
    ("luhman16",     "WISE J104915.57-531906.1",  "LUHMAN 16 A+B",        None, "the nearest brown dwarfs — a pair, glowing mostly in the infrared"),
    ("wise0855",     "WISE J085510.83-071442.5",  "WISE 0855−0714",       ("none", "a Y dwarf near 250 K — no visible light at all, infrared only"), "the coldest free-floating object known, water-ice clouds likely"),
    ("wolf359",      "GJ 406",                    "WOLF 359",             None, "a flare star, with a candidate planet"),
    ("lalande",      "GJ 411",                    "LALANDE 21185",        None, "a red dwarf with planets"),
    ("sirius",       "* alf CMa",                 "SIRIUS A+B",           None, "the brightest star, with a white dwarf partner"),
    ("luyten726",    "GJ 65",                     "LUYTEN 726-8 A+B",     None, "UV Ceti — the archetypal flare star"),
    ("ross154",      "GJ 729",                    "ROSS 154",             None, "a flare star in front of the galactic bulge"),
    ("ross248",      "GJ 905",                    "ROSS 248",             None, "closing fast — it will be the nearest star for a while, some tens of thousands of years on"),
    ("epseri",       "* eps Eri",                 "EPSILON ERIDANI",      None, "Ran — a young sun with debris disks and a giant planet, Ægir"),
    ("lacaille9352", "GJ 887",                    "LACAILLE 9352",        None, "Gliese 887 — a red dwarf with planets, super-Earths among them"),
    ("ross128",      "GJ 447",                    "ROSS 128",             None, "a quiet red dwarf with a temperate Earth-mass planet"),
    ("ezaqr",        "GJ 866",                    "EZ AQUARII A+B+C",     None, "three flare stars in one knot"),
    ("61cyg",        "* 61 Cyg A",                "61 CYGNI A+B",         None, "the first star whose distance was measured (Bessel, 1838); a naked-eye pair"),
    ("procyon",      "* alf CMi",                 "PROCYON A+B",          None, "the Little Dog's star, with a white dwarf partner"),
    ("struve2398",   "GJ 725A",                   "STRUVE 2398 A+B",      None, "Gliese 725 — two red dwarfs, candidate planets around B"),
    ("groombridge34","GJ 15A",                    "GROOMBRIDGE 34 A+B",   None, "Gliese 15 — planets around A"),
    ("dxcnc",        "GJ 1111",                   "DX CANCRI",            None, "a faint flare star, among the smallest stars known"),
    ("epsind",       "* eps Ind",                 "EPSILON INDI A+Ba+Bb", None, "an orange sun with a giant planet imaged by JWST and a pair of brown dwarfs"),
    ("taucet",       "* tau Cet",                 "TAU CETI",             None, "a quiet sun-like star with a debris disk and planet candidates"),
    ("gj1061",       "GJ 1061",                   "GJ 1061",              None, "a red dwarf with planets, one temperate"),
    ("yzcet",        "GJ 54.1",                   "YZ CETI",              None, "a flare star with tight planets"),
    ("luyten",       "GJ 273",                    "LUYTEN'S STAR",        None, "Gliese 273 — planets, one temperate; Procyon's near neighbour"),
    ("teegarden",    "GAT 1370",                  "TEEGARDEN'S STAR",     None, "found late, on old asteroid-survey plates; with planets"),
    ("kapteyn",      "GJ 191",                    "KAPTEYN'S STAR",       None, "a halo star passing through — it orbits the galaxy the wrong way; planets once claimed, later refuted"),
    ("lacaille8760", "GJ 825",                    "LACAILLE 8760",        None, "AX Microscopii — the brightest red dwarf in the sky, still below the naked eye"),
]
# V for two stars SIMBAD carries in B only — read the same night from Wikipedia's 'List of nearest stars' table, said on truth
WIKI_V = {"ross248": 12.29, "dxcnc": 14.78}
WIKI_V_NOTE = "V from Wikipedia's 'List of nearest stars' table, read 2026-09-01 (SIMBAD carries B only)"

# ---------------------------------------------------------------- far: id, SIMBAD identifier, NAME, kind, hue override, what
# kind is structure and scale — the unturned view shows one exemplar of each, nearest first, an up one preferred
FAR_KINDS = ["arm nursery", "arm cluster", "halo globular", "satellite", "Local Group", "nearest group", "cluster", "quasar"]
# hue: an emission nebula wears its lines (the physics of an HII region, typed); everything else wears the catalogue's B−V
# or, where the catalogue has no B, says so
FAR = [
    ("m8",       "M 8",              "LAGOON NEBULA",          "arm nursery",   ("nm", (656.3, 500.7)), "M8 — a stellar nursery in the Sagittarius arm, one arm inward of ours"),
    ("m17",      "M 17",             "OMEGA NEBULA",           "arm nursery",   ("nm", (656.3, 500.7)), "M17 — the Swan, in the Sagittarius arm"),
    ("carina",   "NGC 3372",         "CARINA NEBULA",          "arm nursery",   ("nm", (656.3, 500.7)), "the Carina arm's great nursery around Eta Carinae"),
    ("hper",     "NGC 869",          "DOUBLE CLUSTER",         "arm cluster",   None, "h Persei, with χ beside it — two young clusters marking the Perseus arm, one arm outward"),
    ("omegacen", "NGC 5139",         "OMEGA CENTAURI",         "halo globular", None, "the largest globular — perhaps a swallowed dwarf galaxy's core"),
    ("m13",      "M 13",             "HERCULES CLUSTER",       "halo globular", None, "M13 — a swarm of old stars in the halo, above the disk"),
    ("lmc",      "NAME LMC",         "LARGE MAGELLANIC CLOUD", "satellite",     None, "a satellite galaxy — home of the 1987 supernova"),
    ("smc",      "NAME SMC",         "SMALL MAGELLANIC CLOUD", "satellite",     None, "a satellite galaxy, torn by the Large one"),
    ("m33",      "M 33",             "TRIANGULUM",             "Local Group",   None, "M33 — the Local Group's third spiral, face-on"),
    ("m81",      "M 81",             "BODE'S GALAXY",          "nearest group", None, "M81, with M82 beside it — the nearest big group past our own"),
    ("cena",     "NGC 5128",         "CENTAURUS A",            "nearest group", None, "the nearest radio galaxy — its jets are invisible here; the light is the galaxy's"),
    ("m104",     "M 104",            "SOMBRERO",               "nearest group", None, "M104 — a spiral seen edge-on through its own dust lane"),
    ("m87",      "M 87",             "VIRGO A",                "cluster",       None, "M87 — the Virgo cluster's heart; the first black hole ever imaged (2019)"),
    ("norma",    "ACO 3627",         "NORMA CLUSTER",          "cluster",       None, "Abell 3627 — the Great Attractor's core, behind the Milky Way's dust"),
    ("coma",     "ACO 1656",         "COMA CLUSTER",           "cluster",       None, "Abell 1656 — a swarm of galaxies; where Zwicky first weighed the dark (1933)"),
    ("3c273",    "3C 273",           "3C 273",                 "quasar",        ("unknown", "a variable quasar — the catalogue's B and V are from different epochs, so no colour is claimed"), "the first quasar (1963) — a black hole's glare; the farthest thing an amateur eye reaches"),
]
NEAR_ASKED = [r[1] for r in NEAR]; FAR_ASKED = [r[1] for r in FAR]

# the second query asked only the far marks, in FAR's order; the first asked NEAR then FAR
WHOLE = {part: whole(part) for part in ("basic", "distance")}      # the one wholeness test — check() and every renderer read it
_BASIC = read_basic()
_DIST = read_distances()

def class_of(sp):
    """The primary's class letter and decade from a SIMBAD spectral type: 'M5.5Ve'→'M5.5', 'G2V+K1V'→'G2', 'dM6'→'M6', 'A0mA1Va'→'A0'."""
    m = re.search(r"[OBAFGKMLTY]\d(\.\d)?", sp or "")
    return m.group(0) if m else None

def near_catalogue():
    """The 28 near systems with every number read off the residual."""
    out = []
    for oid, asked, name, override, what in NEAR:
        r = _BASIC.get(asked)
        if not r or r["plx"] is None or r["ra_deg"] is None: continue
        ly = 3261.56 / r["plx"]
        cls = class_of(r["sp"])
        hue = override or (("class", cls) if cls else ("unknown", f"no class in SIMBAD — the string was «{r['sp'] or '~'}»"))
        rv, rv_note = r["rv"], None
        if rv is not None and abs(rv) > 1000:            # a star 11 light-years out cannot recede at 6,800 km/s — the catalogue's row is unphysical
            rv_note = f"SIMBAD's {rv:.1f}km/s was refused as unphysical for {ly:.0f} light-years"; rv = None
        V = r["V"] if r["V"] is not None else WIKI_V.get(oid)
        pm = math.hypot(r["pmra"], r["pmdec"]) if (r["pmra"] is not None and r["pmdec"] is not None) else None     # mas/yr, total
        out.append({"id": oid, "asked": asked, "main_id": r["main_id"], "name": name, "ra_h": r["ra_deg"] / 15.0, "dec_deg": r["dec_deg"], "ly": ly,
                    "plx": r["plx"], "plx_err": r["plx_err"], "sp": r["sp"], "cls": cls, "hue": hue, "V": V, "B": r["B"],
                    "V_note": WIKI_V_NOTE if (r["V"] is None and oid in WIKI_V) else None, "rv": rv, "rv_note": rv_note,
                    "pm_mas_yr": pm, "pm_deg_since_J2000": (pm * 26.67 / 3.6e6) if pm is not None else None, "what": what})
    return out

def far_catalogue():
    """The far marks: distance from the best measurement in the ledger, or lookback time from redshift past z 0.01."""
    out = []
    for oid, asked, name, kind, override, what in FAR:
        r = _BASIC.get(asked)
        if not r or r["ra_deg"] is None: continue
        dist = pick_distance(_DIST.get(asked, []))
        z = r["z"]
        if z is not None and z >= 0.01:
            ly, light_kind = lookback_gyr(z) * 1e9, f"lookback from z {z:.4g}, {COSMO_REF}"
        elif dist:
            ly = sig(dist["value"] * UNIT_LY[dist["unit"]], dist["figures"])
            light_kind = f"{dist['value']:g} {dist['unit']} ({dist['method'] or 'unlabelled'}, {dist['bibcode']})"
        else:
            ly, light_kind = None, "no distance in the catalogue read"
        bv = (r["B"] - r["V"]) if (r["B"] is not None and r["V"] is not None) else None
        if override: hue = override
        elif bv is not None: hue = ("bv", round(bv, 2))
        else: hue = ("unknown", "no B−V in SIMBAD")                   # a colour exists; the catalogue read did not carry it
        out.append({"id": oid, "asked": asked, "main_id": r["main_id"], "name": name, "kind": kind, "ra_h": r["ra_deg"] / 15.0, "dec_deg": r["dec_deg"], "ly": ly,
                    "light_kind": light_kind, "z": z, "distance": dist, "hue": hue, "V": r["V"], "B": r["B"], "what": what})
    return out

NEAR_ROWS, FAR_ROWS = near_catalogue(), far_catalogue()

# one door for the gaze: (id, NAME, ra_h, dec_deg, layer) — anchors get their J2000 position from ℓ,b
CATALOG = ([(d["id"], d["name"], d["ra_h"], d["dec_deg"], "near") for d in NEAR_ROWS]
           + [(d["id"], d["name"], d["ra_h"], d["dec_deg"], "far") for d in FAR_ROWS]
           + [(aid, name, *radec_from_gal(*lb), "band") for aid, name, lb, _, _ in ANCHORS])

# ---------------------------------------------------------------- words
KEEP = {"WISE", "GJ", "YZ", "EZ", "DX", "3C", "A", "B", "C", "LMC", "SMC"}
def nice(name):
    """A catalogue NAME in running prose: words capitalised, catalogue letters and pairs left as they are."""
    return " ".join(w if (w in KEEP or "+" in w or w[:1].isdigit()) else w.capitalize() for w in name.split(" "))

def light_str(ly):
    """Light in years, to three figures — a catalogue distance has no fourth."""
    if ly is None: return "light ?"
    if ly >= 1e9: return f"{float(f'{ly/1e9:.3g}'):g} billion years"
    if ly >= 1e6: return f"{float(f'{ly/1e6:.3g}'):g} million years"
    if ly >= 1e3: return f"{float(f'{ly:.3g}'):,.0f} years"
    return f"{ly:.1f} years"

def word_returns(ly):
    """The conversational horizon at full stretch — twice the light. Worded as possibility: a reply COULD return,
    if anyone answered; nothing here implies a star can hear."""
    return f"a reply could return in {2 * ly:.1f} years, if anyone answered"

def rate_words(rv):
    """The motion in words, no label: 'closing 110.1km/s'."""
    return f"{'opening' if rv > 0 else 'closing'} {abs(rv):.1f}km/s"

def rate_str(rv, note=None):
    """The line form: the words and the eye's label (radial) — or ? with its reason when the value exists and this surface lacks it."""
    if rv is None: return f"rate ? because {note}" if note else "rate ?"
    return f"{rate_words(rv)} (radial)"

def gazed(rows, sector, n):
    """The house gaze: above the horizon and facing the sector; the rest counted, never dropped silently."""
    return [d for d in rows if d["alt"] > 0 and d["pt"] in sector][:n]

def overflow(rest, noun):
    """The marks past the cut, counted with their selector: who is up (named), who is set, who never rises."""
    up = [nice(d["name"]) for d in rest if d["alt"] > 0]
    set_ = sum(1 for d in rest if d["alt"] <= 0 and not d["never"])
    never = sum(1 for d in rest if d["never"])
    bits = []
    if up: bits.append(f"{len(up)} up: {', '.join(up)}")
    if set_: bits.append(f"{set_} set")
    if never: bits.append(f"{never} never rise{'s' if never == 1 else ''} from here")
    return f"  … {len(rest)} more {noun} — " + "; ".join(bits)

# ---------------------------------------------------------------- seat
def render_seat(as_of, n=8, anchor=None, sector=None, veil=None):
    anchor = anchor or ANCHOR
    rot, apex, dip = ({"id": a[0], "name": a[1], "lb": a[2], "where": a[4].split(" — ")[0], **deep.stand(*radec_from_gal(*a[2]), as_of, anchor)} for a in ANCHORS[3:6])
    lines = [
        f"  g:seat [THE SUN'S SEAT] | {light_str(R0_LY).replace(' years', '')} light-years from the center (R0 {R0_KPC} kpc, {R0_REF}) · "
        f"~{Z_SUN_PC * LY_PER_PC:.0f} light-years above the plane (z⊙ {Z_SUN_PC} pc, {Z_REF}) · in the Orion Spur, the Local Arm — "
        f"the Sagittarius arm ~5,000 light-years inward, the Perseus arm ~6,500 outward ({ARMS_REF}) | light: the center's news is {light_str(R0_LY)} old",
        f"  g:lap [THE LAP · galactocentric frame] | riding the disk at {THETA0_KMS:.0f}km/s (Θ0, {THETA0_REF}) · one lap ~{LAP_MYR:.0f} million years "
        f"(2πR0/Θ0, computed) — about {LAPS:.0f} laps since the Sun formed ({SUN_AGE_MYR/1000:.2f} Gyr, {SUN_AGE_REF}) | "
        f"toward {lb_str(*rot['lb'])}, {rot['where']} — the band's g:rotation, {rot['act']}",
        f"  g:solar-apex [THE APEX · local standard of rest] | the Sun drifts through its neighbours at {APEX_KMS:.0f}km/s "
        f"(U,V,W = {', '.join(str(v) for v in UVW_LSR)}; {APEX_REF}) | toward {lb_str(*apex['lb'])}, {apex['where']} — {apex['act']}",
        f"  g:dipole [THE DIPOLE · cosmic background frame] | the solar-system barycentre moves {DIPOLE_KMS:.0f}km/s against the background light "
        f"({DIPOLE_REF}) — a motion reference, not a fall | toward {lb_str(*dip['lb'])}, {dip['where']} — {dip['act']}",
    ]
    head = "seat: where home sits — one place, three motions, three frames"
    foot = ["  ⋯ fix — (clock): the seat is a frame of reference, not a sight — nothing on these lines is observed by this house · "
            "three motions in three frames, never one arrow: the lap is the Sun about the center (galactocentric), the apex is the Sun "
            "against its neighbours (local standard of rest), the dipole is the solar-system barycentre against the background light — they do not add · "
            f"catalogue {SEAT_SOURCE} · the stands are the directions turned by the sidereal clock, MODELED like every fixed mark"]
    frag = f"the Sun's seat {light_str(R0_LY).replace(' years', '')} light-years out in the Orion Spur, riding at {THETA0_KMS:.0f}km/s"
    meta = {"confession": "a reference, not a sight — literature constants, each named beside its number; three motions in three frames that never add"}
    return frag, lines, foot, head, meta

# ---------------------------------------------------------------- band
def band_points(as_of, anchor):
    """The plane sampled at 1° of ℓ: (ℓ, alt, az) — MODELED, the great circle turned by the sidereal clock."""
    pts = []
    for l in range(360):
        alt, az = deep.altaz(*radec_from_gal(float(l), 0.0), as_of, anchor)
        pts.append((float(l), alt, az))
    return pts

def band_arc(pts):
    """Crest and the two horizon points, walking ℓ: 'from' is where increasing ℓ climbs above the horizon."""
    crest = max(pts, key=lambda p: p[1])
    ups = [p[1] > 0 for p in pts]
    frm = next(pts[i] for i in range(360) if ups[i] and not ups[i - 1])
    to = next(pts[i - 1] for i in range(360) if ups[i - 1] and not ups[i])
    return crest, frm, to

def render_band(as_of, n=8, anchor=None, sector=None, veil=None):
    anchor = anchor or ANCHOR
    v = veil or veil_mod.compose(as_of, anchor)                 # the observer's window; the trunk hands a fuller one (Moon, weather)
    pts = band_points(as_of, anchor)
    crest, frm, to = band_arc(pts)
    sky = f" · {v.short}"
    if sector:
        in_gaze = [p for p in pts if p[1] > 0 and deep.compass(p[2]) in sector]
        if in_gaze:
            hi = max(in_gaze, key=lambda p: p[1])
            arc = f"the band crosses the gaze — highest {hi[1]:.0f}° {deep.compass(hi[2])} (ℓ {hi[0]:.0f}°, {band_name(hi[0])})"
        else:
            arc = "the band does not cross the gaze"
    else:
        lie = ("lying flat along the horizon — " if crest[1] < 15 else "arching overhead — " if crest[1] > 75 else "")
        arc = (f"{lie}from the {deep.compass(frm[2])} horizon (ℓ {frm[0]:.0f}°, {band_name(frm[0])}) up over {crest[1]:.0f}° {deep.compass(crest[2])} "
               f"(ℓ {crest[0]:.0f}°, {band_name(crest[0])}) down to the {deep.compass(to[2])} horizon (ℓ {to[0]:.0f}°, {band_name(to[0])})")
    lines = [f"  g:band [THE MILKY WAY · the plane, b 0°] | {arc}{sky} | light: the disk's nearest few thousand years; dust closes it beyond"]
    # the Rift: where the dark lane stands now — the part of its stretch that is above the horizon, from end to end
    rift = rift_points(pts)
    rift_up = [p for p in rift if p[1] > 0 and (not sector or deep.compass(p[2]) in sector)]
    coal = f"the Coalsack, the southern dark cloud, {deep.stand(*COALSACK_RADEC, as_of, anchor)['act']}"
    if rift_up:
        # order the up part by increasing ℓ from Ophiuchus (355°) to Cygnus (88°), wrapping at 360
        key = lambda p: (p[0] - RIFT_L[0]) % 360.0
        lo, hi = min(rift_up, key=key), max(rift_up, key=key)
        top = max(rift_up, key=lambda p: p[1])
        if band_name(lo[0]) == band_name(hi[0]):
            where = f"only its {band_name(lo[0])} end is up, {min(lo[1], hi[1]):.0f}–{max(lo[1], hi[1]):.0f}° {deep.compass(top[2])}"
        else:
            where = (f"the dark lane runs from {band_name(lo[0])} ({lo[1]:.0f}° {deep.compass(lo[2])}) to {band_name(hi[0])} ({hi[1]:.0f}° {deep.compass(hi[2])}), "
                     f"highest {top[1]:.0f}° {deep.compass(top[2])}" + (" — the whole Rift is up" if len(rift_up) == len(rift) else ""))
    elif sector:
        where = "the Rift does not cross the gaze"
    else:
        mid = radec_from_gal(35.0, 0.0)                                             # Aquila, the Rift's middle
        where = f"the Rift is below the horizon — its middle, in Aquila, {deep.stand(*mid, as_of, anchor)['act']}"
    lines.append(f"  g:rift [THE GREAT RIFT · the band's dark lane — dust, a region ℓ ~{RIFT_L[0]:.0f}°→{RIFT_L[1]:.0f}°, coarse] | {where} | "
                 f"light — foreground dust blocking more distant band-light; its distance is not read tonight | what a dark sky shows to dark-adapted eyes — "
                 f"the band split in two from Cygnus to Sagittarius; from a city it sits below the glow ({RIFT_REF_SHORT}) · {coal}")
    anchors = [{"id": aid, "name": name, "lb": lb, "what": what, **deep.stand(*radec_from_gal(*lb), as_of, anchor)} for aid, name, lb, _, what in BAND_ANCHORS]
    shown = gazed(anchors, sector, n) if sector else anchors
    for d in shown:
        light = f"light {light_str(R0_LY)}" if d["id"] == "center" else "light —"          # no such value for a direction — the reason rides the meaning field
        what = d["what"] if d["id"] == "center" else "a direction, not a thing — " + d["what"]
        w = v.word(d["alt"], d["az"])
        lines.append(f"  g:{d['id']} [{d['name']} · {lb_str(*d['lb'])}] | {d['act']}{' · ' + w if w else ''} | {light} | {what}")
    if sector and len(shown) < len(anchors):
        lines.append(f"  … {len(anchors) - len(shown)} anchors outside the gaze or below the horizon")
    up = sum(1 for d in anchors if d["alt"] > 0)
    rift_word = ("crosses the gaze" if rift_up else "outside the gaze") if sector else ("up" if rift_up else "down")
    head = f"band: the plane as it stands · crest {crest[1]:.0f}° {deep.compass(crest[2])} · {up} of {len(anchors)} anchors above the horizon · the Rift {rift_word}"
    foot = [f"  ⋯ fix — (clock): the plane is the J2000 galactic equator (NGP {NGP_RA}°, {NGP_DEC:+}°; ℓ of the celestial pole {L_NCP}°) turned by the "
            "sidereal clock over home; sampled at 1° of ℓ, so crest and horizon points are MODELED to ~1° · half of any great circle is always above "
            "the horizon — this line says which half · neighbourhood names are by longitude, coarse, b = 0 only · the plane never rises; the anchors do, "
            "and only they get the verbs · ℓ = longitude around the Milky Way, 0° at the center, increasing toward Cygnus; b = latitude above (+) or below (−) its plane · "
            "the Rift's edges are coarse geometry by longitude from the star atlases (b 0° here; the lane leans north of the plane toward Ophiuchus) — a dark structure, "
            "not a catalogue coordinate; its dust's distance is not read and not typed · "
            "the band's visible light is the disk's nearest few thousand years — dust closes it toward the center, an absence "
            "with its reason · day or night is the Sun's own stand, computed · the veil (veil.py) says what can be seen from here, only from instruments the house holds"]
    frag = ((f"the band crests {crest[1]:.0f}° {deep.compass(crest[2])} in {band_name(crest[0])}" if not sector else arc.split(" — ")[0])
            + f", the center {anchors[0]['act']}")
    meta = {"confession": "MODELED, no retina — the J2000 plane and its anchors turned by the sidereal clock, ~1°; the Rift a coarse region, its dust unread; ℓ,b the galaxy's own compass"}
    return frag, lines, foot, head, meta

def pm_clause():
    """Proper motion is not applied; say how much the fastest mark has moved since J2000 — computed from the read, or say the read has none."""
    moved = [c for c in NEAR_ROWS if c["pm_deg_since_J2000"] is not None]
    if not moved: return "proper motion not applied (this read carries no proper motions)"
    top = max(moved, key=lambda c: c["pm_deg_since_J2000"])
    return f"proper motion not applied — {nice(top['name'])} has moved {top['pm_deg_since_J2000']:.2f}° since J2000, the most of any mark here (computed from the read)"

def refused(layer, why):
    """A layer whose record failed its own wholeness test draws nothing: one line saying why, and the head says refused."""
    return (f"{layer}: residual refused", [f"  … the {layer} layer draws no line: {why}"],
            [f"  ⋯ a signed error, a missing file or a broken order key in the residual is a refusal, never a row — re-read the catalogue (etc/catalogue/) and run galaxy.py --check"],
            f"{layer}: REFUSED — the catalogue's residual is not whole", {})

def exemplars(rows, roles, n):
    """The unturned view's selector: a span of exemplars, each wearing the role that put it on the page. roles is an
    ordered list of (label, chooser) where chooser(rows) -> the row or None; a row that wins twice wears both labels,
    and the freed line goes to the next role. Past the roles, the action-ranked queue fills to n."""
    chosen, order = {}, []
    for label, choose in roles:
        if len(order) >= n: break
        d = choose(rows)
        if d is None: continue
        if d["id"] in chosen: chosen[d["id"]].append(label); continue
        chosen[d["id"]] = [label]; order.append(d)
    for d in rows:
        if len(order) >= n: break
        if d["id"] not in chosen: chosen[d["id"]] = []; order.append(d)
    return [dict(d, roles=chosen[d["id"]]) for d in order]

def soonest(rows, up):
    """The next crossing among the up marks (a setting) or the set marks (a rising)."""
    c = [d for d in rows if (d["alt"] > 0) == up and d.get("cross_at")]
    return min(c, key=lambda d: d["cross_at"]) if c else None

NEAR_ROLES = [
    ("nearest voice",  lambda R: min(R, key=lambda d: d["ly"])),
    ("brightest",      lambda R: min((d for d in R if d["V"] is not None), key=lambda d: d["V"], default=None)),
    ("fastest radial", lambda R: max((d for d in R if d["rv"] is not None), key=lambda d: abs(d["rv"]), default=None)),   # along the line of sight — Barnard's is fastest ACROSS the sky, by proper motion
    ("coldest",        lambda R: next((d for d in R if d["hue"][0] == "none"), None)),       # 'none' = no visible light — the coldest body; 'unknown' is a missing colour, not a cold one
    ("highest now",    lambda R: max((d for d in R if d["alt"] > 0), key=lambda d: d["alt"], default=None)),
    ("next to set",    lambda R: soonest(R, up=True)),
    ("next to rise",   lambda R: soonest(R, up=False)),
    ("the edge",       lambda R: max(R, key=lambda d: d["ly"])),
]
def far_roles():
    """One exemplar of each kind of structure: an up one if any, else the nearest."""
    def pick(kind):
        def choose(R):
            k = [d for d in R if d["kind"] == kind]
            up = [d for d in k if d["alt"] > 0]
            pool = up or k
            return min(pool, key=lambda d: d["ly"] or 0) if pool else None
        return choose
    return [(kind, pick(kind)) for kind in FAR_KINDS]

def bracket(d):
    """[NAME · role, role] — the role is why the line exists."""
    return f"[{d['name']}" + (f" · {', '.join(d['roles'])}" if d.get("roles") else "") + "]"

# ---------------------------------------------------------------- near
def near_rows(as_of, anchor):
    out = []
    for c in NEAR_ROWS:
        out.append({**c, **deep.stand(c["ra_h"], c["dec_deg"], as_of, anchor), "hue_s": deep.hue_of(*c["hue"]),
                    "lum": spectrum.lum_str(c["V"]) if c["V"] is not None else "mag ? because SIMBAD carries no V"})
    out.sort(key=lambda d: (-int(d["rank"]), d["ly"]))       # the act first, then nearest first
    return out

def near_line(d, v):
    w = v.word(d["alt"], d["az"], d["V"])
    return (f"  n:{d['id']} {bracket(d)} | {d['act']}{' · ' + w if w else ''} | {d['hue_s']} | {d['lum']} | light {light_str(d['ly'])} · {word_returns(d['ly'])} | "
            f"{rate_str(d['rv'], d['rv_note'])} | {d['what']}")

def render_near(as_of, n=8, anchor=None, sector=None, veil=None, within=None):
    """within: a horizon in years for the round trip — keep only the systems a reply could return from inside it,
    nearest first, every one of them (the question is who could answer, not who is up); None = the usual frame."""
    anchor = anchor or ANCHOR
    v = veil or veil_mod.compose(as_of, anchor)
    ok, why = WHOLE["basic"]
    if not ok or not NEAR_ROWS: return refused("near", why if not ok else "no near row resolved from the residual")
    R = near_rows(as_of, anchor)
    up = sum(1 for d in R if d["alt"] > 0)
    if within is not None:
        inside = sorted((d for d in R if 2 * d["ly"] <= within), key=lambda d: d["ly"])
        lines = [near_line(d, v) for d in inside]
        if not inside:
            nearest = min(R, key=lambda d: d["ly"])
            lines.append(f"  … no system a reply could return from within {within:g} years — the nearest, {nice(nearest['name'])}, needs {2 * nearest['ly']:.1f}")
        head = (f"near: {len(inside)} of {len(R)} systems a reply could return from within {within:g} years, if anyone answered · "
                f"{sum(1 for d in inside if d['alt'] > 0)} of them above the horizon now")
        frag = (f"{len(inside)} possible conversation{'s' if len(inside) != 1 else ''} inside a {within:g}-year horizon"
                + (f", the soonest {nice(inside[0]['name'])} in {2 * inside[0]['ly']:.1f} years" if inside else ""))
        foot = ["  ⋯ fix — (clock) on every line: no retina · the horizon question is the telescope's own: which conversations FIT, priced as possibility — "
                "a reply could return if anyone answered; nothing here says anyone is listening · catalogue " + SOURCE]
        meta = {"confession": f"MODELED, no retina — the {within:g}-year horizon over {len(R)} systems read from SIMBAD; possibility, not a recipient"}
        if inside:
            meta["nearest_now"] = (inside[0]["ly"] * YEAR_S, f"{nice(inside[0]['name'])}'s light, {light_str(inside[0]['ly'])} old")
        return frag, lines, foot, head, meta
    shown = gazed(R, sector, n) if sector else exemplars(R, NEAR_ROLES, n)     # the gaze shows what is there; the unturned view teaches
    lines = [near_line(d, v) for d in shown]
    if sector:
        if len(shown) < len(R):
            lines.append(f"  … {len(R) - len(shown)} systems outside the gaze or below the horizon")
        frag = f"{len(shown)} near system{'s' if len(shown) != 1 else ''} in the gaze"
    else:
        rest = [d for d in R if d["id"] not in {x["id"] for x in shown}]
        if rest:
            lines.append(overflow(rest, "systems"))
        near = min(shown, key=lambda d: d["ly"]); fast = max(shown, key=lambda d: abs(d["rv"] or 0))
        frag = (f"{up} of {len(R)} near systems up; the nearest voice {nice(near['name'])}, {light_str(near['ly'])}, {near['act']}; "
                f"the fastest along the line of sight {nice(fast['name'])}, {rate_words(fast['rv'])}")
    head = (f"near: {len(R)} systems within 13 light-years · {up} above the horizon · light "
            f"{min(d['ly'] for d in R):.1f}–{max(d['ly'] for d in R):.1f} years — the neighbourhood")
    foot = [f"  ⋯ fix — (clock) on every line: no retina — catalogue positions turned by the sidereal clock over home · catalogue {SOURCE}; "
            f"distance = 3261.56/parallax; {WIKI_V_NOTE}; the prose is identity only — no counts, no dates the residual cannot check · {pm_clause()} · "
            "hue: the catalogued class letter, its kelvin interpolated — MODELED, labelled by class · closing/opening is the catalogued radial velocity, "
            "heliocentric — Earth's 30km/s ride is NOT in it (the envoy layer's rates are geocentric; the two never blend); an unphysical catalogue value is "
            "refused aloud, never used · a word sent now returns in twice the light: the conversational horizon, whoever answers · "
            "the unturned view is a span of exemplars — each line wears the role that put it there (nearest voice, brightest, fastest radial — along the line of sight; the fastest across the sky is proper motion, on truth — coldest, highest now, "
            "next to set, next to rise, the edge); the gaze shows what is there · the nearest now in this scope is the nearest line in the frame · a mark's stand may carry one veil word (behind the roof · too faint for here · washed by the Moon), only when the instrument for it exists — veil.py"]
    meta = {"confession": (f"MODELED, no retina — {len(R)} systems read from SIMBAD {READ_AT.split(' ')[1][:10] if ' ' in READ_AT else READ_AT[:10]}, turned by the clock; "
                           + ("the gaze shows what is there" if sector else "a span of exemplars, not a census — each wears its role") + "")}
    if shown:
        near = min(shown, key=lambda d: d["ly"])
        meta["nearest_now"] = (near["ly"] * YEAR_S, f"{nice(near['name'])}'s light, {light_str(near['ly'])} old")
    return frag, lines, foot, head, meta

# ---------------------------------------------------------------- far
def far_rows(as_of, anchor):
    out = []
    for c in FAR_ROWS:
        l, b = gal_from_radec(c["ra_h"], c["dec_deg"])
        out.append({**c, **deep.stand(c["ra_h"], c["dec_deg"], as_of, anchor), "l": l, "b": b, "hue_s": deep.hue_of(*c["hue"]),
                    "lum": spectrum.lum_str(c["V"]) if c["V"] is not None else "mag ? because SIMBAD carries no V"})
    out.sort(key=lambda d: (-int(d["rank"]), d["ly"] or 0))
    return out

def far_line(d, v):
    light = ("light ? because no distance in the catalogue read" if d["ly"] is None
             else f"light {light_str(d['ly'])}" + (" (lookback)" if d["z"] is not None and d["z"] >= 0.01 else ""))   # the cosmology is named on the foot and truth — no new number on the line
    w = v.word(d["alt"], d["az"], d["V"])
    return f"  f:{d['id']} {bracket(d)} | {d['act']}{' · ' + w if w else ''} | {d['hue_s']} | {d['lum']} | {lb_str(d['l'], d['b'])} | {light} | {d['what']}"

def render_far(as_of, n=8, anchor=None, sector=None, veil=None):
    anchor = anchor or ANCHOR
    v = veil or veil_mod.compose(as_of, anchor)
    for part in ("basic", "distance"):
        ok, why = WHOLE[part]
        if not ok: return refused("far", why)
    if not FAR_ROWS: return refused("far", "no far row resolved from the residual")
    R = far_rows(as_of, anchor)
    up = sum(1 for d in R if d["alt"] > 0)
    shown = gazed(R, sector, n) if sector else exemplars(R, far_roles(), n)     # one of each kind of structure, an up one preferred
    lines = [far_line(d, v) for d in shown]
    if sector:
        if len(shown) < len(R):
            lines.append(f"  … {len(R) - len(shown)} marks outside the gaze or below the horizon")
        frag = f"{len(shown)} far mark{'s' if len(shown) != 1 else ''} in the gaze"
    else:
        rest = [d for d in R if d["id"] not in {x["id"] for x in shown}]
        if rest:
            lines.append(overflow(rest, "marks"))
        oldest = max((d for d in shown if d["ly"]), key=lambda d: d["ly"], default=None)
        frag = (f"{up} of {len(R)} far marks up; one of each kind from an arm nursery to the quasar"
                + (f", the oldest light shown {light_str(oldest['ly'])} ({nice(oldest['name'])})" if oldest else ""))
    head = f"far: {len(R)} landmarks of structure · {up} above the horizon · light in thousands to billions of years"
    foot = [f"  ⋯ fix — (clock) on every line: no retina — catalogue positions turned by the sidereal clock over home · catalogue {SOURCE}; "
            "each distance is one measurement from the ledger (best method, then newest — the bibcode rides truth), rounded to the source's figures · "
            f"past z 0.01 `light` is LOOKBACK TIME, {COSMO_REF}, computed — never a luminosity distance · ℓ,b are computed from the J2000 position, never typed · "
            "nebulae wear their emission lines (the physics of an HII region, typed); clusters and galaxies wear the catalogue's B−V turned to a hue by the same "
            "blackbody fit the stars use — a galaxy is not a blackbody, so the swatch is a mean, MODELED — or say the catalogue has no B−V · "
            "the unturned view shows one exemplar of each kind of structure (arm nursery · arm cluster · halo globular · satellite · Local Group · nearest group · "
            "cluster · quasar), an up one preferred, else the nearest — the gaze shows what is there · every far mark describes a thing as it was, and some may no longer be"]
    meta = {"confession": (f"MODELED, no retina — {len(R)} landmarks read from SIMBAD {READ_AT.split(' ')[1][:10] if ' ' in READ_AT else READ_AT[:10]}; "
                           + ("the gaze shows what is there" if sector else "one of each kind of structure shown")
                           + f"; past z 0.01 light is lookback, {COSMO_REF.split(' (')[0]}")}
    near = min((d for d in shown if d["ly"]), key=lambda d: d["ly"], default=None)
    if near:
        meta["nearest_now"] = (near["ly"] * YEAR_S, f"{nice(near['name'])}'s light, {light_str(near['ly'])} old")
    return frag, lines, foot, head, meta

# ---------------------------------------------------------------- truth: every visible id has one row
def _key(s): return re.sub(r"[^a-z0-9]", "", str(s).lower())
_LAW = "none — no feed wrote this row; the catalogue read is the record"

def truth(ident):
    """'n:barnard', 'f:m87', 'g:center', 'g:seat', 'g:band', or a name — the catalogue row raw."""
    key = _key(ident.split(":", 1)[-1])
    if not key: return None
    for c in NEAR_ROWS:
        if key in (_key(c["id"]), _key(c["name"])):
            l, b = gal_from_radec(c["ra_h"], c["dec_deg"])
            return {"id": f"n:{c['id']}", "name": c["name"], "simbad_asked": c["asked"], "simbad_main_id": c["main_id"],
                    "ra_h_J2000": round(c["ra_h"], 5), "dec_deg_J2000": round(c["dec_deg"], 5), "l_deg": round(l, 2), "b_deg": round(b, 2),
                    "parallax_mas": c["plx"], "parallax_err_mas": c["plx_err"], "light_years": round(c["ly"], 4), "spectral_type": c["sp"],
                    "hue": deep.hue_of(*c["hue"], full=True), "mag_V": c["V"], "mag_B": c["B"], "V_note": c["V_note"],
                    "radial_velocity_kms": c["rv"], "rv_note": c["rv_note"], "proper_motion_mas_yr": c["pm_mas_yr"],
                    "moved_deg_since_J2000": c["pm_deg_since_J2000"], "what": c["what"], "catalogue": SOURCE, "residual": _LAW}
    for c in FAR_ROWS:
        if key in (_key(c["id"]), _key(c["name"])):
            l, b = gal_from_radec(c["ra_h"], c["dec_deg"])
            return {"id": f"f:{c['id']}", "name": c["name"], "simbad_asked": c["asked"], "simbad_main_id": c["main_id"],
                    "ra_h_J2000": round(c["ra_h"], 5), "dec_deg_J2000": round(c["dec_deg"], 5), "l_deg": round(l, 2), "b_deg": round(b, 2),
                    "kind": c["kind"], "light_years": c["ly"], "light_from": c["light_kind"], "redshift": c["z"], "distance_measurement": c["distance"],
                    "hue": deep.hue_of(*c["hue"], full=True), "mag_V": c["V"], "mag_B": c["B"], "what": c["what"], "catalogue": SOURCE, "residual": _LAW}
    for aid, name, lb, frame, what in ANCHORS:
        if key in (_key(aid), _key(name)):
            ra, dec = radec_from_gal(*lb)
            return {"id": f"g:{aid}", "name": name, "l_deg": round(lb[0], 3), "b_deg": round(lb[1], 3), "ra_h_J2000": round(ra, 4), "dec_deg_J2000": round(dec, 4),
                    "frame": frame, "what": what, "catalogue": SEAT_SOURCE, "residual": "none — a direction, not a thing; the coordinate is the record"}
    if key in ("seat", "thesunsseat"):
        return {"id": "g:seat", "R0_kpc": R0_KPC, "R0_ref": R0_REF, "R0_light_years": round(R0_LY), "z_sun_pc": Z_SUN_PC, "z_ref": Z_REF,
                "arm": "Orion Spur (Local Arm); Sagittarius arm ~5,000 ly inward, Perseus arm ~6,500 ly outward", "arms_ref": ARMS_REF,
                "catalogue": SEAT_SOURCE, "residual": "none — literature constants; each reference is the record"}
    if key in ("lap", "thelap"):
        return {"id": "g:lap", "frame": "galactocentric", "theta0_kms": THETA0_KMS, "theta0_ref": THETA0_REF, "lap_myr": round(LAP_MYR, 1),
                "laps_since_sun_formed": round(LAPS, 1), "sun_age_myr": SUN_AGE_MYR, "sun_age_ref": SUN_AGE_REF, "toward": "g:rotation (ℓ 90°, b 0°)",
                "catalogue": SEAT_SOURCE, "residual": "none — computed from R0 and Θ0; the references are the record"}
    if key in ("rift", "thegreatrift", "greatrift"):
        cl, cb = gal_from_radec(*COALSACK_RADEC)
        return {"id": "g:rift", "what": "the Great Rift — foreground dust splitting the Milky Way's band from Cygnus (near Deneb) through Aquila to Sagittarius/Ophiuchus",
                "l_range_deg": list(RIFT_L), "sampled_at_b_deg": 0.0, "geometry": "a region, coarse, by longitude — not a catalogue coordinate; the lane leans north of the plane toward Ophiuchus",
                "visibility": "a dark sky and dark-adapted eyes; below a city's glow", "reference": RIFT_REF,
                "coalsack": {"ra_h_J2000": COALSACK_RADEC[0], "dec_deg_J2000": COALSACK_RADEC[1], "l_deg": round(cl, 2), "b_deg": round(cb, 2), "source": "ESO eso1539a, read 2026-09-01",
                             "culmination_alt_deg_from_home": round(90 - abs(ANCHOR["lat"] - COALSACK_RADEC[1]), 2)},
                "distance": "not read tonight — the Rift's clouds are catalogued in Gaia dust maps; a future read",
                "catalogue": "geometry typed and labelled coarse; the two references above were read by another seat and are relayed", "residual": "none — a dark structure, said in words"}
    if key in ("band", "themilkyway", "plane"):
        return {"id": "g:band", "what": "the galactic plane, b = 0°, as a great circle turned by the sidereal clock", "ngp_ra_deg": NGP_RA, "ngp_dec_deg": NGP_DEC,
                "l_of_celestial_pole_deg": L_NCP, "frame": "J2000 galactic", "anchors": [a[0] for a in BAND_ANCHORS],
                "catalogue": "the IAU 1958 galactic frame in its J2000 form — the constants are the record", "residual": "none — a coordinate system, not a thing"}
    return None

# ---------------------------------------------------------------- the arithmetic's and the residual's falsifiers
def check():
    """Return the failures; an empty list means the compass held and the residual is whole."""
    import datetime
    bad = []
    for part in ("basic", "distance"):
        ok, why = WHOLE[part]
        if not ok: bad.append(f"residual not whole — {why}")
    for asked in NEAR_ASKED + FAR_ASKED:
        if asked not in _BASIC: bad.append(f"'{asked}' has no row in the residual")
    if len(NEAR_ROWS) != 28: bad.append(f"near: {len(NEAR_ROWS)} systems resolved, the head says 28")
    if len(FAR_ROWS) != len(FAR): bad.append(f"far: {len(FAR_ROWS)} of {len(FAR)} resolved")
    asked_basic = open(os.path.join(RESIDUAL, "basic.query.txt")).read() if RESIDUAL else ""
    for asked in NEAR_ASKED + FAR_ASKED:
        if f"query id {asked}\n" not in asked_basic: bad.append(f"'{asked}' was not in the query that produced the residual")
    for c in NEAR_ROWS:
        if c["ly"] > 13.2: bad.append(f"{c['id']}: {c['ly']:.2f} ly is outside the 13-light-year selector")
    ra, dec = radec_from_gal(0, 0)
    if abs(ra * 15 - 266.405) > 0.02 or abs(dec + 28.936) > 0.02: bad.append(f"center: got RA {ra*15:.3f}° Dec {dec:.3f}°, want 266.405 −28.936")
    l, b = gal_from_radec(17.7611, -29.0078)                                   # Sgr A*
    if not (l > 359.8 or l < 0.2) or abs(b + 0.046) > 0.05: bad.append(f"Sgr A*: got ℓ {l:.3f} b {b:.3f}, want ~359.94 −0.05")
    l2, b2 = gal_from_radec(*radec_from_gal(123.4, -45.6))
    if abs(l2 - 123.4) > 1e-6 or abs(b2 + 45.6) > 1e-6: bad.append(f"round trip: {l2:.6f} {b2:.6f}")
    ra, dec = radec_from_gal(*APEX_LB)                                         # the solar apex lands in Hercules
    if not (17.3 < ra < 18.4 and 10 < dec < 40): bad.append(f"solar apex: RA {ra:.2f}h Dec {dec:.1f}° — not Hercules")
    if abs(lookback_gyr(0.1576) - 2.05) > 0.05: bad.append(f"lookback(z 0.1576) = {lookback_gyr(0.1576):.3f} Gyr, want ~2.05")
    for k in range(0, 24, 5):
        t = datetime.datetime(2026, 9, 1, k, 0, tzinfo=datetime.timezone.utc)
        crest, _, _ = band_arc(band_points(t, ANCHOR))
        pole_alt = deep.altaz(*radec_from_gal(0, 90), t, ANCHOR)[0]
        if abs(crest[1] - (90 - abs(pole_alt))) > 1.0: bad.append(f"crest {crest[1]:.2f} vs 90−|pole {pole_alt:.2f}| at {k:02d}Z")
    ids = [r[0] for r in CATALOG]
    if len(ids) != len(set(ids)): bad.append("duplicate ids in CATALOG")
    culm = 90 - abs(ANCHOR["lat"] - COALSACK_RADEC[1])                            # the Coalsack never rises from the north, and must from the south
    says = "never rises" in deep.stand(*COALSACK_RADEC, datetime.datetime(2026, 9, 2, 6, 0, tzinfo=datetime.timezone.utc), ANCHOR)["act"]
    if says != (culm < 0) and abs(culm) > 1: bad.append(f"Coalsack culminates at {culm:+.2f}° from home, and its line says it {'never rises' if says else 'rises'}")
    for vid in ["g:seat", "g:lap", "g:band", "g:rift"] + [f"g:{a[0]}" for a in ANCHORS] + [f"n:{c['id']}" for c in NEAR_ROWS] + [f"f:{c['id']}" for c in FAR_ROWS]:
        if truth(vid) is None: bad.append(f"{vid} renders but has no truth row")
    return bad

if __name__ == "__main__":
    from datetime import datetime, timezone
    argv = sys.argv[1:]
    if argv[:1] == ["truth"] and len(argv) > 1:
        row = truth(argv[1])
        print(json.dumps(row, ensure_ascii=False, indent=1) if row else f"truth: '{argv[1]}' is not a mark in the galaxy scope")
        sys.exit(0 if row else 2)
    if argv[:1] == ["--check"]:
        bad = check()
        print("\n".join(bad) if bad else f"check: held — residual whole ({WHOLE['basic'][1]}; {WHOLE['distance'][1]}; read {READ_AT}), every id asked, 28 near inside 13 ly, "
              "compass (center, Sgr A*, round trip, solar apex), lookback(z 0.1576) ≈ 2.05 Gyr, crest = 90° − |pole| at five clocks, the Coalsack culminates below the horizon, every visible id has a truth row")
        sys.exit(1 if bad else 0)
    as_of = datetime.fromisoformat(argv[argv.index("--as-of") + 1].replace("Z", "+00:00")) if "--as-of" in argv else datetime.now(timezone.utc)
    sector = None
    if "--toward" in argv:
        pt = argv[argv.index("--toward") + 1].upper()
        i = deep._PTS.index(pt); sector = [deep._PTS[(i + d) % 16] for d in (-2, -1, 0, 1, 2)]
    for render in (render_seat, render_band, render_near, render_far):
        frag, lines, foot, head, meta = render(as_of, 8, None, sector)
        print(head); print("\n".join(lines)); print("\n".join(foot)); print("frag:", frag, "| meta:", meta)
