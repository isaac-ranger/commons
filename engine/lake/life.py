#!/usr/bin/env python3
"""life.py: the calendar step of a habitat's life. One set of rules for the lake's cove, the house's garden and its brook.

The human behind this repository: "I'd like the life system created for the lake to resemble the system around the house.
Same engine, basic rules, etc. So we can put life where it should be. I just don't want deer in the house ;)"

In short:
  - PURE. `step(desc, state, days, ...)` is handed a description, a state and a span of our calendar, and hands back a new
    state. It reads no clock, opens no file, and never changes what it was given. The host keeps the state and the clock
    in its own transaction. Whole answer or none: any fault raises, nothing partial is returned.
  - THREE KINDS. A *store* (something eaten or sheltered in: grown in place, or supplied from outside and ripening before
    it is food). A *band* (a population: it eats, gains when fed and wanes when not, and can be gone). An
    *individual* (one animal with a hunger that a meal resets).
  - A LOOP, NOT A LADDER. Every kind may *give* as well as need: to a store in the same habitat, or
    out along a named edge to another habitat. The host passes what crosses an edge. The house interior has no edge.
  - NO TOPPED-UP FLOORS. Food comes out of real stock. A refuge is a share of something that can itself shrink. A band that
    falls below its `gone_below` is gone, and the log says why. (The cove had a floor that refilled faster than anything
    could eat it.)
  - BALANCE IS A CHECK THAT CAN FAIL. `season` runs a habitat alone and says who is still present.
    `twin` breaks it on purpose; a break that changes nothing else shows a link that was never a link.

Only the slow life is here: growth, feeding, hunger, numbers. Fright, swimming and what a body is told stay with each host.

As a command (about 30 ms a round trip at the house's bridge): JSON on stdin, JSON on stdout, exit 0; or a
message on stderr, nothing on stdout, exit 2.
    {"v": 1, "habitats": [{"id": "...", "desc": {...}, "state": {...} or null, "days": 0.25, "inputs": {"leaves": 3.0},
                           "room": 1.0, "light": 1.0, "period": "summer"}, ...]}
 -> {"v": 1, "habitats": [{"id": "...", "state": {...}, "outputs": {"hatch": 0.4}, "log": [[day, what, why], ...]}, ...]}
"""
import copy
import json
import math
import sys

V = 1
SUB_DAY = 1.0 / 24.0                # the longest substep: an hour of our calendar
MAX_DAYS = 400.0                    # one call accounts at most this much (a host that was away longer says so itself)


class Bad(Exception):
    """The description or the state does not make sense. Nothing is returned."""


def fresh(desc):
    """The state a habitat starts from, by its description."""
    kinds = {}
    for name, k in desc["kinds"].items():
        if k["is"] == "store":
            kinds[name] = {"amount": float(k.get("start", 0.0)), "unripe": float(k.get("start_unripe", 0.0))}
        elif k["is"] == "band":
            kinds[name] = {"n": float(k.get("start", 0.0)), "fed": 1.0, "gone": False}
        elif k["is"] == "individual":
            kinds[name] = {"alive": True, "hunger": float(k.get("start_hunger", 0.0)), "meals": 0, "unfed_days": 0.0}
        else:
            raise Bad(f"{name}: a kind is a store, a band or an individual, not {k['is']!r}")
    return {"v": V, "days": 0.0, "kinds": kinds}


def order(desc):
    """The order kinds are worked in: from the bottom of the chain up, then by name. It must not depend on the order the
    description's keys happen to arrive in (a request sorted on its way across the bridge gave different
    snails in the fourth decimal, because the roach ate before or after the snails grew)."""
    kinds, depth = desc["kinds"], {}

    def d(name, seen=()):
        if name in depth:
            return depth[name]
        if name not in kinds:
            raise Bad(f"{name!r} is eaten or lived on here but is not a kind of this habitat")
        if name in seen:
            raise Bad(f"{' eats '.join(seen + (name,))}: a ring of eaters has no bottom to start from")
        k = kinds[name]
        foods = [e["of"] for e in (k.get("eats", ()) if k["is"] == "band" else [k["eats"]] if k["is"] == "individual" else ())]
        if k.get("carried_by"):
            foods.append(k["carried_by"]["of"])
        depth[name] = 0 if k["is"] == "store" else 1 + max([d(f, seen + (name,)) for f in foods], default=0)
        return depth[name]

    return sorted(kinds, key=lambda n: ({"store": 0, "band": 1, "individual": 2}[kinds[n]["is"]], d(n), n))


