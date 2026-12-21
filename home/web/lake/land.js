import {loadPack} from '../built/ground-pack.js';
import * as T from 'three';
import {V,clamp,lerp,rng,tau,smoothstep,texture,mesh,group,box,oval,spar,glint} from './core.js';

export async function survey(){
  const [area, bottom, pack, masonry] = await Promise.all([
    fetch('./assets/lake.json').then(r=>r.json()),
    fetch('./assets/bottom.bin.gz').then(async response=>{
      if(!response.ok || !response.body)throw Error('Lake survey unavailable');
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }),
    loadPack('../built/world-ground/world.ground'),
    fetch('../built/world-ground/world.ground.stone.json').then(r=>r.json()),
  ]);
  const z = new Int16Array(bottom);
  const {width:w,height:h,west,north,step}=area;
  if(z.length!==w*h) throw Error('Incomplete depth survey');
  const bed=new Uint8Array(w*h);
  for(let i=0;i<bed.length;i++) bed[i]=clamp(Math.round(-z[i]*.17),0,255);
  const depth=new T.DataTexture(bed,w,h,T.RedFormat);
  depth.minFilter=depth.magFilter=T.LinearFilter;
  depth.needsUpdate=true;
  const data={x:west,z:-north,dx:step*(w-1),dz:step*(h-1)};
  function get(x,y) {
    const s=clamp((x-west)/step,0,w-1.0001), t=clamp((y+north)/step,0,h-1.0001);
    const i=Math.floor(s), j=Math.floor(t), a=j*w+i;
    return .01*lerp(lerp(z[a],z[a+1],s-i),lerp(z[a+w],z[a+w+1],s-i),t-j);
  }
  const level=pack.header.waters.find(w=>w.name==='the lake').level;
  const {origin}=area;
  const height=(x,z)=>pack.top(x+origin[0],z+origin[1])-level;
  return {data,depth,get,places:area.places,origin,pack,level,height,masonry};
}

