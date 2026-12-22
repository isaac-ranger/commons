import {ride} from './sea-state.js';
import * as T from 'three';
import { GLTFLoader } from '../built/vendor/loaders/GLTFLoader.js';
import { V, xyz, group, rad, mesh, clamp, box, oval, spar, glint, ease, paint, wheelHub } from './core.js';
import {rigging} from './rig.js';
import {crew,PEOPLE} from './hands.js';
import {smallCraft} from '../shared/small-craft.js';
import {table} from './table.js';

const loader=new GLTFLoader();
const modelCache=new Map();

async function model(file){
  if(!modelCache.has(file)) modelCache.set(file,loader.loadAsync('../built/craft/'+file).then(asset=>asset.scene));
  return (await modelCache.get(file)).clone();
}

export async function shipwright(){
  const [brig,manifest]=await Promise.all([model('all-hands.glb'),fetch('../built/craft/craft.json').then(r=>r.json())]);
  const boards=new Set(['deck','deck2','deck3','hull','plank','green','oak','cap','cedar','spar','teak','whale']);
  brig.traverse(o=>{
    if(!o.isMesh)return;
    o.castShadow=true;
    o.receiveShadow=true;
    const m=o.material;
    m.side=T.DoubleSide;
    if(boards.has(m.name)){
      const vertical=m.name==='spar';
      const hull=['hull','plank','green','whale'].includes(m.name);
      m.onBeforeCompile=shader=>{
        shader.vertexShader='varying vec3 grainCoord;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          grainCoord=position;
        `);
        shader.fragmentShader='varying vec3 grainCoord;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          vec3 p=grainCoord;
          float coord=${vertical?'p.x+p.z*.18':hull?'p.y+p.x*.04':'p.x'};
          float ran=${vertical?'p.y':'p.z'};
          float arc=coord*73.+sin(ran*1.31+sin(coord*4.8))*.67+.83*sin(ran*3.+coord*9.02);
          float grain=sin(arc)*.40+sin(arc*3.2+ran)*.32+sin(arc*.48)*.25;
          float wear=sin(coord*14.6+ran*.82+sin(coord*4.8+ran*1.17)*.23);
          float detail=1.-smoothstep(.06,.3,fwidth(coord));
          diffuseColor.rgb*=1.+(.079*grain+.08*wear)*detail;
          ${m.name.startsWith('deck')?`
          float board=p.x*18./3.5;
          float seam=abs(fract(board+.5)-.5);
          float join=abs(fract((p.z+mod(floor(board),3.)*1.59)/4.77+.5)-.5);
          diffuseColor.rgb*=1.-(1.-smoothstep(.001,.009,min(seam*.19,join*4.6)))*.59*detail;
          `:''}
          ${hull?`diffuseColor.rgb*=mix(.43,1.,smoothstep(.04,.74,p.y));`:''}
        `);
      };
      m.customProgramCacheKey=()=>m.name;
    }
  });
  return {brig,manifest:manifest.craft};
}

function wheel(parent) {
  const {z,y,radius}=wheelHub;
  // Continue the shipwright's brass axle to the rim, clear of the raised deck.
  spar(parent,V(0,y,6.87),V(0,y,z+.045),.134,paint(0xd3a254,.44,.52));
  const wheel=group(parent,V(0,y,z));
  for(const [r,w,col] of [[radius,.07,0x74401f],[.715,.018,0xd4ac5d],[.16,.045,0xcd9346]]){
    mesh(wheel,new T.TorusGeometry(r,w,8,40),col,V());
  }
  for(let i=0;i<10;i++){
    const x=Math.cos(i*Math.PI/5),y=Math.sin(i*Math.PI/5);
    spar(wheel,V(x*.06,y*.06,0),V(x*.76,y*.76,0),.026,0x84411d);
    spar(wheel,V(x*.59,y*.59,0),V(x*.735,y*.735,0),.047,0xe1a24b);
    oval(wheel,V(x*.79,y*.79,0),V(.055,.055,.05),0x874a23);
  }
  return wheel;
}

function sternName(parent,name) {
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=144;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#ffda85';ctx.font='bold 86px Georgia, serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const words=[...name.toUpperCase()].join(' ');
  ctx.font=`bold ${Math.min(86,86*960/ctx.measureText(words).width)}px Georgia, serif`;
  ctx.fillText(words,512,77);
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  mesh(parent,new T.PlaneGeometry(3.52,.54),
    new T.MeshStandardMaterial({map,transparent:true,depthWrite:false,roughness:.52}),xyz(0,-12.31,1.107),false);
}

