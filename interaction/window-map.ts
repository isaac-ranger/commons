import { listWalks, readWalk } from "./walks.ts";

// Authored connectivity for the person's window, without words, live lines, occupants or marks.
// Walks marked out_of_humans_way (the nook under the stairs: engine/house.json) keep their place keys with no ways in or out.
export function wayGraph(WALKS: string): Record<string, {room:string;place:string}[]> {
  const graph: Record<string, {room:string;place:string}[]> = {};
  const walks = listWalks(WALKS).map((r) => readWalk(WALKS, r)).filter(Boolean);
  const courtesy = new Set(walks.filter(w=>w.out_of_humans_way===true).map(w=>w.room));
  for(const walk of walks){
    for(const [id,p] of Object.entries<any>(walk.places??{}))
      graph[`${walk.room}/${id}`]=courtesy.has(walk.room)?[]:Object.values<string>(p.ways??{}).filter(v=>!v.startsWith("@")).map(v=>{const [room,place]=(v.includes("/")?v:`${walk.room}/${v}`).split("/");return {room,place};}).filter(t=>!courtesy.has(t.room));
  }
  return graph;
}

