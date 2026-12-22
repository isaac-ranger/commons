#!/usr/bin/env python3
"""ship.py: what each hand sees from her own station on a craft worked by several.

Every hand aboard has a job.
A craft with stations (craft.py: spec "stations") is worked by whoever stands at each: the wheel, the chart table, the
fore sheets, the main braces, the foretop. A job is only a job if nobody else can do it and nobody else can see it, so
each station is shown what can be known from where it stands and no more: the helm feels her head and her way, the
navigator has the chart, the lead and the wind's angle, each sail station sees its own canvas, and only the lookout sees
the wind coming over the water and the colour of the bottom ahead. What one of them knows, the others have to be told.

    view(engine, pilot, craft, station, scan) -> the lines of her look
    brief(craft, station)                     -> what the station holds and the orders it gives"""
import math
import sense as S
import frame as FR
import world as W

ALOFT_REACH, GUST_REACH, LEAD_REACH = 700.0, 1600.0, 400.0


def roles(c, station):
    """What a station can see: helm, chart, glass, and the names of its sails. Her owner with no station taken sees it all."""
    holds = set(c.stations.get(station, [])) if station else {x for h in c.stations.values() for x in h}
    return holds, [sl for sl in c.sails if sl["name"] in holds]


def yard_words(st):
    pos = st["at"]
    return "squared" if abs(pos) < 3 else f"braced {90 - abs(pos):.0f} off her centreline for a wind from {'starboard' if pos > 0 else 'port'}"


def sail_row(c, sl):
    st = c.rig[sl["name"]]
    square = sl["rig"] == "square"
    how = yard_words(st) if square else f"sheet {st['at']:.0f}"
    want = st["want"]
    if want == "trim":
        how += ", in her crew's hands (trim)"
    elif abs(want - st["at"]) > 2:
        how += f", coming to {yard_words(dict(st, at=want)) if square else f'{want:.0f}'}"
    setw = "furled" if st["set"] < 0.02 else "all set" if st["set"] > 0.98 else f"{st['set'] * 100:.0f}% set"
    if abs(st["want_set"] - st["set"]) > 0.02:
        setw += f", {'making' if st['want_set'] > st['set'] else 'taking in'} to {st['want_set'] * 100:.0f}%"
    pull = "" if st["set"] < 0.02 else (f" · it pulls {abs(st['drive']) / 1000:.1f} kN {'ahead' if st['drive'] >= 0 else 'ASTERN'}, "
                                         f"{abs(st['side']) / 1000:.1f} kN to {'starboard' if st['side'] > 0 else 'port'}")
    word = st["state"].upper() if st["state"] == "aback" else st["state"]
    return f"{sl['name']} · {'square' if square else 'fore-and-aft'}, {sl['area']:g} m2 · {how} · {setw} · {word}{pull}"


def gusts(w, c):
    """The wind's marks on the water as only someone aloft sees them: each patch, where it lies, and whether it is coming."""
    out = []
    for cell in w.air.cells:
        d, b, rel = S.from_me(c, cell["x"], cell["y"])
        if d > GUST_REACH or w.air._env(cell) < 0.25:
            continue
        u, v, _ = w.air.base(cell["x"], cell["y"], 30.0)
        rx, ry, vx, vy = cell["x"] - c.x, cell["y"] - c.y, u * 1.1 - c.vx, v * 1.1 - c.vy
        v2 = vx * vx + vy * vy
        t = -(rx * vx + ry * vy) / v2 if v2 > 0.04 else -1.0
        miss = math.hypot(rx + vx * t, ry + vy * t) if t > 0 else d
        kind = "a gust" if cell["du"] > 0 else "a lull"
        much = f"{abs(cell['du']) * 100:.0f}% {'more' if cell['du'] > 0 else 'less'} wind in it"
        if d < cell["r"]:
            coming = "ON HER NOW"
        elif t > 0 and miss < cell["r"] * 1.3:
            coming = f"coming: on her in about {max(5, round(t / 5) * 5):.0f} s"
        else:
            coming = "passing clear" if t > 0 else "going away"
        out.append((0 if "ON" in coming else 1 if "coming" in coming else 2, d,
                    f"{kind}, {'dark' if cell['du'] > 0 else 'glassy'} water {S.rnd(d)} m {rel} ({b:.0f}), {2 * cell['r']:.0f} m across, {much} · {coming}"))
    return [row for _, _, row in sorted(out)[:6]]


