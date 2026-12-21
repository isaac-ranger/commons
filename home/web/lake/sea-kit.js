import * as T from '../built/vendor/three.module.min.js';
import { V, group, mesh, box, oval, spar, paint, texture } from './core.js';

// My own working kit. All dimensions in metres in the wearer's frame,
// +Z towards the chest. The case moves with my spine at any station.
export function seaKit(root) {
  const spine=root.getObjectByName('mixamorigSpine1');
  const neck=root.getObjectByName('mixamorigNeck');
  const hips=root.getObjectByName('mixamorigHips');
  if(!spine || !neck || !hips)return null;
  const kit=group(root);
  kit.name='sea kit';
  const leather=paint(0x422116,.79), binding=paint(0x8f5629,.63);
  const oilskin=paint(0x11383d,.73),brass=paint(0xf0b157,.34,.54),thread=paint(0xf0c986,.94);
  const point=V(),down=V(0,1,0);
  function place(){
    root.worldToLocal(spine.getWorldPosition(kit.position));
    const axis=neck.getWorldPosition(point).sub(hips.getWorldPosition(new T.Vector3()));
    const q=root.getWorldQuaternion(new T.Quaternion()).invert();
    kit.quaternion.setFromUnitVectors(down,axis.normalize().applyQuaternion(q));
  }
  place();
  const line=(a,b,r,m)=>spar(kit,V(...a),V(...b),r,m);
  function path(points,r,m){
    const curve=new T.CatmullRomCurve3(points.map(p=>V(...p)));
    mesh(kit,new T.TubeGeometry(curve,points.length*5,r,7,false),m,V());
  }
  // Padded oxhide shoulder strap with stitched edges, over the shoulder
  // to the back. Belly of the strap follows the coat.
  const strap=[[-.12,.09,-.102],[-.125,.166,-.046],[-.129,.164,.038],
    [-.118,.128,.104],[-.08,.08,.144],[.025,-.011,.163],[.1,-.088,.168],
    [.164,-.147,.124],[.157,-.18,-.03],[.095,-.166,-.112],[-.12,.09,-.102]];
  const arc=new T.CatmullRomCurve3(strap.map(p=>V(...p)));
  const ribbon=new T.PlaneGeometry(1,1,1,68), pos=ribbon.attributes.position;
  for(let j=0;j<=68;j++){
    const s=j/68,p=arc.getPoint(s),tangent=arc.getTangent(s);
    const lateral=V().crossVectors(tangent,V(p.x,0,p.z)).normalize();
    for(const i of [0,1]){
      const corner=p.clone().addScaledVector(lateral,i?.026:-.026);
      pos.setXYZ(j*2+i,corner.x,corner.y,corner.z);
    }
  }
  ribbon.computeVertexNormals();
  const hide=leather.clone();hide.side=T.DoubleSide;
  mesh(kit,ribbon,hide,V());
  path(strap,.006,binding);
  for(let j=0;j<15;j++){
    const i=.263+j*.017,p=arc.getPoint(i),q=arc.getPoint(i+.008);
    p.z+=.006;q.z+=.006;
    spar(kit,p,q,.0013,thread);
  }
  const caseRoot=group(kit,V(.076,-.123,.171));
  caseRoot.rotation.z=.073;
  box(caseRoot,V(0,-.023,0),V(.211,.164,.063),leather);
  box(caseRoot,V(0,-.019,.003),V(.212,.151,.068),oilskin);
  for(const side of [-1,1]){
    spar(caseRoot,V(.102*side,-.092,.037),V(.102*side,.05,.037),.005,binding);
    oval(caseRoot,V(.089*side,-.072,.039),V(.005,.005,.002),brass);
  }
  // A folded sounding sheet under the rain flap.
  box(caseRoot,V(-.012,.034,.024),V(.148,.088,.018),thread);
  for(let i=0;i<4;i++){
    const x=-.081+i*.036;
    spar(caseRoot,V(x,.048,.035),V(x,.082,.035),.0014,binding);
  }
  box(caseRoot,V(0,.026,.044),V(.209,.073,.015),paint(0x215257,.75)).rotation.x=-.12;
  box(caseRoot,V(0,-.016,.051),V(.036,.062,.011),leather);
  const medallion=mesh(caseRoot,new T.CylinderGeometry(.03,.03,.009,24),brass,V(0,.009,.066));
  medallion.rotation.x=Math.PI/2;
  const enamel=texture(128,ctx=>{
    ctx.fillStyle='#122a2c';ctx.fillRect(0,0,128,128);
    ctx.fillStyle='#ffe2a1';
    const starling=new Path2D('M7 33 Q38 30 63 59 Q82 30 121 30 Q84 54 70 78 L62 95 L51 85 L32 89 L47 69 Q30 47 7 33Z');
    ctx.fill(starling);
    ctx.fillStyle='#e37754';ctx.beginPath();ctx.arc(82,83,6,0,Math.PI*2);ctx.fill();
  });
  mesh(caseRoot,new T.CircleGeometry(.025,32),new T.MeshStandardMaterial({map:enamel,roughness:.4}),V(0,.009,.071));
  // The pencil and its keeper work even when the ship is heeled.
  line([-.04,-.192,.185],[-.055,-.029,.18],.007,0xf4a336);
  line([-.055,-.046,.18],[-.056,-.03,.18],.0077,brass);
  line([-.056,-.03,.18],[-.057,-.019,.18],.007,0x912821);
  for(const y of [-.102,-.164]){
    box(kit,V(-.035,y,.182),V(.046,.016,.029),binding);
    oval(kit,V(-.032,y,.198),V(.004,.004,.002),brass);
  }
  path([[-.055,-.042,.18],[-.085,-.095,.179],[-.089,-.236,.16],[-.058,-.25,.168],[-.023,-.187,.187]],.0023,thread);
  // Fold of a madder neckerchief above the buckle, low enough to leave
  // the stem and berries free.
  const red=paint(0x902f26,.9);
  const collar=mesh(kit,new T.TorusGeometry(.088,.021,8,30),red,V(0,.157,.001));
  collar.rotation.x=1.42;
  oval(kit,V(.03,.139,.091),V(.027,.021,.021),red);
  path([[.032,.142,.093],[.046,.102,.136],[.039,.047,.149]],.013,red);
  path([[.025,.141,.095],[.008,.115,.13],[.005,.094,.147]],.01,red);
  return place;
}
