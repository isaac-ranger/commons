/**
 * Second bodies.
 * A second figure is worn only by the one it belongs to, and the circles always have light where the body is.
 */
import { expect, test } from "bun:test";
import { figureFor } from "../../home/web/shared/figure-pick.js";
import { circlesRig } from "../../home/web/built/circles.js";
import * as THREE from "../../home/web/built/vendor/three.module.min.js";

const own = { id: "ann" }, second = { id: "ann-lamp", of: "ann" }, generic = { id: "v1" };
const cat = { figures: { ann: own, "ann-lamp": second, v1: generic }, generic: ["v1"] };

test("a second figure is its owner's alone, and is left ashore where hands are wanted", () => {
  expect(figureFor("ann", cat, "ann-lamp")).toBe(second);
  expect(figureFor("ann", cat, null)).toBe(own);
  expect(figureFor("ann", cat, "ann-lamp", { hands: true })).toBe(own);
  expect(figureFor("bob", cat, "ann-lamp")).toBeNull();   // not hers for him, and nobody chooses another for him either
  expect(figureFor("ann-lamp", cat)).toBeNull();   // nor by being called it
});

test("the circles keep a light where the body is, all the way along a walk that bends and then goes on further", () => {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), root = new THREE.Group(), rig = circlesRig({}), dt = 1 / 30;
  root.add(rig.obj);
  let t = 0, dark = 0, jump = 0, lastY: number | null = null, frames = 0;
  const lit = () => {
    root.updateMatrixWorld(true); let here = false;
    rig.obj.traverse((o: any) => {
      if (o.name !== "light" || !o.visible || !o.parent.visible) return;
      const c = o.getWorldPosition(V(0, 0, 0)), r = o.getWorldScale(V(0, 0, 0)).x * 0.215;
      if (Math.hypot(c.x - root.position.x, c.z - root.position.z) < r + 0.02) here = true;
    });
    return here;
  };
  const go = (path: any[], more?: { at: number; path: any[] }) => {
    rig.way(root.position, path); rig.move(1.05, 1);
    for (let i = 0; path.length; i++) {
      if (more && i === more.at) { path = [...path, ...more.path]; rig.way(root.position, path, { after: true }); rig.move(1.05, 1); more = undefined; }
      const to = path[0], d = to.distanceTo(root.position);
      root.rotation.y = Math.atan2(to.x - root.position.x, to.z - root.position.z);
      if (d <= 1.05 * dt) { root.position.copy(to); path.shift(); if (!path.length) rig.move(0); } else root.position.lerp(to, (1.05 * dt) / d);
      rig.idle((t += dt), dt, root); frames++;
      if (!lit()) dark++;
      const y = rig.lineAt(rig.state.s).y; if (lastY !== null) jump = Math.max(jump, Math.abs(y - lastY)); lastY = y;
    }
  };
  for (let i = 0; i < 30; i++) rig.idle((t += dt), dt, root);
  go([V(3, 0, 0), V(3, 0, 4)], { at: 90, path: [V(0, 0, 4)] });
  expect(frames).toBeGreaterThan(250);
  expect({ dark, smooth: jump < 0.06 }).toEqual({ dark: 0, smooth: true });
  for (let i = 0; i < 120; i++) rig.idle((t += dt), dt, root);
  expect({ busy: rig.busy, lit: lit() }).toEqual({ busy: false, lit: true });   // at rest it's one lit circle, and the page may rest too
});
