import { request as fetch } from "../shared/service.js";
import {clamp,delta,lerp} from './core.js';
import {seaAtFix} from './sea-state.js';

// Boat positions are in house metres, X east, Z south, elevation relative to lake level.
// The survey is in lake metres. Older pages have the same origin in their ground pack.
const FALLBACK_ORIGIN=[1100,1000];
const heading=h=>((h%360)+360)%360;
const angle=(a,b,k)=>heading(a+delta(b,a)*k);
const names=['jib','fore','main','mizzen'];
const states=new Set(['full','drawing','pushing','luffing','shivering','aback','furled','stalled','hanging']);
const numeric=(obj,fields)=>fields.every(f=>Number.isFinite(obj?.[f]));
const fixFields=['x','z','up','heading_deg','at_ms','east_m_s','south_m_s','up_m_s','speed_m_s'];

function gear(deck) {
  if(!deck?.rig || !names.every(name=>numeric(deck.rig[name], ['angle','set','drive','side','wind']) &&
      states.has(deck.rig[name].state)))return null;
  const rig={};
  for(const name of names) {
    const r=deck.rig[name];
    rig[name]={set:clamp(r.set,0,1),angle:clamp(r.angle,-90,90),drive:r.drive,side:r.side,
      wind:r.wind,state:r.state};
  }
  return rig;
}

export function reading(data,ms) {
  const things=data?.things;
  if(!Array.isArray(things))return null;
  const item=kind=>things.find(row=>row?.kind===kind)?.state;
  const lake=(item('lake')??item('lake-craft'))?.lake_craft;
  if(!lake?.known || !Array.isArray(lake.craft)||!Number.isFinite(lake.fresh_until_ms))return null;
  const wind=item('wind')?.wind;
  const windKnown=wind?.known && Number.isFinite(wind.speed_kn) &&
    (!wind.observed_at || Math.abs(ms-Date.parse(wind.observed_at))<7200000);
  // With no weather for the house, the wind on the water is the lake's own.
  const blows=windKnown?wind:numeric(lake.wind,['from_deg','speed_kn'])?lake.wind:null;
  const [ox,oz]=Array.isArray(lake.origin)&&lake.origin.length===2&&lake.origin.every(Number.isFinite)
    ?lake.origin:FALLBACK_ORIGIN;
  const craft=[];
  for(const c of lake.craft){
    if(!numeric(c,fixFields)||typeof c.id!=='string'||typeof c.name!=='string')continue;
    const deck=c.deck;
    const rig=gear(deck);
    const current=Number.isFinite(deck?.at_ms) && Math.abs(ms-deck.at_ms)<9000;
    craft.push({
      id:c.id,owner:c.owner,name:c.name,length:c.length_m,span:c.span_m,kind:c.kind,
      x:c.x-ox,y:c.up,z:c.z-oz,vx:c.east_m_s,vy:c.up_m_s,vz:c.south_m_s,
      hdg:c.heading_deg,rate:c.turn_deg_s||0,speed:c.speed_m_s,
      where:c.where,anchored:c.anchored,lamp:c.lamp,at:c.at_ms/1000,
      ...(current?{hands:deck.hands,avatars:deck.avatars,gearAt:deck.at_ms/1000}:{}),
      ...(current && rig && numeric(deck,['heel','helm','awa','wind','from','stw']) ?
       {rig,heel:deck.heel,helm:deck.helm,awa:deck.awa,wind:deck.wind,from:deck.from,stw:deck.stw,
        beam:deck.beam,depth:deck.depth,waves:deck.waves,period:deck.period,air:deck.air,gusts:deck.gusts}:{}),
    });
  }
  return {known:true,open:!!lake.open,until:lake.fresh_until_ms/1000,t:ms/1000,craft,hour:lake.hour,
    wind:blows?blows.speed_kn*.514444:null,bearing:blows?blows.from_deg:null};
}

function easeRig(c,prior,k) {
  const rig={};
  for(const name of names) {
    const to=c.rig[name],from=prior.rig[name],r=rig[name]={...to};
    for(const field of ['angle','set','drive','side'])r[field]=lerp(from[field],to[field],k);
    r.wind=angle(from.wind,to.wind,k);
    if(r.wind>180)r.wind-=360;
  }
  c.rig=rig;
  for(const field of ['heel','helm','wind','stw'])c[field]=lerp(prior[field],c[field],k);
  c.awa=angle(prior.awa,c.awa,k);
  if(c.awa>180)c.awa-=360;
  c.from=angle(prior.from,c.from,k);
}