def _cap(k, room):
    return k["cap"] * room if "cap" in k else None


def _stock(desc, st, name):
    """How much of a kind there is to eat or to shelter in: a store's ripe amount, a band's number."""
    k, s = desc["kinds"][name], st["kinds"][name]
    return s["amount"] if k["is"] == "store" else (0.0 if s.get("gone") else s["n"]) if k["is"] == "band" else (1.0 if s["alive"] else 0.0)


def _take(desc, st, name, amount):
    s = st["kinds"][name]
    if desc["kinds"][name]["is"] == "store":
        s["amount"] = max(0.0, s["amount"] - amount)
    else:
        s["n"] = max(0.0, s["n"] - amount)


def _refuge(desc, st, eat, room):
    """The part of a food an eater cannot reach. A share of the food's cap, scaled by how much cover there is: when the
    cover shrinks, so does the refuge. Never a constant that tops itself up."""
    r = eat.get("refuge")
    if not r:
        return 0.0
    food = desc["kinds"][eat["of"]]
    base = r["share"] * (_cap(food, room) or _stock(desc, st, eat["of"]))
    if "of_cover" in r:
        cover = desc["kinds"][r["of_cover"]]
        base *= min(1.0, _stock(desc, st, r["of_cover"]) / max(1e-9, _cap(cover, room) or 1.0))
    return base


def _give(desc, st, out, gift, amount):
    """A gift goes to a store in this habitat, or out along a named edge for the host to pass on."""
    if amount <= 0:
        return
    to = gift["to"]
    if to.startswith("edge:"):
        out[to[5:]] = out.get(to[5:], 0.0) + amount
    elif to in st["kinds"] and desc["kinds"][to]["is"] == "store":
        st["kinds"][to]["unripe" if desc["kinds"][to].get("ripens_day") and gift.get("unripe", True) else "amount"] += amount
    else:
        raise Bad(f"a gift goes to a store here or to 'edge:<name>', not {to!r}")


def check_gives(desc):
    """A gift says what it is paid from, and one intake is not spent twice (a band that gave
    per head per day gave when it had eaten nothing, and scaling by `fed` only gates a gift: a large rate, or two
    recipients, still spends one meal twice). Three ways to back a gift, checked before anything is stepped:
      {"to": ..., "of": <a kind this band eats>, "of_eaten": share}   a share of what it really took of that food this step,
                                                                       in that food's units; the shares of one food sum to <= 1
      {"to": ..., "of_body": share_a_day}                              the share of the band that leaves each day: it shrinks by
                                                                       what it gives. All body gifts draw on one body, pro rata
                                                                       when they ask for more than there is, and a head that
                                                                       left is not also paid out through `dead_to`
      (an outside source is a store's `supplied_by`: an input, never a gift)
    `worth` (default 1) turns the amount into the receiver's units; the budget is kept in the source's units, before it.
    What is NOT promised: a band is heads, not matter, so its growth is not charged against what it ate."""
    for name, k in desc["kinds"].items():
        gifts = k.get("gives", ())
        if not gifts:
            continue
        if k["is"] != "band":
            raise Bad(f"{name}: only a band gives; a store loses (`loses_to`) and an individual's leavings are not modelled")
        eaten, spent = {e["of"] for e in k.get("eats", ())}, {}
        for g in gifts:
            to = g.get("to")
            backing = [f for f in ("of_eaten", "of_body") if f in g]
            if len(backing) != 1 or "each_day" in g:
                raise Bad(f"{name}: its gift to {to!r} does not say what it is paid from. Write `of` + `of_eaten` (a share of "
                          f"what it really ate of one food), or `of_body` (the share of the band that leaves each day). An outside source "
                          f"is a store's `supplied_by`, not a gift. A bare per-head `each_day` is matter from nowhere")
            for f in ("worth",) + tuple(backing):
                v = g.get(f, 1.0)
                if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
                    raise Bad(f"{name}: a gift's `{f}` is a finite number, zero or more, not {v!r}")
            if "of_eaten" in g:
                if g.get("of") not in eaten:
                    raise Bad(f"{name}: its gift to {to!r} is a share of {g.get('of')!r}, which it does not eat")
                if g["of_eaten"] > 1.0:
                    raise Bad(f"{name}: a share of what was eaten is 0 to 1, not {g['of_eaten']!r}")
                spent[g["of"]] = spent.get(g["of"], 0.0) + g["of_eaten"]
        for src, tot in sorted(spent.items()):
            if tot > 1.0 + 1e-9:
                raise Bad(f"{name}: its gifts spend {tot:.3g} of what it eats of {src}; the shares of one food cannot pass 1")


