import * as T from 'three';
import { V, clamp, lerp, rad, tau, finalColor } from './core.js';

import { waveState, wavePhases, phaseCount, wavesGLSL as surface } from './sea-state.js';

const vertex=`
  varying vec3 vWorld;
  varying vec4 vReflection;
  uniform mat4 uReflection;
  uniform float uLevel;
  ${surface}
  void main(){
    vec3 world=(modelMatrix*vec4(position,1.)).xyz;
    world.y=uLevel+lift(world.xz);
    vWorld=world;
    vReflection=uReflection*vec4(world,1.);
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }
`;
const fragment=`
  varying vec3 vWorld;
  varying vec4 vReflection;
  uniform vec3 uSun, uSunColor, uHaze, uTop, uFog;
  uniform float uDay, uLevel, uFogDensity, uChart, uSpeed;
  uniform vec4 uSurvey, uHull, uWindCells[8];
  uniform vec2 uHdg;
  uniform sampler2D uNoise, uBed, uMirror, uRipple;
  ${surface}
  vec2 ripple(vec2 uv, float t){
    return texture2D(uRipple,uv+vec2(-t,t*.043)).rg*2.-1.;
  }
  float grain(vec2 p) {
    return texture2D(uNoise, p/256.).g;
  }
  void main(){
    vec2 p=vWorld.xz;
    vec3 eye=cameraPosition-vWorld;
    float dist=length(eye);
    vec3 V=eye/dist;
    float depth=15.*texture2D(uBed,(p-uSurvey.xy)/uSurvey.zw).r;
    float gust=0.;
    for(int i=0;i<8;i++){
      vec4 cell=uWindCells[i];
      vec2 v=(p-cell.xy)*cell.z;
      gust+=cell.w*exp(-dot(v,v));
    }
    if(uChart>.5){
      float contours=abs(fract(depth*.5+.5)-.5)*2.;
      float stroke=1.-smoothstep(.04,.18,contours);
      vec3 chart=mix(vec3(.095,.24,.20),vec3(.007,.050,.064),smoothstep(.0,12.,depth));
      chart=mix(vec3(.68,.51,.25),chart,smoothstep(0.,1.35,depth));
      chart+=stroke*.022*smoothstep(.5,2.,depth);
      chart*=1.-.31*gust;
      chart+=.025*vec3(.8,1.,1.)*grain(p*.4);
      gl_FragColor=vec4(chart*(.46+.66*uDay),1.);
      ${finalColor}
      return;
    }
    float windStrength=clamp((uAir-.18)/7.,0.,1.7);
    float textureStrength=sqrt(windStrength)*clamp(1.+gust*1.52,.28,2.);
    vec2 t=waveCoordinates(p);
    float tim=uRippleTime;
    vec2 current = t*vec2(1.13,-.65);
    vec2 broad=ripple(current*.017,tim*.02);
    vec2 fine=ripple(current*.077 + vec2(.2,.72)*broad*.033,tim*.048);
    mat2 r2=mat2(.883,.469,-.469,.883);
    vec2 chop=r2*ripple(r2*current*.26+fine*.013,tim*.104);
    vec2 grainy=ripple(current*.81+chop*.013,tim*.26);
    vec2 slope=downhill(t);
    vec2 detail=textureStrength*(broad*.058+fine*.125+chop*.11+grainy*.063);
    vec2 metres=vec2(length(dFdx(p)),length(dFdy(p)));
    float pixel=max(metres.x,metres.y);
    slope*= 1.-smoothstep(.15,2.1,pixel);
    slope+=uDir*detail.x+vec2(-uDir.y,uDir.x)*detail.y;
    slope*=mix(.48,1.,smoothstep(.03,1.,depth));
    vec3 N=normalize(vec3(slope.x,1.,slope.y));
    float facing=clamp(dot(N,V),0.,1.);
    float f=pow(1.-facing,4.2);
    vec3 H=normalize(V+uSun);
    float nh=max(0.,dot(N,H));
    float lowSun=max(.035,uSun.y);
    float sheen=clamp(dot(normalize(reflect(-V,N)),uSun),0.,1.);
    float fleck=max(0.,dot(V,-uSun));
    float scatter=(.3+.7*max(.0,N.y+dot(N,uSun)*.58));
    float tint =grain(p*.094)*.35+grain(p*.24)*.15+.55;
    float foamBed =smoothstep(.55,.82,grain(p*2.+.2*uTime)+.26*fine.x);
    vec3 floorColor=mix(vec3(.42,.37,.21),vec3(.10,.22,.17),smoothstep(.1,2.8,depth))*tint;
    vec3 deep = mix(vec3(.006,.049,.065),vec3(.016,.135,.145),.44+.32*broad.y+.24*fine.x);
    vec3 under = mix(deep,floorColor,exp(-depth*.66));
    under*=scatter*(.24+.76*uDay)*(.70+.28*sqrt(lowSun)+.17*f);
    under+=vec3(.002,.04,.034)*smoothstep(-.1,.17,vWorld.y-uLevel)*uDay;
    vec2 diff=p-uHull.xy;
    float side=dot(diff, vec2(-uHdg.y,uHdg.x));
    float fore=dot(diff,uHdg);
    float hull=uHull.z>0.?length(vec2(side/max(.8,uHull.w),fore/max(1.,uHull.z))):10.;
    float q=fore/max(1.,uHull.z);
    float along=abs(side)/max(1.,uHull.w);
    float forward=smoothstep(.02,.67,q);
    float surf=abs(along-clamp(1.-.85*pow(abs(q),2.35),.04,1.)-.085*fine.y);
    float push=smoothstep(.6,4.6,uSpeed)*(1.-smoothstep(.8,1.04,abs(q)));
    under*=mix(.25,1.,smoothstep(.7,1.6,hull));
    vec2 uv=vReflection.xy/vReflection.w*.5+.5;
    vec2 offset = slope*vec2(.11,.155)*clamp(48./max(dist,1.),.19,1.);
    offset += vec2(broad.x,fine.y)*.008*windStrength;
    vec2 m=clamp(uv+offset,vec2(.002),vec2(.998));
    vec3 reflected=texture2D(uMirror,m).rgb;
    vec3 surroundings=mix(uHaze,uTop,smoothstep(0.,.75,reflect(-V,N).y));
    float edgeFade=smoothstep(.0,.025,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
    reflected=mix(surroundings,reflected,edgeFade);
    float fresnel=.04+.70*f;
    fresnel=mix(fresnel,.69*f+.032,clamp(gust,0.,.8));
    vec3 lake=mix(under,reflected*vec3(.84,.934,.98),fresnel);
    lake*=1.-.30*clamp(gust,-.6,.86);
    // Small, sharp solar glints and the much broader path of light across the water.
    float spark=pow(nh,1530.)*12.+pow(nh,195.)*.33;
    float path=pow(sheen,18.)*.20+pow(fleck,29.)*.12;
    lake+=uSunColor*(spark+path)*(.13+.88*uDay)*smoothstep(.41,1.02,hull);
    float shallow=(1.-smoothstep(.12,.95,depth))*foamBed;
    lake=mix(lake,vec3(.53,.62,.58)*(.1+.9*uDay),shallow*.66*windStrength);
    float rush=(1.-smoothstep(.02,.23+.10*forward,surf))*push*(.43+.55*foamBed);
    lake=mix(lake,vec3(.73,.87,.84)*(.13+.9*uDay),rush);
    float fog=1.-exp(-uFogDensity*uFogDensity*dist*dist);
    lake=mix(lake,uFog,.88*fog);
    gl_FragColor=vec4(lake,1.);
    ${finalColor}
  }
`;