function detailed(parent,assets,sky,survey,name){
  parent.add(assets.brig.clone());
  const rig=group(parent);
  const rigUpdate=rigging(rig,sky);
  const steering=wheel(parent);
  const hands=crew(parent);
  const drawTrack=table(parent,survey);
  sternName(parent,name);
  const lights=[];
  for(const [s,f,h] of [[-2.04,-11.94,4.02],[2.04,-11.94,4.02],[0,12.55,3.66]]){
    const p=xyz(s,f,h);
    const lamp=new T.PointLight(0xff9635,3.5,5);
    lamp.position.copy(p);
    parent.add(lamp);
    lights.push([lamp,glint(parent,p,1.83,0xff993b)]);
  }
  const update=(state,t,dt,trail,eye,firstPerson)=>{
    rig.visible=!!state.rig;
    if(state.rig)rigUpdate(state,t,dt);
    steering.rotation.z=(state.helm||0)*3.36;
    drawTrack(state,t,trail);
    const night=1-sky.uniforms.uDay.value;
    hands(state,t,dt,eye,firstPerson,night);
    for(const [lamp,flare] of lights){
      lamp.intensity=2+night*14;
      flare.material.opacity=.34+night*.59;
    }
  };
  update.dispose=hands.dispose;
  return update;
}

function simple(parent,c,assets){
  const key=c.name.toLowerCase().trim().replace(/\s+/g,'-');
  const spec=assets.manifest[key];
  const boat=smallCraft(T,c,'#'+(PEOPLE[c.owner]?.light??0xffdda1).toString(16).padStart(6,'0'));
  parent.add(boat.root);
  if(spec) {
    model(spec.glb).then(m=>{
      if(!parent.parent)return;
      boat.root.visible=false;
      m.position.y=-spec.draft_m;
      m.rotation.y=Math.PI;
      m.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
      parent.add(m);
    }).catch(()=>{boat.root.visible=true;});
  }
  return (state,t,dt)=>{
    if(boat.root.visible)boat.pose({hdg:state.hdg,from:state.from,wind:state.wind,speed:state.speed,climb:state.vy,lamp:state.lamp},dt);
  };
}

// A ship with stations and these four sails is drawn whole: her canvas, wheel and crew follow the lake.
const rigged=c=>!!(c.rig||c.hands)||c.name.toLowerCase()==='all hands'||(c.kind==='sailing boat'&&c.length>=20);

export class Fleet {
  constructor(scene,assets,sky,survey) {
    this.scene=scene; this.assets=assets; this.sky=sky; this.survey=survey;
    this.vessels=new Map();
  }
  update(frame,t,dt,eye,firstPerson,activeId) {
    const ids=new Set(frame.craft.map(c=>c.id));
    for(const [id,view] of this.vessels)if(!ids.has(id)){
      view.update?.dispose?.();
      this.scene.remove(view.parent);
      this.vessels.delete(id);
    }
    for(const c of frame.craft){
      let view=this.vessels.get(c.id);
      if(view&&!view.ship&&rigged(c)){this.scene.remove(view.parent);this.vessels.delete(c.id);view=null;}
      if(!view) {
        const parent=group(this.scene);
        parent.name=c.name;
        const ship=rigged(c);
        const update=ship ? detailed(parent,this.assets,this.sky,this.survey,c.name) : simple(parent,c,this.assets);
        view={parent,update,ship,heel:(c.heel||0),roll:0};
        this.vessels.set(c.id,view);
      }
      const {heave,pitch,roll}=ride(frame,c,t);
      const {parent}=view;
      parent.position.set(c.x,c.y+heave,c.z);
      view.heel=lerpAngle(view.heel,c.heel||0,dt);
      const bank=c.where==='capsized'?1.46:-view.heel*rad;
      parent.rotation.set(pitch,-c.hdg*rad,bank+roll,'YXZ');
      if(view.update)view.update(c,t,dt,frame.trail,eye,c.id===activeId?firstPerson:null);
      parent.updateMatrixWorld();
    }
  }
}
function lerpAngle(from,to,dt) {return from+(to-from)*ease(5.5,dt);}
