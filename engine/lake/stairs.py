"""stairs.py: the Flight in words and in hands. Her water row on the helm and in the plain look, the board at its foot,
what the brow sees of it, and the crew's three verbs.

The water itself is flight.py (pure) under world.Stair; the tarn is tarn.py. Nothing
here decides what the water does. It says what is there, in the lake's marks (SYMBOLS.md), and puts a hand on a paddle or a
gate when a pilot asks.

Numbering, the same everywhere a pilot meets it: chambers 1 (the foot) to 5. Gates are numbered by the chamber under them:
gates 0 are the foot gates, gates 3 are the top gates of chamber 3, gates 5 are the summit gates.

The verbs (keep the hand's verbs, "or it can't be set wrong, and set wrong is the fickle part"; and
one verb for the gates ahead, so a climb is five workings and not twenty-one acts):
    paddle <gates> up|down      wind or drop the paddles at one set of gates
    gate <gates> open|shut      push or pull one set of gates (they move only on a level)
    work up|down                the whole of one step: pull the gates behind her shut, wind the paddles ahead, and stand by to
                                push the gates open and drop the paddles when the water makes its level
`work` checks nothing about how the flight is set. Set wrong, it makes a level half way and opens the gates onto a chamber
with a hand of water in it. That is the flight's to show.
"""
import math

import flight
import world as W

SIDE = {"N": "north", "E": "east", "S": "south", "W": "west"}
REACH = 80.0          # m from the foot gates, out on the approach or the lake, from which a crew will walk up and work it


def stair(w):
    return w.water.stair


def quietly(w, site, default, fn, *a):
    """One of the Flight's tellings, asked for on a path that every boat or every walker passes through (the brow's look, the
    helm's last row, who hears its news, the retina) or as one row of a frame that has other rows. A fault in it loses that
    telling and nothing else: the caller gets `default`, the lake's journal gets one line for the site, and the Flight's water
    goes on ("a fault takes the Flight out, never the lake"). Its water has its own guard, in
    world.Water.step, and that one does take the Flight out of use."""
    try:
        return fn(*a)
    except Exception as e:                              # noqa: BLE001
        try:
            stair(w).note(site, e)
        except Exception:                               # noqa: BLE001   not even the note may cost the caller its answer
            pass
        return default


ROW_LOST = "water: the Flight · her row here could not be told just now (a fault in the telling, written in the lake's journal); `lake flight` reads the board"


def stair_words(words):
    for j in range(1, W.FLIGHT_N):
        words = words.replace(f"the gates between chambers {j} and {j + 1}", f"gates {j}")
    return words


def lake_m(w):
    return w.water.level(W.FLIGHT.x0, W.FLIGHT.y0)


def spot(c):
    """Where she lies in the Flight's own water: reach (0 the approach, 1..n a chamber, n+1 the summit pound), metres along
    and across, and whether she points up it. None if she is not in its water."""
    cn = W.FLIGHT
    k, q = W.where(c.x, c.y)
    if q is not cn or not k:
        return None
    a = cn.along(c.x, c.y)
    return {"ri": cn.index(a), "along": a, "across": cn.across(c.x, c.y), "up": math.cos(math.radians(c.hdg - cn.bearing)) > 0}


def line(j):
    """Metres along the Flight at which gates j stand."""
    return W.FLIGHT.gate_list[j][0]


def gates_name(j, n=W.FLIGHT_N):
    return "the foot gates (gates 0)" if j == 0 else f"the summit gates (gates {n})" if j == n else f"gates {j}"


def gates_state(w, j):
    """One set of gates in a clause: open or shut, their paddles, and what leans on them."""
    st, d = stair(w).st, stair(w).d
    if st["gates"][j]:
        return "open" + (", paddles still up" if st["paddles"][j] else "")
    h = abs(flight.head(d, st, j, W.clamp(lake_m(w), -0.5, 0.5)))
    return ("shut, paddles up" if st["paddles"][j] else "shut") + (", on a level: they will move" if h < flight.LEVEL else f", {h:.1f} m of water leaning on them")


