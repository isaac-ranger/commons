#!/usr/bin/env python3
"""On foot in the mist forest: visitor movement, sitting hollows, hull care, and forest-local perception.

It reads forest.py without touching world.py.
Every entry point called by shared lake perception/server code fails safe so a forest fault never
breaks the wider lake.
"""
import math
import air as _A
import world as W
from craft import Refused

try:
    import forest as F
except Exception:  # noqa: BLE001
    F = None

ADJ = {
    "edge": ("channel",),
    "channel": ("edge", "fork"),
    "fork": ("channel", "pocket"),
    "pocket": ("fork",),
}
RIDGE_NODES = ("edge", "channel", "fork")
SIT_MIST_MAX = 0.35   # real metres in a sitting hollow above which sitting is no longer dry/safe
CREEP_MIST = 0.05     # real metres where mist begins creeping over the needles


class Visit(dict):
    """Mutable visitor state dict whose keys are also readable as attributes (`v.node` and `v.get('node')`)."""

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


def _visit(node="edge", posture="standing", **extra):
    return Visit(
        node=node,
        posture=posture,
        hollow_fork=extra.get("hollow_fork"),
        aboard_name=extra.get("aboard_name"),
        aboard_fork=extra.get("aboard_fork"),
        _hollow_lvl=extra.get("_hollow_lvl", 0),
        _pocket_lvl=extra.get("_pocket_lvl", 0),
        _aboard_afloat=extra.get("_aboard_afloat", True),
    )


def in_forest(c):
    """True when `c` is a hull engaging the mist forest (afloat, aground, or capsized on its floor)."""
    if c is None or F is None or getattr(c, "where", None) not in ("water", "aground", "capsized"):
        return False
    if getattr(c, "env", None) or getattr(c, "hull", None) is None:
        return False
    try:
        return bool((getattr(c, "s", None) or {}).get("forest") or F.inside(c.x, c.y))
    except Exception:  # noqa: BLE001
        return False


def is_forest_place(at):
    """True if a launch `at` string asks for the mist forest."""
    if not at:
        return False
    low = str(at).strip().lower()
    if not low or low == "the":
        return False
    return "forest" in low or "mist" in low or low == "the mist forest"


def _clock_of(solar_h):
    """Inverse of air.solar(): local clock hour where the lake's equinox hour equals solar_h."""
    s, rise, set_ = solar_h % 24.0, _A.SUNRISE, _A.SUNSET
    if rise == 6.0 and set_ == 18.0:
        return s
    if 6.0 <= s <= 18.0:
        return rise + (s - 6.0) * (set_ - rise) / 12.0
    night = 24.0 - (set_ - rise)
    ns = s - 18.0 if s >= 18.0 else s + 6.0
    return (set_ + ns * night / 12.0) % 24.0


def _hm(hour):
    m = int(round((hour % 24.0) * 60.0)) % (24 * 60)
    return f"{m // 60:02d}h{m % 60:02d}"


def _dry_when(hour):
    if F is None:
        return ""
    what, secs = F.next_change(hour, 0.15, bed=F.HOLLOW_BED)
    if what == "thins":
        return f"The mist will drain off in about {max(1, round(secs / 60))} lake minutes."
    return f"The hollow lies below mist height now; wait until morning draw-off after {_hm(_clock_of(F.FALL))}."


def _pick_hollow_fork(keeper, owner):
    if keeper:
        mine = keeper.kept_of(owner)
        if mine:
            f = F.fork(mine[0]["fork"])
            if f is not None:
                return f
        kept = keeper.kept()
        if kept:
            f = F.fork(kept[0]["fork"])
            if f is not None:
                return f
    return F.FORKS[0]


def _resolve_kept_name(keeper, owner, rest, aboard_name=None):
    if rest:
        return " ".join(rest).strip()
    if aboard_name:
        return aboard_name
    mine = keeper.kept_of(owner)
    if len(mine) == 1:
        return mine[0]["name"]
    if len(mine) > 1:
        raise Refused(f"which kept hull? Yours here: {', '.join(r['name'] for r in mine)}")
    raise Refused("you have no hull kept in the forest")


