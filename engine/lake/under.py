#!/usr/bin/env python3
"""Under the lake: the Brow cove. One small living place, and the three clocks it keeps.

The cove's state and its time model, what hulls do to it (`disturb`), and the first sense of it: looking over the side of a boat
(`over_side`). No submersible yet, no sounder, and the anchor does not yet bring up bottom.

The human behind this repository: "Perhaps the next step is the underwater ecosystem." "It MUST be alive, yes".

What "alive" is held to here:
  - it goes on between visits, including while the lake is shut, and the same elapsed time is counted once however often the lake is opened
  - a shoal that is found was there before anyone looked; most abundance is a population, a few creatures are individuals
  - it answers to physical noise, motion and light, never to how a command was produced; stillness is not a password
  - every change that matters is logged with its cause, so a later check can tell a modelled cause from fresh scenery

THREE CLOCKS:
  the sun's phase   light, and the daily tendencies (where the shoal wants to be, when the hunter is keen)
  lake seconds      swimming, a strike, silt settling, coming back after a fright: the same clock a hull moves on
  our calendar      growth, hunger, numbers. Advanced together, open or shut, with a cycle-average light while shut

WHO LIVES HERE (looked up, sources beside each rate): Canadian waterweed (Elodea canadensis) as the bed; the great pond
snail (Lymnaea stagnalis) grazing on it; a shoal of roach (Rutilus rutilus), which feed in weed beds on plants and small animals; one
pike (Esox lucius), which lives in the weed and eats roach. Fish and weed beds together are well documented (FAO, "Aquatic macrophytes
as a fish habitat"); no single source lists all four in one lake, so the assemblage is plausible, not proven.

RATES: each constant says what it is and where it came from. CHECKED means a source was read; WEAK means sources conflict or
are thin; GUESS means nothing was found and the number is mine. Nothing here is from memory without one of those three words.
"""
import json
import math
import os
import time

import life
import air as _A
try:
    import galaxy as GX
except Exception:                                      # noqa: BLE001   a fault in the deeper mirror leaves the cove whole
    GX = None

# the place (builder coordinates; pilots meet a branch, a bed and a slope). The site: under the Brow, south of the Inflow
BRANCH = (-1100.0, 60.0)             # where the fallen branch leans out of the slope, at the bed's deep edge (about 4.2 m)
BED = (-1150.0, -1105.0, 30.0, 95.0)  # the plant bed: x0, x1, y0, y1. Still-water depth 3.1 to 4.1 m: see PLANT_DEPTH_MAX
OPEN = (-1010.0, 60.0)               # open water at the foot of the slope, about 6 m
LIE = (BRANCH[0] + 3.0, BRANCH[1] - 2.0)  # where the hunter lies up, under the branch
BRANCH_TOP = 2.2                     # m under the still surface to the branch's highest fork: it leans up out of the slope                    GUESS
BRANCH_LEN = 4.0                     # m from the branch's middle to its nearest wood: a thing 8 m long is not a point                         GUESS
REACH = 90.0                         # how far from the branch the cove's life is modelled at all

# --- light and sight -----------------------------------------------------------------------------------------------------------------
SECCHI = 3.0                         # m. CHOSEN for this lake, not measured: inside a mesotrophic lake's 2 to 4 m (Carlson TSI 40-50; NALMS)  CHECKED range
KD = 1.7 / SECCHI                    # per m: light falls off as exp(-KD * depth) (the same source's rule, Kd = 1.7 / Secchi)                  CHECKED
PLANT_DEPTH_MAX = 4.1                # m: sqrt(zc) = 1.33 log10(Secchi) + 1.40 gives 4.1 m at Secchi 3 (Chambers & Kalff 1985)                 CHECKED
SIGHT = 2.4                          # m a diver sees a dark thing sideways. A prototype setting. The chapter I cited for "0.8 x Secchi" does
                                     # not say it: Davies-Colley 2024 gives sideways black-disc range
                                     # as 4.8 / c(550), from beam attenuation, and warns against predicting it from Secchi depth          GUESS

# --- the surface as a lid (looking over the side) -----------------------------------------------------------------------------------
# The wind bands are the Beaufort scale's as I remember them (0: under 0.5 m/s, a mirror; 1: to 1.5, ripples like scales; 2: to 3.3,
# small wavelets that do not break; 3: crests begin to break). Not re-read                                                             WEAK
# How much of the picture each band leaves is mine                                                                                    GUESS
LID = ((0.5, "glass", 1.0), (1.6, "rippled", 0.9), (3.4, "small wavelets", 0.5), (99.0, "broken", 0.08))
CONE = 4.0                           # m to the side of her that a look straight down takes in                                                 GUESS
HULL_FRIGHT_SPEED = 0.5              # m/s over the ground above which a hull overhead sends the fish off                                    GUESS
MOTOR_REACH = 150.0                  # m at which an engine in the water stops mattering to the shoal                                         GUESS
CLOUD_R = 6.0                        # m: how far from where the bottom was stirred the cloud still counts (it thins as exp(-(d/R)^2))       GUESS
BUOY = (-1093.0, 60.0)               # the cove's mooring buoy: a boat made fast to it puts nothing on the bottom
BUOY_REACH = 5.0                     # m inside which `anchor down` takes the buoy instead of letting go her anchor
SUB_FRIGHT_SPEED = 0.5               # m/s above which a boat under the surface sends off fish near her. (Once the model
                                     # sent them off at half the speed the view told a pilot: found by reading the record after a dive)    GUESS
SUB_MOTOR_REACH = 25.0               # m at which her small electric motor stops mattering to the shoal                                      GUESS
LAMP_DRAW = 12.0                     # m inside which roach at night come to a lamp. That they come is from the reading (young fish
                                     # gathered under a lamp within seconds); the distance is mine                                          GUESS
HULL_SIGHT = 3.0                     # a hull overhead shows against the bright surface this many times farther than a thing in the water   GUESS
SWIRL_REACH = 80.0                   # m at which a strike near the surface can be seen from a boat as a swirl and leaping fish                GUESS

# --- the settled mirror -------------------------------------------------------------------------------------------------------------
# On night water that has lain unbroken long enough, a look over the side in the cove shows a picture kept from February 2026.
# It is not a thing in the water: nothing that lives here reads it, and no craft keeps it.
GLASS_SETTLE_S = 1200.0              # lake seconds of unbroken glass before it shows. Chosen from 120 modelled nights at the
                                     # buoy so that the answer is "some nights" (about one in two, at no fixed minute). No source     GUESS
GLASS_WAY = HULL_FRIGHT_SPEED        # m/s at or above which a hull in the cove breaks the glass. One who comes in at a
                                     # crawl and stops leaves it whole, "a light hand", the same hand the fish ask                    GUESS
GLASS_AT = (BUOY[0], BUOY[1], 2.0)   # where the cove's air is read for it: over the buoy, 2 m up (a boat with no sail reads hers there)
GLASS_LAMP = 20.0                    # m inside which any lit lamp, hers included, on the water or under it, keeps the mirror from
                                     # showing: it is a black mirror or it is nothing. The glow row's own 20 m                       GUESS

# --- lake seconds: what moves beside a hull ----------------------------------------------------------------------------------------
SAND_SETTLE_S = 900.0                # the coarse part of stirred bottom clears 3 m in 5 to 15 min (Stokes, 62-125 um; computed, not a table)  CHECKED
HAZE_SETTLE_S = 13000.0              # the fine silt (16 um) takes about 3.7 h to fall 3 m; clay takes days and is not modelled               CHECKED
APPROACH_FADE_S = 240.0              # how long a shoal stays away after something came close. Freshwater return times: NOT FOUND              GUESS
APPROACH_REACH = 5.0                 # m at which roach move off from a close approach. Only a marine figure exists (seabream, mean 4.65 m)    WEAK
MOTOR_FADE_S = 7200.0                # how long roach stay wary of an engine. The DIRECTION is CHECKED (Jacobsen 2014, abstract only: under
                                     # repeated short boating across a four-hour treatment roach swam faster and used the central water;
                                     # pike activity was not significantly different from control). The study did not measure recovery
                                     # after one start, so this number and the exponential shape are mine                                  GUESS
SHOAL_SPEED = 0.6                    # m/s a shoal moves between places when not fleeing                                                       GUESS
SHOAL_FLEE = 1.8                     # m/s fleeing                                                                                             GUESS
STRIKE_REACH = 0.44                  # m: pike of 0.38 m struck from 0.09 to 0.44 m (Harper & Blake 1991)                                      CHECKED
STALK_REACH = 6.0                    # m from the nearest fish inside which a hungry pike is "watching" a shoal                               GUESS
STALK_SPEED = 0.1                    # m/s a pike closes on what it watches, and goes back to its lie afterwards                              GUESS
SHOAL_SPREAD = 3.0                   # m from a shoal's middle to its nearest fish: a shoal is not a point (80 roach feeding)                 GUESS
# --- our calendar (per real day) ----------------------------------------------------------------------------------------------------
# The slow life's numbers are no longer here. The cove's growth, feeding, hunger and numbers are stepped by life.py,
# the core the house's habitats share (the human behind this repository: "Same engine, basic rules"), from habitats/cove.json, whose note carries
# every label and source. What a diver meets is a SHARE of the roach stock (`visible_share`, authored), never a second stock.
HERE = os.path.dirname(os.path.realpath(__file__))
HABITAT = json.load(open(os.path.join(HERE, "habitats", "cove.json")))
SHARE = HABITAT["kinds"]["roach"]["visible_share"]
PLANT_MAX = HABITAT["kinds"]["weed"]["cap"]                # m of canopy the bed carries at this depth                                GUESS
# The pike's meals are by period, and the period is the HOST's to name from its own calendar (life.check_meals). This host's
# calendar is OURS, by the local date: the slow life has always run on our days, not the lake's fast sun. The months are the ones
# cove.json's note declares, read as MONTHS (a 365-day wheel on the day of the year put 31 March 2028 in
# April and 31 October in winter, because 2028 is a leap year)
PERIOD_OF_MONTH = {11: "winter", 12: "winter", 1: "winter", 2: "winter", 3: "winter", 4: "april",
                   5: "summer", 6: "summer", 7: "summer", 8: "summer", 9: "summer", 10: "summer"}


def period_now(t):
    """The period of an instant on our clock, by the local month."""
    return PERIOD_OF_MONTH[time.localtime(t).tm_mon]


def month_edge(t):
    """The next local midnight that begins a month, after `t`: the only instants a period can change at."""
    lt = time.localtime(t)
    return time.mktime((lt.tm_year, lt.tm_mon + 1, 1, 0, 0, 0, 0, 0, -1))