def level_words(w, i, hold=None, mem=None):
    """Chamber i's water in a clause, with which way it is going."""
    s, d = stair(w), stair(w).d
    x = s.st["levels"][i - 1]
    short = flight.full(d, i) - x
    over = x - flight.low(d, i)
    if hold is not None:
        short, over = hold(mem, f"fl:short{i}", short, 0.1), hold(mem, f"fl:over{i}", over, 0.1)
    words = "full" if short < 0.05 else "empty, at its low" if abs(over) < 0.05 else f"{short:.1f} m short of full" if over > 0 else f"{-over:.1f} m UNDER ITS LOW"
    net = (s.rate[i] - s.rate[i - 1]) / flight.area(d)          # m of level a second
    return words + (", rising" if net > 0.003 else ", falling" if net < -0.003 else "")


def marks(w):
    """Which chambers stand full and which empty, as two lists. The bottom chamber counts as empty whenever its foot gates
    stand open, and within 15 cm otherwise: it is on the lake's own level, and the lake leans several centimetres at this end."""
    s, d, n = stair(w), stair(w).d, stair(w).n
    lv = s.st["levels"]
    full = [flight.full(d, i) - lv[i - 1] < 0.05 for i in range(1, n + 1)]
    empty = [abs(lv[i - 1] - flight.low(d, i)) < 0.05 for i in range(1, n + 1)]
    empty[0] = (s.st["gates"][0] or abs(lv[0] - flight.low(d, 1)) < 0.15) and not full[0]
    return full, empty


def setting(w):
    """Which way the flight is set, in a sentence."""
    s, d, n = stair(w), stair(w).d, stair(w).n
    lv = s.st["levels"]
    full, empty = marks(w)
    if empty[0] and all(full[1:]):
        return "set for a boat going UP: the bottom chamber empty, every chamber above it full"
    if full[-1] and all(empty[:-1]):
        return "set for a boat going DOWN: the top chamber full, every chamber below it empty"
    if all(full):
        return "every chamber full: the last boat through went up. To go up, only the bottom chamber has to be emptied; to go down, every chamber below the top one"
    if all(empty):
        return f"every chamber empty: the last boat through went down. To go down, only the top chamber has to be filled; to go up, chambers 2 to {n} do, a lockful each from the tarn"
    span = lambda a_, b_: f"chamber {a_}" if a_ == b_ else f"chambers {a_} to {b_}"
    for k in range(2, n + 1):                           # a boat part way up leaves full chambers behind her and wants full ones ahead
        if all(full[:k - 1]) and not full[k - 1] and all(full[k:]):
            return f"being worked UP: {span(1, k - 1)} full behind a boat in chamber {k}" + (f", {span(k + 1, n)} full ahead of her" if k < n else ", the tarn ahead of her")
    for k in range(n - 1, 0, -1):                       # and one part way down leaves empty chambers behind her and wants empty ones ahead
        if all(empty[k:]) and not empty[k - 1] and all(empty[:k - 1]):
            return f"being worked DOWN: {span(k + 1, n)} empty behind a boat in chamber {k}" + (f", {span(1, k - 1)} empty ahead of her" if k > 1 else ", the lake ahead of her")
    return "not set for either way: " + ", ".join(f"{i} {'full' if full[i - 1] else 'empty' if empty[i - 1] else 'part full'}" for i in range(1, n + 1))


def against(w, up, tarn=None):
    """What a boat arriving is told about the flight ahead of her, before she spends water finding out.
    One clause for her row: how it is set for the way she is going, and the chain."""
    s, d, n = stair(w), stair(w).d, stair(w).n
    if s.fault:
        return s.OUT
    lv = s.st["levels"]
    full, empty = marks(w)
    if up:
        chain = " · THE SUMMIT IS CHAINED: the tarn can't spare a lockful, so the top chamber can't be filled for her" if s.tarn.chained() else ""
        short = [i for i in range(2, n + 1) if not full[i - 1]]
        if not short:
            return "the flight is set for a boat going up" + ("" if empty[0] else ", once its bottom chamber is let out to the lake") + chain
        return (f"THE FLIGHT IS NOT SET FOR A BOAT GOING UP: chamber{'s' if len(short) > 1 else ''} {', '.join(map(str, short))} above "
                f"{'are' if len(short) > 1 else 'is'} not full. Worked as it stands she will meet a chamber with no water to float in; "
                f"each wants a lockful let down from the tarn first (`lake flight`)" + chain)
    brim = [i for i in range(1, n) if not empty[i - 1]]
    if not brim:
        return "the flight is set for a boat going down" + ("" if full[-1] else ", once its top chamber is filled from the tarn"
                                                           + (": BUT THE SUMMIT IS CHAINED" if s.tarn.chained() else ""))
    return (f"below her, chamber{'s' if len(brim) > 1 else ''} {', '.join(map(str, brim))} {'are' if len(brim) > 1 else 'is'} not empty: worked down as it stands, "
            "her water goes over their gates to the lake (no cost to the tarn; a wet lockside)")


