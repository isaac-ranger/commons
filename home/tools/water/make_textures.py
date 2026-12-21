"""The page's water textures, made in Blender (5.3) with its ocean modifier and nothing drawn by hand.

    blender --background --factory-startup --python home/tools/water/make_textures.py -- --out home/web/built/water

Two pictures, each 512 px square and each one that repeats without a seam:

  ripples.png   a small patch of quiet water. Red and green hold the surface's slope east and south (0.5 is level; a full
                step either way is SLOPE_FULL). Blue holds the slope's square (east squared plus south squared; full is
                MOMENT_FULL). Seen from far off, many ripples fall under one pixel: the picture's smaller copies then hold
                the mean slope there and, in blue, the mean of its square, and the difference between the two is how rough
                the water under that pixel is. So the same water glitters rightly near and far, and never sparkles falsely.
                The page slides the picture along the stream's current, and under the wind for the shiver no single wave carries.
  caustics.png  the light that patch of water throws on a bed a little way under it: sunlight bent through the same surface
                and gathered where it lands. Grey, brightest where the light crowds.

The water comes from the ocean modifier's Texel-Marsen-Arsloe spectrum, the one meant for shallow, sheltered water, at a light
wind; its surface repeats over its own patch by construction (it is a Fourier sum), which is what makes the pictures seamless.
Everything is seeded, so the same script gives the same pictures. They are this project's own work, released CC0.
"""
import sys

import bpy
import numpy as np

SIZE = 512            # pixels a side
PATCH_M = 4.0         # the patch of water the picture covers, metres a side
SLOPE_FULL = 0.6      # the slope that fills red or green (rise over run)
MOMENT_FULL = 0.2     # the squared slope that fills blue (the picture's mean is a fifth of this; under one in a hundred is past it)
SHORTEST_M = 0.09     # waves shorter than a hand is wide are let fade out: at this size they would be grain, not ripples
LONGEST_M = 0.8       # and waves longer than this are taken out: see `band`
BED_M = 0.35          # how far under the surface the bed lies for the caustics, metres
REFRACTION = 1.33     # water's index


def water_heights(seed: int, wind: float, patch: float, alignment: float, scale: float) -> np.ndarray:
    """The modifier's surface as a square grid of heights in metres, repeating at its edges (the last row and column, which
    repeat the first, are dropped)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_plane_add(size=2)
    ob = bpy.context.object
    md = ob.modifiers.new("Ocean", "OCEAN")
    md.geometry_mode = "GENERATE"
    md.spectrum = "TEXEL_MARSEN_ARSLOE"
    md.viewport_resolution = 23          # 23 squared is 529 samples a side: a little over the picture's 512
    md.resolution = 23
    md.spatial_size = int(patch)
    md.size = 1.0
    md.repeat_x = md.repeat_y = 1
    md.depth = 2.0
    md.fetch_jonswap = 60.0
    md.sharpen_peak_jonswap = 0.0
    md.wind_velocity = wind
    md.wave_alignment = alignment
    md.wave_direction = 0.0
    md.damping = 0.5
    md.wave_scale = scale
    md.wave_scale_min = 0.01
    md.choppiness = 0.0
    md.use_normals = False
    md.random_seed = seed
    md.time = 0.0
    mesh = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    co = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    side = int(round(len(co) ** 0.5))
    assert side * side == len(co), "the ocean's grid is square"
    order = np.lexsort((co[:, 0], co[:, 1]))             # by row (y), then along it (x)
    grid = co[order, 2].reshape(side, side)
    seam = max(float(np.abs(grid[:, 0] - grid[:, -1]).max()), float(np.abs(grid[0] - grid[-1]).max()))
    assert seam < 1e-4 * max(1e-6, float(np.abs(grid).max())) + 1e-6, f"the patch repeats at its edges (off by {seam})"
    return grid[:-1, :-1].astype(np.float64)


def resample(grid: np.ndarray, size: int) -> np.ndarray:
    """A repeating grid at another size, exactly: its Fourier terms kept, more or fewer samples taken of them."""
    n = grid.shape[0]
    spectrum = np.fft.fftshift(np.fft.fft2(grid))
    out = np.zeros((size, size), dtype=np.complex128)
    keep = min(n, size) // 2
    c_in, c_out = n // 2, size // 2
    out[c_out - keep:c_out + keep, c_out - keep:c_out + keep] = spectrum[c_in - keep:c_in + keep, c_in - keep:c_in + keep]
    return np.real(np.fft.ifft2(np.fft.ifftshift(out))) * (size * size) / (n * n)


def band(height: np.ndarray, patch: float, shortest: float, longest: float) -> np.ndarray:
    """The same water keeping only its ripples: each Fourier term is weighed down the shorter its wave is than `shortest`, and
    the longer it is than `longest`.

    The long ones go because the picture repeats. A wave as long as the patch comes round exactly once in every copy, so from
    far off, where a copy is a few pixels wide, the copies' long waves stand in rows and the water wears a net. With nothing
    longer than a fifth of the patch, a copy seen small is simply level, and the page lays the picture at several sizes to
    make the longer ripples out of the same short ones."""
    n = height.shape[0]
    k = 2 * np.pi * np.fft.fftfreq(n, d=patch / n)
    k2 = k[None, :] ** 2 + k[:, None] ** 2
    weight = np.exp(-k2 / (2 * np.pi / shortest) ** 2) * (1.0 - np.exp(-(k2 / (2 * np.pi / longest) ** 2) ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(height) * weight))


def slopes(height: np.ndarray, patch: float) -> tuple[np.ndarray, np.ndarray]:
    """Rise over run east (along a row) and south (down the rows), taken from the repeating grid's own Fourier terms."""
    n = height.shape[0]
    k = 2 * np.pi * np.fft.fftfreq(n, d=patch / n)
    spectrum = np.fft.fft2(height)
    dx = np.real(np.fft.ifft2(spectrum * (1j * k)[None, :]))
    dy = np.real(np.fft.ifft2(spectrum * (1j * k)[:, None]))
    return dx, dy


