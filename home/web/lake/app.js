import { request as fetch } from "../shared/service.js";
import * as T from 'three';
import {sailSetting} from './canvas-cut.js';
import {noiseMap,V,clamp} from './core.js';
import {survey,landscape} from './land.js';
import {sky} from './sky.js';
import {water} from './water.js';
import {shipwright,Fleet} from './fleet.js';
import {Lens,views,stations} from './camera.js';
import {Chart} from './chart.js';
import {LakeTrack,follow} from './track.js';
import {Soundscape} from './sound.js';
import {PEOPLE,setCrewColours} from './hands.js';
import {icon,rose,dial} from './indicators.js';
import {helm} from './helm.js';

const $=s=>document.querySelector(s);
const all=s=>[...document.querySelectorAll(s)];
const title=s=>s?s[0].toUpperCase()+s.slice(1):'';
const hdg=h=>String((Math.round(h)%360+360)%360).padStart(3,'0')+'°';
const knots=v=>(v*1.943844).toFixed(1)+' kn';
const params=new URLSearchParams(location.search);
const sound=new Soundscape(), track=new LakeTrack();
track.focus=params.get('follow');
const scene=new T.Scene();
const camera=new T.PerspectiveCamera(34,1,.1,8200);
const canvas=$('#sea');
let lens,light,painting=false,current,active,toastTimer,dirty=true,skyMode='house',boat;
const invalidate=()=>{dirty=true;};