export class LakeTrack {
  latest=null;
  paths=new Map();
  shown=new Map();
  focus=null;
  sea=null;
  lost=false;
  receive(row,away=false) {
    this.away=away;
    if(away)this.latest=null;
    this.lost=!row;
    if(row)this.latest=row;
  }
  sample(ms,dt) {
    const s=this.latest??{known:false,open:false,craft:[]};
    const now=ms/1000, open=!!s.open&&!this.lost&&now<=s.until;
    const available=new Set(s.craft.map(c=>c.id));
    for(const id of this.shown.keys())if(!open||!available.has(id)){
      this.shown.delete(id);this.paths.delete(id);
    }
    const craft=s.craft.map(c=>{
      if(!open)return {...c,rate:0,lastKnown:true,speed:null,rig:null,hands:null,avatars:null,
        stw:null,wind:null,from:null,depth:null,air:null,gusts:null,waves:null,period:null,heel:0,helm:0};
      const elapsed=Math.max(0,now-c.at);
      const p={...c,x:c.x+c.vx*elapsed,y:c.y+c.vy*elapsed,z:c.z+c.vz*elapsed,
        hdg:heading(c.hdg+c.rate*elapsed),shownAt:now,wind:c.wind??s.wind,from:c.from??s.bearing};
      if(c.gearAt!=null && now-c.gearAt>9){
        Object.assign(p,{rig:null,hands:null,avatars:null,heel:0,helm:0,stw:null,awa:null,
          wind:s.wind,from:s.bearing,depth:null,air:null,gusts:null,waves:null,period:null});
      }
      const last=this.shown.get(c.id);
      const gap=last?now-Math.max(last.shownAt,last.at):Infinity;
      if(last && gap>=0 && gap<2 && c.where===last.where && c.anchored===last.anchored){
        const x=last.x+last.vx*gap,y=last.y+last.vy*gap,z=last.z+last.vz*gap;
        if(Math.hypot(x-p.x,y-p.y,z-p.z)<25){
          const k=1-Math.exp(-dt/.42);
          p.x=lerp(x,p.x,k);p.y=lerp(y,p.y,k);p.z=lerp(z,p.z,k);
          p.hdg=angle(last.hdg+last.rate*gap,p.hdg,k);
          if(p.rig&&last.rig)easeRig(p,last,k);
        }
      }
      this.shown.set(c.id,p);
      const path=this.paths.get(c.id)||[], prev=path.at(-1);
      if(prev&&(now-prev[3]>2||now<prev[3]||Math.hypot(p.x-prev[0],p.z-prev[1])>=25))path.length=0;
      if(!path.length||now-prev[3]>.49)path.push([p.x,p.z,p.speed,now]);
      if(path.length>140)path.shift();
      this.paths.set(c.id,path);
      return p;
    });
    const active=craft.find(c=>c.id===this.focus)??craft.find(c=>c.rig)??craft[0];
    const frame={kind:'live',known:s.known,open,away:this.away,craft,t:now,wind:s.wind,bearing:s.bearing,
      air:active?.air,waves:active?.waves,period:active?.period,gusts:active?.gusts??[],
      trail:this.paths.get(active?.id)??[]};
    if(active?.rig){ frame.air=active.air; frame.wind=active.wind;frame.bearing=active.from; }
    if(open){
      const surface=active?{...frame,craft:[active]}:frame;
      frame.sea=seaAtFix(surface,this.sea);
      this.sea={t:frame.t,sea:frame.sea,craft:surface.craft};
    }else this.sea=null;
    return {frame,active};
  }
}

// Reading is all this does: an order goes out only when somebody gives one at the helm (helm.js).
// Each reading has its own deadline. A fast boat poll cannot cancel the slower sky.
// Hiding, closing or restoring a tab leaves no polling task.
export function follow(track,changed){
  let timer,request,serial=0,skyDue=0,skyRequest;
  function stop(){
    serial++;
    clearTimeout(timer);
    request?.abort();
    skyRequest?.abort();
    skyRequest=null;
    skyDue=0;
  }
  async function readSky(){
    const ctrl=skyRequest=new AbortController();
    const deadline=setTimeout(()=>ctrl.abort(),5000);
    let sun;
    try{
      const r=await fetch('/api/sky',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal});
      if(r.ok)sun=await r.json();
    }catch{}finally{clearTimeout(deadline);}
    if(skyRequest!==ctrl)return;
    skyRequest=null;
    track.sun=numeric(sun,['elevation_deg','azimuth_deg'])?sun:null;
    skyDue=Date.now()+(track.sun?60000:10000);
    if(track.latest)changed();
  }
  async function read(){
    if(document.hidden)return;
    const turn=++serial,ctrl=request=new AbortController();
    const deadline=setTimeout(()=>ctrl.abort(),5000);
    if(!skyRequest && Date.now()>=skyDue)readSky();
    let data=null,away=false;
    try {
      const r=await fetch('/api/things',{credentials:'same-origin',cache:'no-store',
        redirect:'error',headers:{accept:'application/json'},signal:ctrl.signal});
      const snapshot=r.ok?await r.json():null;
      if(snapshot)data=reading(snapshot,Date.now());
      // Nothing to read can mean this person hasn't come in yet, or has gone out after
      // being still for 30 minutes. Reading must never bring them back.
      if(!snapshot || (snapshot.ok && snapshot.things?.length===0)){
        const me=await fetch('/api/me',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal});
        const person=me.ok?await me.json():null;
        away=person?.ok===true && person.where===null;
      }
    }catch{}finally{clearTimeout(deadline);}
    if(turn!==serial)return;
    track.receive(data,away);
    changed();
    timer=setTimeout(read,!data||!data.craft.length?4000:data.craft.some(c=>c.rig)?700:1500);
  }
  const resume=()=>{stop();read();};
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted)resume();});
  read();
  return {stop,refresh:resume};
}
