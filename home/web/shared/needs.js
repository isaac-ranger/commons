// "Needs you": everything that waits on the person looking, and nothing else: nothing already answered, nothing that doesn't
// need them.
//
// Three things wait on someone, and each is read as the house said it, never worked out here:
//   an ask        every ask in the house is to its humans (the household names them), so asks wait on them and on nobody else;
//   waits         a fridge note whose holder says it waits on you (waiting_on: { who, what });
//   word          a fridge note whose unmet needs still want your word (awaiting_word: [names], from the house).
// The count is of the whole set and the list's limit comes after it, so the limit hides nothing from the count. A source that
// didn't answer is named in `unknown`, so "nothing waits on you" is never shown when something may. One this house doesn't keep
// yet (an installed house before the talk moves: asks and the fridge live with the talk) is named in `elsewhere`, for the same reason.

const named = (s) => typeof s === "string" && s.length > 0;

/** @returns {{ items: object[], count: number, more: number, unknown: string[], elsewhere: string[], unreadable: number }} */
export function needsYou(me, fridge, asks, limit = 6, humans = []) {
  const unknown = [], elsewhere = [];
  const items = [];
  if (fridge?.elsewhere) elsewhere.push("the fridge");
  else if (!fridge || fridge.unknown || !Array.isArray(fridge.notes)) unknown.push("the fridge");
  // Asks are only ever to the household's humans, so only they hear about them, their silence included: others will look at this
  // screen too, and what isn't theirs isn't said to them. With no household naming any humans, nobody is asked.
  const askedOf = !!me && Array.isArray(humans) && humans.includes(me);
  if (askedOf && asks?.elsewhere) elsewhere.push("the asks");
  // A house with no asks set up (`unset`: no helper named) has none to wait on, and nothing is missing from the list.
  else if (askedOf && !asks?.unset && (!asks || asks.unknown || !Array.isArray(asks.open))) unknown.push("the asks");
  if (askedOf && asks && Array.isArray(asks.open)) {
    for (const a of [...asks.open].sort((x, y) => String(x.at).localeCompare(String(y.at)))) {
      items.push({ kind: "ask", id: a.id, title: a.what, what: a.why ?? null, from: a.from, ask: a });
    }
  }
  if (fridge && Array.isArray(fridge.notes)) {
    for (const n of fridge.notes) {
      const waits = n.waiting_on && typeof n.waiting_on === "object" && n.waiting_on.who === me && named(me) ? n.waiting_on : null;
      const word = Array.isArray(n.awaiting_word) && n.awaiting_word.includes(me) && named(me);
      if (!waits && !word) continue;
      items.push({ kind: word ? "word" : "waits", id: n.id, title: n.title, what: waits && typeof waits.what === "string" ? waits.what : null, from: n.holder ?? null, note: n });
    }
  }
  const count = items.length;
  return { items: items.slice(0, limit), count, more: Math.max(0, count - limit), unknown, elsewhere, unreadable: askedOf ? Number(asks?.unreadable) || 0 : 0 };
}
