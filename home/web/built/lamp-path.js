// The lamp path: a lamp on a pole and a path round it, where once round isn't back. The words and the counting are the
// world's (interaction/lamp-path.ts, kinds/lamp-path.ts). This is what it looks like.
//
// How two places can share a path: everything here has an angle round the pole, and so do your eyes, except that yours goes on counting past a
// full turn. Whatever you look at is in the clearing you'd reach by going round to it the short way from where you are. So from the near side
// you see one clearing, whole. A step on, and the next one is standing open past the lamp like a door on its hinge, and the pole's the hinge.
// Each clearing cuts itself off where the other begins (gate(), below), so two are drawn at most and nothing is ever swapped while you look.
//
// It's all drawn by rule: no textures, no model files, and no lamps of its own beyond two on the house's rail (lamp-rail.js), which are only
// there to light people. The ground, the grass and the sky work out their own light from the lamp and the sky they're under.
import * as THREE from "three";

export const POCKET = "World_lamp-path", ROOM = "lamp-path";
const AT = new THREE.Vector3(5000, 0, 9000), R = 4, HEAD = 2.95, TAU = Math.PI * 2, SIDES = ["near", "right", "far", "left"];
const C = (c) => new THREE.Color(c), lerp = THREE.MathUtils.lerp;
/** Where a count of quarters stands, from the pole. Near is where the boards come up; right is on your right hand as you do. */
const spot = (a, r = R) => new THREE.Vector3(-Math.sin(a) * r, 0, -Math.cos(a) * r);
const wrap = (a) => a - TAU * Math.round(a / TAU);

// ---- what each clearing looks like ---------------------------------------------------------------------------------------------------------
// sky: [overhead, at the horizon]. sun: [round, up, colour] (degrees; round is from straight past the lamp, to the right). ground: two colours the
// noise goes between, and a kind (GROUND_GLSL). grass: height, root and tip, how far it leans at the lamp, how much wind. bowl: the land going up
// round you (+) or falling away (-). air: how soon the distance goes to the horizon's colour. fill: the sky's own light on things.
const TEAL = "#38d6c4";
const LOOKS = {
  slow: { sky: ["#5d86a8", "#f3cf94"], sun: [52, 13, "#ffcf8a"], cloud: [0.35, "#fbe3bd"], ground: ["#6d6a34", "#94813f", 0], path: "#b3a184", grass: [0.62, "#5b5a26", "#dcb968", 0, 0.05], air: 0.011, fill: ["#d9c39c", 0.85], lamp: [TEAL, 0.8], seeds: true },
  well: { sky: ["#c9d7dd", "#7d99a0"], ground: ["#3f5638", "#5e7446", 0], path: "#8f9290", grass: [0.42, "#2e4429", "#a9bd74", 1, 0.02], bowl: 3.6, air: 0.012, fill: ["#c6d6d6", 0.7], lamp: [TEAL, 1.5], pebbles: true },
  dark: { sky: ["#3f8fd6", "#cfe7f2"], sun: [-120, 55, "#fff6dc"], cloud: [0.4, "#ffffff"], ground: ["#5f8a3a", "#86a84c", 0], path: "#d8cdb4", grass: [0.2, "#4b742e", "#b5cf6c", 0, 0.12], air: 0.006, fill: ["#eef4f4", 1.15], lamp: ["#05060c", 0], dark: true },
  "far-big": { sky: ["#4d6f9c", "#e9dcc6"], sun: [150, 24, "#ffe9c0"], cloud: [0.3, "#fff6ea"], ground: ["#7a8a4a", "#a3a562", 0], path: "#c9bca0", grass: [0.05, "#5d6f38", "#aab067", 0, 0.05], air: 0.0025, fill: ["#e6e0d2", 0.95], lamp: [TEAL, 0.7], pines: true },
  small: { sky: ["#1f2350", "#d98aa0"], stars: 0.5, ground: ["#465a3c", "#5f7148", 0], path: "#a79a92", grass: [0.16, "#34482f", "#8ea061", 0, 0.08], bowl: -1, air: 0.002, fill: ["#a98fb0", 0.6], lamp: [TEAL, 1.7], neighbours: true },
  late: { sky: ["#b9c2c4", "#d9dcd8"], ground: ["#6d7a68", "#879080", 0], path: "#a3a49f", grass: [0.34, "#566452", "#a7b09c", 0, 0.55], air: 0.055, fill: ["#d5dad8", 0.8], lamp: [TEAL, 0.9] },
  water: { sky: ["#16375c", "#e8c9a8"], sun: [-34, 2.5, "#ffc890"], stars: 0.35, cloud: [0.42, "#e9b9a2"], ground: ["#20384a", "#20384a", 1], path: "#8d8a80", grass: [0, "#000", "#000", 0, 0], air: 0.0008, fill: ["#a8b0b8", 0.75], lamp: [TEAL, 1.4], water: true },
  mirror: { sky: ["#2b2f4d", "#d77f45"], sun: [38, 3, "#ff9a55"], cloud: [0.5, "#8e5a5a"], ground: ["#5b4a2c", "#7a5a30", 5], path: "#94826c", grass: [0.14, "#4a3d22", "#a8823f", 0, 0.1], air: 0.016, fill: ["#c08c68", 0.6], lamp: [TEAL, 1.2], supper: true },
  drawn: { sky: ["#e9e0cd", "#e9e0cd"], paper: true, ground: ["#e6dcc7", "#ece4d2", 2], path: "#e9e0cd", grass: [0.26, "#3a3632", "#6b655d", 0, 0.03], air: 0.02, fill: ["#f4ecdc", 1.1], lamp: ["#e9e0cd", 0] },
  lights: { sky: ["#04060c", "#0a0e18"], ground: ["#0c1110", "#121816", 0], path: "#22262a", grass: [0.16, "#070b09", "#141c18", 0, 0.05], air: 0.03, fill: ["#1a2230", 0.35], lamp: [TEAL, 0], lights: true },
};
/** Open ground has its hour and its floor from how far round it is, the way the words do (interaction/lamp-path.ts openGround). */
const HOURS = [["#5a87b4", "#e6ecea", [70, 40, "#fff2d4"], 1, 0], ["#27315e", "#e7a06c", [-40, 5, "#ffb070"], 0.65, 0.1], ["#0a1024", "#26314f", null, 0.34, 1], ["#7fa0b4", "#f0d9c4", [110, 9, "#ffe0b8"], 0.8, 0]];
const FLOORS = { Clover: ["#4f7a3a", "#6f9a4a", 9, 0.1], "Pine needles": ["#6b4a2e", "#855c36", 8, 0], "Flat stones with moss between them": ["#8b8d86", "#a2a298", 3, 0.04], "Short turf, with rabbit about it": ["#5a7a3c", "#7d9449", 0, 0.07], "Sand, raked by nobody but the wind": ["#cdb68c", "#dcc9a2", 4, 0], "Dry leaves, up over your feet": ["#8a5526", "#b87a33", 5, 0], "Chalk, with a thin skin of grass": ["#b9bd9a", "#dcdccc", 6, 0.12], "Bare earth, just dug": ["#4b3626", "#64492f", 7, 0] };
function openLook(turn, floor, kept) {
  const h = (Math.imul(turn ^ 0x5bd1, 0x9e3779b1) >>> 0) >>> 5, [top, hor, sun, fill, stars] = HOURS[(h >>> 11) % HOURS.length], [a, b, kind, grass] = FLOORS[floor] ?? FLOORS.Clover;
  return { sky: [top, hor], sun, stars, cloud: [0.4, "#e8dccf"], ground: [a, b, kind], path: "#a89f8e", grass: [grass, a, b, 0, 0.12], air: 0.014, fill: [hor, fill], lamp: [TEAL, (stars ? 1.6 : 0.9) * (kept ? 1.35 : 1)], edge: h % 3 };
}

