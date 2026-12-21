/** The garden's shared, pure model. Only the world's kind calls advanceGarden or tendGarden.
 * No wall clock, ambient randomness, identity, messages, feeds or file writes live here. */
import { GARDEN_CATALOG as catalog } from "./base-house-built-in.ts";

export const CATALOG = catalog;
export type Species = keyof typeof catalog.species;
export type Origin = "planted" | "wind" | "animal" | "established" | "pod" | "forager";
export type Carrier = "wind" | "animal" | "pod";
/** Where a small forager lives. The critter's own state supplies it; plants only read it. */
export type ForagerHome = { patch: string; x: number; z: number };
/** One seed carried home: enough for a trail or a line of words, and nothing else. */
export type Carry = { tick: number; species: Species; from: ForagerHome; to: ForagerHome };
export type Stage = "seedling" | "growing" | "flowering" | "seeding" | "dormant";
export type Seed = { id: string; species: Species; origin: Origin; x: number; z: number; born: number };
export type Plant = Seed & { stage: Stage; height: number; growth: number; vigor: number; cycle: number; released: boolean; gathered: boolean };
export type Patch = { id: string; name: string; bounds: number[][]; moisture: number; shade: number; mulch: number; plants: Plant[]; seedBank: Seed[] };
export type Garden = { schema: 1; lastTick: number | null; tick: number; rng: number; serial: number; skipped: number; patches: Patch[]; seedStock: Record<Species, number>; dispersal: { wind: number; animal: number; pod?: number; forager?: number }; foragers?: { home: ForagerHome | null; population?: number }; carries?: Carry[] };
export const GARDEN_STEP_MS = 6 * 3_600_000;
export const MAX_CATCH_UP_STEPS = 64; // at most 16 model days in one collapsed core wake
export const MAX_SEEDS_PER_PATCH = 128;
export const MAX_STOCK = 64;
export const START_STOCK = 12;
export const FORAGE_REACH = 4; // metres from a forager's home to a ripe pod it will find
export const MAX_CARRIES = 8;
export const NEST_GROUND = 0.75; // metres from a carried seed's drop within which the ants' ground brings it up first
export const RECENT_CARRY_TICKS = 8; // two garden days; words and drawing use the same evidence window
const FORAGER_HOME: ForagerHome = {patch:"treeline-patch",x:-19.50,z:-4.55};
/** A row saved before a species existed has no jar for it: it reads as a full new jar, and is written on first use. */
export const stock = (g: Pick<Garden,"seedStock">, s: Species) => g.seedStock[s] ?? START_STOCK;
const INSET = 0.24; // the whole plant (including leaves) and the low edging fit inside its box
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const round = (x: number) => Math.round(x * 10000) / 10000;
export const speciesIs = (s: unknown): s is Species => typeof s === "string" && Object.hasOwn(catalog.species, s);
export const patchDesign = (id: string) => catalog.patches.find((p) => p.id === id);

function random(g: Garden): number {
  g.rng = (Math.imul(g.rng, 1664525) + 1013904223) >>> 0;
  return g.rng / 4294967296;
}

