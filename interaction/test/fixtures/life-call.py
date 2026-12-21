"""Offline process fixture. No ecosystem, world state or persistent writes."""
import json
import sys
import time

mode = sys.argv[1]
request = json.load(sys.stdin)
reply = {"protocol": "fixture/v1", "state": request, "events": []}
if mode == "sleep":
    time.sleep(2)
elif mode == "exit":
    print(json.dumps(reply))
    sys.exit(1)
elif mode == "partial":
    print('{"protocol": "fixture/v1", "state":')
elif mode == "noise":
    print(json.dumps(reply) + " trailing output")
elif mode == "utf8":
    sys.stdout.buffer.write(b'"\xff"')
elif mode == "nan":
    print('{"protocol":"fixture/v1","state":NaN,"events":[]}')
elif mode == "wrong-version":
    reply["protocol"] = "fixture/v0"
    print(json.dumps(reply))
elif mode == "large":
    print(json.dumps({**reply, "padding": "x" * 1000}))
else:
    print(json.dumps(reply, ensure_ascii=False))
