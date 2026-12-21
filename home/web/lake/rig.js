import { cut, plan, windAngle } from './canvas-cut.js';
import * as T from 'three';
import {V, xyz, rad, tau, clamp, lerp, rng, ease, texture, grid, bend, mesh, group, spar, span, paint,glint} from './core.js';

function clothMap(name) {
  return texture(1024,(ctx,n)=>{
    const rnd=rng(name.length+157);
    ctx.fillStyle='#e5d0a6';
    ctx.fillRect(0,0,n,n);
    const N=name==='jib'?12:18;
    for(let i=0;i<N;i++){
      const p=i*n/N;
      const panel=ctx.createLinearGradient(p,0,p+n/N,0);
      const warm=182+Math.floor(rnd()*12);
      panel.addColorStop(0,'rgb(190,160,121)');
      panel.addColorStop(.17,'rgb(227,205,'+(warm-24)+')');
      panel.addColorStop(.68,'rgb(242,224,'+warm+')');
      panel.addColorStop(1,'rgb(215,192,153)');
      ctx.fillStyle=panel;
      ctx.fillRect(p,0,n/N+.8,n);
      ctx.strokeStyle='rgba(98,61,31,.6)';
      ctx.lineWidth=1.25;
      ctx.setLineDash([3,3]);
      ctx.beginPath();ctx.moveTo(p+2,0); ctx.lineTo(p+2,n);ctx.stroke();
      ctx.fillStyle='rgba(133,89,46,'+(.09*rnd())+')';
      ctx.fillRect(p,0,n/N,n);
    }
    ctx.setLineDash([]);
    const wear =ctx.createLinearGradient(0,0,0,n);
    wear.addColorStop(0,'rgba(72,42,18,.40)');
    wear.addColorStop(.09,'rgba(160,104,48,.10)');
    wear.addColorStop(.44,'rgba(242,213,166,.02)');
    wear.addColorStop(.84,'rgba(229,203,164,.10)');
    wear.addColorStop(1,'rgba(97,69,30,.48)');
    ctx.fillStyle=wear;ctx.fillRect(0,0,n,n);
    // Reef points and double stitching in the boltrope.
    for (const band of [.14,.79,.89]) {
      ctx.fillStyle='rgba(123,81,46,.17)';
      ctx.fillRect(0,n*band,n,7);
      ctx.fillStyle='rgba(105,69,42,.49)';
      ctx.fillRect(0,n*band,n,1.5);
      ctx.fillRect(0,n*band+6,n,1.5);
      for(let i=1;i<N;i++){
        ctx.fillRect(n*i/N-1,n*band,3,8+12*rnd());
      }
    }
    for(let i=0;i<4;i++){
      ctx.save();
      ctx.translate((.12+rnd()*.77)*n,(.17+rnd()*.54)*n);
      ctx.rotate((rnd()-.5)*.2);
      ctx.fillStyle='rgba(200,160,110,.25)';
      ctx.fillRect(-36,-29,72,59);
      ctx.setLineDash([4,4]);
      ctx.strokeStyle='rgba(82,55,20,.46)';
      ctx.strokeRect(-35,-28,70,57);
      ctx.restore();
    }
    ctx.lineWidth=11;ctx.strokeStyle='rgba(101,64,32,.51)';ctx.strokeRect(0,0,n,n);
    if(name==='mainCourse'){
      // Six small flying forms make one flock, each an individual cut of cloth.
      ctx.save();
      ctx.translate(n*.47,n*.48);ctx.scale(.89,1.4);
      const wings=[[-143,-70,.7,-.17],[-40,-113,.79,-.12],[73,-139,.55,.16],[116,-39,.83,.17],[11,33,1.3,-.05],[-105,89,.55,-.3]];
      for(const [x,y,s,a] of wings){
        ctx.save(); ctx.translate(x,y); ctx.scale(s,s*1.18); ctx.rotate(a);
        ctx.fillStyle=s>1?'rgba(150,55,30,.84)':'rgba(33,62,62,.76)';
        ctx.beginPath();ctx.moveTo(-62,-24);
        ctx.bezierCurveTo(-40,-20,-23,-23,0,1);
        ctx.bezierCurveTo(14,-17,33,-21,65,-19);
        ctx.bezierCurveTo(33,-12,13,0,4,14);
        ctx.lineTo(2,24);ctx.lineTo(-3,18);ctx.lineTo(-11,29);
        ctx.lineTo(-7,12);ctx.bezierCurveTo(-20,1,-27,-8,-62,-24);
        ctx.fill();ctx.restore();
      }
      ctx.restore();
    }
    const pixels=ctx.getImageData(0,0,n,n);
    for(let i=0;i<pixels.data.length;i+=4){
      const v=rnd()*15-7.5;
      for(let j=0;j<3;j++) pixels.data[i+j]+=v;
    }
    ctx.putImageData(pixels,0,0);
  });
}

