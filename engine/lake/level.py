#!/usr/bin/env python3
"""level.py: the Level, a way through the Brow. One dark water from the summit pound to a landing above the house.

The human behind this repository asked whether something should go through the mountain ("It doesn't have to be
rational, it just has to be craftful").

What it is, said once here:
  * a passage of STATIONS, not lake geometry. Like the mist forest and the cove it is its own place with its own file.
    Nothing in world.py's ground, canals or air knows it is here, so nothing they prove can be moved by it.
  * worked by steps, as the Flight is: one order takes a boat one station on, or one back.
  * single file. A boat goes into a length only if every boat already in it is going her way. The niche is the one
    passing place; the summit pound and the landing are open water at either end.
  * the lamp matters: with it she is told what it shows, without it touch and sound.
  * the long reach, past the niche, is where the dark is worth choosing: with the lamp out its crown is glow-worms. Through its
    south wall she hears the tarn's feeder, and how it sounds is how much the tarn can spare (look()'s tarn_spare).
  * the niche keeps a register: a dated line from every boat that wants to leave one. It is kept across a close.
  * it is as long as it is good, not as long as the hill is thick (ground() says near 900 m at the pound's level).
  * it keeps one number, `through`: a boat for every whole passage, pound to landing or landing to pound.
    Nothing says it. The first dark's brick wears with it at boot height, from the legging boards that hang at
    the east mouth; the niche's cairn reads the same number, so the brick and the stones can never disagree.

The words are data (level_words.json beside this file), so whoever was asked for a station's words can write them
without touching this. Spoiled words fall back to the ones built in below; a spoiled state file is set aside.
A fault in here must never keep the lake shut: attach() is called in a try, like the forest's.

Run:  python3 -I level.py [file]     prints the Level as a boat would meet it, west then east; writes nothing
"""
import json
import os
import sys
import time

STATIONS = ("east mouth", "first dark", "shaft", "niche", "long reach", "bend", "west mouth", "landing")
PASSING = ("niche", "landing")             # where boats may lie together; anywhere else is a length, and single file
STEP_S = 40.0                              # lake seconds one step costs her                                        GUESS
SLATE = 160                                # the longest line the slate takes
SHOWN = 3                                  # lines of the register a boat at the niche is shown unasked
V = 1