def _visitor_xy(v):
    node = v["node"]
    posture = v["posture"]
    if posture == "aboard" and v.get("aboard_fork"):
        f = F.fork(v["aboard_fork"])
        if f is not None:
            return f.x, f.y
    if posture == "sitting":
        f = F.fork(v.get("hollow_fork")) or F.FORKS[0]
        return f.x + 1.0, f.y
    nx, ny, _, _ = F.NODES[node]
    return nx, ny


def _kept_line(keeper, rec, hour):
    kind, up = keeper.state_of(rec, hour)
    _, needle_words = keeper.needles(rec)
    if kind == "in the fork":
        keel_words = "keel resting in the fork"
    else:
        keel_words = f"keel lifted {up:.1f} m above the fork, afloat on her painter"
    return f"{rec['name']} ({rec['owner']}) in {rec['fork']}: {keel_words}; {needle_words}"


def _bowl_mist(w):
    return F.mist_depth(F.CX, F.CY, w.hour)


def _light_line(w, px, py):
    if F.lit(px, py, w.t):
        return "the low light finds you; for a moment a strip of channel shows between the trunks"
    return "the low light turns on the north-east rim; a pale bar moves between the trunks"


def _low_mist(w):
    return max(_bowl_mist(w), F.mist_depth(*F.POCKET, w.hour))


def _dry_air(w):
    h = _A.solar(w.hour) % 24.0
    if 10.0 <= h < 16.5:
        return "sun has reached the upper boughs; resin warms in the bark, and dry needles shift underfoot"
    if h < 10.0:
        return "morning light lies high in the pines; the needle floor is still cool in their shade"
    return "the last light is up in the pine crowns; below them the needle hollows are already in shade"


def clock_words(w):
    """The forest's own useful clock, in place of an unseen lake's seiche forecast.
    Reads air.solar(w.hour) to match forest.mist_top() and renders the next transition
    in the real day's sun clock (matching S.clock(w.hour)). Before midnight, omits
    tomorrow morning's exact draw-off clock times so DST-eve nights never quote today's
    offset for tomorrow's sunrise."""
    h = _A.solar(w.hour) % 24.0
    if h >= F.BRIM or h < F.FALL:
        if (w.hour % 24.0) >= 12.0:
            return "the mist: full for the night; it draws off after sunrise"
        return f"the mist: full until sun {_hm(_clock_of(F.FALL))}, then drawing off to {_hm(_clock_of(F.DRY))}"
    if h < F.DRY:
        return f"the mist: drawing off; the hollows will be clear by sun {_hm(_clock_of(F.DRY))}"
    if h < F.FILL:
        return f"the mist: gone; it starts gathering again at sun {_hm(_clock_of(F.FILL))}"
    return f"the mist: gathering in the hollows; full by sun {_hm(_clock_of(F.BRIM))}"


def far_words(w):
    return ("pine trunks and mist close the view beyond the channels" if _low_mist(w) > CREEP_MIST else
            "beyond the nearer pines, the wood closes over the view")


def here_line(w, keeper, pilot):
    """Short status line for craftless push messages and `wait`."""
    if F is None or not pilot.visit:
        return ""
    v = pilot.visit
    node, posture = v["node"], v["posture"]
    px, py = _visitor_xy(v)
    md = F.mist_depth(px, py, w.hour)
    if posture == "aboard":
        rec = keeper.find(pilot.owner, v["aboard_name"]) if keeper else None
        if rec:
            return _kept_line(keeper, rec, w.hour)
        return f"aboard {v.get('aboard_name')} at fork"
    if posture == "sitting":
        fn = v.get("hollow_fork") or F.FORKS[0].name
        return f"sitting in the hollow under {fn} ({md:.1f} m of mist here)" if md > 0.05 else f"sitting on dry pine needles under {fn}"
    ch_md = _bowl_mist(w)
    return f"mist forest, {node}: " + (f"{ch_md:.1f} m of mist in the channels below" if ch_md >= 0.05 else "channels dry, warm pine air")


