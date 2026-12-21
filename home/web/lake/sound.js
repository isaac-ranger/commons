import {clamp,rng} from './core.js';

const random=rng(4886);

// A struck bell has inharmonic partials, each dying at its own rate. A hull and a yard
// are modelled the same way with much shorter, lower modes.
const bronze = [[.50,.29,3.6],[1.,.85,3.0],[1.203,.29,2.45],[1.497,.16,2.28],
                [2.01,.32,1.71],[2.67,.13,1.14],[3.17,.071,.82],[4.28,.057,.5]];
const timber = [[.72,.54,.17],[1.,.81,.32],[1.6,.37,.19],[2.41,.25,.13],[4.14,.18,.06]];

export class Soundscape {
  active=false;
  lastBell=-100;
  state={};
  init(){
    const ctx=this.ctx=new AudioContext();
    this.master=ctx.createGain();
    this.master.gain.value=0;
    const limiter=ctx.createDynamicsCompressor();
    limiter.threshold.value=-12;
    limiter.ratio.value=5;
    this.master.connect(limiter).connect(ctx.destination);

    const n=ctx.sampleRate*11;
    this.white=ctx.createBuffer(1,n,ctx.sampleRate);
    this.red=ctx.createBuffer(1,n,ctx.sampleRate);
    const a=this.white.getChannelData(0), b=this.red.getChannelData(0);
    let pressure=0;
    for(let i=0;i<n;i++) {
      const edge=Math.min(1,i/400,(n-i)/400);
      const delta=random()*2-1;
      pressure=(pressure+.042*delta)*.987;
      a[i]=edge*delta;
      b[i]=edge*pressure;
    }
    const band=(buffer,hz,q,pan,rate)=>{
      const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter();
      const gain=ctx.createGain(),panner=ctx.createStereoPanner();
      source.buffer=buffer;source.loop=true;source.playbackRate.value=rate;
      filter.type='bandpass';filter.frequency.value=hz;filter.Q.value=q;
      gain.gain.value=0; panner.pan.value=pan;
      source.connect(filter).connect(gain).connect(panner).connect(this.master);
      source.start(0,random()*6);
      return {gain:gain.gain,tone:filter.frequency,pan:panner.pan};
    };
    this.water=band(this.red,610,.63,-.44,.91);
    this.hiss=band(this.white,1850,.69,.45,.773);
    this.wind=band(this.red,240,.72,0,1.04);
    this.wire=band(this.red,950,16,.42,1.2);
    this.canvas=band(this.white,1200,.91,0,.75);
    this.creak=band(this.red,240,11,-.32,1.22);
    this.nextWash=0;
    this.nextFlap=0;
    this.nextTackle=0;
  }

  async toggle(){
    if(!this.ctx)this.init();
    await this.ctx.resume();
    this.active=!this.active;
    this.master.gain.setTargetAtTime(this.active?.58:0,this.ctx.currentTime,.065);
    return this.active;
  }

  strike(frequency,volume,pan,partials) {
    const ctx=this.ctx, start=ctx.currentTime+.008;
    const panner=ctx.createStereoPanner();
    panner.pan.value=pan;
    panner.connect(this.master);
    for(const [ratio,level,seconds] of partials) {
      const osc=ctx.createOscillator(), envelope=ctx.createGain();
      osc.frequency.value=frequency*ratio;
      envelope.gain.setValueAtTime(.00001,start);
      envelope.gain.exponentialRampToValueAtTime(Math.max(.0001,volume*level),start+.006);
      envelope.gain.exponentialRampToValueAtTime(.00001,start+seconds);
      osc.connect(envelope).connect(panner);
      osc.start(start);osc.stop(start+seconds+.05);
    }
  }

  burst(hz,pan,volume,seconds,rate=1) {
    const ctx=this.ctx, start=ctx.currentTime+.008;
    const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter();
    const env=ctx.createGain(),p=ctx.createStereoPanner();
    source.buffer=this.white;source.playbackRate.value=rate;
    p.pan.value=pan;
    filter.type='bandpass';filter.Q.value=1.14;
    filter.frequency.setValueAtTime(hz,start);
    filter.frequency.exponentialRampToValueAtTime(hz*.49,start+seconds);
    env.gain.setValueAtTime(0,start);
    env.gain.linearRampToValueAtTime(volume,start+seconds*.115);
    env.gain.exponentialRampToValueAtTime(.00001,start+seconds);
    source.connect(filter).connect(env).connect(p).connect(this.master);
    source.start(start,random()*7); source.stop(start+seconds+.01);
  }

