#!/usr/bin/env python3
"""The lake's engine: one clock, one world, everybody's craft, and the lake's own voice.

    server.py serve [--hour 9] [--seed N] [--rate 1.0] [--no-voice]

Two clocks, on purpose. The lake keeps its own (it runs whether or not anyone looks: the wind walks, the seiche rocks,
an untended boat sails on). Each pilot's attention keeps another. What joins them is the lake speaking first:
  * every answer to a pilot carries what changed for her craft since she last heard;
  * `lake wait` sleeps on the lake's clock and returns the moment the lake has something to say to her;
  * a pilot who has stopped calling is found where she fell: a direct message from the host, change-driven and
    rate-limited, never on a timer for its own sake. After long silence the craft minds herself, says so, and the
    lake stops calling until the pilot speaks. Rest and absence must not read the same.
The kernel's word (SO_PEERCRED) says who is calling; a craft answers only to its owner.
"""
import collections, json, math, os, queue, re, sys, threading, time

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import world as W                                                   # noqa: E402
from craft import Craft, Rope, Refused                             # noqa: E402
import sense                                                        # noqa: E402
import ship as shipview                                             # noqa: E402   what each hand sees from her station on a craft worked by several
import frame                                                        # noqa: E402
import under                                                        # noqa: E402
import brow                                                         # noqa: E402
import island                                                       # noqa: E402
import passage                                                      # noqa: E402
import stairs                                                       # noqa: E402
import tarn as tarn_mod                                             # noqa: E402
import forest_visit                                                 # noqa: E402
import level_visit                                                  # noqa: E402   the Level, the way through the Brow (level.py)
try:
    import fixes                                                    # noqa: E402   where each craft is, for whoever draws the lake (the house's overhead)
except Exception:                                                   # noqa: BLE001   a lake that can't say where its boats are is still a lake
    fixes = None
try:
    import shafthead                                                # noqa: E402   the head of the Level's shaft on the Brow
except Exception:                                                   # noqa: BLE001   a shaft head that won't import closes the ridge path, never the lake
    shafthead = None
try:
    import forest                                                   # noqa: E402
except Exception:                                                   # noqa: BLE001
    forest = None
try:
    import listen                                                   # noqa: E402
except Exception:                                                   # noqa: BLE001
    listen = None

TICK = 0.25
EARS = {"keen": 20.0, "normal": 45.0, "calm": 120.0, "off": None}   # least wall seconds between two unasked messages
# The human behind this repository: "I'd like the world to tell you you're traveling rather than waiting until "something happens". The
# feedback should be ambient". And: "constant, unasked for context coming from a world interacted with". So while a craft
# is under way and her pilot has said nothing, the lake tells her the passage by itself at this pace (OUR seconds), and a
# pilot never has to sit inside a `wait` to feel a journey. At rest it speaks only when the scene round her changes.
PASSAGE_EVERY = {"keen": 30.0, "normal": 60.0, "calm": 150.0, "off": None}
UNDER_SOON = 15.0                   # OUR seconds: under water a change in her window is told this soon after the last telling, not on the minute
REST_HEARS = 1200.0                 # a boat at rest is told of the light changing only while her pilot spoke within this (ours)
URGENT_GAP = 20.0
CALL_AFTER, MIND_AFTER, QUIET_AFTER = 150.0, 300.0, 720.0   # OUR seconds of a pilot's silence (not the lake's)
LEFT_OUT, CLOSE_EMPTY = 7200.0, 10800.0
HINT = "(`lake look` says what you see · `lake ears calm|off` to be called less)"
CREW_VERBS = {"look", "scan", "plain", "do", "crew", "wait", "who", "log", "fleet", "chart", "listen", "hail", "sound", "note", "flight", "wind"}   # a hand's words on another's deck
WEATHER_HANDS = ()                   # who may tell the lake its wind by hand: nobody. The wind is the world's, or the lake's own
HAND_HOLD_S = 1800.0                # under a world a hand's wind is lent, not given: this long once it has come round, unless told `for`
HAND_HOLD_MAX_S = 10800.0           # and never longer than this at one telling
HAND_EASE_S = 120.0                 # how long it takes to ease back to the world's (or the lake's own) when its time is up


class Shore:
    """Someone standing on the Strand with no craft out: enough of a craft for the far glass."""
    x, y, z, hdg, where, name, owner, rope, vx, vy = W.STRAND[0], W.STRAND[1], 2.0, 0.0, "shore", "", "", None, 0.0, 0.0


class Pilot:
    aboard = None                                      # a pilot put back from a checkpoint older than stations stands at none

    def __init__(self, owner):
        self.owner, self.craft, self.fleet = owner, None, {}
        self.inbox, self.log = [], collections.deque(maxlen=400)
        self.ears, self.level = sense.Ears(), "normal"
        self.far = {}
        self.mem = frame.memory()                      # what the new helm view keeps for this pilot: grains, the far glass, their turn, a short trail
        self.last_verb = 0.0                           # lake time
        self.wall_verb = self.wall_push = self.wall_said = 0.0     # our time
        self.waiting = 0
        self.called = self.minded = self.quiet = self.said_last = False
        self.offer = None
        self.passage = {}                              # what she was last told of her passage (passage.py)
        self.due = False                               # the lake owes her the passage unasked (set by the clock under way, by a change at rest)
        self.note = None                               # (lake time, her own words): what she said she was doing, handed back when the lake calls her
        self.visit = None                              # foot / aboard state in the mist forest (forest_visit.py)
        self.aboard = None                             # {owner, ship, station}: the station she stands on a craft worked by several (Engine.crew)


def _who_visitor_line(p):
    """One `who` line for an active mist-forest visitor (never places kept hulls in Engine.out())."""
    v = p.visit
    posture = v.get("posture") or "standing"
    node = v.get("node") or "edge"
    if posture == "aboard":
        hull = v.get("aboard_name") or "kept hull"
        fork = v.get("aboard_fork") or "a fork"
        return f"{hull} (kept): aboard in {fork}, in the mist forest ({p.owner})"
    if posture == "sitting":
        fork = v.get("hollow_fork") or "a fork"
        return f"on foot: sitting under {fork}, in the mist forest ({p.owner})"
    return f"on foot: standing at {node}, in the mist forest ({p.owner})"


