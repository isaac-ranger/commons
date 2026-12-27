/** Every small thing in the house is there to be loaded, light enough to be, and says who made it. */
import { expect, mock, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const BUILT = join(import.meta.dir, "../../home/web/built");
mock.module("three", () => require(join(BUILT, "vendor/three.module.min.js")));
const { things } = JSON.parse(readFileSync(join(BUILT, "things/things.json"), "utf8"));

test("each row has its file, a place, and whose it is", () => {
  expect(new Set(things.map((t: any) => t.id)).size).toBe(things.length);
  for (const t of things) {
    const f = join(BUILT, "things", t.file);
    expect(existsSync(f), t.id).toBe(true);
    expect(statSync(f).size, `${t.id} is too heavy`).toBeLessThan(1_000_000);
    expect(t.in, t.id).toMatch(/^(house|World_(lookout|river|trailhead|scaffold|observatory|after-rain))$/);
    expect(t.at.length === 3 && t.at.every((n: any, i: number) => Number.isFinite(n) || (i === 1 && n === "ground")), t.id).toBe(true);
    for (const k of ["name", "detail", "by", "from"]) expect(t[k]?.length, `${t.id} has no ${k}`).toBeGreaterThan(0);
  }
});

test("a thing stands on its lowest point, at the height it was asked for, wherever its own middle is", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { stand } = await import(join(BUILT, "things.js"));
  const flask = new THREE.Group(); flask.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.95, 0.4)));   // its middle at nought
  const box = new THREE.Box3().setFromObject(stand(THREE, flask, { id: "f", at: [2, 0.5, 3], tall: 0.31, turn: 30 }));
  expect(box.min.y).toBeCloseTo(0.5, 5); expect(box.max.y).toBeCloseTo(0.81, 5);
  expect((box.min.x + box.max.x) / 2).toBeCloseTo(2, 5);
});

test("a bowl with some gone shows as many as there are, the top ones gone first, and never loses the bowl", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { showParts } = await import(join(BUILT, "things.js"));
  const bowl = new THREE.Group(); bowl.name = "walnut-bowl";
  for (let i = 1; i <= 13; i++) { const n = new THREE.Object3D(); n.name = `walnut-${i}`; n.position.y = (i * 7) % 13; bowl.add(n); }
  const shown = () => bowl.children.filter((o: any) => o.visible);
  expect(showParts(bowl, "walnut-", 13)).toBe(false);
  expect(showParts(bowl, "walnut-", 7)).toBe(true); expect(shown().length).toBe(7); expect(Math.max(...shown().map((o: any) => o.position.y))).toBe(6);
  showParts(bowl, "walnut-", 0); expect(shown().length).toBe(0); expect(bowl.visible).toBe(true);
  showParts(bowl, "walnut-", 13); expect(shown().length).toBe(13);
});

test("what's in the picture is in the words: a thing set down is a fixture of its room, seen from somewhere, or a kind tells it", () => {
  const walk = (room: string) => JSON.parse(readFileSync(join(BUILT, `../../../godot/data/walk/${room}.json`), "utf8"));
  for (const t of things.filter((t: any) => !t.told_by)) {
    const w = walk(t.room), f = w.fixtures.find((f: any) => f.id === t.id);
    expect(f?.detail?.length, `${t.id}: nobody who walks into ${t.room} by words would know it's there`).toBeGreaterThan(0);
    expect(Object.values(w.places).some((p: any) => p.see?.includes(t.id)), `${t.id} can't be seen from anywhere in ${t.room}`).toBe(true);
  }
});

test("a thing set on the ground stands on the ground that's there", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { stand } = await import(join(BUILT, "things.js"));
  const pear = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const box = new THREE.Box3().setFromObject(stand(THREE, pear, { id: "p", at: [-125, "ground", 21] }, (x: number, z: number) => x + z + 110));
  expect(box.min.y).toBeCloseTo(6, 5);
});

test("a thing with an `only` isn't there till the house has said so, nor once the house stops telling of it", async () => {
  const THREE = await import(join(BUILT, "vendor/three.module.min.js")), { createThings } = await import(join(BUILT, "things.js")), { GLTFLoader } = await import(join(BUILT, "vendor/loaders/GLTFLoader.js"));
  const was = globalThis.fetch, load = GLTFLoader.prototype.loadAsync, row = { in: "house", at: [0, 0, 0] };
  try {
    globalThis.fetch = (async () => Response.json({ things: [{ ...row, id: "wren", file: "w.glb", follows: "cactus-wren", only: { at: "sill" } }, { ...row, id: "bowl", file: "b.glb", follows: "nuts", parts: "walnut-" }] })) as any;
    GLTFLoader.prototype.loadAsync = async () => ({ scene: new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)) });
    const house = new THREE.Group(), all = createThings(THREE); await all.arrive("house", house);
    const seen = () => house.children.filter((o: any) => o.visible).map((o: any) => o.name.slice(6)).sort().join(" "), at = (at: string | null) => all.set([{ id: "cactus-wren", state: { at } }]);
    expect(seen(), "before the first answer").toBe("bowl");
    at("sill"); expect(seen()).toBe("bowl wren");
    all.set(undefined); expect(seen(), "an answer that didn't come says nothing about her").toBe("bowl wren");
    all.set([]); expect(seen(), "an answer without her").toBe("bowl");
    at("sill"); at("away"); expect(seen()).toBe("bowl"); at("sill"); at(null); expect(seen()).toBe("bowl");
  } finally { globalThis.fetch = was; GLTFLoader.prototype.loadAsync = load; }
});
