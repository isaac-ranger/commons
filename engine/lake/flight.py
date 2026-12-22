#!/usr/bin/env python3
"""flight.py: the staircase itself as a pure step. Water, paddles and gates only: no boat, no place, no pound of its own.

The human behind this repository: "anything can be built, as long as it's either fickle or
interesting and it shows craft"; "Try to make it only a few layers deep when you start and then add on."
This is the layer after summit.py: the five chambers that spend the pound's lockfuls. Written the way summit.py and
life.py are: a pure step and a JSON request on stdin. The host keeps the state, the clock and the pound.

A staircase: N chambers in a row up a slope, each one's top gates the next one's bottom gates. There are no pounds between
them, so the only place a chamber's water can go is the chamber below, and the only place it can come from is the one above.
Numbering, everywhere here: chambers 1 (the foot) to N (the top). Gates and their paddles 0 to N: gates 0 are the foot gates
onto the lake, gates j stand between chambers j and j+1, gates N are the summit gates onto the pound.

    desc    {"chambers", "rise_m", "length_m", "width_m", "depth_m", "paddle"}
            depth_m: water over a chamber's floor when it is at its low level. paddle: metres of level a second that a
            wound paddle moves per root-metre of head (the lake's own Lock: 0.028).
    state   {"v": 1, "t": seconds, "levels": [N], "gates": [N+1 open?], "paddles": [N+1 up?], "over": [N running over?]}
            levels are each chamber's water surface in metres above the lake's still level. Chamber i runs from its low,
            (i-1) x rise, to full, i x rise; its floor is depth_m under its low. A chamber emptied to its floor is dry.
    inputs  {"lake_m": the lake's level at the foot (the seiche; default 0), "spare_m3": what the pound can give before
            it is down to its reserve (default 0: no pound said, no water given)}
    out     {"from_pound_m3", "to_pound_m3", "from_lake_m3", "to_lake_m3", "over_m3": [N] water that went over each
            chamber's bottom gates instead of through a paddle, "through_m3": [N+1] water that went down past each set
            of gates by any way (paddle, open gates, or over the top); negative if it went up}

The rules, all of them:
  * A wound paddle with its gates shut lets water through from the higher side to the lower, faster the bigger the head,
    until the two make a level or the giver runs dry. Water is moved, never made: what one side loses the other gains.
  * Gates are mitre gates: they move only when the water each side is level (within LEVEL). Open gates make one water.
  * A chamber can't hold more than full: the rest goes over its bottom gates into the chamber below (the lake, at the foot),
    and the step says so once when it starts.
  * The pound gives only its spare. When a draw would take it below, the keeper drops the top paddles, shuts the summit
    gates and chains them; that is an outcome with a line of news, not an error.
  * The chain (`chained`, the caller's word, from summit.chained) is on the summit paddles: they can't be wound up while
    the pound can't spare a lockful. A summit gate standing on a level still opens: it costs the pound nothing.
Nothing here says how to work a boat through. Set right, a boat up costs the pound one lockful; set wrong it costs more, or
leaves her in a chamber with a hand of water under her. That is the flight's to show, and flight_check.py measures it.

Run:  python3 -I flight.py < request.json      (one whole answer on stdout, rc 0; or nothing on stdout, rc 2)
"""
import json
import math
import sys

V = 1
LEVEL = 0.02          # m: gates move when the water each side is this close (world.py Lock: head < 0.02)
SUB = 0.25            # s: the longest piece a step is cut into
MAX_DT = 3600.0
DESC_KEYS = ("chambers", "rise_m", "length_m", "width_m", "depth_m", "paddle")
SETTINGS = ("up", "down", "full", "empty")


class Bad(Exception):
    """The request is malformed: no answer at all."""


class Refused(Exception):
    """The flight says no, in words. An outcome, not an error."""


def _num(x, what, lo=0.0):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) or x < lo:
        raise Bad(f"{what} must be a finite number >= {lo:g}, not {x!r}")
    return float(x)


