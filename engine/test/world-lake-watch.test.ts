import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseHouse } from "../../interaction/base-house.ts";
import { WorldCore } from "../src/world/core.ts";
import { lakeKind } from "../src/world/kinds/lake.ts";
import { atTheWheel, visibleDecks, dressDecks } from "../src/world/lake-deck.ts";
import { readingOf, lakeFrame } from "../src/world/kinds/lake-craft.ts";
import { LakeTrack, reading } from "../../home/web/lake/track.js";
import { sailSetting, windAngle } from "../../home/web/lake/canvas-cut.js";

const at=Date.parse("2026-12-11T20:00:00Z");
const hull={id:"pilot/all hands",name:"All Hands",owner:"pilot",kind:"sailing boat",where:"water",
  x:-1093,y:60,z:0,hdg:90,at:at/1000,why:"out",east_m_s:2,north_m_s:1,up_m_s:0,
  speed_m_s:2.24,length_m:26,turn_deg_s:-3,hands:{helm:"jo",navigator:"ell",note:"secret"}};
const rig=Object.fromEntries(["jib","fore","main","mizzen"].map(name=>[name,{
  angle:-25,set:.75,state:"drawing",drive:2300,side:-200,wind:-90,notes:"secret"}]));
const gear={id:hull.id,rig,heel:5,helm:.2,stw:2,awa:90,wind:6,from:180,depth:4.5,
  beam:7,period:1.04,waves:.08,air:[0,-6],gusts:[[9,15,-20,30,.5,2],["secret"]],orders:"secret"};
const publicReading=readingOf(JSON.stringify({v:1,observed_at:new Date(at).toISOString(),seq:1,open:true,
  rate:1,hour:12,holds_for:{beat_s:10},craft:[hull]}),lakeFrame()!,at);

test("The helm and camera can turn between ordinary map fixes, without changing a checkpoint",()=>{
  const pose={at:at/1000+.25,x:11,y:12,z:.3,hdg:101.125,east_m_s:1,north_m_s:-2,
    up_m_s:.25,turn_deg_s:3,speed_m_s:2.24};
  const marked=Object.freeze({...hull});
  const [updated]=atTheWheel([marked],[{id:hull.id,pose:{...pose,inbox:"private"}}],at+250);
  expect(updated).toEqual({...hull,...pose});
  expect(marked.hdg).toBe(90);
  const next=readingOf(JSON.stringify({v:1,observed_at:new Date(at+250).toISOString(),seq:2,open:true,
    rate:1,hour:12,holds_for:{beat_s:10},craft:[updated]}),lakeFrame()!,at+250);
  expect(next.craft[0]).toMatchObject({heading_deg:101.1,east_m_s:1,south_m_s:2,up:.3,at_ms:at+250});
  expect(next.craft[0]).not.toHaveProperty("hands");
  const bad=[null,{},[{id:"another ship",pose}],[{id:hull.id}],...[{hdg:NaN},{z:Infinity},
    {at:at/1000-.25},{at:at/1000+3},{turn_deg_s:"3"}].map(delta=>[{id:hull.id,pose:{...pose,...delta}}])];
  for(const sample of bad)expect(atTheWheel([marked],sample,at+250)[0]).toBe(marked);
  expect(atTheWheel([marked],[{id:hull.id,pose}],at+2200)[0]).toBe(marked);
  const single={...marked,hands:undefined};
  expect(atTheWheel([single],[{id:hull.id,pose}],at+250)[0]).toBe(single);
});

test("On watch reads the brace as ship.yard_words does, and still shows hanging canvas in a calm",()=>{
  expect(sailSetting("main",{angle:-55,set:1})).toBe("35° · port wind · 100%");
  expect(sailSetting("fore",{angle:37,set:.25})).toBe("53° · starboard wind · 25%");
  expect(sailSetting("main",{angle:-2,set:.5})).toBe("Squared · 50%");
  expect(sailSetting("jib",{angle:20,set:.5})).toBe("Sheet 20° · 50%");
  const still={...gear,rig:{...rig,main:{...rig.main,state:"hanging",drive:0,side:0}}};
  const rows=dressDecks(publicReading.craft,visibleDecks([hull],[still],at),()=>null);
  const lake=reading({things:[{kind:"lake",state:{lake_craft:{known:true,open:true,craft:rows,
    fresh_until_ms:at+25000}}}]},at);
  expect(lake?.craft[0]?.rig).toMatchObject({main:{state:"hanging"},mizzen:{state:"drawing"}});
  expect(windAngle({state:"hanging",wind:72,angle:44})).toBe(0);
});

