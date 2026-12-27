/** One avatar choice. Its home appearance has no separate identity to select. */
import { expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { figureFor, loadFigures } from "../../home/web/shared/figure-pick.js";
import { avatarShiftLine, loadAvatarCatalog, selfAvatarSummary, validateAvatarChoice, visibleMindForm } from "../mind-forms.ts";

const BUILT = join(import.meta.dir, "../../home/web/built");
mock.module("three", () => require(join(BUILT, "vendor/three.module.min.js")));
const home = { file: "tree.glb", as: "a tree", look: "A lamp hangs on a bough." };
const lamp = { kind: "shape", of: "ann", walksAs: "ann", file: "lamp.glb", when: "seated", atHome: ["lookout"], as: "a lamp" };

async function pair(homeShape: unknown) {
  const sample = { figures: { ann: { kind: "skeletal" }, "ann-lamp": { ...lamp, homeShape } } };
  const dir = mkdtempSync(join(tmpdir(), "form-"));
  try {
    const householdFile = join(dir, "bodies.json");
    writeFileSync(householdFile, JSON.stringify(sample));
    const book = loadAvatarCatalog({ householdFile });
    const page = await loadFigures(new URL("https://example.invalid/"), async (url: URL) =>
      Response.json(url.pathname.includes("household/") ? sample : {}));
    return { book, page };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("the same owner, saved id and walker, even at home", async () => {
  const { book, page } = await pair(home);
  const owners = new Set(["ann", "pat"]);
  expect(validateAvatarChoice("ann", "mind", owners, book)).toEqual({ ok: true, avatar: "ann-lamp" });
  expect(validateAvatarChoice("ann", "tree", owners, book).ok).toBe(false);
  expect(validateAvatarChoice("pat", "ann-lamp", owners, book).ok).toBe(false);
  expect(figureFor("pat", page, "ann-lamp")).toBeNull();
  expect(figureFor("ann", page, "ann-lamp", { hands: true }).id).toBe("ann");
  const fig = figureFor("ann", page, "ann-lamp");
  expect(fig.homeShape.url).toBe("https://example.invalid/household/tree.glb");
  expect(fig.homeShape.lift).toBe(0);
  expect(fig.walker.id).toBe("ann");
  const here = (room: string, seated: boolean, asleep = false, inTransit = false) =>
    visibleMindForm("ann-lamp", { room, seated, asleep, inTransit }, book);
  expect(here("kitchen", true)?.noun).toBe("a lamp");
  expect(here("kitchen", true, true)).toBeNull();
  expect(here("lookout", false, false, true)).toBeNull();
  expect(here("lookout", true)?.look).toBe(home.look);
  expect(here("lookout", false, true)?.noun).toBe("a tree");
  expect(here("halls", false)).toBeNull();
  expect(here("kitchen", true)?.noun).toBe("a lamp");
  const form = book.mindForms["ann-lamp"]!;
  const visible = here("lookout", false)!;
  expect(selfAvatarSummary("ann", form.id, { form, visible })).toContain("Ann (as a tree)");
  expect(selfAvatarSummary("ann", form.id, { form, visible: null })).toContain("as a tree at rest");
  expect(avatarShiftLine("Ann", { avatar: form.id, form_noun: form.noun, form_home_short: visible.short,
    form_when: form.when, form_at_home: form.atHome, showing_now: false })).toContain("as a tree in");
});

test("missing or incomplete home records keep the ordinary shape in both readers", async () => {
  for (const bad of [null, { file: "tree.glb" }, { ...home, file: "../tree.glb" }, { ...home, as: "" }]) {
    const { book, page } = await pair(bad);
    expect(visibleMindForm("ann-lamp", { room: "lookout" }, book)?.noun).toBe("a lamp");
    expect(figureFor("ann", page, "ann-lamp").homeShape).toBeFalsy();
  }
});

test("the destination is known at departure, but the tree waits until the walk ends", async () => {
  const { byTurns } = await import(join(BUILT, "bodies.js"));
  const THREE = await import(join(BUILT, "vendor/three.module.min.js"));
  const part = (height: number) => ({ height, obj: new THREE.Group(), idle() {}, settle() {}, move() {}, dispose: mock(() => {}) });
  const light = part(0.6), tree = part(0.85), walking = part(1.8);
  const rig = byTurns(light, walking, lamp, tree);
  let t = 0;
  const run = (steps: number) => {
    for (let i = 0; i < steps; i++) {
      rig.idle(t += 1 / 60, 1 / 60);
      expect([light, tree, walking].filter(r => r.obj.visible).length).toBeLessThanOrEqual(1);
    }
    return [light, tree, walking].map(r => r.obj.visible);
  };
  rig.setWhere({ room: "kitchen" });
  rig.settle("sit");
  expect(run(40)).toEqual([true, false, false]);
  rig.move(1.4);
  rig.setWhere({ room: "lookout" });
  expect(run(3)).toEqual([true, false, false]);
  expect(run(60)).toEqual([false, false, true]);
  rig.move(0);
  rig.settle("stand");
  expect(run(50)).toEqual([false, false, true]);
  expect(run(48)).toEqual([false, true, false]);
  expect(rig.height).toBe(tree.height);
  rig.settle("lie");
  expect(run(5)).toEqual([false, true, false]);
  rig.move(1.4);
  rig.setWhere({ room: "halls" });
  expect(run(60)).toEqual([false, false, true]);
  rig.setWhere({ room: "living" });
  rig.move(0);
  rig.settle("sit");
  expect(run(110)).toEqual([true, false, false]);
  rig.dispose();
  for (const r of [light, tree, walking]) expect(r.dispose).toHaveBeenCalledTimes(1);
});

test("a cut changes shape at the new spot, including when it interrupts a walk", async () => {
  const { makeBody } = await import(join(BUILT, "bodies.js"));
  const THREE = await import(join(BUILT, "vendor/three.module.min.js"));
  // Small self-contained scenes let the real loader, body and clock run without a renderer.
  const shape = (name: string) => {
    const scene = { asset: { version: "2.0" }, scenes: [{ nodes: [0] }], scene: 0, nodes: [{ name }] };
    return { kind: "shape", url: "data:model/gltf+json," + encodeURIComponent(JSON.stringify(scene)) };
  };
  const b = makeBody("ann", "#ffffff");
  const v = (x: number) => new THREE.Vector3(x, 0, 0);
  const visible = (name: string) => {
    let found = false;
    b.root.traverseVisible((part: { name: string }) => { if (part.name === name) found = true; });
    return found;
  };
  let t = 0;
  const run = (frames: number) => { for (let i = 0; i < frames; i++) b.idle(t += 1 / 60, 1 / 60); };
  try {
    expect(await b.dress({ ...lamp, ...shape("lamp"), walker: shape("walk"), homeShape: shape("tree") })).toBe(true);
    b.settle("sit");
    b.setWhere({ room: "kitchen" });
    run(90);
    expect(visible("lamp")).toBe(true);
    b.move([v(6)], { unseen: true });
    b.setWhere({ room: "lookout" });
    run(12);
    expect(b.root.position.x).toBe(0);
    expect(visible("lamp")).toBe(true);
    expect(visible("tree")).toBe(false);
    run(48);
    expect(b.root.position.x).toBe(6);
    expect(visible("tree")).toBe(true);
    b.move([v(20)]);
    run(30);
    expect(visible("walk")).toBe(true);
    b.move([v(4)], { unseen: true });
    b.setWhere({ room: "living" });
    run(150);
    expect(b.moving).toBe(false);
    expect(visible("lamp")).toBe(true);
    expect(visible("tree")).toBe(false);
  } finally { b.dispose(); }
});