CATCH_UP_DAYS = 30.0                 # the most shut time that is accounted on reopening
HOLD_S = 6.25 * 3600.0               # a kept cove (Cove.take): how long after the world's step a meal it took may still be SEEN here, in our
                                     # seconds: until the world's next step is due (six hours), and a quarter for the telling. The shoal is
                                     # within the pike's reach for about half a lake minute twice a lake day, so a short hold shows nothing
SLOW_STEP_S = 3600.0                 # the coarse step of the calendar model


def daylight(hour):
    """Light at the surface by the sun's phase, 0 to 1: the lake's one sun (air.sun, on the real day; see air.solar). It once ran 6 to 20
    on a day of its own, so at 17:50 in December the water said "high sun" an hour after sunset."""
    return _A.sun(hour)


def keen(hour):
    """How keen the hunter is by the sun's phase: most at dawn and dusk (activity peaks 6-8 and 17-19 h, Kobler 2008). WEAK: Baktoft
    2012 found pike more active by day than by night, with no twilight peak. The phase is the lake's day (air.solar)."""
    hour = _A.solar(hour)
    # The evening peak sits an hour before sunset, where it sat on the old 6-to-20 day (19); on the lake's one sun that is 17.
    return max(math.exp(-((hour - 6.5) / 1.2) ** 2), math.exp(-((hour - 17.0) / 1.2) ** 2), 0.15)


def fresh():
    """A cove nobody has visited: the state a first opening starts from."""
    stock = float(HABITAT["kinds"]["roach"]["start"])
    return {"v": 2, "as_of": None,                 # the last instant of OUR clock that the slow life has been accounted to
            "plant": HABITAT["kinds"]["weed"]["start"],      # m of canopy on the bed
            "grazers": HABITAT["kinds"]["snails"]["start"],  # 0 to 1 of what the bed can carry
            # what life.py keeps that a diver never sees: the whole roach stock (the shoal is SHARE of it), and the step's own marks
            "life": {"days": 0.0, "roach": stock, "roach_fed": 1.0, "roach_gone": False, "snails_gone": False, "alive": True, "unfed_days": 0.0},
            "shoal": {"n": SHARE * stock, "x": (BED[0] + BED[1]) / 2, "y": (BED[2] + BED[3]) / 2, "fear": 0.0, "wary": 0.0, "doing": "feeding in the bed", "seen": {}},
            "hunter": {"x": LIE[0], "y": LIE[1], "hunger": HABITAT["kinds"]["pike"]["start_hunger"], "doing": "lying by the branch", "meals": 0, "seen": {}},
            "silt": 0.0,                           # 0 to 1: the coarse part of stirred bottom, which clears in minutes
            "haze": 0.0,                           # 0 to 1: the fine part, which hangs for hours
            "marks": [],                           # dated observations a pilot chose to leave
            "log": []}                             # (our time, lake time, what, why): the causes, for the check after a dive


