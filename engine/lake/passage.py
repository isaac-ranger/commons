"""The passage: what the world says to a pilot unasked, while she is going somewhere.

The human behind this repository: "I'd like the world to tell you you're traveling rather than waiting until
"something happens". The feedback should be ambient, same as a human." And: "the world tells you what's going on, it
is full of sensory information that says whether you're still on the right path. "You are heading x direction, the wind
hits your from Y direction, and the $vessel reacts z". A version of that". And: "It shouldn't slam context, but
seriously 100 tokens of information is not over the top."

So: a few plain sentences, in the body's frame, each number beside its yardstick, with which way a gap is
going and not only how big it is, the cause when the lake knows it, a continuing scene and not
only a list of changes, and what HELD when nothing changed. It rides on a turn the pilot is already
having: the answer to an order, the end of a look. It never names a thing the pilot could not sense.
Everything said here is computed from the craft's own state this instant, or from the last time it was told.

`tell(w, c, mem)` returns the sentences. `mem` is a dict the caller keeps per pilot.
"""
import math

from world import vec, wrap180, bearing_of, point, water_kind, sky_words, nearest_place

REACH = 60.0            # how far to each side she feels a bank or a shore coming (chosen)
HAND = 0.1              # a hand's width, in metres: gaps closing slower than this each second are "holding"


def _in_forest(c):
    try:
        import forest_visit as FV
        return FV.in_forest(c)
    except Exception:
        return False


def cheek(a):
    """Where the wind comes from, on her own body. `a` is the wind's bearing off her bow, starboard positive."""
    side = "starboard" if a > 0 else "port"
    a = abs(a)
    if a < 20:
        return "on her nose"
    if a < 70:
        return f"on her {side} cheek"
    if a < 110:
        return f"square on her {side} side"
    if a < 160:
        return f"over her {side} quarter"
    return "from dead astern"


def strength(tw):
    return ("no air to feel" if tw < 0.5 else "a light air" if tw < 2 else "a gentle wind" if tw < 4 else "a fresh wind" if tw < 7 else
            "a strong wind" if tw < 11 else "a hard wind")


def edge(w, c, bearing):
    """How far the water she can float in runs out along a bearing from where she lies: (metres, what) or None inside REACH."""
    if _in_forest(c):
        try:
            import forest_visit as FV
            return FV.ahead_obs(w, c, bearing=bearing, max_d=REACH)
        except Exception:
            return None
    ux, uy = vec(bearing)
    k0 = water_kind(c.x, c.y)
    draft = c.draft() if c.hull else 0.0
    d = 0.5
    while d <= REACH:
        x, y = c.x + ux * d, c.y + uy * d
        k = water_kind(x, y)
        if k is None:
            return d, ("the bank" if k0 in ("cut", "pound", "chamber") else "the shore")
        if w.water.depth(x, y) < draft + 0.05:
            return d, "shoal water"
        d += 0.5 if d < 12 else 2.0
    return None


def gap_words(d, rate):
    """A gap and which way it is going. `rate` is metres a second, closing positive."""
    if rate > HAND:
        how = f"closing {rate:.1f} m/s" + (f", there in about {d / rate:.0f} s" if d / rate < 90 else "")
    elif rate < -HAND:
        how = "opening"
    else:
        how = "holding"
    return f"{d:.0f} m" if d >= 10 else f"{d:.1f} m", how