// ---- the shaders ---------------------------------------------------------------------------------------------------------------------------
const GATE = /* glsl */`
  uniform float uTheta, uTurn, uTime, uGate, uThread; uniform vec3 uPole;
  /** The angle of a point round the pole, counted the way your eyes are: the short way from them. */
  float roundTo(vec3 w) { float d = atan(uPole.x - w.x, uPole.z - w.z) - uTheta; return uTheta + d - 6.2831853 * floor(d / 6.2831853 + 0.5); }
  /** How near the cut this is, 0 to 1; past it there's nothing, because that's the next clearing's. */
  float gate(vec3 w) { if (uGate < 0.5) return 0.; float d = 3.14159265 - abs(roundTo(w) - uTurn * 6.2831853); if (d < 0.) discard; return 1. - smoothstep(0., 0.007, d); }`;
const NOISE = /* glsl */`
  float h1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec2 h2(vec2 p) { return vec2(h1(p), h1(p + 17.7)); }
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { return vn(p) * .54 + vn(p * 2.07 + 13.4) * .30 + vn(p * 4.19 - 5.2) * .16; }
  /** Nearest of a scatter of points: x how far, y which. */
  vec2 cell(vec2 p) { vec2 i = floor(p), f = fract(p), best = vec2(9., 0.); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), o = h2(i + g); float d = length(g + o - f); if (d < best.x) best = vec2(d, h1(i + g + 3.1)); } return best; }`;
const LAND = /* glsl */`
  uniform float uBowl;
  float landY(float r) { float o = max(r - 5.2, 0.); return uBowl > 0. ? pow(o / 9., 1.7) * uBowl : uBowl < 0. ? -o * o / 15. : 0.; }`;
const SKY = /* glsl */`
  uniform vec3 uTop, uHor, uSun, uSunCol, uCloudCol; uniform float uStars, uCloud, uPaper;
  vec3 skyIn(vec3 d) {
    float h = max(d.y, 0.); vec3 c = mix(uHor, uTop, pow(h, .52));
    if (uPaper > .5) return c * (.965 + .07 * vn(gl_FragCoord.xy * .7)) - .03 * fbm(d.xy * 9.);
    if (uCloud > 0. && d.y > .01) { vec2 p = d.xz / (d.y + .16); float n = fbm(p * 1.15 + uTime * .0025); c = mix(c, uCloudCol, smoothstep(.62 - uCloud * .3, .86, n) * smoothstep(.0, .22, d.y) * .75); }
    float s = max(dot(d, uSun), 0.); c += uSunCol * (smoothstep(.9994, .9998, s) * 5. + pow(s, 260.) * .55 + pow(s, 9.) * .20);
    if (uStars > 0.) { vec2 p = vec2(atan(d.x, d.z) * 42., d.y * 62.); vec2 q = cell(p); float tw = .75 + .25 * sin(uTime * (1. + q.y * 2.) + q.y * 40.); c += vec3(.9, .95, 1.) * uStars * smoothstep(.075, .0, q.x) * step(.62, q.y) * tw * smoothstep(.0, .25, d.y); }
    return c;
  }`;
const LIGHT = /* glsl */`
  uniform vec3 uLamp, uFill; uniform float uLampI, uAir;
  vec3 lit(vec3 albedo, vec3 w, vec3 n) {
    vec3 to = uPole + vec3(0., ${HEAD.toFixed(2)}, 0.) - w; float d2 = dot(to, to);
    float lamp = uLampI * 9. / (1.5 + d2) * (.35 + .65 * max(dot(n, normalize(to)), 0.));
    float sun = max(dot(n, uSun), 0.);
    return albedo * (uFill * (.62 + .38 * n.y) + uSunCol * sun * .9 + uLamp * lamp);
  }
  vec3 far(vec3 c, vec3 w) { float d = length(w - cameraPosition); return mix(uHor, c, exp(-pow(d * uAir, 1.35))); }`;
const HEAD_F = `precision highp float;\n${GATE}\n${NOISE}\n${SKY}\n${LIGHT}`;
const OUT = "\n#include <colorspace_fragment>\n";
const EDGE = " c = mix(c, vec3(.22, .84, .77), edge * .7 * uThread);";

