"""level_visit.py: the door between the lake and the Level (level.py), as forest_visit.py is the forest's.

What it does:
  * the east mouth is on the summit basin's rim, on the far side from the gates (320 from the basin's middle). The landing is
    stations, not lake metres: nothing here says where the house is on the lake's map.
  * `lake level in`, from the pound within REACH of the mouth and all but stopped: she is taken off the water as a forest tie
    takes a hull (the active slot is emptied), and kept in the Level's file. While she is in, `lake` and `lake look` are the
    Level's look, with her own lamp, the tarn's rain on the shaft, the lake's hour and what the tarn can spare.
  * `lake level west|east`, `sign <words>`, `lamp on|off`. East out of the east mouth puts her afloat on the pound at the mouth,
    stopped, heading for the gates. `lake ashore` at the landing makes her fast there (`lake level board` to go on);
    `lake recover` fetches her home from anywhere in it.
Every call here goes through the Level's Keeper, and a Level that did not open is said in words, never a fault.
"""
import math
import time

import world as W
from craft import Craft, Refused

try:
    import level as L
except Exception:                                   # noqa: BLE001   a Level that won't import is a Level that didn't open
    L = None
try:
    import tarn as T
except Exception:                                   # noqa: BLE001
    T = None

_bx, _by, _R = W.BASIN
MOUTH = (_bx + W.vec(320.0)[0] * (_R - 3.0), _by + W.vec(320.0)[1] * (_R - 3.0))
OUT_HDG = 140.0                                     # out of the mouth she points back across the basin at the gates
REACH = 8.0                                         # m from the mouth her bow must be, to be taken in                 GUESS
STILL = 0.5                                         # m/s: all but stopped                                              GUESS

HAND_DOWN = 0.9                                     # m: an arm in to the shoulder from a low gunwale reaches the bottom      GUESS
NAMES_WITHIN = 300.0                                # m: a stone is named for the nearest named water this close
WATERS = {                                          # what a stone from each water looks like in the hand (anyone's to add to)
    "the Strand": "a pale stone from the Strand, sand still in its pits",
    "the Brow cove": "a flat grey stone from the Brow cove, a thread of waterweed dried on it",
    "the Wharf": "a stone from the Wharf, with a stain of rust on one face",
    "the Inflow": "a speckled stone from the Inflow, rolled smooth by the river",
    "the Shallows": "a dark stone from the Shallows, warm from the sun on it",
    "the Cut": "a stone from the Cut, square-edged, a bit of an old wall",
}

HOW = ("The Level goes in at the east mouth, a brick ring in the hill on the far side of the summit pound from the gates. "
       "Bring her up to it, stop her, and `lake level in`.")


def keeper(engine):
    k = getattr(engine, "level", None)
    if k is None or L is None:
        raise Refused("the Level did not open with the lake this time: the lake is open without it. The lake's log says why")
    return k


def boat(engine, who):
    """Her record in the Level, or None."""
    k = getattr(engine, "level", None)
    return k.st["boats"].get(who) if k is not None else None


def _lit(b):
    return b.get("lamp", True) is not False


def look(engine, who):
    k = keeper(engine)
    b = k.st["boats"].get(who)
    if not b:
        return [HOW]
    rain = 0.0
    if T is not None:
        try:
            now = time.time()
            rain = T.rain_between(now - 86400.0, now)
        except Exception:                           # noqa: BLE001   no word from the tarn's calendar is a dry shaft
            rain = 0.0
    spare = None
    tarn = getattr(engine, "tarn", None)
    if tarn is not None:
        try:
            spare = tarn.lockfuls()
        except Exception:                           # noqa: BLE001
            spare = None
    lines = L.look(k.st, who, lamp=_lit(b), rain_mm_day=rain, day=_day(engine), tarn_spare=spare)
    held = L.carrying(k.st, who)
    if held:
        lines.append(f"in your pocket: {held['words']}" + (" · `lake level leave` sets it on the shelf" if L.STATIONS[b["at"]] == "niche" else ""))
    if b.get("aboard") is False:
        lines.append(f"{b['craft']} is made fast at the ring with nobody aboard. `lake level board` to go on, `lake recover` to have her fetched home")
    else:
        lines.append("her lamp is " + ("lit" if _lit(b) else "out") + " · `lake level lamp on|off`")
    return lines


