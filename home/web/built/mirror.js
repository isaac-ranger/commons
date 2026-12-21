// What the water mirrors: the trees on its bank, the boat at her berth, the house, a lit window after dark.
//
// The world is drawn a second time as the water sees it, from an eye as far under the water's level as the page's eye is over it,
// into a picture half the page's size. The water (water.js) then looks that picture up at each spot of its own surface and lays
// it on, as much of it as water mirrors at that slant: nearly all of it seen low across a pond, a tenth from the person's usual height,
// almost none from straight above. Ripples bend the picture and roughness blurs it. Where the picture is empty the water shows
// the sky, which it reckons for itself.
//
// The second drawing is the costly part of the page, so it is not made more often than it shows: on every frame while the eye
// moves, on every third while only the wind does, on every eighth in still air, and not at all from high overhead, where water
// mirrors nothing you could see.
//
// The eye under the water is set as three.js's own Reflector sets it (examples/jsm/objects/Reflector.js), with one difference.
// The Reflector also lays its picture's nearest edge on the mirror itself, so nothing behind the mirror is drawn into it; from
// an eye looking nearly along the water that spends all the depth the picture has, and far things fought one another in rings
// across the basin. It is not needed here: the land is drawn on its upper face only, so an eye under it sees through it, and
// what else lies under the water's level is the water's own bed and banks, which are left out with the water (`hidden`).
import * as THREE from "./vendor/three.module.min.js";

/** While only the wind moves, the mirror is drawn again on one frame in this many. */
const RESTING_EVERY = 3;
/** In still air, with no boat under way, one in this many: about once a second at the page's resting pace. The water's own ripples
 *  still move every frame (they are the water's shader, not this picture); what the picture holds hardly changes in a calm, and
 *  drawing it again was about a quarter of a resting page's draws. */
const STILL_EVERY = 8;
/** The mirror's picture is this share of the page's own size, each way. */
const SHARE = 0.5;
/** From this far up (the eye's tilt over the level, radians) the mirror begins to fade, and from this far it is not drawn. */
const FADES_FROM = 0.95, GONE_BY = 1.25;

export function createMirror(renderer, { level = 0 } = {}) {
  // Drawn as the page itself is drawn (toned, and written for the screen), so the picture holds the very colours the page shows
  // and every material keeps the one program it already has. (three.js draws to a picture untoned unless the picture says it is
  // an eye's own, which is what this flag says.)
  const picture = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace, depthBuffer: true });
  picture.isXRRenderTarget = true;
  /**
   * The picture's smaller copies, made after each drawing, for rough water to read a blurred mirror from. Made here by hand:
   * left to three.js they are also made once before anything is drawn, from an empty picture, which a browser rightly remarks on.
   */
  function soften() {
    const gl = renderer.getContext(), held = renderer.properties.get(picture.texture).__webglTexture; if (!held) return;
    renderer.state.bindTexture(gl.TEXTURE_2D, held); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    renderer.state.unbindTexture();
  }
  const eye = new THREE.PerspectiveCamera(), way = new THREE.Matrix4(), on = { value: 0 };
  const up = new THREE.Vector3(0, 1, 0), surface = new THREE.Vector3(0, level, 0);
  const at = new THREE.Vector3(), from = new THREE.Vector3(), toward = new THREE.Vector3(), turn = new THREE.Matrix4(), seen = new THREE.Matrix4(), clear = new THREE.Color();
  let since = RESTING_EVERY, w = 0, h = 0;

  function size(width, height) {
    const mw = Math.max(2, Math.round(width * SHARE)), mh = Math.max(2, Math.round(height * SHARE));
    if (mw !== w || mh !== h) { picture.setSize((w = mw), (h = mh)); since = RESTING_EVERY; }
  }

  /** Set the eye under the water where the page's eye would be mirrored, looking at what the page's eye would see mirrored. */
  function place(camera) {
    from.setFromMatrixPosition(camera.matrixWorld);
    at.subVectors(surface, from).reflect(up).negate().add(surface);                          // the eye's own place, mirrored in the surface
    turn.extractRotation(camera.matrixWorld);
    toward.set(0, 0, -1).applyMatrix4(turn).add(from);
    toward.subVectors(surface, toward).reflect(up).negate().add(surface);                    // and what it looks toward, mirrored
    eye.position.copy(at); eye.up.set(0, 1, 0).applyMatrix4(turn).reflect(up); eye.lookAt(toward);
    eye.near = camera.near; eye.far = camera.far; eye.updateMatrixWorld(); eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    // from a place on the water to its place in the picture
    way.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
  }

  /**
   * Draw the mirror for this frame if it is due. `tilt`: how far the page's eye stands over the level (radians); `hidden`: what
   * the mirror must not hold (the water itself, and the sky, which the water reckons). Says whether it drew.
   */
  function render(scene, camera, { tilt = 0.4, hidden = [], still = false } = {}) {
    on.value = 1 - THREE.MathUtils.smoothstep(tilt, FADES_FROM, GONE_BY);
    if (on.value <= 0 || camera.position.y <= level + 0.05) { on.value = 0; return false; }
    const moved = !seen.equals(camera.matrixWorld);
    if (!moved && ++since < (still ? STILL_EVERY : RESTING_EVERY)) return false;
    since = 0; seen.copy(camera.matrixWorld);
    place(camera);
    const shown = hidden.filter((o) => o.visible); for (const o of shown) o.visible = false;
    const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(); renderer.getClearColor(clear);
    renderer.setRenderTarget(picture); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, eye);
    renderer.setRenderTarget(target); renderer.setClearColor(clear, alpha); soften();
    for (const o of shown) o.visible = true;
    return true;
  }
  /** Something other than the eye or the wind changed what the water would mirror (the sun, a piece arriving, a roof lifting). */
  function stale() { since = RESTING_EVERY; seen.identity(); }

  return { texture: picture.texture, way, on, eye, place, size, render, stale, level, dispose: () => picture.dispose() };
}
