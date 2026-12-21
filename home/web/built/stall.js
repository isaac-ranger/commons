// Show the house from the first available picture until the first live frame. The talk and its drafts stay in place.
// Ask for the pictures before the page opens its streams, even if the main drawing module never arrives.
const BASE = new URL("../thin/plates/", import.meta.url);
const HOURS = ["day", "dusk", "night"];

/** The house may be ready a frame before the browser draws it. Once the frame arrives, even a late image stays out. */
export function pickStill(report, ready, available, hour, keep = false) {
  if (!keep && (report ? report.done : ready)) return;
  return available[hour] ?? Object.values(available)[0];
}

/** The latest step is the pixel check, and it found nothing drawn: every piece may have arrived and the picture is still black. */
export function blankFrame(report) {
  const last = Array.isArray(report?.stages) ? report.stages.at(-1) : null;
  return last?.step === "pixels" && last.ok === false;
}

/** The still's one short line: why it is a picture, in the report's own count when it has one. */
export function stillLine(report) {
  if (blankFrame(report)) return "Still picture · 3D returned a blank frame";
  const steps = Array.isArray(report?.stages) ? report.stages : [];
  const latest = steps.at(-1);
  if (latest?.ok === false && latest.step !== "pieces") return "Still picture · 3D interrupted";
  if (latest?.step === "models") return "Still picture · Drawing the first frame";
  const pieces = steps.find((s) => s?.step === "pieces");
  const n = String(pieces?.detail ?? "").match(/(\d+)\s+of\s+(\d+)/);
  return n ? `Still picture · Loading 3D (${n[1]} of ${n[2]})` : "Still picture · Loading 3D";
}

/** A point in the house, in metres, to a pixel on a plate: the plate's own camera (as Thin does it). */
export function onPlate(plate, x, y, z) {
  const m = plate.viewProj, w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * plate.w, y: (-(m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5) * plate.h, front: w > 0 };
}

// Work in screen pixels. The plate fills the pane, so its sides can be cropped. Keep names near the
// right room, pushing them apart when several people stand together on a small screen.
export function pinPlace(x, y, width, bounds, used) {
  const left = Math.max(4, Math.min(x - width / 2, bounds.width - width - 4));
  for (const dy of [0, -24, 24, -48, 48, -72]) {
    const top = y - 24 + dy;
    if (top < 4 || top + 22 > bounds.height - 88) continue;
    for (const dx of [0, -width - 3, width + 3]) {
      const l = left + dx;
      if (l < 4 || l + width > bounds.width - 4) continue;
      if (used.every((b) => Math.abs(b.top - top) >= 23 || b.left + b.width + 3 <= l || l + width + 3 <= b.left))
        return { left: l, top, width };
    }
  }
}

