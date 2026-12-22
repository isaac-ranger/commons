#!/usr/bin/env python3
"""keep.py: a running lake's moving state, into JSON and back.

Why it exists. One world engine runs the lake; it is not stopped and started on its own. Under it the lake's kernel is a worker the
world starts, steps and restarts, and the world keeps its checkpoint. Until
now nothing of a boat under way was ever kept: the lake loaded its shelf when it opened and whoever had been out was ashore.

What it does. `dump(engine)` walks the Engine and everything it reaches that MOVES (the world's clock, air and water, each craft
that is out with her way on, ropes, pilots and what they have been told) and writes it as plain JSON. `restore(doc, engine)` puts
it back INTO a freshly made Engine, in place, so everything else that holds one of those objects still holds the same one. Stepped
on from there, the lake does exactly what it would have done: the same numbers to the last bit (test_keep.py).

What it leaves alone, on purpose. Anything that keeps a file of its own (the tarn, the mist forest, the Level, the Round) is not
in the checkpoint: a fresh Engine reads those from its run folder, and the checkpoint says only "the one you already have".
Threads, locks, queues and functions are the fresh Engine's own. `left` names every such place, so a test can hold the list still
and nothing that matters goes missing unseen.

Only the lake's own classes are ever made here, by name from a list (CLASSES), never by a name the document chooses freely: a
checkpoint is data, and reading one runs none of its words."""
import collections
import math
import random


def classes():
    """The lake's own classes a checkpoint may hold, by the name it writes for them."""
    import air, craft, island, listen, sense, server, under, world
    got = [server.Engine, server.Pilot, craft.Craft, craft.Rope, island.Root, island.Bed, island.Island,
           world.World, world.Air, world.Water, world.Lock, world.Stair, world.Canal, world.NoTarn, world._LakeShore,
           air.Sky, air.Break, air.Basin, air.Place, air.Air, sense.Ears, listen.Hearing, listen.Heard, listen.Room, under.Cove]
    return {f"{c.__module__}.{c.__qualname__}": c for c in got}


# what an Engine holds that is never the checkpoint's: its own doors, and the things that keep files of their own
ENGINE_OWN = ("cond", "outq", "jot", "run", "send", "alive", "at_open", "flight_file")
# and the same for the things an Engine holds. Where a file lies is the folder's to say, not the checkpoint's: a house copied to a second
# folder, or moved, brings its checkpoint with it, and one that named the old folder went on writing there.
OWN = {"server.Engine": ENGINE_OWN, "under.Cove": ("path", "kept")}


class _Dump:
    def __init__(self, cls):
        self.name = {c: n for n, c in cls.items()}
        self.count, self.ids, self.hold, self.left = collections.Counter(), {}, [], []

    def own(self, v):
        return OWN.get(self.name.get(type(v)), ())

    def walkable(self, v):
        return type(v) in (list, tuple, set, frozenset, dict, collections.deque) or type(v) in self.name or type(v) is random.Random

    def census(self, v):
        """Which things are reached more than once: only those need a number, so the rest read as plain JSON."""
        if not self.walkable(v):
            return
        self.count[id(v)] += 1
        self.hold.append(v)                             # kept alive while the dump runs, so no two things share an id
        if self.count[id(v)] > 1 or type(v) is random.Random:
            return
        if type(v) is dict:
            for k, x in v.items():
                self.census(k)
                self.census(x)
        elif type(v) in self.name and not isinstance(v, tuple):
            for k, x in vars(v).items():
                if k not in self.own(v):
                    self.census(x)
        else:
            for x in v:
                self.census(x)

    def enc(self, v, path):
        if v is None or type(v) in (bool, int, str):
            return v
        if type(v) is float:
            return v if math.isfinite(v) else {"__f": repr(v)}
        if not self.walkable(v):
            self.left.append((path, type(v).__module__ + "." + type(v).__qualname__))
            return {"__keep": 1}
        if id(v) in self.ids:
            return {"__ref": self.ids[id(v)]}
        n = None
        if self.count[id(v)] > 1:
            # numbered BEFORE its inside is written: a thing that reaches itself (a craft, her rope, the craft again) is then a
            # reference the second time, not a second copy and not a loop
            n = self.ids[id(v)] = len(self.ids)
        t = type(v)
        if t is list:
            out = [self.enc(x, f"{path}[{i}]") for i, x in enumerate(v)]
            if n is not None:
                out = {"__l": out}
        elif t is tuple:
            out = {"__t": [self.enc(x, f"{path}[{i}]") for i, x in enumerate(v)]}
        elif isinstance(v, tuple):                      # a named tuple of the lake's own (listen.Heard): its class, and its values in order
            out = {"__nt": self.name[t], "v": [self.enc(x, f"{path}.{f}") for f, x in zip(t._fields, v)]}
        elif t in (set, frozenset):
            out = {"__s": [self.enc(x, path + "{}") for x in sorted(v, key=repr)], "frozen": t is frozenset}
        elif t is collections.deque:
            out = {"__q": [self.enc(x, f"{path}[{i}]") for i, x in enumerate(v)], "max": v.maxlen}
        elif t is random.Random:
            st = v.getstate()
            out = {"__rng": [st[0], list(st[1]), st[2]]}
        elif t is dict:
            if all(type(k) is str and not k.startswith("__") for k in v):
                out = {k: self.enc(x, f"{path}.{k}") for k, x in v.items()}
            else:
                out = {"__d": [[self.enc(k, path + "{key}"), self.enc(x, f"{path}[{k!r}]")] for k, x in v.items()]}
        else:
            out = {"__o": self.name[t], "d": {k: self.enc(x, f"{path}.{k}") for k, x in vars(v).items() if k not in self.own(v)}}
        if n is not None:
            out["__id"] = n
        return out