BUILT_IN = {"v": 1, "stations": [
    {"id": "east mouth",
     "lamp": "The east mouth: a ring of brick in the summit pound's hill side, a year cut in its keystone. The water goes in black and level. Her lamp finds ten metres of wet wall and a chain along it to haul by.",
     "dark": "The east mouth, with no lamp: a cold breath out of the hill, and the pound's light giving out a boat's length in. There is a chain along the wall, by the sound of it.",
     "east": "Ahead the east mouth is a doorway of day, and through it the summit pound, with the gates across the water."},
    {"id": "first dark",
     "lamp": "The first dark. Astern the day is a coin, with the pound's light in it. The brick sweats under the lamp, and now and then a drop lets go of the crown: you hear it land before you see where.",
     "dark": "The first dark. Astern the day is a coin; ahead there is nothing at all. Her gunwale finds the wall and follows it. Drops fall, some of them on you.",
     "east": "The coin of day ahead is growing."},
    {"id": "shaft",
     "lamp": "Under the shaft. Straight up, a very long way, {coin}. {rain} The air moves here: cold coming down, the lamp's smoke going up.",
     "dark": "Under the shaft. You know it by the air on your face before you look up: {coin}, a very long way off. {rain}",
     "coin_day": "a coin of sky", "coin_night": "a coin of night with one star in it",
     "rain_heavy": "The mountain's rain is coming down it in a bright rope and drumming on her.",
     "rain_light": "A little rain falls the whole height of it and ticks on her deck.",
     "rain_none": "It is dry: dust turns in its light and nothing falls."},
    {"id": "niche",
     "lamp": "The niche. The wall opens into a shelf as long as a boat, with a ring to make fast to. A slate register hangs on a nail, its pencil on a string. Two boats can pass here and nowhere else.",
     "dark": "The niche, by touch: the wall falls away under your hand, there is an iron ring, and something flat on a nail that knocks when you find it. A slate. You could not read it without a light."},
    {"id": "long reach",
     "lamp": "The long reach. Straight brick for as far as the lamp goes, and the lamp does not go far: only your own light walking ahead of you on the water. Up on the crown, beyond its reach, something pricks and goes out. {tarn}",
     "dark": "The long reach, with no lamp. Wait, and let your eyes come. The crown of the tunnel is not black: it is pricked all over with glow-worms, small cold blue lights, more of them the longer you look, and the still water under her keeps every one. You are going through the hill between two skies. {tarn}",
     "tarn_full": "Through the south wall there is a steady hum, like a kettle a long way off: the tarn's feeder, running full.",
     "tarn_mid": "Through the south wall you can hear the tarn's feeder running, with a catch in it now and then.",
     "tarn_low": "Through the south wall the tarn's feeder is a trickle that stops and starts. The hill is nearly dry.",
     "tarn_dry": "You listen at the south wall for the tarn's feeder, and there is nothing. The hill is dry, and the summit gates will be chained."},
    {"id": "bend",
     "lamp": "The bend. The wall turns away under the lamp and the coin of day astern goes out. For a boat's length the lamp is the only light there is. Then, ahead, water talking over stone: the brook.",
     "dark": "The bend. The wall turns under your hand and the coin astern goes out. Nothing, and then, ahead, water talking over stone: the brook.",
     "east": "The wall turns, the brook's voice falls astern, and far ahead a coin of day comes out of the dark."},
    {"id": "west mouth",
     "lamp": "The west mouth. Light: green first, from the ferns on the portal, and then the whole day. The brook is loud on your left hand, leaving over its weir.",
     "dark": "The west mouth. Light: green first, from the ferns on the portal, and then the whole day. The brook is loud on your left hand, leaving over its weir.",
     "night": "The west mouth. The dark changes: stars in an arch, and air that smells of rosemary. The brook is loud on your left hand, leaving over its weir.",
     "east": "The brick ring takes her in again, out of the day."},
    {"id": "landing",
     "lamp": "The landing. A small basin under the hill's west side, a timber wharf and a ring. Below you a dry-stone wall with a gap in it, rosemary growing in the gap, and the house; past its roof, the river. You can make fast here.",
     "dark": "The landing. A small basin under the hill's west side, a timber wharf and a ring. Below you a dry-stone wall with a gap in it, rosemary growing in the gap, and the house; past its roof, the river. You can make fast here.",
     "night": "The landing, by night. A small basin, a wharf, a ring. Below you a lit window, and the wall with the gap in it by the smell of the rosemary. The river is a paler line beyond the roof."},
]}


class Refused(Exception):
    """An order the Level won't take, with the reason as its words."""


def _valid(w):
    try:
        ss = w["stations"]
        return [s["id"] for s in ss] == list(STATIONS) and all(isinstance(s.get("lamp"), str) and s["lamp"].strip() and isinstance(s.get("dark"), str) and s["dark"].strip() for s in ss)
    except Exception:                      # noqa: BLE001
        return False


def load_words(path=None):
    """(words, said): the words file beside this one, or the built-in ones with a line saying why."""
    path = path or os.path.join(os.path.dirname(os.path.realpath(__file__)), "level_words.json")
    if not os.path.exists(path):
        return BUILT_IN, ""
    try:
        w = json.load(open(path, encoding="utf-8"))
    except Exception as e:                 # noqa: BLE001
        return BUILT_IN, f"the Level's words would not read ({type(e).__name__}); she is told in the built-in ones"
    if not _valid(w):
        return BUILT_IN, "the Level's words are missing a station or a voice; she is told in the built-in ones"
    return w, ""


WORDS, WORDS_SAID = load_words()


