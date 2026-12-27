// Who is in the room with you: their names in a row by the picture, and a name lights when its person speaks, so you know which way
// to look.
//
// The page gives an element and, where its picture can do it, turnTo(name): turn the eyes to that person without getting up. Without
// turnTo a name is only a name, not a button. It repaints itself from two things common.js says on the document: "house:people" (the
// list of people was drawn again) and "house:said" ({ author, channel, length }: a line arrived, once each, however many tabs show it).
import { cap, lightOf, nameOf, safe } from "./common.js";

/** Who shares your room, by name so nobody's place in the row shifts when another nods off. `known` is false where the page can't say:
 *  the house never told it where everyone is, or you're aboard, where standing at the same mooring doesn't mean being on the same deck. */
export function company(state) {
  const me = state.walkers.find((w) => w.name === state.me);
  if (!me?.at?.room) return null;
  const known = state.everyone !== false && !state.onDeck;
  const here = known ? state.walkers.filter((w) => w !== me && w.at?.room === me.at.room).sort((a, b) => (a.name < b.name ? -1 : 1)) : [];
  return { room: state.onDeck ? "verdemere-deck" : me.at.room, known, here };
}

/** How long a name stays lit, in ms: about as long as the line takes to read, never under six seconds nor over thirty. */
export const litFor = (length) => Math.min(30, 6 + (Number(length) || 0) / 20) * 1000;

export function createWhoHere(home, el, { turnTo } = {}) {
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("who-here.css", import.meta.url) }));
  el.classList.add("whohere");
  if (!el.hasAttribute("aria-label")) el.setAttribute("aria-label", "Who is in the room with you");
  const lit = new Map();   // name → when it goes out
  let drawn = null, due = 0;

  const person = (w) => {
    const name = safe(nameOf(w.name)), tag = turnTo ? "button" : "span";
    const does = turnTo ? ` type="button" title="Look at ${name}"` : "";
    return `<li data-who="${safe(w.name)}"${w.asleep ? ' class="asleep"' : ""} style="--who:${lightOf(w.name)}"><${tag} class="one"${does}><span class="mark" aria-hidden="true"></span><span class="name">${name}</span>${w.asleep ? `<span class="how">asleep</span>` : ""}</${tag}></li>`;
  };
  function paint() {
    const c = home.state.house ? company(home.state) : null;
    el.hidden = !c; if (!c) return;
    const html = `<span class="room">${safe(cap(home.roomLabel(c.room)))}</span>` + (c.here.length ? `<ul>${c.here.map(person).join("")}</ul>` : `<span class="alone">${c.known ? "Just you" : "The house can't say who else is here"}</span>`);
    if (html !== drawn) {   // only when somebody came, went or fell asleep: a refresh never takes the pointer or the keyboard off a name
      const held = el.contains(document.activeElement) ? document.activeElement.closest("[data-who]")?.dataset.who : null;
      el.innerHTML = drawn = html;
      if (held) [...el.querySelectorAll("[data-who]")].find((li) => li.dataset.who === held)?.querySelector("button")?.focus({ preventScroll: true });
    }
    light();
  }
  function light() {
    const now = Date.now(); let next = Infinity;
    for (const [name, until] of lit) if (until <= now) lit.delete(name); else next = Math.min(next, until);
    for (const li of el.querySelectorAll("[data-who]")) li.classList.toggle("speaking", lit.has(li.dataset.who));
    clearTimeout(due); if (next < Infinity) due = setTimeout(light, next - now + 20);
  }
  document.addEventListener("house:people", paint);
  document.addEventListener("house:said", ({ detail }) => {
    if (!detail?.author || detail.author === home.state.me) return;
    lit.set(detail.author, Date.now() + litFor(detail.length)); light();
  });
  if (turnTo) el.addEventListener("click", (e) => { const li = e.target.closest("button.one")?.closest("[data-who]"); if (li) turnTo(li.dataset.who); });
  paint();
  return { paint };
}