/** A finite set of stations leaves room for runners and a wild margin without ever extending the box. */
export function stations(p: Patch): { x: number; z: number }[] {
  const [[x0,z0],[x1,z1]] = p.bounds;
  const nx = Math.max(2, Math.floor((x1 - x0 - INSET * 2) / 0.38) + 1);
  const nz = Math.max(2, Math.floor((z1 - z0 - INSET * 2) / 0.38) + 1);
  const out: { x: number; z: number }[] = [];
  for (let z=0;z<nz;z++) for (let x=0;x<nx;x++) out.push({x:round(x0+INSET+(x1-x0-INSET*2)*x/(nx-1)),z:round(z0+INSET+(z1-z0-INSET*2)*z/(nz-1))});
  return out.slice(0,80);
}
const capacity = (p: Patch) => stations(p).length;
function vacant(g: Garden, p: Patch, wild: boolean): { x: number; z: number } | null {
  const slots = stations(p).filter((s) => !p.plants.some((v) => Math.hypot(s.x-v.x,s.z-v.z)<0.2));
  if (!slots.length) return null;
  const [[x0,z0],[x1,z1]] = p.bounds;
  const margin = (s: {x:number;z:number}) => Math.min(s.x-x0,x1-s.x,s.z-z0,z1-s.z)<0.3;
  const preferred = slots.filter((s) => margin(s) === wild);
  const from = preferred.length ? preferred : slots;
  return from[Math.floor(random(g)*from.length)]!;
}
/** Seed that fell or was dropped at a known spot comes up at the open station nearest it. No randomness. */
function nearVacant(p: Patch, at: {x:number;z:number}): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null, d = Infinity;
  for (const s of stations(p)) {
    if (p.plants.some((v) => Math.hypot(s.x-v.x,s.z-v.z)<0.2)) continue;
    const here = Math.hypot(s.x-at.x,s.z-at.z);
    if (here<d) {best=s;d=here;}
  }
  return best;
}
const seed = (g: Garden, species: Species, origin: Origin, at: {x:number;z:number}): Seed => ({id:`sprout-${++g.serial}`,species,origin,...at,born:g.tick});
function plant(s: Seed, growth = 0): Plant {
  const p: Plant = {...s,growth,stage:"seedling",height:0.035,vigor:0.85,cycle:0,released:false,gathered:false};
  shape(p,1);
  return p;
}
function shape(p: Plant, comfort: number): void {
  p.stage = comfort<0.16 ? "dormant" : p.growth<2 ? "seedling" : p.growth<6 ? "growing" : p.growth<10 ? "flowering" : p.growth<13 ? "seeding" : "dormant";
  const scale = p.stage==="seedling" ? 0.14+p.growth*0.12 : p.stage==="growing" ? 0.4+(p.growth-2)*0.15 : p.stage==="dormant" ? 0.24 : 1;
  p.height = round(Math.min(0.56,catalog.species[p.species].height*scale));
}
/** A species' two actual habitat preferences affect establishment, vigor and time to flower. */
export function suitability(p: Pick<Patch,"moisture"|"shade">, species: Species): number {
  const s = catalog.species[species];
  return clamp((1-Math.abs(p.moisture-s.moisture)/s.waterTolerance)*(1-Math.abs(p.shade-s.shade)/s.shadeTolerance),0.04,1);
}

export function initialGarden(): Garden {
  const g: Garden = {schema:1,lastTick:null,tick:0,rng:0x6a09e667,serial:0,skipped:0,patches:[],seedStock:Object.fromEntries(Object.keys(catalog.species).map((s) => [s,START_STOCK])) as Record<Species,number>,dispersal:{wind:0,animal:0}};
  supplyForagers(g);
  for (const design of catalog.patches) {
    const p: Patch = {id:design.id,name:design.name,bounds:structuredClone(design.bounds),moisture:design.moisture,shade:design.shade,mulch:design.mulch,plants:[],seedBank:[]};
    for (const [species, growth] of design.initial) {
      const at = vacant(g,p,false)!;
      p.plants.push(plant(seed(g,species as Species,"established",at),growth as number));
    }
    g.patches.push(p);
  }
  return g;
}

/** A wake adds the colony to an older row without consuming RNG or replacing any saved history.
 * Explicit home:null is a no-colony garden, including its optional, absent carry list. */
function supplyForagers(g: Garden): void {
  g.foragers ??= {home:{...FORAGER_HOME},population:3};
  if (g.foragers.home) {
    g.foragers.population ??= 3;
    g.carries ??= [];
  }
}