def fresh():
    return {"v": V, "boats": {}, "register": [], "through": 0, "shelf": [], "carried": {}}


def where(st, owner):
    """(station number, 'west' | 'east') or None when she is not in the Level."""
    b = st["boats"].get(owner)
    return (b["at"], b["way"]) if b else None


def _length(i):
    """Which single-file length a station is in: 'east', 'west', or None at a passing place."""
    n = STATIONS[i]
    if n in PASSING:
        return None
    return "east" if i < STATIONS.index("niche") else "west"


def _against(st, owner, i, way):
    """The first boat already in station i's length going the other way, or None."""
    ln = _length(i)
    if ln is None:
        return None
    for o, b in st["boats"].items():
        if o != owner and _length(b["at"]) == ln and b["way"] != way:
            return b
    return None


def enter(st, owner, craft, now):
    """From the summit pound, in at the east mouth, heading west."""
    if owner in st["boats"]:
        raise Refused("she is in the Level already")
    other = _against(st, owner, 0, "west")
    if other:
        raise Refused(f"{other['craft']} is coming east through that length: wait on the pound until she is out, there is no passing short of the niche")
    st["boats"][owner] = {"craft": craft, "at": 0, "way": "west", "t": now, "in": now, "from": 0}
    return STATIONS[0]


def step(st, owner, way, now):
    """One station on. Returns the station she comes to, or 'pound' when she leaves by the east mouth."""
    b = st["boats"].get(owner)
    if not b:
        raise Refused("she is not in the Level: it is entered from the summit pound, at the east mouth")
    if b.get("aboard") is False:
        raise Refused(f"{b['craft']} is made fast at the landing with nobody aboard: `lake level board` first")
    if way not in ("west", "east"):
        raise Refused("the Level runs west to the landing and east to the pound")
    to = b["at"] + (1 if way == "west" else -1)
    if to >= len(STATIONS):
        raise Refused("the landing is the head of it: there is no water further west, only the brook going down to the house")
    if to < 0:
        if b.get("from") == len(STATIONS) - 1:        # a whole passage east, from the landing out onto the pound
            st["through"] = st.get("through", 0) + 1
        del st["boats"][owner]
        return "pound"
    other = _against(st, owner, to, way)
    if other:
        raise Refused(f"{other['craft']} is coming the other way through that length: wait here until she is clear")
    b["at"], b["way"], b["t"] = to, way, now
    b.pop("hauled", None)
    if to == len(STATIONS) - 1 and b.get("from") == 0:  # a whole passage west, from the east mouth to the landing
        st["through"] = st.get("through", 0) + 1
        b["from"] = to
    return STATIONS[to]


def haul(st):
    """At an open: any boat lying in a length is hauled to the niche, so a boat nobody is in can't block the way for good
    (a length is single file, and the lake shuts with boats wherever they were left). Returns the owners hauled. Each is
    told at her next look, until she is stepped again."""
    ni, hauled = STATIONS.index("niche"), []
    for owner, b in st["boats"].items():
        if _length(b["at"]) is not None:
            b["hauled"] = STATIONS[b["at"]]
            b["at"] = ni
            hauled.append(owner)
    return hauled


def sign(st, owner, words, now):
    b = st["boats"].get(owner)
    if not b or STATIONS[b["at"]] != "niche":
        raise Refused("the register hangs in the niche, and nowhere else")
    words = " ".join(str(words).split())
    if not words:
        raise Refused("the pencil wants words")
    if len(words) > SLATE:
        raise Refused(f"the slate takes a line of {SLATE} letters at most; that one is {len(words)}")
    st["register"].append({"t": now, "owner": owner, "craft": b["craft"], "way": b["way"], "words": words})
    return read(st, 1)[0]


def carrying(st, owner):
    """The stone she carries, or None (stones carried from the lake's waters to the niche's shelf)."""
    return st.setdefault("carried", {}).get(owner)