def look(w, keeper, pilot, crafts=(), scan=False, plain=False):
    """Render the forest view for a pilot currently on foot (or aboard a kept hull) in the mist forest."""
    if F is None or not pilot.visit:
        return ["you are at the Strand."]
    import sense as S

    v = pilot.visit
    node, posture = v["node"], v["posture"]
    who = pilot.owner
    px, py = _visitor_xy(v)
    _, _, height_kind, desc = F.NODES[node]
    ch_md = _bowl_mist(w)
    md = F.mist_depth(px, py, w.hour)
    trn = F.trend(w.hour)
    out = [f"the mist forest · {S.sky_words(w.hour)}, {S.clock(w.hour)} by its sun · lake clock {S.mmss(w.t)}"]

    if posture == "aboard":
        rec = keeper.find(who, v.get("aboard_name")) if keeper else None
        if rec is not None:
            _, up = keeper.state_of(rec, w.hour)
            _, nwords = keeper.needles(rec)
            out.append(f"{who} · aboard {rec['name']} in {rec['fork']} (painter still fast; keel lifted {up:.1f} m above the fork; {nwords})")
        else:
            out.append(f"{who} · aboard {v.get('aboard_name')} at fork (kept record missing)")
    elif posture == "sitting":
        f = F.fork(v.get("hollow_fork")) or F.FORKS[0]
        rec = keeper.at_fork(f.name) if keeper else None
        over_hull = f" with {rec['name']} ({rec['owner']}) overhead" if rec else ""
        if md > CREEP_MIST:
            out.append(f"{who} · sitting in the hollow under {f.name}{over_hull} · {md:.1f} m of mist among the pine needles")
        else:
            out.append(f"{who} · sitting on bare pine needles in the hollow under {f.name}{over_hull}")
        if rec:
            out.append(f"from below · {rec['name']}'s keel makes a little roof above the needle hollow")
    else:
        ridge_word = "on the high root ridge" if height_kind == "high" else "down in the low pocket"
        out.append(f"{who} · on foot at `{node}` ({ridge_word}) · {desc}")

    # Atmospheric & bowl state
    if _low_mist(w) <= CREEP_MIST:
        out.append("dry pine forest · " + _dry_air(w))
        out.append("through the trees toward the Inflow, beyond the south rim, you can hear the brook")
    elif ch_md <= SIT_MIST_MAX:
        mv = "gathering" if trn > 0.01 else "drawing away" if trn < -0.01 else "lying still"
        out.append(f"mist is {mv} in the lowest hollows; the needle banks still show between them")
    else:
        mv = "rising" if trn > 0.01 else "drawing off" if trn < -0.01 else "standing still"
        out.append(f"mist fills the channels, {ch_md:.1f} m above their needle floor, {mv}; the old pines rise out of it")
    sh = _A.solar(w.hour) % 24.0
    if _low_mist(w) > CREEP_MIST or sh >= 17.5 or sh < 7.0:
        out.append(_light_line(w, px, py))

    # Node-specific / fork / live craft details
    kept = keeper.kept() if keeper else []
    mine_kept = keeper.kept_of(who) if keeper else []
    any_afloat = bool(keeper and any(keeper.afloat(r, w.hour) for r in mine_kept))
    if posture != "aboard":
        if node in ("fork", "channel", "pocket"):
            if kept:
                for rec in kept:
                    above = posture == "sitting" and rec["fork"] == v.get("hollow_fork")
                    out.append(("above you · " if above else "among the pines · ") + _kept_line(keeper, rec, w.hour))
            elif node == "fork":
                out.append("the five forked pines stand empty; each has branch steps connecting it to the ridge")
        if node == "edge" and mine_kept:
            out.append("your kept hull in the forks: " + ", ".join(f"{r['name']} ({r['fork']})" for r in mine_kept))

    live = [o for o in crafts if o.where != "ashore" and F.inside(o.x, o.y)]
    for o in live:
        f, _ = F.nearest_fork(o.x, o.y)
        state = {"water": "afloat", "air": "aloft", "under": "underwater", "ground": "on the ground"}.get(o.where, o.where)
        out.append(f"among the pines · {o.name} ({o.owner}) is {state} near {f.name}")

    # `next:` actions
    nxt = []
    if posture == "aboard":
        nxt = ["`lake forest castoff`", "`lake forest stand` (return by the branch steps)"]
    elif posture == "sitting":
        nxt = ["`lake forest stand`"]
        if any_afloat:
            nxt.append("`lake forest board`")
    else:
        for d in ADJ[node]:
            if d == "pocket" and F.mist_depth(*F.POCKET, w.hour) > SIT_MIST_MAX:
                continue
            nxt.append(f"`lake forest walk {d}`")
        if node == "fork":
            hf = _pick_hollow_fork(keeper, who)
            if F.mist_depth(hf.x + 1.0, hf.y, w.hour) <= SIT_MIST_MAX:
                nxt.append("`lake forest sit`")
            if mine_kept:
                if any_afloat:
                    nxt.append("`lake forest board`")
                nxt.append(f"`lake forest recover {mine_kept[0]['name']}`")
        if node in RIDGE_NODES or F.mist_depth(px, py, w.hour) <= SIT_MIST_MAX:
            nxt.append("`lake forest leave`")
    if not plain:
        nxt.append("`lake look`")
    out.append("next: " + " · ".join(nxt))
    return out


