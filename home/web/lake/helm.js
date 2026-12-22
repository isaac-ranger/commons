// Taking a boat out from the page. Every button here says the same words anyone can type: the lake is sailed by a line of words, and it
// answers with what you'd see and feel (engine/lake/helm.py has the list, and so does `help`). An order goes to /api/lake as whoever this
// window belongs to, so the page can sail your boats and nobody else's.
import {request as fetch} from '../shared/service.js';

const compass=n=>String(((Math.round(n)%360)+360)%360);
const AFLOAT=[['Anchor down','anchor down'],['Anchor up','anchor up'],['Look over the side','over']];
const QUICK={
  'sailing boat':[['Reach','steer reach sheet trim hike 1'],['Close to the wind','steer close sheet trim hike 1'],['Run','steer run sheet trim hike 0.3'],['Tack','tack'],['Let the sail out','sheet out'],['Row','throttle 100'],['Stop rowing','throttle 0'],...AFLOAT],
  'motor boat':[['Ahead','throttle 50'],['Full ahead','throttle 100'],['Stop','throttle 0'],['Astern','throttle -50'],...AFLOAT],
  boat:[['Row','throttle 100'],['Stop','throttle 0'],['Back','throttle -50'],...AFLOAT],
  submersible:[['Ahead','throttle 60'],['Stop','throttle 0'],['Dive 3 m','dive 3'],['Surface','surface'],['Lamp on','lamp on'],['Lamp off','lamp off'],['Listen','listen']],
  balloon:[['Burner on','burn 1'],['Burner off','burn 0'],['Let go','let go'],['Climb to 100 m','height 100'],['Come down','height 0'],['Try the air above','pibal']],
  glider:[['Best glide','speed 26'],['Circle left','circle left'],['Circle right','circle right'],['Fly straight','level'],['Brakes','brakes 1'],['Brakes in','brakes 0']],
  // From the south buoy, where she's kept, north is the long way up the water; into the wind is often the bank.
  seaplane:[['Take off to the north','steer 0 throttle 100 speed 28'],['Climb to 100 m','height 100'],['Circle left','circle left'],['Fly straight','level'],['Come down','height 2'],['Cut the engine','throttle 0']],
};
QUICK.aeroplane=QUICK.seaplane;
QUICK['land yacht']=QUICK['sailing boat'];
// Whatever station nobody stands at answers to whoever is aboard, so one person can sail her.
const SHIP=name=>[['Take the wheel','crew join '+name+' helm'],['Set her sails','set all full'],['Cast off','anchor up'],['Trim her sails','sheet jib trim brace fore trim brace main trim sheet mizzen trim'],
  ['Wind to starboard','steer wind 90 starboard'],['Wind to port','steer wind 90 port'],['Furl her sails','set all furl'],['Drop anchor','anchor down'],['Who stands where','crew'],['Leave your station','crew leave']];

