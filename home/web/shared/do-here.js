/**
 * What you can do where you stand, on the household's own page: one menu beside "Sit or go somewhere", and a few boxes under it when the
 * act takes words: bring a chair, lay a log,
 * put the coffee on. The acts and their words are the world's own (/api/things); a page only offers what the world offered.
 *
 * Only the kinds somebody has tried on this page are in it. Add one here when you've walked it.
 */
import { actInput } from "./act-input.js";
import { cap, safe } from "./common.js";
import { request as fetch } from "./service.js";
const TRIED = new Set(["fire", "pot", "hearthside", "television", "lamp-path"]);

export function createDoHere(home, menu, form) {
  let things = null, busy = false, asking = null;
  const offered = () => (things?.live ? things.things ?? [] : []).filter((t) => TRIED.has(t.kind)).flatMap((t) => (t.acts ?? []).map((act) => {
    const name = t.state?.name ?? cap(String(t.id).replaceAll("-", " "));
    return { key: `${t.id} ${act}`, t, act, label: cap((t.say?.[act] ?? `${act} {name}`).replaceAll("{name}", name.replace(/^The /, "the "))) };
  }));
  function paint() {
    const list = offered(), was = list.map((o) => o.key + o.label).join("|");
    menu.hidden = !list.length; menu.disabled = busy;
    if (asking && !list.some((o) => o.key === asking)) shut();   // they've moved, or it's been taken home
    if (menu.dataset.for === was) return;
    menu.dataset.for = was;
    menu.replaceChildren(new Option("Do something here…", ""), ...list.map((o) => new Option(o.label, o.key)));
  }
  const shut = () => { asking = null; form.hidden = true; form.replaceChildren(); };
  async function send(o, input) {
    if (busy) return false;
    busy = true; paint();
    let done = false;
    try {
      const r = await fetch("/api/things", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: o.t.id, act: o.act, seen: o.t.seen ?? things.seen, input }) });
      const j = await r.json().catch(() => null);
      done = r.ok && j?.ok === true; if (done) home.view?.did?.(o.t, o.act);
      home.say(done ? j.words ?? "Done." : j?.ok === false && j.why ? cap(j.why) : "The house couldn’t confirm what happened. Look again before doing it twice.");
    } catch { home.say("The house couldn’t confirm what happened. Look again before doing it twice."); }
    busy = false;
    await home.refreshThings(); paint();
    return done;
  }
  function askFor(o, spec) {
    asking = o.key;
    form.innerHTML = (spec.controls ?? []).map((c) => `<label>${safe(c.prompt)}<select name="${safe(c.field)}">${c.choices.map((x) => `<option value="${safe(String(x.value))}">${safe(x.label)}</option>`).join("")}</select></label>`).join("") + spec.fields.map((f) => `<label>${safe(f.prompt)}<input type="text" name="${safe(f.field)}" maxlength="${f.max}" autocomplete="off"></label>`).join("")
      + (spec.note ? `<p>${safe(spec.note)}</p>` : "") + `<p><button type="submit">${safe(spec.submit)}</button> <button type="button" class="not-yet">Not yet</button></p>`;
    form.hidden = false; form.querySelector("select, input")?.focus();
  }
  menu.addEventListener("change", () => {
    const o = offered().find((o) => o.key === menu.value);
    menu.value = ""; menu.blur();
    if (!o || busy) return;
    const spec = actInput(o.t, o.act, home.state.me);
    if (spec) askFor(o, spec); else { shut(); void send(o, {}); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const o = offered().find((o) => o.key === asking); if (!o) return shut();   // as the house is now, not as it was when the boxes opened
    const input = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v));
    if (await send(o, input)) shut();
  });
  form.addEventListener("click", (e) => { if (e.target.closest(".not-yet")) shut(); });
  form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } });
  return { set(t) { things = t; paint(); } };
}
