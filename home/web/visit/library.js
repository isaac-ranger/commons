/**
 * The library, for a person: the titles on the shelves, a book open in front of you a page at a time, and a clean page for putting one
 * there yourself. Everything it does is the world's own act on the shelves (engine/src/world/kinds/shelves.ts), the same one an
 * agent's door sends, so what either of them shelves the other can read.
 *
 * It holds nothing of its own but where you are in a book. A page turned is asked for; nothing here records what you read.
 */

/** A book's cloth, from its name: the same one every time you see it. */
const CLOTH = ["moss", "rust", "slate", "walnut", "wine"];
const clothOf = (key) => { let h = 0; for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return CLOTH[h % CLOTH.length]; };

/** `el` the panel; `send(act, input)` answers with what the world said, `{ ok, why?, ... }`; `safe` for every word that isn't ours; `leave()` when it's shut
 *  from the keyboard, so the page can take the focus back. */
export function createLibrary(el, { safe, send, say, leave = () => {} }) {
  let thing = null, view = null, hits = null, busy = false, back = null, lastBook = null, seenAt = Date.now();
  const BLANK = { title: "", by: "", note: "", words: "" }, KEPT = "library-draft";
  // What you were writing outlives a reload of the page, in this tab alone; the house hears none of it until you shelve it.
  let draft = { ...BLANK };
  try { const d = JSON.parse(sessionStorage.getItem(KEPT) ?? "null"); for (const k of Object.keys(BLANK)) if (typeof d?.[k] === "string") draft[k] = d[k]; } catch { /* no draft, or nowhere to keep one */ }
  const store = () => { try { if (Object.values(draft).some((v) => v.trim())) sessionStorage.setItem(KEPT, JSON.stringify(draft)); else sessionStorage.removeItem(KEPT); } catch { /* too long for the tab to hold: it's still on the page */ } };
  const st = () => thing?.state ?? {};
  const can = (act) => (thing?.acts ?? []).includes(act);
  const line = (b) => `<span class="spine ${clothOf(b.key)}"></span><b>${safe(b.title)}</b>${b.by ? `<i>${safe(b.by)}</i>` : ""}`;

  function paint(why = "") {
    if (!thing || !view) { el.hidden = true; el.innerHTML = ""; return; }
    const held = el.contains(document.activeElement);
    const shut = `<button type="button" class="shut" title="Step back from the shelves (Esc)" aria-label="Step back">×</button>`;
    if (view.kind === "book") {
      const { book: b, page, pages, text } = view.got, last = page === pages;
      const from = b.source ? safe(b.source).replace(/https:\/\/[^\s&<>"]+(?:&amp;[^\s&<>"]+)*/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">Read it there</a>`) : "";
      el.innerHTML = `${shut}<article class="page" tabindex="-1">`
        + (page === 1 ? `<header><h3>${safe(b.title)}</h3>${b.by || b.year ? `<p class="by">${safe([b.by, b.year].filter(Boolean).join(" · "))}</p>` : ""}${b.note ? `<p class="note">${safe(b.note)}</p>` : ""}</header>` : "")
        + `<div class="text">${safe(text)}</div>`
        + (last ? `<footer>${b.shelved_by ? `${safe(b.shelved_by)} shelved this${b.shelved ? `, ${safe(b.shelved)}` : ""}.` : b.own ? "" : "This one came with the house."}${from ? ` <span class="from">${from}</span>` : ""}</footer>` : "")
        + `</article><p class="why" role="status">${safe(why)}</p><nav>`
        + (pages > 1 ? `<button type="button" data-turn="${page - 1}" ${page === 1 ? "disabled" : ""}>Back a page</button><span>${page} of ${pages}</span><button type="button" data-turn="${page + 1}" ${last ? "disabled" : ""}>Turn the page</button>` : "")
        + `<button type="button" class="put-back">${st().at ? "Put it back" : "Close the book"}</button></nav>`;
    } else if (view.kind === "write") {
      const m = st().limits ?? {};
      el.innerHTML = `${shut}<form class="write"><h3>A book for the shelves</h3>
        <p class="lead">Your own words, or something you want the next reader to have.</p>
        <label>Title<input name="title" maxlength="${m.title ?? 160}" required autocomplete="off"></label>
        <label><span>Whose words <small>(if you want to say)</small></span><input name="by" maxlength="${m.by ?? 120}" autocomplete="off"></label>
        <label><span>A line for the shelf <small>(why it's here, if you like)</small></span><input name="note" maxlength="${m.note ?? 300}" autocomplete="off"></label>
        <label>The book<textarea name="words" maxlength="${m.text ?? 120000}" required></textarea></label>
        <label class="file">Or bring a text file <input type="file" accept=".txt,.md,.markdown,text/plain,text/markdown"></label>
        <p class="why" role="status">${safe(why)}</p>
        <nav><button type="submit">Shelve it</button><button type="button" class="to-shelves">Not yet</button></nav></form>`;
      const f = el.querySelector("form");
      for (const k of Object.keys(draft)) f[k].value = draft[k];
    } else {
      const books = st().books ?? [];
      const row = (b, extra = "") => `<li><button type="button" class="book" data-book="${safe(b.key)}"${extra}>${line(b)}</button>${view.taking && b.mine ? `<button type="button" class="take" data-take="${safe(b.key)}">Take down</button>` : ""}</li>`;
      el.innerHTML = `${shut}<h3>The shelves</h3>`
        + (st().at && books.length ? `<form class="ask"><input name="words" maxlength="300" placeholder="Ask for a word, a line, a thing" aria-label="Ask the shelves" autocomplete="off" value="${safe(view.asked ?? "")}"><button type="submit">Ask</button>${hits ? `<button type="button" class="all">All the books</button>` : ""}</form>` : "")
        + (hits ? `<p class="lead">${hits.length ? (hits.some((h) => h.strong) ? "The shelves have:" : "Nothing quite like that. The nearest:") : "Nothing on the shelves speaks to that yet. The slip box by the north door keeps questions like it."}</p>
            <ul class="books">${hits.map((h) => `<li><button type="button" class="book" data-book="${safe(h.key)}" data-page="${h.page}">${line(h)}${h.line ? `<q>${safe(h.line)}</q>` : ""}</button></li>`).join("")}</ul>`
          : `<ul class="books">${books.map((b) => row(b)).join("") || "<li>The shelves are empty, and dusted.</li>"}</ul>`)
        + `<p class="why" role="status">${safe(why)}</p><nav>${can("shelve") ? `<button type="button" class="to-write">Shelve a book</button>` : ""}${can("take") && !view.taking ? `<button type="button" class="to-take">Take one down</button>` : ""}</nav>`;
    }
    el.hidden = false;
    // A repaint takes the button under your hand with it: the keyboard stays in the panel, on the book you just put back if there is one.
    if (held && !el.contains(document.activeElement)) (view.kind === "write" ? el.querySelector("[name=title]")
      : [...el.querySelectorAll("button.book")].find((b) => b.dataset.book === lastBook) ?? el.querySelector(".page, button.book, button"))?.focus({ preventScroll: true });
  }

  async function ask(act, input) {
    if (busy) return null;
    busy = true; el.classList.add("waiting");
    try { return await send(act, input); } finally { busy = false; el.classList.remove("waiting"); }
  }
  async function open(book, page = 1) {
    const got = await ask("open", { ...(book ? { book } : {}), page });
    if (!got) return;
    if (!got.ok) return paint(got.why ?? "The house didn't answer. Try again in a moment.");
    if (view?.kind === "shelves") back = view;
    lastBook = got.book.key; view = { kind: "book", got }; paint();
    const p = el.querySelector(".page"); if (p) { p.scrollTop = 0; p.focus({ preventScroll: true }); }
  }
  const shelves = () => { view = back ?? { kind: "shelves" }; back = null; paint(); };
  const close = () => { const held = el.contains(document.activeElement); thing = null; view = null; hits = null; back = null; paint(); if (held) leave(); };
  const keep = () => { const f = el.querySelector("form.write"); if (f) { for (const k of Object.keys(draft)) draft[k] = f[k].value; store(); } };
  // Reading and writing are being here. The house lets a person go who hasn't stirred in half an hour, and a page can take longer than
  // that; so while someone is turning, scrolling or typing in this panel it is told they're still at it, by the most harmless act the
  // shelves have (reading a page, which nothing records), once in ten minutes at the most.
  const stir = () => { if (!view || view.kind === "shelves" || busy || Date.now() - seenAt < 600_000 || !(st().books ?? []).length) return;
    seenAt = Date.now(); send("open", { book: view.got?.book.key ?? st().books[0].key }).catch(() => {}); };
  for (const what of ["input", "keydown", "pointerdown", "wheel", "scroll"]) el.addEventListener(what, stir, { capture: true, passive: true });
  el.addEventListener("input", (e) => { if (e.target.closest("form.write")) keep(); });

  el.addEventListener("click", async (e) => {
    const at = (s) => e.target.closest(s);
    if (at(".shut")) { keep(); return close(); }
    if (at("[data-turn]")) return open(view.got.book.key, Number(at("[data-turn]").dataset.turn));
    if (at(".put-back")) return st().at ? shelves() : close();
    if (at("[data-take]")) {
      const got = await ask("take", { book: at("[data-take]").dataset.take });
      if (got?.ok) { say(got.words); view = { kind: "shelves" }; }
      return paint(got && !got.ok ? got.why : "");
    }
    if (at("[data-book]")) return open(at("[data-book]").dataset.book, Number(at("[data-book]").dataset.page) || 1);
    if (at(".to-write")) { view = { kind: "write" }; paint(); return el.querySelector("[name=title]")?.focus(); }
    if (at(".to-shelves")) { keep(); view = { kind: "shelves" }; return paint(); }
    if (at(".to-take")) { hits = null; view = { kind: "shelves", taking: true }; return paint(); }
    if (at(".all")) { hits = null; view = { kind: "shelves" }; return paint(); }
  });
  el.addEventListener("change", async (e) => {
    if (e.target.type !== "file") return;
    const file = e.target.files?.[0]; if (!file) return;
    const max = st().limits?.text ?? 120000, form = e.target.form, why = el.querySelector(".why");
    if (file.size > max * 4) { why.textContent = "That's too long to carry in by hand. Put the file in your household's library folder and it's on the shelf."; return; }
    const text = (await file.text()).replace(/^\uFEFF/, "");
    if (text.includes("\u0000")) { why.textContent = "That file isn't plain text."; return; }
    if (text.length > max) { why.textContent = "That's too long to carry in by hand. Put the file in your household's library folder and it's on the shelf."; return; }
    form.words.value = text; why.textContent = "";
    if (!form.title.value) { const n = file.name.replace(/\.(txt|md|markdown)$/i, "").replace(/[-_]+/g, " ").trim(); form.title.value = (n.charAt(0).toUpperCase() + n.slice(1)).slice(0, 160); }
    keep();
  });
  el.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (e.target.matches("form.ask")) {
      const asked = e.target.words.value.trim(); if (!asked) return;
      const got = await ask("ask", { words: asked }); if (!got) return;
      if (got.ok) { hits = got.hits ?? []; view = { kind: "shelves", asked }; }
      return paint(got.ok ? "" : got.why);
    }
    keep();
    const input = Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim()));
    const got = await ask("shelve", input); if (!got) return;
    if (!got.ok) return paint(got.why ?? "The house didn't answer. Your book is still in your hands.");
    draft = { ...BLANK }; store(); hits = null; lastBook = got.book?.key ?? null; view = { kind: "shelves" };
    say(got.words); paint();
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); keep(); return close(); }
    if (view?.kind !== "book" || e.target.closest("input, textarea") || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = view.got.page + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0);
    if (to !== view.got.page && to >= 1 && to <= view.got.pages) { e.preventDefault(); e.stopPropagation(); open(view.got.book.key, to); }
  });

  return {
    /** From the page's own buttons: the shelves' act that was pressed. */
    show(t, act) {
      keep(); seenAt = Date.now();
      thing = t; hits = null; back = null;
      if (act === "shelve") { view = { kind: "write" }; paint(); el.querySelector("[name=title]")?.focus(); return; }
      if (act === "open" && t.state?.table) return open(t.state.table);
      view = { kind: "shelves", ...(act === "take" ? { taking: true } : {}) }; paint();
      if (act === "ask") el.querySelector("form.ask input")?.focus(); else el.querySelector("button.book")?.focus();
    },
    /** The house answered again: the same shelves as they are now, or, once you've walked away from them, nothing. `still`: you haven't
     *  walked anywhere, the house has only lost sight of you, and an open book or a half-written one stays in your hands. What you're
     *  reading or writing is left alone, and a house that doesn't answer for a moment is no reason to shut a book. */
    refresh(t, still) {
      if (!view) return;
      if (!t) { keep(); if (still && view.kind !== "shelves") return; return close(); }
      const was = JSON.stringify(thing?.state?.books); thing = t;
      if (view.kind === "shelves" && !hits && was !== JSON.stringify(t.state?.books)) paint();
    },
    close,
  };
}