def carry(st, owner, stone):
    """She takes up a stone: {"from": the water's name, "words": what it looks like}. One at a time."""
    had = carrying(st, owner)
    if had:
        raise Refused(f"you carry one already: {had['words']}. Set it down on the niche's shelf first")
    st["carried"][owner] = {"from": str(stone["from"]), "words": str(stone["words"])}
    return st["carried"][owner]


def drop(st, owner):
    """She puts her stone back over the side, wherever she is afloat (a refused stone must not fill a pocket for good)."""
    stone = carrying(st, owner)
    if not stone:
        raise Refused("you carry no stone to put back")
    del st["carried"][owner]
    return stone


def set_down(st, owner, now):
    """At the niche: her stone goes on the shelf, kept by its water and never by its bringer. No two from the same water."""
    b = st["boats"].get(owner)
    stone = carrying(st, owner)
    if not stone:
        raise Refused("you carry no stone. They are taken up by hand from the lake's shallows (`lake stone`)")
    if not b or STATIONS[b["at"]] != "niche":
        raise Refused("the shelf is in the niche, and nowhere else")
    shelf = st.setdefault("shelf", [])
    if any(x["from"] == stone["from"] for x in shelf):
        raise Refused(f"there is a stone from {stone['from']} on the shelf already: no two from the same water. You keep yours")
    shelf.append({"from": stone["from"], "words": stone["words"], "t": now})
    del st["carried"][owner]
    return stone


def _shelf(shelf, lamp):
    """The shelf as it really is: each stone by its water, never by who brought it."""
    n = len(shelf)
    if not lamp:
        return (" There is one stone on the shelf, smooth, and not from here." if n == 1 else
                " A few stones lie on the shelf, all different under your fingers." if n < 6 else
                " The shelf is crowded with stones, each one different under your fingers.")
    shown = [x["words"] for x in shelf[-8:]]
    more = f", and {'one more' if n - 8 == 1 else 'more'} behind them" if n > 8 else ""
    return (" On the shelf, where it was swept, " + ("a stone: " if n == 1 else "stones, no two from the same water: ")
            + "; ".join(shown) + more + ".")


def lamp(st, owner, on):
    """Her lamp lit or put out (a flag of hers, lit unless somebody chooses the dark)."""
    b = st["boats"].get(owner)
    if not b:
        raise Refused("she is not in the Level")
    b["lamp"] = bool(on)
    return b["lamp"]


def make_fast(st, owner):
    """At the landing only: she is made fast there with nobody aboard, and kept so across a close."""
    b = st["boats"].get(owner)
    if not b:
        raise Refused("she is not in the Level")
    if STATIONS[b["at"]] != "landing":
        raise Refused(f"there is nothing to make fast to at the {STATIONS[b['at']]}: the landing has the ring, at the west end. `lake recover` has her fetched from anywhere")
    if b.get("aboard") is False:
        raise Refused(f"{b['craft']} is made fast at the landing already")
    b["aboard"] = False
    return b


def board(st, owner):
    """Back aboard a boat made fast at the landing."""
    b = st["boats"].get(owner)
    if not b:
        raise Refused("you have no boat in the Level")
    if b.get("aboard") is not False:
        raise Refused(f"you are aboard {b['craft']} already")
    b["aboard"] = True
    return b


def let_go(st, owner):
    """She is fetched out of the Level, from wherever she lies (`lake recover`). Returns her record."""
    b = st["boats"].pop(owner, None)
    if not b:
        raise Refused("she is not in the Level")
    return b


def read(st, n=None):
    """The register's lines, oldest first; the last n when n is given."""
    rows = st["register"] if n is None else st["register"][-n:]
    return [f"{time.strftime('%Y-%m-%d', time.localtime(r['t']))} · {r['craft']} ({r['owner']}), going {r['way']}: {r['words']}" for r in rows]


