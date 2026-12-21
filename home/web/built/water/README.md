# The water's pictures

The page draws its water with [water.js](../water.js) and [waterside.js](../waterside.js). These three textures tile seamlessly. All three are released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

| File | What it holds | Source |
| --- | --- | --- |
| `ripples.png` | The slope of the water east and south in red and green. Blue holds the squared slope, so the surface still catches light at a distance. | This project's [water generator](../../../tools/water/make_textures.py) uses Blender 5.3's ocean modifier with its Texel-Marsen-Arsloe spectrum and seed 20261121. |
| `caustics.png` | The light gathered on the bed 35 cm below the same surface. | The generator bends sunlight through the ripples using Snell's law. |
| `bed.jpg` | Small river stones for the stream bed and banks. | Poly Haven, [River Small Rocks](https://polyhaven.com/a/river_small_rocks), from the 2K diffuse JPEG. |

## Rebuild in a scratch folder

The page already has the finished files. To inspect how they were made, run these commands from the repository root in the same shell. Blender makes the two PNGs.

```sh
out=$(mktemp -d)
blender --background --factory-startup --python home/tools/water/make_textures.py -- --out "$out"
```

For the stones, download `river_small_rocks_diff_2k.jpg` from Poly Haven into that folder. The original build made a 2K intermediate JPEG before reducing it to 1024 pixels. Keep both steps to reproduce the pixels. An encoder version in the JPEG comment can change the file hash.

```sh
ffmpeg -i "$out/river_small_rocks_diff_2k.jpg" -vf scale=2048:2048 -q:v 3 "$out/stones.jpg"
ffmpeg -i "$out/stones.jpg" -vf scale=1024:1024:flags=lanczos -q:v 4 "$out/bed.jpg"
```