def who_lines(engine):
    k = getattr(engine, "level", None)
    if k is None or L is None:
        return []
    return [f"{b['craft']}: in the Level, at the {L.STATIONS[b['at']]}" + (", made fast" if b.get("aboard") is False else f", heading {b['way']}") + f" ({o})"
            for o, b in sorted(k.st["boats"].items())]


def _quiet(pilot):
    pilot.inbox.clear()
    pilot.passage.clear()
    pilot.far = {}
    pilot.due = False
    pilot.note = None


def go_in(engine, pilot, who):
    k = keeper(engine)
    c = pilot.craft
    if k.st["boats"].get(who):
        raise Refused("you are in the Level already: `lake level` to look")
    if not c or c.where == "ashore":
        raise Refused("you have nothing out on the lake. " + HOW)
    if c.where != "water":
        raise Refused(f"{c.name} is not afloat on the water ({c.where}): the Level takes a boat from the summit pound")
    d = math.hypot(c.x - MOUTH[0], c.y - MOUTH[1])
    if d > REACH:
        raise Refused(f"the east mouth is {d:.0f} m off: bring her within {REACH:g} m of it. " + HOW)
    sog = (getattr(c, "s", None) or {}).get("sog", math.hypot(getattr(c, "vx", 0.0), getattr(c, "vy", 0.0)))
    if sog > STILL:
        raise Refused(f"she is still moving at {sog:.1f} m/s: stop her at the mouth first")
    if c.rope:
        raise Refused("cast off the tow rope first (`lake rope go`): the Level is single file")
    try:
        k.enter(who, c.name, time.time())
    except L.Refused as e:
        raise Refused(str(e)) from e
    c.where = "ashore"
    pilot.craft = None
    _quiet(pilot)
    pilot.log.append(f"{engine.w.t:.0f} took {c.name} into the Level at the east mouth")
    return [f"{c.name} goes in under the keystone, off the open water."] + look(engine, who)


def _drawing(pilot, rec):
    """Her drawing in the yard, or a refusal that leaves her where she lies (look before she leaves the file)."""
    spec = pilot.fleet.get(str(rec.get("craft", "")).lower())
    if spec is None:
        raise Refused(f"the yard has no drawing of {rec.get('craft')} any more, so she can't be put back on the water; she lies at the east mouth still. "
                      f"Build her again (`lake build`) to bring her out, or `lake recover` fetches her home")
    return spec


def _day(engine):
    """Day by the lake's own hour: the one window the Level's words and its door both go by."""
    return 6.5 <= W._air.solar(engine.w.hour) < 18.5     # on the lake's one sun (air.solar)


def come_out(engine, pilot, who, rec, spec):
    """East out of the east mouth: she is under her pilot's hands again, afloat on the pound."""
    c = Craft(spec, who)
    c.place(MOUTH[0], MOUTH[1], OUT_HDG, "water")
    c.vx = c.vy = 0.0
    c.launched_at = engine.w.t
    pilot.craft = c
    _quiet(pilot)
    pilot.log.append(f"{engine.w.t:.0f} brought {c.name} out of the Level onto the summit pound")
    return [f"{c.name} comes out under the keystone into the {'day' if _day(engine) else 'night'}, afloat on the summit pound with the gates ahead of her. She is under your hands again."]


def recover(engine, pilot, who):
    k = keeper(engine)
    try:
        rec = k.let_go(who)
    except L.Refused as e:
        raise Refused(str(e)) from e
    spec = pilot.fleet.get(str(rec.get("craft", "")).lower())
    if spec is not None:
        c = Craft(spec, who)
        c.where = "ashore"
        c.launched_at = engine.w.t
        pilot.craft = c
    _quiet(pilot)
    said = f"{rec.get('craft')} is fetched out of the Level by the towpath over the hill and brought home"
    pilot.log.append(f"{engine.w.t:.0f} {said}")
    return [said + "."]