# ---- her row on the helm, and in the plain look ----------------------------------------------------------------------------
def _ends(c, sp, i):
    """How her hull lies against the two gate lines of chamber i: (metres her stern is inside the gates astern, metres her
    bow is short of the gates ahead, the gates astern, the gates ahead). Negative: that end lies through the gateway."""
    half = (c.hull or {"length": 0.0})["length"] / 2
    lo, hi = line(i - 1), line(i)
    if sp["up"]:
        return sp["along"] - half - lo, hi - (sp["along"] + half), i - 1, i
    return hi - (sp["along"] + half), sp["along"] - half - lo, i, i - 1


def row(w, c, mem=None, hold=None, rng=None, rel=None, brg=None):
    """`water:` for a craft in the Flight. With the helm's helpers (frame.hold and friends) numbers stand on their grains."""
    sp = spot(c)
    if sp is None:
        return None
    cn, s, n = W.FLIGHT, stair(w), stair(w).n
    h = c.hull or {"length": 0.0, "beam": 0.0}
    L, bm = h["length"], h["beam"]
    g = (lambda key, v, grain=0.2: hold(mem, "fl:" + key, v, grain)) if hold else (lambda key, v, grain=0.2: v)
    right, left = SIDE[W.point(cn.bearing + 90)], SIDE[W.point(cn.bearing - 90)]
    ri, off = sp["ri"], sp["across"]
    dep = w.water.depth(c.x, c.y)
    deep = f" · {dep:.1f} m deep, she draws {c.draft():.1f}"
    if ri == 0:                                     # the approach
        to_r, to_l = cn.half - off - bm / 2, cn.half + off - bm / 2
        dl = line(0) - sp["along"]
        txt = (f"water: the Flight's approach · {cn.width:g} m wide between the piles, she is {bm:.1f} · "
               + (f"ON THE {right.upper()} PILES" if to_r <= 0.1 else f"{g('r', to_r):.1f} m of water to the {right} piles")
               + " · " + (f"ON THE {left.upper()} PILES" if to_l <= 0.1 else f"{g('l', to_l):.1f} m to the {left}") + deep
               + f" · the foot gates (gates 0) {rng(mem, 'fl:foot', dl) if rng else f'{dl:.0f} m'} {'ahead' if sp['up'] else 'astern'}, {cn.narrow:g} m wide: {gates_state(w, 0)}")
        if sp["up"]:
            spare = (cn.narrow - bm) / 2
            txt += (" · she is on the gate's line" if abs(off) < 0.1 else f" · she is {g('gate', abs(off)):.1f} m {right if off > 0 else left} of the gate's line") + f", with {spare:.1f} m to spare each side in it"
            txt += " · " + against(w, True)
        return txt
    if ri <= n:                                     # a chamber
        stern, bow, ja, jf = _ends(c, sp, ri)
        txt = (f"water: chamber {ri} of {n} on the Flight · {cn.narrow:g} m wide, she is {bm:.1f}: {max(0.0, (cn.narrow - bm) / 2):.1f} m each side · "
               f"{level_words(w, ri, hold, mem)} · " + (f"ON THE FLOOR: {dep:.1f} m of water in it and she draws {c.draft():.1f}" if dep < c.draft() + 0.02 else f"{g('dep', dep, 0.1):.1f} m of water in it, she draws {c.draft():.1f}"))
        if L > 0:
            txt += " · " + (f"HER STERN LIES {g('st', -stern):.1f} m THROUGH THE GATEWAY ASTERN: those gates can't close on her" if stern < 0 else f"her stern {g('st', stern):.1f} m inside the gates astern")
            txt += " · " + ("her bow is at the gates ahead" if bow <= 0.3 else f"her bow {g('bw', bow):.1f} m short of the gates ahead")
        drawn = s.rate[ri] > 0.2 * s.q0 or s.rate[ri - 1] > 0.2 * s.q0
        txt += (f" · ahead: {gates_name(jf)}, {gates_state(w, jf)} · astern: {gates_name(ja)}, {gates_state(w, ja)}"
                + (" · the water is pulling her along the chamber: a touch on the engine holds her off the gates" if drawn else ""))
        return txt + (" · " + s.OUT if s.fault else "")   # a boat in a chamber is the one who most needs it
    # the summit pound
    bx, by, R = W.BASIN
    ux, uy = math.sin(math.radians(c.hdg)), math.cos(math.radians(c.hdg))
    def room(px, py):
        """Water between a point of her and the pound's bank; an end still in the summit gateway has the gateway's own room."""
        r = min(R - math.hypot(px - bx, py - by), cn.along(px, py) - line(n))      # its round bank, or the straight wall the gates are set in
        if abs(cn.across(px, py)) <= cn.narrow / 2 and cn.along(px, py) <= cn.s1:
            return max(r, cn.narrow / 2 - abs(cn.across(px, py)))
        return r
    bow, stern = room(c.x + ux * L / 2, c.y + uy * L / 2), room(c.x - ux * L / 2, c.y - uy * L / 2)
    in_gate = lambda px, py: cn.along(px, py) < line(n) and abs(cn.across(px, py)) <= cn.narrow / 2
    if in_gate(c.x - ux * L / 2, c.y - uy * L / 2) or in_gate(c.x + ux * L / 2, c.y + uy * L / 2):
        end = "stern" if in_gate(c.x - ux * L / 2, c.y - uy * L / 2) else "bow"
        return (f"water: the summit pound · {2 * R:g} m across and {W.FLIGHT_TOP:g} m above the lake, she is {L:g} long · HER {end.upper()} IS STILL THROUGH THE SUMMIT GATEWAY: "
                f"those gates can't close on her · {'her bow' if end == 'stern' else 'her stern'} {g('bow', bow if end == 'stern' else stern):.1f} m off the bank · the summit gates (gates {n}): {gates_state(w, n)}" + deep)
    gx, gy = cn.at(line(n))
    mb, md = W.bearing_of(gx - c.x, gy - c.y), math.hypot(gx - c.x, gy - c.y)
    where = (f"{rel(W.wrap180(mb - c.hdg))} {brg(mem, 'fl:top', mb)}" if rel and brg else f"toward {W.point(mb)} ({mb:.0f})")
    return (f"water: the summit pound · {2 * R:g} m across and {W.FLIGHT_TOP:g} m above the lake, she is {L:g} long · her bow "
            + ("ON THE BANK" if bow <= 0.1 else f"{g('bow', bow):.1f} m off the bank") + " · her stern " + ("ON THE BANK" if stern <= 0.1 else f"{g('stern', stern):.1f} m off the bank")
            + f" · the summit gates (gates {n}) {md:.0f} m {where}, {cn.narrow:g} m wide: {gates_state(w, n)}" + deep + " · " + against(w, False))


