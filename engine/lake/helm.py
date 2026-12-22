"""helm.py: the lake's words for someone who has no files of their own.

An order comes from the house's page, an agent's door or a shell as one line of words. words.py reads most of them. This adds what
that leaves out: `help`, the yard's designs by name, `build dinghy as Wren`, and answers that name an order the way it is typed here.

The yard is a folder of designs, one JSON file each: the ones that come with the house (yard/, beside this file), and your own, in a
folder called yard inside the lake's run folder. BUILDING.md says what goes in one."""
import json
import os
import re

HERE = os.path.dirname(os.path.realpath(__file__))

HELP = {
    "": """THE LAKE. One order at a time, in words. It answers with what you would see and feel.
  yard                         the designs you can build from, and what each one is
  build dinghy as Wren         a boat of your own, with a name you choose. She keeps it
  launch Wren                  put her on the water (launch Wren at the Wharf heading 90)
  look                         what you see and feel from where you are. scan raises the glass
  steer 90                     hold a compass course. steer reach, steer close, steer run hold an angle to the wind
  sheet trim                   let your crew work the sail
  chart                        the places on the lake, and where each lies from you
  ashore                       tie up and end the voyage, when you are stopped near a beach, a buoy or the wharf
  recover                      have her brought home from wherever she is
  who, fleet, log              who is out, every craft and whose, and your voyage so far
Several helm orders fit on one line: steer reach sheet trim hike 1
More: help sailing, help engines, help air, help under, help places, help crew""",
    "sailing": """SAILING
  steer <heading>              a compass course, 0 to 359
  steer close|reach|broad|run [port|starboard]     an angle to the wind: 45, 90, 135 or 172 degrees off the bow
  tack, gybe                   put the wind on the other side
  helm <-1..1>                 steer by hand
  sheet <5..90>|in|out|trim    how far the boom is let out
  reef 0|1|2                   make the sail smaller
  board up|down                the centreboard. Up floats her in less water, and she slides sideways
  hike <0..1>                  sit out on the rail to hold her up
  anchor down|up
  right                        stand on the board and bring a capsized boat up
  wind                         the wind as it is now""",
    "engines": """ENGINES, OARS AND ROPES
  throttle <-100..100>         engine or oars. Below nought goes astern
  rope <craft>                 offer or take a rope. Both boats have to say it. rope go lets it go
  lock up, lock down           work the lock on the Cut, from within 80 m of it
  hail <words>                 shout. It carries downwind
  listen                       what you can hear, and on which side""",
    "air": """IN THE AIR
  launch Kite                  a sailplane goes off the hill. launch Kite at the Field needs a tow: rope <craft>
  steer 0 throttle 100 speed 28     a floatplane's run north from the south buoy, and off
  speed <m/s>                  a wing's airspeed
  circle left|right [bank]     level straightens her out
  brakes <0..1>                a sailplane's airbrakes
  height <m>                   her hands work the burner or the throttle toward a height
  burn <0..1>, vent <0..1>     a balloon's two controls. let go leaves the ground
  pibal                        let a toy balloon go, and watch which way each layer of air takes it
  rip                          on the ground: open a balloon's top, so she stays where she lies""",
    "under": """UNDER THE WATER
  over, over close             look over the side
  hand                         put a hand in the water
  dive <m>, surface            for a boat with ballast tanks, such as the submersible
  lamp on|off                  her lamp
  sound                        one echo straight down, if she carries a sounder
  mark <words>                 tie a slate where you are, for whoever comes after""",
    "places": """PLACES TO GO
  chart                        every place, and where it lies from you
  brow                         ashore: walk up and see the whole lake at once. brow shaft goes along the ridge
  flight                       five locks up the hill. work up and work down take her through them a step at a time
  level                        the way through the hill, from the top of the flight. level in, west, east, lamp on
  forest                       the mist forest: forest walk <place>, sit, stand, tie, board, castoff, leave""",
    "crew": """A SHIP WITH A CREW
  build square-rigger as Meridian     then launch her. She has stations, and each one is worked by whoever stands at it
  crew                         who stands where
  crew join <ship> <station>   take a station. You then see what can be seen from there. crew leave gives it up
  set <sail> full|half|furl    how much of a sail is set
  sheet <sail> trim|in|out     a fore-and-aft sail
  brace <sail> trim|round      a square sail's yard. round hauls it over for the other tack""",
}


class No(Exception):
    """Said back to whoever asked."""


def help_words(rest):
    about = " ".join(rest).strip().lower()
    if about not in HELP:
        raise No(f"there's no help on {about!r}. It's one of: " + ", ".join(k for k in HELP if k))
    return HELP[about]


def designs(run):
    """{name: path} of every design in the yard. One of your own takes the place of the house's by the same name."""
    found = {}
    for folder in (os.path.join(HERE, "yard"), os.path.join(run, "yard")):
        try:
            names = sorted(os.listdir(folder))
        except OSError:
            continue
        for fn in names:
            if fn.endswith(".json") and not fn.startswith("."):
                found[fn[:-5].lower()] = os.path.join(folder, fn)
    return found


def design(run, asked):
    found = designs(run)
    path = found.get(re.sub(r"[\s_]+", "-", asked.strip().lower()))
    if not path:
        raise No(f"the yard has no design called {asked!r}. It has: " + ", ".join(sorted(found)))
    try:
        with open(path) as f:
            spec = json.load(f)
    except (OSError, ValueError) as e:
        raise No(f"the yard can't read {os.path.basename(path)}: {e}")
    if not isinstance(spec, dict):
        raise No(f"the yard can't read {os.path.basename(path)}: a design is one JSON object")
    return spec


def yard_words(run):
    rows = []
    for name, path in sorted(designs(run).items()):
        try:
            rows.append(f"{name}: {design(run, name).get('about') or 'no word about her'}")
        except No as e:
            rows.append(f"{name}: {e}")
    return "\n".join(rows + ["`yard dinghy` measures one. `build dinghy as Wren` makes her yours, under a name you choose."])


def spec_for(run, rest):
    """The craft a `build` line asks for: a design's name, then `as` and her own name."""
    low = [w.lower() for w in rest]
    at = low.index("as") if "as" in low else len(rest)
    what, name = " ".join(rest[:at]), " ".join(rest[at + 1:]).strip()
    if not what:
        raise No("build what? `yard` lists the designs. Then: build dinghy as Wren")
    if at < len(rest) and not name:
        raise No(f"what is she called? build {what} as Wren")
    spec = dict(design(run, what))
    if name:
        spec["name"] = name
    return spec


POINTS = ("north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west")
SHORT = ("n", "ne", "e", "se", "s", "sw", "w", "nw")


def read(words):
    """An order as it was typed, with a compass point after `steer` or `heading` made the number the lake takes."""
    out = []
    for w in words.split():
        low = w.lower()
        if out and out[-1].lower() in ("steer", "heading"):
            for names in (POINTS, SHORT, tuple(p.replace("-", "") for p in POINTS)):
                if low in names:
                    w = str(names.index(low) * 45)
                    break
        out.append(w)
    return " ".join(out)


def plain(words):
    """The lake's answers name an order as `lake look`. Here it is typed without the first word."""
    return re.sub(r"`lake ([^`\n]+)`", r"`\1`", words).replace("`lake`", "`look`")
