// Water that lives: the stream running in its bed, the boathouse basin ruffled by the wind, the river and the sea beyond.
//
// The bake carries the water's shape (and, for the stream, which way it runs, how deep it is and where it breaks white, on every
// corner). Godot's own water shaders don't travel, so the page draws the water itself. What is drawn is what water does:
//   - you see into it: the bed through the shallows, growing dim and green with depth, with the sun's light gathered on it;
//   - you see the sky on it, more of it the lower you look across it (Fresnel), and the sun's glitter;
//   - the stream's surface is carried along by its current, and breaks into foam where the bake says it runs fast;
//   - open water is roughened by the page's one wind (wind.js): ripples and waves as big as that wind raises over that reach
//     of water (water-waves.js), and a gust crossing it ruffles the patch it crosses, the same gust that bends the trees;
//   - it is as deep as the land under it makes it (the sounding, below), so it thins at a shore and darkens over a deep;
//   - it mirrors what stands over it (mirror.js).
// Nothing is made to look livelier than the wind is. In still air open water is a mirror and the stream only runs.
// What rides on the stream and stands by it (banks, leaves, falls, wakes, the lanterns' glints) is waterside.js.
import * as THREE from "./vendor/three.module.min.js";
import { WIND_GLSL } from "./wind-field.js";
import { makeBank, heights, bankSlope, meanSquareSlope, seaState, WRAP_S } from "./water-waves.js";

/**
 * The bank of long waves: lengths from a stride to a house, sixteen headings each. Only water the wind has room to work on
 * raises waves this long (the river, the sea); each is drawn as itself, crest by crest. A sea draws on some twenty of them at
 * once: fewer, laid over one another, make a net, which water never does. Everything shorter is ripples, and ripples are
 * drawn from a picture of real ones (RIPPLES below).
 */
const BANK = makeBank([1.92, 3.84, 7.68, 15.4], 16);
/** Of a surface's whole roughness, the bank's waves may carry this share at most; the rest is ripples. */
const BANK_SHARE = 0.7;
/**
 * The wind's ripples: sheets of the ripple picture laid over one another, sliding downwind. Three sizes of ripple, each size
 * laid twice, the two a little different in size and turned different ways: one sheet alone repeats itself every few metres,
 * and across wide water seen low its copies stand in rows; two that never line up do not. Each slides at the pace of a wave
 * its size. `across`: metres one copy of the picture covers (the picture's own ripples run from a fiftieth to a fifth of
 * that); `pace`: metres a second in a fresh wind; `share`: its part of the ripples' roughness (they sum to one); `turn`: the
 * cosine and sine of how far it is turned. Wide water's ripples are bigger: a kind's `grain` widens them all.
 *
 * Which sizes carry the roughness depends on the wind (`rippleShares`): a light air raises only the smallest ripples, and the
 * bigger sheets come in as the wind has grown waves that long on that water. So a breeze on the boathouse basin is a fine shiver and a
 * gale there is broader wavelets with the shiver on them: different winds, not one wind turned up.
 */
const RIPPLES = [
  { across: 4.0, pace: 0.79, share: 0.19, turn: [1, 0] }, { across: 4.92, pace: 0.79, share: 0.19, turn: [0.4472, 0.8944] },
  { across: 1.7, pace: 0.52, share: 0.19, turn: [0.8, 0.6] }, { across: 2.02, pace: 0.52, share: 0.19, turn: [0.9231, -0.3846] },
  { across: 0.75, pace: 0.34, share: 0.12, turn: [0, 1] }, { across: 0.95, pace: 0.34, share: 0.12, turn: [0.6, 0.8] },
];

/** A sheet's ripples are about this share of its width long (the picture's own run from a fiftieth to a fifth). */
const RIPPLE_LONG = 0.1;
/**
 * The part of the ripples' roughness each sheet carries when the longest waves the wind has raised on this water are `peak`
 * metres long (`grain` as the kind's). The sheet whose ripples are about that long carries most: a sea's roughness is mostly
 * near its longest waves. Sheets of shorter ripples carry less the shorter they are (by the root of how much shorter); a sheet
 * whose ripples are longer than any wave the wind has raised carries less the longer they are, none to speak of at four
 * times. The whole roughness is always carried by what remains. With no waves at all (still air), each carries its own share.
 */
export function rippleShares(peak, grain = 1, out = new Float32Array(RIPPLES.length)) {
  let all = 0;
  for (let i = 0; i < RIPPLES.length; i++) {
    const long = RIPPLES[i].across * RIPPLE_LONG * grain, over = peak > 0 ? Math.log2(long / (1.2 * peak)) : 0;
    out[i] = RIPPLES[i].share * (!(peak > 0) ? 1 : over > 0 ? Math.exp(-2 * over * over) : Math.sqrt(2 ** over)); all += out[i];
  }
  for (let i = 0; i < RIPPLES.length; i++) out[i] = all > 0 ? out[i] / all : RIPPLES[i].share;
  return out;
}

