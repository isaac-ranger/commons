#!/usr/bin/env python3
"""A PROTOTYPE of the helm view that follows SYMBOLS.md. Not wired into the engine: `sense.look` is what the lake says today.

Why (the human behind this repository): "please look closer
at those projects"; "particularly far-eye has 2 clocks and might be very useful for this if its done well".

What is different from sense.look:
  - two clocks on every row that is not here: `looked <time>` (fix) and `meets you <time> · N turns` (reach)
  - a turn is the pilot's own gap between orders: reach is priced in decisions
  - values stand on grains, so a frame holds still until something crosses one; only the clock row moves by itself
  - changes come first, as Δ rows that say whose doing they were (you / she / lake / another craft)
  - one thing to a row, nearest first, counted; an empty ring says so; trail words say what a value has been doing
  - the day (the slow, clockwork things) is its own row, told ahead of time

`python3 -I frame.py` prints one scene twice, a turn apart, in the old words and the new, for a reader to compare.
A craft with an envelope gets its rows from sense.look unchanged.
"""
import math
import re
import sense as S
import island as ISL
from craft import WEAK_LINK, RHO_A
from world import (ground, in_field, PLACES, FIELD, SEICHE_W, CUT_X, CUT_W, LOCK_Y0, LOCK_Y1, LOCK_W, LOCK_RISE, POUND_Y1, WIND_HOLE, clamp, bearing_of, vec, wrap180, water_kind, point, sky_words, nearest_place, lake_s, where, FLIGHT)
import stairs

NEAR, MID, FAR_EVERY = S.NEAR, S.MID, S.FAR_EVERY
TRAIL_MAX = 300.0


def _in_forest(c):
    try:
        import forest_visit as FV
        return FV.in_forest(c)
    except Exception:
        return False


def sunclock(hour):
    """The sun's time in its own shape, so it can't be read as the lake clock: 13h50."""
    return S.clock(hour).replace(":", "h")


def memory():
    """What the engine would keep per pilot."""
    return {"held": {}, "far": {"t": None, "rows": []}, "turn": None, "spoke": None, "gaps": [], "last": None, "hist": [], "facets": {}}