test("A station change and a yard movement can arrive without a position fix",()=>{
  const one=visibleDecks([hull],[gear],at);
  const other={...gear,rig:{...rig,main:{...rig.main,angle:35}}};
  const two=visibleDecks([{...hull,hands:{helm:"ell"}}],[other],at+250);
  expect(one[0]?.hands).toEqual({helm:"jo",navigator:"ell"});
  expect(two[0]?.hands).toEqual({helm:"ell"});
  expect(two[0]?.rig?.main?.angle).toBe(35);
  expect(JSON.stringify(one)).not.toContain("secret");
  expect(publicReading.craft[0]).not.toHaveProperty("hands");
  expect(visibleDecks([{...hull,hands:undefined}],[gear],at)).toEqual([]);
  expect(visibleDecks([hull],[{...gear,id:"a different boat"}],at)[0]).not.toHaveProperty("rig");
  expect(visibleDecks([hull],[{...gear,wind:NaN}],at)[0]).not.toHaveProperty("rig");
});

test("Only the world's overview reader gets station figures. Command answers and inboxes stay private",()=>{
  const folder=mkdtempSync(join(tmpdir(),"deck-world-"));
  const homes=join(folder,"homes.json");
  writeFileSync(homes,JSON.stringify({homes:{jo:"commons/porch",ell:"commons/porch"}}));
  const lake=lakeKind({command:()=>["never-started"],runDir:()=>folder});   // a lake that is on; only its share is asked, so nothing starts
  const decks=visibleDecks([hull],[gear],at);
  const row={reading:publicReading,loaded_epoch:1,decks,answered:["secret"],events:["secret"]};
  const kind={kind:"lake",beyondItsRoom:true,seeds:()=>[{id:"lake",room:null,place:null,data:row}],share:lake.share};
  const core=new WorldCore({folder:join(folder,"world"),walks:baseHouse({}).walks,homes,now:()=>at,
    kinds:[kind],overviewFor:["jo"],log:()=>{}});
  try{
    const view=(name:string,page:boolean)=>core.thingsFor(name,{page});
    expect(core.apply("ell",{op:"avatar",avatar:"v2-wayfarer"}).ok).toBe(true);
    const owner=view("jo",true);
    expect(JSON.stringify(owner)).not.toContain("secret");
    expect(JSON.stringify(owner)).toContain('"avatars":{"ell":"v2-wayfarer"}');
    expect(JSON.stringify(view("jo",false))).not.toContain('"deck"');
    const other=JSON.stringify(view("ell",true));
    expect(other).toContain("All Hands");
    expect(other).not.toContain('"deck"');
    expect(other).not.toContain('"hands"');
    expect(core.entity("lake")!.data.reading).toEqual(publicReading);
  } finally{core.close();rmSync(folder,{recursive:true,force:true});}
});

test("The live camera sees world fixes on the lake survey, drops the crew on expiry and never invents it",()=>{
  const g=visibleDecks([hull],[gear],at);
  const craft=dressDecks(publicReading.craft,g,()=>null);
  const track=new LakeTrack();
  function give(rows:unknown[],time=at) {
    track.receive(reading({things:[{kind:"lake",state:{lake_craft:{known:true,open:true,craft:rows,fresh_until_ms:at+25000}}}]},time));
  }
  give(craft);
  const seen=track.sample(at+2000,.01).active;
  expect([seen.x,seen.z,seen.hdg]).toEqual([-1089,-62,84]);
  expect(seen.hands.helm).toBe("jo");
  expect(seen.rig.main.angle).toBe(-25);
  expect(track.sample(at+11000,.1).active.hands).toBeFalsy();
  expect(track.sample(at+11000,.1).active.depth).toBeFalsy();
  expect(track.sample(at+11000,.1).frame.gusts).toHaveLength(0);
  expect(track.sample(at+28000,.1).active.rig).toBeFalsy();
  expect(track.sample(at+28000,.1).active.stw).toBeFalsy();
  expect(track.sample(at+28000,.1).active.lastKnown).toBe(true);
  give(publicReading.craft);
  const plain=track.sample(at+3000,.1).active;
  expect(plain.rig).toBeUndefined();
  expect(plain.hands).toBeUndefined();
  give(craft);
  expect(track.sample(at+4000,.1).active.hands.helm).toBe("jo");
  track.receive(null,true);
  const away=track.sample(at+4250,.1);
  expect(away.frame.away).toBe(true);
  expect(away.active).toBeUndefined();
  expect(track.paths.size).toBe(0);
  give(craft);
  expect(track.sample(at+4500,.1).frame.away).toBe(false);
  give([]);
  expect(track.sample(at+5000,.1).active).toBeUndefined();
});
