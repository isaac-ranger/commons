#!/usr/bin/env python3
"""kernel.py: the lake's engine as a worker the house's world runs.

One world engine runs the house's world and the lake in it, so the lake is not stopped and started on its own.
This is the lake's half of the protocol between them: server.py's Engine with no socket, no
voice of its own, no unit and no clock of its own. The world starts it, tells it the time, and keeps what it must not lose.

    python3 -I kernel.py            one JSON request a line on stdin, one JSON answer a line on stdout, in order

Every answer carries the request's `id` and is {"ok": true, ...} or {"ok": false, "why": words}. Nothing else is written to
stdout; what the engine has to say to a person goes to stderr.

    load   {run_dir, checkpoint, seed?, hour?, rate?, place?}
           run_dir: the folder the world gives the lake for what keeps a file of its own (the shelf of built craft, the tarn,
           the mist forest, the Level). checkpoint: what `save` last answered, or null for a lake with nobody out.
    save   {}                        -> {checkpoint, at_ms}. Everything that moves (keep.py), the applied orders, and the clock.
    step   {to_ms, hour?, weather?, ground?, level?, tarn?, place?}
                                     -> {at_ms, out, due_ms, fixes, works, decks, events, paused}
           The lake's clock is brought up to to_ms in its own quarter-second ticks, at its own rate. A step that comes more than
           PAUSE_MS after the last is a PAUSE: one tick, and nothing sailed for the gap (a world that was down an hour did not
           sail an hour in a blink). `due_ms` is the next instant it must be stepped though nobody is out or looking: while a
           lock's or the Flight's water is still moving, and once after an order; null when the lake is quiet. `hour` is the house's hour, and lights
           the lake; with none handed its sun goes on at the world's own pace, a day in a day: one time.
           `place` is where the house stands, for the length of its day: {lat, lon, date: [year, month, day] at the house,
           offset_h: its clock's hours from Greenwich at that date's noon}. With none, the sun rises at 6 and sets at 18.
           `weather` is the world's wind row ({known, from_deg, speed_kn}): it becomes the lake's low wind, with the lake's
           own gusts riding on it; {known: false} gives the wind back to the lake's own rule. A wind told by hand
           (`lake wind`) is LENT over the row: it holds for the time told (half an hour if none), then
           eases back over two minutes to the row as it is by then. The answer's `wind` says whose the wind is this
           instant: {from_deg, speed_kn, whose: world|lake|hand, by?, left_s?, easing?}. A fix of a craft with stations
           carries `hands` {station: who}. `decks` carries the current rig and weather, by craft id, so a yard still moves
           at anchor. It is a reading only, independent of fixes and of the events addressed to a hand.
           `ground` is the world's pack ({path, sha256?, origin?}: the header file, the sha256 of that file, the lake's
           middle in house metres if not (1100, 1000)). The lake's AIR then blows over the world's ground: its mountain's
           lee lies on the water, and whatever the world says stands in the wind shelters a boat (stand.py). The bed, the
           shore and the works stay the lake's own words, and a pack that does not agree with them across the lake is NOT
           taken: the lake keeps the ground it had and the answer says why in `untaken`. The files are looked at again
           only when they change. null gives the air back the lake's own ground.
           `level` is where the lake's still water stands now, in house metres (the world's waters row). The lake's water,
           the Cut's and the Flight's foot stand that far over or under the lake's own zero (the pack's level for the
           lake; -0.30 with no pack), so the Shallows are as deep as the season has them. null holds the last level told.
           More than 1.5 m from the lake's own zero is not taken. The answer's `stands` says what the lake stands on:
           {ground (the header's sha256, or null), water, datum_m, level_m, rise_m}. A fix's z is height over the lake's
           own zero, so it already carries the rise.
           `tarn` is the tarn as the world's waters row has it: {volume_m3, credited_m3}, or {level_m, table, credited_m3}
           with `table` the path of the tarn's level-to-volume table. From the first such word the world rains on the
           tarn and dries it, and the lake no longer does. THE WITHDRAWAL: the lake keeps a running
           count of what the Flight has drawn, in its checkpoint, and answers it in every step (`tarn.drawn_m3`). The
           world debits its row by the part it has not yet taken, once, in the revision that holds that checkpoint, and
           says in `credited_m3` how much of the count its row has taken. The Flight spends against the volume told
           less what is not yet credited, so the same level told twice gives no lockful twice. The answer's `tarn` is
           {drawn_m3, m3, spare_m3, lockfuls, chained, told}.
    order  {order_id, who, words, spec?}   -> {words, refused, applied}
           A line of words. `help`, `yard` and `build dinghy as Wren` are helm.py's. `applied` is "now", or "before" for an order_id already done: it is answered again and not done
           again, and the ids ride in `save`. `yard` and `build` take the craft's file as `spec`.
    look   {who, how}                -> {words, refused}       how: look | scan | plain | chart | who | log | fleet | brow | flight

THE PILOTS' DOOR (`load {door: true}`). The kernel keeps the pilots'
socket, run_dir/lake.sock, so bin/lake is unchanged and a caller is still known by the socket's own credential. But it never
handles a line itself: it holds the caller's connection open and puts the line in an inbox, the world takes it as an order of
its own, and the CLI is answered only after the world says the order's checkpoint is committed. So nothing a pilot was told
can be lost by a restart, and no boat is launched that the world does not show.

    peek   {}                        -> {door: [{req_id, who, verb, args}]}     every line still waiting; steps nothing
    order  {order_id, who, verb, args}                        a line from the door, as the CLI sent it (already split; a
                                     craft's file already read into args.spec). The answer carries `answer`, the CLI's own.
    reply  {req_id, answer}          -> {sent}                the held caller is answered and let go
    (`step` answers `door` too, so a lake with craft out needs no separate peek.)

A line stays in the inbox until its reply, so a world that dies between the peek and the order loses nothing. A caller the
world has not answered in DOOR_PATIENCE_S is told so and let go. `wait` alone is answered at the door, as the protocol has
it: it changes nothing but what the pilot has been told. `stop` and `open` have no meaning under a world.

The world's second is the only clock here."""
import collections
import json
import os
import socket
import sys
import threading
import time
import traceback

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import helm                                                          # noqa: E402