export function helm({$,toast,seen,follow}){
  const panel=$('#helm'),said=$('#said'),form=$('#order'),line=$('#words'),quick=$('#quick'),out=$('#embark'),design=$('#design'),called=$('#called'),shelf=$('#shelf');
  let me=null,busy=false,past=[],at=0,drawn='';
  const mine=()=>seen().craft.find(c=>c.owner===me)??null;

  function tell(order,words,refused){
    const row=document.createElement('div'),asked=document.createElement('b'),answer=document.createElement('p');
    asked.textContent=order;answer.textContent=words;row.classList.toggle('refused',!!refused);
    row.append(asked,answer);said.append(row);
    while(said.children.length>30)said.firstChild.remove();
    said.scrollTop=row.offsetTop-said.offsetTop;
  }
  /** One order, and what the lake said. Null when it never got there. */
  async function ask(words){
    try{
      const r=await fetch('/api/lake',{method:'POST',credentials:'same-origin',redirect:'error',headers:{'content-type':'application/json'},
        body:JSON.stringify({words}),signal:AbortSignal.timeout(12000)});
      return await r.json();
    }catch{return null;}
  }
  async function give(words){
    words=words.trim();
    if(!words||busy)return null;
    busy=true;panel.classList.add('busy');
    const r=await ask(words);
    busy=false;panel.classList.remove('busy');
    if(!r)tell(words,'The house didn’t answer. Whether the lake heard that isn’t known: look before you give it again.',true);
    else tell(words,r.ok?r.words:r.why??'The lake couldn’t take that.',!r.ok||r.refused);
    return r&&r.ok&&!r.refused?r:null;
  }
  async function launch(name){
    if(await give('launch '+name))follow(me+'/'+name.toLowerCase());
  }
  /** The yard's designs and your own boats, read from the lake's own words for them. */
  async function yard(){
    if(!design.options.length){
      const r=await ask('yard');
      for(const row of (r?.words??'').split('\n')){
        const found=/^([a-z0-9-]+): (.+)$/.exec(row);
        if(!found)continue;
        const o=document.createElement('option');
        o.value=found[1];o.textContent=found[1].replace(/-/g,' ');o.title=found[2];
        design.append(o);
      }
      if([...design.options].some(o=>o.value==='dinghy'))design.value='dinghy';
      about();
    }
    const r=await ask('fleet');
    shelf.replaceChildren();
    for(const row of (r?.words??'').split('\n')){
      const found=/^(.+) \(([^()]+)\): ashore/.exec(row);
      if(!found||found[2]!==me)continue;
      const b=document.createElement('button');
      b.type='button';b.textContent='Launch '+found[1];b.onclick=()=>launch(found[1]);
      shelf.append(b);
    }
  }
  const about=()=>{$('#about').textContent=design.selectedOptions[0]?.title??'';};
  design.onchange=about;

  async function show(open=panel.hidden){
    panel.hidden=!open;
    $('#sail').setAttribute('aria-expanded',String(open));
    if(!open)return;
    if(!me){
      try{const r=await(await fetch('/api/me',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})).json();me=r?.ok?r.name:null;}catch{}
    }
    drawn='';update();
  }
  /** Called with every fresh reading: what can be asked for depends on whether you have a boat out, and which. */
  function update(){
    const s=seen(),c=me?mine():null;
    out.hidden=!s.open||s.craft.length>0||!panel.hidden;
    if(panel.hidden)return;
    const key=c?c.id+c.kind+c.where:'ashore';
    if(key===drawn)return;
    drawn=key;
    $('#build').hidden=shelf.hidden=!!c;
    quick.replaceChildren();
    if(!c){yard();return;}
    const steers=c.kind!=='balloon',ship=!!(c.hands||c.rig);
    const orders=[['Look','look'],...(steers?[['◀ 10°',()=>'steer '+compass((mine()?.hdg??0)-10)],['10° ▶',()=>'steer '+compass((mine()?.hdg??0)+10)]]:[]),...(ship?SHIP(c.name):QUICK[c.kind]??QUICK.boat),['Tie up','ashore'],['Bring her home','recover']];
    for(const [label,order] of orders){
      const b=document.createElement('button');
      b.type='button';b.textContent=label;b.onclick=()=>give(typeof order==='string'?order:order());
      quick.append(b);
    }
  }
  $('#build').onsubmit=async e=>{
    e.preventDefault();
    const name=called.value.trim();
    if(!name){called.focus();toast('Give her a name.');return;}
    if(await give('build '+design.value+' as '+name)){called.value='';await launch(name);}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const words=line.value.trim();
    if(!words)return;
    past=[...past.filter(w=>w!==words),words].slice(-40);at=past.length;line.value='';
    const r=await give(words),sent=/^launch\s+(.+?)(\s+(at|heading)\s.*)?$/i.exec(words);
    if(r&&sent&&me)follow(me+'/'+sent[1].toLowerCase());
    if(!mine())yard();
  };
  line.onkeydown=e=>{
    if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
    e.preventDefault();
    at=Math.max(0,Math.min(past.length,at+(e.key==='ArrowUp'?-1:1)));
    line.value=past[at]??'';
  };
  $('#sail').onclick=()=>show();
  $('#stow').onclick=()=>show(false);
  out.onclick=()=>show(true);
  /** Left and right steer her while the helm is open and nobody is typing. */
  function key(e){
    if(e.key==='Escape'&&!panel.hidden){show(false);return true;}
    const c=!panel.hidden&&me?mine():null,by={ArrowLeft:-10,ArrowRight:10}[e.key];
    if(!c||!by||c.kind==='balloon')return false;
    e.preventDefault();give('steer '+compass(c.hdg+by));
    return true;
  }
  return {update,key};
}