def _leave_forest(pilot, w):
    v = pilot.visit
    if v["posture"] == "aboard":
        raise Refused(f"you are aboard {v['aboard_name']}; `lake forest castoff` to push off or `lake forest stand` to return to the ridge first")
    if v["posture"] == "sitting":
        raise Refused("you are sitting in the hollow; `lake forest stand` puts you back on the high ridge before you walk out")
    px, py = _visitor_xy(v)
    if v["node"] not in RIDGE_NODES and F.mist_depth(px, py, w.hour) > SIT_MIST_MAX:
        raise Refused("climb back onto the high ridge first (`lake forest walk fork`), then leave along it")
    pilot.visit = None
    pilot.inbox.clear()
    pilot.due = False
    return {"lines": ["you follow the high root ridge back out along the footpath and step onto the Strand.", "next: `lake` · `lake launch <name>` · `lake fleet`"]}


def handle(engine, pilot, who, tokens):
    """Execute `lake forest ...` subcommands. Raises Refused cleanly on any illegal move without mutating state."""
    if F is None:
        raise Refused("the mist forest is closed just now")
    w = engine.w
    keeper = getattr(engine, "forest", None)
    c = pilot.craft
    toks = [str(t).strip() for t in (tokens or []) if str(t).strip()]
    cmd = toks[0].lower() if toks else ""
    rest = toks[1:]

    if cmd == "tie":
        if not c or c.where == "ashore":
            raise Refused("you have no craft out on the mist to make fast")
        if keeper is None:
            raise Refused("the mist forest keeper is unavailable right now")
        if c.rope:
            raise Refused("cast off the tow rope before making her fast in a fork (`lake rope go`)")
        rec = keeper.tie(who, c, hour=w.hour)
        c.where = "ashore"
        pilot.craft = None
        pilot.inbox.clear()
        pilot.passage.clear()
        pilot.far = {}
        pilot.due = False
        pilot.note = None
        pilot.visit = _visit(node="fork", posture="standing")
        pilot.log.append(f"{w.t:.0f} made {rec['name']} fast in {rec['fork']}")
        return {"lines": [f"{rec['name']} is made fast in {rec['fork']}; her painter is tied and you take the branch steps to the high ridge at `fork`."]
                + look(w, keeper, pilot, engine.out())}

    if c and c.where != "ashore":
        if in_forest(c):
            if c.where == "water":
                how = "`lake recover` brings her home, or `lake forest tie` makes her fast once afloat beside a fork"
            elif c.where == "capsized":
                how = "`lake right` brings her up, or `lake recover` brings her home"
            else:
                how = "wait for the mist to lift her, or `lake recover` brings her home"
            raise Refused(f"you are out with {c.name} in the mist forest; {how}")
        raise Refused(
            f"you are out with {c.name}; bring her ashore (`lake ashore` or `lake recover`) "
            "or make her fast at a fork (`lake forest tie`) before walking the mist forest"
        )

    if cmd == "recover":
        if keeper is None:
            raise Refused("the mist forest keeper is unavailable right now")
        if not rest:
            raise Refused("give the hull's name: `lake forest recover <name>`")
        name = " ".join(rest).strip()
        rec = keeper.recover(who, name)
        pilot.log.append(f"{w.t:.0f} lowered {rec['name']} from {rec['fork']} and brought her home")
        if pilot.visit:
            if pilot.visit["posture"] == "aboard" and pilot.visit.get("aboard_name", "").lower() == rec["name"].lower():
                pilot.visit = _visit(node="fork", posture="standing")
            return {"lines": [f"{rec['name']} is lowered from {rec['fork']} and brought home to her berth by the footpath."] + look(w, keeper, pilot, engine.out())}
        return {"lines": [f"{rec['name']} is lowered from {rec['fork']} and carried home along the footpath.", "next: `lake fleet` · `lake launch <name>`"]}

    if cmd in ("", "look", "enter"):
        if pilot.visit is None:
            pilot.visit = _visit(node="edge", posture="standing")
        return {"lines": look(w, keeper, pilot, engine.out())}

    if pilot.visit is None:
        raise Refused("you are at the Strand; `lake forest` walks in to the footpath at `edge`")

    v = pilot.visit
    if cmd == "walk":
        if len(rest) == 1 and rest[0].lower() == "out":
            return _leave_forest(pilot, w)
        if v["posture"] == "aboard":
            raise Refused(f"you are aboard {v['aboard_name']}; `lake forest castoff` to push off or `lake forest stand` to return by the branch steps")
        if v["posture"] == "sitting":
            raise Refused("you are sitting in the hollow; `lake forest stand` puts you back on the high ridge first")
        if not rest:
            ways = ", ".join(ADJ[v["node"]]) + (", out" if v["node"] in RIDGE_NODES else "")
            raise Refused(f"walk where? From `{v['node']}` the path leads to: {ways}")
        dest = rest[0].lower()
        if len(rest) > 1 or dest not in F.NODES:
            raise Refused(f"no place called {' '.join(rest)!r} in the mist forest; the route nodes are: {', '.join(F.NODES)}, out")
        here = v["node"]
        if dest == here:
            return {"lines": [f"you are already at `{here}`."] + look(w, keeper, pilot, engine.out())}
        if dest not in ADJ[here]:
            raise Refused(f"you cannot step straight from `{here}` to `{dest}`; the path goes: {' <-> '.join(F.NODES)}")
        if dest == "pocket":
            md = F.mist_depth(*F.POCKET, w.hour)
            if md > SIT_MIST_MAX:
                raise Refused(f"the quiet pocket holds {md:.1f} m of mist: too deep to walk off the ridge into it. " + _dry_when(w.hour))
        v["node"] = dest
        v["_pocket_lvl"] = 0
        return {"lines": [f"you walk along the path to `{dest}`."] + look(w, keeper, pilot, engine.out())}

    if cmd == "sit":
        if v["posture"] == "aboard":
            raise Refused(f"you are aboard {v['aboard_name']}; `lake forest stand` climbs back down to the ridge first")
        if v["node"] != "fork":
            raise Refused("the sitting hollows lie beneath the forked pines at `fork`; walk to `fork` first")
        f = _pick_hollow_fork(keeper, who)
        md = F.mist_depth(f.x + 1.0, f.y, w.hour)
        if md > SIT_MIST_MAX:
            raise Refused(f"the hollow under {f.name} holds {md:.1f} m of mist: too wet to sit there. " + _dry_when(w.hour))
        v["posture"] = "sitting"
        v["hollow_fork"] = f.name
        v["_hollow_lvl"] = 1 if md > CREEP_MIST else 0
        return {"lines": [f"you step off the ridge into the hollow beneath {f.name} and sit on the needles."] + look(w, keeper, pilot, engine.out())}

    if cmd == "stand":
        if v["posture"] == "sitting":
            v["posture"] = "standing"
            v["hollow_fork"] = None
            v["_hollow_lvl"] = 0
            return {"lines": ["you stand and step back onto the high root ridge at `fork`."] + look(w, keeper, pilot, engine.out())}
        if v["posture"] == "aboard":
            nm = v["aboard_name"]
            v["posture"] = "standing"
            v["aboard_name"] = None
            v["aboard_fork"] = None
            return {"lines": [f"you return by the branch steps from {nm} to the high ridge at `fork` (her painter stays made fast)."] + look(w, keeper, pilot, engine.out())}
        return {"lines": ["you are already standing on the path."] + look(w, keeper, pilot, engine.out())}

    if cmd == "board":
        if keeper is None:
            raise Refused("the mist forest keeper is unavailable right now")
        if v["node"] != "fork":
            raise Refused("the forked pines and their ladders stand at `fork`; walk to `fork` first")
        if v["posture"] == "aboard":
            cur = v.get("aboard_name") or "your kept hull"
            asked = " ".join(rest).strip()
            if not asked or asked.lower() == cur.lower():
                return {"lines": [f"you are already aboard {cur} in {v.get('aboard_fork')}."] + look(w, keeper, pilot, engine.out())}
            raise Refused(f"you are already aboard {cur}; `lake forest stand` returns to the ridge first")
        name = _resolve_kept_name(keeper, who, rest)
        rec = keeper.board(who, name, hour=w.hour)
        v["posture"] = "aboard"
        v["hollow_fork"] = None
        v["_hollow_lvl"] = 0
        v["aboard_name"] = rec["name"]
        v["aboard_fork"] = rec["fork"]
        v["_aboard_afloat"] = True
        return {"lines": [f"you climb the ladder of {rec['name']} and step aboard; her painter stays fast in {rec['fork']} until `lake forest castoff`."]
                + look(w, keeper, pilot, engine.out())}

    if cmd == "castoff":
        if keeper is None:
            raise Refused("the mist forest keeper is unavailable right now")
        if v["posture"] != "aboard":
            raise Refused("climb aboard a kept hull at `fork` first (`lake forest board`)")
        aboard = v.get("aboard_name")
        asked = " ".join(rest).strip()
        if asked and aboard and asked.lower() != aboard.lower():
            raise Refused(
                f"you are aboard {aboard}, not {asked}; `lake forest castoff {aboard}` casts off {aboard}, "
                "or `lake forest stand` returns to the ridge first"
            )
        name = _resolve_kept_name(keeper, who, (), aboard_name=aboard)
        import frame
        import sense
        cr = keeper.castoff(who, name, hour=w.hour)
        pilot.craft = cr
        pilot.visit = None
        pilot.far = {}
        pilot.passage = {}
        pilot.ears.reset()
        pilot.mem = dict(frame.memory(), turn=pilot.mem["turn"], gaps=pilot.mem["gaps"], spoke=pilot.mem["spoke"])
        pilot.note = None
        cr.launched_at = w.t
        cr.step(w, 0.01)
        said = f"{cr.name} casts off from {v.get('aboard_fork') or 'her fork'} and floats among the pines heading {cr.hdg:.0f}" + (", board up." if cr.board else ".")
        pilot.log.append(f"{sense.mmss(w.t)} {said}")
        return {"lines": [said, "controls: " + ", ".join(cr.controls()) + ". `lake look` says what you see; `lake help` has the orders."]}

    if cmd == "leave":
        return _leave_forest(pilot, w)

    raise Refused(
        f"no forest order {cmd!r}; use: `lake forest`, `walk <edge|channel|fork|pocket|out>`, "
        "`sit`, `stand`, `tie`, `board [name]`, `castoff [name]`, `recover <name>`, `leave`"
    )