function introduce(g: Garden, source: Patch, p: Plant): void {
  const carrier = catalog.species[p.species].carrier as Carrier;
  if (carrier==="pod") return release(g,source,p);
  // A bird carries a berry toward cover; the authored breeze moves seed between the three small beds.
  // These read the catalog's beds BY POSITION: [0] the spring bed, [2] the treeline patch (the cover), and the breeze
  // cycles all three. Reordering or adding a bed in godot/data/garden-catalog.json would change the ecology with no
  // error, so test/garden-bed-order.test.ts pins the order.
  const targets = carrier==="animal" ? [g.patches[2]!,source,g.patches[0]!] : [g.patches[(g.tick+1)%3]!,source];
  const target = targets.find((t) => t.seedBank.length<MAX_SEEDS_PER_PATCH && suitability(t,p.species)>0.12);
  if (!target) return;
  const [[x0,z0],[x1,z1]] = target.bounds;
  target.seedBank.push(seed(g,p.species,carrier,{x:round(x0+INSET+random(g)*(x1-x0-INSET*2)),z:round(z0+INSET+random(g)*(z1-z0-INSET*2))}));
  g.dispersal[carrier] = Math.min(Number.MAX_SAFE_INTEGER,g.dispersal[carrier]+1);
  p.released = true; // counted only after a viable seed actually entered a bank
}

/** A violet's pod flings its seed a short way, so it stays in its own bed near its parent. The seed carries a
 * small fat body that foragers want: if one lives within reach, it takes the seed home and drops it there. */
function release(g: Garden, source: Patch, p: Plant): void {
  const home = g.foragers?.home;
  const bed = home && Math.hypot(home.x-p.x,home.z-p.z)<=FORAGE_REACH ? g.patches.find((t) => t.id===home.patch) : undefined;
  const target = bed ?? source, origin = bed ? "forager" as const : "pod" as const, centre = bed ? home! : p;
  if (target.seedBank.length>=MAX_SEEDS_PER_PATCH || suitability(target,p.species)<=0.12) return;
  const [[x0,z0],[x1,z1]] = target.bounds;
  const a = random(g)*Math.PI*2, r = bed ? 0.12+random(g)*0.2 : 0.25+random(g)*0.45;
  const at = {x:round(clamp(centre.x+Math.cos(a)*r,x0+INSET,x1-INSET)),z:round(clamp(centre.z+Math.sin(a)*r,z0+INSET,z1-INSET))};
  target.seedBank.push(seed(g,p.species,origin,at));
  g.dispersal[origin] = Math.min(Number.MAX_SAFE_INTEGER,(g.dispersal[origin]??0)+1);
  if (bed) g.carries = [...(g.carries??[]),{tick:g.tick,species:p.species,from:{patch:source.id,x:p.x,z:p.z},to:{patch:bed.id,...at}}].slice(-MAX_CARRIES);
  p.released = true;
}

function stepGarden(g: Garden): void {
  g.tick++;
  for (const p of g.patches) {
    const design = patchDesign(p.id)!;
    const shower = g.tick%28<3 ? 0.08 : 0;
    const target = clamp(design.moisture+shower+Math.sin(g.tick*Math.PI/14)*0.025);
    p.moisture = round(clamp(p.moisture+(target-p.moisture)*(0.16-p.mulch*0.1)));
    p.mulch = round(Math.max(design.mulch,p.mulch-0.0008));
    for (const v of p.plants) {
      const fit = suitability(p,v.species);
      v.vigor = round(clamp(v.vigor+(fit-v.vigor)*0.06,0.08,1));
      // Dormancy is a refuge. Established perennials don't turn absence into a dead bed.
      v.growth = round(v.growth+0.25*Math.max(0.06,fit)*(0.8+0.2*v.vigor));
      if (v.growth>=17) {v.growth=2;v.cycle++;v.released=false;v.gathered=false;}
      shape(v,fit);
      if (v.stage==="seeding" && !v.released) introduce(g,p,v);
    }
    const gone = new Set<Seed>();
    // The nest's ground: a carried seed with an open station within NEST_GROUND of where it was dropped comes up there,
    // before any other seed is tried and without a roll. Farther off it is an ordinary seed. No room is made for it.
    for (const s of p.seedBank) {
      if (s.origin!=="forager" || g.tick-s.born<2 || suitability(p,s.species)<=0.3 || p.plants.length>=capacity(p)) continue;
      const at = nearVacant(p,s);
      if (at && Math.hypot(at.x-s.x,at.z-s.z)<=NEST_GROUND) {p.plants.push(plant({...s,...at}));gone.add(s);}
    }
    for (const s of p.seedBank) {
      if (gone.has(s)) continue;
      const fit = suitability(p,s.species);
      if (g.tick-s.born>=2 && fit>0.3 && p.plants.length<capacity(p) && random(g)<fit*(0.14+p.mulch*0.08)) {
        const at = s.origin==="pod" || s.origin==="forager" ? nearVacant(p,s) : vacant(g,p,true);
        if (at) {p.plants.push(plant({...s,...at}));gone.add(s);continue;}
      }
      if (g.tick-s.born>=360) gone.add(s); // bounded viable bank, including quiet dormant seeds
    }
    p.seedBank = p.seedBank.filter((s) => !gone.has(s));
  }
}