def check_desc(d):
    if not isinstance(d, dict) or set(d) - set(DESC_KEYS) - {"name", "note"} or not all(k in d for k in DESC_KEYS):
        raise Bad(f"a flight is described by exactly {', '.join(DESC_KEYS)} (and optional name, note)")
    n = d["chambers"]
    if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 12:
        raise Bad("chambers is a whole number, 1 to 12")
    for k in DESC_KEYS[1:]:
        if _num(d[k], k) <= 0:
            raise Bad(f"{k} must be more than 0")


def area(d):
    return d["length_m"] * d["width_m"]


def lockful(d):
    return area(d) * d["rise_m"]


def low(d, i):
    return (i - 1) * d["rise_m"]


def full(d, i):
    return i * d["rise_m"]


def floor(d, i):
    return low(d, i) - d["depth_m"]


def fresh(d, setting="up"):
    """A flight as a keeper leaves it. 'up': set for a boat from the lake (chamber 1 empty with the foot gates open, every
    chamber above it full). 'down': set for a boat from the pound (the top chamber full with the summit gates open, every
    chamber below it empty). 'full' / 'empty': every chamber so, every gate shut. All paddles down."""
    check_desc(d)
    if setting not in SETTINGS:
        raise Bad(f"a flight is set {', '.join(SETTINGS)}")
    n = d["chambers"]
    lv = [full(d, i) if setting == "full" or (setting == "up" and i > 1) or (setting == "down" and i == n) else low(d, i)
          for i in range(1, n + 1)]
    gates = [False] * (n + 1)
    if setting == "up":
        gates[0] = True
    if setting == "down":
        gates[n] = True
    return {"v": V, "t": 0.0, "levels": lv, "gates": gates, "paddles": [False] * (n + 1), "over": [False] * n}


def check_state(d, st):
    n = d["chambers"]
    if not isinstance(st, dict) or st.get("v") != V or set(st) != {"v", "t", "levels", "gates", "paddles", "over"}:
        raise Bad("a flight's state is {'v': 1, 't', 'levels', 'gates', 'paddles', 'over'}")
    _num(st["t"], "state.t")
    if not isinstance(st["levels"], list) or len(st["levels"]) != n:
        raise Bad(f"state.levels is a list of {n} levels")
    for i, x in enumerate(st["levels"], 1):
        if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) \
                or not floor(d, i) - 1e-6 <= x <= full(d, i) + 1e-6:
            raise Bad(f"chamber {i}'s level must lie between its floor {floor(d, i):g} and full {full(d, i):g}, not {x!r}")
    for k, m in (("gates", n + 1), ("paddles", n + 1), ("over", n)):
        if not isinstance(st[k], list) or len(st[k]) != m or not all(isinstance(b, bool) for b in st[k]):
            raise Bad(f"state.{k} is a list of {m} true/false")
    return st


def _copy(st):
    return {"v": V, "t": float(st["t"]), "levels": [float(x) for x in st["levels"]], "gates": list(st["gates"]),
            "paddles": list(st["paddles"]), "over": list(st["over"])}


def _lake(d, x):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) or abs(x) >= d["depth_m"]:
        raise Bad(f"lake_m is the lake's level at the foot, within {d['depth_m']:g} m of still, not {x!r}")
    return float(x)


def side(d, st, r, lake_m=0.0):
    """The water level of reservoir r: 0 the lake, 1..N a chamber, N+1 the pound (held at the top chamber's full)."""
    n = d["chambers"]
    return lake_m if r == 0 else full(d, n) if r == n + 1 else st["levels"][r - 1]


def head(d, st, j, lake_m=0.0):
    """Metres the water above gates j stands over the water below them (negative if the lower side is the higher)."""
    return side(d, st, j + 1, lake_m) - side(d, st, j, lake_m)


def depth_in(d, st, i):
    """Water over chamber i's floor: what a boat in it has to float in."""
    return st["levels"][i - 1] - floor(d, i)


def gate_name(d, j):
    n = d["chambers"]
    return "the foot gates" if j == 0 else "the summit gates" if j == n else f"the gates between chambers {j} and {j + 1}"


def _gate_no(d, j):
    if isinstance(j, bool) or not isinstance(j, int) or not 0 <= j <= d["chambers"]:
        raise Bad(f"gates and paddles are numbered 0 (the foot) to {d['chambers']} (the summit), not {j!r}")
    return j