def spoke(mem, now):
    """Call when the pilot gives an order: measures their turn."""
    if mem["spoke"] is not None and 6.0 < now - mem["spoke"] < 600.0:      # under 6 lake seconds is two commands in one turn, not a turn
        mem["gaps"] = (mem["gaps"] + [min(60.0, max(8.0, now - mem["spoke"]))])[-12:]
        mid = sorted(mem["gaps"])[len(mem["gaps"]) // 2]
        if len(mem["gaps"]) >= 3:
            mem["turn"] = mid if mem["turn"] is None or abs(mid - mem["turn"]) >= 5.0 else mem["turn"]
    mem["spoke"] = now


def sample(w, c, mem):
    """Call about once a lake second: the short memory the trail words read."""
    s = c.s
    mem["hist"].append((w.t, {"tw": s.get("tw", 0.0), "twf": s.get("tw_from", 0.0), "stw": s.get("stw", 0.0), "vario": s.get("vario", 0.0), "z": c.z, "heel": getattr(c, "heel", 0.0), "aw": s.get("aw", 0.0), "pull": c.rope.tension if c.rope else 0.0, "where": c.where}))
    while mem["hist"] and w.t - mem["hist"][0][0] > TRAIL_MAX:
        mem["hist"].pop(0)
    if mem.get("hdg_prev") is not None:
        mem["turned"] = mem.get("turned", 0.0) + wrap180(c.hdg - mem["hdg_prev"])
    mem["hdg_prev"] = c.hdg


def hold(mem, key, v, g, wrap=False):
    """A value stays on its step until it has moved a whole grain from what was last said."""
    h = mem["held"].get(key)
    if h is None or (abs(wrap180(v - h)) if wrap else abs(v - h)) >= g:
        h = round(v / g) * g
        if wrap:
            h %= 360
        mem["held"][key] = h
    return h


def rgrain(d):
    return 10.0 if d < 300 else 50.0 if d < 1000 else 100.0


def rng(mem, key, d):
    return f"{hold(mem, 'r:' + key, d, rgrain(d)):.0f} m"


def ring_of(mem, key, d):
    """The ring a thing is in goes by the range the row says, so a row never contradicts its ring."""
    h = hold(mem, 'r:' + key, d, rgrain(d))
    return "near" if h <= NEAR else "middle" if h <= MID else "far"


def brg(mem, key, b):
    return f"({hold(mem, 'b:' + key, b, 5, wrap=True):.0f})"


def rnd10(v):
    return int(round(v / 10.0) * 10)


def window(sec):
    return f"×{int(sec // 10) * 10}s" if sec < 60 else f"×{int(sec // 60)}min"


LEG = 20.0


def trail(mem, key, kind, now):
    """One closed word, one number, the window watched. kind: 'strength' (m/s), 'direction' (deg), 'level' (m/s).
    The window is how long the word has been true: 20 s legs are read back from now, and the word is the newest leg's,
    carried back for as long as the legs before it say the same."""
    # a trail is one stretch in one medium: the air's samples say nothing of her way on the water
    # (slowing after a landing, 16.5 to 4.4 m/s, once wore "building" because the flight's zeros were in the leg)
    run, here = [], mem["hist"][-1][1].get("where") if mem["hist"] else None
    for t, v in reversed(mem["hist"]):
        if v.get("where") != here:
            break
        run.append((t, v[key]))
    h = run[::-1]
    if len(h) < 8 or h[-1][0] - h[0][0] < LEG:
        return None
    if kind == "direction":
        base = h[-1][1]
        h = [(t, wrap180(v - base)) for t, v in h]
    floor, unit, up, down = {"strength": (1.2, " m/s", "building", "easing"), "way": (0.6, " m/s", "building", "easing"), "direction": (4.0, "°", "veering", "backing"),
                             "level": (0.6, " m/s", "rising", "falling"), "pull": (300.0, " N", "building", "easing"), "angle": (6.0, "°", "going over", "coming up")}[kind]
    legs, end = [], h[-1][0]
    while end - LEG >= h[0][0] - 0.5 and len(legs) < int(TRAIL_MAX / LEG):
        seg = [(t, v) for t, v in h if end - LEG - 0.5 <= t <= end + 0.01]
        if len(seg) < 3:
            break
        rate = (seg[-1][1] - seg[0][1]) / max(1.0, seg[-1][0] - seg[0][0]) * 60.0      # per lake minute
        legs.append((0 if abs(rate) < floor else 1 if rate > 0 else -1, rate))
        end -= LEG
    if not legs:
        return None
    kindnow, n = legs[0][0], 1
    while n < len(legs) and legs[n][0] == kindnow:
        n += 1
    win = window(n * LEG)
    if kindnow == 0:
        return f"steady {win}"
    if n < len(legs) and legs[n][0] == -kindnow:
        return f"was {down if kindnow > 0 else up}, now {up if kindnow > 0 else down} {win}"
    mean = sum(r for _, r in legs[:n]) / n
    word = up if kindnow > 0 else down
    if n >= 2 and abs(legs[0][1]) > 1.6 * abs(legs[1][1]):
        word += ", gathering"
    # a fast change is said by the second, a slow one by the minute (a runaway: "gathering 0.25 m/s/s")
    fast = abs(mean) >= 20 * floor
    rate, per = (abs(mean) / 60.0, "/s") if fast else (abs(mean), "/min")
    num = f"{rate:.0f}" if kind == "pull" or (kind in ("direction", "angle") and not fast) else f"{rate:.1f}" if rate >= 0.1 else f"{rate:.2f}"
    return f"{word} {num}{unit}{per} {win}"


HANDS = (("ease", 4.0), ("reef", 12.0), ("tack", 30.0))     # a sailing dinghy's manoeuvres in lake seconds. First guesses (the tack is from a pilot's log): the yard should measure them


def hands(c, left, what=""):
    """From the Long Eye: price a signal by what you can do before it lands."""
    if not (c.sail and c.where == "water"):
        return ""
    if "shore" in what:
        name, d, _ = nearest_place(c.x, c.y)
        if PLACES[name][2] == "beach" and d < 300:
            return f" · to beach her on {name}: `sheet 90`, which spills the sail right out · `board up`"
    fits, late = [n for n, t in HANDS if t <= left], [n for n, t in HANDS if t > left]
    if not late:
        return ""
    return " · time to " + " or ".join(fits) + ", not to " + " or ".join(late) if fits else " · no time for anything but the helm"


def reach(mem, key, now, dt, verb="meets you", c=None, what=""):
    """The second clock: when this and you meet if neither changes. The clock time holds still between looks; the wait and the
    whole turns left are given beside it so the reader never subtracts. `c` adds what her hands can do in that time."""
    if dt is None or dt <= 0 or dt > 1800:
        return ""
    # the clock time is held on 5 s while the meeting is far; inside 20 s it goes by the second, and it is never said
    # behind the header (once: `at 11:45 · in 5 s` under a header of 11:46)
    at = hold(mem, "m:" + key, now + dt, 5 if dt >= 20 else 1)
    if at < now + 1:
        at = mem["held"]["m:" + key] = math.ceil(now + dt)
    left = max(0.0, at - now)
    wait = f"in {S.mmss(round(left / 5.0) * 5)}" if left >= 60 else f"in {max(5, int(round(left / 5.0) * 5))} s" if left >= 20 else f"in {max(1, int(round(left)))} s"
    # a pilot's gaps shorten as she comes in, so the count ROSE as she closed (on one sail: 260 m off `2 turns`, 210 m off
    # `3 turns`). Once a meeting is inside five turns its row keeps the turn it was first counted in, until it is far off again
    turn = mem["turn"]
    if turn:
        kept = mem["held"].get("t:" + key)
        if kept and left <= 6 * kept:
            turn = kept
        elif left <= 5 * turn:
            mem["held"]["t:" + key] = turn
        else:
            mem["held"].pop("t:" + key, None)
    turns = "" if not turn else f" · {int(left // turn)} turn{'s' if int(left // turn) != 1 else ''}" if left >= turn else " · inside this turn"
    skew = {"building": " · sooner while her way builds", "easing": " · later while her way eases"}.get(mem.get("way_word") or "", "") if verb in ("meets you", "there") else ""
    return f" · {verb} {S.mmss(at)} · {wait}{turns}{skew}" + (hands(c, left, what) if c is not None else "")


def cpa(c, ox, oy, ovx, ovy):
    """Closest point of approach of something moving at (ovx, ovy): (seconds until, distance then), or None if opening."""
    rx, ry, vx, vy = ox - c.x, oy - c.y, ovx - c.vx, ovy - c.vy
    v2 = vx * vx + vy * vy
    if v2 < 0.04:
        return None
    t = -(rx * vx + ry * vy) / v2
    if t <= 1.0:
        return None
    return t, math.hypot(rx + vx * t, ry + vy * t)


def clear_side(w, c):
    """If something lies ahead, look 40 degrees either side of the track and say which is clear."""
    cog = c.s.get("cog", c.hdg)
    what = "between the trunks" if _in_forest(c) else "water"
    far_ok = 35 if _in_forest(c) else 240
    out = []
    for name, off in (("port", -40.0), ("starboard", 40.0)):
        keep = (c.s.get("cog"), c.hdg)
        c.s["cog"], c.hdg = (cog + off) % 360, (c.hdg + off) % 360
        try:
            hz = S.ahead(w, c)
        finally:
            c.s["cog"], c.hdg = keep
        if hz is None or hz[1] > far_ok:
            out.append(f"{name}, toward {(cog + off) % 360 // 5 * 5:.0f}")
    return (f" · clear {what} to " + " and to ".join(out)) if out else " · NOT CLEAR 40 either side"


def clearance(w, c):
    """For a craft in the air: the ground ahead on this track that she will pass closest over in the next minute, and by how much, if she
    holds this track and this rate. (On one flight I crossed the Brow's top fifteen metres over the rock on `ahead: clear`, and the
    voice gave me three seconds' warning.) Returns (metres clear, seconds, metres off, x) or None when there is 60 m or more to spare."""
    sog = c.s.get("sog", 0.0)
    if c.where != "air" or sog < 3:
        return None
    ux, uy = math.sin(math.radians(c.s.get("cog", c.hdg))), math.cos(math.radians(c.s.get("cog", c.hdg)))
    vz = c.s.get("vario", 0.0) if c.wing else c.vz
    best = None
    for t in range(2, 62, 2):
        x, y = c.x + ux * sog * t, c.y + uy * sog * t
        g = ground(x, y)
        if g < 8:
            continue
        cl = c.z + vz * t - g
        if best is None or cl < best[0]:
            best = (cl, float(t), sog * t, x)
    return best if best and best[0] < 60 else None


def touchdown(w, c):
    """Where a descending wing meets the surface if she holds this track and this rate, what the surface is there, and how much of it lies
    beyond along her track. ("With these controls held, where do the floats touch, and is that water or grass?
    How much usable water remains beyond that point for slowing down?") Returns (seconds, metres ahead, kind, metres beyond, x, y) or None."""
    s = c.s
    vz, sog = s.get("vario", 0.0), s.get("sog", 0.0)
    if c.where != "air" or vz > -0.25 or sog < 3 or s.get("agl", 0) > 400:
        return None
    ux, uy = math.sin(math.radians(s.get("cog", c.hdg))), math.cos(math.radians(s.get("cog", c.hdg)))
    t = 0.0
    while t < 400:
        t += 0.5
        x, y = c.x + ux * sog * t, c.y + uy * sog * t
        surf = 0.0 if water_kind(x, y) else ground(x, y)
        if c.z + vz * t <= surf + 1.0:
            break
    else:
        return None
    wk = water_kind(x, y)
    kind = "water" if wk == "lake" else "the Cut" if wk else "field" if in_field(x, y) else "land"
    beyond, bx, by = 0.0, x, y
    while beyond < 2000:
        bx, by = bx + ux * 10, by + uy * 10
        if (kind == "water" and water_kind(bx, by) != "lake") or (kind == "field" and not in_field(bx, by)) or kind in ("land", "the Cut"):
            break
        beyond += 10
    return t, sog * t, kind, beyond, x, y


RUN_A = {"floats": 1.05, "wheels": 0.45, "braked": 3.5}       # m/s2 she slows at once down, measured in the engine (Little Lever on the water; the Waymark on the grass, brakes off and full)


def wind_at(w, x, y, z):
    u, v, _, _ = w.air.wind(x, y, z)
    return math.hypot(u, v), (bearing_of(u, v) + 180.0) % 360.0


def deltas(w, c, mem, fac):
    """Δ rows: what is different from the last look, and whose doing it was."""
    out, last, now = [], mem["last"], w.t
    if not last:
        return out
    dt = now - last["t"]
    dx, dy = c.x - last["x"], c.y - last["y"]
    made = math.hypot(dx, dy)
    tape = []
    if made >= 10:
        tape.append(f"{S.rnd(made)} m made good toward {point(bearing_of(dx, dy))}")
    turn = mem.get("turned") if mem.get("turned") is not None else wrap180(c.hdg - last["hdg"])
    if abs(turn) >= 10 and c.where != "air":
        tape.append(f"turned {abs(turn):.0f} to {'starboard' if turn > 0 else 'port'}")
    if abs(c.z - last["z"]) >= 5:
        tape.append(f"height {last['z']:.0f} → {c.z:.0f} m")
    out.append(f"Δ you · since your last look {S.mmss(last['t'])}, {dt:.0f} s: " + (" · ".join(tape) if tape else "lying where you were"))
    # the wind: did it change, or did you go somewhere it was already different?
    zw = max(c.z, 5.0) if c.where == "air" else 6.0
    sp_new, fr_new = wind_at(w, c.x, c.y, zw)
    sp_old_now, fr_old_now = wind_at(w, last["x"], last["y"], last["zw"])
    # the figures said are the helm's own (the same instrument as the wind row: there were once two instruments in one frame);
    # wind_at() is only used to tell whether the wind changed or she went somewhere it was already different
    t0, t1, f0, f1 = last["tws"], c.s.get("tw", sp_new), last["twfs"], c.s.get("tw_from", fr_new)
    dsp, dfr = t1 - t0, wrap180(f1 - f0)
    if abs(dsp) >= 1.0 or (abs(dfr) >= 15 and t1 > 1.0):
        world = abs(sp_old_now - last["tw"]) + abs(wrap180(fr_old_now - last["twf"])) / 15.0
        ego = abs(sp_new - sp_old_now) + abs(wrap180(fr_new - fr_old_now)) / 15.0
        what = []
        if abs(dsp) >= 1.0:
            what.append(f"{'fresher' if dsp > 0 else 'lighter'}, {t0:.1f} → {t1:.1f} m/s")
        if abs(dfr) >= 15 and t1 > 1.0:
            side = wrap180(f0 - c.hdg)                 # what the shift means for the boat she is in (kept from the first words: "that clause was the picture")
            eff = "" if not (c.sail and c.where == "water") or abs(side) >= 100 else ": a header, it comes more on the nose" if (dfr > 0) == (side < 0) else ": a lift, it frees you"
            what.append(f"{'veered' if dfr > 0 else 'backed'} {abs(dfr):.0f} to {point(f1)} ({round(f1 / 5.0) * 5 % 360:.0f}){eff}")
        if ego > world:
            flat = made > 200 and abs(c.z - last["z"]) < 30
            where = f"{'flown' if flat else 'sunk' if c.z < last['z'] - 5 else 'climbed' if c.z > last['z'] + 5 else 'come'} into different air" if c.where == "air" else "sailed into different wind"
            out.append(f"Δ you · you have {where}: " + " · ".join(what) + " · where you were, it is as it was")
        else:
            out.append("Δ lake · the wind has changed where you are: " + " · ".join(what))
    if last["where"] != c.where:
        words = {"water": "on the water", "air": "in the air", "ground": "on the ground", "capsized": "CAPSIZED", "aground": "AGROUND", "ditched": "DITCHED, afloat on her wings", "bent": "DOWN AND BENT"}
        out.append(f"Δ she · {words.get(last['where'], last['where'])} → {words.get(c.where, c.where)}")
    if c.where == "water":
        stw, aw = c.s.get("stw", 0.0), c.s.get("aw", 0.0)
        if last["where"] == "water" and abs(stw - last["stw"]) >= max(1.0, 0.3 * last["stw"]):      # a landing is not her way building from nothing
            tw_word = (fac.get("her way") or ("",))[0] or ""
            out.append(f"Δ {'you' if (mem.get('ordered_at') or -1) >= last['t'] else 'she'} · way {last['stw']:.1f} → {stw:.1f} m/s" + (" · still building" if tw_word == "building" else " · still easing" if tw_word == "easing" else ""))
        if last["where"] == "water" and "aw" in c.s and abs(aw - last["aw"]) >= 1.5 and abs(sp_new - last["tw"]) < 1.0:      # not across a grounding: the Plumb was told 1.9 → 0.0 beside a wind row of 2.0
            out.append(f"Δ she · the wind over the deck {last['aw']:.1f} → {aw:.1f} m/s · her own speed's doing, the lake's is as it was")
    was = mem["facets"]
    for key, (word, label, who, *pos) in fac.items():
        old = was.get(key)
        if old is None:
            if key.startswith(("cell", "craft:")) and word in ("near", "middle", "inside"):
                out.append(f"Δ {who if key.startswith('craft:') else 'lake'} · {label} {'has come into sight' if key.startswith('craft:') else 'has formed'}, {word}".replace("· the dark patch", "· a dark patch").replace("· the glassy patch", "· a glassy patch"))
        elif old[0] != word and word is not None and old[0] is not None:
            if word in ("near", "middle", "far", "inside"):
                if key.startswith("place:") and c.s.get("sog", 0) > 8:
                    continue
                ring = {"inside": "around you", "middle": "in the middle distance"}.get(word, word)
                if pos and len(old) > 3:
                    # two moving craft: nobody's doing alone. Say how far each went
                    hx, hy = pos[0][0] - old[3][0], pos[0][1] - old[3][1]
                    hers = f"she made {S.rnd(math.hypot(hx, hy))} m toward {point(bearing_of(hx, hy))}" if math.hypot(hx, hy) >= 5 else "she lay still"
                    yours = f"you {S.rnd(made)} m toward {point(bearing_of(dx, dy))}" if made >= 5 else "you lay still"
                    out.append(f"Δ {label} and you · now {ring}, was {old[0]} · {hers}, {yours}")
                else:
                    out.append(f"Δ {who} · " + ("" if who == label else f"{label} is ") + f"now {ring}, was {old[0]}")
            else:
                out.append(f"Δ {who} · {label}: {old[0]} → {word}")
    for key, (word, label, who, *_) in was.items():
        if key not in fac and key.startswith("cell") and word in ("near", "middle", "inside"):
            out.append(f"Δ lake · {label} has died away")
        elif key not in fac and key.startswith("craft:"):
            # a craft that was in a ring and is in none: she went ashore, or under (found from the Plumb: Little Lever
            # simply stopped being there)
            wh = (mem.get("afloat") or {}).get(label)
            out.append(f"Δ {label} · " + ("has gone under the water" if wh == "under" else "is off the lake: ashore" if wh is None else "no longer in sight"))
    return out


def day_row(w, mem):
    """The slow, clockwork things, told ahead of time. All MODELED: the sun and the lake's own swing."""
    bits, h = [], w.hour
    if 8.0 <= h < 13.5:
        bits.append("its sea wind is building, full about sun 14h00")
    elif h < 14.5 and h >= 13.5:
        bits.append("its sea wind is at its full, easing from about sun 14h30")
    elif h < 20.0 and h >= 14.5:
        bits.append("its sea wind is easing, gone about sun 20h00")
    else:
        bits.append("no sea wind: a light land wind by night, the sea wind returns about sun 08h00")
    lean, rate = w.water.S, w.water.V
    gd, gs = w.air.gradient()
    ux, _ = vec(gd + 180, gs)
    off = lean - 0.0020 * ux * abs(gs)                 # how far she is from where this wind would hold her
    swing = math.hypot(off, rate / SEICHE_W)
    lean_w = f"{hold(mem, 'lean', lean * 100, 2):+.0f} cm at the east end"
    if swing >= 0.04:
        # a forecast only when the swing is bigger than the wind's own wobble pushing it about
        th = math.atan2(off * SEICHE_W, rate)
        at = hold(mem, "m:seiche", w.t + ((math.pi / 2 - th) % math.pi) / SEICHE_W, 30)
        bits.append(f"the lake is {'piling up' if rate > 0 else 'draining back'} · {lean_w} · turns about {S.mmss(at)}")
    else:
        bits.append(f"the lake's swing is small · {lean_w}")
    return "the day: " + " · ".join(bits)


def canal_row(w, c, mem, k, now):
    """Tight water ("two scalars for a space I couldn't draw"). Every width beside her own, and the room
    each side; in the winding hole, where her bow and her stern each are against the bank."""
    s, h, lk = c.s, c.hull or {"length": 0.0, "beam": 0.0}, w.water.lock
    L, bm, off = h["length"], h["beam"], c.x - CUT_X
    g = lambda key, v: hold(mem, "canal:" + key, v, 0.2)
    deep = f" · {s.get('depth', 1.4):.1f} m deep, she draws {c.draft():.1f}"
    hole = math.hypot(c.x - WIND_HOLE[0], c.y - WIND_HOLE[1]) <= WIND_HOLE[2] and c.y > POUND_Y1 - WIND_HOLE[2]
    if k == "chamber":
        return (f"water: the lock chamber · {LOCK_W:g} m wide, she is {bm:.1f}: {max(0.0, (LOCK_W - bm) / 2):.1f} m each side · level {hold(mem, 'lk', lk.level, 0.2):.1f} of {LOCK_RISE:g} m · {lk.words()}"
                + (" · she is drawn toward the top gates while it fills" if lk.paddle == "fill" else ""))
    if hole:
        ux, uy = math.sin(math.radians(c.hdg)), math.cos(math.radians(c.hdg))

        def room(px, py):
            r = WIND_HOLE[2] - math.hypot(px - WIND_HOLE[0], py - WIND_HOLE[1])
            return max(r, CUT_W / 2 - abs(px - CUT_X)) if py <= POUND_Y1 else r
        bow, stern = room(c.x + ux * L / 2, c.y + uy * L / 2), room(c.x - ux * L / 2, c.y - uy * L / 2)
        mb = bearing_of(CUT_X - c.x, (POUND_Y1 - WIND_HOLE[2]) - c.y)
        return (f"water: the winding hole · {2 * WIND_HOLE[2]:g} m across, she is {L:g} long · her bow " + ("ON THE BANK" if bow <= 0.1 else f"{g('bow', bow):.1f} m off the bank")
                + " · her stern " + ("ON THE BANK" if stern <= 0.1 else f"{g('stern', stern):.1f} m off the bank")
                + f" · the pound's mouth {S.rel(wrap180(mb - c.hdg))} {brg(mem, 'mouth', mb)}, {CUT_W:g} m wide" + deep)
    east, west = CUT_W / 2 - off - bm / 2, CUT_W / 2 + off - bm / 2
    row = (f"water: {'the Cut' if k == 'cut' else 'the upper pound'} · {CUT_W:g} m wide, she is {bm:.1f} · " + ("ON THE EAST BANK" if east <= 0.1 else f"{g('e', east):.1f} m of water to the east bank")
           + " · " + ("ON THE WEST BANK" if west <= 0.1 else f"{g('w', west):.1f} m to the west") + (" · WASH on the bank: she is dragging the canal with her, ease off" if s.get("canal_wash") else "") + deep)
    dl = LOCK_Y0 - c.y if c.y < LOCK_Y0 else c.y - LOCK_Y1
    toward = abs(wrap180((0 if c.y < LOCK_Y0 else 180) - c.hdg)) < 90
    if dl < 300:
        sog = s.get("sog", 0.0)
        row += (f" · the lock {rng(mem, 'lock', dl)} {'ahead' if toward else 'astern'}, {LOCK_W:g} m wide: {lk.words()}" + (reach(mem, "lock", now, dl / sog, "at its gates") if toward and sog > 0.2 else ""))
        if toward:
            # the gate's own line, so nobody subtracts two bank distances near the lock
            spare = (LOCK_W - bm) / 2
            row += (" · she is on the gate's line" if abs(off) < 0.1 else f" · she is {g('gate', abs(off)):.1f} m {'east' if off > 0 else 'west'} of the gate's line") + f", with {spare:.1f} m to spare each side in it"
    if k == "pound":
        dh = (POUND_Y1 - WIND_HOLE[2]) - c.y
        if 0 < dh < 300:
            row += f" · the winding hole {rng(mem, 'hole', dh)} {'ahead' if abs(wrap180(0 - c.hdg)) < 90 else 'astern'}, {2 * WIND_HOLE[2]:g} m across"
    return row


def run_out(c, mem, s, tw, twf):
    """A pilot once spilled the sail 130 m short of the beach because nothing said how far the dinghy carries. The twin of
    the floatplane's touch row: with the sail spilled, about so far and so long. MODELED, from her own water drag."""
    stw = s.get("stw", 0.0)
    if not (c.sail and c.where == "water" and stw >= 1.0) or c.wing or (c.c.get("throttle") or 0) > 0:
        return ""
    head = tw * math.cos(math.radians(wrap180(twf - c.hdg)))
    d, t = c.carry(stw, head, bool(s.get("canal")))
    return f" · MODELED·sail spilled she carries about {hold(mem, 'carry', d, 5 if d < 60 else 10):.0f} m, {hold(mem, 'carry_t', t, 5):.0f} s"


def self_rows(w, c, mem, fac):
    s, out, now = c.s, [], w.t
    tw, twf = s.get("tw", 0.0), s.get("tw_from", 0.0)
    if c.where == "air" and c.wing:
        hg = 2 if s.get("agl", 0) < 80 else 5 if s.get("agl", 0) < 250 else 10     # on a 10 m step the row once said 15 at 13 m over the water
        out.append(f"height: {hold(mem, 'z', c.z, hg):.0f} m · {hold(mem, 'agl', s.get('agl', 0), hg):.0f} m over the {'water' if s.get('over') != 'land' else 'ground'}"
                   f" · airspeed {hold(mem, 'ias', s.get('ias', 0), 1):.0f} m/s, stall {c.v_stall(s.get('n', 1)):.0f} · heading {hold(mem, 'hdg', c.hdg, 5, True):.0f} · bank {hold(mem, 'bank', abs(c.bank), 5):.0f} {'left' if c.bank < -2 else 'right' if c.bank > 2 else 'level'}")
        va, au, tip = hold(mem, "vario", s.get("vario", 0), 0.3), hold(mem, "air_up", s.get("air_up", 0), 0.3), s.get("tip", 0)
        tr = trail(mem, "vario", "level", now)
        if tr:
            sinking = s.get("vario", 0) < 0
            up = "climb" if c.engines and s.get("thr", 0) > 0.1 else "lift"      # a climb under power is hers, not the air's (a positive climb once wore "vario falling")
            for a, b in (("was rising, now falling", "her sink eased, now deepens" if sinking else f"her {up} built, now fades"), ("was falling, now rising", "her sink deepened, now eases" if sinking else f"her {up} faded, now builds"),
                         ("rising", "sink easing" if sinking else f"{up} building"), ("falling", "sink deepening" if sinking else f"{up} fading")):
                if tr.startswith(a):
                    tr = b + tr[len(a):]
                    break
        fac["her vario"] = (tr.split(" ×")[0].rsplit(" ", 2)[0] if tr and not tr.startswith(("steady", "her ")) else (tr.split(" ×")[0] if tr else tr), "she")
        out.append(f"air: vario {va:+.1f} m/s" + (f" · {tr}" if tr else "") + (f" · the air itself {'rising' if au > 0 else 'sinking'} {au:+.1f}" if abs(au) > 0.15 else " · the air itself still")
                   + (f" · better air to your {'left' if tip > 0 else 'right'}" if abs(tip) > 0.25 else "") + (" · ROUGH" if s.get("rough", 0) > 0.3 else ""))
        out.append(f"wind: here from {point(twf)} {brg(mem, 'twf', twf)} {hold(mem, 'tw', tw, 0.5):.1f} m/s · over the ground {hold(mem, 'sog', s.get('sog', 0), 1):.0f} m/s toward {hold(mem, 'cog', s.get('cog', 0), 5, True):.0f}"
                   + "".join(f" · {e['name']} {s.get('thr', c.c['throttle']) * 100:.0f}%" for e in c.engines) + (f" · brakes {c.c['brakes'] * 100:.0f}%" if c.wing.get("brakes") and c.c["brakes"] else ""))
        if c.rope:
            o = c.rope.other(c)
            rd, rb, rr = S.from_me(c, o.x, o.y)
            tp = trail(mem, "pull", "pull", now)
            fac["the rope"] = (c.rope.state, "lake")
            out.append(f"rope: {c.rope.state} · {hold(mem, 'pull', c.rope.tension, 100):.0f} N of the {WEAK_LINK:.0f} the weak link holds" + (f" · {tp}" if tp and not tp.startswith("steady") else "")
                       + f" · {o.name} {rng(mem, 'rope', rd)} {rr} {brg(mem, 'rope', rb)}" + (f" · {abs(o.z - c.z):.0f} m {'above' if o.z > c.z else 'below'} you" if abs(o.z - c.z) > 3 else ""))
        d, spare = S.field_reach(w, c)
        wheels, floats = "wheels" in c.parts, bool(c.hull) and c.hull["form"] != "fuselage"
        td = touchdown(w, c)
        if td:
            t_td, ahead_m, kind, beyond, tx, ty = td
            gs = s.get("sog", 0.0)
            run = gs * gs / (2 * (RUN_A["floats"] if kind == "water" else RUN_A["wheels"] + (RUN_A["braked"] - RUN_A["wheels"]) * (c.c["brakes"] if c.wing.get("brakes") else 0.0)))
            if kind == "water":
                row = (f"her floats touch the water {rng(mem, 'td', ahead_m)} ahead" if floats else f"she goes INTO THE WATER {rng(mem, 'td', ahead_m)} ahead")
                if floats:
                    row += f" · she then runs about {hold(mem, 'run', run, 10):.0f} m before she stops · {hold(mem, 'beyond', beyond, 10):.0f} m of water beyond the touch" + (" · THE SHORE COMES FIRST" if beyond < run else "")
            elif kind == "field" and wheels:
                row = (f"her wheel touches the Long Field {rng(mem, 'td', ahead_m)} ahead · she then runs about {hold(mem, 'run', run, 10):.0f} m at this brake · {hold(mem, 'beyond', beyond, 10):.0f} m of grass beyond the touch"
                       + (" · THE FIELD ENDS FIRST" if beyond < run else ""))
            else:
                row = f"she comes down ON {'THE CUT' if kind == 'the Cut' else 'LAND'}, {S.place_words(tx, ty)}, {rng(mem, 'td', ahead_m)} ahead" + ("" if wheels and kind == "land" else ": nothing there she can land on")
            out.append("touch: MODELED·held like this " + row + reach(mem, "td", now, t_td, "at"))
        if wheels and (not c.engines or s.get("thr", 0) < 0.05):
            out.append("field: " + S.field_words(c, d).replace("the Long Field: ", "") + (f" · MODELED·within glide, {hold(mem, 'spare', spare, 10):.0f} m in hand" if spare > 0 else f" · MODELED·OUT OF GLIDE by {hold(mem, 'spare', -spare, 10):.0f} m"))
            fx, fy = (FIELD[0] + FIELD[1]) / 2.0, clamp(c.y, FIELD[2], FIELD[3])
            fb, sog = bearing_of(fx - c.x, fy - c.y), s.get("sog", 0.0)
            if d > 30 and sog > 3 and abs(wrap180(fb - s.get("cog", c.hdg))) < 50:
                out[-1] += reach(mem, "field", now, d / sog, "over it")
            cxf = (FIELD[0] + FIELD[1]) / 2.0
            if abs(c.x - cxf) < 400 and FIELD[2] - 300 < c.y < FIELD[3] + 300 and sog > 3:
                vxg = sog * math.sin(math.radians(s.get("cog", c.hdg)))
                toward = (vxg < 0) == (c.x > cxf)
                if abs(vxg) >= 1.5:
                    out[-1] += f" · {'closing' if toward else 'LEAVING'} its centreline at {hold(mem, 'xtrack', abs(vxg), 1):.0f} m/s"
            ap = S.aim(c)
            if ap:
                m = re.match(r"aiming point: held like this she touches down in about (\d+) s, (.*)", ap[0])
                out.append(f"aim: MODELED·held like this she touches down {m.group(2)}" + reach(mem, "aim", now, float(m.group(1)), "at"))
                fac["her aiming point"] = ("on the field" if ap[1] else "OFF the field", "she")
        if s.get("agl", 0) < 350:
            # what each way of losing height costs her, said while there is still height to plan with (two pilots each ran out
            # of plan on final; in one's words, "I was planning the approach while she was already flying it")
            G_, v = 9.81, max(s.get("ias", 0.0), 1.1 * c.v_stall())
            W_ = c.mass * G_
            clean = c.drag(v, 1.0, 0.0) * v / W_
            bits = [f"{'power off' if c.engines else 'clean'} she comes down 1 m in {hold(mem, 'gl0', v / max(clean, 0.05), 2):.0f}"]
            if c.wing.get("brakes"):
                full = c.drag(v, 1.0, 1.0) * v / W_
                bits.append(f"brakes full, 1 m in {hold(mem, 'gl1', v / max(full, 0.05), 1):.0f}")
            circ_t = 2 * math.pi * v / (G_ * math.tan(math.radians(30)))
            circ = c.drag(v, 1.0 / math.cos(math.radians(30)), 0.0) * v / W_ * circ_t
            across = 2 * v * v / (G_ * math.tan(math.radians(30)))
            bits.append(f"a full circle loses about {hold(mem, 'circ', circ, 5):.0f} m, takes {hold(mem, 'circt', circ_t, 2):.0f} s, is {rnd10(across)} m across"
                        + (f", and the wind carries it {rnd10(tw * circ_t)} m toward {point(twf + 180)}" if tw * circ_t >= 20 else ""))
            if not c.wing.get("brakes"):
                bits.append("she has no brakes: her ways down are " + ("power off, speed, and turning" if c.engines else "speed and turning"))
            if wheels and (not c.engines or s.get("thr", 0) < 0.05) and spare > 0 and d < 3000:
                strip = (FIELD[3] - FIELD[2]) * 0.6
                need = strip / max(v / max((c.drag(v, 1.0, 1.0) if c.wing.get("brakes") else c.drag(v, 1.0, 0.0)) * v / W_, 0.05), 1.0)
                bits.insert(0, f"you arrive over the field with about {hold(mem, 'spare', spare, 10):.0f} m · a landing down its length uses about {hold(mem, 'need', need, 5):.0f}")
            out.append("losing height: MODELED·" + " · ".join(bits))
        return out
    if c.where in ("ditched", "bent"):
        return ["she is going nowhere by herself: `recover` has her fetched home, whole for the next launch"]
    aw, awa = s.get("aw", tw), s.get("awa", wrap180(twf - c.hdg))
    tr = trail(mem, "tw", "strength", now)
    td = trail(mem, "twf", "direction", now) if tw > 1.0 else None
    fac["the wind just now, its strength"], fac["the wind just now, its direction"] = (tr, "lake"), (td, "lake")
    haw, htw = hold(mem, 'aw', aw, 0.5), hold(mem, 'tw', tw, 0.5)
    # a number beside its own yardstick (the lines a pilot read at once carried one; the bare magnitudes were misread)
    lim = c.stands() if c.sail and c.where == "water" else None
    own = f" of the {lim:.1f} she stands" if lim and haw >= 0.5 * lim else ""
    fac["wind over the deck"] = (("OVER what she stands" if lim and haw > lim else None), "she")
    out.append(("wind: none to speak of" if aw < 0.6 else f"wind: {S.rel(awa)} · {haw:.1f} m/s {'over the deck' if c.where != 'ground' else 'over her'}{own} · the lake's {point(twf)} {brg(mem, 'twf', twf)} {htw:.1f} m/s")
               + (f" · its strength {tr}" if tr and aw >= 0.6 else "") + (f" · its direction {td}" if td and aw >= 0.6 else ""))
    if c.sail and c.where == "water":
        words = {"luffing": "LUFFING", "drawing": "drawing well", "stalled": "STALLED", "pushing": "square and pushing", None: "slack"}[s.get("drawing")]
        th = trail(mem, "heel", "angle", now)
        rowing = c.c["throttle"] > 0.1 and any(e["medium"] == "water" for e in c.engines)
        fac["her heel"] = (th, "she")
        fac["her sail"] = (None if rowing else words, "you" if (mem.get("ordered_at") or -1) >= (mem["last"] or {"t": 1e18})["t"] else "she")
        if rowing:
            words = "not in use, she is under oars"
        out.append(f"sail: sheet {hold(mem, 'sheet', s.get('sheet', 0), 2):.0f}{', her crew trims it' if c.c['sheet'] == 'trim' else ''} · {words}" + (f" · reef {c.c['reef']}" if c.c["reef"] else "")
                   + f" · {'HEEL' if c.heel >= 35 else 'heel'} {(0 if c.heel < 1.5 else hold(mem, 'heel', c.heel, 3)):.0f} to {'port' if c.heel_side < 0 else 'starboard'}, 55 puts her over" + (f" · {th}" if th and not th.startswith("steady") else "") + (f" · hiked {c.c['hike'] * 100:.0f}%" if c.crew else ""))
    st, h = c.c["steer"], abs(s.get("helm", 0))
    order = "by hand" if st is None else f"holding {st[1]:.0f}" if st[0] == "hdg" else f"holding the wind {abs(st[1]):.0f} off the {'starboard' if st[1] > 0 else 'port'} bow"
    if st is not None and st[0] == "hdg" and c.where in ("water", "aground"):
        # the order and where she actually points, when they differ ("holding 352" against a heading of 345 for 40 s)
        miss = wrap180(c.hdg - st[1])
        if abs(miss) >= 5:
            order += f" · she lies {hold(mem, 'miss', abs(miss), 5):.0f} to {'starboard' if miss > 0 else 'port'} of it" + (", her helm hard over" if h >= 0.95 else "")
    if s.get("across"):
        order += " · ACROSS THE CHANNEL: her bow and her stern are both on the banks"
    out.append(f"helm: {'light' if h < 0.25 else 'firm' if h < 0.6 else 'heavy' if h < 0.95 else 'hard over'} · {order}" + (" · gathering way before she will tack" if s.get("gather") else "")
               + ("" if s.get("steerage", True) or c.where == "ground" else " · NO STEERAGE") + "".join(f" · {e['name']} {c.c['throttle'] * 100:+.0f}%" for e in c.engines if c.c["throttle"]))
    if c.where == "ground":
        sog = s.get("sog", 0.0)
        out.append(("grass: she sits still" + (", one wing down" if c.wing else "") if sog < 0.3 else f"grass: rolling {hold(mem, 'sog', sog, 0.5):.1f} m/s along {hold(mem, 'hdg', c.hdg, 5, True):.0f}")
                   + f" · brakes {'on' if c.c['brakes'] > 0.1 else 'off'}" + (f" · {hold(mem, 'lf', s.get('lift_frac', 0) * 100, 10):.0f}% of her weight on the wing" if c.wing and s.get("lift_frac", 0) > 0.15 else ""))
    else:
        ts = trail(mem, "stw", "way", now)
        fac["her way"] = (ts, "she")
        cu, cv = s.get("cur", (0, 0))
        cs = math.hypot(cu, cv)
        # under half a metre a second the row reads to the hundredth: a creep over the fish is 0.1 m/s, and on the old grain a
        # boat making 0.29 was "stopped" beside a held "0.4 through the water" (from the Lantern)
        v, g = s.get("stw", 0), s.get("sog", 0)
        way = f"{hold(mem, 'stw', v, 0.2):.1f}" if abs(v) >= 0.5 else f"{hold(mem, 'stw', v, 0.03):.2f}"
        med = "mist" if _in_forest(c) else "water"
        out.append(f"way: {way} m/s through the {med} heading {hold(mem, 'hdg', c.hdg, 5, True):.0f}" + (f" · {ts}" if ts else "")
                   + (f" · {hold(mem, 'ratio', s.get('stw', 0) / tw, 0.1):.1f} of the lake's wind" if c.sail and tw > 1.0 and s.get("stw", 0) >= 0.8 * tw else "")
                   + (" · over the ground: stopped" if g < 0.02 else f" · over the ground {hold(mem, 'sog', g, 0.03):.2f} m/s toward {hold(mem, 'cog', s.get('cog', c.hdg), 5, True):.0f}" if g < 0.5 else f" · over the ground {hold(mem, 'sog', g, 0.2):.1f} m/s toward {hold(mem, 'cog', s.get('cog', c.hdg), 5, True):.0f}") + (" · PLANING" if s.get("plane") else "")
                   + run_out(c, mem, s, tw, twf))
    if c.wing and c.where in ("water", "ground"):
        # a wing still on the surface: how near she is to flying, each number beside what it has to reach ("the wing carrying 55%
        # worked for me: I could picture how much was still on the floats")
        # she leaves when the wing carries all of her AND she is 8% over the stall: the yardstick is the greater of the two (one pilot read
        # "22 m/s of air; unsticks at 21" with the wing still carrying 80%: the first figure alone was a wrong yardstick)
        full_lift = math.sqrt(c.mass * 9.81 / (0.5 * RHO_A * c.wing["area"] * 1.1))
        on_air, fly, lf = max(0.0, aw * math.cos(math.radians(awa))), max(1.08 * c.v_stall(), full_lift), s.get("lift_frac", 0.0)
        out.append(f"wing: {hold(mem, 'onair', on_air, 1):.0f} m/s of air on her, she unsticks at {fly:.0f}" + (f" · the wing carries {hold(mem, 'lf', lf * 100, 5):.0f}% of her, the {'floats' if c.where == 'water' else 'wheels'} the rest" if lf > 0.05 else "")
                   + ("" if (c.c["speed"] or 0) >= c.v_stall() else f" · she will not leave the {'water' if c.where == 'water' else 'grass'} until you order a `speed` of {c.v_stall():.0f} or more"))
    if c.rope:
        o = c.rope.other(c)
        d, b, r = S.from_me(c, o.x, o.y)
        tp = trail(mem, "pull", "pull", now)
        fac["the rope"] = (c.rope.state, "lake")
        out.append(f"rope: {c.rope.state} · {hold(mem, 'pull', c.rope.tension, 100):.0f} N of the {WEAK_LINK:.0f} the weak link holds" + (f" · {tp}" if tp and not tp.startswith("steady") else "")
                   + f" · {o.name} {rng(mem, 'rope', d)} {r} {brg(mem, 'rope', b)}" + (f" · {abs(o.z - c.z):.0f} m {'above' if o.z > c.z else 'below'} you" if abs(o.z - c.z) > 3 else ""))
    k = water_kind(c.x, c.y)
    if _in_forest(c):
        try:
            import forest_visit as FV
            out.append(FV.water_words(w, c))
            out.extend(FV.afloat_senses(w, c))
        except Exception:
            out.append("mist: over the pine needles")
    elif k == "lake":
        _, _, word = w.water.waves(c.x, c.y)
        if word == "glassy" and tw >= 0.5:              # no waves is not no ripples: one word for the surface in both views (once
            word = "rippled"                           # the helm said glassy where `over` said rippled). 0.5 is `under.LID`'s line
        dp, trn = s.get("depth", 0), w.water.trend(c.x)
        out.append(f"water: {word} · {hold(mem, 'depth', dp, 1.0 if dp >= 3 else 0.1):.{0 if dp >= 3 else 1}f} m deep" + (f", she draws {c.draft():.1f}" if dp < 5 else "") + (f" · her anchor holds to {c.parts['anchor']['scope']:g} m" + (", too deep here" if dp > c.parts['anchor']['scope'] else "") if "anchor" in c.parts and dp >= 3 else "") + f" · level {hold(mem, 'level', w.water.level(c.x, c.y) * 100, 2):+.0f} cm, {'rising' if trn > 0.4 else 'falling' if trn < -0.4 else 'at the turn'}"
                   + (f" · the water is moving {point(bearing_of(cu, cv))} {hold(mem, 'cur', cs, 0.05):.2f} m/s" if cs > 0.07 else ""))
    elif k:
        # each canal has its own sentences: the Cut's are canal_row's, the Flight's are stairs.py's. A fault in the Flight's
        # costs her that row and no other, and a boat in the Cut never asks the Flight anything here
        if where(c.x, c.y)[1] is FLIGHT:
            out.append(stairs.quietly(w, "her helm row", stairs.ROW_LOST, lambda: stairs.row(w, c, mem, hold, rng, S.rel, brg)))
            view = stairs.quietly(w, "the view from the pound", None, lambda: stairs.view_row(w, c))     # on the summit pound: what the climb is for
            if view:
                out.append(view)
        else:
            out.append(canal_row(w, c, mem, k, now))
    return out


def ring_rows(w, c, crafts, mem):
    """Everything that is not here: (distance, row, ring). Near and middle are this instant; reach is worked out."""
    if _in_forest(c):
        try:
            import forest_visit as FV
            return [(d, msg, "near", key, key[6:] if key.startswith("craft:") else msg.split(" · ")[0], "lake") for d, key, msg in FV.ring_marks(w, c, crafts, mem)]
        except Exception:
            return []
    now, items = w.t, []
    for cell in w.air.cells:
        if lake_s(cell["x"], cell["y"]) > 1.05 or w.air._env(cell) < 0.3:
            continue
        d, b, r = S.from_me(c, cell["x"], cell["y"])
        key = f"cell{cell['id']}"
        hard = abs(cell["du"])
        what = ((("a hard one, the water near black" if hard > 2.0 else "a fresh one" if hard > 1.0 else "a light one") if cell["du"] > 0 else None))
        what = f"dark patch, a gust, {what}" if cell["du"] > 0 else "glassy patch, a lull"
        u, v, _ = w.air.base(cell["x"], cell["y"], 30.0)
        if d < cell["r"]:
            items.append((0.0, f"{what} · you are inside it · {rnd10(2 * cell['r'])} m across · walking {point(bearing_of(u, v))}", "inside", key, "a " + what.split(",")[0], "lake"))
            continue
        m = cpa(c, cell["x"], cell["y"], u * 1.1, v * 1.1)
        hit = m and m[1] < cell["r"]
        dt = None
        if hit:
            closing = -((u * 1.1 - c.vx) * (cell["x"] - c.x) + (v * 1.1 - c.vy) * (cell["y"] - c.y)) / d
            dt = (d - cell["r"]) / closing if closing > 0.3 else None
        where = f"{rng(mem, key, d - cell['r'])} {r} {brg(mem, key, b)}" if d < NEAR + cell["r"] else f"{rng(mem, key, d)} {point(b)} {brg(mem, key, b)}"
        tail = (reach(mem, key, now, dt, c=c) if dt else f" · its edge passes {hold(mem, 'p:' + key, m[1] - cell['r'], 20):.0f} m from you" + reach(mem, key, now, m[0], "at")
                if m and m[1] - cell["r"] < 300 else " · not coming your way")
        ring = "near" if d < NEAR + cell["r"] else "middle" if d <= MID + cell["r"] else "far"
        # a patch changes ring by the wind's doing when she is slow and by her own when she is flying; and two patches are told apart by where they lie
        items.append((max(0.0, d - cell["r"]), f"{what} · {where} · {rnd10(2 * cell['r'])} m across · walking {point(bearing_of(u, v))}{tail}", ring, key,
                      f"the {what.split(',')[0]} to the {point(b)}", "you" if c.s.get("sog", 0) > 8 else "lake"))
    for o in crafts:
        if o is c or o.where == "ashore":
            continue
        d, b, r = S.from_me(c, o.x, o.y)
        key = "craft:" + o.name
        sp = o.s.get("sog", 0)
        if o.where == "under":
            if d > 60:
                continue                               # a boat under the water shows only as her bubbles, and only close
            doing = "under the water: a line of bubbles marks her"
        elif o.where == "air":
            doing = f"{hold(mem, 'z:' + key, o.z, 10):.0f} m up · {'drifting' if o.env else 'flying'} toward {point(o.s.get('cog', o.hdg))}"
        elif o.where == "water":
            doing = "lying still" if sp < 0.3 else f"under way toward {point(o.s.get('cog', o.hdg))} {hold(mem, 's:' + key, sp, 0.5):.1f} m/s"
        else:
            doing = {"capsized": "CAPSIZED", "aground": "AGROUND", "ground": "on the ground", "ditched": "DITCHED", "bent": "down and bent"}.get(o.where, o.where)
        m = cpa(c, o.x, o.y, o.vx, o.vy) if d <= MID else None
        tail = (f" · closest {hold(mem, 'p:' + key, m[1], 10):.0f} m" + reach(mem, key, now, m[0], "at")) if m and m[1] < d - 10 and m[0] < 600 else " · opening" if d <= MID and (sp > 0.3 or c.s.get("sog", 0) > 0.3) else ""
        ring = ring_of(mem, key, d)
        where = f"{rng(mem, key, d)} {r} {brg(mem, key, b)}" if ring == "near" else f"{rng(mem, key, d)} {point(b)} {brg(mem, key, b)}"
        items.append((d, f"{o.name} [{o.owner}] · {where} · {doing}{tail}", ring, key, o.name, o.name if sp > c.s.get("sog", 0) else "you"))
    isl = getattr(w, "island", None)
    if isl is not None and ISL.seen(isl, c, w):         # the rooted island: told only to one who can see it, by this light
        d, b, r = S.from_me(c, isl.x, isl.y)
        key = "island"
        ring = ring_of(mem, key, d)
        where = f"{rng(mem, key, d)} {r} {brg(mem, key, b)}" if ring == "near" else f"{rng(mem, key, d)} {point(b)} {brg(mem, key, b)}"
        items.append((d, f"the island · {where} · {ISL.words(isl, lambda k, v, g: hold(mem, k, v, g))}", ring, key, "the island",
                      "lake" if math.hypot(isl.vx, isl.vy) > c.s.get("sog", 0) else "you"))     # whoever is faster closed the distance, as with craft
    sog, cog = c.s.get("sog", 0.0), c.s.get("cog", c.hdg)
    for name, (px, py, kind, _) in PLACES.items():
        if c.where == "air" and not ("Field" in name or "Brow" in name or name == c.home):
            continue                                   # chosen for the craft looking: a wing's places are the field, the hill, and her own home
        d, b, r = S.from_me(c, px, py)
        if d < 25:
            items.append((d, f"{name} · here, {d:.0f} m", "near", "place:" + name, name, "you"))
        elif d <= MID:
            key = "place:" + name
            on = abs(wrap180(b - cog)) < 25 and sog > 0.4
            ring = ring_of(mem, key, d)
            where = f"{rng(mem, key, d)} {r} {brg(mem, key, b)}" if ring == "near" else f"{rng(mem, key, d)} {point(b)} {brg(mem, key, b)}"
            items.append((d, f"{name} · {where}" + (reach(mem, key, now, d / sog, "there") if on else ""), ring if ring != "far" else "middle", key, name, "you"))
    try:                                               # the Level's east mouth, named from the pound with its bearing
        import level_visit as LVV
        if c.where == "water":
            d, b, r = S.from_me(c, *LVV.MOUTH)
            if d <= 60:
                key = "place:the Level"
                items.append((d, f"the Level's east mouth · {rng(mem, key, d)} {r} {brg(mem, key, b)} · a brick ring in the hill; `lake level in` within {LVV.REACH:g} m, stopped",
                              "near", key, "the Level's east mouth", "you"))
    except Exception:                                  # noqa: BLE001   a fault in the Level never costs a pilot her look
        pass
    return sorted(items, key=lambda i: i[0])


def far_rows(w, c, crafts, rows):
    """The far glass, chosen for the craft that is looking (Far Eye's "span of exemplars"). Everyone gets the wind's marks and the far
    craft. Far gusts and lulls go to whoever is on the water. The clouds are a wing's air: a boat gets one, as the sky's word, and a count."""
    if _in_forest(c):
        try:
            import forest_visit as FV
            return [FV.far_words(w)]
        except Exception:
            return ["the pines close the view beyond the channels"]
    marks = S.far_marks(w, c, crafts)
    sky = [m for m in marks if m.startswith(("a cumulus", "two buzzards"))]
    out = [m for m in marks if m not in sky and " (" not in m.split(":")[0][:40]]          # the wind's marks; far craft come from the rows
    out += [r for _, r, k, *_ in rows if k == "far"]
    if c.where == "air" or c.wing or c.env:
        return out + sky                               # the sky is her air, in it or waiting on the grass for it
    more = len(sky) - 1
    return out + sky[:1] + ([f"… {more} more of the sky's marks, clouds and birds (cut for a boat; a wing sees them)"] if more > 0 else [])


def nexts(w, c):
    n = ["`look` again"]
    s = c.s
    if c.engines and c.where in ("water", "ground") and abs(c.c["throttle"]) < 0.05:
        n.append("`throttle <-100..100>`")
    if c.wing and c.where in ("water", "ground") and (c.c["speed"] or 0) < c.v_stall():
        n.append(f"`speed {1.3 * c.v_stall():.0f}`, to let her fly when she can")
    if c.where == "capsized":
        return "next: `right`"
    if c.where in ("ditched", "bent"):
        return "next: `recover`"
    if c.where == "aground":
        n += ["`board up`"] if c.board else []
        n += ["`throttle -50`"] if c.engines else []
    if c.sail and c.where == "water":
        cost = dict(HANDS)
        n += ["`sheet in`", "`steer reach`"] if s.get("drawing") == "luffing" else ["`sheet out`"] if s.get("drawing") == "stalled" else [f"`tack`, about {cost['tack']:.0f} s"] if s.get("steerage", True) and s.get("stw", 0) > 0.8 else ["`steer reach`, to gather way"]
    if c.where == "air" and c.wing:
        v = max(s.get("ias", 0.0), c.v_stall())
        rad, quarter = v * v / (9.81 * math.tan(math.radians(35))), 1.571 * v / (9.81 * math.tan(math.radians(35))) + 3
        n += ["`speed <m/s>`", "`circle left`" if s.get("tip", 0) > 0.25 else "`circle right`" if s.get("tip", 0) < -0.25 else
              f"`steer <heading>`, a quarter turn takes her about {quarter:.0f} s and {rnd10(rad)} m to the side, and changing her mind mid-turn about 5 s more"] + (["`brakes 1`"] if c.wing.get("brakes") else [])
    # the one place every boat's frame asks the Flight something, wherever she is: a fault there costs nobody her frame
    fl = ""
    if _in_forest(c):
        try:
            import forest as F
            _, fd = F.nearest_fork(c.x, c.y)
            if fd <= F.REACH and c.s.get("sog", 0) <= 0.3:
                fl = "`lake forest tie`"
        except Exception:
            fl = ""
    elif c.where in ("water", "aground"):
        fl = stairs.quietly(w, "the helm's next row", "", lambda: stairs.nexts(w, c))
    return "next: " + " · ".join(n + ([fl] if fl else []) + ["`scan`", "`note <what you are doing>`"])


def frame(w, c, crafts, mem, scan=False, note=None):
    """The helm view under SYMBOLS.md. `mem` is this pilot's memory()."""
    if c.env or c.where == "ashore":
        return S.look(w, c, crafts, {"t": mem["far"]["t"], "lines": mem["far"]["rows"]}, scan)
    now, turn = w.t, mem["turn"]
    out = [f"lake {S.mmss(now)} · sun {sunclock(w.hour)}, {sky_words(w.hour)}" + (f" · you spoke {now - mem['spoke']:.0f} s back" if mem["spoke"] is not None else "")
           + (f" · your turn runs {turn:.0f} s" if turn else " · your turn not yet measured")]
    fac = {}
    mine_rows = self_rows(w, c, mem, fac)
    for k, v in list(fac.items()):
        word = v[0]
        if isinstance(word, str) and "×" in word:
            word = word.split(" ×")[0]
            word = word.split(", now ")[1].split(" ")[0] if word.startswith("was ") else word.split(" ")[0].rstrip(",")
        fac[k] = (word, k, v[1])
    mem["way_word"] = (fac.get("her way") or (None,))[0]          # this look's word, so a worked-out time can say which way it is wrong
    rows = ring_rows(w, c, crafts, mem)
    in_f = _in_forest(c)
    at = {"craft:" + (f"{o.name} ({o.owner})" if in_f else o.name): (o.x, o.y) for o in crafts}
    for _, _, ring, key, label, who in rows:
        fac[key] = (ring, label, who) + ((at[key],) if key in at else ())
    mem["afloat"] = {(f"{o.name} ({o.owner})" if in_f else o.name): o.where for o in crafts}
    if in_f and getattr(w, "forest", None):
        mem["afloat"].update({f"{r['name']} ({r['owner']})": "kept" for r in w.forest.kept()})
    out += deltas(w, c, mem, fac)
    mem["facets"] = fac
    state = {"water": "afloat", "air": "in the air", "ground": "on the ground", "capsized": "CAPSIZED", "aground": "AGROUND", "ditched": "DITCHED", "bent": "DOWN AND BENT"}[c.where]
    if c.where == "water" and c.c.get("anchor"):
        state = "made fast to the cove's buoy" if (getattr(c, "hold", None) or {}).get("buoy") else "at anchor"
    if in_f:
        try:
            import forest_visit as FV
            place = FV.place_label(c)
        except Exception:
            place = "in the mist forest"
    else:
        name, d, b = nearest_place(c.x, c.y)
        place = f"at {name}" if d < 25 else f"{rng(mem, 'self', d)} {point(b + 180)} of {name}"
    out.append(f"{c.name} [{c.owner}] · {state} · {place}")
    if note:
        out.append(f"your note {S.mmss(note[0])}: {note[1]}")
    out += mine_rows
    hz = S.ahead(w, c)
    over = clearance(w, c)
    if hz:
        out.append(f"ahead: {hz[2]} · {rng(mem, 'ahead', hz[0])}" + reach(mem, "ahead", now, hz[1], c=c, what=hz[2]) + clear_side(w, c))
    elif over:
        what = "the Brow" if over[3] < -1000 else "high ground"
        out.append(f"ahead: {what} · {rng(mem, 'ahead', over[2])} · " + (f"she passes {hold(mem, 'clear', over[0], 5):.0f} m over it" if over[0] > 2 else "SHE WILL NOT CLEAR IT")
                   + " held like this" + reach(mem, "ahead", now, over[1], "at"))
    elif c.where == "water" and water_kind(c.x, c.y) == "lake" and c.s.get("sog", 0) > 0.3:
        # once `ahead: clear on this track` while the near ring had the Shallows dead ahead. Clear of what she draws, but she could not tell by how much
        ux, uy, sog = math.sin(math.radians(c.s.get("cog", c.hdg))), math.cos(math.radians(c.s.get("cog", c.hdg))), c.s.get("sog", 0.0)
        least = min(((w.water.depth(c.x + ux * d, c.y + uy * d), d) for d in range(10, int(min(600, max(60, sog * 120))) + 1, 10)), default=(99.0, 0))
        out.append("ahead: clear on this track" + (f" · the least water on it is {hold(mem, 'least', least[0], 0.1):.1f} m, {rng(mem, 'leastd', least[1])} on, and she draws {c.draft():.1f}" if least[0] < 3.0 else ""))
    else:
        out.append("ahead: clear on this track")
    if in_f:
        try:
            import forest_visit as FV
            out.append(FV.clock_words(w))
        except Exception:
            pass
    else:
        out.append(day_row(w, mem))
    rings = (("near", "within 35 m"),) if in_f else (("near", f"within {NEAR:.0f} m"), ("middle", f"{NEAR:.0f} to {MID:.0f} m"))
    for ring, reachm in rings:
        mine = [r for _, r, k, *_ in rows if k == ring or (ring == "near" and k == "inside")]
        out.append(f"{ring} {len(mine)} · {reachm}" + ("" if mine else " · nothing"))
        out += ["  " + r for r in mine[:7]]
        if len(mine) > 7:
            out.append(f"  … {len(mine) - 7} more, farther off (cut for length)")
    if scan or mem["far"]["t"] is None or bool(mem["far"].get("forest")) != in_f or now - mem["far"]["t"] >= FAR_EVERY:
        mem["far"] = {"t": now, "rows": far_rows(w, c, crafts, rows), "forest": in_f}
    nearer = [label for _, _, ring, key, label, _ in rows if key.startswith("craft:") and ring != "far"]
    far_now = [r for r in mem["far"]["rows"] if not any(r.startswith(n + " [") for n in nearer)]
    out.append(f"far {len(far_now)} · looked {S.mmss(mem['far']['t'])}")
    out += ["  " + r for r in far_now]
    if in_f:
        out.append("⋯ bearings are compass degrees; durations are in seconds")
    else:
        out.append("⋯ every row is of the instant on the first row unless it says `looked` · all times and seconds are the lake's clock · a turn is your own usual gap between orders, and turns are whole ones left"
                   " · `meets you`, `there`, `closest`, `passes` are worked out from this instant's speeds, not seen · the day's times are clockwork")
    out.append(nexts(w, c))
    zw = max(c.z, 5.0) if c.where == "air" else 6.0
    sp, fr = wind_at(w, c.x, c.y, zw)
    mem["last"] = {"t": now, "x": c.x, "y": c.y, "z": c.z, "zw": zw, "hdg": c.hdg, "tw": sp, "twf": fr, "where": c.where, "stw": c.s.get("stw", 0.0), "aw": c.s.get("aw", 0.0),
                   "tws": c.s.get("tw", sp), "twfs": c.s.get("tw_from", fr)}
    mem["turned"] = 0.0
    return out