/**
 * How much coarser the ripples' picture is read (in halvings) when the wind has raised waves `peak` metres long. In a hard
 * wind the water is steep at every size, and drawn as it is the finest ripples take the eye: the picture turns to a fine
 * dazzle and the wavelets, which are what a hard wind adds, are lost in it. So the longer the waves, the more of the finest
 * ripples are counted as roughness (a sheen, and a wider glitter) and the less drawn one by one; what is drawn is the wavelets.
 * Nothing up to a breeze's ripples on a pond (a fifth of a metre); one halving by waves twice that long.
 */
export const coarse = (peak, grain = 1) => Math.min(1.2, Math.max(0, Math.log2(Math.max(peak, 1e-6) / (0.21 * grain))));

const BASIN = { fetch: 40, shelter: 0.6, flows: false, deep: [0.026, 0.090, 0.095], clear: 1.0, depth: 0.7, bed: 0.85, grain: 1, lies: true };

/**
 * The kinds of water, and what sets each apart.
 *   fetch    how far the wind blows over it, metres: this sets how big its waves can grow
 *   shelter  the share of the open wind's roughness that reaches its surface
 *   flows    true where the bake tells the current on every corner
 *   deep     the water's own colour where no bed shows: the share of the light falling on it that comes back out of its depth
 *            (a pond sends back a few parts in a hundred, most of it green), and `clear`: metres you can see into it
 *   depth    how deep it is taken to be where nothing says (metres); the stream's own depth is this at mid-channel
 *   bed      how pale its bed is: 1 is the washed gravel of a spring's stream, less is silt
 *   grain    how many times bigger its ripples are than a pond's (and the root of that faster)
 *   lies     true where it lies in the ground, so the sounding tells its depth; false for water held up off the ground
 *            (a cistern, a chute, a pool on a room's floor), whose depth is its own
 */
export const KINDS = {
  // The garden's waters are one water (the stream runs into the harbour), so they share its look: spring water, clear enough
  // to see a pale bed through a hand's depth and green-blue where it is deep. They differ in how the wind reaches them.
  stream: { fetch: 3, shelter: 0.2, flows: true, deep: [0.026, 0.090, 0.095], clear: 1.0, depth: 0.4, bed: 0.85, grain: 1, lies: true },
  pool: { fetch: 4, shelter: 0.15, flows: false, deep: [0.026, 0.090, 0.095], clear: 1.0, depth: 0.4, bed: 0.85, grain: 1, lies: false },
  basin: BASIN,
  dock: { ...BASIN, lies: false }, // masonry sets the slipway's edge
  // The river falls from -0.16 m over a -0.75 m bed.
  river: { fetch: 400, shelter: 0.8, flows: false, deep: [0.022, 0.088, 0.100], clear: 1.4, depth: 0.6, bed: 0.6, grain: 2, lies: true },
  sea: { fetch: 3000, shelter: 1, flows: false, deep: [0.012, 0.060, 0.100], clear: 4, depth: 12, bed: 0.6, grain: 4, lies: true },
  indoor: { fetch: 2, shelter: 0, flows: false, deep: [0.026, 0.090, 0.095], clear: 1.0, depth: 0.3, bed: 0.85, grain: 1, lies: false },   // a room's own pool: no wind comes in
  // The lake: fresh, open to the wind across two kilometres, clearer than the river and darker green-blue over its deeps. Its
  // depth is on every corner (`corner`: land.js writes the world's own ground under it), so it thins at the Strand and goes dark over
  // its 14 m, where the garden's sounding reaches only the garden.
  lake: { fetch: 2000, shelter: 1, flows: false, corner: true, deep: [0.016, 0.072, 0.094], clear: 2.6, depth: 14, bed: 0.55, grain: 3, lies: true },
};
/**
 * The sounding: how deep the garden's water is, read from the land itself. The ground and the stream's banks are drawn once from
 * straight above into a picture that holds, for every spot, how far the bed lies under the lawn's level. The water then knows
 * its true depth everywhere: it thins to nothing at a shore, shows its bed in the shallows and goes green-blue over the deeps,
 * and where two sheets of water overlap (the stream runs through the boat berth) they are one colour, because the bed under them
 * is one bed. The picture covers the garden: SOUND_HALF_M metres each way from SOUND_AT. Past it the water is as deep as its kind says.
 */
const SOUND_AT = [0, 10], SOUND_HALF_M = 48, SOUND_PX = 2048, SOUND_DEEP_M = 3.2;
/**
 * The level the water mirrors at (mirror.js). The garden's waters lie within a hand of it (the spring at -0.05, the stream's
 * mouth at -0.22), near enough that one mirror serves them all.
 */
export const MIRROR_LEVEL = -0.12;

const VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
#include <clipping_planes_pars_vertex>
#ifdef USE_COLOR_ALPHA
  varying vec4 vRun;      // the stream's own word for this corner: the current's heading (x, y: east and south), how deep (z), how white (w)
#endif
varying vec3 vAt;         // where on the world this bit of water is
#ifdef USE_CORNER_DEPTH
  attribute float cornerDepth;   // the world's own depth here, metres (land.js)
  attribute float cornerWind;    // the world's wind here as a share of the open wind over this water (land.js, from the air's sheet)
  attribute float cornerIce;     // the ice the world's frost lays here, millimetres (tools/ground/ice.ts, land.js)
  varying float vDepth, vWind, vIce;