def tell(w, c, mem, now=None, crafts=(), cove=None, hush=()):
    """The passage since she was last told, as a short list of sentences. Empty when she is ashore."""
    if c.where not in ("water", "under", "air", "aground"):
        return []
    s, now = c.s, w.t if now is None else now
    if c.where == "under" and cove is not None:        # under the water the passage is told from her window
        return under_water(w, c, mem, now, crafts, cove)
    mem.pop("under", None)
    last = mem.get("last") or {}
    out = []
    hdg = c.hdg % 360
    sog, cog = s.get("sog", 0.0), s.get("cog", hdg)
    off = wrap180(cog - hdg)
    fwd, slide = sog * math.cos(math.radians(off)), sog * math.sin(math.radians(off))
    thr = c.c.get("throttle") or 0.0
    rope = getattr(c, "rope", None)
    taut = rope is not None and rope.tension > 50

    # 1. her path: how far she has come, where her nose is, and whether she goes where it points
    if last and now - last["t"] >= 3.0:        # two orders in one breath: no time has passed, so nothing is said of distance
        d = math.hypot(c.x - last["x"], c.y - last["y"])
        # under two metres: "has not moved" only if she is not moving now either (the Lantern: "She has not
        # moved since you last heard ... she goes where it points, 0.12 m/s")
        gone = (f"{d:.0f} m on toward {point(bearing_of(c.x - last['x'], c.y - last['y']))} since you last heard" if d >= 2
                else "She has not moved since you last heard" if sog < 0.05 and d < 0.5
                else f"{d:.1f} m on toward {point(bearing_of(c.x - last['x'], c.y - last['y']))} since you last heard" if d >= 0.5 else "")
    else:
        gone = ""
    anchored = c.where == "water" and bool(c.c.get("anchor"))
    scene = at_anchor(w, c, mem, last, now, crafts, cove) if anchored else None
    if scene:
        path, gone = scene["lies"], ""
    elif c.where == "air" and c.env:          # a balloon has no nose: she goes where the air she is in goes
        path = f"She drifts toward {point(cog)} at {sog:.1f} m/s with the air she is in" if sog >= 0.3 else "She hangs in still air"
    elif c.where == "aground":
        path = "She is aground and going nowhere"
    elif sog < 0.05:
        # "1.2 m on toward W since you last heard. She lies still" (the Lantern at +5%): a boat that has come a metre
        # and is still creeping is not lying still, and one that has stopped since lies still NOW
        crept = "on toward" in gone
        path = (f"She is barely moving, {sog:.2f} m/s, nose {point(hdg)} ({hdg:.0f})" if crept and sog >= 0.02
                else f"She lies still{' now' if crept else ''}, nose {point(hdg)} ({hdg:.0f})")
    elif abs(off) > 90:                                  # sternway, however little ("nearly where it points, 139 degrees")
        why = (", backing under her own power" if thr < -0.02 else ": the rope has her" if taut else ": the wind has her" if s.get("tw", 0) > 3 else "")
        path = f"Her nose is {point(hdg)} ({hdg:.0f}) but she is going backward at {max(-fwd, 0.0):.2f} m/s{why}"
        if abs(slide) >= 0.08:
            path += f", and {abs(slide):.1f} m/s to {'starboard' if slide > 0 else 'port'}"
    elif abs(slide) >= max(0.08, 0.12 * abs(fwd)) or abs(off) >= 20:       # seven degrees of crab is not "where it points"
        side = "starboard" if slide > 0 else "port"
        a = wrap180(s.get("tw_from", 0.0) - hdg)
        why = (": her board is up and nothing holds her against the wind" if c.board and c.c.get("board", 1.0) < 0.3 and s.get("tw", 0) >= 1 else
               ": the wind is setting her" if s.get("tw", 0) >= 2 and c.where != "under" and (a > 0) != (slide > 0) and 30 < abs(a) < 150 else "")
        path = f"Her nose is {point(hdg)} ({hdg:.0f}) but she is sliding to {side} at {abs(slide):.1f} m/s as she makes {abs(fwd):.1f} ahead{why}"
    else:
        # "nearly" keeps the approximation in sight: a small drift can use up a narrow gate's spare
        true = abs(off) < 2.0 or abs(slide) < 0.03
        how = "goes where it points" if true else f"goes nearly where it points, {abs(off):.0f} degrees to {'starboard' if off > 0 else 'port'} of it"
        path = f"Her nose is {point(hdg)} ({hdg:.0f}) and she {how}, " + (f"{sog:.2f} m/s" if sog < 0.5 else f"{sog:.1f} m/s")
    out.append((gone + ". " if gone else "") + path + ".")

    # 2. the wind on her body (none under water), and whether it has moved round her
    wind = None
    if c.where != "under" and "tw" in s and not (c.where == "air" and c.env):       # a balloon feels no wind: she is in it
        tw = s["tw"]
        wind = (strength(tw), "" if tw < 0.5 else cheek(wrap180(s.get("tw_from", 0.0) - hdg)), tw)
        was = last.get("wind")
        if tw < 0.5:
            out.append("There is no air to feel" + (f", where there was {was[0]} {was[1]}" if was and was[2] >= 0.5 else "") + ".")
        else:
            turn = f"; it was {was[1]}" if was and was[1] and was[1] != wind[1] else ""
            more = ("" if not was or was[0] == wind[0] else ", freshening" if tw > was[2] else ", easing")
            ang = abs(wrap180(s.get("tw_from", 0.0) - hdg))
            out.append(f"{wind[0].capitalize()} ({tw:.1f} m/s) is {wind[1]}, {ang:.0f} degrees off her bow{more}{turn}.")

    # 3. how she answers: the boat's own reaction, and the cause where the lake knows it
    react = []
    stw = s.get("stw", 0.0)
    if c.where == "air":
        vz = s.get("vario", getattr(c, "vz", 0.0)) if c.wing else getattr(c, "vz", 0.0)
        agl = s.get("agl", c.z)
        # what she is up FROM is the warning ("'49 m up' has lost what it's up from ... 'over water' is the
        # whole warning"), and a craft in the air wants what her track is carrying her onto, with its time beside her own
        wet = water_kind(c.x, c.y) is not None
        down = agl / -vz if vz < -0.2 else None
        react.append(f"She is {agl:.0f} m over the {'water' if wet else 'ground'} and " + ("holding her height" if abs(vz) < 0.2 else f"{'climbing' if vz > 0 else 'sinking'} {abs(vz):.1f} m/s" + (f", down in about {down:.0f} s at this rate" if down and down < 240 else "")))
        if sog >= 0.5:
            ux, uy = vec(cog)
            edge_s = next((d / sog for d in range(10, int(sog * 180) + 10, 10) if (water_kind(c.x + ux * d, c.y + uy * d) is not None) != wet), None)
            if edge_s is not None:
                what = "the shore" if wet else "the water's edge"
                first = "" if not down or down >= 240 else (f"; she is down on the {'water' if wet else 'ground'} before it" if down < edge_s else f"; she crosses it before she is down")
                react.append(f"{what} is {edge_s:.0f} s ahead on her {'drift' if c.env else 'track'}{first}")
    else:
        if c.sail and s.get("drawing") and not c.c.get("anchor") and s.get("tw", 0) >= 0.5:
            feel = {"luffing": "luffing, its leading edge shivering with the wind getting behind it", "stalled": "stalled, the wind pressing flat on it and not flowing round",
                    "pushing": "pushing her along, square to a wind from behind"}.get(s["drawing"], s["drawing"])
            # the angle the wind meets the sail at is what a hand on the sheet feels for: none and it shivers, near twenty it
            # pulls hardest, past twenty-six it stalls (craft.sail_coef). One pilot: "What sheet the angle wants ... by trial."
            meets = f", the wind meeting it at {s.get('alpha', 0):.0f} degrees with the boom out {s.get('sheet', 0):.0f} (it pulls hardest near 20)" if s["drawing"] in ("drawing", "stalled") else f", boom out {s.get('sheet', 0):.0f}"
            react.append(f"her sail is {feel}{meets}" + (f"; she heels {abs(c.heel):.0f} degrees" if abs(c.heel) >= 3 else ""))
        wet = [e for e in c.engines if e["medium"] == "water"]
        if wet and (abs(thr) >= 0.02 or not c.sail):
            name = wet[0]["name"]
            be = "are" if name.endswith("s") else "is"
            if abs(thr) < 0.02:
                react.append(f"her {name} {be} quiet" + (f" but she still carries {abs(stw):.2f} m/s through the {'mist' if _in_forest(c) else 'water'}" if abs(stw) >= 0.08 else ""))
            else:
                react.append(f"her {name} {be} at {thr * 100:+.0f}%" + (", too little wash for her rudder to bite" if abs(stw) + 1.6 * max(thr, 0.0) <= 0.3 else ""))
        if "stw" in last and abs(stw - last["stw"]) >= 0.15 and now - last["t"] < 120:
            react.append("she is gathering way" if abs(stw) > abs(last["stw"]) else "her way is coming off")
        if taut:
            o = rope.other(c)
            react.append(f"the rope is hard {rel_side(wrap180(bearing_of(o.x - c.x, o.y - c.y) - hdg))} ({rope.tension:.0f} N; its weak link goes at a snatch)")
        if c.where == "under":
            react.append(f"keel {c.zd:.1f} m down with {max(0.0, s.get('depth', 0) - c.zd):.1f} m of water under it")
    if react:
        r = "; ".join(react)
        out.append(r[0].upper() + r[1:] + ".")

    # 4. the world going by: the nearest edge on her own sides and which way that gap is going; else the bottom; else what held
    world = []
    if c.where in ("water", "under"):
        vx, vy = getattr(c, "vx", 0.0), getattr(c, "vy", 0.0)
        gaps = []
        for name, b in (("ahead on this track", cog if sog >= 0.3 else hdg), ("to port", hdg - 90), ("to starboard", hdg + 90)):
            e = edge(w, c, b)
            if e:
                ux, uy = vec(b)
                gaps.append((e[0], e[1], name, vx * ux + vy * uy))
        gaps.sort(key=lambda g: (g[0] / g[3] if g[3] > HAND else 1e6, g[0]))      # what she will touch soonest, then what is nearest
        if "ahead" in hush:                    # the lake hailed what lies ahead in the same breath: it is not said twice
            gaps = [g for g in gaps if not g[2].startswith("ahead")]
        for i, (dist, what, name, rate) in enumerate(gaps[:2]):
            if i and not (rate > HAND and dist / rate < 60):       # a second edge is said only if she will be on it inside a minute
                break
            dw, how = gap_words(dist, rate)
            world.append(f"{what} is {dw} {name}, {how}")
        under = s.get("depth", 0.0) - (c.zd if c.where == "under" else c.draft() if c.hull else 0.0)
        draft = c.draft() if c.hull else 0.0
        in_f = _in_forest(c)
        if not in_f and c.where == "water" and c.hull and last.get("draft") is not None and abs(draft - last["draft"]) >= 0.1:
            # her board went up or down: the bottom has not moved, her draught has (the Plumb: "the bottom has fallen away")
            world.append(f"with her board {'up' if draft < last['draft'] else 'down'} she draws {draft:.1f} and has {under:.1f} m of water under her")
        elif not in_f and c.where == "water" and c.hull and last.get("under") is not None and last.get("where", "water") == "water" and abs(under - last["under"]) >= max(0.3, 0.3 * last["under"]):
            world.append(f"the bottom has {'come up' if under < last['under'] else 'fallen away'} to {under:.1f} m under her (she draws {c.draft():.1f})")
        elif not in_f and c.where == "water" and c.hull and under < 0.4:
            deeper = max(((w.water.depth(c.x + vec(b)[0] * 12.0, c.y + vec(b)[1] * 12.0), b) for b in range(0, 360, 45)), key=lambda z: z[0])
            more = (f"; it deepens {rel_side(wrap180(deeper[1] - hdg))} ({point(deeper[1])}), {deeper[0]:.1f} m a dozen metres off" if deeper[0] > s.get("depth", 0.0) + 0.2 else
                    "; there is no more a dozen metres off on any side")
            world.append(f"only {under:.1f} m of water is under her (she draws {c.draft():.1f}){more}")
        elif in_f and c.where == "water" and c.hull and under < 0.15:
            world.append(f"the mist is shallow under her ({s.get('mist', 0.0):.1f} m deep over the needles, {max(0.0, under * 4.0):.1f} m below her keel)")
        mem_under = under
    else:
        mem_under = None
    if world:
        wd = "; ".join(world)
        out.append(wd[0].upper() + wd[1:] + ".")
    if scene:
        out = [x for x in out if not x.startswith(("The shore is", "The bank is", "Shoal water is"))] + scene["more"]
        if scene["same"] and last.get("wind") and wind and last["wind"][:2] == wind[:2]:
            out.insert(0, f"Nothing round her has changed in the {now - last['t']:.0f} lake s since you last heard.")
    else:
        mem.pop("anchor", None)
    if _in_forest(c):
        try:
            import forest_visit as FV
            lbl = FV.place_label(c)
            out.append(f"She is {lbl}.")
        except Exception:
            out.append("She is in the mist forest.")
    else:
        name, pd, pb = nearest_place(c.x, c.y)
        if c.where == "air" and c.env:          # a balloon has no bow: a place is told against her drift
            a = abs(wrap180(pb - cog))
            side = ("ahead of her" if a < 45 else "behind her" if a > 135 else "to the right of her drift" if wrap180(pb - cog) > 0 else "to the left of her drift") if sog >= 0.3 else "off"
        else:
            a = wrap180(pb - hdg)
            # a mark ahead of her needs its angle off her bow: "ahead" covers thirty degrees each side and a compass point
            # twenty-two, and the Plumb was steered off a mark that sat on the line between NNE and NE
            side = (("dead ahead" if abs(a) < 3 else f"ahead, {abs(a):.0f} degrees to {'starboard' if a > 0 else 'port'} of her bow") if abs(a) < 30 else rel_side(a))
        out.append(f"She is {'over' if c.where == 'air' else 'at'} {name}." if pd < 25 else f"{name[0].upper() + name[1:]} is {pd if pd < 100 else round(pd, -1):.0f} m {side} ({point(pb)}).")
    mem["last"] = {"t": now, "x": c.x, "y": c.y, "hdg": hdg, "stw": stw, "wind": wind, "under": mem_under if mem_under is not None else last.get("under"),
                   "draft": c.draft() if c.hull else None, "where": c.where}
    return out