def tick_visit(engine, pilot, wall):
    """Change-driven notices for a craftless visitor in the mist forest: returns [(words, prio), ...]."""
    if F is None or not pilot.visit:
        return []
    v = pilot.visit
    w = engine.w
    keeper = getattr(engine, "forest", None)
    out = []
    if v["posture"] == "sitting":
        f = F.fork(v.get("hollow_fork")) or F.FORKS[0]
        md = F.mist_depth(f.x + 1.0, f.y, w.hour)
        prev = v.get("_hollow_lvl", 0)
        lvl = 2 if md > SIT_MIST_MAX else 1 if md > CREEP_MIST else 0
        if lvl > prev:
            v["_hollow_lvl"] = lvl
            if lvl == 2:
                out.append((f"mist has risen into the hollow under {f.name} ({md:.1f} m deep around you): `lake forest stand` puts you back on the high ridge", 2))
            else:
                out.append((f"mist is creeping over the pine needles into the hollow under {f.name} ({md:.2f} m deep); `lake forest stand` returns to the ridge", 1))
        elif lvl == 0 and prev > 0:
            v["_hollow_lvl"] = 0
            out.append((f"the mist has drawn out of the hollow under {f.name}; the pine needles lie bare", 1))
    elif v["node"] == "pocket":
        md = F.mist_depth(*F.POCKET, w.hour)
        prev = v.get("_pocket_lvl", 0)
        lvl = 2 if md > SIT_MIST_MAX else 1 if md > CREEP_MIST else 0
        if lvl > prev:
            v["_pocket_lvl"] = lvl
            out.append((f"mist is rising into the quiet pocket ({md:.1f} m deep): `lake forest walk fork` climbs back onto the high ridge", lvl))
        elif lvl == 0 and prev > 0:
            v["_pocket_lvl"] = 0
            out.append(("the mist has drawn out of the quiet pocket", 1))
    elif v["posture"] == "aboard" and keeper and v.get("aboard_name"):
        rec = keeper.find(pilot.owner, v["aboard_name"])
        if rec is not None:
            now_af = keeper.afloat(rec, w.hour)
            if v.get("_aboard_afloat", True) and not now_af:
                v["_aboard_afloat"] = False
                out.append((f"the mist has drawn down and {rec['name']} has settled back into {rec['fork']}", 1))
            elif not v.get("_aboard_afloat", True) and now_af:
                v["_aboard_afloat"] = True
                out.append((f"the mist has lifted {rec['name']} afloat on her painter above {rec['fork']}", 1))
    return out


