/**
 * Per-browser text size and font-type preferences for the owner web views (Built and Thin).
 * the human behind this repository: "I need to be able to change the text size and type for my web view too."
 */
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TEXT_PREFS,
  TEXT_FONTS,
  TEXT_PREFS_KEY,
  TEXT_SIZES,
  applyTextPrefs,
  initTextPrefs,
  loadTextPrefs,
  normalizeTextPrefs,
  saveTextPrefs,
} from "../../home/web/shared/text-prefs.js";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    raw: data,
  };
}

function fakeRoot() {
  const props = new Map<string, string>();
  const dataset: Record<string, string> = {};
  return {
    style: { setProperty: (k: string, v: string) => { props.set(k, v); } },
    dataset,
    props,
  };
}

describe("text-prefs model and persistence", () => {
  test("defaults cleanly when storage is empty, malformed, or has unknown values", () => {
    expect(loadTextPrefs(memoryStorage())).toEqual({ size: "md", font: "serif" });
    expect(loadTextPrefs(memoryStorage({ [TEXT_PREFS_KEY]: "not-json{" }))).toEqual(DEFAULT_TEXT_PREFS);
    expect(loadTextPrefs(memoryStorage({ [TEXT_PREFS_KEY]: JSON.stringify({ size: "giant", font: "comic" }) }))).toEqual(DEFAULT_TEXT_PREFS);
    expect(normalizeTextPrefs(null)).toEqual(DEFAULT_TEXT_PREFS);
  });

  test("round-trips valid size and font choices per browser", () => {
    const store = memoryStorage();
    saveTextPrefs({ size: "xs", font: "sans" }, store);
    expect(loadTextPrefs(store)).toEqual({ size: "xs", font: "sans" });

    saveTextPrefs({ size: "xl", font: "mono" }, store);
    expect(loadTextPrefs(store)).toEqual({ size: "xl", font: "mono" });
  });

  test("offers strictly ascending sizes below and above default, and distinct font stacks", () => {
    const scales = TEXT_SIZES.map((s) => s.scale);
    for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeGreaterThan(scales[i - 1]);
    expect(scales[0]).toBeLessThan(1);
    expect(scales.at(-1)!).toBeGreaterThan(1);
    expect(new Set(TEXT_FONTS.map((f) => f.stack)).size).toBe(TEXT_FONTS.length);
  });

  test("applies CSS custom properties and data attributes onto :root", () => {
    const root = fakeRoot();
    const res = applyTextPrefs({ size: "sm", font: "book" }, root as any);
    expect(res.size).toBe("sm");
    expect(res.font).toBe("book");
    expect(root.props.get("--text-scale")).toBe("0.88");
    expect(root.props.get("--text-font")).toContain("P052");
    expect(root.dataset.textSize).toBe("sm");
    expect(root.dataset.textFont).toBe("book");
  });

  test("tolerates a throwing/private localStorage without failing live updates", () => {
    const broken = {
      getItem: () => { throw new Error("SecurityError"); },
      setItem: () => { throw new Error("QuotaExceededError"); },
    };
    const root = fakeRoot();
    const api = initTextPrefs({ tabs: null, storage: broken as any, root: root as any, doc: null, win: null });
    expect(api.get()).toEqual(DEFAULT_TEXT_PREFS);
    expect(api.set({ size: "xs", font: "sans" })).toEqual({ size: "xs", font: "sans" });
    expect(root.props.get("--text-scale")).toBe("0.78");
    expect(root.props.get("--text-font")).toContain("Red Hat Text");
  });

  test("consumes Escape in capture phase while Aa panel is open, and lets it pass when closed", () => {
    const makeEl = (tag: string) => {
      const attrs = new Map<string, string>();
      const classes = new Set<string>();
      const listeners = new Map<string, Function[]>();
      const el: any = {
        tagName: tag.toUpperCase(),
        children: [] as any[],
        dataset: {} as Record<string, string>,
        style: {} as Record<string, string>,
        hidden: false,
        disabled: false,
        focused: false,
        classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        addEventListener: (t: string, fn: Function) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
        append: (...xs: any[]) => el.children.push(...xs),
        before: () => {},
        contains: () => false,
        focus: () => { el.focused = true; },
      };
      return el;
    };
    const docListeners: Array<{ type: string; fn: Function; capture: boolean }> = [];
    const doc: any = {
      createElement: makeEl,
      addEventListener: (type: string, fn: Function, capture = false) => docListeners.push({ type, fn, capture: !!capture }),
      removeEventListener: (type: string, fn: Function, capture = false) => {
        const i = docListeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === !!capture);
        if (i >= 0) docListeners.splice(i, 1);
      },
    };
    const root = fakeRoot();
    const api = initTextPrefs({ tabs: makeEl("nav"), storage: memoryStorage(), root: root as any, doc, win: null });
    const keyListener = docListeners.find((l) => l.type === "keydown");
    expect(keyListener?.capture).toBe(true);

    // While open: Escape must be prevented and stopped from bubbling to window's wholeHouse handler
    api.open();
    expect((api as any).el.hidden).toBe(false);
    let prevented = false, stopped = false, immediate = false;
    keyListener!.fn({
      key: "Escape",
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
      stopImmediatePropagation: () => { immediate = true; },
    });
    expect(prevented).toBe(true);
    expect(stopped).toBe(true);
    expect(immediate).toBe(true);
    expect((api as any).el.hidden).toBe(true);
    expect((api as any).trigger.focused).toBe(true);

    // While closed: Escape must pass straight through untouched
    prevented = stopped = immediate = false;
    keyListener!.fn({
      key: "Escape",
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
      stopImmediatePropagation: () => { immediate = true; },
    });
    expect(prevented).toBe(false);
    expect(stopped).toBe(false);
    expect(immediate).toBe(false);

    api.destroy();
    expect(docListeners.filter((l) => l.type === "keydown")).toHaveLength(0);
  });
});
