// What the bake lost, given back. Godot's own shaders (the lawn, the water, the sky, the lamp beams) don't travel in a glTF: they
// arrive as plain white. This pass finds those meshes by the names the house gave them and dresses each in a material made here.
import * as THREE from "./vendor/three.module.min.js";
import { WIND_GLSL } from "./wind-field.js";

const pathOf = (o) => { const p = []; for (let n = o; n; n = n.parent) p.unshift(n.name); return p.join("/"); };

/**
 * The wind on the grass (the page's one wind, wind.js): where a gust lays the blades over they show a little paler, and the
 * pale patch travels downwind with the gust, the same gust that then reaches the trees. Nothing in light airs; all of it by a
 * fresh breeze. Far off, where one pixel covers more ground than a gust is wide, there is none: it would only shimmer.
 */
const GRASS_WIND_GLSL = /* glsl */ `
      float laidSpan = max(length(dFdx(vW.xz)), length(dFdy(vW.xz)));
      float laid = windGust(vW.xz) * smoothstep(1.0, 9.0, uWind.x) * (1.0 - smoothstep(4.0, 12.0, laidSpan));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.16 + vec3(0.012, 0.016, 0.006), laid * 0.9);`;

/** Ground that varies the way a lawn does: two scales of soft blotches laid over the colour by where each point is in the world.
 *  With `wind` (the page's wind), its grass answers the gusts. */
/** The ground as photographed (Poly Haven, CC0; see ground/SOURCES.md) in place of the flat colour: two sizes of the same
 *  picture so it doesn't visibly repeat, tinted green, with a little russet. Stones are laid along the water. */
const PHOTO_GLSL = {
  moss: /* glsl */ `
      vec3 ph = mix(texture2D(uPhoto, vW.xz / 2.0).rgb, texture2D(uPhoto, vW.zx / 5.3).rgb, smoothstep(0.35, 0.65, n2(vW.xz * 0.45 + 2.0)));
      ph = mix(ph, ph * vec3(1.15, 0.98, 0.70), smoothstep(0.48, 0.66, n2(vW.xz * 0.55 + 11.0) * 0.7 + n2(vW.xz * 2.4 + 1.0) * 0.3));
      diffuseColor.rgb = ph * vec3(0.72, 1.22, 0.50) * uShade; gold *= 0.35;`,
  pebbles: /* glsl */ `
      diffuseColor.rgb = texture2D(uPhoto, vW.xz / 1.6).rgb * vec3(0.9, 0.88, 0.84) * uShade; gold = 0.0;`,
};
function photoOf(kind, file, shade = 1) {
  const map = new THREE.TextureLoader().load(new URL("./ground/" + file, import.meta.url).href);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return { kind, map, shade };
}

/** Winter's frost on the ground (the human behind this repository asked for frost, and cozy): the fall colours muted under a pale rime that lies in soft
 *  patches, so moss and earth still show through, as the winter wording has them. `frost.value` is 1 for a winter bake, else 0. */
const FROST_GLSL = /* glsl */ `
      float rime = smoothstep(0.42, 0.74, n2(vW.xz * 0.16 + 17.0) * 0.45 + n2(vW.xz * 0.9 + 3.0) * 0.35 + n2(vW.xz * 4.3 + 29.0) * 0.2);
      float held = uFrost * uHold;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(1.20, 1.0, 0.68), 0.55 * held);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.50, 0.49, 0.43), held * (0.05 + 0.34 * rime));`;

function land(color, gold = 0.35, far = null, wind = null, photo = null, frost = { value: 0 }, hold = 1) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
  // `far` (11-17): the country beyond the garden. Its own colour and warm blotch are `far.color` and `far.warm`; `color` and the gold
  // are the garden's, and the ground goes from one to the other over `far.over` metres outside the garden's own square, so no line shows.
  const uFar = far && { value: new THREE.Color(far.color).multiplyScalar(far.lift) }, uWarm = far && { value: new THREE.Color(far.warm).multiplyScalar(far.lift) };
  // three.js shares one compiled shader between materials whose onBeforeCompile reads the same, so without a key of its own the
  // country was drawn with the lawn's shader. (The key says only far or not: the hill has always shared the lawn's, and still does.)
  m.customProgramCacheKey = () => (far ? "land-far" : "land") + (wind ? "-wind" : "") + (photo ? "-" + photo.kind : "");
  m.onBeforeCompile = (s) => {
    if (far) { s.uniforms.uFar = uFar; s.uniforms.uWarm = uWarm; }
    s.uniforms.uFrost = frost; s.uniforms.uHold = { value: hold };
    if (photo) { s.uniforms.uPhoto = { value: photo.map }; s.uniforms.uShade = { value: photo.shade }; }
    if (wind) Object.assign(s.uniforms, wind.uniforms);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vW; uniform float uFrost; uniform float uHold;${photo ? " uniform sampler2D uPhoto; uniform float uShade;" : ""}${far ? " uniform vec3 uFar; uniform vec3 uWarm;" : ""}${wind ? WIND_GLSL : ""}
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float big = n2(vW.xz * 0.004) * 0.4 + n2(vW.xz * 0.017) * 0.3 + n2(vW.xz * 0.06) * 0.2 + n2(vW.xz * 0.21) * 0.1, fine = n2(vW.xz * 1.7);
      vec3 warm = vec3(0.62, 0.52, 0.24); float gold = ${gold.toFixed(2)};
      ${photo ? PHOTO_GLSL[photo.kind] : ""}
      ${far ? `float away = smoothstep(0.0, ${far.over.toFixed(1)}, length(max(abs(vW.xz - vec2(${far.mid[0].toFixed(1)}, ${far.mid[1].toFixed(1)})) - vec2(${far.half[0].toFixed(1)}, ${far.half[1].toFixed(1)}), 0.0)));
      diffuseColor.rgb = mix(diffuseColor.rgb, uFar, away); warm = mix(warm, uWarm, away); gold = mix(gold, ${far.gold.toFixed(2)}, away);` : ""}
      diffuseColor.rgb *= 0.8 + 0.32 * big + 0.08 * fine;
      diffuseColor.rgb = mix(diffuseColor.rgb, warm, gold * smoothstep(0.5, 0.95, n2(vW.xz * 0.011 + 31.0) * 0.7 + n2(vW.xz * 0.05 + 7.0) * 0.3));${wind ? GRASS_WIND_GLSL : ""}${FROST_GLSL}`);
  };
  return m;
}

/** Frost on the evergreens' tips, in a winter bake: it lies toward the end of each spray (the upper part of each of
 *  the four sprays in the needles' picture), unevenly, a little more on some boughs than others. */
function frostNeedles(m, frost) {
  if (m.userData.frosted) return;
  m.userData.frosted = true;
  m.customProgramCacheKey = () => "needles-frost";
  m.onBeforeCompile = (s) => {
    s.uniforms.uFrost = frost;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vFrostAt;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
      vec4 frostAt = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
      frostAt = instanceMatrix * frostAt;
      #endif
      vFrostAt = (modelMatrix * frostAt).xyz;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vFrostAt; uniform float uFrost;
      float fh(vec3 p){ return fract(sin(dot(floor(p), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`)
      .replace("#include <map_fragment>", `#include <map_fragment>
      float tip = smoothstep(0.38, 0.92, fract(vMapUv.y * 2.0));
      float lies = tip * (0.45 + 0.55 * fh(vFrostAt * 2.3)) * (0.7 + 0.3 * fh(vFrostAt * 11.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.22 * uFrost);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.71, 0.66), uFrost * clamp(lies * 0.82, 0.0, 1.0));`);
  };
  m.needsUpdate = true;
}