function start(doc = document, win = window) {
  const stage = doc.getElementById("stage");
  if (!stage) return;
  if (new URLSearchParams(win.location.search).has("plain")) return;
  const view = doc.getElementById("view"), choice = doc.getElementById("picture-choice");
  const preference = "home:keep-picture";
  let data = null, shown = null, keep = false;
  try { keep = win.localStorage.getItem(preference) === "true"; } catch {}
  choice?.addEventListener("click", () => {
    keep = !keep;
    try {
      if (keep) win.localStorage.setItem(preference, "true");
      else win.localStorage.removeItem(preference);
    } catch {}  // this tab still gets the choice
    refresh();
  });
  const available = {};
  fetch(new URL("plates.json", BASE)).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!Array.isArray(d?.plates)) return;
    data = d;
    for (const hour of HOURS) {
      const plate = data.plates.find((p) => p.id === "house-north-" + hour);
      if (!plate) continue;
      const image = new Image();
      image.alt = "";
      image.style.cssText = "display:block;width:100%;height:100%;object-fit:cover";
      image.onload = () => {
        available[hour] = { plate, image };
        refresh();
      };
      image.src = new URL(plate.file, BASE);
    }
  }).catch(() => {});  // a house without the pictures still has its talk

  const hourNow = () => {
    const el = win.home?.state?.sky?.elevation_deg;
    return !Number.isFinite(el) ? "day" : el >= 6 ? "day" : el >= -6 ? "dusk" : "night";
  };
  function paintPeople(box, plate) {
    const pins = box.querySelector(".stall-pins"), home = win.home;
    if (!home?.spotOf || !home.state.house) return;
    const width = box.clientWidth, height = box.clientHeight, scale = Math.max(width / plate.w, height / plate.h);
    const small = doc.body.classList.contains("talk-first"), listed = home.state.walkers.filter((w) => home.listed?.(w) ?? true);
    const key = JSON.stringify([plate.id, width, height, small, home.state.me, listed.map((w) => [w.name, w.at])]);
    if (key === shown.people) return;
    shown.people = key;
    pins.replaceChildren();
    const used = [], dots = new Map(Array.from(doc.querySelectorAll("#people li"), (li) => [li.dataset.who, li.style.getPropertyValue("--who")]));
    for (const w of listed) {
      const s = home.spotOf(w.at, (x, z, key) => data.ground?.[key] ?? 0);
      if (!s) continue;
      const p = onPlate(plate, s.x, s.y + 1.7, s.z);
      const x = width / 2 + (p.x - plate.w / 2) * scale, y = height / 2 + (p.y - plate.h / 2) * scale;
      if (!p.front || x < 0 || x > width || y < 0 || y > height) continue;
      const color = dots.get(w.name) || "#fff4d8";
      const pin = doc.createElement("span");
      pin.className = "stall-pin"; pin.dataset.who = w.name; pin.style.pointerEvents = "auto";   // its name on hover, over a layer that takes none
      const named = w.name === home.state.me ? "you" : w.name.charAt(0).toUpperCase() + w.name.slice(1);
      // Beside the talk each is a dot in their own colour, named on hover, as the drawn house has them; the list under it says who is where.
      if (small) { pin.title = named; pin.setAttribute("aria-label", named); Object.assign(pin.style, { position: "absolute", width: "12px", height: "12px",
        borderRadius: "50%", background: color, boxShadow: "0 0 8px 1px " + color }); }
      else pin.textContent = named;
      if (!small) Object.assign(pin.style, { position: "absolute", width: "max-content", font: "600 14px/20px Georgia, serif", color: "#fff8e8",
        padding: "0 8px", background: "rgba(24,20,16,.88)", borderRadius: "10px", whiteSpace: "nowrap", maxWidth: "110px",
        textOverflow: "ellipsis", overflow: "hidden", borderLeft: "4px solid " + color });
      pins.append(pin);
      const spot = pinPlace(x, y, pin.offsetWidth, { width, height }, used);
      if (!spot) { pin.remove(); continue; }   // the full list is always on the page
      used.push(spot);
      pin.style.left = spot.left + "px"; pin.style.top = spot.top + "px";
      const dx = spot.left + spot.width / 2 - x, dy = spot.top + 10 - y;
      const line = doc.createElement("i");
      Object.assign(line.style, { position: "absolute", left: x + "px", top: y + "px", width: Math.hypot(dx, dy) + "px",
        height: "1px", background: color, transformOrigin: "left", transform: "rotate(" + Math.atan2(dy, dx) + "rad)" });
      pins.prepend(line);
    }
  }
  function refresh() {
    const report = win.__drawReport;
    const pick = pickStill(report, win.__ready, available, hourNow(), keep);
    const missing = stage.classList.contains("without-picture");
    if (choice) {
      choice.hidden = missing || !Object.keys(available).length;
      const action = keep ? "Show 3D" : report?.done ? "Show picture" : "Keep picture";
      if (choice.textContent !== action) choice.textContent = action;
    }
    // A good drawing buffer doesn't tell us what the person sees. Leave them a way to keep this view.
    view.toggleAttribute("data-picture", !!(keep && pick && report?.done && !missing));
    if (!pick || missing) {
      if (shown) {
        clearInterval(shown.timer);
        shown.box.remove();
        if (report?.done) doc.getElementById("loading").hidden = true;
        shown = null;
      }
      return;
    }
    if (!shown) {
      const box = doc.createElement("div");
      box.id = "stall-still";
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", "The house as a picture");
      box.style.cssText = "position:absolute;inset:0;overflow:hidden;background:#14120f";
      box.innerHTML = '<div class="stall-pins" style="position:absolute;inset:0;pointer-events:none"></div>';
      view.after(box);
      shown = { box, timer: setInterval(refresh, 1000) };
    }
    const { box } = shown;
    if (shown.pick !== pick) {
      box.querySelector("img")?.remove();
      box.prepend(pick.image);
      shown.pick = pick;
    }
    const loading = doc.getElementById("loading");
    loading.hidden = keep;
    if (!keep) loading.textContent = stillLine(report);
    paintPeople(box, pick.plate);
  }
  doc.addEventListener("drawreport", refresh);
  win.addEventListener("resize", refresh);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => start()); else start();
}