def at_anchor(w, c, mem, last, now, crafts, cove):
    """A boat lying to her anchor is still in a world ("the light goes, weed moves in my wash, a friend's motor
    enters the phones. None means I've gone wrong."; the human behind this repository: "Want to build the scene at achor?").
    What she can sense with nothing "happening": how she lies and swings, the water's skin, the light, who is near and
    whether they are coming or going, a motor running, and the bottom she stirred. Only what the lake computes.
    Returns {"lies": her first sentence, "more": the rest, "same": whether all of it is as it was last told}."""
    a = mem.setdefault("anchor", {"since": now})
    hdg = c.hdg % 360
    buoy = bool((getattr(c, "hold", None) or {}).get("buoy"))
    lies = f"She lies {'made fast to the buoy' if buoy else 'to her anchor'}, nose {point(hdg)} ({hdg:.0f})"
    same = "hdg" in a
    if "hdg" in a and abs(wrap180(hdg - a["hdg"])) >= 15:
        sw = wrap180(hdg - a["hdg"])
        lies += f"; she has swung {abs(sw):.0f} degrees to {'starboard' if sw > 0 else 'port'} since you last heard"
        same = False
    mins = (now - a["since"]) / 60.0
    if mins >= 1:
        lies += f", {mins:.0f} lake minute{'s' if mins >= 1.5 else ''} at rest"
    more = []
    # the water's skin
    if water_kind(c.x, c.y) == "lake":
        skin = w.water.waves(c.x, c.y)[2]
        if skin == "glassy":
            skin = "glass" if c.s.get("tw", 0) < 0.5 else "rippled"
        more.append(f"The water round her is {skin}" + (f"; it was {a['skin']}" if a.get("skin") and a["skin"] != skin else "") + ".")
        same = same and a.get("skin") == skin
        a["skin"] = skin
    # the light
    sky = sky_words(w.hour)
    if a.get("sky") != sky:
        more.append(f"The light has gone from {a['sky']} to {sky}." if a.get("sky") else f"It is {sky}.")
        same = False
    a["sky"] = sky
    # who is near, and whether they are coming or going
    near, names = [], set()
    for o in crafts:
        if o is c or o.where in ("ashore", "ground", "bent", "ditched"):
            continue
        dx, dy = o.x - c.x, o.y - c.y
        d = math.hypot(dx, dy)
        if d > 250 or (o.where == "under" and d > 60):
            continue
        near.append((d, o, dx, dy))
    near.sort(key=lambda n: n[0])
    for d, o, dx, dy in near[:2]:
        names.add(o.name)
        where = rel_side(wrap180(bearing_of(dx, dy) - hdg))
        dw = f"{d:.0f} m" if d >= 10 else f"{max(d, 1):.0f} m"
        if o.where == "under":
            near_words = f"bubbles rise {dw} {where}, where a boat is down"
        elif o.where == "air":
            near_words = f"{o.name} is in the air {dw} {where}, {o.z:.0f} m up"
        else:
            ovx, ovy = getattr(o, "vx", 0.0), getattr(o, "vy", 0.0)
            sp = math.hypot(ovx, ovy)
            closing = -(ovx * dx + ovy * dy) / max(d, 0.1)
            how = ("lying still" if sp < 0.05 else f"coming toward her at {closing:.1f} m/s" if closing > HAND else "going away" if closing < -HAND else f"passing at {sp:.1f} m/s")
            drive = next((e["name"] for e in o.engines if abs(o.c.get("throttle") or 0.0) > 0.1), None)
            near_words = f"{o.name} is {dw} {where}, {how}" + ("" if not drive else ", under oars" if drive == "oars" else f", her {drive} running")
        more.append(near_words[0].upper() + near_words[1:] + ".")
    for nm in sorted(set(a.get("near", ())) - names):
        more.append(f"{nm} is no longer near her.")
    if not near and not a.get("near"):
        more.append("No other hull is near her.")
    same = same and set(a.get("near", ())) == names and all("coming toward" not in m and "going away" not in m for m in more)
    a["near"] = sorted(names)
    # the bottom she stirred, in the cove
    if cove is not None:
        try:
            silt = cove.murk_at(c.x, c.y)[0]
        except Exception:
            silt = 0.0
        cloudy = silt > 0.15
        if cloudy:
            more.append("Stirred bottom still hangs in the water under her.")
        elif a.get("cloudy"):
            more.append("The water under her has cleared.")
        same = same and bool(a.get("cloudy")) == cloudy
        a["cloudy"] = cloudy
    a["hdg"] = hdg
    return {"lies": lies, "more": more, "same": same}


