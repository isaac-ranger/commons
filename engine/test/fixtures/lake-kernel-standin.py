#!/usr/bin/env python3
"""A stand-in for the lake's kernel, speaking only the protocol,
so the world's side can be built and broken before the lake's own engine is cut to it. Not the lake: a craft goes where her heading and
throttle say, a lock fills at a fixed rate, and that is all.

Orders: `launch NAME`, `steer DEG`, `throttle PCT`, `anchor down`, `fill lock`, `draw tarn` (the Flight's summit paddle: one lockful,
138 m3, off the tarn and onto the lake's count of what it has drawn), `die` (the process ends mid-order, for the test of an order re-sent
after a death). Lake metres, x east and y north; fixes as fixes.py writes them.

The tarn as kernel.py has it: a step's `tarn` word {volume_m3, credited_m3} makes the tarn the world's (its
volume less what the world hasn't credited yet), and every step answers `tarn` {drawn_m3, m3, told, as_of_s}.

The pilots' door (`load {door: true}`, as kernel.py's): its inbox is run_dir/door.jsonl, one line a caller, which a test writes in
place of a socket; a line stays until its `reply`, which is written to run_dir/replies.jsonl. A door line whose args say
`die_on_reply` ends the process at its first reply, for the test of a world that dies between its commit and its reply."""
import json
import math
import sys

S = {"t_ms": None, "craft": {}, "lock": {"level": 0.0, "to": 0.0}, "applied": [], "tarn": {"drawn_m3": 0.0, "m3": 1000.0, "told": False, "as_of_s": None}}
RUN = None
DOOR = False
import os


def fixes():
    out = []
    for name, c in sorted(S["craft"].items()):
        v = 0.0 if c["anchored"] else c["throttle"] / 50.0
        h = math.radians(c["hdg"])
        out.append({"id": f"{c['owner']}/{name.lower()}", "name": name, "owner": c["owner"], "kind": "boat", "length_m": 4.0, "span_m": None,
                    "where": "on the lake", "anchored": c["anchored"], "lamp": False, "at": round(S["t_ms"] / 1000, 2), "lake_t": 0, "why": "stand-in",
                    "x": round(c["x"], 1), "y": round(c["y"], 1), "z": 0.0, "hdg": round(c["hdg"] % 360, 1), "east_m_s": round(v * math.sin(h), 3),
                    "north_m_s": round(v * math.cos(h), 3), "up_m_s": 0.0, "turn_deg_s": 0.0, "speed_m_s": round(v, 2)})
    return out


def tarn_says():
    t = S["tarn"]
    return {"drawn_m3": t["drawn_m3"], "m3": t["m3"], "told": t["told"], "as_of_s": t["as_of_s"]}


def step(to_ms, tarn=None):
    if S["t_ms"] is None:
        S["t_ms"] = to_ms
    t = S["tarn"]
    if isinstance(tarn, dict) and isinstance(tarn.get("volume_m3"), (int, float)) and isinstance(tarn.get("credited_m3"), (int, float)):
        t["m3"] = max(0.0, tarn["volume_m3"] - (t["drawn_m3"] - tarn["credited_m3"]))
        t["told"] = True
    elif not t["told"]:
        t["as_of_s"] = to_ms / 1000.0          # the lake's own calendar rains on it to here
    if t.get("later"):
        t["later"] -= 1
        if not t["later"]:
            t["m3"] -= 138.0
            t["drawn_m3"] += 138.0
    dt = (to_ms - S["t_ms"]) / 1000.0
    if 0 < dt <= 30:                      # a long gap is a pause, not a reach sailed in a blink
        for c in S["craft"].values():
            if not c["anchored"]:
                v, h = c["throttle"] / 50.0, math.radians(c["hdg"])
                c["x"] += v * math.sin(h) * dt
                c["y"] += v * math.cos(h) * dt
        lk = S["lock"]
        if lk["level"] < lk["to"]:
            lk["level"] = min(lk["to"], lk["level"] + 0.2 * dt)
    S["t_ms"] = max(S["t_ms"], to_ms)
    lk = S["lock"]
    due = S["t_ms"] + 250 if lk["level"] < lk["to"] or S["tarn"].get("later") else None
    return {"at_ms": S["t_ms"], "out": len(S["craft"]), "due_ms": due, "fixes": fixes(), "works": {"the Cut": {"lock_m": round(lk["level"], 2)}}, "events": [], "door": waiting(), "tarn": tarn_says()}