def check_meals(desc, period):
    """An individual's `meal_days` is one number, or a map from the host's period names to numbers (a pike that eats every
    2.75 days in summer and every 25 in winter: Diana 1979, once used all year as if summer never ended). The core
    never works out the period and reads no clock: the HOST names it for the span, from its own calendar, and cuts its
    own spans at a boundary. With a map there is no default period: a missing or unknown name is refused."""
    if period is not None and not isinstance(period, str):
        raise Bad(f"a period is a name the host gives, not {period!r}")
    for name, k in desc["kinds"].items():
        if k["is"] != "individual":
            continue
        md = k["eats"].get("meal_days")
        table = md if isinstance(md, dict) else {"": md}
        if not table:
            raise Bad(f"{name}: `meal_days` names no period")
        for per, v in table.items():
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0:
                raise Bad(f"{name}: days between meals{' in ' + per if per else ''} is a finite number above zero, not {v!r}")
        if isinstance(md, dict) and period not in md:
            raise Bad(f"{name}: its meals are by period ({', '.join(sorted(md))}) and the host named "
                      f"{'none' if period is None else repr(period)} for this span")


def step(desc, state, days, inputs=None, room=1.0, light=1.0, period=None):
    """Advance one habitat by `days` of our calendar. Returns (new state, outputs, log). Pure: the arguments are not changed.
    `inputs` is what arrived along each named edge over the whole span. `room` is how much of the habitat there is just
    now (a rain-fed brook dries back). `light` is the span's light RELATIVE to the habitat's ordinary light: 1.0 is ordinary, and a host normalizes before it hands
    one in (a raw daily mean such as the lake's 0.32 is not a relative light). `period`
    is the host's name for where this span falls in its year (check_meals); a habitat with no period map ignores it."""
    if not (0.0 <= days <= MAX_DAYS):
        raise Bad(f"days must be 0 to {MAX_DAYS:.0f}, not {days!r}")
    if room < 0 or light < 0:
        raise Bad("room and light cannot be negative")
    st = copy.deepcopy(state) if state else fresh(desc)
    if st.get("v") != V or set(st["kinds"]) != set(desc["kinds"]):
        raise Bad("the state does not belong to this description (version or kinds differ)")
    check_gives(desc)
    check_meals(desc, period)
    inputs, out, log = dict(inputs or {}), {}, []
    known = {k["supplied_by"] for k in desc["kinds"].values() if k.get("supplied_by")}
    if set(inputs) - known:
        raise Bad(f"nothing here is supplied by {sorted(set(inputs) - known)}")
    n = max(1, int(days / SUB_DAY + 0.999999)) if days > 0 else 0
    dt = days / n if n else 0.0
    names = order(desc)
    for _ in range(n):
        t = st["days"]
        # 1. stores: supply arrives, the unripe ripens, what grows in place grows, some is lost
        for name in names:
            k = desc["kinds"][name]
            if k["is"] != "store":
                continue
            s = st["kinds"][name]
            if k.get("supplied_by") and days > 0:
                s["unripe" if k.get("ripens_day") else "amount"] += inputs.get(k["supplied_by"], 0.0) * dt / days
            if k.get("ripens_day"):
                ripe = s["unripe"] * min(1.0, k["ripens_day"] * dt)
                s["unripe"] -= ripe
                s["amount"] += ripe
            cap = _cap(k, room)
            if k.get("grows_day") and cap:
                s["amount"] += k["grows_day"] * (light if k.get("by_light") else 1.0) * s["amount"] * (1.0 - s["amount"] / cap) * dt
            if k.get("loses_day"):
                lost = s["amount"] * min(1.0, k["loses_day"] * dt)
                s["amount"] -= lost
                if k.get("loses_to"):
                    _give(desc, st, out, {"to": k["loses_to"]}, lost)
            if cap is not None:
                s["amount"] = min(s["amount"], cap)
            s["amount"] = max(0.0, s["amount"])
        # 2. bands: each eats from real stock, gains when fed and wanes when not, and gives
        for name in names:
            k = desc["kinds"][name]
            if k["is"] != "band":
                continue
            s = st["kinds"][name]
            if s["gone"]:
                continue
            before = s["n"]
            fed, ate = 1.0, {}
            for eat in k.get("eats", ()):
                want = s["n"] * eat["each_day"] * dt
                got = min(want, max(0.0, _stock(desc, st, eat["of"]) - _refuge(desc, st, eat, room)))
                _take(desc, st, eat["of"], got)
                ate[eat["of"]] = ate.get(eat["of"], 0.0) + got
                fed = min(fed, got / want if want > 0 else 1.0)
            if k.get("carried_by"):                 # a band that lives on a store without using it up: the store sets how many it can be
                cb = k["carried_by"]
                cap = cb["per"] * _stock(desc, st, cb["of"])
            else:
                cap = _cap(k, room)
            keep = k.get("keep", 0.5)
            if fed >= keep:
                grow = k.get("gain_day", 0.0) * (fed - keep) / max(1e-9, 1.0 - keep)
                if cap is not None:
                    grow *= (1.0 - s["n"] / cap) if cap > 0 else -1.0
                s["n"] += s["n"] * grow * dt
            else:
                s["n"] -= s["n"] * k.get("loss_day", k.get("gain_day", 0.0)) * (keep - fed) / max(1e-9, keep) * dt
            s["n"] = max(0.0, s["n"])
            s["fed"] = fed
            died = max(0.0, before - s["n"])                # counted before anything leaves: a head that left did not die here
            body = s["n"]                                   # one body for every body-paid gift, shared pro rata when short
            asked = sum(body * g["of_body"] * dt for g in k.get("gives", ()) if "of_body" in g)
            scale = min(1.0, body / asked) if asked > 0 else 0.0
            left = 0.0
            for gift in k.get("gives", ()):                 # every gift is paid from something real (check_gives)
                if "of_eaten" in gift:
                    amount = ate.get(gift["of"], 0.0) * gift["of_eaten"]
                else:
                    amount = body * gift["of_body"] * dt * scale
                    s["n"] = max(0.0, s["n"] - amount)
                    left += amount
                _give(desc, st, out, gift, amount * gift.get("worth", 1.0))
            if k.get("dead_to") and died > 0:
                _give(desc, st, out, {"to": k["dead_to"]}, died * k.get("dead_each", 1.0))
            if s["n"] < k.get("gone_below", 1e-6):
                s["n"], s["gone"] = 0.0, True
                # the cause is what took it under: a band that was still a band before its heads left has LEFT
                # (24 heads all exported in one substep were logged as "eaten or crowded out")
                cause = ("left: its heads went out as gifts" if left > 0 and body >= k.get("gone_below", 1e-6)
                         else "unfed" if fed < keep else "eaten or crowded out")
                log.append([round(t, 3), f"the {name} are gone", cause])
        # 3. individuals: hunger rises on the calendar; a meal comes out of real stock, once, in the same event
        for name in names:
            k = desc["kinds"][name]
            if k["is"] != "individual":
                continue
            s = st["kinds"][name]
            if not s["alive"]:
                continue
            eat = k["eats"]
            s["hunger"] += dt / (eat["meal_days"][period] if isinstance(eat["meal_days"], dict) else eat["meal_days"])
            while s["hunger"] >= 1.0 and _stock(desc, st, eat["of"]) - _refuge(desc, st, eat, room) >= eat.get("takes", 1.0):
                _take(desc, st, eat["of"], eat.get("takes", 1.0))
                s["hunger"] -= 1.0
                s["meals"] += 1
            s["unfed_days"] = s["unfed_days"] + dt if s["hunger"] >= 1.0 else 0.0
            if s["unfed_days"] > k.get("starves_days", 1e9):
                s["alive"] = False
                log.append([round(t, 3), f"the {name} is dead", f"nothing to eat for {s['unfed_days']:.0f} days"])
                if k.get("dead_to"):
                    _give(desc, st, out, {"to": k["dead_to"]}, k.get("dead_each", 1.0))
        st["days"] = t + dt
    return st, out, log


