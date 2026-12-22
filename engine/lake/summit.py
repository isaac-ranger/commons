#!/usr/bin/env python3
"""summit.py: the staircase's summit pound as a pure step. Water only: no shapes, no boat, no place yet.

The human behind this repository: "keep it simple, but have the design be capable of more complicated".
Written the way life.py is: a pure step and a JSON request on stdin, so the lake can ask whether the gates are
chained, the house can ask how much goes over the crest, and the pound's state lives in ONE place chosen later.

One water: rain on the mountain's catchment fills the pound; what it can't hold spills over its crest; every lockful a boat
works down the flight leaves it; the sun takes some off the top. Where the spill goes is the ground's to say, not this
step's. An earlier watershed sent it "to the spring the house brook starts from", which is why the key below is
named spring_m3; on the house's ground the tarn's gully falls to the lake, and the key keeps its name because
kept state carries it.

    desc   {"cap_m3", "catchment_m2", "runoff_share", "surface_m2", "evap_mm_day", "lockful_m3", "reserve_m3"}
    state  {"v": 1, "m3": water held, "days": age}
    inputs {"rain_mm": rain over the whole span, "lockfuls": lock passages asked over the span}
    out    {"spring_m3": spilled over the crest (see above for the name), "flight_m3": spent down the locks, "air_m3": evaporated}

Rain and passages are spread evenly over the span, stepped by the hour. A passage is granted only if the pound keeps
`reserve_m3` after giving a lockful; otherwise it is refused and counted (a chained gate is an outcome, not an error).
`chained` says whether a lockful could be given at the span's end. The numbers live in the caller, not here.

A year is counted in whole lockfuls (`inputs.lockfuls`); a flight being worked by hand takes its water by the second, through
`spare` (what it may have) and `draw` (what it took). flight.py is that flight; flight_check.py joins the two.

Run:  python3 -I summit.py < request.json      (one whole answer on stdout, rc 0; or nothing on stdout, rc 2)
"""
import json
import math
import sys

V = 1
SUB_DAY = 1.0 / 24.0
MAX_DAYS = 400.0
DESC_KEYS = ("cap_m3", "catchment_m2", "runoff_share", "surface_m2", "evap_mm_day", "lockful_m3", "reserve_m3")


class Bad(Exception):
    pass


def _num(x, what):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) or x < 0:
        raise Bad(f"{what} must be a finite number >= 0, not {x!r}")
    return float(x)


def check_desc(d):
    if not isinstance(d, dict) or set(d) - set(DESC_KEYS) - {"name", "note"} or not all(k in d for k in DESC_KEYS):
        raise Bad(f"a pound is described by exactly {', '.join(DESC_KEYS)} (and optional name, note)")
    for k in DESC_KEYS:
        _num(d[k], k)
    if d["runoff_share"] > 1:
        raise Bad("runoff_share is a share of the rain, 0 to 1")
    if d["lockful_m3"] <= 0 or d["cap_m3"] < d["lockful_m3"] + d["reserve_m3"]:
        raise Bad("a pound must hold at least one lockful above its reserve when full")


def fresh(d, m3=None):
    check_desc(d)
    return {"v": V, "m3": float(d["cap_m3"] if m3 is None else m3), "days": 0.0}


def chained(d, st):
    return st["m3"] - d["lockful_m3"] < d["reserve_m3"] - 1e-9


def spare(d, st):
    """Water the pound can give the flight before it is down to its reserve."""
    return max(0.0, st["m3"] - d["reserve_m3"])


def draw(d, state, m3):
    """The flight took m3 through the summit paddles (flight.py's from_pound less to_pound over one of its steps).
    Returns a new state. The flight is told the spare before it steps, so more than the spare is a broken caller."""
    check_desc(d)
    m3 = float(m3)
    if not math.isfinite(m3) or m3 > spare(d, state) + 1e-6 or state["m3"] - m3 > d["cap_m3"] + 1e-6:
        raise Bad(f"the flight can't draw {m3!r} m3: the pound's spare is {spare(d, state):.3f}")
    return {"v": V, "m3": min(d["cap_m3"], max(0.0, state["m3"] - m3)), "days": state["days"]}


def step(d, state, days, inputs=None):
    """Advance one pound by `days`. Returns (new state, outputs, spent, refused). Pure: the arguments are not changed."""
    check_desc(d)
    days = _num(days, "days")
    if days > MAX_DAYS:
        raise Bad(f"days must be 0 to {MAX_DAYS:.0f}, not {days!r}")
    st = dict(state) if state is not None else fresh(d)
    if st.get("v") != V or set(st) != {"v", "m3", "days"}:
        raise Bad("a pound's state is {'v': 1, 'm3', 'days'}")
    m3 = _num(st["m3"], "state.m3")
    if m3 > d["cap_m3"] + 1e-6:
        raise Bad("the pound holds more than its cap")
    inputs = inputs or {}
    if set(inputs) - {"rain_mm", "lockfuls"}:
        raise Bad("inputs are rain_mm and lockfuls")
    rain_mm = _num(inputs.get("rain_mm", 0.0), "rain_mm")
    asked = inputs.get("lockfuls", 0)
    if isinstance(asked, bool) or not isinstance(asked, int) or asked < 0:
        raise Bad("lockfuls is a whole number of passages")
    out = {"spring_m3": 0.0, "flight_m3": 0.0, "air_m3": 0.0}
    spent = refused = 0
    n = max(1, math.ceil(days / SUB_DAY - 1e-9)) if days > 0 else 0
    dt = days / n if n else 0.0
    rain_in = rain_mm / 1000.0 * d["catchment_m2"] * d["runoff_share"]   # m3 over the whole span
    for i in range(n):
        m3 += rain_in / n
        evap = min(m3, d["evap_mm_day"] / 1000.0 * d["surface_m2"] * dt)
        m3 -= evap
        out["air_m3"] += evap
        if m3 > d["cap_m3"]:
            out["spring_m3"] += m3 - d["cap_m3"]
            m3 = d["cap_m3"]
        due = (asked * (i + 1)) // n - (asked * i) // n    # passages falling in this hour, spread evenly
        for _ in range(due):
            if m3 - d["lockful_m3"] >= d["reserve_m3"] - 1e-9:
                m3 -= d["lockful_m3"]
                out["flight_m3"] += d["lockful_m3"]
                spent += 1
            else:
                refused += 1
    if n == 0 and asked:
        refused = asked                       # no time passes, no gate is worked
    return {"v": V, "m3": m3, "days": st["days"] + days}, out, spent, refused


def main():
    try:
        req = json.load(sys.stdin)
        if not isinstance(req, dict) or req.get("v") != V or not isinstance(req.get("pounds"), list):
            raise Bad(f"a request is {{'v': {V}, 'pounds': [...]}}")
        res = []
        for p in req["pounds"]:
            st, out, spent, refused = step(p["desc"], p.get("state"), p["days"], p.get("inputs"))
            res.append({"id": p.get("id"), "state": st, "outputs": {k: round(v, 6) for k, v in out.items()},
                        "spent": spent, "refused": refused, "chained": chained(p["desc"], st)})
        text = json.dumps({"v": V, "pounds": res}, sort_keys=True)
    except Exception as e:                    # whole or not at all
        sys.stderr.write(f"summit: {type(e).__name__}: {e}\n")
        return 2
    sys.stdout.write(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