def waiting():
    if not DOOR or not os.path.exists(os.path.join(RUN, "door.jsonl")):
        return []
    done = set()
    if os.path.exists(os.path.join(RUN, "replies.jsonl")):
        done = {json.loads(l)["req_id"] for l in open(os.path.join(RUN, "replies.jsonl")) if l.strip()}
    return [d for d in (json.loads(l) for l in open(os.path.join(RUN, "door.jsonl")) if l.strip()) if d["req_id"] not in done]


def reply(req_id, answer):
    line = next((d for d in waiting() if d["req_id"] == req_id), None)
    if line is None:
        return {"sent": False, "gone": True}
    mark = os.path.join(RUN, f"died-{req_id}")
    if line["args"].get("die_on_reply") and not os.path.exists(mark):
        open(mark, "w").close()
        sys.exit(4)
    with open(os.path.join(RUN, "replies.jsonl"), "a") as f:
        f.write(json.dumps({"req_id": req_id, "answer": answer}) + "\n")
    return {"sent": True, "gone": False}


def order(oid, who, words):
    if oid in S["applied"]:
        return {"words": "done before", "applied": "before", "answer": {"lines": ["done before"]}}
    w = words.split()
    if w and w[0] == "die":
        sys.exit(3)
    if len(w) >= 2 and w[0] == "launch":
        S["craft"][w[1]] = {"owner": who, "x": 600.0, "y": 400.0, "hdg": 180.0, "throttle": 0.0, "anchored": False}
        said = f"{w[1]} lets go"
    elif w[:2] == ["fill", "lock"]:
        S["lock"]["to"] = 2.4
        said = "the paddles are drawn"
    elif w[:3] == ["draw", "tarn", "later"]:      # the paddle drawn at the next step, as a lock the Flight works by itself: nothing else moves
        S["tarn"]["later"] = 2                  # not at the step that answers the order: at the one after
        said = "the summit paddle will draw"
    elif w[:2] == ["draw", "tarn"]:
        t = S["tarn"]
        if t["m3"] < 138.0:
            return {"words": "the tarn has no lockful to spare", "refused": True}
        t["m3"] -= 138.0
        t["drawn_m3"] += 138.0
        said = "the summit paddle draws a lockful"
    else:
        mine = [c for c in S["craft"].values() if c["owner"] == who]
        if not mine:
            return {"words": "you have nothing out", "refused": True}
        c = mine[0]
        i = 0
        said = []
        while i < len(w):
            if w[i] == "steer":
                c["hdg"] = float(w[i + 1]); said.append(f"steering {c['hdg']:.0f}"); i += 2
            elif w[i] == "throttle":
                c["throttle"] = float(w[i + 1]); said.append(f"throttle {c['throttle']:.0f}"); i += 2
            elif w[i] == "anchor":
                c["anchored"] = w[i + 1] == "down"; said.append(f"anchor {w[i + 1]}"); i += 2
            else:
                return {"words": f"the lake doesn't know '{w[i]}'", "refused": True}
        said = ", ".join(said)
    S["applied"].append(oid)
    return {"words": said, "applied": "now", "answer": {"lines": [said]}}


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    rid, op = req.get("id"), req.get("op")
    try:
        if op == "load":
            RUN = req.get("run_dir")
            DOOR = bool(req.get("door"))
            if req.get("checkpoint"):
                S.update(json.loads(json.dumps(req["checkpoint"])))
            ans = {"at_ms": S["t_ms"]}
        elif op == "save":
            ans = {"checkpoint": S, "at_ms": S["t_ms"]}
        elif op == "step":
            ans = step(req["to_ms"], req.get("tarn"))
        elif op == "order":
            words = req.get("words")
            if words is None:                     # a door line, already split: the stand-in's words are its verb and its args
                words = " ".join([req["verb"]] + [str(v) for k, v in req["args"].items() if k != "die_on_reply"])
            ans = order(req["order_id"], req["who"], words)
        elif op == "peek":
            ans = {"door": waiting()}
        elif op == "reply":
            ans = reply(req["req_id"], req["answer"])
        elif op == "look":
            ans = {"words": json.dumps(fixes())}
        else:
            print(json.dumps({"id": rid, "ok": False, "why": f"the stand-in doesn't know {op}"}), flush=True)
            continue
        print(json.dumps({"id": rid, "ok": True, **ans}), flush=True)
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"id": rid, "ok": False, "why": f"{type(e).__name__}: {e}"}), flush=True)