def present(desc, st):
    """Who is still there. A store with almost nothing left is not there."""
    got = {}
    for name, k in desc["kinds"].items():
        s = st["kinds"][name]
        got[name] = (s["amount"] + s["unripe"] > k.get("gone_below", 1e-3)) if k["is"] == "store" else (not s["gone"]) if k["is"] == "band" else s["alive"]
    return got


def amounts(desc, st):
    return {name: (round(s["amount"], 4) if desc["kinds"][name]["is"] == "store" else round(s["n"], 3) if desc["kinds"][name]["is"] == "band" else
                   (s["meals"] if s["alive"] else -1)) for name, s in st["kinds"].items()}


def pulse(kind, total, from_day, to_day, year=365.0):
    """A supply that comes in part of the year: `total` of `kind` spread evenly over the days from `from_day` up to `to_day`
    of every year, and none on the other days. For `season(supply=...)`. ("`season` takes only an even daily
    supply, so it can't run an autumn pulse".)"""
    def per_day(day):
        return {kind: total / (to_day - from_day) if from_day <= day % year < to_day else 0.0}
    return per_day


def calendar(spans, year=365.0):
    """A host's year as data, for the season check: `spans` is [(name, from_day, to_day), ...] in days of the year, a span
    running from `from_day` up to but not including `to_day`, and wrapping the year's end when to_day < from_day. Returns
    the function of the day that `season(period_of=...)` takes. A day that falls in no span is refused, never guessed."""
    def period_of(day):
        d = day % year
        for name, a, b in spans:
            if (a <= d < b) if a <= b else (d >= a or d < b):
                return name
        raise Bad(f"day {d:g} of the year falls in none of the periods {[n for n, _, _ in spans]}")
    return period_of


