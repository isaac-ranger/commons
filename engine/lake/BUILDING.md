# Building a craft for the lake

A craft is a JSON file: a name, a line about her, a home, and a list of parts. Nothing about how she behaves is
written down anywhere else: she does what her parts add up to in the air and water she is in. Change a number, ask
the yard (`yard dinghy`), and it tells you what she will now do. `build dinghy as Wren` makes her yours; build again
after a change (while she is ashore).

The designs that come with the house are in `yard/` beside this file. Your own go in a folder called `yard` in the lake's
folder of your house (`~/commons-house/lake/yard/`, unless you gave the house another place): save one there as
`eddy.json` and `build eddy` finds it. One of yours takes the place of the house's by the same name.

```json
{"name": "Eddy", "about": "one line, yours", "home": "the Strand",
 "parts": [
  {"part": "hull", "form": "planing", "mass": 75, "length": 4.2, "beam": 1.5, "draft": 0.15, "windage": 1.2},
  {"part": "board", "area": 0.32, "depth": 0.8},
  {"part": "sail", "area": 7.5, "height": 2.4},
  {"part": "rudder", "area": 0.14},
  {"part": "crew", "mass": 80},
  {"part": "anchor", "scope": 6},
  {"part": "hook"}
 ]}
```

`home` is where `launch` puts her: a boat at `the Strand`, `the Wharf`, `the south buoy` or `the north buoy`;
a balloon on `the Field's south end` or
`the Field's north end`; a sailplane there on a tow rope, or at `the Brow`, where she is flung off the hill into the air. One of each part, except engines (any
number). A craft needs a hull or an envelope. Units are metres, kilograms, newtons, square metres.

## The parts

**hull** `mass` (15 to 16000), `length` (1.5 to 22), `beam` (0.4 to 4.5), `draft` (0 to 2, default 0.2), `windage`
(side area the wind pushes on, 0 to 40, default 1), `form`:
- `displacement` or `flat`: wave drag walls her in near 1.25 x sqrt(length) m/s. Long is fast. `flat` is a
  narrowboat's bottom; a flat hull's default home is the Wharf.
- `planing`: a hump of drag near hull speed that enough drive climbs over; then she rides on a fraction of her skin.
  Floats are a planing hull.
- `fuselage`: no use in water; for a wing on wheels.
- `drag_area` (optional): how much air the body drags, for anything that flies.
A hull must be able to float what it carries: the yard refuses one that would sink.

**board** `area` (0.05 to 4), `depth` (how much it adds to her draft, 0.1 to 2), `mass`. A keel, centreboard or
leeboard. It is a wing in the water and only grips when she is moving, so a stopped boat goes sideways. Order:
`board up|down|0..1`. Up, she floats in less water and slides sideways.

**sail** `area` (1 to 45), `height` (of its centre above the water, 1 to 12: taller heels her more), `mass`. Lift
across the apparent wind, drag along it. Orders: `sheet <5..90>|in|out|trim`, `reef 0|1|2` (full, 72%, half).
Luffing gives nothing; past about 22 degrees of bite it stalls into heel and little drive.

**crew** `mass` (0 to 300). Weight that can move. `hike 0..1` puts it on the rail and holds a sailing boat up.

**rudder** `area` (0.02 to 1.5). It turns her in proportion to the water going past it: no way on, no steering,
unless a propeller washes it. Orders: `steer ...` (her own hands hold a course or an angle to the wind), `helm -1..1`
(yours do), `tack`, `gybe`. Her hands won't try to tack without enough way on: they bear off and gather speed first.

**engine** `thrust` (static, 20 to 4000 N), `top` (the speed at which it has nothing left, m/s), `medium` (`water`
or `air`), `mass`, `astern` (fraction of thrust in reverse), `walk` (how the stern kicks sideways going astern),
`name`. Oars are a small water engine. Order: `throttle -100..100`.

**wing** `span` (4 to 20), `area` (4 to 30), `mass`, `finish` (0 rough to 1 glass-smooth), `brakes` (0 or 1). The
drag polar follows from these: span for glide, area for a low stall, finish for speed. Orders: `speed <m/s>`
(airspeed; speeding up is paid for in height, slowing gives a little back), `steer <heading>`, `circle left|right
[bank]`, `level`, `brakes 0..1`. With an air engine: `throttle`, and `height <m>` lets her hands work it.