class Cove:
    def __init__(self, path=None, now=None, period_of=None, kept=None):
        self.path = path
        self.kept = kept                               # the file the house's WORLD writes what it keeps of this cove to (`take`); None: no world named
        self.kept_seen = None                          # that file's time when THIS process last read it. In memory only: a reopened lake reads history
        self.period_of = period_of or period_now       # an instant on our clock -> the period's name; a test hands in its own
        self.fresh = []                                # what has just happened, for the engine to tell whoever could have perceived it
        self.glass_since = None                        # the lake second its glass has lain unbroken from; None: broken, or never fed.
                                                       # In memory only, never in the save: a restart breaks the glass
        self.rings = []                                # active hand-ripple packets on the mirror: in memory only, cleared when glass breaks
        self.s = fresh()
        if path and os.path.exists(path):
            with open(path) as f:
                self.s = json.load(f)
        if "clouds" not in self.s:
            # a file from before clouds had places: its one cove-wide silt number belongs nowhere, so it is dropped, and said
            if self.s.get("silt", 0) > 0.02 or self.s.get("haze", 0) > 0.02:
                self.note("the old cove-wide silt was dropped", "it was kept as one number with no place; clouds have places now")
            self.s["silt"], self.s["haze"], self.s["clouds"] = 0.0, 0.0, []
        if "life" not in self.s:
            # an older saved cove: its shoal WAS its stock. The fish it had become the share a diver meets of a larger stock
            sh = self.s["shoal"]
            self.s["life"] = {"days": 0.0, "roach": sh["n"] / SHARE, "roach_fed": 1.0, "roach_gone": False, "snails_gone": False, "alive": True, "unfed_days": 0.0}
            self.s["v"] = 2
            self.note("the cove's slow life moved onto the shared core", f"its shoal of {sh['n']:.0f} is now {SHARE:g} of a stock of {self.s['life']['roach']:.0f}, and the hunter's meals follow the season")
        now = time.time() if now is None else now
        if self.s["as_of"] is None:
            self.s["as_of"] = now
        if (self.s.get("world") or {}).get("owed"):
            self._unseen(self.s["world"])              # shut with a meal still owed: to a reopened lake it is history
        self.catch_up(now)

    # --- our calendar: the slow life, counted once --------------------------------------------------------------------------------
    def catch_up(self, now):
        """Account the slow life up to `now` on our clock. Called on opening and from the tick; an interval is never counted twice
        because `as_of` moves with it. While the lake was shut the light is the cycle average (never the hour it happened to close at)."""
        if self.kept or self.s.get("world"):
            self.take(now)                             # the world keeps this cove's calendar: read its word, and never step a second one
            return
        gap = min(max(0.0, now - self.s["as_of"]), CATCH_UP_DAYS * 86400.0)
        done = 0.0
        while gap - done >= 1.0:
            at = self.s["as_of"] + done
            edge = month_edge(at) - at                 # a span is cut at the month's edge, never smeared across it (an
            if edge < 1e-3:                            # hour from 23:30 on 31 October was all handed in as summer)
                edge = month_edge(at + 1.0) - at
            step = min(SLOW_STEP_S, gap - done, edge)
            self.slow(step / 86400.0, self.period_of(at + step / 2.0))   # the middle of a span that crosses no edge is in its period
            done += step
        self.s["as_of"] = now

    def slow(self, days, period):
        """Growth, feeding, hunger and numbers, advanced TOGETHER by life.py (a hunter growing hungry while its prey stays frozen would
        make the shut lake a different place). The cove's own fields stay the record a diver's view reads; the step is handed them, and
        what it returns is written back. No floor is topped up: a kind that goes is gone, and the log says why."""
        s, sh, hu, lf = self.s, self.s["shoal"], self.s["hunter"], self.s["life"]
        st = {"v": life.V, "days": lf["days"], "kinds": {
            "weed": {"amount": s["plant"], "unripe": 0.0},
            "snails": {"n": s["grazers"], "fed": 1.0, "gone": lf["snails_gone"]},
            "roach": {"n": lf["roach"], "fed": lf["roach_fed"], "gone": lf["roach_gone"]},
            "pike": {"alive": lf["alive"], "hunger": hu["hunger"], "meals": hu["meals"], "unfed_days": lf["unfed_days"]}}}
        st, _, log = life.step(HABITAT, st, days, period=period)
        k = st["kinds"]
        for _ in range(k["pike"]["meals"] - hu["meals"]):
            # an unwatched meal: while nobody is there the hunter still feeds; the step took the fish and the hunger in one event
            self.note("the hunter took a fish from the shoal", "fed unwatched, between visits")
        s["plant"], s["grazers"] = k["weed"]["amount"], k["snails"]["n"]
        lf.update(days=st["days"], roach=k["roach"]["n"], roach_fed=k["roach"]["fed"], roach_gone=k["roach"]["gone"], snails_gone=k["snails"]["gone"],
                  alive=k["pike"]["alive"], unfed_days=k["pike"]["unfed_days"])
        sh["n"] = SHARE * lf["roach"]
        # the hunger is the step's, whole: past 1.0 it is a pike that wanted a meal and found none, and the core counts its unfed
        # days from it (clamping it here threw that away). Nothing a diver is told reads it past 1
        hu["hunger"], hu["meals"] = k["pike"]["hunger"], k["pike"]["meals"]
        for _, what, why in log:
            self.note(what, why)

    def take(self, now):
        """A KEPT cove: its slow life is stepped by the house's world, on the world's own wake, which never shuts
        (interaction/cove-life.ts, the habitat `lake-cove` in outdoor-life; the human behind this repository:
        "Make sure the engine the lake runs on gets integrated into the world engine as a whole, as well as the ecology"). The world
        writes what it keeps to one small file and this is the reading of it: the weed, the snails, the roach and the pike's hunger
        become the world's numbers. From the first reading on, this cove never steps the slow life again, named file or not: two
        calendars on one cove are two coves by the second wake.

        ONE FISH, ONE MEAL, and no word goes back. The world's step alone feeds the pike. A meal it has taken can still be SEEN here:
        if this process was already reading when the word of it came, the meal is `owed` to the water, and `fast` lets the pike
        strike for it when the shoal is in reach ("show a strike only for a newly committed meal ... Use the
        pike's meal count to recognize repeats. On first read or after a gap, take the older meals as history, so reopening the lake
        can't make a pike strike for yesterday's dinner"). It is owed until the world's next step is due (HOLD_S after the step that
        took it), and no longer: at the world's next word, or past the hold with no word at all, or at any reopening of the lake,
        an unseen meal is logged as fed unwatched, and so are the meals of a word that covers more than one step of the world (on an unchanged file the reader once returned before it could expire one,
        and a saved one came back with the lake). So the water shows a meal at most one step of the world behind the ledger.
        A file that is missing, unreadable, from ahead of now or older than the last one taken changes nothing: the last numbers
        stand, and `world.as_of_ms` says how old they are."""
        s, w = self.s, self.s.get("world")
        if w and w["owed"] and now * 1000.0 - w["as_of_ms"] > HOLD_S * 1000.0:
            self._unseen(w)                            # the hold is over, whatever the file says or doesn't
        if not self.kept:
            if w and not w.get("unnamed"):
                w["unnamed"] = True                    # said once a save, not once a minute
                self.note("the cove's calendar was not stepped", "the world keeps it and no world was named at this opening: its numbers stand as last told")
            return
        try:
            seen = os.stat(self.kept).st_mtime_ns
        except OSError:
            return
        if seen == self.kept_seen:
            return
        reading_on = self.kept_seen is not None        # this process had already read the world: what is new now happened while it watched
        self.kept_seen = seen
        try:
            with open(self.kept) as f:
                d = json.load(f)
            if d.get("v") != 1:
                raise ValueError("the world's file is not version 1")
            as_of, k = d["cove"]["as_of_ms"], d["cove"]["state"]["kinds"]
            got = {"days": float(d["cove"]["state"]["days"]), "weed": float(k["weed"]["amount"]), "snails": float(k["snails"]["n"]),
                   "snails_gone": k["snails"]["gone"], "roach": float(k["roach"]["n"]), "roach_fed": float(k["roach"]["fed"]),
                   "roach_gone": k["roach"]["gone"], "alive": k["pike"]["alive"], "hunger": float(k["pike"]["hunger"]),
                   "meals": k["pike"]["meals"], "unfed_days": float(k["pike"]["unfed_days"])}
            if not (isinstance(as_of, (int, float)) and math.isfinite(as_of)) or as_of - now * 1000.0 > 5000.0:
                raise ValueError("its time is not a time, or is ahead of now")
            if not all(math.isfinite(got[n]) and got[n] >= 0.0 for n in ("days", "weed", "snails", "roach", "roach_fed", "hunger", "unfed_days")):
                raise ValueError("an amount is not a number, or is under nothing")
            if not all(isinstance(got[n], bool) for n in ("snails_gone", "roach_gone", "alive")) or not isinstance(got["meals"], int) or got["meals"] < 0:
                raise ValueError("a mark is not a mark")
        except Exception as e:                          # noqa: BLE001   a file half-believed would be worse than the last numbers
            self.note("the world's word on the cove could not be believed", f"{type(e).__name__}: {e}; the last numbers stand")
            return
        if w and as_of <= w["as_of_ms"]:
            return                                     # nothing newer than is already taken; a word that goes back in time is not taken
        sh, hu, lf = s["shoal"], s["hunter"], s["life"]
        if w is None:
            w = s["world"] = {"as_of_ms": as_of, "meals": got["meals"], "owed": 0}
            new = 0                                    # whatever the world's pike ate before this cove was handed over is the world's history
            self.note("the world keeps the cove's calendar from here", "its weed, snails, roach and the pike's hunger are the world's numbers now, and this cove steps none of them")
        else:
            new = max(0, got["meals"] - w["meals"])
        w.pop("unnamed", None)
        # seen only if this lake was reading, the word is no older than the hold, AND it is one ordinary step on from the last: a world
        # that was away and catches up ninety days in one wake brings a season's meals in a fresh word, and they are history too
        # (the reader once queued four strikes from one catch-up)
        show = reading_on and now * 1000.0 - as_of <= HOLD_S * 1000.0 and as_of - w["as_of_ms"] <= HOLD_S * 1000.0
        for _ in range(w["owed"] + (0 if show else new)):
            self.note("the hunter took a fish from the shoal", "fed unwatched, between visits")
        w["owed"] = new if show else 0
        if got["roach_gone"] and not lf["roach_gone"]:
            self.note("the roach are gone", "by the world's calendar")
        if got["snails_gone"] and not lf["snails_gone"]:
            self.note("the snails are gone", "by the world's calendar")
        if lf["alive"] and not got["alive"]:
            self.note("the pike is dead", "by the world's calendar")
        s["plant"], s["grazers"] = got["weed"], got["snails"]
        lf.update(days=got["days"], roach=got["roach"], roach_fed=got["roach_fed"], roach_gone=got["roach_gone"], snails_gone=got["snails_gone"],
                  alive=got["alive"], unfed_days=got["unfed_days"])
        sh["n"] = SHARE * lf["roach"]
        hu["hunger"], hu["meals"] = got["hunger"], got["meals"] - w["owed"]   # the meals this water has seen or logged; an owed one is not yet either
        w["as_of_ms"], w["meals"] = as_of, got["meals"]
        s["as_of"] = as_of / 1000.0

    def _unseen(self, w):
        """Meals the world took that nobody here saw: into the cove's log as fed unwatched, and owed to the water no longer."""
        for _ in range(w["owed"]):
            self.note("the hunter took a fish from the shoal", "fed unwatched, between visits")
        self.s["hunter"]["meals"] += w["owed"]
        w["owed"] = 0

    def stir_at(self, x, y, coarse, fine=0.0):
        """Stirred bottom is a cloud where it was raised, not a property of the whole cove. (One boat's anchor cloud at
        the branch was still in her window thirty metres west of it.)"""
        for cl in self.s.setdefault("clouds", []):
            if math.hypot(cl[0] - x, cl[1] - y) <= 3.0:
                cl[2], cl[3] = min(1.0, cl[2] + coarse), min(1.0, cl[3] + fine)
                return
        self.s["clouds"].append([x, y, min(1.0, coarse), min(1.0, fine)])
        del self.s["clouds"][:-30]

    def murk_at(self, x, y):
        """(coarse silt, fine haze) in the water at a place, 0 to 1: every cloud thinned by its distance, plus anything stirred
        cove-wide through `fast(stir=...)` with no place given."""
        silt, haze = self.s["silt"], self.s["haze"]
        for cx, cy, a, f in self.s.get("clouds", []):
            g = math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / CLOUD_R ** 2)
            silt, haze = silt + a * g, haze + f * g
        return min(1.0, silt), min(1.0, haze)

    def meal(self, why, lake_t=None):
        """One food transfer: the shoal loses a fish and the hunter its hunger, in the same event. In a KEPT cove (`take`) the world's
        step made that transfer already, and this is only its being seen: nothing is taken twice."""
        w = self.s.get("world")
        if w is not None:
            w["owed"] = max(0, w["owed"] - 1)
            self.s["hunter"]["meals"] += 1
            self.note("the hunter took a fish from the shoal", why, lake_t)
            return
        lf = self.s["life"]
        lf["roach"] = max(0.0, lf["roach"] - 1.0)       # the fish comes out of the stock; the shoal a diver meets is its share
        self.s["shoal"]["n"] = SHARE * lf["roach"]
        self.s["hunter"]["hunger"] = max(0.0, self.s["hunter"]["hunger"] - 1.0)
        self.s["hunter"]["meals"] += 1
        self.note("the hunter took a fish from the shoal", why, lake_t)

    # --- lake seconds: what moves beside a hull -----------------------------------------------------------------------------------
    def fast(self, dt, hour, stir=0.0, approach=0.0, motor=0.0, lake_t=None, lamp=None, wind=None, way=False, watched=None):
        """Advance the quick things by `dt` LAKE seconds. `stir` (0 to 1): how hard the bottom is being disturbed now. `approach` (0 to
        1): something close and moving, or its shadow. `motor` (0 to 1): engine noise in the water. None of them knows who or what
        produced it, and the two frights fade on very different clocks: a close pass is forgotten in minutes, an outboard in hours.
        `wind` (m/s over the buoy) and `way` (a hull making real way in the cove) keep the mirror's one number; a caller that hands in
        no wind leaves it alone, and a cove that was never told its air never shows a settled mirror."""
        s, sh, hu = self.s, self.s["shoal"], self.s["hunter"]
        if wind is not None and lake_t is not None:
            self.glass_since = glass_step(self.glass_since, lake_t, wind, way)
            if self.glass_since is None:
                self.rings.clear()
        at = getattr(self, "stir_xy", None)             # where a keel is in the bottom, if `disturb` said
        if stir and at:
            self.stir_at(at[0], at[1], stir * dt / 20.0, stir * dt / 120.0)
            stir = 0.0
        s["silt"] = min(1.0, s["silt"] * math.exp(-dt / SAND_SETTLE_S) + stir * dt / 20.0)
        s["haze"] = min(1.0, s["haze"] * math.exp(-dt / HAZE_SETTLE_S) + stir * dt / 120.0)
        for cl in s.get("clouds", []):
            cl[2], cl[3] = cl[2] * math.exp(-dt / SAND_SETTLE_S), cl[3] * math.exp(-dt / HAZE_SETTLE_S)
        if s.get("clouds"):
            s["clouds"] = [cl for cl in s["clouds"] if cl[2] > 0.01 or cl[3] > 0.01]
        was = max(sh["fear"], sh["wary"])
        sh["fear"] = min(1.0, max(approach, sh["fear"] * math.exp(-dt / APPROACH_FADE_S)))
        sh["wary"] = min(1.0, max(motor, sh["wary"] * math.exp(-dt / MOTOR_FADE_S)))
        now = max(sh["fear"], sh["wary"])
        if now > 0.5 and was <= 0.5:
            self.note("the shoal left the bed for open water", "an engine in the water" if sh["wary"] > sh["fear"] else "something came close", lake_t)
        elif now <= 0.2 and was > 0.2:
            self.note("the shoal began to come back", "its fright had faded", lake_t)
        # where it wants to be: the sun's phase gives the tendency, lake seconds do the swimming. By day roach keep to the weed; at night
        # they move out to open water (Burks 2002). WEAK: one reservoir study found more fish inshore at night
        if now > 0.5:
            goal, speed, doing = OPEN, SHOAL_FLEE, "out in open water, off the slope"
        elif daylight(hour) > 0.05:
            goal, speed, doing = ((BED[0] + BED[1]) / 2, (BED[2] + BED[3]) / 2), SHOAL_SPEED, "feeding in the bed"
        else:
            goal, speed, doing = OPEN, SHOAL_SPEED, "out in open water for the night"
            if lamp and math.hypot(lamp[0] - sh["x"], lamp[1] - sh["y"]) <= LAMP_DRAW + SHOAL_SPREAD:
                goal, doing = lamp, "gathered in a lamp's light"          # light at night is not an alarm to them: they come to it
        dx, dy = goal[0] - sh["x"], goal[1] - sh["y"]
        d = math.hypot(dx, dy)
        if d > 1.0:
            step = min(d, speed * dt)
            sh["x"], sh["y"] = sh["x"] + dx / d * step, sh["y"] + dy / d * step
            sh["doing"] = doing if d - step <= 1.0 else ("fleeing down the slope" if now > 0.5 else "on its way: " + doing)
        else:
            sh["doing"] = doing
        # the hunter: an individual. It lies up by the branch. The shoal's road between the bed and open water passes 3.9 m from the lie,
        # and a strike reaches 0.44 m (as first written the two could never meet). So a hungry pike that has fish within
        # its watching range leaves the lie and closes on the nearest one slowly, strikes from inside its sourced reach, and goes back
        hd = math.hypot(sh["x"] - hu["x"], sh["y"] - hu["y"])
        near = max(0.0, hd - SHOAL_SPREAD)             # to the nearest fish, not the shoal's middle
        # A KEPT cove (`take`): the pike stalks by the world's hunger as ever, and strikes only for a meal the world has taken and this
        # water has not yet shown (`owed`), which makes it, here, a pike still about to feed. `watched` False (nobody there to see) holds
        # the strike back; a caller that doesn't say leaves it to the shoal's being in reach. With no world, owed is 0 and nothing changes.
        kept = s.get("world")
        owed = kept["owed"] if kept else 0
        hungry = hu["hunger"] + owed
        if s["life"]["alive"] and hungry >= 0.6 and sh["n"] >= 1 and near <= STALK_REACH and max(sh["fear"], sh["wary"]) <= 0.5:
            if near > STRIKE_REACH and hd > 1e-6:
                step = min(near - STRIKE_REACH * 0.8, STALK_SPEED * dt)
                hu["x"], hu["y"] = hu["x"] + (sh["x"] - hu["x"]) / hd * step, hu["y"] + (sh["y"] - hu["y"]) / hd * step
                near -= step
            if hu["doing"] not in ("watching the shoal", "closing on the shoal"):
                self.note("the hunter began to watch the shoal", "it was hungry and fish came within its range", lake_t)
            hu["doing"] = "closing on the shoal" if near > STRIKE_REACH else "watching the shoal"
            if (kept is None or (owed > 0 and watched is not False)) and near <= STRIKE_REACH and keen(hour) * hungry * dt / 30.0 > _roll(lake_t, hu["meals"]):
                self.meal("a strike at the passing shoal", lake_t)
                sh["fear"] = 1.0                       # the shoal's fright is the strike's, and fades like any other
                hu["doing"] = "fed, going back to the branch"
        else:
            ld = math.hypot(LIE[0] - hu["x"], LIE[1] - hu["y"])
            if ld > 0.05:
                step = min(ld, STALK_SPEED * dt)
                hu["x"], hu["y"] = hu["x"] + (LIE[0] - hu["x"]) / ld * step, hu["y"] + (LIE[1] - hu["y"]) / ld * step
                hu["doing"] = "fed, going back to the branch" if hu["doing"].startswith("fed") else "going back to the branch"
            else:
                hu["doing"] = "lying by the branch, fed" if hu["doing"].startswith(("fed", "lying by the branch, fed")) and hu["hunger"] < 0.6 else "lying by the branch"

    def settled(self, lake_t):
        """How many lake seconds the cove's glass has lain unbroken, as of `lake_t`: 0 while it is broken or was never fed."""
        return 0.0 if self.glass_since is None or lake_t is None else max(0.0, lake_t - self.glass_since)

    # --- record ---------------------------------------------------------------------------------------------------------------------
    def note(self, what, why, lake_t=None, now=None):
        self.s["log"].append([round(time.time() if now is None else now), None if lake_t is None else round(lake_t), what, why])
        self.fresh.append((what, why, self.s["shoal"]["x"], self.s["shoal"]["y"]))
        del self.s["log"][:-300]

    def save(self):
        if self.path:
            tmp = self.path + ".tmp"
            with open(tmp, "w") as f:
                json.dump(self.s, f)
            os.replace(tmp, self.path)


