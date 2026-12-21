import {clamp, rad, tau, lerp} from './core.js';

// Height as a fraction of the measured Hs, wind-relative direction, wavelength
// in metres, frequency relative to the peak, starting phase. The two longer
// oblique components can lift a hull which spans many of the short crests.
const spectrum=[
  [.19,1,0,3.72,.81,.13],
  [.13,.87,.48,2.34,1.14,2.38],
  [.09,.93,-.37,1.23,1.54,3.4],
  [.09,.76,.65,6.90,.74,1.10],
  [.135,.9,-.435,14.2,.34,3.72],
  [.128,.96,.28,11.31,.397,5.2],
];
const rippleRate=speed=>.7+.3*clamp((speed-.18)/7,0,1.7);
const approach=(a,b,time,seconds)=>lerp(a,b,-Math.expm1(-time/seconds));

function waterReading(frame,c) {
  const from=(c?.from??frame.bearing??180)*rad;
  const speed=c?.wind??frame.wind??0;
  const height=clamp(frame.waves??speed*.018,0,.49);
  const period=clamp(frame.period||1.5,.65,3.6);
  const x=frame.air?.[0]??-Math.sin(from)*speed;
  const z=frame.air?.[1]??Math.cos(from)*speed;
  const base=Math.hypot(x,z);
  return {height,omega:tau/period,x:base?x/base:0,z:base?z/base:-1,base};
}

// Integrate rather than restarting the sky's entire history on a new wind.
// When the direction veers, rotate around a point in the *water* halfway
// along this interval. Translation of the ship still crosses the wave field.
// Both coordinates are in metres and are also used by the small ripples.
function carry(a,dt,x,z,height,omega,base,px,pz) {
  const dx=a.x-x,dz=a.z-z;
  return {x,z,height,omega,base,
    offX:a.offX+px*dx+pz*dz, offZ:a.offZ+px*dz-pz*dx,
    phase:a.phase+dt*(a.omega+omega)*.5,
    ripple:a.ripple+dt*(rippleRate(a.base)+rippleRate(base))*.5,
    elapsed:a.elapsed+dt};
}

// Store one phase per report for reversible playback. A repeating report
// (a paused tab or an idle crew stream) carries no time.
export function seaAtFix(frame,previous) {
  const c=frame.craft[0], target=waterReading(frame,c);
  const a=previous?.sea, dt=frame.t-previous?.t;
  if(!a || !Number.isFinite(dt) || dt<0) {
    return {...target,offX:0,offZ:0,phase:0,ripple:0,elapsed:0};
  }
  if(!dt)return a;
  const last=previous.craft[0];
  const px=c ? (c.x+(c.id===last?.id?last.x:c.x))*.5 : 0;
  const pz=c ? (c.z+(c.id===last?.id?last.z:c.z))*.5 : 0;
  const angle=Math.atan2(a.x*target.z-a.z*target.x,a.x*target.x+a.z*target.z);
  const turn=target.base<.05?0:clamp(approach(0,angle,dt,2.5),-.16*dt,.16*dt);
  const co=Math.cos(turn),si=Math.sin(turn);
  const x=a.x*co-a.z*si, z=a.z*co+a.x*si;
  return {...carry(a,dt,x,z,approach(a.height,target.height,dt,1.3),
    approach(a.omega,target.omega,dt,1.55),approach(a.base,target.base,dt,.75),px,pz),px,pz};
}

export function betweenSeas(a,b,dt,k) {
  if(!a || !b || !dt || k<=0)return a;
  if(k>=1)return b;
  const x=lerp(a.x,b.x,k),z=lerp(a.z,b.z,k);
  const length=Math.hypot(x,z)||1;
  return carry(a,dt*k,x/length,z/length,lerp(a.height,b.height,k),
    lerp(a.omega,b.omega,k),lerp(a.base,b.base,k),b.px,b.pz);
}

export function waveState(frame,c) {
  return frame.sea??seaAtFix({...frame,craft:c?[c]:[]});
}

