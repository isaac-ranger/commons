#!/usr/bin/env python3
"""The household's requests: a question an agent puts to a person, and the yes or no that comes back.

    python3 -I tools/papers/ask_store.py STORE      one JSON action on stdin, one JSON answer on stdout

STORE holds open/, answered/ and closed/, one plain file per request, moved and never rewritten in place. This program decides
nothing about who is asking. The talk (messaging/engine/src/requests.ts) and the person's page (interaction/house-state.ts) check
that, and hand the checked name in as `actor`; neither ever takes it from the caller's own words.

  list                                  every request, newest first
  get     id                            one of them
  ask     actor, what, why, kind?       file one (what 1 to 220 characters, why 1 to 320)
  mine    actor                         the actor's own: still open, and answered but not yet read
  answer  actor, id, version, choice    yes or no, with an optional note; the version read, so a stale answer is refused
  ack     actor, id                     the asker has read the answer
  withdraw actor, id, note              the asker takes back a question nobody has answered yet
"""
import contextlib
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys
import tempfile
import time

CHOICES = {"yes", "no"}
LABELS = {"yes": "Yes", "no": "No"}
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$")
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
STATES = ("closed", "answered", "open")   # the furthest along first: after a move cut off halfway, that one is true
MAX = 65536
NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)    # Windows has no such flag; is_symlink() is asked there as well


class StoreError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def valid(aid):
    if not isinstance(aid, str) or not ID.fullmatch(aid):
        raise StoreError("Which request? Its id didn't read.")
    return aid


def words(value, name, most):
    if not isinstance(value, str) or not value.strip():
        raise StoreError(f"A request needs its {name}, in a sentence.")
    if len(value.strip()) > most:
        raise StoreError(f"The {name} is {len(value.strip())} characters; {most} is the most. Say it shorter.")
    return value.strip()


@contextlib.contextmanager
def locked(root):
    """One hand on the store at a time, on any system."""
    fd = os.open(Path(root) / ".lock", os.O_RDWR | os.O_CREAT | NOFOLLOW, 0o600)
    try:
        if os.name == "nt":
            import msvcrt
            for _ in range(200):
                try:
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    time.sleep(0.02)
            else:
                raise StoreError("The request store is busy. Try again.", 503)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)   # closing lets the lock go, on both


def folder(root, state):
    d = Path(root) / state
    if d.is_symlink() or not d.is_dir():
        raise OSError("no such folder")
    return d


def read(root, state, aid):
    path = folder(root, state) / (valid(aid) + ".json")
    if path.is_symlink():
        raise StoreError("That request isn't a plain file.", 409)
    try:
        fd = os.open(path, os.O_RDONLY | NOFOLLOW | getattr(os, "O_BINARY", 0) | getattr(os, "O_NONBLOCK", 0))
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise StoreError("That request isn't a plain file.", 409)
        raw = f.read(MAX + 1)
    try:
        doc = json.loads(raw) if len(raw) <= MAX else None
    except ValueError:
        doc = None
    if not isinstance(doc, dict) or doc.get("id") != aid or any(not isinstance(doc.get(k), str) for k in ("from", "at", "what", "why")):
        raise StoreError("That request can't be read.", 409)
    return {"request": doc, "state": state, "version": hashlib.sha256(raw).hexdigest()}


def find(root, aid):
    for state in STATES:
        record = read(root, state, aid)
        if record:
            return record
    raise StoreError("That request is no longer here.", 404)


def listing(root):
    out, seen, unreadable = [], set(), 0
    for state in STATES:
        for path in sorted(p for p in folder(root, state).iterdir() if p.suffix == ".json"):
            if path.stem in seen:
                continue
            try:
                record = read(root, state, path.stem)
                if record:
                    out.append(record)
                    seen.add(path.stem)
            except (StoreError, OSError):
                unreadable += 1
    out.sort(key=lambda r: r["request"]["at"], reverse=True)
    return {"requests": out, "unreadable": unreadable, "labels": LABELS, "kinds": {}, "choices": ["yes", "no"]}


def write(root, state, aid, doc):
    d = folder(root, state)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(doc, f, ensure_ascii=False, indent=1)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, d / (aid + ".json"))
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return read(root, state, aid)


def move(root, record, to):
    doc, aid = record["request"], record["request"]["id"]
    after = write(root, to, aid, doc)
    os.unlink(folder(root, record["state"]) / (aid + ".json"))
    return after


def act(root, body):
    action, actor = body.get("action", "list"), body.get("actor")
    if action == "list":
        return listing(root)
    if action == "get":
        return find(root, body.get("id"))
    if not isinstance(actor, str) or not NAME.fullmatch(actor):
        raise StoreError("Who is asking?", 403)
    if action == "mine":
        own = [r for r in listing(root)["requests"] if r["request"]["from"] == actor]
        return {"open": [r for r in own if r["state"] == "open"], "answered": [r for r in own if r["state"] == "answered"]}
    if action == "ask":
        what, why, kind = words(body.get("what"), "question", 220), words(body.get("why"), "reason", 320), body.get("kind")
        if kind is not None and (not isinstance(kind, str) or len(kind) > 60):
            raise StoreError("A kind is a few words, 60 characters at most.")
        aid = f"{datetime.datetime.now():%Y%m%d-%H%M%S}-{actor[:40].replace('.', '-')}-{secrets.token_hex(2)}"
        return write(root, "open", aid, {"id": aid, "from": actor, "at": now(), "what": what, "why": why, **({"kind": kind.strip()} if kind and kind.strip() else {})})
    r = find(root, body.get("id"))
    doc, note = r["request"], body.get("note")
    if note is not None and (not isinstance(note, str) or len(note) > 300):
        raise StoreError("A note is at most 300 characters.")
    if action == "answer":
        if not isinstance(body.get("version"), str) or not re.fullmatch("[a-f0-9]{64}", body["version"]):
            raise StoreError("Read this request before answering it.")
        if body["version"] != r["version"]:
            raise StoreError("This request changed. Look again before answering.", 409)
        if r["state"] != "open" or doc.get("verdict"):
            raise StoreError("This request already has its answer.", 409)
        if body.get("choice") not in CHOICES:
            raise StoreError("The answer is yes or no.")
        doc["verdict"] = {"choice": body["choice"], "at": now(), "by": actor, "note": (note or "").strip() or None}
        return move(root, r, "answered")
    if actor != doc["from"]:
        raise StoreError("Only the one who asked can do that.", 403)
    if action == "ack":
        if r["state"] != "answered":
            raise StoreError("There's no unread answer on that request.", 409)
        doc["acked_at"] = now()
        return move(root, r, "closed")
    if action == "withdraw":
        if r["state"] != "open" or doc.get("verdict"):
            raise StoreError("That request has been answered; read the answer instead.", 409)
        doc["withdrawn"] = {"at": now(), "by": actor, "note": words(note, "reason for taking it back", 300)}
        return move(root, r, "closed")
    raise StoreError("Unknown request action.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        root = Path(sys.argv[1])
        for s in STATES:
            (root / s).mkdir(parents=True, exist_ok=True)
        said = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        with locked(root):
            result = act(root, said if isinstance(said, dict) else {})
    except StoreError as e:
        result = {"error": str(e), "status": e.status}
    except (OSError, ValueError, IndexError):
        result = {"error": "The request store is unavailable. Look again before trying once more.", "status": 503}
    print(json.dumps(result, ensure_ascii=False))