function newCanvas(name, env) {
  const map=clothMap(name);
  const mat=new T.MeshStandardMaterial({map,roughness:.9,side:T.DoubleSide});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.sunWarm=env.uSunColor;
    shader.uniforms.sunVec=env.uSun;
    shader.uniforms.sunTime=env.uDay;
    shader.fragmentShader='uniform vec3 sunWarm, sunVec; uniform float sunTime;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 light=normalize((viewMatrix*vec4(sunVec,0.)).xyz);
      float transmitted=max(dot(-normal,light),0.);
      float edgeGlow=pow(max(dot(normalize(vViewPosition),-light),0.),6.);
      outgoingLight += diffuseColor.rgb*sunWarm*(.31+.56*transmitted+.32*edgeGlow)*sunTime;
      #include <opaque_fragment>
    `);
  };
  return mat;
}

const localUp=V(0,1,0);
class RunningRigging {
  constructor(parent) {
    this.rope=new T.InstancedMesh(new T.CylinderGeometry(1,1,1,5),paint(0x98704b),1100);
    this.rope.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.rope.frustumCulled=false;
    this.cursor=new T.Object3D();
    this.count=0;
    parent.add(this.rope);
  }
  segment(a,b,r) {
    const v=V().subVectors(b,a), h=v.length();
    if(h<.001)return;
    const c=this.cursor;
    c.position.lerpVectors(a,b,.5);
    c.quaternion.setFromUnitVectors(localUp,v.normalize());
    c.scale.set(r,h,r);
    c.updateMatrix();
    this.rope.setMatrixAt(this.count++,c.matrix);
  }
  line(a,b,r=.018,sag=0,steps=1,guide){
    let last=a;
    for(let i=1;i<=steps;i++){
      const next=a.clone().lerp(b,i/steps);
      next.y-=Math.sin(i*Math.PI/steps)*sag;
      if(guide && i<steps)guide(next);
      this.segment(last,next,r);
      last=next;
    }
  }
  finish(){
    this.rope.count=this.count;
    this.count=0;
    this.rope.instanceMatrix.needsUpdate=true;
  }
}

function yardObject(parent,width) {
  const y=group(parent);
  for(const s of [-1,1]){
    const g=new T.CylinderGeometry(.102,.185,width*.54,12);
    const rod=mesh(y,g,0x986336,V(width*.27*s,0,0));
    rod.rotation.z=-Math.PI*.5*s;
    for (let k=0;k<6;k++){
      const tip=k>3;
      const x=s*width*(tip?.465+(k-4)*.05:.076+k*.108);
      const radius= .2-Math.abs(x)/width*.148;
      const band=mesh(y,new T.CylinderGeometry(radius,radius,tip?.21:.097,10),
        tip?0x302820:0x63442c,V(x,0,0));
      band.rotation.z=Math.PI/2;
    }
  }
  return y;
}

function sailSurface(parent,name,env) {
  const sail=mesh(parent,grid(38,22),newCanvas(name,env),V());
  sail.frustumCulled=false;
  sail.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide});
  return sail;
}

function edge(rig, fn, u0,v0,u1,v1,n,radius=.024){
  let p=fn(u0,v0);
  for(let j=1;j<=n;j++){
    const b=fn(lerp(u0,u1,j/n),lerp(v0,v1,j/n));
    rig.segment(p,b,radius);
    p=b;
  }
}

function pennant(parent, post, long, wide, color) {
  const mat=new T.MeshStandardMaterial({color,side:T.DoubleSide, roughness:.89});
  const flag=mesh(parent,grid(16,3),mat,post);
  flag.frustumCulled=false;
  return (air,speed,t)=>{
    const strength=clamp(speed/4,.15,1);
    bend(flag.geometry,(u,v)=>{
      const dist=u*(1.-.22*(1-Math.abs(v*2.-1.))*u**6);
      const curve=.105*Math.sin(u*11.+t*4.5)*u;
      return xyz(Math.sin(air)*long*dist*strength+curve*Math.cos(air),
        Math.cos(air)*long*dist*strength-curve*Math.sin(air),
        wide*(v-.5)-dist*(1.-strength)*.7+Math.sin(u*8.-t*3.)*.097*u);
    });
  };
}


function place([s,f,h]){
  return xyz(s,f,h);
}

function squared(parent,panel,rig,env) {
  const yard=yardObject(parent,panel.head*.954);
  const cloth=sailSurface(parent,panel.name,env);
  const fore=panel.sail==='fore';
  const mastHead=fore?20.11:22.60;
  return ({r,cloth:point,tip},divide)=>{
    const shape=(u,v)=>place(point(u,v));
    yard.position.copy(xyz(0,r.pivot,r.yard));
    yard.rotation.y=r.a;
    const mast=xyz(0,r.mast,r.yard);
    rig.segment(mast,yard.position,.105);
    bend(cloth.geometry,shape);
    if(r.set>.015)edge(rig,shape,0,0,1,0,38);
    function fairlead(p){
      const between=divide(p.x,p.y);
      p.z=fore?Math.min(p.z,-between-.22):Math.max(p.z,-between+.22);
    }
    for(const i of [0,1]){
      edge(rig,shape,i,0,i,1,22);
      const s=i*2-1;
      const end=place(tip(s));
      const clew=shape(i,0);
      rig.line(end,xyz(0,r.mast-.18,r.top?mastHead+.84:r.yard+1.05),.024,.055,6);
      if(r.top) {
        // Upper sheets come to the lower yard with the same mast.
        const half=fore?6.72:7.55;
        const att=xyz(s*r.cos*half,r.pivot+s*r.sin*half,fore?14.49:16.17);
        rig.line(clew,att,.023,.063,18,fairlead);
        rig.line(end,xyz(s*.32,r.mast-.21,r.yard+1.33),.015,.19,6);
      }else{
        const aft=fore?-1.38:-5.36;
        // The turning block on the leech keeps the brace clear when the
        // opposite yard is still on the previous tack.
        const lead=clew.clone().add(xyz(s*.22,fore?.25:-.25,-.16));
        rig.line(end,lead,.022,.14,15,fairlead);
        rig.line(lead,xyz(s*3.16,aft,3.07),.026,.2,6);
        rig.line(clew,xyz(s*3.09,aft+.45,2.79),.026,.078,6);
        rig.line(clew,xyz(s*2.39,fore?8.67:2.74,2.83),.019,.21,6);
      }
    }
    for(let i=0;i<13;i++){
      const p=shape((i+.5)/13,1);
      rig.line(p,p.clone().add(V(0,.28,0)),.023);
    }
    // Reef nettles hang freely from their own eyelets.
    if(r.set>.68 && !r.top){
      for(let k=0;k<13;k++){
        const p=shape(.055+k*.074,.21);
        rig.line(p,p.clone().add(V(.025,-.19-.11*Math.cos(k*9),-.031)),.012);
      }
    }
  };
}

function foreAndAft(parent,name,rig,env) {
  const jib=name==='jib';
  const sail=sailSurface(parent,name,env);
  const boom=jib?null:spar(parent,V(),V(0,1,0),.108,0x925029);
  const gaff=jib?null:spar(parent,V(),V(0,1,0),.085,0xb9793e);
  return points=>{
    const fn=(u,v)=>place(points(u,v));
    const foot=fn(0,0),clew=fn(1,0);
    bend(sail.geometry,fn);
    edge(rig,fn,1,0,1,1,22);
    edge(rig,fn,0,0,1,0,38);
    edge(rig,fn,0,0,0,1,22);
    if(jib){
      rig.line(fn(0,1),xyz(0,9.74,16.16),.019);
      for(const side of [-1,1]){
        const slack=side*clew.x<0;
        rig.line(clew,xyz(side*2.77,3.79,2.72),.025,slack?.39:.066,6);
      }
    }else{
      span(boom,foot,clew);
      span(gaff,fn(0,1),fn(1,1));
      rig.line(foot,xyz(0,-3.,foot.y),.085);
      rig.line(fn(0,1),xyz(0,-3.,fn(0,1).y),.06);
      rig.line(fn(1,1),xyz(0,-3.,16.57),.03,.085,4);
      rig.line(foot.clone().lerp(clew,.65),xyz(0,-3.4,4.53),.024,.27,6);
      const block=foot.clone().lerp(clew,.84);
      for(const side of [-1,1])rig.line(block,xyz(side*2.66,-10.06,3.68),.027,.18,6);
    }
  };
}

export function rigging(parent,sky) {
  const rig=new RunningRigging(parent);
  const yards=plan.map(p=>squared(parent,p,rig,sky.uniforms));
  const jib=foreAndAft(parent,'jib',rig,sky.uniforms);
  const mizzen=foreAndAft(parent,'mizzen',rig,sky.uniforms);
  const ensign=pennant(parent,xyz(0,-3,23.24),3.72,.89,0x9e2c1d);
  const colors=pennant(parent,xyz(0,5.5,22.46),2.56,.57,0xe4ab44);
  const angles={};
  return (c,t,dt)=>{
    if (!c.rig) return;
    for(const name of ['jib','mizzen']){
      const current=angles[name], target=windAngle(c.rig[name]);
      const rate=Math.abs(target-current)>1.25?2.32:8;
      angles[name]=current===undefined?target:lerp(current,target,ease(rate,dt));
    }
    const canvas=cut(c.rig,angles,t);
    yards.forEach((update,i)=>update(canvas.panels[i],canvas.divide));
    jib(canvas.jib);
    mizzen(canvas.mizzen);
    rig.finish();
    const air=(c.awa+180)*rad;
    ensign(air,c.wind,t);
    colors(air,c.wind,t+.4);
  };
}
