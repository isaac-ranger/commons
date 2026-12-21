import * as T from '../built/vendor/three.module.min.js';
import {V,group,spar,span,paint,oval,clamp,ease,wheelHub} from './core.js';
import {seaKit} from './sea-kit.js';

// All Hands is in ship metres, +X starboard and -Z forward. Everyone's
// Commons figure is authored facing +Z. The land and ship share one catalog.
let kit;
function catalogue(){
  return kit??=import('../built/bodies.js').then(async bodies=>({
    ...bodies,figures:await bodies.loadFigures()
  }));
}
const stations={
  helm:        {x:0,z:7.45,look:[0,3.7,-12]},
  navigator:   {x:1.28,z:5.90,look:[1.24,3.02,4.86]},
  fore_sheets: {x:2.06,z:-3.84,lead:[2.77,2.72,-3.79],look:[3.9,8.,-6.45]},
  main_braces: {x:-2.04,z:4.56,lead:[-3.16,3.07,5.36],look:[-4.5,9.,4.7]},
  spanker:     {x:-2.36,z:9.37,lead:[-2.66,3.68,10.06],look:[-3.,6.,12.]},
  lookout:     {x:-.54,z:-5.48,look:[-3,5,-50]},
};
const angleOf=s=>s.lead?Math.atan2(s.lead[0]-s.x,s.lead[2]-s.z):Math.PI;
const heightAt=z=>1.84+.30*(z/13)**2+.44*(z/13)**4+(z>7.25?.45:0);
const local=(n)=>n.getWorldPosition(V());

// Rotate a bone to put the next joint along a chosen direction. Bone
// axes differ between the rigs. Work in world coordinates before bringing
// the rotated quaternion back into its parent frame.
function aimAt(node,tip,goal){
  const here=local(node),orig=local(tip).sub(here),toward=goal.clone().sub(here);
  if(orig.lengthSq()<1e-10 || toward.lengthSq()<1e-10)return;
  const delta=new T.Quaternion().setFromUnitVectors(orig.normalize(),toward.normalize());
  const q=node.parent.getWorldQuaternion(new T.Quaternion());
  node.quaternion.premultiply(q.clone().invert().multiply(delta).multiply(q));
  node.updateWorldMatrix(false,false);
}

function arm(root,sign){
  const side=sign<0?'Right':'Left';
  const bone=name=>root.getObjectByName('mixamorig'+side+name);
  const shoulder=bone('Arm'),elbow=bone('ForeArm'),hand=bone('Hand');
  if(!shoulder||!elbow||!hand)return null;
  const saved=[shoulder,elbow].map(b=>[b,b.quaternion.clone()]);
  const pole=V(sign*.8,-1,-.08);
  const hold=bone('HandMiddle1')||hand;
  return {
    reset(){for(const [b,q] of saved)b.quaternion.copy(q);},
    grip(target){
      for(const [b,q] of saved)q.copy(b.quaternion);
      const a=local(shoulder),b=local(elbow),c=local(hand);
      const upper=b.distanceTo(a),lower=b.distanceTo(c);
      const reach=target.clone().sub(a);
      const len=clamp(reach.length()-.045,Math.abs(upper-lower)+.002,upper+lower-.006);
      reach.normalize();
      const along=(len*len+upper*upper-lower*lower)/(2*len);
      const bend=Math.sqrt(Math.max(0,upper*upper-along*along));
      const out=pole.clone().transformDirection(root.matrixWorld);
      out.addScaledVector(reach,-out.dot(reach)).normalize();
      const joint=a.clone().addScaledVector(reach,along).addScaledVector(out,bend);
      aimAt(shoulder,elbow,joint);
      aimAt(elbow,hand,a.clone().addScaledVector(reach,len));
      return local(hand).lerp(local(hold),.76);
    }
  };
}

function stoneHand(root,sign){
  const hand=root.getObjectByName(sign<0?'hand-right':'hand-left');
  if(!hand)return null;
  // The stone meshes have a shared origin. Put the grip through the
  // middle of the hand, never through that origin at the foot of the stack.
  hand.updateWorldMatrix(true,true);
  const centre=new T.Box3().setFromObject(hand).getCenter(V());
  hand.worldToLocal(centre);
  const rest=hand.position.clone();
  return {
    reset(){hand.position.copy(rest);},
    grip(target){
      const goal=hand.parent.worldToLocal(target.clone());
      const now=centre.clone().applyMatrix4(hand.matrix);
      hand.position.add(goal.sub(now));
      hand.updateWorldMatrix(false,true);
      return hand.localToWorld(centre.clone());
    }
  };
}