/** Frost on a level stone or board of the theatre, in a winter bake: heavier where it faces straight up. */
function frostLevel(m, frost) {
  m.customProgramCacheKey = () => "theatre-frost";
  m.onBeforeCompile = (s) => {
    s.uniforms.uFrost = frost;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vFAt; varying float vFUp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFAt = (modelMatrix * vec4(transformed, 1.0)).xyz; vFUp = normalize(mat3(modelMatrix) * objectNormal).y;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vFAt; varying float vFUp; uniform float uFrost;
      float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(th(i), th(i+vec2(1,0)), f.x), mix(th(i+vec2(0,1)), th(i+vec2(1,1)), f.x), f.y); }`)
      .replace("#include <map_fragment>", `#include <map_fragment>
      float lies = uFrost * smoothstep(0.55, 0.95, vFUp) * (0.14 + 0.44 * smoothstep(0.35, 0.75, tn(vFAt.xz * 0.8) * 0.6 + tn(vFAt.xz * 4.1 + 7.0) * 0.4));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.52, 0.48), lies);`);
  };
  m.needsUpdate = true;
}

/** A flag or pennant on the theatre (the house has a wind, and this has a flag). The mesh's own origin is where it is
 *  made fast and it is cut flying along +X; here it is laid out downwind of its staff from the page's one wind: hanging in still or
 *  unknown air, streaming and rippling as the wind rises, and answering the same gusts the trees do. */
function flagCloth(src, length, wind) {
  const m = src.clone(); m.side = THREE.DoubleSide; m.flatShading = true;
  m.customProgramCacheKey = () => "theatre-flag";
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, wind.uniforms); s.uniforms.uLength = { value: length };
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nuniform float uLength;${WIND_GLSL}`)
      .replace("#include <project_vertex>", `
      vec3 pole = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float blow = smoothstep(0.2, 6.0, windSpeed(pole.xz)), x = position.x, far = clamp(x / uLength, 0.0, 1.0);
      vec2 wd = normalize(uWindDir + vec2(0.0001, 0.0));
      vec3 along = vec3(wd.x, 0.0, wd.y), across = vec3(-wd.y, 0.0, wd.x);
      float ripple = (0.7 * sin(windTurn(1.5) - x * 3.4 + pole.x) + 0.3 * sin(windTurn(2.7) - x * 6.3 + position.y * 2.2)) * far * (0.03 + 0.25 * blow) * (uLength / 2.4);
      float run = x * mix(0.24, 0.95, blow), droop = x * mix(0.92, 0.08, blow);
      vec3 laid = pole + along * run + across * ripple + vec3(0.0, position.y * mix(0.8, 1.0, blow) - droop + 0.07 * far * blow * sin(windTurn(1.9) - x * 4.2), 0.0);
      vec4 mvPosition = viewMatrix * vec4(laid, 1.0);
      gl_Position = projectionMatrix * mvPosition;`);
  };
  return m;
}

