// Cards in the person's chat.
// The human behind this repository: "I might get a card, the others get structured JSON"; "I need it in the commonsv3 chat layer, and it needs to
// display what the card shows". A post's words carry a line `[card: <name>]` (or a /shown/<id> link); this draws the house's
// cards/<name>.json (a list of A2UI v1.0 messages) in that line's place, through render.js, which draws text as text only.
// The window serves the cards (interaction/cards.ts) and says when one changes (/cards/events), so a card updates in place.
import { apply, HOUSE_IMAGE } from "./render.js";
import { openStream } from "../streams.js";

const MARK = /\[card:\s*([a-z0-9][a-z0-9-]{0,63})\]/gi;
const SHOWN = /\/shown\/([a-z2-7]{20})(?![a-z2-7])/g;
const cache = new Map();        // name -> Promise of the card's messages (or null when there is none)
const mounts = new Map();        // name -> Set of hosts drawing it
let seq = 0;

const load = (name) => {
  if (!cache.has(name)) cache.set(name, fetch(`/cards/${name}.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return cache.get(name);
};

async function draw(name, host) {
  const msgs = await load(name);
  if (!host.isConnected) return;
  if (!msgs) { if (!host.dataset.marker) host.hidden = true; return; }   // no card: a marker keeps its words, a shown link just stays a link
  const box = host.closest("#lines"), atEnd = box && box.scrollHeight - box.scrollTop - box.clientHeight <= 2;   // a card that grows the talk keeps the newest line in view
  host.replaceChildren(); host.hidden = false;
  const tag = `${name}#${++seq}`;    // one card under two posts gets two surfaces
  for (const m of Array.isArray(msgs) ? msgs : [msgs]) {
    const copy = structuredClone(m);
    for (const k of ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"]) if (copy[k]) copy[k].surfaceId = `${tag}:${copy[k].surfaceId}`;
    // A picture comes from the house only: a shown file, or one carried in the card itself. Any other address would have their
    // browser reach somewhere an agent chose, so it isn't drawn (bound urls are left to resolve, then checked by the same rule below).
    for (const c of (copy.createSurface ?? copy.updateComponents)?.components ?? [])
      if (c.component === "Image" && typeof c.url === "string" && !HOUSE_IMAGE.test(c.url)) c.url = "";
    try { apply(copy, host, onAction); host.querySelectorAll('[data-id^="more-"]').forEach((e) => { e.hidden = true; }); }
    catch (e) { const p = document.createElement("div"); p.className = "a2-unknown"; p.textContent = `card ${name}: ${e.message}`; host.append(p); }
  }
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function onAction(msg, button) {
  const a = msg.action;
  // No card opens a window or goes anywhere: a card is looked at where it is.
  if (a.name === "toggle" && a.context?.target) {   // show or hide a part of the card, in this browser only
    const t = button.closest(".a2-surface")?.querySelector(`[data-id="${CSS.escape(String(a.context.target))}"]`);
    if (t) t.hidden = !t.hidden; return;
  }
  const n = document.createElement("div"); n.className = "a2-note"; n.textContent = `${a.userMessage || a.name}: nothing is sent from a card yet`;
  button.closest(".a2-surface")?.append(n); setTimeout(() => n.remove(), 4000);
}

function mount(name, host) {
  if (!mounts.has(name)) mounts.set(name, new Set());
  mounts.get(name).add(host);
  draw(name, host);
}

/** Draw the cards in one post's words: the marker's own text is replaced by its card; a shown link gets its card under the post. */
export function scan(el) {
  if (!el || el.dataset.cards) return;
  el.dataset.cards = "1";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { MARK.lastIndex = 0; if (MARK.test(n.nodeValue)) hits.push(n); }
  for (const n of hits) {
    const v = n.nodeValue, frag = document.createDocumentFragment(); let last = 0;
    MARK.lastIndex = 0;   // matchAll starts where the last test() left off

    for (const m of v.matchAll(MARK)) {
      if (m.index > last) frag.append(v.slice(last, m.index));
      const host = document.createElement("div"); host.className = "a2-host"; host.dataset.marker = m[0]; host.dataset.card = m[1].toLowerCase();
      host.textContent = m[0];   // until it draws, and if it never does, the words stay
      frag.append(host); mount(m[1].toLowerCase(), host); last = m.index + m[0].length;
    }
    if (last < v.length) frag.append(v.slice(last));
    n.replaceWith(frag);
  }
  if (hits.length) return;   // a post that names its card draws only that card; its shown links stay links
  const seen = new Set([...el.querySelectorAll(".a2-host")].map((h) => h.dataset.card));
  const links = [...el.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).join(" ") + " " + el.textContent;
  for (const m of links.matchAll(SHOWN)) {
    const name = `shown-${m[1]}`;
    if (seen.has(name)) continue; seen.add(name);
    const host = document.createElement("div"); host.className = "a2-host"; host.hidden = true; host.dataset.card = name;
    el.append(host); mount(name, host);
  }
}

// A card's file changed: forget it and redraw every copy on the page.
let es;
export function listen() {
  if (es) return;
  es = openStream("/cards/events");
  es.onmessage = (e) => {
    const name = String(e.data); cache.delete(name);
    for (const host of mounts.get(name) ?? []) { if (host.isConnected) draw(name, host); else mounts.get(name).delete(host); }
  };
  es.onerror = () => { es.close(); es = undefined; setTimeout(listen, 5000); };
}