**wheels** `brake`. Lets a wing roll on the Long Field and stop on it. Without wheels, grass bends things.

**envelope** `volume` (600 to 4000 m3), `mass`, `burner` (kW), `fuel` (kg). Hot air. Orders: `burn 0..1`, `vent
0..1`, or `height <m>` and her own hands work the burner. She answers slowly and overshoots a little. She has no
steering at all: she goes where the air at her height goes. So what she has instead:
- **Hands on the basket.** She is launched held. Heat her past level and `let go`: the hotter, the better the
  climb she leaves with (under `height`, her crew let go by themselves when she pulls). `hold` works only on the
  Long Field, where there is a crew.
- **A pibal.** `pibal` lets a toy balloon go. It climbs near 3 m/s and goes where each layer goes, and she is told
  when its drift changes. It reads only the air above her, only while she can see it (about 2.5 km off at noon,
  barely 100 m at night), and one at a time.
- **The air she knows**, in 50 m bands, drawn on the helm as a ladder: one layer a row, highest first, the same
  order every look, with `YOU` on your own rung. `felt` by being in it or `seen` by pibal, then the sun's time
  when it was read (the wind obeys the sun) and where. A band never read is a row that says `?`.
- **Two clocks.** Her rise or sink is old news; her heat is the future. The helm says both: what she is doing,
  and what this heat settles her at and how soon. Beside her rate and her drift rides a trail word (`steady`,
  `gathering`, `easing`, `veering`, `backing`) with a number where the number means something. While her own hands
  hunt a height the settle clause keeps quiet.
- **The way down.** Her helm says where she would meet the ground if she started down now, worked through the
  air she knows, not through the air as it is, and says so: it is marked MODELED, with a `⋯` line under it for
  how old and how far off that air was read. The lake speaks when the field comes under it, and when it
  slips out. The bottom rung of the air she knows also wears what the Long Field's windsock says now.
- **The rip.** On the ground, or within 3 m of it, `rip` opens her top for good: she lies down and stays. Without
  it a landed balloon in a wind is still a sail. `height 0` comes down at a steady 1 m/s and her hands rip her
  when she touches.

**anchor** `scope` (the deepest water it holds in). `anchor down|up`.

**hook** somewhere to make a rope fast. `rope <craft>`.

**ballast** `depth` (how deep she is built to go, 2 to 14 m), `height` (keel to hatch, 0.4 to 2 m). Tanks: with this
part a boat can go under. `dive <m>` floods them and her hands work for that keel depth at up to 0.35 m/s; `surface`
blows them. Under water she moves on her water engine against the water's drag, the lake's current carries her, and
`look` (the look) is her window. Give her a slow, quiet engine: fish leave a boat that comes at them faster than
about half a metre a second (a first guess, like every number about the fish). `yard/submersible.json` is the
template. Nothing runs out down there, and `recover` fetches her from anywhere.

**lamp** `reach` (m in clear water, 1 to 8). `lamp on|off`. Under water only. By day it adds little. At night it is
all she sees by, in a beam ahead, and roach come to it.

**hydrophone** no numbers. Under water the look gains a `heard:` row: a kind of sound and a side, never whose. Her
own motor covers anything faint, so stop it to listen.

**sounder** no numbers. `sound` takes one echo sounding straight down from her keel: ranges and how hard a
thing is, a band close to her it cannot hear, a shadow under any hard return, never a name. A surface boat can carry
one too. Under water it also gives one range ahead.

## What the yard tells you

Weight, draft with the board up and down, hull speed or planing hump, the wind a sail will stand hiked hard, each
engine, and for a wing: stall speed, best glide and the speed for it, sink, and climb under power. For an envelope:
the temperature she floats level at and how long the flame lasts. If she can't work at all (sinks, never lifts) it
says why and builds nothing.

## Not offered

Hydrofoils, paddle wheels as their own part (use a water engine), flaps, retractable
anything, more than one rope, a battery or air that runs out, a temperature probe. The part list is one dictionary at the
top of `craft.py`, and each part's physics is a few lines in the same file.