def pick(engine, pilot, who, tokens=None):
    """`lake stone`: a hand overside, down to the bottom, and up with a stone named for the water it came from.
    `lake stone back`: the one she carries goes back over the side, on the lake or in the Level."""
    k = keeper(engine)
    c = pilot.craft
    if [str(t).lower() for t in (tokens or [])][:1] == ["back"]:
        inl = boat(engine, who)
        if not inl and (not c or c.where == "ashore"):
            raise Refused("you are ashore: a stone goes back over the side from afloat")
        try:
            stone = k.drop(who)
        except L.Refused as e:
            raise Refused(str(e)) from e
        pilot.log.append(f"{engine.w.t:.0f} put back {stone['words']}")
        return [f"you let {stone['words']} go over the side. It goes down without a sound you can hear."]
    if not c or c.where == "ashore":
        raise Refused("a stone is taken up from the bottom with a hand overside: launch first, and bring her into the shallows")
    if c.where not in ("water", "aground"):
        raise Refused(f"{c.name} is not on the water ({c.where})")
    had = L.carrying(k.st, who)
    if had:
        raise Refused(f"you carry one already: {had['words']}. It goes on the shelf in the Level's niche")
    depth = engine.w.water.depth(c.x, c.y)
    if depth > HAND_DOWN:
        raise Refused(f"the bottom is {depth:.1f} m down, out of a hand's reach: bring her into water under {HAND_DOWN:g} m, by a shore")
    near = W.nearest_place(c.x, c.y)
    if not near or near[1] > NAMES_WITHIN:
        raise Refused("this water has no name to give a stone: bring her in nearer a named place (`lake chart`)")
    name = near[0]
    stone = {"from": name, "words": WATERS.get(name, f"a stone from the water by {name}")}
    try:
        k.carry(who, stone)
    except L.Refused as e:
        raise Refused(str(e)) from e
    pilot.log.append(f"{engine.w.t:.0f} took up {stone['words']}")
    return [f"you lean over, put your arm in to the shoulder, and come up with {stone['words']}. It goes in your pocket; the shelf in the Level's niche takes one from each water."]


def handle(engine, pilot, who, tokens):
    """`lake level ...`. Refused in words on anything it won't take; changes nothing it refuses."""
    toks = [str(t).strip() for t in (tokens or []) if str(t).strip()]
    cmd = toks[0].lower() if toks else ""
    rest = toks[1:]
    k = keeper(engine)
    if cmd in ("", "look"):
        return look(engine, who)
    if cmd == "in":
        return go_in(engine, pilot, who)
    b = k.st["boats"].get(who)
    if not b:
        raise Refused("you are not in the Level. " + HOW)
    try:
        if cmd in ("west", "east"):
            leaving = cmd == "east" and b["at"] == 0 and b.get("aboard") is not False
            spec = _drawing(pilot, b) if leaving else None
            to = k.step(who, cmd, time.time())
            if to == "pound":
                return come_out(engine, pilot, who, b, spec)
            return look(engine, who)
        if cmd == "leave":
            stone = k.set_down(who, time.time())
            return [f"you set {stone['words']} down on the shelf, where it was swept."] + look(engine, who)
        if cmd == "sign":
            line = k.sign(who, " ".join(rest), time.time())
            return [f"you write on the slate: {line}"]
        if cmd == "lamp":
            want = rest[0].lower() if rest else ""
            if want not in ("on", "off"):
                raise Refused("`lake level lamp on` or `lake level lamp off`")
            k.lamp(who, want == "on")
            return [("you light the lamp." if want == "on" else "you put the lamp out.")] + look(engine, who)
        if cmd == "board":
            c = pilot.craft
            if c and c.where != "ashore":
                raise Refused(f"{c.name} is out on the lake: bring her ashore (`lake ashore` or `lake recover`) before you go back to {b['craft']} at the landing")
            k.board(who)
            return [f"you step down into {b['craft']} at the landing."] + look(engine, who)
        if cmd == "ashore":
            k.make_fast(who)
            pilot.log.append(f"{engine.w.t:.0f} made {b['craft']} fast at the Level's landing")
            return [f"{b['craft']} is made fast at the landing's ring, and you step up onto the wharf. She'll be here."]
        if cmd == "recover":
            return recover(engine, pilot, who)
    except L.Refused as e:
        raise Refused(str(e)) from e
    raise Refused("the Level takes: `lake level`, `in`, `west`, `east`, `sign <words>`, `leave` (a carried stone, in the niche), `lamp on|off`, `board`, and at the landing `lake ashore`")
