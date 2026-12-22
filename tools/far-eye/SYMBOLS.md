# Symbols: what each mark means

One mark, one meaning. A mark tells you what kind of thing follows before you read it, so you can sort a field at a glance and read only
the ones you want. Every line of a layer has the same fields in the same order, and the fields never move.

## The marks

| mark | it means | example |
|---|---|---|
| `letter:id` | what you hand to `truth` to see what the source itself sent about it; the letter is the kind of thing | `a:4bb46f` |
| `[NAME · role]` | the thing's name, and why it's on the page if something picked it out. A plane's, ship's or satellite's is whatever its source calls it, cleaned | `[PROXIMA CEN · nearest voice]` |
| `« »` | words the source wrote, carried as they came: control characters stripped, and capped. Never a value the eye worked out, and never the eye speaking to you | `«HELSINKI»` |
| `( )` | the eye's own label for a number: what it is, or where it came from | `closing 5.5km/s (radial)` |
| `±` | the source's own doubt about when an asteroid comes closest: days, then hours and minutes | `±4d 21:45` |
| `?`, then `because` | there is such a value, and it isn't here: nothing read, or the source doesn't carry it | `mag ? because SIMBAD carries no V` |
| `—`, then `because` | there is no such value: the question doesn't apply | `hue — because X-ray has no visible band` |
| `✺ ✳ * + ˙ .` | how bright it looks, brightest first, on one scale for everything in the sky | `✳ mag -0.1` |
| `#rrggbb` | the colour, worked out from the physics; it always stands beside its word (SPECTRUM.md) | `ember #ff7600` |
| `↑ ↓` | climbing or sinking, in feet a minute | `33000ft ↑960fpm` |
| `ℓ b` | the galaxy's own longitude and latitude | `ℓ 6° b -1°` |
| `→` | from this, to that | `0.8237AU → 0.8241AU` |
| `Δ` | what changed between two looks (`since`), never how things stand | `Δ e:psp` |
| `…` | a cut: how many lines aren't shown, and which | `… 78 more, farther off` |
| `⋯` | what the eye has to own up to: what was worked out, what wasn't read, what can't be known | `⋯ weather not read` |
| `MODELED` | worked out, not observed | `up 46° WSW MODELED` |
| `\|` and `·` | between fields; between clauses inside one | |

## The two clocks

- `fix`: how old the news is. For a plane or a ship, how long ago it was heard. For a satellite, the age of the published orbit it's worked
  out from. For everything else, how long ago the feed was asked.
- `light`: how old the light is that reaches you. A plane's is microseconds, Jupiter's is most of an hour, Betelgeuse's is 550 years.

Planes, ships, satellites, the Moon, the planets and the far spacecraft end with both. These don't:

- **Earthquakes, hot spots, asteroids, the Sun's news and gravitational waves** have `fix` only. The line says for itself when the thing happened,
  or will.
- **Stars and the galaxy** have `light` only. They're worked out from a catalogue and the clock, and the line under the layer says so.
- **A space station that isn't up** has neither. It gives its next pass instead.

Nothing you see is now.

## The letters

| letter | thing | view |
|---|---|---|
| `a:` `v:` `o:` | an aircraft, a vessel, a thing in orbit | `here` |
| `q:` `x:` | an earthquake, a hot spot seen from orbit | `here` |
| `w:` `r:` `e:` | the Moon or a planet, an asteroid passing, one of our own spacecraft | `sol` |
| `s:` `b:` | the Sun's news, a gravitational wave | `sol` |
| `d:` | a bright star or a deep-sky mark | `sol` |
| `g:` `n:` `f:` | the galaxy's plane and compass, a neighbouring star, a far landmark | `galaxy` |

## Reading one line

    a:407c26 [TOM9305] | up 1° SSE · 20.1nm off | 2700ft ↓768fpm | trk 257° WSW · 140kn | large «B38M» «G-TUMU» | fix 33s · light 124µs

An aircraft calling itself TOM9305, one degree above your horizon to the south-south-east and 20 nautical miles away; 2,700 feet up and
sinking; flying west-south-west at 140 knots; a large one, which its own transponder calls a B38M, registered G-TUMU. It was heard 33
seconds ago, so it's a mile or so on from there by now.
