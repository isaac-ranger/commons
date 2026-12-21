import * as T from 'three';
import { V, rad, clamp, finalColor } from './core.js';

const PAL = {
  late:   {top:0x245785, horizon:0xffcf93, fog:0xcdbaa4, cloud:0x807685, sun:0xffdb9f, sky:0xe6ebff, ground:0x9d8975, elevation:10.5, intensity:3.8, fill:1.52, light:1, azimuth:4},
  clear:  {top:0x246da5, horizon:0xb9d7dc, fog:0xabc4c9, cloud:0x8694a1, sun:0xfff4db, sky:0xd9efff, ground:0xb99a7b, elevation:41, intensity:3.45, fill:1.76, light:1, azimuth:-47},
  dusk:   {top:0x293450, horizon:0xf99261, fog:0x947380, cloud:0x534a61, sun:0xff9c57, sky:0xbee0ff, ground:0x7a5361, elevation:4.8, intensity:2.4, fill:1.05, light:.64, azimuth:8},
  moon:   {top:0x070f27, horizon:0x354e6c, fog:0x364963, cloud:0x202840, sun:0xb7d3ff, sky:0x9ebaf8, ground:0x233866, elevation:16, intensity:.75, fill:.43, light:.14, azimuth:-12},
};

const skyVertex = `
  varying vec3 eyeRay;
  void main() {
    eyeRay = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position,1.);
    gl_Position = clip.xyww;
  }
`;
const skyFragment = `
  varying vec3 eyeRay;
  uniform vec3 uSun, uTop, uHaze, uSunColor, uShade;
  uniform float uDay, uTime;
  uniform sampler2D uNoise;
  float noise(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    return texture2D(uNoise, (i+.5+f*f*(3.-2.*f))/256.).x;
  }
  float fbm(vec2 p){
    mat2 m=mat2(1.60,1.20,-1.20,1.60);
    float a=noise(p)*.51;
    p=m*p+3.; a+=noise(p)*.26;
    p=m*p; a+=noise(p)*.133;
    p=m*p; a+=noise(p)*.069;
    p=m*p; a+=noise(p)*.035;
    p=m*p; a+=noise(p)*.017;
    return a;
  }
  void main(){
    vec3 dir=normalize(eyeRay);
    float h=max(dir.y,0.);
    float d=length(dir-uSun);
    float facing=max(0.,dot(dir,uSun));
    float bloom=exp(-d*4.9);
    float sunset=1.-smoothstep(.0,.54,uSun.y);
    float night=1.-smoothstep(.14,.52,uDay);
    vec3 zenith=uTop*(.58+.5*pow(facing,2.));
    vec3 haze=mix(uHaze*.74,uHaze*1.48,pow(facing,4.));
    vec3 sky=mix(haze,zenith,1.-exp(-h*3.35));
    sky+=uSunColor*bloom*(.46+sunset*1.16)*uDay;
    sky+=uSunColor*(.057/(.034+2.2*d*d))*uDay;
    if(night>.01){
      vec2 staruv=dir.xz/(.35+h)*270.;
      float dotstar=length(fract(staruv)-.5);
      float star=step(.995,noise(floor(staruv))) * (1.-smoothstep(.015,.216,dotstar));
      sky+=night*star*vec3(.67,.78,.95)*smoothstep(.05,.32,h);
    }
    // A broad veil of broken stratus, with high streaks on a different wind.
    vec2 q=dir.xz/(h+.105);
    vec2 p=q*1.54+vec2(.44,uTime*.0052);
    float high=fbm(vec2(p.x*.41,p.y*2.2+2.3));
    sky += mix(vec3(.79,.83,.86),uSunColor,.54) * smoothstep(.50,.73,high)*.16*uDay;
    float thickness=fbm(p*1.15+vec2(-.5,.6));
    float lightEdge=fbm(p*1.15+vec2(-.5,.6)+uSun.xz*.14);
    float cover = smoothstep(.465,.624,thickness) * smoothstep(.004,.104,h);
    float rim=clamp(.25+(thickness-lightEdge)*3.6,0.,1.);
    float silver=exp(-abs(thickness-.514)*16.);
    vec3 shadow=mix(uShade,haze,.28);
    vec3 lit=mix(haze,uSunColor,.61) * (1.3+1.4*bloom) * (.18+.86*uDay);
    vec3 cloud=mix(shadow,lit,clamp(rim*.88+silver*.43+bloom*.47,0.,1.));
    sky=mix(sky,cloud,cover*.93);
    sky+=uSunColor*(pow(facing,85.)*.38+pow(facing,770.)*.92)*(1.-.78*cover);
    float disc=1.-smoothstep(.0145,.017,d);
    sky+=uSunColor*disc*(10.-9.1*night)*(1.-cover*.97);
    gl_FragColor=vec4(sky,1.);
    ${finalColor}
  }
`;