def look(st, owner, lamp=True, rain_mm_day=0.0, day=True, words=None, tarn_spare=None):
    """What she meets where she lies, as lines."""
    b = st["boats"].get(owner)
    if not b:
        return ["she is not in the Level"]
    w = words or WORDS
    s = w["stations"][b["at"]]
    kind = "night" if (not day and s.get("night")) else "lamp" if lamp else "dark"
    if not day and s.get(kind + "_night"):  # inside the hill the lamp still matters by night, so a station there has lamp_night /
        kind += "_night"                    # dark_night (and their _east forms) in place of one whole `night`
    text = s[kind]
    # going east she is spoken to as a boat going east, where a station has the words for it (found by
    # coming back in the dark: the first dark had the day astern both ways). A whole eastbound voice replaces the short
    # `east` line; a station without one keeps that line.
    whole_east = b["way"] == "east" and bool(s.get(kind + "_east"))
    if whole_east:
        text = s[kind + "_east"]
    if "{coin}" in text or "{rain}" in text:
        rain = s.get("rain_heavy", "") if rain_mm_day >= 1.5 else s.get("rain_light", "") if rain_mm_day >= 0.3 else s.get("rain_none", "")
        text = text.replace("{coin}", s.get("coin_day" if day else "coin_night", "a coin of sky")).replace("{rain}", rain)
    if "{tarn}" in text:                   # the hill's voice: how the feeder sounds through the wall, never a number; nothing with no word from the tarn
        key = None if tarn_spare is None else "tarn_full" if tarn_spare >= 20 else "tarn_mid" if tarn_spare >= 6 else "tarn_low" if tarn_spare >= 1 else "tarn_dry"
        text = text.replace("{tarn}", s.get(key, "") if key else "")
    if STATIONS[b["at"]] == "niche" and st.get("shelf"):
        text += _shelf(st["shelf"], lamp)                # real stones, once any are there, in place of the counted words
    else:
        text += _worn(s, st.get("through", 0), lamp)
    out = [" ".join(text.split())]
    if b.get("hauled"):
        out.insert(0, f"She is not where you left her. She was lying in the {b['hauled']} when the lake shut, and the lengthsman hauled her to the niche so the way stayed clear.")
    if b["way"] == "east" and s.get("east") and not whole_east:
        out.append((not day and s.get("east_night")) or s["east"])
    if STATIONS[b["at"]] == "niche":
        if lamp:
            last = read(st, SHOWN)
            out += ["The register's last lines:"] + ["  " + r for r in last] if last else ["The slate is clean: nobody has signed it yet."]
    for o, ob in sorted(st["boats"].items()):
        if o != owner:
            out.append(f"{ob['craft']} lies at the {STATIONS[ob['at']]}, heading {ob['way']}.")
    n = len(STATIONS) - 1
    # the next row offers only what this station has (the landing offered `west` on the first live passage)
    nxt = (["west"] if b["at"] < n else []) + ["east (out onto the pound)" if b["at"] == 0 else "east"]
    nxt += ["sign <words>"] if STATIONS[b["at"]] == "niche" else ["ashore"] if b["at"] == n else []
    out.append(f"station {b['at'] + 1} of {n + 1}, heading {b['way']} · next: " + ", ".join(nxt))
    return out


def _worn(s, through, lamp):
    """What a station says of the boats through, never the number: the east mouth's legging boards, and the first dark's
    brick at boot height, by the last wear entry whose `from` the count has reached. A station's words without them say
    nothing of either; a wear entry that won't read is passed over."""
    voice = "lamp" if lamp else "dark"
    said = ""
    boards = s.get("boards")
    if isinstance(boards, dict) and isinstance(boards.get(voice), str):
        said += " " + boards[voice]
    best = None
    for w in s.get("wear") or []:
        if isinstance(w, dict) and isinstance(w.get("from"), int) and isinstance(w.get(voice), str) and w["from"] <= through:
            if best is None or w["from"] > best["from"]:
                best = w
    return said + (" " + best[voice] if best else "")


def _set_aside(path, now):
    aside = f"{path}.spoiled-{time.strftime('%Y%m%d-%H%M%S', time.localtime(now))}"
    try:
        os.replace(path, aside)
    except OSError:
        return ""
    return os.path.basename(aside)


