import { expect, test } from "bun:test";
import { advanceLife, LIFE_WAKE_MS, type Habitat, type LifeHub } from "../../interaction/life-habitats.ts";
import { callCalendar } from "../../interaction/life-calendar.ts";
import { lifeRun } from "../../interaction/life-habitats.ts";

const start = Date.UTC(2026, 11, 1, 20);
const end = start + LIFE_WAKE_MS;
function bed(id: string, emits = false): Habitat {
  return { id, desc: { kinds: { litter: emits ? {is:"store",loses_day:.25,loses_to:"edge:out"} : {is:"store",supplied_by:"in"} } },
    state:{ v:1,days:0,kinds:{litter:{amount:emits?100:0,unripe:0}} }, inputsPerDay:{} };
}
const edge = { from:"source",output:"out",to:"bed",input:"in",unit:"g" };
function world() {
  return { v:1,asOf:start,attemptedAt:start,habitats:[bed("bed"),bed("unused"),bed("source",true)],failure:null,exports:{source:{out:48}},connections:[edge] } satisfies LifeHub;
}
function amount(h:LifeHub,id:string) {return h.habitats.find(x=>x.id===id)!.state.kinds.litter!.amount;}
test("only this span's declared leaf export reaches its recipient; reading the same instant delivers nothing again",()=>{
  const h=advanceLife(world(),end), sent=h.exports.source!.out!-48;
  expect(h.failure).toBeNull();expect(sent).toBeGreaterThan(0);
  expect(amount(h,"bed")).toBeCloseTo(sent,6);
  expect(amount(h,"source")+amount(h,"bed")).toBeCloseTo(100,5);
  expect(amount(h,"unused")).toBe(0);
  expect(h.received?.bed?.in).toBeCloseTo(sent,6);
  expect(advanceLife(h,end)).toEqual(h);
});
test("a downstream failure rolls back source, receiver and counters together; retry agrees with uninterrupted",()=>{
  const h=world();
  const failed=advanceLife(h,end,req=>req.habitats.some(x=>x.id==="bed")?{ok:false,reason:"process"}:callCalendar(req,lifeRun()));
  expect(failed.failure).toBe("process");expect(failed.asOf).toBe(start);expect(failed.exports).toEqual(h.exports);
  expect(failed.habitats).toEqual(h.habitats);
  expect(advanceLife(failed,end)).toEqual(advanceLife(h,end));
});

test("a connection installed mid-interval starts there; historic exports stay in the source's lifetime book", () => {
  const old = world(), since = start + LIFE_WAKE_MS / 2;
  const without = advanceLife({ ...old, connections: [] }, since);
  const joined = advanceLife({ ...old, connections: [{ ...edge, since }] }, end);
  const sentAfterActivation = joined.exports.source!.out! - without.exports.source!.out!;
  expect(sentAfterActivation).toBeGreaterThan(0);
  expect(joined.received?.bed?.in).toBeCloseTo(sentAfterActivation, 6);
  expect(amount(joined, "bed")).toBeCloseTo(sentAfterActivation, 6);
});

test("reject a duplicated export, a missing input, and a material loop", () => {
  const h = world();
  expect(() => advanceLife({ ...h, connections: [edge, { ...edge, to: "unused" }] }, end)).toThrow();
  expect(() => advanceLife({ ...h, connections: [{ ...edge, input: "absent" }] }, end)).toThrow();
  const cycle = { ...h, habitats: h.habitats.map(b => ({
    ...b, desc: { kinds: { litter: { is: "store", loses_day: .1, loses_to: "edge:out", supplied_by: "in" } } },
  })), connections: [edge, { ...edge, from: "bed", to: "source" }] };
  expect(() => advanceLife(cycle, end)).toThrow();
});