const GROUND_V = `${GATE.replace(/float gate[\s\S]*$/, "")}\n${LAND}\nvarying vec3 vW; varying vec3 vN;
  void main() { vec4 w = modelMatrix * vec4(position, 1.); float r = length(w.xz - uPole.xz); w.y += landY(r); float e = .2, s = (landY(r + e) - landY(r)) / e; vec2 o = r > .001 ? (w.xz - uPole.xz) / r : vec2(0.); vN = normalize(vec3(-s * o.x, 1., -s * o.y)); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const GROUND_F = `${HEAD_F}
  uniform vec3 uA, uB, uPath, uInk[4], uUnder[4]; uniform float uInked[4]; uniform int uKind; uniform float uDark, uRing;
  varying vec3 vW; varying vec3 vN;
  void main() {
    float edge = gate(vW); vec2 p = vW.xz - uPole.xz; float r = length(p); vec3 n = normalize(vN), c; vec3 toEye = normalize(cameraPosition - vW);
    float big = fbm(p * .35 + uTurn * 7.3), mid = fbm(p * 2.1 - uTurn * 3.1), fine = vn(p * 34.);
    c = mix(uA, uB, smoothstep(.3, .7, big * .6 + mid * .4)) * (.78 + .44 * fine);
    if (uKind == 3) { vec2 q = cell(p * .95); float gap = smoothstep(.34, .62, q.x); c = mix(mix(uA, uB, q.y) * (.8 + .4 * mid), vec3(.13, .2, .06) * (.7 + .6 * fine), gap); }
    if (uKind == 4) { c = mix(uA, uB, mid) * (.9 + .2 * fine); c *= .93 + .1 * sin(p.x * 9. + fbm(p * .8) * 9.); }
    if (uKind == 5) { vec2 q = cell(p * 7.); c = mix(uA, uB, q.y) * (.55 + .8 * smoothstep(.75, .1, q.x)); }
    if (uKind == 6) c = mix(uA, uB, smoothstep(.45, .7, mid)) * (.9 + .16 * fine);
    if (uKind == 7) { vec2 q = cell(p * 5.); c = mix(uA, uB, q.y) * (.6 + .6 * smoothstep(.8, .1, q.x)); }
    if (uKind == 8) c = mix(uA, uB, vn(vec2(p.x * 60. + p.y * 9., p.y * 7.))) * (.7 + .5 * mid);
    if (uKind == 9) { vec2 q = cell(p * 11.); c = mix(uA, uB, q.y) * (.62 + .6 * smoothstep(.7, .05, q.x)); if (q.y > .955) c = mix(c, vec3(.85, .8, .78), smoothstep(.3, .1, q.x)); }
    // the path: gravel between two soft edges
    float wob = (vn(p * 3.) - .5) * .16, on = smoothstep(3.22, 3.36, r + wob) * (1. - smoothstep(4.64, 4.78, r + wob)); vec2 g = cell(p * 17.);
    vec3 gravel = uPath * (.52 + .62 * g.y) * (.62 + .55 * smoothstep(.62, .12, g.x));
    if (uKind == 2) {                                       // charcoal on canvas, and whoever's been by
      float weave = .97 + .03 * sin(p.x * 260.) * sin(p.y * 260.); c = mix(uA, uB, mid) * weave;
      float a = atan(-p.x, -p.y) / 1.5707963, side = floor(a + .5); int k = int(mod(side + 4., 4.)); float worn = fbm(p * 2.6 + 4.), ends = smoothstep(.5, .36, abs(a - side) + (mid - .5) * .3);
      for (int i = 0; i < 4; i++) if (i == k && uInked[i] > .5) { float brush = .6 + .4 * vn(vec2(r * 22., a * 5.)); vec3 ink = uInked[i] > 1.5 ? mix(uUnder[i], uInk[i], smoothstep(.36, .5, worn)) : uInk[i]; c = mix(c, ink, on * ends * brush * smoothstep(.2, .34, worn)); }
      float l1 = abs(r + (vn(p * 5.) - .5) * .05 - 3.3), l2 = abs(r + (vn(p * 4. + 9.) - .5) * .06 - 4.7), grain = .45 + .55 * vn(p * 42.);
      c = mix(c, vec3(.045, .04, .038), max(smoothstep(.035, .008, l1), smoothstep(.04, .01, l2)) * grain);
      c = far(c, vW); c = mix(c, vec3(.22, .84, .77), edge * .7 * uThread); gl_FragColor = vec4(c, 1.); ${OUT} return;
    }
    if (uKind == 1) {                                       // a finger of water, and the sky in it
      float t = uTime * .35; vec3 wn = normalize(vec3((vn(p * 1.3 + t) - .5) * .012, 1., (vn(p * 1.3 - t + 7.) - .5) * .012));
      // Behind the ring the water's tipped every way. A scrap of it shines only if it's tipped to the one angle that sends the lamp to your eye, so
      // what you see is a road, and it comes to you and nobody else. As the water settles the road draws in, till it's one lamp again. (How likely a
      // slope is: Cox and Munk, 1954, who measured the sea by it.)
      float rough = 0.;
      if (uRing >= 0.) { float q = r - uRing * 3.2, wave = exp(-q * q * 5.) * cos(q * 9.) * .16; wn = normalize(wn + vec3(p.x, 0., p.y) / max(r, .01) * wave); float since = max(uRing - r / 3.2, 0.); rough = smoothstep(0., .6, since) * exp(-since * .26) * smoothstep(17., 12., uRing); }
      vec3 rd = reflect(-toEye, wn); rd.y = abs(rd.y); float fr = .32 + .68 * pow(1. - max(dot(toEye, wn), 0.), 3.);
      vec3 lampAt = uPole + vec3(0., ${HEAD.toFixed(2)}, 0.); vec3 s = skyIn(rd); c = mix(lit(mix(uA * .5, gravel * .55, on), vW, vec3(0., 1., 0.)), s, fr);
      vec3 rl = normalize(lampAt - vW); float still = 1. - min(1., rough * 1.6); c += uLamp * uLampI * .5 * pow(max(dot(rd, rl), 0.), 420.) * still;
      if (rough > .004) {
        vec3 tip = normalize(rl + toEye); float slope2 = (1. - tip.y * tip.y) / (tip.y * tip.y), road = exp(-slope2 / (.001 + .11 * rough)), begun = smoothstep(.004, .06, rough), sum = road * road * .10;
        vec2 to = normalize(uPole.xz - cameraPosition.xz), w2 = vec2(dot(p, vec2(-to.y, to.x)), dot(p, to));     // slivers, lying across the road as they do on the sea
        for (int i = 0; i < 3; i++) { float k = 1. + float(i) * .9; vec2 bit = cell(w2 * vec2(9., 30.) * k + float(i) * 17.); float turning = .5 + .5 * sin(uTime * (2.5 + bit.y * 7.) + bit.y * 91.);
          sum += (1.5 - .3 * float(i)) * smoothstep(1. - road * .8, 1.06 - road * .5, turning) * smoothstep(.42, .12, bit.x) * (.35 + .65 * bit.y); }
        c += mix(uLamp, vec3(1.), min(.55, sum * .4)) * uLampI * begun * sum;
      }
      c = mix(c, vec3(.22, .84, .77), edge * .7 * uThread); gl_FragColor = vec4(c, mix(.98, .52 + .42 * fr, still)); ${OUT} return;
    }
    if (uRing >= 0.) { float q = r - uRing * 3.2; float wave = exp(-q * q * 6.); n = normalize(n + vec3(p.x, 0., p.y) / max(r, .01) * wave * .5 * cos(q * 9.)); c *= 1. + wave * .5; }
    c = mix(c, gravel, on); c = lit(c, vW, normalize(n + vec3(g.x - .4, 0., g.y - .5) * on * .5));
    if (uDark > .5) c = mix(c, vec3(.004, .006, .016), smoothstep(4.5, 2.4, r + (mid - .5) * .5));
    c = far(c, vW);${EDGE} gl_FragColor = vec4(c, 1.); ${OUT}
  }`;
const GRASS_V = `${GATE.replace(/float gate[\s\S]*$/, "")}\n${LAND}
  attribute vec4 blade; attribute float up; uniform float uTall, uLean, uWind; varying vec3 vW; varying float vUp; varying float vR;
  float s1(vec2 p) { return sin(p.x * .7 + uTime * 1.1) * .5 + sin(p.y * .9 - uTime * .8 + p.x * .3) * .5; }
  void main() {
    vec3 at = vec3(uPole.x + blade.x, uPole.y, uPole.z + blade.y); float r = length(blade.xy); at.y += landY(r);
    float away = length(at - cameraPosition), tall = uTall * (.45 + .9 * blade.z) * smoothstep(.05, 1.5, r), wide = (.006 + .0011 * away) * (1. - up * .92) * step(.001, uTall);
    vec2 inward = -blade.xy / max(r, .01); float a = blade.w * 6.2831; vec2 own = vec2(cos(a), sin(a));
    vec2 lean = own * .22 + inward * uLean * 1.25 + vec2(1., .35) * uWind * s1(blade.xy);
    vec2 bend = lean * up * up * tall; vec3 across = normalize(cross(vec3(0., 1., 0.), cameraPosition - at));
    vec3 w = at + vec3(bend.x, tall * up * (1. - .30 * min(1., dot(lean, lean))), bend.y) + across * position.x * wide;
    vW = w; vUp = up; vR = blade.z; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
  }`;
const GRASS_F = `${HEAD_F}
  uniform vec3 uRoot, uTip; uniform float uDark; varying vec3 vW; varying float vUp; varying float vR;
  void main() { float edge = gate(vW); vec3 c = mix(uRoot, uTip, vUp * vUp * (.6 + .6 * vR)) * (.75 + .5 * vR); if (uPaper < .5) c = lit(c, vW, normalize(vec3(.2 * vR, .9, .2)));
    if (uDark > .5) c = mix(c, vec3(.004, .006, .016), smoothstep(4.3, 2.4, length(vW.xz - uPole.xz)));
    c = far(c, vW);${EDGE} gl_FragColor = vec4(c, 1.); ${OUT} }`;
const SKY_V = "varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }";
const SKY_F = `${HEAD_F}\nvarying vec3 vW; void main() { float edge = gate(vW); vec3 c = skyIn(normalize(vW - cameraPosition)); c = mix(c, vec3(.22, .84, .77), edge * .7 * uThread); gl_FragColor = vec4(c, 1.); ${OUT} }`;
const SOLID_V = `varying vec3 vW; varying vec3 vN; varying vec3 vC; attribute vec3 tint;
  void main() { mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
    vec4 w = m * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(m) * normal); vC = tint; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SOLID_F = `${HEAD_F}\nuniform vec3 uColour, uGlow; uniform float uAlpha; varying vec3 vW; varying vec3 vN; varying vec3 vC;
  void main() { float edge = gate(vW); vec3 a = uColour * vC, c = uPaper > .5 ? mix(a, vec3(.05, .045, .04), .8) * (.8 + .4 * vn(gl_FragCoord.xy * .6)) : lit(a, vW, normalize(vN)); c += uGlow; c = far(c, vW); gl_FragColor = vec4(c, uAlpha); ${OUT} }`;

