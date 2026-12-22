#!/usr/bin/env python3
"""Craft for the lake: a vehicle is a list of parts, and each part answers to the fluid it sits in.

You make your own. A craft file is JSON: {"name": ..., "about": ..., "home": <a place>, "parts": [{"part": "hull", ...}, ...]}.
`lake yard <file>` measures it and says what it will do before it ever touches the water. BUILDING.md has the whole list.

The physics, part by part (none of it is scripted; a craft does what its parts add up to):
  hull      floats; friction on its wetted skin; a wall of wave drag at hull speed (displacement, flat) or a hump it can
            climb over (planing); sideways it resists by its draft; the wind pushes on its topsides (windage).
  board     a keel, centreboard or leeboard: a wing in the water. It only grips when the boat is moving.
  sail      a wing in the air: lift across the apparent wind, drag along it, set by the sheet. It heels the boat.
  rudder    turns her in proportion to the water going past it (or the propeller's wash).
  engine    thrust in water or in air, falling off as speed rises. A water screw washes the rudder and walks astern.
  wing      lift, with a drag polar that follows from its span, area and finish. Brakes if fitted.
  wheels    lets a craft roll on the ground (a wheel or a skid).
  envelope  hot air: lift from the temperature inside, a burner, a vent, and a great deal of thermal patience. Hands to
            hold her at launch, a rip line to end a landing, and a pibal to read the air she hasn't been through.
  crew      movable weight: hiking out holds a dinghy up.
  hook      somewhere a rope can be made fast.
  anchor    holds her in water shallower than its scope.
  ballast   tanks: she can go under, as deep as she is built for. lamp, hydrophone, sounder: what she knows down there.
"""
import math
import types
from world import (G, RHO_A, RHO_W, T_AMB, vec, bearing_of, wrap180, clamp, ground, water_kind, where, in_field, PLACES, sun, point)
import world as _W                                     # for PILED, read at the moment of use: the Flight is appended after the Cut

LAYER = 50                                # a balloon remembers the air in bands this deep (the turn is only about 60 m thick)
PIBAL_CLIMB, PIBAL_SIGHT = 2.8, 2500.0    # a toy balloon's climb, m/s; how far off it can be followed at noon, m

# part: {param: (default, low, high)}; None default means required
PARTS = {
    "hull": {"mass": (None, 15, 400000), "length": (None, 1.5, 40), "beam": (None, 0.4, 10.0), "draft": (0.2, 0.0, 3.5),
             "windage": (1.0, 0.0, 300.0), "drag_area": (None, 0.0, 40.0)},   # + form: displacement|flat|planing|fuselage
    "board": {"area": (0.3, 0.05, 4.0), "depth": (0.7, 0.1, 2.0), "mass": (5, 0, 4000)},
    "keel": {"area": (None, 1.0, 60.0), "depth": (0.5, 0.0, 2.0), "mass": (0, 0, 150000)},       # a board nobody raises: a ship's long keel
    # a craft may carry several sails (for a ship with a crew). Each has a name, stands `arm` metres forward (+) or aft (-)
    # of her middle, and is fore-and-aft (a boom and a sheet) or square (a yard and braces: it can be laid aback)
    "sail": {"area": (None, 1.0, 400.0), "height": (None, 1.0, 30.0), "mass": (10, 0, 2000), "arm": (0.0, -20.0, 20.0)},     # + name ; + rig
    "rudder": {"area": (0.12, 0.02, 8.0)},
    "engine": {"thrust": (None, 20, 4000), "top": (None, 1.0, 70.0), "mass": (20, 0, 600), "astern": (0.5, 0.0, 1.0),
               "walk": (0.0, -0.05, 0.05)},                                     # + medium: water|air ; + name
    "wing": {"span": (None, 4, 20), "area": (None, 4, 30), "mass": (None, 30, 600), "finish": (0.7, 0.0, 1.0),
             "brakes": (0, 0, 1)},
    "wheels": {"brake": (0.3, 0.02, 0.6)},
    "envelope": {"volume": (None, 600, 4000), "mass": (None, 60, 500), "burner": (2500, 500, 4000), "fuel": (40, 5, 120)},
    "crew": {"mass": (75, 0, 3000)},
    "hook": {},
    "anchor": {"scope": (8.0, 2.0, 30.0)},
    # a boat that can go under: ballast tanks (how deep she is built to go), a lamp, a hydrophone, an echo sounder
    "ballast": {"depth": (8.0, 2.0, 14.0), "height": (0.9, 0.4, 2.0)},
    "lamp": {"reach": (4.0, 1.0, 8.0)},
    "hydrophone": {},
    "sounder": {},
}
# The steerer's eye in the Cut: degrees of helm per metre off the middle, its slow sum, and per unit of sideways drift. Once
# these were 4, 0.006, 45, and the slow sum wound up: on a steady order in light air her own hands swung her up to 3 m either side
# of the middle, about every 80 s (one pilot took that pendulum for their own helm through four tries at the lock). Measured with these:
# 0.03 m of swing in light air from 2 m off; in a 3 m/s crosswind 0.4 m of swing, lying about half a metre to leeward.
CANAL_P, CANAL_I, CANAL_D, CANAL_NEAR = 8.0, 0.003, 120.0, 1.5
CANAL_V, CANAL_SLOW = 1.4, 4.0       # below this speed she holds more angle per metre off, up to this many times
REEF = (1.0, 0.72, 0.5)
# A rigged ship (several sails, or one that is square or stands off her middle). Her gear moves at a crew's pace, and what her
# sails do to her head is the sum of each one's side force times its arm: YAW_K turns that moment into a rate of turn against
# her mass and length. Set by trial with a 26 m ship: a jib alone bears her away at about a degree a second with no way on,
# which her rudder masters once she has a metre a second through the water.
SHEET_RATE, BRACE_RATE, SET_RATE, YAW_K = 8.0, 8.0, 0.06, 0.009
BRACE_SHARP = 55.0                         # as far round as a yard goes: 35 degrees off her centreline, either way
RESERVED = {"all", "trim", "in", "out", "round", "square", "sharp", "port", "starboard", "full", "half", "furl", "up", "down", "on", "off",
            "steer", "helm", "sheet", "brace", "set", "reef", "board", "hike", "throttle", "anchor", "tack", "gybe", "chart", "glass", "look"}
ROPE_LEN, ROPE_K, ROPE_C, WEAK_LINK = 60.0, 600.0, 400.0, 5000.0


class Refused(Exception):
    pass


try:                                                   # the mist forest (forest.py): land to the lake's map, and only a hull's own step
    import forest as _F                                # asks it for support. Imported here, after Refused, because forest.py raises it.
except Exception:                                      # noqa: BLE001   without the forest the lake is exactly as it was
    _F = None


def _mist_for(c, w, kind):
    """The mist as this hull's water, or None. Only a hull that is afloat, aground or on her side, on what the map calls land,
    inside the forest's bowl: aircraft, balloons and everything on the lake never ask."""
    if _F is None or kind is not None or c.hull is None or c.env or c.where not in ("water", "aground", "capsized"):
        return None
    try:
        return _F.Mist(w, c) if _F.inside(c.x, c.y) else None
    except Exception:                                  # noqa: BLE001   a fault in the forest takes the forest out, never the lake
        return None


def sail_coef(alpha):
    """Lift and drag of a sail at an angle of attack in degrees. Past 22 it stalls: less pull, much more drag."""
    if alpha <= 0:
        return 0.0, 0.07
    cl = 1.35 * math.sin(math.radians(alpha * 90 / 22)) if alpha < 22 else 1.35 * max(0.0, 1 - (alpha - 22) / 68)
    return cl, 0.07 + 1.2 * math.sin(math.radians(min(alpha, 90))) ** 2


