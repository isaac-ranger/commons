// Small things somebody has set down in the house: a bowl on the tea table, a flask by a stone, a bird on a rail. The rooms themselves are baked and take a build to change; these are a row each in
// things/things.json, which says how to add one, and they come after the house has. One that won't load leaves its place empty and
// says so in the console: nobody's room waits on a teaspoon.
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";

/** Stand a model at a row's place: its size first, then its turn, then its lowest point on what it stands on ("ground": the land there). */
export function stand(THREE, model, row, groundAt = () => 0) {
  const root = new THREE.Group(), box = new THREE.Box3().setFromObject(model); root.name = `thing:${row.id}`; root.userData.thing = row;
  const k = row.tall ? row.tall / (box.max.y - box.min.y) : row.scale ?? 1;
  model.scale.multiplyScalar(k); model.position.multiplyScalar(k); model.position.y -= box.min.y * k; root.add(model);
  const [x, y, z] = row.at; root.position.set(x, (y === "ground" ? groundAt(x, z) : y) - (row.sink ?? 0), z); root.rotation.y = ((row.turn ?? 0) * Math.PI) / 180;
  return root;
}

/** A bowl with some gone: its parts, called `parts` and a number, go from the top down till there are `n`. True if that changed anything. */
export function showParts(root, parts, n) {
  const all = [], numbered = new RegExp(`^${parts}\\d+$`);   // the number matters: the bowl itself is called walnut-bowl
  root.traverse((o) => { if (numbered.test(o.name)) all.push(o); });
  let moved = false;
  all.sort((a, b) => a.position.y - b.position.y).forEach((o, i) => { if (o.visible !== i < n) { o.visible = i < n; moved = true; } });
  return moved;
}

export function createThings(THREE, { placed = () => {}, changed = () => {}, groundAt } = {}) {
  const base = new URL("./things/", import.meta.url), loader = new GLTFLoader();
  const rows = fetch(new URL("things.json", base)).then((r) => (r.ok ? r.json() : { things: [] })).then((j) => j.things).catch(() => []);
  const down = [];   // what's been set down, and what the house last told of the things they follow
  const told = new Map(); let now = new Set();   // `now`: the ones in its latest answer
  /** Make it as the house last told it: as many as there are, and there only while its `only` holds. One with an `only` is out of sight
   *  till the house has said so, and once it stops telling of it, so nobody arrives ahead of herself. True if that
   *  changed the picture. */
  const follow = (root) => {
    const { follows, parts, only } = root.userData.thing, state = told.get(follows), was = root.visible;
    const fewer = !!parts && Number.isInteger(state?.count) && showParts(root, parts, state.count);
    if (only) root.visible = now.has(follows) && Object.entries(only).every(([k, v]) => state[k] === v);
    return fewer || root.visible !== was;
  };
  /** Load a row's model and set it down. */
  const setDown = async (row, parent) => {
    try {
      const root = stand(THREE, (await loader.loadAsync(new URL(row.file, base).href)).scene, row, groundAt);
      follow(root); parent.add(root); down.push(root); placed(root);
    } catch (e) { console.warn("thing failed", row.id, e); }
  };
  /** Rows that say `waits` aren't sent for till the house first says they're there: an oak at four ages, of which one reader sees one. */
  const waiting = [];
  const called = ({ row }) => now.has(row.follows) && Object.entries(row.only ?? {}).every(([k, v]) => told.get(row.follows)?.[k] === v);
  const callUp = () => { for (let i = waiting.length; i--;) if (called(waiting[i])) { const [w] = waiting.splice(i, 1); setDown(w.row, w.parent).then(changed); } };
  return {
    /** The chairs that go back, a few times a second while they do: `laid`, from each place to how far its sitter has gone, 0 to 1. A chair
     *  with nobody in it comes up by itself. A row says which places tip it (`leans.at`) and which of its parts move: [part, "x" to turn or
     *  "y" to slide, upright, laid back], in degrees or metres. */
    lean(laid, dt) {
      let moved = false;
      for (const root of down) {
        const l = root.userData.thing.leans; if (!l) continue;
        const to = laid.get(l.at) ?? 0, was = root.userData.laid ?? -1, k = was < 0 ? to : was + Math.max(-dt / 0.5, Math.min(dt / 1.2, to - was)); if (k === was) continue;
        root.userData.laid = k; moved = true;
        const e = k * k * (3 - 2 * k);
        for (const [part, way, up, back] of l.parts) { const o = root.getObjectByName(part), v = up + (back - up) * e; if (!o) continue; if (way === "y") o.position.y = v; else o.rotation.set((v * Math.PI) / 180, 0, 0); }
      }
      if (moved) changed();
    },
    /** What the house says is there now (/api/things), for the rows that `follows` one of them. */
    set(list) {
      if (!list) return;   // no answer: whatever was so still is
      now = new Set(); for (const t of list) if (t?.state) { told.set(t.id, t.state); now.add(t.id); }
      if (down.filter(follow).length) changed();
      callUp();
    },
    /** Whatever belongs in this part of the house ("house", or a keeper's scene), set down in it. */
    async arrive(where, parent) {
      await Promise.all((await rows).filter((r) => r.in === where).map((row) => (row.waits ? void waiting.push({ row, parent }) : setDown(row, parent))));
      callUp();
    },
  };
}