#endif
void main() {
  // water lies level whatever way its mesh was wound (the bake's channels face down): its shade is looked up as a level thing's
  vec3 transformedNormal = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  #include <fog_vertex>
  vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #ifdef USE_CORNER_DEPTH
    vDepth = cornerDepth; vWind = cornerWind; vIce = cornerIce;
  #endif
  #ifdef USE_COLOR_ALPHA
    vRun = vec4(color.rg * 2.0 - 1.0, color.b, color.a);
  #endif
}`;

/** How the ripple picture is written (home/tools/water/make_textures.py): the slope that fills red or green, the squared slope that fills blue. */
const SLOPE_FULL = 0.6, MOMENT_FULL = 0.2;
/** The stream's surface is drawn afresh every this many seconds (two copies, half a turn apart, trading places). */
const FLOW_TURN_S = 4;
/**
 * How bright the sun's glitter is beside the light the sun gives the land. A real sun's image on calm water blinds; the page's
 * sun is a soft bright disc in its sky, and its image on still water should be that disc again, no more. This is the share
 * that makes it so: still water shows the sun as the sky draws it, and a breeze breaks it into a sheen with sparkles in it.
 */
const SUN_GAIN = 0.06;
/** Metres a second the stream's surface is carried for each unit of the bake's flow (mid-channel; the margins run slower). */
export const FLOW_PACE = 0.224;
/** The share of mid-channel pace the water keeps at its very margin. */
export const MARGIN_PACE = 0.55;

/**
 * Light as the page shows it. Every lit thing here is toned (`toned`) and then written for the screen (`toScreen`). The sky's
 * dome is not: its colours go to the screen as they are. So that the sky on the water is the sky above it, the dome's colour is
 * read back from the screen's terms (`fromScreen`), joined to the water's own light there, and written out again: a perfect
 * mirror then shows exactly the dome, and a little sky laid on dark water brightens it as light does. (Shared with the water's
 * small things.)
 */
export const SHOWN_GLSL = /* glsl */ `
vec3 toned(vec3 lit) {
  #ifdef TONE_MAPPING
    lit = toneMapping(lit);
  #endif
  return lit;
}
vec3 toScreen(vec3 light) { return linearToOutputTexel(vec4(light, 1.0)).rgb; }
vec3 fromScreen(vec3 c) { return mix(pow(c * 0.9478672986 + 0.0521327014, vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045)))); }
vec3 shown(vec3 lit) { return toScreen(toned(lit)); }`;

const FRAGMENT = /* glsl */ `
#define WAVES ${BANK.length}
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
#include <clipping_planes_pars_fragment>
${WIND_GLSL}
uniform sampler2D uRipples, uCaustics, uBed;
uniform vec4 uWave[WAVES];        // each wave of the bank: its number east and south (rad/m), its turning rate (rad/s), its starting phase
uniform float uWaveH[WAVES];      // how high each stands on this water now (m)
uniform float uClock;             // seconds, wrapping at ${WRAP_S.toFixed(1)}: every wave turns whole in that time
uniform vec3 uSkyTop, uSkyHorizon, uSunGlow, uSunWay;   // the sky as the page draws it (world.js makeSky), to be seen on the water
uniform vec3 uDeep;               // the water's own colour where no bed shows: the share of the light on it that comes back out of its depth
uniform vec4 uBody;               // x: metres you can see into it, y: its depth where nothing says, z: 1 where it lies in the ground (the sounding tells its depth), w: the share of the wind's roughness that reaches it
uniform float uFine;              // the roughness finer than the bank at this water's mean wind (mean square slope)
uniform float uBedShade;          // how pale this water's bed is
uniform sampler2D uSounding;      // the garden's beds from above: red is the root of (how far under the lawn's level, over ${SOUND_DEEP_M.toFixed(1)} m); 1 where there is no bed
uniform vec4 uSounded;            // the sounding's middle (x, z), its reach each way (m), and 1 once it is taken
uniform sampler2D uMirror;        // what stands over the water, drawn as the water sees it (mirror.js): the page's own colours, empty where there is only sky
uniform mat4 uMirrorWay;          // from a place on the water to its place in that picture
uniform float uMirrorOn;          // how much of the mirror there is (none from high overhead, and none until it is first drawn)
uniform vec2 uSlide[${RIPPLES.length}];           // how far each sheet of ripples has slid downwind on this water, in turns of its picture (kept by the script, so no clock's wrap shows in it)
uniform float uGrain;             // how many times bigger this water's ripples are than a pond's
uniform float uShare[${RIPPLES.length}];          // the root of each sheet's share of the ripples' roughness on this water now
uniform float uCoarse;            // how much coarser the wind's ripples are read on this water now (see \`coarse\` in the script)
uniform float uOpenSky;           // how strongly the open sky lights the land (the scene's own measure), for the bed and the foam
#ifdef USE_CORNER_DEPTH
  varying float vDepth, vWind, vIce;
  uniform float uIceOn;             // 1 in the house's winter (the bake's season), when the world's frost has laid its skin
#endif
#ifdef USE_COLOR_ALPHA
  varying vec4 vRun;