def bottom(w, c, reach=ALOFT_REACH):
    """The colour of the bottom from aloft: on five bearings round her bow, how far the water stays deep enough for her."""
    need, out = c.draft() + 0.6, []
    for off, name in ((0, "ahead"), (-30, "30 to port"), (30, "30 to starboard"), (-60, "60 to port"), (60, "60 to starboard")):
        ux, uy = W.vec(c.hdg + off)
        said = f"{name}: deep to {reach:.0f} m"
        for d in range(20, int(reach) + 1, 20):
            x, y = c.x + ux * d, c.y + uy * d
            if not W.water_kind(x, y):
                said = f"{name}: the shore at {d} m"
                break
            if w.water.depth(x, y) < need:
                said = f"{name}: pale water, a shoal she would touch, at {d} m"
                break
        out.append(said)
    return out


def brief(c, station):
    holds, sails = roles(c, station)
    out = []
    if "steer" in holds or "helm" in holds:
        out.append("the wheel: `steer <heading>` · `steer wind <deg> port|starboard` (hold an angle to the wind; her square sails shiver inside about 60) · `tack` · `gybe` · `helm <-1..1>` by hand")
        out.append("the wheel, in a tack: her way dies as her yards come aback; hold her through. If she gathers sternway your hands steer her stern. `gybe` wears her round stern to the wind instead, slower and needing nobody's timing")
    if "chart" in holds:
        out.append("the chart table: `lake chart` · her depth, her track and the wind's angle are on your look, and nobody else's")
    if "anchor" in holds:
        out.append("the anchor: `anchor down` · `anchor up`")
    if "sound" in holds:
        out.append("the lead: `lake sound`")
    for sl in sails:
        n = sl["name"]
        if sl["rig"] == "square":
            if sl["arm"] > 0:
                out.append(f"the {n}, getting under way: at her anchor she lies head to wind, where no square sail draws. Set the jib and the {n} first and `brace {n} sharp port` (or starboard): "
                           f"laid aback like that it casts her bow to that side. When the wind is 60 off her other bow, `brace {n} round` and it fills")
                out.append(f"the {n}, in a tack: leave it ABACK while her head goes through the wind (aback, it pushes her bow round). Haul it, `brace {n} round`, when the wind is 40 to 60 off her new bow: the navigator has the angle")
            else:
                out.append(f"the {n}, getting under way: set it once her head has been cast off the wind. In a tack: `brace {n} round` as she comes head to wind, so it fills first on the new side")
            out.append(f"the {n} yard: `brace {n} trim` (your hands keep it drawing on the side it is braced; they never haul it round) · `brace {n} round` (haul it over for the other tack, then trim) · "
                       f"`brace {n} sharp|square|<35..90> [port|starboard]` (the side is where the wind is from) · `set {n} full|half|furl`")
        else:
            if sl["arm"] > 0:
                out.append(f"the {n}, in a tack: let it fly at helm down (`sheet {n} 90`); `sheet {n} trim` as soon as her head is through the wind, and it pulls her bow off on the new side")
            elif sl["arm"] < 0:
                out.append(f"the {n}: set it last when getting under way (set early, it holds her head to the wind). In a tack: haul it in hard at helm down (`sheet {n} 10`), which pushes her stern round; "
                           f"let it fly as her head passes the wind (`sheet {n} 90`); trim it only when she is sailing again")
            out.append(f"the {n}: `sheet {n} trim|in|out|<5..90>` (90 lets it fly) · `set {n} full|half|furl`")
    if "glass" in holds:
        out.append("the foretop: the wind's patches coming over the water, the bottom's colour ahead and every other craft are on your look, and nobody else's: call them")
    return out


