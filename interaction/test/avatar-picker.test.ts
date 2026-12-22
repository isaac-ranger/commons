/**
 * Base generic human avatar kit (v1-v6) + web avatar picker UI tests.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { figureFor, loadFigures } from "../../home/web/shared/figure-pick.js";
import {
  avatarStorageKey,
  initAvatarPicker,
  loadStoredAvatar,
  normalizeAvatarId,
  saveStoredAvatar,
} from "../../home/web/shared/avatar-picker.js";

const ROOT = join(import.meta.dir, "..", "..");
const AVATARS_DIR = join(ROOT, "home", "web", "built", "avatars");
const STORE = process.env.COMMONS_V35_BAKE_STORE || join(homedir(), ".commons", "art");   // where the release's archives are kept

mkdirSync(join(homedir(), ".cache"), { recursive: true });
const scratch = mkdtempSync(join(homedir(), ".cache", "v35-avatar-picker-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
    raw: data,
  };
}

function makeFakeDom() {
  const makeEl = (tag: string) => {
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const listeners = new Map<string, Function[]>();
    const children: any[] = [];
    const el: any = {
      tagName: tag.toUpperCase(),
      id: "",
      type: "",
      src: "",
      alt: "",
      loading: "",
      textContent: "",
      title: "",
      hidden: false,
      disabled: false,
      dataset: {} as Record<string, string>,
      style: {} as Record<string, string>,
      children,
      parentElement: null as any,
      classList: {
        toggle: (c: string, on?: boolean) => (on ? classes.add(c) : classes.delete(c)),
        contains: (c: string) => classes.has(c),
      },
      set className(v: string) { classes.clear(); for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c); },
      get className() { return [...classes].join(" "); },
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      append: (...nodes: any[]) => { for (const n of nodes) { n.parentElement = el; children.push(n); } },
      replaceChildren: (...nodes: any[]) => { children.length = 0; el.append(...nodes); },
      remove: () => {},
      contains: (target: any): boolean => target === el || children.some((c) => c.contains?.(target)),
      focus: () => {},
      getBoundingClientRect: () => ({ left: 400, right: 480, top: 20, bottom: 52, width: 80, height: 32 }),
      querySelector: (sel: string): any => {
        if (sel === ".ap-card.on") return el.find((n: any) => n.classList?.contains("ap-card") && n.classList?.contains("on"));
        if (sel === ".ap-card") return el.find((n: any) => n.classList?.contains("ap-card"));
        return null;
      },
      find: (pred: (n: any) => boolean): any => {
        for (const c of children) { if (pred(c)) return c; const hit = c.find?.(pred); if (hit) return hit; }
        return null;
      },
      addEventListener: (ev: string, fn: Function) => { const list = listeners.get(ev) ?? []; list.push(fn); listeners.set(ev, list); },
      removeEventListener: (ev: string, fn: Function) => { listeners.set(ev, (listeners.get(ev) ?? []).filter((f) => f !== fn)); },
      dispatch: (ev: string, event: any = {}) => { for (const fn of [...(listeners.get(ev) ?? [])]) fn(event); },
    };
    return el;
  };
  const docListeners = new Map<string, Array<{ fn: Function; capture: boolean }>>();
  const body = makeEl("body");
  const doc: any = {
    body,
    createElement: (tag: string) => makeEl(tag),
    addEventListener: (ev: string, fn: Function, capture = false) => {
      const list = docListeners.get(ev) ?? [];
      list.push({ fn, capture: !!capture });
      docListeners.set(ev, list);
    },
    removeEventListener: (ev: string, fn: Function, capture = false) => {
      docListeners.set(ev, (docListeners.get(ev) ?? []).filter((x) => !(x.fn === fn && x.capture === !!capture)));
    },
    dispatch: (ev: string, event: any) => {
      const list = docListeners.get(ev) ?? [];
      for (const h of list.filter((x) => x.capture)) { if (event._stopped) break; h.fn(event); }
      for (const h of list.filter((x) => !x.capture)) { if (event._stopped) break; h.fn(event); }
    },
  };
  const win: any = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { doc, win, mount: makeEl("div") };
}

describe("base generic human avatars kit", () => {
  test("all six figures are offered with portrait thumbnails", () => {
    const manifest = JSON.parse(readFileSync(join(AVATARS_DIR, "bodies.json"), "utf8"));
    expect(manifest.generic).toEqual([
      "v1-green-knit",
      "v2-wayfarer",
      "v3-mason",
      "v4-slate-knit",
      "v5-maker",
      "v6-cardigan",
    ]);
    expect(Object.keys(manifest.figures)).toHaveLength(6);
    for (const id of Object.keys(manifest.figures)) {
      const f = manifest.figures[id];
      expect(f?.kind).toBe("skeletal");
      expect(f?.label).toBeTruthy();
      expect(existsSync(join(AVATARS_DIR, f.thumb))).toBe(true);
    }
  });

  // The figures themselves are one of the release's archives, too big for git. Where the archive has arrived this places all
  // six from it. Where it hasn't, the test is skipped and its name says so, so the count of skipped tests is the count of
  // things not proved here. A release is checked with the archives in place and nothing skipped.
  const PIN = readFileSync(join(AVATARS_DIR, "figures.sha256"), "utf8").trim().split(/\s+/)[0];
  if (!PIN || !/^[a-f0-9]{64}$/.test(PIN)) throw new Error("Invalid avatar checksum in figures.sha256");
  const ARRIVED = existsSync(join(STORE, PIN + ".tar"));
  test.skipIf(!ARRIVED)(`the release's avatars archive places all six figures${ARRIVED ? "" : " (not run: " + PIN.slice(0, 12) + "….tar isn't in " + STORE + ")"}`, () => {
    const manifest = JSON.parse(readFileSync(join(AVATARS_DIR, "bodies.json"), "utf8"));
    // The starter's placer (tools/house.ts) on every system, and the installer's (place-figures.sh) where there is bash.
    const placers: [string, string[]][] = [["starter", [process.execPath, join(ROOT, "tools", "house.ts"), "place-figures"]]];
    if (process.platform !== "win32") placers.push(["installer", ["bash", join(ROOT, "home", "tools", "place-figures.sh")]]);
    for (const [who, argv] of placers) {
      const testDir = join(scratch, `placed-${who}`);
      mkdirSync(testDir, { recursive: true });
      writeFileSync(join(testDir, "figures.sha256"), readFileSync(join(AVATARS_DIR, "figures.sha256")));
      const r = Bun.spawnSync([...argv, testDir, STORE]);
      expect({ who, code: r.exitCode, said: r.stderr.toString().trim() }).toEqual({ who, code: 0, said: "" });
      for (const id of Object.keys(manifest.figures)) {
        expect(existsSync(join(testDir, manifest.figures[id].file))).toBe(true);
      }
    }
  });

  test("each figure can be chosen and saved, and until then everyone wears the same default", async () => {
    const raw = JSON.parse(readFileSync(join(AVATARS_DIR, "bodies.json"), "utf8"));
    const catalog = await loadFigures(new URL("https://trial.invalid/"), async (url: URL) =>
      url.pathname.includes("household") ? new Response(null, { status: 404 }) : Response.json(raw));
    expect(catalog.generic).toEqual(Object.keys(raw.figures));
    const store = memoryStorage();
    for (const id of catalog.generic) {
      saveStoredAvatar("jo", id, store);
      expect(figureFor("jo", catalog, loadStoredAvatar("jo", store))?.id).toBe(id);
    }
    for (let i = 0; i < 120; i++) expect(figureFor("guest-" + i, catalog)?.id).toBe("v1-green-knit");   // never one by the letters of a name
    for (const id of catalog.generic) expect(figureFor(id, catalog)?.id).toBe("v1-green-knit");   // a shared figure isn't anyone's own by being their name
  });

  test("a household's list applies to the picker, saved choices and defaults alike", async () => {
    const raw = JSON.parse(readFileSync(join(AVATARS_DIR, "bodies.json"), "utf8"));
    const only = "v2-wayfarer";
    const catalog = await loadFigures(new URL("https://trial.invalid/"), async (url: URL) =>
      Response.json(url.pathname.includes("household") ? { generic: [only] } : raw));
    const { doc, win, mount } = makeFakeDom();
    const api = initAvatarPicker({ catalog, doc, win, mount, initial: "v1-green-knit", getMe: () => "jo" });
    const grid = api.panel.find((n: any) => n.classList?.contains("ap-grid"));
    expect(grid.children.map((c: any) => c.dataset.avatar)).toEqual([only]);
    expect(figureFor("jo", catalog, "v1-green-knit")).toBeNull();   // a choice the household no longer offers isn't swapped for another
    expect(figureFor("jo", catalog)).toBeNull();   // offering one figure isn't putting anyone in it
    expect(api.btn.classList.contains("custom")).toBe(false);
    api.destroy();
    // A household that names its own default has chosen for its people, and that choice is kept.
    const chosen = await loadFigures(new URL("https://trial.invalid/"), async (url: URL) =>
      Response.json(url.pathname.includes("household") ? { generic: [only], defaultSlots: [only] } : raw));
    expect(figureFor("jo", chosen)?.id).toBe(only);
    // One that offers a list with the house's default in it, and names none, keeps the house's.
    const some = await loadFigures(new URL("https://trial.invalid/"), async (url: URL) =>
      Response.json(url.pathname.includes("household") ? { generic: ["v3-mason", "v1-green-knit"] } : raw));
    expect(["jo", "ann", "sam"].map((n) => figureFor(n, some)?.id)).toEqual(Array(3).fill("v1-green-knit"));
  });
});

describe("figureFor precedence and avatar-picker UI", () => {
  const catalog = {
    generic: ["v1-green-knit", "v2-wayfarer", "v5-maker"],
    figures: {
      wren: { id: "wren", url: "/avatars/household/wren.glb", label: "Wren" },
      "v1-green-knit": { id: "v1-green-knit", url: "/avatars/v1.glb", thumbUrl: "/avatars/thumbs/v1.jpg", label: "Green knit", summary: "Forest-green sweater" },
      "v2-wayfarer": { id: "v2-wayfarer", url: "/avatars/v2.glb", thumbUrl: "/avatars/thumbs/v2.jpg", label: "Wayfarer", summary: "Rust overshirt" },
      "v5-maker": { id: "v5-maker", url: "/avatars/v5.glb", thumbUrl: "/avatars/thumbs/v5.jpg", label: "Maker", summary: "Canvas work apron" },
    },
  };

  test("figureFor honors only generic preferred choices, ignores household-named overrides, and falls back deterministically", () => {
    expect(figureFor("jo", catalog, "v5-maker")?.id).toBe("v5-maker");
    expect(figureFor("jo", catalog, "unknown-id")?.id).toBe(figureFor("jo", catalog)?.id);
    // Household figure ids ("wren") are never selectable via preferred — prevents visitors from wearing a sibling's bespoke figure.
    expect(figureFor("jo", catalog, "wren")?.id).toBe(figureFor("jo", catalog)?.id);
    expect(figureFor("visitor-1", catalog, "wren")?.id).toBe(figureFor("visitor-1", catalog)?.id);
    expect(figureFor("wren", catalog, null)?.id).toBe("wren");
    expect(figureFor("wren", catalog, "v2-wayfarer")?.id).toBe("v2-wayfarer");
    expect(figureFor("visitor-42", catalog)?.id).toBe(figureFor("visitor-42", catalog)?.id);
  });

  test("storage helpers normalize and round-trip per user", () => {
    const store = memoryStorage();
    expect(normalizeAvatarId("../bad")).toBeNull();
    saveStoredAvatar("jo", "v2-wayfarer", store);
    expect(loadStoredAvatar("jo", store)).toBe("v2-wayfarer");
    expect(store.raw.get(avatarStorageKey("jo"))).toBe("v2-wayfarer");
    saveStoredAvatar("jo", null, store);
    expect(loadStoredAvatar("jo", store)).toBeNull();
  });

  test("live selection posts /api/avatar, calls onSelect, reverts honestly on failure, and consumes Escape in capture phase", async () => {
    const { doc, win, mount } = makeFakeDom();
    const store = memoryStorage();
    const picked: Array<string | null> = [];
    const calls: any[] = [];
    let failNext = false;

    const api = initAvatarPicker({
      mount,
      catalog,
      initial: null,
      getMe: () => "jo",
      isLive: () => true,
      storage: store,
      onSelect: (id) => picked.push(id),
      fetchFn: async (url: string, init: any) => {
        calls.push({ url, body: JSON.parse(init.body) });
        if (failNext) return new Response(JSON.stringify({ ok: false, why: "world down" }), { status: 503 });
        return new Response(JSON.stringify({ ok: true, avatar: JSON.parse(init.body).avatar }), { status: 200 });
      },
      doc,
      win,
    });

    // Open popover, verify capture-phase Escape closes without leaking to bubble listeners.
    let bubbleSaw = 0;
    doc.addEventListener("keydown", (e: any) => { if (e.key === "Escape") bubbleSaw++; }, false);
    api.btn.dispatch("click", { stopPropagation() {} });
    expect(api.panel.hidden).toBe(false);

    const esc1: any = { key: "Escape", _stopped: false, preventDefault() {}, stopPropagation() { this._stopped = true; }, stopImmediatePropagation() { this._stopped = true; } };
    doc.dispatch("keydown", esc1);
    expect(api.panel.hidden).toBe(true);
    expect(bubbleSaw).toBe(0);

    // Closed: Escape passes through normally.
    const esc2: any = { key: "Escape", _stopped: false, preventDefault() {}, stopPropagation() { this._stopped = true; }, stopImmediatePropagation() { this._stopped = true; } };
    doc.dispatch("keydown", esc2);
    expect(bubbleSaw).toBe(1);

    // Click v5-maker card -> posts /api/avatar and updates selection.
    const makerCard = api.panel.find((n: any) => n.dataset?.avatar === "v5-maker");
    expect(makerCard).toBeTruthy();
    makerCard.dispatch("click", {});
    await new Promise((r) => setTimeout(r, 10));
    expect(calls.at(-1)).toEqual({ url: "/api/avatar", body: { avatar: "v5-maker" } });
    expect(api.get()).toBe("v5-maker");
    expect(picked.at(-1)).toBe("v5-maker");

    // Failed save reverts cleanly and surfaces error honestly.
    failNext = true;
    const wayfarerCard = api.panel.find((n: any) => n.dataset?.avatar === "v2-wayfarer");
    wayfarerCard.dispatch("click", {});
    await new Promise((r) => setTimeout(r, 10));
    expect(api.get()).toBe("v5-maker");
    expect(picked.length).toBe(1);

    // Returning to the default clears the saved choice.
    failNext = false;
    const resetBtn = api.panel.find((n: any) => n.classList?.contains("ap-reset"));
    resetBtn.dispatch("click", {});
    await new Promise((r) => setTimeout(r, 10));
    expect(calls.at(-1)).toEqual({ url: "/api/avatar", body: { avatar: null } });
    expect(api.get()).toBeNull();
    expect(picked.at(-1)).toBeNull();
  });
});
