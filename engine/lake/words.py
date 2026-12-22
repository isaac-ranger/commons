#!/usr/bin/env python3
"""words.py: a pilot's line of words as the request the lake's engine takes.

`request("steer reach sheet trim")` gives ("do", {"tokens": [...]}); `request("launch Plumb at the south buoy heading 0")`
gives ("launch", {"name": "Plumb", "at": "the south buoy", "heading": 0.0}). It is the same reading bin/lake has always done
before it sends a line down the socket, written here so the kernel (kernel.py) reads an order the way the CLI does. Until the
CLI talks to the world's door there are two copies, and test_kernel.py holds them to each other line by line.

It reads no file: `yard` and `build` want the craft's own file, which only the caller can open, so they come back with no
spec and whoever calls hands it in beside the words."""

VERBS = {"look", "scan", "plain", "over", "hand", "sound", "listen", "hail", "mark", "note", "wait", "chart", "brow", "who", "log",
         "fleet", "yard", "build", "launch", "ashore", "recover", "right", "rope", "lock", "flight", "work", "paddle", "gate",
         "forest", "level", "stone", "ears", "retina", "stop", "crew", "wind"}


def request(line):
    """(verb, args) for a line of words, or for the list of words already split."""
    argv = line.split() if isinstance(line, str) else list(line)
    verb = argv[0].lower() if argv and argv[0].lower() in VERBS else ("look" if not argv else "do")
    rest = argv[1:] if verb != "do" and argv else argv
    args = {}
    if verb == "launch":
        i = 0
        while i < len(rest):
            if rest[i] == "at":
                j = i + 1
                while j < len(rest) and rest[j] != "heading":
                    j += 1
                args["at"] = " ".join(rest[i + 1:j])
                i = j
            elif rest[i] == "heading" and i + 1 < len(rest):
                args["heading"] = float(rest[i + 1])
                i += 2
            else:
                args["name"] = (args.get("name", "") + " " + rest[i]).strip()
                i += 1
    elif verb == "wait":
        args["seconds"] = float(rest[0]) if rest else 60
    elif verb == "log":
        args["n"] = int(rest[0]) if rest else 60
    elif verb == "rope":
        args["name"] = " ".join(rest)
    elif verb in ("note", "mark", "hail"):
        args["text"] = " ".join(rest)
    elif verb == "lock":
        args["what"] = rest[0] if rest else ""
    elif verb == "work":
        args["way"] = rest[0] if rest else ""
    elif verb in ("paddle", "gate"):
        args["gates"], args["to"] = (rest[0] if rest else ""), (rest[1] if len(rest) > 1 else "")
    elif verb == "ears":
        args["level"] = rest[0] if rest else ""
    elif verb in ("do", "forest", "level", "stone", "over", "hand", "brow", "crew", "wind"):
        args["tokens"] = rest
    return verb, args