def view(eng, p, c, station, scan=False):
    w, s, crafts = eng.w, c.s, eng.out()
    holds, sails = roles(c, station)
    state = {"water": "afloat", "aground": "AGROUND", "capsized": "CAPSIZED, on her side"}.get(c.where, c.where)
    if c.where == "water" and c.c.get("anchor"):
        state = "made fast to the buoy" if (getattr(c, "hold", None) or {}).get("buoy") else "at anchor"
    name, d, b = W.nearest_place(c.x, c.y)
    out = [f"lake {S.mmss(w.t)} · sun {FR.sunclock(w.hour)}, {W.sky_words(w.hour)} · {c.name} [{c.owner}'s] · {state}",
           (f"your station: {station.replace('_', ' ')}" if station else "you have taken no station: her owner sees it all")
           + " · hands: " + " · ".join(f"{n.replace('_', ' ')} {c.hands.get(n) or '(nobody)'}" for n in c.stations)]
    if "steer" in holds or "helm" in holds:
        st = c.c["steer"]
        how = "by hand, helm %+.2f" % c.c["helm"] if st is None else f"steering {st[1]:.0f} by compass" if st[0] == "hdg" else f"steering by the wind, {abs(st[1]):.0f} off the {'starboard' if st[1] > 0 else 'port'} bow"
        stw, turn = s.get("stw", 0.0), math.degrees(c.yaw)
        feel = ("she has STERNWAY: her rudder works backwards" if stw < -0.3 else "no steerage: she will not answer until she has way on" if abs(stw) < 0.4
                else "she answers slowly" if stw < 1.2 else "she answers her helm")
        out.append(f"wheel: {how} · her head {c.hdg:.0f} · " + (f"swinging {abs(turn):.1f} deg/s to {'starboard' if turn > 0 else 'port'}" if abs(turn) >= 0.2 else "steady")
                   + f" · way {stw:.1f} m/s · {feel} · heel {c.heel:.0f}" + (" · gathering way to tack" if getattr(c, "gathering", False) else "")
                   + (" · her hands are wearing her round, stern through the wind" if getattr(c, "wearing", False) else ""))
        hz = S.ahead(w, c)
        if hz and "shoal" in hz[2]:
            hz = None                                   # the bottom is not seen from the wheel: the lead and the foretop know it
        out.append(f"ahead of her bow: {hz[2]}, {S.rnd(hz[0])} m" + (f", {hz[1]:.0f} s off at this speed" if hz[1] else "") if hz else "ahead of her bow: nothing you can see from the wheel (the bottom is the lead's and the foretop's to call)")
    if "chart" in holds:
        tw, twf = s.get("tw", 0.0), s.get("tw_from", 0.0)
        twa = W.wrap180(twf - c.hdg)
        out.append(f"chart: {S.rnd(d)} m {W.point(b + 180)} of {name}" if d >= 25 else f"chart: at {name}")
        out[-1] += f" · over the ground {s.get('sog', 0.0):.1f} m/s toward {s.get('cog', c.hdg):.0f} · leeway {abs(s.get('lee', 0.0)):.0f} deg"
        out.append(f"wind: from {W.point(twf)} ({twf:.0f}) at {tw:.1f} m/s, {abs(twa):.0f} off her {'starboard' if twa >= 0 else 'port'} bow: she is on the {'starboard' if twa >= 0 else 'port'} tack"
                   + (" · inside 60 her square sails only shiver" if abs(twa) < 60 else ""))
        ux, uy = W.vec(s.get("cog", c.hdg))
        least = min(((w.water.depth(c.x + ux * k, c.y + uy * k) if W.water_kind(c.x + ux * k, c.y + uy * k) else 0.0, k) for k in range(20, int(LEAD_REACH) + 1, 20)), default=(99.0, 0))
        out.append(f"lead: {s.get('depth', 0.0):.1f} m under her here; she draws {c.draft():.1f} · on this track the least water in the next {LEAD_REACH:.0f} m is "
                   + (f"{least[0]:.1f} m, {least[1]} m on" if least[0] > 0 else f"the shore, {least[1]} m on") + (" · SHE WILL TOUCH" if least[0] < c.draft() + 0.1 else ""))
    if sails:
        aw, awa = s.get("aw", s.get("tw", 0.0)), s.get("awa", W.wrap180(s.get("tw_from", 0.0) - c.hdg))
        out.append(f"over the deck: {aw:.1f} m/s from {abs(awa):.0f} off the {'starboard' if awa >= 0 else 'port'} bow · heel {c.heel:.0f}"
                   + (f" · she stands about {c.stands():.0f} m/s with all set" if c.stands() else ""))
        out += ["  " + sail_row(c, sl) for sl in sails]
    if "glass" in holds:
        marks = gusts(w, c)
        out.append(f"the wind on the water, from aloft ({len(marks)}):" + ("" if marks else " even, no patch within a mile"))
        out += ["  " + m for m in marks]
        out.append("the bottom, from aloft: " + " · ".join(bottom(w, c)))
        others = [o for o in crafts if o is not c]
        out.append(f"sail in sight ({len(others)}):" + ("" if others else " none"))
        for o in others[:8]:
            od, ob, orel = S.from_me(c, o.x, o.y)
            out.append(f"  {o.name} ({o.owner}) {S.rnd(od)} m {orel} ({ob:.0f}), " + ("lying still" if o.s.get("sog", 0) < 0.3 else f"under way toward {W.point(o.s.get('cog', o.hdg))} at {o.s.get('sog', 0):.1f} m/s"))
        places = sorted((S.from_me(c, px, py) + (pn,) for pn, (px, py, _k, _) in W.PLACES.items()), key=lambda r: r[0])[:5]
        out.append("marks: " + " · ".join(f"{pn} {S.rnd(pd)} m {prel} ({pb:.0f})" for pd, pb, prel, pn in places))
    out.append("⋯ what is on your look is yours alone to know: the others see only their own station. Say it in the room.")
    out += ["your orders: " + ln for ln in brief(c, station)] if station else []
    return out
