import * as T from 'three';
import {V, xyz, rad, mesh, oval, spar} from './core.js';

// A hand-inked copy of the sounding survey on the navigator's desk.
// The route is drawn on top of the dry chart. It moves with the ship.
export function table(parent,survey) {
  const w=1024, h=620;
  function xy(x,z) {return [w*.47+x*.328,h*.535+z*.329];}
  const paper=document.createElement('canvas');
  paper.width=w; paper.height=h;
  const ink=paper.getContext('2d');
  ink.fillStyle='#dbbc82';
  ink.fillRect(0,0,w,h);
  for(let i=0;i<w;i+=2){
    for(let j=0;j<h;j+=2){
      const v=survey.get((i-w*.47)/.328,(j-h*.535)/.329);
      if(v<0)ink.fillStyle=v< -9?'#97abb0':v< -5?'#b2c4bc':v< -2?'#c0c7ae':'#cfc6a1';
      else ink.fillStyle=v<2.3?'#976d47':v>19?'#b78f58':'#dabe86';
      ink.fillRect(i,j,2,2);
    }
  }
  ink.strokeStyle='#67442d';ink.lineWidth=3;
  ink.strokeRect(13,13,w-26,h-26);
  ink.lineWidth=.85;ink.strokeRect(18,18,w-36,h-36);
  ink.strokeStyle='#4338305a';
  for(let i=-12;i<=12;i++){
    ink.beginPath();ink.moveTo(xy(i*200,0)[0],20);ink.lineTo(xy(i*200,0)[0],h-20);ink.stroke();
    ink.beginPath();ink.moveTo(20,xy(0,i*200)[1]);ink.lineTo(w-20,xy(0,i*200)[1]);ink.stroke();
  }
  ink.fillStyle='#493726';ink.font='italic bold 21px Georgia,serif';
  ink.fillText('Brow   ÷   Soundings',42,57);
  ink.font='italic 15px Georgia,serif';
  for(const key of ['the Stone','the Shallows','the Brow cove','the Flight','the Inflow','the Weir','the Wharf','the Reach']){
    const [x,z]=survey.places[key], [u,v]=xy(x,z);
    ink.beginPath();ink.arc(u,v,3.1,0,Math.PI*2);ink.fill();
    ink.fillText(key,u+6,v-8);
  }
  ink.save();
  ink.translate(899,97);
  ink.strokeStyle='#523321';ink.lineWidth=2;
  ink.beginPath();ink.arc(0,0,44,0,Math.PI*2);ink.stroke();
  for(let j=0;j<8;j++){
    ink.rotate(Math.PI*.25);
    ink.beginPath();ink.moveTo(-6,0);ink.lineTo(0,j%2?-56:-33);
    ink.lineTo(6,0);ink.lineTo(0,0);ink.stroke();
  }
  ink.restore();
  const live=document.createElement('canvas');live.width=w;live.height=h;
  const map=new T.CanvasTexture(live);
  map.anisotropy=6;map.colorSpace=T.SRGBColorSpace;
  const ctx=live.getContext('2d');
  const chart=mesh(parent,new T.PlaneGeometry(1.166,.708),new T.MeshStandardMaterial({
    map,emissiveMap:map,emissive:0x413116,roughness:1
  }),xyz(1.25,-5.,3.099),false);
  chart.rotation.x=-Math.PI*.5;
  const brass=0xc78a41;
  const hinge=xyz(1.682,-5.176,3.117);
  for(const dx of [-.18,-.08]){
    spar(parent,hinge,xyz(1.682+dx,-4.994,3.106),.006,brass);
  }
  oval(parent,hinge,V(.016,.007,.016),brass);
  let last=-1e9;
  return (craft,t,trail)=>{
    if(Math.abs(t-last)<.75)return;
    last=t;
    ctx.drawImage(paper,0,0);
    ctx.lineWidth=3;
    ctx.strokeStyle='#7b291d';
    ctx.beginPath();
    for(const p of trail||[])ctx.lineTo(...xy(p[0],p[1]));
    ctx.stroke();
    ctx.save();ctx.translate(...xy(craft.x,craft.z));ctx.rotate(craft.hdg*rad);
    ctx.fillStyle='#972f14';
    ctx.beginPath();ctx.moveTo(0,-13);ctx.lineTo(6,9);ctx.lineTo(0,5);ctx.lineTo(-6,9);
    ctx.fill();ctx.restore();
    map.needsUpdate=true;
  };
}