def caustics(dx: np.ndarray, dy: np.ndarray, patch: float, bed: float) -> np.ndarray:
    """Sunlight from straight overhead, bent at each point of the surface and landed on a level bed: where rays crowd it is
    bright. Rays that leave one edge of the patch land by the other, so this repeats as the water does."""
    n = dx.shape[0]
    # the surface's upward normal is (-dx, -dy, 1) made a unit; a ray coming straight down bends toward it (Snell)
    norm = np.sqrt(dx * dx + dy * dy + 1.0)
    nx, ny, nz = -dx / norm, -dy / norm, 1.0 / norm
    eta = 1.0 / REFRACTION
    cos_i = nz                                             # the ray is (0, 0, -1), so its angle to the normal is the normal's own lean
    k = 1.0 - eta * eta * (1.0 - cos_i * cos_i)
    rx = (eta * cos_i - np.sqrt(k)) * nx                   # the bent ray: eta * ray + (eta * cos_i - sqrt(k)) * normal
    ry = (eta * cos_i - np.sqrt(k)) * ny
    rz = -eta + (eta * cos_i - np.sqrt(k)) * nz
    cell = patch / n
    ys, xs = np.mgrid[0:n, 0:n].astype(np.float64)
    lx = xs + (rx / -rz) * bed / cell                      # where each ray lands, in cells
    ly = ys + (ry / -rz) * bed / cell
    x0, y0 = np.floor(lx).astype(np.int64), np.floor(ly).astype(np.int64)
    fx, fy = lx - x0, ly - y0
    light = np.zeros((n, n), dtype=np.float64)
    for ox, oy, w in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        np.add.at(light, ((y0 + oy) % n, (x0 + ox) % n), w)
    # a touch of softening, as a sun that is not a point gives (two cells wide, done in the repeating picture's own terms)
    f = np.fft.fftfreq(n)
    soft = np.exp(-2.0 * (np.pi * 1.1) ** 2 * (f[None, :] ** 2 + f[:, None] ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(light) * soft))


def save(path: str, channels: list[np.ndarray]) -> None:
    """Write 0..1 arrays as an 8-bit PNG (one array: grey; three: colour). Row 0 of the arrays is the picture's top row."""
    n = channels[0].shape[0]
    rgba = np.ones((n, n, 4), dtype=np.float32)
    for i in range(3):
        rgba[:, :, i] = np.clip(channels[i if len(channels) > 1 else 0], 0.0, 1.0)
    image = bpy.data.images.new("out", width=n, height=n, alpha=False, float_buffer=False, is_data=True)
    image.pixels.foreach_set(np.flipud(rgba).ravel())      # Blender's rows run from the bottom
    image.filepath_raw = path
    image.file_format = "PNG"
    scene = bpy.context.scene
    scene.render.image_settings.color_mode = "RGB" if len(channels) > 1 else "BW"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 100
    scene.view_settings.view_transform = "Standard"
    image.save_render(path, scene=scene)                   # (save_render honours the mode above; the numbers are data, not colour)
    bpy.data.images.remove(image)


def main() -> None:
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = args[args.index("--out") + 1] if "--out" in args else "."
    height = band(resample(water_heights(seed=20261121, wind=3.0, patch=PATCH_M, alignment=0.0, scale=0.25), SIZE), PATCH_M, SHORTEST_M, LONGEST_M)
    height -= height.mean()
    dx, dy = slopes(height, PATCH_M)
    spread = float(np.sqrt((dx * dx + dy * dy).mean()))
    # the picture is set to a known liveliness, whatever the modifier's own units gave: a root-mean-square slope of SLOPE_FULL / 3
    gain = (SLOPE_FULL / 3.0) / spread
    height, dx, dy = height * gain, dx * gain, dy * gain
    top = float(np.abs(height).max())
    square = dx * dx + dy * dy
    save(f"{out}/ripples.png", [0.5 + 0.5 * dx / SLOPE_FULL, 0.5 + 0.5 * dy / SLOPE_FULL, square / MOMENT_FULL])
    light = caustics(dx, dy, PATCH_M, BED_M)
    light = light / light.mean()
    save(f"{out}/caustics.png", [np.clip(light / 3.0, 0.0, 1.0)])   # mean light is a third of full, so the bright seams have room
    clipped = float((np.abs(dx) > SLOPE_FULL).mean() + (np.abs(dy) > SLOPE_FULL).mean()) / 2
    print(f"WATER_TEXTURES ok: {SIZE} px, patch {PATCH_M} m, slope rms {SLOPE_FULL / 3.0:.3f} (full {SLOPE_FULL}), {clipped:.4%} of slopes past full, "
          f"mean square {float(square.mean()):.4f} (full {MOMENT_FULL}, {float((square > MOMENT_FULL).mean()):.3%} past it), "
          f"height to {top * 1000:.1f} mm, caustics peak {float(light.max()):.2f} x mean, {float((light > 3.0).mean()):.4%} past full")


main()
