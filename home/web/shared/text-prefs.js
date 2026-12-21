// Text size and font-type preferences for the owner web views (Built and Thin), remembered per browser.
// The human behind this repository: "I need to be able to change the text size and type for my web view too."
// Keeps preferences as CSS custom properties (--text-scale, --text-font) on :root so every sheet and panel can read them cleanly.

export const TEXT_PREFS_KEY = "home:text-prefs";

export const TEXT_SIZES = [
  { id: "xs", short: "XS", label: "Compact", scale: 0.78 },
  { id: "sm", short: "S", label: "Small", scale: 0.88 },
  { id: "md", short: "M", label: "Default", scale: 1.0 },
  { id: "lg", short: "L", label: "Large", scale: 1.14 },
  { id: "xl", short: "XL", label: "Extra large", scale: 1.28 },
];

export const TEXT_FONTS = [
  {
    id: "serif",
    label: "Serif",
    sample: "Aa",
    stack: 'Georgia, "Noto Serif", "Iowan Old Style", "Palatino Linotype", serif',
  },
  {
    id: "sans",
    label: "Sans",
    sample: "Aa",
    stack: '"Red Hat Text", "Open Sans", "Noto Sans", "Avenir Next", "Segoe UI", system-ui, sans-serif',
  },
  {
    id: "book",
    label: "Book",
    sample: "Aa",
    stack: '"P052", "STIX Two Text", "Caladea", "Palatino Linotype", Georgia, serif',
  },
  {
    id: "mono",
    label: "Mono",
    sample: "Aa",
    stack: '"Source Code Pro", "Noto Sans Mono", "Liberation Mono", ui-monospace, Menlo, monospace',
  },
];

export const DEFAULT_TEXT_PREFS = Object.freeze({ size: "md", font: "serif" });

const SIZE_BY_ID = new Map(TEXT_SIZES.map((s) => [s.id, s]));
const FONT_BY_ID = new Map(TEXT_FONTS.map((f) => [f.id, f]));

/** Coerce any raw stored or passed value into a known { size, font } pair. */
export function normalizeTextPrefs(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const size = typeof obj.size === "string" && SIZE_BY_ID.has(obj.size) ? obj.size : DEFAULT_TEXT_PREFS.size;
  const font = typeof obj.font === "string" && FONT_BY_ID.has(obj.font) ? obj.font : DEFAULT_TEXT_PREFS.font;
  return { size, font };
}

/** Read the saved preference from localStorage (or an injected storage); falls back cleanly on missing or bad data. */
export function loadTextPrefs(storage = safeLocalStorage()) {
  if (!storage) return { ...DEFAULT_TEXT_PREFS };
  try {
    const text = storage.getItem(TEXT_PREFS_KEY);
    if (!text) return { ...DEFAULT_TEXT_PREFS };
    return normalizeTextPrefs(JSON.parse(text));
  } catch {
    return { ...DEFAULT_TEXT_PREFS };
  }
}

/** Persist the preference per browser; silently tolerates private/refused storage while still updating live CSS. */
export function saveTextPrefs(prefs, storage = safeLocalStorage()) {
  const clean = normalizeTextPrefs(prefs);
  if (!storage) return clean;
  try {
    storage.setItem(TEXT_PREFS_KEY, JSON.stringify(clean));
  } catch {
    /* private or read-only storage: live preference still holds for this session */
  }
  return clean;
}

/** Apply { size, font } to the document root as --text-scale, --text-font, and data-text-* attributes. */
export function applyTextPrefs(prefs, root = typeof document !== "undefined" ? document.documentElement : null) {
  const clean = normalizeTextPrefs(prefs);
  const sizeSpec = SIZE_BY_ID.get(clean.size);
  const fontSpec = FONT_BY_ID.get(clean.font);
  if (root) {
    root.style.setProperty("--text-scale", String(sizeSpec.scale));
    root.style.setProperty("--text-font", fontSpec.stack);
    root.dataset.textSize = clean.size;
    root.dataset.textFont = clean.font;
  }
  return { ...clean, scale: sizeSpec.scale, stack: fontSpec.stack };
}

function safeLocalStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Mount the compact "Aa" button and popover beside #tabs, apply saved prefs right away, and sync across tabs. */
export function initTextPrefs({
  tabs,
  storage = safeLocalStorage(),
  root = typeof document !== "undefined" ? document.documentElement : null,
  doc = typeof document !== "undefined" ? document : null,
  win = typeof window !== "undefined" ? window : null,
} = {}) {
  let current = loadTextPrefs(storage);
  applyTextPrefs(current, root);

  if (!tabs || !doc) {
    return {
      get: () => ({ ...current }),
      set(patch) {
        current = saveTextPrefs({ ...current, ...patch }, storage);
        applyTextPrefs(current, root);
        return { ...current };
      },
      destroy() {},
    };
  }

  const wrap = doc.createElement("div");
  wrap.className = "talkhead-tools";
  tabs.before(wrap);
  wrap.append(tabs);

  const btn = doc.createElement("button");
  btn.type = "button";
  btn.id = "text-prefs-btn";
  btn.className = "text-prefs-btn";
  btn.textContent = "Aa";
  btn.title = "Text size and font";
  btn.setAttribute("aria-label", "Text size and font");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");

  const panel = doc.createElement("div");
  panel.id = "text-prefs-panel";
  panel.className = "text-prefs-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Text size and font");
  panel.hidden = true;

  const sizeHead = doc.createElement("div");
  sizeHead.className = "tp-head";
  const sizeTitle = doc.createElement("span");
  sizeTitle.className = "tp-label";
  sizeTitle.textContent = "Text size";
  const sizeValue = doc.createElement("span");
  sizeValue.className = "tp-value";
  sizeHead.append(sizeTitle, sizeValue);

  const sizeRow = doc.createElement("div");
  sizeRow.className = "tp-sizes";
  sizeRow.setAttribute("role", "group");
  sizeRow.setAttribute("aria-label", "Text size");
  const sizeButtons = TEXT_SIZES.map((s) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "tp-size";
    b.dataset.size = s.id;
    b.textContent = s.short;
    b.title = `${s.label} (${Math.round(s.scale * 100)}%)`;
    b.setAttribute("aria-label", `${s.label} text size`);
    b.addEventListener("click", () => update({ size: s.id }));
    sizeRow.append(b);
    return b;
  });

  const fontHead = doc.createElement("div");
  fontHead.className = "tp-head";
  const fontTitle = doc.createElement("span");
  fontTitle.className = "tp-label";
  fontTitle.textContent = "Font type";
  const fontValue = doc.createElement("span");
  fontValue.className = "tp-value";
  fontHead.append(fontTitle, fontValue);

  const fontGrid = doc.createElement("div");
  fontGrid.className = "tp-fonts";
  fontGrid.setAttribute("role", "group");
  fontGrid.setAttribute("aria-label", "Font type");
  const fontButtons = TEXT_FONTS.map((f) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "tp-font";
    b.dataset.font = f.id;
    b.style.fontFamily = f.stack;
    b.setAttribute("aria-label", `${f.label} font`);
    const sample = doc.createElement("span");
    sample.className = "tp-sample";
    sample.textContent = f.sample;
    const name = doc.createElement("span");
    name.className = "tp-name";
    name.textContent = f.label;
    b.append(sample, name);
    b.addEventListener("click", () => update({ font: f.id }));
    fontGrid.append(b);
    return b;
  });

  const foot = doc.createElement("div");
  foot.className = "tp-foot";
  const resetBtn = doc.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "tp-reset";
  resetBtn.textContent = "Reset to default";
  resetBtn.addEventListener("click", () => update({ ...DEFAULT_TEXT_PREFS }));
  foot.append(resetBtn);

  panel.append(sizeHead, sizeRow, fontHead, fontGrid, foot);
  wrap.append(btn, panel);

  function syncUI() {
    const sizeSpec = SIZE_BY_ID.get(current.size);
    const fontSpec = FONT_BY_ID.get(current.font);
    sizeValue.textContent = `${sizeSpec.label} (${Math.round(sizeSpec.scale * 100)}%)`;
    fontValue.textContent = fontSpec.label;
    for (const b of sizeButtons) {
      const on = b.dataset.size === current.size;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const b of fontButtons) {
      const on = b.dataset.font === current.font;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    const isDefault = current.size === DEFAULT_TEXT_PREFS.size && current.font === DEFAULT_TEXT_PREFS.font;
    resetBtn.disabled = isDefault;
    btn.classList.toggle("custom", !isDefault);
  }

  function update(patch) {
    current = saveTextPrefs({ ...current, ...patch }, storage);
    applyTextPrefs(current, root);
    syncUI();
    if (open) placePanel();
  }

  let open = false;
  function placePanel() {
    if (!win || !btn.getBoundingClientRect || !wrap.getBoundingClientRect) return;
    const vw = win.innerWidth || 0;
    if (!vw) return;
    const br = btn.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    const pw = Math.min(268, Math.max(200, vw - 24));
    const desiredLeft = br.right - pw;
    const clampedLeft = Math.max(12, Math.min(desiredLeft, vw - 12 - pw));
    panel.style.left = `${Math.round(clampedLeft - wr.left)}px`;
    panel.style.right = "auto";
  }
  function setOpen(next, focusTrigger = false) {
    open = !!next;
    panel.hidden = !open;
    btn.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      placePanel();
      const active = sizeButtons.find((b) => b.dataset.size === current.size) ?? sizeButtons[0];
      active?.focus();
    } else if (focusTrigger) {
      btn.focus();
    }
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!open);
  });

  const onDocClick = (e) => {
    if (!open) return;
    if (!panel.contains(e.target) && !btn.contains(e.target)) setOpen(false);
  };
  const onDocKeydown = (e) => {
    if (open && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      setOpen(false, true);
    }
  };
  const onStorage = (e) => {
    if (e.key !== TEXT_PREFS_KEY) return;
    current = loadTextPrefs(storage);
    applyTextPrefs(current, root);
    syncUI();
  };
  const onResize = () => { if (open) placePanel(); };

  doc.addEventListener("click", onDocClick);
  doc.addEventListener("keydown", onDocKeydown, true);
  win?.addEventListener("storage", onStorage);
  win?.addEventListener("resize", onResize);

  syncUI();

  return {
    el: panel,
    trigger: btn,
    get: () => ({ ...current }),
    set: (patch) => { update(patch); return { ...current }; },
    open: () => setOpen(true),
    close: () => setOpen(false),
    destroy() {
      doc.removeEventListener("click", onDocClick);
      doc.removeEventListener("keydown", onDocKeydown, true);
      win?.removeEventListener("storage", onStorage);
      win?.removeEventListener("resize", onResize);
    },
  };
}
