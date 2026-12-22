# Notices for the far eye

This folder can be copied anywhere. Keep this file with it.

- **sgp4** 2.27 by Brandon Rhodes, in `lib/sgp4/`: MIT, its licence below. It works out where a satellite is.
- **God's Eye View** by Bilawal Sidhu ([bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view)): MIT, its licence below. The far
  eye grew from it.
- The rest was made for the house this folder comes from, and is passed on under that repository's licence, the last one below.

## Whose readings the far eye shows

The far eye asks these for their open data and shows what they answer. None of it ships in this folder but the star catalogue's rows.

- Planes: [adsb.lol](https://adsb.lol) and the volunteers whose receivers feed it, under the Open Database License (ODbL 1.0).
- Ships: Source: [Fintraffic / digitraffic.fi](https://www.digitraffic.fi/en/), licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Satellites: [CelesTrak](https://celestrak.org). Earthquakes: the U.S. Geological Survey.
- Hot spots: NASA's Fire Information for Resource Management System ([FIRMS](https://earthdata.nasa.gov/firms)), part of NASA's Earth science data.
- The Moon, planets, spacecraft and asteroids: NASA/JPL's Horizons and CNEOS. The Sun and aurora: NOAA's Space Weather Prediction Center.
- Gravitational waves: GraceDB, from the LIGO, Virgo and KAGRA collaborations.
- The stars and landmarks in `etc/catalogue/` were read from the SIMBAD database, CDS, Strasbourg, France.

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

## The far eye's own licence

```
MIT License

Copyright (c) 2026 the Commons authors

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
```
