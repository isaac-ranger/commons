// Thin: the same live house on a machine with no graphics card to speak of. The picture is a plate rendered once from the built house
// (home/tools/plates.cjs); this page only lays live things over it. Each plate carries its camera, so a place in the house lands on
// the right pixel. Who, where, the talk and going are ../shared/common.js, the same file Built uses.
import { $, cap, safe, FLOOR, lightOf, hourOf, createHome, pictureUnavailable } from "../shared/common.js";
import { tagName } from "../shared/names.js";

const home = createHome(), { state } = home;
window.home = home; window.go = home.go;
const SIDES = ["north", "east", "south", "west"], ROOF = 13.2;
const look = { kind: "house", side: "north", room: null, hour: "day" };
let data = null, plate = null, fire = false, air = null, garden = null;
const board = $("#board"), over = $("#over"), pins = $("#pins");

/** A point in the house, in metres, to a pixel on the current plate. */
function px(x, y, z) {
  const m = plate.viewProj, w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * plate.w, y: (-(m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5) * plate.h, front: w > 0, depth: w };
}
const ground = (x, z, key) => data.ground[key] ?? 0;
const boxOf = (r) => { const fs = r.floors ?? [r.floor]; return { x0: r.x, x1: r.x + r.w, y0: Math.min(...fs) * FLOOR, y1: (Math.max(...fs) + 1) * FLOOR, z0: r.z, z1: r.z + r.d }; };
/** The outline a box makes on the plate: its eight corners, and the hull around them. */
function hull(b) {
  const pts = [b.x0, b.x1].flatMap((x) => [b.y0, b.y1].flatMap((y) => [b.z0, b.z1].map((z) => px(x, y, z)))).sort((p, q) => p.x - q.x || p.y - q.y);
  const cross = (o, a, c) => (a.x - o.x) * (c.y - o.y) - (a.y - o.y) * (c.x - o.x), half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half(pts.slice().reverse())];
}

/** Scale the board (the plate's own size) to cover the stage, as a picture fills a frame. */
function fit() {
  if (!plate) return;
  const W = $("#stage").clientWidth, H = $("#stage").clientHeight, s = Math.max(W / plate.w, H / plate.h);
  board.style.width = plate.w + "px"; board.style.height = plate.h + "px";
  board.style.transform = `translate(${(-plate.w * s) / 2}px, ${(-plate.h * s) / 2}px) scale(${s})`;
  board.style.setProperty("--inv", (1 / s).toFixed(4));
  return s;
}
addEventListener("resize", () => { fit(); paint(); });

/** Put the right plate up (cross-fading from the last), then everything that lies over it. */
function show() {
  if (!data) return;
  const id = look.kind === "room" ? `room-${look.room}-${look.hour === "night" ? "night" : "day"}` : look.kind === "land" ? `land-${look.hour}` : `house-${look.side}-${look.hour}`;
  const next = data.plates.find((p) => p.id === id); if (!next) return;
  const a = $("#plate"), b = $("#plate2"), src = `plates/${next.file}`;
  if (plate && plate.id !== next.id) { b.src = a.src; b.style.transition = "none"; b.style.opacity = 1; requestAnimationFrame(() => { b.style.transition = ""; b.style.opacity = 0; }); }
  plate = next; a.src = src; a.alt = look.kind === "room" ? home.roomLabel(look.room) : look.kind === "land" ? "The land around the house" : `The house from the ${look.side}`;
  $("#back").hidden = look.kind !== "room";
  fit(); paint();
  if (look.kind === "house") for (const s of SIDES) new Image().src = `plates/house-${s}-${look.hour}.jpg`;   // the other sides, ready for a turn
}

function tag(cls, text, p, extra = "") { return `<button class="tag ${cls}" ${extra} style="transform: translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(var(--inv)) translate(-50%, -100%)">${text}</button>`; }

