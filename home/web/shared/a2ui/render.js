// A small A2UI v1.0 renderer for the board. Plain JS, no npm.
// Draws the Basic Catalog pieces the house cards use: Card, Column, Row, Text, Button, TextField, Divider, Image.
// Anything else draws as a labelled placeholder, never as raw HTML. Text is always text (textContent), never markup.

const surfaces = new Map(); // surfaceId -> { el, components: Map, data, onAction }

export const HOUSE_IMAGE = /^(data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]|\/shown\/[a-z2-7]{20}\/\d{1,2}$)/;   // a picture comes from the house only
// A model path walks the card's own data only: never a prototype's, and never a key that reaches one.
const BAD_KEY = new Set(["__proto__", "prototype", "constructor"]);
const own = (o, k) => o !== null && typeof o === "object" && !BAD_KEY.has(k) && Object.hasOwn(o, k);
const get = (obj, path) => {
  if (!path || path === "/") return obj;
  return path.split("/").filter(Boolean).reduce((o, k) => (own(o, k) ? o[k] : undefined), obj);
};
const set = (obj, path, value) => {
  const keys = path.split("/").filter(Boolean); if (!keys.length) return value;
  if (keys.some((k) => BAD_KEY.has(k))) return obj;
  let o = obj; for (const k of keys.slice(0, -1)) { if (!own(o, k) || typeof o[k] !== "object" || o[k] === null) Object.defineProperty(o, k, { value: {}, writable: true, enumerable: true, configurable: true }); o = o[k]; }
  Object.defineProperty(o, keys.at(-1), { value, writable: true, enumerable: true, configurable: true }); return obj;
};
// DynamicString/Value: a literal, {"@path": ...}, or a function call (only formatString is honoured here).
function resolve(s, v) {
  if (v == null || typeof v !== "object") return v;
  if ("@path" in v) return get(s.data, v["@path"]);
  if ("@call" in v && v["@call"] === "formatString") {
    const t = String(resolve(s, v.args?.value) ?? "");
    return t.replace(/\$\{([^}]+)\}/g, (_, p) => String(get(s.data, p.trim()) ?? ""));
  }
  if ("@call" in v) return "";
  if (Array.isArray(v)) return v.map((x) => resolve(s, x));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(s, x)]));
}

function zoom(img) {   // the picture large over the page; a click or Escape puts it away
  const o = document.createElement("div"); o.className = "a2-zoom";
  const big = document.createElement("img"); big.src = img.src; big.alt = img.alt; o.append(big);
  if (img.alt) { const c = document.createElement("div"); c.className = "a2-zoom-cap"; c.textContent = img.alt; o.append(c); }
  const close = () => { o.remove(); removeEventListener("keydown", esc); }; const esc = (e) => { if (e.key === "Escape") close(); };
  o.addEventListener("click", close); addEventListener("keydown", esc); document.body.append(o);
}

