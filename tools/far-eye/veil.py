"""Far Eye · veil — the observer's window, applied before the geometry.

The eye computes what stands above the horizon; a perceiver outdoors sees less: daylight, the
Moon's glare, the roofline, the city's glow, the weather. The veil composes those from facts the
house already holds and says, in words, what this place can actually see now — and never invents
a condition no instrument supports. Where the place is unmeasured, the veil says so instead.

    v = veil.compose(as_of, anchor, moon=None, weather=None)
        moon    {"illu": percent lit, "alt": deg, "az": deg, "fix_age_s": s} — the solar scope's own Moon
                line, handed in by the trunk; None = the Moon was not read in this frame
        weather {"sky": "sunny"|"cloudy"|…, "temp_f": 74, "at": iso} — the house's own weather line
                (veil.weather() reads it); None = not read
    v.headline   what a perceiver can see now, and when dark comes — the breath opens with this
    v.word(alt, az, mag=None) -> "" | "behind the roof" | "too faint for here" | "washed by the Moon"
                 one word for a mark, only when the relevant instrument supports it
    v.dark       True when the Sun is 18° down — the only time the faint sky is there to be seen
    v.foot       the honesty: what was read, what is unmeasured, the rules (MODELED, coarse)

The place's constants, all optional in etc/far-eye.json (absent = unmeasured, said so on the foot):
    "horizon":      [{"az_from": 200, "az_to": 250, "alt": 15, "what": "the neighbour's roof"}, …]
    "limiting_mag": 4.0     the place's naked-eye floor on a clear, moonless night
"""
import json, os, re, sys
import store
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deep

HERE = os.path.dirname(os.path.abspath(__file__))
CFG_PATH = os.path.join(HERE, "etc", "far-eye.json")
WEATHER_PATH = os.environ.get("FAR_EYE_WEATHER")               # a file with {"sky": "cloudy", "temp_f": 61, "at": iso}, if the house has one
DARK_DEG = -18.0                                            # astronomical twilight's end: the Sun 18° down

def cfg():
    try: return json.load(open(CFG_PATH))
    except Exception: return {}

def sun_walk(as_of, anchor, want_dark, hours=24):
    """The next time the Sun crosses 18° down (want_dark) or back up — 10-min walk, last step interpolated."""
    prev = deep.sun_altaz(as_of, anchor)[0]
    for k in range(1, hours * 6 + 1):
        t = as_of + timedelta(minutes=10 * k)
        alt = deep.sun_altaz(t, anchor)[0]
        if (want_dark and prev > DARK_DEG >= alt) or (not want_dark and prev <= DARK_DEG < alt):
            frac = (prev - DARK_DEG) / (prev - alt)
            return t - timedelta(minutes=10) + timedelta(minutes=10 * frac)
        prev = alt
    return None

def weather(path=WEATHER_PATH):
    """The house's own weather, with its own stamp: {"sky", "temp_f", "at"}, or None when there's none to read."""
    try:
        d = json.load(open(path, encoding="utf-8"))
        return {"sky": re.sub(r"[^a-z -]", "", str(d["sky"]).lower())[:24], "temp_f": int(d["temp_f"]), "at": str(d["at"])}
    except (OSError, TypeError, ValueError, KeyError):
        return None

def _age(seconds):
    if seconds < 3600: return f"{int(seconds / 60)}min"
    if seconds < 172800: return f"{seconds / 3600:.1f}h"
    return f"{seconds / 86400:.1f}d"

