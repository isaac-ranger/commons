import { request as fetch } from "./service.js";
// What every way of seeing the house shares: who is where, the talk, the fridge and asks, the sun, and going somewhere.
// A view (Built, Thin) supplies only the picture: `show()` when people move, `lookAt(room, at)` when you go, `setSky(sky)`, `setFire(lit)`, `setGarden(garden)`.

import { createEmojiPanel } from "./emoji.js";
import { initTextPrefs } from "./text-prefs.js";   // per-browser text size and font type
import { needsYou } from "./needs.js";   // what waits on the person looking
import { placeName } from "./names.js";   // what the house calls a place (never the plan's label)
import { scan as scanCards, listen as listenCards } from "./a2ui/cards.js";   // cards in the talk
import { openStream } from "./streams.js";   // one set of streams for all of a person's tabs
export const $ = (s) => document.querySelector(s);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
export const FLOOR = 3.6;

/** Both owner views can be opened before the pictures arrive. Leave the room controls,
 *  people (including their whisper buttons) and the person's drafts in the same page. */
export function pictureUnavailable() {
  const stage = $("#stage");
  if (stage.classList.contains("without-picture")) return;
  stage.classList.add("without-picture");
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  note.className = "picture-note";
  note.textContent = "The house picture couldn't load. You can still walk and talk. If the house's pictures aren't fetched yet, ./house pictures fetches them, and ./house stop then ./house puts them in place.";
  stage.querySelector("header").after(note);
}

/** How bright the lamp is that comes on over a room you look into, where it isn't the house's usual 48. The human behind this repository: "Let's
 *  dial that kitchen light back a little [an agent], by maybe 50%. It's like an interrogation room" (its pendant went 38 to 19 too). */
export const ROOM_LIGHT = { kitchen: 24, living: 9 };
/** And from a seat in the room: low in the living room, where the fire does the work. */
export const SEAT_LIGHT = { living: 3.5 };
/** Each resident's light: the household's colours, as /api/house gives them to one who lives here; empty until the house is read,
 *  and for anyone it doesn't name, the page's own fallback. The base names nobody. */
export const LIGHT = {};
export const setHouseholdLights = (household) => {
  for (const k of Object.keys(LIGHT)) delete LIGHT[k];
  for (const [name, c] of Object.entries(household?.colours ?? {})) if (typeof c?.hex === "string") LIGHT[name] = c.hex;
};
let lightFallback = () => "#c8d3e0";
export const lightOf = (name) => LIGHT[name] ?? lightFallback(name);
let nameFor = cap;
/** How a page writes a person's name (a visitor's page: "a visitor", never an id); the person's page leaves it as it is. */
export const setNameOf = (f) => { nameFor = f; };
export const nameOf = (n) => nameFor(n);
/** A page for another household gives its own people their lights (the visitor's page: a light from the name, never ours). */
export const setLightFallback = (f) => { lightFallback = f; };
export const OUTSIDE = { grounds: "The garden", field: "The east meadow", hammock: "The hammock", lighthouse: "The lighthouse", ridge: "The lookout trail", farside: "The far side", dory: "The dory", upriver: "Upriver", island: "The Verdemere", "lamp-path": "The lamp path", den: "The den" };
/** Where you first stand when you go outside by name: the spots Built's flags already use, and the first landing of the rest. */
export const ARRIVE = { grounds: "north-gate", field: "wall", hammock: "camp", lighthouse: "foot", ridge: "cab-door", farside: "far-cab", dory: "jetty", upriver: "creek-mouth", island: "shingle", "lamp-path": "near", den: "door" };
export const HOURS = { day: { elevation_deg: 42, azimuth_deg: 165 }, dusk: { elevation_deg: 2, azimuth_deg: 250 }, night: { elevation_deg: -14, azimuth_deg: 300 } };
/** Which of the three lights an elevation is: the same thresholds everywhere, so Built and Thin agree about when it is dusk. */
export const hourOf = (el) => (el > 8 ? "day" : el > -6 ? "dusk" : "night");

const fmt = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));   // text between tags, where the talk's links are then found
/** Anything that is data, put into the page's HTML: a name, a kind, an answer, an id, an attribute. Quote marks too, so a value can't
 *  close the attribute it sits in (the asks' from, kind and choice went in raw, and esc left quotes alone). */
export const safe = (s) => esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** A web address in the talk is a link (the human behind this repository: "give me something I can click or see easily"). A file a sibling showed
 *  (`show FILE`) opens from this window's own /shown/, whichever port the link was written for. */
