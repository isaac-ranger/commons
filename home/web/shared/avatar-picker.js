import { request as fetch } from "./service.js";
// Human avatar selector for Commons v3.5 web views (Built and Visit).
// Saves to the world via POST /api/avatar when live (so every viewer sees the same figure), with per-browser localStorage mirror for preview/offline.

import { figureFor } from "./figure-pick.js";

export const AVATAR_STORAGE_PREFIX = "home:avatar:";
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export function avatarStorageKey(me) {
  return `${AVATAR_STORAGE_PREFIX}${me || "nobody"}`;   // a page that doesn't yet know who is looking keeps its choice under nobody's name
}

export function normalizeAvatarId(id) {
  if (typeof id !== "string") return null;
  const clean = id.trim();
  return SAFE_ID.test(clean) ? clean : null;
}

export function loadStoredAvatar(me, storage = safeLocalStorage()) {
  if (!storage) return null;
  try {
    return normalizeAvatarId(storage.getItem(avatarStorageKey(me)));
  } catch {
    return null;
  }
}

export function saveStoredAvatar(me, id, storage = safeLocalStorage()) {
  const clean = normalizeAvatarId(id);
  if (!storage) return clean;
  try {
    const key = avatarStorageKey(me);
    if (clean) storage.setItem(key, clean);
    else storage.removeItem(key);
  } catch {
    /* private or read-only storage: live selection still holds */
  }
  return clean;
}

function safeLocalStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultLabel(id) {
  return String(id || "")
    .replace(/^v\d+-/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Mount the compact Avatar pill button + portrait popover.
 * `mount`: container element (e.g. `.talkhead-tools` on Built, `section.you` on Visit).
 * `getMe`: () => current principal name ("jo", "visitor-1", ...).
 * `isLive`: () => boolean (whether /api/avatar is backed by a live world server).
 * `onSelect`: (avatarId | null) => void, called after a choice is accepted (to re-dress the 3D body immediately).
 */
export function initAvatarPicker({
  mount,
  catalog = { figures: {}, generic: [] },
  initial = null,
  getMe = () => null,
  isLive = () => false,
  fetchFn = typeof fetch !== "undefined" ? fetch.bind(globalThis) : null,
  storage = safeLocalStorage(),
  onSelect = () => {},
  doc = typeof document !== "undefined" ? document : null,
  win = typeof window !== "undefined" ? window : null,
} = {}) {
  let currentCatalog = catalog;
  let selected = normalizeAvatarId(initial);
  let open = false;
  let saving = false;
  let statusText = "";
  let statusErr = false;

  if (!mount || !doc) {
    return {
      get: () => selected,
      setCatalog(next) { currentCatalog = next ?? { figures: {}, generic: [] }; },
      sync(next) { selected = normalizeAvatarId(next); },
      destroy() {},
    };
  }

  const btn = doc.createElement("button");
  btn.type = "button";
  btn.id = "avatar-picker-btn";
  btn.className = "avatar-picker-btn";
  btn.title = "Choose your avatar";
  btn.setAttribute("aria-label", "Choose your avatar");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");

  const swatch = doc.createElement("img");
  swatch.className = "ap-swatch";
  swatch.alt = "";
  swatch.hidden = true;

  const btnLabel = doc.createElement("span");
  btnLabel.textContent = "Avatar";
  btn.append(swatch, btnLabel);

  const panel = doc.createElement("div");
  panel.id = "avatar-picker-panel";
  panel.className = "avatar-picker-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Choose your avatar");
  panel.hidden = true;

  const head = doc.createElement("div");
  head.className = "ap-head";
  const title = doc.createElement("span");
  title.className = "ap-title";
  title.textContent = "Your avatar";
  const currentNote = doc.createElement("span");
  currentNote.className = "ap-current";
  head.append(title, currentNote);

  const grid = doc.createElement("div");
  grid.className = "ap-grid";
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", "Available human avatars");

  const foot = doc.createElement("div");
  foot.className = "ap-foot";
  const statusEl = doc.createElement("span");
  statusEl.className = "ap-status";
  statusEl.setAttribute("aria-live", "polite");
  const resetBtn = doc.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "ap-reset";
  resetBtn.textContent = "Use my default";
  resetBtn.addEventListener("click", () => { void choose(null); });
  foot.append(statusEl, resetBtn);

  panel.append(head, grid, foot);
  mount.append(btn);
  doc.body.append(panel);

  let cards = [];

  function availableIds() {
    const ids = Array.isArray(currentCatalog?.generic) ? currentCatalog.generic : [];
    return ids.filter((id) => Object.hasOwn(currentCatalog?.figures ?? {}, id));
  }

  function effectiveFigure() {
    const me = getMe();
    return figureFor(me, currentCatalog, selected);
  }

  function rebuildGrid() {
    grid.replaceChildren();
    const ids = availableIds();
    cards = ids.map((id) => {
      const fig = currentCatalog.figures[id];
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "ap-card";
      b.dataset.avatar = id;
      const label = fig.label || defaultLabel(id);
      b.setAttribute("aria-label", `${label}${fig.summary ? ` — ${fig.summary}` : ""}`);

      if (fig.thumbUrl) {
        const img = doc.createElement("img");
        img.className = "ap-portrait";
        img.src = fig.thumbUrl;
        img.alt = "";
        img.loading = "lazy";
        b.append(img);
      }
      const nm = doc.createElement("span");
      nm.className = "ap-name";
      nm.textContent = label;
      b.append(nm);
      if (fig.summary) {
        const sub = doc.createElement("span");
        sub.className = "ap-sub";
        sub.textContent = fig.summary;
        b.append(sub);
      }
      b.addEventListener("click", () => { void choose(id); });
      grid.append(b);
      return b;
    });
    btn.hidden = ids.length === 0;
    paint();
  }

  function paint() {
    const eff = effectiveFigure();
    const activeId = eff?.id ?? selected;
    const isCustom = !!selected && selected === eff?.id;

    if (eff?.thumbUrl) {
      swatch.src = eff.thumbUrl;
      swatch.hidden = false;
    } else {
      swatch.hidden = true;
    }

    btn.classList.toggle("open", open);
    btn.classList.toggle("custom", isCustom);
    btn.setAttribute("aria-expanded", String(open));
    btn.title = eff ? `Avatar: ${eff.label || defaultLabel(eff.id)}` : "Choose your avatar";

    currentNote.textContent = eff
      ? `${eff.label || defaultLabel(eff.id)}${isCustom ? "" : " (default)"}`
      : "None chosen: you're a light and your name";
    // What there is to go back to: their own figure, or the default everyone wears until they pick.
    const usual = figureFor(getMe(), currentCatalog, null);
    resetBtn.textContent = usual ? "Use my default" : "Wear no figure";
    resetBtn.title = usual ? `What you wear until you pick: ${usual.label || defaultLabel(usual.id)}` : "Be a light and your name again";

    for (const b of cards) {
      const on = b.dataset.avatar === activeId;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.disabled = saving;
    }

    resetBtn.disabled = saving || !isCustom;
    statusEl.textContent = statusText;
    statusEl.classList.toggle("err", statusErr);
    if (open) placePanel();
  }

  function placePanel() {
    if (!win) return;
    const pad = 12;
    const br = btn.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    const pw = pr.width || Math.min(332, win.innerWidth - pad * 2);
    const ph = pr.height || 320;
    let left = br.right - pw;
    if (left < pad) left = br.left;
    left = Math.max(pad, Math.min(left, win.innerWidth - pw - pad));
    let top = br.bottom + 6;
    if (top + ph > win.innerHeight - pad && br.top - ph - 6 >= pad) {
      top = br.top - ph - 6;
    } else {
      top = Math.max(pad, Math.min(top, win.innerHeight - ph - pad));
    }
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }

  function setOpen(next) {
    open = !!next;
    panel.hidden = !open;
    paint();
    if (open) {
      placePanel();
      (grid.querySelector(".ap-card.on") ?? grid.querySelector(".ap-card"))?.focus();
    }
  }

  async function choose(nextId) {
    const clean = normalizeAvatarId(nextId);
    if (nextId !== null && nextId !== "" && !clean) return;
    if (saving) return;
    const prev = selected;
    const me = getMe();
    saving = true;
    statusText = isLive() ? "Saving…" : "";
    statusErr = false;
    selected = clean;
    paint();

    if (isLive() && fetchFn) {
      try {
        const r = await fetchFn("/api/avatar", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ avatar: clean }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) {
          selected = prev;
          saving = false;
          statusText = j.why || `Couldn't save avatar (${r.status}).`;
          statusErr = true;
          paint();
          return;
        }
        selected = normalizeAvatarId(j.avatar);
        saveStoredAvatar(me, selected, storage);
        saving = false;
        statusText = selected ? "Saved" : "Reset to default";
        statusErr = false;
        onSelect(selected);
        paint();
      } catch {
        selected = prev;
        saving = false;
        statusText = "The house didn't answer; avatar unchanged.";
        statusErr = true;
        paint();
      }
      return;
    }

    saveStoredAvatar(me, selected, storage);
    saving = false;
    statusText = selected ? "Saved in this browser" : "Reset to default";
    statusErr = false;
    onSelect(selected);
    paint();
  }

  const onBtnClick = (e) => {
    e.stopPropagation();
    setOpen(!open);
  };
  const onDocPointerDown = (e) => {
    if (!open) return;
    if (panel.contains(e.target) || btn.contains(e.target)) return;
    setOpen(false);
  };
  const onDocKeydown = (e) => {
    if (!open || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    setOpen(false);
    btn.focus();
  };
  const onResize = () => {
    if (open) placePanel();
  };
  const onStorage = (e) => {
    if (e.key !== avatarStorageKey(getMe())) return;
    selected = normalizeAvatarId(e.newValue);
    onSelect(selected);
    paint();
  };

  btn.addEventListener("click", onBtnClick);
  doc.addEventListener("pointerdown", onDocPointerDown);
  doc.addEventListener("keydown", onDocKeydown, true);
  win?.addEventListener("resize", onResize);
  win?.addEventListener("storage", onStorage);

  rebuildGrid();

  return {
    btn,
    panel,
    get: () => selected,
    setCatalog(next) {
      currentCatalog = next ?? { figures: {}, generic: [] };
      rebuildGrid();
    },
    sync(next) {
      const clean = normalizeAvatarId(next);
      if (clean === selected) { paint(); return; }
      selected = clean;
      statusText = "";
      statusErr = false;
      paint();
    },
    open: () => setOpen(true),
    close: () => setOpen(false),
    destroy() {
      btn.removeEventListener("click", onBtnClick);
      doc.removeEventListener("pointerdown", onDocPointerDown);
      doc.removeEventListener("keydown", onDocKeydown, true);
      win?.removeEventListener("resize", onResize);
      win?.removeEventListener("storage", onStorage);
      btn.remove();
      panel.remove();
    },
  };
}