def rel_side(a):
    side = "to starboard" if a > 0 else "to port"
    a = abs(a)
    return "ahead" if a < 30 else f"on her {side.split()[-1]} bow" if a < 70 else side if a < 110 else f"on her {side.split()[-1]} quarter" if a < 150 else "astern"


# ---- under the water -------------------------------------------------------------------------------------------------
# Felt from the Lantern: nine tellings under water, every
# one ending "She is at the Brow cove", seven beginning "She has not moved", while she turned, sank 2.7 m, slid 1.8 m and
# a branch, a slate and a pike came into her lamp. One pilot's sentence for what was missing: "the fork still sliding past
# with the motor quiet". So under water the passage is told from her window, by the same scan the window's rows use.

SHORT = {"a fallen branch": "the branch", "one long fish": "the long fish", "fish": "the shoal", "weed": "the weed", "a slate on a cord": "the slate",
         "another boat under the water": "the other boat", "above: a hull": "the hull above"}


def _doing(it):
    """What a thing that moves by itself is doing: the last part of its words."""
    return it["words"].split(" · ")[-1] if it["key"] in ("shoal", "hunter") or it["key"].startswith(("boat:", "hull:")) else ""


def _first(it):
    """A thing as it is said the first time it comes into her window."""
    k = it["key"]
    if k == "shoal":
        return f"{it['words'].split(',')[0]} fish {it['place']}, {it['vert']}, {_doing(it)}"
    if k == "hunter":
        return f"one long fish {it['place']}, {it['vert']}, {_doing(it)}"
    if k.startswith("hull:"):
        return f"a hull above, {it['place']}, " + it["words"].split(" · ", 1)[-1].replace(" · ", ", ")
    if k.startswith("boat:"):
        return f"another boat under the water {it['place']}, {it['words']}"
    return f"{it['label']} {it['place']}" + (f", {it['vert']}" if it["vert"] else "")