// ---- making things -------------------------------------------------------------------------------------------------------------------------
/** Several simple shapes as one, each with its colour. */
function joined(parts) {
  const P = [], N = [], T = [], c = new THREE.Color();
  for (const [g0, colour, m] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0; if (m) g.applyMatrix4(m); c.set(colour);
    const p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i)); T.push(c.r, c.g, c.b); }
  }
  const out = new THREE.BufferGeometry(); for (const [k, a] of [["position", P], ["normal", N], ["tint", T]]) out.setAttribute(k, new THREE.Float32BufferAttribute(a, 3)); return out;
}
const move = (x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3().setScalar(s));
/** Numbers that come out the same every time, so a clearing's the same clearing when you go back. */
const dice = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const land = (r, bowl) => { const o = Math.max(r - 5.2, 0); return bowl > 0 ? Math.pow(o / 9, 1.7) * bowl : bowl < 0 ? (-o * o) / 15 : 0; };

let shapes = null;
function shapesOnce() {
  if (shapes) return shapes;
  const rings = 58, around = 96, pos = [], idx = [];
  for (let i = 0; i <= rings; i++) { const k = i / rings, r = k < 0.5 ? k * 2 * 9 : 9 + Math.pow((k - 0.5) * 2, 2.4) * 260; for (let j = 0; j < around; j++) { const a = (j / around) * TAU; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); } }
  for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) { const a = i * around + j, b = i * around + ((j + 1) % around), c = a + around, d = b + around; idx.push(a, b, c, b, d, c); }
  const ground = new THREE.BufferGeometry(); ground.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); ground.setIndex(idx);
  const grass = new THREE.InstancedBufferGeometry(), v = [], up = [], tri = []; for (let i = 0; i < 4; i++) { const u = i / 4; v.push(-1, 0, 0, 1, 0, 0); up.push(u, u); } v.push(0, 0, 0); up.push(1);
  for (let i = 0; i < 3; i++) { const a = i * 2; tri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } tri.push(6, 7, 8);
  grass.setAttribute("position", new THREE.Float32BufferAttribute(v, 3)); grass.setAttribute("up", new THREE.Float32BufferAttribute(up, 1)); grass.setIndex(tri);
  const d = dice(1224), blades = [];
  while (blades.length < 30000 * 4) { const r = 0.3 + 46 * Math.pow(d(), 1.12), a = d() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; if ((r > 3.24 && r < 4.76) || (Math.abs(x) < 0.78 && z < -4.4 && z > -17.5)) continue; blades.push(x, z, d(), d()); }
  grass.setAttribute("blade", new THREE.InstancedBufferAttribute(new Float32Array(blades), 4)); grass.instanceCount = blades.length / 4;
  const pine = joined([[new THREE.CylinderGeometry(0.018, 0.035, 0.3, 7), "#5a4332", move(0, 0.13, 0)], ...[0.2, 0.36, 0.52, 0.68, 0.82].map((y, i) => [new THREE.ConeGeometry(0.21 - i * 0.036, 0.3 - i * 0.03, 9, 1), ["#23422f", "#28492f", "#2d5234", "#335a38", "#3a633d"][i], move((i % 2 ? 1 : -1) * 0.006, y + 0.06, 0, 0, i * 1.1)])]);
  const person = joined([[new THREE.CapsuleGeometry(0.2, 0.62, 4, 10), "#2b2f3a", move(0, 1.02, 0)], [new THREE.SphereGeometry(0.125, 12, 10), "#3a3030", move(0, 1.62, 0)], [new THREE.CapsuleGeometry(0.075, 0.62, 3, 7), "#22252e", move(-0.1, 0.4, 0)], [new THREE.CapsuleGeometry(0.075, 0.62, 3, 7), "#22252e", move(0.1, 0.4, 0)]]);
  const post = joined([[new THREE.CylinderGeometry(0.04, 0.055, HEAD - 0.12, 14), "#4f8f7f", move(0, (HEAD - 0.12) / 2, 0)], [new THREE.CylinderGeometry(0.0435, 0.0445, 0.24, 14), "#c9814f", move(0, 1.25, 0)], [new THREE.CylinderGeometry(0.1, 0.13, 0.1, 14), "#3f7568", move(0, 0.05, 0)]]);
  const cap = joined([[new THREE.CylinderGeometry(0.1, 0.07, 0.05, 6), "#4f8f7f", move(0, HEAD - 0.16, 0)], [new THREE.ConeGeometry(0.17, 0.13, 6), "#4f8f7f", move(0, HEAD + 0.21, 0)], [new THREE.SphereGeometry(0.025, 8, 6), "#c9814f", move(0, HEAD + 0.29, 0)], ...[0, 1, 2, 3, 4, 5].map((i) => [new THREE.CylinderGeometry(0.007, 0.007, 0.3, 5), "#3f7568", move(Math.cos((i * TAU) / 6) * 0.115, HEAD, Math.sin((i * TAU) / 6) * 0.115)])]);
  const glass = joined([[new THREE.CylinderGeometry(0.112, 0.085, 0.27, 6), "#ffffff", move(0, HEAD, 0)]]);
  const planks = []; for (let i = 0; i < 30; i++) { const z = -4.72 - i * 0.42; planks.push([new THREE.BoxGeometry(1.42 + ((i * 7) % 5) * 0.012, 0.05, 0.4), ["#8a6a48", "#80623f", "#93724e", "#7a5d3e"][(i * 5) % 4], move(((i * 3) % 4) * 0.008, 0.045, z, 0, (((i * 11) % 7) - 3) * 0.0025)]); }
  planks.push([new THREE.BoxGeometry(1.2, 0.004, 0.02), "#f2efe6", move(0, 0.073, -4.78, 0, 0.012)]);
  shapes = { ground, grass, pine, person, post, cap, glass, boards: joined(planks), stone: joined([[new THREE.IcosahedronGeometry(1, 1), "#ffffff", new THREE.Matrix4().makeScale(1, 0.72, 0.86)]]), dome: new THREE.SphereGeometry(900, 48, 24) };
  return shapes;
}
function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.12, "rgba(255,255,255,.55)"); r.addColorStop(0.4, "rgba(255,255,255,.14)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export const INKS = { amber: "#e39a2d", green: "#4f9a57", indigo: "#5a56b8", teal: "#2f9f95", "soft rose": "#d98f98", "plain daylight": "#f7e7a8", saffron: "#e8a92e" };
/** A colour somebody chose, as a shade: ours, or one the web has a name for ("slate blue"), or ours inside a longer name ("a soft rose"). One nobody has is daylight. */
export function shadeOf(ink) {
  const c = String(ink ?? "").toLowerCase().trim(); if (Object.hasOwn(INKS, c)) return INKS[c]; if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(c)) return c;
  const web = c.replace(/^an? /, "").replaceAll(" ", ""); if (Object.hasOwn(THREE.Color.NAMES, web)) return web;
  return INKS[Object.keys(INKS).find((k) => c.split(" ").includes(k) || (k.includes(" ") && c.includes(k)))] ?? INKS["plain daylight"];
}