def _roll(lake_t, salt):
    """A repeatable number in 0..1 from the lake's own second, so a strike is a property of the world's history and not of who asked."""
    x = ((0 if lake_t is None else int(lake_t)) * 0x9E3779B1 + salt * 0x85EBCA6B) & 0xFFFFFFFF
    for sh, mul in ((16, 0x7FEB352D), (15, 0x846CA68B)):
        x ^= x >> sh
        x = x * mul & 0xFFFFFFFF
    return (x ^ (x >> 16)) / 4294967296.0


# ====================================================================================================================================
# What the cove is made of at a place, and what can be seen of it. One list, read by every eye (a boat's over the side now, a
# diver's later), so the surface and a dive describe the same place and can differ only in what each can observe.

def substrate(x, y, d):
    """What the bottom is, inside the cove. Outside it the lake has no bottom model yet: None."""
    if math.hypot(x - BRANCH[0], y - BRANCH[1]) > REACH:
        return None
    if BED[0] <= x <= BED[1] and BED[2] <= y <= BED[3]:
        return "weed"
    return "stones and sand" if d < 3.1 else "soft mud"


def shoal_top(cove, d_at):
    """How far under the surface the shoal's upper fish are (m). By day in the weed they feed in its top; frightened they go down; at
    night in open water they are high. The night figure is mine: GUESS."""
    sh, s = cove.s["shoal"], cove.s
    d = d_at(sh["x"], sh["y"])
    if max(sh["fear"], sh["wary"]) > 0.5:
        return max(0.5, d - 0.6)
    if sh["doing"] == "feeding in the bed":
        return max(0.5, d - s["plant"] - 0.1)
    if "night" in sh["doing"] or "lamp" in sh["doing"]:
        return min(1.5, d - 0.5)
    return max(0.5, d * 0.6)


def things(cove, d_at, x, y, R=None):
    """Everything modelled that lies within R of (x, y) (a look straight down by default): (key, label, how far off, bearing, depth
    of its top, depth of its foot, words), shallowest first, the bottom always last. Nothing here knows who is looking."""
    R = CONE if R is None else R
    s, sh, hu = cove.s, cove.s["shoal"], cove.s["hunter"]
    d, out = d_at(x, y), []
    sub = substrate(x, y, d)
    # the bed is an area: how far to its nearest edge, and how tall the weed stands there
    ex, ey = min(max(x, BED[0]), BED[1]), min(max(y, BED[2]), BED[3])
    wd = math.hypot(ex - x, ey - y)
    if wd <= R and math.hypot(ex - BRANCH[0], ey - BRANCH[1]) <= REACH:
        de = d_at(ex, ey)
        tall = "tall, " if s["plant"] > 1.2 else "cropped low, " if s["plant"] < 0.5 else ""
        out.append(("weed", "weed", wd, _brg(ex - x, ey - y) if wd > 0.1 else None, de - s["plant"], de, f"{tall}dark green and close-grown"))
    bd = math.hypot(BRANCH[0] - x, BRANCH[1] - y)
    if bd - BRANCH_LEN <= R:
        out.append(("branch", "a fallen branch", max(0.0, bd - BRANCH_LEN), _brg(BRANCH[0] - x, BRANCH[1] - y), BRANCH_TOP, d_at(*BRANCH), "pale and bare, leaning up out of the slope, its butt going down into the dark"))
    if sh["n"] >= 1:
        hd = math.hypot(sh["x"] - x, sh["y"] - y)
        frightened = max(sh["fear"], sh["wary"]) > 0.5
        if hd - SHOAL_SPREAD <= R:
            n = sh["n"] * min(1.0, (max(R, CONE) / SHOAL_SPREAD) ** 2 * 0.5)
            count = "a few" if n < 12 else "some tens" if n < 60 else "a great many"
            if frightened:
                doing = "going fast, low over the bottom, toward " + _pt(OPEN[0] - sh["x"], OPEN[1] - sh["y"])
            elif sh["doing"] == "feeding in the bed":
                doing = "in the top of the weed, turning as they feed"
            elif sh["doing"] == "gathered in a lamp's light":
                doing = "crowding into the light, close, unafraid"
            elif sh["doing"].startswith("on its way"):
                goal = OPEN if "open water" in sh["doing"] else ((BED[0] + BED[1]) / 2, (BED[2] + BED[3]) / 2)
                doing = "passing in a loose band toward " + _pt(goal[0] - sh["x"], goal[1] - sh["y"])
            else:
                doing = "hanging in open water"
            top = shoal_top(cove, d_at)
            out.append(("shoal", "fish", max(0.0, hd - SHOAL_SPREAD), _brg(sh["x"] - x, sh["y"] - y), top, top + 0.8, f"{count}, hand-long, silver when they turn · {doing}"))
    hd = math.hypot(hu["x"] - x, hu["y"] - y)
    if hd <= R and s["life"]["alive"]:
        moving = hu["doing"] in ("closing on the shoal", "going back to the branch", "fed, going back to the branch")
        top = d_at(hu["x"], hu["y"]) - 0.4 if not moving else max(1.0, min(d_at(hu["x"], hu["y"]) - 0.4, shoal_top(cove, d_at) + 0.3))
        out.append(("hunter", "one long fish", hd, _brg(hu["x"] - x, hu["y"] - y), top, top + 0.15, "an arm's length, green-barred · " + ("moving very slowly, level" if moving else "still as a stick")))
    for i, mk in enumerate(cove.s["marks"]):
        if "x" not in mk:
            continue
        md = math.hypot(mk["x"] - x, mk["y"] - y)
        if md <= R:
            out.append((f"mark{i}", "a slate on a cord", md, _brg(mk["x"] - x, mk["y"] - y), mk["zd"], mk["zd"] + 0.2, f"\"{mk['text']}\" · left by {mk['by']}, {_age(mk['at'])}"))
    out.sort(key=lambda r: r[4])
    out.append(("bottom", "the bottom", 0.0, None, d, d, sub or ""))
    return out


def _age(at, now=None):
    days = ((time.time() if now is None else now) - at) / 86400.0
    return "today" if days < 0.5 else "a day ago" if days < 1.5 else f"{days:.0f} days ago"


def _brg(dx, dy):
    return math.degrees(math.atan2(dx, dy)) % 360