class Engine:
    def __init__(self, seed=None, hour0=9.0, rate=1.0, send=None, run_dir=None, spin=600):
        self.run = run_dir or os.path.join(HERE, "run")
        os.makedirs(os.path.join(self.run, "craft"), exist_ok=True)
        self.w = W.World(seed if seed is not None else int(time.time()) % 100000, (hour0 - spin * W.DAY_RATE / 3600.0) % 24)
        # the rooted island (island.py): made with the world and warmed through the same spin, so it opens where the
        # hour would have it. Like the cove, it must never keep the lake shut.
        self.island = None
        try:
            self.island = island.attach(self.w)
        except Exception as e:                          # noqa: BLE001
            print(f"the island did not rise: {type(e).__name__}: {e}", flush=True)
        # the cove's mirror (under.glass_step) settles through the same spin: the air is the world's, and the water was
        # lying there before the door opened. A fault takes the mirror out, never the lake down.
        glass, self.glass_on = None, True
        for _ in range(int(spin / 0.5)):
            self.w.step(0.5)
            if self.glass_on:
                try:
                    glass = under.glass_step(glass, self.w.t, under.cove_wind(self.w))
                except Exception as e:                  # noqa: BLE001
                    print(f"the mirror fell out of the spin: {type(e).__name__}: {e}", flush=True)
                    glass, self.glass_on = None, False
            if self.island:
                try:
                    self.island.step(self.w, 0.5)
                except Exception as e:                  # noqa: BLE001   a fault in the spin must not keep the lake shut either
                    print(f"the island fell out of the spin: {type(e).__name__}: {e}", flush=True)
                    self.island = self.w.island = None
        if self.island:
            self.island.news.clear()                    # what it did before anyone was here is not news
        self.rate, self.send = clamp(rate, 0.25, 4.0), send
        self.pilots, self.ropes = {}, []
        self.shelve = True                             # a craft built is written to the shelf at once; a kernel turns this off and keeps the shelf itself
        self.weather = None                            # a wind told by hand that is still coming round (blow)
        self.hand = None                               # a wind held by hand: {"by", "d", "s", "until"}; until None holds until `wind own`
        self.hosted = False                            # under a world's kernel (kernel.py sets it): the low wind is the world's row, a hand's is lent
        self.world_wind = None                         # the world's low wind as its last row gave it, [from, m/s]; None: no reading
        self.tick_wall = None                          # the second the last tick was handed: the clock every pilot's attention is kept on
        self.jot = lambda msg: None                    # serve() points this at run/lake.log
        self.cond = threading.Condition(threading.RLock())
        self.outq = queue.Queue()
        self.alive = True
        self.empty_wall = None
        # where each craft is, for whoever draws the lake (fixes.py): her last fix, how many have been made, whether the file is owed
        self.fixed, self.fix_seq, self.fix_owed = {}, 0, True
        self.headed = {}                               # each craft's head and the second it was read, a tick ago: her rate of turn is the difference
        self.worked = None                             # how the locks stood when the file last told them
        # under the lake: the Brow cove (under.py). It keeps our calendar while the lake is shut, so it loads from its own file
        self.cove, self.cove_wall = None, 0.0
        try:
            # LAKE_WORLD_KEPT names the file the house's world writes what it keeps of the cove to (kinds/lake-kept.ts). Named, the
            # world's calendar is the cove's and this lake steps none of its own (under.Cove.take); unnamed, a cove never yet kept is as it was
            self.cove = under.Cove(os.path.join(self.run, "under.json"), kept=os.environ.get("LAKE_WORLD_KEPT") or None)
            self.cove.glass_since = glass              # what the spin saw of its glass; never from the file
        except Exception as e:                          # noqa: BLE001   the cove must never keep the lake shut
            print(f"the cove did not open: {type(e).__name__}: {e}", flush=True)
        # the tarn above the Flight (tarn.py): the water the staircase climbs on. Like the cove it keeps our calendar while the
        # lake is shut, in its own file, and like the cove it must never keep the lake shut: without it the pound never runs short
        self.tarn, self.tarn_wall = None, 0.0
        self.at_open = []                               # what the open found, in sentences: serve() writes them to the journal once it has one
        try:
            self.tarn = tarn_mod.Tarn(os.path.join(self.run, "tarn.json"))
            self.tarn.save()
            self.w.water.stair.tarn = self.tarn
            if getattr(self.tarn, "note", None):
                self.at_open.append(self.tarn.note)
        except Exception as e:                          # noqa: BLE001
            print(f"the tarn did not open: {type(e).__name__}: {e}", flush=True)
        # and the Flight's own water, kept across a close in a file beside the tarn's. The tarn
        # remembers every lockful it gave, so the chambers have to remember what they hold: a flight that came back set for a
        # boat going up at every open would be four lockfuls made from nothing each time the lake closed itself.
        self.flight_file, self.flight_kept = os.path.join(self.run, "flight.json"), None
        try:
            self.open_flight()
        except Exception as e:                          # noqa: BLE001   like the cove and the tarn, it must never keep the lake shut
            print(f"the Flight's water was not opened: {type(e).__name__}: {e}", flush=True)
        for fn in sorted(os.listdir(os.path.join(self.run, "craft"))):
            if fn.endswith(".json"):
                try:
                    spec = json.load(open(os.path.join(self.run, "craft", fn)))
                    Craft(spec, spec["owner"])
                    self.pilot(spec["owner"]).fleet[spec["name"].lower()] = spec
                except Exception as e:                  # a craft file the yard can no longer read stays on the shelf
                    print(f"skipped {fn}: {e}", flush=True)
        self.forest = None
        if forest is not None:
            try:
                forest.attach(self)
            except Exception as e:                      # noqa: BLE001   like the cove and the tarn, the forest must never keep the lake shut
                print(f"the forest did not open: {type(e).__name__}: {e}", flush=True)
        self.w.forest = self.forest                     # perception reads the same keeper; no second file reader
        self.level = None                               # the Level (level.py; its door is level_visit.py)
        if level_visit.L is not None:
            try:
                level_visit.L.attach(self)
            except Exception as e:                      # noqa: BLE001   like the forest, the Level must never keep the lake shut
                self.level = None
                print(f"the Level did not open: {type(e).__name__}: {e}", flush=True)
        self.listen = None                              # the lake's sound above the water (listen.py): hails in the air, each pilot's hearing
        if listen is not None:
            try:
                listen.attach(self)
            except Exception as e:                      # noqa: BLE001   a lake with no sound is still a lake
                print(f"the lake's sound did not open: {type(e).__name__}: {e}", flush=True)

    def open_flight(self):
        """The Flight's water as the last close left it, if its file can be believed. If there is no file it starts set for a
        boat going up (the founding state: four full chambers the tarn was never charged for, once). A file that can't be
        believed is never restored and never overwritten blind: it is kept aside, and the flight starts as if there were none."""
        s, path = self.w.water.stair, self.flight_file
        if not os.path.exists(path):
            self.at_open.append("the Flight: no file of its water here, so it starts set for a boat going up")
            return
        closed = False
        try:
            d = json.load(open(path))
            closed = bool(d.pop("closed", False)) if isinstance(d, dict) else False
            up = s.restore(d)
        except Exception as e:                          # noqa: BLE001
            aside, k = f"{path}.unread-{int(time.time())}", 0
            while os.path.exists(aside):                # two in one second are two files
                k += 1
                aside = f"{path}.unread-{int(time.time())}.{k}"
            os.replace(path, aside)
            self.at_open.append(f"the Flight's file could not be believed ({type(e).__name__}: {e}): it is kept beside the new one as "
                                f"{os.path.basename(aside)}, and the flight starts set for a boat going up")
            return
        # A file with no close written in it is what a kill leaves (it was once called "as the last close left it")
        how = ("the Flight stands as the last close left it, " if closed else
               "the lake was not closed last time (killed, or the power went): the Flight stands as it was last written, a moment before it stopped, ")
        setting = stairs.quietly(self.w, "the open's word", "its setting not told", lambda: stairs.setting(self.w).split(":")[0])
        self.at_open.append(how + setting + (" · the paddles left up at " + " and ".join(stairs.gates_name(j) for j in up) + " were dropped by the keeper" if up else " · every paddle was down"))

    def flight_moved(self):
        """Has the Flight's water or a gate moved since it was last written? Five millimetres of a chamber is the grain: the
        bottom chamber follows the lake's lean all day with its gates open, and that is not worth a write a tick."""
        k, st = self.flight_kept, self.w.water.stair.st
        return (k is None or any(k["state"][key] != st[key] for key in ("gates", "paddles"))
                or any(abs(a - b) > 0.005 for a, b in zip(k["state"]["levels"], st["levels"])))

    def keep_water(self, closing=False):
        """The tarn's file and then the Flight's, at one moment, in that order, and under the engine's lock so that no tick is
        moving water between the two (the close's call once ran beside a tick, and 12 pairs of files in
        3000 held water the tarn had not been charged for). If the tarn's can't be written the Flight's is not either.
        The tick calls this whenever the water or a gate has moved, not once a minute: a lake that is KILLED keeps what
        was last written, and with a minute between writes a chamber that had run out to the lake opened full again,
        1.2 lockfuls made from nothing. What a kill can cost now is 5 mm of a chamber, either way.
        The file says whether it was written by a close, so the next open can say which it found."""
        with self.cond:
            if self.tarn:
                try:
                    self.tarn.catch_up(self.now())
                    self.tarn.save()
                except Exception as e:                  # noqa: BLE001
                    self.jot(f"tarn fault: {type(e).__name__}: {e} · the Flight's water is not written past it")
                    return
            self._keep_flight(closing)

    def _keep_flight(self, closing):
        try:
            kept = self.w.water.stair.kept()
            if closing or kept != self.flight_kept:
                with open(self.flight_file + ".tmp", "w") as f:
                    json.dump(dict(kept, closed=bool(closing)), f)
                os.replace(self.flight_file + ".tmp", self.flight_file)
                self.flight_kept = kept
            if closing:
                self.jot("the Flight is left " + stairs.quietly(self.w, "the close's word", "with its setting not told", lambda: stairs.setting(self.w).split(":")[0])
                         + (f" · paddles up at {sum(kept['state']['paddles'])} of its gates, which the keeper will drop" if any(kept["state"]["paddles"]) else ""))
        except Exception as e:                          # noqa: BLE001
            self.jot(f"the Flight's water was not kept: {type(e).__name__}: {e}")

    def now(self):
        """Our calendar's second, for the slow lives this lake still steps itself (the tarn; a cove no world keeps). Under the
        world the kernel hands in the world's own (kernel.py), so the lake reads no clock of its own."""
        return time.time()

    def pilot(self, who):
        if who not in self.pilots:
            self.pilots[who] = Pilot(who)
        return self.pilots[who]

    def out(self):
        return [p.craft for p in self.pilots.values() if p.craft and p.craft.where != "ashore"]

    # ---- the clock ---------------------------------------------------------------------------------------------------
    def attention(self):
        """The clock a pilot's attention is measured on: whichever one tick() is handed. As its own server that is ours,
        monotonic; under a kernel it is the world's second. (On the trial a `wait` stamped the pilot
        with time.monotonic() under a world, the next tick read 1.79 billion seconds of silence, and the Verdigris was
        handed to minding the instant each wait returned. Not now(), which is the calendar's.)"""
        return self.tick_wall if self.tick_wall is not None else time.monotonic()

    def tick(self, wall):
        self.tick_wall = wall
        w = self.w
        n = max(1, math.ceil(self.rate))
        dt = TICK * self.rate / n
        news = False
        self.blow()
        told0 = {p.owner: len(p.inbox) for p in self.pilots.values() if p.craft is not None and p.craft.hands}
        for _ in range(n):
            w.step(dt)
            self.ropes = [r for r in self.ropes if not r.gone]      # a rope let go between ticks is dropped before it is worked
            for r in self.ropes:
                r.step(w.t)
            self.ropes = [r for r in self.ropes if not r.gone]
            crafts = self.out()
            for c in crafts:
                c.step(w, dt)
            islnews = []
            if self.island:
                try:
                    self.island.step(w, dt)
                    islnews, self.island.news = [words for _, words in self.island.news], []
                except Exception as e:                  # noqa: BLE001   a fault takes the island out of the lake, never the lake down
                    self.jot(f"island fault: {type(e).__name__}: {e}")
                    self.island = w.island = None
            second = int(w.t) != int(w.t - dt)
            if self.cove:
                wind, way = None, False
                if self.glass_on:
                    try:
                        wind, way = under.cove_wind(w), under.way_on(crafts)
                    except Exception as e:              # noqa: BLE001   a fault takes the mirror out, never the cove with it
                        self.jot(f"mirror fault: {type(e).__name__}: {e}")
                        self.glass_on, self.cove.glass_since = False, None
                try:
                    self.cove.fast(dt, w.hour, *under.disturb(self.cove, crafts, w.water.depth), lake_t=w.t, lamp=under.lamps(crafts), wind=wind, way=way, watched=under.watched(crafts))
                    for c, words, prio in under.told(self.cove, w, [(p.craft, p.mem) for p in self.pilots.values() if p.craft], w.water.depth, sense.rel, sense.mmss):
                        for p in self.pilots.values():
                            if p.craft is c:
                                p.inbox.append((w.t, words, prio))
                                p.log.append(f"{sense.mmss(w.t)} {words}")
                                news = True
                    if wall - self.cove_wall > 60.0:   # our calendar, and the file, once a minute of ours
                        self.cove_wall = wall
                        self.cove.catch_up(self.now())
                        self.cove.save()
                except Exception as e:                  # noqa: BLE001
                    self.jot(f"cove fault: {type(e).__name__}: {e}")
            locknews, w.water.lock.news = w.water.lock.news, []
            stairnews, w.water.stair.news = w.water.stair.news, []
            owed, w.water.stair.faults = w.water.stair.faults, []
            for ln in owed:                             # a fault in the Flight is one line here and the lake goes on
                self.jot(ln)
            if wall - self.tarn_wall > 60.0 or self.flight_moved():    # the tarn's calendar once a minute of ours; both files whenever the Flight's water has moved
                self.tarn_wall = wall
                self.keep_water()
            forestnews = []
            if self.forest and forest is not None:
                try:
                    forestnews = forest.tick(self, dt)
                except Exception as e:                  # noqa: BLE001
                    self.jot(f"forest fault: {type(e).__name__}: {e}")
                    forestnews = []
            for own, words in forestnews:
                q = self.pilots.get(own)
                if q and q.visit:
                    q.inbox.append((w.t, words, 1))
                    q.log.append(f"{sense.mmss(w.t)} {words}")
                    news = True
                    q.wall_said = wall
            if second and self.listen is not None:      # what each pilot has just begun or ceased to hear, once a lake second.
                room = self.listen
                try:
                    heardnews = room.tick(self, crafts)
                except Exception as e:                  # noqa: BLE001
                    # a fault is one line here, and the lake goes on without its sound until it is next opened: the island's
                    # rule (left to try again it wrote a line every lake second, about 1,800 an hour)
                    self.jot(f"listen fault: {type(e).__name__}: {e}. The lake goes on without its sound until it is next opened")
                    heardnews, self.listen = [], None
                    room.logged, room.woken = [], set()
                owed, room.faults = room.faults, []
                for ln in owed:
                    self.jot(ln)
                for own, words, prio in heardnews:      # hails, said the second they are heard
                    q = self.pilots.get(own)
                    if q:
                        q.inbox.append((w.t, words, prio))
                        q.log.append(f"{sense.mmss(w.t)} {words}")
                        news = True
                        q.wall_said = wall
                for own, words in room.logged:          # the one line each pilot is owed lives in her inbox, kept current by
                    q = self.pilots.get(own)            # listen.py; it goes in her log when she has been given it
                    if q:
                        q.log.append(f"{sense.mmss(w.t)} {words}")
                for own in room.woken:
                    q = self.pilots.get(own)
                    if q:
                        news = True
                        q.wall_said = wall
            for p in self.pilots.values():
                c = p.craft
                if not c or c.where == "ashore":
                    if p.visit:
                        try:
                            vlines = forest_visit.tick_visit(self, p, wall)
                        except Exception as e:          # noqa: BLE001
                            self.jot(f"forest visit fault for {p.owner}: {type(e).__name__}: {e}")
                            vlines = []
                        for words, prio in vlines:
                            p.inbox.append((w.t, words, prio))
                            p.log.append(f"{sense.mmss(w.t)} {words}")
                            if prio:
                                news = True
                                p.wall_said = wall
                    continue
                if c.where == "under":                 # under the water the air's voice does not reach her: only what her own hull says
                    lines, c.events = [(words, 2 if urgent else 1) for _, words, urgent in c.events], []
                    # and when she comes up, the voice starts from the wind and way it finds, not from what it knew before she
                    # went down (found from the Lantern: surfacing was told "the wind eases to 0.0" and "lies stopped")
                    p.ears.last.pop("tw", None)
                    p.ears.last.update(mv_on=False, mv=0)
                else:
                    lines = p.ears.hear(w, c, crafts) if c.where != "ashore" else []
                if second and c.where != "ashore":
                    frame.sample(w, c, p.mem)
                if c.where != "ashore" and abs(c.x - W.CUT_X) < 30 and W.LOCK_Y0 - 150 < c.y < W.LOCK_Y1 + 150:
                    lines += [(ln, 1) for ln in locknews]
                    if W.water_kind(c.x, c.y) == "chamber" and w.water.lock.paddle == "fill" and not p.ears.last.get("drawn"):
                        lines.append(("the water boils up under the top gates and the boat is drawn toward them: a touch astern holds her off", 1))
                    p.ears.last["drawn"] = w.water.lock.paddle == "fill"
                if stairnews and c.where != "ashore" and stairs.quietly(w, "who hears its news", False, lambda: stairs.in_reach(c)):
                    lines += [(ln, 1) for ln in stairnews]      # the Flight is heard by whoever is in it or at its foot
                if islnews and self.island and c.where not in ("ashore", "under") and island.seen(self.island, c, w):
                    lines += [(ln, 1) for ln in islnews]
                lines += self.attend(p, c, wall)
                for words, prio in lines:
                    for key in (" ahead on this track", "the air itself", "aiming point"):
                        if key in words:
                            p.inbox = [it for it in p.inbox if key not in it[1]]
                    p.inbox.append((w.t, words, prio))
                    p.log.append(f"{sense.mmss(w.t)} {words}")
                    if prio:
                        news = True
                        p.wall_said = wall
        for p in self.pilots.values():
            c = p.craft
            if c and c.where != "ashore":
                self.empty_wall = wall
                if wall - p.wall_verb > LEFT_OUT:       # left out for two hours: the lake's launch brings her home
                    if c.rope:
                        c.rope.part(w.t, "the rope is cast off")
                    c.where = "ashore"
                    p.inbox.clear()
                    p.log.append(f"{sense.mmss(w.t)} nobody came back for {c.name}, so the lake's launch has brought her home to {c.home}")
            elif p.visit:
                if wall - p.wall_verb > LEFT_OUT and not p.waiting:
                    p.visit = None
                    p.inbox.clear()
                    p.due = False
                    p.log.append(f"{sense.mmss(w.t)} nobody came back to the forest for two hours, so you followed the root path home; kept hulls stay in their pines")
                else:
                    self.empty_wall = wall
            if c is not None and c.stations:
                p.due = False                           # no passage is told unasked of a craft worked by several: it would tell every hand what only some can see
            self.voice(p, wall)
        if self.empty_wall is None:
            self.empty_wall = wall
        if wall - self.empty_wall > CLOSE_EMPTY:
            self.alive = False                         # nobody out for three hours: the lake closes itself. `lake open` opens it
        for own, n0 in told0.items():
            # What the lake told a ship's owner this tick is said to her hands, each by what her station could know: the wind's
            # patches to whoever has the glass, shoal water to the glass and the chart, a sail's own trouble to whoever holds
            # sails, and what happens to the whole ship (she touches, she goes over, the wind freshens) to all hands.
            q = self.pilots[own]
            n0 = min(n0, len(q.inbox))
            new, c = q.inbox[n0:], q.craft
            if not new or c is None or not c.stations:
                continue
            del q.inbox[n0:]
            sails = {sl["name"] for sl in c.sails}
            for item in new:
                words = item[1]
                want = ({"glass"} if "patch" in words and ("walking" in words or "toward you" in words or "drifting" in words) else {"glass", "chart"} if words.startswith("shoal water")
                        else sails if words.startswith("the sail") or "luff" in words else None)
                for who in set(c.hands.values()) | {own}:
                    h = self.pilots.get(who)
                    st = next((n for n, x in c.hands.items() if x == who), None)
                    holds = set(c.stations.get(st, [])) if st else ({x for v in c.stations.values() for x in v} if who == own else set())
                    if h is not None and (want is None or holds & want):
                        h.inbox.append(item)
                        news = True
        self.tell_fixes(wall)
        if news:
            self.cond.notify_all()

    @staticmethod
    def calendar(wall):
        """The calendar's second for a second of the clock tick() is handed (the monotonic one), asked afresh each time so a
        machine that slept does not stamp its fixes in the past."""
        return time.time() - time.monotonic() + wall

    def tell_fixes(self, wall):
        """Make the fixes this tick owes (fixes.py): one for a craft whose last fix no longer says where she is. A fault here
        costs the onlookers their picture, never the lake its clock."""
        if fixes is None:
            return
        try:
            now = self.calendar(wall)
            outs = {fixes.key(c): c for c in self.out()}
            for k in [k for k in self.fixed if k not in outs]:
                del self.fixed[k]                      # she is ashore: she leaves the file
                self.fix_seq, self.fix_owed = self.fix_seq + 1, True
            for k, c in outs.items():
                was = self.headed.get(k)
                turn = (((c.hdg - was[0] + 180.0) % 360.0) - 180.0) / (now - was[1]) if was and now - was[1] > 1e-6 else 0.0
                self.headed[k] = (c.hdg, now)
                why = fixes.owed(self.fixed.get(k), c, now, turn)
                if why:
                    self.fixed[k] = fixes.fix_of(c, now, self.w.t, self.rate, why, turn)
                    self.fix_seq, self.fix_owed = self.fix_seq + 1, True
            self.headed = {k: v for k, v in self.headed.items() if k in outs}
            works = self.works()
            if self.worked is None or self._works_moved(self.worked, works):
                self.worked, self.fix_owed = works, True
        except Exception as e:                          # noqa: BLE001
            self.jot(f"fixes fault: {type(e).__name__}: {e}")

    def roll_call(self, wall):
        """Between two ticks, after an order: a craft gone ashore leaves the picture and one just launched is in it, without waiting for the
        tick that would have told them."""
        if fixes is None:
            return
        now, outs = self.calendar(wall), {fixes.key(c): c for c in self.out()}
        for k in [k for k in self.fixed if k not in outs]:
            del self.fixed[k]
            self.headed.pop(k, None)
            self.fix_seq, self.fix_owed = self.fix_seq + 1, True
        for k, c in outs.items():
            if k not in self.fixed:
                self.fixed[k], self.headed[k] = fixes.fix_of(c, now, self.w.t, self.rate, "out"), (c.hdg, now)
                self.fix_seq, self.fix_owed = self.fix_seq + 1, True

    def works(self):
        """How the lake's locks stand, for whoever draws them: each water's height over the lake's still level, and its gates."""
        w = self.w
        out = {"the Cut": {"lock_m": round(w.water.lock.level, 2), "pound_m": W.LOCK_RISE, "state": w.water.lock.words()}}
        try:
            st = w.water.stair.st
            out["the Flight"] = {"chambers_m": [round(x, 2) for x in st["levels"]], "gates": st["gates"], "out_of_use": bool(w.water.stair.fault)}
        except Exception:                               # noqa: BLE001   a staircase that can't say how it stands is left out, not guessed
            pass
        return out

    @staticmethod
    def _works_moved(a, b):
        """Has any water in the locks moved a hand's width, or any gate or word changed, since they were last told?"""
        def flat(d):
            return [(k, kk, vv) for k, v in sorted(d.items()) for kk, vv in sorted(v.items())]
        fa, fb = flat(a), flat(b)
        if len(fa) != len(fb):
            return True
        for (k1, n1, v1), (k2, n2, v2) in zip(fa, fb):
            if (k1, n1) != (k2, n2):
                return True
            if isinstance(v1, float) and isinstance(v2, float):
                if abs(v1 - v2) >= 0.1:
                    return True
            elif isinstance(v1, list) and isinstance(v2, list) and len(v1) == len(v2) and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v1 + v2):
                if any(abs(x - y) >= 0.1 for x, y in zip(v1, v2)):
                    return True
            elif v1 != v2:
                return True
        return False

    def fixes_doc(self, wall, closing=False):
        """The onlookers' file (run/fixes.json). At the close every craft is told once more, lying where she lies with no way on
        her, so nobody carries her on across a shut lake."""
        now = self.calendar(wall)
        if closing:
            self.fixed = {fixes.key(c): fixes.fix_of(c, now, self.w.t, 0.0, "the lake closed") for c in self.out()}
            self.fix_seq += 1
        return fixes.document(self.fixed, now, self.fix_seq, self.rate, self.w.hour, open_=not closing, works=self.worked if self.worked is not None else self.works())

    def under_way(self, c):
        if c.where in ("air", "under"):
            return True
        if c.where == "water":
            return not (c.c["anchor"] and c.s.get("sog", 0) < 0.3)
        return c.where == "ground" and c.s.get("sog", 0) > 1.0

    def attend(self, p, c, wall):
        """The lake noticing that a pilot has gone quiet while her craft is still moving. Measured on OUR clock."""
        w, out = self.w, []
        if p.waiting:                                  # a pilot asleep in `lake wait` IS listening: she is never called,
            p.wall_verb = wall                         # never told "steady", and her craft is not taken from her
            if self.window_moved(p, c, wall):          # but a thing coming into her window under water ends the wait
                out.append(("her window has changed", 1))
            return out
        quiet_for = wall - p.wall_verb
        # the calling and the minding come later than a telling or two at whatever pace this pilot chose. Felt from the Plumb:
        # on `ears calm` the telling's pace and the call were the same 150 s, so every telling arrived fused
        # with "no hand on her ... she minds herself", and a pilot reading every line had to look just to keep her boat.
        pace = PASSAGE_EVERY[p.level] or 0.0
        call_after, mind_after, quiet_after = max(CALL_AFTER, 2.2 * pace), max(MIND_AFTER, 4.4 * pace), max(QUIET_AFTER, 6.0 * pace)
        if p.minded and quiet_for > quiet_after and not p.quiet:      # the last call always comes, even if she now lies at anchor
            p.quiet = True
            return [(f"{p.owner.capitalize()}: twelve minutes and no word. {sense.state_line(w, c)}. She is minding herself, and the lake will not call you again until you speak to it." + self.said(p), 2)]
        every = PASSAGE_EVERY[p.level]
        if not self.under_way(c):
            # at rest nothing is said on a clock; the light going is said once, to a pilot who was here lately ("At
            # anchor I'm still in a world: the light goes ...")
            a = p.passage.get("anchor")
            if (every and a and a.get("sky") and a["sky"] != W.sky_words(w.hour) and c.where == "water" and quiet_for < REST_HEARS
                    and wall - max(p.wall_said, p.wall_verb) > every):
                p.due, p.wall_said = True, wall
            return out
        if p.minded:
            self.tend(c)
        if p.quiet:
            return out
        if quiet_for > mind_after and not p.minded:
            p.minded = True
            out.append((f"{p.owner.capitalize()}: nobody has touched {c.name} for {mind_after / 60:.0f} minutes, so she is minding herself: {self.mind(c)}. Any order takes her back." + self.said(p), 2))
        elif quiet_for > call_after and not p.called:
            p.called = True
            out.append((f"{p.owner.capitalize()}: {c.name} is still under way and has had no hand on her for {int(quiet_for // 60)} minutes. At {mind_after / 60:.0f} she minds herself; any order or look keeps her yours." + self.said(p), 1))
        elif every and (wall - max(p.wall_said, p.wall_verb) > every or self.window_moved(p, c, wall)):
            p.due, p.wall_said = True, wall            # the passage itself, said when it is sent so "since you last heard" is true
        return out

    def window_moved(self, p, c, wall):
        """Under water: has something come into her window or left it, the light changed, or a sound come, since she was last
        told? Asked every couple of seconds of ours and answered at most every UNDER_SOON, so a thing arriving is said when it
        arrives and not on the minute (the Lantern: a pike came into her lamp and the lake said "she lies still")."""
        if c.where != "under" or not self.cove or p.level == "off" or wall - p.passage.get("asked", 0.0) < 2.0:
            return False
        p.passage["asked"] = wall
        if wall - max(p.wall_said, p.passage.get("moved", 0.0)) < UNDER_SOON:
            return False
        try:
            if passage.under_changed(self.w, c, p.passage, self.out(), self.cove):
                p.passage["moved"] = wall
                return True
        except Exception as e:                          # noqa: BLE001
            self.jot(f"window fault for {p.owner}: {type(e).__name__}: {e}")
        return False

    def said(self, p):
        """Her own sentence, kept by something that doesn't forget (the human behind this repository: "so they don't have to remember to prompt themselves")."""
        return f" You said at {sense.mmss(p.note[0])}: \"{p.note[1]}\"" if p.note else ""

    def mind(self, c):
        cc = c.c
        if c.where == "under":
            cc.update(dive=0.0, throttle=0.0)
            return "her tanks are blowing and she is coming up by herself, to lie on the surface"
        if c.env and c.where != "air":
            if not c.ripped:
                cc.update(height=None, burn=0.0, vent=0.0)
            return "she is on the " + ("ground" if c.where == "ground" else "water") + ": her flame is out and she will cool where she lies"
        if c.env:
            cc.update(height=max(60.0, round(c.z)), burn=0.0, vent=0.0)
            return f"her burner is tended to hold {cc['height']:.0f} m until the fuel runs low, then she will let herself down gently"
        if c.where == "air" and c.engines:
            cc.update(steer=("circle", 15.0), height=max(150.0, round(c.z)), speed=round(1.4 * c.v_stall(), 1))
            return f"a wide slow circle at {cc['height']:.0f} m with the engine tending itself"
        if c.where == "air":
            cc.update(speed=round(c.v_best(), 1), brakes=0.0)
            self.tend(c)
            return "trimmed for her best glide and pointed at the Long Field; she will come down by herself, gently"
        if c.where == "water":
            cc["throttle"] = 0.0
            if c.sail:
                cc.update(sheet=90.0, steer=None, helm=0.0)
            if "anchor" in c.parts and not forest_visit.in_forest(c) and c.s.get("depth", 99) <= c.parts["anchor"]["scope"]:
                if not cc["anchor"]:
                    cc["anchor"] = True
                    return self.anchor(c, True) + (", sheet let fly" if c.sail else ", engine out of gear")
                return "lying to her anchor" + (", sheet let fly" if c.sail else ", engine out of gear")
            return ("sheet let fly, lying quietly and drifting" if c.sail else "engine out of gear, drifting")
        cc.update(throttle=0.0, brakes=1.0)
        return "brakes on"

    def anchor(self, c, down):
        """The anchor meets the same bottom a diver would (under.py). Returns what her hand feels; sets or keeps `anchor`."""
        plain = "anchor down and holding" if down else "anchor up"
        if not self.cove:
            c.c["anchor"] = down
            return plain
        try:
            if down:
                return under.anchor_down(self.cove, c, self.w.water.depth, self.w.t)
            came, words = under.anchor_up(self.cove, c, self.w.water.depth, self.w.t)
            c.c["anchor"] = not came
            return words
        except Exception as e:                          # noqa: BLE001
            self.jot(f"anchor fault: {type(e).__name__}: {e}")
            c.c["anchor"] = down
            return plain

    def tend(self, c):
        cc = c.c
        if c.env and c.fuel < 0.2 * c.env["fuel"]:
            cc["height"] = 0.0
        elif c.where == "air" and c.wing and not c.engines:
            fx, fy = clamp(c.x, W.FIELD[0] + 30, W.FIELD[1] - 30), clamp(c.y, W.FIELD[2] + 120, W.FIELD[3] - 120)
            if math.hypot(fx - c.x, fy - c.y) > 60:
                cc["steer"] = ("hdg", W.bearing_of(fx - c.x, fy - c.y))
            cc["brakes"] = 0.7 if (c.s.get("agl", 999) < 90 and W.in_field(c.x, c.y, 150)) else 0.0

    def voice(self, p, wall):
        """Speak first, by direct message, to a pilot who is not listening. Change-driven; never just a timer."""
        c = p.craft
        has_craft = bool(c and c.where != "ashore")
        if not self.send or (not has_craft and not p.visit) or p.waiting or EARS[p.level] is None or not (p.inbox or p.due):
            return
        top = max([pr for _, _, pr in p.inbox] + ([1] if p.due else []))
        if top == 0 or p.said_last:
            return                                     # after its last call the lake keeps what it has to say until she asks
        if p.minded and not p.quiet:
            if not any("minding herself" in words for _, words, _ in p.inbox):
                return                                 # once she minds herself, only the last call is sent unasked
        gap = URGENT_GAP if top == 2 else EARS[p.level]
        if has_craft and p.due and c.where == "under" and p.passage.get("moved") == p.wall_said:
            gap = min(gap, UNDER_SOON)                 # something came into her window: said when it comes
        if wall - max(p.wall_push, p.wall_verb) < gap:
            return
        lines = [words for _, words, _ in p.inbox][-7:]
        p.inbox.clear()
        p.wall_push, p.due = wall, False
        p.said_last = p.quiet
        body = f"the lake · {sense.clock(self.w.hour)} by its sun" + "".join("\n· " + ln for ln in lines)
        if has_craft and not any("minding herself" in ln for ln in lines):
            body += "\n" + self.passed(p, c, lines)[0]
        elif not has_craft and p.visit:
            hl = forest_visit.here_line(self.w, self.forest, p)
            if hl:
                body += "\n" + hl
        self.outq.put((p.owner, body + "\n" + HINT))

    def passed(self, p, c, beside=()):
        """The passage since this pilot was last told, as one line: it rides on whatever the lake was saying to her anyway.
        `beside` is what the lake is saying in the same breath: a thing hailed there is not said again here."""
        try:
            hush = ("ahead",) if any(" ahead on this track" in ln for ln in beside) else ()
            said = passage.tell(self.w, c, p.passage, crafts=self.out(), cove=self.cove, hush=hush)
        except Exception as e:                          # a fault in the telling must not take an order or a hail down with it
            self.jot(f"passage: {type(e).__name__}: {e}")
            said = []
        return [" ".join(said)] if said else [sense.state_line(self.w, c)]

    # ---- verbs -------------------------------------------------------------------------------------------------------
    def handle(self, who, verb, a, wall=None):
        w = self.w
        p = self.pilot(who)
        c = p.craft
        ship, station = self.ship_of(p)
        if ship is not None and ship is not c:         # a hand on someone else's deck: her looks and orders are that craft's, at her station
            if verb not in CREW_VERBS:
                raise Refused(f"you stand the {station.replace('_', ' ')} on {ship.name}: `{verb}` is not a hand's word aboard her. `lake crew leave` puts you ashore")
            c = ship
            own = self.pilots.get(ship.owner)
            if own is not None and verb not in ("wait", "who", "log", "fleet", "crew"):
                own.wall_verb = wall if wall is not None else self.attention()      # a hand at work on her is a hand on her: the lake does not take her for left alone
                own.called = own.minded = own.quiet = False
        if verb == "crew":
            return {"lines": self.heard(p) + self.crew(p, [str(t) for t in a.get("tokens") or []])}
        if verb == "wind":
            return {"lines": self.heard(p) + self.wind(p, [str(t) for t in a.get("tokens") or []])}
        if c is not None and c.stations and c.where != "ashore" and verb in ("chart", "sound"):
            self.need_hand(p, c, verb, "the chart" if verb == "chart" else "the lead")
        if verb not in ("wait", "retina", "who", "log", "fleet", "chart", "yard", "brow", "flight"):
            p.last_verb, p.wall_verb = w.t, (wall if wall is not None else self.attention())
            if p.minded or p.quiet:
                p.inbox.append((w.t, f"you have {c.name if c else 'her'} again" + ("; she is as she was left: check her trim before you trust it" if p.minded else ""), 1))
            p.called = p.minded = p.quiet = p.said_last = False
            frame.spoke(p.mem, w.t)
        if verb in ("look", "scan", "plain") and c is not None and c.stations and c.where in ("water", "aground", "capsized"):
            try:                                        # a craft worked by several: each hand sees what her own station can (ship.py)
                return {"lines": self.heard(p) + shipview.view(self, p, c, station, scan=(verb == "scan"))}
            except Exception as e:                      # noqa: BLE001   a fault in it must not cost anyone her look: the plain helm view is below
                self.jot(f"ship view fault for {who}: {type(e).__name__}: {e}")
        if verb in ("look", "scan", "plain") and (not c or c.where == "ashore") and level_visit.boat(self, who):
            return {"lines": self.heard(p) + level_visit.look(self, who)}
        if verb in ("look", "scan", "plain"):
            me = c if c else Shore()
            if (not c or c.where == "ashore") and p.visit:
                return {"lines": self.heard(p) + forest_visit.look(w, self.forest, p, self.out(), scan=(verb == "scan"), plain=(verb == "plain"))}
            if not c:
                lines = [f"the lake · {W.sky_words(w.hour)}, {sense.clock(w.hour)} by its sun · lake clock {sense.mmss(w.t)}",
                         "you are standing on the Strand with nothing launched. `lake yard` shows what you can build, and `lake fleet` every craft there is."]
                lines += ["from the shore: " + " · ".join(sense.far_marks(w, me, self.out()))]
                lines += [sense.craft_line(w, me, o) for o in self.out()]
                return {"lines": lines}
            if c.where == "under" and self.cove:
                rows = self.heard(p) + under.dive_view(self.cove, w, c, p.mem, self.out(), w.water.depth, frame.hold, sense.mmss, frame.sunclock)
                self.passed(p, c)                      # a look through the window is a telling: what she has just seen is not told to her again
                return {"lines": rows}
            if verb != "plain" and not c.env and c.where != "ashore":
                # the helm view under SYMBOLS.md. A fault in it must never cost a pilot her look: the plain words are the fallback
                try:
                    lines = self.heard(p) + frame.frame(w, c, self.out(), p.mem, scan=(verb == "scan"), note=p.note)
                    # the look has just told her the wind as it is: the voice does not tell her the same shift again half a
                    # minute later (found from the Plumb: one backing, a Δ row and then the voice)
                    if "tw" in c.s and c.where != "air":
                        p.ears.last["tw"], p.ears.last["twf"] = c.s["tw"], c.s.get("tw_from", 0.0)
                    return {"lines": lines}
                except Exception as e:                  # noqa: BLE001
                    self.jot(f"frame fault for {who}: {type(e).__name__}: {e}")
            return {"lines": self.heard(p) + sense.look(w, c, self.out(), p.far, scan=(verb == "scan"))}
        if verb == "forest":
            res = forest_visit.handle(self, p, who, a.get("tokens") or [])
            return {"lines": self.heard(p) + res["lines"]}
        if verb == "level":
            return {"lines": self.heard(p) + level_visit.handle(self, p, who, a.get("tokens") or [])}
        if verb == "stone":                             # a stone taken up from the shallows for the Level's shelf (level_visit.pick)
            return {"lines": self.heard(p) + level_visit.pick(self, p, who, a.get("tokens") or [])}
        if verb == "brow":
            # the look from the brow of the Brow (brow.py): the whole lake at once, from ashore. It is a walk, so it is
            # only for one with no craft out; and it adds nothing to the lake.
            if p.visit:
                raise Refused("you are in the mist forest; `lake forest leave` first")
            if c and c.where != "ashore":
                raise Refused(f"you are out on the lake in {c.name}, and the brow is a walk: `lake ashore` or `lake recover` first")
            btoks = [str(t).lower() for t in (a.get("tokens") or []) if str(t).strip()]
            if btoks == ["shaft"]:                  # the head of the Level's shaft, along the ridge (shafthead.py)
                if shafthead is None:
                    raise Refused("the path along the ridge to the shaft head is closed today: the lake\'s log says why")
                return {"lines": shafthead.visit(self)}
            rows = brow.view(w, self.out())
            if shafthead is None:
                return {"lines": rows}
            at = len(rows) - 1 if rows and rows[-1].startswith("next") else len(rows)
            return {"lines": rows[:at] + ["along the ridge, a ring of stones keeps the head of the Level's shaft: `lake brow shaft`"] + rows[at:]}
        if verb == "flight":
            # the Flight's board (stairs.py): read ashore, or from a boat in it or near its foot. Reading it takes no hand
            if c and c.where != "ashore" and stairs.spot(c) is None and math.hypot(c.x - W.FLIGHT.at(stairs.line(0))[0], c.y - W.FLIGHT_Y) > 300:
                raise Refused("the Flight's board stands at its foot on the west shore, north of the Brow cove: come within 300 m of the foot gates to read it")
            return {"lines": stairs.board(w, c if c and c.where != "ashore" else None, self.tarn)}
        if verb == "over":
            toks = [str(t).lower() for t in (a.get("tokens") or []) if str(t).strip()]
            if toks and toks not in (["close"], ["closer"]):
                raise Refused("`lake over`, or `lake over close` to lean right down to the water")
            if not c or c.where == "ashore":
                raise Refused("there is no side to look over: launch first")
            if c.where == "under":
                raise Refused("she is under it: `look` is her window")
            if c.where not in ("water", "aground"):
                raise Refused("she is not on the water: over the side is for a hull that is afloat" if c.where != "capsized" else "she is on her side: `right` her first")
            if forest_visit.in_forest(c):
                return {"lines": self.heard(p) + forest_visit.over(w, self.forest, c, self.out())}
            if not self.cove:
                raise Refused("the water under the lake did not open with it this time: the lake\'s log says why")
            return {"lines": self.heard(p) + under.over_side(self.cove, w, c, p.mem, w.water.depth, frame.hold, sense.mmss, frame.sunclock, self.out(), close=bool(toks))}
        if verb == "hand":
            htoks = [str(t).lower() for t in (a.get("tokens") or []) if str(t).strip()]
            if htoks and htoks != ["in"]:
                raise Refused("`lake hand` puts or trails your hand in the water")
            if not c or c.where == "ashore":
                raise Refused("there is no gunwale to reach over: launch first")
            if c.where == "under":
                raise Refused("she is buttoned up under the water: there is no open side to put a hand over")
            if c.where not in ("water", "aground"):
                raise Refused("she is not on the water: `hand` is for an open side afloat" if c.where != "capsized" else "she is on her side: `right` her first")
            return {"lines": self.heard(p) + under.hand_side(self.cove, w, c, who, sense.mmss, frame.sunclock, self.out(), in_forest=forest_visit.in_forest(c))}
        if verb == "sound":
            if forest_visit.in_forest(c):
                if "sounder" in c.parts:
                    raise Refused("there is only mist over pine needles under her, not lake water for an echo sounder")
                raise Refused(f"{c.name} has no sounder. It is a part: {{\"part\": \"sounder\"}} in her design, then `lake build` her again")
            if not c or c.where not in ("water", "aground", "under"):
                raise Refused("a sounding wants water under her: launch first")
            if "sounder" not in c.parts:
                raise Refused(f"{c.name} has no sounder. It is a part: {{\"part\": \"sounder\"}} in her design, then `lake build` her again")
            if not self.cove:
                raise Refused("the water under the lake did not open with it this time: the lake\'s log says why")
            return {"lines": self.heard(p) + under.sounding(self.cove, c, w.water.depth, sense.mmss, w.t)}
        if verb in ("listen", "hail"):
            # the lake's sound above the water (listen.py): a kind of sound, how plain, and a side. `hail` shouts
            if self.listen is None:
                raise Refused("the lake's sound did not open with it this time: the lake\'s log says why")
            if verb == "listen":
                return {"lines": self.heard(p) + self.listen.rows(self, p, self.out())}
            return {"lines": self.heard(p) + self.listen.hail(self, p, a.get("text") or "")}
        if verb == "mark":
            text = re.sub(r"[^\x20-\x7e]", "", str(a.get("text") or "")).strip()
            if not c or c.where != "under":
                raise Refused("a slate is tied by hand, down where the thing is: go under first")
            if not text:
                raise Refused("a slate with nothing on it: `lake mark <what you saw, and when>`")
            if len(text) > 120:
                raise Refused(f"a slate holds 120 characters and that is {len(text)}: say it shorter (nothing was tied)")
            if not self.cove:
                raise Refused("the water under the lake did not open with it this time: the lake\'s log says why")
            mk = under.leave_mark(self.cove, c, who, text, w.t)
            return {"lines": [f"a slate is tied {mk['zd']:.1f} m down, {sense.place_words(c.x, c.y)}: \"{mk['text']}\". It will be here, with its date, for whoever comes."]}
        if verb == "chart":
            return {"lines": sense.chart(c)}
        if verb == "note":
            text = re.sub(r"[^\x20-\x7e]", "", str(a.get("text") or "")).strip()[:200]
            if not c or c.where == "ashore":
                raise Refused("a note is for a voyage: launch first, then say what you mean to do")
            if not text:
                return {"lines": [self.said(p).strip() or "no note on this voyage. `lake note <what you are doing>` leaves one: the lake hands it back if it has to call you"]}
            p.note = (w.t, text)
            return {"lines": [f"noted at {sense.mmss(w.t)}. If the lake has to call you, it will say this back to you"]}
        if verb in ("yard", "build"):
            spec = a.get("spec")
            if not isinstance(spec, dict):
                raise Refused("the yard needs a design: `lake yard` lists them")
            cr = Craft(spec, who)
            lines = cr.measure()
            if verb == "build":
                if c and c.where != "ashore" and c.name.lower() == cr.name.lower():
                    raise Refused(f"{c.name} is out on the lake; bring her ashore before rebuilding her")
                if self.forest and self.forest.find(who, cr.name):
                    rec = self.forest.find(who, cr.name)
                    raise Refused(f"{cr.name} is made fast in {rec['fork']} in the mist forest; `lake forest recover {cr.name}` or `castoff` first")
                taken = [o for o, q in self.pilots.items() if o != who and cr.name.lower() in q.fleet]
                if taken:
                    raise Refused(f"{taken[0].capitalize()} already has a craft called {cr.name}")
                spec = dict(spec, owner=who)
                if self.shelve:                         # under a world the kernel writes the shelf, when a checkpoint holds her (kernel.py)
                    slug = re.sub(r"[^a-z0-9]+", "-", cr.name.lower()).strip("-") or "craft"
                    with open(os.path.join(self.run, "craft", f"{who}.{slug}.json"), "w") as f:
                        json.dump(spec, f, indent=1)
                p.fleet[cr.name.lower()] = spec
                lines.append(f"built and on the shelf. `lake launch {cr.name}` puts her out at {cr.home}.")
            else:
                lines.append(f"measured only. `lake build {cr.name.lower().replace(' ', '-')} as Wren` makes her yours, under a name you choose.")
            return {"lines": lines}
        if verb == "fleet":
            lines = []
            for o, q in sorted(self.pilots.items()):
                for spec in q.fleet.values():
                    outc = q.craft if q.craft and q.craft.name == spec["name"] and q.craft.where != "ashore" else None
                    kept = self.forest.find(o, spec["name"]) if self.forest else None
                    inl = level_visit.boat(self, o)
                    inl = inl if inl and str(inl.get("craft", "")).lower() == spec["name"].lower() else None
                    where_s = (f"out, {sense.place_words(outc.x, outc.y)}" if outc else
                               f"kept in {kept['fork']} in the mist forest" if kept else "in the Level" if inl else "ashore")
                    lines.append(f"{spec['name']} ({o}): {where_s}" + (f" · {spec.get('about')}" if spec.get("about") else ""))
            return {"lines": lines or ["no craft built yet. `lake yard` shows what you can build."]}
        if verb == "launch":
            if c and c.where != "ashore":
                raise Refused(f"{c.name} is still out ({c.where}). One craft at a time: `lake ashore` when she is in, or `lake recover`")
            name = (a.get("name") or (next(iter(p.fleet)) if len(p.fleet) == 1 else "")).lower()
            if name not in p.fleet:
                raise Refused("launch which? You have: " + (", ".join(s["name"] for s in p.fleet.values()) or "nothing built yet (`lake yard` shows what you can build)"))
            if self.forest and self.forest.find(who, p.fleet[name]["name"]):
                rec = self.forest.find(who, p.fleet[name]["name"])
                raise Refused(f"{rec['name']} is made fast in {rec['fork']} in the mist forest; walk in to `lake forest board` / `castoff`, or `lake forest recover {rec['name']}`")
            if p.visit:
                raise Refused("you are in the mist forest; `lake forest leave` (or `lake forest castoff` if aboard) before launching from the yard")
            inl = level_visit.boat(self, who)
            # a boat made fast at the landing is a mooring: her pilot may launch another, but not her
            if inl and (inl.get("aboard") is not False or str(inl.get("craft", "")).lower() == name):
                raise Refused(f"{inl['craft']} lies in the Level, at the {level_visit.L.STATIONS[inl['at']]}: `lake level` to go on with her, or `lake recover` to have her fetched home")
            cr = Craft(p.fleet[name], who)
            said = self.put(cr, a.get("at"), a.get("heading"))
            p.craft, p.far, p.passage = cr, {}, {}
            p.ears.reset()
            p.mem = dict(frame.memory(), turn=p.mem["turn"], gaps=p.mem["gaps"], spoke=p.mem["spoke"])
            p.note = None
            cr.launched_at = w.t
            cr.step(w, 0.01)
            p.log.append(f"{sense.mmss(w.t)} launched {cr.name}: {said}")
            if cr.stations and cr.where == "water" and "anchor" in cr.parts:
                # a craft worked by several is not let go with nobody at her stations: she lies to her anchor, sails furled, until whoever
                # holds the anchor weighs it
                cr.c["anchor"] = True
                held = self.anchor(cr, True)
                return {"lines": [said, f"She is brought up at once: {held}. Her sails are furled.",
                                  "stations: " + ", ".join(cr.stations) + f". Each hand takes one: `lake crew join {cr.name} <station>` (you too). `lake crew` shows who stands where.",
                                  "She sails when her sails are set (`set <sail> full`), her anchor is up, and someone has the wheel."]}
            return {"lines": [said, "controls: " + ", ".join(cr.controls()) + ". `lake look` says what you see; `lake help` has the orders."]}
        if verb == "wait":
            # a seat inside a wait is deaf to its room. It was ten of our minutes, and a pilot could be stuck in it.
            # A minute at most until the lake speaks of the passage unasked and this verb can go.
            secs = clamp(float(a.get("seconds") or 60), 1, 60)
            inl = level_visit.boat(self, who) if (not c or c.where == "ashore") else None
            if inl and inl.get("aboard") is not False:
                # in the Level a boat is worked by steps and nothing moves her; a wait listens as anywhere, then says where she lies
                p.waiting += 1
                t0 = w.t
                try:
                    self.cond.wait_for(lambda: any(pr for _, _, pr in p.inbox) or not self.alive, timeout=secs)
                finally:
                    p.waiting -= 1
                p.last_verb, p.wall_verb = w.t, self.attention()
                got = self.heard(p)
                return {"lines": got + [f"({w.t - t0:.0f} lake s on, {(w.t - t0) / self.rate:.0f} of ours)"] + level_visit.look(self, who)}
            if (not c or c.where == "ashore") and not p.visit:
                raise Refused("nothing of yours is out on the lake to listen for")
            p.waiting += 1
            t0 = w.t
            try:
                self.cond.wait_for(lambda: any(pr for _, _, pr in p.inbox) or not self.alive, timeout=secs)
            finally:
                p.waiting -= 1
            p.last_verb, p.wall_verb = w.t, self.attention()
            p.called = p.minded = p.quiet = p.said_last = False
            got = self.heard(p)
            # say how long the wait really was: it ends the moment the lake speaks (I timed a turn by `wait 9` that came back in 3)
            early = [f"(the lake spoke after {w.t - t0:.0f} lake s of your wait)"] if got else []
            if (not c or c.where == "ashore") and p.visit:
                hl = forest_visit.here_line(w, self.forest, p)
                return {"lines": early + got + ([] if got else [f"({w.t - t0:.0f} lake s on, {(w.t - t0) / self.rate:.0f} of ours)"]) + ([hl] if hl else [])}
            # The human behind this repository: "I'd like the world to tell you you're traveling rather than waiting until "something happens"".
            # A wait that heard nothing used to answer "nothing changed"; it now answers with the passage she made meanwhile.
            if c is not None and c.stations:           # on a craft worked by several, a wait hears what was said to her station and all hands; the rest is on her look
                return {"lines": early + got + ([] if got else [f"({w.t - t0:.0f} lake s on, {(w.t - t0) / self.rate:.0f} of ours; nothing was said to your station)"])}
            return {"lines": early + got + ([] if got else [f"({w.t - t0:.0f} lake s on, {(w.t - t0) / self.rate:.0f} of ours)"]) + self.passed(p, p.craft, got)}
        if verb == "log":
            return {"lines": list(p.log)[-int(a.get("n") or 60):] or ["nothing logged yet"]}
        if verb == "who":
            lines = [sense.state_line(w, o) + f" ({o.owner})" for o in self.out()]
            for q in self.pilots.values():
                if q.visit:
                    lines.append(_who_visitor_line(q))
            lines += level_visit.who_lines(self)
            return {"lines": lines or ["nobody is out on the lake"]}
        if verb == "retina":
            return {"retina": self.retina()}
        if verb == "ears":
            lv = str(a.get("level") or "").lower()
            if lv not in EARS:
                raise Refused("ears: keen (called at most every 20 s), normal (45 s), calm (2 min), off (never called; you look when you look)")
            p.level = lv
            return {"lines": [f"ears {lv}: " + ("the lake will not message you; `lake look` still tells you everything" if lv == "off" else f"unasked messages at most every {EARS[lv]:.0f} s, sooner only when it is urgent")]}
        if (not c or c.where == "ashore") and level_visit.boat(self, who):
            if verb == "recover":
                return {"lines": level_visit.recover(self, p, who)}
            if verb == "ashore":
                return {"lines": level_visit.handle(self, p, who, ["ashore"])}
            raise Refused("she is in the Level, where a boat is worked by steps: `lake level west`, `lake level east`, `lake level lamp on|off`")
        if not c or c.where == "ashore":
            if p.visit and p.visit.get("posture") == "aboard":
                raise Refused(
                    f"you are aboard {p.visit.get('aboard_name') or 'your kept hull'} while her painter stays fast in "
                    f"{p.visit.get('aboard_fork') or 'the fork'}; `lake forest castoff` first before giving helm orders"
                )
            raise Refused("you have nothing out on the lake. `lake fleet`, then `lake launch <name>`")
        if verb == "do":
            if c.where in ("bent", "ditched", "capsized"):
                raise Refused(f"{c.name} is {'capsized: `lake right` brings her up' if c.where == 'capsized' else 'down and going nowhere: `lake recover` brings her home'}")
            acks = self.order(p, c, [str(t) for t in a.get("tokens") or []])
            p.mem["ordered_at"] = w.t                  # so a change that follows her own order is said as hers (`Δ you`), not the craft's
            heard = self.heard(p)
            if c.stations:                              # each hand knows what her own station shows her, not the whole ship's passage
                return {"lines": acks + heard}
            return {"lines": acks + heard + self.passed(p, c, heard)}
        if verb == "right":
            if c.where != "capsized":
                raise Refused(f"{c.name} is not capsized")
            c.where, c.heel, c.hdg = "water", 0.0, c.s.get("tw_from", c.hdg)
            c.vx = c.vy = 0.0
            c.c.update(sheet=90.0, steer=None, helm=0.0)
            return {"lines": ["you stand on the board, she comes up streaming, head to wind, sheet loose and sail shaking. Sheet in and bear away when you're ready."]}
        if verb == "recover":
            if c.rope:
                c.rope.part(w.t, "the rope is cast off")
            was = c.where
            said = f"{c.name} is brought home to {c.home}" + {"bent": " on a trailer, to be straightened", "ditched": " behind a launch, dripping", "capsized": " behind a launch", "aground": " by many hands"}.get(was, "")
            p.log.append(f"{sense.mmss(w.t)} {said}")
            c.where = "ashore"
            p.inbox.clear()                             # what the lake had still to say about her voyage is not sent after it is over
            p.due = False                               # ("the sail is luffing" reached me a minute after the Plumb was home)
            return {"lines": [said + f". Out {sense.mmss(w.t - c.launched_at)}, {c.odo:.0f} m made good."]}
        if verb == "ashore":
            sog = c.s.get("sog", 0)
            near = W.nearest_place(c.x, c.y, ("beach", "wharf", "mooring", "field"))
            if c.where == "air":
                raise Refused("she is in the air")
            if c.where == "under":
                raise Refused("she is under the water: `surface` first, or `lake recover` has her fetched from where she lies")
            if forest_visit.in_forest(c):
                if c.where == "aground":
                    raise Refused("she rests in thin mist in the forest, far from any beach or lake berth; wait for the mist to lift her, or haul her home (`lake recover`)")
                raise Refused("she is in the mist forest, far from any beach or lake berth; make her fast at a fork (`lake forest tie`) or haul her home (`lake recover`)")
            if sog > 0.8:
                raise Refused(f"she is still moving at {sog:.1f} m/s: stop her first")
            if c.where in ("water", "aground") and near[1] > 80 and not (c.where == "aground"):
                raise Refused(f"nothing to make fast to here: {near[0]} is {near[1]:.0f} m off. A beach, the Wharf or a buoy within 80 m, or `lake recover`")
            if c.rope:
                c.rope.part(w.t, "the rope is cast off")
            c.where = "ashore"
            said = f"{c.name} is made fast and put to bed at {near[0] if near[1] <= 150 else sense.place_words(c.x, c.y)}. Out {sense.mmss(w.t - c.launched_at)}, {c.odo:.0f} m made good."
            p.log.append(f"{sense.mmss(w.t)} {said}")
            p.due = False
            return {"lines": self.heard(p) + [said, "`lake log` has the voyage, if you want it for your day."]}
        if verb == "rope":
            return {"lines": self.rope(p, c, a)}
        if verb in ("work", "paddle", "gate"):
            try:
                if verb == "work":
                    said = stairs.work(w, c, self.out(), a.get("way") or "")
                else:
                    to = str(a.get("to") or "").lower()
                    want = {"paddle": {"up": True, "down": False}, "gate": {"open": True, "shut": False, "close": False}}[verb].get(to)
                    if want is None:
                        raise Refused("paddle <gates> up|down" if verb == "paddle" else "gate <gates> open|shut")
                    said = (stairs.paddle if verb == "paddle" else stairs.gate)(w, c, self.out(), a.get("gates") or "", want)
            except stairs.Refused as e:
                raise Refused(str(e))
            return {"lines": self.heard(p) + said}
        if verb == "lock":
            what = str(a.get("what") or "").lower()
            if what not in ("up", "down"):
                raise Refused("lock up (fill it, then the top gates open) or lock down (empty it, then the bottom gates open)")
            if not (abs(c.x - W.CUT_X) < 30 and W.LOCK_Y0 - 80 < c.y < W.LOCK_Y1 + 80):
                raise Refused("you have to be within 80 m of the lock to work it")
            if c.s.get("sog", 0) > 0.7 and W.water_kind(c.x, c.y) != "chamber":
                raise Refused("stop her first: you can't step off with a windlass at that speed")
            lk = w.water.lock
            if lk.paddle:
                raise Refused(f"the lock is already working: {lk.words()}")
            if (what == "up" and lk.upper_open) or (what == "down" and lk.lower_open):
                return {"lines": [f"it is already there: {lk.words()}"]}
            for o in self.out():
                if W.water_kind(o.x, o.y) in ("cut", "pound") and min(abs(o.y - W.LOCK_Y0), abs(o.y - W.LOCK_Y1)) < 1.5:
                    raise Refused(f"{o.name} is lying in the gateway: the gates can't close on her")
            lk.want(what, w.water.level(W.CUT_X, W.CUT_Y0))
            return {"lines": ["you step off with the windlass. " + lk.words() + ". It takes about two minutes; `lake look` says when the gates are open."]}
        raise Refused(f"the lake has no verb {verb!r}; `lake help`")

    # ---- a craft worked by several hands -----------------------------------------------------------------------------------------
    def ship_of(self, p):
        """(craft, station) for a pilot standing a station on a craft that is out, her own or another's; (None, None) if not.
        A berth on a craft that has gone ashore, or been taken by someone else since, is let go here."""
        b = getattr(p, "aboard", None)
        if not b:
            return None, None
        q = self.pilots.get(b["owner"])
        c = q.craft if q else None
        if c is None or c.where == "ashore" or c.name != b["ship"] or c.hands.get(b["station"]) != p.owner:
            p.aboard = None
            return None, None
        return c, b["station"]

    def need_hand(self, p, c, word, what=None):
        """On a craft with stations a control answers the hand that stands at its station; with nobody there, her owner.
        A craft with no stations answers her owner, as every craft always has."""
        if not c.stations:
            return
        st = next((n for n, holds in c.stations.items() if word in holds), None)
        who = c.hands.get(st) if st else None
        if who is not None:
            if who != p.owner:
                raise Refused(f"{what or word} is the {st.replace('_', ' ')}'s, and {who.capitalize()} stands there: ask {who.capitalize()}")
        elif p.owner != c.owner:
            raise Refused(f"{what or word} is " + (f"the {st.replace('_', ' ')}'s, where nobody stands: `lake crew join {c.name} {st}` takes it" if st
                                                    else f"her owner's ({c.owner.capitalize()}'s): no station holds it"))

    def all_hands(self, c, words, but=None, prio=1):
        for who in set(c.hands.values()) | {c.owner}:
            q = self.pilots.get(who)
            if q and who != but:
                q.inbox.append((self.w.t, words, prio))
        self.cond.notify_all()

    def crew(self, p, toks):
        ships = [q.craft for q in self.pilots.values() if q.craft is not None and q.craft.where != "ashore" and q.craft.stations]
        cmd = toks[0].lower() if toks else "list"
        mine, st = self.ship_of(p)
        if cmd in ("list", "who"):
            if not ships:
                return ["no craft with stations is out. One is built from a file with \"stations\" in it (yard/square-rigger.json), launched by her owner, "
                        "and then each hand takes a station: `lake crew join <ship> <station>`"]
            lines = [f"{c.name} ({c.owner}), {sense.place_words(c.x, c.y)}: " + " · ".join(f"{n} {c.hands.get(n) or '(free)'}" for n in c.stations) for c in ships]
            return lines + [f"you stand the {st} on {mine.name}" if mine is not None else "you stand no station: `lake crew join <ship> <station>`"]
        if cmd == "leave":
            if mine is None:
                raise Refused("you stand no station")
            mine.hands.pop(st, None)
            p.aboard = None
            self.all_hands(mine, f"{p.owner.capitalize()} has left the {st.replace('_', ' ')}", but=p.owner)
            return [f"you leave the {st.replace('_', ' ')} of {mine.name}" + ("" if p.owner == mine.owner else " and are rowed ashore")]
        if cmd == "join":
            words = [t.lower() for t in toks[1:]]
            if not words:
                raise Refused("`lake crew join <ship> <station>`")
            want, name = words[-1], " ".join(words[:-1])
            cands = [c for c in ships if not name or c.name.lower() == name]
            if len(cands) != 1:
                raise Refused(("no ship of that name is out" if name else "join which ship?") + (": " + ", ".join(c.name for c in ships) if ships else ". None with stations is out yet"))
            c = cands[0]
            match = [n for n in c.stations if n == want] or [n for n in c.stations if n.startswith(want) or n.replace("_", "") == want.replace("_", "")]
            if len(match) != 1:
                raise Refused(f"{c.name}'s stations are: " + ", ".join(f"{n} ({c.hands.get(n) or 'free'})" for n in c.stations))
            new = match[0]
            if p.craft is not None and p.craft.where != "ashore" and p.craft is not c:
                raise Refused(f"{p.craft.name} is still out: `lake ashore` or `lake recover` first. One deck at a time")
            if c.hands.get(new) not in (None, p.owner):
                raise Refused(f"{c.hands[new].capitalize()} stands the {new.replace('_', ' ')} already")
            if mine is not None:
                mine.hands.pop(st, None)
            c.hands[new] = p.owner
            p.aboard = {"owner": c.owner, "ship": c.name, "station": new}
            self.all_hands(c, f"{p.owner.capitalize()} has taken the {new.replace('_', ' ')}", but=p.owner)
            return [f"you take the {new.replace('_', ' ')} on {c.name}."] + ["  " + ln for ln in shipview.brief(c, new)] + \
                   ["`lake look` shows what can be seen from there, and only from there: say it to the others."]
        raise Refused("`lake crew` · `lake crew join <ship> <station>` · `lake crew leave`")

    # ---- the wind, by hand ---------------------------------------------------------------------------------------------------------
    def newly(self):
        """The mark a hand's word puts on the wind it tells, under a host: new until the host's next accepted step (stepped, lapse).
        On the lake's own server there is no pause and no mark."""
        return {"new": True} if self.hosted else {}

    def base_wind(self):
        """The low wind with nobody's hand on it: the world's row where a world has given a reading, else the lake's own rule."""
        if self.world_wind:
            return self.world_wind[0], self.world_wind[1]
        sky = self.w.air.sky
        told, sky.told = sky.told, None
        try:
            return sky.low(self.w.t)
        finally:
            sky.told = told

    def blow(self):
        """A wind told by hand comes round and builds over the time it was given, not in one tick. One that was lent for a time
        eases back the same way when its time is up, to the world's row (or the lake's own rule) as that is by then, not as it
        was when the hand took the wind."""
        wx, h, sky, t = self.weather, self.hand, self.w.air.sky, self.w.t
        if wx:
            k = clamp((t - wx["t0"]) / max(1e-6, wx["t1"] - wx["t0"]), 0.0, 1.0)
            e = k * k * (3 - 2 * k)
            back = bool(wx.get("back"))
            d1, s1 = self.base_wind() if back else (wx["d1"], wx["s1"])
            if k >= 1.0:
                self.weather = None
                if back:
                    self.hand = None
                    sky.tell(*(self.world_wind or (None, None)))
                    return
            sky.tell((wx["d0"] + wrap180(d1 - wx["d0"]) * e) % 360.0, wx["s0"] + (s1 - wx["s0"]) * e)
        elif h and h.get("until") is not None and t >= h["until"]:
            self.weather = {"t0": t, "t1": t + HAND_EASE_S, "d0": h["d"], "s0": h["s"], "d1": h["d"], "s1": h["s"], "back": True}

    def stepped(self):
        """The host has taken a step: a wind told by hand since the last one is in force from this instant, and is no longer new to
        the next pause. Every accepted step says this, one that ticks nothing too: a step 100 ms after the hand's word left the
        mark on, and the due it had advertised was put off by the hold's whole length."""
        for x in (self.hand, self.weather):
            if x:
                x.pop("new", None)

    def lapse(self, dt):
        """Lake seconds the host's clock passed while the lake was not stepped (kernel.step's pause). Nothing sailed, but a wind lent
        by hand was lent by that clock: on an empty lake, one step three minutes after `wind 200 9 for 40` still said the hand had
        39.5 s left. Its coming round, its hold and its easing back are moved on by dt, and a hold that
        ended inside the gap began easing when it ended, not now."""
        h, wx, t = self.hand, self.weather, self.w.t
        if not dt > 0 or not (h or wx):
            return

        def new(x):
            # Told since the last step the host had taken, by the very word that woke the lake: the quiet before it is not its own,
            # and it starts at the wake with its whole time (the world sends its orders before its step). The mark is put on
            # by the hand's word (wind, below) and taken off by the next step that is accepted, whether or not it ticks (stepped).
            return bool(x) and x.get("new") is True
        if wx and not new(wx):
            wx["t0"] -= dt
            wx["t1"] -= dt
            if not wx.get("back") and t >= wx["t1"]:            # it came all the way round inside the gap
                self.w.air.sky.tell(wx["d1"], wx["s1"])
                self.weather = None
        if h and h.get("until") is not None and not new(h):
            h["until"] -= dt
            if not self.weather and t >= h["until"]:
                self.weather = {"t0": h["until"], "t1": h["until"] + HAND_EASE_S, "d0": h["d"], "s0": h["s"], "d1": h["d"], "s1": h["s"], "back": True}

    def wind_whose(self):
        """Whose the low wind is, in words: a hand's (whose, and for how long), the world's, or the lake's own."""
        w, wx, h = self.w, self.weather, self.hand
        base = "the world's" if self.hosted and self.world_wind else "the lake's own"
        if wx and wx.get("back"):
            return f"easing back from {h['by'].capitalize() if h else 'a hand'}'s to {base} over the next {max(0.0, wx['t1'] - w.t):.0f} lake s"
        if h or (w.air.sky.told and not self.hosted):
            said = "told by hand" + (f" ({h['by'].capitalize()})" if h else "")
            if wx:
                said += f", coming to {wx['d1']:.0f} at {wx['s1']:.1f} over the next {wx['t1'] - w.t:.0f} lake s"
            if h and h.get("until") is not None:
                said += f", held {max(0.0, h['until'] - w.t):.0f} lake s more, then it eases back to {base}"
            return said
        return base

    def wind(self, p, toks):
        """`lake wind` says the low wind. Set by hand it answers only the names in WEATHER_HANDS:
        `lake wind <from> <m/s> [over <lake seconds>]`, `lake wind own`, and
        `lake wind gust <craft> [how much, 0.5 is half again] [metres to windward]` puts one patch on the water upwind of a craft."""
        w = self.w
        sky, (gd, gs) = w.air.sky, w.air.low()
        if not toks:
            return [f"the low wind is from {W.point(gd)} ({gd:.0f}) at {gs:.1f} m/s, " + self.wind_whose()]
        if p.owner not in WEATHER_HANDS:
            raise Refused("nobody sets the wind here. `lake wind` says what it is")
        cmd = toks[0].lower()
        try:
            if cmd == "own":
                if not self.hosted:
                    sky.tell(None, None)
                    self.weather = self.hand = None
                    return ["the wind is the lake's own again"]
                # under a world it goes back to the world's row, eased as when its time is up, and not dropped on the boats
                base = "the world's" if self.world_wind else "the lake's own"
                if not self.hand and not self.weather:
                    return [f"the wind is {base} already"]
                if not (self.weather and self.weather.get("back")):
                    self.hand = dict(self.hand or {"by": p.owner}, d=gd, s=gs, until=w.t, **self.newly())
                    self.weather = dict({"t0": w.t, "t1": w.t + HAND_EASE_S, "d0": gd, "s0": gs, "d1": gd, "s1": gs, "back": True}, **self.newly())
                return [f"the wind eases back to {base} over the next {self.weather['t1'] - w.t:.0f} lake s"]
            if cmd == "gust":
                nums = []
                while len(toks) > 1 and len(nums) < 2:
                    try:
                        nums.insert(0, float(toks[-1]))
                        toks = toks[:-1]
                    except ValueError:
                        break
                name = " ".join(toks[1:]).lower()
                c = next((o for o in self.out() if o.name.lower() == name), None)
                if c is None:
                    raise Refused("a gust for which craft? Out now: " + (", ".join(o.name for o in self.out()) or "nobody"))
                du, dist = (nums + [0.5, 450.0])[0] if nums else 0.5, (nums[1] if len(nums) > 1 else 450.0)
                du, dist = clamp(du, -0.7, 1.0), clamp(dist, 150.0, 1500.0)
                u, v, _ = w.air.base(c.x, c.y, 30.0)
                sp = math.hypot(u, v) or 1.0
                w.air._n += 1
                w.air.cells.append({"id": w.air._n, "x": c.x - u / sp * dist + c.vx * dist / (sp * 1.1), "y": c.y - v / sp * dist + c.vy * dist / (sp * 1.1), "r": 120.0, "du": du,
                                    "twist": 12.0 if w.air._n % 2 else -12.0, "born": w.t - 40.0, "life": 40.0 + dist / (sp * 1.1) + 240.0})
                return [f"{'a gust' if du > 0 else 'a lull'} is on the water {dist:.0f} m to windward of {c.name}: {abs(du) * 100:.0f}% {'more' if du > 0 else 'less'} wind, 240 m across, on her in about {dist / (sp * 1.1):.0f} lake s"]
            d1, s1 = float(toks[0]) % 360.0, clamp(float(toks[1]), 0.0, 18.0)
            opts, rest = {}, [x.lower() for x in toks[2:]]
            while rest:
                if rest[0] not in ("over", "for") or len(rest) < 2:
                    raise ValueError(rest[0])
                opts[rest[0]], rest = float(rest[1]), rest[2:]
            over = max(0.0, opts.get("over", 0.0))
        except (ValueError, IndexError):
            raise Refused("`lake wind <from, degrees> <m/s> [over <lake seconds>] [for <lake seconds>]` · `lake wind own` · `lake wind gust <craft> [how much] [metres]`")
        # Under a world the low wind is the world's row, and a hand's wind is lent over it: it holds for the time told (half an
        # hour if none is), then eases back to the row as it stands by then (blow). On the lake's own server it holds until
        # `wind own`, as it always has, unless a time is told.
        hold = clamp(opts["for"], 0.0, HAND_HOLD_MAX_S) if "for" in opts else (HAND_HOLD_S if self.hosted else None)
        self.hand = {"by": p.owner, "d": d1, "s": s1, "until": None if hold is None else w.t + over + hold, **self.newly()}
        base = "the world's" if self.hosted and self.world_wind else "the lake's own"
        lent = "" if hold is None else f"; lent for {hold:.0f} lake s, then it eases back to {base}"
        if over <= 0:
            sky.tell(d1, s1)
            self.weather = None
            return [f"the low wind is from {W.point(d1)} ({d1:.0f}) at {s1:.1f} m/s, now" + lent]
        sky.tell(gd, gs)
        self.weather = dict({"t0": w.t, "t1": w.t + over, "d0": gd, "s0": gs, "d1": d1, "s1": s1}, **self.newly())
        return [f"the low wind comes from {gd:.0f} at {gs:.1f} m/s round to {W.point(d1)} ({d1:.0f}) at {s1:.1f} over the next {over:.0f} lake s" + lent]

    def heard(self, p):
        got = [f"· {words}" for _, words, _ in p.inbox]
        p.inbox.clear()
        return (["since you last heard:"] + got) if got else []

    def put(self, c, at, heading):
        w = self.w
        if at and forest_visit.is_forest_place(at):
            if forest is None:
                raise Refused("the mist forest is closed just now")
            ok, why = forest.carries(c)
            if not ok:
                raise Refused(f"{c.name} cannot carry into the mist forest: {why}")
            lx, ly, lhdg = forest.launch_spot()
            need_draft = c.draft(0.0) if c.board else (c.hull["draft"] if c.hull else 0.15)
            dp, md = forest.depth(lx, ly, w.hour), forest.mist_depth(lx, ly, w.hour)
            if dp < need_draft + forest.CLEAR:
                what, secs = forest.next_change(w.hour, need_draft)
                when = (f" It will carry her in about {max(1, round(secs / 60))} lake minutes." if what == "carries"
                        else " The mist is gone or drawing off; walk in with `lake forest`.")
                raise Refused(
                    f"too thin at the mist forest carry-in to float {c.name}: {md:.1f} m of mist "
                    f"(she needs {forest.needs(need_draft):.1f} m, board up).{when}"
                )
            hd = lhdg if heading is None else heading
            c.place(lx, ly, hd, "water")
            board_note = ""
            if c.board:
                c.c["board"] = 0.0
                board_note = ", with her board raised for the carry-in"
            return (f"{c.name} is carried over the footpath to the mist forest and floated in {md:.1f} m of mist "
                    f"({dp:.1f} m in water terms){board_note}, pointing {c.hdg:.0f}.")
        place = c.home
        if at:
            m = [n for n in W.PLACES if at.lower().strip() in n.lower()]
            if not m:
                raise Refused(f"no place called {at!r}. `lake chart` lists them")
            place = min(m, key=len)
            if place == "the Flight":                   # a boat launched "at the Flight" is floated at the mouth of its approach
                place = "the Flight's approach"
        x, y, kind, _ = W.PLACES[place]
        lowd, lows = w.air.low()
        if c.env:
            if kind != "field":
                raise Refused("a balloon is laid out and inflated on the Long Field")
            c.place(x, y, 0.0, "ground", z=W.ground(x, y))
            c.held, c.ripped, c.light_said, c.pibal, c.layers, c.trail, c.spots = True, False, False, None, {}, [], []
            return (f"{c.name} is laid out on {place}, envelope cold and flat, hands on the basket. `burn 1` fills and heats her (she is light near "
                    f"{W.T_AMB / (1 - c.mass / (W.RHO_A * c.env['volume'])) - 273:.0f} C) and `let go` when you want her to leave; or `height 300` and her "
                    "hands and crew will do it. `pibal` first, if you want to see what the air above is doing.")
        if c.wing and c.hull["form"] == "fuselage":
            if kind == "hill":
                c.place(W.HILL[0] - 70, W.HILL[1], lowd, "air", z=W.ground(W.HILL[0] - 70, W.HILL[1]) + 12)
                c.V = 1.3 * c.v_stall()
                c.c["steer"] = ("hdg", lowd)
                return (f"the bungee crew walk the rope out down the west face of the Brow, it stretches, and {c.name} is flung into the air at {c.V:.0f} m/s, "
                        f"{c.z:.0f} m above the lake, heading {lowd:.0f} into the low wind. The face below you is the only lift you have been promised.")
            if kind != "field":
                raise Refused("a sailplane launches from the Long Field (on a rope) or from the Brow (off the bungee)")
            hd = heading if heading is not None else (0.0 if math.cos(math.radians(lowd)) >= 0 else 180.0)
            c.place(W.FIELD[0] + 8, y, hd, "ground", z=2.0)
            return f"{c.name} sits on the grass at the west edge of {place}, 22 m from the quay, pointing {hd:.0f}, one wing down. She needs a rope (`lake rope <tug's name>`) or `lake launch {c.name} at the Brow`."
        if kind not in ("beach", "wharf", "mooring", "water"):
            raise Refused(f"{place} is no place to float a boat. Try the Strand, the Wharf, a buoy, or the Flight's approach")
        # a floatplane needs a run: from the south buoy the open water is to the north, whatever the wind says
        runs = heading is None and bool(c.wing) and place == "the south buoy"
        hd = 0.0 if runs else heading
        if kind == "beach":
            yy = y
            while w.water.depth(x, yy) < c.draft() + 0.25 and yy < y + 300:
                yy += 4
            c.place(x, yy, 0.0 if hd is None else hd, "water")
            return f"{c.name} is walked off the sand of {place} until she floats, {yy - y:.0f} m out in {w.water.depth(x, yy):.1f} m, {'bow north' if hd is None else f'pointing {c.hdg:.0f}, as asked'}."
        if kind == "wharf":
            c.place(W.CUT_X - 1.2, y, 180.0 if hd is None else hd, "water")
            return f"{c.name} lets go from {place} in the Cut, pointing {c.hdg:.0f} ({'toward the lake' if c.hdg == 180 else 'up toward the lock' if c.hdg == 0 else 'across the channel'})."
        # a mark on open water is not always deep enough for her (the Plumb, board down, put aground in 0.3 m at the Inflow):
        # float her in the nearest water she can lie in, and say how far off the mark that is
        need_d, off = c.draft() + 0.3, 0.0
        if w.water.depth(x, y) < need_d:
            spots = [(r, x + r * math.sin(math.radians(a)), y + r * math.cos(math.radians(a))) for r in range(10, 201, 10) for a in range(0, 360, 30)]
            spots = [(r, px, py) for r, px, py in spots if W.water_kind(px, py) == "lake" and w.water.depth(px, py) >= need_d]
            if spots:
                off, x, y = min(spots)
        c.place(x, y, lowd if hd is None else hd, "water")
        # how she lies, and why: head to wind is what a boat left to herself does; one launched on a heading lies on it (once a pilot
        # launched "at the Flight heading 270" and was told "lying head to wind, 270" in no wind at all)
        lies = f"lying head to wind, {c.hdg:.0f}" if hd is None else "pointing north, with the open water ahead of her" if runs else f"lying on {c.hdg:.0f}, as asked"
        return (f"{c.name} slips her mooring at {place}, {lies}." if not off else
                f"{c.name} is floated {off:.0f} m off {place}, where there is {w.water.depth(x, y):.1f} m for the {c.draft():.1f} she draws, {lies}.")

    def rope(self, p, c, a):
        """`lake rope <craft>` or `lake rope go`, and any orders after it on the same line (once it could not be combined)."""
        text = str(a.get("name") or "").strip()
        low = text.lower()
        heads = ["let go", "go", "release", "drop", "letgo", "off"] + sorted((q.craft.name.lower() for q in self.pilots.values() if q.craft and q is not p), key=len, reverse=True)
        head = next((h for h in heads if low == h or low.startswith(h + " ")), None)
        rest = text[len(head):].split() if head else []
        lines = self._rope(p, c, {"name": head if head else low})
        return lines + (self.order(p, c, rest) if rest else [])

    def _rope(self, p, c, a):
        w = self.w
        what = str(a.get("name") or "").lower()
        if what in ("go", "release", "drop", "let", "let go", "letgo", "off"):
            if not c.rope:
                p.offer = None
                return ["no rope on her"]
            c.rope.part(w.t, f"{c.name} lets the rope go")
            return self.heard(p)
        if "hook" not in c.parts:
            raise Refused(f"{c.name} has no hook to make a rope fast to")
        other = next((q for q in self.pilots.values() if q.craft and q.craft.where != "ashore" and q.craft.name.lower() == what and q is not p), None)
        if not other:
            raise Refused("rope to whom? Name a craft that is out: " + (", ".join(o.name for o in self.out() if o is not c) or "nobody else is out"))
        o = other.craft
        if "hook" not in o.parts:
            raise Refused(f"{o.name} has no hook")
        d = math.hypot(o.x - c.x, o.y - c.y)
        if d > 55 or abs(o.z - c.z) > 10 or c.s.get("sog", 0) > 3 or o.s.get("sog", 0) > 3:
            # 55, not 90: once a rope was made fast at 75 m, already 15 m longer than itself, and the weak link went at once
            raise Refused(f"{o.name} is {d:.0f} m away" + (f", {d - 55:.0f} m too far: the rope is 60 m, so lie within 55 m of each other" if d > 55 else "") + ", both nearly stopped, to make it fast with some slack in it")
        if c.rope or o.rope:
            raise Refused("one of you is already on a rope")
        p.offer = o.name
        if other.offer == c.name:
            p.offer = other.offer = None
            self.ropes.append(Rope(o, c))
            for q, mine, theirs in ((p, c, o), (other, o, c)):
                q.inbox.append((w.t, f"the rope is made fast between {mine.name} and {theirs.name}: 60 m, with a weak link that parts at a hard snatch. `lake rope go` lets it go", 2))
            self.cond.notify_all()
            return self.heard(p)
        other.inbox.append((w.t, f"{c.name} ({p.owner}) holds up a rope's end for you, {d:.0f} m off: `lake rope {c.name}` takes it", 2))
        self.cond.notify_all()
        return [f"you hold up the rope's end for {o.name}. It is made fast when {other.owner.capitalize()} answers with `lake rope {c.name}`."]

    def order(self, p, c, toks):
        avail, cc, s, acks, i = c.controls(), c.c, c.s, [], 0
        twa = wrap180(s.get("tw_from", 0) - c.hdg)

        def need(name):
            if name not in avail:
                raise Refused(f"{c.name} has no {name}. She answers to: {', '.join(avail)}")
            self.need_hand(p, c, name)

        def arg():
            nonlocal i
            if i >= len(toks):
                raise Refused(f"{toks[i - 1]} what?")
            i += 1
            return toks[i - 1].lower()

        def frac(v, lo=0.0, hi=1.0):
            words = {"up": 0.0, "off": 0.0, "shut": 0.0, "in": 0.0, "none": 0.0, "stop": 0.0, "half": 0.5, "down": 1.0, "on": 1.0, "open": 1.0, "out": 1.0, "full": 1.0}
            try:
                x = words[v] if v in words else float(v.rstrip("%"))
            except ValueError:
                raise Refused(f"{v!r} is not a setting I know")
            if abs(x) > 1.0 or v.endswith("%"):
                x /= 100.0
            return clamp(x, lo, hi)

        def side_after(default):
            nonlocal i
            if i < len(toks) and toks[i].lower() in ("port", "starboard"):
                i += 1
                return 1 if toks[i - 1].lower() == "starboard" else -1
            return default

        while i < len(toks):
            t = arg()
            if t == "steer":
                need("steer")
                c.ordered = None                                       # a new course: her hands choose the way round again
                v = arg()
                here = 1 if twa >= 0 else -1
                if v in ("close", "reach", "broad", "run"):
                    ang = {"close": 45, "reach": 90, "broad": 135, "run": 172}[v]
                    sd = side_after(here)
                    cc["steer"] = ("wind", float(ang * sd))
                    acks.append(f"steering by the wind: {v}, wind {ang} off the {'starboard' if sd > 0 else 'port'} bow")
                elif v == "wind":
                    ang = clamp(abs(float(arg())), 0, 180)
                    sd = side_after(here)
                    cc["steer"] = ("wind", ang * sd)
                    acks.append(f"steering by the wind: {ang:.0f} off the {'starboard' if sd > 0 else 'port'} bow")
                else:
                    try:
                        cc["steer"] = ("hdg", float(v) % 360)
                    except ValueError:
                        raise Refused("steer <compass heading>, or steer close|reach|broad|run [port|starboard], or steer wind <degrees> [port|starboard]")
                    acks.append(f"steering {cc['steer'][1]:.0f}")
            elif t in ("tack", "gybe"):
                need("steer")
                st = cc["steer"]
                ang = st[1] if st and st[0] == "wind" else twa
                ang = (1 if ang >= 0 else -1) * clamp(abs(ang), 42, 172)
                cc["steer"] = ("wind", -ang)
                c.ordered = "tack" if t == "tack" else "wear"          # she goes round the way she was told, however long that way is (craft.py)
                far = abs(twa) + abs(ang)
                acks.append(f"{'helm down: tacking' if t == 'tack' else 'helm up: gybing'} to bring the wind {abs(ang):.0f} off the {'port' if ang > 0 else 'starboard'} bow"
                            + (f": from this far off the wind her own hands take the nearer way, stern through the wind" if t == "tack" and far >= 170 and c.rig is None else
                               f", {far:.0f} degrees of turn with her bow through the wind: a long way to carry her way; close-hauled first makes it shorter" if t == "tack" and far > 150 else "")
                            + (f", {360 - far:.0f} degrees of turn with her stern through the wind" if t == "gybe" and far < 190 else ""))
            elif t == "helm":
                need("helm")
                cc["steer"], cc["helm"] = None, frac(arg(), -1.0, 1.0)
                acks.append(f"helm by hand at {cc['helm']:+.2f} (starboard is +). She no longer holds a course")
            elif c.rig is not None and t in ("sheet", "brace", "set", "furl"):
                # a rigged ship: every sail by its own name, and each answers the hand at the station that holds it
                which = arg()
                names = [sl["name"] for sl in c.sails]
                group = [sl for sl in c.sails if sl["name"] == which]
                if which == "all":
                    group = []
                    for sl in c.sails:
                        try:
                            self.need_hand(p, c, sl["name"])
                            group.append(sl)
                        except Refused:
                            pass
                if not group:
                    raise Refused(f"{t} which sail? She has: {', '.join(names)}" + (" (none of them yours)" if which == "all" else ""))
                for sl in group:
                    self.need_hand(p, c, sl["name"], f"the {sl['name']}")
                v = "furl" if t == "furl" else arg()
                sd = side_after(0) if t == "brace" else 0
                for sl in group:
                    st, n, square = c.rig[sl["name"]], sl["name"], sl["rig"] == "square"
                    try:
                        if t in ("set", "furl"):
                            st["want_set"] = {"full": 1.0, "half": 0.5, "furl": 0.0}[v] if v in ("full", "half", "furl") else frac(v)
                            acks.append(f"{n}: " + ("furling" if st["want_set"] < 0.02 else f"setting to {st['want_set'] * 100:.0f}%") + f" (about {abs(st['want_set'] - st['set']) / 0.06:.0f} lake s)")
                        elif t == "sheet":
                            if square:
                                raise Refused(f"the {n} is a square sail, worked by her braces: `brace {n} trim|round|sharp|square|<35..90> [port|starboard]`")
                            st["want"] = "trim" if v == "trim" else clamp((st["at"] + (-10 if v == "in" else 10)) if v in ("in", "out") else float(v), 5.0, 90.0)
                            acks.append(f"{n}: " + ("the sheet is in your crew's hands, trimmed to what draws best" if v == "trim" else f"sheet to {st['want']:.0f}" + (", let fly" if st["want"] >= 85 else "")))
                        else:
                            if not square:
                                raise Refused(f"the {n} is a fore-and-aft sail, worked by her sheet: `sheet {n} trim|in|out|<5..90>`")
                            st.pop("then", None)
                            if v == "trim":
                                st["want"] = "trim"
                                acks.append(f"{n}: the braces are in your crew's hands; they keep the yard drawing on the side it is braced, and never haul it round")
                            elif v == "round":
                                cur = st["at"] if st["want"] == "trim" else st["want"]
                                if abs(cur) < 3:
                                    raise Refused(f"the {n} yard is squared: there is no other side to haul it to. `brace {n} sharp port|starboard`")
                                st["want"], st["then"] = -cur, "trim"
                                acks.append(f"{n}: hauling the yard round for a wind from {'starboard' if -cur > 0 else 'port'}, about {abs(2 * cur) / 8:.0f} lake s; then your crew trims it")
                            else:
                                deg = 90.0 if v == "square" else 35.0 if v == "sharp" else clamp(float(v), 35.0, 90.0)
                                side = sd or (1 if st["at"] > 2 else -1 if st["at"] < -2 else (1 if twa >= 0 else -1))
                                st["want"] = side * (90.0 - deg)
                                acks.append(f"{n}: " + ("squaring the yard" if deg >= 89 else f"bracing the yard {deg:.0f} off her centreline for a wind from {'starboard' if side > 0 else 'port'}"))
                    except (ValueError, KeyError):
                        raise Refused(f"{v!r} is not a setting for the {n}")
            elif t == "sheet":
                need("sheet")
                v = arg()
                cc["sheet"] = "trim" if v == "trim" else clamp((c.sheet + (-10 if v == "in" else 10)) if v in ("in", "out") else float(v), 5.0, 90.0)
                acks.append("the sheet is in her crew's hands: trimmed to what draws best" if v == "trim" else f"sheet to {cc['sheet']:.0f} degrees")
            elif t == "reef":
                need("reef")
                cc["reef"] = int(clamp(float(arg()), 0, 2))
                acks.append(["full sail", "one reef tied in", "two reefs: half her sail"][cc["reef"]])
            elif t == "board":
                need("board")
                cc["board"] = frac(arg())
                acks.append(f"board {'up' if cc['board'] < 0.05 else 'down' if cc['board'] > 0.95 else 'half down'}: she draws {c.draft():.2f} m")
            elif t == "hike":
                need("hike")
                cc["hike"] = frac(arg())
                acks.append(f"hiking {cc['hike'] * 100:.0f}%")
            elif t == "dive":
                need("dive")
                if forest_visit.in_forest(c):
                    raise Refused("there is only mist over pine needles under her here, not lake water to dive in")
                v = float(arg())
                lim = c.parts["ballast"]["depth"]
                if c.where not in ("water", "under"):
                    raise Refused("she dives from afloat")
                if cc["anchor"]:
                    raise Refused("she is lying to her anchor: `anchor up` first")
                if c.where == "water" and s.get("depth", 0) < c.parts["ballast"]["height"] + 0.6:
                    raise Refused(f"{s.get('depth', 0):.1f} m here: not enough water to go under (she stands {c.parts['ballast']['height']:g} m)")
                cc["dive"] = clamp(v, 0.0, lim)
                if c.where == "water" and cc["dive"] > 0:
                    c.where, c.zd, c.on_bottom = "under", c.parts["ballast"]["height"] * 0.35, False
                    if c.sail:
                        cc["sheet"] = 90.0
                acks.append(f"tanks flooding: her hands will work for a keel depth of {cc['dive']:.1f} m" + (f" (she is built for {lim:g} m and will go no deeper)" if v > lim else "")
                            + (f"; the bottom is {s.get('depth', 0):.1f} m down here, so she will settle on it" if cc["dive"] >= s.get("depth", 99) - 0.05 else ""))
            elif t == "surface":
                need("surface")
                if c.where != "under":
                    raise Refused("she is on the surface already")
                cc["dive"] = 0.0
                acks.append(f"tanks blowing: she is coming up, about {c.zd / c.DIVE_RATE:.0f} s to the surface")
            elif t == "lamp":
                need("lamp")
                cc["lamp"] = frac(arg()) > 0.5
                acks.append("lamp lit" if cc["lamp"] else "lamp out")
            elif t == "throttle":
                need("throttle")
                v = arg()
                if v in ("1", "-1", "+1"):
                    # 2 is 2% and 0.5 is half, so a bare 1 is one percent to one pilot and everything to another (one pilot,
                    # creeping down through 4 and 2, typed 1 and Halcyon left at 18.5 m/s past a moored boat in the dark)
                    raise Refused(f"`throttle {v}` could be 1% or all of it, and they are very different boats: say `throttle {v}%` or `throttle {'full' if not v.startswith('-') else '-100'}`")
                cc["throttle"] = frac(v, -1.0, 1.0)
                if c.wing and c.engines:
                    cc["height"] = None
                acks.append(f"throttle {cc['throttle'] * 100:+.0f}%")
            elif t == "speed":
                need("speed")
                cc["speed"] = clamp(float(arg()), 0.0, 80.0)
                acks.append(f"flying {cc['speed']:.0f} m/s on the air" + (f" (she stalls at {c.v_stall():.0f}; her hands won't go below {1.06 * c.v_stall():.0f})" if cc["speed"] < 1.06 * c.v_stall() and c.where == "air" else ""))
            elif t == "circle":
                need("circle")
                v = arg()
                if v not in ("left", "right"):
                    raise Refused("circle left|right [bank degrees]")
                bank = 30.0
                if i < len(toks):
                    try:
                        bank = clamp(float(toks[i]), 5, 50)
                        i += 1
                    except ValueError:
                        pass
                cc["steer"] = ("circle", bank if v == "right" else -bank)
                acks.append(f"circling {v} at {bank:.0f} degrees of bank")
            elif t == "level":
                need("steer")
                cc["steer"] = ("hdg", c.hdg)
                acks.append(f"wings level, holding {c.hdg:.0f}")
            elif t == "brakes":
                if c.where != "ground":
                    need("brakes")
                cc["brakes"] = frac(arg())
                acks.append(f"brakes {cc['brakes'] * 100:.0f}%")
            elif t == "hold":
                need("burn")
                if c.ripped or c.where != "ground" or not W.in_field(c.x, c.y, 10):
                    raise Refused("there are hands to hold her only on the Long Field, on the ground and still whole. Anywhere else, `rip` is how she stays down")
                c.held, c.light_said = True, False
                acks.append("hands on the basket: she stays on the grass until you say `let go`")
            elif t == "let":
                need("burn")
                if i < len(toks) and toks[i].lower() == "go":
                    i += 1
                if not c.held:
                    raise Refused("nobody is holding her")
                c.held = False
                li = c.lightness()
                acks.append("hands off the basket: " + (f"she isn't light yet ({c.temp - 273:.0f} C; she is light near {s.get('t_neutral', 0):.0f}) and will leave when she is" if li <= 1.004 else
                                                       "she leaves gently" if li < 1.03 else "she leaves with a will"))
            elif t == "rip":
                need("rip")
                if c.ripped:
                    raise Refused("she is already ripped out")
                if c.where == "air" and s.get("agl", 0) > 3.0:
                    raise Refused(f"the rip is for the ground: she is {s.get('agl', 0):.0f} m up, and it can't be shut again. `vent` lets heat out in the air")
                c.rip()
                acks.append("you haul the red line hand over hand: the top opens, the heat goes out of her in one long breath, and she lies down along the "
                            + ("water" if s.get("over") != "land" else "grass") + ". She is staying. `lake ashore` puts her to bed")
            elif t == "pibal":
                need("pibal")
                if c.pibal:
                    raise Refused(f"one at a time: you are still watching the last one, {c.pibal['z']:.0f} m up")
                c.release_pibal(self.w.t)
                acks.append("a pibal goes up from your hand: a toy balloon, climbing near 3 m/s. It shows the air above you, layer by layer, for as long as you can follow it"
                            + (" (not far, in this light)" if W.sun(self.w.hour) < 0.3 else ""))
            elif t in ("burn", "vent", "height") and c.env and c.ripped:
                raise Refused("she is ripped out and lying down: there is nothing left to heat. `lake ashore` puts her to bed where she lies, or `lake recover` has her fetched home")
            elif t in ("burn", "vent"):
                need(t)
                cc[t], cc["height"] = frac(arg()), None
                acks.append(f"{t} {cc[t] * 100:.0f}%, by your own hand (height hold is off)")
            elif t == "height":
                need("height")
                v = arg()
                cc["height"] = None if v == "off" else clamp(float(v), 0.0, 1500.0)
                if cc["height"] is None and c.env:
                    cc["burn"] = cc["vent"] = 0.0
                acks.append("height hold off" if cc["height"] is None else f"her hands will work for {cc['height']:.0f} m" + (" (a balloon answers slowly and overshoots a little)" if c.env else ""))
            elif t == "anchor":
                need("anchor")
                v = arg()
                if v == "down":
                    if forest_visit.in_forest(c):
                        raise Refused("nothing here for an anchor to hold: mist lies over pine needles, and there is no lake bottom. Use `lake forest tie` beside a forked pine")
                    if s.get("depth", 99) > c.parts["anchor"]["scope"]:
                        raise Refused(f"{s.get('depth', 0):.1f} m here: too deep for her anchor ({c.parts['anchor']['scope']:.0f} m of scope)")
                    if not cc["anchor"]:
                        cc["anchor"] = True
                        acks.append(self.anchor(c, True))
                    else:
                        acks.append("her anchor is already down")
                elif cc["anchor"]:
                    acks.append(self.anchor(c, False))
                else:
                    acks.append("her anchor is already aboard")
            else:
                raise Refused(f"no order {t!r}. {c.name} answers to: {', '.join(avail)} (and tack, gybe, level). `lake help`")
        return acks

    def retina(self):
        w = self.w
        ld, ls = w.air.low()
        ud, us = w.air.upper()
        return {"as_of": time.time(), "lake_clock": w.t, "hour": w.hour, "low_wind": {"from": ld, "speed": ls}, "upper_wind": {"from": ud, "speed": us},
                "seiche": {"east_end_m": w.water.S, "rate_m_s": w.water.V}, "lock": {"level": w.water.lock.level, "state": w.water.lock.words()},
                "flight": {"levels": [round(x, 3) for x in w.water.stair.st["levels"]], "gates": w.water.stair.st["gates"], "paddles": w.water.stair.st["paddles"],
                           "set": stairs.quietly(w, "the retina's word", "not told", lambda: stairs.setting(w).split(":")[0]), "out_of_use": w.water.stair.fault, "tarn_lockfuls": self.tarn.lockfuls() if self.tarn else None, "chained": self.tarn.chained() if self.tarn else None},
                "cells": [{k: (round(v, 1) if isinstance(v, float) else v) for k, v in c.items()} for c in w.air.cells],
                "thermals": [{k: (round(v, 1) if isinstance(v, float) else v) for k, v in t.items()} for t in w.air.thermals],
                "craft": [{"name": c.name, "owner": c.owner, "where": c.where, "x": round(c.x, 1), "y": round(c.y, 1), "z": round(c.z, 1), "hdg": round(c.hdg, 1),
                           "sog": round(c.s.get("sog", 0), 2), "cog": round(c.s.get("cog", 0), 1)} for c in self.out()]}


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def wrap180(a):
    return (a + 180.0) % 360.0 - 180.0


def peer_name(conn):
    """Who is calling at the pilots' door, by the machine's own word. Only a system with accounts and unix sockets has that door."""
    import pwd
    import socket
    import struct
    _, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))
    return pwd.getpwuid(uid).pw_name