const noise=(x,z)=> {
  const i=Math.floor(x), j=Math.floor(z);
  const a=x-i, b=z-j;
  function hash(i,j) {
    let v=Math.imul(i,1597334677)^Math.imul(j,3812015801);
    v = Math.imul(v^(v>>>13),1274126177);
    return ((v^(v>>>16))>>>0)/4294967296;
  }
  return lerp(lerp(hash(i,j),hash(i+1,j),a*a*(3-2*a)),
              lerp(hash(i,j+1),hash(i+1,j+1),a*a*(3-2*a)),b*b*(3-2*b));
};
function hills(x,z) {
  return noise(x,z)*.55 + noise(2.3*x+1.2,2.3*z)*.26 + noise(5.3*x+3,5.3*z)*.13 + noise(13*x+4.8,13*z)*.06;
}
function coloredGeometry(coords, colors, indices) {
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(coords,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
const tint = (color,factor=1)=>new T.Color(color).multiplyScalar(factor);

// These are the same ten-metre corners the world uses to shelter the wind.
// The cover changes the pigment. It never changes a height.
function ground(parent,survey) {
  const {pack,origin:[ox,oz],level}=survey;
  const t=pack.header.tiles[0], n=t.nx*t.nz;
  const bed=new Float32Array(pack.data,t.bed,n), covers=new Uint8Array(pack.data,t.cover,n);
  const wetted=new Uint8Array(pack.data,t.water,n);
  const pos=[],colors=[],indices=[];
  const lakeId=pack.header.waters.findIndex(p=>p.name==='the lake')+1;
  const pigments={rock:0x766f62,grass:0x5d6a38,sand:0xc7b183,dune:0xa9966a,
    paved:0x948875,plough:0x806144,mown:0x8e9d53,water:0x275155};
  for(let j=0;j<t.nz;j++){
    for(let i=0;i<t.nx;i++){
      const k=i+t.nx*j,x=t.x0+i*t.cell-ox,z=t.z0+j*t.cell-oz;
      const w=pack.header.waters[wetted[k]-1],y=w?w.level-level:bed[k]-level;
      const wet=w && w.name==='the lake';
      pos.push(x,wet?bed[k]-level:y,z);
      const patch=hills(x*.007,z*.007);
      const color=tint(pigments[pack.header.covers[covers[k]]]||0x536045);
      if(y>65)color.lerp(tint(0x3d4d3e),clamp((y-65)/130,0,1));
      if(y>155)color.lerp(tint(0x6f767f),clamp((y-155)/146,0,1));
      if(y>285)color.lerp(tint(0xb5bab4),clamp((y-285)/243,0,1)*patch);
      color.multiplyScalar(.66+.55*patch+.22*noise(x*.051,z*.051));
      colors.push(color.r,color.g,color.b);
      if(i && j){
        const k0=k-t.nx-1;
        const a=wetted[k];
        if(a!==lakeId||wetted[k-1]!==a||wetted[k-t.nx]!==a||wetted[k0]!==a){
          indices.push(k0,k-1,k,k,k-t.nx,k0);
        }
      }
    }
  }
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.92,side:T.DoubleSide});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 stoneCoord;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n stoneCoord=position;');
    shader.fragmentShader='varying vec3 stoneCoord;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 p=stoneCoord.xz*.025+stoneCoord.y*vec2(-.023,.026);
      float grain=sin(p.x*1.13+sin(p.y*1.7))*cos(p.y*3.12+.6*sin(p.x*.3));
      float ridge=sin(p.x*7.21+cos(p.y*4.7))*sin(p.y*3.03+p.x*1.17);
      diffuseColor.rgb*=1.+.095*grain+.058*ridge;`);
  };
  mesh(parent,coloredGeometry(pos,colors,indices),material,V(),false);
  for(const s of survey.masonry.stone){
    const outline=s.outline.map(([x,z])=>new T.Vector2(x-ox,oz-z));
    const rock=new T.ExtrudeGeometry(new T.Shape(outline),{depth:s.top-s.foot,bevelEnabled:false});
    rock.rotateX(-Math.PI/2);
    mesh(parent,rock,0x817361,V(0,s.foot-level+.02,0),false);
  }
}

function fir(seed,near){
  const rand=rng(seed), pos=[], colors=[], indices=[];
  const face=(p,q,r,shade,wood=false)=>{
    const i=pos.length/3;
    pos.push(...p,...q,...r);
    const c=wood ? tint(0x55331e) : tint(0x3c5b4c,shade);
    for(let k=0;k<3;k++) colors.push(c.r,c.g,c.b);
    indices.push(i,i+1,i+2);
  };
  for(let i=0;i<5;i++){
    face([.016*Math.cos(i*tau/5),0,.016*Math.sin(i*tau/5)],
      [.016*Math.cos((i+1)*tau/5),0,.016*Math.sin((i+1)*tau/5)],[0,.77,0],1,true);
  }
  const tiers=near?11:4, count=near?15:7;
  for(let j=0;j<tiers;j++){
    const t=j/tiers, bottom=.10+t*.77, span=.188*Math.pow(1.-t,.72);
    const top=Math.min(1.,bottom+(near?.16:.33));
    const points=[];
    for(let k=0;k<count;k++) {
      const a=tau*k/count+j*1.05, r=span*(.71+.51*rand())*(k%2?.73:1.);
      points.push([Math.sin(a)*r,bottom+.075*(rand()-.54),Math.cos(a)*r]);
    }
    for(let k=0;k<count;k++){
      const p=points[k],q=points[(k+1)%count];
      const bright=(.34+.81*rand())*(.6+t*.72);
      face(p,q,[0,top,0],bright);
      if(near) face(p,[p[0]*.92,p[1]-.035,p[2]*.91],[0,top-.065,0],bright*.87);
    }
  }
  return coloredGeometry(pos,colors,indices);
}

function pineNeedles(seed) {
  const rand=rng(seed);
  return texture(512,(ctx,n)=>{
    const trunk=251;
    ctx.fillStyle='#241e19';
    ctx.beginPath();ctx.moveTo(trunk-9,n);ctx.lineTo(trunk+3,12);ctx.lineTo(trunk+10,n);ctx.fill();
    function stroke(x,y,dx,dy,w,c) {
      ctx.strokeStyle=c;ctx.lineWidth=w;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);ctx.stroke();
    }
    for(let j=0;j<135;j++){
      const t=1-j/135;
      const y=t*419+17;
      const reach=195*t**.67*(.59+rand()*.39)+8;
      for(let k of [-1,1]){
        const x=trunk;
        const L=(.43+.71*rand())*reach;
        const s=(.21+.23*rand())*L;
        const dark=rand()<.72?'#243829':'#2f4433';
        stroke(x,y,k*L,s,t*6+2,dark);
        for(let b=0;b<43;b++){
          const u=rand();
          const h=(1-u)*t*.75+.23;
          const dx=k*h*(6+rand()*63);
          const dy=h*(-13+rand()*56);
          const v=rand();
          const color=v<.5?dark:v<.84?'#455d45':'#62775a';
          stroke(x+k*L*u,y+u*s,dx,dy,2.7*h+1.9,color);
          const q=rand();
          stroke(x+k*L*u+dx*q,y+u*s+dy*q,dx*.5,dy-15*h,1.4,color);
        }
      }
    }
  });
}

function trees(parent,survey,height,small) {
  const random=rng(62613);
  const rockPine = mesh(parent,fir(97,true),new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true}),V(152,height(152,-221)-1,-221),false);
  const top=survey.pack.header.breaks.find(b=>b.name==='the Stone')?.height??14;
  rockPine.scale.setScalar(top);
  const cards=[];
  const N=small?57500:98000;
  for(let i=0;i<N;i++){
    const x=random()*3520-1760,z=random()*2370-1180;
    if(Math.hypot(x-150,z+220)<76 || (x>1230 && Math.abs(z)<428) || (z>580 && Math.abs(x)<360)) continue;
    const y=height(x,z);
    if(y<2.5 || y>175 || survey.pack.cover(x+survey.origin[0],z+survey.origin[1])!=='grass')continue;
    const patch=hills(x*.005,z*.005);
    if(patch < .21+random()*.32) continue;
    const h=(.53+random()*.92)*(12+patch*15);
    const shrubs=new T.Object3D();
    shrubs.position.set(x,y-1.47,z);
    shrubs.rotation.set(random()*.07-.035,random()*tau,random()*.09-.045);
    shrubs.scale.set(h*(random()*.19+.36),h,h*.5);
    shrubs.updateMatrix();
    const color=random()<.062?tint(0xe58937,1.45+random()*.61):tint(0xceded3,.62+random()*.75);
    cards.push([shrubs.matrix,color]);
  }
  const geo=new T.PlaneGeometry(1,1);
  geo.translate(0,.5,0);
  const copy=geo.clone().rotateY(Math.PI/2);
  const mat=new T.MeshLambertMaterial({side:T.DoubleSide,map:pineNeedles(211),alphaTest:.39});
  for (const geometry of [geo,copy]){
    const obj=new T.InstancedMesh(geometry,mat,cards.length);
    cards.forEach(([matrix,color],i)=>{obj.setMatrixAt(i,matrix);obj.setColorAt(i,color);});
    obj.computeBoundingSphere();
    parent.add(obj);
  }
}

function cove(parent, height, survey) {
  const [x,z]=survey.places['the Brow cove'];
  const buoy = group(parent,V(x,0,z));
  oval(buoy,V(0,.23,0),V(.64,.54,.64),0xa54b24);
  spar(buoy,V(0,.4,0),V(0,1.49,0),.061,0x372f24);
  oval(buoy,V(0,1.5,0),V(.108,.16,.108),0xfbc676);
  glint(buoy,V(0,1.56,0),1.6,0xffb468,.68);
  let shore=x;
  while(survey.get(shore,z)<0 && shore> -1420) shore-=1;
  const [wharfX,wharfZ]=survey.places['the Wharf'];
  const dock=group(parent,V(wharfX-5.8,0,wharfZ+12));
  dock.rotation.y=Math.PI/2;
  for(let i=0;i<82;i++)box(dock,V(i*.37,.85,0),V(.346,.17,3.72),i%3===0?0x956443:0x784733);
  for(let i=0;i<9;i++){
    for(const side of [-1,1]){
      spar(dock,V(3+i*3.35,-3,side*1.83),V(3+i*3.35,1.58,side*1.83),.155,0x452b21);
    }
  }
  const [cx,cz]=survey.places['the Lock'];
  const cabin=group(parent,V(cx+12,height(cx+12,cz),cz));
  box(cabin,V(0,2,0),V(8,5,10),0x873f2b);
  for(const side of [-1,1]){
    const roof=box(cabin,V(side*2.3,5.3,0),V(5.55,.32,11.3),0x2b3437);
    roof.rotation.z=-side*.43;
    for(const k of [-2.9,0,2.9]){
      box(cabin,V(side*4.03,2.35,k),V(.05,1.52,1.68),new T.MeshBasicMaterial({color:0xffb464}));
      glint(cabin,V(side*4.1,2.35,k),4,0xff9241,.55);
    }
  }
  box(cabin,V(2.,6.,-2.7),V(1.,2.76,1.),0x564939);
  return {buoy,dock:V(shore-3,height(shore-3,z)+2.5,z)};
}

export function landscape(parent,survey,small) {
  const height=survey.height;
  ground(parent,survey);
  trees(parent,survey,height,small);
  const shore=cove(parent,height,survey);
  return {...shore,height};
}
