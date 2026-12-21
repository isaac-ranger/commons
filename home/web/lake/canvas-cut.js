// The working plan, in the shipwright's metres: x is starboard, y forward, z up.
// Each square canvas has two panels. Reefing lifts the upper one to its yard first.
const rad = Math.PI/180;
const mix = (a,b,t)=>a+(b-a)*t;
const sat = v=>Math.max(0,Math.min(1,v));
const fade = v=>sat(v)**2*(3-2*sat(v));
const smoothMax=(a,b,k=.19)=>Math.max(a,b)+Math.max(k-Math.abs(a-b),0)**2/(4*k);
const smoothMin=(a,b,k)=>-smoothMax(-a,-b,k);
const sine=t=>Math.sin(Math.PI*sat(t));

export const plan = [
  {sail:'fore', name:'foreCourse', mast:5.5, yard:14.49, head:14.10, foot:14.62, length:7.33, top:false},
  {sail:'fore', name:'foreTop', mast:5.5, yard:19.81, head:8.55, foot:10.56, length:4.76, top:true},
  {sail:'main', name:'mainCourse', mast:-3, yard:16.17, head:15.80, foot:16.26, length:8.11, top:false},
  {sail:'main', name:'mainTop', mast:-3, yard:22.01, head:9.55, foot:11.74, length:5.24, top:true}
];

function rigPlan(d,s) {
  const a=s.angle*rad;
  const cos=Math.cos(a), sin=Math.sin(a);
  const ratio=d.sail==='main'?.694:.698;
  const set=sat(d.top?(s.set-ratio)/(1-ratio):s.set/ratio);
  const pivot=d.mast+(d.top?.48:.63)/cos;
  const half=d.head*.51;
  const plane=x=>pivot+x*Math.tan(a);
  return {...d,s, a,cos,sin,pivot,set,half,plane,
    sign: s.state==='aback'?-1:Math.sign(s.drive*cos-s.side*sin||1),
    load:sat(Math.hypot(s.drive,s.side)/(d.sail==='main'?6100:3800)),
    swinging:s.state==='shivering'||s.state==='luffing'};
}

// A seam in space between the two masts. When both yards come round together the
// gap stays open. When one hand is late, it bends the free leeches clear. On
// either yard the boundary yields to the timber, which must remain exactly straight.
function middle(rig,x,z) {
  const {foreCourse:fore,mainCourse:main}=rig;
  const opposite=fore.a*main.a<0;
  if(!opposite && Math.abs(fore.a-main.a)<.46) return 1.23+x*Math.tan(.5*(fore.a+main.a));
  const f=fore.plane(x), m=main.plane(x);
  const atFore=mix(1.2,f-.43,fade((z-13.)/1.26));
  const atMain=m+.44;
  if(z<15.12)return atFore;
  if(z<15.95)return mix(atFore,atMain,fade((z-15.12)/.83));
  if(z<16.5)return atMain;
  const top=rig.foreTop.plane(x);
  const back=rig.mainTop.plane(x);
  return mix(atMain,top-.40,fade((z-16.5)/2.61))+
    fade((z-20.1)/1.61)*(back+.42-top+.4);
}

function topEdge(r,x) {
  return [x*r.half*r.cos, r.pivot+x*r.half*r.sin, r.yard];
}

function squareCloth(rig,r,t) {
  const {mast,set,top,yard,foot,head,sign,load,a}=r;
  const depth=.24+set*(r.length-.24);
  // Twist the clews inboard. When backed, the middle of the sail rests against
  // the mast while the pockets on either side can still breathe independently.
  return (u,v)=>{
    const across=u*2-1, down=1-v, centre=sine(u), fall=sine(down);
    const slack=1-set;
    const sweep=a*(1-(top?.095:.27)*down*set);
    const w=mix(head,foot,down*set);
    const x=across*w*.5*Math.cos(sweep);
    const cut=centre*centre*down*down*(top?.31:.61)*set;
    const z=yard-.155-depth*down+cut+slack*.09*Math.sin(u*86)*fall;
    const hem=fall*.91+down*.13;
    const ripple=sinWaves(u,v,t);
    const furl=slack*fall*(.11*Math.sin(u*61)+.083*Math.sin(v*19+u*8));
    const hanging=r.s.state==='hanging';
    const pocket=sign*(hanging?0:r.swinging?.08:.34+.66*load)*(top?1.02:1.81)*centre**.74*hem;
    // The head is bent to a solid spar. Flutter builds down the cloth toward the foot.
    const shiver=(hanging?0:r.swinging?.462:.032)*ripple*centre*fade(down/.30);
    const widthFolds=crease(u,down,t)*Math.pow(centre,.6)*fall;
    const billow=(pocket+widthFolds+shiver)*set;
    let y=r.pivot+x*Math.tan(sweep)+billow/Math.max(.72,Math.cos(sweep))+furl;
    const nearPost=mast+.36-.25*Math.abs(x);
    const support=fade((yard-z-.08)/.76)*fade((2.08+down*set*1.92-Math.abs(x))/1.21);
    y=mix(y,smoothMax(y,nearPost,.86),support);
    // The two tiers are inside the stays. The main yard is the one rigid
    // obstruction under the fore topsail during a counter-brace.
    const divide=middle(rig,x,z);
    if(r.sail==='main') y=smoothMin(y,divide-.145);
    else y=smoothMax(y,divide+.145);
    return [x,y,z];
  };
}