// A periodic band of capillary slopes. Use derivatives rather than a moving colour map.
function ripples() {
  const n=384;
  const values=new Uint8Array(n*n*4);
  let seed=365;
  function random(){ seed=seed*16807%2147483647; return seed/2147483647;}
  const heights=new Float32Array(n*n);
  for(let k=0;k<120;k++){
    const f=3+Math.pow(random(),1.75)*35;
    const angle=(random()-.5)*2.7;
    const dx=Math.round(f*Math.cos(angle)), dz=Math.round(f*Math.sin(angle));
    const phase=random()*tau;
    const amp=1/f;
    for(let i=0;i<n;i++){
      const b=tau*dz*i/n+phase;
      for(let j=0;j<n;j++) heights[i*n+j]+=Math.sin(tau*j*dx/n+b)*amp;
    }
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=(y*n+x)*4;
    const dx=heights[y*n+(x+1)%n]-heights[y*n+(x+n-1)%n];
    const dz=heights[((y+1)%n)*n+x]-heights[((y+n-1)%n)*n+x];
    values[i]=clamp(127+dx*215,0,255);
    values[i+1]=clamp(127+dz*215,0,255);
    values[i+3]=255;
  }
  const tex=new T.DataTexture(values,n,n);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.magFilter=T.LinearFilter;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.anisotropy=4;
  tex.needsUpdate=true;
  return tex;
}