def _sees(ex, ey, ez, x, y, z):
    """A straight line of sight from an eye to a point, tested every 5 m against the land (the brow's own test, brow.sees)."""
    d = math.hypot(x - ex, y - ey)
    k = max(2, int(d / 5.0))
    for i in range(1, k):
        f = i / k
        if ez + (z - ez) * f <= W.ground(ex + (x - ex) * f, ey + (y - ey) * f):
            return False
    return True


VIEW = ("the Inflow", "the Stone", "the Cut's mouth", "the Lock", "the north buoy", "the Long Field", "the south buoy", "the Shallows", "the Strand", "the Weir", "the Brow cove", "the Brow")


def view_row(w, c):
    """What the climb is for: from a boat on the summit pound, 12 m over the water, which of the lake's places lie in sight.
    Worked out by straight lines against the land from an eye 2 m above her deck; by night it says only that the lake is dark."""
    sp = spot(c)
    if sp is None or sp["ri"] <= stair(w).n:
        return None
    if W.sky_words(w.hour) == "night":
        return "view: night · the lake is a darker dark below the five steps, and only what carries a light shows"
    ex, ey, ez = c.x, c.y, W.FLIGHT_TOP + 2.0
    seen, hid = [], []
    for name in VIEW:
        px, py, kind, _ = W.PLACES[name]
        pz = (W.ground(px, py) if W.water_kind(px, py) is None else 0.0) + 1.0
        d, b = math.hypot(px - ex, py - ey), W.bearing_of(px - ex, py - ey)
        (seen if _sees(ex, ey, ez, px, py, pz) else hid).append((d, f"{name} {W.point(b)} ({b:.0f}) {d / 1000:.1f} km" if d >= 1000 else f"{name} {W.point(b)} ({b:.0f}) {round(d / 10) * 10:.0f} m", name))
    seen.sort()
    return (f"view: {W.FLIGHT_TOP:g} m over the lake, the five steps falling away east below her · in sight {len(seen)}: " + " · ".join(s for _, s, _ in seen)
            + (" · hidden by the land: " + ", ".join(nm for _, _, nm in sorted(hid)) if hid else ""))