def season(desc, days=90.0, state=None, inputs_day=None, room=1.0, light=1.0, every=30.0, supply=None, period_of=None):
    """Run a habitat alone for a season and say who is still present ("run its catch-up for a season with nobody
    there and read where it settles. Still alive with every kind present is a pass."). Returns a report.
    What arrives from outside is `inputs_day` (the same every day) or `supply`, a function of the day (counted from the
    season's first day) giving that day's arrivals; `pulse` makes one. A span's arrivals are summed day by day and handed
    to the step, which spreads them over the span: so a pulse is as sharp as `every` lets it be.
    `period_of` is a function of the day giving the host's period name (`calendar` makes one). With it the season is
    stepped a day at a time, so a boundary is never smeared across a span; the series is still read every `every` days."""
    st, log, series, t = state or fresh(desc), [], [], 0.0
    series.append([0.0, amounts(desc, st)])
    while t < days - 1e-9:
        span = min(every, days - t)
        if supply is None:
            came = {k: v * span for k, v in (inputs_day or {}).items()}
        else:
            came, d = {}, t
            while d < t + span - 1e-9:
                part = min(1.0, t + span - d)
                for k, v in supply(d).items():
                    came[k] = came.get(k, 0.0) + v * part
                d += part
        if period_of is None:
            st, _, lg = step(desc, st, span, came, room, light)
            log += lg                               # a log line's day is the habitat's own age, already whole
        else:
            d = t
            while d < t + span - 1e-9:
                part = min(1.0, t + span - d)
                day = ({k: v * part for k, v in (inputs_day or {}).items()} if supply is None
                       else {k: v * part for k, v in supply(d).items()})
                st, _, lg = step(desc, st, part, day, room, light, period_of(d))
                log += lg
                d += part
        t += span
        series.append([round(t, 3), amounts(desc, st)])
    here = present(desc, st)
    return {"days": days, "pass": all(here.values()), "present": here, "end": amounts(desc, st), "series": series, "log": log}


