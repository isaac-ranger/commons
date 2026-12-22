"""The far eye's ground: where this house stands, where its readings are kept, and the one way anything is fetched.

Where the house stands is asked once, by the house, and kept in the household file as `place`: {"lat": .., "lon": .., "tz": "Europe/Oslo"}
(and a `name`, if one was given). The far eye reads it there and never asks again. COMMONS_HOUSE names the file. With no place there is no
"up", so nothing is drawn: every door says so in one sentence.

On its own, with no house, `far-view place 59.9 10.7 Europe/Oslo` tells it once, and it keeps that beside its readings (place.json).

The place is rounded to a tenth of a degree (about 11 km) as it's read, and nothing here ever holds it closer: not a feed's question, and
not a view. A view says how far off each plane is, and a few distances to things everyone can look up are enough to work out where they
were measured from. So they're measured from the rounded place, and a view can be shown to anyone.

Where readings are kept: FAR_EYE_DIR (the house sets it, a folder of its own), or ~/.commons/far-eye. Only the newest few captures of each
feed are kept (KEEP), so the store stays small however long the house runs. What was read for one place is kept under that place's own mark
(KEPT_FOR) and is never read for another: move, and there's nothing here until the next pull, which lets the old place's readings go.
"""
import errno, glob, gzip, hashlib, json, math, os, re, shutil, socket, threading, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.expanduser(os.environ.get("FAR_EYE_DIR") or os.path.join("~", ".commons", "far-eye"))
PLACE_FILE = os.path.join(DATA, "place.json")
os.umask(0o077)                                           # where a house stands is its own business: everything written here is its owner's alone
CFG = json.load(open(os.path.join(HERE, "etc", "far-eye.json"), encoding="utf-8"))
UA = {"User-Agent": "commons-far-eye/1 (public feeds, read politely)"}
UA_JPL = {"User-Agent": "commons-far-eye/1 (+https://github.com/isaac-ranger/commons)"}     # JPL's fair-use policy asks every program where to write
KEEP, KEEP_HEAVY = 12, 2                                  # captures of each feed kept; the heavy ones keep two, which is what `since` needs
HEAVY = {"swpc-ovation", "swpc-mag-1m", "swpc-xray6h", "firms-viirs"}
NO_PLACE = ("NO PLACE: this house hasn't said where it stands, so nothing here knows which way is up, and nothing is drawn. "
            "In a house, `./house place` tells it. On its own, say it once: far-view place 59.9 10.7 Europe/Oslo")


def rounded(degrees):
    return math.floor(degrees * 10 + 0.5) / 10 + 0.0      # to the same tenth as the page (interaction/sun.ts), halves and all; + 0.0, so never -0.0


def _place():
    """The household file's place, checked; None when there is none, or when it can't be read as one."""
    try:
        if os.environ.get("COMMONS_HOUSE"):
            p = json.load(open(os.environ["COMMONS_HOUSE"], encoding="utf-8"))["household"]["place"]
        else:
            p = json.load(open(PLACE_FILE, encoding="utf-8-sig"))         # an editor may have put a mark in front
        lat, lon = p["lat"], p["lon"]
        if type(lat) not in (int, float) or type(lon) not in (int, float):
            return None                                   # "41.5" in quotes is no number to the page's sun (interaction/sun.ts), so it's none here
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return None
    except (KeyError, RecursionError, TypeError, ValueError, OSError):
        return None
    tz = p.get("tz")
    try:
        ZoneInfo(tz)
    except Exception:
        tz = None                                         # none given, or a machine that keeps no list of zones (Windows): see local()
    name = "".join(c for c in str(p.get("name") or "home") if c.isprintable() and c not in "«»[]|")[:40].strip() or "home"
    return {"name": name, "lat": rounded(lat), "lon": rounded(lon), "alt_km": 0.0, "tz": tz}


PLACE = _place()
CLOCK = PLACE["tz"] if PLACE and PLACE["tz"] else "this machine's own"     # said in the frame's foot, so a borrowed clock is never silent


# The mark of the place its readings belong to: worked out from it, and not readable back as one without trying places.
def _mark(p):
    return hashlib.sha256(f"{p['lat']},{p['lon']}".encode()).hexdigest()[:12] if p else None