def nexts(w, c):
    """What a hand can do from here, for the helm's last row. Words to type, in the lake's backticks."""
    sp = spot(c)
    if sp is None:
        return ""
    n = stair(w).n
    ri = sp["ri"]
    if stair(w).fault:
        return "`lake flight` reads its board (the Flight is out of use)" + (" · `lake recover` brings her home" if 1 <= ri <= n else "")
    if ri == 0:
        return "`work up` (the foot gates) · `lake flight` reads its board"
    if ri <= n:
        return f"`work up` (gates {ri}) · `work down` (gates {ri - 1}) · `paddle <gates> up|down` · `gate <gates> open|shut` · `lake flight`"
    return f"`work down` (the summit gates) · `lake flight`"


# ---- the board -----------------------------------------------------------------------------------------------------------
def board(w, c=None, tarn=None):
    """The Flight read whole, summit first: every gate, every chamber, how it is set, and the tarn."""
    s, d, n = stair(w), stair(w).d, stair(w).n
    sp = spot(c) if c is not None else None
    here = ("" if sp is None else " · read from its approach" if sp["ri"] == 0 else f" · read from chamber {sp['ri']}" if sp["ri"] <= n else " · read from the summit pound")
    rows = [f"the Flight · {n} chambers up the Brow's north toe, {W.FLIGHT_TOP:g} m in {n * d['length_m']:g} · each chamber's top gates are the next one's bottom gates{here}"]
    if s.fault:
        rows.append(s.OUT)
    if s.found:                                         # "Say it on the board's first reading after an open"
        rows.append("since the lake opened: the paddles left up at " + " and ".join(gates_name(j) for j in s.found) + " were dropped by the keeper. Nothing is afloat at an open, "
                    "so no crew was standing by them. The water and the gates stand as they stood when the lake last stopped")
    for j in range(n, -1, -1):
        mark = "   <- she is in this one" if sp is not None and sp["ri"] == j and 1 <= j <= n else ""
        rows.append(f"  {gates_name(j)}: {gates_state(w, j)}" + ("; a crew is standing by them" if j in s.standing_by else ""))
        if j >= 1:
            rows.append(f"    chamber {j}: {level_words(w, j)} · {flight.depth_in(d, s.st, j):.1f} m of water in it{mark}")
    rows.append(setting(w))
    rows.append(tarn.words() if tarn is not None else "the tarn: nothing is attached above the summit here, so the pound never runs short (a bare world, not the lake)")
    rows.append("a boat that follows another the same way costs the tarn one lockful; turning the flight round costs four more (measured: flight_check.py)")
    rows.append("next: `work up` · `work down` · `paddle <gates> up|down` · `gate <gates> open|shut` · gates are 0 (the foot) to "
                f"{n} (the summit), or `ahead`, `astern`")
    return rows


