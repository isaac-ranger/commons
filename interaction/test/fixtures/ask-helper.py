"""One disposable store for the route tests. Its signer is Jo."""
import hashlib
import json
from pathlib import Path
import sys


def record(path):
    raw = path.read_bytes()
    return {"state": path.parent.name, "request": json.loads(raw),
            "version": hashlib.sha256(raw).hexdigest()}


def run(store, action):
    # Restrict this fixture to records in a store made by the test.
    if not (store / ".fixture").is_file():
        raise ValueError("Expected a temporary test store")
    rows = [record(p) for state in ("open", "answered")
            for p in (store / state).glob("*.json")]
    if action == {"action": "list"}:
        return {"requests": rows, "unreadable": 0}
    if action.get("action") != "answer" or set(action) != {"action", "id", "version", "choice", "note"}:
        return {"error": "Unexpected answer fields", "status": 400}
    if action["choice"] not in ("yes", "no"):
        return {"error": "Expected a yes or no", "status": 400}
    for row in rows:
        doc = row["request"]
        if doc["id"] != action["id"]:
            continue
        if row["state"] != "open" or row["version"] != action["version"]:
            return {"error": "Refresh before answering.", "status": 409}
        doc["verdict"] = {"by": "jo", "choice": action["choice"], "note": action["note"]}
        name = doc["id"] + ".json"
        path = store / "answered" / name
        path.write_text(json.dumps(doc))
        (store / "open" / name).unlink()
        return record(path)
    return {"error": "No matching request", "status": 404}


if __name__ == "__main__":
    print(json.dumps(run(Path(sys.argv[1]), json.load(sys.stdin))))