function crease(u,v,t) {
  const l=Math.min(u,1-u);
  const corners=(1.-l*1.95)**3;
  const top=Math.sin(76*l+v*9+t*.79)*.13+Math.sin(111*l-v*6.2+t)*.077;
  const diagonal=Math.sin(41*l+v*21.-t*1.72)*.067;
  return (.25+.74*corners)*top+diagonal*corners+.029*Math.sin(117*u+.6*Math.cos(t+v*4));
}

function sinWaves(u,v,t){
  return Math.sin(28*v+6*u+t*12.6)*.61+Math.sin(22*u+16*v-t*15.1)*.39;
}

function windwardLimit(r,x,z) {
  const down=sat((r.yard-z)/r.length);
  const theta=r.a*(1.-.27*down*r.set);
  const half=mix(r.head,r.foot,down)*Math.cos(theta)*.5;
  const local=Math.max(-half,Math.min(half,x));
  const fullness=Math.pow(Math.max(0,1-(local/half)**2),.44);
  return r.pivot+local*Math.tan(theta)+(.42+1.74*sine(down)*fullness)*r.set/Math.cos(theta);
}

function headsail(rig,swing,t) {
  const s=rig.jibState;
  const ground=[0,16.60,4.735];
  const head=[0,9.57,15.70];
  const angle=swing*.81;
  const clew=[Math.sin(angle)*8.86,16.60-Math.cos(angle)*8.86,4.12];
  const set=s.set;
  const shakes=s.state==='luffing'||s.state==='shivering';
  return (u,v)=>{
    const along=v*(.028+.972*set);
    const g=sine(u)*sine(v);
    const bow=s.state==='hanging'?0:g*set*(Math.sign(angle)*.86+sinWaves(u,v,t)*(shakes?.61:.044));
    const x=mix(clew[0]*u,head[0],along)+Math.cos(angle)*bow;
    const y=mix(mix(ground[1],clew[1],u),head[1],along)+Math.sin(angle)*bow;
    const z=mix(mix(ground[2],clew[2],u),head[2],along)+.26*sine(u)*(1.-along);
    const ahead=windwardLimit(rig.foreCourse,x,z)+.37+1.26*(1-u)*(1-along);
    const fence=fade((z-5.3)/1.62);
    return [x,mix(y,smoothMax(y,ahead),fence),z];
  };
}

function mizzen(rig,angle,t) {
  const sail=rig.mizzenState;
  const limit=(a,b)=>Math.max(-b,Math.min(a,b));
  // The sheet lets the boom out until either the sail is feathered or the
  // shrouds stop it. The head of the sail is carried by its own shorter gaff.
  const boom=limit(angle,47*rad);
  const gaff=limit(angle*.76,Math.min(43*rad,Math.PI/2-Math.abs(rig.mainCourse.a)));
  const shakes=sail.state==='luffing'||sail.state==='shivering';
  return (u,v)=>{
    const up=v*(.031+.969*sail.set);
    const y=-3.72-mix(8.79*Math.cos(boom),6.18*Math.cos(gaff),up)*u;
    const z=4.71+u*.39+up*(6.21+1.9*u)+.13*sine(u)*(1-up);
    const x=mix(8.79*Math.sin(boom),6.18*Math.sin(gaff),up)*u;
    const g=sine(u)*sine(v)*sail.set;
    const camber=sail.state==='hanging'?0:(Math.sign(angle)*.88+sinWaves(u,v,t)*(shakes?.5:.035))*g;
    const side=x+Math.cos(boom)*camber;
    const pocket=smoothMin(y+Math.sin(boom)*camber,-3.61-.94*Math.abs(side),.2);
    // Keep the entire after sail clear of the main's foot even when both booms swing.
    const down=sat((rig.mainCourse.yard-z)/rig.mainCourse.length);
    const twist=rig.mainCourse.a*(1.-.27*down*rig.mainCourse.set);
    const away=rig.mainCourse.pivot+side*Math.tan(twist)-.61;
    const fence=fade((z-6.55)/1.13);
    return [side,mix(pocket,smoothMin(pocket,away),fence),z];
  };
}

export function cut(state, angles, time) {
  const rig={jibState:state.jib,mizzenState:state.mizzen};
  for(const panel of plan)rig[panel.name]=rigPlan(panel,state[panel.sail]);
  const panels=plan.map(panel=>{
    const r=rig[panel.name];
    return {r,cloth:squareCloth(rig,r,time),tip:u=>topEdge(r,u)};
  });
  return {panels,jib:headsail(rig,angles.jib,time),mizzen:mizzen(rig,angles.mizzen,time),
    divide:(x,z)=>middle(rig,x,z)};
}

export function windAngle(s) {
  if(s.state==='hanging')return 0;
  const angle=Math.min(Math.abs(s.wind),s.angle);
  return (s.wind>0?-1:1)*angle*rad;
}

// ship.yard_words measures off the centreline and names the windward brace.
// A signed engine setting of -55 is a yard braced 35° for a port wind.
export function sailSetting(name,r){
  const a=Math.abs(r.angle);
  const how=(name==='fore'||name==='main')
    ? a<3?'Squared':Math.round(90-a)+'° · '+(r.angle>0?'starboard':'port')+' wind'
    : 'Sheet '+Math.round(r.angle)+'°';
  return how+' · '+Math.round(100*r.set)+'%';
}