# ---- from the brow ---------------------------------------------------------------------------------------------------------
def brow_rows(w, sees, eye, night):
    """What the stand on the Brow sees of the Flight ("it should read at a glance which way it's set (four
    bright steps, one dark), and water going over the gates should be seen"). By day only: at night it shows no light."""
    if night:
        return []
    s, d, n, cn = stair(w), stair(w).d, stair(w).n, W.FLIGHT
    ex, ey, _ = eye
    steps, hidden = [], []
    for i in range(1, n + 1):
        x, y = cn.at((line(i - 1) + line(i)) / 2)
        lv = s.st["levels"][i - 1]
        if not sees(x, y, flight.full(d, i) + 1.0):          # its gates and beams, a metre over a full chamber
            hidden.append(i)
            continue
        steps.append("bright" if flight.full(d, i) - lv < 0.1 else "dark" if lv - flight.low(d, i) < 0.1 else "half")
    if not steps:
        return ["the Flight · out of sight from here"]
    fx, fy = cn.at(line(0))
    dist, b = math.hypot(fx - ex, fy - ey), W.bearing_of(fx - ex, fy - ey)
    row = (f"the Flight · its foot {round(dist / 10) * 10:.0f} m {W.point(b)} ({b:.0f}) · {len(steps)} steps climbing west from the shore, from the bottom: "
           + ", ".join(steps) + " (a full chamber brims and catches the light; an empty one is a dark slot)")
    if not hidden:
        row += " · " + setting(w).split(":")[0]
    else:
        row += f" · chamber{'s' if len(hidden) > 1 else ''} {', '.join(map(str, hidden))} can't be seen from here"
    over = [i for i in range(1, n + 1) if s.over[i - 1] > 0.05 and i not in hidden]
    if over:
        row += " · white water is going over the gates of chamber" + ("s " if len(over) > 1 else " ") + ", ".join(map(str, over))
    else:
        moving = [i for i in range(1, n + 1) if abs(s.rate[i] - s.rate[i - 1]) / flight.area(d) > 0.003 and i not in hidden]
        if moving:
            row += " · it is being worked: chamber" + ("s " if len(moving) > 1 else " ") + ", ".join(map(str, moving)) + " changing"
    return [row]


# ---- the hand --------------------------------------------------------------------------------------------------------------
class Refused(Exception):
    pass


def which(tok, sp, n):
    """A set of gates from a pilot's word: a number, foot, summit, ahead or astern."""
    t = str(tok).lower()
    if t in ("foot", "bottom"):
        return 0
    if t in ("summit", "top"):
        return n
    if t in ("ahead", "astern"):
        if sp is None:
            raise Refused("`ahead` and `astern` mean something only from inside the Flight; give the gates a number, 0 (the foot) to " + f"{n} (the summit)")
        ri = sp["ri"]
        j = (ri if sp["up"] else ri - 1) if t == "ahead" else (ri - 1 if sp["up"] else ri)
        if not 0 <= j <= n:
            raise Refused(f"there are no gates {t} of her here")
        return j
    try:
        j = int(t)
    except ValueError:
        raise Refused(f"which gates? a number, 0 (the foot) to {n} (the summit), or `ahead`, `astern`, `foot`, `summit`: not {tok!r}")
    if not 0 <= j <= n:
        raise Refused(f"the Flight's gates are 0 (the foot) to {n} (the summit); there are no gates {j}")
    return j


def in_reach(c):
    """Can her crew walk to the Flight's gates from where she lies?"""
    cn = W.FLIGHT
    if spot(c) is not None:
        return True
    a = cn.along(c.x, c.y)
    return abs(cn.across(c.x, c.y)) < 30 and line(0) - REACH < a < line(0)


def in_gateway(crafts, j):
    """The craft whose hull lies through gates j, or None."""
    cn = W.FLIGHT
    for o in crafts:
        if o.where == "ashore" or abs(cn.across(o.x, o.y)) > cn.half:
            continue
        half = max(1.5, (o.hull or {"length": 0.0})["length"] / 2)
        if abs(cn.along(o.x, o.y) - line(j)) < half and (W.where(o.x, o.y)[1] is cn):
            return o
    return None


def lying_in(crafts, i, but=None):
    """A craft other than `but` whose middle lies in chamber i, or None."""
    for o in crafts:
        if o is but or o.where == "ashore":
            continue
        sp = spot(o)
        if sp is not None and sp["ri"] == i:
            return o
    return None


def far_end(way, j, n):
    """A step at gates j moves water between the chamber above them and the chamber below. One of the two is hers. The
    other is (chamber, the gates at its far end): above her going up, below her going down; (None, None) where the other
    side is the tarn's feeder or the lake."""
    if way == "up":
        return (j + 1, j + 1) if j < n else (None, None)
    return (j, j - 1) if j >= 1 else (None, None)


def beyond(far, way, n):
    """What a chamber is one water with while the gates at its far end stand open."""
    if way == "up":
        return "the summit pound" if far == n else f"chamber {far + 1}"
    return "the lake" if far == 0 else f"chamber {far}"