function onDeck(crew,actor,address,figure) {
  const s=stations[address], root=actor.root;
  const stone=actor.rig.kind==='procedural';
  const foot=address==='lookout'?20.29:heightAt(s.z);
  actor.place(V(s.x,foot+(stone?.004:.024),s.z));
  actor.setWhere({room:'lake',outside:true});
  const yaw=angleOf(s);
  root.rotation.y=yaw;
  actor.settle('stand',yaw);
  root.updateWorldMatrix(true,true);
  actor.idle(0,.001);
  root.updateWorldMatrix(true,true);
  root.traverse(o=>{ if(o.isMesh){o.castShadow=true;o.receiveShadow=true;} });
  const kit=figure.seaKit===true?seaKit(root):null;
  const arms=[-1,1].map(sign=>stone?stoneHand(root,sign):arm(root,sign));
  const rope=group(crew);
  const lead=s.lead && V(...s.lead);
  const pin=V(s.x,foot+.12,s.z+.33);
  const ropeMat=paint(0xb58249,.9);
  const falls=lead?Array.from({length:4},()=>spar(rope,V(),V(0,1,0),.018,ropeMat)):[];
  if(lead)oval(rope,lead,V(.078,.078,.078),0x704024);
  const high=actor.height;
  let pull=0;
  root.name='hand:'+address+':'+actor.name;
  root.userData.figure=figure.id;
  return (c,t,dt,activity,eye,firstPerson,night)=>{
    root.visible=firstPerson!==address;
    rope.visible=root.visible;
    const wheel=c.helm||0;
    pull+=((activity||0)-pull)*ease(6,dt);
    for(const hand of arms)hand?.reset();
    actor.setDusk(night);
    actor.setEye(eye);
    const look=V(...s.look);
    if(address==='lookout')look.x+=Math.sin(t*.33)*26;
    if(address==='helm')look.x+=wheel*4;
    if(address==='navigator'){look.x+=.35*Math.sin(.6*t);look.z+=.14*Math.cos(.91*t);}
    actor.lookAt(crew.localToWorld(look));
    actor.idle(t,dt);
    root.updateWorldMatrix(true,true);
    kit?.();
    if(!root.visible || address==='lookout'||!arms.every(Boolean))return;
    const held=[];
    for(const i of [0,1]){
      const side=i*2-1;
      const stroke=Math.sin(t*4.34+side*.94)*pull;
      let target;
      if(lead){
        target=root.localToWorld(V(side*.115,high*(stone?.53:.57)+stroke*.105,.34+side*.088+stroke*.12));
      }else if(address==='helm'){
        const a=side*.60+Math.sin(wheel*3.36)*.38;
        const {y,z,radius}=wheelHub;
        target=crew.localToWorld(V(radius*Math.sin(a),y+radius*Math.cos(a),z));
      }else{
        const x=1.28-side*.181+(i===0?.065*Math.sin(.77*t):.02*Math.cos(t));
        target=crew.localToWorld(V(x,3.132,5.47+.056*Math.cos(t*.8)));
      }
      held.push(crew.worldToLocal(arms[i].grip(target)));
    }
    if(!lead)return;
    const slack=held[1].clone().lerp(pin,.56);slack.y-=.16;
    span(falls[0],lead,held[0]);span(falls[1],held[0],held[1]);
    span(falls[2],held[1],slack);span(falls[3],slack,pin);
  };
}

// Never infer a roster from the ship name or from who sailed last time.
// Assets may finish after somebody has left or changed stations.
export function deckCrew(ship,colors,fallback){
  const crew=group(ship);
  const roster=new Map();
  const previous=new Map();
  let lastTime;
  const release=entry=>{
    entry.active=false;
    entry.body?.dispose();
    entry.group.removeFromParent();
    entry.group.traverse(o=>{
      if(o.geometry && o.userData.disposable)o.geometry.dispose();
    });
  };
  function take(station,name,choice){
    const holder=group(crew);
    const entry={group:holder,name,choice,colour:colors[name],active:true,action:null,body:null};
    entry.ready=catalogue().then(async catalog=>{
      if(!entry.active)return;
      const figure=catalog.figureFor(name,catalog.figures,choice,{hands:true});
      const actor=catalog.makeBody(name,entry.colour?.light??0xbc9663);
      holder.add(actor.root);
      actor.root.visible=false;
      if(!figure || !(await actor.dress(figure))){
        actor.dispose();
        if(entry.active)entry.action=fallback(holder,station,name);
        return;
      }
      if(!entry.active){actor.dispose();return;}
      entry.body=actor;
      entry.action=onDeck(holder,actor,station,figure);
      actor.root.visible=true;
    }).catch(e=>{
      if(!entry.active)return;
      entry.body?.dispose();
      holder.clear();
      console.warn('Using a deck figure for '+name,e);
      entry.action=fallback(holder,station,name);
    }).finally(()=>{
      if(entry.active)window.dispatchEvent(new Event('crew-model'));
    });
    return entry;
  }
  const update=(c,t,dt,eye,firstPerson,night)=>{
    const hands=c.lastKnown?{}:c.hands??{};
    const span=lastTime==null?0:t-lastTime;
    const delta=clamp(span,0,.25);
    lastTime=t;
    for(const [station,entry] of roster){
      if(entry.name!==hands[station] || entry.choice!==c.avatars?.[entry.name] || entry.colour!==colors[entry.name]){
        release(entry);roster.delete(station);
      }
    }
    const activity={};
    for(const [key,v] of Object.entries(c.rig||{})){
      const last=previous.get(key)||v;
      activity[key]=clamp((Math.abs(v.angle-last.angle)*.16+Math.abs(v.set-last.set)*16)/Math.max(.008,delta),0,1);
      previous.set(key,{angle:v.angle,set:v.set});
    }
    for(const [station,name] of Object.entries(hands)){
      if(!Object.hasOwn(stations,station)||typeof name!=='string'||!name)continue;
      if(!roster.has(station))roster.set(station,take(station,name,c.avatars?.[name]));
      const activityAt=station==='fore_sheets'?Math.max(activity.fore||0,activity.jib||0):
        station==='spanker'?activity.mizzen:station==='main_braces'?activity.main:0;
      roster.get(station).action?.(c,t,delta,activityAt||0,eye,firstPerson,night);
    }
  };
  update.dispose=()=>{for(const entry of roster.values())release(entry);roster.clear();};
  return update;
}