/** Water that moves: the sky's colour laid over a deep one, with slow bands of light sliding along it. `time` is the page's clock. */
function water(time, deep = "#1f4f63", shallow = "#5fa7b8") {
  const m = new THREE.MeshStandardMaterial({ color: deep, roughness: 0.12, metalness: 0.0, transparent: true, opacity: 0.9 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time; s.uniforms.uShallow = { value: new THREE.Color(shallow) };
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vW; uniform float uTime; uniform vec3 uShallow;
      float wv(vec2 p, float t){ return sin(p.x * 1.3 + t) * sin(p.y * 1.7 - t * 0.8) + 0.5 * sin(p.x * 3.1 - t * 1.6 + p.y * 2.3); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      vec2 q = vec2(vW.x * 0.35 + vW.z * 0.12, vW.z * 1.6 - vW.x * 0.25);
      float w = wv(q, uTime * 0.7), g = smoothstep(1.05, 1.4, w);
      diffuseColor.rgb = mix(diffuseColor.rgb, uShallow, 0.3 + 0.2 * sin(vW.x * 0.21 + vW.z * 0.17 + uTime * 0.2));
      diffuseColor.rgb += vec3(0.5, 0.58, 0.56) * g * 0.3;`);
  };
  return m;
}

/** Slate: blue-grey courses laid up the roof, each slate a shade of its own, with a little of the sky on it. */
function slate(frost = { value: 0 }) {
  const m = new THREE.MeshStandardMaterial({ color: "#555a70", roughness: 0.5, metalness: 0.12 });   // the house's own slate (#333038), lifted a little so the courses read
  m.onBeforeCompile = (s) => {
    s.uniforms.uFrost = frost;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying float vUp;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz; vUp = abs(normalize(mat3(modelMatrix) * objectNormal).y);");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vW; varying float vUp; uniform float uFrost;
      float sh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float course = vW.y / 0.24, row = floor(course), along = (vW.x + vW.z) / 0.42 + mod(row, 2.0) * 0.5;
      float edge = smoothstep(0.0, 0.12, fract(course)) * smoothstep(0.0, 0.08, fract(along));
      diffuseColor.rgb *= (0.82 + 0.3 * sh(vec2(floor(along), row))) * mix(0.62, 1.0, edge);
      // Frost lies on what faces the sky, slate by slate, a little thicker toward each course's lower edge; the joints stay dark.
      float lie = uFrost * smoothstep(0.2, 0.75, vUp) * edge;
      float patchy = sh(vec2(floor(along * 0.5) + 7.0, floor(row * 0.5))) * 0.4 + sh(vec2(floor(along), row) + 3.0) * 0.6;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.53, 0.55), lie * (0.08 + 0.24 * patchy + 0.12 * (1.0 - fract(course))));`);
  };
  return m;
}

// How much brighter the far land is drawn in the page than its colours came: the mountain's picture and the country's green alike, so
// the mountain's foot and the plain it stands on stay one colour. Chosen from pictures of the real page at Day beside the headset's.
const FAR_LIFT = 1.8;
// The snow's own colour is the headset's, lifted less than the land's: it is nearly white already, and past white it would only glare.
const SNOW_LIFT = 1.2;

/** Winter's dusting on the far mountain, as the headset's far view draws it (godot/scripts/lighthouse_far.gd, far_dusting): the same
 *  rule from the same numbers, which come with the bake (the far piece's `dusting` in the manifest), so the page has no season of its
 *  own to get wrong. fp_hash, fp_noise and far_dusting below are that shader's text; interaction/test/dusting.test.ts holds the two alike. */
const DUSTING_GLSL = `
float fp_hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float fp_noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(fp_hash(i), fp_hash(i + vec2(1.0, 0.0)), f.x),
	           mix(fp_hash(i + vec2(0.0, 1.0)), fp_hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float far_dusting(vec3 at, vec3 n, float line, float feather) {
	float sunny = max(dot(n.xz, vec2(-0.7071, 0.7071)), 0.0); // faces south and west
	float north = max(-n.z, 0.0);
	float l = line + 45.0 * sunny - 20.0 * north; // the line climbs on the sunny faces and comes down a little on the north
	float high = smoothstep(l - feather, l, at.y);
	float lies = smoothstep(0.30, 0.62, n.y); // it lies on ledges and easy ground and thins out on the steep faces
	lies *= 1.0 - smoothstep(0.45, 0.75, n.x); // and none on the east face, down to the sea
	float broken = 0.6 * fp_noise(at.xz / 34.0 + vec2(2.3, 9.1)) + 0.4 * fp_noise(at.xz / 11.0 + vec2(7.7, 1.9));
	// On the upper crown irregular patches of granite break through; the band by the line stays whole.
	float patches = 0.65 * broken + 0.35 * fp_noise(at.xz / 80.0 + vec2(4.4, 6.6));
	float upper = smoothstep(l + 10.0, l + 50.0, at.y);
	float thick = mix(0.55 + 0.9 * broken, 2.6 * patches - 0.9, upper);
	float cover = high * lies * (1.0 - 0.45 * sunny) * thick;
	return smoothstep(0.26, 0.56, cover);
}`;
/** Dust one of the mountain's materials (once): the picture it came with, under snow where the rule says it lies. */
function dust(m, dusting) {
  if (m.userData.dusted) return;
  m.userData.dusted = true;
  const line = { value: dusting.line_m }, feather = { value: dusting.feather_m };
  m.customProgramCacheKey = () => "far-dusting";
  m.onBeforeCompile = (s) => {
    s.uniforms.uSnowLine = line; s.uniforms.uSnowFeather = feather;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vDustAt; varying vec3 vDustN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDustAt = (modelMatrix * vec4(transformed, 1.0)).xyz; vDustN = mat3(modelMatrix) * normal;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vDustAt; varying vec3 vDustN; uniform float uSnowLine; uniform float uSnowFeather;${DUSTING_GLSL}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88) * ${SNOW_LIFT.toFixed(2)}, far_dusting(vDustAt, normalize(vDustN), uSnowLine, uSnowFeather));`);
  };
  m.needsUpdate = true;
}

const LAMP_GREEN = "#52db61";   // the green pane in the lighthouse lamp, as hill_lookout.gd has it (0.32, 0.86, 0.38)
let glareMap = null;
/** A soft round dot, bright at the middle: a lamp's glare seen from far off. */
function glare() {
  if (glareMap) return glareMap;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,0.9)"); r.addColorStop(0.3, "rgba(255,255,255,0.16)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (glareMap = new THREE.CanvasTexture(c));
}

// The evening lamps (the human behind this repository: "cozy"): warm light against the cold outdoors. By day nothing here changes anything.
const LAMP_AMBER = new THREE.Color("#ff8a24"), WINDOW_AMBER = new THREE.Color("#ffa645");
const OUT_OF_DOORS = /^(grounds|glade|shell-\d+)$/;

/** `waters`: the page's living water (water.js), when it has one. Without it the water is the plain kind above, as it always was.
 *  `wind`: the page's wind (wind.js), when it has one: the lawn, the hill and the country then answer its gusts. */
export function createDresser(waters = null, wind = null) {
  const meadowMeshes = new WeakSet();
  const meadowColor = new THREE.Color();
  const time = { value: 0 }, terrain = [], lit = [], frost = { value: 0 };
  let night = 0, evening = 0, pools = null;
  const glows = [], lampsAt = [], warmed = new Map();
  const follow = (f) => { glows.push(f); f(evening); };
  // The theatre's signals, as the house would tell them: a hand wanted (the call lamp), a play on (braziers, the hall's fire).
  // Told nothing, the page shows it quiet: no signal is ever made up.
  const show = { calling: false, playing: false, house: null };
  // Which house is in use: the one the sitting is in when the house says (a sitting that crosses the turn of the season finishes
  // where it began), and otherwise the season's: the hall in winter, the bowl the rest of the year.
  const venue = () => show.house ?? (frost.value > 0.5 ? "hall" : "bowl");
  const theatre = { chimney: null };
  const THEATRE_FROSTED = /^theatre_(stone|stonedark|cobble|earth|deck|path)\d*$/;
  /** One of the theatre's meshes: dressed by what it is made of. Returns false for what the ordinary lamps should handle. */
  function theatreDress(root, o, m) {
    const kind = m.name.replace(/^theatre_/, "").replace(/\d+$/, ""), inHall = () => venue() === "hall";
    // The shutters: one wall of three doors at each end of the boards. The one behind the house in use is run across.
    const shutter = /TheatreShutter(Bowl|Hall)/.exec(pathOf(o))?.[1];
    if (shutter) { o.userData.keep = true; follow(() => { o.visible = (venue() === "hall") === (shutter === "Bowl"); }); }
    const flag = /TheatreFlag|TheatrePennant/.test(pathOf(o));
    if (flag && wind) {
      o.geometry.computeBoundingBox(); o.material = flagCloth(m, o.geometry.boundingBox.max.x, wind);
      o.userData.keep = true; o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; return true;
    }
    if (kind === "slate") { o.material = kit.slate; return true; }
    // Each of these answers the season or the show in its own way, so its mesh stays itself: joined by look with another
    // (the two call lamps are alike while both are dark) it would take the other's light.
    if (/^(pane|stage_pane|ember|lamp_tower|lamp_hall)$/.test(kind)) o.userData.keep = true;
    if (THEATRE_FROSTED.test(m.name)) { o.material = warm(m, (c) => { frostLevel(c, frost); return () => {}; }); return true; }
    // Glass is dark until something burns behind it: the colour it takes follows its light.
    const candle = (c, glass) => { c.emissive.set("#ff9230"); c.color.set(glass); };
    // The hall's windows and the stage's rise for a play in that house. The hall's stay warm and low through a quiet winter.
    if (kind === "pane") { o.material = warm(m, (c) => (e) => { const on = inHall() && show.playing; const warmed = inHall() || frost.value > 0.5; candle(c, on ? "#8a5c34" : warmed ? "#40342c" : "#232834"); c.emissiveIntensity = on ? 0.4 + 0.45 * e : warmed ? 0.06 + 0.14 * e : 0.005 + 0.015 * e; }); return true; }
    if (kind === "stage_pane") { o.material = warm(m, (c) => (e) => { const on = !inHall() && show.playing; candle(c, on ? "#8a5c34" : "#40342c"); c.emissiveIntensity = on ? 0.25 + 0.6 * e : 0.04 + 0.1 * e; }); return true; }
    if (kind === "ember") { o.material = warm(m, (c) => (e) => { const lit = show.playing && !inHall(); c.color.set(lit ? "#5a1c06" : "#1c1210"); c.emissive.set("#ff5a0a"); c.emissiveIntensity = lit ? 0.8 + 0.4 * e : 0; }); o.castShadow = false; return true; }
    if (kind === "lamp_tower" || kind === "lamp_hall") {
      const here = () => show.calling && inHall() === (kind === "lamp_hall");
      o.material = warm(m, (c) => (e) => { c.color.set("#16244e"); c.emissive.set("#2f66ff"); c.emissiveIntensity = here() ? 1.35 + 0.6 * e : 0.04; });
      const at = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glare(), color: "#5a8cff", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      halo.position.copy(at); halo.scale.setScalar(6.5); halo.renderOrder = 4; root.add(halo);
      const near = halo.clone(); near.material = halo.material.clone(); near.scale.setScalar(2.6); root.add(near);
      follow((e) => { halo.visible = near.visible = here(); halo.material.opacity = 0.3 + 0.7 * e; near.material.opacity = 0.4 + 0.6 * e; });
      return true;
    }
    if (kind === "lantern") {
      o.material = warm(m, lanternTune); o.updateWorldMatrix(true, false);
      const p = o.geometry.getAttribute("position"), v = new THREE.Vector3(), lamps = [];
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        let g = lamps.find((l) => l.sum.distanceToSquared(v.clone().multiplyScalar(l.n)) < 0.36 * l.n * l.n);
        if (!g) lamps.push(g = { sum: new THREE.Vector3(), n: 0 });
        g.sum.add(v); g.n++;
      }
      const at = lamps.map((l) => l.sum.divideScalar(l.n));
      lampsAt.push(...at.map((a) => a.clone()));
      const geo = new THREE.BufferGeometry().setFromPoints(at);
      const halo = new THREE.Points(geo, new THREE.PointsMaterial({ map: glare(), color: LAMP_AMBER, size: 2.4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.renderOrder = 4; root.add(halo); follow((e) => { halo.material.opacity = e; halo.visible = e > 0.02; });
    }
    return true;
  }
  /** The open air's own light while a play is on in the warm months: a glow and a light at each brazier, and footlights along
   *  the front of the stage. All out otherwise. */
  function fireside(root, spot) {
    const lit = () => show.playing && venue() === "bowl";
    // the light the hall's windows and door lay on the ground, while a sitting plays there
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (const at of theatre.hall ?? []) {
      const pool = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: glare(), color: "#ff9433", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }));
      pool.position.copy(at).y = 1.72; pool.scale.set(5.6, 1, 5.6); pool.renderOrder = 2; root.add(pool);
      follow((e) => { pool.visible = show.playing && venue() === "hall" && e > 0.02; pool.material.opacity = 0.95 * e; });
    }
    theatre.fires = [spot(-1.7, 1.25, 4.35), spot(-1.7, 1.25, -4.35)];
    for (const at of theatre.fires) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glare(), color: "#ff7a1e", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      s.position.copy(at); s.scale.setScalar(4.2); s.renderOrder = 4; root.add(s);
      const l = new THREE.PointLight("#ff8a30", 0, 20, 1.5); l.position.copy(at).y += 0.5; l.userData.keep = true; root.add(l);
      follow((e) => { const on = lit(); s.visible = on; s.material.opacity = 0.45 + 0.55 * e; l.intensity = on ? 6 + 32 * e : 0; });
    }
    const row = []; for (let i = 0; i <= 12; i++) row.push(spot(-2.85, 1.3, -3.6 + 0.6 * i));
    const foot = new THREE.Points(new THREE.BufferGeometry().setFromPoints(row), new THREE.PointsMaterial({ map: glare(), color: "#ffbd66", size: 1.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    foot.renderOrder = 4; root.add(foot);
    const wash = new THREE.PointLight("#ffc27a", 0, 13, 1.5); wash.position.copy(spot(-4.0, 3.2, 0)); root.add(wash);
    follow((e) => { const on = lit(); foot.visible = on; foot.material.opacity = 0.4 + 0.6 * e; wash.intensity = on ? 3 + 16 * e : 0; });
  }
  /** The house's word on the theatre (a thing of kind "theatre"), or nothing. */
  function setShow(next) { show.calling = !!next?.calling; show.playing = !!next?.playing; show.house = next?.house === "bowl" || next?.house === "hall" ? next.house : null; setEvening(evening); return { ...show, house: venue(), winter: frost.value > 0.5, chimney: theatre.chimney }; }
  /** One material for all that shared the baked one, so the house still joins its meshes by material. */
  function warm(src, tune) {
    let m = warmed.get(src);
    if (!m) { m = src.clone(); warmed.set(src, m); follow(tune(m, src)); }
    return m;
  }
  // (Turned up, a small lamp burns out to white in the picture; turned amber and a little down, it stays the colour of a flame.)
  const lanternTune = (m, src) => (e) => { m.emissive.copy(src.emissive).lerp(LAMP_AMBER, e); m.color.copy(src.color).lerp(LAMP_AMBER, 0.8 * e); m.emissiveIntensity = src.emissiveIntensity * (1 - 0.4 * e); };
  // (Amber by day too: lit as the bake has them they burn out to white in the picture.)
  const bulbTune = (m, src) => (e) => { m.color.copy(LAMP_AMBER); m.emissive.copy(LAMP_AMBER); m.emissiveIntensity = src.emissiveIntensity * (0.3 + 0.45 * e); };
  // (Lit windows are for someone looking at the house. From a chair in the room a window at night is dark glass.)
  let indoors = false;
  const windowTune = (m, src) => (e) => { const g = indoors ? 0 : e; m.emissive.copy(WINDOW_AMBER); m.emissiveIntensity = 0.85 * g; m.opacity = src.opacity + 0.5 * g; };
  /** Lamps and window panes learn the evening; a small lamp out of doors also gets a soft halo. */
  function eveningLamps(root, piece) {
    const outside = OUT_OF_DOORS.test(piece?.id ?? ""), here = [], bulbs = [], size = new THREE.Vector3(), at = new THREE.Vector3(), b = new THREE.Box3();
    root.traverse((o) => {
      const m = o.isMesh && !Array.isArray(o.material) ? o.material : null;
      if (/^theatre_/.test(m?.name ?? "") && theatreDress(root, o, m)) return;
      if (/^majesty_needles/.test(m?.name ?? "")) { frostNeedles(m, frost); return; }   // (near and far: the bake numbers a second name)
      if (!m?.isMeshStandardMaterial || /\/HillLookout\//.test(pathOf(o))) return;
      if (m.userData.hearth) return;   // the hearth's logs and coals: charred, and lit only with the fire (world.js setHearth), never a lamp
      if (/\/TreeLights(\/|$|_)/.test(pathOf(o))) {   // a string of bulbs: each a small glow of its own, one pool under the lot
        o.material = warm(m, bulbTune); o.castShadow = false;
        b.setFromObject(o).getCenter(at); bulbs.push(at.x, at.y, at.z); return;
      }
      if (m.transparent && m.color.getHexString() === "a3ab9e") { o.material = warm(m, windowTune); return; }
      const e = m.emissive;
      if (m.emissiveMap || !(e.r > 0.5 && e.r > e.b + 0.15)) return;
      o.material = warm(m, lanternTune);
      b.setFromObject(o).getSize(size);
      if (outside && Math.max(size.x, size.y, size.z) < 0.7) { b.getCenter(at); here.push(at.x, at.y, at.z); lampsAt.push(at.clone()); }
    });
    if (bulbs.length) {
      let x = 0, z = 0, low = Infinity; for (let i = 0; i < bulbs.length; i += 3) { x += bulbs[i]; z += bulbs[i + 2]; low = Math.min(low, bulbs[i + 1]); }
      const n = bulbs.length / 3; lampsAt.push(new THREE.Vector3(x / n, low + 0.9, z / n));
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(bulbs, 3));
      const twinkle = new THREE.Points(g, new THREE.PointsMaterial({ map: glare(), color: "#ffb45c", size: 0.85, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      twinkle.name = "TreeLightGlow"; twinkle.renderOrder = 4; root.add(twinkle);
      follow((e) => { twinkle.material.opacity = 0.35 + 0.65 * e; });
    }
    if (!here.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(here, 3));
    const halo = new THREE.Points(g, new THREE.PointsMaterial({ map: glare(), color: LAMP_AMBER, size: 3.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    root.add(halo); root.worldToLocal(halo.position.set(0, 0, 0)); halo.renderOrder = 4;
    follow((e) => { halo.material.opacity = e; halo.visible = e > 0.02; });
  }
  /** Once the land is in: a pool of lamplight on the ground under each lamp that hangs near it (one for lamps close together). */
  function lightGround(scene, groundAt) {
    if (pools || !lampsAt.length) return;
    const cells = new Map();
    for (const l of lampsAt) {
      const y = groundAt(l.x, l.z), h = l.y - y, key = `${Math.round(l.x / 1.8)},${Math.round(l.z / 1.8)}`;
      if (h > 0.1 && h < 3.6 && !cells.has(key)) cells.set(key, { x: l.x, y: y + 0.07, z: l.z, r: 3.4 + h * 1.1 });
    }
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    pools = new THREE.InstancedMesh(flat, new THREE.MeshBasicMaterial({ map: glare(), color: "#ff9433", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }), cells.size);
    const m4 = new THREE.Matrix4(); let i = 0;
    for (const c of cells.values()) pools.setMatrixAt(i++, m4.makeScale(c.r, 1, c.r).setPosition(c.x, c.y, c.z));
    pools.name = "LampPools"; pools.renderOrder = 2; scene.add(pools);
    follow((e) => { pools.material.opacity = 0.8 * e; pools.visible = e > 0.02; });
  }
  /** The page's evening, 0 (broad day) to 1: begins with the sun still a little up, where the lamps_on clock above waits. */
  function setEvening(e) { evening = e; for (const f of glows) f(e); }
  const moss = photoOf("moss", "ground.jpg"), shingle = photoOf("pebbles", "pebbles.jpg", 0.85);
  const kit = {
    lawn: land("#6d9448", 0.35, null, wind, moss, frost), hill: land("#5f7f45", 0.5, null, wind, { ...moss, shade: 0.82 }, frost),
    // The country (the same colour the headset's far land and the mountain's foot go to): lawn green at the garden's
    // edge (the garden's ground is x -160..78, z -160..160), the darker brush green from 90 m out, dry sage where the lawn has gold.
    // Both far colours are lifted by FAR_LIFT, as the mountain's picture is.
    country: land("#6d9448", 0.35, { color: "#465635", warm: "#6b633c", gold: 0.30, over: 90, mid: [-41, 0], half: [119, 160], lift: FAR_LIFT }, wind, moss, frost), sand: new THREE.MeshStandardMaterial({ color: "#d9c79a", roughness: 1 }),
    stream: waters ? waters.kind("pool") : water(time), channelWater: waters ? waters.kind("stream", { side: THREE.DoubleSide }) : Object.assign(water(time), { side: THREE.DoubleSide }),
    sea: waters ? waters.kind("sea") : water(time, "#1c4a66", "#4f93ad"), slate: slate(frost), bank: land("#7c7462", 0.1, null, null, shingle, frost, 0.55), spruce: new THREE.MeshStandardMaterial({ color: "#5c8f78", roughness: 1, metalness: 0 }),
  };
  if (waters) Object.assign(kit, { basin: waters.kind("basin"), river: waters.kind("river"), indoor: waters.kind("indoor") });   // the sailing water, the reach down to the sea, a pool under a roof
  const WET = new Set(["stream", "channelWater", "sea", "basin", "river"]);
  const rock = new THREE.MeshStandardMaterial({ color: "#6f7480", roughness: 1, metalness: 0, flatShading: true });
  const hidden = [/\/LighthouseFar(\/|$)/, /\/World_[a-z]+(\/|$)/, /\/NearTower\/Lamp$/, /BarFoam/, /\/Beam_\d+$/, /\/Swell\d+$/];
  const plain = (color) => new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
  Object.assign(kit, { conifer: plain("#2f5f44"), trunk: plain("#5b4027"), brush: plain("#6f8048"), fern: plain("#4f8a4a"), grass: plain("#86a05a") });
  // A built conifer (forest_trees.gd, HouseConifer and its unnamed copies) carries its needle tones on its corners, four fir greens
  // mixed tier by tier, which Godot reads as sRGB. Where the bake kept them they are the colour; the plain green is for a tree without.
  Object.assign(kit, { coniferTinted: Object.assign(plain("#ffffff"), { vertexColors: true }) });
  const ownTones = new WeakSet(), tone = new THREE.Color();
  /** A conifer's own corner colours, read as Godot reads them (sRGB) and turned once per shared mesh into Three's linear light. */
  function keepTones(g) {
    const colors = g.getAttribute("color"); if (!colors) return false;
    if (!ownTones.has(g)) {
      for (let i = 0; i < colors.count; i++) { tone.fromBufferAttribute(colors, i).convertSRGBToLinear(); colors.setXYZ(i, tone.r, tone.g, tone.b); }
      colors.needsUpdate = true; ownTones.add(g);
    }
    return true;
  }
  // The 11-10 bake gives every Godot shader a plain stand-in of its own colour and flattens the tree, so these are found by what they
  // are (a colour, a shape, a name) rather than by where they hang. The 11-06 bake's names are kept below; both load.
  const byName = [[/WestHillBrush/, "brush"], [/WestHillConifers/, "conifer"], [/RoughGrass/, "grass"], [/\/Ferns_?\d*$/, "fern"]];
  const rules = [
    [/GroundMesh$|SeaGroup\/Land$/, "lawn"], [/PastTheValley$|\/PointTurf$/, "country"], [/WestHillGround$/, "hill"], [/BankPathSand$/, "sand"],
    [/\/(?:PointStone|Boulder\d+)$/, "bank"],                    // the lighthouse's rock on the sea point (12-05): shingle and frost
    [/(?:^|\/)(?:MainWatercourse|CourtyardRill)Water$/, "channelWater"], // both baked channels face down; Godot draws them from either side
    ...(waters ? [[/SailingWater$/, "basin"], [/RiverReach$/, "river"], [/UpperStream$/, "river"]] : []),   // the stream from the mountain runs as the river does
    [/Watercourse(\/.*)?Water|RiverReach$|UpperStream$|SailingWater|Rill.*Water|SpringPool|PoolWater/i, "stream"], [/SeaAtThePoint$/, "sea"],
  ];
  // (The lawn, hill and sand are marked `keep`, so merge.js leaves them whole: the land's height is read off them.)
  /** Dress one loaded piece. Returns what it did, so a look can say what is still bare. */
  function dress(root, piece = null) {
    if (piece?.season) frost.value = piece.season === "winter" ? 1 : 0;   // the bake's own season, as the mountain's dusting is
    // the theatre's own places, from the mesh that shares its origin and heading: its chimney, and where the hall's light falls
    const standing = root.getObjectByName("Theatre_timber");
    if (standing) {
      standing.updateWorldMatrix(true, false);
      const spot = (x, y, z) => standing.localToWorld(new THREE.Vector3(x, y, z));
      theatre.chimney = spot(-19.2, 9.9, -2.6);
      theatre.hall = [spot(-13.4, 2.0, 6.7), spot(-15.8, 2.0, 6.9), spot(-18.2, 2.0, 6.7), spot(-14.4, 2.0, -6.2), spot(-18.0, 2.0, -6.2), spot(-22.6, 2.0, 1.5)];   // the near three lie along the path
      if (!theatre.fires) fireside(root, spot);
    }
    const did = { hidden: 0, dressed: 0, far: 0 }, box = new THREE.Box3(), c = new THREE.Vector3();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const p = pathOf(o);
      // The mountain (11-17): baked at its true place, 1.3 km out, with the model's own colours. Left exactly as it came: not
      // hidden as "kilometres out", not repainted as rock, not merged, and it casts no shadow on a house it can't reach.
      // Its picture was brought down for the headset, where the day's light nearly doubles it; the page's light is weaker, so here
      // the picture is lifted by FAR_LIFT (once per material: the pieces share one).
      if (/SouthWestMountain/.test(p)) {
        for (const m of [].concat(o.material)) if (m && !m.userData.lifted) { m.color.multiplyScalar(FAR_LIFT); m.userData.lifted = true; }
        // Winter's dusting (11-20), only when this piece's bake says the mountain wore it: its season and numbers, not the page's.
        if (piece?.dusting) { for (const m of [].concat(o.material)) if (m) dust(m, piece.dusting); did.dusted = (did.dusted || 0) + 1; }
        o.userData.keep = true; o.castShadow = false; o.receiveShadow = false; did.kept = (did.kept || 0) + 1; return;
      }
      // The lookout's lamp: a green lantern in the hill tower's cab, lit from dusk and out by day. The bake carries
      // its globe as it was at the hour of the bake, so the page turns it up and down with its own night. Godot's far-off glare for
      // it is a billboard that keeps one size on the screen, which a glTF can't carry; the page makes its own: a small green point
      // that stays the same size however far the view stands, so the tower can be found from the plain at night.
      if (/\/HillLookout\/(.*\/)?Lamp(_\d+)?\/Halo(_\d+)?$/.test(p)) { o.visible = false; did.hidden++; return; }
      if (/\/HillLookout\/(.*\/)?Lamp(_\d+)?\/Globe(_\d+)?$/.test(p)) {
        const m = o.material = o.material.clone(); m.emissive.set(LAMP_GREEN); o.userData.keep = true; o.castShadow = false;
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glare(), color: LAMP_GREEN, transparent: true, opacity: 0, depthWrite: false, fog: false, sizeAttenuation: false, blending: THREE.AdditiveBlending }));
        root.updateMatrixWorld(true); o.getWorldPosition(s.position); root.worldToLocal(s.position); s.scale.setScalar(0.011); s.renderOrder = 4; root.add(s);
        const set = (night) => { m.emissiveIntensity = 0.55 * night; s.material.opacity = 0.95 * night; s.visible = night > 0.02; };
        set(night); lit.push(set); did.dressed++; return;
      }
      if (hidden.some((r) => r.test(p))) { o.visible = false; did.hidden++; return; }
      box.setFromObject(o).getCenter(c);
      const m1 = Array.isArray(o.material) ? o.material[0] : o.material, hex = m1?.color ? m1.color.getHexString() : "", tall = box.max.y - box.min.y;
      // The meadow's Godot material interprets its vertex colours as sRGB. Its glTF
      // carries those exact triples; convert them once per shared mesh for Three's linear lighting.
      if (m1?.vertexColors && /^Meadow(?:Grass|Yarrow)_\d+$/.test(o.name)) {
        const colors = o.geometry.getAttribute("color");
        if (colors && !meadowMeshes.has(o.geometry)) {
          for (let i = 0; i < colors.count; i++) {
            meadowColor.fromBufferAttribute(colors, i).convertSRGBToLinear();
            colors.setXYZ(i, meadowColor.r, meadowColor.g, meadowColor.b);
          }
          colors.needsUpdate = true;
          meadowMeshes.add(o.geometry);
        }
        return;
      }
      if ((/MountainDriveway/.test(p) || hex === "8a8e92") && tall > 18) { o.material = rock; did.dressed++; return; }
      if (m1 && !m1.map && hex === "333038") { o.material = kit.slate; did.dressed++; return; }            // every slate roof
      // By name first, whatever its plain colour: since 11-20 the bake keeps a multimesh copy's own colour, so the west hill's brush
      // and the verge's rough grass arrive tinted, not white, and are still the brush and grass their owners dressed here.
      if (m1 && !m1.map && !(m1.emissive && m1.emissive.getHex())) {
        for (const [r, k] of byName) if (r.test(p)) { o.material = kit[k]; did.dressed++; return; }
      }
      if (m1 && !m1.map && hex === "ffffff" && !(m1.emissive && m1.emissive.getHex())) {
        // Procedural maples are also unit-height meshes. Their vertices already carry bark and twig colours.
        if (m1.vertexColors && /\/(?:Spring|Summer|Winter)(?:(?:Rim|Path)Maple|Roost(?:Alder|Oak))\d*\//.test(p)) return;
        o.geometry.computeBoundingBox(); const g = o.geometry.boundingBox, gy = g.max.y - g.min.y, gx = g.max.x - g.min.x;
        if (Math.abs(gy - 1) < 0.05 && tall > 3) {                                     // the built conifers: a unit trunk and a unit cone, scaled
          // The tiers keep their own fir greens; a stem stays the plain bark, since some stems' corners carry no usable colour (near black).
          o.material = gx < 0.1 ? kit.trunk : keepTones(o.geometry) ? kit.coniferTinted : kit.conifer; did.dressed++; return;
        }
      }
      // Parked worlds and backdrops, kilometres out. The line was 1500 m until 12-05, when the lighthouse went out to the sea
      // point, 1.86 km from the house at the far side of its rock; the parked rooms stand about 2 km out.
      if (Math.hypot(c.x, c.z) > 1900) { o.visible = false; did.far++; return; }
      const m0 = Array.isArray(o.material) ? o.material[0] : o.material, bare = m0 && !m0.map && m0.color.getHexString() === "ffffff" && !(m0.emissive && m0.emissive.getHex());
      if (bare && /\/Roofs\//.test(p)) { o.material = kit.slate; did.dressed++; return; }
      if (bare && /\/Watercourse\//.test(p) && !/Water/.test(o.name)) { o.material = box.max.y - box.min.y > 2.5 ? kit.spruce : kit.bank; did.dressed++; return; }   // the streamside conifers lost their needles' shader too
      if (m0 && !m0.map && m0.color.getHexString() === "060b0d" && box.max.y - box.min.y < 0.06) { o.material = kit.indoor ?? kit.stream; o.castShadow = false; if (waters) { o.renderOrder = waters.ORDER; waters.wets.push(o); } did.dressed++; return; }   // a room's own pool
      for (const [r, k] of rules) if (r.test(p)) { o.material = kit[k]; if (k === "lawn" || k === "country" || k === "hill" || k === "sand") { terrain.push(o); o.userData.keep = true; o.userData.bed = true; } o.castShadow = false; did.dressed++; if (WET.has(k)) { o.receiveShadow = !!waters; if (waters) { o.renderOrder = waters.ORDER; waters.wets.push(o); } } return; }   // the living water is shaded by what stands over it
      if (waters?.dress(o, p)) did.dressed++;                                             // what no name tells: the springs' pools, the berth (water.js)
    });

    kit.brush.color.set(frost.value ? "#6c7052" : "#6f8048");
    eveningLamps(root, piece);
    waters?.settle(root);
    return did;
  }
  /** The page's night, 0 (day) to 1: whatever burns only after dusk follows it. */
  function setIndoors(on) { if (indoors === on) return; indoors = on; setEvening(evening); }
  function setNight(n) { night = n; for (const f of lit) f(n); }
  return { dress, time, kit, terrain, setIndoors, setNight, setEvening, lightGround, setShow, frost };   // frost: the bake's season, for the world's land (land.js)
}