#endif
varying vec3 vAt;
${SHOWN_GLSL}
vec3 skyAt(vec3 d) {              // the sky's colour in a direction, as the dome is drawn (its sun's own disc left out: the glitter below is the sun on water)
  float up = clamp(d.y, -0.2, 1.0);
  vec3 c = mix(uSkyHorizon, uSkyTop, pow(smoothstep(-0.05, 0.75, up), 0.6));
  return c + uSunGlow * pow(max(dot(d, uSunWay), 0.0), 12.0) * 0.35;
}
// The quiet-water picture at a spot: the mean slope under this pixel (rise over run, east and south) and the mean of its square.
// It is read a little coarse (\`coarser\`, in halvings of the picture): a ripple the size of a pixel is grain, and is better
// counted as roughness.
vec3 rippleAt(vec2 uv, float coarser) { vec3 t = texture2D(uRipples, uv, coarser).rgb; return vec3((t.rg * 2.0 - 1.0) * ${SLOPE_FULL.toFixed(2)}, t.b * ${MOMENT_FULL.toFixed(2)}); }
vec3 ripple(vec2 uv) { return rippleAt(uv, 0.6); }
// Lay one sheet of ripples on the surface at a strength: what of it this pixel can show goes to the slope, the rest to roughness.
void lay(vec3 r, float amp, inout vec2 slope, inout float rough) { slope += r.xy * amp; rough += amp * amp * max(r.z - dot(r.xy, r.xy), 0.0); }

