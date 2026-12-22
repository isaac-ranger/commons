"""Far Eye · spectrum — a hue is a measurement wearing a colour, never a mood (SPECTRUM.md).

Four sources only: temperature (spectral class / kelvin / B−V), an emission line (nm),
a catalogued reflectance, or none. One function gives a hue in three registers, fixed order:

    hue(kind, value) -> (word, physics, hex)      e.g. ("ember", "M2 3500K", "#ff9b4a")

and luminance is its own channel on the spark ladder:

    lum(mag) -> glyph                              e.g. lum(-1.46) -> "✺"

Everything derived here is MODELED (fits to physics, said on the foot); the class, the
kelvin, the wavelength, the magnitude are the measurements and pass through verbatim.
No ANSI in this file: the percept path carries physics tokens and a hex; the render is
the bridge's job .
"""
import math

# ---------------------------------------------------------------- the eye's words
def word_from_T(T):
    """OBAFGKM boundaries, in the eye's words."""
    if T < 3700: return "ember"
    if T < 5200: return "orange"
    if T < 6000: return "gold"
    if T < 7500: return "yellow-white"
    if T < 9500: return "white"
    if T < 30000: return "blue-white"
    return "blue"

def T_from_class(cls):
    """'M2' -> kelvin by interpolating the class letter's decade (0 hot .. 9 cool). MODELED."""
    letters = "OBAFGKMLT"; L = cls[0].upper()          # L and T are the brown dwarfs; Y has no visible light and is not here
    if L not in letters: return None
    sub = int(cls[1]) if len(cls) > 1 and cls[1].isdigit() else 5
    hot = {"O": 50000, "B": 30000, "A": 10000, "F": 7500, "G": 6000, "K": 5200, "M": 3700, "L": 2400, "T": 1300}[L]
    cool = {"O": 30000, "B": 10000, "A": 7500, "F": 6000, "G": 5200, "K": 3700, "M": 2400, "L": 1300, "T": 600}[L]
    return round(hot - (hot - cool) * sub / 10)

def T_from_BV(bv):
    """Ballesteros 2012: T = 4600 (1/(0.92 B−V + 1.7) + 1/(0.92 B−V + 0.62)). MODELED."""
    return round(4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)))

# ---------------------------------------------------------------- swatches (fits; MODELED)
SAT_STRETCH = 2.2   # Helland's fit is white-balanced to 6,600 K (a camera's eye): 3,400 K comes out peach. The eye's
                    # word says ember, and the swatch must agree with the word (coherence) — so saturation is stretched
                    # ×2.2 in HSV, hue untouched. MODELED, said on the foot. Set 1.0 for the camera's version.

