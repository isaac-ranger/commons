/**
 * A keeping place, as its keeper writes it: `keeps` on a thing already in the room, in base/hand/<room>.json. The house only reads
 * what is written here; it never puts anything in a keeping place itself. A misspelt piece is refused by name, never dropped, since
 * a silent misspelling is the trap docs/things.md warns of.
 */
const PIECES = new Set(["how", "shut", "cap", "invitation", "at", "on", "left", "stacked", "example", "shake", "ask"]);
const EXAMPLE = new Set(["form", "tell", "words", "rests", "made_by", "carried_from", "leads"]);
const SHAKE = ["empty", "one", "few", "full"];
/** What a person's page says here in the keeper's own words: its three buttons, and what it asks for when something is left. */
const ASK = new Set(["leave", "take", "replace", "form", "words"]);
/** What a maker may say a thing is about, so the hand leads with it; rarest of all, and never asked for. */
const LEADS = ["words", "made_by", "carried_from"];

const said = (v: unknown) => typeof v === "string" && v.trim() !== "";

/** What is wrong with one keeping place, each fault a sentence naming the thing and the piece; [] when it is as the contract gives it. */
export function keepsFaults(id: string, keeps: unknown): string[] {
  // A plain sentence is the older `keeps`, what a thing keeps ("recipes with pencilled margin notes", thing-look's "It keeps:"),
  // and stays valid; only an object is a keeping place.
  if (typeof keeps === "string") return said(keeps) ? [] : [`${id}: keeps is a sentence, or a keeping place`];
  if (typeof keeps !== "object" || keeps === null || Array.isArray(keeps)) return [`${id}: keeps must be an object`];
  const k = keeps as Record<string, any>, out: string[] = [];
  for (const key of Object.keys(k)) if (!PIECES.has(key)) out.push(`${id}: keeps.${key} is not a piece of a keeping place`);
  if (!said(k.how)) out.push(`${id}: keeps.how is required`);
  if (!Number.isInteger(k.cap) || k.cap < 1) out.push(`${id}: keeps.cap must be a whole number above 0`);
  if (!said(k.invitation)) out.push(`${id}: keeps.invitation is required`);
  if (k.shut !== undefined && typeof k.shut !== "boolean") out.push(`${id}: keeps.shut is true or false`);
  if (k.at !== undefined && (!Array.isArray(k.at) || !k.at.length || !k.at.every(said))) out.push(`${id}: keeps.at is a list of the walk's places a hand reaches it from`);
  if (k.stacked !== undefined && typeof k.stacked !== "boolean") out.push(`${id}: keeps.stacked is true or false`);
  if (k.on !== undefined && !said(k.on)) out.push(`${id}: keeps.on is words, or left out`);
  else if (typeof k.on === "string" && /:\s*$/.test(k.on)) out.push(`${id}: keeps.on ends with a colon; leave it off, the house adds one`);   // the keeper's line at the place: "Tied to the lantern post:"
  if (k.left !== undefined && !said(k.left)) out.push(`${id}: keeps.left is words, or left out`);   // the moment a thing is left
  if (k.ask !== undefined) {
    if (typeof k.ask !== "object" || k.ask === null || Array.isArray(k.ask)) out.push(`${id}: keeps.ask must be an object`);
    else for (const [key, v] of Object.entries(k.ask)) if (!ASK.has(key)) out.push(`${id}: keeps.ask.${key} is none of ${[...ASK].join(", ")}`); else if (!said(v)) out.push(`${id}: keeps.ask.${key} is words, or left out`);
  }
  if (k.example !== undefined) {
    const e = k.example;
    if (typeof e !== "object" || e === null || Array.isArray(e)) out.push(`${id}: keeps.example must be an object`);
    else {
      for (const key of Object.keys(e)) if (!EXAMPLE.has(key)) out.push(`${id}: keeps.example.${key} is not a piece of a kept thing`);
      if (!said(e.form)) out.push(`${id}: keeps.example.form is required`);
      for (const key of Object.keys(e)) if (EXAMPLE.has(key) && key !== "form" && key !== "leads" && !said(e[key])) out.push(`${id}: keeps.example.${key} is words, or left out`);
      if (e.leads !== undefined && !LEADS.includes(e.leads)) out.push(`${id}: keeps.example.leads is one of ${LEADS.join(", ")}`);
    }
  }
  if (k.shake !== undefined) {
    if (k.shut !== true) out.push(`${id}: keeps.shake is for a shut place (shut: true)`);
    else if (typeof k.shake !== "object" || k.shake === null || !SHAKE.every((b) => said(k.shake[b])) || Object.keys(k.shake).length !== SHAKE.length)
      out.push(`${id}: keeps.shake needs empty, one, few and full`);
  }
  return out;
}