class Craft:
    # What a craft made before stations never had. A checkpoint taken by an older lake puts her back without them (a Verdigris
    # saved by one could not be stepped: "'Craft' object has no attribute 'hands'"), so every craft has
    # them by her class: no rig of several sails, no stations, nobody at them, no way round ordered. __init__ gives each new
    # craft her own; these are never written to (the two maps cannot be).
    rig, sails, ordered = None, (), None
    stations = hands = types.MappingProxyType({})

    def __init__(self, spec, owner):
        self.spec, self.owner = spec, owner
        self.name = str(spec.get("name") or "").strip()
        if not (1 <= len(self.name) <= 24):
            raise Refused("a craft needs a name of 1 to 24 letters")
        self.about = str(spec.get("about") or "")[:300]
        self.parts = {}
        self.engines = []
        self.sails = []
        for raw in spec.get("parts") or []:
            kind = raw.get("part")
            if kind not in PARTS:
                raise Refused(f"no such part as {kind!r}; the yard stocks: {', '.join(PARTS)}")
            p = {}
            for key, (dflt, lo, hi) in PARTS[kind].items():
                v = raw.get(key, dflt)
                if v is None:
                    if key == "drag_area":
                        continue
                    raise Refused(f"a {kind} needs its {key} ({lo} to {hi})")
                v = float(v)
                if not lo <= v <= hi:
                    raise Refused(f"{kind}.{key} = {v:g} is outside what the yard can build ({lo} to {hi})")
                p[key] = v
            for key in raw:
                if key not in PARTS[kind] and key not in ("part", "form", "medium", "name", "rig"):
                    raise Refused(f"a {kind} has no {key!r}; it has: {', '.join(PARTS[kind]) or 'nothing to set'}")
            if kind == "hull":
                p["form"] = raw.get("form", "displacement")
                if p["form"] not in ("displacement", "flat", "planing", "fuselage"):
                    raise Refused("hull.form is one of displacement, flat, planing, fuselage")
                p.setdefault("drag_area", {"fuselage": 0.035, "planing": 0.3}.get(p["form"], 0.5))
            if kind == "engine":
                p["medium"] = raw.get("medium", "water")
                if p["medium"] not in ("water", "air"):
                    raise Refused("engine.medium is water or air")
                p["name"] = str(raw.get("name", "engine"))[:20]
                self.engines.append(p)
            elif kind == "sail":
                p["name"] = str(raw.get("name") or ("sail" if not self.sails else f"sail{len(self.sails) + 1}")).strip().lower()
                p["rig"] = raw.get("rig", "fore-and-aft")
                if p["rig"] not in ("fore-and-aft", "square"):
                    raise Refused("sail.rig is fore-and-aft or square")
                if not (p["name"].isalpha() or p["name"][:4] == "sail") or len(p["name"]) > 12 or p["name"] in RESERVED or any(p["name"] == o["name"] for o in self.sails):
                    raise Refused(f"a sail's name is one word of letters, her own, and not an order: {p['name']!r} will not do")
                if len(self.sails) >= 8:
                    raise Refused("eight sails is as many as the yard will bend to one craft")
                self.sails.append(p)
                self.parts.setdefault("sail", p)
            elif kind in self.parts:
                raise Refused(f"one {kind} to a craft")
            else:
                self.parts[kind] = p
        P = self.parts
        if "hull" not in P and "envelope" not in P:
            raise Refused("a craft needs a hull or an envelope: something has to hold it up")
        if "board" in P and "keel" in P:
            raise Refused("a board or a keel, not both")
        # a rigged ship: each sail is worked by its own name. `rig` holds how each is set: want (trim, or a sheet's degrees, or a
        # yard's place: 0 squared, + braced for a wind from starboard, - from port), at (where the gear is now), set and want_set
        # (0 furled to 1), and what it is doing. To everything that only asks "has she a sail" she has one: the sum of them.
        self.rig = None
        if len(self.sails) > 1 or any(sl["rig"] == "square" or sl["arm"] for sl in self.sails):
            self.rig = {sl["name"]: {"want": "trim", "at": 0.0 if sl["rig"] == "square" else 45.0, "set": 0.0, "want_set": 0.0, "state": "furled", "drive": 0.0, "side": 0.0}
                        for sl in self.sails}
            area = sum(sl["area"] for sl in self.sails)
            P["sail"] = {"area": area, "height": sum(sl["area"] * sl["height"] for sl in self.sails) / area, "mass": sum(sl["mass"] for sl in self.sails), "arm": 0.0,
                         "name": "her sails", "rig": "several"}
        self.hull, self.wing, self.env, self.sail = P.get("hull"), P.get("wing"), P.get("envelope"), P.get("sail")
        self.board, self.rudder, self.crew = P.get("board") or P.get("keel"), P.get("rudder"), P.get("crew")
        self.dry = sum(p.get("mass", 0.0) for p in P.values()) + sum(e["mass"] for e in self.engines)
        if self.wing and not self.hull:
            raise Refused("a wing needs a hull (a fuselage, or floats) to carry it")
        if self.hull and self.hull["form"] != "fuselage":
            h = self.hull
            cap = RHO_W * h["length"] * h["beam"] * max(h["draft"], 0.05) * 0.75
            if self.dry > cap * 1.6:
                raise Refused(f"she would sink: {self.dry:.0f} kg on a hull that floats about {cap:.0f} kg. More length, beam or draft")
        self.home = spec.get("home")
        if self.home not in PLACES:
            self.home = "the Field's south end" if (self.wing and self.hull["form"] == "fuselage") else \
                "the Field's north end" if self.env else "the south buoy" if self.wing else \
                "the Wharf" if (self.hull["form"] == "flat") else "the Strand"
        self.fuel = self.env["fuel"] if self.env else 0.0
        self.temp = T_AMB
        self.x = self.y = self.z = self.vx = self.vy = self.vz = 0.0
        self.hdg, self.heel, self.heel_side, self.bank, self.V, self.yaw = 0.0, 0.0, 0, 0.0, 0.0, 0.0
        self.where = "ashore"            # ashore | water | ground | air | capsized | aground | ditched | bent | under
        self.c = {"steer": None, "helm": 0.0, "sheet": 45.0, "reef": 0, "board": 1.0, "hike": 0.0, "throttle": 0.0,
                  "speed": None, "brakes": 0.0, "burn": 0.0, "vent": 0.0, "height": None, "anchor": False, "dive": None, "lamp": False}
        self.zd, self.on_bottom = 0.0, False   # how far under the surface her keel is, when she is under at all
        self.cloud = 0.0                 # the bottom she has stirred up round herself, 0 to 1: it settles, and she can leave it behind
        self.sheet = 45.0
        self.s = {}                      # what she feels right now; sense.py reads it
        self.events = []                 # (t, words, urgent)
        self.rope = None                 # the Rope she is on, if any
        self.rope_f = (0.0, 0.0, 0.0)
        self.held, self.ripped, self.light_said = False, False, False   # a balloon: hands on the basket; her top hauled open
        self.pibal, self.layers = None, {}                              # a pilot balloon she is watching; the air she knows, by height
        self.trail, self.spots = [], []                                 # her last minute: (t, vz, cog, sog); where her way down has ended lately
        self.odo, self.since_wake, self.launched_at, self.stuck_t, self.gather = 0.0, 0.0, None, 0.0, False
        self.tacking = self.gathering = False
        self.xint, self.thr_auto = 0.0, 0.5
        # stations: a craft worked by more than one pair of hands. Each station holds some of her controls: a control's
        # own word (steer, helm, anchor, throttle ...), a sail's name (that sail's sheet or brace, and how much of it is set),
        # or a place to look from (chart: the navigator's table; glass: the lookout's far glass). `hands` is who has taken which.
        self.stations, self.hands = {}, {}
        st = spec.get("stations")
        if st is not None:
            words = set(self.controls()) | {sl["name"] for sl in self.sails} | {"chart", "glass"}
            if not isinstance(st, dict) or not 1 <= len(st) <= 8:
                raise Refused("stations is a set of one to eight named stations, each with the controls it holds")
            seen = {}
            for name, holds in st.items():
                if not (isinstance(name, str) and name.replace("_", "").isalpha() and len(name) <= 16) or not isinstance(holds, list):
                    raise Refused(f"a station is a name (letters, _) and a list of what it holds: {name!r} will not do")
                for h_ in holds:
                    if h_ not in words:
                        raise Refused(f"station {name} holds {h_!r}, which she has not got. She has: {', '.join(sorted(words))}")
                    if h_ in seen and h_ not in ("chart", "glass"):
                        raise Refused(f"{h_} is held by both {seen[h_]} and {name}: one pair of hands to a rope")
                    seen[h_] = name
                self.stations[name.lower()] = [str(h_) for h_ in holds]
        if self.wing:
            w = self.wing
            self.AR = w["span"] ** 2 / w["area"]
            self.e = 0.85 if self.AR > 12 else 0.78
            self.cd0 = 0.016 - 0.009 * w["finish"]
            self.clmax = 1.45 if self.hull["form"] == "fuselage" else 1.6
            self.c["speed"] = round(self.v_best(), 1)

    # ---- what the yard can say about her before she moves --------------------------------------------------------
    @property
    def mass(self):
        return self.dry + self.fuel

    def f_area(self):
        return (self.hull or {}).get("drag_area", 0.0)

    def v_stall(self, n=1.0):
        w = self.wing
        return math.sqrt(2 * self.mass * G * n / (RHO_A * w["area"] * self.clmax))

    def water_drag(self, u, lift_frac=0.0, canal=False):
        """The water's hold on her hull along her own length at `u` m/s through it (N, signed like u): skin, then waves."""
        h, m = self.hull, self.mass
        vhull = self.hull_speed()
        wet = h["length"] * (h["beam"] + 2 * h["draft"]) * 0.7 * (1 - 0.85 * lift_frac)
        xh = abs(u) / (0.9 * vhull)
        if h["form"] == "planing":                      # up on the plane she rides on a fraction of her skin, never less than a seventh of it
            wet *= max(0.15, 1 / (1 + 0.6 * xh * xh))
        R = 0.5 * RHO_W * 0.0045 * wet * u * abs(u)
        if h["form"] == "planing":
            # the hump, and past it the price of being held up by the water at all: about a twentieth of her weight, for as long
            # as she planes. Without that plateau nothing grew with speed and a dinghy ran away (once the Eddy, 10 m/s in
            # under 6 m/s of wind, still gathering)
            R += m * G * (1 - lift_frac) * (0.135 * xh ** 4 / (1 + xh ** 6) + 0.05 * xh ** 8 / (300 + xh ** 8)) * (1 if u >= 0 else -1)
        else:
            R += m * G * 0.02 * min(abs(u) / vhull, 2.5) ** 6 * (1 if u >= 0 else -1)
        if canal:
            R *= 1 + 3 * (u / 1.85) ** 2
        return R

    def carry(self, u0, head_air=0.0, canal=False):
        """With nothing driving her, how far she carries from `u0` m/s until she has lost her way (under 0.3 m/s): (metres, lake
        seconds). `head_air` is the lake's wind along her bow, positive on the nose. Worked out from the same water drag her
        step uses, plus the air on her topsides; a flogging sail's drag is left out, so she will stop a little shorter than this."""
        u, x, t = u0, 0.0, 0.0
        while u > 0.3 and t < 600.0:
            a_air = head_air + u
            F = -self.water_drag(u, 0.0, canal) - 0.5 * RHO_A * self.f_area() * a_air * abs(a_air)
            u += F / self.mass * 0.25
            x += max(u, 0.0) * 0.25
            t += 0.25
        return x, t

    def drag(self, V, n=1.0, brakes=0.0):
        w = self.wing
        q = 0.5 * RHO_A * V * V
        return q * (self.f_area() + w["area"] * (self.cd0 + 0.07 * brakes * w["brakes"])) + \
            (n * self.mass * G) ** 2 / (q * math.pi * self.e * w["span"] ** 2)

    def v_best(self):
        vs = self.v_stall()
        return min((self.drag(vs * (1 + i / 50)) , vs * (1 + i / 50)) for i in range(2, 90))[1]

    def hull_speed(self):
        return 1.25 * math.sqrt(self.hull["length"])

    def stands(self):
        """The apparent wind a sailing boat stands, hiked hard, before the rail goes under. Her yardstick for the wind over the deck."""
        if not (self.sail and self.hull):
            return None
        k = G * (self.mass * self.hull["beam"] * 0.22 + (self.crew or {"mass": 0})["mass"] * self.hull["beam"] * 0.9)
        return math.sqrt(k * 0.6 / (0.5 * RHO_A * self.sail["area"] * 1.35 * self.sail["height"]))

    def measure(self):
        """The yard's measure: plain lines about what these parts add up to."""
        out = [f"{self.name}: {self.mass:.0f} kg all up" + (f", home {self.home}" if self.home else "")]
        h = self.hull
        if h and h["form"] != "fuselage":
            out.append(f"hull: {h['length']:g} m {h['form']}, draws " + (f"{self.draft(1.0):.2f} m with her keel; " if "keel" in self.parts else f"{self.draft(1.0):.2f} m board down, {self.draft(0.0):.2f} m board up; ")
                       + (f"wave drag walls her in near {self.hull_speed():.1f} m/s" if h["form"] != "planing"
                          else f"a hump near {0.9 * self.hull_speed():.1f} m/s, then she planes"))
        if self.rig is not None:
            lim = self.stands()
            out.append("sails: " + "; ".join(f"{sl['name']} {sl['area']:g} m2 {'square' if sl['rig'] == 'square' else 'fore-and-aft'}, "
                                             + (f"{abs(sl['arm']):g} m {'forward' if sl['arm'] > 0 else 'aft'}" if sl["arm"] else "amidships") for sl in self.sails)
                       + f". All set she stands about {lim:.1f} m/s of apparent wind before her rail goes under: past that, take sail off her")
            fwd, aft = sum(sl["area"] * sl["arm"] for sl in self.sails if sl["arm"] > 0), -sum(sl["area"] * sl["arm"] for sl in self.sails if sl["arm"] < 0)
            out.append(f"balance: {fwd:.0f} m2·m of sail forward of her middle and {aft:.0f} aft. " + ("She carries a little weather helm: let go, she comes up into the wind"
                       if aft > fwd * 1.05 else "She carries lee helm: let go, she falls off the wind" if fwd > aft * 1.05 else "She is balanced")
                       + ". A square sail will not draw closer than about 60 degrees off the wind, and it can be laid aback")
        elif self.sail:
            lim = self.stands()
            out.append(f"sail: {self.sail['area']:g} m2; hiked hard she stands up to about {lim:.1f} m/s of apparent wind before the rail goes under: past that, ease or reef")
        for e in self.engines:
            out.append(f"{e['name']}: {e['thrust']:.0f} N in {e['medium']}, nothing left at {e['top']:g} m/s")
        if "ballast" in self.parts:
            b = self.parts["ballast"]
            out.append(f"ballast: she goes under, to {b['depth']:g} m at the deepest; she stands {b['height']:g} m keel to hatch"
                       + (f"; a lamp that reaches {self.parts['lamp']['reach']:g} m in clear water" if "lamp" in self.parts else "; no lamp")
                       + ("; a hydrophone" if "hydrophone" in self.parts else "") + ("; an echo sounder" if "sounder" in self.parts else ""))
        if self.wing:
            vb = self.v_best()
            out.append(f"wing: stalls at {self.v_stall():.1f} m/s; best glide {self.mass * G / self.drag(vb):.0f}:1 at {vb:.1f} m/s, "
                       f"sinking {self.drag(vb) * vb / (self.mass * G):.2f} m/s; brakes {'fitted' if self.wing['brakes'] else 'none'}")
            air = [e for e in self.engines if e["medium"] == "air"]
            if air:
                vc = 1.3 * self.v_stall()
                t = sum(e["thrust"] * max(0.0, 1 - vc / e["top"]) for e in air)
                out.append(f"climb: {(t - self.drag(vc)) * vc / (self.mass * G):+.1f} m/s at {vc:.0f} m/s, full throttle")
        if self.env:
            tn = T_AMB / (1 - self.mass / (RHO_A * self.env["volume"]))
            out.append(f"envelope: {self.env['volume']:.0f} m3; she floats level at {tn - 273:.0f} C inside (limit 120 C); "
                       f"burner {self.env['burner']:.0f} kW, fuel for about {self.fuel * 46000 / self.env['burner'] / 60:.0f} min of flame")
            if tn > 393:
                raise Refused("she is too heavy for that envelope: she would never leave the ground")
        ctl = self.controls()
        out.append("controls: " + ", ".join(ctl))
        if self.stations:
            out.append("stations: " + "; ".join(f"{n} ({', '.join(h_) or 'eyes only'})" for n, h_ in self.stations.items()))
        return out

    def controls(self):
        c = []
        if self.rudder or self.wing:
            c += ["steer"]
        if self.rudder:
            c += ["helm"]
        if self.rig is not None:
            c += (["sheet"] if any(sl["rig"] != "square" for sl in self.sails) else []) + (["brace"] if any(sl["rig"] == "square" for sl in self.sails) else []) + ["set"]
        elif self.sail:
            c += ["sheet", "reef"]
        if "board" in self.parts:
            c += ["board"]
        if self.crew and self.sail and self.rig is None:
            c += ["hike"]
        if self.engines:
            c += ["throttle"]
        if self.wing:
            c += ["speed", "circle"] + (["brakes"] if self.wing["brakes"] else [])
        if self.env:
            c += ["burn", "vent", "rip", "pibal"]
        if self.env or (self.wing and self.engines):
            c += ["height"]
        if "anchor" in self.parts:
            c += ["anchor"]
        if "ballast" in self.parts:
            c += ["dive", "surface"] + (["lamp"] if "lamp" in self.parts else []) + (["sound"] if "sounder" in self.parts else [])
        elif "sounder" in self.parts:
            c += ["sound"]
        if "hook" in self.parts:
            c += ["rope"]
        return c

    def draft(self, board=None):
        b = self.c["board"] if board is None else board
        return (self.hull or {"draft": 0.0})["draft"] + (self.board["depth"] * b if self.board else 0.0)

    def say(self, t, words, urgent=False):
        self.events.append((t, words, urgent))

    def place(self, x, y, hdg, where, z=0.0):
        self.x, self.y, self.z, self.hdg, self.where = x, y, z, hdg % 360, where
        self.vx = self.vy = self.vz = self.V = self.heel = self.bank = self.yaw = 0.0

    # ---- under the water --------------------------------------------------------------------------------------------
    DIVE_RATE = 0.35                  # m/s she sinks or rises on her tanks at the most (a first guess: slow enough to stop)

    def _dive(self, w, dt):
        """Under the surface: thrust against the water's drag, the lake's current carrying her, her tanks working toward the
        depth asked. `zd` is how far under the surface her keel is. She cannot go below the bottom or deeper than she is built."""
        c, s, b = self.c, {}, self.parts["ballast"]
        d = w.water.depth(self.x, self.y)
        fx, fy = vec(self.hdg)
        cu, cv = w.water.current(self.x, self.y)
        u = (self.vx - cu) * fx + (self.vy - cv) * fy
        thr = c["throttle"]
        # the speed where her screw has nothing left goes with the throttle, as on the surface; against her way it is a brake
        rev = max(0.02, abs(thr))
        T = sum(e["thrust"] * (thr if thr >= 0 else thr * e["astern"]) * (max(0.0, 1 - abs(u) / (e["top"] * rev)) if u * thr >= 0 else 1.0)
                for e in self.engines if e["medium"] == "water")
        # wholly under, more of her skin is in the water; and at a creep the water still holds her (skin drag alone goes as the
        # square and left her coasting for a minute with the motor off: both first dives lost what they had stopped for)
        u += (T - 1.6 * self.water_drag(u) - self.mass / 6.0 * u) / self.mass * dt
        if self.on_bottom:
            u *= max(0.0, 1 - 2.0 * dt)                # she drags on the bottom
        st = c["steer"]
        if st and st[0] == "hdg":
            self.hdg = (self.hdg + clamp(wrap180(st[1] - self.hdg), -10.0 * dt, 10.0 * dt)) % 360
        elif c["helm"]:
            self.hdg = (self.hdg + c["helm"] * 10.0 * dt) % 360
        fx, fy = vec(self.hdg)
        vx, vy = u * fx + cu, u * fy + cv
        nx, ny = self.x + vx * dt, self.y + vy * dt
        if w.water.depth(nx, ny) < b["height"] + 0.3:  # the slope has come up to meet her: she noses into it and stops
            if abs(u) > 0.1:
                self.say(w.t, f"she noses into the rising bottom in {w.water.depth(nx, ny):.1f} m of water and stops: there is no room ahead for her")
            u, vx, vy, nx, ny = 0.0, 0.0, 0.0, self.x, self.y
        # her own cloud: it settles in minutes (the coarse part, as under.SAND_SETTLE_S) and she moves out of it in a few metres
        self.cloud *= math.exp(-dt / 900.0) * math.exp(-math.hypot(nx - self.x, ny - self.y) / 3.0)
        self.x, self.y, self.vx, self.vy = nx, ny, vx, vy
        d = w.water.depth(self.x, self.y)
        floor = max(0.0, d - 0.05)                     # her keel can sit on the bottom
        want = min(c["dive"] if c["dive"] is not None else 0.0, b["depth"])
        wz = clamp((want - self.zd) * 0.5, -self.DIVE_RATE, self.DIVE_RATE)
        self.zd += wz * dt
        if self.zd >= floor:
            self.zd, wz = floor, 0.0
            if not self.on_bottom:
                self.on_bottom = True
                self.cloud = 1.0
                self.say(w.t, f"her keel settles on the bottom in {d:.1f} m, and it lifts round her in a slow cloud")
            if abs(u) > 0.05:
                self.cloud = 1.0                       # dragging along the bottom keeps it up
        elif self.on_bottom and self.zd < floor - 0.15:
            self.on_bottom = False
            self.say(w.t, "she lifts off the bottom")
        self.z = w.water.level(self.x, self.y) - self.zd
        if self.zd <= b["height"] * 0.3 and want <= 0.05:
            self.where, self.zd, self.on_bottom = "water", 0.0, False
            c["dive"] = None
            dark = sun(w.hour) <= 0.02                     # night on the lake's one sun, the mirror's gate too (it was < 6.2 or > 19.8)
            self.say(w.t, "she breaks the surface, the water streaming off her hatch, and lies there " + ("under the night sky" if dark else "in daylight"), True)
        s.update(stw=u, sog=math.hypot(vx, vy), cog=bearing_of(vx, vy) if math.hypot(vx, vy) > 0.05 else self.hdg, depth=d, zd=self.zd, room=floor - self.zd,
                 wz=wz, want=want, cur=(cu, cv), steerage=True, thrust=T)        # no wind down here: the keys are left out, not zero
        self.s = s

    # ---- one step of the lake's clock ------------------------------------------------------------------------------
    def step(self, w, dt):
        if self.where in ("ashore", "ditched", "bent"):
            self.s = {"sog": 0.0}
            return
        x0, y0 = self.x, self.y
        if self.env:
            self._balloon(w, dt)
        elif self.where == "under":
            self._dive(w, dt)
        elif self.where == "air":
            self._fly(w, dt)
        else:
            self._surface(w, dt)
        d = math.hypot(self.x - x0, self.y - y0)
        self.odo += d
        if self.where in ("water", "aground") and dt > 0 and "sog" in self.s and d / dt < 0.5 * self.s["sog"] and self.s["sog"] > 0.3:
            # over the ground is what she actually covered. Pinned on a bank her hull kept a speed the bank had already taken
            # ("over the ground 0.6 m/s" across three looks while the lock stayed 20 m ahead)
            self.s["sog"] = d / dt
        if self.where == "ground" and self.wing and self.s.get("sog", 0) > 4 and not in_field(self.x, self.y, 6):
            self.where, sp = "bent", self.s.get("sog", 0)
            self.vx = self.vy = 0.0
            self.say(w.t, f"she runs off the edge of the Long Field at {sp:.0f} m/s into the rough and stops with a lurch: a bent skid, nobody hurt. `recover` and she is carried home", True)
        if self.where == "water" and self.s.get("stw", 0) > 1.0 and not self.s.get("forest"):
            self.since_wake += d
            if self.since_wake > 12:
                self.since_wake = 0.0
                w.water.lay_wake(self.x, self.y, min(1.0, self.mass * self.s["stw"] / 4000.0), self.name)

    def _helm_for(self, w, tw_from, gain, dist, stw=0.0, kind=None, cn=None):
        """Her own hands on the tiller: what helm holds the ordered course. Returns helm -1..1 and the course steered."""
        st = self.c["steer"]
        self.gather = False
        if st is None:
            return self.c["helm"], None
        tgt = st[1] if st[0] == "hdg" else (tw_from - st[1]) % 360
        rowing = self.c["throttle"] > 0.1 and any(e["medium"] == "water" for e in self.engines)
        # under oars or a screw she can be turned through the wind with no way on, so her hands go straight where they are told
        # ("under oars her hands still obey the sailing no-go zone and row her the wrong way")
        if self.c.get("anchor"):                        # lying to her anchor or a buoy she swings to the wind and nobody tacks her (once
            self.tacking = self.gathering = self.wearing = False     # the Plumb on the cove's buoy was "worn round the long way")
            self.gather_since = None
        elif self.sail and self.where == "water" and not rowing:       # no helmsman tacks a boat that has no way on: gather speed first
            twa, twt = wrap180(tw_from - self.hdg), wrap180(tw_from - tgt)
            # Left to her own hands she goes round the shorter way. Told which (`tack`, `gybe`: server.py sets `ordered`), she goes
            # that way however long it is. (the first ship's first tack: ordered from a beam reach, the wheel answered "helm
            # down: tacking" and her hands wore her round toward the north bank, because the two ways round were as long as each other.)
            how = getattr(self, "ordered", None) if self.rig is not None else None      # a rigged ship only, for now: a dinghy told to tack from a reach stalled head to wind
            through = twa * twt < 0 and (how == "tack" or (how != "wear" and abs(twa) + abs(twt) < 170))
            if twa * twt > 0:
                self.wearing = False                                 # she is on the tack she was sent to: any wearing round is done
                self.ordered = None
            elif twa * twt < 0 and not through and not getattr(self, "tacking", False) and (abs(twa) < 150 or how == "wear"):
                self.wearing = True                                  # the new course lies nearer by the stern than by the bow: wear round, don't tack
            if getattr(self, "wearing", False):
                # she could not gather the way to tack, so she goes the long way: bears away, round through downwind ("her hands
                # pick the tack and then wait for way that isn't coming, when bearing away would get her there")
                self.tacking = self.gathering = False
                tgt = (self.hdg - 70 if twa > 0 else self.hdg + 70) % 360
            else:
                if not through:
                    self.tacking = self.gathering = False
                    self.gather_since = None
                elif not self.tacking:
                    if stw >= (1.4 if self.gathering else 1.1):
                        self.tacking, self.gathering = True, False      # enough way on: helm down and commit to the tack
                    else:
                        self.gathering = True
                        if getattr(self, "gather_since", None) is None:
                            self.gather_since = w.t
                        elif w.t - self.gather_since > 25.0:            # half a minute of gathering and still not enough: wear round instead
                            self.wearing, self.gather_since = True, None
                            self.say(w.t, "she can't gather the way to tack in this wind, so her hands bear away and wear her round the long way, stern through the wind")
                if through and self.gathering:
                    tgt, self.gather = (tw_from - (58 if twa > 0 else -58)) % 360, True
                elif through and self.tacking and abs(twa) + abs(twt) >= 170:
                    # the long way round, bow first, because she was told to tack: her hands steer for the wind's eye and a little
                    # past it. Once the wind is across her bow the course she was given is the near one and they steer for that
                    tgt = (tw_from + (25 if twa > 0 else -25)) % 360
        if cn is not None and kind and abs(math.cos(math.radians(tgt - cn.bearing))) > 0.85:
            up = math.cos(math.radians(tgt - cn.bearing)) > 0      # in a canal the steerer's eye keeps her in the middle of the channel
            off = -cn.across(self.x, self.y)             # metres she has to come to her right, looking up the canal
            vac = self.vx * cn.rx + self.vy * cn.ry      # how fast she is crossing it, the same way round
            # at a creep the same angle closes the bank far more slowly and a light cross air sets her further, so her steerer
            # holds more angle for each metre she is off, but only close to the middle: from far off it swung her through it
            # (once 12% of throttle became a real creep: she wandered
            # 0.9 m bank to bank at 0.45 m/s on a slow swing five minutes long, which the slow sum was driving)
            slow = clamp(CANAL_V / max(abs(stw), 0.3), 1.0, CANAL_SLOW)
            if abs(off) < CANAL_NEAR and abs(vac) < 0.083 * max(abs(stw), 0.4):     # the slow sum only trims a boat already near the middle and settled:
                self.xint = clamp(self.xint + off * CANAL_I, -15, 15)    # summed through a swing it winds up and drives the next one
            tgt = (tgt + clamp(off * CANAL_P + clamp(off, -0.4, 0.4) * CANAL_P * (slow - 1.0) + self.xint - CANAL_D * vac / max(abs(stw), 0.4), -22, 22) * (1 if up else -1)) % 360
        else:
            self.xint = 0.0
        err = wrap180(tgt - self.hdg)
        want = clamp(math.radians(err) * 0.35, -0.5, 0.5) - 0.8 * self.yaw
        # with sternway on her rudder works the other way round. A rigged ship's helmsman knows it and steers her stern (a square
        # sail laid aback sets her going astern as a matter of course); every other craft's hands hold the helm still, as they always have
        return (clamp((want - dist) / gain, -1, 1) if (gain > 1e-3 or (self.rig is not None and gain < -1e-3)) else 0.0), tgt

    def _rig_forces(self, airs, hh, fx, fy, sx, sy):
        """Every sail of a rigged ship, each in the air at its own height: (drive, side force, turning moment, heeling moment),
        in newtons and newton metres, drive along her bow and side force to starboard. Her gear moves toward what was ordered.

        A fore-and-aft sail is the dinghy's: a boom that lies to leeward of itself, lift across the wind and drag along it by the
        angle the wind makes with it. Through the wind's eye it shakes and comes over on its own.
        A square sail is a plate on a yard that stays where its braces leave it. The air pushes it along the side of the plate
        the air leaves by, so braced for the wind it has it drives her; with the wind on its wrong face it is ABACK: it pushes
        her astern and shoves that end of her away from the wind. That is what brings a ship's head through a tack, and what
        stops her dead when nobody hauls the yards round."""
        F = S = M = H = 0.0
        cosh = math.cos(math.radians(self.heel)) ** 2
        for sl, (au, av) in zip(self.sails, airs):
            st = self.rig[sl["name"]]
            st["set"] += clamp(st["want_set"] - st["set"], -SET_RATE * hh, SET_RATE * hh)
            ax, ay = au - self.vx, av - self.vy
            aw = math.hypot(ax, ay)
            square = sl["rig"] == "square"
            if aw <= 0.05:
                if st["want"] != "trim":
                    st["at"] += clamp(st["want"] - st["at"], -(BRACE_RATE if square else SHEET_RATE) * hh, (BRACE_RATE if square else SHEET_RATE) * hh)
                st.update(state="furled" if st["set"] < 0.02 else "hanging", drive=0.0, side=0.0)
                continue
            wf, ws = (ax * fx + ay * fy) / aw, (ax * sx + ay * sy) / aw       # where the air over this sail is going, in her own frame: forward, to starboard
            beta = math.degrees(math.atan2(-ws, -wf))                          # where it comes from, off her bow: + is starboard
            if square:
                def pull(pos):
                    d, sg = math.radians(90.0 - abs(pos)), (1.0 if pos >= 0 else -1.0)
                    cf, cs = -math.cos(d), -sg * math.sin(d)                   # along the yard
                    nf, ns = cs, -cf                                           # square to it, on the side the air leaves by
                    if nf * wf + ns * ws < 0:
                        nf, ns = -nf, -ns
                    dot = clamp(nf * wf + ns * ws, 0.0, 1.0)
                    a = math.degrees(math.asin(dot))                           # the angle the wind makes with the sail
                    cl, cd = sail_coef(a)
                    pf, ps = nf - dot * wf, ns - dot * ws
                    pn = math.hypot(pf, ps)
                    if pn > 1e-9:
                        pf, ps = pf / pn, ps / pn
                    return cd * wf + cl * pf, cd * ws + cl * ps, a, nf < -0.05
                if st["want"] == "trim":                                       # her hands trim the yard on the side it is braced; they never haul it round
                    side = 1.0 if st["at"] > 2.0 else -1.0 if st["at"] < -2.0 else (1.0 if beta >= 0 else -1.0)
                    best = max((pull(side * p)[0], side * p) for p in range(0, int(BRACE_SHARP) + 1, 5))
                    want = best[1] if best[0] > 0 else st["at"]
                else:
                    want = st["want"]
                st["at"] += clamp(want - st["at"], -BRACE_RATE * hh, BRACE_RATE * hh)
                if st.get("then") == "trim" and abs(want - st["at"]) < 0.5:      # hauled round: now her hands trim it on its new side
                    st["want"] = "trim"
                    st.pop("then")
                kf, ks, a, aback = pull(st["at"])
                word = "aback" if aback else "shivering" if a < 8 else "drawing" if a < 40 else "full"
            else:
                if st["want"] == "trim":
                    best = (-1e9, 45.0)
                    for dl in range(8, 91, 6):
                        cl_, cd_ = sail_coef(abs(beta) - dl)
                        pf, ps = (-ws, wf) if -ws >= 0 else (ws, -wf)
                        best = max(best, (cd_ * wf + cl_ * pf, float(dl)))
                    want = best[1]
                else:
                    want = clamp(float(st["want"]), 5.0, 90.0)
                st["at"] += clamp(want - st["at"], -SHEET_RATE * hh, SHEET_RATE * hh)
                alpha = abs(beta) - st["at"]
                cl_, cd_ = sail_coef(alpha)
                pf, ps = (-ws, wf) if -ws >= 0 else (ws, -wf)                  # across the wind, on the side that has some ahead in it
                kf, ks = cd_ * wf + cl_ * pf, cd_ * ws + cl_ * ps
                word = "luffing" if alpha <= 1 else "drawing" if alpha < 26 else "pushing" if abs(beta) > 115 else "stalled"
            q = 0.5 * RHO_A * sl["area"] * st["set"] * aw * aw * cosh
            f, s_ = q * kf, q * ks
            st.update(state="furled" if st["set"] < 0.02 else word, drive=f, side=s_)
            F += f
            S += s_
            M += s_ * sl["arm"]
            H += s_ * sl["height"]
        return F, S, M, H

    def rig_word(self):
        """One word for all her sails, for whoever only asks whether a sailing craft is drawing."""
        words = [st["state"] for st in self.rig.values() if st["state"] != "furled"]
        if not words:
            return None
        return "luffing" if all(x in ("luffing", "shivering", "hanging") for x in words) else "drawing" if any(x in ("drawing", "full", "pushing") for x in words) else "stalled"

    def _surface(self, w, dt):
        h, c, s = self.hull, self.c, {}
        kind, cn = where(self.x, self.y)
        mist = _mist_for(self, w, kind)                 # None everywhere but for a hull in the mist forest's bowl
        wat = mist or w.water                           # who answers level, depth and current for this step
        if mist:
            kind = "mist"
        afloat = self.where in ("water", "aground", "capsized")
        lvl = wat.level(self.x, self.y) if kind else ground(self.x, self.y)
        self.z = lvl
        m = self.mass
        fx, fy = vec(self.hdg)
        sx, sy = vec(self.hdg + 90)
        au, av, aw_up, rough = w.air.wind(self.x, self.y, lvl + (self.sail["height"] if self.sail else 2.0))
        if mist:                                        # under the boughs a seventh of the wind reaches her; the air itself is not changed
            au, av = au * mist.shelter, av * mist.shelter
        cu, cv = wat.current(self.x, self.y) if afloat else (0.0, 0.0)
        tw_from, tw = bearing_of(-au, -av), math.hypot(au, av)
        thr = c["throttle"]
        if self.where == "capsized" and mist:           # on her side in the forest she lies where she went over, on the mist's level:
            self.vx = self.vy = 0.0                     # no current to carry her, and the trunks are not a shore
            self.s = {"tw_from": tw_from, "tw": tw, "sog": 0.0, "stw": 0.0, "depth": wat.depth(self.x, self.y), "forest": True, "mist": mist.real(self.x, self.y)}
            return
        if self.where == "capsized":
            self.vx += (cu + 0.03 * au - self.vx) * dt / 3
            self.vy += (cv + 0.03 * av - self.vy) * dt / 3
            ox, oy = self.x, self.y
            self.x += self.vx * dt
            self.y += self.vy * dt
            self.s = {"tw_from": tw_from, "tw": tw, "sog": math.hypot(self.vx, self.vy), "stw": 0.0, "depth": w.water.depth(self.x, self.y)}
            if not water_kind(self.x, self.y) or _W.piles_between(ox, oy, self.x, self.y):     # the shore stops a drifting hull, and so does a line of piles
                self.x, self.y = ox, oy
                self.vx = self.vy = 0.0
            return
        if self.where == "aground":
            self.vx = self.vy = 0.0
            self.stuck_t += dt
            # she needs a hand's breadth under her to come off, not a finger's: at 3 cm the lake's own rocking freed her and the wind
            # put her straight back, over and over (Little Lever against the quay, aground / free / aground)
            free = wat.depth(self.x, self.y) > self.draft() + 0.10
            push = any(e["medium"] == "water" for e in self.engines) and thr < -0.3 and self.stuck_t > 4 and not mist    # no deeper water astern on a forest floor
            if cn is not None and cn.land_from is not None and kind == "chamber":
                push = False                            # on a chamber's floor there is no deeper water astern to churn back into
            if free or push:
                self.where = "water"
                if push and not free:
                    back = next((k for k in (6.0, 5.0, 4.0, 3.0, 2.0, 1.0) if not _W.piles_between(self.x, self.y, self.x - fx * k, self.y - fy * k)), 0.0)
                    self.x -= fx * back                 # six metres astern into deeper water, or as far as a line of piles lets her
                    self.y -= fy * back
                if mist:
                    self.thin_said = False
                    self.say(w.t, "the mist comes up under her and lifts her off the needles: she is afloat among the pines again", True)
                elif not getattr(self, "ground_said", False) or push:
                    self.say(w.t, "she floats free" if free else "she comes off astern with the screw churning sand")
            self.s = {"tw_from": tw_from, "tw": tw, "sog": 0.0, "stw": 0.0, "depth": wat.depth(self.x, self.y), "heel": 0.0}
            if mist:
                self.s.update(forest=True, mist=mist.real(self.x, self.y))
            return
        n_sub = max(1, int(dt / 0.02))
        hh = dt / n_sub
        rig_air = [w.air.wind(self.x, self.y, lvl + sl["height"])[:2] for sl in self.sails] if self.rig is not None else None      # each sail in the air at its own height
        rig_m = rig_h = None
        wing_lift = 0.0
        drawing, alpha, helm, tgt, drive = None, 0.0, 0.0, None, 0.0
        L = h["length"]
        vhull = self.hull_speed()
        canal = cn is not None and kind is not None
        dep = wat.depth(self.x, self.y) if afloat else 0.0
        # the sheet: by hand, or trimmed by her own crew to what draws best on this heading
        for _ in range(n_sub):
            rwx, rwy = self.vx - cu, self.vy - cv
            u, v = rwx * fx + rwy * fy, rwx * sx + rwy * sy
            ax, ay = au - self.vx, av - self.vy
            aw = math.hypot(ax, ay)
            beta = wrap180(bearing_of(-ax, -ay) - self.hdg) if aw > 0.05 else 0.0
            Ff = Fs = 0.0
            head_air = -(ax * fx + ay * fy)          # the air coming at her bow
            if afloat:
                lift_frac = 0.0
                if self.wing:
                    va = max(0.0, head_air)
                    wing_lift = 0.5 * RHO_A * self.wing["area"] * 1.1 * va * va
                    lift_frac = min(1.0, wing_lift / (m * G))
                Ff -= self.water_drag(u, lift_frac, canal)
                Fs -= 0.5 * RHO_W * 1.1 * L * max(h["draft"], 0.03) * 0.8 * v * abs(v)
                if self.board and c["board"] > 0:
                    A = self.board["area"] * c["board"]
                    q = 0.5 * RHO_W * A * (u * u + v * v)
                    lam = math.atan2(v, abs(u) + 0.05)
                    cl = clamp(3.5 * math.sin(lam) * math.cos(lam), -1.0, 1.0)
                    Fs -= q * cl
                    Ff -= q * cl * cl / 6.0 * (1 if u >= 0 else -1)
            else:                                       # rolling on the ground: no sideslip
                v = 0.0
                mu = 0.035 + (self.parts.get("wheels", {"brake": 0.3})["brake"] * max(c["brakes"], 0.0))
                if abs(u) > 0.05:
                    Ff -= mu * m * G * (1 if u > 0 else -1) * max(0.0, 1 - wing_lift / (m * G))
                if self.wing:                           # open brakes spoil the wing's lift and put her weight on the wheel
                    va = max(0.0, head_air)
                    wing_lift = 0.5 * RHO_A * self.wing["area"] * 1.1 * va * va * (1 - 0.7 * c["brakes"] * self.wing["brakes"])
            if aw > 0.05:                               # air on the topsides
                lat = ax * sx + ay * sy
                Fs += 0.5 * RHO_A * 1.1 * h["windage"] * lat * abs(lat)
                lon = ax * fx + ay * fy
                Ff += 0.5 * RHO_A * (self.f_area() + (self.wing["area"] * (self.cd0 + 0.07 * c["brakes"] * self.wing["brakes"] + 0.05) if self.wing else 0.0)) * lon * abs(lon)
            sail_fs = 0.0
            if self.rig is not None:
                if afloat:
                    drive, sail_fs, rig_m, rig_h = self._rig_forces(rig_air, hh, fx, fy, sx, sy)
                    Ff += drive
                    Fs += sail_fs
                    drawing = self.rig_word()
            elif self.sail and aw > 0.05 and afloat:
                if c["sheet"] == "trim":
                    best = (-1e9, 45.0)
                    for dl in range(8, 91, 6):
                        cl_, cd_ = sail_coef(abs(beta) - dl)
                        ahx, ahy = ax / aw, ay / aw
                        px, py = -ahy, ahx
                        if px * fx + py * fy < 0:
                            px, py = -px, -py
                        best = max(best, ((cd_ * ahx + cl_ * px) * fx + (cd_ * ahy + cl_ * py) * fy, float(dl)))
                    want_sheet = best[1]
                else:
                    want_sheet = clamp(float(c["sheet"]), 5.0, 90.0)
                self.sheet += clamp(want_sheet - self.sheet, -12 * hh, 12 * hh)
                alpha = abs(beta) - self.sheet
                cl_, cd_ = sail_coef(alpha)
                q = 0.5 * RHO_A * self.sail["area"] * REEF[int(c["reef"])] * aw * aw * math.cos(math.radians(self.heel)) ** 2
                ahx, ahy = ax / aw, ay / aw
                px, py = -ahy, ahx
                if px * fx + py * fy < 0:
                    px, py = -px, -py
                Fwx, Fwy = q * (cd_ * ahx + cl_ * px), q * (cd_ * ahy + cl_ * py)
                drive = Fwx * fx + Fwy * fy
                sail_fs = Fwx * sx + Fwy * sy
                Ff += drive
                Fs += sail_fs
                drawing = "luffing" if alpha <= 1 else "drawing" if alpha < 26 else "pushing" if abs(beta) > 115 else "stalled"
            wash = 0.0
            for e in self.engines:
                spd = u if e["medium"] == "water" else head_air
                if e["medium"] == "water" and not afloat:
                    continue
                # astern she has a fraction of her thrust and it runs out at the same fraction of her top speed (the Verdigris
                # was seen backing at 2.4 m/s, faster than she goes ahead, because astern thrust never fell off)
                # a screw or an oar blade turning slowly has nothing left at a slow speed: where her thrust runs out goes with the
                # throttle (5% once gave half of full speed in every boat, so nobody could come over the fish at a creep).
                # An air engine is left as it was.
                rev = max(0.02, abs(thr)) if e["medium"] == "water" else 1.0
                Ff += (e["thrust"] * thr * max(0.0, 1 - max(spd, 0) / (e["top"] * rev)) if thr >= 0 else
                       e["thrust"] * thr * e["astern"] * max(0.0, 1 - max(-spd, 0) / (max(0.3, e["top"] * e["astern"]) * rev)))
                if e["medium"] == "water" and self.rudder:
                    wash = max(wash, 1.6 * max(thr, 0.0))
                    if thr < 0:
                        self.yaw += e["walk"] * -thr * hh * 2
                elif e["medium"] == "air" and self.rudder and afloat:
                    # a propeller's slipstream blows on her tail: with power on she steers even with no way on. Less than a screw's wash.
                    # (Little Lever, slow against the quay in an onshore wind, had no steerage at all and was blown on three times)
                    wash = max(wash, 1.0 * max(thr, 0.0))
            rfx, rfy, _ = self.rope_f
            if afloat:
                Ff += rfx * fx + rfy * fy
                Fs += rfx * sx + rfy * sy
            else:
                Ff += rfx * fx + rfy * fy
            if c["anchor"] and afloat:
                # a ship's ground tackle is made for a ship: what holds a dinghy took a hundred seconds to check 116 tonnes
                heavy = max(1.0, m / 8000.0) if self.rig is not None else 1.0
                Ff -= heavy * (400 * u + 2000 * (1 if u > 0 else -1 if u < 0 else 0) * min(1, abs(u)))
                Fs -= heavy * 400 * v
                hold = getattr(self, "hold", None)
                if hold:                               # she swings on her rode or her painter and no farther (once, moored at
                    hx, hy = hold["x"] - self.x, hold["y"] - self.y        # the buoy she went 4 to 7 m east and nothing said so)
                    hd, slack = math.hypot(hx, hy), (2.0 if hold.get("buoy") else 4.0)
                    if hd > slack:
                        pull = 600.0 * (hd - slack) * (max(1.0, m / 8000.0) if self.rig is not None else 1.0)
                        Ff += pull * (hx * fx + hy * fy) / hd
                        Fs += pull * (hx * sx + hy * sy) / hd
            # heel
            if self.sail:
                K = G * (m * h["beam"] * 0.22 + (self.crew["mass"] * h["beam"] * 0.9 * c["hike"] if self.crew else 0.0))
                heq = math.degrees(math.asin(clamp((abs(rig_h) if rig_h is not None else abs(sail_fs) * self.sail["height"]) / K, 0, 1)))
                self.heel += (heq - self.heel) * hh / 1.2
                self.heel_side = -1 if sail_fs < 0 else 1
            # yaw: the rudder, the heel's weather helm, the bow blowing off when she has no way on
            flow = abs(u) + wash
            gain = (0.8 * clamp(self.rudder["area"] / (0.008 * L * L), 0.4, 1.5) * flow / L) if self.rudder else 0.0
            if u < -0.05 and wash == 0:
                gain *= -0.5
            side = 1 if beta >= 0 else -1
            dist = side * 0.02 * (self.heel / 10.0) * clamp(abs(u) / 2, 0, 1) if self.sail else 0.0
            if rig_m is not None:                       # her sails' own turning of her: more canvas drawing forward of her middle bears her away, more aft brings her up
                dist += rig_m / (m * L * L * YAW_K)
            if afloat and aw > 0.05:
                dist -= side * 0.012 * min(abs(ax * sx + ay * sy), 12) / 5.0 * (1 - clamp(flow / 1.2, 0, 1)) * clamp(h["windage"] / (L * 0.5), 0.2, 2) * (0.35 + 0.65 * abs(math.sin(math.radians(beta)))) * (0.2 if self.rig is not None else 2.5 if self.sail else 1.0)      # a rigged ship's sails turn her by their own sum; this is only her hull's share
            if not afloat:                              # on the ground a wheel steers with speed
                gain, dist = 0.25 * clamp(abs(u) / 4, 0, 1), 0.0
            helm, tgt = self._helm_for(w, tw_from, gain, dist, u, kind, cn)
            want_yaw = helm * gain + dist
            self.yaw += (want_yaw - self.yaw) * min(1.0, hh / 0.8)
            self.hdg = (self.hdg + math.degrees(self.yaw) * hh) % 360
            if c["anchor"] and afloat and tw > 0.5 and abs(u) < 0.3 and abs(thr) < 0.02 and not canal:
                # at anchor her bow is held and the wind takes the rest of her round: she swings head to it (once she
                # lay nose NW with 3.4 m/s on her port cheek and stayed there)
                self.hdg = (self.hdg + wrap180(tw_from - self.hdg) * min(1.0, hh * tw / 30.0)) % 360
            if afloat and canal and h["length"] > cn.narrow and not cn.in_hole(self.x, self.y):
                # a hull longer than the water is wide cannot lie across it: her ends meet the banks first (a 17.4 m
                # boat was heading 48 degrees in the 9 m Cut, which spans 13 m)
                wide = cn.narrow if kind == "chamber" else cn.width
                if h["length"] > wide - 0.4:
                    amax = math.degrees(math.asin(clamp((wide - 0.4) / h["length"], 0.0, 1.0)))
                    axis = cn.bearing if abs(wrap180(self.hdg - cn.bearing)) <= 90 else (cn.bearing + 180.0) % 360.0
                    off_axis = wrap180(self.hdg - axis)
                    if abs(off_axis) > amax:
                        self.hdg = (axis + (amax if off_axis > 0 else -amax)) % 360
                        self.yaw = 0.0
                        s["across"] = True             # her bow and her stern are both on the banks
            me = m * (1.1 if afloat else 1.0)
            ax_w = (Ff * fx + Fs * sx) / me
            ay_w = (Ff * fy + Fs * sy) / me
            self.vx += ax_w * hh
            self.vy += ay_w * hh
            if not afloat:                              # keep her on her wheel: kill the sideways part
                fx, fy = vec(self.hdg)
                sp = self.vx * fx + self.vy * fy
                self.vx, self.vy = sp * fx, sp * fy
            else:
                fx, fy = vec(self.hdg)
            sx, sy = vec(self.hdg + 90)
            nx, ny = self.x + self.vx * hh, self.y + self.vy * hh
            if mist:                                    # in the forest the trunks, the bowl's rim and the mist's own depth are what stop her
                try:
                    stop, nx, ny = self._mist_move(w, mist, nx, ny, hh)
                except Exception:                       # noqa: BLE001   a fault in the forest lets her down where she is, never the lake down
                    self.where, self.stuck_t, stop = "aground", 0.0, True
                    self.vx = self.vy = 0.0
                if stop:
                    break
                self.x, self.y = nx, ny
                continue
            if afloat:
                for pc in _W.PILED:
                    # a line of piles holds her from either side: she keeps what way she has along them and loses the rest
                    if pc.piles_stop(self.x, self.y, nx, ny, max(0.3, (self.hull or {"beam": 0.0})["beam"] / 2)):
                        rub = abs(self.vx * pc.rx + self.vy * pc.ry)
                        val = (self.vx * pc.ux + self.vy * pc.uy) * (1 - 0.5 * min(1.0, rub) if rub > 0.05 else 1.0)
                        self.vx, self.vy = val * pc.ux, val * pc.uy
                        nx, ny = self.x + self.vx * hh, self.y + self.vy * hh
                        if rub > 0.3 and w.t - getattr(self, "rub_t", -99) > 20:
                            self.rub_t = w.t
                            off = pc.across(self.x, self.y)
                            side = {"N": "north", "E": "east", "S": "south", "W": "west"}.get(point(pc.bearing + (90 if off > 0 else -90)), "far")
                            if abs(off) <= pc.half:
                                self.say(w.t, f"she comes onto the {side} piles of {pc.name}'s approach and slides along them, losing some way")
                            else:
                                out = {"N": "north", "E": "east", "S": "south", "W": "west"}.get(point(pc.bearing + 180), "back")
                                self.say(w.t, f"she comes against the outside of {pc.name}'s piles and can't go through them: the way in is the mouth, "
                                              f"{max(0.0, pc.along(self.x, self.y) - pc.piled[0]):.0f} m to the {out}")
                        break
                for pc in _W.PILED:                    # and a hull that lies nearer to them than her half beam is fended off, a hand's breadth a second
                    ease = clamp(pc.piles_ease(nx, ny, max(0.3, (self.hull or {"beam": 0.0})["beam"] / 2)), -0.2 * hh, 0.2 * hh)
                    if ease:
                        nx, ny = nx + ease * pc.rx, ny + ease * pc.ry
                k2, cn2 = where(nx, ny)
                gc = cn if cn is not None else cn2     # the canal whose gates this move could meet
                a0 = gc.along(self.x, self.y) if gc is not None else 0.0
                shut = lambda k, px, py: k is None or (gc is not None and not w.water.gates_open(gc, a0, gc.along(px, py)))
                blocked = shut(k2, nx, ny)
                if blocked and canal:
                    al = (nx - self.x) * cn.ux + (ny - self.y) * cn.uy       # the same move with its part across the channel left out
                    lx, ly = self.x + al * cn.ux, self.y + al * cn.uy
                    if not shut(water_kind(lx, ly), lx, ly):                 # a bank or wall alongside: she slides along it
                        rub = abs(self.vx * cn.rx + self.vy * cn.ry)
                        val = self.vx * cn.ux + self.vy * cn.uy
                        if rub > 0.05:
                            val *= 1 - 0.5 * min(1.0, rub)
                        self.vx, self.vy = val * cn.ux, val * cn.uy
                        if rub > 0.3 and w.t - getattr(self, "rub_t", -99) > 20:
                            self.rub_t = w.t
                            self.say(w.t, f"she rubs along the {'lock wall' if kind == 'chamber' else 'bank'} and loses some way")
                        off = cn.across(self.x, self.y)
                        ex, ey = lx - off * 0.02 * cn.rx, ly - off * 0.02 * cn.ry     # eased a hand's breadth toward the channel's middle,
                        if shut(water_kind(ex, ey), ex, ey):                          # but never onto stone: on the summit pound the bank can lie
                            ex, ey = lx, ly                                           # on the middle's own side (the Verdigris, held in the lock's shoulder)
                        nx, ny, blocked = ex, ey, False
                if blocked:
                    self._touch(w, nx, ny, kind, cn)
                    break
                dry = cn2 is not None and cn2.land_from is not None and k2 == "chamber"     # a chamber of a climbing canal can be short of water
                if w.water.depth(nx, ny) < self.draft() - 0.02 and dry:
                    if w.water.depth(self.x, self.y) >= self.draft() - 0.02:
                        # she floats where she is and the water ahead is too thin: the cill of the gates ahead stops her like a wall
                        self.vx, self.vy = self.vx * 0.2, self.vy * 0.2
                        if w.t - getattr(self, "floor_t", -1e9) > 60:
                            self.floor_t = w.t
                            self.say(w.t, f"she touches the cill and stops: {w.water.depth(nx, ny):.2f} m of water in the chamber ahead, and she draws {self.draft():.2f}. "
                                          "It was not full when the gates were opened; it needs water from above", True)
                        break
                    self.where, self.stuck_t = "aground", 0.0
                    self.vx = self.vy = 0.0
                    if w.t - getattr(self, "floor_t", -1e9) > 120:
                        self.floor_t = w.t
                        self.say(w.t, f"the water has gone from under her and she sits on the floor of the chamber: {w.water.depth(nx, ny):.2f} m in it, and she draws "
                                      f"{self.draft():.2f}. Only water let down from above will float her", True)
                    break
                if w.water.depth(nx, ny) < self.draft() - 0.02 and k2 == "lake":
                    self.where, self.stuck_t = "aground", 0.0
                    sp = math.hypot(self.vx, self.vy)
                    self.vx = self.vy = 0.0
                    gx, gy, gt = getattr(self, "ground_at", (1e9, 1e9, -1e9))
                    again = math.hypot(self.x - gx, self.y - gy) < 25 and w.t - gt < 180
                    self.ground_at = (self.x, self.y, w.t)
                    if again and not getattr(self, "ground_said", False):
                        self.ground_said = True          # once, then quiet: the helm view says AGROUND for as long as she is
                        self.say(w.t, "she is back on the ground in the same place: the wind is holding her on this shore. Power and helm away from it, "
                                      "lift what she draws with, or `recover`. The lake will not say this again while she lies here", True)
                    elif not again:
                        self.ground_said = False
                        self.say(w.t, f"she takes the ground at {sp:.1f} m/s and stops: {w.water.depth(nx, ny):.2f} m of water, and she draws {self.draft():.2f}"
                                 + ("; lift the board, go astern, or wait for the lake to lean back" if self.board or self.engines else ""), True)
                    break
            self.x, self.y = nx, ny
        # capsize, take-off
        if self.sail and self.heel > 55 and self.where == "water":
            self.where = "capsized"
            self.heel = 90
            self.say(w.t, "over she goes: capsized, sail flat on the water, hull on its side. Nothing is broken. `right` her when you're ready", True)
        if self.wing and wing_lift >= m * G and self.where in ("water", "ground"):
            hx_air = -((au - self.vx) * fx + (av - self.vy) * fy)
            if hx_air >= 1.08 * self.v_stall() and (c["speed"] or 0) >= self.v_stall():
                self.say(w.t, f"she comes unstuck at {hx_air:.0f} m/s on the air and is flying", True)
                self.where, self.V, self.z = "air", hx_air, lvl + 0.6
        rwx, rwy = self.vx - cu, self.vy - cv
        u, v = rwx * fx + rwy * fy, rwx * sx + rwy * sy
        ax, ay = au - self.vx, av - self.vy
        s.update(tw_from=tw_from, tw=tw, aw=math.hypot(ax, ay), awa=wrap180(bearing_of(-ax, -ay) - self.hdg), stw=u, lee=math.degrees(math.atan2(v, abs(u) + 0.2)),
                 sog=math.hypot(self.vx, self.vy), cog=bearing_of(self.vx, self.vy), heel=self.heel, helm=helm, steer=tgt,
                 drawing=drawing, alpha=alpha, sheet=self.sheet, depth=dep, rough=rough, cur=(cu, cv), lift_frac=min(1.0, wing_lift / (m * G)),
                 canal_wash=canal and abs(u) > 1.3, steerage=(abs(u) + (1.6 * max(thr, 0) if any(e["medium"] == "water" for e in self.engines) else 1.0 * max(thr, 0) if self.engines else 0)) > 0.3,
                 plane=h["form"] == "planing" and abs(u) > 1.25 * 0.9 * vhull and not self.wing, drive=drive, gather=self.gather)
        if mist:
            s.update(forest=True, mist=mist.real(self.x, self.y))
        if self.rig is not None:
            s["rig"] = {n: dict(st) for n, st in self.rig.items()}
        self.s = s

    def _mist_move(self, w, mist, nx, ny, hh):
        """One small move of a hull in the mist forest, judged before it is made. Returns (grounded, x, y). The place is where
        she may go: a trunk bends the move along itself; the bowl's rim and mist too thin ahead leave her where she is, with
        the rest of the step still hers to turn and row in (on the lake a stopped move ends the step; here that would leave
        a boat against the thin edge turning at a twelfth of her rate). Grounded is the one end: no mist left under her.
        She never falls: the mist lets her down as it draws off."""
        sp = math.hypot(self.vx, self.vy)
        # two depths, as on the lake: she takes the floor with less than `need` under her, and comes off it with `room`. She may
        # only MOVE where there is `room`: afloat in the band between them she could drift onto ground that the fullest mist
        # would never lift her from again (found when the mist's fall moved to 08:00 and she had two hours longer to drift)
        need, room = self.draft() - 0.02, self.draft() + _F.CLEAR
        here, ahead = mist.depth(self.x, self.y), mist.depth(nx, ny)
        falling, d0 = _F.trend(w.hour) < 0, self.hull["draft"]
        if not falling:
            self.fall_said = self.thin_said = False
        elif here >= need and not getattr(self, "fall_said", False):
            self.fall_said = True                       # once as each drawing-off begins, with how long a fork is still within reach
            left = _F.fork_time(d0, w.hour)
            self.say(w.t, "the mist has begun to draw off. " + (f"It will lift her high enough to be made fast in a fork for about {left:.0f} lake seconds more; after that "
                          "she can only wait on the needles for it to return, or be carried home" if left > 0 else
                          "It is already too low to lift her into a fork: she will settle on the needles gently and float when it returns; `recover` has her carried home"), True)
        elif here >= need and not getattr(self, "thin_said", False) and here - self.draft() < 0.10:
            self.thin_said = True                       # and once more when there is little left under her
            left = _F.fork_time(d0, w.hour)
            self.say(w.t, f"the mist is drawing off: {max(0.0, here - self.draft()) * _F.LIES:.1f} m of it left under her keel, and falling. "
                          + (f"She can still be made fast at a fork for about {left:.0f} lake seconds; left as she is, she will settle on the needles gently" if left > 0 else
                             "She will settle on the needles gently, and float when it returns; `recover` has her carried home"), True)
        if here < need:                                 # none left under her: she takes the forest floor, gently.
            self.where, self.stuck_t = "aground", 0.0   # Asked first: a hull lying against a trunk settles like any other
            self.vx = self.vy = 0.0
            what, secs = _F.next_change(w.hour, self.hull["draft"], bed=_F.floor(self.x, self.y))
            self.say(w.t, "the mist has drawn off from under her and she settles on the needles, upright and whole"
                          + (f". It will carry her again in about {secs / 60:.0f} lake minutes" if what == "carries" else "")
                          + ". She will lie here until then; `recover` has her carried home", True)
            return True, self.x, self.y
        half = max(0.3, self.hull["beam"] / 2)
        tr = _F.blocked(self.x, self.y, nx, ny, half)
        if tr:                                          # a trunk takes the way she had toward it and leaves her what lies along it,
            dx, dy = tr[0] - self.x, tr[1] - self.y     # so that she slides round it under oars as she does along the lake's piles
            dn = math.hypot(dx, dy) or 1.0
            vn = max(0.0, (self.vx * dx + self.vy * dy) / dn)
            self.vx, self.vy = self.vx - vn * dx / dn, self.vy - vn * dy / dn
            nx, ny = self.x + self.vx * hh, self.y + self.vy * hh
            if vn > 0.05 and w.t - getattr(self, "rub_t", -99) > 20:
                self.rub_t = w.t
                self.say(w.t, f"she fetches up against {'the trunk of ' + tr[3] if tr[3] else 'the trunk of an old pine'} at {vn:.1f} m/s and loses that way: steer round it", vn > 0.8)
            if _F.blocked(self.x, self.y, nx, ny, half):   # between two trunks there is no way along either: she stops
                self.vx = self.vy = 0.0
                return False, self.x, self.y
            ahead = mist.depth(nx, ny)
        if ahead < room:                                # she floats where she is, and it will not carry her there. This is also
            # what keeps her in the bowl: the floor shelves up to the land all round its rim and the mist is never that deep.
            # The thin edge takes the way she had toward it and leaves her what lies along it, as a trunk does (seen from
            # Resin: held at the edge she did not move at all until she was pointed almost straight at deep mist)
            gx = mist.depth(self.x + 0.5, self.y) - mist.depth(self.x - 0.5, self.y)
            gy = mist.depth(self.x, self.y + 0.5) - mist.depth(self.x, self.y - 0.5)
            gn = math.hypot(gx, gy)
            deeper = f". It deepens to the {_W.point(bearing_of(gx, gy))}" if gn > 1e-6 else ". The channels lie deeper"
            if w.t - getattr(self, "floor_t", -1e9) > 60:
                self.floor_t = w.t
                self.say(w.t, f"the mist ahead is too thin to carry her: {mist.real(nx, ny):.2f} m of it over the needles there, and she needs "
                              f"{room * _F.LIES:.2f} m{deeper}", True)
            if gn > 1e-6:
                ux, uy = gx / gn, gy / gn               # the way the mist deepens from where she lies
                vn = min(0.0, self.vx * ux + self.vy * uy)
                self.vx, self.vy = self.vx - vn * ux, self.vy - vn * uy
                step = math.hypot(self.vx, self.vy) * hh
                for k in (0.05, 0.5, 1.0, 2.0) if step > 1e-5 else ():      # along the edge, and as far toward the deep as it takes to
                    sx, sy = self.x + self.vx * hh + k * step * ux, self.y + self.vy * hh + k * step * uy     # follow an edge that curves
                    if mist.depth(sx, sy) >= room and not _F.blocked(self.x, self.y, sx, sy, half):
                        return False, sx, sy
            self.vx, self.vy = self.vx * 0.2, self.vy * 0.2
            return False, self.x, self.y
        return False, nx, ny

    def _touch(self, w, nx, ny, kind, cn=None):
        sp = math.hypot(self.vx, self.vy)
        k2, cn2 = where(nx, ny)
        gc = cn if (cn is not None and kind is not None) else cn2 if k2 == "chamber" else None
        if gc is not None:
            off = gc.across(nx, ny)
            at_lock = gc.near_gate(nx, ny, float("inf"), 3) and abs(off) <= gc.half      # wide of the canal's own strip it is the pound's wall, not the lock's shoulder
            gate = abs(off) < gc.narrow / 2 and at_lock
            if kind in ("cut", "pound") and not at_lock and abs(gc.across(self.x, self.y)) < gc.half + 0.1:   # a glancing rub along the bank
                val = (self.vx * gc.ux + self.vy * gc.uy) * 0.75
                self.vx, self.vy = val * gc.ux, val * gc.uy
                here = gc.across(self.x, self.y)
                ex, ey = self.x - here * 0.1 * gc.rx, self.y - here * 0.1 * gc.ry
                if water_kind(ex, ey) is not None:                  # fended toward the channel's middle, but never onto the land: round the
                    self.x, self.y = ex, ey                         # summit pound the bank is not the channel's (the sweep: held on the rim)
            else:
                self.vx, self.vy = self.vx * 0.2, self.vy * 0.2
            if sp > 0.25 and w.t - getattr(self, "rub_t", -99) > 20:
                self.rub_t = w.t
                self.say(w.t, ("she fetches up against the lock gates: they are shut" if gate else
                               "she rubs along the lock's wall" if kind == "chamber" else
                               f"she meets the stone shoulder beside the lock gate, {abs(off):.1f} m off the middle: the lock is {gc.narrow:g} m wide, line her up" if at_lock else f"she bumps the bank at {sp:.1f} m/s and scrubs off her way"), sp > 0.8)
            return
        near = min(PLACES.items(), key=lambda kv: math.hypot(kv[1][0] - nx, kv[1][1] - ny))
        self.vx = self.vy = 0.0
        beach = near[1][2] == "beach" and math.hypot(near[1][0] - nx, near[1][1] - ny) < 260
        if sp < 0.5 and not beach:
            # a slow arrival against a shore with water under her: she is not aground, she is lying on it, held by whatever brought her.
            # (once this was "runs onto the shore at 0.0 m/s" then "floats free", every tick, 1300 times in 400 s by my count)
            lx, ly, lt = getattr(self, "lying_at", (1e9, 1e9, -1e9))
            if math.hypot(self.x - lx, self.y - ly) > 25 or w.t - lt > 300:
                self.say(w.t, "she lies against the shore with water under her, held on by the wind. Turn her head away from it and give her power, or sail, "
                              "to come off. The lake will not say this again while she lies here", True)
            self.lying_at = (self.x, self.y, w.t)
            return
        self.where, self.stuck_t = "aground", 0.0
        if beach:
            self.say(w.t, f"her bow slides up the sand of {near[0]} at {sp:.1f} m/s and she stops, beached", True)
        else:
            self.say(w.t, f"she runs onto the shore at {sp:.1f} m/s and stops" + (": that was hard" if sp > 2.5 else ""), True)

    def _fly(self, w, dt):
        c, m = self.c, self.mass
        au, av, wz, rough = w.air.wind(self.x, self.y, self.z)
        tw_from = bearing_of(-au, -av)
        vs = self.v_stall()
        st = c["steer"]
        if st and st[0] == "circle":
            bank_cmd, tgt = st[1], None
        elif st:
            tgt = st[1] if st[0] == "hdg" else (tw_from - st[1]) % 360
            bank_cmd = clamp(wrap180(tgt - self.hdg) * 1.5, -35, 35)
        else:
            bank_cmd, tgt = 0.0, None
        self.bank += clamp(bank_cmd - self.bank, -20 * dt, 20 * dt)
        n = 1 / math.cos(math.radians(self.bank))
        self.hdg = (self.hdg + math.degrees(G * math.tan(math.radians(self.bank)) / max(self.V, 5.0)) * dt) % 360
        thr = c["throttle"]
        air_eng = [e for e in self.engines if e["medium"] == "air"]
        if c["height"] is not None and air_eng:
            self.thr_auto += (clamp(0.5 + 0.02 * (c["height"] - self.z) - 0.12 * self.vz, 0.0, 1.0) - self.thr_auto) * min(1.0, dt / 2.0)
            thr = self.thr_auto
        v_cmd = clamp(c["speed"] or self.v_best(), 1.06 * vs * math.sqrt(n), 3.2 * vs)
        if self.rope and not air_eng and self.rope.other(self).where == "air":      # on tow her hands fly the rope: keep it just taut
            v_cmd = max(1.06 * vs * math.sqrt(n), self.rope.other(self).V + clamp(0.5 * (self.rope.d - ROPE_LEN - 0.15), -3.0, 3.0))
        T = sum(e["thrust"] * thr * max(0.0, 1 - self.V / e["top"]) for e in air_eng) if thr > 0 else 0.0
        fx, fy = vec(self.hdg)
        rfx, rfy, rfz = self.rope_f
        gam = clamp(self.vz / max(self.V, 5.0), -0.5, 0.5)
        T_rope = (rfx * fx + rfy * fy) * math.sqrt(max(0.0, 1 - gam * gam)) + rfz * gam
        D = self.drag(self.V, n, c["brakes"])
        k0 = water_kind(self.x, self.y)
        agl0 = self.z - (w.water.level(self.x, self.y) if k0 else ground(self.x, self.y))
        # speeding up is paid for in height: close to the ground her hands won't push the nose down to buy speed
        spare = ((T + T_rope - D) * self.V / m + G * wz + G * (0.0 if agl0 < 40 else 2.5)) / max(self.V, 5.0)
        dV = clamp(v_cmd - self.V, -1.5 * dt, clamp(spare, 0.0, 2.2) * dt)
        if agl0 < 3.5 and (not air_eng or thr < 0.3) and self.vz < 0:      # the round-out: low and short, so extra speed doesn't float her down the whole field
            pe = (T + T_rope - D) * self.V / m + G * wz
            dV = clamp((pe + 0.8 * G) / max(self.V, 5.0) * dt, -1.5 * dt, 0.0) if self.V > 1.07 * vs * math.sqrt(n) else 0.0
        zdot = ((T + T_rope - D) * self.V / m + G * wz - self.V * dV / dt) / G
        self.V += dV
        self.z += zdot * dt
        self.vz = zdot
        if self.V < vs * math.sqrt(n) * 0.97:
            self.say(w.t, "the wing lets go: a stall. The nose drops, she takes 25 m to fly again, wings level", True)
            self.z -= 25
            self.V, self.bank = 1.25 * vs, 0.0
        self.vx, self.vy = self.V * fx + au, self.V * fy + av
        self.x += self.vx * dt
        self.y += self.vy * dt
        kind = water_kind(self.x, self.y)
        surf = w.water.level(self.x, self.y) if kind else ground(self.x, self.y)
        # which wing is being lifted: the air under each tip
        sxx, syy = vec(self.hdg + 90)
        half = self.wing["span"] * 2.0
        wl = w.air.wind(self.x - sxx * half, self.y - syy * half, self.z)[2]
        wr = w.air.wind(self.x + sxx * half, self.y + syy * half, self.z)[2]
        still = self.drag(self.V, n, c["brakes"]) * self.V / (m * G)
        self.s = dict(tw_from=tw_from, tw=math.hypot(au, av), ias=self.V, sog=math.hypot(self.vx, self.vy), cog=bearing_of(self.vx, self.vy),
                      vario=zdot, air_up=wz, tip=wl - wr, bank=self.bank, agl=self.z - surf, steer=tgt, rough=rough, thr=thr,
                      sink=still, glide=(self.V / still if still > 0 else 99), over=kind or "land", n=n)
        if self.z <= surf:
            self._touchdown(w, kind, surf, zdot)

    def _touchdown(self, w, kind, surf, zdot):
        self.z, self.vz, self.bank = surf, 0.0, 0.0
        hs = w.water.waves(self.x, self.y)[0] if kind else 0.0
        floats = self.hull["form"] != "fuselage"
        gs = math.hypot(self.vx, self.vy)
        fx, fy = vec(self.hdg)
        drift = abs(self.vx * fy - self.vy * fx)
        sink = -zdot
        if self.rope:
            self.rope.part(w.t, "the rope is let go at the touch")
        if kind:
            if not floats:
                self.where = "ditched"
                self.vx = self.vy = 0.0
                self.say(w.t, f"she goes into the water at {gs:.0f} m/s in a long sheet of spray and floats on her wings. Whole, wet, and a story. `recover` when you've had your laugh", True)
            elif sink > 2.2 or hs > 0.4 or (hs < 0.012 and sink > 1.2) or kind != "lake":
                why = "the water is glass and she flew into it: on glassy water set a slow steady descent and wait" if hs < 0.012 and sink <= 2.2 else \
                    "too hard" if sink > 2.2 else "the chop was too steep for her floats" if hs > 0.4 else "there is no room in the Cut for wings"
                self.where = "bent"
                self.vx = self.vy = 0.0
                self.say(w.t, f"she hits the water sinking {sink:.1f} m/s and digs a float in: {why}. She is afloat and bent, nothing worse. `recover` to have her towed home", True)
            else:
                self.where = "water"
                self.vx, self.vy = gs * fx * 0.9, gs * fy * 0.9
                fast = gs > 1.25 * 0.9 * self.hull_speed()
                self.say(w.t, f"the floats kiss the water at {gs:.0f} m/s, sinking {sink:.1f} m/s: she is down" +
                         (", and still running on the step. Throttle closed, she comes off it and settles" if fast else " and she settles off the step"), True)
        else:
            wheels = "wheels" in self.parts
            slope_here = ground(self.x, self.y) > 40
            near = min(PLACES.items(), key=lambda kv: math.hypot(kv[1][0] - self.x, kv[1][1] - self.y))
            dn = math.hypot(near[1][0] - self.x, near[1][1] - self.y)
            if wheels and in_field(self.x, self.y) and sink <= 2.4 and drift <= 6:
                self.where = "ground"
                trk = bearing_of(self.vx, self.vy)       # she kicks off the crab as the wheel touches and runs straight on her track
                self.hdg, self.c["steer"] = trk, ("hdg", trk)
                fx, fy = vec(trk)
                self.vx, self.vy = gs * fx, gs * fy
                self.c["brakes"] = max(self.c["brakes"], 0.6)
                self.say(w.t, f"she touches the Long Field at {gs:.0f} m/s, sinking {sink:.1f} m/s, and runs on along the grass: down, and on the field", True)
            else:
                why = "the floats are no use on grass" if not wheels else "sinking too fast" if sink > 2.4 else \
                    f"she was drifting {drift:.0f} m/s across her own nose" if drift > 6 and in_field(self.x, self.y) else \
                    "that was the side of the hill" if slope_here else "rough ground, not the field"
                self.where = "bent"
                self.vx = self.vy = 0.0
                self.say(w.t, f"she is down {dn:.0f} m from {near[0]}, {'on the hillside' if slope_here else 'off the field'}: {why}. "
                              f"A wingtip in the grass and a bent skid; nobody hurt. `recover` and she is carried home", True)

    def _balloon(self, w, dt):
        e, c = self.env, self.c
        m, t_was = self.mass, self.temp
        kind = water_kind(self.x, self.y)
        surf = w.water.level(self.x, self.y) if kind else ground(self.x, self.y)
        au, av, wz, rough = w.air.wind(self.x, self.y, self.z + 10.0)
        vol = e["volume"]
        r = (3 * vol / (4 * math.pi)) ** (1 / 3)
        area = math.pi * r * r
        lift = RHO_A * vol * G * (1 - T_AMB / self.temp)
        t_neutral = T_AMB / (1 - m / (RHO_A * vol))
        loss_k = 10.0 * 4 * area
        burn, vent = c["burn"], c["vent"]
        level = loss_k * (t_neutral - T_AMB) / (e["burner"] * 1000.0)   # the flame that just replaces what her skin loses when she is level
        if c["height"] is not None:                   # her own hands on the burner: aim for a height
            want = clamp(0.035 * (c["height"] - self.z), -2.0, 2.5)
            if c["height"] <= 1.0:                    # asked for the ground: come on down to it, don't hang over it
                want = min(want, -1.0)
            burn = clamp(level + 0.35 * (want - self.vz) + 0.02 * (t_neutral - self.temp), 0.0, 1.0)
            vent = clamp(0.4 * (self.vz - want) - 0.5, 0.0, 1.0)
        if self.fuel <= 0 or self.ripped:
            burn = 0.0
        self.fuel = max(0.0, self.fuel - burn * e["burner"] / 46000.0 * dt)
        cap = RHO_A * vol * 1005.0 * (T_AMB / self.temp)
        self.temp += (e["burner"] * 1000.0 * burn - (loss_k + vent * 60000.0) * (self.temp - T_AMB)) / cap * dt
        if self.ripped:                               # the top is open: what was in her leaves in a few breaths
            self.temp += (T_AMB - self.temp) * min(1.0, dt / 4.0)
        self.temp = clamp(self.temp, T_AMB, 393.0)
        on_surface = self.where != "air"
        if on_surface:
            self.z, self.vz = surf, 0.0
            light = lift > m * G * 1.004
            if self.held:                             # hands on the basket: she goes nowhere until they come off
                self.vx = self.vy = 0.0
                if light and not self.light_said:
                    self.light_said = True
                    self.say(w.t, f"she is light: the basket lifts against the hands holding it ({self.temp - 273:.0f} C; level at {t_neutral - 273:.0f}). "
                                  "`let go` when you want her to leave; a few degrees hotter first and she leaves with a real climb", True)
                if c["height"] is None and c["burn"] > level and lift > m * G * 1.25:   # nobody is watching the flame: her crew are
                    c["burn"] = round(level, 2)
                    self.say(w.t, f"she is pulling hard at the hands on her basket ({self.temp - 273:.0f} C): her crew ease the flame to hold her heat there. "
                                  "`let go` and she leaves with a will", True)
                if c["height"] is not None and c["height"] > 1.0 and lift > m * G * 1.05:
                    self.held = False
                    self.say(w.t, "her crew feel her pull and let go")
            else:
                drag = 2.0 if self.ripped else 0.25 if kind is None else 0.6
                self.vx += ((au * 0.5 if lift > 0.6 * m * G else 0.0) - self.vx) * min(1.0, dt * drag)
                self.vy += ((av * 0.5 if lift > 0.6 * m * G else 0.0) - self.vy) * min(1.0, dt * drag)
            if light and not self.held and not self.ripped:
                self.where, self.z, self.vz = "air", surf + 0.4, 0.3
                self.say(w.t, "the basket goes light, scuffs once, and leaves the " + ("water" if kind else "grass"), True)
        else:
            me = m + RHO_A * vol * (T_AMB / self.temp)
            rel = self.vz - wz
            self.vz += (lift - m * G - 0.5 * RHO_A * 0.45 * area * rel * abs(rel)) / me * dt
            self.z += self.vz * dt
            self.vx += (au - self.vx) * dt / 6.0
            self.vy += (av - self.vy) * dt / 6.0
            if self.z <= surf:
                sink = -self.vz
                gs = math.hypot(self.vx, self.vy)
                self.z, self.vz, self.where = surf, 0.0, ("water" if kind else "ground")
                if kind:
                    self.say(w.t, f"the basket touches the lake at {sink:.1f} m/s down" + (": a splash-and-dash, if you burn now" if sink < 2 else ": a wet, hard arrival; she floats"), True)
                else:
                    self.say(w.t, f"the basket meets the ground at {sink:.1f} m/s down" + (" and drags on its side for a few metres in the wind" if gs > 4 else ", upright") +
                             (": a firm one" if sink > 2.5 else ""), True)
                self.vx *= 0.3
                self.vy *= 0.3
                if c["height"] is not None and c["height"] <= 1.0 and not self.ripped:    # her own hands were landing her: they finish it
                    self.rip()
                    self.say(w.t, "her hands haul the rip: the top opens and she lies down where she is")
        if self.pibal:
            self._pibal(w, dt)
        self.x += self.vx * dt
        self.y += self.vy * dt
        self.s = dict(tw_from=bearing_of(-au, -av), tw=math.hypot(au, av), sog=math.hypot(self.vx, self.vy), cog=bearing_of(self.vx, self.vy),
                      vario=self.vz, air_up=wz, agl=self.z - surf, temp=self.temp - 273.0, t_neutral=t_neutral - 273.0, fuel=self.fuel,
                      burn=burn, vent=vent, over=kind or "land", rough=rough, lift_n=lift - m * G, level=level)
        # two clocks. Her rate is old news: it is what the heat of a while ago did. Her heat is the future: the rate she is going to have.
        k = 0.5 * RHO_A * 0.45 * area
        f_net = RHO_A * vol * G * (1 - T_AMB / self.temp) - m * G
        settle = math.copysign(math.sqrt(abs(f_net) / k), f_net) + wz
        self.s.update(heat=(self.temp - t_was) / dt, settle=settle,
                      settle_in=2.5 * (m + RHO_A * vol * T_AMB / self.temp) / (2 * k * max(abs(settle - wz), 0.5)))
        if self.where == "air" and (not self.trail or w.t - self.trail[-1][0] >= 2.0):
            self.trail.append((w.t, self.vz, self.s["cog"], self.s["sog"]))
            del self.trail[:-40]


    # ---- a balloon's three small things: knowing the air, the rip, the pibal ---------------------------------------
    def lightness(self):
        """Lift over weight for an envelope: 1.0 is level, 1.05 leaves the grass with a real climb."""
        return RHO_A * self.env["volume"] * (1 - T_AMB / self.temp) / self.mass

    def know(self, z, cog, sog, t, how, x=None, y=None):
        """Remember the air at a height: `felt` by being in it, or `seen` by watching a pibal go up through it; and when, and where."""
        self.layers[int(z // LAYER) * LAYER] = (cog, sog, t, how, self.x if x is None else x, self.y if y is None else y)

    def rip(self):
        """Haul the top open. It can't be shut again this flight: she is staying where she lies."""
        self.ripped, self.held = True, False
        self.c.update(burn=0.0, vent=0.0, height=None)

    def release_pibal(self, t):
        z = self.z + 2.0
        self.pibal = dict(x=self.x, y=self.y, z=z, t0=t, band=int(z // LAYER) * LAYER, bx=self.x, by=self.y, bz=z, bt=t, n=0, top=z, last=None)

    def _pibal(self, w, dt):
        """A toy balloon let go from the basket. It goes where each layer goes as it climbs through it, and she watches."""
        p = self.pibal
        u, v, wz, _ = w.air.wind(p["x"], p["y"], p["z"])
        p["x"] += u * dt
        p["y"] += v * dt
        p["z"] += (PIBAL_CLIMB + wz) * dt
        band = int(p["z"] // LAYER) * LAYER
        if band != p["band"]:
            self._pibal_read(w, p)
            p.update(band=band, bx=p["x"], by=p["y"], bz=p["z"], bt=w.t)
        off = math.sqrt((p["x"] - self.x) ** 2 + (p["y"] - self.y) ** 2 + (p["z"] - self.z) ** 2)
        light = sun(w.hour)
        if off > PIBAL_SIGHT * (0.04 + 0.96 * light) or p["z"] > 1000.0 or w.t - p["t0"] > 300.0:
            n = p["n"]
            self.say(w.t, f"the pibal is lost {'in the dark' if light < 0.1 else 'against the sky'} at {p['z']:.0f} m, {off:.0f} m from you" +
                     (f". It read {n} layer{'s' if n != 1 else ''} for you, up to {p['top']:.0f} m: they are with the air you know, on the helm" if n else
                      ". It told you nothing" + (": a pibal wants daylight" if light < 0.1 else "")))
            self.pibal = None

    def _pibal_read(self, w, p):
        dz, took = p["z"] - p["bz"], w.t - p["bt"]
        if abs(dz) < 0.6 * LAYER or took <= 0:           # it only clipped the corner of this band: no reading
            return
        vx, vy = (p["x"] - p["bx"]) / took, (p["y"] - p["by"]) / took
        cog, sog = bearing_of(vx, vy), math.hypot(vx, vy)
        if self.where != "air" or p["band"] != int(self.z // LAYER) * LAYER:   # the band she is in, she feels better than she sees
            self.know(p["band"], cog, sog, w.t, "seen", p["x"], p["y"])
        p["n"] += 1
        p["top"] = p["band"] + LAYER
        last = p["last"]
        if last is None or (abs(wrap180(cog - last[0])) >= 30 and max(sog, last[1]) > 1.0) or abs(sog - last[1]) >= max(1.5, 0.4 * last[1]):
            going = "it hangs nearly still" if sog < 0.7 else f"it goes toward {point(cog)} at {sog:.0f} m/s"
            self.say(w.t, (f"the pibal, {p['top']:.0f} m up: {going}" if last is None else f"the pibal, {p['top']:.0f} m up now: {going}") +
                     ("" if last is None or sog < 0.7 or last[1] < 0.7 or abs(wrap180(cog - last[0])) < 30 else f" (below that it went {point(last[0])})"))
            p["last"] = (cog, sog)


class Rope:
    """Sixty metres between two hooks. Slack it weighs nothing; taut it is a spring; snatched too hard, the weak link goes."""
    length, link = ROPE_LEN, WEAK_LINK      # a rope's own; island.Root is this rope with no weak link

    def __init__(self, a, b):
        self.a, self.b, self.tension, self.state, self.gone = a, b, 0.0, "slack", None
        self.raw, self.since, self.d, self.elev = "slack", 0.0, 0.0, 0.0
        a.rope = b.rope = self

    def other(self, c):
        return self.b if c is self.a else self.a

    def step(self, t):
        if self.gone:
            # Once a rope let go by hand was worked once more on the next tick, and that working wrote its
            # last pull back onto both craft, where nothing ever cleared it. A parted rope pulls on nobody.
            return
        a, b = self.a, self.b
        dx, dy, dz = b.x - a.x, b.y - a.y, b.z - a.z
        d = math.sqrt(dx * dx + dy * dy + dz * dz) or 0.01
        ux, uy, uz = dx / d, dy / d, dz / d
        closing = (b.vx - a.vx) * ux + (b.vy - a.vy) * uy + (b.vz - a.vz) * uz
        T = max(0.0, ROPE_K * (d - self.length) + ROPE_C * closing) if d > self.length else 0.0
        now = "slack" if T <= 0 else "taut" if T < 2500 else "snatching"
        if now != self.raw:
            self.raw, self.since = now, t
        self.tension, self.d, self.elev = T, d, math.degrees(math.asin(clamp(uz, -1, 1)))
        if self.link is not None and T > self.link:
            return self.part(t, f"the weak link parts with a crack at {T:.0f} N: the rope was snatched")
        a.rope_f, b.rope_f = (T * ux, T * uy, T * uz), (-T * ux, -T * uy, -T * uz)
        # say a change only once it has lasted (a rope hovering at nothing is not news); a snatch is always news
        if now != self.state and (now == "snatching" or (t - self.since >= 3.0 and d < self.length - 1.5) or (now == "taut" and t - self.since >= 1.0)):
            self.state = now
            for c in (a, b):
                o = self.other(c)
                bear = bearing_of(o.x - c.x, o.y - c.y)
                c.say(t, {"slack": "the rope goes slack", "taut": f"the rope comes taut: {o.name} is a steady pull toward {bear:.0f}",
                          "snatching": f"the rope snatches hard ({T:.0f} N): ease the load before the weak link goes"}[self.state], self.state != "slack")

    def part(self, t, why):
        for c in (self.a, self.b):
            c.rope, c.rope_f = None, (0.0, 0.0, 0.0)
            c.say(t, why, True)
        self.gone = why