def set_paddle(d, state, j, up, chained=False):
    """Wind the paddles at gates j up, or drop them. Returns a new state. Refused in words when the summit is chained."""
    check_desc(d)
    st = _copy(check_state(d, state))
    j = _gate_no(d, j)
    if up and j == d["chambers"] and chained:
        raise Refused("the summit paddles are chained: the pound can't spare a lockful. Rain will open them")
    st["paddles"][j] = bool(up)
    return st


def set_gate(d, state, j, want_open, lake_m=0.0, in_gateway=False):
    """Push gates j open, or pull them shut. Returns a new state. Refused in words when water leans on them, or when a
    boat lies in the gateway (the caller's to know)."""
    check_desc(d)
    st = _copy(check_state(d, state))
    j = _gate_no(d, j)
    if want_open and not st["gates"][j]:
        h = head(d, st, j, _lake(d, lake_m))
        if abs(h) >= LEVEL:
            lean = f"{abs(h):.1f} m" if abs(h) >= 0.1 else f"{abs(h) * 100:.0f} cm"
            raise Refused(f"{gate_name(d, j)} won't move: {lean} of water leans on them. Gates open on a level"
                          + ("" if abs(h) >= 0.1 else ": a moment with their paddles up makes it"))
    if not want_open and st["gates"][j] and in_gateway:
        raise Refused(f"a boat lies in the gateway: {gate_name(d, j)} can't close on her")
    st["gates"][j] = bool(want_open)
    return st


def step(d, state, dt, inputs=None):
    """Advance one flight by dt seconds. Returns (new state, outputs, news). Pure: the arguments are not changed."""
    check_desc(d)
    st = _copy(check_state(d, state))
    dt = _num(dt, "dt")
    if dt > MAX_DT:
        raise Bad(f"dt must be 0 to {MAX_DT:.0f} s, not {dt!r}")
    inputs = inputs or {}
    if not isinstance(inputs, dict) or set(inputs) - {"lake_m", "spare_m3"}:
        raise Bad("inputs are lake_m and spare_m3")
    lake = _lake(d, inputs.get("lake_m", 0.0))
    spare = _num(inputs.get("spare_m3", 0.0), "spare_m3")
    n, a, k = d["chambers"], area(d), d["paddle"]
    lv, gates, paddles = st["levels"], st["gates"], st["paddles"]
    out = {"from_pound_m3": 0.0, "to_pound_m3": 0.0, "from_lake_m3": 0.0, "to_lake_m3": 0.0, "over_m3": [0.0] * n,
           "through_m3": [0.0] * (n + 1)}
    news = []
    was_level = [abs(head(d, st, j, lake)) < LEVEL for j in range(n + 1)]
    kept = [False]

    def give(r, vol):
        """Add vol m3 to reservoir r (take, if vol is negative)."""
        nonlocal spare
        if r == 0:
            out["to_lake_m3" if vol > 0 else "from_lake_m3"] += abs(vol)
        elif r == n + 1:
            out["to_pound_m3" if vol > 0 else "from_pound_m3"] += abs(vol)
            spare += vol
        else:
            lv[r - 1] += vol / a

    def pair(j, h):
        """Water between the two sides of gates j: through a wound paddle for h seconds, or (h None) through open gates."""
        hd = head(d, st, j, lake)
        if abs(hd) < 1e-12:
            return
        donor, taker = (j + 1, j) if hd > 0 else (j, j + 1)
        hd = abs(hd)
        cap = a * hd / 2 if (j >= 1 and j + 1 <= n) else a * hd      # two chambers meet in the middle; a lake or pound doesn't move
        if 1 <= donor <= n:
            cap = min(cap, a * (lv[donor - 1] - floor(d, donor)))    # a chamber gives only down to its floor
        want = cap if (h is None or hd < LEVEL) else min(cap, k * a * math.sqrt(hd) * h)
        if donor == n + 1 and want > spare + 1e-9:
            want, kept[0] = max(0.0, spare), True
        if want > 0:
            give(donor, -want)
            give(taker, want)
            out["through_m3"][j] += want if donor == j + 1 else -want

    pieces = max(1, math.ceil(dt / SUB - 1e-9)) if dt > 0 else 0
    h = dt / pieces if pieces else 0.0
    for _ in range(pieces):
        for j in range(n, -1, -1):
            if paddles[j] and not gates[j]:
                pair(j, h)
        for _again in (0, 1):
            for j in range(n, -1, -1):
                if gates[j]:
                    pair(j, None)
        for i in range(n, 0, -1):
            extra = lv[i - 1] - full(d, i)
            if extra > 1e-12:
                lv[i - 1] = full(d, i)
                out["over_m3"][i - 1] += a * extra
                out["through_m3"][i - 1] += a * extra
                give(i - 1, a * extra)
        if kept[0] and (paddles[n] or gates[n]):
            paddles[n] = gates[n] = False
            news.append("the pound is down to its reserve: the keeper drops the summit paddles, shuts the gates and chains them")
    st["t"] += dt
    for i in range(1, n + 1):
        running = out["over_m3"][i - 1] > 1e-9
        if running and not st["over"][i - 1]:
            news.append(f"chamber {i} is full and water is still coming: it goes over the bottom gates into "
                        + ("the lake" if i == 1 else f"chamber {i - 1}"))
        if pieces:
            st["over"][i - 1] = running
    for j in range(n + 1):
        if paddles[j] and not gates[j] and not was_level[j] and abs(head(d, st, j, lake)) < LEVEL:
            below = "the lake" if j == 0 else f"chamber {j}"
            above = "the pound" if j == n else f"chamber {j + 1}"
            news.append(f"{below} makes a level with {above}: {gate_name(d, j)} will move now")
    return st, out, news