class Veil:
    def __init__(self, as_of, anchor, moon, weather):
        self.as_of, self.anchor, self.moon, self.weather = as_of, anchor, moon, weather
        c = cfg()
        self.horizon = c.get("horizon") or []
        self.limiting_mag = c.get("limiting_mag")
        self.sun_alt = deep.sun_altaz(as_of, anchor)[0]
        self.dark = self.sun_alt <= DARK_DEG
        self.tz = anchor.get("tz") if isinstance(anchor, dict) else None
        self.next_dark = None if self.dark else sun_walk(as_of, anchor, want_dark=True)
        self.dark_until = sun_walk(as_of, anchor, want_dark=False) if self.dark else None
        # the Moon's glare: MODELED, coarse — a Moon up and more than half lit dims the faint sky; near full, it washes it
        self.moon_up = bool(moon and moon.get("alt") is not None and moon["alt"] > 0)
        self.moon_illu = moon.get("illu") if moon else None
        self.washed = self.moon_up and self.moon_illu is not None and self.moon_illu >= 50
        # clouds: only from a fresh weather line (under 2 h), only words the line itself uses
        self.cloudy = None
        self.weather_age = None
        if weather and weather.get("at"):
            try:
                age = (as_of - datetime.fromisoformat(weather["at"].replace("Z", "+00:00"))).total_seconds()
            except ValueError:
                age = None
            # a weather line is read only if it is older than as_of and under two hours old — a line NEWER than
            # as_of is the future from a replayed clock, and the future is not read
            if age is not None and 0 <= age < 7200:
                self.weather_age = age
                self.cloudy = any(w in weather["sky"] for w in ("cloud", "overcast", "fog", "rain", "drizzle", "mist"))
            else:
                self.weather = None

    def _local(self, t):
        t = store.local(t)
        return f"{t.hour % 12 or 12}:{t.minute:02d} {'am' if t.hour < 12 else 'pm'}"

    @property
    def short(self):
        """The one clause a layer line can carry: what the sky is doing to visibility right now."""
        a = self.sun_alt
        if a > 0: return "in daylight — not visible now"
        if a > DARK_DEG: return "in twilight — the faint sky not yet"
        if self.washed: return "dimmed by the Moon"
        if self.cloudy: return "under cloud"
        return "night — out"

    @property
    def headline(self):
        """What a perceiver in this place can see now — the breath's first clause."""
        a = self.sun_alt
        if a > 0:
            base = "daylight — the sky is blue and the faint sky is unavailable"
        elif a > -6:
            base = "civil twilight — the bright planets are coming out"
        elif a > -12:
            base = "nautical twilight — the bright stars are out, the faint sky not yet"
        elif a > DARK_DEG:
            base = "astronomical twilight — nearly dark"
        else:
            # the Sun's fact is said as the Sun's STAND (its computed altitude), never as "dark" beside a bright Moon and never as the 18°
            # threshold dressed as a measurement ; and the Moon,
            # the brightest thing up, is placed, so a reader knows which part of the sky is washed
            if self.moon is None:
                base = f"the Sun {abs(a):.0f}° below the horizon — the Moon not read in this frame"
            elif self.moon_up and self.moon_illu is not None and self.moon_illu >= 90:
                base = f"the Sun {abs(a):.0f}° below the horizon, but a {self.moon_illu:.0f}% Moon stands {self.moon['alt']:.0f}° {deep.compass(self.moon['az'])} and washes the faint sky"
            elif self.washed:
                base = f"the Sun {abs(a):.0f}° below the horizon, a {self.moon_illu:.0f}% Moon up {self.moon['alt']:.0f}° {deep.compass(self.moon['az'])} — the faint sky is dimmed"
            else:
                base = f"the Sun {abs(a):.0f}° below the horizon, the Moon down or thin — as dark as it gets here"
        if self.cloudy:
            base += f"; clouds overhead — «{self.weather['sky']}», the house's own weather, {_age(self.weather_age)} ago"
        elif self.cloudy is False:
            base += f"; the house's own weather says {self.weather['sky']} ({_age(self.weather_age)} ago)"
        if not self.dark and self.next_dark:
            base += f"; true dark at {self._local(self.next_dark)} (in {_age((self.next_dark - self.as_of).total_seconds())})"
        elif self.dark and self.dark_until:
            base += f"; dark until {self._local(self.dark_until)}"
        return base

    def roof(self, alt, az):
        """The house's own horizon at this bearing, if it was walked: (alt, what) or None."""
        for seg in self.horizon:
            lo, hi = seg["az_from"] % 360, seg["az_to"] % 360
            inside = lo <= az % 360 <= hi if lo <= hi else (az % 360 >= lo or az % 360 <= hi)
            if inside and alt < seg["alt"]:
                return seg["alt"], seg.get("what", "the roofline")
        return None

    def word(self, alt, az, mag=None):
        """One word for a mark above the horizon — only when an instrument supports it; '' otherwise."""
        if alt is None or alt <= 0: return ""
        r = self.roof(alt, az)
        if r: return f"behind {r[1]}"
        if self.limiting_mag is not None and mag is not None and mag > self.limiting_mag:
            return "too faint for here"
        if self.washed and self.dark and mag is not None and mag > 3:
            return "washed by the Moon"
        return ""

    @property
    def foot(self):
        bits = ["the veil is the observer's window, said before the geometry — MODELED, coarse, and only from instruments the house holds",
                f"Sun {self.sun_alt:+.0f}° computed from the clock; dark = the Sun 18° down"]
        bits.append("the Moon from the solar scope's own line" + (f" (fix {_age(self.moon['fix_age_s'])} old)" if self.moon and self.moon.get("fix_age_s") is not None else "")
                    if self.moon else "the Moon not read in this frame — no glare word is given")
        bits.append(f"horizon walked: {len(self.horizon)} segment{'s' if len(self.horizon) != 1 else ''}" if self.horizon
                    else "horizon unmeasured — assumed flat, no 'behind the roof' is given")
        bits.append(f"floor: naked-eye limit {self.limiting_mag:g} on a clear moonless night" if self.limiting_mag is not None
                    else "floor unmeasured — the spark ladder shows apparent brightness on one shared scale, no 'below the floor' is given")
        bits.append("weather from the house's own weather, used only when older than as_of and under 2 h old" if self.weather else "weather not read (no line, or none older than as_of and under 2 h)")
        bits.append("glare rule: a Moon up and ≥50% lit dims marks fainter than mag 3; ≥90% washes the faint sky — a rule of thumb, said so")
        return "  ⋯ " + " · ".join(bits)

def compose(as_of, anchor=None, moon=None, weather=None):
    """The config's anchor by default — it carries the place's own clock (tz); deep's bare anchor is the fallback."""
    return Veil(as_of, anchor or cfg().get("anchor") or deep.ANCHOR, moon, weather)

if __name__ == "__main__":
    argv = sys.argv[1:]
    as_of = datetime.fromisoformat(argv[argv.index("--as-of") + 1].replace("Z", "+00:00")) if "--as-of" in argv else datetime.now(timezone.utc)
    v = compose(as_of, weather=weather())
    print("veil:", v.headline); print(v.foot)
    print("word for a mag-5.8 mark at 46° ENE:", repr(v.word(46, 70, 5.8)))
