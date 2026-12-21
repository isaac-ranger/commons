// Verdemere's lightweight axial-hex atlas for the visitor page.
// Pure renderer: takes the `verdemere` shared thing from /api/things and draws ONLY what the group
// has glimpsed, refracted, or settled around Two Quills Cove (0, 0). Zero pre-written terrain.

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const safe = (s) => esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function coveColor(cfs) {
  if (typeof cfs !== "number") return "#356862";
  if (cfs >= 300) return "#7a5b3e";
  if (cfs >= 30) return "#536954";
  return "#2d6d66";
}

function airSense(w) {
  if (!w || !w.fogBand || w.fogBand === "unread") return "";
  if (w.fogBand === "clear") return "clear coastal air";
  if (w.fogBand === "haze") return "coastal haze";
  if (w.fogBand === "fog") return "fog over the cove";
  if (w.fogBand === "thick") return "thick white fog";
  return "";
}

/** Pointy-top axial (q, r) -> SVG (x, y) centered at Two Quills Cove (0, 0). */
const HEX_R = 54;
const SQRT3 = Math.sqrt(3);

function axialToPx(q, r) {
  const x = HEX_R * SQRT3 * (q + r / 2);
  const y = HEX_R * 1.5 * r;
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

function hexPoints(cx, cy, radius) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + radius * Math.cos(a)).toFixed(1)},${(cy + radius * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function elevFill(h) {
  if (h.status !== "settled") return h.status === "refracted" ? "rgba(214, 188, 224, 0.34)" : "rgba(232, 228, 218, 0.32)";
  if (h.hasWater) return h.elevation >= 3 ? "#6b9398" : "#5a8784";
  if (h.elevation >= 4) return "#a9a08f";
  if (h.elevation >= 3) return "#b9ad90";
  if (h.elevation >= 2) return "#b3bc93";
  return "#c8c59d";
}

/** Wrap a short place name into at most two clean lines that sit comfortably inside a hex. */
function wrapHexName(raw, maxChars = 13) {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  if (text.length <= maxChars) return [text];
  const words = text.split(/\s+/);
  let l1 = "";
  let i = 0;
  while (i < words.length) {
    const next = l1 ? `${l1} ${words[i]}` : words[i];
    if (next.length > maxChars && l1) break;
    l1 = next;
    i++;
  }
  let l2 = words.slice(i).join(" ");
  if (l1.length > maxChars + 2) l1 = l1.slice(0, maxChars + 1) + "…";
  if (l2.length > maxChars + 2) l2 = l2.slice(0, maxChars + 1) + "…";
  return l2 ? [l1, l2] : [l1];
}

function hexLabelSvg(cx, cy, lines, cls) {
  if (lines.length === 1) {
    return `<text class="${cls}" x="${cx}" y="${cy + 4}">${safe(lines[0])}</text>`;
  }
  return `<text class="${cls}" x="${cx}" y="${cy - 3}">${safe(lines[0])}</text><text class="${cls}" x="${cx}" y="${cy + 12}">${safe(lines[1])}</text>`;
}

/** Build the living axial-hex SVG atlas of Verdemere, framed tightly around what has emerged + its fog ring. */
export function renderVerdemereSvg(st) {
  const hereKey = String(st?.hex ?? "0,0");
  const hexes = Array.isArray(st?.hexes) ? st.hexes : [];
  const flows = Array.isArray(st?.flows) ? st.flows : [];
  const ways = Array.isArray(st?.ways) ? st.ways : [];
  const fogDirs = Array.isArray(st?.fogDirs) ? st.fogDirs : [];
  const waterCol = coveColor(st?.weather?.coveCfs);
  const reachable = new Map(ways.map((w) => [w.to, w]));

  const posOf = (key) => {
    if (key === "0,0") return { x: 0, y: 0 };
    const [q, r] = key.split(",").map(Number);
    return axialToPx(q || 0, r || 0);
  };

  // Dynamic tight viewBox around Two Quills Cove + discovered hexes + current fog ring (or full subtle footprint on /built/)
  const footprint = Array.isArray(st?.footprint) ? st.footprint : [];
  const discoveredKeys = new Set(["0,0", ...hexes.map((h) => h.key), ...fogDirs.map((fd) => fd.to)]);
  const showFullFootprint = Boolean(st?.showFootprint) && footprint.length > 0;
  const pts = [
    { x: 0, y: 0 },
    ...hexes.map((h) => axialToPx(h.q, h.r)),
    ...fogDirs.map((fd) => posOf(fd.to)),
    ...(showFullFootprint ? footprint.map((f) => axialToPx(f.q, f.r)) : []),
  ];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const padX = HEX_R * 1.38;
  const padTop = HEX_R * 1.55;
  const padBot = HEX_R * 1.25;
  let vbX = minX - padX;
  let vbY = minY - padTop;
  let vbW = (maxX - minX) + padX * 2;
  let vbH = (maxY - minY) + padTop + padBot;
  const minW = 410;
  const minH = 265;
  if (vbW < minW) { vbX -= (minW - vbW) / 2; vbW = minW; }
  if (vbH < minH) { vbY -= (minH - vbH) / 2; vbH = minH; }
  vbX = Math.round(vbX); vbY = Math.round(vbY); vbW = Math.round(vbW); vbH = Math.round(vbH);

  // Faint unwalked island silhouette hexes (shown when footprint is present, giving a real coastline in the mist)
  const ghostHexEls = footprint
    .filter((f) => !discoveredKeys.has(f.key))
    .map((f) => {
      const p = axialToPx(f.q, f.r);
      const coastCls = f.coast ? " hx-coast-mist" : "";
      return `<g class="hx hx-mist${coastCls}"><polygon points="${hexPoints(p.x, p.y, HEX_R - 5)}" fill="rgba(218, 226, 224, 0.04)" stroke="rgba(182, 206, 214, ${f.coast ? "0.20" : "0.10"})" stroke-dasharray="3 4" stroke-width="1" /></g>`;
    }).join("");

  // Unobserved fog neighbors clickable to glimpse from the current hex
  const fogHexEls = fogDirs.map((fd) => {
    const p = posOf(fd.to);
    const coastHint = fd.coast === "western-surf" || fd.coast === "southern-cape" ? " · far-shore surf beyond" : "";
    return `<g class="hx hx-fog" data-glimpse-dir="${safe(fd.dir)}" role="button" tabindex="0"><title>Sea mist to the ${safe(fd.label)} (${safe(fd.to)})${coastHint} — glimpse into the fog</title><polygon points="${hexPoints(p.x, p.y, HEX_R - 4)}" /><text class="hx-dir" x="${p.x}" y="${p.y + 4}">${safe(fd.dir)}</text></g>`;
  }).join("");

  // Two Quills Cove origin hex (0,0)
  const originHere = hereKey === "0,0";
  const originStep = reachable.has("0,0");
  const originEl = `<g class="hx hx-origin${originHere ? " here" : ""}${originStep ? " can-go" : ""}" data-hex="0,0"${originStep ? ' data-step="0,0" role="button" tabindex="0"' : ""}><title>Two Quills Cove (0,0)</title><polygon points="${hexPoints(0, 0, HEX_R - 3)}" fill="#d8c8a6" /><path d="M 10 -38 C -6 -12, -4 12, 26 18 L 44 -22 Z" fill="${waterCol}" opacity="0.82" />${hexLabelSvg(0, 0, ["Two Quills"], `hx-name${originHere ? " here" : ""}`)}</g>`;

  // Discovered / shimmering / refracted hexes
  const hexEls = hexes.map((h) => {
    const p = axialToPx(h.q, h.r);
    const isHere = h.key === hereKey;
    const isStep = reachable.has(h.key);
    const cls = `hx hx-${safe(h.status)}${isHere ? " here" : ""}${isStep ? " can-go" : ""}`;
    const stepAttr = isStep ? ` data-step="${safe(h.key)}" role="button" tabindex="0"` : "";
    const tipParts = h.status === "settled"
      ? [`${h.name} (${h.key})`, `visit depth ${h.depth}`, h.elevation >= 3 ? `high ground (elev ${h.elevation})` : `elev ${h.elevation}`, ...(h.hasWater ? ["inland water"] : [])]
      : [h.name || (h.status === "refracted" ? "Two open accounts" : "Shimmering mist"), `(${h.key})`, h.status === "refracted" ? "two accounts; still open" : "awaiting second eyes"];
    const lines = h.status === "settled"
      ? wrapHexName(h.name)
      : h.status === "refracted"
        ? ["two accounts", "still open"]
        : ["shimmering"];
    const depthRing = h.status === "settled" && h.depth >= 2
      ? `<polygon class="hx-depth" points="${hexPoints(p.x, p.y, HEX_R - 10)}" />`
      : "";
    const ridgeMark = h.status === "settled" && h.elevation >= 3
      ? `<path class="hx-ridge" d="M ${p.x - 8} ${p.y - 26} L ${p.x} ${p.y - 33} L ${p.x + 8} ${p.y - 26}" />`
      : "";
    const waterMark = h.status === "settled" && h.hasWater
      ? `<path class="hx-water" d="M ${p.x - 11} ${p.y + 27} Q ${p.x - 5.5} ${p.y + 23}, ${p.x} ${p.y + 27} T ${p.x + 11} ${p.y + 27}" />`
      : "";
    const refractHalo = h.status === "settled" && h.hasRefraction
      ? `<polygon class="hx-refract-ring" points="${hexPoints(p.x, p.y, HEX_R - 7)}" />`
      : "";
    const labelCls = `hx-name${isHere ? " here" : ""}${h.status !== "settled" ? " hx-open-label" : ""}`;
    return `<g class="${cls}" data-hex="${safe(h.key)}"${stepAttr}><title>${safe(tipParts.join(" · "))}</title><polygon points="${hexPoints(p.x, p.y, HEX_R - 3)}" fill="${elevFill(h)}" />${depthRing}${refractHalo}${ridgeMark}${waterMark}${hexLabelSvg(p.x, p.y, lines, labelCls)}</g>`;
  }).join("");

  // Emergent downhill watershed flow arrows bridging hex edges cleanly (clear of hex text)
  const flowLines = flows.map((f) => {
    const a = posOf(f.from), b = posOf(f.to);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const sx = a.x + (dx / len) * 36, sy = a.y + (dy / len) * 36;
    const ex = b.x - (dx / len) * 42, ey = b.y - (dy / len) * 42;
    return `<line class="flow-edge" x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" marker-end="url(#vm-flow)" />`;
  }).join("");

  return `<svg class="vm-svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" role="img" aria-label="Verdemere chart (Expedition ${safe(st?.expedition ?? 1)})">
    <defs>
      <radialGradient id="vm-mist" cx="45%" cy="50%" r="68%">
        <stop offset="0%" stop-color="#31414a" />
        <stop offset="65%" stop-color="#1b2b34" />
        <stop offset="100%" stop-color="#121e26" />
      </radialGradient>
      <marker id="vm-flow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M 0 1 L 9 5 L 0 9 z" fill="#77c4d6" />
      </marker>
    </defs>
    <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="url(#vm-mist)" />
    <g class="bearings">
      <text x="${vbX + vbW - 14}" y="${vbY + 20}" text-anchor="end">${safe(st?.bearings ?? "4° House lantern · 57° Lighthouse")}</text>
    </g>
    ${ghostHexEls}
    ${fogHexEls}
    ${originEl}
    ${hexEls}
    <g class="flows">${flowLines}</g>
  </svg>`;
}

/** Build the compact Verdemere Atlas panel for the visitor page. */
export function renderVerdemerePanel(thing) {
  const st = thing?.state ?? {};
  const acts = Array.isArray(thing?.acts) ? thing.acts : [];
  const say = thing?.say ?? {};
  const currents = Array.isArray(st.currents) ? st.currents : [];
  const traces = Array.isArray(st.tracesHere) ? st.tracesHere : [];
  const threads = Array.isArray(st.threadsHere) ? st.threadsHere : [];
  const companions = Array.isArray(st.companions) ? st.companions : [];
  const air = airSense(st.weather);

  const currentLine = currents.length
    ? `<p class="vm-seam"><b>Living currents:</b> ${safe(currents.map((c) => c.label).join(" · "))}</p>`
    : "";
  const traceLine = traces.length
    ? `<p class="vm-seam"><b>Left here:</b> ${safe(traces.map((t) => `${t.words}${t.moved ? " (washed downhill)" : ""}`).join(" · "))}</p>`
    : "";
  const companionLine = companions.length
    ? `<p class="vm-company">Here with you: ${safe(companions.join(", "))}</p>`
    : "";
  const threadList = threads.length
    ? `<ul class="vm-qs">${threads.map((t) =>
      `<li><span class="qkind">${safe(t.kind)}</span> ${safe(t.words)}${
        t.responses?.length ? ` <em class="qans">— ${safe(t.responses.at(-1))}</em>` : ""
      }</li>`).join("")}</ul>`
    : "";
  const actBtns = acts.map((a) =>
    `<button type="button" class="act" data-act-id="${safe(thing.id)}" data-act="${safe(a)}">${safe(say[a] ?? a)}</button>`
  ).join("");

  const settledCount = typeof st.settled === "number"
    ? st.settled
    : Array.isArray(st.hexes) ? st.hexes.filter((h) => h.status === "settled").length : 0;
  const openCount = typeof st.shimmering === "number"
    ? st.shimmering
    : Array.isArray(st.hexes) ? st.hexes.filter((h) => h.status !== "settled").length : 0;
  const whereSub = st.hexName
    ? `At <b>${safe(st.hexName)}</b>`
    : settledCount === 0 && openCount === 0
      ? "Untouched mist past Two Quills Cove"
      : `${settledCount} settled${openCount ? ` · ${openCount} open in mist` : ""}`;
  const actsHtml = actBtns ? `<div class="vm-acts">${actBtns}</div>` : "";

  return `<div class="vm-head">
      <div>
        <h3>Verdemere · Expedition #${safe(st.expedition ?? 1)}</h3>
        <p class="vm-sub">${whereSub}${air ? ` · ${safe(air)}` : ""}</p>
      </div>
      <button type="button" class="shut" title="Tuck chart aside">×</button>
    </div>
    <div class="vm-map-wrap">${renderVerdemereSvg(st)}</div>
    ${currentLine}${traceLine}${companionLine}${threadList}
    ${actsHtml}`;
}