/** Called only at the entity's scheduled wake. Very long gaps settle into the last 16 days, at finite cost. */
export function advanceGarden(g: Garden, now: number): Garden {
  supplyForagers(g);
  if (g.lastTick===null) {g.lastTick=now;return g;}
  const due = Math.max(0,Math.floor((now-g.lastTick)/GARDEN_STEP_MS));
  const skip = Math.max(0,due-MAX_CATCH_UP_STEPS);
  if (skip) {g.tick+=skip;g.skipped=Math.min(Number.MAX_SAFE_INTEGER,g.skipped+skip);}
  for (let i=skip;i<due;i++) stepGarden(g);
  g.lastTick += due*GARDEN_STEP_MS;
  return g;
}

export type GardenAct = "sow" | "water" | "mulch" | "gather" | "thin";
/** Validates fully before spending anything. The kind separately checks the actual actor and seen token. */
export function tendGarden(g: Garden, op: GardenAct, args: Record<string,unknown>): {ok:boolean;why?:string;words?:string} {
  const p = g.patches.find((p) => p.id===args.patch);
  if (!p) return {ok:false,why:"There is no garden bed by that name."};
  if (op==="sow") {
    if (!speciesIs(args.species)) return {ok:false,why:`Choose ${joinWords(Object.values(catalog.species).map((d) => d.name),"or")}.`};
    if (stock(g,args.species)<=0) return {ok:false,why:`There is no ${catalog.species[args.species].name} seed left to sow. Gather some when it ripens.`};
    if (p.plants.length>=capacity(p)) return {ok:false,why:"This small bed has no space for another plant. Its edges stay clear."};
    const at = vacant(g,p,false);
    if (!at) return {ok:false,why:"There is no open space in this bed."};
    g.seedStock[args.species] = stock(g,args.species)-1;
    p.plants.push(plant(seed(g,args.species,"planted",at)));
    return {ok:true,words:`Sown ${catalog.species[args.species].name} in ${p.name.toLowerCase()}. A small seedling marks the spot.`};
  }
  if (op==="water") {
    if (p.moisture>=0.99) return {ok:false,why:"The soil is already holding all the water it can."};
    p.moisture = round(clamp(p.moisture+0.24));
    return {ok:true,words:`Water sinks into ${p.name.toLowerCase()}. The soil is darker now.`};
  }
  if (op==="mulch") {
    if (p.mulch>=0.99) return {ok:false,why:"There is already a full cover of leaf mulch here."};
    p.mulch = round(clamp(p.mulch+0.24));
    return {ok:true,words:`A thin layer of leaves covers ${p.name.toLowerCase()}, slowing the loss of moisture.`};
  }
  if (op==="thin") {
    const volunteer = p.plants.filter((v) => v.origin!=="planted" && v.origin!=="established")
      .sort((a,b) => a.born-b.born || (a.id<b.id?-1:a.id>b.id?1:0))[0];
    if (!volunteer) return {ok:false,why:"There is no self-sown volunteer to thin in this bed."};
    p.plants.splice(p.plants.indexOf(volunteer),1);
    return {ok:true,words:`Lifted one self-sown ${catalog.species[volunteer.species].name} from ${p.name.toLowerCase()}, leaving a little space. Deliberate plantings remain.`};
  }
  const ripe = p.plants.filter((v) => v.stage==="seeding" && !v.gathered && stock(g,v.species)<MAX_STOCK);
  if (!ripe.length) return {ok:false,why:"There is no ripe seed to gather here yet, or its seed jar is full."};
  for (const v of ripe) {g.seedStock[v.species]=Math.min(MAX_STOCK,stock(g,v.species)+2);v.gathered=true;}
  return {ok:true,words:`Ripe seed gathered from ${p.name.toLowerCase()}. Some remains for the wind and small animals.`};
}

