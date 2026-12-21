/** One row, one ordinary world wake, both clients. A look is never a simulation step. */
import type { Kind, Verb } from "../core.ts";
import { advanceGarden, CATALOG, gardenSnapshot, GARDEN_STEP_MS, initialGarden, nearbyGarden, patchSummary, tendGarden, type Garden, type GardenAct } from "../../../../interaction/garden.ts";

export const GARDEN_ID = "grounds-garden";
const available = (ctx: any): Garden | null => ctx.entity(GARDEN_ID).kind==="garden" ? ctx.entity(GARDEN_ID).data.garden??null : null;
const unavailable = () => ({ok:false,unavailable:true,why:"The garden is unavailable. Its last drawn view may be out of date."});
const acts = Object.fromEntries((["sow","water","mulch","gather","thin"] as GardenAct[]).map((op) => [`garden.${op}`, {
  seen:"acts", requireSeen:true,
  run(actor,args,ctx) {
    const g = available(ctx);
    if (!g) return unavailable();
    if (!nearbyGarden(actor).some((p) => p.patch===args.patch)) return {ok:false,why:"Tend a bed from the spring, river landing or south stone, or the treeline path beside it. Walk there first."};
    const result = tendGarden(g,op,args);
    if (!result.ok) return result;
    const changed = ctx.update(GARDEN_ID,{garden:g});
    return changed.ok ? {...result,garden:gardenSnapshot(g),nearby:nearbyGarden(actor)} : unavailable();
  },
} satisfies Verb]));

const garden: Kind = {
  kind:"garden",
  seeds:() => [{id:GARDEN_ID,room:"grounds",place:null,data:{garden:initialGarden()}}],
  startupWake:(e,now) => e.data.garden.foragers===undefined ? now : null,
  nextWake:(e,now) => e.data.garden.foragers===undefined || e.data.garden.lastTick===null ? now : e.data.garden.lastTick+GARDEN_STEP_MS,
  onWake(e,ctx) {ctx.set({garden:advanceGarden(e.data.garden,ctx.now)});},
  describe(e,viewer) {
    if (viewer.room!=="grounds") return undefined;
    const p = CATALOG.patches.find((p) => p.seeFrom.includes(viewer.place));
    const g = e.data.garden as Garden;
    return p ? patchSummary(g.patches.find((x) => x.id===p.id)!,g) : undefined;
  },
  verbs:{
    "garden.read":{seen:"none",keepAwake:false,why:"Reading copies the persisted garden. It never advances time, rerolls seeds, wakes a body or changes its row.",run(actor,_args,ctx){
      const g = available(ctx);
      return g ? {ok:true,garden:gardenSnapshot(g),nearby:nearbyGarden(actor)} : unavailable();
    }},
    ...acts,
  },
};
export default garden;