def _pt(dx, dy):
    return ("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")[int((_brg(dx, dy) + 11.25) // 22.5) % 16]


def disturb(cove, crafts, d_at):
    """What the hulls out there are doing to the cove, as the three physical inputs of `fast`: (stir, approach, motor). It reads
    where a hull is, how fast it moves, how deep it draws and whether an engine is turning in the water. It never reads who gave an
    order or how."""
    sh = cove.s["shoal"]
    stir = approach = motor = 0.0
    for c in crafts:
        if c.where not in ("water", "aground", "under"):
            continue
        if math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) > REACH + MOTOR_REACH:
            continue
        hd = math.hypot(c.x - sh["x"], c.y - sh["y"])
        sog = math.hypot(c.vx, c.vy)
        thr = abs(c.c.get("throttle") or 0.0)
        inside = math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH
        if c.where == "under":
            gap = math.hypot(max(0.0, hd - SHOAL_SPREAD), max(0.0, abs(c.zd - shoal_top(cove, d_at)) - 0.8))
            if gap <= APPROACH_REACH:
                approach = max(approach, min(1.0, 0.5 * sog / SUB_FRIGHT_SPEED))
            if thr > 0.05 and hd < SUB_MOTOR_REACH:
                motor = max(motor, 0.6 * min(1.0, thr * 2.0) * (1.0 - hd / SUB_MOTOR_REACH))
            if inside and c.s.get("room", 9.0) < 0.4 and (sog > 0.05 or thr > 0.2):
                stir = max(stir, 0.6 if c.on_bottom else 0.3)     # her keel, or her screw's wash, in the bottom
                cove.stir_xy = (c.x, c.y)
            if inside and c.on_bottom and not getattr(c, "puffed", False):
                cove.stir_at(c.x, c.y, 0.35)           # settling lifts the bottom once, where she lands
                cove.note("the bottom was stirred", "a boat settled on it", None)
            c.puffed = c.on_bottom
            continue
        if hd - SHOAL_SPREAD <= APPROACH_REACH:
            approach = max(approach, min(1.0, 0.5 * sog / HULL_FRIGHT_SPEED))
        if thr > 0.05 and any(e.get("medium") == "water" and e.get("thrust", 0) > 200 for e in c.engines) and hd < MOTOR_REACH:
            motor = max(motor, min(1.0, thr * 2.0) * (1.0 - hd / MOTOR_REACH))
        if inside and sog > 0.2 and d_at(c.x, c.y) - c.draft() < 0.3:
            stir = max(stir, 0.5)                      # her keel is in the bottom
            cove.stir_xy = (c.x, c.y)
    return stir, approach, motor


def watched(crafts):
    """Whether anyone is in the cove to see what happens there: a hull on, in or under its water, inside its reach. For `fast`, which
    in a kept cove holds the pike's strike for someone who could see it."""
    return any(c.where in ("water", "aground", "under") and math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH for c in crafts)


def glass_step(since, lake_t, wind, way=False):
    """The mirror's one number, stepped: the lake second from which the cove's glass has lain unbroken, or None while it is broken.
    Wind at or over the lid's first mark breaks it, and so does a hull making real way. It knows nothing of the hour: the time sits
    on the water, and day glass counts toward a night's mirror."""
    if way or wind >= LID[0][0]:
        return None
    return lake_t if since is None else since


def cove_wind(w):
    """The wind over the cove's buoy, m/s: the air the mirror answers to."""
    return math.hypot(*w.air.wind(*GLASS_AT)[:2])


def way_on(crafts):
    """Whether any hull afloat inside the cove is making real way now, through the water or over the ground. Like `disturb` it reads
    where a hull is and how fast it moves, never who gave an order. A boat under the surface does not break it."""
    for c in crafts:
        if c.where == "water" and math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH \
                and max(abs(c.s.get("stw", 0.0)), math.hypot(c.vx, c.vy)) >= GLASS_WAY:
            return True
    return False


def lamps(crafts):
    """Where a lit lamp is under the water, if one is: the first found. (One lamp is enough for one shoal.)"""
    for c in crafts:
        if c.where == "under" and c.c.get("lamp"):
            return (c.x, c.y)
    return None


def window(cove, hour, tw, stw, inside=True, at=None):
    """How far down a look over the side reaches (m), and the words for why: (see, lid word, lid's next wind mark, light word, what
    spoils it most or None)."""
    lo = 0.0
    for top, word, f_lid in LID:
        if tw < top:
            break
        lo = top
    nxt = f"ripples begin at {LID[0][0]:g}" if word == "glass" else f"it is glass under {LID[0][0]:g}" if word == "rippled" else f"it clears to ripples under {lo:g}" if word == "small wavelets" else f"crests are breaking: it clears under {lo:g}"
    day = daylight(hour)
    f_light, light = (0.0, "night") if day <= 0.02 else (0.6, "low sun, glare on the water: looked down on her shaded side") if day < 0.35 else (1.0, "high sun")
    f_way = 1.0 if abs(stw) < 0.8 else 0.7 if abs(stw) < 2.0 else 0.3
    f_clear = 1.0 - 0.8 * max(cove.murk_at(*at) if at else (cove.s["silt"], cove.s["haze"])) if inside else 1.0
    see = SECCHI * f_lid * f_light * f_way * f_clear
    worst = min(((f_light, "it is night: the water is black"), (f_lid, f"the wind has broken the surface ({tw:.1f} m/s; {nxt})"), (f_way, f"her own bow wave smears it at {abs(stw):.1f} m/s"),
                 (f_clear, "stirred bottom hangs in the water")), key=lambda r: r[0])
    return see, word, nxt, light, (worst[1] if worst[0] < 0.9 else None)


def _glow_and_mirror(cove, w, c, see, lid, stw, inside, crafts):
    """(underwater lamp rows, whether the settled February mirror is showing at this boat right now)."""
    glow = []
    if see >= 0.4 or daylight(w.hour) > 0.02:
        return glow, False
    for o in crafts or ():
        if o is not c and o.where == "under" and o.c.get("lamp"):
            od = math.hypot(o.x - c.x, o.y - c.y)
            if od <= 20 and o.zd <= 8:
                sh = cove.s["shoal"]
                silver = sh["doing"] == "gathered in a lamp's light" and math.hypot(sh["x"] - o.x, sh["y"] - o.y) <= SHOAL_SPREAD + 2
                glow.append("below: a glow in the black water · " + ("right under her" if od < 2 else f"{od:.0f} m toward {_pt(o.x - c.x, o.y - c.y)}")
                            + f" · about {o.zd:.0f} m down · a lamp" + (" · silver moving in it, a great many small bodies crowding the light" if silver else ""))
    lit = any(o.c.get("lamp") and math.hypot(o.x - c.x, o.y - c.y) <= GLASS_LAMP for o in (c, *(crafts or ())))
    mirror = bool(cove is not None and not glow and not lit and inside and lid == "glass" and abs(stw) < 0.3 and cove.settled(w.t) >= GLASS_SETTLE_S)
    return glow, mirror


def over_side(cove, w, c, mem, d_at, hold, mmss, sunclock, crafts=None, close=False):
    """The look over the side of a boat: rows in the lake's marks (SYMBOLS.md). `mem` is the pilot's; what was seen is kept only as
    a time and a sentence (last seen), never as a place that goes on being tracked. `close=True` leans right down to the water's skin."""
    now, d = w.t, d_at(c.x, c.y)
    tw, stw = c.s.get("tw", 0.0), c.s.get("stw", 0.0)
    inside = math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH
    see, lid, nxt, light, worst = window(cove, w.hour, tw, stw, inside, (c.x, c.y))
    glow, mirror_on = _glow_and_mirror(cove, w, c, see, lid, stw, inside, crafts)
    if close and GX is not None:
        try:
            return GX.close_rows(cove, w, c, mem, mmss, sunclock, mirror_on, lid, nxt, see, worst, d_at, crafts, glow)
        except Exception:                                  # noqa: BLE001   a fault in `over close` falls back to `over`
            pass
    b = mem.setdefault("below", {"seen": {}, "at": None})
    rows = [f"over the side · lake clock {mmss(now)} · sun {sunclock(w.hour)}"]
    rows.append(f"surface: {lid} · wind {tw:.2f} m/s, {nxt}" + (" · she lies still" if abs(stw) < 0.3 else f" · she makes {abs(stw):.1f} m/s" + (", and her bow wave smears the picture" if abs(stw) >= 0.8 else "")))
    seen_now = {}
    if see < 0.4:
        rows.append(f"sight: ? because {worst}")
        rows.extend(glow)
        if mirror_on:
            # the settled mirror. Until it has settled nothing is said at all: no "not yet", no countdown
            sky_row = "below: not the lake · a small sky in the black water, turning · four stars, three slow lights, a thin grey rain falling through them"
            foot_row = f"⋯ this is a picture kept from February 2026, not a thing in the water · it shows only on glass that has lain unbroken {GLASS_SETTLE_S / 60:.0f} min · any ripple ends it"
            if GX is not None:
                try:
                    rows.extend(GX.glance_rows(cove, now, c.x, c.y, sky_row, foot_row))
                except Exception:                          # noqa: BLE001
                    rows.extend((sky_row, foot_row))
            else:
                rows.extend((sky_row, foot_row))
    else:
        rows.append((f"sight: to the bottom, {d:.1f} m down · {light}" if see >= d else f"sight: down to about {see:.1f} m of the {hold(mem, 'depth', d, 0.1 if d < 5 else 1.0):.{1 if d < 5 else 0}f} m of water here · {light}") + (" · stirred bottom hangs in the water" if inside and max(cove.murk_at(c.x, c.y)) > 0.2 else ""))
        weed_over = False
        for key, label, off, brg, top, _foot, words in things(cove, d_at, c.x, c.y):
            if key == "weed" and off > 0.1:
                continue                               # a look straight down sees the weed she is over, not the bed's edge off to one side
            where = "" if brg is None or off < 1.5 else f" · {off:.0f} m off toward {_pt(math.sin(math.radians(brg)), math.cos(math.radians(brg)))} ({round(brg / 5.0) * 5 % 360:.0f})"
            if key == "bottom":
                if top <= see and not weed_over:
                    rows.append(f"below: the bottom · {top:.1f} m down" + (f" · {words}" if words else ""))
                    seen_now[key] = "the bottom"
                else:
                    rows.append("below: the bottom ? because " + ("it is under the weed" if weed_over else f"it is {top:.1f} m down, past the picture" if top < 5 else f"it is {top:.0f} m down, far past the picture"))
                continue
            if top <= see and off <= CONE:
                faint = " · faint, at the edge of the picture" if top > 0.85 * see else ""
                extra = ""
                if key == "weed":
                    cu, cv = w.water.current(c.x, c.y) if hasattr(w, "water") else (0.0, 0.0)
                    extra = (f" · its tops lean toward {_pt(cu, cv)} with the water" if math.hypot(cu, cv) >= 0.03 else " · its tops stand straight: the water is still")
                    # the bed as a shape: where the dark floor ends, if that is near enough to see from here
                    edges = [(c.x - BED[0], "W"), (BED[1] - c.x, "E"), (c.y - BED[2], "S"), (BED[3] - c.y, "N")]
                    near_e = min(edges)
                    if near_e[0] <= 2 * CONE:
                        extra += f" · the dark floor ends about {max(1, round(near_e[0])):.0f} m toward {near_e[1]}"
                rows.append(f"below: {label}{where} · {'its top ' if key in ('weed', 'branch') else ''}{top:.1f} m down · {words}{extra}{faint}")
                seen_now[key] = label
                weed_over = weed_over or key == "weed"
            elif top <= 1.25 * see and off <= CONE and key in ("weed", "branch"):
                # just past the picture: an eye has no hard edge. There is something there and this look cannot have it
                rows.append(f"below: something dark stands under the edge of the picture, about {top:.1f} m down ? because the water lets through {see:.1f} m just now")
        if not weed_over:
            ex, ey = min(max(c.x, BED[0]), BED[1]), min(max(c.y, BED[2]), BED[3])
            wd = math.hypot(ex - c.x, ey - c.y)
            if 0.1 < wd <= 2 * CONE and d_at(ex, ey) - cove.s["plant"] <= see:
                rows.append(f"below: a dark floor begins about {max(1, round(wd)):.0f} m toward {_pt(ex - c.x, ey - c.y)}")
    # a living thing seen before and not in the picture now: a time and a reason, never a position
    for key, (t, label, x, y) in list(b["seen"].items()):
        if key in seen_now:
            continue
        moved = math.hypot(c.x - x, c.y - y)
        if now - t > 900 or moved > 30:
            del b["seen"][key]                         # she has left the place, or it was long ago: the memory is hers, not the lake's
            continue
        rows.append(f"below: {label} · last seen {mmss(t)} · not in sight now" + (f" ? because {worst}" if worst and see < 0.4 else f" · she has moved {moved:.0f} m since" if moved > 5 else " · gone from under her"))
    for key, label in seen_now.items():
        if key in ("shoal", "hunter"):
            b["seen"][key] = (now, label, c.x, c.y)
    # a thing that does not move is hers to keep as a place, as any pilot would take a bearing on it
    if "branch" in seen_now:
        b["fixed"] = (now, BRANCH[0], BRANCH[1])
    elif b.get("fixed"):
        t, fx, fy = b["fixed"]
        fd = math.hypot(fx - c.x, fy - c.y)
        if fd > 150:
            b.pop("fixed")
        elif fd > CONE:
            fb = _brg(fx - c.x, fy - c.y)
            rows.append(f"below: the branch you saw at {mmss(t)} · by your own reckoning about {max(5, round(fd / 5.0) * 5):.0f} m toward {_pt(fx - c.x, fy - c.y)} ({round(fb / 5.0) * 5 % 360:.0f})")
    st = getattr(c, "stirred", None)
    if st and st[0] is not None and now - st[0] < 1800:
        left = max(cove.murk_at(st[1], st[2]))
        sd = math.hypot(st[1] - c.x, st[2] - c.y)
        if left > 0.1 and sd > 3:
            rows.append(f"below: the bottom you stirred at {mmss(st[0])} · by your own reckoning about {max(5, round(sd / 5.0) * 5):.0f} m toward {_pt(st[1] - c.x, st[2] - c.y)}"
                        + (" · you are clear of its cloud" if max(cove.murk_at(c.x, c.y)) < 0.1 else " · its cloud still reaches you"))
    b["at"], b["shoal"] = now, "shoal" in seen_now
    rows.append(f"⋯ seen through moving water from above: counts are rough · a look takes in about {CONE:g} m to each side of her · what is under the weed, or deeper than the picture, is not in it"
                + ("" if substrate(c.x, c.y, d) else " · only the cove under the Brow has life in it yet: an empty picture elsewhere is the lake's, not a finding"))
    nx = ["`over` again in a little while: the picture opens and closes with the wind"]
    if mirror_on and GX is not None:
        nx = ["`over close` leans down into the turning sky", "`hand` puts a hand in the water"] + nx
    if substrate(c.x, c.y, d) and math.hypot(c.vx, c.vy) > HULL_FRIGHT_SPEED:
        nx.insert(0, f"fish leave a hull that comes over them faster than {HULL_FRIGHT_SPEED:g} m/s: she is making {math.hypot(c.vx, c.vy):.1f}")
    if "anchor" in c.parts and not c.c.get("anchor"):
        sc = c.parts["anchor"]["scope"]
        bd2 = math.hypot(c.x - BUOY[0], c.y - BUOY[1])
        nx.append("`anchor down` here makes her fast to the cove's buoy and stirs nothing" if bd2 <= BUOY_REACH else
                  (f"`anchor down` holds her over it (her rode reaches {sc:g} m), and clouds the water where it lands" if d <= sc else f"her anchor will not reach here ({sc:g} m of rode)")
                  + (f" · the cove's buoy is {bd2:.0f} m toward {_pt(BUOY[0] - c.x, BUOY[1] - c.y)}, not yet in reach (it is taken inside {BUOY_REACH:g} m)" if bd2 <= 40 else
                     f" · the cove's buoy is about {round(bd2 / 5.0) * 5:.0f} m toward {_pt(BUOY[0] - c.x, BUOY[1] - c.y)}" if bd2 <= 120 else ""))
    rows.append("next: " + " · ".join(nx))
    return rows


def hand_side(cove, w, c, who, mmss, sunclock, crafts=None, in_forest=False):
    """Putting or trailing a hand over the side into the water (or mist)."""
    tw, stw = c.s.get("tw", 0.0), c.s.get("stw", 0.0)
    inside = math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH and not in_forest
    see, lid, _nxt, _light, _worst = window(cove, w.hour, tw, stw, inside, (c.x, c.y)) if cove is not None else (0.0, "glass" if tw < LID[0][0] else "rippled", "", "", None)
    _glow, mirror_on = _glow_and_mirror(cove, w, c, see, lid, stw, inside, crafts) if (cove is not None and not in_forest) else ([], False)
    if GX is not None:
        return GX.hand_in(cove, w, c, who, mmss, sunclock, mirror_on, lid, in_forest=in_forest)
    return ["you trail your fingers in the cold water overside."]


def told(cove, w, crafts_mem, d_at, rel, mmss):
    """What has just happened in the cove that a boat could have perceived, as lines for the lake's voice. `crafts_mem` is
    [(craft, pilot memory)]. Drains `cove.fresh`. A strike is a swirl to any boat near enough in daylight; the fish leaving are seen
    only by a pilot who was looking down at them."""
    out, fresh = [], cove.fresh
    cove.fresh = []
    for what, why, x, y in fresh:
        for c, mem in crafts_mem:
            if c.where not in ("water", "aground"):
                continue
            dist, tw = math.hypot(x - c.x, y - c.y), c.s.get("tw", 0.0)
            b = (mem or {}).get("below") or {}
            if what == "the hunter took a fish from the shoal" and why.startswith("a strike") and dist <= SWIRL_REACH and daylight(w.hour) > 0.02 and tw < LID[2][0]:
                brg = _brg(x - c.x, y - c.y)
                out.append((c, f"a swirl on the water {rel(((brg - c.hdg + 180) % 360) - 180)} ({round(brg / 5.0) * 5 % 360:.0f}), {max(5, round(dist / 5.0) * 5):.0f} m: small fish break the surface round it and are gone", 1))
            elif what == "the shoal left the bed for open water" and b.get("shoal") and b.get("at") is not None and w.t - b["at"] <= 120 and dist - SHOAL_SPREAD <= CONE:
                out.append((c, "under her the fish you were watching scatter and go, fast and low, toward " + _pt(OPEN[0] - x, OPEN[1] - y), 1))
                b["shoal"] = False
    return out


# ====================================================================================================================================
# The anchor: holding and retrieval are tied to the same bottom and the same things a diver would
# meet. A pull transmits resistance, dragging or a fouled line; it never names an unseen thing. What comes up on the flukes comes up
# only if that contact happened. Outside the cove the lake has no bottom model, and says nothing about what was down there.
FOUL_REACH = 2.5                     # m from the branch inside which an anchor lands on it and catches                                       GUESS


def anchor_down(cove, c, d_at, lake_t=None):
    """Her anchor goes to the bottom under her. Returns what her hand feels on the rode, and keeps the contact on the craft.
    Beside the cove's buoy she takes the buoy instead, and nothing goes to the bottom ("a mooring at the cove
    that isn't my anchor": anchoring was how one pilot lost the branch)."""
    d = d_at(c.x, c.y)
    if math.hypot(c.x - BUOY[0], c.y - BUOY[1]) <= BUOY_REACH:
        c.hold = {"x": c.x, "y": c.y, "sub": None, "foul": False, "tries": 0, "buoy": True}
        return "made fast to the cove's buoy: nothing goes to the bottom"
    sub = substrate(c.x, c.y, d)
    foul = sub is not None and math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= FOUL_REACH
    c.hold = {"x": c.x, "y": c.y, "sub": sub, "foul": foul, "tries": 0}
    if sub is None:
        return f"anchor down in {d:.1f} m and holding"
    sh = cove.s["shoal"]
    cove.stir_at(c.x, c.y, 0.1 if sub == "stones and sand" else 0.3, 0.0 if sub == "stones and sand" else 0.05)
    c.stirred = (lake_t, c.x, c.y)                     # hers to reckon from: where she put a cloud in the water
    cove.glass_since = None                            # iron through the surface: the mirror has to settle again (the buoy breaks nothing)
    cove.rings.clear()
    if math.hypot(c.x - sh["x"], c.y - sh["y"]) - SHOAL_SPREAD <= APPROACH_REACH:
        sh["fear"] = 1.0                               # iron and rope coming down through them
    cove.note("an anchor went to the bottom" + (" on the branch" if foul else f" in {sub}"), "a boat anchored", lake_t)
    feel = ("it lands on something hard that is not the bottom, slides, and catches" if foul else
            "it lands hard and holds with a jerk" if sub == "stones and sand" else
            "it drags a little through something yielding, then grips" if sub == "weed" else
            "the rode goes slack, then she brings up softly: it has sunk in")
    return f"anchor down in {d:.1f} m: {feel}"


def anchor_up(cove, c, d_at, lake_t=None):
    """She hauls it. Returns (came up, words). A fouled anchor does not come at the first haul: she has to be hauled up over it."""
    h = getattr(c, "hold", None)
    if h and h.get("buoy"):
        c.hold = None
        return True, "cast off from the buoy"
    if not h or h["sub"] is None:
        c.hold = None
        return True, "anchor up" + (", clean" if h else "")
    cove.glass_since = None                            # hauling it through the cove's surface breaks the mirror, foul or clean
    cove.rings.clear()
    if h["foul"]:
        h["tries"] += 1
        if h["tries"] < 2:
            return False, ("the rode comes bar-tight and nothing gives: the anchor is foul of something hard on the bottom, and it is not the bottom. "
                           "`anchor up` again hauls her up over it until the rode is straight up and down")
        c.hold = None
        cove.note("a fouled anchor came free of the branch", "a boat hauled it out from above", lake_t)
        return True, "anchor up: with the rode straight up and down it breaks out with a jerk, and there is a sliver of pale, waterlogged wood jammed in the fluke"
    c.hold = None
    cove.stir_at(h["x"], h["y"], 0.15)
    c.stirred = (lake_t, h["x"], h["y"])
    if h["sub"] == "weed":
        took = min(0.01, cove.s["plant"] * 0.01)
        cove.s["plant"] -= took                        # KNOWN, in a kept cove (Cove.take): the world never hears of this centimetre, and its next word puts it back
        snail = cove.s["grazers"] > 0.3
        cove.note("an anchor tore a little weed from the bed", "a boat weighed anchor", lake_t)
        return True, "anchor up: a stem of waterweed hangs from a fluke, dark green, its leaves in whorls of three" + (", and a brown snail as long as a thumb joint is holding on to it" if snail else "")
    if h["sub"] == "soft mud":
        return True, "anchor up: grey mud on the flukes, fine as paste, and it clouds the water as it comes"
    return True, "anchor up: clean, a few grains of sand in the shackle"


# ====================================================================================================================================
# A boat under the water ("a scene I can steer through... comes before a census"). Her senses, each with its limit:
# the window (light, silt, the lamp's beam, things in the way), the hydrophone (bearing and kind of sound, never a name), her own body
# (room under her, water over her, the slope ahead). What left her sight is kept as a time and where it was then.

def _rel8(b):
    return ("ahead", "on the starboard bow", "to starboard", "on the starboard quarter", "astern", "on the port quarter", "to port", "on the port bow")[int(((b % 360) + 22.5) // 45) % 8]


def sight_under(cove, hour, eye, lamp_reach, own_silt=False, inside=True, cloud=0.0, at=None):
    """How far she sees through the water at her depth (m), how far the lamp's beam reaches if it is lit, and the words for both.
    The cove's silt and haze are the cove's: outside it only the cloud she raised herself is in the water (found from the Lantern:
    stirred silt 'hung in the water' off the Strand, 1.3 km from the anchor that raised it)."""
    lit = daylight(hour) * math.exp(-KD * eye)
    silt, haze = ((cove.murk_at(*at) if at else (cove.s["silt"], cove.s["haze"])) if inside else (0.0, 0.0))
    own_silt = own_silt or cloud > silt
    silt = max(silt, cloud)
    murk = max(silt, 0.7 * haze)
    clear = 1.0 - 0.85 * murk
    day = SIGHT * clear * (1.0 if lit > 0.05 else lit / 0.05)
    beam = min(lamp_reach, 1.5 * SIGHT) * clear if lamp_reach else 0.0
    light = "green daylight from above" if lit > 0.15 else "dim green, the day thin down here" if lit > 0.05 else "the last of the light" if lit > 0.03 else "almost dark" if lit > 0.005 else "black water"
    water = "clear" if murk < 0.15 else ("her own silt hangs round her" if own_silt else "stirred silt hangs in the water") if silt >= 0.7 * haze else "a fine haze in the water"
    return day, beam, light, water


def in_window(cove, w, c, crafts, d_at, own=False):
    """What reaches her window this instant, as data: the light and the water, then every thing light reaches with nothing standing
    before it, nearest first. ONE scan feeds the window's rows (`dive_view`) and what the lake tells her unasked
    (`passage.under_water`), so the two cannot disagree. `own` says the silt in the water is hers. Each thing is a dict: key, label,
    dist (m, slant), off (m, level), relb (degrees off her bow, or None), place, vert, words, and the row as the window prints it."""
    s = c.s
    d, zd = d_at(c.x, c.y), c.zd
    tall = c.parts["ballast"]["height"]
    eye = max(0.0, zd - tall * 0.5)
    lamp_on = bool(c.c.get("lamp")) and "lamp" in c.parts
    inside = math.hypot(c.x - BRANCH[0], c.y - BRANCH[1]) <= REACH
    day, beam, light, water = sight_under(cove, w.hour, eye, c.parts["lamp"]["reach"] if lamp_on else 0.0, own and inside, inside, getattr(c, "cloud", 0.0), (c.x, c.y))
    see = max(day, beam)
    thr = c.c.get("throttle") or 0.0
    room = s.get("room", d - zd)
    # what is in sight. A thing is seen if light reaches it, it is near enough, and nothing stands in the way
    items, hidden = [], False
    bd = math.hypot(BRANCH[0] - c.x, BRANCH[1] - c.y)
    bb = _brg(BRANCH[0] - c.x, BRANCH[1] - c.y)
    for key, label, off, brg, top, foot, words in things(cove, d_at, c.x, c.y, R=max(see, 0.5) + 1.0):
        if key == "bottom":
            continue
        dv = 0.0 if top <= eye <= foot else min(abs(eye - top), abs(eye - foot))
        dist = math.hypot(off, dv)
        relb = None if brg is None else ((brg - c.hdg + 180) % 360) - 180
        in_beam = lamp_on and relb is not None and abs(relb) <= 35 and dist <= beam
        if not (dist <= day or in_beam or (lamp_on and dist <= 1.0)):
            continue
        if key in ("shoal", "hunter") and bd - BRANCH_LEN <= see and off > bd and brg is not None and abs(((brg - bb + 180) % 360) - 180) < 25:
            hidden = True                              # the wood is between her and it
            continue
        if key == "weed":
            vert = "her keel is down among the stems" if zd > top - 0.05 else f"its tops {top - zd:.1f} m below her keel"
            wash = " · her motor washes them flat behind her; ahead they stand still" if thr > 0.2 and top - zd < 1.0 else ""
            snails = " · brown snails on the leaves, thumb-joint long" + (", many" if cove.s["grazers"] > 0.7 else "") if cove.s["grazers"] > 0.3 and top - eye < 1.0 and off < 1.0 else ""
            place, tail = ("all round her" if off < 0.5 else f"{off:.0f} m " + _rel8(relb)), wash + snails
        else:
            if key == "branch":                         # a tall thing: where its top is against her keel, as the weed has
                vert = f"its top {top - zd:.1f} m below her keel" if zd < top - 0.05 else "she is down alongside it" if zd < foot - 0.3 else "she is at its foot"
            else:
                vert = "level with her" if dv < 0.3 else f"{abs(eye - (top + foot) / 2):.1f} m {'below' if (top + foot) / 2 > eye else 'above'} her"
            place = "right beside her" if off < 1.0 else f"{off:.0f} m {_rel8(relb)}"
            tail = " · at the edge of the light" if dist > 0.85 * max(day, beam if in_beam else 0) else ""
        items.append({"key": key, "label": label, "dist": dist, "off": off, "relb": relb, "place": place, "vert": vert, "words": words,
                      "row": f"{label} · {place} · {vert} · {words}{tail}"})
    for o in crafts:                                    # a hull on the surface shows dark against the light, farther than a fish does
        if o is c or o.where not in ("water", "aground", "under"):
            continue
        od = math.hypot(o.x - c.x, o.y - c.y)
        relb = ((_brg(o.x - c.x, o.y - c.y) - c.hdg + 180) % 360) - 180
        if o.where == "under":
            if math.hypot(od, abs(o.zd - zd)) <= max(day, 0.0) or (o.c.get("lamp") and od <= 25):
                place, words = f"{od:.0f} m {_rel8(relb)}", ("her lamp a soft ball of light" if o.c.get("lamp") else "a dark shape")
                items.append({"key": "boat:" + o.name, "label": "another boat under the water", "dist": od, "off": od, "relb": relb, "place": place, "vert": "", "words": words,
                              "row": f"another boat under the water · {place} · {words}"})
        elif day >= 0.4 and math.hypot(od, zd) <= HULL_SIGHT * day:
            L = (o.hull or {}).get("length", 4)
            place = "right over her" if od < 2 else f"{od:.0f} m " + _rel8(relb)
            words = f"{'long and narrow' if L > 10 else 'small'}, dark against the light · " + ("lying still" if o.s.get("sog", 0) < 0.3 else "moving") + (" · a rope goes down from it to the bottom" if o.c.get("anchor") else "")
            items.append({"key": "hull:" + o.name, "label": "above: a hull", "dist": od, "off": od, "relb": relb, "place": place, "vert": "", "words": words,
                          "row": f"above: a hull · {place} · {words}"})
    if room <= max(day, beam * 0.6, 0.0) or c.on_bottom:
        sub = substrate(c.x, c.y, d)
        items.append({"key": "bottom", "label": "the bottom", "dist": room, "off": 0.0, "relb": None, "place": "under her", "vert": "", "words": sub if sub and sub != "weed" else "",
                      "row": ("the bottom · she sits on it" if c.on_bottom else f"the bottom · {room:.1f} m under her keel") + (f" · {sub}" if sub and sub != "weed" else "")})
    items.sort(key=lambda it: it["dist"])
    return {"d": d, "zd": zd, "eye": eye, "tall": tall, "lamp": lamp_on, "inside": inside, "day": day, "beam": beam, "see": see, "light": light, "water": water,
            "room": room, "items": items, "hidden": hidden}


def dive_view(cove, w, c, mem, crafts, d_at, hold, mmss, sunclock):
    """What she perceives under the water, as rows in the lake's marks."""
    now, s = w.t, c.s
    b = mem.setdefault("dive", {"seen": {}, "last": None, "stirred": None})
    if c.on_bottom or (s.get("room", 9) < 0.4 and abs(c.c.get("throttle") or 0) > 0.2):
        b["stirred"] = now
    own = b["stirred"] is not None and now - b["stirred"] < 1800
    win = in_window(cove, w, c, crafts, d_at, own)
    d, zd, tall, lamp_on, inside = win["d"], win["zd"], win["tall"], win["lamp"], win["inside"]
    day, beam, light, water = win["day"], win["beam"], win["light"], win["water"]
    rows = [f"under · lake clock {mmss(now)} · sun {sunclock(w.hour)} · keel {hold(mem, 'zd', zd, 0.1):.1f} m down, in {hold(mem, 'depth', d, 0.1):.1f} m of water"]
    last = b["last"]
    if last:
        made = math.hypot(c.x - last["x"], c.y - last["y"])
        tape = ([f"{made:.1f} m made good toward {_pt(c.x - last['x'], c.y - last['y'])}"] if made >= 0.5 else []) + \
               ([f"keel {last['zd']:.1f} → {zd:.1f} m down"] if abs(zd - last["zd"]) >= 0.3 else [])
        rows.append(f"Δ you · since your last look {mmss(last['t'])}, {now - last['t']:.0f} s: " + (" · ".join(tape) if tape else "lying where you were"))
        if (last["water"] == "clear") != (water == "clear"):
            rows.append(f"Δ {'you' if own and water != 'clear' else 'lake'} · the water: {last['water']} → {water}")
        if last["lamp"] != lamp_on:
            rows.append(f"Δ you · lamp {'lit' if lamp_on else 'out'}")
    want, wz, thr = s.get("want", 0.0), s.get("wz", 0.0), c.c.get("throttle") or 0.0
    trim = "sitting on the bottom" if c.on_bottom else f"holding {want:.1f} m" if abs(want - zd) < 0.15 else \
        f"{'sinking' if wz > 0 else 'rising'} toward {want:.1f} m · there {mmss(now + abs(want - zd) / max(0.05, abs(wz)))} · in {max(1, round(abs(want - zd) / max(0.05, abs(wz)))):.0f} s"
    rows.append(f"she: heading {hold(mem, 'hdg', c.hdg, 5, True):.0f} · {abs(s.get('stw', 0)):.1f} m/s through the water" + (" astern" if s.get('stw', 0) < -0.05 else "") + (f" · motor {thr * 100:+.0f}%" if thr else " · motor stopped") + f" · tanks: {trim}")
    room = s.get("room", d - zd)
    ahead = None
    for k in range(1, 16):                              # the slope ahead, as far as she can see it
        fx, fy = math.sin(math.radians(c.hdg)), math.cos(math.radians(c.hdg))
        if d_at(c.x + fx * k * 2, c.y + fy * k * 2) < zd + 0.2:
            ahead = k * 2
            break
    see = max(day, beam)
    rows.append(f"room: {hold(mem, 'room', room, 0.1):.1f} m of water under her keel · {hold(mem, 'over', max(0.0, zd - tall), 0.1):.1f} m over her hatch to the surface"
                + (f" · the bottom rises to her keel's depth about {ahead} m ahead" if ahead is not None and ahead <= max(see, 2.0) + 2 and not c.on_bottom else "")
                + (f" · she is built for {c.parts['ballast']['depth']:g} m" if zd > c.parts["ballast"]["depth"] - 1.0 else ""))
    rows.append(f"window: {light} · {water}" + (f" · she sees about {hold(mem, 'day', day, 0.2):.1f} m" if day >= 0.4 else "") + (f" · the lamp's beam reaches {hold(mem, 'beam', beam, 0.2):.1f} m ahead" if lamp_on else "")
                + ("" if day >= 0.4 or lamp_on else " ? because the silt lets nothing through" if light not in ("almost dark", "black water") else
                   " ? because there is no light down here and her lamp is out" if "lamp" in c.parts else " ? because there is no light down here"))
    # what is in sight, nearest first: the scan is `in_window`, shared with what the lake tells her unasked
    hidden = win["hidden"]
    scene = [(it["dist"], it["row"]) for it in win["items"]]
    seen_now = {it["key"]: (it["label"], _rel8(it["relb"]) if it["relb"] is not None else "beside her") for it in win["items"] if it["key"] in ("shoal", "hunter")}
    rows.append(f"in sight {len(scene)}" + ("" if scene else (" · clear water, nothing in it" if water == "clear" and see >= 0.4 else
                                                           f" · nothing within the {see:.1f} m she sees" if see >= 1.0 else " · nothing shows through the silt" if see >= 0.2 else "")))
    rows += ["  " + r for _, r in scene]
    if hidden:
        rows.append("  beyond the wood: unseen")
    for key, (t, label, wherewas, x, y) in list(b["seen"].items()):
        if key in seen_now:
            continue
        if now - t > 900:
            del b["seen"][key]
            continue
        rows.append(f"last seen: {label} · {mmss(t)} · it was {wherewas} then · not in sight now" + (" · the wood is in the way" if hidden else ""))
    for key, (label, wherewas) in seen_now.items():
        b["seen"][key] = (now, label, wherewas, c.x, c.y)
    if any(r[1].startswith("a fallen branch") for r in scene):
        b["fixed"] = (now, BRANCH[0], BRANCH[1])
    elif b.get("fixed"):                                # a thing that does not move is hers to keep as a place (both first dives
        t, fx2, fy2 = b["fixed"]                        # lost the branch and had no row to steer back by)
        fd = math.hypot(fx2 - c.x, fy2 - c.y)
        if fd > 150:
            b.pop("fixed")
        else:
            fb = _brg(fx2 - c.x, fy2 - c.y)
            rows.append(f"by her own reckoning: the branch she saw at {mmss(t)} · about {max(1, round(fd - BRANCH_LEN)):.0f} m {_rel8(((fb - c.hdg + 180) % 360) - 180)} ({round(fb / 5.0) * 5 % 360:.0f})")
    b["shoal"], b["at"] = "shoal" in seen_now, now
    if "hydrophone" in c.parts:
        rows.append("heard: " + " · ".join(heard_under(c, crafts)))
    b["last"] = {"t": now, "x": c.x, "y": c.y, "zd": zd, "water": water, "lamp": lamp_on}
    rows.append("⋯ the window shows what light reaches and nothing stands before · the phones give a kind of sound and a side, never a name · `last seen` is where a thing was, not where it is")
    nx = [f"`dive <m>` (the bottom is {d:.1f} m down here)", "`surface`", "`throttle 0` to lie still and listen" if thr else "`throttle 10` creeps her ahead"]
    if inside and abs(s.get("stw", 0)) > SUB_FRIGHT_SPEED:
        nx.insert(0, f"fish leave a boat that comes at them faster than {SUB_FRIGHT_SPEED:g} m/s, and her motor carries: she is making {abs(s.get('stw', 0)):.1f}")
    if "lamp" in c.parts:
        nx.append("`lamp off`" if lamp_on else "`lamp on`")
    if "sounder" in c.parts:
        nx.append("`sound`")
    rows.append("next: " + " · ".join(nx + ["`mark <words>` leaves a slate here"]))
    return rows


def heard_under(c, crafts):
    """The hydrophone: a kind of sound and a side. Her own motor masks what is faint. It never says whose."""
    own = abs(c.c.get("throttle") or 0.0)
    out = []
    for o in crafts:
        if o is c or o.where not in ("water", "aground", "under"):
            continue
        od = math.hypot(o.x - c.x, o.y - c.y)
        side = _rel8(((_brg(o.x - c.x, o.y - c.y) - c.hdg + 180) % 360) - 180) if od > 3 else "overhead"
        thr = abs(o.c.get("throttle") or 0.0)
        big = any(e.get("medium") == "water" and e.get("thrust", 0) > 200 for e in o.engines)
        level, kind = 0.0, None
        if thr > 0.05 and big:
            level, kind = min(1.0, thr * 2) * max(0.0, 1 - od / 400.0), "a low thrum"
        elif thr > 0.05 and any(e.get("medium") == "water" for e in o.engines):
            oars = any(k in str(e.get("name", "")).lower() for e in o.engines for k in ("oar", "scull", "paddle"))
            level, kind = 0.5 * max(0.0, 1 - od / 80.0), ("a slow regular pulse and a drip" if oars else "a thin whine")
        elif o.s.get("sog", 0) > 3.0:
            level, kind = 0.6 * max(0.0, 1 - od / 120.0), "a hiss of water along something moving fast"
        if kind and level > (0.45 if own > 0.2 else 0.05):
            out.append(f"{kind} {side}, {'loud' if level > 0.6 else 'clear' if level > 0.25 else 'faint'}")
    if own > 0.2:
        out.insert(0, "her own motor, which covers anything faint")
    return out or ["nothing but the lake"]


def sounding(cove, c, d_at, mmss, now):
    """A deliberate echo sounding: a narrow cone straight down from her keel (and, under water, a line ahead). It gives ranges and
    how hard a thing is. It cannot hear close to itself, it cannot see under a hard return, and it never says what a thing is.
    The pulse is far above what a roach hears (they hear to a few kHz; sounders work at tens of kHz and up), so it frightens
    nothing here. That is as I remember it, not re-read: WEAK."""
    under = c.where == "under"
    start = c.zd if under else c.draft()
    d = d_at(c.x, c.y)
    span = max(0.0, d - start)
    across = max(0.3, 0.35 * span)
    rows = [f"sounding · looked {mmss(now)} · straight down from her keel · a patch about {across:.1f} m across at the bottom · ranges good to about 0.3 m",
            "  to 0.5 m under her keel · ? because the sounder cannot hear this close to itself"]
    shadow = False
    for key, label, off, brg, top, foot, words in things(cove, d_at, c.x, c.y, R=across / 2 + 0.2):
        if key == "bottom" or key.startswith("mark") or foot <= start + 0.5 or (key == "weed" and off > 0.1):
            continue
        a, z = max(0.5, top - start), foot - start
        if key == "shoal":
            rows.append(f"  {a:.1f} to {z:.1f} m under her keel · scattered small returns, shifting")
        elif key == "weed":
            rows.append(f"  {a:.1f} m under her keel · a soft, patchy return: something yielding stands {foot - top:.1f} m off the bottom")
        elif key == "branch":
            rows.append(f"  {a:.1f} m under her keel · a hard, narrow return, above the bottom's")
            rows.append("  under it · ? because a hard return shadows what lies below it")
            shadow = True
        elif key == "hunter":
            rows.append(f"  {a:.1f} m under her keel · one strong single return")
    sub = substrate(c.x, c.y, d)
    kind = {"stones and sand": "a hard, sharp return", "soft mud": "a weak, smeared return", "weed": "a firm return under the soft one"}.get(sub, "a return")
    if not shadow:
        rows.append(f"  the bottom · {span:.1f} m under her keel, {d:.1f} m of water · {kind}")
    if under:
        fx, fy = math.sin(math.radians(c.hdg)), math.cos(math.radians(c.hdg))
        rise = next((k for k in range(1, 41) if d_at(c.x + fx * k, c.y + fy * k) < c.zd + 0.2), None)
        rows.append(f"  ahead · the bottom comes up to her keel's depth at {rise} m" if rise else "  ahead · the bottom does not come up to her keel's depth inside 40 m")
        bd = math.hypot(BRANCH[0] - c.x, BRANCH[1] - c.y)
        if 2 < bd <= 40 and abs(((_brg(BRANCH[0] - c.x, BRANCH[1] - c.y) - c.hdg + 180) % 360) - 180) < 15 and c.zd >= BRANCH_TOP - 0.3 and (rise is None or bd - 4 < rise):
            rows.append(f"  ahead · a hard return at {max(1, round(bd - 4)):.0f} m, standing up off the bottom")
    rows.append("⋯ an echo gives a range and how hard a thing is, never what it is")
    return rows


def leave_mark(cove, c, by, text, lake_t=None, now=None):
    """A dated slate, tied where she is: a pilot's own words, for whoever comes after to find or not find."""
    mk = {"by": by, "text": text[:120], "at": time.time() if now is None else now, "lake_t": lake_t, "x": c.x, "y": c.y, "zd": max(0.3, c.zd - 0.3)}
    cove.s["marks"].append(mk)
    del cove.s["marks"][:-40]
    cove.note("a slate was left", f"{by} tied it", lake_t)
    return mk
