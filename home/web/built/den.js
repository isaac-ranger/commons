/** The den, as the page stands it: three carpeted steps down, seats turned round a television, and one small lamp. The room and what's in
 *  it are models (den/, made from one plan); here is only where it's parked, what's lit, and when it's fetched.
 *
 *  It's a room of its own, parked off by itself like the keepers' (parked.js opens it; its eyes and seats are in approach-frames.json, "World_den"), because in the
 *  house it stands in a gap nobody can see into from anywhere but the hall. Its measurements are the plan's: x -1.8 to 1.8, z -3.6 (the hall) to 2.4, and y = 0 is
 *  the hall's floor, so the floor you sit on is at -0.39. The television's own light is television.js. */
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { createTelevision } from "./television.js";

export const POCKET = "World_den", ROOM = "den";
export const AT = { x: 3000, y: 0, z: 9000 }, SET = { x: 0, y: -0.39, z: 1.45, turn: 180 };
const PIECES = ["den-room", "den-seats"];

export function createDen(world) {
  const { THREE } = world, root = new THREE.Group(), loader = new GLTFLoader(), base = new URL("./den/", import.meta.url);
  root.name = POCKET; root.position.set(AT.x, AT.y, AT.z);
  const lamp = (color, power, reach, x, y, z) => { const l = new THREE.PointLight(color, power, reach, 1.6); l.position.set(x, y, z); root.add(l); return l; };
  const corner = lamp("#ffb066", 3.4, 7, -1.5, 0.8, 1.52), hall = lamp("#ffc98a", 1.1, 5, 0.9, 1.5, -3.25), fill = lamp("#c9a284", 1.3, 9, 0.2, 1.9, -1.2);
  const television = createTelevision(world, { x: AT.x + SET.x, y: AT.y + SET.y, z: AT.z + SET.z, turn: SET.turn });
  root.userData.lamps = { corner, hall, fill };
  /** Sent for the first time somebody sets off for it. A piece that doesn't come leaves its place empty and says so; the room opens without it. */
  root.userData.fetch = () => (root.userData.coming ??= Promise.all([
    ...PIECES.map(async (name) => { const { scene } = await loader.loadAsync(new URL(`${name}.glb`, base).href); scene.name = name; root.add(scene); return scene; }),
    (async () => { const { scene } = await loader.loadAsync(new URL("television-den.glb", base).href); scene.name = "den-television"; scene.position.set(SET.x, SET.y, SET.z); scene.rotation.y = (SET.turn * Math.PI) / 180; root.add(scene); television.wear(scene); })(),
  ].map((p) => p.catch((e) => console.warn("the den: a piece didn't come", e)))).then(() => {
    const shade = root.getObjectByName("den-lamp-shade"); if (shade) for (const m of [shade.material].flat()) { m.emissive?.set("#ff9c4a"); m.emissiveIntensity = 0.85; }
    const pane = root.getObjectByName("den-hall-window"); if (pane) for (const m of [pane.material].flat()) { m.emissive?.set("#a8702f"); m.emissiveIntensity = 0.35; m.transparent = true; m.opacity = 0.92; }
    const table = root.getObjectByName("den-table"); if (table) for (const m of [table.material].flat()) { m.roughness = 1.35; m.envMapIntensity = 0.6; }   // from the steps the set's straight across it, and a white advert made it paper
    root.updateMatrixWorld(true);
  }));
  world.standPocket(root);
  return { root, television };
}