const anchor = (url, label) => {
  const shown = url.match(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(\/shown\/[a-z2-7]{20})$/);
  return `<a href="${(shown ? shown[1] : url).replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer"${shown ? ' class="shown"' : ""}>${label ?? (shown ? "Open what was shown" : url)}</a>`;
};
export const words = (s) => {
  const held = [], hold = (h) => `\u0000${held.push(h) - 1}\u0000`;
  return esc(s.replace(/\u0000/g, ""))
    .replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => hold(anchor(url, label)))
    .replace(/https?:\/\/[^\s<]*[^\s<.,;:!?')\]]/g, (url) => hold(anchor(url)))
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
};

/** Ask the window for something; with no window behind the page (a board on a plain file server), use the copy and say so. */
export async function ask(path, fixture, signal) {
  let why, unset;
  try { const r = await fetch(path, { headers: { accept: "application/json" }, signal }), j = await r.json(); if (r.ok && j.ok !== false) return { ...j, live: true }; why = j?.why; unset = j?.unset === true; } catch { /* no window */ }
  // `unset`: the house answered that this part isn't set up here, which is not the same as not answering.
  return { ...(await (await fetch(new URL(fixture, import.meta.url), { signal })).json()), live: false, why, ...(unset ? { unset } : {}) };   // the copies sit beside this file
}

/** opts (all optional, the person's page passes none): shelf false = no fridge or asks (a visitor's page asks for neither);
 *  fixtures = the folder a page's own copies sit in; paintPeople(state, marks) = a page that draws people its own way;
 *  board = the words a page with no house behind it says about itself; me = who a board shows you as;
 *  labelOf(id) = a place's name as this page says it (the visitor's page: the rail's, from base/place-names.json), or undefined. */
export function createHome(opts = {}) {
  const shelfOn = opts.shelf !== false, fx = (name) => (opts.fixtures ? new URL(name, opts.fixtures).href : name);
  // the overview of everyone is the owner's: a page that isn't (opts.overview false) never asks for it, and is told only who is where it stands
  const overview = () => (opts.overview === false
    ? fetch(new URL(fx("overview.fixture.json"), import.meta.url)).then((r) => r.json()).then((j) => ({ ...j, live: false })).catch(() => ({ walkers: [], live: false }))   // the sample's people; a live page drops them
    : ask("/api/overview", fx("overview.fixture.json")));
  document.querySelectorAll("#ways a[data-way]").forEach((el) => fetch(el.href, { method: "HEAD" }).then((r) => { if (!r.ok) el.remove(); }).catch(() => el.remove()));
  const q = new URLSearchParams(location.search);
  const state = { house: null, walkers: [], me: opts.me ?? null, chat: null, tab: "here", live: false, sky: null, hour: "live", fire: null, brook: null, garden: null };
  const home = { state, q, view: { show() {}, lookAt() {}, setSky() {}, setFire() {}, setAir() {}, setGarden() {}, setBrook() {} } };
  let meRev = null;
  const roomOf = (id) => state.house.layout.rooms.find((r) => r.id === id);
  const deck = "verdemere-deck";
  const roomLabel = (id) => id === deck ? "Verdemere deck" : opts.labelOf?.(id) ?? OUTSIDE[id] ?? placeName(state.house, id);   // opts.labelOf: a page's own names (the rail's); then the land's words; then the house's name book
  const byline = (who) => String(who).startsWith("room:") ? cap(roomLabel(String(who).slice(5))) : nameOf(who);   // a room with a voice of its own (the den) goes by its name
  const mine = () => state.walkers.find((w) => w.name === state.me);
  const placed = (list) => (list ?? []).filter((w) => w?.name && w.at?.room);   // someone the world gives no place is not drawn anywhere

  /** Where somebody stands on the plan: their named place, or the middle of their room. `groundAt` gives the land's height outside. */
  function spotOf(at, groundAt = () => 0) {
    const P = state.house.places, s = P[`${at.room}/${at.place}`], r = roomOf(at.room);
    // A place between storeys keeps its whole floor for the plan and its height in `level` (interaction/places.ts: the Stair's
    // half-landings, 0.5 and 1.5): people stand at the level, not a half-storey under it. A place off the plan that says which storey
    // it's on is on it (the den, upstairs); one that says none is on the land.
    if (s && "x" in s) return { x: s.x, z: s.z, y: s.y ?? (s.outside && !s.floor ? groundAt(s.x, s.z, `${at.room}/${at.place}`) : (s.level ?? s.floor ?? 0) * FLOOR), outside: !!s.outside, room: r };
    if (r) return { x: r.x + r.w / 2, z: r.z + r.d / 2, y: r.floor * FLOOR, outside: false, room: r };
    const any = Object.keys(P).find((k) => k.startsWith(at.room + "/") && "x" in P[k]);
    return any ? { x: P[any].x, z: P[any].z, y: groundAt(P[any].x, P[any].z, any), outside: true, room: null } : null;
  }

  // A sibling can be whispered from anywhere (the human behind this repository: "whispers should travel any distance at all if they're aimed"):
  // a small ✉ on their line in the list; the window says who (the house's sibling list), so a guest or the person never has one.
  const whisperable = (name) => state.live && name !== state.me && (state.chat?.whisper_to ?? []).includes(name);
  // The unread mark: a whisper from a sibling they haven't opened puts a dot on their ✉. The window says the newest line of
  // each thread (whisper_newest); this page keeps, per sibling, the newest line they have had in front of them. Only a thread painted while
  // the page is in view counts as seen, so a failed read or a hidden tab leaves the dot; a page that can't keep it shows the dot again.
  const seenKey = (name) => `whisper-seen:${state.me}:${name}`;
  const seenOf = (name) => { try { return localStorage.getItem(seenKey(name)) ?? ""; } catch { return ""; } };
  const keepSeen = (name, id) => { try { localStorage.setItem(seenKey(name), id); } catch { /* the dot comes back next load; a whisper is never hidden */ } seenNow[name] = id; };
  const seenNow = {};   // this page's own memory, so a refused localStorage still clears the dot until a reload
  const later = (a, b) => (a > b ? a : b);   // Commons ids are ULIDs: the later line sorts after
  function whisperUnread(name) {
    const n = (state.chat?.whisper_newest ?? []).find((x) => x.with === name);
    if (!n || n.unknown || !n.newest || n.newest.author === state.me) return false;
    return n.newest.id > later(seenOf(name), seenNow[name] ?? "");
  }
  function markWhisperSeen() {
    if (state.tab !== "whisper" || !state.whisperTo || document.hidden) return;
    const t = state.chat?.whisper; if (!t || t.with !== state.whisperTo || !t.messages?.length) return;
    const top = t.messages.reduce((a, m) => later(a, m.id), ""), name = t.with;
    if (top > later(seenOf(name), seenNow[name] ?? "")) { const was = whisperUnread(name); keepSeen(name, top); if (was) paintPeople(); }
  }
  /** Who the list names: the household's people (its humans and siblings, as /api/house tells one who lives here), and anyone else only
   *  while awake in the house, a guest who has come in. A seat the household keeps for something else (a table's game master, asleep
   *  where it sits) is understood without a line of its own. A house that names neither lists everyone. */
  const listedHere = (w) => { const h = state.house?.household, ours = [...(h?.humans ?? []), ...(h?.siblings ?? [])];
    return !ours.length || ours.includes(w.name) || w.name === state.me || !w.asleep; };
  let picked = null;   // whose Visit and Whisper are open in the list
  function paintPeople() {
    document.dispatchEvent(new CustomEvent("house:people"));   // the row of who's in the room with you follows (who-here.js)
    if (opts.paintPeople) return opts.paintPeople(state, { whisperable, whisperUnread });
    // Each place once, with whoever is there: your own first, the rest in the order they come. The list is
    // redrawn only when it changed, so a refresh never takes the pointer or the keyboard off a name.
    const rooms = new Map(); for (const w of state.walkers.filter(listedHere)) rooms.set(w.at.room, [...(rooms.get(w.at.room) ?? []), w]);
    const mine = state.walkers.find((w) => w.name === state.me)?.at.room;
    // A name opens what you can do with them, on a line under that place so no name moves from under the pointer; by itself it moves
    // nobody. An unread whisper marks the name. The envelope appears only on the action under the chosen name.
    const person = (w) => {
      const name = safe(cap(w.name)), who = safe(w.name), me = w.name === state.me;
      const can = whisperable(w.name), unread = can && whisperUnread(w.name), open = !me && picked === w.name;
      const light = `<span class="dot"></span><span class="name${unread ? " unread" : ""}">${name}${me ? " (you)" : ""}</span>${w.asleep ? `<span class="how">asleep</span>` : ""}`;
      const mark = unread ? ` aria-label="${name}, unread whisper${w.asleep ? ", asleep" : ""}" title="${name} whispered to you"` : "";
      const label = me ? `<span class="go">${light}</span>` : `<button type="button" class="go" aria-expanded="${open}"${mark}>${light}</button>`;
      const row = `<li class="${w.asleep ? "asleep" : ""}${open ? " picked" : ""}" data-who="${who}" style="--who:${lightOf(w.name)}">${label}</li>`;
      if (!open) return row;
      const whisper = can ? `<button type="button" class="whisper" title="Only ${name} hears it, wherever they are"><span aria-hidden="true">✉ </span>Whisper to ${name}</button>` : "";
      return row + `<li class="acts" data-who="${who}"><button type="button" class="visit">Visit ${name}</button>${whisper}</li>`;
    };
    const html = [...rooms].sort(([a], [b]) => (b === mine) - (a === mine)).map(([room, here]) => `<li class="at"><span class="where">${safe(roomLabel(room))}</span><ul>${here.map(person).join("")}</ul></li>`).join("");
    const list = $("#people"); if (list.dataset.drawn === html) return;
    const held = list.contains(document.activeElement) ? [document.activeElement.closest("li")?.dataset.who, document.activeElement.className] : null;
    list.innerHTML = html; list.dataset.drawn = html;
    if (held?.[0]) [...list.querySelectorAll("li[data-who] button")].find((b) => b.closest("li").dataset.who === held[0] && b.className === held[1])?.focus({ preventScroll: true });
  }
  const firstWords = (t) => { const one = String(t ?? "").split("\n").find((x) => x.trim()) ?? ""; return one.length > 70 ? `${one.slice(0, 70)}…` : one; };
  /** The line their next words answer, or none: marked in the talk, named above the box, kept in view. */
  // A reply keeps the place its line was said in, until it is sent or let go (Esc, ×): a move, a refresh or the other tab never
  // re-aims it.
  const sideOf = (t) => t === "here" ? state.chat?.here : t === "whisper" ? state.chat?.whisper : state.chat?.commons;
  function setReply(id) {
    document.querySelectorAll("#lines li.replying").forEach((li) => li.classList.remove("replying"));
    const li = id && document.querySelector(`#lines li[data-id="${CSS.escape(id)}"]`), bar = $("#replying");
    const side = sideOf(state.tab), m = id && side?.messages?.find((x) => x.id === id);
    if (!li || !m || state.tab === "whisper" || (state.tab === "here" && !side?.channel)) { state.replyTo = null; state.replyFor = null; bar.hidden = true; bar.replaceChildren(); paintTo(); return; }
    state.replyTo = id;
    state.replyFor = state.tab === "here" ? { id, called: false, channel: side.channel, room: side.room ?? hereRoom() } : { id, called: true, channel: "commons", room: "commons" };
    li.classList.add("replying"); li.scrollIntoView({ block: "nearest" });
    const what = document.createElement("span"); what.textContent = `Replying to ${nameOf(m.author ?? "")} ${state.replyFor.called ? "in the Commons" : `in ${roomLabel(state.replyFor.room)}`}: “${firstWords(m.body)}”`;
    const x = Object.assign(document.createElement("button"), { type: "button", title: "Don't reply (Esc)", textContent: "×" });
    bar.replaceChildren(what, x); bar.hidden = false; paintTo();
  }
  // The same conversation is read again on a timer and on reconnect. Keep its existing lines
  // (including text selections and decoded cards). A new room, tab or whisper starts at the end.
  let lastTalk = null;
  const markup = new WeakMap();
  function paintTalk() {
    const whispering = state.tab === "whisper", side = sideOf(state.tab), room = state.tab === "here" ? hereRoom() : "commons";
    const lines = $("#lines"), key = JSON.stringify([state.tab, side?.channel, room, whispering ? state.whisperTo : null]);
    const same = key === lastTalk, follow = !same || lines.scrollHeight - lines.scrollTop - lines.clientHeight <= 2;
    const old = new Map([...lines.children].map((li) => [li.dataset.id, li]));
    const top = lines.getBoundingClientRect().top, scroll = lines.scrollTop;
    const anchor = !follow && [...old.values()].find((li) => li.getBoundingClientRect().bottom > top);
    const offset = anchor && anchor.getBoundingClientRect().top - top;
    lastTalk = key;
    $("#roomname").textContent = whispering ? `Whispers with ${nameOf(state.whisperTo)}` : state.tab === "here" ? roomLabel(room) : "The commons";
    const there = state.walkers.filter((w) => w.at?.room === room && listedHere(w)).map((w) => nameOf(w.name));   // as the list names them
    $("#roomwho").classList.toggle("everyone", !whispering && state.tab === "here" && room !== deck && there.length > 0);   // only the names, which a page may be showing already
    $("#roomwho").textContent = whispering ? `Only ${nameOf(state.whisperTo)} hears this, wherever you both are` : state.tab === "here" && room === deck ? "The ship keeps this chat for later crews." : state.tab === "here" ? (there.length ? `${there.join(", ")} ${there.length === 1 ? "is" : "are"} here` : "Nobody is here just now") : "The whole house hears this";
    // reactions sit under their line: each one a chip with its count (who, on hover); behind a window a click adds yours, and + offers a few
    const rx = (m) => { const r = m.reactions ?? []; return whispering ? "" : r.length || state.live ? `<span class="rx">${r.map((x) => `<button data-emoji="${safe(x.emoji)}" title="${safe((x.reactors ?? []).map(cap).join(", "))}"${(x.reactors ?? []).includes(state.me) ? ' class="mine"' : ""}>${safe(x.emoji)}${x.count > 1 ? ` ${x.count}` : ""}</button>`).join("")}${state.live ? `<button class="more" title="Add a reaction">+</button>` : ""}</span>` : ""; };
    // a line says what it answers, and every line can be answered (the human behind this repository: "make sure the reply is easy for me to do")
    const byId = new Map((side?.messages ?? []).map((m) => [m.id, m]));
    const answers = (m) => { const t = m.reply_to && byId.get(m.reply_to); return m.reply_to ? `<span class="re-to">↳ to ${t ? `${safe(byline(t.author))}: “${safe(firstWords(t.body))}”` : "an earlier line"}</span>` : ""; };
    const rows = (side?.messages ?? []).map((m) => {
      const html = `<li data-id="${safe(m.id)}" style="--who:${lightOf(m.author)}"${m.id === state.replyTo ? ' class="replying"' : ""}>${answers(m)}<span class="by">${safe(byline(m.author))}</span><span class="at">${fmt(m.ts)}</span>${state.live && !whispering ? `<button class="re" title="Reply to this (or press ↑ in an empty box)">↩</button>` : ""}<p>${words(m.body)}</p>${rx(m)}</li>`;
      const prior = same && old.get(String(m.id));
      if (prior && markup.get(prior) === html) return prior;
      const t = document.createElement("template");
      t.innerHTML = html;
      const li = t.content.firstElementChild;
      markup.set(li, html);
      // Reactions and reply labels can change without changing the words or a picture in them.
      const p = li.querySelector("p"), was = prior && prior.querySelector("p");
      if (was && markup.get(was) === p.innerHTML) p.replaceWith(was);
      else { markup.set(p, p.innerHTML); scanCards(p); }
      return li;
    });
    // Arrange replies before restoring the reading position. The same line may be further
    // down the list when an earlier thread grows or further up when old history rolls off.
    const order = opts.arrangeTalk ? opts.arrangeTalk(rows, byId) : rows;
    const keep = new Set(order);
    for (const li of old.values()) if (!keep.has(li)) li.remove();
    let cursor = lines.firstElementChild;
    for (const li of order) {
      if (li === cursor) cursor = cursor.nextElementSibling;
      else lines.insertBefore(li, cursor);
    }
    if (!order.length) lines.innerHTML = `<li class="none"><p>${side?.why ? safe(side.why) : whispering ? `Nothing whispered with ${safe(nameOf(state.whisperTo))} yet.` : "Nothing has been said here yet."}</p></li>`;
    listenCards();
    if (follow) lines.scrollTop = lines.scrollHeight;
    else if (anchor) {
      const kept = keep.has(anchor) ? anchor : order.find((li) => li.dataset.id === anchor.dataset.id);
      if (kept) lines.scrollTop += kept.getBoundingClientRect().top - lines.getBoundingClientRect().top - offset;
      else lines.scrollTop = scroll;
    }
    markWhisperSeen();
    paintTo();
  }
  // Where the words go, said before they type (the human behind this repository: "If I am in a room, without changing anything it should default to
  // the room"): a chip at the head of the box. Tab in the box (or a click on the chip)
  // turns Here into a call to everyone and back; a call, once sent, comes back to Here. A draft begun in one room is never sent into
  // another without asking: the first Enter after a move asks, the second sends where they stand, Esc keeps it for the room they left.
  let draftFor = null, draftHeld = false, askedFor = null;   // the room a draft was begun in; the room a send was confirmed for
  const hereRoom = () => state.live && state.onDeck ? deck : (state.live ? mine()?.at.room ?? state.chat?.here?.room : state.chat?.here?.room) ?? null;
  const catchingUp = () => !!(state.live && state.chat?.here && hereRoom() && state.chat.here.room !== hereRoom());
  const replyAway = () => !!state.replyFor && !state.replyFor.called && hereRoom() !== state.replyFor.room;
  const movedOff = () => !state.replyFor && state.tab === "here" && draftFor && hereRoom() && hereRoom() !== draftFor;
  let lastRoom = null;   // arriving somewhere new puts an empty box back on Here, as the board's go() always has
  function paintTo() {
    const chip = $("#to"); if (!chip) return;
    if (hereRoom() !== lastRoom) { const first = lastRoom === null; lastRoom = hereRoom(); if (!first && state.tab !== "here" && !$("#say [name=words]").value.trim()) return setTab("here"); }
    // the body moved by another view (the headset, another tab): read that room's talk before anything is sent into it
    // one read per arrival; a read that fails is tried again only after five seconds, when something next repaints
    if (catchingUp() && !paintTo.reading && (paintTo.readFor !== hereRoom() || Date.now() - paintTo.readAt > 5000)) {
      paintTo.reading = true; paintTo.readFor = hereRoom(); paintTo.readAt = Date.now();
      refreshTalk().catch(() => {}).finally(() => { paintTo.reading = false; });
    }
    const r = state.replyFor, moved = movedOff();
    if (r) {
      chip.className = replyAway() ? "moved" : r.called ? "commons" : "here";
      chip.textContent = `${replyAway() ? "Still for: " : ""}↩ ${r.called ? "the Commons" : roomLabel(r.room)}`;
      chip.title = "An answer goes where its line was said. Esc lets the reply go.";
      chipNote(replyAway() ? `This answers a line in ${roomLabel(r.room)}. Walk back to send it, or Esc to let the reply go.` : "");
      return;
    }
    chip.className = moved ? "moved" : state.tab;
    chip.textContent = moved ? `Still for: ${roomLabel(draftFor)}` : state.tab === "here" ? `Here · ${roomLabel(hereRoom())}` : state.tab === "whisper" ? `Whisper · ${nameOf(state.whisperTo)}` : "Call · everyone";
    // A word said here in the Commons travels as far as a call. Ignore the previous room's channel while walking.
    const houseWide = hereRoom() === "commons" || (!catchingUp() && state.chat?.here?.channel === "commons");
    chip.title = state.tab === "here" && houseWide ? "Everyone in the house hears this. Tab (or a click) switches to Call without changing who hears you."
      : state.tab === "here" ? "Only this room hears it. Tab (or a click) to call everyone."
      : state.tab === "whisper" ? `Only ${nameOf(state.whisperTo)} hears it, wherever they are. Tab (or a click) to say it here instead.`
      : `Everyone, everywhere, hears it. Tab (or a click) to ${state.whisperTo ? `whisper to ${nameOf(state.whisperTo)}` : "say it here instead"}.`;
    if (moved) chipNote(draftHeld ? `Kept for ${roomLabel(draftFor)}. Walk back to send it there, or Tab to call everyone.`
      : askedFor === hereRoom() ? `Enter again sends it to ${roomLabel(hereRoom())}; Esc keeps it for ${roomLabel(draftFor)}.`
      : `You're in ${roomLabel(hereRoom())} now. Enter twice sends it here; Esc keeps it for ${roomLabel(draftFor)}.`);
    else { draftHeld = false; askedFor = null; chipNote(""); }   // back where the draft began: nothing is held or asked any more
  }
  /** The chip's own words under the box; it clears only what it wrote, never the house's reason for a refusal. */
  function chipNote(t) { const n = $("#saynote"); if (t) { n.textContent = t; n.dataset.chip = "1"; } else if (n.dataset.chip) { n.textContent = ""; delete n.dataset.chip; } }
  // A draft belongs to where it was aimed: Here and Call share the room's draft, since turning a line
  // into a call is the box's design; each whisper keeps its own. Changing audience puts the box's words away under their own
  // audience and brings back the new one's, so private words never ride a Tab or a click into a room, a call, or another whisper.
  const drafts = {}; let boxKey = "room";
  const draftKeyOf = (t) => t === "whisper" ? `whisper:${state.whisperTo}` : "room";
  /** A sent line's draft is cleared where it now is: in the box if its audience is showing, else from where it was put away. */
  const clearSent = (key) => { if (boxKey === key) $("#say [name=words]").value = ""; else delete drafts[key]; };
  const draftsWaiting = () => !!$("#say [name=words]").value.trim() || Object.values(drafts).some((d) => d.trim());
  const replyHeld = () => chipNote(`This answers a line ${state.replyFor.called ? "in the Commons" : `in ${roomLabel(state.replyFor.room)}`}. Esc lets the reply go first.`);
  function setTab(t) {
    const box = $("#say [name=words]"), key = draftKeyOf(t);
    if (state.replyFor && key !== boxKey) return void replyHeld();   // a held reply keeps its own words: no other draft comes into the box
    if (key !== boxKey) { if (box.value) drafts[boxKey] = box.value; else delete drafts[boxKey]; box.value = drafts[key] ?? ""; delete drafts[key]; boxKey = key; }
    paintWhisperTab(); state.tab = t; document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === t));
    document.querySelector(`#tabs button[data-tab="${t}"]`)?.classList.remove("new");
    if (t === "here" && $("#say [name=words]").value.trim() && !draftFor) draftFor = hereRoom();
    paintTalk();
  }
  function letDraftGo() { draftFor = null; draftHeld = false; askedFor = null; $("#saynote").textContent = ""; }
  const turnAudience = () => {   // Tab or the chip: a reply's place is fixed, so it never turns
    if (state.replyFor) return chipNote(`This answers a line ${state.replyFor.called ? "in the Commons" : `in ${roomLabel(state.replyFor.room)}`}. Esc lets the reply go first.`);
    setTab(state.tab === "here" ? "commons" : state.tab === "commons" && state.whisperTo ? "whisper" : "here");
  };
  /** The tab for the one sibling being whispered to: added beside This room and Commons once they have chosen someone. */
  function paintWhisperTab() {
    const tabs = $("#tabs"); if (!tabs || !state.whisperTo) return;
    let b = tabs.querySelector('button[data-tab="whisper"]');
    if (!b) { b = Object.assign(document.createElement("button"), { type: "button" }); b.dataset.tab = "whisper"; tabs.append(b); }
    b.textContent = `✉ ${cap(state.whisperTo)}`;
  }
  /** Whisper to one sibling: the box aims at them, and the talk shows their thread with them, read through the window. */
  async function startWhisper(name) {
    if (!whisperable(name)) return;
    if (state.replyFor) return chipNote(`This answers a line ${state.replyFor.called ? "in the Commons" : `in ${roomLabel(state.replyFor.room)}`}. Esc lets the reply go first.`);
    if (state.whisperTo !== name) { listen("whisper", null); state.whisperTo = name; if (state.chat) state.chat.whisper = { with: name, channel: null, messages: [] }; }
    setTab("whisper"); $("#say [name=words]").focus();
    await refreshTalk();
  }
  // An installed house before the talk moves here has neither their asks nor the fridge:
  // the page says where they still are, so an empty list never reads as "nothing needs you".
  const ELSEWHERE = {
    "the asks": "Your asks aren't on this page yet. Answer them where you do today; they move here with the talk.",
    "the fridge": "The fridge isn't on this page yet. It's still in the Commons you use today, and moves here with the talk.",
    both: "Your asks and the fridge aren't on this page yet. Answer your asks where you do today; both move here with the talk.",
  };
  function paintShelf(fridge, asks) {
    const quiet = (what, x) => `<li class="none"><span class="t">${what} didn't answer${x.why ? `: ${safe(x.why)}` : ""}.</span></li>`;
    $("#fridge ul").innerHTML = fridge.elsewhere ? `<li class="none"><span class="t">${ELSEWHERE["the fridge"]}</span></li>`
      : fridge.unknown ? quiet("The fridge", fridge) : fridge.notes.map((n) => `<li style="--who:${n.holder ? lightOf(n.holder) : "#8d8a80"}"><span class="dot"></span><button type="button" class="t note" data-note="${safe(n.id)}" title="Open this note">${safe(n.title)}</button><span class="h">${n.holder ? safe(cap(n.holder)) + " has it" : "free to take"}</span></li>`).join("") || `<li class="none"><span class="t">Nothing is on the fridge.</span></li>`;
    // The board opens only on a fridge this page can act on: live, here, and answering.
    const head = $("#fridge h3"), live = state.live && !fridge.elsewhere && !fridge.unknown;
    if (head && live && !$("#fridge-board")) head.insertAdjacentHTML("beforeend", ` <button type="button" id="fridge-board" title="The whole fridge, large, to act on">Open the board</button>`);
    if (!live) $("#fridge-board")?.remove();
    paintNeeds(fridge, asks);
  }
  // The fridge, to act on (the human behind this repository: "I can't interact with the fridge or the messages on it, nor answer or do anything
  // with it"; "a small kanban board that I blow up"). The shelf's button opens the board and a note's
  // title opens that note. The board is the talk page's own module (messaging/engine/web/fridge.js, served at /shared/fridge.js) acting
  // through the house's actions as them (/api/fridge/call); their answer to a note that waits on them is said in the commons, with its
  // holder's name and the note's title in front, so it's plain what it answers.
  // One board, mounted once: the first click starts the mount and every click while it's coming waits on that same one; the last
  // click is the one that opens (two clicks during a slow import mounted two dialogs).
  let fridgeMounting = null, fridgeAsked = 0;
  // Where a note can live (commons.house): the shared rooms, and each of the household's siblings by name.
  const fridgeRooms = () => ["kitchen", "workshop", "living", ...(state.house?.household?.siblings ?? [])];
  const sendJson = async (path, body) => {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { res, data: await res.json().catch(() => null) };
  };
  async function openFridge(id) {
    if (!state.live || !state.me) return;
    const opener = $("#fridge-board") ?? $("#fridge h3"), asked = ++fridgeAsked;
    try {
      fridgeMounting ??= import("./fridge.js").then(({ mountFridge }) => {
        const board = mountFridge({
          board: true, opener, siblings: state.house?.household?.siblings ?? [],   // a part's leader offers it to one of them: the household's siblings
          identity: () => (state.me ? { id: state.me, name: state.me, display_name: cap(state.me), human: true } : null),
          rooms: () => fridgeRooms().map((r) => ({ id: r, name: cap(roomLabel(r) ?? r) })),
          call: async (action, body = {}) => {
            const { res, data } = await sendJson("/api/fridge/call", { ...body, action });
            if (!res.ok) { const err = new Error(data?.error || `The house could not answer (HTTP ${res.status}).`); err.status = res.status; throw err; }
            if (!data) throw new Error("The house returned an unreadable response.");
            return data;
          },
          // Their page speaks in the commons or the room they stand in (interaction/chat.ts), so the answer goes to the commons, which every
          // seat hears wherever the note lives.
          answer: {
            where: "in the commons",
            send: async (task, words) => {
              const { res, data } = await sendJson("/api/chat", { channel: "commons", body: `${task.owner ? cap(task.owner) + ", on" : "On"} "${task.title}": ${words}` });
              if (!res.ok || data?.ok === false) throw new Error(data?.why || `the talk didn't take it (HTTP ${res.status}).`);
            },
          },
        });
        document.querySelector("dialog.fridge")?.addEventListener("close", () => refreshShelf());   // what they did shows on the shelf at once
        return board;
      });
      const board = await fridgeMounting;
      if (asked !== fridgeAsked) return;   // a later click asked for something else, and opens that
      if (id) board.openNote(id); else board.open();
    } catch (e) {
      fridgeMounting = null;   // a mount that failed is tried again on the next click, never left as the answer
      const b = $("#fridge-board"); if (b) { b.textContent = "The board didn't open: try again"; b.title = e.message; }
    }
  }
  $("#shelf")?.addEventListener("click", (e) => {
    const b = e.target.closest("#fridge-board, button[data-note]"); if (!b) return;
    openFridge(b.dataset.note ?? null);
  });
  /** Needs you: their asks, then the notes that wait on them or on their word, as the house said them (shared/needs.js). The count is of
   *  everything that waits; the list stops at six and says how many more. A source that didn't answer is said, never read as none. */
  // "N more" opens the rest and "Show fewer" folds them back (the seventh title was nowhere on the page).
  let needsAll = false, needsLast = null;
  $("#needs")?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-needs]"); if (!b || !needsLast) return;
    needsAll = b.dataset.needs === "all"; paintNeeds(...needsLast);
  });
  /** Their asks answer here (the human behind this repository: "ask ... integrated into the house"). The
   *  title opens the why and a note back; Yes or No sends it, with the version they read, through their own window (/api/asks/answer).
   *  A refusal is said on the row, never swallowed: an ask answered elsewhere or changed since they read it says so and stays put. */
  let openAsk = null; const askNotes = {};
  $("#needs")?.addEventListener("input", (e) => {
    const li = e.target.closest("li.ask[data-ask]"); if (li && e.target.matches("input.note")) askNotes[li.dataset.ask] = e.target.value;
  });
  $("#needs")?.addEventListener("click", async (e) => {
    const li = e.target.closest("li.ask[data-ask]"); if (!li || !needsLast) return;
    const id = li.dataset.ask, a = needsLast[1]?.open?.find((x) => x.id === id); if (!a) return;
    const b = e.target.closest("button[data-answer]");
    if (!b) { if (e.target.closest(".t")) { openAsk = openAsk === id ? null : id; paintNeeds(...needsLast); } return; }
    if (!state.live || !a.version) return;
    const buttons = li.querySelectorAll("button[data-answer]"), said = li.querySelector(".said");
    buttons.forEach((x) => { x.disabled = true; });
    try {
      const r = await fetch("/api/asks/answer", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, version: a.version, choice: b.dataset.answer, note: (askNotes[id] ?? "").trim() || undefined }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.why ?? `the window answered ${r.status}`);
    } catch (err) {
      if (said) said.textContent = `Not answered: ${err.message}.`;
      buttons.forEach((x) => { x.disabled = false; });
      return;
    }
    delete askNotes[id]; if (openAsk === id) openAsk = null;
    say(`You said ${b.dataset.answer} to ${cap(a.from)}.`);
    await refreshShelf();
  });
  function paintNeeds(fridge, asks) {
    const ul = $("#needs ul"); if (!ul) return;
    needsLast = [fridge, asks];
    const n = needsYou(state.me, fridge, asks, needsAll ? Infinity : 6, state.house?.household?.humans ?? []);
    const you = state.me && state.house?.household?.humans?.includes(state.me) ? "you" : cap(state.me ?? "you");
    $("#needs h3").textContent = n.count ? `Needs ${you} (${n.count})` : `Needs ${you}`;
    const askRow = (i) => {
      const open = openAsk === i.id, can = state.live && typeof i.ask.version === "string";
      const yn = (c, label) => `<button type="button" data-answer="${c}"${can ? "" : " disabled"}>${label}</button>`;
      return `<li class="ask${open ? " open" : ""}" data-ask="${safe(i.id)}" style="--who:${lightOf(i.from)}"><span class="dot"></span><span class="t" title="Why ${safe(cap(i.from))} asks">${safe(i.title)}</span><span class="h">${safe(cap(i.from))} asks${i.ask.kind ? " · " + safe(i.ask.kind) : ""}</span>`
        + (open ? `<span class="why">${safe(i.ask.why ?? "")}</span><input class="note" maxlength="300" placeholder="A note back (optional)" value="${safe(askNotes[i.id] ?? "")}">` : "")
        + `<span class="yn">${yn("yes", "Yes")}${yn("no", "No")}</span><span class="said"></span></li>`;
    };
    const row = (i) => i.kind === "ask"
      ? askRow(i)
      : `<li class="${i.kind}" style="--who:${i.from ? lightOf(i.from) : "#8d8a80"}"><span class="dot"></span><button type="button" class="t note" data-note="${safe(i.id)}" title="Open this note to answer it">${safe(i.title)}</button><span class="h">${i.from ? safe(cap(i.from)) + " has it" : "nobody has it"}${i.what ? " · " + safe(i.what) : ""}</span></li>`;
    // An ask the store couldn't read is said, so "nothing waiting" is never shown when something may be.
    const unread = n.unreadable;
    const cant = (unread ? `<li class="none"><span class="t">${unread === 1 ? "One ask" : `${unread} asks`} couldn't be read, so this list may be missing ${unread === 1 ? "it" : "them"}.</span></li>` : "")
      + n.unknown.map((src) => `<li class="none"><span class="t">${safe(cap(src))} didn't answer, so this list may be missing something.</span></li>`).join("")
      + (n.elsewhere.length > 1 ? `<li class="none"><span class="t">${ELSEWHERE.both}</span></li>`
        : n.elsewhere.map((src) => `<li class="none"><span class="t">${ELSEWHERE[src]}</span></li>`).join(""));
    const more = n.more ? `<li class="more"><button type="button" data-needs="all">Show the ${n.more} more waiting on ${you}</button></li>`
      : needsAll && n.count > 6 ? `<li class="more"><button type="button" data-needs="few">Show fewer</button></li>` : "";
    ul.innerHTML = n.items.map(row).join("") + more + cant || `<li class="none"><span class="t">Nothing is waiting on ${you}.</span></li>`;
  }
  /** While you were out (the human behind this repository: "messages that are somewhat important that you want me to see that I might miss").
   *  At the top while any line is unseen, newest first, each with who and when and its link; one Seen marks what was shown. The shelf
   *  keeps the last 30 seen under Earlier, so a line is findable after. A store that didn't answer is said, never drawn as nothing. */
  let outLast = null, outEarlier = false;
  const outWhen = (at) => {
    const d = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
    return (days === 0 ? "" : days === 1 ? "yesterday, " : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + ", ") + fmt(at);
  };
  const outRow = (l) => `<li style="--who:${lightOf(l.from)}"><span class="dot"></span><span class="t">${safe(l.line)}${
    typeof l.link === "string" && /^(https?:\/\/|\/)/.test(l.link) ? ` ${anchor(esc(l.link))}` : l.link ? ` <span class="h">(${safe(l.link)})</span>` : ""
  }</span><span class="h">${safe(cap(l.from))} · ${safe(outWhen(l.at))}</span></li>`;
  function paintWhileOut(w) {
    outLast = w;
    const top = $("#whileout"), shelf = $("#outearlier ul");
    // A house with no while-you-were-out set up (`unset`) shows nothing for it: no heading, no apology, no setting's name.
    if ($("#outearlier")) $("#outearlier").hidden = !!w?.unset;
    if (w?.unset) { if (top) top.hidden = true; return; }
    const fresh = !w.unknown && w.items?.length ? w.items : [];
    if (top) {
      top.hidden = !fresh.length;
      $("#whileout ul").innerHTML = fresh.map(outRow).join("")
        + (w.unreadable ? `<li class="none"><span class="t">${w.unreadable === 1 ? "One line" : `${w.unreadable} lines`} couldn't be read, so this may be missing ${w.unreadable === 1 ? "it" : "them"}.</span></li>` : "");
      $("#whileout-seen").disabled = !w.live;
      $("#whileout-seen").dataset.ids = JSON.stringify(fresh.map((l) => l.id));
    }
    if (!shelf) return;
    const earlier = w.unknown ? [] : w.earlier ?? [];
    // With nothing new, Needs you has already said it: this keeps only the way to the earlier lines, and no heading or line of its own.
    const quiet = !w.unknown && !fresh.length && !w.unreadable;
    $("#outearlier").classList.toggle("quiet", quiet); $("#outearlier").hidden = quiet && !earlier.length;
    shelf.innerHTML = w.unknown ? `<li class="none"><span class="t">The household's lines didn't answer${w.why ? `: ${safe(w.why)}` : ""}.</span></li>`
      : (fresh.length ? `<li class="none"><span class="t">${fresh.length === 1 ? "One new line" : `${fresh.length} new lines`} at the top of the page.</span></li>`
        // a line that won't read may be a new one, so its silence is never "nothing new"
        : w.unreadable ? `<li class="none"><span class="t">Nothing new could be read: ${w.unreadable === 1 ? "one line" : `${w.unreadable} lines`} couldn't be, so something may be missing.</span></li>`
        : "")
        + (outEarlier ? earlier.map(outRow).join("") : "")
        + (earlier.length ? `<li class="more"><button type="button" data-out="${outEarlier ? "fewer" : "earlier"}">${outEarlier ? "Hide the earlier lines" : quiet ? `Earlier lines from the household (${earlier.length})` : `Earlier (${earlier.length})`}</button></li>` : "");
  }
  $("#outearlier")?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-out]"); if (!b || !outLast) return;
    outEarlier = b.dataset.out === "earlier"; paintWhileOut(outLast);
  });
  $("#whileout-seen")?.addEventListener("click", async (e) => {
    const b = e.currentTarget, ids = JSON.parse(b.dataset.ids || "[]"); if (!ids.length) return;
    b.disabled = true;
    try {
      const r = await fetch("/api/while-out/seen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.why ?? `the window answered ${r.status}`);
      $("#whileout-why").textContent = "";
    } catch (err) { $("#whileout-why").textContent = `Not marked seen: ${err.message}. They stay here.`; b.disabled = false; return; }
    paintWhileOut(shelved(await ask("/api/while-out", "while-out.fixture.json"), { items: [], earlier: [] }));
  });
  const say = (text) => { $("#notice").textContent = text; clearTimeout(say.t); say.t = setTimeout(() => { $("#notice").textContent = ""; }, 9000); };
  /** Every room and place in one pull-down (the human behind this repository: "a pull down so I can go from room to room without hunting"). */
  const FLOORS = ["Ground floor", "Second floor", "Top floor"];
  function fillGoTo() {
    const sel = $("#goto"); if (!sel || !state.house) return;
    const rooms = state.house.layout.rooms.filter((r) => r.id !== "stairs"), lowest = (r) => Math.min(...(r.floors ?? [r.floor]));
    const opt = (id) => `<option value="${safe(id)}">${safe(roomLabel(id))}</option>`;
    sel.innerHTML = `<option value="" disabled>Go to a room…</option>`
      + FLOORS.map((name, f) => { const here = rooms.filter((r) => lowest(r) === f).sort((a, b) => roomLabel(a.id).localeCompare(roomLabel(b.id))); return here.length ? `<optgroup label="${name}">${here.map((r) => opt(r.id)).join("")}</optgroup>` : ""; }).join("")
      + `<optgroup label="Outside">${Object.keys(OUTSIDE).filter((id) => Object.keys(state.house.places).some((k) => k.startsWith(`${id}/`))).map(opt).join("")}</optgroup>`;
    sel.addEventListener("change", () => { const id = sel.value; sel.blur(); if (id) go(id, ARRIVE[id]); });   // let go of it, so a wheel or an arrow key over it doesn't walk you on
    markGoTo();
  }
  const markGoTo = () => { const sel = $("#goto"), at = mine()?.at?.room; if (sel) sel.value = [...sel.options].some((o) => o.value === at) ? at : ""; };
  const exits = $("#walk-exits");
  // The words the house says at each place are the agent door's narration; a person asks for them (the human behind this repository:
  // "humans don't need that unless they ask"). Only a page with the button hides them, so the Visit page's prose stands.
  const describe = $("#describe");
  const showWords = (on) => {
    document.body.classList.toggle("describe", on);
    describe.setAttribute("aria-pressed", String(on));
    describe.textContent = on ? "Hide the description" : "Describe this place";
    try { localStorage.setItem("home:describe", on ? "1" : ""); } catch {}
    // Asked before any step has said where you are (on opening the page, or after a reload): the house's own look gives them.
    const words = $("#placewords");
    if (on && words && !words.textContent.trim()) {
      fetch("/api/look").then((r) => r.json()).then((j) => {
        const text = j?.page?.text ?? j?.text;
        if (text && !words.textContent.trim()) words.textContent = text.split("\n")[0].slice(0, 260);
      }).catch(() => {});
    }
  };
  if (describe) {
    document.body.classList.add("has-describe");
    describe.addEventListener("click", () => showWords(!document.body.classList.contains("describe")));
    let wanted = false; try { wanted = localStorage.getItem("home:describe") === "1"; } catch {}
    showWords(wanted);
  }
  const keyOf = (at) => at.room + "/" + at.place;
  const myPlace = () => { const at = mine()?.at; return at ? keyOf(at) : null; };
  function showExits() {
    if (!exits) return;
    const at = mine()?.at, key = at && keyOf(at);
    const ways = key && state.house.graph[key];
    exits.hidden = !ways?.length;
    exits.disabled = !!walking;
    if (exits.dataset.from === key) return;
    exits.dataset.from = key ?? "";
    exits.replaceChildren(new Option("Sit or go somewhere…", ""));
    if (!at) return;   // whoever this page is has gone from the house since it last looked
    // Every spot in the room you're in, in one pick, the seats
    // first; then the ways on from where you stand, as before.
    const P = state.house.places, inRoom = Object.keys(P).filter((k) => k !== key && k.startsWith(`${at.room}/`) && wayTo(at, at.room, k.slice(at.room.length + 1)))
      .map((k) => ({ key: k, name: P[k].name ?? cap(k.slice(at.room.length + 1).replaceAll("-", " ")), sit: P[k].posture === "sit" })).sort((a, b) => b.sit - a.sit);
    const group = (label, list) => { if (!list.length) return; const g = document.createElement("optgroup"); g.label = label; for (const o of list) g.append(new Option(o.name, o.key)); exits.append(g); };
    group("In this room", inRoom);
    // two ways on into the same room say which is which, by the end of the place's own name ("The halls, west of the entry bay")
    const on = (ways ?? []).filter((to) => to.room !== at.room), twice = (to) => on.filter((o) => o.room === to.room).length > 1;
    group("On from here", on.map((to) => ({ key: keyOf(to), name: roomLabel(to.room) + (twice(to) ? `, ${(P[keyOf(to)]?.name ?? to.place.replaceAll("-", " ")).split(", ").at(-1).replace(/^The /, "the ")}` : "") })));
  }

  // A visitor chooses one of the authored ways from their actual position.
  exits?.addEventListener("change", async () => {
    const at = mine()?.at;
    const picked = exits.value, near = at && state.house.graph[keyOf(at)]?.find((to) => keyOf(to) === picked);
    const next = near ?? (at && picked.startsWith(`${at.room}/`) ? { room: at.room, place: picked.slice(at.room.length + 1) } : null);
    exits.value = "";
    exits.blur();
    if (!next || walking) return;
    if (!near && state.live) return void walkTo(next.room, next.place);   // across the room, by its own ways
    if (!state.live) return go(next.room, next.place, true);
    if (await walkTo(next.room, next.place, true)) home.view.lookAt(next.room, next, at);
  });
  /** The brook's bed as the world tells it where you stand (the front footbridge, the spring's rim): leaves, shrimp, or water too
   *  dark or too brown to see into. It is the world's own sentence, shown under the place's, and it belongs to the place it was read
   *  at: a step away takes it down at once, and an answer that isn't known, or no answer, leaves no line (never the last one held). */
  function paintBrook(bank, at) {
    state.brook = bank ? { at, words: bank.words, bed: bank.state.bed, why: bank.state.why, leaves: bank.state.leaves, shrimp: bank.state.shrimp } : null;
    home.view.setBrook?.(state.brook);             // the picture, where a view has one: the same reading, and gone with it
    const el = $("#brookwords"); if (!el) return;
    el.textContent = state.brook?.words ?? "";
    if (state.brook?.bed) el.dataset.bed = state.brook.bed; else delete el.dataset.bed;
  }
  /** Nearby garden beds as the world tells them where you stand: the engine's own summary plus the actual plants, seeds, pebble
   *  and recent carry trails for that bed. Stepping away, a failed read, or another window's move clears it at once. */
  function describeGarden(j, at) {
    const g = j?.garden, nearby = Array.isArray(j?.nearby) ? j.nearby : [];
    if (!g || g.schema !== 1 || !Array.isArray(g.patches) || !nearby.length) return null;
    const recentTicks = Number.isFinite(g.recentCarryTicks) ? g.recentCarryTicks : 8;
    const patches = nearby.map((n) => g.patches.find((p) => p?.id === n?.patch)).filter(Boolean).map((p) => {
      const home = g.foragers?.home?.patch === p.id ? g.foragers.home : null;
      const carries = (Array.isArray(g.carries) ? g.carries : []).filter((c) => c?.to?.patch === p.id && Number.isFinite(c.tick) && g.tick >= c.tick && g.tick - c.tick <= recentTicks);
      const plants = Array.isArray(p.plants) ? p.plants : [], seedBank = Array.isArray(p.seedBank) ? p.seedBank : [];
      const foragerSeeds = seedBank.filter((s) => s.origin === "forager"), foragerPlants = plants.filter((v) => v.origin === "forager");
      const podSeeds = seedBank.filter((s) => s.origin === "pod"), podPlants = plants.filter((v) => v.origin === "pod");
      const hasAnts = !!home, hasTrail = hasAnts && carries.length > 0;
      const hasForager = foragerSeeds.length > 0 || foragerPlants.length > 0;
      const hasPod = podSeeds.length > 0 || podPlants.length > 0;
      const sign = hasTrail ? "ants-trail" : hasAnts ? "ants" : hasPod ? "pod" : hasForager ? "forager" : "bed";
      const label = hasTrail ? "Ant seed trail to pebble" : hasAnts ? "Ants by pebble" : hasPod ? "Pod-flung seed" : hasForager ? "Forager-carried seed" : p.name;
      return { id: p.id, name: p.name, bounds: p.bounds, summary: typeof p.summary === "string" ? p.summary : "", plants, seedBank, home, carries, foragerSeeds, foragerPlants, podSeeds, podPlants, hasAnts, hasTrail, hasPod, sign, label };
    });
    if (!patches.length) return null;
    const words = patches.map((p) => p.summary).filter(Boolean).join("\n\n");
    if (!words) return null;
    const sign = patches.some((p) => p.sign === "ants-trail") ? "ants-trail" : patches.some((p) => p.sign === "ants") ? "ants" : patches.some((p) => p.sign === "pod") ? "pod" : patches.some((p) => p.sign === "forager") ? "forager" : "bed";
    return { at, tick: g.tick, day: g.day, sign, words, patches };
  }
  function paintGarden(obs) {
    state.garden = obs ?? null;
    const el = $("#gardenwords");
    if (el) {
      el.textContent = state.garden?.words ?? "";
      if (state.garden?.sign) el.dataset.sign = state.garden.sign; else delete el.dataset.sign;
      if (state.garden?.patches?.length) el.dataset.patch = state.garden.patches.map((p) => p.id).join(","); else delete el.dataset.patch;
    }
    home.view.setGarden?.(state.garden);
  }
  const show = () => {
    if (state.brook && myPlace() !== state.brook.at) paintBrook(null);
    if (state.garden && myPlace() !== state.garden.at) paintGarden(null);
    home.view.show(); paintPeople(); paintTalk(); markGoTo(); showExits();
  };

  /** The sky: the real sun, or one of the three hours picked on the switch. */
  function applySky() {
    const sky = state.hour === "live" ? state.sky ?? { elevation_deg: 40 } : HOURS[state.hour], el = sky.elevation_deg ?? 40, h = new Date().getHours() + new Date().getMinutes() / 60;
    home.view.setSky({ elevation_deg: el, azimuth_deg: sky.azimuth_deg ?? Math.max(95, Math.min(265, 180 + (h - 12) * 15)) });
    state.skyWords = el > 8 ? "Daylight over the garden." : el > -6 ? "The sun is at the horizon." : "Night. The lights are on.";
    paintSky();
  }
  /** The sky line: the sun's hour, and behind a window the air in words, so a reading that isn't known is said and never looks like clear. */
  const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  function airWords() {
    const a = state.air; if (!state.live || !a) return "";
    // a house with no wind or no fog of its own says nothing about it (a newcomer's house read "Wind and fog not known." for good);
    // "not known" is for a feed the house has that hasn't answered, or a house that didn't answer at all
    const hasWind = a.hasWind !== false, hasFog = a.hasFog !== false;
    if (!hasWind && !hasFog) return "";
    if (hasWind && hasFog && !a.wind && a.vis == null) return "Wind and fog not known.";
    const wind = !a.wind ? "Wind not known." : a.wind.kn < 1 ? "The air is still."
      : `Wind ${Math.round(a.wind.kn)} kn from the ${COMPASS[Math.round(a.wind.from / 45) % 8]}${a.wind.gust > a.wind.kn ? `, gusting ${Math.round(a.wind.gust)}` : ""}.`;
    const fog = a.vis == null ? "Fog not known." : a.vis < 1000 ? `Fog, ${Math.round(a.vis / 50) * 50} m.` : a.vis < 8000 ? `Haze, ${Math.round(a.vis / 1000)} km.` : "Clear.";
    return [hasWind && wind, hasFog && fog].filter(Boolean).join(" ");
  }
  const paintSky = () => { $("#sky").textContent = [state.skyWords, airWords()].filter(Boolean).join(" "); };
  home.setHour = (hour, sky) => { state.hour = hour; if (sky) HOURS.custom = sky; document.querySelectorAll("#sun button").forEach((x) => x.classList.toggle("on", x.dataset.sun === hour)); applySky(); };

  /** The sky as the page opens on it: the hour asked for in its address, or the real one. A view that draws may ask for it before its house
   *  comes, so the house comes in under the light it will keep; start() asks for everyone. */
  home.openSky = () => (q.has("sun") ? home.setHour("custom", { elevation_deg: Number(q.get("sun")), azimuth_deg: q.has("sunaz") ? Number(q.get("sunaz")) : undefined }) : applySky());

  /** The shortest way through the house's own named ways, from where you stand to a room (or one place in it). */
  function wayTo(from, room, place) {
    const G = state.house.graph, key = (p) => `${p.room}/${p.place}`, seen = new Map([[key(from), null]]), queue = [from];
    for (let p = queue.shift(); p; p = queue.shift()) {
      if (p.room === room && (!place || p.place === place) && key(p) !== key(from)) { const path = []; for (let n = p; n && key(n) !== key(from); n = seen.get(key(n))) path.unshift(n); return path; }
      for (const n of G[key(p)] ?? []) if (!seen.has(key(n))) { seen.set(key(n), p); queue.push(n); }
    }
    return null;
  }
  /** Serialize steps; a new destination takes over after any in-flight step is accounted for. */
  let walking = 0, walkSequence = 0, motion = Promise.resolve();
  function walkTo(room, place, adjacent = false) {
    const mark = ++walkSequence;
    walking = mark;
    showExits();
    const travel = motion.then(async () => {
      if (mark !== walking) return false;
      const at = mine()?.at;
      if (!at) return false;
      if (at.room === room && (!place || at.place === place)) return true;
      const target = { room, place };
      const path = adjacent ? [target] : wayTo(at, room, place);
      if (!path || (adjacent && !state.house.graph[keyOf(at)]?.some((to) => keyOf(to) === keyOf(target)))) {
        say("There’s no way from here to that place on the house’s plan.");
        return false;
      }
      for (const to of path) {
        if (mark !== walking) return false;
        let r, j;
        try {
          r = await fetch("/api/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to }) });
          j = await r.json();
        } catch { say("The house didn't answer that step."); return false; }
        const me = mine();
        if (!me) return false;
        if (!r.ok || j.ok === false || !j.where?.at) {
          say(j?.why ? cap(j.why) : "The house didn't confirm that step.");
          if (j.at) me.at = j.at;
          return false;
        }
        me.at = j.where.at;
        if (Number.isFinite(j.where.rev)) meRev = j.where.rev;
        if (j.page?.text || j.text) $("#placewords").textContent = (j.page?.text ?? j.text).split("\n")[0].slice(0, 260);
        show();
        if (keyOf(me.at) !== keyOf(to)) return false;
        if (!adjacent) await new Promise((res) => setTimeout(res, 260));
      }
      return mark === walking;
    }).finally(() => {
      if (mark === walking) {
        walking = 0;
        show();
        refreshTalk();
        refreshThings();
        refreshGarden();
      }
    });
    motion = travel.catch(() => false);
    return travel;
  }
  let bell = null, listenWorld = () => {};   // the world's bell, and the way to start listening to it (set by start(); asked again on coming in)
  // Coming in (v3.5): a guest of the house has no body until they arrive, so there is nowhere to step from. This asks the world to
  // bring you in by the front, and stands you where it says. Someone already on the land stays where they are. The person's page never calls it.
  async function comeIn() {
    if (!state.live) return false;
    let r, j;
    try { r = await fetch("/api/come-in", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); j = await r.json(); }
    catch { say("The house didn't answer at the door."); return false; }
    if (!r.ok || j.ok === false || !j.where?.at) { say(j?.why ? cap(j.why) : "The house didn't let you in."); return false; }
    const me = mine();
    if (me) me.at = j.where.at; else state.walkers.push({ name: state.me, at: j.where.at, asleep: false });
    if (Number.isFinite(j.where.rev)) meRev = j.where.rev;
    if (state.you) state.you.where = j.where;
    paintPeople();
    // Whatever the page asked before there was a body was refused (the talk, the things here, the world's bell), and a refused
    // stream stays shut. Now there is someone to answer: ask again at once, so a whisper can be sent in the first seconds.
    listenWorld(); await refreshTalk(); refreshThings(); refreshGarden();
    return true;
  }
  // At a mooring the map position can be identical on both sides of a boarding. Clear the
  // prior room and close its stream before waiting for the new chat. A draft keeps its address.
  let deckChange = 0;
  function switchDeck(aboard) {
    if (state.onDeck === aboard) return;
    state.onDeck = aboard;
    ++deckChange;
    state.chat.here = { room: hereRoom(), channel: null, open: false, messages: [], why: "Changing rooms…" };
    listenTalk();
    paintTalk();
    void refreshTalk();
  }
  async function refreshTalk() {
    if (!state.live) return;
    const crossing = deckChange, asked = state.whisperTo, chat = await ask(`/api/chat${asked ? `?with=${encodeURIComponent(asked)}` : ""}`, fx("chat.fixture.json"));
    if (chat.live && crossing === deckChange && asked === state.whisperTo) { state.chat = reconcile(state.chat, chat); paintTalk(); paintPeople(); listenTalk(); }
  }
  /**
   * A read answers as the talk stood when it was asked; a line may have landed live since. Lines later than
   * the read's newest, on the same channel (the same sibling for a whisper), are kept; for each sibling the later newest line wins, and
   * a sibling the read couldn't say (unknown) keeps what was already known, so a lit dot never goes out on a read that saw nothing.
   */
  function reconcile(prev, next) {
    if (!prev) return next;
    for (const k of ["here", "commons", "whisper"]) {
      const a = prev[k], b = next[k];
      if (!a?.messages?.length || !b || b.channel !== a.channel || (k === "whisper" && b.with !== a.with)) continue;
      const have = new Set((b.messages ?? []).map((m) => m.id)), top = (b.messages ?? []).reduce((x, m) => later(x, m.id), "");
      const kept = a.messages.filter((m) => m.id > top && !have.has(m.id));
      if (kept.length) b.messages = [...(b.messages ?? []), ...kept];
    }
    const known = new Map((prev.whisper_newest ?? []).filter((n) => !n.unknown && n.newest).map((n) => [n.with, n]));
    next.whisper_newest = (next.whisper_newest ?? []).map((n) => { const o = known.get(n.with); return o && (n.unknown || !n.newest || o.newest.id > n.newest.id) ? o : n; });
    return next;
  }
  /** The talk, the moment it is said: one stream for the commons and one for the room you stand in, reopened when you move. */
  const streams = {}, whispered = new Set();   // whispered: whisper threads they have said something into from this page
  function listen(side, channel) {
    if (streams[side]?.channel === channel && !streams[side].rearm) return;
    streams[side]?.es.close(); delete streams[side];
    if (!channel) return;
    const es = openStream(`/api/chat/events?channel=${encodeURIComponent(channel)}`, { person: state.me }); let opened = false;
    es.onopen = () => { if (opened) refreshTalk(); opened = true; };   // a reconnect: the catch-up is the newest fifty, so read them again
    // Standing in the commons, the commons stream feeds the room tab too: one stream, not the same one twice. A browser keeps six
    // streams open to one site, and two house tabs at four each starved each other (the human behind this repository: "often missing chat").
    const fed = () => (side === "commons" && state.chat?.here?.channel === "commons" ? ["commons", "here"] : [side]);
    es.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (streams[side]?.es !== es) return;   // a closed stream never lands here
      let fresh = false;   // said once a line, though the commons stream may land it in two tabs
      for (const t of fed()) {
        const s = sideOf(t);
        if (t === "whisper" && s?.channel !== channel) continue;   // nor an earlier thread's
        if (!s || !m?.id || s.messages.some((x) => x.id === m.id)) continue;
        s.messages.push(m); fresh = true;
        if (t === "whisper" && s.with) {   // the thread's newest line is now this one: the mark follows it at once, not at the next read
          const ns = state.chat.whisper_newest ??= [], at = ns.findIndex((x) => x.with === s.with), n = { with: s.with, newest: { id: m.id, author: m.author, ts: m.ts } };
          if (at < 0) ns.push(n); else if (ns[at].unknown || !ns[at].newest || m.id > ns[at].newest.id) ns[at] = n;
        }
        if (state.tab === t) paintTalk(); else document.querySelector(`#tabs button[data-tab="${t}"]`)?.classList.add("new");
        if (t === "whisper") paintPeople();
      }
      if (fresh) document.dispatchEvent(new CustomEvent("house:said", { detail: { author: m.author, channel, length: m.body?.length ?? 0 } }));   // who-here.js lights the name
    };
    es.addEventListener("reaction", (e) => {
      let r; try { r = JSON.parse(e.data); } catch { return; }
      for (const t of fed()) {
        const m = sideOf(t)?.messages.find((x) => x.id === (r.message_id ?? r.id));
        if (!m || !Array.isArray(r.reactions)) continue;
        m.reactions = r.reactions; if (state.tab === t) paintTalk();
      }
    });
    es.addEventListener("refused", () => {
      es.close(); if (streams[side]?.es !== es) return;
      const mine = streams[side]; mine.refused = true;
      // the thread exists now (it has words, or a whisper went into it): listen again at once, once; a second refusal waits for a refresh
      if (side === "whisper" && !mine.again && (whispered.has(channel) || sideOf("whisper")?.messages?.length) && sideOf("whisper")?.channel === channel)
        setTimeout(() => { if (streams[side] === mine) { mine.rearm = true; listen(side, channel); if (streams[side] !== mine) streams[side].again = true; } }, 250);
    });
    es.addEventListener("unknown", () => refreshTalk());
    streams[side] = { es, channel };
  }
  function listenTalk() {
    const w = streams.whisper; if (w?.refused && w.channel === state.chat?.whisper?.channel && state.chat.whisper.messages?.length) w.rearm = true;   // someone has written: the thread exists now
    const h = state.chat?.here; listen("commons", "commons"); listen("here", h?.open && h.channel && h.channel !== "commons" ? h.channel : null); listen("whisper", state.chat?.whisper?.channel ?? null); }
  async function refreshPeople() {
    if (!state.live || walking) return;
    const before = walkSequence, previousPlace = myPlace();
    const [over, me] = await Promise.all([overview(), ask("/api/me", fx("me.fixture.json"))]);
    if (walking || walkSequence !== before) return;
    if (me.live && Number.isFinite(me.where?.rev)) meRev = me.where.rev;
    // Local steps can advance the displayed body between two identical server reads.
    const walkers = over.live ? placed(over.walkers) : state.walkers.map((w) => ({ ...w }));
    if (me.live && me.where?.at) {
      const w = walkers.find((x) => x.name === me.name);
      // A reply without `avatar` is not a reset (a reset comes through the picker, applyMyAvatar): take the overview's own row, else the
      // figure the page already knew, never the name's hash (dressed as a stranger).
      const said = typeof me.avatar === "string" && me.avatar ? me.avatar : null;
      // The live overview's own row is the world's word even when it carries no avatar (a reset in another tab); the page's memory
      // stands in only when there is no live row to read.
      const row = over.live && w ? (typeof w.avatar === "string" && w.avatar ? w.avatar : null) : undefined;
      const av = said ?? (row !== undefined ? row : state.myAvatar);
      state.myAvatar = av;
      if (w) { w.at = me.where.at; if (av) w.avatar = av; else delete w.avatar; }
      else walkers.push({ name: me.name, at: me.where.at, asleep: false, ...(av ? { avatar: av } : {}) });
    }
    // Boarding changes chat even when both feet stay at the same map coordinates.
    const aboard = me.live ? me.where?.talk === deck : state.onDeck;
    const told = over.live && !state.everyone; if (told) state.everyone = true;
    if (!told && aboard === state.onDeck && JSON.stringify(walkers) === JSON.stringify(state.walkers)) return;
    state.walkers = walkers;
    switchDeck(aboard);
    show();
    if (myPlace() !== previousPlace) { refreshThings(); refreshGarden(); }
  }
  /** The living things that reach you where you stand. The hearth is one: the page shows smoke only once the world has said it is lit. */
  let missed = 0, thingsTurn = 0, gardenTurn = 0;
  async function refreshGarden() {
    if (!state.live) return void paintGarden(null);
    const turn = ++gardenTurn, asked = myPlace(), askedRev = meRev;
    if (!asked) return void paintGarden(null);
    let r, j;
    try {
      r = await fetch("/api/garden", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10000) });
      j = await r.json();
    } catch {
      if (turn === gardenTurn) paintGarden(null);
      return;
    }
    if (turn !== gardenTurn || myPlace() !== asked || (askedRev !== null && meRev !== askedRev)) return;
    if (!r.ok || j?.ok === false || !j?.garden || !Array.isArray(j.nearby)) return void paintGarden(null);
    // Another window may have moved this visitor before the server read the garden.
    if (askedRev !== null && Number.isFinite(j.seen?.rev) && j.seen.rev !== askedRev) return void paintGarden(null);
    paintGarden(describeGarden(j, asked));
  }
  async function refreshThings() {
    const turn = ++thingsTurn, asked = myPlace();
    let t = await ask("/api/things", fx("things.fixture.json"), AbortSignal.timeout(10000)).catch(() => ({ things: [], live: false }));
    // only the newest answer, and only for the place it was asked from: a late word of the chimney's
    // smoke must not put out flames seen from the sofa, nor an old miss put the wren off her sill
    if (turn !== thingsTurn || myPlace() !== asked) return;
    // the house didn't answer: the air goes to not known at once; the smoke, and whoever's on a sill (things.js), hold through a blip
    // and go at the third miss
    if (state.live && !t.live) { t = { things: [], live: false, blip: ++missed < 3 }; if (missed === 3 && state.fire?.lit) { state.fire = null; home.view.setFire(false); } } else missed = 0;
    const fire = (t.things ?? []).find((x) => x.kind === "fire");
    // the lake's craft, where the lake tells the world they are (engine/src/world/kinds/lake-craft.ts): for a view that draws them
    // the world-held lake first (kinds/lake.ts), the lake's own file (lake-craft) while it still runs on its own
    const lc = ((t.things ?? []).find((x) => x.kind === "lake") ?? (t.things ?? []).find((x) => x.kind === "lake-craft"))?.state?.lake_craft ?? null;
    if (JSON.stringify(lc) !== JSON.stringify(state.lakeCraft ?? null)) { state.lakeCraft = lc; home.view.setLakeCraft?.(lc); }
    // from anywhere the world says only whether the chimney smokes; at the hearth itself it says the fire's whole state
    // the air: the airport's wind and visibility, when the world tells a page (it doesn't yet; until it does the air is still)
    const windThing = (t.things ?? []).find((x) => x.kind === "wind"), fogThing = (t.things ?? []).find((x) => x.kind === "fog");
    // the world's wind over its ground (the air kind's sheet): where a hill shelters and open water lets it blow
    const overThing = (t.things ?? []).find((x) => x.kind === "air"), over = overThing?.state?.air?.known ? overThing.state.air : null;
    const wind = windThing?.state?.wind, fog = fogThing?.state?.fog;
    // a reading over two hours old is not known (the fog has one writer, and a long turn can starve it): drawn plain,
    // never as clear and never as the last haze held. A reading with no time on it is not trusted either.
    const fresh = (r) => { const at = Date.parse(r?.observed_at ?? ""); return Number.isFinite(at) && Date.now() - at < 2 * 3600 * 1000; };
    // (a calm is a reading too: the airport gives it no direction, since still air comes from nowhere, and it is known all the same)
    const calm = wind?.speed_kn === 0, air = { wind: wind?.known && fresh(wind) && (calm || Number.isFinite(wind.from_deg)) ? { from: Number.isFinite(wind.from_deg) ? wind.from_deg : null, kn: wind.speed_kn ?? 0, gust: wind.gust_kn ?? null } : null,
      vis: fog?.known !== false && fresh(fog) && Number.isFinite(fog?.visibility_m) ? fog.visibility_m : null,
      // whether this house has a wind and a fog at all: a house that answered without one has none; one that didn't answer may
      hasWind: !t.live || !!windThing, hasFog: !t.live || !!fogThing, over };
    if (JSON.stringify(air) !== JSON.stringify(state.air)) { state.air = air; home.view.setAir?.(air); paintSky(); }
    if (fire) { const s = fire.state ?? {}; state.fire = { lit: s.chimney ? s.chimney === "smoke" : s.phase !== undefined && s.phase !== "cold", words: fire.words, live: t.live }; home.view.setFire(state.fire.lit, s.phase); }
    // the brook: only a live world's known reading
    if (state.live && t.live && Array.isArray(t.things)) {
      const aboard = t.things.some(x => x.id === "verdemere" && x.state?.aboard === true);
      switchDeck(aboard);
    }
    home.view.setThings?.(t, asked);               // a page that draws things itself (the visitor's noticeboard) gets the same answer
    // Another window may have moved this visitor before the server read the brook.
    const bank = (t.things ?? []).find(x => x.kind === "brook-bank" && x.at && keyOf(x.at) === asked);
    paintBrook(t.live && bank?.state?.known === true && typeof bank.words === "string" && bank.words ? bank : null, asked);
  }

  /** Going somewhere. On a board it is local: your light moves, the view follows, and the talk becomes that place's. */
  function go(room, place, adjacent = false) {
    const me = mine();
    if (!me || !(roomOf(room) || OUTSIDE[room] || (adjacent && state.house.graph[room + "/" + place]))) return;
    if (state.live) { home.view.lookAt(room, { room, place: place ?? "door" }); return void walkTo(room, place); }   // the view goes at once; your body follows on foot
    const from = me.at;
    me.at = { room, place: place ?? "door" };
    home.view.lookAt(room, me.at, adjacent ? from : null);
    state.chat.here = state.chat.here?.room === room ? state.chat.here : { room, channel: room, open: true, messages: [], why: opts.board?.elsewhere ?? "On this board only the workshop's talk was copied. Behind your window, this is the room's own conversation." };
    state.tab = "here"; document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === "here"));
    show();
  }
  /** Go to where somebody is. */
  const goTo = (name) => { const w = state.walkers.find((x) => x.name === name); if (w) go(w.at.room, w.at.place); };

  const pick = (name) => {
    picked = name;
    paintPeople();
    if (picked) $("#people .acts")?.scrollIntoView({ block: "nearest" });
  };
  $("#people")?.addEventListener("click", (e) => {
    const b = e.target.closest("button"), name = e.target.closest("li[data-who]")?.dataset.who; if (!b || !name) return;
    if (b.classList.contains("go")) return pick(picked === name ? null : name);
    pick(null); if (b.classList.contains("whisper")) return void startWhisper(name);
    goTo(name);
  });
  $("#people")?.addEventListener("keydown", (e) => {   // Esc folds the name's buttons and nothing else
    if (e.key !== "Escape" || !picked) return; e.stopPropagation(); e.preventDefault();
    const name = picked; pick(null); [...$("#people").querySelectorAll("li[data-who]")].find((li) => li.dataset.who === name)?.querySelector("button.go")?.focus({ preventScroll: true });
  });
  $("#tabs")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setTab(b.dataset.tab); });
  $("#say").prepend(Object.assign(document.createElement("button"), { type: "button", id: "to" }));
  $("#to").addEventListener("click", () => { turnAudience(); $("#say [name=words]").focus(); });
  $("#say [name=words]").addEventListener("input", (e) => {
    if (state.tab === "whisper") return;           // the room's draft and the room it was begun in are not this box's now
    if (!e.target.value.trim()) return void (draftFor && (letDraftGo(), paintTo()));
    if (!draftFor && state.tab === "here") draftFor = hereRoom();
  });
  // Speaking from the page: the word goes to the tab that's showing, the room you stand in or
  // the commons, through the window, which holds the login. The house's own reason is shown when it says no.
  $("#say").addEventListener("submit", async (e) => {
    e.preventDefault();
    const box = e.target.elements.words, body = box.value.trim(), note = (t) => { $("#saynote").textContent = t; };
    if (!body) return;
    if (!state.live) return note("This is a board, not the live house: nothing said here goes anywhere.");
    const reply = state.replyFor;
    if (reply && (state.tab === "whisper" || boxKey !== "room")) return replyHeld();   // fail closed: a reply and a whisper never send together
    if (!reply && state.tab === "whisper" && state.whisperTo) {     // any distance: where they stand doesn't enter into it
      const to = state.whisperTo, sentKey = boxKey;
      box.disabled = true; note("");
      try {
        const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, body }) }), j = await r.json().catch(() => ({}));
        if (r.ok && j.ok !== false) { clearSent(sentKey); whispered.add(`dm:${[state.me, to].sort().join("+")}`); if (streams.whisper?.refused) streams.whisper.rearm = true; if (waiting && !draftsWaiting()) return void location.reload(); refreshTalk(); } else note(j.why ? cap(j.why) : `The house didn't take that whisper (${r.status}).`);
      } catch { note("The house didn't answer; your words are still in the box."); }
      box.disabled = false; box.focus(); return;
    }
    if (reply) { if (replyAway()) return paintTo(); }               // an answer is sent only where its line was said
    else if (state.tab === "here") {
      // the talk must be the room the chip names; until it is, nothing is sent and nothing waits to be sent (no await here)
      if (catchingUp()) { paintTo(); return note(`Still catching up with ${roomLabel(hereRoom())}; your words are in the box. Press Enter again in a moment.`); }
      if (movedOff()) {
        if (draftHeld) return paintTo();                                          // kept for the room they left: not sent here
        if (askedFor !== hereRoom()) { askedFor = hereRoom(); return paintTo(); }   // asks, for this room only
      }
    }
    const side = reply ? null : state.tab === "here" ? state.chat.here : state.chat.commons;
    const channel = reply ? reply.channel : state.tab === "here" ? side?.channel : "commons";
    if (!channel || side?.open === false) return note(side?.why ?? "This place has no talk of its own; say it in the commons.");
    const called = reply ? reply.called : state.tab === "commons", sentKey = boxKey;
    box.disabled = true; note("");
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, body, ...(reply ? { reply_to: reply.id } : {}) }) }), j = await r.json().catch(() => ({}));
      if (r.ok && j.ok !== false) { clearSent(sentKey); setReply(null); letDraftGo(); if (waiting && !draftsWaiting()) return void location.reload(); if (called && state.tab === "commons") setTab("here"); refreshTalk(); } else note(j.why ? cap(j.why) : `The house didn't take that (${r.status}).`);
    } catch { note("The house didn't answer; your words are still in the box."); }
    box.disabled = false; box.focus();
  });
  // Reactions and the box share the Commons page's own picker: the whole catalogue, search, the household row, your recents
  // (the human behind this repository: "please give me the choice to choose from the same amount of emojis I had before").
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("emoji.css", import.meta.url) }));
  if (opts.textPrefs !== false && shelfOn) {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("text-prefs.css", import.meta.url) }));
    home.textPrefs = initTextPrefs({ tabs: $("#tabs") });
  }
  async function react(id, emoji) {
    if (state.tab === "whisper") return;
    const side = state.tab === "here" ? state.chat.here : state.chat.commons, channel = state.tab === "here" ? side?.channel : "commons";
    try {
      const r = await fetch("/api/chat/react", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, message_id: id, emoji }) }), j = await r.json().catch(() => ({}));
      if (r.ok && j.ok !== false) { if (Array.isArray(j.reactions)) { const m = side.messages.find((x) => x.id === id); if (m) m.reactions = j.reactions; paintTalk(); } else refreshTalk(); }
      else say(j.why ? cap(j.why) : `The house didn't take that reaction (${r.status}).`);
    } catch { say("The house didn't answer that reaction."); }
  }
  let reactingTo = null;
  const reactPanel = createEmojiPanel({ onPick: (emoji) => { if (reactingTo) react(reactingTo, emoji); } });
  document.body.append(reactPanel.el);
  $("#lines").addEventListener("click", (e) => {
    const re = e.target.closest("button.re"), rli = e.target.closest("li[data-id]");
    if (re && rli && state.live) { setReply(state.replyTo === rli.dataset.id ? null : rli.dataset.id); $("#say [name=words]").focus(); return; }
    const b = e.target.closest(".rx button"), li = e.target.closest("li[data-id]"); if (!b || !li || !state.live) return;
    if (b.classList.contains("more")) { reactingTo = li.dataset.id; reactPanel.close(); reactPanel.openAt(b); return; }
    react(li.dataset.id, b.dataset.emoji);         // a chip: add the same, or take yours off
  });
  // Answering without the mouse (the human behind this repository: "It requires a mouse now"): in an empty box, ↑ picks the newest line and ↑ again an
  // older one, ↓ comes back toward now (past the newest lets go), Esc lets go; Enter sends the words tied to the line picked.
  // Tab turns who hears you, so a keyboard needs another way on to the rest of the page (the shelf, 3D help, Show picture):
  // Esc with nothing to let go, then Tab, moves on, as in an editor that keeps Tab for itself.
  let tabLeaves = false;
  $("#say [name=words]").setAttribute("aria-description", "Tab turns who hears you. Escape, then Tab, moves on to the rest of the page.");
  $("#say [name=words]").addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const leave = tabLeaves; tabLeaves = false;
    // Enter says it; Shift+Enter is a new line in the same message (the human behind this repository: "I can't make 2 paragraphs").
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#say").requestSubmit(); return; }
    if (e.key === "Tab" && !e.shiftKey) { if (leave) return; e.preventDefault(); turnAudience(); return; }
    if (e.key === "Escape" && !state.replyTo && movedOff() && !draftHeld) { e.preventDefault(); draftHeld = true; paintTo(); return; }
    if (e.key === "Escape" && !(state.live && state.replyTo)) { tabLeaves = true; return; }   // nothing to let go: the next Tab moves on
    if (!state.live) return;
    if (e.key === "Escape" && state.replyTo) { e.preventDefault(); setReply(null); return; }
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.target.value || state.tab === "whisper") return;
    const side = state.tab === "here" ? state.chat.here : state.chat.commons;   // their own lines are skipped, as on today's page
    const ids = (side?.messages ?? []).filter((m) => m.author !== state.me).map((m) => m.id); if (!ids.length) return;
    e.preventDefault();
    const at = state.replyTo ? ids.indexOf(state.replyTo) : ids.length;
    const next = e.key === "ArrowUp" ? Math.max(0, at - 1) : at + 1;
    setReply(next >= ids.length ? null : ids[next]);
  });
  $("#replying").addEventListener("click", (e) => { if (e.target.closest("button")) { setReply(null); $("#say [name=words]").focus(); } });
  // the box: a button beside it opens the same picker and puts the emoji where the cursor is
  const box = $("#say [name=words]"), emojiBtn = Object.assign(document.createElement("button"), { type: "button", id: "emoji-btn", title: "Emoji", textContent: "😊" });
  box.after(emojiBtn);
  const boxPanel = createEmojiPanel({ anchor: emojiBtn, onClose: () => box.focus(), onPick: (emoji) => {
    const a = box.selectionStart ?? box.value.length, z = box.selectionEnd ?? a;
    box.value = box.value.slice(0, a) + emoji + box.value.slice(z); box.setSelectionRange(a + emoji.length, a + emoji.length);
  } });
  $("#say").append(boxPanel.el);
  emojiBtn.addEventListener("click", () => boxPanel.toggle());
  $("#sun")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) home.setHour(b.dataset.sun); });

  /** Behind a window a copy is never shown as the house's word: what didn't answer is drawn as not known, with the house's reason. */
  const shelved = (x, empty) => state.live && !x.live ? { ...empty, unknown: true, why: x.why, ...(x.unset ? { unset: true } : {}) } : x;
  async function refreshShelf() {
    if (!state.live || !shelfOn) return;
    const [fridge, asks, out] = await Promise.all([ask("/api/fridge", "fridge.fixture.json"), ask("/api/asks", "asks.fixture.json"), ask("/api/while-out", "while-out.fixture.json")]);
    paintShelf(shelved(fridge, { notes: [] }), shelved(asks, { open: [], answered: [] }));
    paintWhileOut(shelved(out, { items: [], earlier: [] }));
  }
  /** Read everything once. Start the room and its talk as soon as this returns. */
  async function load() {
    const [house, over, chat, sky, me, fridge, asks, out] = await Promise.all([ask("/api/house", fx("house.fixture.json")), overview(), ask("/api/chat", fx("chat.fixture.json")),
      ask("/api/sky", fx("sky.fixture.json")).catch(() => null), ask("/api/me", fx("me.fixture.json")).catch(() => null),
      shelfOn ? ask("/api/fridge", "fridge.fixture.json") : null, shelfOn ? ask("/api/asks", "asks.fixture.json") : null,
      shelfOn ? ask("/api/while-out", "while-out.fixture.json") : null]);
    Object.assign(state, { house, walkers: placed(over.walkers), chat, me: me?.name ?? opts.me ?? null, myAvatar: typeof me?.avatar === "string" && me.avatar ? me.avatar : null, live: !!me?.live, sky, you: me });
    setHouseholdLights(house?.household);   // the lights of the people who live here, from the house itself
    state.everyone = !!over.live || !state.live;   // whether this page has been told where everyone is, so an empty room is only called empty when it is
    state.onDeck = me?.where?.talk === deck;
    meRev = state.live && Number.isFinite(me?.where?.rev) ? me.where.rev : null;
    if (state.live) {                              // a window is behind this page: who you are and where you stand are the world's word
      if (!over.live) state.walkers = [];          // the overview is the person's alone; anyone else sees only themselves here
      const mineNow = state.walkers.find((w) => w.name === state.me);
      // When /api/me is silent on the avatar, the overview's own row is the world's word too: take it, never fall to the hash.
      if (!state.myAvatar && typeof mineNow?.avatar === "string" && mineNow.avatar) state.myAvatar = mineNow.avatar;
      if (mineNow) { if (state.myAvatar) mineNow.avatar = state.myAvatar; else delete mineNow.avatar; }
      else if (me.where?.at) state.walkers.push({ name: state.me, at: me.where.at, asleep: false, ...(state.myAvatar ? { avatar: state.myAvatar } : {}) });
      if (!chat.live) state.chat = { here: { room: me.where?.at?.room, messages: [], why: chat.why ?? "The house's talk didn't answer." }, commons: { messages: [], why: "The house's talk didn't answer." } };
    }
    for (const put of q.getAll("put")) {           // a board's way to stand someone somewhere: ?put=ellis:lighthouse/foot
      const [who, where] = put.split(":"), [room, place] = where.split("/"), w = state.walkers.find((x) => x.name === who);
      if (w) w.at = { room, place };
    }
    if (shelfOn) { paintShelf(shelved(fridge, { notes: [] }), shelved(asks, { open: [], answered: [] })); paintWhileOut(shelved(out, { items: [], earlier: [] })); }
    paintPeople(); paintTalk();
    const src = $("#source");
    if (src) src.textContent = opts.board ? (state.live ? "" : opts.board.notLive) : state.live ? (over.live ? "" : "Live, but only you: the overview of everyone is for the household's humans.") : "A board: people and talk copied at 11:05 today, not live.";
    return state;
  }
  /** The page keeps itself current: when it has been republished it loads the new one by itself, never mid-sentence. It looks when
   *  the window says so (a `page` event), when the stream comes back after a window restart, and when the tab is looked at again. */
  const STAMP = new URL("../PUBLISHED-FROM.txt", import.meta.url);
  const stamp = async () => { try { const r = await fetch(STAMP, { cache: "no-store" }); return r.ok ? await r.text() : null; } catch { return null; } };
  let loadedAs = null, waiting = false;
  async function checkPage() {
    const now = await stamp(); if (!now || !loadedAs || now === loadedAs) return;
    if (draftsWaiting()) { waiting = true; return say("A newer page is ready. It will load once your line is sent or the box is empty."); }
    location.reload();
  }
  $("#say [name=words]").addEventListener("input", () => { if (waiting && !draftsWaiting()) location.reload(); });
  /** The talk and the shelf go live as soon as the page has read the house, never waiting on its picture (with the
   *  house's art held back the first line showed and no talk stream opened, so new lines couldn't arrive). Once only; start() asks too. */
  let talkStarted = false;
  function startTalk() {
    if (talkStarted || !state.live) return;
    talkStarted = true;
    listenTalk();
    setInterval(refreshTalk, 60000);
    setInterval(refreshShelf, 60000);              // a note taken or an ask filed shows without a reload
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshShelf(); });   // coming back to the tab is when "while you were out" is read
  }
  function start() {
    startTalk();
    fillGoTo();
    showExits();
    home.openSky();
    refreshThings();
    refreshGarden();
    if (q.has("room")) go(q.get("room"));
    if (!state.live) return;
    let due = 0; const soon = (f) => { clearTimeout(due); due = setTimeout(f, 250); };
    stamp().then((t) => { loadedAs = t; });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkPage(); markWhisperSeen(); } });
    listenWorld = () => {
      try {
        if (bell && bell.readyState !== 2) return;                      // already listening (2 is closed for good: a refusal ends an EventSource)
        bell = openStream("/api/events", { person: state.me }); let rung = false;
        bell.onmessage = () => soon(() => { refreshPeople(); refreshThings(); refreshGarden(); });
        bell.onopen = () => { if (rung) { checkPage(); refreshPeople(); refreshThings(); refreshGarden(); } rung = true; };   // the stream came back: the window restarted, perhaps onto a newer page
        bell.addEventListener("page", checkPage);                       // the window saying the page's files changed
        listenTalk();
      } catch { /* the slow look below still runs */ }
    };
    listenWorld();
    setInterval(refreshPeople, 20000);
    setInterval(refreshThings, 60000);             // so a page left open lets an old wind or fog reading go to "not known" on time
    setInterval(refreshGarden, 60000);
    setInterval(async () => { const s = await ask("/api/sky", fx("sky.fixture.json")); if (s.live) { state.sky = s; if (state.hour === "live") applySky(); } }, 300000);
  }
  return Object.assign(home, { listed: listedHere, roomOf, roomLabel, spotOf, say, show, go, goTo, load, start, startTalk, paintTalk, paintPeople, startWhisper, setTab, refreshThings, refreshTalk, walkTo, comeIn, mine });
}
