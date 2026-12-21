"""The sample store supplies lines. The page keeps its own seen marks."""
from datetime import datetime
import json
from pathlib import Path
import sys


def read(store):
    if not store.is_dir():
        return {"error": "The sample store is missing"}
    lines, unreadable = [], 0
    for path in (store / "items").glob("*.json"):
        try:
            row = json.loads(path.read_bytes())
            if row["id"] != path.stem or datetime.fromisoformat(row["at"]).tzinfo is None:
                raise ValueError("Invalid record")
            lines.append(row)
        except (OSError, ValueError, KeyError, TypeError):
            unreadable += 1
    lines.sort(key=lambda row: datetime.fromisoformat(row["at"]), reverse=True)
    return {"lines": lines, "unreadable": unreadable}


if __name__ == "__main__":
    print(json.dumps(read(Path(sys.argv[1]))))