KEPT_FOR = _mark(PLACE)


def still_here():
    """A look takes a minute, and the house can move or take its place back meanwhile. The old look stops there: it asks nothing more about
    the old place, and writes nothing back into what's just been let go. (Read twice, in case the file was being written.)"""
    if _mark(_place()) != KEPT_FOR:
        time.sleep(0.2)
        if _mark(_place()) != KEPT_FOR:
            raise SystemExit("the house's place changed while this was looking, so the look for the old one stops here")


def kept(what):
    """The folder of this place's own `retina` (readings) or `looks`."""
    return os.path.join(DATA, what, KEPT_FOR or "nowhere")


def close_to_others():
    """A folder of ours that was made before the line above, or by a looser hand, is closed. Only the two that are ours by name, and only if we own them."""
    for d in (os.path.join(DATA, "retina"), os.path.join(DATA, "looks")):
        try:
            if not os.path.islink(d) and os.stat(d).st_mode & 0o077:
                os.chmod(d, 0o700)
        except OSError:
            pass                                          # it isn't there yet, or it's somebody else's


def forget_other_places():
    """Let go of everything kept for a place that isn't this one; with no place, that's all of it."""
    close_to_others()
    for what in ("retina", "looks"):
        for d in glob.glob(os.path.join(glob.escape(DATA), what, "*")):
            if re.fullmatch(r"[0-9a-f]{12}", os.path.basename(d)) and os.path.basename(d) != KEPT_FOR and not os.path.islink(d):
                shutil.rmtree(d, ignore_errors=True)


def local(t):
    """A moment on the place's own clock, summer time and all; on the machine's own when the place's zone can't be read here."""
    return t.astimezone(ZoneInfo(PLACE["tz"]) if PLACE and PLACE["tz"] else None)


def asked_place():
    """The place as a feed is asked about it: a tenth of a degree, never closer."""
    return PLACE["lat"], PLACE["lon"]


def utcnow():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


# ── the kept readings: one file a layer a day, append-only, pruned to the newest few of each feed ──

def layer_dir(layer):
    d = os.path.join(kept("retina"), layer)
    os.makedirs(d, mode=0o700, exist_ok=True)
    return d


def day_files(layer):
    return sorted(glob.glob(os.path.join(glob.escape(kept("retina")), layer, "20??-??-??.jsonl")))


