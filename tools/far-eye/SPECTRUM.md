# Spectrum: where a colour comes from

**A colour on a line is a measurement wearing a hue, never a mood.** Every hue names the physical quantity it came from. When the physics
gives no colour, the line says `hue —` with the reason, and invents none.

## The four sources

| source | the physics | example |
|---|---|---|
| temperature | a star's spectral class, its B−V colour, or its kelvin | Betelgeuse, M2: `ember` |
| emission line | a wavelength: Hα 656 nm red, Hβ 486 blue, [OIII] 501 teal, the aurora's 557.7 green and 630.0 red | the Orion Nebula: red over teal |
| reflectance | a planet's own reflected light, from a catalogue | Mars `oxide-red`, Uranus `methane-cyan`, the Moon `grey` |
| no visible light | X-ray, radio, gravitational waves | `hue — because X-ray has no visible band` |

## How it's written

    <word> #rrggbb <class or line> | <spark> mag | light

- **The word** is for reading. A star's is one of these: ember, orange, gold, yellow-white, white, blue-white, blue. A glowing gas is red, teal,
  green or blue, and each planet has its own.
- **The class or line** is for trusting: `M2`, `Hα`. It's what was measured. The kelvin itself is one `truth` away.
- **The swatch** is for computing with, or for a screen. It's worked out by the formulas below, so it's MODELED.
- **The spark** is brightness, which isn't colour: `✺` magnitude −1 and brighter · `✳` to 1 · `*` to 3 · `+` to 5 · `˙` to 6.5, about the faintest an
  eye can see from a dark place · `.` fainter. Venus, Sirius and Pluto are on the one scale.

`--ansi` adds the colours to a terminal that can show them. The plain text is the same with or without it.

A hue has a light clock too: it's the colour the thing had when the light left. Betelgeuse's ember is 550 years old.

## The formulas

- B−V to temperature (Ballesteros 2012): `T = 4600·(1/(0.92·(B−V)+1.7) + 1/(0.92·(B−V)+0.62))`
- Temperature to a swatch: Helland's fit to the Planckian locus, 1,000 to 40,000 K, with its saturation raised so that the swatch agrees with the word.
- Wavelength to a swatch: Bruton's fit to the visible spectrum, 380 to 780 nm.
- Temperature to a word: under 3700 K ember · 5200 orange · 6000 gold · 7500 yellow-white · 9500 white · 30000 blue-white · above that, blue.

One formula for each source, used everywhere, so the same temperature is the same colour on the Sun, Vega and Betelgeuse.