def twin(desc, remove=None, double=None):
    """The same habitat, broken on purpose ("If the check passes the broken one too, it's a greeting, not a
    check."). `remove` takes a kind out at the start; `double` makes an individual eat twice as often or a band start
    at twice its number."""
    d = copy.deepcopy(desc)
    if remove:
        k = d["kinds"][remove]
        if k["is"] == "store":
            k["start"], k["start_unripe"], k["grows_day"] = 0.0, 0.0, 0.0
            k.pop("supplied_by", None)
        elif k["is"] == "band":
            k["start"], k["gain_day"] = 0.0, 0.0
        else:
            k["eats"] = dict(k["eats"], meal_days=1e9)
    if double:
        k = d["kinds"][double]
        if k["is"] == "individual":
            md = k["eats"]["meal_days"]             # every period's interval is halved, not only the one being stood in
            k["eats"] = dict(k["eats"], meal_days={per: v / 2.0 for per, v in md.items()} if isinstance(md, dict) else md / 2.0)
        else:
            k["start"] = k.get("start", 0.0) * 2.0
    return d


SMALL = 0.05        # a difference is weighed against the sound amount that day, but never against less than this share of the
                    # kind's largest sound amount: a store passing through nothing would make any difference look vast   GUESS


def gaps(sound, broken, changed):
    """Where in the season the broken twin stood furthest from the sound one, for each kind other than the one changed:
    {name: [day, sound amount, broken amount, the difference as a share of the sound amount]}. Both seasons must have been
    run with the same `days` and `every`."""
    out = {}
    for name in sound["end"]:
        if name == changed:
            continue
        floor = max(SMALL * max(abs(row[1][name]) for row in sound["series"]), 1e-9)
        worst = None
        for (t, a), (_, b) in zip(sound["series"], broken["series"]):
            g = abs(b[name] - a[name]) / max(abs(a[name]), floor)
            if worst is None or g > worst[3]:
                worst = [t, a[name], b[name], round(g, 4)]
        out[name] = worst
    return out


def bites(sound, broken, changed, margin=0.10, when="end"):
    """Does the break show anywhere else? The kinds other than the one changed that differ from the sound season by more
    than `margin`, or that are gone. Empty means the changed kind was never a link. `when="end"` reads the season's last
    day only; `when="any"` reads every row of the series, because a kind can matter in the middle of a season and be
    forgotten by its end (in the brook, with the leaves' conditioning lag removed and an even supply the year
    ends the same, since the unripe pile only fills until it ripens as fast as leaves arrive; `gaps` says which day).
    Read this way a season's first rows count too: a habitat started fresh shows its start-up there, so hand `season` a
    settled `state` if the start is not what is being asked about."""
    far = gaps(sound, broken, changed) if when == "any" else {}
    out = []
    for name, a in sound["end"].items():
        b = broken["end"][name]
        if name != changed and (broken["present"][name] != sound["present"][name] or abs(b - a) > margin * max(abs(a), 1e-9)
                                or (when == "any" and far[name][3] > margin)):
            out.append(name)
    return out


def main():
    try:
        req = json.load(sys.stdin)
        if req.get("v") != V or not isinstance(req.get("habitats"), list):
            raise Bad(f"a request is {{'v': {V}, 'habitats': [...]}}")
        res = []
        for h in req["habitats"]:
            st, out, log = step(h["desc"], h.get("state"), float(h["days"]), h.get("inputs"), float(h.get("room", 1.0)), float(h.get("light", 1.0)), h.get("period"))
            res.append({"id": h.get("id"), "state": st, "outputs": {k: round(v, 6) for k, v in out.items()}, "log": log})
        text = json.dumps({"v": V, "habitats": res}, sort_keys=True)
    except Exception as e:                      # whole or not at all: nothing reaches stdout unless every habitat was stepped
        sys.stderr.write(f"life: {type(e).__name__}: {e}\n")
        return 2
    sys.stdout.write(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
