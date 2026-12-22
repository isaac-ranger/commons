import {deckCrew} from './deck-crew.js';
import * as T from '../built/vendor/three.module.min.js';
import { V, xyz, group, mesh, oval, spar, span, glint, paint, rad, clamp, ease, texture } from './core.js';

// A household names colours. Oilskins, lamps and embroidered badges use
// those words on deck. The boat alone says who holds each station.
const cloth={
  'indigo':{tone:0x37416a,light:0xafa2ff,
    mark:'M9 33Q25 16 49 34T91 31 M9 48Q25 31 49 49T91 46 M9 63Q25 46 49 64T91 61'},
  'amber':{tone:0xbf7026,light:0xffca65,
    mark:'M17 73Q13 57 46 58Q86 52 84 73Z M27 52Q22 37 58 34Q79 34 74 51Z M44 29Q34 18 52 12Q67 16 62 27Z'},
  'soft rose':{tone:0x933a3a,light:0xff7660,
    mark:'M9 39Q32 37 48 51Q63 30 91 32Q66 40 51 61L47 74L42 65L33 69L38 58Q27 47 9 39Z'},
  'green':{tone:0x365840,light:0x9ed68b,
    mark:'M50 8L31 33L40 34L22 53H34L15 73H85L66 53H78L60 34L69 33Z M50 73V87'},
  'teal':{tone:0x256669,light:0x61e5d9,
    mark:'M30 79L40 39H60L70 79Z M39 37V19H61V37 M34 19L50 8L66 19Z M33 28L7 21M67 28L93 21M33 31L9 37M67 31L92 37'},
  'gold':{tone:0x885333,light:0xffe9a1,
    mark:'M24 83Q16 43 37 29L72 11Q80 51 69 62T24 83Z M19 90Q48 45 62 31M39 62L38 42M51 50L67 44'},
};

export const PEOPLE=Object.create(null);
export function setCrewColours(household){
  for(const name of Object.keys(PEOPLE))delete PEOPLE[name];
  for(const [name,c] of Object.entries(household?.colours??{})){
    const word=typeof c?.word==='string'?c.word.trim().toLowerCase():'';
    if(Object.hasOwn(cloth,word))PEOPLE[name]=cloth[word];
    else if(typeof c?.hex==='string'&&/^#[0-9a-f]{6}$/i.test(c.hex)){
      const light=parseInt(c.hex.slice(1),16);
      PEOPLE[name]={tone:light,light,mark:cloth.gold.mark};
    }
  }
}

const positions={
  helm: [0,2.31,7.62,0],
  navigator:[1.32,1.93,5.89,-.09],
  fore_sheets:[2.17,1.89,-3.96,-1.29],
  spanker:[-2.51,2.71,9.43,-2.68],
  main_braces:[-2.05,1.9,4.56,1.43],
  lookout:[-.52,20.29,-5.54,-.38],
};

// From the moving gear, through a turning block, through both hands to the pins.
const leads={
  fore_sheets:[2.77,3.79,2.72],
  main_braces:[-3.16,-5.36,3.07],
  spanker:[-2.66,-10.06,3.68]
};
function badge(parent,mark) {
  const map=texture(128,ctx=>{
    ctx.scale(1.28,1.28);
    ctx.lineJoin='round';
    ctx.lineCap='round';
    ctx.strokeStyle='#ffeac1';ctx.lineWidth=4.4;
    ctx.stroke(new Path2D(mark));
    ctx.lineWidth=2.3;ctx.setLineDash([3,4]);
    ctx.beginPath();ctx.arc(50,50,47,0,Math.PI*2);ctx.stroke();
  });
  const material=new T.MeshBasicMaterial({map,color:0xffe4b7,transparent:true,opacity:.8,depthWrite:false});
  const patch=mesh(parent,new T.PlaneGeometry(.194,.194),material,V(0,.36,.193),false);
  patch.rotation.x=.104;
}

function haul(parent,person,station,gloves) {
  if(!leads[station])return null;
  const pole=xyz(...leads[station]);
  const hemp=paint(0xbd945b,.91);
  const brass=paint(0xeba84c,.39,.45);
  const p=person.position;
  const pin=V(p.x,p.y+.08,p.z+.35);
  oval(parent,pole,V(.095,.115,.07),0x623920);
  oval(parent,pole.clone().add(V(0,.034,.02)),V(.101,.044,.072),brass);
  const links=Array.from({length:4},()=>spar(parent,V(),V(0,1,0),.019,hemp));
  const joint=V(), a=V(), b=V();
  return ()=>{
    person.updateMatrix();
    person.updateWorldMatrix(true,true);
    parent.worldToLocal(gloves[0].getWorldPosition(a));
    parent.worldToLocal(gloves[1].getWorldPosition(b));
    joint.lerpVectors(b,pin,.38);
    joint.y-=.28;
    span(links[0],pole,a);
    span(links[1],a,b);
    span(links[2],b,joint);
    span(links[3],joint,pin);
  };
}

