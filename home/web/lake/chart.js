import {rad,V,tau} from './core.js';

const labels=[
  ['the Brow cove',-1,-1],['the Stone',1,-1],['the Shallows',-1,-1],
  ['the Inflow',1,1],['the Strand',-1,-1],['the Weir',1,1],
  ['the Reach',-1,-1],['the Wharf',-1,1],['the Flight',-1,-1],
  ['the Long Field',1,1],['the Lock',1,1],['the summit pound',-1,-1]
];

const feature = name=>name.replace(/^the /,'');
const path=(ctx,pts)=>{
  ctx.beginPath();
  pts.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
  ctx.stroke();
};

export class Chart {
  constructor(el,area,onSelect) {
    this.el=el;
    this.ctx=el.getContext('2d');
    this.places=area.places;
    this.targets=[];
    this.onSelect=onSelect;
  }
  click(x,y) {
    const hit=this.targets.find(b=>x>=b.x0 && x<=b.x1 && y>=b.y0 && y<=b.y1);
    if(hit)this.onSelect(hit.id);
  }
  resize(){
    const w=innerWidth,h=innerHeight;
    if(w===this.width && h===this.height)return;
    this.width=w;this.height=h;
    const d=Math.min(2,devicePixelRatio);
    this.el.width=w*d;
    this.el.height=h*d;
    this.ctx.setTransform(d,0,0,d,0,0);
  }
  render(camera, data, mode, selected, paths) {
    this.targets=[];
    const active=mode==='chart';
    this.el.hidden=!active;
    if(!active)return;
    this.resize();
    const W=this.width,H=this.height, ctx=this.ctx;
    const small=W<690;
    const toScreen=(x,z,h=0)=>{
      const p=V(x,h,z).project(camera);
      return [(1+p.x)*W/2,(1-p.y)*H/2];
    };
    ctx.clearRect(0,0,W,H);
    ctx.save();
    ctx.textBaseline='middle';
    const used=[];
    function occupies(x0,y0,x1,y1) {
      return used.some(([a,b,c,d])=>x1>a && x0<c && y1>b && y0<d);
    }
    // Plot in the same coordinate frame used by the camera and the water.
    for(const c of data.craft) {
      const [x,y]=toScreen(c.x,c.z,c.y);
      const track=paths.get(c.id)||data.trail||[];
      const current=selected?.id===c.id;
      ctx.lineJoin='round';
      ctx.lineWidth=current?1.9:1.3;
      ctx.strokeStyle=current?'#ffdf96':'#e3ebe7';
      ctx.shadowBlur=4; ctx.shadowColor='#032229';
      ctx.setLineDash([5,4]);
      path(ctx,track.map(p=>toScreen(p[0],p[1])));
      ctx.setLineDash([]);
      if(c.y>2){
        ctx.strokeStyle='#fff8dbbd';
        path(ctx,[[x,y],toScreen(c.x,c.z)]);
      }
      ctx.save();ctx.translate(x,y);
      ctx.rotate(c.hdg*rad);
      ctx.fillStyle=current?'#ffd778':'#fff1d7';
      ctx.strokeStyle='#153e3c';ctx.lineWidth=1.3;
      ctx.beginPath();ctx.moveTo(0,-13);ctx.lineTo(7,8);ctx.lineTo(0,5);ctx.lineTo(-7,8);ctx.closePath();
      ctx.fill();ctx.stroke();ctx.restore();
      let tx=x+17,ty=y;
      const name=c.name+(c.owner?'  ·  '+c.owner[0].toUpperCase()+c.owner.slice(1):'');
      ctx.font='600 '+(small?11:13)+'px sans-serif';
      const width=ctx.measureText(name).width+20;
      if(tx+width>W-12)tx=x-17-width;
      for(let i=0;i<7 && occupies(tx,ty-14,tx+width,ty+14);i++)ty+=29;
      ctx.fillStyle='#072129db';ctx.beginPath();
      ctx.roundRect(tx,ty-13,width,26,6);ctx.fill();
      ctx.fillStyle=current?'#ffe4a9':'#fbfaf4';
      ctx.textAlign='left';ctx.fillText(name,tx+10,ty);
      used.push([tx-9,ty-18,tx+width+10,ty+18]);
      this.targets.push({id:c.id,x0:Math.min(x-15,tx),x1:Math.max(x+15,tx+width),y0:Math.min(y,ty)-15,y1:Math.max(y,ty)+15});
    }
    for (const [name,side,above] of labels) {
      const [x,y]=toScreen(...this.places[name]);
      if(x<6||y<8||x>W-6||y>H-10)continue;
      const text=feature(name);
      ctx.font='italic '+(small?12:15)+'px Fraunces,serif';
      const width=ctx.measureText(text).width;
      const dx=side<0 && x-width>14 ? -width-9 : x+width+18>W?-width-9:9;
      const dy=above*10;
      if(y+dy<83 || y+dy>H-111 || occupies(x+dx-4,y+dy-10,x+dx+width+6,y+dy+10)) continue;
      ctx.fillStyle='#fff2c9';ctx.strokeStyle='#062c36a6';
      ctx.lineWidth=1.15;
      ctx.beginPath();ctx.arc(x,y,2.6,0,tau);ctx.fill();ctx.stroke();
      ctx.textAlign='left';
      ctx.shadowColor='#092b33'; ctx.shadowBlur=5;
      ctx.lineWidth=2.6;ctx.strokeText(text,x+dx,y+dy);
      ctx.fillText(text,x+dx,y+dy);
      used.push([x+dx-5,y+dy-12,x+dx+width+5,y+dy+12]);
    }
    if(!small) {
      const [x0]=toScreen(0,0);
      const [x1]=toScreen(100,0);
      const length=x1-x0;
      const scale=length>120?50:length<38?200:100;
      const sx=W*.5-length*scale/200,sy=H-118;
      ctx.strokeStyle='#ffefcbba';ctx.lineWidth=1.1;
      const end=sx+length*scale/100;
      path(ctx,[[sx,sy-4],[sx,sy],[end,sy],[end,sy-4]]);
      ctx.fillStyle='#fff7df';ctx.font='11px sans-serif';ctx.textAlign='center';
      ctx.fillText(scale+' m', W*.5,sy-11);
    }
    ctx.restore();
  }
}