function joinWords(a: string[], last = "and"): string {return a.length<2 ? a[0]??"" : `${a.slice(0,-1).join(", ")} ${last} ${a.at(-1)}`;}
export function patchSummary(p: Patch, g?: Pick<Garden,"foragers"|"carries"|"tick">): string {
  const design = patchDesign(p.id)!;
  const soil = p.moisture>0.7 ? "damp" : p.moisture>0.45 ? "soft with moisture" : "dry at the surface";
  const details = Object.entries(catalog.species).flatMap(([s,d]) => {
    const plants = p.plants.filter((v) => v.species===s);
    if (!plants.length) return [];
    const count = (stage:Stage) => plants.filter((v) => v.stage===stage).length;
    const word = count("flowering") ? "in flower" : count("seeding") ? "holding ripe seed" : count("growing") ? "in leaf" : count("seedling") ? "putting out first leaves" : "resting low";
    return [`${d.name} ${word}`];
  });
  const ARRIVAL: Partial<Record<Origin,string>> = {wind:"wind-borne seed",animal:"seed carried by small animals",pod:"seed flung from a ripe pod",forager:"seed carried home by foragers"};
  const arrivals = Object.entries(ARRIVAL).flatMap(([o,words]) => p.seedBank.some((s) => s.origin===o) || p.plants.some((s) => s.origin===o) ? [words] : []);
  const scents = Object.entries(catalog.species).flatMap(([s,d]) => "scent" in d && p.plants.some((v) => v.species===s && v.stage==="flowering") ? [` ${d.scent}`] : []);
  const growth = joinWords(details);
  const home = g?.foragers?.home, carry = g?.carries?.at(-1);
  const colony = home?.patch===p.id ? " Three amber ants wander through the litter around a cool flat pebble, their home beneath it." : "";
  const trail = colony && carry?.to.patch===p.id && g!.tick>=carry.tick && g!.tick-carry.tick<=RECENT_CARRY_TICKS
    ? ` A faint seed trail leads toward the pebble, where the ants dropped ${catalog.species[carry.species].name} seed.` : "";
  return `${p.name}: ${design.feel}, ${soil}. ${growth?growth[0]!.toUpperCase()+growth.slice(1)+".":"Open soil waits between the edges."}${arrivals.length?` There is ${joinWords(arrivals)} in this bed.`:""}${scents.join("")}${p.mulch>0.3?" Leaves shelter the soil.":""}${colony}${trail}`;
}

export function gardenSnapshot(g: Garden) {
  return {schema:1,at:g.lastTick,tick:g.tick,day:Math.floor(g.tick/4),seedStock:Object.fromEntries(Object.keys(catalog.species).map((s) => [s,stock(g,s as Species)])),dispersal:{...g.dispersal},foragers:structuredClone(g.foragers),carries:structuredClone(g.carries),recentCarryTicks:RECENT_CARRY_TICKS,species:structuredClone(catalog.species),patches:g.patches.map((p) => ({...structuredClone(p),edging:patchDesign(p.id)!.edging,capacity:capacity(p),summary:patchSummary(p,g)}))};
}
export function nearbyGarden(actor: {kind:string;room:string|null;place:string|null;carried_by?:string|null}) {
  if (actor.kind!=="player" || actor.carried_by || actor.room!=="grounds") return [];
  return catalog.patches.filter((p) => p.tendFrom.includes(actor.place??"")).map((p) => ({patch:p.id,name:p.name,actions:["sow","water","mulch","gather","thin"]}));
}