def append(layer, row):
    still_here()
    with open(os.path.join(layer_dir(layer), utcnow().strftime("%Y-%m-%d") + ".jsonl"), "ab+") as f:
        if f.seek(0, 2):
            f.seek(-1, 2)
            if f.read(1) != b"\n":                        # a write that was cut off keeps its half line to itself
                f.write(b"\n")
        f.write((json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8", "replace"))


def fix(layer, feed, ms, raw, **named):
    """The feed's answer as it was given."""
    append(layer, {"t": "fix", "layer": layer, "feed": feed, "fetched_at": iso(utcnow()), "latency_ms": ms, **named, "raw": raw})


def status(layer, feed, state, kind=None, detail=None, wait_s=0):
    """The instrument's own row: ok, or the failure and its kind, kept beside the readings, so a dark layer has its reason."""
    row = {"t": "status", "layer": layer, "feed": feed, "fetched_at": iso(utcnow()), "state": state}
    if wait_s:
        row["wait_until"] = iso(datetime.fromtimestamp(time.time() + wait_s, timezone.utc))
    if kind:
        row["kind"], row["detail"] = kind, str(detail)[:200]
    append(layer, row)


def row(line):
    """One kept line, read back; None if it isn't a whole row of ours (cut off, or written by another hand), and then it's passed over."""
    try:
        r = json.loads(line)
        datetime.fromisoformat(r["fetched_at"].replace("Z", "+00:00"))
        whole = "raw" in r if r["t"] == "fix" else r["t"] == "status" and isinstance(r["state"], str)
        return r if whole and isinstance(r["feed"], str) else None
    except (AttributeError, KeyError, RecursionError, TypeError, ValueError):
        return None


def rows(layer):
    return [r for path in day_files(layer) for r in map(row, open(path, encoding="utf-8", errors="replace")) if r]


def prune(layer):
    """Keep the newest captures of each feed and its newest status, and let the rest go. Each day's file is replaced whole or not at all."""
    left = {}
    paths = day_files(layer)
    kept = {p: [] for p in paths}
    for path in reversed(paths):
        for line in reversed(open(path, encoding="utf-8", errors="replace").readlines()):
            r = row(line)
            if not r or r["fetched_at"] > iso(utcnow()):  # from a clock that ran ahead and was put right: it would hide what's asked now
                continue
            k = (r["t"], r["feed"])
            cap = 1 if k[0] == "status" else KEEP_HEAVY if k[1] in HEAVY else KEEP
            left[k] = left.get(k, cap)
            if left[k] > 0:
                left[k] -= 1
                kept[path].append(line)
    for path, lines in kept.items():
        if not lines:
            if os.path.exists(path):
                os.remove(path)
            continue
        new = f"{path}.{os.getpid()}.new"                  # its own, so two pulls at once never write over each other's
        with open(new, "w", encoding="utf-8") as f:
            f.writelines(reversed(lines))
        try:
            os.replace(new, path)
        except PermissionError:                            # Windows, with somebody else reading it: next time, then
            os.remove(new)


def newest(layer, as_of=None):
    """-> ({feed: newest fix}, {feed: newest status}) at or before as_of, or now: nothing kept can be from later than that."""
    fixes, states = {}, {}
    limit = iso(as_of or utcnow())
    for r in rows(layer):
        if r.get("fetched_at", "9") > limit:
            continue
        (fixes if r.get("t") == "fix" else states)[r.get("feed")] = r
    return fixes, states


def age_s(row, as_of=None):
    return ((as_of or utcnow()) - datetime.fromisoformat(row["fetched_at"].replace("Z", "+00:00"))).total_seconds()


UNHEARD_S = 3600


def was_asked(r):
    """Whether a failure counts as having asked. A service that answered no has been asked, and so has one that hung, for an hour. A question
    that never left this machine, or was never put, hasn't been asked at all, so the next pull puts it."""
    return r["state"] == "ok" or r.get("kind") not in ("offline", "unasked") and (r.get("kind") != "transport" or str(r.get("detail")).startswith("HTTP") or age_s(r) < UNHEARD_S)


def capture_age(layer, feeds=None):
    """Seconds since anything was last asked of this layer (an answer or a failure); None if never. With `feeds`, since the one of them
    that was asked longest ago, and None if any never was: half a pull isn't a pull."""
    fixes, states = newest(layer)
    states = {f: r for f, r in states.items() if was_asked(r)}
    if feeds:
        ages = [min((age_s(r[f]) for r in (fixes, states) if f in r), default=None) for f in feeds]
        return None if None in ages else max(ages)
    return min((age_s(r) for r in [*fixes.values(), *states.values()]), default=None)


# ── one fetch, one plain poll ──

class NotAsked(Exception):
    """A question that was never put: its service had already gone quiet, or there was no time left."""


def failure(e):
    """-> (state, kind, detail), in words with no address and no key in them."""
    if isinstance(e, NotAsked):
        return "down", "unasked", "not asked"
    if isinstance(e, urllib.error.HTTPError):
        return "down", "refused" if e.code in (401, 403) else "rate-limit" if e.code == 429 else "transport", f"HTTP {e.code}"
    if isinstance(e, (ValueError, KeyError, TypeError)):
        return "degraded", "parse", type(e).__name__
    why = e if type(e).__name__.startswith("SSL") else getattr(e, "reason", e)
    if type(why).__name__.startswith("SSL"):              # reached, but it couldn't be proved who it was; its error number looks like "no way out"
        return "down", "transport", type(why).__name__
    if isinstance(why, socket.gaierror) or getattr(why, "errno", None) in NO_WAY_OUT or "Tunnel connection failed" in str(why):
        return "down", "offline", type(why).__name__
    return "down", "transport", type(why).__name__


NO_WAY_OUT = {errno.ENETUNREACH, errno.EHOSTUNREACH, errno.ENETDOWN, errno.EACCES, errno.EPERM}


class _StillHttps(urllib.request.HTTPRedirectHandler):
    """A service may send us on, but only over https. (It's the scheme that's checked, not where the new address leads.)"""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if req.full_url.startswith("https:") and not newurl.lower().startswith("https:"):
            raise urllib.error.HTTPError(req.full_url, code, "sent on to an address that isn't https", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


urllib.request.install_opener(urllib.request.build_opener(_StillHttps))


# One slow service must never cost the others their answers. A caller with someone waiting (`telescope`) says when it must be done (UNTIL, on
# the monotonic clock): no question is asked past it, and none is given longer than PATIENCE. And a host that has twice not answered isn't asked
# again in the same run, which matters most for the one that's asked twenty-three times.
UNTIL, PATIENCE = None, 20
LONGEST = 60                                              # and no one answer is waited for longer than this, however it trickles
_silent = {}
heard = False                                             # whether any service at all has answered in this run, be it with a no
asked_of = set()                                          # the services this run has put a question to


def given_up(url):
    return _silent.get(urllib.parse.urlsplit(url).netloc, 0) >= 2 or (UNTIL is not None and time.monotonic() > UNTIL - 1)


def fetch(url, timeout=30, cap=40_000_000):              # the whole world's fires, in a bad season, are the longest answer
    """One answer, and never waited for past the limit. The question has a thread of its own, because headers and a packed answer can trickle in
    where nothing looks at a clock; one that's too slow is left behind, and what it brings later is nobody's."""
    global heard
    still_here()
    if given_up(url):
        raise NotAsked
    host, got = urllib.parse.urlsplit(url).netloc, []
    asked_of.add(host)

    def ask():
        try:
            got.append((_answer(url, timeout, cap), None))
        except BaseException as e:
            got.append((None, e))
    if UNTIL is None:
        ask()
    else:
        asking = threading.Thread(target=ask, daemon=True)
        asking.start()
        asking.join(max(1, min(UNTIL - time.monotonic(), LONGEST) + 1))       # the second more is for the answer that's timed below
    answer, e = got[0] if got else (None, TimeoutError("too slow"))
    if isinstance(e, urllib.error.HTTPError):
        heard = True                                                     # it answered: that's its own kind of no
    elif isinstance(e, OSError):
        _silent[host] = _silent.get(host, 0) + 1
    if e:
        raise e
    return answer


def _answer(url, timeout, cap):
    global heard
    t0 = time.monotonic()
    ua = UA_JPL if (urllib.parse.urlsplit(url).hostname or "").endswith(".jpl.nasa.gov") else UA
    if UNTIL is not None:
        timeout = min(timeout, PATIENCE, UNTIL - t0)
    with urllib.request.urlopen(urllib.request.Request(url, headers={**ua, "Accept-Encoding": "gzip"}), timeout=timeout) as r:
        heard = True
        f = r if r.headers.get("Content-Encoding") != "gzip" else gzip.GzipFile(fileobj=r)
        body = bytearray()
        while len(body) <= cap:
            part = f.read1(65536)
            if not part:
                break
            body += part
            if UNTIL is not None and time.monotonic() > min(UNTIL, t0 + LONGEST):       # one that trickles is as slow as one that hangs
                raise TimeoutError("too slow")
    if len(body) > cap:
        raise ValueError("the answer was too long to keep")
    return body.decode("utf-8", errors="replace"), int((time.monotonic() - t0) * 1000)


def asked_to_wait(layer, feed):
    """A feed that said "too many" or fell over is left alone for as long as it asked, or five minutes."""
    return newest(layer)[1].get(feed, {}).get("wait_until", "") > iso(utcnow())


def wait_for(e):
    if not isinstance(e, urllib.error.HTTPError) or (e.code != 429 and e.code < 500):
        return 0
    asked = (e.headers or {}).get("Retry-After") or ""
    return min(6 * 3600, max(60, int(asked[:9]))) if re.fullmatch("[0-9]+", asked) else 300


def poll(layer, feed, url, parse=json.loads, timeout=30):
    """One fetch, kept as one reading and one status row."""
    if asked_to_wait(layer, feed):
        return False
    try:
        body, ms = fetch(url, timeout)
        raw = parse(body)
    except Exception as e:
        status(layer, feed, *failure(e), wait_s=wait_for(e))
        return False
    fix(layer, feed, ms, raw)
    status(layer, feed, "ok")
    return True