def _check(w, c):
    if stair(w).fault:                                  # the first door of every hand's verb (once `work up` with the paddles
        raise Refused(stair(w).OUT)                     # ahead already up skipped the one call that refused, and a crew "stood by" water that would never move)
    if c is None or c.where == "ashore":
        raise Refused("the Flight is worked from a boat's own crew: launch first. `lake flight` reads its board from anywhere near it, and `lake brow` sees its steps")
    if not in_reach(c):
        raise Refused(f"you have to be in the Flight, or within {REACH:.0f} m of its foot gates, for your crew to walk up and work it")
    sp = spot(c)
    if c.s.get("sog", 0) > 0.7 and not (sp and 1 <= sp["ri"] <= stair(w).n):
        raise Refused("stop her first: you can't step off with a windlass at that speed")
    return sp


def _try(fn, *a, **k):
    try:
        return fn(*a, **k)
    except flight.Refused as e:
        raise Refused(stair_words(str(e)))


def paddle(w, c, crafts, tok, up):
    sp = _check(w, c)
    s = stair(w)
    j = which(tok, sp, s.n)
    if s.st["paddles"][j] == up:
        return [f"the paddles at {gates_name(j)} are already {'up' if up else 'down'}"]
    _try(s.paddle, j, up)
    h = flight.head(s.d, s.st, j, W.clamp(lake_m(w), -0.5, 0.5))
    below = "the lake" if j == 0 else f"chamber {j}"
    above = "the tarn's feeder" if j == s.n else f"chamber {j + 1}"
    if not up:
        return [f"the paddles at {gates_name(j)} are dropped"]
    if s.st["gates"][j]:
        return [f"the paddles at {gates_name(j)} are wound up, with the gates standing open: nothing moves until they are shut"]
    # The bare hand is free, and says what a crew at these gates can see ("No level, no refusal, no warning"):
    # a chamber whose far gates stand open is one water with what lies beyond them and will never make a level here, and
    # another boat's chamber is her water.
    see = ""
    if j < s.n and s.st["gates"][j + 1]:
        see += (f" · BUT {gates_name(j + 1)} stand open above chamber {j + 1}: it is one water with {beyond(j + 1, 'up', s.n)} and will not run down "
                f"to a level. The water keeps coming until these paddles are dropped or those gates are shut")
    if j >= 1 and s.st["gates"][j - 1]:
        see += (f" · BUT {gates_name(j - 1)} stand open below chamber {j}: it is one water with {beyond(j - 1, 'down', s.n)} and can't rise to a level. "
                f"{above[0].upper() + above[1:]} keeps running until these paddles are dropped or those gates are shut")
    for i in (j + 1, j):
        o = lying_in(crafts, i, c) if 1 <= i <= s.n else None
        if o is not None:
            see += f" · {o.name} lies in chamber {i}: it is her water you are moving"
    return [f"you wind up the paddles at {gates_name(j)}: " + (f"{above} runs down into {below}, {abs(h):.1f} m of head" if h > flight.LEVEL else
            f"{below} stands {abs(h):.1f} m higher than {above}, and runs back up" if h < -flight.LEVEL else "the water each side is level already") + see]


def gate(w, c, crafts, tok, want_open):
    sp = _check(w, c)
    s = stair(w)
    j = which(tok, sp, s.n)
    if s.st["gates"][j] == want_open:
        return [f"{gates_name(j)} are already {'open' if want_open else 'shut'}"]
    o = None if want_open else in_gateway(crafts, j)
    if o is not None:
        raise Refused(f"{o.name} lies through the gateway: {gates_name(j)} can't close on her. Her whole length has to be inside the chamber")
    _try(s.gate, j, want_open, lake_m(w), False)
    return [f"{gates_name(j)} are " + ("pushed open" if want_open else "pulled shut")]


