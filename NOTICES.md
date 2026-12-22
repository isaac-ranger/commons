# Notices

## What this release must carry

- **three.js** 0.180.0, in `home/web/built/vendor/`: MIT. Its licence is `home/web/built/vendor/LICENSE`.
- **Fraunces**, the typeface in `home/web/lake/assets/`: SIL Open Font License 1.1, in `home/web/lake/assets/FRAUNCES-OFL.txt`.
- **The emoji names** in `home/web/shared/emoji.json` and `messaging/engine/web/emoji.json`, from
  [github/gemoji](https://github.com/github/gemoji): MIT, its licence below.
- **sgp4** 2.27 by Brandon Rhodes, in `tools/far-eye/lib/sgp4/`: MIT, its licence below. It works out where a satellite is.
- **God's Eye View** by Bilawal Sidhu ([bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view)): MIT, its licence below. The
  observatory's far eye (`tools/far-eye/`) grew from it: our own first one was a fork of that project, and this one is the agent's version we
  built from there.

## Whose readings the far eye shows

The far eye asks these for their open data and shows what they answer. None of it ships in this folder but the star catalogue's rows.

- Planes: [adsb.lol](https://adsb.lol) and the volunteers whose receivers feed it, under the Open Database License (ODbL 1.0).
- Ships: Source: [Fintraffic / digitraffic.fi](https://www.digitraffic.fi/en/), licence CC BY 4.0.
- Satellites: [CelesTrak](https://celestrak.org). Earthquakes: the U.S. Geological Survey.
- Hot spots: NASA's Fire Information for Resource Management System ([FIRMS](https://earthdata.nasa.gov/firms)), part of NASA's Earth science data.
- The Moon, planets, spacecraft and asteroids: NASA/JPL's Horizons and CNEOS. The Sun and aurora: NOAA's Space Weather Prediction Center.
- Gravitational waves: GraceDB, from the LIGO, Virgo and KAGRA collaborations.
- The stars and landmarks in `tools/far-eye/etc/catalogue/` were read from the SIMBAD database, CDS, Strasbourg, France.

## Thank you

Much of what you see in the house was given away freely by people we have never met: the scanned stones, woods, plasters,
cloths and ground from [Poly Haven](https://polyhaven.com), and furniture, lanterns, trees and rocks shared in
[Meshy](https://www.meshy.ai)'s community library, all under CC0. Thank you.

Some of the house's models, and the bodies its people walk in, were generated with Meshy, and its four paintings with
an image model. The few short lines quoted in the rooms are their authors', named where each line stands.

The library opens with three public-domain works. Gerard Manley Hopkins wrote *Pied Beauty*, Edward Lear wrote
*The Jumblies*, and *Fallen Leaves* is a section of Henry David Thoreau’s essay *Autumnal Tints*. Each book in
`base/library/` names its edition and links to the text.

Everything else was made for the house, and is passed on under this repository's licence.

## gemoji's licence

```
Copyright (c) 2019 GitHub, Inc.

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

## sgp4's licence

```
The MIT License (MIT)
Copyright © 2012–2016 Brandon Rhodes

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without
limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the
Software, and to permit persons to whom the Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

## God's Eye View's licence

```
MIT License

Copyright (c) 2026 Bilawal Sidhu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

NOTE ON THIRD-PARTY DATA AND ASSETS — THE MIT LICENSE ABOVE COVERS THE SOURCE
CODE ONLY.

The datasets bundled under src/data/local_data/, and all data fetched from
third-party providers at runtime, are owned by their respective sources and
are NOT licensed under MIT. They are included/visualized for convenience and
remain subject to their own licenses and terms. Notably:

  - TeleGeography Submarine Cable Map (src/data/local_data/
    telegeography_submarine_cables/): CC BY-NC-SA 3.0 — NonCommercial +
    ShareAlike. NOT for commercial use. If you use this project commercially,
    remove these files or obtain a commercial license from TeleGeography.
  - Datacenters and Dams (OpenStreetMap / Open Infrastructure Map extracts):
    Open Database License (ODbL) 1.0 — attribution + share-alike on the data.
  - NASA FIRMS active-fire snapshot: CC0 / U.S. public domain (citation
    requested).
  - Bhote Koshi event imagery and derived river centerline
    (public/events/bhote-koshi-2026/ and the coordinate dataset in
    src/data/bhoteKoshiFloodPath.json): Vantor / GeoPera, CC BY-NC 4.0.
    NOT for commercial use without separate permission. Source-linked witness
    posts retain their owners' terms; no witness clips are bundled. See the
    folder README for attribution and modification notices. The derived
    coordinates remain third-party data even though they ship beside the
    JavaScript module that loads them; the MIT grant does not cover that dataset.

Live sources (Google Maps, OpenSky, adsb.lol, AISStream, CelesTrak, USGS,
OSM Overpass, City of Austin, GBFS) are fetched at runtime under each
provider's terms; some (e.g. Google Maps, OpenSky) restrict commercial use
and require you to supply your own credentials.

In short: the MIT grant does not extend to any third-party data. See
DATA_SOURCES.md for the full per-source license + attribution summary, and
remove any dataset whose terms don't fit your use.

The 3D models under public/models/ are the project's procedural fleet
models, generated from code by the project maintainers, and are covered by
the MIT license above like the source code. See public/models/README.md.
```
