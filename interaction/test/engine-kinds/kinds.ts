// The driver's promise to any kind, as three kinds that exist only to hold it to it. Part of the root: hashed with it, because a
// feed that doesn't really hang would pass. A kind is { kind, nextWake?, onWake?, onEvent?, read? }; ctx.set writes the entity's data.
import { VERSION } from "./dep.ts";
type E = { id: string; place: string; data: Record<string, any> };
type Ctx = { now: number; set(d: Record<string, unknown>): void; entity(id: string): E };
export default [
  {
    kind: "probe",
    nextWake: (e: E, now: number) => (e.data.woke ? null : e.data.wakeIn ? (e.data.born ?? now) + e.data.wakeIn : null),
    onWake: (e: E, ctx: Ctx) => ctx.set({ woke: (e.data.woke ?? 0) + 1, sawVehicleAt: ctx.entity("verdemere").place, version: VERSION }),
    onEvent: (e: E, ev: { world: { kind: string; who?: string } }, ctx: Ctx) =>
      ctx.set({ noticed: [...(e.data.noticed ?? []), `${ev.world.who}-${ev.world.kind}`], version: VERSION }),
  },
  { kind: "thrower", nextWake: (e: E, now: number) => (e.data.born ?? now) + (e.data.wakeIn ?? 0), onWake: () => { throw new Error("a kind that fails"); } },
  { kind: "hung-feed", nextWake: (e: E, now: number) => (e.data.born ?? now) + (e.data.wakeIn ?? 0), deadlineMs: 50, read: () => { console.error("hung-feed: asked, and not answering"); return new Promise(() => {}); } },
];
