// The lake's craft on the page (the human behind this repository: "an overhead view of the lake
// where I can see the ships and vehicles you all drive as you drive them").
//
// The lake's rule (lake-craft.js) says where each craft is this frame, from the fixes the lake tells the world (state.lake_craft); this
// draws her there. Her model is in craft/ (bow +z, keel at y 0), by her name; a craft with no model there is
// drawn by her kind and size (shared/small-craft.js). From far up a 4 m boat is a speck on a lake 2.5 km across, so each also has, on the water round
// her, a ring in her owner's colour (the household's light for them, as the rest of the page draws it), her name
// beside it, and behind her the last two minutes of her track. Close to, those fade and she is only herself.
//
// Only what the lake has told is drawn: an unknown lake has no boats (words() says so), and a craft whose lake has shut or gone quiet
// lies where she was last known, her ring and name greyed and her track no longer growing.
import { frame } from "./lake-craft.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { lightOf } from "../shared/common.js";
import { smallCraft } from "../shared/small-craft.js";
const TRACK_S = 120, TRACK_EVERY_S = 1;   // how much of her way stays drawn behind her, and how often a point of it is laid
const slug = (name) => name.toLowerCase().trim().replace(/\s+/g, "-");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function createCraft(THREE, { scene, camera }) {
  const group = new THREE.Group(); group.name = "lake-craft"; scene.add(group);
  const overlay = new THREE.Group(); overlay.name = "lake-craft-marks"; scene.add(overlay);   // rings, names, tracks: kept out of the water's mirror
  const shown = new Map(), drawn = new Map(), loader = new GLTFLoader(), models = new Map();
  const base = new URL("./craft/", import.meta.url);
  const records = fetch(new URL("craft.json", base)).then((r) => (r.ok ? r.json() : { craft: {} })).then((j) => j.craft ?? {}).catch(() => ({}));
  let lc = null, level = 0, lastMs = 0, now = [];
  const v = new THREE.Vector3();

  /** Her model, loaded once for all who share it; a plain hull of her size where there is none. */
  function modelFor(c) {
    const ship = c.kind === "sailing boat" && c.length_m >= 20;         // a square-rigger under any name has the ship's model
    const key = ship ? "all-hands" : slug(c.name);
    if (!models.has(key)) models.set(key, records.then((rec) => {
      const r = rec[key];
      if (!r) return null;
      return loader.loadAsync(new URL(r.glb, base).href).then((g) => ({ scene: g.scene, draft: r.draft_m ?? 0 })).catch(() => null);
    }));
    return models.get(key);
  }
  function standIn(c, colour) {
    const boat = smallCraft(THREE, { id: c.id, name: c.name, kind: c.kind, length: c.length_m, span: c.span_m }, colour), g = new THREE.Group();
    boat.root.rotation.y = Math.PI; g.add(boat.root);                 // the models here point their bows the other way
    return { scene: g, draft: 0, pose: boat.pose };
  }
  function label(text, colour) {
    const c = document.createElement("canvas"), x = c.getContext("2d"), px = 28;
    x.font = `600 ${px}px Georgia, serif`;
    const w = Math.ceil(x.measureText(text).width) + 28;
    c.width = w; c.height = px + 20;
    x.font = `600 ${px}px Georgia, serif`;
    x.fillStyle = "rgba(20, 24, 22, 0.72)"; x.beginPath(); x.roundRect(0, 0, w, c.height, 10); x.fill();
    x.fillStyle = colour; x.fillRect(0, c.height - 4, w, 4);
    x.fillStyle = "#f4efe4"; x.textBaseline = "middle"; x.fillText(text, 14, c.height / 2 - 1);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, sizeAttenuation: false, depthTest: false, transparent: true }));
    s.renderOrder = 20; s.userData.aspect = w / c.height; s.center.set(0, 0);
    return s;
  }
  function make(c) {
    const colour = lightOf(c.owner), root = new THREE.Group(); root.name = `craft:${c.id}`; group.add(root);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), new THREE.MeshBasicMaterial({ color: colour, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.renderOrder = 19; overlay.add(ring);
    const tag = label(`${c.name} · ${cap(c.owner)}`, colour); overlay.add(tag);
    const track = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.75, depthWrite: false }));
    track.renderOrder = 18; track.frustumCulled = false; overlay.add(track);
    const d = { root, ring, tag, track, colour, points: [], laid: 0, model: null };
    modelFor(c).then((m) => {
      const got = m ?? standIn(c, colour), inst = m ? got.scene.clone(true) : got.scene;
      inst.position.y = -got.draft;   // her waterline on the water's surface (a craft in the air has no draft)
      inst.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      if (drawn.get(c.id) === d) { d.model = inst; d.pose = got.pose; root.add(inst); }
    });
    return d;
  }
  function drop(id) {
    const d = drawn.get(id); if (!d) return;
    group.remove(d.root); overlay.remove(d.ring, d.tag, d.track);
    d.ring.geometry.dispose(); d.ring.material.dispose(); d.tag.material.map.dispose(); d.tag.material.dispose(); d.track.geometry.dispose(); d.track.material.dispose();
    drawn.delete(id);
  }

  /** Each frame: carry every craft on by the lake's rule, and size her marks for how far the eye is. */
  function update(ms) {
    const dt = lastMs ? Math.min(1, (ms - lastMs) / 1000) : 0; lastMs = ms;
    now = frame(shown, lc, Date.now(), dt);
    const ids = new Set(now.map((p) => p.id));
    for (const id of [...drawn.keys()]) if (!ids.has(id)) drop(id);
    const t = Date.now() / 1000;
    for (const p of now) {
      let d = drawn.get(p.id); if (!d) { d = make(p); drawn.set(p.id, d); }
      const y = level + p.up;
      d.root.position.set(p.x, y, p.z); d.root.rotation.y = Math.PI - (p.heading_deg * Math.PI) / 180;
      d.pose?.({ hdg: p.heading_deg, from: lc.wind?.from_deg, wind: Number.isFinite(lc.wind?.speed_kn) ? lc.wind.speed_kn * 0.514444 : undefined, speed: Math.hypot(p.east_m_s, p.south_m_s), climb: p.up_m_s, lamp: p.lamp }, dt);
      const far = camera.position.distanceTo(v.set(p.x, y, p.z)), seen = THREE.MathUtils.smoothstep(far, 90, 260);
      // the ring: about 25 pixels across wherever the eye is, never inside her own length; on the water under her, or under a craft aloft
      const r = Math.max((p.length_m ?? p.span_m ?? 4) * 0.8, far * 0.0065);
      d.ring.position.set(p.x, level + Math.min(p.up, 2.4) + 0.05, p.z); d.ring.scale.setScalar(r);
      d.ring.material.opacity = 0.85 * seen; d.ring.visible = seen > 0.01;
      d.ring.material.color.set(p.last_known ? "#9a9a92" : d.colour);
      d.tag.position.set(p.x, y + 2, p.z);
      // beside her ring, not over her: to its right, or to its left in the right part of the picture, so her name stays in it
      v.set(p.x, y, p.z).project(camera); d.tag.center.set(v.x > 0.3 ? 1.08 : -0.08, -0.35); d.tag.material.opacity = seen; d.tag.visible = seen > 0.01;
      const hgt = 0.019; d.tag.scale.set(hgt * d.tag.userData.aspect, hgt, 1);
      d.tag.material.color.set(p.last_known ? "#b0b0a8" : "#ffffff");
      // her track: a point a second while she is under way, two minutes of them
      if (!p.last_known && t - d.laid >= TRACK_EVERY_S) {
        d.laid = t; const q = d.points[d.points.length - 1];
        if (!q || Math.hypot(q[0] - p.x, q[2] - p.z) > 0.3) d.points.push([p.x, level + Math.min(p.up, 2.4) + 0.08, p.z, t]);
        while (d.points.length && t - d.points[0][3] > TRACK_S) d.points.shift();
        d.track.geometry.setAttribute("position", new THREE.Float32BufferAttribute(d.points.flatMap((q) => [q[0], q[1], q[2]]).concat([p.x, level + Math.min(p.up, 2.4) + 0.08, p.z]), 3));
      }
      d.track.material.opacity = 0.75 * seen; d.track.visible = seen > 0.01 && d.points.length > 0;
    }
  }
  return {
    group, overlay, update,
    /** state.lake_craft as the world gives it, or null. */
    set(next) { lc = next ?? null; },
    /** The lake's own zero in the house's heights: the ground's still level for "the lake" (-0.30), which a craft's up is measured from.
     *  Never the waters row's live level: a fix's up already carries the lake's rise, so adding the live level counts it twice. */
    setLevel(y) { if (Number.isFinite(y)) level = y; },
    /** Whether anything is under way, so the page keeps its pace while she moves. */
    get moving() { return now.some((p) => !p.last_known && (Math.abs(p.east_m_s) + Math.abs(p.south_m_s) + Math.abs(p.up_m_s) > 0.01 || Math.abs(p.turn_deg_s) > 0.01)); },
    /** What a page should say of the lake's craft: never silent about not knowing. */
    words() {
      if (!lc || lc.known !== true) return "The lake isn't telling where its craft are.";
      if (!now.length) return lc.open ? "No craft are out on the lake." : "The lake is shut, and no craft are out.";
      const live = now.filter((p) => !p.last_known).length;
      return live ? `${live} craft out on the lake.` : `The lake isn't telling just now: ${now.length} craft where they were last known.`;
    },
  };
}