export function sky(scene,noise,shadows) {
  const uniforms = {
    uTop: {value:new T.Color()}, uHaze:{value:new T.Color()}, uSunColor:{value:new T.Color()},
    uSun:{value:V()}, uDay:{value:1}, uTime:{value:0}, uShade:{value:new T.Color()}, uNoise:{value:noise},
  };
  const skyDome = new T.Mesh(new T.BoxGeometry(1,1,1),new T.ShaderMaterial({
    depthWrite:false,side:T.BackSide,uniforms,vertexShader:skyVertex,fragmentShader:skyFragment
  }));
  skyDome.frustumCulled=false;
  skyDome.renderOrder=-20;
  const fill = new T.HemisphereLight();
  const sun = new T.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadows,shadows);
  Object.assign(sun.shadow.camera,{left:-22,right:22,top:22,bottom:-22,near:2,far:145});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00036;
  sun.shadow.normalBias = .032;
  sun.shadow.radius = 2;
  scene.fog=new T.FogExp2(0xd9b796,.00074);
  scene.add(skyDome,fill,sun,sun.target);
  let preset;
  function set(key) {
    preset = PAL[key] || PAL.late;
    const a=preset.azimuth*rad, el=preset.elevation*rad;
    uniforms.uSun.value.set(Math.cos(el)*Math.sin(a),Math.sin(el),-Math.cos(el)*Math.cos(a));
    uniforms.uSunColor.value.set(preset.sun);
    uniforms.uTop.value.set(preset.top);
    uniforms.uHaze.value.set(preset.horizon);
    uniforms.uShade.value.set(preset.cloud);
    uniforms.uDay.value=preset.light;
    sun.color.set(preset.sun);
    sun.intensity=preset.intensity;
    fill.color.set(preset.sky);
    fill.groundColor.set(preset.ground);
    fill.intensity=preset.fill;
    scene.fog.color.set(preset.fog);
  }
  set('late');
  // Same north, clock, direction and below-horizon convention as Built.
  function houseSky(elevation,azimuth) {
    if(!Number.isFinite(elevation)||!Number.isFinite(azimuth))return;
    const moon=elevation< -4;
    const day=clamp((elevation+6)/16,0,1);
    const low=1-clamp(Math.abs(elevation-2)/14,0,1);
    const el=(moon?38:Math.max(6,elevation))*rad, a=(moon?azimuth+150:azimuth)*rad;
    uniforms.uSun.value.set(Math.sin(a)*Math.cos(el),Math.sin(el),-Math.cos(a)*Math.cos(el));
    const mix=color=>new T.Color(PAL.moon[color]).lerp(new T.Color(PAL.clear[color]),day)
      .lerp(new T.Color(PAL.late[color]),day*low).lerp(new T.Color(PAL.dusk[color]),low*(1-day));
    uniforms.uTop.value.copy(mix('top'));uniforms.uHaze.value.copy(mix('horizon'));
    uniforms.uShade.value.copy(mix('cloud'));uniforms.uSunColor.value.copy(mix('sun'));
    uniforms.uDay.value=.14+.86*day;
    sun.color.copy(uniforms.uSunColor.value);sun.intensity=.75+day*2.86;
    fill.color.copy(mix('sky'));fill.groundColor.copy(mix('ground'));fill.intensity=.43+1.21*day;
    scene.fog.color.copy(mix('fog'));
  }
  return {set,houseSky,uniforms,sun,fill,
    update(focus,t,distance) {
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(uniforms.uSun.value,76);
      uniforms.uTime.value=t;
      scene.fog.density= .00069 * (1-.76*clamp((distance-250)/1800,0,1));
    }};
}