function body(parent,station,name){
  const [x,y,z,yaw]=positions[station];
  const person=group(parent,V(x,y,z));
  person.rotation.y=yaw;
  const {tone,light,mark}=PEOPLE[name]??cloth.gold;
  const coat=paint(new T.Color(tone).multiplyScalar(1.30).getHex(),.82);
  const oilskin=paint(new T.Color(tone).multiplyScalar(.84).getHex(),.62);
  const boots=paint(0x32291f,.72);
  const brass=paint(0xbf9b5c,.37,.48);
  const cap=paint(0x292c29,.86);
  const trunk=group(person,V(0,.87,0));
  const head=group(trunk,V(0,.63,-.035));
  mesh(trunk,new T.CylinderGeometry(.247,.19,.40,12),coat,V(0,.35,0)).scale.z=.77;
  mesh(trunk,new T.CylinderGeometry(.196,.275,.41,14),coat,V(0,.00,0)).scale.z=.82;
  oval(trunk,V(0,.521,0),V(.29,.13,.208),oilskin);
  oval(trunk,V(0,.55,.075),V(.244,.125,.166),coat);
  badge(trunk,mark);
  mesh(trunk,new T.CylinderGeometry(.201,.22,.077,12),boots,V(0,.166,0)).scale.z=.81;
  for(let j=0;j<3;j++) oval(trunk,V(0,.26+j*.091,-.176),V(.016,.016,.01),brass);
  oval(head,V(0,.10,0),V(.143,.172,.143),cap);
  oval(head,V(0,.115,-.112),V(.122,.118,.092),0xeec3a2);
  oval(head,V(0,.128,.041),V(.166,.178,.159),oilskin);
  oval(head,V(0,.19,-.023),V(.226,.032,.229),oilskin);
  mesh(head,new T.CylinderGeometry(.144,.181,.104,32),coat,V(0,.25,0));
  mesh(head,new T.CylinderGeometry(.173,.182,.031,32),boots,V(0,.226,0));
  oval(head,V(0,.29,0),V(.151,.042,.152),coat);
  mesh(head,new T.CylinderGeometry(.15,.176,.115,24),coat,V(0,-.005,.026));
  if(station==='lookout') {
    for(const [start,end,radius,mat] of [[-.21,-.33,.037,boots],[-.33,-.53,.046,brass],[-.53,-.71,.059,boots],[-.71,-.76,.064,brass]]){
      spar(head,V(0,.137,start),V(0,.137,end),radius,mat);
    }
  }
  const token=new T.MeshStandardMaterial({color:light,emissive:light,emissiveIntensity:1.33});
  oval(trunk,V(.148,.455,-.174),V(.052,.057,.039),brass);
  oval(trunk,V(.148,.455,-.20),V(.04,.044,.03),token);
  glint(trunk,V(.148,.455,-.24),.53,light,.63);
  const arms=[];
  for(const s of [-1,1]){
    const ankle=V(.173*s,.15,s*.122);
    const knee=V(.14*s,.527,.044*s-.065);
    const hips=V(.119*s,.86,0);
    spar(person,hips,knee,.114,0x293033);
    spar(person,knee,ankle,.09,cap);
    spar(person,ankle,V(ankle.x,.384,ankle.z),.105,boots);
    oval(person,V(ankle.x,.085,ankle.z-.055),V(.112,.102,.182),boots);
    const elbow=oval(trunk,V(),V(.093,.098,.094),oilskin);
    const upper=spar(trunk,V(),V(0,.32,0),.10,coat);
    const lower=spar(trunk,V(),V(0,.29,0),.079,oilskin);
    const hand=oval(trunk,V(),V(.066,.07,.092),boots);
    arms.push({s,upper,elbow,lower,hand});
  }
  let working=0;
  const pullLine=haul(parent,person,station,arms.map(a=>a.hand));
  const phase=x*2+z;
  return (c,t,dt,motion)=>{
    working+=(motion-working)*ease(4,dt);
    trunk.rotation.x=-.055-.11*working*Math.sin(t*3.4+phase)-(station==='navigator'?.13:0);
    trunk.rotation.z=(c.heel||0)*rad*.59+Math.sin(t*1.45+phase)*.023;
    head.rotation.y=(station==='lookout'?.94:.23)*Math.sin(t*.38+phase);
    head.rotation.x=station==='navigator'?-.32:station==='lookout'?.038:.045+.1*Math.cos(t*.78+phase);
    for(const {s,elbow,upper,lower,hand} of arms){
      const pull=working*Math.sin(t*4.4+s*1.48);
      const shoulder=V(.218*s,.493,0);
      const aim=V(.16*s,.20+pull*.14,-.39-working*.095);
      if(station==='helm'){
        const theta=s*1.02+(c.helm||0)*.5;
        aim.set(.55*Math.sin(theta),-.26+.62*Math.cos(theta),-.614);
      }else if(station==='lookout'){
        aim.set(.16*s,.74,-.295);
      }else if(station==='navigator'){
        aim.set(.226*s+.09*Math.sin(t*.66),.298,-.412);
      }else{
        aim.x+=s*.039;
        aim.y+=.06+s*.084+.05*Math.sin(t*.79);
        aim.z+=s*.065;
      }
      const joint=shoulder.clone().lerp(aim,.5);
      joint.x+=s*.071;
      joint.y-=.138-.075*working;
      joint.z+=.067+pull*.047;
      span(upper,shoulder,joint);
      span(lower,joint,aim);
      hand.position.copy(aim);
      elbow.position.copy(joint);
    }
    pullLine?.();
  };
}


export function crew(parent) {
  return deckCrew(parent,PEOPLE,(holder,station,name)=>{
    const update=body(holder,station,name);
    return (c,t,dt,work,eye,first)=>{
      holder.visible=first!==station;
      update(c,t,dt,work);
    };
  });
}