def dump(engine, cls=None):
    """(document, left): the Engine's moving state as plain JSON-able data, and every place it left to the fresh Engine."""
    d = _Dump(cls or classes())
    d.census(engine)
    doc = d.enc(engine, "engine")
    return {"v": 1, "what": "a lake's moving state (keep.py)", "engine": doc}, d.left


class _Load:
    def __init__(self, cls):
        self.cls, self.objs, self.missing = cls, {}, []

    def dec(self, d, into, path):
        if d is None or type(d) in (bool, int, float, str):
            return d
        if type(d) is list:
            return self.fill_list(d, into if type(into) is list else None, path)
        if "__ref" in d:
            return self.objs[d["__ref"]]
        if "__keep" in d:
            if into is None:
                self.missing.append(path)
            return into
        if "__f" in d:
            return float(d["__f"])
        n = d.get("__id")
        if "__l" in d:
            out = into if type(into) is list else []
            if n is not None:
                self.objs[n] = out
            return self.fill_list(d["__l"], out, path)
        if "__t" in d:
            old = into if type(into) is tuple else ()
            out = tuple(self.dec(x, old[i] if i < len(old) else None, f"{path}[{i}]") for i, x in enumerate(d["__t"]))
        elif "__nt" in d:
            c = self.cls.get(d["__nt"])
            if c is None or not issubclass(c, tuple):
                raise ValueError(f"a checkpoint names {d['__nt']!r}, which is not one of the lake's own named tuples")
            out = c(*(self.dec(x, None, f"{path}[{i}]") for i, x in enumerate(d["v"])))
        elif "__s" in d:
            out = (frozenset if d.get("frozen") else set)(self.dec(x, None, path + "{}") for x in d["__s"])
        elif "__q" in d:
            out = collections.deque((self.dec(x, None, f"{path}[{i}]") for i, x in enumerate(d["__q"])), maxlen=d.get("max"))
        elif "__rng" in d:
            out = into if type(into) is random.Random else random.Random()
            v, st, g = d["__rng"]
            out.setstate((v, tuple(st), g))
        elif "__d" in d:
            out = into if type(into) is dict else {}
            if n is not None:
                self.objs[n] = out
            new = [(self.dec(k, None, path + "{key}"), x) for k, x in d["__d"]]
            new = {k: self.dec(x, out.get(k), f"{path}[{k!r}]") for k, x in new}
            out.clear()
            out.update(new)
            return out
        elif "__o" in d:
            c = self.cls.get(d["__o"])
            if c is None or issubclass(c, tuple):
                raise ValueError(f"a checkpoint names {d['__o']!r}, which is not one of the lake's own classes")
            out = into if type(into) is c else c.__new__(c)
            if n is not None:
                self.objs[n] = out
            have, own = vars(out), OWN.get(d["__o"], ())
            for k in own:
                have.setdefault(k, None)                # a fresh Engine that hasn't got one of these keeps no file for it
            for k, x in d["d"].items():
                if k in own:                            # an older checkpoint wrote its folder down: this lake's own stands
                    continue
                if type(x) is dict and "__keep" in x:   # the fresh Engine's own: left exactly as it is, and never set to nothing
                    if k not in have:
                        self.missing.append(f"{path}.{k}")
                    continue
                have[k] = self.dec(x, have.get(k), f"{path}.{k}")
            return out
        else:
            out = into if type(into) is dict else {}
            if n is not None:
                self.objs[n] = out
            new = {k: self.dec(x, out.get(k), f"{path}.{k}") for k, x in d.items() if k != "__id"}
            out.clear()
            out.update(new)
            return out
        if n is not None:
            self.objs[n] = out
        return out

    def fill_list(self, items, out, path):
        old = list(out) if out is not None else []
        new = [self.dec(x, old[i] if i < len(old) else None, f"{path}[{i}]") for i, x in enumerate(items)]
        if out is None:
            return new
        out[:] = new
        return out


def restore(doc, engine, cls=None):
    """Put a checkpoint back INTO a freshly made Engine. Returns the places the checkpoint left to the fresh Engine and found
    nothing there (it should be empty: a fresh Engine made the same way has everything a checkpoint leaves alone)."""
    if not isinstance(doc, dict) or doc.get("v") != 1 or "engine" not in doc:
        raise ValueError("not a version 1 checkpoint of the lake")
    ld = _Load(cls or classes())
    ld.dec(doc["engine"], engine, "engine")
    return ld.missing