function lakeMesh(small) {
  const rings=small?106:180, d=small?130:232;
  const pos=[], faces=[];
  for(let j=0;j<=rings;j++) {
    const radius=.05+7.5*(Math.exp(j/rings*5.9)-1);
    for(let k=0;k<d;k++){
      const a=tau*k/d;
      pos.push(radius*Math.sin(a),0,radius*Math.cos(a));
      if(j>=1){
        const p=j*d+k, q=j*d+(k+1)%d;
        faces.push(p-d,p,q,q,q-d,p-d);
      }
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setIndex(faces);
  return g;
}

export function water(scene, survey, sky, noise, small) {
  const mirror=new T.WebGLRenderTarget(768,432,{type:small?T.UnsignedByteType:T.HalfFloatType});
  const camera=new T.PerspectiveCamera();
  const {x,z,dx,dz}=survey.data;
  const cells=Array.from({length:8},()=>new T.Vector4(0,0,0,0));
  const u={
    ...sky.uniforms,
    uBed:{value:survey.depth},uMirror:{value:mirror.texture},uRipple:{value:ripples()},
    uReflection:{value:new T.Matrix4()},uFog:{value:scene.fog.color},
    uFogDensity:{value:.00069},uHdg:{value:new T.Vector2(0,-1)},
    uLevel:{value:0},uHeight:{value:.12},uAir:{value:5},
    uPhase:{value:new Float32Array(phaseCount)},uOffset:{value:new T.Vector2()},uRippleTime:{value:0},
    uChart:{value:0},uSpeed:{value:0},
    uDir:{value:new T.Vector2(0,1)},uWindCells:{value:cells},
    uSurvey:{value:new T.Vector4(x,z,dx,dz)},uHull:{value:new T.Vector4(0,0,13,3.5)}
  };
  const lake=new T.Mesh(lakeMesh(small),new T.ShaderMaterial({
    uniforms:u,vertexShader:vertex,fragmentShader:fragment,side:T.DoubleSide
  }));
  lake.frustumCulled=false;
  scene.add(lake);

  const wake=makeWake(scene,u);
  const spray=bowSpray(scene,u,small);
  let frames=0;
  const target=V();
  const clipping=[new T.Plane(V(0,1,0),0)];
  function update(renderer,view,frame,c,dist,chart) {
    const p=c || {x:0,z:0,hdg:0,wind:frame.wind ?? 1,from:frame.bearing ?? 180};
    const sea=waveState(frame,c);
    u.uHeight.value=sea.height;
    wavePhases(sea,u.uPhase.value);
    u.uOffset.value.set(sea.offX,sea.offZ);
    u.uRippleTime.value=sea.ripple;
    u.uLevel.value=p.where==='water' && Math.abs(p.y)<1 ? p.y : 0;
    u.uChart.value=chart?1:0;
    u.uSpeed.value=p.where==='water'?(p.stw??p.speed??0):0;
    u.uDir.value.set(sea.x,sea.z);
    u.uAir.value=sea.base;
    u.uHdg.value.set(Math.sin(p.hdg*rad),-Math.cos(p.hdg*rad));
    const length=p.where==='water'?(p.length||0):0;
    u.uHull.value.set(p.x,p.z,length*.5,length*.14);
    lake.position.set(view.position.x,0,view.position.z);
    u.uFogDensity.value=scene.fog.density;
    cells.forEach((cell,i)=>{
      const g=frame.gusts?.[i];
      if(g) cell.set(g[1],g[2],1/g[3],g[4]);
      else cell.set(0,0,0,0);
    });
    wake.update(c,frame.trail);
    const splashing=!chart && c?.where==='water' && u.uSpeed.value>1.1 && dist<260;
    spray.visible=splashing;
    spray.material.uniforms.uResolution.value=renderer.domElement.height;
    if(chart) return;
    const w=small?512:Math.min(1240,Math.max(500,Math.floor(renderer.domElement.width*.7)));
    const h=Math.round(w/view.aspect);
    if(mirror.width!==w || mirror.height!==h) mirror.setSize(w,h);
    frames++;
    if(!small && frames%2===0 && dist>200) return;
    view.updateMatrixWorld();
    view.getWorldDirection(target);
    target.y*=-1;
    camera.position.copy(view.position);
    camera.position.y=2*u.uLevel.value-view.position.y;
    target.add(camera.position);
    camera.up.setFromMatrixColumn(view.matrixWorld,1);
    camera.up.y*=-1;
    camera.up.negate();
    camera.lookAt(target);
    camera.projectionMatrix.copy(view.projectionMatrix);
    camera.projectionMatrixInverse.copy(view.projectionMatrixInverse);
    camera.updateMatrixWorld();
    u.uReflection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    clipping[0].constant=-u.uLevel.value;
    renderer.clippingPlanes=clipping;
    lake.visible=false;
    wake.object.visible=false;
    spray.visible=false;
    const shadow=renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate=false;
    renderer.setRenderTarget(mirror);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate=shadow;
    renderer.clippingPlanes=[];
    lake.visible=true;
    wake.object.visible=true;
    spray.visible=splashing;
  }
  return {update,uniforms:u,mesh:lake};
}

// The line widening astern runs through old water positions. It does not rotate with her.
function makeWake(scene,uniforms) {
  const nx=14, ny=118;
  const geo=new T.PlaneGeometry(1,1,nx,ny);
  const pos=geo.attributes.position;
  pos.setUsage(T.DynamicDrawUsage);
  const foam = new T.ShaderMaterial({
    uniforms:{...uniforms, uActivity:{value:0},uTrail:{value:new T.Vector2()}},
    transparent:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`
      varying vec2 vUV, vP;
      uniform float uLevel;
      ${surface}
      void main(){
        vec3 p=position;
        p.y=uLevel+lift(p.xz)+.063;
        vP=p.xz;
        vUV=uv;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform sampler2D uNoise;
      varying vec2 vUV, vP;
      uniform float uDay,uTime,uActivity;
      uniform vec2 uTrail;
      uniform vec4 uHull;
      void main(){
        float t=1.-vUV.y, x=abs(vUV.x*2.-1.);
        float bloom=texture2D(uNoise,vP*.0027+vec2(.00051,.00027)*uTime).b-.5;
        float froth=texture2D(uNoise,vP*.0117+uTime*.0011).x*.6
                   +texture2D(uNoise,vP*.0431-uTime*.002).g*.4;
        float edge=.64+.048*sin(55.*t+uTime*.86)+.23*bloom+.086*(froth-.5);
        float ridge=1.-smoothstep(.016,.18,abs(x-edge));
        float broken=1.-smoothstep(.02,.089,abs(x-edge*.74-.073*sin(t*34.+uTime)));
        // Wash has a life in metres behind the stern. Break up the two bright
        // shoulders before the bubbles die. Leave every edge of the strip clear.
        float aft=max(0.,t*uTrail.x-1.96*uHull.z);
        float age=aft/max(1.,uTrail.y);
        float dying=smoothstep(0.,.95,age);
        float lace=texture2D(uNoise,vP*.021+vec2(uTime*.003,-uTime*.002)).a;
        float bubbles=smoothstep(.19+dying*.29,.66+dying*.13,froth+bloom*.21);
        float scatter=smoothstep(.18,.76,.56*lace+.44*froth);
        float tail=smoothstep(.10,.22,t)*(1.-smoothstep(.14,.72,x));
        float foam=(ridge+.56*broken)*mix(1.,scatter,dying)+tail*(.19+.45*scatter+.15*bloom);
        float lifetime=1.-smoothstep(.0,1.,age*(1.17+.35*bloom+.33*(.5-froth)));
        float fade=smoothstep(0.,.025,t)*(1.-smoothstep(.52,.96,t))*(1.-smoothstep(.73,.96,x));
        float opacity=clamp(foam*fade*lifetime*uActivity*(mix(.32,.04,dying)+.8*bubbles),0.,.96);
        if(opacity<.002)discard;
        gl_FragColor=vec4(mix(vec3(.18,.52,.5),vec3(.96,1.,.96),bubbles)*(.18+uDay*1.04),opacity);
        ${finalColor}
      }`
  });
  const object=new T.Mesh(geo,foam);
  object.frustumCulled=false;
  scene.add(object);
  return {object, update(c,trail) {
    object.geometry.setDrawRange(0,0);
    if(!c || c.where!=='water'|| !trail?.length || trail.length<3) return;
    const L=clamp(c.length||10,3,32);
    const scale=L/26;
    const speed=c.stw ?? c.speed;
    foam.uniforms.uActivity.value=clamp((Math.abs(speed)-.25)/2.3,0,.95);
    if(foam.uniforms.uActivity.value<.01)return;
    const angle=c.hdg*rad, heading = speed>=0?1:-1;
    let dx=Math.sin(angle)*heading, dz=-Math.cos(angle)*heading;
    const path=[[c.x+dx*L*.48,c.z+dz*L*.48],[c.x,c.z]];
    let last=path[1];
    let length=L*.48;
    for(let i=trail.length-1;i>=0 && length<L*5;i--) {
      const p=trail[i], d=Math.hypot(p[0]-last[0],p[1]-last[1]);
      if(d<.46)continue;
      if(d>20)break;
      path.push(p); length+=d; last=p;
    }
    if(path.length<3)return;
    // Let the trail end between soundings rather than stretching the
    // entire foam pattern at the instant another sounding fits.
    length=Math.min(length,L*5);
    foam.uniforms.uTrail.value.set(length,Math.min(2*L,5+Math.abs(speed)*9.5));
    let k=1, start=0;
    for(let i=0;i<=ny;i++){
      const s=length*i/ny;
      while(k<path.length-1) {
        const len=Math.hypot(path[k][0]-path[k-1][0],path[k][1]-path[k-1][1]);
        if(start+len>=s)break;
        start+=len;
        k++;
      }
      const a=path[k-1], b=path[k];
      const len=Math.max(.01,Math.hypot(b[0]-a[0],b[1]-a[1]));
      const t=clamp((s-start)/len,0,1);
      dx=(a[0]-b[0])/len;
      dz=(a[1]-b[1])/len;
      const half=scale*(.21+4.66*(1.-Math.exp(-s/(scale*4.7))))+.18*s;
      for(let j=0;j<=nx;j++){
        const across=(j*2/nx-1)*half;
        pos.setXYZ(i*(nx+1)+j,lerp(a[0],b[0],t)+dz*across,0,lerp(a[1],b[1],t)-dx*across);
      }
    }
    pos.needsUpdate=true;
    geo.setDrawRange(0,nx*ny*6);
  }};
}

// Droplets are thrown from the two shoulders of the bow. Their starting
// positions stay on the advancing entry, then each falls on a ballistic arc.
function bowSpray(scene,u,small) {
  const count=small?380:990;
  const samples=new Float32Array(count*3);
  let seed=923;
  for(let i=0;i<samples.length;i++){
    seed=seed*48271%2147483647;
    samples[i]=seed/2147483647;
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(samples,3));
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{...u,uResolution:{value:800}},
    vertexShader:`
      ${surface}
      uniform float uLevel,uResolution,uSpeed;
      uniform vec4 uHull;
      uniform vec2 uHdg;
      varying float alpha;
      void main(){
        float life=fract(uTime*(1.5+position.z*.92)+position.x*27.);
        float side=position.y<.5?-1.:1.;
        float charge=smoothstep(1.1,7.,uSpeed);
        float wind=dot(vec2(-uHdg.y,uHdg.x),uDir);
        float splash=sin(life*3.14159)*(.11+position.z*position.z*.76)*charge;
        float entry=.87-.56*position.x;
        float around=(1.-.69*entry*entry+.09*position.z)*uHull.w;
        float drop=(position.y*1.73+position.z*.82)*life*charge;
        vec2 p=uHull.xy+uHdg*(entry*uHull.z-life*uSpeed*.33);
        p+=vec2(-uHdg.y,uHdg.x)*(side*(around+drop)+wind*life*charge*.34);
        vec3 world=vec3(p.x,uLevel+lift(p)+.044+splash,p.y);
        vec4 view=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*view;
        gl_PointSize=clamp(uResolution*(.029+position.y*.055)*charge/max(1.,-view.z),.66,5.2);
        alpha=(.28+.67*position.x)*charge*(1.-life*life);
      }`,
    fragmentShader:`
      varying float alpha;
      uniform float uDay;
      void main(){
        float r=length(gl_PointCoord-.5);
        gl_FragColor=vec4(vec3(.96,.987,1.)*(.15+uDay*1.13),alpha*(1.-smoothstep(.17,.5,r)));
        ${finalColor}
      }`
  });
  const obj=new T.Points(geo,mat);
  obj.frustumCulled=false;
  scene.add(obj);
  return obj;
}