/** Everything live, laid over the plate: the rooms you can click, each of us as a light and a name, the flags, the smoke. */
function paint() {
  if (!plate || !state.house) return;
  const rooms = state.house.layout.rooms.filter((r) => r.id !== "nook"), inRoom = look.kind === "room", dusk = look.hour === "day" ? 0.35 : look.hour === "dusk" ? 0.6 : 0.8;
  let svg = "", html = "";
  if (look.kind === "house") {
    for (const r of rooms.map((r) => ({ r, d: px(r.x + r.w / 2, boxOf(r).y1, r.z + r.d / 2).depth })).sort((a, b) => b.d - a.d).map((o) => o.r))   // far ones first, so the near room is the one you touch
      svg += `<polygon data-room="${safe(r.id)}" points="${hull(boxOf(r)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}"><title>${safe(home.roomLabel(r.id))}</title></polygon>`;
  }
  const count = {}, taken = [];
  for (const w of state.walkers) {
    const s = home.spotOf(w.at, ground); if (!s) continue;
    if (inRoom && w.at.room !== look.room) continue;
    if (look.kind === "land" && !s.outside) continue;   // from this far off, everyone indoors is one count on the Home flag
    const n = (count[w.at.room] = (count[w.at.room] ?? 0) + 1) - 1, col = lightOf(w.name);
    const x = s.x + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 1.1, z = s.z + Math.ceil(n / 2) * 0.5, body = px(x, s.y + 1.25, z);
    if (!body.front) continue;
    const top = inRoom ? px(x, s.y + 2.6, z) : px(x, s.outside ? s.y + 7 : ROOF + n * 0.2, z);
    if (!inRoom && s.room) {                       // the room glows with whoever is in it
      const c = px(s.room.x + s.room.w / 2, s.y + 1.8, s.room.z + s.room.d / 2), e = px(s.room.x + s.room.w, s.y + 1.8, s.room.z + s.room.d), size = Math.max(60, Math.hypot(e.x - c.x, e.y - c.y) * 2.6);
      html += `<i class="glow${w.asleep ? " asleep" : ""}" style="left:${c.x.toFixed(1)}px; top:${c.y.toFixed(1)}px; width:${size.toFixed(0)}px; height:${size.toFixed(0)}px; --who:${col}; --strength:${(w.asleep ? 0.25 : dusk).toFixed(2)}"></i>`;
    }
    html += `<i class="spark" style="left:${body.x.toFixed(1)}px; top:${body.y.toFixed(1)}px; --who:${col}"></i>`;
    svg += `<line x1="${body.x.toFixed(1)}" y1="${body.y.toFixed(1)}" x2="${top.x.toFixed(1)}" y2="${top.y.toFixed(1)}" stroke="${col}"/>`;
    let y = top.y; for (const o of taken) if (Math.abs(o.x - top.x) < 84 && Math.abs(o.y - y) < 22) y = o.y - 24;
    taken.push({ x: top.x, y });
    html += tag(`person${w.asleep ? " asleep" : ""}${w.name === state.me ? " me" : ""}`, `<i></i>${safe(cap(w.name))}${w.asleep ? " <small>asleep</small>" : ""}`, { x: top.x, y }, `data-who="${safe(w.name)}" style2="--who:${col}"`).replace('style2="', 'data-c="').replace('style="', `style="--who:${col}; `);
  }
  if (look.kind === "house") for (const r of rooms) {   // room names, where there is space
    const b = boxOf(r), p = px(r.x + r.w / 2, b.y1 + 0.4, r.z + r.d / 2), label = tagName(state.house, r.id), w = label.length * 6.4 + 18;
    if (p.x < 30 || p.x > plate.w - 30 || p.y < 110 || p.y > plate.h - 60 || taken.some((o) => Math.abs(o.x - p.x) < (o.w ?? 90) / 2 + w / 2 + 4 && Math.abs(o.y - p.y) < 24)) continue;
    taken.push({ x: p.x, y: p.y, w }); html += tag("room", safe(label), { x: p.x, y: p.y + 9 }, `data-go="${safe(r.id)}"`);
  }
  if (!inRoom) for (const [room, place, label] of [["lighthouse", "foot", "The lighthouse"], ["hammock", "camp", "The hammock"], ["ridge", "cab-door", "The lookout trail"], ["farside", "far-cab", "The far side"], ["grounds", "north-gate", "The north gate"], ["house", null, "Home"]]) {
    if ((room === "house") !== (look.kind === "land") && room === "house") continue;
    if (room === "grounds" && look.kind === "land") continue;
    const s = room === "house" ? { x: 3, z: 0, y: 13 } : state.house.places[`${room}/${place}`]; if (!s || !("x" in s)) continue;
    const p = px(s.x, room === "house" ? 22 : ground(s.x, s.z, `${room}/${place}`) + 9, s.z);
    const home_ = room === "house" ? state.walkers.filter((w) => home.roomOf(w.at.room)).length : 0;
    if (p.front && p.x > 40 && p.x < plate.w - 40 && p.y > 100 && p.y < plate.h - 60) html += tag("place", room === "house" && home_ ? `${safe(label)} · ${home_} in` : safe(label), p, `data-go="${safe(room)}"${place ? ` data-place="${safe(place)}"` : ""}`);
  }
  if (fire && look.kind === "house") {            // smoke rises to where a point ten metres up and downwind falls on this plate
    const w = air?.wind?.from != null ? air.wind : null;   // (a calm comes with no heading: its smoke goes straight up, as with no wind known)
    const to = w ? ((w.from + 180) * Math.PI) / 180 : 0, lean = w ? Math.min(16, 1.2 + w.kn * 0.9) : 0;
    const c = px(data.chimney.x, data.chimney.y + 0.3, data.chimney.z), e = px(data.chimney.x + Math.sin(to) * lean, data.chimney.y + 10, data.chimney.z - Math.cos(to) * lean);
    for (let i = 0; i < 6; i++) html += `<i class="puff" style="left:${c.x.toFixed(1)}px; top:${c.y.toFixed(1)}px; --sx:${(e.x - c.x).toFixed(0)}px; --sy:${(e.y - c.y).toFixed(0)}px; animation-delay:${(-i * 1.5).toFixed(1)}s"></i>`;
  }
  if (garden?.patches?.length && look.kind === "house") {
    const gy = ground(0, 0, garden.at) + 0.05;
    for (const p of garden.patches) {
      const [[x0, z0], [x1, z1]] = p.bounds;
      const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => px(x, gy, z));
      if (!corners.every((pt) => pt.front)) continue;
      svg += `<path class="garden-bed" data-sign="${safe(p.sign)}" data-patch="${safe(p.id)}" d="M ${corners.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" L ")} Z"/>`;
      if (p.hasAnts && p.home) {
        for (const c of p.carries) {
          const from = px(c.from.x, gy + 0.05, c.from.z), to = px(c.to.x, gy + 0.05, c.to.z);
          if (from.front && to.front) svg += `<line class="garden-trail" x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}"/>`;
        }
        const peb = px(p.home.x, gy + 0.05, p.home.z);
        if (peb.front) {
          svg += `<circle class="garden-pebble" cx="${peb.x.toFixed(1)}" cy="${peb.y.toFixed(1)}" r="4.5"/>`;
          for (const [dx, dy] of [[-7, -3], [6, -4], [2, 6]]) svg += `<circle class="garden-ant" cx="${(peb.x + dx).toFixed(1)}" cy="${(peb.y + dy).toFixed(1)}" r="2.2"/>`;
        }
      } else if (p.hasPod) {
        for (const s of [...p.podSeeds, ...p.podPlants].slice(0, 10)) {
          const sp = px(s.x, gy + 0.05, s.z);
          if (sp.front) svg += `<circle class="garden-seed-pod" cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="2.8"/>`;
        }
      }
      const center = px((x0 + x1) / 2, gy + 0.35, (z0 + z1) / 2);
      if (center.front) html += `<span class="garden-chip" data-sign="${safe(p.sign)}" data-patch="${safe(p.id)}" style="transform: translate(${center.x.toFixed(1)}px, ${(center.y + 18).toFixed(1)}px) scale(var(--inv)) translate(-50%, 0%)">${safe(cap(p.name))} · ${safe(p.label)}</span>`;
    }
  }
  if (air?.vis != null && air.vis < 8000) html += `<i class="haze" style="opacity:${(0.65 * (1 - air.vis / 8000)).toFixed(2)}"></i>`;   // real fog, when the world says so
  over.setAttribute("viewBox", `0 0 ${plate.w} ${plate.h}`); over.innerHTML = svg; pins.innerHTML = html;
}