  update(c,mode,frame) {
    if(!this.active||!this.ctx)return;
    const now=this.ctx.currentTime;
    const t=frame.t%2400;
    const set=(param,x)=>param.setTargetAtTime(x,now,.12);
    const aloft=mode==='lookout', aboard=aloft||mode==='helm';
    const local=mode==='dock'?.11:mode==='chart'?.21:aboard?1:.65;
    const wind=c?.wind??frame.wind??0;
    const afloat=c?.where==='water';
    const speed=afloat?Math.abs(c.stw??c.speed??0):0;
    const active=!(document.hidden||frame.paused||(frame.kind==='live'&&!frame.open));
    set(this.master.gain,active?.58:0);
    if(!active)return;
    const sea=.69+.18*Math.sin(t*2.38)+.1*Math.sin(t*4.1)+.09*Math.cos(t*1.19);
    const weather=clamp(wind/6,0,2);
    set(this.wind.gain,(aloft?1.35:.89)*(.05+.61*weather));
    set(this.wind.tone,90+wind*18+sea*45);
    set(this.wind.pan,.49*Math.sin((c?.awa||0)*Math.PI/180));
    set(this.wire.gain,Math.pow(clamp(wind/11,0,1),2)*(.33+.06*sea)*local);
    set(this.wire.tone,650+wind*27+Math.sin(t*.8)*8);
    const waterLevel=c && !afloat ? 0 : 1;
    set(this.water.gain,waterLevel*(.11+.18*weather+speed*.33)*sea*(aloft?.29:1.)*local);
    set(this.water.tone,370+665*sea+speed*115);
    set(this.hiss.gain,waterLevel*(.012*weather+.022*speed*(1.28-sea)*local));
    set(this.hiss.tone,1644+196*speed);
    const motion=clamp(Math.abs(c?.rate||0)*.18+Math.abs(c?.heel||0)*.03,0,1);
    set(this.creak.gain,local*motion*(.27+.21*Math.sin(t*3.71)));
    set(this.creak.tone,263+68*Math.sin(t*1.22));
    if(now>this.nextWash && c?.where==='water'){
      this.burst(1450+610*random(),random()*1.7-.85,(.074+.031*speed)*local,1.15+random()*.91);
      this.nextWash=now+.46+random()*.78;
    }
    let shivering=0;
    for(const [name,sail] of Object.entries(c?.rig||{})){
      const old=this.state[name], cur=sail.state;
      const pan=clamp(-Math.sin(sail.wind*Math.PI/180)*.6,-.86,.86);
      if(old && old!==cur) {
        if(['full','drawing','aback'].includes(cur)&&!['full','drawing'].includes(old)){
          this.strike(name==='main'?92:132,.18*local,pan,timber);
          this.burst(744,pan,.64*local,.43);
        }
      }
      if(cur==='shivering'||cur==='luffing')shivering++;
      this.state[name]=cur;
    }
    set(this.canvas.gain,shivering?.11*local:0);
    if(shivering && now>this.nextFlap) {
      this.burst(820+random()*600,.33,.63*local,.17+random()*.23);
      this.strike(99+random()*35,.089*local,.25,timber);
      this.nextFlap=now+.14+random()*.37;
    }
    if(now>this.nextTackle && motion>.08) {
      this.strike(131+random()*38,.067*local,-.54,timber);
      this.nextTackle=now+2+random()*5;
    }
    if(frame.sound && now>this.lastBell && local>.4){
      const {pan,level}=frame.sound;
      const volume=level==='faint'?.052:level==='clear'?.136:.23;
      this.strike(536,volume*(aloft?1.18:.91),pan*.70,bronze);
      this.lastBell=now+3.2+random()*4.4;
    }
    if(!frame.sound)this.lastBell=-100;
  }
}