TICK_MS = 250
PAUSE_MS = 2000                      # a step longer than this after the last one is a pause, not a passage
# The lake's own files. Each is written by its keeper the moment a thing is done: a lockful drawn, a hull tied
# in a pine, a line signed in the Level, a mark cut on the Round, the cove once a minute. Under a world that is before the world
# has committed, so a death between left the file a step ahead of the checkpoint. They ride IN the checkpoint now, as they
# stood at the save, and a load puts them back as the checkpoint has them before the lake reads them.
KEPT_FILES = ("tarn.json", "flight.json", "under.json", "forest.json", "level.json")
RISE_LIMIT_M = 1.5                   # how far from its own zero the lake's still water may be told to stand. Its shore and its works
                                     # are words that do not move with the water: past this they would no longer be true of it
KEPT_ORDERS = 400                    # how many applied order ids ride in a checkpoint
LOOKS = ("look", "scan", "plain", "chart", "who", "log", "fleet", "brow", "flight")
DOOR_PATIENCE_S = 30.0               # how long a pilot's line may wait for the world before she is told it was not answered
NOT_HERE = {"wait": "there's nothing to wait for: the lake goes on by itself, and `look` says how she does. `look` again when you like", "stop": "the lake under a world is not stopped",
            "retina": "the world's own rows are the picture now", "open": "the lake under a world is always open"}


class Refuse(Exception):
    """The request can't be done, in words a person can read."""


class Door:
    """The pilots' socket, held for the world. A line is read, its caller named by the socket's credential, and both kept with
    the open connection until the world replies. Nothing here touches the lake, but `wait`, which is asked of it directly."""
    def __init__(self, path, kernel, patience=DOOR_PATIENCE_S):
        self.path, self.k, self.patience = path, kernel, patience
        self.lock, self.held, self.n = threading.Lock(), collections.OrderedDict(), 0
        self.boot = os.urandom(3).hex()                         # ids from one kernel are never mistaken for another's
        if os.path.exists(path):
            os.unlink(path)
        self.srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.srv.bind(path)
        os.chmod(path, 0o666)
        self.ino = os.stat(path).st_ino
        self.srv.listen(32)
        self.srv.settimeout(0.5)
        self.alive = True
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while self.alive:
            try:
                conn, _ = self.srv.accept()
            except socket.timeout:
                self.tire()
                continue
            except OSError:
                return
            threading.Thread(target=self.take, args=(conn,), daemon=True).start()

    def take(self, conn):
        import server
        try:
            conn.settimeout(20)
            raw = b""
            while not raw.endswith(b"\n"):
                chunk = conn.recv(1 << 20)
                if not chunk or len(raw) > 1 << 20:
                    conn.close()
                    return
                raw += chunk
            req = json.loads(raw)
            who = server.peer_name(conn)
            verb, args = str(req.get("verb")), req.get("args") or {}
            if not isinstance(args, dict):
                raise ValueError("args is not a set of named things")
        except Exception as e:                                  # noqa: BLE001
            self.send(conn, {"refused": f"the lake could not read that ({type(e).__name__}: {e})"})
            return
        if verb in ("stop", "retina"):
            self.send(conn, {"refused": NOT_HERE[verb]})
            return
        if verb == "wait":                                      # the door's own: it holds her while the lake has nothing to tell
            try:
                eng = self.k.need()
                with eng.cond:
                    out = eng.handle(who, "wait", args)
            except Exception as e:                              # noqa: BLE001
                out = {"refused": str(e)}
            self.send(conn, out)
            return
        with self.lock:
            self.n += 1
            rid = f"{self.boot}-{self.n}"
            self.held[rid] = {"who": who, "verb": verb, "args": args, "conn": conn, "since": time.monotonic()}

    @staticmethod
    def send(conn, answer):
        try:
            conn.sendall((json.dumps(answer) + "\n").encode())
            ok = True
        except OSError:
            ok = False                                          # she hung up: nobody to tell
        try:
            conn.close()
        except OSError:
            pass
        return ok

    def waiting(self):
        with self.lock:
            return [{"req_id": rid, "who": h["who"], "verb": h["verb"], "args": h["args"]} for rid, h in self.held.items()]

    def reply(self, rid, answer):
        with self.lock:
            h = self.held.pop(rid, None)
        return self.send(h["conn"], answer) if h else None

    def tire(self):
        now = time.monotonic()
        with self.lock:
            late = [rid for rid, h in self.held.items() if now - h["since"] > self.patience]
            gone = [self.held.pop(rid) for rid in late]
        for h in gone:
            self.send(h["conn"], {"refused": f"the world has not answered in {self.patience:.0f} seconds. Your order may still be taken: look before you give it again"})

    def close(self):
        self.alive = False
        try:
            self.srv.close()
            if os.stat(self.path).st_ino == self.ino:
                os.unlink(self.path)
        except OSError:
            pass