function toast(words){
  clearTimeout(toastTimer);
  $('#toast').textContent=words;
  $('#toast').hidden=false;
  toastTimer=setTimeout(()=>$('#toast').hidden=true,3600);
}
function open(element){
  for(const e of [$('#panel'),$('#hours'),$('#sources'),$('#seats')]){
    e.hidden=e!==element || !e.hidden;
    $('[aria-controls="'+e.id+'"]')?.setAttribute('aria-expanded',String(!e.hidden));
  }
  invalidate();
}
function clean(value){
  document.body.classList.toggle('clean',value);
  if(value)open(null);
}
function cameraView(mode,portrait=false){
  if(!lens || !(Object.hasOwn(views,mode)||Object.hasOwn(stations,mode)))return;
  lens.reset(mode,portrait);
  for(const el of all('#cameras button')){
    el.classList.toggle('chosen',el.dataset.mode===mode);
    el.setAttribute('aria-pressed',String(el.dataset.mode===mode));
  }
  $('#crew').classList.toggle('chosen',!!stations[mode]);
  invalidate();
}
function choose(id){
  track.focus=id;
  open(null);
  cameraView('follow');
}
function lighting(key){
  skyMode=key;
  const live=key==='house'&&!!track.sun;
  if(live)light?.houseSky(track.sun.elevation_deg,track.sun.azimuth_deg);
  else light?.set(key==='house'?'clear':key);
  const label=live?'House sky':key==='house'?'Preview daylight · waiting for the house sky':'Preview lighting · choose House sky to return';
  $('#light').classList.toggle('chosen',!live);
  $('#light').title=label;
  $('#light').setAttribute('aria-label',label);
  $('[data-hour="house"]').textContent=track.sun?'House sky':'House sky · waiting';
  for(const el of all('[data-hour]'))el.classList.toggle('chosen',el.dataset.hour===key);
  invalidate();
}
function boats(frame,c){
  const list=frame.craft;
  const revision=JSON.stringify([frame.open,c?.id,list.map(b=>[b.id,b.name,b.owner])]);
  for(const el of [$('#vessels'),$('#list')]){
    if(el.dataset.revision===revision)continue;
    el.dataset.revision=revision;
    el.replaceChildren();
    if(!list.length){
      const p=document.createElement('p');
      p.textContent=frame.open?'No vessels out':'Waiting for positions';
      el.append(p);
    }
    for(const b of list){
      const button=document.createElement('button');
      button.textContent=b.name+(b.owner?' · '+title(b.owner):'');
      button.classList.toggle('chosen',c?.id===b.id);
      button.onclick=()=>choose(b.id);
      el.append(button);
    }
  }
}
function crew(c){
  const hands=c?.hands;
  const canBoard=!!(c?.rig || hands);
  $('#crew').hidden=!canBoard;
  const signature=JSON.stringify([hands,lens.mode,canBoard]);
  const el=$('#seats');
  if(el.dataset.at!==signature){
    el.dataset.at=signature;
    el.replaceChildren();
    for(const [address,station] of Object.entries(stations)){
      const who=hands?.[address],b=document.createElement('button');
      b.classList.toggle('chosen',lens.mode===address);
      b.style.setProperty('--person','#'+(PEOPLE[who]?.light??0x968f75).toString(16).padStart(6,'0'));
      const person=document.createElement('span'),name=document.createElement('small');
      person.textContent=title(who)||'Open';
      name.textContent=station.label;
      b.append(person,name);
      b.onclick=()=>{cameraView(address,!!who);open(null);};
      el.append(b);
    }
  }
  if(!canBoard)el.hidden=true;
  if(stations[lens.mode]&&!canBoard)cameraView('follow');
  const station=stations[lens.mode],who=title(hands?.[lens.mode]);
  $('#seat').hidden=!station;
  if(station)$('#seat').textContent=(who?who+' · ':'')+station.label+
    (who?(lens.portrait?'   ⇄  Look out':'   ⇄  Watch'):'');
  for(const el of all('#cameras button')){
    el.hidden=!!stations[el.dataset.mode]&&!canBoard;
    if(el.dataset.mode==='wake')el.disabled=!c;
  }
}
function report(frame,c){
  if(frame.away)return ['House lake','You’re outside the house.'];
  if(!frame.known)return ['House lake','Waiting for the lake'];
  if(!frame.open)return [c?'Last reported position':'House lake','Waiting for fresh positions'];
  if(!c)return ['Live','No vessels out on the water'];
  const authority=(c.owner?title(c.owner)+' · ':'')+'Live';
  if(c.where==='air')return [authority,c.vy>.25?'Climbing':c.vy<-.25?'Descending':'In flight'];
  if(c.where!=='water')return [authority,({ground:'On the ground',under:'Under water'})[c.where]||title(c.where)];
  if(c.rig){
    for(const key of ['main','fore','jib','mizzen']){
      const r=c.rig[key];
      if(r.set>.05&&['luffing','shivering','aback','stalled'].includes(r.state))
        return [authority,title(key)+' '+r.state];
    }
  }
  if(c.anchored)return [authority,'At anchor'];
  if(Math.abs(c.rate)>.6)return [authority,c.rate<0?'Turning to port':'Turning to starboard'];
  return [authority,c.speed<.05?'Lying still':'Under way'];
}
function panel(frame,c){
  const rows=[];
  if(c){
    rows.push([c.lastKnown?'Last heading':'Heading',hdg(c.hdg)]);
    if(c.speed!=null)rows.push(['Speed',knots(c.speed)]);
    if(c.where==='air')rows.push(['Above lake level',Math.round(c.y)+' m']);
    if(c.depth!=null)rows.push(['Depth',c.depth.toFixed(1)+' m']);
    if(c.wind!=null)rows.push(['Wind',knots(c.wind)]);
  }
  const dl=document.createElement('dl');
  for(const [label,value] of rows){
    const row=document.createElement('div'),term=document.createElement('dt'),v=document.createElement('dd');
    term.textContent=label;v.textContent=value;row.append(term,v);dl.append(row);
  }
  $('#readings').replaceChildren(dl);
  const sails=$('#sails');sails.replaceChildren();
  for(const [key,r] of Object.entries(c?.rig||{})){
    const row=document.createElement('p');
    for(const value of [title(key),title(r.state),sailSetting(key,r)]){
      const span=document.createElement('span');span.textContent=value;row.append(span);
    }
    sails.append(row);
  }
  $('#detail').textContent=(!frame.open?'Waiting for the house to report a fresh position.':
    c?.rig?'The crew, wheel and canvas follow the lake.':
    c?'The lake is reporting this vessel’s motion.':'Watching for the next launch.')+
    (skyMode!=='house'?' Preview lighting.':!track.sun?' Preview daylight while the house sky is unavailable.':'');
}
function instruments(frame,c){
  $('#name').textContent=c?.name||'The lake';
  $('#arrive').hidden=!frame.away;
  $('#instruments').hidden=!c||!!c.lastKnown;
  if(c&&!c.lastKnown){
    dial($('#compass'),c);
    $('#altitude').hidden=c.where!=='air';
    $('#altitude').textContent=Math.round(c.y)+' m';
    $('#speed').textContent=knots(c.speed);
    $('#hdg').textContent=hdg(c.hdg);
  }
  const [label,words]=report(frame,c);
  if($('#action').textContent!==words||$('#station').textContent!==label){
    $('#station').textContent=label;
    $('#action').textContent=words;
  }
  const light='#'+(PEOPLE[c?.owner]?.light??0xffdda1).toString(16).padStart(6,'0');
  if($('#station').style.getPropertyValue('--light')!==light)$('#station').style.setProperty('--light',light);
  boats(frame,c);
  crew(c);
  boat.update();
  if(!$('#panel').hidden)panel(frame,c);
}
function controls(chart){
  rose($('#rose'));
  boat=helm({$,toast,seen:()=>current??{open:false,craft:[]},follow:choose});
  for(const el of all('[data-icon]'))icon(el,el.dataset.icon);
  for(const [key,name] of Object.entries(views)){
    const b=document.createElement('button');
    b.textContent=name;b.dataset.mode=key;
    b.onclick=()=>cameraView(key);
    $('#cameras').append(b);
  }
  for(const [button,menu] of [['source','sources'],['crew','seats'],['light','hours'],['log','panel']]){
    $('#'+button).onclick=()=>open($('#'+menu));
  }
  $('#close').onclick=()=>open(null);
  $('#seat').onclick=()=>cameraView(lens.mode,!lens.portrait);
  $('#hide').onclick=()=>{toast('Click or press H to bring the instruments back.');clean(true);};
  $('#full').onclick=async()=>{
    try{await (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen());}
    catch{toast('Fullscreen is unavailable in this window.');}
  };
  $('#sound').onclick=async()=>{
    const on=await sound.toggle();
    icon($('#sound'),on?'sound':'mute');
    $('#sound').title=on?'Mute':'Sound on';
    $('#sound').setAttribute('aria-label',$('#sound').title);
    invalidate();
  };
  for(const el of all('[data-hour]'))el.onclick=()=>{lighting(el.dataset.hour);open(null);};
  canvas.addEventListener('click',e=>{
    const bare=document.body.classList.contains('clean');
    open(null);clean(false);
    if(!bare&&lens.mode==='chart')chart.click(e.clientX,e.clientY);
  });
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return;
    if(e.target.closest?.('input,select,textarea')){if(e.key==='Escape')e.target.blur();return;}
    if(boat.key(e))return;
    if(e.key==='Escape'){open(null);clean(false);}
    if(e.key.toLowerCase()==='h')clean(!document.body.classList.contains('clean'));
    const key=({f:'full',m:'sound',c:'crew',l:'log',b:'sail'})[e.key.toLowerCase()];
    if(key&&!$('#'+key).hidden)$('#'+key).click();
  });
  for(const e of ['keydown','pointerdown','pointerup','wheel','dblclick','crew-model','visibilitychange'])
    window.addEventListener(e,invalidate,{passive:true});
  canvas.addEventListener('pointermove',e=>{if(e.buttons)invalidate();});
}
// The first frame never waits for the household. Visitors and offline
// boards get the plain deck. Late colours reach both the crew and the dials.
async function readColours(){
  try{
    const r=await fetch('/api/house',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!r.ok)return;
    const house=await r.json();
    if(!house?.ok || !house.household)return;
    setCrewColours(house.household);
    delete $('#seats').dataset.at;
    invalidate();
  }catch{ /* colours are optional */ }
}
async function boot(){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
  const gl=renderer.getContext(), ext=gl.getExtension('WEBGL_debug_renderer_info');
  const small=/SwiftShader|llvmpipe|software/i.test(ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'') || params.has('lean');
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;
  renderer.outputColorSpace=T.SRGBColorSpace;
  function resize(){
    const w=innerWidth,h=innerHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio,small?1:1.6,Math.sqrt((small?760000:3.5e6)/(w*h))));
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
    invalidate();
  }
  resize();window.addEventListener('resize',resize);
  void readColours();
  const [area,assets]=await Promise.all([survey(),shipwright()]);
  const noise=noiseMap();
  const chart=new Chart($('#chart'),area,choose);
  light=sky(scene,noise,small?1024:2048);
  const shore=landscape(scene,area,small);
  lens=new Lens(canvas,camera,shore);
  const sea=water(scene,area,light,noise,small);
  const fleet=new Fleet(scene,assets,light,area);
  controls(chart);
  lighting('house');
  const initial=params.get('camera');
  cameraView(Object.hasOwn(views,initial)||Object.hasOwn(stations,initial)?initial:'follow',params.has('watch'));
  let previous=0,nextPanel=0,started=false;
  document.addEventListener('visibilitychange',()=>{
    if(current&&sound.active)sound.update(active,lens.mode,current);
  });
  function draw(ms){
    requestAnimationFrame(draw);
    if(document.hidden || ms<=previous || (!dirty && !active && ms-previous<80))return;
    const dt=clamp((ms-previous)/1000,.001,.25);
    previous=ms;
    const sample=track.sample(Date.now(),dt);
    if(active?.id!==sample.active?.id)lens.snap=true;
    active=sample.active;current=sample.frame;
    const t=current.sea?.elapsed??0;
    if(dirty||ms>=nextPanel){
      dirty=false;
      instruments(current,active);
      sound.update(active,lens.mode,current);
      nextPanel=ms+170;
    }
    fleet.update(current,t,dt,camera.position,lens.portrait?null:lens.mode,active?.id);
    const parent=fleet.vessels.get(active?.id)?.parent;
    const dist=lens.update(active,parent,t,dt);
    const target=parent?.position||lens.at;
    light.update(V(target.x,target.y+7,target.z),t,dist);
    shore.buoy.position.y=.072*Math.sin(t*2.3);
    shore.buoy.rotation.x=Math.sin(t*1.5)*.052;
    sea.update(renderer,camera,current,active,dist,lens.mode==='chart');
    renderer.render(scene,camera);
    chart.render(camera,current,lens.mode,active,track.paths);
    if(!started){
      started=true;
      $('#loading').style.opacity=0;
      setTimeout(()=>$('#loading').hidden=true,700);
    }
  }
  const observer=follow(track,()=>{
    if(skyMode==='house')lighting('house');
    else $('[data-hour="house"]').textContent=track.sun?'House sky':'House sky · waiting';
    invalidate();
    if(!painting){painting=true;requestAnimationFrame(draw);}
  });
  // Same front door as Built, only on an explicit choice. No chat, travel,
  // boarding or silent renewals to keep an absent observer present.
  const arrive=$('#arrive');
  arrive.onclick=async()=>{
    if(!track.away||arrive.disabled)return;
    arrive.disabled=true;
    try{
      const r=await fetch('/api/come-in',{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(8000)});
      if(!r.ok||!(await r.json())?.where?.at)throw Error();
    }catch{
      toast('Couldn’t confirm your arrival. Checking with the house again.');
    }finally{
      observer.refresh();
      arrive.disabled=false;
    }
  };
}
boot().catch(e=>{
  console.error(e);
  $('#loading').classList.add('failed');
  $('#status').textContent='The lake needs a working WebGL 2 view and its local assets.';
});