def ahead_obs(w, c, bearing=None, max_d=120.0):
    """Shared forest hazard check along `bearing` (default track/heading): (dist_m, what) or None."""
    if F is None or not in_forest(c):
        return None
    hdg = bearing if bearing is not None else c.s.get("cog", c.hdg)
    ux, uy = W.vec(hdg)
    half = c.hull["beam"] * 0.45 if c.hull else 0.4
    need = (c.draft() if c.hull else 0.15) - 0.02
    px, py = c.x, c.y
    d = 1.5
    while d <= max_d:
        x, y = c.x + ux * d, c.y + uy * d
        tr = F.blocked(px, py, x, y, half=half)
        if tr:
            return d, (f"{tr[3]}'s trunk" if tr[3] else "a pine trunk")
        if not F.inside(x, y):
            return d, "the root-bank at the bowl's rim"
        if F.depth(x, y, w.hour) < need:
            return d, f"mist too thin to carry her ({F.mist_depth(x, y, w.hour):.1f} m over pine needles)"
        px, py = x, y
        d += 2.0 if d < 18 else 5.0
    return None


def over(w, keeper, c, crafts=()):
    """Truthful `over` the side reading inside the mist forest (no cove mud, weed, or fish)."""
    if F is None or not in_forest(c):
        return None
    md = F.mist_depth(c.x, c.y, w.hour)
    need_m = F.needs(c.draft()) if c.hull else F.needs(0.15)
    sp = c.s.get("sog", 0.0)
    dp_w = F.depth(c.x, c.y, w.hour)
    under_m = max(0.0, (dp_w - (c.draft() if c.hull else 0.0)) * F.LIES)
    if c.where == "aground":
        first = (f"over the side in the mist forest: her keel rests on damp pine needles "
                 f"({md:.1f} m of mist here; she needs {need_m:.1f} m to float clear)")
    elif c.where == "capsized":
        first = (f"over the side in the mist forest: she lies on her side in {md:.1f} m of mist "
                 "over a dark floor of pine needles and root-loam")
    else:
        first = (f"over the side in the mist forest: {md:.1f} m of mist lies over a dark floor of pine needles and root-loam"
                 + (f", about {under_m:.1f} m of mist below her keel" if c.hull else ""))
    out = [first]
    f, fd = F.nearest_fork(c.x, c.y)
    trn = F.trend(w.hour)
    trn_words = "rising" if trn > 0.01 else "drawing off" if trn < -0.01 else "standing still"
    bits = [f"mist {trn_words}"]
    out.append("; ".join(bits) + ".")
    if c.where == "water" and md > 0.2 and sp < 0.25 and abs(c.c.get("throttle", 0.0)) < 0.01:
        out.append("a drop passes her gunwale; a little later you hear the needles below")
    if fd <= 20.0:
        there = keeper.at_fork(f.name) if keeper else None
        if there:
            out.append(f"{f.name} stands {fd:.0f} m off; {there['name']} ({there['owner']}) already lies in the fork.")
        else:
            reach_note = "her painter reaches from here (`lake forest tie` once stopped)" if fd <= F.REACH and sp <= 0.3 else f"free fork (`lake forest tie` within {F.REACH:g} m when stopped)"
            out.append(f"{f.name} stands {fd:.0f} m off, {reach_note}.")
    return out