class Kernel:
    def __init__(self):
        self.eng, self.at_ms, self.wall = None, None, 0.0
        self.applied = collections.OrderedDict()
        self.moving = self.ordered = False
        self.door = None
        self.stand, self.ground_sig, self.untaken = None, None, {}
        self.tarn_told, self.tables = False, {}

    # ---- load and save -------------------------------------------------------------------------------------------------------------
    def load(self, run_dir=None, checkpoint=None, seed=None, hour=None, rate=None, door=None, door_patience_s=None, place=None, **_):
        import keep, server
        if not run_dir:
            raise Refuse("load needs run_dir: the folder the world gives the lake")
        if checkpoint is not None and (not isinstance(checkpoint, dict) or checkpoint.get("v") != 1 or "lake" not in checkpoint):
            raise Refuse("the checkpoint is not a version 1 checkpoint of this kernel")
        import world
        if checkpoint and isinstance(checkpoint.get("files"), dict):
            self.put_back(run_dir, checkpoint["files"], checkpoint.get("at_ms"))
        # whose the tarn is rides in the checkpoint, and is settled BEFORE the tarn is opened: a tarn the world keeps is not
        # rained on by the lake's own calendar at a restart, whether or not the world's first word of it has come yet
        import tarn as tarn_mod
        tarn_mod.Tarn.kept_by_world = bool(checkpoint and checkpoint.get("tarn_told"))
        server.LEFT_OUT = server.CLOSE_EMPTY = float("inf")     # under a world nobody is fetched home for being quiet, and the lake never shuts itself
        # ONE TIME. The human behind this repository: "Obviously unified means the same. The lake
        # doesn't have anything different about it than the rest of the world temporally". So under a world the lake's sun takes a
        # day to cross (it took an hour of the lake's clock), a lake second is a world second (the lake ran at half speed), and
        # each step lights it by the house's own hour. The lake's private two-hour day lives on only in the old server.
        world.DAY_RATE = 1.0
        # The day first, before the Engine spins its first two minutes of air: those are lit by it too. Its clock is the checkpoint's,
        # or none (the equinox), and what any lake before it in this process set is forgotten (once a fresh load after a
        # December one bred its first thermal 4 m off where a clean one did).
        self.wall = (checkpoint.get("at_ms") or 0) / 1000.0 if checkpoint else 0.0
        self.sun_date = "unset"
        self.place = place
        self.light_day()
        eng = server.Engine(seed=5 if seed is None else int(seed), hour0=10.0 if hour is None else float(hour), rate=1.0 if rate is None else float(rate),
                            send=True, run_dir=run_dir, spin=0 if checkpoint else 120)
        eng.shelve = False                                      # the shelf's files follow the checkpoint (shelf, below), not the order
        # A lake with no checkpoint is spun two minutes so its air is not empty, and nobody has told it the hour yet: it is lit by the
        # guess above. The first hour handed down settles what of that spin may stay (sun, below).
        self.spun_blind = (not checkpoint and hour is None) or bool(checkpoint and checkpoint.get("spun_blind"))    # it rides the checkpoint (save)
        eng.hosted = True                                       # the low wind is the world's row; a wind told by hand is lent over it for a time
        eng.calendar = lambda wall: wall                        # the second it is handed IS the calendar's: the world's
        eng.now = lambda: self.wall
        self.applied, self.at_ms, self.moving, self.ordered = collections.OrderedDict(), None, False, False
        self.stand, self.ground_sig, self.untaken = None, None, {}      # a fresh Engine's air is over the lake's own ground until a step hands it the world's
        self.tarn_told = bool(checkpoint and checkpoint.get("tarn_told"))    # its tarn is the lake's own to rain on until a step hands it the world's, and the world's ever after
        if checkpoint:
            missing = keep.restore(checkpoint["lake"], eng)
            if missing:
                raise Refuse("the checkpoint left these to a fresh lake, which has none: " + ", ".join(missing[:5]))
            self.at_ms = checkpoint["at_ms"]
            self.wall = (self.at_ms or 0) / 1000.0
            self.applied = collections.OrderedDict((k, v) for k, v in checkpoint.get("applied", []))
            self.moving = bool(checkpoint.get("moving"))
            for p in eng.pilots.values():
                p.waiting = 0                                   # whoever was asleep in `wait` when it was taken hung up with the old process
            eng.shelve = False
            # the host's time, whatever the checkpoint was taken under (a checkpoint from the half-speed
            # lake brought its half speed back with it)
            eng.rate = server.clamp(1.0 if rate is None else float(rate), 0.25, 4.0)
            eng.w.air.sky.day_rate = world.DAY_RATE
            eng.hosted = True                                   # whatever the checkpoint was taken under
        self.eng = eng
        if checkpoint:
            # the clock her pilots' attention is kept on starts at the checkpoint's own second, before the door opens: a save from
            # before `tick_wall` has none, and a `wait` asked ahead of the first tick stamped the machine's clock again
            eng.tick_wall = self.wall
            self.shelf(strays=True)
        if self.door:
            self.door.close()
            self.door = None
        if door:
            self.door = Door(door if isinstance(door, str) else os.path.join(run_dir, "lake.sock"), self,
                             DOOR_PATIENCE_S if door_patience_s is None else float(door_patience_s))
        for ln in eng.at_open:
            print("the lake: " + ln, file=sys.stderr)
        return {"at_ms": self.at_ms, "out": len(eng.out())}

    def save(self, **_):
        import keep, world
        eng = self.need()
        with eng.cond:
            try:
                eng.keep_water()                                # the tarn's and the Flight's own files agree with what is about to be written
                if eng.cove:
                    eng.cove.save()
            except Exception as e:                              # noqa: BLE001
                print(f"the lake's own files were not all written before the checkpoint: {type(e).__name__}: {e}", file=sys.stderr)
            # the ground is the world's, not the lake's moving state: the checkpoint holds the lake's own place, as every fresh
            # Engine has it, and the world's is handed again at the first step after a load
            air = eng.w.air
            place, air.place = air.place, world.PLACE
            try:
                doc, _left = keep.dump(eng)
            finally:
                air.place = place
            self.shelf()
            files = {}
            for fn in KEPT_FILES:                               # as they stand this instant, after keep_water and the cove's own save above
                try:
                    with open(os.path.join(eng.run, fn)) as f:
                        files[fn] = f.read()
                except (OSError, UnicodeDecodeError):
                    pass                                        # not made yet, or not this user's to read: the checkpoint does not hold it
        checkpoint = {"v": 1, "what": "the lake's kernel, checkpointed (kernel.py)", "at_ms": self.at_ms, "moving": self.moving,
                      "applied": list(self.applied.items()), "lake": doc, "files": files, "tarn_told": self.tarn_told,
                      # a lake saved before any hour was told is still owed the settling of its blind spin (sun): a restored worker kept
                      # all three thermals where an unbroken one dropped them
                      "spun_blind": bool(getattr(self, "spun_blind", False))}
        return {"checkpoint": checkpoint, "at_ms": self.at_ms}

    @staticmethod
    def put_back(run_dir, files, at_ms):
        """The lake's own files as the checkpoint holds them, written into run_dir before the lake is made. A file on disk that
        differs is replaced by the checkpoint's; one the checkpoint does not hold (made after it was taken) is moved aside
        into .uncommitted, never deleted. A file this user may not write stays as it lies, and the log says so."""
        try:
            os.makedirs(run_dir, exist_ok=True)                 # a cold restore: the folder is not there until the lake is made
        except OSError as e:
            raise Refuse(f"the run folder {run_dir} could not be made, so the checkpoint's files cannot be put back: {e}")
        for fn in KEPT_FILES:
            path = os.path.join(run_dir, fn)
            want = files.get(fn)
            try:
                with open(path) as f:
                    have = f.read()
            except FileNotFoundError:
                have = None
            except (OSError, UnicodeDecodeError) as e:
                if want is None:                                # not the checkpoint's, and not this user's to read (the Round's, under another user): left alone
                    print(f"the lake: {fn} could not be read ({type(e).__name__}); it stays as it lies", file=sys.stderr)
                    continue
                have = False                                    # the checkpoint holds it: whatever lies there is replaced, or the load is refused
            if want == have or not isinstance(want, (str, type(None))):
                continue
            try:
                if want is None:
                    aside = os.path.join(run_dir, ".uncommitted")
                    os.makedirs(aside, exist_ok=True)
                    os.replace(path, os.path.join(aside, f"{fn}.{at_ms}"))
                    print(f"the lake: {fn} was made after the checkpoint was taken; it is kept aside in .uncommitted", file=sys.stderr)
                else:
                    # a restored file keeps the mode of the one it replaces
                    import stat as stat_mod
                    tmp = path + ".tmp"
                    with open(tmp, "w") as f:
                        f.write(want)
                    try:
                        os.chmod(tmp, stat_mod.S_IMODE(os.stat(path).st_mode))
                    except FileNotFoundError:
                        pass                                    # a cold restore: the mode a new file gets
                    os.replace(tmp, path)
                    if have:
                        print(f"the lake: {fn} was a step ahead of the checkpoint; it is put back as the checkpoint has it", file=sys.stderr)
            except OSError as e:
                # a lake made now would read a file that is not the checkpoint's: that is the fault this exists to stop, so the load is refused
                raise Refuse(f"the checkpoint's {fn} could not be put back in {run_dir} ({type(e).__name__}: {e}); not loading a lake whose files disagree with its checkpoint")

    def shelf(self, strays=False):
        """The shelf of built craft follows the checkpoint (a craft built and not yet saved was left on the
        shelf by a kill, where a fresh load found her and an older checkpoint did not). The fleets ride in the checkpoint; the
        files in run_dir/craft are their mirror, written at each save. At a load from a checkpoint, a craft's file that the
        checkpoint does not hold is moved aside into craft/.uncommitted, never deleted. A file the yard can't read stays where
        it is, as it always has. With no checkpoint the files are the lake's own shelf and are taken as they lie: that is the
        first hand-over, and the one moment a craft saved-but-not-committed could still show."""
        import re
        from craft import Craft
        folder = os.path.join(self.eng.run, "craft")
        want = {}
        for who, p in self.eng.pilots.items():
            for spec in p.fleet.values():
                slug = re.sub(r"[^a-z0-9]+", "-", str(spec["name"]).lower()).strip("-") or "craft"
                want[f"{who}.{slug}.json"] = json.dumps(spec, indent=1)
        for fn, text in want.items():
            path = os.path.join(folder, fn)
            try:
                same = open(path).read() == text
            except OSError:
                same = False
            if not same:
                with open(path + ".tmp", "w") as f:
                    f.write(text)
                os.replace(path + ".tmp", path)
        if not strays:
            return
        for fn in sorted(os.listdir(folder)):
            if not fn.endswith(".json") or fn in want:
                continue
            try:
                spec = json.load(open(os.path.join(folder, fn)))
                Craft(spec, spec["owner"])
            except Exception:                                   # noqa: BLE001   not a craft the yard can read: it stays on the shelf
                continue
            os.makedirs(os.path.join(folder, ".uncommitted"), exist_ok=True)
            os.replace(os.path.join(folder, fn), os.path.join(folder, ".uncommitted", fn))
            print(f"the lake: {fn} was on the shelf and in no checkpoint; she is kept aside in craft/.uncommitted", file=sys.stderr)

    def need(self):
        if self.eng is None:
            raise Refuse("no lake is loaded: `load` comes first")
        return self.eng

    # ---- the clock -----------------------------------------------------------------------------------------------------------------
    def working(self, levels_before):
        """Whether a lock's water is still on its way somewhere, so the lake must be stepped again though nobody is out: the
        Cut's lock while its paddles are up (it drops them itself on a level), the Flight while a paddle is up and a chamber
        is still moving. A chamber that only follows the lake's own leaning through an open gate is not work."""
        w = self.eng.w.water
        if w.lock.paddle:
            return True
        st = w.stair.st
        return any(st.get("paddles") or []) and any(abs(a - b) > 1e-6 for a, b in zip(levels_before, st["levels"]))

    def step(self, to_ms=None, hour=None, weather=None, ground=None, level=None, tarn=None, place=None, **_):
        eng = self.need()
        self.place = place
        if not isinstance(to_ms, (int, float)) or isinstance(to_ms, bool):
            raise Refuse("step needs to_ms: the world's clock, in milliseconds")
        if self.at_ms is None:
            self.at_ms = int(to_ms)                             # the first step sets the lake's clock by the world's; nothing passes
        gap = to_ms - self.at_ms
        if gap < 0:
            raise Refuse(f"a step back in time ({-gap:.0f} ms before the lake's own instant) is not taken")
        if isinstance(weather, dict):
            # the world's wind row is the lake's low wind (air.Sky.tell: a reading from outside, held until it is untold). The
            # lake's own gusts ride on it; the row's gust is not used. With no reading the lake's own rule makes the wind.
            known = weather.get("known") is True and all(isinstance(weather.get(k), (int, float)) and not isinstance(weather.get(k), bool) for k in ("from_deg", "speed_kn"))
            # A wind told by hand is lent over the row for its time (server.Engine.wind, blow): the row is kept, not told to the
            # sky, and is what the wind eases back to. (Before that the row overwrote a hand's wind at the next step.)
            eng.world_wind = [float(weather["from_deg"]) % 360.0, float(weather["speed_kn"]) * 0.514444] if known else None
            if not eng.hand and not eng.weather:
                eng.w.air.sky.tell(*(eng.world_wind or (None, None)))
        self.stands(ground, level)
        self.tarn_word(tarn)
        paused = gap > PAUSE_MS
        n = 1 if paused else int(gap // TICK_MS)
        if paused:
            self.at_ms = int(to_ms) - TICK_MS
            # nothing sails for the gap, but a wind lent by hand was lent by the host's clock (server.Engine.lapse)
            eng.lapse((gap - TICK_MS) / 1000.0 * float(getattr(eng, "rate", 1.0) or 1.0))
        for _ in range(n):
            self.at_ms += TICK_MS
            self.wall = self.at_ms / 1000.0
            if hour is not None:
                self.sun(float(hour))
            before = list(eng.w.water.stair.st["levels"])
            with eng.cond:
                eng.tick(self.wall)
            self.moving, self.ordered = self.working(before), False
        self.wall = self.at_ms / 1000.0
        if not n:
            with eng.cond:
                eng.roll_call(self.wall)
        eng.tick_wall = self.wall                               # also on a step that ticks nothing: the attention clock is the world's from the first word of it
        eng.stepped()                                           # and what a hand told since the last step is in force from here, tick or no tick
        if hour is not None:
            self.sun(float(hour))                               # also on a step that ticks nothing: the first one
        events = []
        while not eng.outq.empty():
            to, words = eng.outq.get_nowait()
            if to is not None:
                events.append({"to": to, "words": words.replace("\n" + _hint(), "")})
        doc = eng.fixes_doc(self.wall)
        import deck_view, stand
        datum, rise = self.stand.datum if self.stand else stand.DATUM, eng.w.water.rise
        return {"at_ms": self.at_ms, "out": len(eng.out()), "due_ms": self.due(), "paused": paused,
                "door": self.door.waiting() if self.door else [],
                "seq": doc["seq"], "hour": doc["hour"], "rate": doc["rate"], "fixes": doc["craft"], "works": doc["works"], "events": events,
                "decks": deck_view.decks(eng),
                "stands": {"ground": self.stand.sha256 if self.stand else None, "water": self.stand.water if self.stand else None,
                           "datum_m": datum, "level_m": round(datum + rise, 4), "rise_m": round(rise, 4)},
                "tarn": self.tarn_says(), "wind": self.wind_says(), "untaken": dict(self.untaken), "not_yet": []}

    def due(self):
        """The next instant the lake must be stepped though nobody is out or looking: the next tick while a lock's or the Flight's
        water is moving, or once after an order that came since the last one, so what it did is finished and shown; and, while a wind is lent by hand, the instant its coming round, its hold or its easing ends, so that an
        empty lake hands the wind back by the host's clock and not at the next thing a pilot happens to say."""
        eng = self.eng
        dues = [self.at_ms + TICK_MS] if self.moving or self.ordered else []
        h, wx = eng.hand, eng.weather
        end = wx["t1"] if wx else h["until"] if h and h.get("until") is not None else None
        if eng.hosted and end is not None:
            rate = float(getattr(eng, "rate", 1.0) or 1.0)
            dues.append(self.at_ms + max(TICK_MS, int(round((end - eng.w.t) / rate * 1000.0))))
        return min(dues) if dues else None

    def wind_says(self):
        """Whose the lake's low wind is this instant, for the world to read: its own row ("world"), the lake's own rule where
        the world has no reading ("lake"), or a wind told by hand and lent over the row ("hand": by whom, and either how many
        lake seconds it has left, or that it is easing back to the row)."""
        eng = self.eng
        d, s = eng.w.air.low()
        h, wx = eng.hand, eng.weather
        out = {"from_deg": round(d % 360.0, 1), "speed_kn": round(s / 0.514444, 2), "whose": "hand" if h else "world" if eng.world_wind else "lake"}
        if h:
            out["by"] = h["by"]
            if wx and wx.get("back"):
                out["easing"] = True
            elif h.get("until") is not None:
                out["left_s"] = round(max(0.0, h["until"] - eng.w.t), 1)
        return out

    def tarn_says(self):
        t = self.eng.tarn
        if t is None:
            return None
        import tarn as tarn_mod
        # as_of_s: the second the lake's own calendar last rained on it. At the hand-over the world seeds its row's clock from this,
        # so the authored rain is not laid on twice; once the world keeps the tarn it stands still
        return {"drawn_m3": round(t.d["drawn_m3"], 6), "m3": round(t.st["m3"], 6), "spare_m3": round(t.spare(), 6), "lockfuls": t.lockfuls(), "chained": bool(t.chained()),
                "told": self.tarn_told, "as_of_s": round(t.d["wall"], 3), "reserve_m3": tarn_mod.DESC["reserve_m3"], "cap_m3": tarn_mod.DESC["cap_m3"]}

    def tarn_word(self, tarn):
        """The tarn as the world's row has it (see `step`). Like the ground and the level it cannot fail a step: a word that
        cannot be taken leaves the tarn as it was and says why in `untaken`."""
        t = self.eng.tarn
        if tarn is None or t is None:
            return
        import tarn as tarn_mod
        num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float("inf")
        try:
            if not isinstance(tarn, dict):
                raise ValueError("a tarn is {volume_m3, credited_m3} or {level_m, table, credited_m3}")
            cred = tarn.get("credited_m3")
            if not num(cred):
                raise ValueError("a tarn's word needs credited_m3: how much of the lake's count of what the Flight has drawn the world's row has taken. Without it a level told twice would give a lockful twice")
            tb = None
            if isinstance(tarn.get("table"), str):
                path = tarn["table"]
                sig = os.stat(path).st_mtime_ns
                if self.tables.get(path, (None, None))[0] != sig:
                    self.tables[path] = (sig, tarn_mod.Table.read(path))
                tb = self.tables[path][1]
                # with the measured table in hand, where the sluice and the crest stand in it are the tarn's own reserve and its fill
                # (V(11.930) is 584.16 m3 on the table; taken off there, the lip gives exactly nothing)
                if tb.sluice_m is not None:
                    tarn_mod.DESC["reserve_m3"], tarn_mod.DESC["cap_m3"] = tb.volume(tb.sluice_m), tb.cap_m3
            if num(tarn.get("volume_m3")):
                vol = float(tarn["volume_m3"])                  # by itself, or with the table's path beside it for the reserve and the fill
            elif num(tarn.get("level_m")) and tb is not None:
                vol = tb.volume(float(tarn["level_m"]))
            else:
                raise ValueError("a tarn's word needs volume_m3, or level_m with the path of its table")
            # More than the crest holds is a flood standing over the dam (the level rule's own answer: 3,524 m3 at +15.076, which
            # a 2% limit here refused and so left the old low volume in place). It is taken, up to a metre
            # of head over the crest, and to the Flight it is a full tarn: what stands over the crest is the weir's, not the leat's.
            flood = tarn_mod.DESC["cap_m3"] + 1.0 * tarn_mod.DESC["surface_m2"]
            if not 0.0 <= vol <= flood:
                raise ValueError(f"a tarn of {vol:.0f} m3 is not this one: it holds {tarn_mod.DESC['cap_m3']:.0f} to its crest, and {flood:.0f} with a metre standing over it")
            owed = t.d["drawn_m3"] - float(cred)                 # drawn by the Flight and not yet taken off the world's row
            if owed < -1e-6:
                raise ValueError(f"the world says its row has taken {float(cred):.1f} m3 of draws; the lake has drawn {t.d['drawn_m3']:.1f}. A row ahead of the lake's own count is not this lake's row")
            with self.eng.cond:
                # what is drawn and not yet credited comes off BEFORE the crest caps the Flight's share: taken off after, a flood's
                # pending draw cost 138 m3 of the full tarn and the credit alone then gave 89 m3 back
                t.d["state"] = dict(t.d["state"], m3=max(0.0, min(vol - max(0.0, owed), tarn_mod.DESC["cap_m3"])))
                t.kept_by_world = tarn_mod.Tarn.kept_by_world = True      # the world rains on it and dries it from here on; the lake's own calendar stands down
                t.dirty = True
            if not self.tarn_told:
                print("the lake: the tarn is the world's row now; the lake's own rain on it has stopped", file=sys.stderr)
            self.tarn_told = True
            self.untaken.pop("tarn", None)
        except Exception as e:                                  # noqa: BLE001
            why = f"{type(e).__name__}: {e}"[:300]
            if self.untaken.get("tarn") != why:
                print("the lake: the tarn's word was not taken: " + why, file=sys.stderr)
            self.untaken["tarn"] = why

    def stands(self, ground, level):
        """Where the lake stands in the world, as this step says it: the world's ground under the lake's air, and the world's
        level for the lake's still water (stand.py). Neither can fail a step: a boat under way is not stopped for a pack half
        written. What is not taken is named in `untaken`, in words, until it is put right or taken back."""
        import stand, world
        eng = self.eng
        if ground is None:
            if self.ground_sig is not None:
                with eng.cond:
                    eng.w.air.place = world.PLACE
                self.stand, self.ground_sig = None, None
                self.untaken.pop("ground", None)
                print("the lake: no ground is handed now; its air is over its own ground again", file=sys.stderr)
        else:
            sig = self.signature(ground)
            if sig != self.ground_sig:                          # a new pack, or the same path with new files under it
                self.ground_sig = sig
                try:
                    if not isinstance(ground, dict) or not isinstance(ground.get("path"), str):
                        raise ValueError("a ground is {path, sha256?, origin?}, the path being the pack's header file")
                    origin = ground.get("origin")
                    if origin is not None and not (isinstance(origin, list) and len(origin) == 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in origin)):
                        raise ValueError("a ground's origin is [x, z]: the lake's middle in house metres")
                    st = stand.Stand(ground["path"], origin=origin, sha256=ground.get("sha256"))
                    place = st.place()
                    with eng.cond:
                        eng.w.air.place = place
                    self.stand = st
                    self.untaken.pop("ground", None)
                    f = st.found
                    print(f"the lake: its air is over the world's ground now ({st.sha256[:12]}): it is the pack's {st.water!r} at {st.datum:+.2f} m; wet or dry agrees at "
                          f"{f['wet_agree']:.1%} of spots, depth to {f['depth_median_m']:.2f} m at the middle spot and {f['depth_open_worst_m']:.2f} m at worst in open water", file=sys.stderr)
                except Exception as e:                          # noqa: BLE001   whatever is wrong with a pack, the lake sails on over the ground it had
                    self.untaken["ground"] = f"{type(e).__name__}: {e}"[:400]
                    print(f"the lake: the ground handed was not taken ({self.untaken['ground']}); its air stays over {'the pack it had' if self.stand else 'its own ground'}", file=sys.stderr)
        if level is not None:
            datum = self.stand.datum if self.stand else stand.DATUM
            if isinstance(level, (int, float)) and not isinstance(level, bool) and abs(level - datum) <= RISE_LIMIT_M:      # (a nan is never <=)
                with eng.cond:
                    eng.w.water.rise = float(level) - datum
                self.untaken.pop("level", None)
            else:
                why = f"the lake's still water is said to stand at {level!r} m; its own zero is {datum:+.2f} m, and more than {RISE_LIMIT_M} m from that its shore and works would not be true of it"
                if self.untaken.get("level") != why:
                    print("the lake: the level handed was not taken: " + why, file=sys.stderr)
                self.untaken["level"] = why

    @staticmethod
    def signature(ground):
        """What tells one handed ground from another: what the world said of it, and the two files as they lie now."""
        said = json.dumps(ground, sort_keys=True, default=str)
        path = ground.get("path") if isinstance(ground, dict) else None
        files = []
        if isinstance(path, str):
            for p in (path, path[:-5] + ".bin"):
                try:
                    s = os.stat(p)
                    files.append((s.st_mtime_ns, s.st_size))
                except OSError:
                    files.append(None)
        return said, tuple(files)

    def light_day(self):
        """The lake's day is the house's real day at the world's clock: sunrise to sunset on the house's date, in its zone (air.sun_day).
        Worked out once a date. A clock that can't be a real date (a test's small to_ms, a lake not yet stepped) is the equinox day
        the lake was made on, so nothing a lake before it set is left lit (a second load at to_ms=1000 once kept December's)."""
        import air as A
        date, at = None, self.place
        if isinstance(at, dict) and self.wall > 1e9:
            try:
                date = tuple(int(n) for n in at["date"]) + tuple(float(at[k]) for k in ("lat", "lon", "offset_h"))
            except (KeyError, TypeError, ValueError):
                date = None
        if getattr(self, "sun_date", "unset") != date:
            A.set_day(*(A.sun_day(*date) if date else (6.0, 18.0)))
            self.sun_date = date

    def sun(self, hour):
        """Light the lake by the hour it is handed: its own sun is set so that this instant is that hour, and its day is the real
        day of the world's clock, sunrise to sunset at the house (air.sun_day). The day is worked out once a
        local date; a clock that can't be a real date (a test's small to_ms) keeps the equinox day the lake was made on."""
        import world as W
        self.light_day()
        sky = self.eng.w.air.sky
        sky.hour0 = (hour - self.eng.w.t * W.DAY_RATE / 3600.0) % 24.0
        if getattr(self, "spun_blind", False):
            # A thermal needs a sun. One bred by the spin's guessed morning does not rise into a night: from Plumb in the cove one
            # night, buzzards were circling "something rising" at sun 03h39.
            self.spun_blind = False
            import air as A
            if A.sun(float(hour)) <= A.THERMAL_SUN:
                self.eng.w.air.thermals = []

    # ---- words ---------------------------------------------------------------------------------------------------------------------
    def ask(self, who, verb, args):
        eng = self.need()
        try:
            with eng.cond:
                v = eng.handle(who, verb, args, wall=self.wall)
        except Exception as e:                                  # noqa: BLE001   the lake's own refusals are answers, as on the socket
            if type(e).__name__ == "Refused":
                v = {"refused": str(e)}
            else:
                traceback.print_exc(file=sys.stderr)
                v = {"refused": f"the lake could not read that ({type(e).__name__}: {e})"}
        if "refused" in v:
            return {"words": helm.plain("the lake: " + v["refused"]), "refused": True, "answer": v}
        return {"words": helm.plain("\n".join(v.get("lines", []))), "refused": False, "answer": v}

    def order(self, order_id=None, who=None, words=None, spec=None, verb=None, args=None, **_):
        import words as W
        self.need()
        from_door = isinstance(verb, str) and isinstance(args, dict)
        if not isinstance(order_id, str) or not order_id or not isinstance(who, str) or not who or not (from_door or isinstance(words, str)):
            raise Refuse("an order needs order_id, who, and either words or the door's verb and args")
        if order_id in self.applied:
            return dict(self.applied[order_id], applied="before")
        if not from_door:
            words = helm.read(words)
            ans = self.told(words)
            if ans is not None:
                return dict(ans, applied="now")                 # said, and nothing on the lake changed: there is nothing to do twice
            try:
                verb, args = W.request(words)
            except ValueError as e:
                return {"words": f"the lake: that needs a number ({e}). `help` has the orders", "refused": True, "applied": "now"}
            if verb in ("yard", "build"):
                if not isinstance(spec, dict):
                    try:
                        rest = words.split()[1:]
                        spec = helm.design(self.eng.run, " ".join(rest)) if verb == "yard" else helm.spec_for(self.eng.run, rest)
                    except helm.No as e:
                        return {"words": "the lake: " + str(e), "refused": True, "applied": "now"}
                args = {"spec": spec}
        if verb in NOT_HERE or (not from_door and (words.split() or [""])[0].lower() == "open"):
            raise Refuse(NOT_HERE.get(verb, NOT_HERE["open"]))
        if verb not in W.VERBS and verb != "do":
            raise Refuse(f"the lake has no verb {verb!r}")
        ans = self.ask(who, verb, args)
        self.ordered = True                                     # one tick more is owed, though it may have left nobody out (due)
        self.applied[order_id] = ans
        while len(self.applied) > KEPT_ORDERS:
            self.applied.popitem(last=False)
        return dict(ans, applied="now")

    def told(self, words):
        """What needs only the lake's own words for an answer: `help`, and the yard's list. None for every other order."""
        toks = words.split()
        verb = toks[0].lower() if toks else ""
        try:
            if verb == "help":
                return {"words": helm.help_words(toks[1:]), "refused": False}
            if verb == "yard" and len(toks) == 1:
                return {"words": helm.yard_words(self.eng.run), "refused": False}
        except helm.No as e:
            return {"words": "the lake: " + str(e), "refused": True}
        return None

    def peek(self, **_):
        self.need()
        return {"door": self.door.waiting() if self.door else []}

    def reply(self, req_id=None, answer=None, **_):
        if not self.door:
            raise Refuse("no door is open: `load` with door")
        if not isinstance(req_id, str) or not isinstance(answer, dict):
            raise Refuse("a reply needs req_id and the answer to send")
        sent = self.door.reply(req_id, answer)
        return {"sent": bool(sent), "gone": sent is not True}

    def look(self, who=None, how="look", **_):
        if not isinstance(who, str) or not who:
            raise Refuse("a look needs who")
        if how not in LOOKS:
            raise Refuse(f"a look is one of {', '.join(LOOKS)}; anything else is an order")
        return self.ask(who, how, {"n": 60} if how == "log" else {})


def _hint():
    import server
    return server.HINT


def main():
    if os.name == "posix":
        os.umask(0o077)                                         # what the lake keeps is this house's alone, whatever the shell it was started from
    out = sys.stdout
    sys.stdout = sys.stderr                                     # whatever the engine prints is for a person, never the protocol
    k = Kernel()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id") if isinstance(req, dict) else None
            op = req.get("op") if isinstance(req, dict) else None
            if op not in ("load", "save", "step", "order", "look", "peek", "reply"):
                raise Refuse(f"no such request as {op!r}: load, save, step, order, look, peek, reply")
            ans = dict(getattr(k, op)(**{a: b for a, b in req.items() if a not in ("id", "op")}), id=rid, ok=True)
        except Refuse as e:
            ans = {"id": rid, "ok": False, "why": str(e)}
        except Exception as e:                                  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
            ans = {"id": rid, "ok": False, "why": f"the kernel failed on that: {type(e).__name__}: {e}"}
        out.write(json.dumps(ans, allow_nan=False) + "\n")
        out.flush()
    if k.door:
        k.door.close()


if __name__ == "__main__":
    main()