void main() {
  #include <clipping_planes_fragment>
  vec2 p = vAt.xz;
  vec3 toEye = cameraPosition - vAt; float far = length(toEye); vec3 V = toEye / far;
  float px = max(length(dFdx(p)), length(dFdy(p)));           // metres of water under one pixel
  float gust = windGust(p);                                    // the gust on this spot: 0 in a lull, 1 at a gust's height

  // --- the surface: its slope as far as a pixel can show it, and (rough) the mean square slope of all that is finer ---
  vec2 slope = vec2(0.0); float rough = 0.0, ruffle = 0.0;   // ruffle: the mean square slope of the whole surface here, seen or not
  vec2 ca = vec2(0.0), cb = vec2(0.0); float wb = 0.0;          // (the stream's two carried copies: how far each has gone, and the second's share)
  #ifdef USE_COLOR_ALPHA
    // The stream: its surface is carried by the current. Two copies of the ripple picture ride it half a turn apart and trade
    // places as each is stretched, so the picture always flows and never smears; each stretch of the stream turns at its own
    // moment, so the whole of it never pulses together.
    float quick = length(vRun.xy); vec2 way = vRun.xy / max(quick, 0.001);
    float pace = ${FLOW_PACE.toFixed(3)} * quick * mix(${MARGIN_PACE.toFixed(2)}, 1.0, vRun.z);
    float turn = uClock / ${FLOW_TURN_S.toFixed(1)} + windNoise(p * 0.15);
    float a = fract(turn), b = fract(turn + 0.5); wb = abs(2.0 * a - 1.0); float wa = 1.0 - wb, even = inversesqrt(wa * wa + wb * wb);
    ca = way * (pace * (a - 0.5) * ${FLOW_TURN_S.toFixed(1)}); cb = way * (pace * (b - 0.5) * ${FLOW_TURN_S.toFixed(1)});   // how far each copy has been carried
    float lively = 0.4 + 0.6 * smoothstep(0.3, 1.0, quick);        // quick water is busier than slow
    lay(ripple((p - ca) / 2.3), 0.55 * lively * wa * even, slope, rough); lay(ripple((p - cb) / 2.3 + 0.37), 0.55 * lively * wb * even, slope, rough);
    lay(ripple((p - ca) / 0.9 + 0.11), 0.34 * lively * wa * even, slope, rough); lay(ripple((p - cb) / 0.9 + 0.61), 0.34 * lively * wb * even, slope, rough);
    ruffle += 0.0167 * lively * lively;                           // (0.55 and 0.34 squared, of a picture whose mean square slope is 0.04)
    // foam's own shape, carried on the current: patches drawn out along it (x), and within them a lace, the shape light takes
    // under ripples (y)
    vec2 pa = p - ca, pb = p - cb, drawn = way * 0.3;
    vec2 froth = mix(vec2((windNoise((pa - drawn) * 1.7 + 7.0) + windNoise(pa * 1.7 + 7.0) + windNoise((pa + drawn) * 1.7 + 7.0)) / 3.0, texture2D(uCaustics, pa / 1.5).r),
                     vec2((windNoise((pb - drawn) * 1.7 + 3.0) + windNoise(pb * 1.7 + 3.0) + windNoise((pb + drawn) * 1.7 + 3.0)) / 3.0, texture2D(uCaustics, pb / 1.5 + 0.43).r), wb);
  #endif
  // the wind's waves, each drawn while it is wider than a few pixels and counted as roughness when it is not
  float lift = mix(0.9, 1.12, gust);                            // a gust stands the waves up a little where it passes (they are slow to grow)
  #ifdef USE_CORNER_DEPTH
    lift *= clamp(vWind, 0.0, 1.3);                             // the world's wind here: glassy in a hill's lee, choppy out in the open
  #endif
  for (int i = 0; i < WAVES; i++) {
    float h = uWaveH[i];
    if (h > 0.00002) {
      vec4 w = uWave[i]; float k2 = dot(w.xy, w.xy), small = px * px * k2 / 39.478;   // (pixel over wavelength) squared
      float seen = 1.0 - smoothstep(0.0625, 0.36, small), ph = dot(w.xy, p) - w.z * uClock + w.w;
      slope += h * lift * seen * w.xy * cos(ph);
      rough += 0.5 * h * h * lift * lift * k2 * (1.0 - seen * seen);
      ruffle += 0.5 * h * h * lift * lift * k2;
    }
  }
  // The wind's ripples (RIPPLES in the script). They answer a gust at once: they are as rough as the wind on this spot, where
  // the script reckoned them for the mean wind.
  float fine = 0.00002 + uFine * mix(0.62, uWind.y, gust);
  #ifdef USE_CORNER_DEPTH
    fine = 0.00002 + (fine - 0.00002) * clamp(vWind * vWind, 0.0, 1.7);   // the ripples answer the wind on this spot, as the waves do
  #endif
  float ripples = sqrt(fine) * 5.0;   // (the picture's own slopes have a root mean square of a fifth)
  vec2 g = p / uGrain; vec3 sheet;
${RIPPLES.map((r, i) => { const [c, n] = r.turn.map((v) => v.toFixed(4)); return `  sheet = rippleAt(vec2(g.x * ${c} - g.y * ${n}, g.x * ${n} + g.y * ${c}) / ${r.across.toFixed(2)} - uSlide[${i}], 0.6 + uCoarse);
  lay(vec3(sheet.x * ${c} + sheet.y * ${n}, sheet.y * ${c} - sheet.x * ${n}, sheet.z), ripples * uShare[${i}], slope, rough);`; }).join("\n")}
  ruffle += fine;
  // a skin of ice, where the world's frost laid one (water.skin, asked at each corner): no wave or ripple stirs it. Its
  // edge is ragged, as ice plates out from a shore, and never reaches past the corners the world skinned.
  float iced = 0.0, plate = 0.0;
  #ifdef USE_CORNER_DEPTH
    plate = vIce * (0.3 + 1.4 * (windNoise(p * 0.09 + 3.0) * 0.7 + windNoise(p * 0.6 + 9.0) * 0.3)) - 0.5;
    iced = uIceOn * smoothstep(0.0, 0.3, plate);
    slope *= 1.0 - iced; rough = mix(rough, 0.0012, iced); ruffle *= 1.0 - iced;
  #endif

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float facing = max(dot(N, V), 0.02);
  float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0);         // Fresnel: how much of what you see is the sky on the water
  // a rough surface seen along itself shows less of the sky than a smooth one: its facets hide one another
  mirror *= 1.0 - 0.5 * smoothstep(0.0, 0.08, rough) * pow(1.0 - facing, 2.0);

  // --- how deep the water is here, and what lies under it ---
  float deepHere = uBody.y, edge = 1.0, white = 0.0;
  #ifdef USE_COLOR_ALPHA
    deepHere = uBody.y * (0.1 + 0.9 * vRun.z);                  // the bake's own cross-section: shallow at the margins
    edge = smoothstep(0.0, 0.2, vRun.z); white = vRun.w;
  #endif
  #ifdef USE_CORNER_DEPTH
    deepHere = max(vDepth, 0.0); edge = smoothstep(0.0, 0.035, vDepth);   // the world's own ground under it: thins to nothing at a shore
  #endif
  // where the garden has been sounded, the depth is the true one: this water's level over the bed that lies under it
  vec2 su = (p - uSounded.xy) / (2.0 * uSounded.z) + 0.5;
  float sounding = texture2D(uSounding, su).r, inReach = min(min(su.x, 1.0 - su.x), min(su.y, 1.0 - su.y));
  float told = uSounded.w * uBody.z * smoothstep(0.0, 0.02, inReach) * step(sounding, 0.995);
  float trueDeep = max(vAt.y + ${SOUND_DEEP_M.toFixed(1)} * sounding * sounding, 0.0);
  deepHere = mix(deepHere, trueDeep, told);
  edge = mix(edge, smoothstep(0.0, 0.035, trueDeep), told);     // the water thins to nothing where it meets the land
  vec3 Nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  float shade = getShadowMask();
  vec3 sunLight = vec3(0.0), skyLight = vec3(0.0);
  float sunDown = 0.0;                                          // how nearly overhead the sun stands
  #if NUM_DIR_LIGHTS > 0
    sunLight = directionalLights[0].color * shade;
    sunDown = max(dot((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, directionalLights[0].direction), 0.0);
  #endif
  #if NUM_HEMI_LIGHTS > 0
    skyLight = getHemisphereLightIrradiance(hemisphereLights[0], Nv);
  #endif
  skyLight += mix(uSkyHorizon, uSkyTop, 0.5) * PI * uOpenSky;   // the open sky's own light, as the land around is lit by it
  vec3 light = (sunLight * sunDown + skyLight) * RECIPROCAL_PI; // what a white level thing would send back from here
  // the ray into the water bends toward straight down (Snell), so the bed is seen a little nearer than it is
  vec3 into = refract(-V, N, 0.75);
  float path = deepHere / max(-into.y, 0.3);                    // metres of water looked through
  vec2 bedAt = p + into.xz * path;
  // the bed: the house's own river stones, paled toward the washed gravel a spring keeps clean
  vec3 stones = texture2D(uBed, bedAt / 1.35).rgb; stones = mix(vec3(dot(stones, vec3(0.3, 0.5, 0.2))), stones, 0.45) * (1.9 * uBedShade);
  // the light the ripples gather on the bed moves as they do: carried down the stream, slid downwind on still water
  #ifdef USE_COLOR_ALPHA
    float gather = mix(texture2D(uCaustics, (bedAt - ca) / 2.1, 0.5).r, texture2D(uCaustics, (bedAt - cb) / 2.1 + 0.3, 0.5).r, wb) * 3.0;
  #else
    float gather = (texture2D(uCaustics, bedAt / 2.1 - uSlide[0] * 0.6, 0.5).r * 0.6 + texture2D(uCaustics, bedAt.yx / 1.5 + 0.3 - uSlide[4] * 0.2, 0.5).r * 0.4) * 3.0;
  #endif
  float focus = 0.55 * smoothstep(0.0, 0.012, ruffle) * exp(-deepHere * 1.2);   // still water gathers no light; deep water spreads it out again
  // water takes the red first, then all of it; the light goes down to the bed through it and comes back up through it
  vec3 dims = vec3(1.9, 0.75, 0.65) / uBody.x, through = exp(-path * dims), there = exp(-deepHere * dims);
  // the sun on the bed is what crosses the surface, gathered into bright seams where the ripples focus it and thinned between
  vec3 onBed = (sunLight * sunDown * mix(1.0, gather, focus) + skyLight) * RECIPROCAL_PI * there;
  vec3 bed = stones * onBed;
  vec3 under = bed * through + uDeep * light * (1.0 - through);
  // the skin itself: new ice is clear, the dark water seen through it; it greys a little as it thickens, and rime whitens its
  // ragged edge and the plates where it grew first
  float rimed = 0.0;
  #ifdef USE_CORNER_DEPTH
    // white only where the skin meets the shore, and in frost flowers scattered over it; the rest is glass with a grey sheen
    rimed = iced * max((1.0 - smoothstep(0.0, 0.1, vDepth)) * (0.45 + 0.55 * windNoise(p * 1.3 + 5.0)), smoothstep(0.74, 0.86, windNoise(p * 0.7 + 13.0)) * 0.5);
    under = mix(under, vec3(0.50, 0.55, 0.60) * light, iced * clamp(0.22 + vIce / 12.0, 0.0, 0.55));
    // and its open edge, where the ripples stop at a line: a thin lip catching the light
    under = mix(under, vec3(0.72, 0.76, 0.80) * light, uIceOn * (smoothstep(0.0, 0.06, plate) - smoothstep(0.06, 0.2, plate)) * 0.6);
    under = mix(under, vec3(0.78, 0.80, 0.83) * light, rimed * 0.7);
  #endif

  // --- the sun's glitter: its image scattered over every facet tilted the right way (a Beckmann lobe as wide as the roughness) ---
  vec3 spark = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
    vec3 L = directionalLights[0].direction, Vv = normalize((viewMatrix * vec4(V, 0.0)).xyz), H = normalize(L + Vv);
    float nh = max(dot(Nv, H), 0.0001), m2 = clamp(rough + 0.0008, 0.0008, 0.5);
    float t2 = (1.0 - nh * nh) / (nh * nh);
    float lobe = exp(-t2 / m2) / (PI * m2 * nh * nh * nh * nh);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(Vv, H), 0.0), 5.0);
    spark = sunLight * (${SUN_GAIN.toFixed(3)} * fres * min(lobe, 400.0) * 0.25 / max(facing, 0.2) * step(0.0, dot(Nv, L)));
  #endif

  // --- foam: where the bake says the water breaks (a weir, a spout, a quick bend), patches of lace carried on the current.
  // The stream's ordinary run (the bake's 0.12) breaks nothing and shows none. ---
  float lace = 0.0;
  #ifdef USE_COLOR_ALPHA
    // (at a weir about a third of the water is under foam, none of it solid; at a quick bend only a thread now and then)
    float breaks = smoothstep(0.14, 0.75, white), from = 0.78 - 0.24 * breaks;
    lace = (0.25 + 0.35 * breaks) * smoothstep(from, from + 0.12, froth.x) * (0.3 + 0.7 * smoothstep(0.2, 0.6, froth.y));
  #endif
  vec3 foam = vec3(0.76, 0.72, 0.64) * light;

  // --- what stands over the water, seen in it: looked up in the mirror's picture, bent by the ripples and blurred by the roughness ---
  vec4 seenIn = vec4(0.0);
  if (uMirrorOn > 0.0) {
    vec4 spot = uMirrorWay * vec4(vAt.x, ${MIRROR_LEVEL.toFixed(2)}, vAt.z, 1.0);
    vec2 bent = spot.xy / spot.w + (Nv.xy - (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy) * 0.22;
    seenIn = texture2D(uMirror, clamp(bent, 0.002, 0.998), min(sqrt(rough) * 12.0, 5.0)) * uMirrorOn;
  }

  // --- together: under the water, the glitter and the foam; and on it what it mirrors, or the sky where that is all there is ---
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  float shine = mirror * (1.0 - lace) * (1.0 - 0.6 * rimed);
  vec3 lit = toned(mix(under, foam, lace) * (1.0 - shine) + spark * (1.0 - lace));
  vec3 above = fromScreen(skyAt(R)) * (1.0 - seenIn.a) + fromScreen(seenIn.rgb / max(seenIn.a, 0.001)) * seenIn.a;
  vec3 col = toScreen(lit + above * shine);
  gl_FragColor = vec4(col, edge);
  #include <fog_fragment>
}`;

/** Water is drawn after the land it lies on and the banks under its margins (1), and before what rides on it (3 and up). */
const WATER_ORDER = 2;
const _c = new THREE.Color();

/** The water's two shaders as they are sent to the graphics card, for a test to read. */
export const SHADERS = { vertex: VERTEX, fragment: FRAGMENT };

export function createWater(wind, { path = new URL("./water/", import.meta.url).href } = {}) {   // beside this file, whichever page draws it
  const load = new THREE.TextureLoader(), picture = (name, color = false) => {
    const t = load.load(path + name); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; return t;
  };
  const shared = {
    uRipples: { value: picture("ripples.png") }, uCaustics: { value: picture("caustics.png") }, uBed: { value: picture("bed.jpg", true) },
    uWave: { value: BANK.map((w) => new THREE.Vector4(w.kx, w.kz, w.w, w.phase)) }, uClock: { value: 0 },
    uSkyTop: { value: new THREE.Color("#4f8fd0") }, uSkyHorizon: { value: new THREE.Color("#d5e6f0") }, uSunGlow: { value: new THREE.Color("#fff3d0") }, uSunWay: { value: new THREE.Vector3(0, 1, 0) },
    uOpenSky: { value: 0.8 },
    uNight: { value: 0 }, uLevelLight: { value: new THREE.Color(1, 1, 1) },   // for the water's small things (waterside.js): how far the lamps are up, and what a white level thing sends back
    uSounding: { value: null }, uSounded: { value: new THREE.Vector4(SOUND_AT[0], SOUND_AT[1], SOUND_HALF_M, 0) },
    uMirror: { value: null }, uMirrorWay: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 },
  };
  const wets = [];                    // every mesh that is water: the mirror must not hold them
  let was = null;
  const dealt = new Float32Array(RIPPLES.length);
  const others = [];                  // what else lives on the water and is dressed, settled and moved with it (waterside.js)
  const made = {};
  /** The material for one kind of water. `flows` waters read the bake's word on each corner (its colour attribute). */
  function kind(name, { side = THREE.FrontSide } = {}) {
    const key = `${name}/${side}`; if (made[key]) return made[key];
    const k = KINDS[name], own = { uWaveH: { value: new Float32Array(BANK.length) }, uDeep: { value: new THREE.Color().setRGB(...k.deep) }, uBody: { value: new THREE.Vector4(k.clear, k.depth, k.lies ? 1 : 0, k.shelter) }, uFine: { value: 0 }, uBedShade: { value: k.bed },
      uGrain: { value: k.grain }, uSlide: { value: RIPPLES.map(() => new THREE.Vector2()) }, uShare: { value: Float32Array.from(RIPPLES, (r) => Math.sqrt(r.share)) }, uCoarse: { value: 0 }, ...(k.corner ? { uIceOn: { value: 0 } } : {}) };
    const m = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, lights: true, fog: true, clipping: true, transparent: true, side,
      vertexColors: k.flows, defines: k.corner ? { USE_CORNER_DEPTH: "" } : {}, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]) });
    Object.assign(m.uniforms, shared, wind.uniforms, own);      // the very same objects, so one clock and one wind move them all
    m.name = `water:${name}`; m.userData.water = { name, kind: k, own };
    made[key] = m; return m;
  }

  /** Move the water on to this moment: the waves' clock, and how high each wave stands on each water in the wind as it is. */
  function update(seconds) {
    for (const x of others) x.update?.(seconds);
    shared.uClock.value = seconds % WRAP_S;
    const now = wind.now, dt = was === null ? 0 : Math.min(0.25, Math.max(0, seconds - was)); was = seconds;
    // each sheet of ripples slides downwind at its own pace (slower in light airs, when only short waves have grown), kept in
    // turns of its picture and wrapped, in its own turned frame as it is drawn
    const fresh = (0.3 + 0.7 * Math.min(1, now.speed / 4)) * dt, wrap = (v) => v - Math.floor(v);
    for (const m of Object.values(made)) {
      const { kind: k, own } = m.userData.water, u = now.speed * Math.sqrt(k.shelter), far = fresh / Math.sqrt(k.grain);   // (a ripple `grain` times bigger runs the root of that faster, over a picture that much wider)
      RIPPLES.forEach((r, i) => { const at = own.uSlide.value[i], [c, n] = r.turn, step = r.pace * far / r.across; at.set(wrap(at.x + (now.dx * c - now.dz * n) * step), wrap(at.y + (now.dx * n + now.dz * c) * step)); });
      const h = heights(BANK, now.dx, now.dz, u, k.fetch, own.uWaveH.value), whole = meanSquareSlope(u) * k.shelter, carried = bankSlope(BANK, h);
      // the bank's waves are held to their share of what a surface that rough can carry; what is left over is finer than the bank
      if (carried > BANK_SHARE * whole && carried > 0) { const s = Math.sqrt(BANK_SHARE * whole / carried); for (let i = 0; i < h.length; i++) h[i] *= s; }
      own.uFine.value = Math.max(0, whole - Math.min(carried, BANK_SHARE * whole));
      const peak = seaState(u, k.fetch).lp, shares = rippleShares(peak, k.grain, dealt); for (let i = 0; i < shares.length; i++) own.uShare.value[i] = Math.sqrt(shares[i]);
      own.uCoarse.value = coarse(peak, k.grain);
    }
  }

  /**
   * The water's own meshes that no name tells apart, found by the plain stand-in the bake gave each of the house's water shaders.
   * Dresses the mesh and says so, or leaves it and says no.
   */
  function dress(o, path) {
    const m = Array.isArray(o.material) ? o.material[0] : o.material; if (!m?.color || m.map) return false;
    const hex = m.color.getHexString(), wet = (name, opts) => { o.material = kind(name, opts); o.castShadow = false; o.receiveShadow = true; o.renderOrder = WATER_ORDER; wets.push(o); return true; };
    // still water by the house's own water shader: the springs' pools and the chute. One that carries the bake's word (four
    // numbers a corner) runs; one that doesn't lies still.
    if (hex === "17302c" && m.roughness < 0.1) return wet(o.geometry.attributes.color?.itemSize === 4 ? "stream" : "pool", { side: THREE.DoubleSide });
    if (hex === "1a4757" && m.roughness < 0.1 && /\/[^/]*BoathouseAndVerdemere\//.test(path)) return wet("dock");
    return others.some((x) => x.dress?.(o, path));
  }
  /** After a piece's meshes are dressed: whatever was taken up from it is taken out, and what waited on it begins. */
  function settle(root) { for (const x of others) x.settle?.(root); }

  // --- the sounding ---
  const soundPaint = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uAt: { value: new THREE.Vector2(...SOUND_AT) }, uHalf: { value: SOUND_HALF_M } },
    // seen from straight above with no eye at all: a spot of land goes to its own place in the picture, and the highest land at a spot is the one kept
    vertexShader: "uniform vec2 uAt; uniform float uHalf; varying float vUp; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vUp = w.y; gl_Position = vec4((w.xz - uAt) / uHalf, -w.y / 400.0, 1.0); }",
    fragmentShader: `varying float vUp; void main() { gl_FragColor = vec4(sqrt(clamp(-vUp / ${SOUND_DEEP_M.toFixed(1)}, 0.0, 1.0)), 0.0, 0.0, 1.0); }` });
  const soundEye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let sounded = null, beds = 0;
  /**
   * Take the sounding: draw every bed under `root` (a mesh marked `userData.bed`: the ground, the banks) into the picture.
   * It is taken again only when more beds have come than were there last time, so it can be asked for after every piece.
   */
  function sound(renderer, root) {
    const found = []; root.traverse((o) => { if (o.isMesh && o.userData.bed) found.push(o); });
    if (!found.length || found.length === beds) return false;
    beds = found.length;
    // (Kept as finely as the card allows. In whole bytes a step of the picture is two centimetres of deep water, and the basin's
    // bowl showed it as faint rings; in half-floats a step is under two millimetres.)
    const fine = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
    sounded ??= new THREE.WebGLRenderTarget(SOUND_PX, SOUND_PX, { type: fine ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
    const stage = new THREE.Scene();
    for (const o of found) { const m = new THREE.Mesh(o.geometry, soundPaint); m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.frustumCulled = false; stage.add(m); }
    const was = renderer.getRenderTarget(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(sounded); renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.render(stage, soundEye);
    renderer.setRenderTarget(was); renderer.setClearColor(colour, alpha);
    shared.uSounding.value = sounded.texture; shared.uSounded.value.w = 1;
    return true;
  }

  /** The sky the water shows: the dome's own colours and where its sun is (world.js setSun), and how strongly the open sky lights the land. */
  function setSky({ top, horizon, glow, way, open, sun = null, night = 0 }) {
    shared.uSkyTop.value.copy(top); shared.uSkyHorizon.value.copy(horizon); shared.uSunGlow.value.copy(glow); shared.uSunWay.value.copy(way); shared.uOpenSky.value = open;
    shared.uNight.value = night;
    // what a white level thing in the open sends back: the sun as high as it stands, and the open sky (as the water's own shader reckons it)
    const level = shared.uLevelLight.value.copy(horizon).lerp(top, 0.5).multiplyScalar(open);
    if (sun) level.add(_c.copy(sun.color).multiplyScalar(sun.intensity * Math.max(0, sun.down) / Math.PI));
  }
  /** The mirror the water looks in (mirror.js): its picture, and the way from the water to it. */
  function setMirror(mirror) { shared.uMirror.value = mirror.texture; shared.uMirrorWay.value = mirror.way; }
  return { kind, dress, settle, sound, update, setSky, setMirror, wets, LEVEL: MIRROR_LEVEL, also: (x) => { others.push(x); }, shared, BANK, ORDER: WATER_ORDER };
}
