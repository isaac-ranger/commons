import * as T from '../built/vendor/three.module.min.js';

export const rad = Math.PI / 180;
export const tau = 2 * Math.PI;
export const { clamp, lerp, smoothstep } = T.MathUtils;
export const delta = (to, from) => ((to - from + 540) % 360 + 360) % 360 - 180;
export const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
export const V = (x=0, y=0, z=0) => new T.Vector3(x, y, z);
export const xyz = (starboard, forward, height) => V(starboard, height, -forward);
// The wheel and the sailor's hand targets use the very same rim.
export const wheelHub = {z:7.08, y:2.84+.30*(6.45/13)**2+.44*(6.45/13)**4, radius:.64};
export function rng(seed) {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0;
    return (seed >>> 0) / 4294967296;
  };
}

export function texture(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  paint(ctx, size);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function noiseMap() {
  const size = 256;
  const random = rng(457);
  const pixels = new Uint8Array(size*size*4);
  for (let i=0; i<pixels.length; i++) pixels[i] = random()*256;
  const tex = new T.DataTexture(pixels, size, size);
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export const materials = new Map();
export function paint(color, roughness=.72, metalness=0) {
  const key = [color, roughness, metalness].join('-');
  if (!materials.has(key)) materials.set(key, new T.MeshStandardMaterial({color,roughness,metalness}));
  return materials.get(key);
}
export function mesh(parent, geometry, material, position, shadows=true) {
  const obj = new T.Mesh(geometry, material.isMaterial ? material : paint(material));
  obj.position.copy(position);
  obj.castShadow = obj.receiveShadow = shadows;
  parent.add(obj);
  return obj;
}
const unit = new T.BoxGeometry();
const ball = new T.SphereGeometry(1,16,10);
const cylinder = new T.CylinderGeometry(1,1,1,8);
const up = V(0,1,0);

export function box(parent,p,dims,mat) {
  const o = mesh(parent,unit,mat,p);
  o.scale.copy(dims);
  return o;
}
export function oval(parent,p,dims,mat) {
  const o = mesh(parent,ball,mat,p);
  o.scale.copy(dims);
  return o;
}
export function span(obj,p,q) {
  obj.position.lerpVectors(p,q,.5);
  const d=V().subVectors(q,p);
  obj.scale.y=d.length();
  if (obj.scale.y>0) obj.quaternion.setFromUnitVectors(up,d.normalize());
  return obj;
}
export function spar(parent,p,q,radius,mat) {
  const o = mesh(parent,cylinder,mat,p);
  o.scale.x=o.scale.z=radius;
  return span(o,p,q);
}
export function group(parent, at=V()) {
  const obj = new T.Group();
  parent.add(obj);
  obj.position.copy(at);
  return obj;
}

export function glowMap() {
  const t = texture(128, (ctx,size)=>{
    const gradient = ctx.createRadialGradient(64,64,0,64,64,64);
    for(const [at,opacity] of [[0,1],[.06,.91],[.14,.65],[.28,.32],[.52,.1],[1,0]]){
      gradient.addColorStop(at, 'rgba(255,255,255,' + opacity + ')');
    }
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,size,size);
  });
  return t;
}
let glow;
export function glint(parent,p,size,color,opacity=.6) {
  if (!glow) glow=glowMap();
  const material = new T.SpriteMaterial({map:glow, color, opacity,
    transparent:true,depthWrite:false, blending:T.AdditiveBlending, toneMapped:false});
  const obj = new T.Sprite(material);
  obj.position.copy(p);
  obj.scale.setScalar(size);
  parent.add(obj);
  return obj;
}

export function grid(nx,ny) {
  const g = new T.PlaneGeometry(1,1,nx,ny);
  g.getAttribute('position').setUsage(T.DynamicDrawUsage);
  return g;
}
export function bend(g, fn) {
  const positions = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for(let i=0;i<positions.count;i++) {
    const p=fn(uv.getX(i),uv.getY(i),i);
    positions.setXYZ(i,p.x,p.y,p.z);
  }
  positions.needsUpdate=true;
  g.computeVertexNormals();
}

export const finalColor = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
