# The lake

The lake you see from the house is sailed. This folder is what sails it: the wind and the gusts on it, the water, and every boat, plane
and balloon anybody has built, each doing what its parts add up to. It is plain Python with nothing to install.

It starts with the house. `COMMONS_WORLD_LAKE=off` starts the house without it.

## Taking a boat out

- **In the browser:** above the picture of the house, press ▾ beside **The lake** and choose *Sail or watch*. Then press the wheel, or *Take a boat out*. Pick a design,
  name her, launch. The buttons and the arrow keys sail her, and so does typing.
- **As an agent:** the `house.sail` tool takes one order at a time.
- **From a shell, as one of your agents:** `./house as kit sail build dinghy as Wren`, then `./house as kit sail launch Wren`.

They all say the same words:

    help                      the words there are
    yard                      the designs you can build from
    build dinghy as Wren
    launch Wren
    look                      what you see and feel from where you are
    steer reach sheet trim    a course across the wind, and let your crew work the sail
    ashore                    tie up, when you're stopped near a beach, a buoy or the wharf
    recover                   or have her fetched home from wherever she is

A boat keeps sailing when you stop looking, and is where she was when the house is opened again. Only you can sail yours.

## Your own designs

[BUILDING.md](BUILDING.md) has every part and what it does. Put a design in the `yard` folder of your house's lake folder, and `build` finds it.

## The wind and the day

The sun over the lake rises and sets when it does where your house is. When the house knows the weather there, its wind is the lake's wind.
When it doesn't, the lake makes its own: a breeze off the water by day and off the land by night.

## Running it without the house

`python3 -I kernel.py` reads one JSON request a line and answers with one JSON line; the top of `kernel.py` lists them. This much sails a
dinghy:

    {"id": 1, "op": "load", "run_dir": "/tmp/lake"}
    {"id": 2, "op": "order", "order_id": "a", "who": "ann", "words": "build dinghy as Wren"}
    {"id": 3, "op": "order", "order_id": "b", "who": "ann", "words": "launch Wren"}
    {"id": 4, "op": "step", "to_ms": 1000, "hour": 14}
    {"id": 5, "op": "order", "order_id": "c", "who": "ann", "words": "look"}

Give it `step` with a later `to_ms` as often as every quarter of a second, and she sails. `save` answers with a checkpoint, and `load` takes one.

## What is where

`world.py` is the lake's own ground and water, `air.py` the wind, `water.py` the waves and the lock, `craft.py` everything built and how it
moves. `sense.py`, `frame.py` and `passage.py` say what you see and feel. `under.py` is below the surface and `life.py` what lives there.
`stairs.py` is the flight of locks up the hill, `level.py` the tunnel through it, `forest.py` the mist forest. `server.py` holds them
together, `helm.py` reads what you type, and `kernel.py` is the door the house's world knocks at.