// Steady response of a damped oscillator driven by a sinusoidal pressure.
// The phase of a passing crest decreases with time, so a positive phase
// shift means the hull follows the crest. The signed encounter frequency
// also handles overtaking a following wave. No render-frame history is used.
function response(r,damping,sine,cosine) {
  const real=1-r*r,imag=2*damping*r;
  return (real*sine+imag*cosine)/(real*real+imag*imag);
}

export function ride(frame,c) {
  if(c.where!=='water' || c.lastKnown)return {heave:0,roll:0,pitch:0};
  const sea=waveState(frame,c), f=c.hdg*rad;
  const length=clamp(c.length||8,1,50);
  const beam=c.beam || (c.rig && length===26 ? 7 : length*.25);
  const s=Math.sin(f),d=Math.cos(f);
  const down=c.x*sea.x+c.z*sea.z+sea.offX;
  const cross=c.x*sea.z-c.z*sea.x+sea.offZ;
  // Approximate natural periods, scaled with hull size. Only the small
  // wave contribution is modelled here. The lake supplies the sailing heel.
  const heaveTime=2.5*Math.sqrt(beam/9.81);
  const pitchTime=1.6*Math.sqrt(length/9.81);
  const rollTime=4.8*Math.sqrt(beam/9.81);
  let heave=0, pitch=0, roll=0;
  for(const [amp,u,v,lambda,pace,phase] of spectrum){
    const k=tau/lambda, dx=sea.x*u+sea.z*v, dz=sea.z*u-sea.x*v;
    const angle=(down*u+cross*v)*k-sea.phase*pace+phase;
    const along=(s*dx-d*dz)*k;
    const across=(d*dx+s*dz)*k;
    const encounter=(sea.omega*pace-k*((c.vx??0)*dx+(c.vz??0)*dz))/tau;
    // Average the pressure under the waterplane. Short chop is much more
    // effective under a dinghy than under twenty-six metres of timber.
    const pressure=sea.height*amp/Math.sqrt(1+(across*beam*.28)**2+(along*length*.19)**2);
    const sin=Math.sin(angle),cos=Math.cos(angle);
    heave+=pressure*response(encounter*heaveTime,.64,sin,cos);
    roll+=pressure*across*response(encounter*rollTime,.54,cos,-sin);
    pitch+=pressure*along*response(encounter*pitchTime,.67,cos,-sin);
  }
  return {heave,roll,pitch};
}

// Compile both the height and its exact slope from the same wave parameters.
// Each phase is reduced once per frame on the CPU to avoid float precision
// loss on long voyages. The shader and the hull have the same waterline.
export function wavePhases(sea,array) {
  for(let i=0;i<spectrum.length;i++){
    const [,,,,pace,phase]=spectrum[i];
    array[i]=(phase-sea.phase*pace)%tau;
  }
}
export const phaseCount=spectrum.length;
const terms=spectrum.map(([amp,u,v,lambda],i)=>{
  const k=tau/lambda;
  return {amp,k,u,v,angle:'dot(q,vec2('+(k*u).toFixed(9)+','+(k*v).toFixed(9)+'))+uPhase['+i+']'};
});

export const wavesGLSL=`
  uniform float uTime, uHeight, uAir, uRippleTime;
  uniform float uPhase[${phaseCount}];
  uniform vec2 uDir, uOffset;
  vec2 waveCoordinates(vec2 p){
    return vec2(dot(p,uDir),dot(p,vec2(uDir.y,-uDir.x)))+uOffset;
  }
  float lift(vec2 p) {
    vec2 q=waveCoordinates(p);
    return uHeight*(${terms.map(({amp,angle})=>amp.toFixed(5)+'*sin('+angle+')').join(' +\n')});
  }
  vec2 downhill(vec2 q) {
    vec2 gradient=${terms.map(({amp,k,u,v,angle})=>
      'vec2('+(amp*k*u).toFixed(9)+','+(amp*k*v).toFixed(9)+')*cos('+angle+')').join(' +\n')};
    return -uHeight*(gradient.x*uDir+gradient.y*vec2(uDir.y,-uDir.x));
  }
`;
