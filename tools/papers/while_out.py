#!/usr/bin/env python3
"""While you were out: single lines the house keeps for its people to find when they come back.

    python3 -I tools/papers/while_out.py STORE           every line, newest first: {"lines": [...], "unreadable": n}
    python3 -I tools/papers/while_out.py STORE write     one line in, {actor, line, link?} on stdin; the kept line out

One small file per line under STORE/items/, written whole. Nothing here changes or deletes a line: a wrong one is answered by a
second. Whether a person has seen a line is their page's own record (interaction/house-state.ts), never kept here. `actor` is the
name the talk has already checked, never one the caller typed.
"""
import datetime
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile

MAX_LINE, MAX_LINK = 500, 300
ID = re.compile(r"^[0-9]{8}T[0-9]{6}-[a-z0-9_-]{1,40}-[0-9a-f]{6}$")
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


def write(store, said):
    actor, line, link = said.get("actor"), said.get("line"), said.get("link")
    if not isinstance(actor, str) or not NAME.fullmatch(actor):
        return {"error": "Who is this line from?", "status": 403}
    if not isinstance(line, str) or not line.strip() or re.search(r"[\r\n]", line.strip()):
        return {"error": "It takes one line of words, with no line breaks.", "status": 400}
    if len(line.strip()) > MAX_LINE:
        return {"error": f"A line is at most {MAX_LINE} characters; this one is {len(line.strip())}.", "status": 400}
    if link is not None and (not isinstance(link, str) or not re.fullmatch(r"https?://\S+", link.strip()) or len(link.strip()) > MAX_LINK):
        return {"error": f"A link starts with http:// or https:// and is at most {MAX_LINK} characters.", "status": 400}
    now = datetime.datetime.now().astimezone()
    rec = {"id": f"{now:%Y%m%dT%H%M%S}-{actor[:40].replace('.', '-')}-{secrets.token_hex(3)}", "from": actor,
           "at": now.isoformat(timespec="seconds"), "line": line.strip(), **({"link": link.strip()} if link else {})}
    items = store / "items"
    fd, tmp = tempfile.mkstemp(dir=items, prefix=".new-")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        json.dump(rec, f, ensure_ascii=False)
    os.replace(tmp, items / f"{rec['id']}.json")
    return rec


def read(store):
    good, bad = [], 0
    for p in (store / "items").glob("*.json"):
        try:
            rec = json.loads(p.read_text(encoding="utf-8")) if p.stat().st_size <= 8192 else None
            ok = (isinstance(rec, dict) and ID.match(str(rec.get("id", ""))) and p.stem == rec["id"]
                  and isinstance(rec.get("line"), str) and 0 < len(rec["line"]) <= MAX_LINE and isinstance(rec.get("from"), str)
                  and datetime.datetime.fromisoformat(rec["at"]).tzinfo is not None)
        except (OSError, ValueError, KeyError, TypeError):
            ok = False
        if ok:
            good.append({k: rec[k] for k in ("id", "from", "at", "line", "link") if k in rec})
        else:
            bad += 1
    good.sort(key=lambda r: datetime.datetime.fromisoformat(r["at"]), reverse=True)
    return {"lines": good, "unreadable": bad}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "write"):
        sys.exit("usage: while_out.py STORE [write]")
    store = Path(sys.argv[1])
    try:
        if len(sys.argv) == 3:
            (store / "items").mkdir(parents=True, exist_ok=True)
            said = json.loads(sys.stdin.buffer.read().decode("utf-8"))
            result = write(store, said if isinstance(said, dict) else {})
        elif not (store / "items").is_dir():
            print(json.dumps({"error": f"no while-you-were-out store at {store}"}))
            sys.exit(3)
        else:
            result = read(store)
    except (OSError, ValueError):
        result = {"error": "The lines can't be reached just now.", "status": 503}
    print(json.dumps(result, ensure_ascii=False))