def words(d, st, lake_m=0.0, chained=False):
    """The flight in rows, the summit first, for a board at the foot."""
    n = d["chambers"]
    rows = []
    for j in range(n, -1, -1):
        g = "open" if st["gates"][j] else "shut"
        p = "paddles up" if st["paddles"][j] else "paddles down"
        tail = " · CHAINED: the pound can't spare a lockful" if j == n and chained else ""
        rows.append(f"{gate_name(d, j)}: {g}, {p}{tail}")
        if j >= 1:
            x, dp = st["levels"][j - 1], depth_in(d, st, j)
            how = "full" if full(d, j) - x < LEVEL else "empty" if abs(x - low(d, j)) < LEVEL else \
                "dry" if dp < 0.01 else f"{full(d, j) - x:.1f} m short of full"
            rows.append(f"  chamber {j}: {how} · {dp:.1f} m of water in it")
    return rows


def main():
    try:
        req = json.load(sys.stdin)
        if not isinstance(req, dict) or req.get("v") != V or not isinstance(req.get("flights"), list):
            raise Bad(f"a request is {{'v': {V}, 'flights': [...]}}")
        res = []
        for f in req["flights"]:
            d, st, inputs = f["desc"], f.get("state"), f.get("inputs") or {}
            st = fresh(d) if st is None else st
            lake_m, said = inputs.get("lake_m", 0.0), []
            for act in f.get("do") or []:
                try:
                    if set(act) == {"paddle", "up"}:
                        st = set_paddle(d, st, act["paddle"], act["up"] is True, chained=f.get("chained") is True)
                    elif {"gate", "open"} <= set(act) <= {"gate", "open", "in_gateway"}:
                        st = set_gate(d, st, act["gate"], act["open"] is True, lake_m, in_gateway=act.get("in_gateway") is True)
                    else:
                        raise Bad("an act is {'paddle': j, 'up': true|false} or {'gate': j, 'open': true|false, 'in_gateway'?: true}")
                    said.append(None)
                except Refused as e:
                    said.append(str(e))
            st, out, news = step(d, st, f["dt"], inputs)
            out = {k_: ([round(x, 6) for x in v_] if isinstance(v_, list) else round(v_, 6)) for k_, v_ in out.items()}
            res.append({"id": f.get("id"), "state": st, "outputs": out, "news": news, "refused": said,
                        "depths": [round(depth_in(d, st, i), 6) for i in range(1, d["chambers"] + 1)]})
        text = json.dumps({"v": V, "flights": res}, sort_keys=True)
    except Exception as e:                    # whole or not at all
        sys.stderr.write(f"flight: {type(e).__name__}: {e}\n")
        return 2
    sys.stdout.write(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