def work(w, c, crafts, way):
    """One whole step of the staircase: the gates behind her shut, the paddles ahead up, and a crew standing by."""
    way = str(way).lower()
    if way not in ("up", "down"):
        raise Refused("work up (toward the summit) or work down (toward the lake)")
    sp = _check(w, c)
    s, n = stair(w), stair(w).n
    if sp is None:
        if way == "down":
            raise Refused("you are on the lake below the Flight: there is nothing to work down")
        ri = 0                                           # standing off its foot: the same as lying in the approach
    else:
        ri = sp["ri"]
    if way == "up":
        if ri > n:
            raise Refused("you are on the summit pound: there is nothing above it but the tarn")
        j, behind = ri, (ri - 1 if ri >= 1 else None)
    else:
        if ri == 0:
            raise Refused("you are at the foot: the lake is below you")
        j, behind = ri - 1, (ri if ri <= n else None)
    if s.st["gates"][j]:
        return [f"{gates_name(j)} stand open: go on {way}"]
    # The far end of the step (seen from the second boat up. The first had left the summit gates open, so chamber 5 was
    # the pound's own water, and her `work up` in chamber 4 ran the tarn down the whole stair with no level to come). A step
    # moves water between her chamber and the one beyond gates j. Shutting the gates behind her closes hers. The other has a
    # far end too, and a crew looks at it before they draw: a boat lying in it is not worked under; its far gates are pulled
    # shut if they stand open, unless a hull lies through them; paddles left up there are dropped. All refusals come first.
    other, far = far_end(way, j, n)
    if other is not None:
        o = lying_in(crafts, other, c)
        if o is not None:
            raise Refused(f"{o.name} lies in chamber {other}, the chamber this step would {'draw down' if way == 'up' else 'fill'}: a crew does not move the "
                          f"water under another boat. Wait for her to go on, or agree it with her and use the bare `paddle {j} up`. Nothing is wound")
        if s.st["gates"][far]:
            o = in_gateway(crafts, far)
            if o is not None:
                raise Refused(f"{o.name} lies through {gates_name(far)}, which stand open at the far end of chamber {other}: they can't close on her, and "
                              f"while they are open chamber {other} is one water with {beyond(far, way, n)} and will never make a level with yours. "
                              f"Nothing is wound. When she is clear, `work {way}` again")
        elif s.st["paddles"][far] and far in s.standing_by:
            raise Refused(f"a crew is standing by {gates_name(far)} with their paddles up, working chamber {other}: wait for their level. Nothing is wound")
    said = []
    if behind is not None and s.st["gates"][behind]:
        o = in_gateway(crafts, behind)
        if o is not None:
            raise Refused(f"{o.name} lies through the gateway astern: {gates_name(behind)} can't close on her. Take her whole length into the chamber first")
        _try(s.gate, behind, False, lake_m(w), False)
        said.append(f"{gates_name(behind)} are pulled shut behind her")
    if behind is not None and s.st["paddles"][behind]:
        _try(s.paddle, behind, False)
        said.append(f"the paddles at {gates_name(behind)}, left up, are dropped")
    if other is not None:
        if s.st["paddles"][far]:
            _try(s.paddle, far, False)
            said.append(f"the paddles at {gates_name(far)}, left up, are dropped")
        if s.st["gates"][far]:
            _try(s.gate, far, False, lake_m(w), False)
            said.append(f"{gates_name(far)}, left open {'above' if way == 'up' else 'below'} chamber {other}, are pulled shut first")
    h = flight.head(s.d, s.st, j, W.clamp(lake_m(w), -0.5, 0.5))
    if not s.st["paddles"][j]:
        _try(s.paddle, j, True)
    s.standing_by.add(j)
    below = "the lake" if j == 0 else f"chamber {j}"
    above = "the tarn's feeder" if j == n else f"chamber {j + 1}"
    flow = (f"{above} runs down into {below}" if h > flight.LEVEL else f"{below} runs back up into {above}" if h < -flight.LEVEL else "the water each side is level already")
    if way == "up" and 1 <= j < n and flight.full(s.d, j + 1) - s.st["levels"][j] > 0.05:
        # a crew can see the chamber above is not full; they work it as ordered and say what they see
        meet = (s.st["levels"][j - 1] + s.st["levels"][j]) / 2
        flow += (f". Chamber {j + 1} is not full: the two will meet {flight.full(s.d, j) - meet:.1f} m under the level these gates want, "
                 f"with {max(0.0, meet - flight.floor(s.d, j + 1)):.1f} m of water beyond them")
    return ["you step off with the windlass. " + "; ".join(said + [f"the paddles at {gates_name(j)} are wound up and {flow}"])
            + ". When the water makes its level the gates will be pushed open and the paddles dropped; `lake look` says when"]