function draw(s, id) {
  const c = s.components.get(id);
  if (!c) { const p = document.createElement("div"); p.className = "a2-missing"; p.textContent = "…"; return p; }
  const el = document.createElement(c.component === "Text" ? "div" : c.component === "Button" ? "button" : "div");
  el.className = "a2-" + c.component.toLowerCase() + (c.variant ? " a2-" + c.variant : "");
  el.dataset.id = id;
  if (c.weight) el.style.flex = String(c.weight);
  switch (c.component) {
    case "Text": {   // A2UI Text carries simple Markdown; this board draws heading marks, **bold** and line breaks, the rest as plain text (never HTML)
      let t = String(resolve(s, c.text) ?? ""); const h = t.match(/^(#{1,6})\s+/);
      if (h) { t = t.slice(h[0].length); el.classList.add("a2-h" + h[1].length); }
      // built by hand from text nodes, <strong> and <br>: an unclosed ** stays as written
      t.split("\n").forEach((line, i) => {
        if (i) el.append(document.createElement("br"));
        const parts = line.split("**");
        parts.forEach((part, k) => {
          const bold = k % 2 === 1 && k < parts.length - 1;
          if (!part && !bold) return;
          if (bold) { const b = document.createElement("strong"); b.textContent = part; el.append(b); }
          else el.append(document.createTextNode(k % 2 === 1 ? "**" + part : part));
        });
      });
      break;
    }
    case "Card": el.append(draw(s, c.child)); break;
    case "Column": case "Row": {
      if (c.justify) el.style.justifyContent = { spaceBetween: "space-between", spaceAround: "space-around", spaceEvenly: "space-evenly", start: "flex-start", end: "flex-end" }[c.justify] || c.justify;
      if (c.align) el.style.alignItems = { start: "flex-start", end: "flex-end" }[c.align] || c.align;
      const kids = c.children;
      if (Array.isArray(kids)) for (const k of kids) el.append(draw(s, k));
      else if (kids && kids.componentId) { const p = document.createElement("div"); p.className = "a2-unknown"; p.textContent = "[list templates are not drawn on this board yet]"; el.append(p); }
      break;
    }
    case "Divider": el.setAttribute("role", "separator"); if (c.axis === "vertical") el.classList.add("a2-vertical"); break;
    case "Image": { const img = document.createElement("img"); { const u = String(resolve(s, c.url) ?? ""); img.src = HOUSE_IMAGE.test(u) ? u : ""; }   // the resolved address, checked last
      img.alt = String(resolve(s, c.description) ?? "");
      img.style.cursor = "zoom-in"; img.title = "see it bigger"; img.addEventListener("click", () => zoom(img));   // a look, never a send; in the page, no new window
      el.append(img); break; }
    case "TextField": {
      const label = document.createElement("label"); label.textContent = String(resolve(s, c.label) ?? "");
      const input = document.createElement(c.variant === "longText" ? "textarea" : "input");
      if (c.variant === "obscured") input.type = "password"; if (c.variant === "number") input.type = "number";
      input.placeholder = String(resolve(s, c.placeholder) ?? "");
      input.value = String(resolve(s, c.value) ?? "");
      const bound = c.value && typeof c.value === "object" && c.value["@path"];
      if (bound) input.addEventListener("input", () => set(s.data, bound, input.value));   // two-way: the renderer writes its own model
      label.append(input); el.append(label); break;
    }
    case "Button": {
      el.type = "button";
      if (s.free && !s.local) { const to = document.createElement("span"); to.className = "a2-to"; to.textContent = "Reply to " + s.free + ": "; el.append(to); }
      el.append(draw(s, c.child));
      el.addEventListener("click", () => {
        const ev = c.action?.event; if (!ev) return;
        const msg = { version: "1.0", action: { name: ev.name, surfaceId: s.id, sourceComponentId: id, timestamp: new Date().toISOString(),
          context: resolve(s, ev.context || {}), ...(ev.userMessage ? { userMessage: String(resolve(s, ev.userMessage)) } : {}) } };
        s.onAction(msg, el);
      });
      break;
    }
    default: el.className = "a2-unknown"; el.textContent = "[" + c.component + " is not in this board's catalog]";
  }
  return el;
}

function paint(s) { s.el.replaceChildren(draw(s, "root")); }

export function apply(msg, host, onAction, opts = {}) {
  if (msg.version !== "1.0") throw new Error("only A2UI v1.0 here");
  if (msg.createSurface) {
    const m = msg.createSurface;
    if (surfaces.has(m.surfaceId)) throw new Error("INTEGRITY_ERROR: surface " + m.surfaceId + " exists");
    const el = document.createElement("section"); el.className = "a2-surface"; el.dataset.surface = m.surfaceId; host.append(el);
    const s = { id: m.surfaceId, el, components: new Map(), data: structuredClone(m.dataModel || {}), onAction, free: opts.free || null, local: !!opts.local };
    // A free card (posted by a member, not made by the engine): the whole card is framed as theirs and every button says
    // where it goes, from the envelope, so no card JSON can dress itself as a bound card.
    if (s.free) el.classList.add("a2-free");
    for (const c of m.components || []) s.components.set(c.id, c);
    surfaces.set(m.surfaceId, s); paint(s); return s;
  }
  if (msg.updateComponents) { const s = surfaces.get(msg.updateComponents.surfaceId); for (const c of msg.updateComponents.components) s.components.set(c.id, c); paint(s); return s; }
  if (msg.updateDataModel) { const m = msg.updateDataModel, s = surfaces.get(m.surfaceId); if (!m.path || m.path === "/") s.data = m.value ?? {}; else set(s.data, m.path, m.value); paint(s); return s; }
  if (msg.deleteSurface) { const s = surfaces.get(msg.deleteSurface.surfaceId); s?.el.remove(); surfaces.delete(msg.deleteSurface.surfaceId); return null; }
  throw new Error("message type not drawn on this board");
}
export const model = (surfaceId) => surfaces.get(surfaceId)?.data;
