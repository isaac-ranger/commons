import * as T from 'three';
import {V,xyz,rad,clamp,lerp,ease} from './core.js';

export const views = {
  follow:'Alongside', helm:'Helm', lookout:'Foretop', wake:'Astern', dock:'Shore', chart:'Chart'
};
// Eyes and aim points travel in vessel metres, starboard, forward, up.
export const stations={
  helm:{label:'Helm',eye:[.19,-7.29,3.92],aim:[-.15,6.,3.72],fov:68},
  navigator:{label:'Chart table',eye:[.79,-6.08,3.86],aim:[1.26,-4.96,3.09],fov:52},
  main_braces:{label:'Main braces',eye:[-1.13,.92,3.88],aim:[-2.1,-4.74,7.8],fov:86},
  spanker:{label:'Mizzen',eye:[-2.08,-7.5,4.42],aim:[-3.05,-10.80,4.62],fov:70},
  fore_sheets:{label:'Fore sheets',eye:[1.73,2.32,3.65],aim:[2.69,7.01,4.23],fov:70},
  lookout:{label:'Foretop',eye:[.38,5.97,21.98],aim:[3.2,21.48,11.23],fov:72},
};

// A passenger can either stand with a hand or step around to watch the
// work. These marks stay on the ship if the watch changes.
const watch={
  helm:        {eye:[-2.24,-5.37,3.92],aim:[0,-7.25,3.24],fov:47},
  navigator:   {eye:[2.93,-3.62,3.66],aim:[1.29,-5.81,3.13],fov:41},
  main_braces: {eye:[-2.83,-6.81,3.81],aim:[-2.04,-4.55,3.08],fov:48},
  spanker:     {eye:[-3.16,-11.87,4.34],aim:[-2.36,-9.33,3.78],fov:50},
  fore_sheets: {eye:[3.45,1.76,3.84],aim:[2.10,3.86,3.05],fov:45},
  lookout:     {eye:[-2.61,7.24,22.10],aim:[-.49,5.48,21.18],fov:48},
};

