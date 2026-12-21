// The lie of the land, kept where the script can ask it: how high the ground is at any spot, without sending a ray down
// through every triangle of the lawn each time (which is what world.js groundAt does, and is too slow to ask sixty times a
// frame). The land is drawn once from straight above into a small picture whose colours are heights, and the picture is read
// back into a table. Leaves in the air ask it where to come down (air-leaves.js).
import * as THREE from "./vendor/three.module.min.js";

/** Heights are kept from LOW to HIGH metres, in 65,536 steps (three millimetres each). */
const LOW = -24, HIGH = 176;

/**
 * Draw `beds` (meshes of land) from above over a square `half` metres each way from (`x`, `z`), `px` pixels a side, and read
 * the heights back. Returns `{ heightAt(x, z), x, z, half, px }`; `heightAt` is null where no land was drawn (off the square,
 * or over water with no bed) and otherwise the height of the highest land at that spot, eased between the picture's pixels.
 */
export function surveyGround(renderer, beds, { x = 0, z = 0, half = 240, px = 1024 } = {}) {
  const paint = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uAt: { value: new THREE.Vector2(x, z) }, uHalf: { value: half } },
    // seen from straight above with no eye at all: each spot of land goes to its own place in the picture, and the highest wins
    vertexShader: "uniform vec2 uAt; uniform float uHalf; varying float vUp; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vUp = w.y; gl_Position = vec4((w.xz - uAt) / uHalf, -w.y / 400.0, 1.0); }",
    // a height in two bytes (red the high one, green the low); blue says land was drawn here
    fragmentShader: `varying float vUp; void main() { float h = clamp((vUp - (${LOW.toFixed(1)})) / ${(HIGH - LOW).toFixed(1)}, 0.0, 1.0) * 65535.0, hi = floor(h / 256.0); gl_FragColor = vec4(hi / 255.0, floor(h - hi * 256.0) / 255.0, 1.0, 1.0); }` });
  const picture = new THREE.WebGLRenderTarget(px, px, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
  const stage = new THREE.Scene();
  for (const o of beds) { const m = new THREE.Mesh(o.geometry, paint); m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.frustumCulled = false; stage.add(m); }
  const was = renderer.getRenderTarget(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), bytes = new Uint8Array(px * px * 4);
  renderer.setRenderTarget(picture); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(stage, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  renderer.readRenderTargetPixels(picture, 0, 0, px, px, bytes);
  renderer.setRenderTarget(was); renderer.setClearColor(colour, alpha); picture.dispose(); paint.dispose();
  return tableOf(bytes, { x, z, half, px });
}

/** The table of heights from the picture's bytes (apart from the drawing, so a test can make one by hand). */
export function tableOf(bytes, { x, z, half, px }) {
  const high = new Float32Array(px * px);
  for (let i = 0; i < px * px; i++) high[i] = bytes[i * 4 + 2] > 127 ? LOW + ((bytes[i * 4] * 256 + bytes[i * 4 + 1]) / 65535) * (HIGH - LOW) : NaN;
  /** The land's height at a spot, or null where none is known. */
  function heightAt(wx, wz) {
    const u = ((wx - x) / half * 0.5 + 0.5) * px - 0.5, v = ((wz - z) / half * 0.5 + 0.5) * px - 0.5;
    if (!(u >= 0 && v >= 0 && u <= px - 1 && v <= px - 1)) return null;
    const i = Math.min(px - 2, Math.floor(u)), j = Math.min(px - 2, Math.floor(v)), fu = u - i, fv = v - j;
    const a = high[j * px + i], b = high[j * px + i + 1], c = high[(j + 1) * px + i], d = high[(j + 1) * px + i + 1];
    if (a !== a || b !== b || c !== c || d !== d) { const near = high[Math.round(v) * px + Math.round(u)]; return near === near ? near : null; }   // at the land's edge: the nearest that is land
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
  }
  return { heightAt, x, z, half, px, LOW, HIGH };
}

/** A height as the picture's two bytes hold it (for a test to write a picture by hand). */
export const bytesOf = (h) => { const n = Math.round(Math.min(1, Math.max(0, (h - LOW) / (HIGH - LOW))) * 65535); return [n >> 8, n & 255, 255, 255]; };