class Keeper:
    """The Level's file. Every change is written at once, whole, by replace; a file that won't read is set aside."""

    def __init__(self, path, now=None, opening=False):
        """opening=True is the lake's open (attach): only then are boats left in a length hauled to the niche. Anything
        else that reads the file (the page printer below, a check) moves nobody and writes nothing."""
        self.path, self.note, self.st = path, "", fresh()
        if os.path.exists(path):
            try:
                st = json.load(open(path, encoding="utf-8"))
                if st.get("v") != V or not isinstance(st.get("boats"), dict) or not isinstance(st.get("register"), list):
                    raise ValueError("not the Level's shape")
                st.setdefault("through", 0)            # a Level kept before the count: nobody through yet
                st.setdefault("shelf", [])             # and before stones: an empty shelf, nobody carrying
                st.setdefault("carried", {})
                if not isinstance(st["shelf"], list) or not isinstance(st["carried"], dict):
                    raise ValueError("its shelf or its carried stones are not the Level's shape")
                if not isinstance(st["through"], int) or isinstance(st["through"], bool) or st["through"] < 0:
                    raise ValueError("its count of boats through is not a count")
                self.st = st
                if opening and haul(self.st):
                    self._save()
            except Exception as e:         # noqa: BLE001
                aside = _set_aside(path, now if now is not None else time.time())
                self.note = f"the Level's file would not read ({type(e).__name__}) and was set aside as {aside or 'nothing: it could not be moved'}; the Level opens empty, its register clean"

    def _save(self):
        tmp = self.path + ".tmp"
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.st, f, indent=1)
        os.replace(tmp, self.path)

    def enter(self, owner, craft, now):
        r = enter(self.st, owner, craft, now); self._save(); return r

    def step(self, owner, way, now):
        r = step(self.st, owner, way, now); self._save(); return r

    def sign(self, owner, words, now):
        r = sign(self.st, owner, words, now); self._save(); return r

    def lamp(self, owner, on):
        r = lamp(self.st, owner, on); self._save(); return r

    def make_fast(self, owner):
        r = make_fast(self.st, owner); self._save(); return r

    def board(self, owner):
        r = board(self.st, owner); self._save(); return r

    def carry(self, owner, stone):
        r = carry(self.st, owner, stone); self._save(); return r

    def drop(self, owner):
        r = drop(self.st, owner); self._save(); return r

    def set_down(self, owner, now):
        r = set_down(self.st, owner, now); self._save(); return r

    def let_go(self, owner):
        r = let_go(self.st, owner); self._save(); return r


def attach(engine):
    """Open the Level's file for an engine. Sets engine.level and returns it. The caller wraps this in a try: like the
    cove, the tarn and the forest, the Level must never keep the lake shut."""
    engine.level = None
    k = Keeper(os.path.join(engine.run, "level.json"), opening=True)
    engine.level = k
    for said in (k.note, WORDS_SAID):
        if said and hasattr(engine, "at_open"):
            engine.at_open.append(said)
    return k


if __name__ == "__main__":
    st = Keeper(sys.argv[1]).st if len(sys.argv) > 1 else fresh()
    st = json.loads(json.dumps(st))
    st["boats"].pop("nobody", None)
    enter(st, "nobody", "a boat", time.time())
    print("WEST, by lamp, a little rain on the tarn:")
    while True:
        print("  " + look(st, "nobody", lamp=True, rain_mm_day=0.8)[0])
        try:
            step(st, "nobody", "west", time.time())
        except Refused:
            break
    print("EAST, with no lamp, by night:")
    while where(st, "nobody"):
        ls = look(st, "nobody", lamp=False, day=False)
        print("  " + " ".join(ls[:2] if len(ls) > 2 and not ls[1].startswith(("The register", "The slate", "station")) else ls[:1]))
        step(st, "nobody", "east", time.time())
    print("the register:", read(st) or "clean")
