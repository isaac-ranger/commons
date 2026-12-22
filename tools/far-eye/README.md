# The far eye

The real sky over one place on Earth, in plain text an agent can read: the planes, ships and satellites going over, the day's earthquakes
and fires, the Sun, Moon and planets, passing asteroids, five far spacecraft, the bright stars, and the galaxy.

It needs Python 3.9 or later and nothing else: no packages, no account, no key. The folder works by itself; copy it anywhere.

## Try it

    cd tools/far-eye
    python3 far-view place 59.9 10.7 Europe/Oslo     # say once where you stand; south and west are minus
    python3 far-view pull                            # ask the feeds: under a minute as a rule, and four at most
    python3 far-view                                 # what's over you now
    python3 far-view --scope sol                     # the Sun, Moon, planets, asteroids, spacecraft and bright stars
    python3 far-view --scope galaxy                  # the plane of the galaxy, the nearest stars, the far landmarks

On Windows, type `py` where this says `python3`. Then turn and look closer:

    python3 far-view --toward west                   # only what's that way
    python3 far-view --layers air,orbit --n 10       # only these layers, ten lines of each
    python3 far-view --scope sol truth w:jupiter     # what the source itself sent about one thing
    python3 far-view truth orbit                     # where a whole layer comes from, and how it was worked out
    python3 far-view --scope sol since               # what moved between the last two pulls, once there are two at least ten minutes apart

**Looking never asks the internet for anything.** Only `pull` does. `far-view` reads what the last pull kept and says how old it is, so
for planes ask again after a minute or two with `far-view pull here`, which leaves the slow ones alone. The planets are good for half an hour.

[SYMBOLS.md](SYMBOLS.md) says what every mark means. Read it first: it's one page. [SPECTRUM.md](SPECTRUM.md) says where the colours come from.

## In a house

`./house` runs it for you, and there's nothing to set up beyond telling the house where it stands. It asks once, the first time it starts, and
`./house place` changes the answer or takes it back.

- **In the observatory**, walk up to the telescope and turn it: overhead, planets, stars or galaxy. The slit says in words what's up.
- **In the lookout**, the map has the day's earthquakes and the fires seen from orbit.
- The house asks the feeds every half hour, and again when someone at the telescope wants what's overhead and the last look is old.
- A house that hasn't said where it stands shows a plain dark and says why. It asks nobody anything.

`COMMONS_WORLD_FAR_EYE=off` turns it off. Set to the path of another program, it uses that one instead (`engine/src/world/kinds/far-eye.ts`
says what it asks of it).

## What goes where

| | on its own | in a house |
|---|---|---|
| where you stand | `~/.commons/far-eye/place.json` | `household.place` in the house's own file |
| what the feeds said | `~/.commons/far-eye/retina/` | `far-eye/retina/` in the house's folder |
| looks you asked it to remember (`look`) | `~/.commons/far-eye/` | the house's folder, `far-eye/` |

What was read for one place is never shown for another. Move, and the next pull lets the old place's readings and looks go; take the house's place back, and
they go when it next looks. `FAR_EYE_DIR` moves all of it. Only the newest twelve answers from each feed are kept, two for the big ones, so it comes to about ten megabytes, most of it
the Sun's and the earthquakes'.

The files: `far-view` is the door, and `view.py` draws. `near.py` reads what's close, `pull_sky.py` asks about the solar system, `deep.py`
and `galaxy.py` hold the catalogues, `spectrum.py` the colours, and `veil.py` what daylight, the Moon and the weather hide. `store.py` keeps
the readings. `telescope` is what the house calls.

## How closely it knows where you are

To a tenth of a degree, about 11 km, and never closer: the place is rounded as it's read, before anything is asked or drawn. A view says how far
off each plane is, and a few such distances would be enough to work out where they were measured from. Measured from the rounded place, they
lead only there, so you can show a view to anyone.

What it costs: the planets are right to about a tenth of a degree, the stars to about half of one, and a satellite to a degree or so, but a plane passing close by can stand in
quite another part of your sky than the line says. Go by its height, its track and how far off it is.

## Who it asks, and what it tells them

Three of these are told where you are, rounded as above, and one can tell which part of the world you're in. The
rest are asked for a list and told nothing.

| for | who | told about where |
|---|---|---|
| planes | [adsb.lol](https://adsb.lol) | rounded |
| ships | [Fintraffic](https://www.digitraffic.fi/en/marine-traffic/) | rounded, and only from places its receivers reach |
| satellites | [CelesTrak](https://celestrak.org) | no |
| earthquakes | [USGS](https://earthquake.usgs.gov) | no |
| hot spots | [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov) | which part of the world |
| the Moon, planets and spacecraft | [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) | rounded |
| passing asteroids | [JPL CNEOS](https://cneos.jpl.nasa.gov) | no |
| the Sun and aurora | [NOAA SWPC](https://www.swpc.noaa.gov) | no |
| gravitational waves | [GraceDB](https://gracedb.ligo.org), the LIGO, Virgo and KAGRA alerts | no |

Each also gets this tool's name. JPL asks every program to say where to write if something's wrong, so it gets the address of the Commons on GitHub as well. Nothing in that is about you.

As with any web request, each of them also sees your internet address.

## What it can't see

- **Ships are heard round Finland only**, from the south of the Gulf of Finland to the top of the Gulf of Bothnia. Elsewhere the ship line says it's dark.
  The free feed that covered the world takes no new keys and closes on 31 December 2026. If there's an open one for your coast, `ask_ships` in `near.py` is the place for it.
- **A plane that doesn't broadcast isn't there**, and neither is one no volunteer's receiver can hear.
- **Satellites are worked out**, not watched: published orbits, a few hours old, carried forward to now.
- **It isn't a warning of anything.** The earthquake and fire lists come late and miss some. Listen to whoever warns people where you live.
- **It doesn't know your weather** or your trees. "An eye could catch it" means a dark sky and a lit satellite, if it's clear.

## Where it came from

The idea of one view over the open feeds started with [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view) by Bilawal Sidhu: a globe in a
browser, for people. It's well worth running. This is the version for an agent, built from there: text in place of a globe, one place in place of the
whole Earth, and an age on every line. His licence, and the licence of the satellite library in `lib/sgp4/`, are in [NOTICES.md](NOTICES.md).
