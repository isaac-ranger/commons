/** The Verdemere's laws by themselves: no file, no lock, no process. The tool's own tests (boat*.test.ts) hold what she does through
 *  tools/boat.ts; these hold that the laws can run anywhere, which is what lets the engine keep her. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boatLaws, Refused, type Chart, type State } from "../boat-laws.ts";

const chart: Chart = {
  version: 1, home: "berth",
  places: { berth: { name: "the berth", berth: true }, pool: { name: "the pool" } },
  edges: { out: { from: "berth", to: "pool", name: "the channel", metres: 200, oars: true } },
};
function laws(start = 1_000_000) {
  let t = start;
  return { tick: (ms: number) => { t += ms; }, l: boatLaws({ chart, now: () => t, wind: () => null, fog: () => ({ known: false }) as any }) };
}
const act = (l: ReturnType<typeof boatLaws>, s: State, verb: string, what: string, by: string) =>
  l.move(s, l.settle(s), verb, what, { by, act: what ? `${verb} ${what}` : verb });

test("she sails on what she's handed: two oars, two strokes, she's come in, and nothing touched the disk", () => {
  const { l, tick } = laws();
  let s = l.fresh();
  s = act(l, s, "raise", "", "wren").s;
  s = act(l, s, "untie", "", "wren").s;
  s = act(l, s, "aboard", "", "ellis").s;
  s = act(l, s, "course", "out", "wren").s;
  expect(l.where(s)).toBe("out@0.00");
  expect(l.waitingOn(s).sort()).toEqual(["ellis", "wren"]);
  s = act(l, s, "pull", "", "wren").s;
  expect(l.waitingOn(s)).toEqual(["ellis"]);
  tick(1000);
  const landed = act(l, s, "pull", "", "ellis");
  expect(landed.said).toContain("The stroke lands: 1 of 2");
  s = landed.s;
  for (const by of ["wren", "ellis"]) s = act(l, s, "pull", "", by).s;
  expect(l.settle(s).at).toBe("pool");
  expect(l.settle(s).arrived?.place).toBe("pool");
});

test("a refused move throws its reason and leaves her as she was", () => {
  const { l } = laws();
  const s = l.fresh();
  const was = JSON.stringify(s);
  expect(() => act(l, s, "course", "out", "wren")).toThrow(Refused);
  expect(() => act(l, s, "course", "out", "wren")).toThrow("she's tied up; untie her first");
  expect(() => act(l, s, "nonsense", "", "wren")).toThrow(`"nonsense" isn't something she does`);
  expect(JSON.stringify(s)).toBe(was);
});

test("the laws read no file and start no process; the tool beside them does, so this can tell", () => {
  const laws = readFileSync(join(import.meta.dir, "..", "boat-laws.ts"), "utf8");
  const tool = readFileSync(join(import.meta.dir, "..", "..", "tools", "boat.ts"), "utf8");
  const reach = /node:fs|process\.(exit|env|argv)|Bun\.(file|write|spawn)|console\./;
  expect(tool).toMatch(reach);
  expect(laws).not.toMatch(reach);
});

// Why a pull can go without `seen` ("seen: none is an open door on any mutating verb", so say what's behind it).
test("a pull retried after a lost reply: on the same stroke nothing moves; after it landed it's the next stroke's, which can't pass the leg's end", () => {
  const { l } = laws();
  let s = l.fresh();
  s = act(l, s, "untie", "", "wren").s;
  s = act(l, s, "aboard", "", "ellis").s;
  s = act(l, s, "course", "out", "wren").s;
  s = act(l, s, "pull", "", "wren").s;
  const held = JSON.stringify(s);
  expect(() => act(l, s, "pull", "", "wren")).toThrow("you've pulled this stroke; it waits on ellis");
  expect(JSON.stringify(s)).toBe(held);
  s = act(l, s, "pull", "", "ellis").s; // the stroke lands; the reply is lost, and ellis sends it again
  const retried = act(l, s, "pull", "", "ellis");
  expect(retried.s.leg!.stroke!.done).toBe(1); // no further: the next stroke waits on wren
  expect(l.waitingOn(retried.s)).toEqual(["wren"]);

  // Alone there's nobody to wait on, so a retry is one more stroke of 100 m: the cost, said out loud. It stops at the end of the leg.
  s = act(l, retried.s, "ship", "", "wren").s;                // wren's oar in: ellis's stroke 2 lands, and the leg is done
  expect(l.settle(s).at).toBe("pool");
  expect(() => act(l, s, "pull", "", "ellis")).toThrow();
  expect(l.settle(s).at).toBe("pool");
});