def water_words(w, c):
    """Short forest floor/mist descriptor shared by `sense` and `frame`."""
    if F is None:
        return "mist forest"
    md = F.mist_depth(c.x, c.y, w.hour)
    trn = F.trend(w.hour)
    trn_words = "rising" if trn > 0.01 else "drawing off" if trn < -0.01 else "at the stand"
    need_m = F.needs(c.draft()) if c.hull else F.needs(0.15)
    f, fd = F.nearest_fork(c.x, c.y)
    fork_bit = f" · {f.name} {fd:.0f} m off" if fd <= 22.0 else ""
    return f"mist: {md:.1f} m over pine needles (needs {need_m:.1f} m to float) · {trn_words}{fork_bit}"


def afloat_senses(w, c):
    out = []
    sh = _A.solar(w.hour) % 24.0
    if _low_mist(w) > CREEP_MIST or sh >= 17.5 or sh < 7.0:
        out.append(_light_line(w, c.x, c.y))
    elif c.where == "aground":
        out.append(_dry_air(w))
    if (c.where == "water" and F.mist_depth(c.x, c.y, w.hour) > 0.2 and
            c.s.get("sog", 0.0) < 0.25 and abs(c.c.get("throttle", 0.0)) < 0.01):
        out.append("a drop passes her gunwale; a little later you hear the needles below")
    return out