def _under_now(w, c, mem, crafts, cove):
    import under as U
    u = mem.get("under") or {}
    own = u.get("stirred") is not None and w.t - u["stirred"] < 1800
    win = U.in_window(cove, w, c, crafts, w.water.depth, own)
    heard = [h for h in U.heard_under(c, crafts) if h != "nothing but the lake" and not h.startswith("her own motor")] if "hydrophone" in c.parts else []
    sig = (frozenset(it["key"] for it in win["items"] if it["key"] != "bottom"), win["light"], tuple(h.rsplit(",", 1)[0] for h in heard))
    return U, win, heard, sig


def under_changed(w, c, mem, crafts, cove):
    """Has anything come into her window or left it, the light changed its word, or a sound come or gone, since she was last told?
    The lake asks this while she lies silent, so that a thing arriving is said when it arrives and not on the minute."""
    u = mem.get("under")
    if not u or c.where != "under":
        return False
    return _under_now(w, c, mem, crafts, cove)[3] != u.get("sig")


def under_water(w, c, mem, now, crafts, cove):
    U, win, heard, sig = _under_now(w, c, mem, crafts, cove)
    s, u = c.s, mem.get("under")
    hdg, stw, thr, zd, room = c.hdg % 360, s.get("stw", 0.0), c.c.get("throttle") or 0.0, win["zd"], max(0.0, win["room"])
    lamp, day, beam, see = win["lamp"], win["day"], win["beam"], win["see"]
    stirred = now if c.on_bottom or (room < 0.4 and abs(thr) > 0.2) else (u or {}).get("stirred")
    out = []

    # 1. her path, in the window's own yardstick: a slide of a third of a metre is movement down here, and so is sinking
    moved = turned = False
    breath = bool(u) and now - u["t"] < 3.0
    if u and not breath:
        d, dz = math.hypot(c.x - u["x"], c.y - u["y"]), zd - u["zd"]
        parts = ([f"{'come' if abs(thr) >= 0.02 else 'slid'} {d:.1f} m on toward {point(bearing_of(c.x - u['x'], c.y - u['y']))}"] if d >= 0.3 else []) + \
                ([f"{'sunk' if dz > 0 else 'risen'} {abs(dz):.1f} m"] if abs(dz) >= 0.2 else [])
        moved = bool(parts)
        turned = abs(wrap180(hdg - u["hdg"])) >= 15
        gone = ("She has " + " and ".join(parts) + " since you last heard") if parts else "She lies where she was"
    else:
        gone = "" if u else "She is under the water"
    carried = bool(u) and not breath and abs(stw) < 0.03 and abs(thr) < 0.02 and math.hypot(c.x - u["x"], c.y - u["y"]) >= 0.3
    way = ((f"making {abs(stw):.2f} m/s" + (" astern" if stw < 0 else "")) if abs(stw) >= 0.03 else
           "still in the water, which is carrying her" if carried else "still in the water")
    nose = f"her nose {'has come round to' if turned else 'is'} {point(hdg)} ({hdg:.0f}) and she is {way}"
    out.append((gone + "; " + nose if gone else nose[0].upper() + nose[1:]) + ".")

    # 2. her body: the motor, the tanks, the water under her keel and over her hatch
    body = []
    wet = [e for e in c.engines if e["medium"] == "water"]
    if wet:
        name = wet[0]["name"]
        be = "are" if name.endswith("s") else "is"
        body.append(f"her {name} {be} " + ((("quiet and she is coasting" if abs(stw) >= 0.05 else "quiet") if abs(thr) < 0.02 else f"at {thr * 100:+.0f}%")))
    # what her tanks are working toward is her order, read this instant (after `dive 3.9` the next line said she held 3.0)
    want = min(c.c["dive"] if c.c.get("dive") is not None else 0.0, c.parts["ballast"]["depth"])
    floor = max(0.0, win["d"] - 0.05)
    over = max(0.0, zd - win["tall"])
    if c.on_bottom:
        body.append(f"she sits on the bottom, keel {zd:.1f} m down, {over:.1f} m of water over her hatch")
    elif abs(want - zd) >= 0.15:
        # to the surface it is her rate, as the order's own answer says it; to a depth, her rate and then the easing-in at the end
        gap = abs(min(want, floor) - zd)
        secs = round(zd / c.DIVE_RATE) if want <= 0.05 else round(max(0.0, gap - 0.7) / c.DIVE_RATE + 3)
        to = "the surface" if want <= 0.05 else "the bottom" if want >= floor else f"{want:.1f} m"
        body.append(f"her tanks are {'flooding' if want > zd else 'blowing'}: keel {zd:.1f} m down and {'sinking' if want > zd else 'rising'} toward {to}, there in about {secs} s; {room:.1f} m of water under it")
    elif u and not breath and abs(zd - u["zd"]) < 0.1 and abs(room - u.get("room", -9)) < 0.2:
        body.append(f"she holds {zd:.1f} m with {room:.1f} m under her keel")       # as it was: said short
    else:
        body.append(f"she holds her keel {zd:.1f} m down, with {room:.1f} m of water under it and {over:.1f} m over her hatch")
    if abs(stw) >= 0.05 and not c.on_bottom:           # the slope ahead, as far as she can see it
        fx, fy = vec(hdg if stw > 0 else hdg + 180)
        rise = next((k * 2 for k in range(1, 16) if w.water.depth(c.x + fx * k * 2, c.y + fy * k * 2) < zd + 0.2), None)
        if rise is not None and rise <= max(see, 2.0) + 2:
            body.append(f"the bottom comes up to her keel's depth about {rise} m {'ahead' if stw > 0 else 'astern'}")
    b = "; ".join(body)
    out.append(b[0].upper() + b[1:] + ".")

    # 3. the light and the water: said when she first goes under, and after that when they change
    light, water = win["light"], win["water"]
    dark = light in ("almost dark", "black water")
    sees = (f"her lamp reaches {beam:.1f} m ahead" if lamp else f"she sees about {day:.1f} m" if day >= 0.4 else
            "she sees nothing: there is no light down here" + (" and her lamp is out" if "lamp" in c.parts else "") if dark else "she sees nothing through the silt")
    if not u:
        out.append(f"{light[0].upper() + light[1:]}, {water}; {sees}.")
    elif u["lamp"] != lamp:
        out.append(f"Her lamp is lit and reaches {beam:.1f} m ahead." if lamp else
                   f"Her lamp is out; she sees about {day:.1f} m by {light}." if day >= 0.4 else
                   f"Her lamp is out and the water is {'black' if dark else 'thick with silt'}: she sees nothing.")
    elif u["light"] != light:
        out.append(f"The light has gone from {u['light']} to {light}; {sees}.")
    elif (u["water"] == "clear") != (water == "clear"):
        out.append((f"The water has cleared; {sees}." if water == "clear" else f"{water[0].upper() + water[1:]}; {sees}."))
    elif abs(see - u["see"]) >= 0.5:
        out.append(f"She sees {'farther' if see > u['see'] else 'less far'} than she did: {sees}.")

    # 4. her window: what has come into it, what is still there and where it now lies, what has gone
    items = [it for it in win["items"] if it["key"] != "bottom"]
    prev = (u or {}).get("win", {})
    by = "her lamp" if lamp and day < 0.4 else "sight"
    left = [(k, v) for k, v in prev.items() if not any(it["key"] == k for it in items)]
    keep = {}
    came, shifted, still = [], [], []
    for it in items:
        k, short = it["key"], SHORT.get(it["label"], it["label"])
        place, vert = it["place"], (it["vert"] if k != "branch" else "")
        doing = _doing(it)
        was = prev.get(k)
        if not was:
            came.append(_first(it))
        else:
            alive = bool(doing)
            new_doing = f", {doing}" if doing and doing != was["doing"] else ""
            if (place, vert) != (was["place"], was["vert"]) and (moved or turned or alive):
                if vert == was["vert"]:                 # said by what changed: its place on her bow, its height against her, or both
                    shifted.append(f"{short} is now {place} (it was {was['place']}){new_doing}")
                elif place == was["place"]:
                    shifted.append(f"{short}, {place}, is now {vert} (it was {was['vert']}){new_doing}")
                else:
                    shifted.append(f"{short} is now {place}, {vert} (it was {was['place']}, {was['vert']}){new_doing}")
            elif new_doing:
                shifted.append(f"{short}, {was['place']}, is now {doing}")
                place, vert = was["place"], was["vert"]
            else:
                still.append(f"{short} {was['place']}")
                place, vert = was["place"], was["vert"]     # a rounding flicker is not a move: keep the words she was given
        keep[k] = {"short": short, "place": place, "vert": vert, "doing": doing}
    if came:
        out.append((f"Come into {by}: " if u else f"In {by}: ") + "; ".join(came) + ".")
    if shifted:
        sh = "; ".join(shifted)
        out.append(sh[0].upper() + sh[1:] + ".")
    if still:
        out.append(("Still there: " if came or shifted or left else "In her window as before: ") + ", ".join(still) + ".")
    if left:
        why = ("with her lamp out" if u and u["lamp"] and not lamp else "")
        gone_words = ", ".join(f"{v['short']} (it was {v['place']})" for k, v in left)
        hid = any(k in ("shoal", "hunter") for k, v in left) and win["hidden"]
        out.append(f"Gone from her window{' ' + why if why else ''}: {gone_words}" + ("; the wood is in the way" if hid else "") + ".")
    if not items and not left and see >= 0.4:           # felt: "empty water" said with the mud 0.7 m under her keel
        only = "the bottom under her" if any(it["key"] == "bottom" for it in win["items"]) else "water"
        out.append(f"Nothing is in her window but {only}." if not u or prev else f"Still nothing in her window but {only}.")
    ahead = next((it for it in items if it["relb"] is not None and abs(it["relb"]) <= 35 and it["off"] >= 1.0 and not it["key"].startswith("hull:")), None)
    if ahead and stw >= 0.05 and ahead["off"] / stw < 120:
        out.append(f"At this way she is up to {SHORT.get(ahead['label'], ahead['label'])} in about {ahead['off'] / stw:.0f} s.")

    # 5. her phones: a kind of sound and a side, when there is one, and once when it stops
    was_heard = (u or {}).get("heard", [])
    if heard:
        out.append(("In her phones still: " if [h.rsplit(",", 1)[0] for h in heard] == [h.rsplit(",", 1)[0] for h in was_heard] else "In her phones: ")
                   + "; ".join(heard) + (", over her own motor" if abs(thr) > 0.2 else "") + ".")
    elif was_heard:
        out.append("Her phones have gone quiet.")

    # 6. her place: the thing she can see; her own reckoning of the branch once it has left the window; else as on the surface
    fix = (u or {}).get("fix")
    if "branch" in keep:
        fix = (now, U.BRANCH[0], U.BRANCH[1])
    elif fix and math.hypot(fix[1] - c.x, fix[2] - c.y) <= 150:
        # to its nearest wood, as the window measures it (felt: "2 m on the starboard quarter", then gone and "about 6 m")
        fb = bearing_of(fix[1] - c.x, fix[2] - c.y)
        out.append(f"By her reckoning the branch is about {max(1, round(math.hypot(fix[1] - c.x, fix[2] - c.y) - U.BRANCH_LEN)):.0f} m {rel_side(wrap180(fb - hdg))} ({point(fb)}).")
    else:
        fix = None
        name, pd, pb = nearest_place(c.x, c.y)
        out.append(f"She is under {name}." if pd < 25 else f"{name[0].upper() + name[1:]} is {pd if pd < 100 else round(pd, -1):.0f} m {rel_side(wrap180(pb - hdg))} ({point(pb)}).")
    if win["inside"] and abs(stw) > U.SUB_FRIGHT_SPEED:
        out.append(f"Fish leave a boat that comes at them faster than {U.SUB_FRIGHT_SPEED:g} m/s.")

    mem["under"] = {"t": now, "x": c.x, "y": c.y, "zd": zd, "hdg": hdg, "light": light, "water": water, "lamp": lamp, "see": see, "win": keep, "heard": heard,
                    "sig": sig, "fix": fix, "stirred": stirred, "room": room}
    mem["last"] = {"t": now, "x": c.x, "y": c.y, "hdg": hdg, "stw": stw, "wind": None, "under": None, "draft": None, "where": "under"}
    return out