def hex_from_T(T, stretch=None):
    """Planckian locus, Helland's piecewise fit (1,000–40,000 K), clamped, saturation stretched (see SAT_STRETCH)."""
    t = max(1000, min(40000, T)) / 100.0
    r = 255 if t <= 66 else 329.698727446 * (t - 60) ** -0.1332047592
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * (t - 60) ** -0.0755148492
    b = 255 if t >= 66 else (0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    r, g, b = (max(0.0, min(255.0, x)) / 255.0 for x in (r, g, b))
    import colorsys
    h, s_, v = colorsys.rgb_to_hsv(r, g, b)
    s_ = min(1.0, s_ * (SAT_STRETCH if stretch is None else stretch))
    r, g, b = colorsys.hsv_to_rgb(h, s_, v)
    return "#%02x%02x%02x" % (int(round(r * 255)), int(round(g * 255)), int(round(b * 255)))

def hex_from_nm(nm):
    """Bruton's visible-spectrum fit, 380–780 nm."""
    w = float(nm)
    if w < 380 or w > 780: return None
    if w < 440: r, g, b = -(w - 440) / 60, 0, 1
    elif w < 490: r, g, b = 0, (w - 440) / 50, 1
    elif w < 510: r, g, b = 0, 1, -(w - 510) / 20
    elif w < 580: r, g, b = (w - 510) / 70, 1, 0
    elif w < 645: r, g, b = 1, -(w - 645) / 65, 0
    else: r, g, b = 1, 0, 0
    f = 0.3 + 0.7 * (w - 380) / 40 if w < 420 else 0.3 + 0.7 * (780 - w) / 80 if w > 700 else 1.0
    c = lambda x: int(round(255 * (x * f) ** 0.8))
    return "#%02x%02x%02x" % (c(r), c(g), c(b))

LINES = {   # nm -> (name, word)
    656.3: ("Hα", "red"), 486.1: ("Hβ", "blue"), 500.7: ("[OIII]", "teal"),
    557.7: ("[OI] aurora", "green"), 630.0: ("[OI] aurora", "red"), 589.0: ("Na D", "amber"),
}

REFLECT = {   # catalogued mean disc colours, MODELED approximations; word first, then swatch
    "mercury": ("grey", "#9a9a9a"), "venus": ("white", "#f2ecd6"), "mars": ("oxide-red", "#b5673a"),
    "jupiter": ("tan", "#c9a97b"), "saturn": ("pale gold", "#e3d2a1"), "uranus": ("methane-cyan", "#9fd3d9"),
    "neptune": ("blue", "#3f5fd0"), "pluto": ("tan", "#c8a77f"), "moon": ("grey", "#b8b8b0"),
    "rock": ("charcoal", "#333333"),
}

# ---------------------------------------------------------------- the one function
def hue(kind, value):
    """(word, physics, hex). kind: 'star' 'class' 'bv' 'nm' 'reflect' — and two absences that are not the same class (SYMBOLS.md):
    'none'    no such hue exists — no visible light (a Y dwarf, X-ray): the line says '— because …'
    'unknown' a visible hue exists and this surface lacks or refuses it (no B−V in the catalogue, mismatched epochs,
              a class the read did not carry, dust the eye cannot see through): the line says '? because …'"""
    if kind == "class":                      # a class letter alone — the kelvin is interpolated from it, MODELED
        T = T_from_class(value)
        return (word_from_T(T), f"{value} {T}K", hex_from_T(T)) if T else ("—", value, None)
    if kind == "star":                       # (class, measured kelvin): the class is the label, the kelvin the measurement
        cls, T = value; T = int(T); return (word_from_T(T), f"{cls} {T}K", hex_from_T(T))
    if kind == "bv":
        T = T_from_BV(float(value)); return (word_from_T(T), f"B−V {float(value):+.2f} {T}K", hex_from_T(T))
    if kind == "nm":
        nm = float(value); name, w = LINES.get(nm, (f"{nm:g}nm", None))
        return (w or "—", f"{name} {nm:g}nm", hex_from_nm(nm))
    if kind == "reflect":
        w, h = REFLECT.get(value, ("—", None)); return (w, f"albedo of {value}", h)
    if kind == "unknown":
        return ("?", str(value) if value else "unknown at this surface", None)
    return ("—", str(value) if value else "no visible hue", None)

def hue_str(kind, value, full=False, label=True):
    """The line form — comfortable, not computative: the word and the swatch lead, the
    measurement's short label follows as plain text (SYMBOLS.md: the class letter is a label, not a quotation);
    the kelvin rides only the full form (truth). label=False gives the word and the swatch alone.
        'ember #ff7604 M1.5'   full: 'ember #ff7604 M1.5 3500K'   none: '— because why'"""
    w, p, h = hue(kind, value)
    if h is None:
        return f"{w} because {p}"                # '— because …' (no such hue) or '? because …' (a hue exists, this surface lacks it) — never filled, never dropped
    label_ = label
    if kind == "reflect":
        label = "albedo"
    elif full:
        label = p
    elif kind in ("star", "class"):
        label = p.split(" ")[0]                  # the class letter carries the colour; the kelvin rides truth
    elif kind == "nm":
        label = p.rsplit(" ", 1)[0]              # the line's name, not its wavelength
    elif kind == "bv":
        label = "B−V " + p.split(" ")[1]
    else:
        label = p
    return f"{w} {h} {label}" if label_ else f"{w} {h}"

# ---------------------------------------------------------------- luminance
LADDER = ((-1, "✺"), (1, "✳"), (3, "*"), (5, "+"), (6.5, "˙"))   # the dim rung is ˙ (dot above), never · — SYMBOLS.md; a house proposal
def lum(mag):
    """The spark ladder: ✺ ≤ −1 · ✳ −1..1 · * 1..3 · + 3..5 · ˙ 5..6.5 · . fainter (SYMBOLS.md)."""
    if mag is None: return "?"
    for top, g in LADDER:
        if mag <= top: return g
    return "."

def lum_str(mag):
    return f"{lum(mag)} mag {mag:+.1f}" if mag is not None else "mag ?"

# ---------------------------------------------------------------- the strip — the file's own demo (the 08-29 carrier gate's specimen)
STRIP = [(("M2", 3500), "Betelgeuse"), (("K1.5", 4290), "Arcturus"), (("G2", 5772), "the Sun"), (("F7", 6015), "Polaris"),
         (("A1", 9940), "Sirius"), (("B7", 12300), "Alcyone"), (("O5", 40000), "a blue giant")]

if __name__ == "__main__":
    print("temperature strip, M→O, three registers on every line:")
    for cls, who in STRIP:
        print(f"  {who:12s} {hue_str('star', cls)}")
    print("lines:", " · ".join(hue_str("nm", nm) for nm in (656.3, 500.7, 486.1, 557.7, 630.0)))
    print("reflect:", " · ".join(f"{k} {hue_str('reflect', k)}" for k in ("mars", "jupiter", "uranus")))
    print("none:", hue_str("none", "X-ray 0.1–0.8nm"))
    print("ladder:", " ".join(f"{lum_str(m)}" for m in (-4.6, -1.46, 0.5, 1.98, 3.4, 5.8, 8.4)))