def place_label(c):
    if F is None:
        return "in the mist forest"
    f, fd = F.nearest_fork(c.x, c.y)
    if fd <= F.REACH:
        return f"in the mist forest beside {f.name}"
    if fd <= 20.0:
        return f"in the mist forest, {fd:.0f} m off {f.name}"
    return "in the mist forest"


def ring_marks(w, c, crafts, mem=None):
    """Forest-local near marks (forked pines & kept hulls, close trunks, in-bowl crafts) for `sense` and `frame`."""
    if F is None:
        return []
    import sense as S

    marks = []
    # Nearest forks within 35 m
    for f in F.FORKS:
        d, b, r = S.from_me(c, f.x, f.y)
        if d <= 35.0:
            marks.append((d, f"fork:{f.name}", f"{f.name} (fork) · {S.rnd(d)} m {r} ({b:.0f})"))
    # Nearest unnamed old pines within 18 m
    for tx, ty, tr_r, tname in F.TRUNKS:
        if tname is not None:
            continue
        d, b, r = S.from_me(c, tx, ty)
        if d <= 18.0:
            marks.append((d, f"trunk:{tx:.0f},{ty:.0f}", f"pine trunk · {S.rnd(d)} m {r} ({b:.0f})"))
    # Active crafts inside the bowl only
    for o in crafts:
        if o is c or o.where == "ashore" or not F.inside(o.x, o.y):
            continue
        d, b, r = S.from_me(c, o.x, o.y)
        if d <= 35.0:
            marks.append((d, f"craft:{o.name} ({o.owner})", S.craft_line(w, c, o)))
    keeper = getattr(w, "forest", None)
    if keeper:
        for rec in keeper.kept():
            f = F.fork(rec["fork"])
            d, b, r = S.from_me(c, f.x, f.y)
            if d <= 35.0:
                label = f"{rec['name']} ({rec['owner']})"
                marks.append((d, f"craft:{label}", f"{label} · {S.rnd(d)} m {r} ({b:.0f}) · made fast in {f.name}"))
    marks.sort(key=lambda item: item[0])
    return marks[:6]