export class Lens {
  constructor(canvas,camera,land) {
    this.eye=camera;
    this.land=land;
    this.at=V();
    this.pan=V();
    this.previous=V();
    this.reset('follow');
    const pointers=new Map();
    let pinch=null;
    const spread=()=>{
      const [p,q]=[...pointers.values()];
      return Math.hypot(p[0]-q[0],p[1]-q[1]);
    };
    canvas.addEventListener('pointerdown',e=>{
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
      if(pointers.size===2)pinch=Math.max(2,spread());
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointermove',e=>{
      const pointer=pointers.get(e.pointerId);
      if(!pointer||!canvas.hasPointerCapture(e.pointerId))return;
      const dx=e.clientX-pointer[0],dy=e.clientY-pointer[1];
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
      if(pointers.size===2){
        const next=Math.max(2,spread());
        this.zoom=clamp(this.zoom*pinch/next,this.mode==='chart'?.16:.31,2.6);
        pinch=next;
      }else if(this.mode==='chart'){
        const metres=this.eye.position.y*2*Math.tan(this.eye.fov*rad*.5)/innerHeight;
        this.pan.x=clamp(this.pan.x-dx*metres,-1370,1370);
        this.pan.z=clamp(this.pan.z-dy*metres,-1070,810);
      }else{
        this.az-=dx*.005;
        this.el=clamp(this.el+dy*.005,-1.3,1.26);
      }
    });
    const stop=e=>{
      pointers.delete(e.pointerId);
      if(!pointers.size)canvas.classList.remove('dragging');
    };
    canvas.addEventListener('pointercancel',stop);
    canvas.addEventListener('pointerup',stop);
    canvas.addEventListener('dblclick',()=>this.reset(this.mode));
    canvas.addEventListener('wheel',e=>{
      this.zoom=clamp(this.zoom*Math.exp(e.deltaY*.0012),this.mode==='chart'?.16:.31,2.6);
      e.preventDefault();
    },{passive:false});
  }
  reset(mode,portrait=false){
    this.portrait=portrait;
    this.mode=mode;
    this.az=0;this.el=0;this.zoom=1;this.pan.set(0,0,0);this.snap=true;
  }
  update(c,boat,t,dt) {
    const mode=this.mode;
    const a=c || {x:-690,z:-117,y:0,hdg:90,length:26};
    const size=clamp((a.length||a.span||15)/26,.28,2.8);
    const farAngle = 1 / Math.min(1,(this.eye.aspect/1.26)**.8);
    const mounted=stations[mode] && boat && (c?.rig || c?.hands);
    const pos=V(),target=V();
    const snap=this.snap;
    const k=snap?1:ease(6,dt);
    const hdg=a.hdg*rad;
    let fov=34;
    if(mounted) {
      const {eye,aim,fov:width}=(this.portrait?watch:stations)[mode];
      const mount=xyz(...eye);
      const look=xyz(...aim).sub(mount).normalize();
      pos.copy(boat.localToWorld(mount));
      const pitch=clamp(Math.asin(look.y)-this.el,-1.48,1.46);
      const offset=this.az+Math.atan2(-look.x,-look.z);
      look.set(-Math.sin(offset)*Math.cos(pitch),Math.sin(pitch),-Math.cos(offset)*Math.cos(pitch));
      look.applyQuaternion(boat.getWorldQuaternion(new T.Quaternion()));
      target.copy(pos).addScaledVector(look,19);
      fov=clamp(width*this.zoom,28,91);
      this.eye.up.copy(V(0,1,0).applyQuaternion(boat.quaternion)).lerp(V(0,1,0),.45).normalize();
    } else if(mode==='chart'){
      const height=clamp(Math.max(1840,2690/this.eye.aspect)*this.zoom,180,6800);
      pos.copy(this.pan);
      pos.y=height;
      target.copy(this.pan);
      this.eye.up.set(0,0,-1);
      fov=56;
    } else if(mode==='dock'){
      pos.copy(this.land.dock);
      target.set(a.x,a.y+9*size,a.z);
      const d=target.distanceTo(pos);
      fov=clamp(2*Math.atan2(34*size*farAngle,d)/rad*this.zoom,4,48);
      const dir=target.clone().sub(pos);
      dir.applyAxisAngle(V(0,1,0),this.az);
      dir.y-=this.el*d;
      target.copy(pos).add(dir);
      this.eye.up.set(0,1,0);
    } else {
      const stern=mode==='wake';
      const dir=(stern?Math.PI-.19:Math.PI*.62)+this.az+hdg;
      const flying=a.where==='air';
      const elev=clamp((flying?.245:stern?.205:.048)+this.el,-.61,1.48);
      // Fit the arc swept by both wingtips through a turn, including a narrow viewport.
      const horizontal=Math.atan(Math.tan(fov*rad/2)*this.eye.aspect);
      const wings=(a.span||0)*.5/(.8*Math.sin(horizontal));
      const distance=Math.max(59*size*farAngle,wings)*this.zoom;
      const h=a.kind==='balloon'?5.:a.rig?9.42:flying?1.:3.8*size;
      target.set(a.x,a.y+h,a.z);
      pos.set(a.x+Math.sin(dir)*distance*Math.cos(elev),a.y+h+Math.sin(elev)*distance,
              a.z-Math.cos(dir)*distance*Math.cos(elev));
      pos.y=Math.max(pos.y,this.land.height(pos.x,pos.z)+2.1,1.24+a.y);
      this.eye.up.set(0,1,0);
    }
    if(mounted || mode==='dock'||mode==='chart') {
      this.eye.position.copy(pos);
      this.at.copy(target);
    } else {
      // Translate with the hull first. Only the camera's position relative to it
      // should ease, even when a slow frame takes a whole aircraft length.
      if(!snap){
        const shift=V(a.x,a.y,a.z).sub(this.previous);
        this.eye.position.add(shift);
        this.at.add(shift);
      }
      this.eye.position.lerp(pos,k);
      this.at.lerp(target,k);
    }
    this.previous.set(a.x,a.y,a.z);
    this.eye.fov=lerp(this.eye.fov,fov,k);
    this.eye.near=mode==='chart'?3:mounted?.065:.25;
    this.eye.far=8200;
    this.eye.updateProjectionMatrix();
    this.eye.lookAt(this.at);
    this.eye.updateMatrixWorld();
    this.snap=false;
    return pos.distanceTo(target);
  }
}