home.view = {
  show: paint,
  lookAt(room) {
    if (home.roomOf(room)) Object.assign(look, { kind: "room", room }); else Object.assign(look, { kind: room === "grounds" ? "house" : "land", room: null });
    show();
  },
  setSky(sky) { look.hour = hourOf(sky.elevation_deg); if (data) show(); },
  setFire(lit) { fire = lit; paint(); },
  setAir(a) { air = a; paint(); },
  setGarden(g) { garden = g; paint(); },
};
over.addEventListener("click", (e) => { const p = e.target.closest("polygon"); if (p) home.go(p.dataset.room); });
over.addEventListener("mousemove", (e) => {
  const p = e.target.closest("polygon"); if (!p) { $("#hover").textContent = ""; return; }
  const who = state.walkers.filter((w) => w.at.room === p.dataset.room).map((w) => cap(w.name));
  $("#hover").textContent = `${home.roomLabel(p.dataset.room)}${who.length ? `: ${who.join(", ")}` : ", empty"}. Click to go in.`;
});
pins.addEventListener("click", (e) => {
  const t = e.target.closest(".tag"); if (!t) return;
  if (t.dataset.go === "house") { Object.assign(look, { kind: "house", room: null }); return show(); }
  if (t.dataset.who) return home.goTo(t.dataset.who);
  home.go(t.dataset.go, t.dataset.place);
});
$("#views").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const v = b.dataset.view, i = SIDES.indexOf(look.side);
  if (v === "land") Object.assign(look, { kind: "land", room: null });
  else { Object.assign(look, { kind: "house", room: null }); if (v === "turn-left") look.side = SIDES[(i + 1) % 4]; if (v === "turn-right") look.side = SIDES[(i + 3) % 4]; }
  show();
});
addEventListener("keydown", (e) => { if (e.key === "Escape") { Object.assign(look, { kind: "house", room: null }); show(); } });

(async () => {
  const { live } = await home.load();
  if (live && !home.mine()?.at) await home.comeIn();
  home.start();
  $("#plate").addEventListener("error", () => { plate = data = null; pictureUnavailable(); });
  try {
    const response = await fetch("plates/plates.json");
    if (!response.ok) throw new Error("No plates found");
    const book = await response.json();
    if (!Array.isArray(book?.plates) || !book.plates.length) throw new Error("Empty plate list");
    data = book;
    show();
    if (!plate) throw new Error("No picture for this view");
  } catch (e) {
    console.warn("Thin could not draw the house", e);
    plate = data = null;
    pictureUnavailable();
  }
  window.__ready = true;
})();