export function createLampPath(world) {
  const S = shapesOnce(), root = new THREE.Group(); root.name = POCKET; root.position.copy(AT);
  const shared = { uTheta: { value: 0 }, uTime: { value: 0 }, uPole: { value: AT.clone() } }, glow = glowTexture();
  const uniformsFor = () => ({ ...shared, uTurn: { value: 0 }, uGate: { value: 1 }, uThread: { value: 1 }, uTop: { value: C("#000") }, uHor: { value: C("#000") }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: C("#000") }, uCloudCol: { value: C("#fff") }, uStars: { value: 0 }, uCloud: { value: 0 }, uPaper: { value: 0 }, uLamp: { value: C(TEAL) }, uFill: { value: C("#fff") }, uLampI: { value: 1 }, uAir: { value: 0.01 }, uBowl: { value: 0 } });
  const solid = (u, colour = "#ffffff", more = {}) => new THREE.ShaderMaterial({ vertexShader: SOLID_V, fragmentShader: SOLID_F, uniforms: { ...u, uColour: { value: C(colour) }, uGlow: { value: C(more.glow ?? "#000") }, uAlpha: { value: more.alpha ?? 1 }, ...(more.free ? { uGate: { value: 0 } } : {}) }, transparent: (more.alpha ?? 1) < 1, side: more.side ?? THREE.FrontSide });

  // Two clearings at the most are ever in sight, and they're next to each other, so there are two of everything: one for the odd, one for the even.
  const slots = [0, 1].map(() => {
    const u = uniformsFor(), group = new THREE.Group(); group.visible = false; root.add(group);
    const gu = { ...u, uA: { value: C("#000") }, uB: { value: C("#000") }, uPath: { value: C("#000") }, uKind: { value: 0 }, uDark: { value: 0 }, uRing: { value: -1 }, uInk: { value: [0, 1, 2, 3].map(() => C("#fff")) }, uUnder: { value: [0, 1, 2, 3].map(() => C("#fff")) }, uInked: { value: [0, 0, 0, 0] } };
    const ru = { ...u, uDark: gu.uDark, uRoot: { value: C("#000") }, uTip: { value: C("#000") }, uTall: { value: 0 }, uLean: { value: 0 }, uWind: { value: 0 } };
    const ground = new THREE.Mesh(S.ground, new THREE.ShaderMaterial({ vertexShader: GROUND_V, fragmentShader: GROUND_F, uniforms: gu, side: THREE.DoubleSide }));
    const grass = new THREE.Mesh(S.grass, new THREE.ShaderMaterial({ vertexShader: GRASS_V, fragmentShader: GRASS_F, uniforms: ru, side: THREE.DoubleSide }));
    const sky = new THREE.Mesh(S.dome, new THREE.ShaderMaterial({ vertexShader: SKY_V, fragmentShader: SKY_F, uniforms: u, side: THREE.BackSide, depthWrite: false })); sky.renderOrder = -5;
    const boards = new THREE.Mesh(S.boards, solid(u)), props = new THREE.Group(); group.add(sky, ground, grass, boards, props);
    for (const m of [ground, grass, sky, boards]) m.frustumCulled = false;
    return { u, gu, ru, group, ground, grass, props, turn: null, look: null, key: "" };
  });

  // The lamp itself, and its wire, which are the same ones every time round, so nothing cuts them.
  const pu = uniformsFor(); pu.uGate.value = 0;
  const post = new THREE.Mesh(S.post, solid(pu)), cap = new THREE.Mesh(S.cap, solid(pu)), glass = new THREE.Mesh(S.glass, solid(pu, "#1b5a54")), wireMat = solid(pu, "#d98b55"), wire = new THREE.Mesh(new THREE.BufferGeometry(), wireMat);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: TEAL, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false })); halo.position.set(0, HEAD, 0); halo.scale.setScalar(2.4);
  root.add(post, cap, glass, wire, halo);
  const lampLight = new THREE.PointLight(TEAL, 0, 30, 1.6), fillLight = new THREE.PointLight("#ffffff", 0, 0, 0); lampLight.position.set(0, HEAD, 0); fillLight.position.set(6, 22, -14); root.add(lampLight, fillLight);
  world.standPocket(root);

  let thing = null, quarters = 0, theta = 0, known = false, swing = null, wound = null, ringAt = null, thrown = [], ringSeen = null;

  function wind(q) {   // the wire goes round as many times as you have
    if (wound === q) return; wound = q; const turns = Math.min(Math.abs(q) / 4, 40), P = [], sg = Math.sign(q) || 1, pitch = Math.min(0.013, 0.22 / Math.max(turns, 1));
    P.push(new THREE.Vector3(0, 1.36, -0.05)); const n = Math.max(2, Math.ceil(turns * 22));
    if (turns) for (let i = 0; i <= n; i++) { const a = (i / n) * turns * TAU * sg; P.push(new THREE.Vector3(-Math.sin(a) * 0.05, 1.35 - (i / n) * turns * pitch, -Math.cos(a) * 0.05)); }
    const last = P.at(-1); P.push(new THREE.Vector3(last.x * 1.15, last.y - 0.1, last.z * 1.15), new THREE.Vector3(last.x * 1.3, last.y - 0.34, last.z * 1.2));
    wire.geometry.dispose(); const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P), Math.max(12, n + 8), 0.0042, 5); g.setAttribute("tint", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); wire.geometry = g;
  }

  // ---- what stands in each ----
  const dispose = (g) => { g.traverse((o) => { if (o.material) { if (o.material.map && o.material.map !== glow) o.material.map.dispose(); o.material.dispose(); } if (o.geometry && !Object.values(S).includes(o.geometry)) o.geometry.dispose(); }); g.clear(); };
  const inst = (geometry, material, list) => { const m = new THREE.InstancedMesh(geometry, material, list.length); list.forEach((q, i) => m.setMatrixAt(i, q)); m.frustumCulled = false; return m; };
  function furnish(s, turn, look) {
    dispose(s.props); const { u, props } = s, d = dice(turn * 7919 + 17), bowl = look.bowl ?? 0;
    const stones = (list, colour, more) => props.add(inst(S.stone, solid(u, colour, more), list));
    if (look.pines) {   // the wrong way about: the further off, the bigger, by the square
      const list = []; while (list.length < 210) { const r = 7 + 170 * Math.pow(d(), 0.9), a = d() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; if (Math.abs(x) < 1.6 && z < 0) continue; list.push(move(x, -0.01, z, 0, d() * TAU, 0, 0.0046 * r * r * (0.75 + 0.5 * d()) + 0.02)); } props.add(inst(S.pine, solid(u, "#dfe8d6"), list));
    }
    if (look.seeds) { const seed = joined([...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [new THREE.CylinderGeometry(0.0009, 0.0009, 0.034, 3), "#fffaf0", move(Math.sin(i * 0.785) * 0.011, 0.016, Math.cos(i * 0.785) * 0.011, Math.cos(i * 0.785) * 0.7, 0, -Math.sin(i * 0.785) * 0.7)]), [new THREE.CylinderGeometry(0.002, 0.0012, 0.012, 4), "#7a5a3a", move(0, -0.007, 0)]]);
      const list = []; for (let i = 0; i < 130; i++) { const r = 1.2 + 13 * Math.pow(d(), 0.8), a = d() * TAU; list.push(move(Math.cos(a) * r, 0.5 + d() * 2.6, Math.sin(a) * r, d() * 0.6, d() * TAU, d() * 0.6, 1.4 + d() * 0.9)); } const m = inst(seed, solid(u, "#ffffff", { glow: "#4a4030" }), list); m.name = "falls"; props.add(m); }
    if (look.pebbles) { const n = Math.min(200, thing?.state?.pebbles ?? 0), list = []; for (let i = 0; i < n; i++) { const a = d() * TAU, r = 0.13 + 0.05 * Math.sqrt(i) * (0.6 + 0.6 * d()); list.push(move(Math.cos(a) * r, 0.015 + Math.max(0, 0.05 - r * 0.05), Math.sin(a) * r, d() * 3, d() * 3, 0, 0.02 + d() * 0.016)); } if (n) stones(list, "#b9b4a6"); }
    if (look.dark) {   // a pool of night, with whatever's been thrown in it
      const pool = new THREE.Mesh(new THREE.SphereGeometry(3.05, 40, 20, 0, TAU, 0, Math.PI / 2), new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: "varying vec3 vW; varying vec3 vN; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }",
        fragmentShader: `${HEAD_F}\nvarying vec3 vW; varying vec3 vN; void main(){ gate(vW); float k = abs(dot(normalize(vN), normalize(cameraPosition - vW))); gl_FragColor = vec4(vec3(.004,.006,.018), pow(k, 1.7) * .74); ${OUT} }` })); pool.renderOrder = 3; pool.scale.set(0.98, 0.62, 0.98); props.add(pool);
      const shade = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: "#02030a", transparent: true, depthWrite: false, fog: false, toneMapped: false })); shade.position.set(0, HEAD, 0); shade.scale.setScalar(2.6); shade.renderOrder = 4; shade.name = "near-only"; props.add(shade);
      const n = Math.min(400, thing?.state?.stars ?? 0), list = []; for (let i = 0; i < n; i++) { const a = d() * TAU, r = 0.5 + 2.2 * Math.sqrt(d()); list.push(move(Math.cos(a) * r, 0.05 + d() * d() * 1.4, Math.sin(a) * r, 0, 0, 0, 0.011 + 0.012 * d())); }
      if (n) { const m = inst(S.stone, solid(u, "#ffffff", { glow: "#f4f8ff" }), list); m.renderOrder = 4; m.material.transparent = true; props.add(m); }
    }
    if (look.neighbours) for (let i = 0; i < 6; i++) {   // the same lamp, a little way off, and whoever that is
      const a = (i / 6) * TAU + 0.27, r = 9.4, g = new THREE.Group(), glassy = solid(u, "#1b5a54", { glow: "#1fae9e" });
      g.add(new THREE.Mesh(S.post, solid(u)), new THREE.Mesh(S.cap, solid(u)), new THREE.Mesh(S.glass, glassy)); const who = new THREE.Mesh(S.person, solid(u, "#c9c2cc")); who.position.set(0.95, 0, 0.35); g.add(who);
      const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: TEAL, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false })); h.position.y = HEAD; h.scale.setScalar(2); g.add(h);
      g.position.set(Math.cos(a) * r, land(r, bowl), Math.sin(a) * r); g.rotation.set(Math.sin(a) * 0.42, 0, -Math.cos(a) * 0.42); props.add(g);
    }
    if (look.water) { const under = new THREE.Group(); under.scale.y = -1; const flip = { side: THREE.BackSide }; under.add(new THREE.Mesh(S.post, solid(u, "#9fc7bd", flip)), new THREE.Mesh(S.cap, solid(u, "#9fc7bd", flip)), new THREE.Mesh(S.glass, solid(u, "#1b5a54", { ...flip, glow: "#38d6c4" }))); under.name = "under"; props.add(under); }
    if (look.supper) {   // a board with the writing on backwards, and a window with somebody in
      const c = document.createElement("canvas"); c.width = 512; c.height = 200; const g = c.getContext("2d"); g.fillStyle = "#7a5b3a"; g.fillRect(0, 0, 512, 200); g.strokeStyle = "#5e4429"; for (let y = 12; y < 200; y += 17) { g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(170, y + 7, 340, y - 7, 512, y + 3); g.stroke(); }
      g.translate(512, 0); g.scale(-1, 1); g.fillStyle = "#f3ead6"; g.font = "italic 58px Georgia, serif"; g.textAlign = "center"; g.fillText("Stay for supper.", 256, 120); const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.36, 0.025), new THREE.MeshBasicMaterial({ map, fog: false, toneMapped: false, color: "#c9b59d" })); board.position.set(0, 1.86, -0.075); board.rotation.z = 0.03; board.name = "near-only"; props.add(board);
      const house = joined([[new THREE.BoxGeometry(6, 3, 5), "#3a2f30", move(0, 1.5, 0)], [new THREE.CylinderGeometry(0.01, 4.4, 2.4, 4, 1), "#2a2226", move(0, 4.2, 0, 0, Math.PI / 4)], [new THREE.BoxGeometry(0.7, 1.6, 0.7), "#3a2f30", move(1.7, 5, 0.6)]]), hm = new THREE.Mesh(house, solid(u, "#cbb"));
      hm.position.set(-17, 0, 30); hm.rotation.y = 0.5; props.add(hm); for (const [x, w] of [[-1.3, 1], [1.2, 1.3]]) { const win = new THREE.Mesh(joined([[new THREE.BoxGeometry(w, 1.05, 0.05), "#ffffff"]]), solid(u, "#000", { glow: "#ffb45a" })); win.position.set(x, 1.7, -2.53); hm.add(win); }
      const list = []; for (let i = 0; i < 26; i++) { const r = 16 + 30 * d(), a = d() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; if (Math.abs(x) < 3 && z < 0) continue; list.push(move(x, 0, z, 0, d() * TAU, 0, 5 + 5 * d())); } props.add(inst(S.pine, solid(u, "#8a7f7a"), list));
    }
    if (look.lights) for (const k of thing?.state?.kept ?? []) {   // somebody's, a long way off, and their bit of gravel
      const a = k.turn * 2.39996, r = 15 + 4.5 * Math.sqrt(Math.abs(k.turn)) * 1.6, h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: TEAL, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false })); h.position.set(Math.cos(a) * r, HEAD, Math.sin(a) * r); h.scale.setScalar(1.9); props.add(h);
      const p = new THREE.Mesh(new THREE.CircleGeometry(4.5, 28), new THREE.MeshBasicMaterial({ map: glow, color: "#1f8f84", transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false })); p.rotation.x = -Math.PI / 2; p.position.set(h.position.x, 0.03, h.position.z); props.add(p);
    }
    if (look.edge === 0) { const list = [], per = 74; for (let row = 0; row < 4; row++) for (let i = 0; i < per; i++) { const a = -0.5 + ((i + (row % 2) * 0.5) / per) * Math.PI * 1.05, r = 10.6 + (d() - 0.5) * 0.1, m = new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, 0.1 + row * 0.19, Math.sin(a) * r), new THREE.Quaternion().setFromEuler(new THREE.Euler((d() - 0.5) * 0.16, -a + Math.PI / 2, (d() - 0.5) * 0.12)), new THREE.Vector3(0.25 + 0.06 * d(), 0.145, 0.24 - row * 0.02)); if (row === 3 && d() < 0.35) continue; list.push(m); } stones(list, "#a6a295"); }
    if (look.edge === 1) { const list = []; for (let i = 0; i < 40; i++) { const r = 11 + 26 * d(), a = d() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; if (Math.abs(x) < 2.5 && z < 0) continue; list.push(move(x, 0, z, 0, d() * TAU, 0, 5 + 4 * d())); } props.add(inst(S.pine, solid(u, "#e6ead8"), list)); }
  }

  function dress(s, turn) {
    const st = thing?.state ?? {}, kept = (st.kept ?? []).find((k) => k.turn === turn);
    let id = turn === 0 ? "home" : ["slow", "well", "dark", "far-big", "small"][turn - 1] ?? ["late", "water", "mirror", "drawn", "lights"][-turn - 1] ?? "open";
    const key = `${turn}|${id}|${kept?.name ?? ""}|${id === "well" ? st.pebbles : id === "dark" ? st.stars : id === "lights" ? JSON.stringify(st.kept) : ""}`;
    if (s.key !== key) {
      let look = LOOKS[id];
      if (id === "home") { const sky = world.skyNow?.() ?? null, day = 1 - (sky?.night ?? 1); look = { sky: [sky?.top ?? C("#0b1230"), sky?.horizon ?? C("#27325c")], stars: 1 - day, cloud: [0.25, "#8ea0b8"], ground: ["#4d5b3a", "#667148", 0], path: "#9b958a", grass: [0.1, "#3b482c", "#8b9660", 0, 0.1], air: 0.012, fill: [sky?.horizon ?? "#5a6a90", 0.45 + 0.6 * day], lamp: [TEAL, 1.7 - 0.8 * day], home: true }; }
      if (id === "open") look = openLook(turn, thing?.state?.turn === turn && st.ground ? st.ground : floorOf(turn), !!kept);
      s.look = look; s.key = key; const { u, gu, ru } = s, [az, el, sc] = look.sun ?? [0, 90, "#000000"], A = THREE.MathUtils.degToRad(az), E = THREE.MathUtils.degToRad(el);
      u.uTurn.value = turn; u.uTop.value.set(look.sky[0]); u.uHor.value.set(look.sky[1]); u.uSun.value.set(-Math.sin(A) * Math.cos(E), Math.sin(E), Math.cos(A) * Math.cos(E)); u.uSunCol.value.set(sc); u.uStars.value = look.stars ?? 0; u.uCloud.value = look.cloud?.[0] ?? 0; u.uCloudCol.value.set(look.cloud?.[1] ?? "#fff"); u.uPaper.value = look.paper ? 1 : 0;
      u.uLamp.value.set(look.lamp[0]); u.uLampI.value = look.lamp[1]; u.uThread.value = Math.min(1, 0.12 + look.lamp[1] * 0.75); u.uFill.value.set(look.fill[0]).multiplyScalar(look.fill[1]); u.uAir.value = look.air; u.uBowl.value = look.bowl ?? 0;
      gu.uA.value.set(look.ground[0]); gu.uB.value.set(look.ground[1]); gu.uKind.value = look.ground[2]; gu.uPath.value.set(look.path); gu.uDark.value = look.dark ? 1 : 0; s.ground.material.transparent = !!look.water; s.ground.material.depthWrite = !look.water; s.ground.renderOrder = look.water ? 2 : 0;
      ru.uTall.value = look.grass[0]; ru.uRoot.value.set(look.grass[1]); ru.uTip.value.set(look.grass[2]); ru.uLean.value = look.grass[3]; ru.uWind.value = look.grass[4]; s.grass.visible = look.grass[0] > 0;
      furnish(s, turn, look);
    }
    if (id === "drawn") SIDES.forEach((side, i) => { const c = st.paint?.[side] ?? []; s.gu.uInked.value[i] = Math.min(2, c.length); s.gu.uInk.value[i].set(shadeOf(c[0])); s.gu.uUnder.value[i].set(shadeOf(c[1])); });
    s.turn = turn;
  }
  const names = Object.keys(FLOORS); const floorOf = (turn) => ["Clover", "Pine needles", "Flat stones with moss between them", "Short turf, with rabbit about it", "Sand, raked by nobody but the wind", "Dry leaves, up over your feet", "Chalk, with a thin skin of grass", "Bare earth, just dug"][(Math.imul(turn ^ 0x5bd1, 0x9e3779b1) >>> 0) % names.length];

  // ---- people in the water: whoever's on the path, however far round, the right way down ----
  const reflections = new Map();
  function reflect() {
    const s = slots.find((s) => s.group.visible && s.look?.water); for (const m of reflections.values()) m.visible = false; if (!s) return;
    const all = [...(thing?.state?.others ?? [])];
    for (const o of all) {
      let m = reflections.get(o.who); if (!m) { m = new THREE.Mesh(S.person, solid(s.u, "#ffffff", { side: THREE.BackSide })); m.scale.y = -1; reflections.set(o.who, m); root.add(m); }
      const p = spot((o.q * Math.PI) / 2, 3.9); m.position.set(p.x, -0.02, p.z); m.rotation.y = -(o.q * Math.PI) / 2; m.material.uniforms.uColour.value.set(shadeOf(o.ink)).multiplyScalar(1.6); m.material.uniforms.uGlow.value.copy(m.material.uniforms.uColour.value).multiplyScalar(0.22); m.visible = true;
    }
  }

  // ---- a pebble, as it goes where you are ----
  const pebble = new THREE.Mesh(S.stone, solid(pu, "#c9c3b4")), hanging = new THREE.Mesh(S.stone, solid(pu, "#c9c3b4")); pebble.visible = hanging.visible = false; root.add(pebble, hanging);
  function toss(eye) {
    const id = slots.find((s) => s.turn === Math.round(theta / TAU))?.look, from = spot(theta, R).add(new THREE.Vector3(0, 1.35, 0)), f = new THREE.Vector3(-Math.sin(eye.az), 0, Math.cos(eye.az)), side = new THREE.Vector3(-f.z, 0, f.x);
    thrown = [{ t: 0, from, f, side, look: id ?? {} }]; world.wake();
  }
  function fly(p, dt) {
    p.t += dt; const { t, from, f, side, look } = p, at = pebble.position, arc = (k, reach = 5, high = 1.5) => at.copy(from).addScaledVector(f, k * reach).setY(from.y * (1 - k) + 4 * high * k * (1 - k) + 0.03 * k); let size = 0.03, done = 2.2;
    if (look.bowl > 0) { const k = Math.min(1, t * t * 1.6); at.lerpVectors(from, new THREE.Vector3(0, 1.1, 0), k); if (k >= 1) at.y = Math.max(0.05, 1.1 - (t - 0.79) ** 2 * 4); done = 1.6; }
    else if (look.dark) { const k = Math.min(1, t / 2.4); at.lerpVectors(from, new THREE.Vector3(0.6, 0.35, 0.5), 1 - (1 - k) ** 2); size = lerp(0.035, 0.012, k); done = 2.6; }
    else if (look.pines) { const k = Math.min(1, t / 2.2); arc(k, 26, 7); size = 0.03 + 1.25 * k * k; at.y += size * 0.7 * k; done = 4.2; if (t > 3.2) size *= Math.max(0.03, 1 - (t - 3.2)); }
    else if (look.neighbours) { const k = Math.min(1, t / 1.8); at.copy(from).addScaledVector(f, k * 14).setY(from.y + 1.6 * Math.sin(k * 2.2) - 5 * k * k); if (t > 1.9) { const j = Math.min(1, (t - 1.9) / 0.7); at.copy(from).addScaledVector(f, -3 + j * 3.4).setY(1.75 - 0.3 * j * j); } done = 2.7; }
    else if (look.supper) { const k = Math.min(1, t / 1); arc(k); at.addScaledVector(side, (1 - k) * 0.7); }
    else if (look.water) { const k = Math.min(1, t / 0.7); arc(k, 2.2, 0.5); if (k >= 1 && !p.rung) { p.rung = true; ring(); } done = 0.75; }
    else if (look.seeds) { const k = 1 - Math.exp(-t * 0.8); at.copy(from).addScaledVector(f, k * 1.8).setY(from.y + k * 1.9); done = 6; }
    else arc(Math.min(1, t / 1));
    pebble.scale.setScalar(size); pebble.visible = t < done; if (t >= done) thrown = [];
  }
  const ring = () => { ringAt = shared.uTime.value; world.wake(); };

  function turnIn(q) { theta = (q * Math.PI) / 2; }
  const LAP = 5.2;   // seconds for one time round; more than one goes quicker, the way it does
  function set(t, mine) {
    thing = t ?? null; const q = t?.state?.quarters; if (!Number.isInteger(q)) { known = false; return; }
    if (!known) { turnIn(q); known = true; }
    else if (q !== quarters && (q - quarters) % 4 === 0 && mine) { const n = Math.abs(q - quarters) / 4; swing = { from: theta, to: (q * Math.PI) / 2, t: 0, for: Math.min(13, LAP * Math.pow(n, 0.62)) }; }
    quarters = q; const r = t.state.rang; if (Number.isFinite(r) && r !== ringSeen) { if (ringSeen !== null) ring(); ringSeen = r; }
    world.wake();
  }

  function update(time, dt, inside) {
    shared.uTime.value = time; if (!inside) return;
    if (swing) { swing.t += dt; const k = Math.min(1, swing.t / swing.for), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; theta = lerp(swing.from, swing.to, e); if (k >= 1) swing = null; world.wake(); }
    else {   // on foot: your eyes' own angle, going on from where it was, and put right against the world's count when you've stopped
      const x = world.camera.position.x - AT.x, z = world.camera.position.z - AT.z; if (Math.hypot(x, z) > 0.4) theta += wrap(Math.atan2(-x, -z) - theta);
      const want = (quarters * Math.PI) / 2; if (known && Math.abs(theta - want) > Math.PI * 1.02) theta += TAU * Math.round((want - theta) / TAU);
    }
    shared.uTheta.value = theta; const near = Math.round(theta / TAU), over = theta - near * TAU, next = Math.abs(over) < 0.004 ? null : near + Math.sign(over);
    for (const s of slots) s.group.visible = false;
    for (const turn of [near, next]) if (turn !== null) { const s = slots[((turn % 2) + 2) % 2]; dress(s, turn); s.group.visible = true; for (const o of s.props.children) if (o.name === "near-only") o.visible = Math.abs(theta - turn * TAU) < Math.PI; }
    // The lamp's in both of them, so it goes from one's light to the other's as you pass behind it.
    const a = slots[((near % 2) + 2) % 2].look, b = next === null ? a : slots[((next % 2) + 2) % 2].look, k = THREE.MathUtils.smoothstep(Math.abs(over), 2.2, Math.PI) * 0.5, breath = 1 + 0.03 * Math.sin(time * 1.7) + 0.02 * Math.sin(time * 4.1), power = lerp(a.lamp[1], b.lamp[1], k) * breath;
    const colour = C(a.lamp[0]).lerp(C(b.lamp[0]), k), sky = C(a.fill[0]).lerp(C(b.fill[0]), k), bright = lerp(a.fill[1], b.fill[1], k), paper = (a.paper ? 1 - k : 0) + (b.paper && a !== b ? k : 0);
    halo.material.color.copy(C(TEAL)).multiplyScalar(Math.min(1.2, power)); halo.visible = power > 0.02; halo.scale.setScalar(1.7 + power * 0.8); glass.material.uniforms.uGlow.value.copy(C(TEAL)).multiplyScalar(Math.min(1, power) * 1.1); glass.material.uniforms.uColour.value.set(a.dark ? "#020308" : "#1b5a54");
    pu.uFill.value.copy(sky).multiplyScalar(bright * 0.9); pu.uLamp.value.copy(colour); pu.uLampI.value = power * 0.12; pu.uPaper.value = paper > 0.5 ? 1 : 0; pu.uAir.value = 0;
    lampLight.color.copy(colour); lampLight.intensity = power * 14; fillLight.color.copy(sky); fillLight.intensity = bright * 2.2;
    const rung = ringAt === null ? -1 : time - ringAt; for (const s of slots) s.gu.uRing.value = rung >= 0 && rung < (s.look?.water ? 17 : 7) ? rung : -1; if (rung >= 17 || (rung >= 7 && !slots.some((s) => s.group.visible && s.look?.water))) ringAt = null; else if (rung >= 0) world.wake();
    for (const s of slots) if (s.group.visible) { const f = s.props.getObjectByName("falls"); if (f) f.position.y = -((time * 0.004) % 0.5); }
    const falling = (thing?.state?.falling ?? [])[0]; hanging.visible = !!falling && !thrown.length; if (hanging.visible) { const p = spot((falling.q * Math.PI) / 2, R - 0.55), left = Math.max(0, falling.left - (time - (falling.seen ??= time))); hanging.position.set(p.x, 1.35 + Math.min(1.9, left * 0.0105), p.z); hanging.rotation.set(time * 0.12, time * 0.09, 0); hanging.scale.setScalar(0.034); hanging.visible = Math.abs(falling.q * Math.PI / 2 - theta) < Math.PI; }
    if (thrown.length) { fly(thrown[0], dt); world.wake(); } else pebble.visible = false;
    wind(swing ? Math.round(theta / (Math.PI / 2)) : quarters); reflect();
  }

  /** The room as the page's own walking and looking need it (parked.js says what each of these is). */
  function open(places) {
    const own = Object.fromEntries(SIDES.map((s, i) => { const p = spot((i * Math.PI) / 2); return [`${ROOM}/${s}`, { ...places[`${ROOM}/${s}`], x: AT.x + p.x, y: 0, z: AT.z + p.z, outside: undefined }]; }));
    const angleAt = (at) => (SIDES.indexOf(at.place) * Math.PI) / 2;
    const standAt = (w, walkers, me) => {
      if (w.at?.room !== ROOM || !SIDES.includes(w.at.place)) return null;
      const same = walkers.filter((o) => o.at?.room === ROOM && o.at.place === w.at.place).sort((a, b) => (a.name === me ? -1 : b.name === me ? 1 : a.name < b.name ? -1 : 1)), n = same.findIndex((o) => o.name === w.name);
      const a = angleAt(w.at) + (n <= 0 ? 0 : Math.ceil(n / 2) * 0.24 * (n % 2 ? 1 : -1)), p = spot(a, n > 0 ? 3.75 : R); return [AT.x + p.x, AT.z + p.z, 0];
    };
    return {
      room: ROOM, pocket: POCKET, places: own, standAt, besideVisitor: (at, me, others) => (w) => standAt(w, [{ at, name: me }, ...others], me),
      walk(from, end) { const A = Math.atan2(-(from.x - AT.x), -(from.z - AT.z)), B = Math.atan2(-(end.x - AT.x), -(end.z - AT.z)), d = wrap(B - A), n = Math.max(1, Math.ceil(Math.abs(d) / 0.22)); return Array.from({ length: n }, (_, i) => { if (i === n - 1) return new THREE.Vector3(end.x, end.y, end.z); const p = spot(A + (d * (i + 1)) / n); return new THREE.Vector3(AT.x + p.x, 0, AT.z + p.z); }); },
      // In the still water there are two lamps to see, and both are only in sight if you look down a little and take in a little more.
      eyeAt: (at) => (SIDES.includes(at.place) ? { up: 1.6, az: -angleAt(at), tilt: wet() && at.place !== "far" ? -0.26 : 0.07, fov: wet() && at.place !== "far" ? 72 : 62 } : null), solid: 0,
    };
  }
  /** Your eyes while you go the whole way round: on the path, a little ahead of yourself, with the lamp where you said you'd have it. */
  function eyes() { if (!swing) return null; const p = spot(theta), s = Math.sign(swing.to - swing.from), k = Math.min(1, swing.t / 0.7, (swing.for - swing.t) / 0.9); return { x: AT.x + p.x, y: 0, z: AT.z + p.z, up: 1.6 + 0.018 * Math.sin(swing.t * 7), az: -theta + s * 0.42 * Math.max(0, k) * -1, tilt: 0.07 }; }
  /** Whether the clearing you're in is the still water. */
  const wet = () => !!slots.find((s) => s.turn === Math.round(theta / TAU))?.look?.water;
  /** Whether somebody on the path is in sight: not further round than half way from where your eyes are now, on foot or going by. */
  const sees = (who) => { const o = (thing?.state?.others ?? []).find((p) => p.who === who); return !!o && Math.abs((o.q * Math.PI) / 2 - theta) <= Math.PI + 0.01; };
  const company = () => (thing?.state?.others ?? []).filter((o) => sees(o.who)).map((o) => o.who).join();
  return { root, set, update, open, eyes, wet, sees, company, toss, get words() { return thing?.words ?? ""; }, get theta() { return theta; }, lean: turnIn, slots };
}
