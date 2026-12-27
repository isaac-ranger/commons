import { cap } from "./common.js";

/** What an act takes from the person doing it, when it takes anything (the page sent
 *  every act with nothing in it, so a hand at the cue desk could take a part and never set a cue, and the cold pane only ever took
 *  the default crescent). The cue desk shows the hand at its own station the controls of this beat and the round (theatre.ts); the
 *  pane's trace takes the shape, a few words on one line (window-glass.ts). Every other act takes nothing and is done at once. */
export function actInput(t, act, me) {
  const st = t.state ?? {};
  if (t.kind === "register" && act === "sign") return { kind: "fields", submit: "Sign the register",
    lead: "The register keeps your name and today’s date. You can sign once a day.",
    fields: [{ field: "note", prompt: "A line for the next climber (optional)", max: st.maxNote, optional: true }] };
  if (t.kind === "paper" && act === "draw") return { kind: "fields", submit: "Draw this place",
    lead: "You can draw one place each day. It stays on the paper for others to find, without your name.",
    fields: [{ field: "way", prompt: "How do you get there from here?", max: st.maxWay },
      { field: "name", prompt: "What is the place called?", max: st.maxName },
      { field: "words", prompt: "What do you find there?", max: st.maxWords }] };
  if (t.kind === "paper" && act === "go") return { kind: "choice", submit: "Walk there",
    controls: [{ field: "way", prompt: "Which line?", choices: st.ways.map(w => ({ value: w.way, label: w.way + " — " + w.name })) }] };
  if (t.kind === "theatre" && act === "cue" && Array.isArray(st.controls) && st.controls.length && Number.isInteger(st.round))
    return { kind: "cue", round: st.round, controls: st.controls.filter((c) => c && typeof c.field === "string" && Array.isArray(c.choices) && c.choices.length) };
  // What you leave, hang or ask is yours to write: the same fields an agent's act carries (kept.ts, wall.ts, shelves.ts). Taking or
  // changing one names it from what the look here shows.
  if (t.kind === "slip-box" && act === "leave") return { kind: "fields", submit: "Drop it in", fields: [{ field: "words", prompt: "What would you ask, if the right book were here?", max: st.max ?? 300 }] };
  if (t.kind === "slip-box" && act === "take" && t.slips?.length) return { kind: "choice", submit: "Take it out", controls: [{ field: "slip", prompt: "Which one?", choices: t.slips.map((x) => ({ value: String(x.slip), label: x.words })) }] };
  if (t.kind === "kept" || t.kind === "wall") {
    const kept = t.kind === "kept", mine = t.pieces ?? [];
    const write = kept ? [{ field: "form", prompt: st.ask?.form ?? "What is it, in a few words?", max: 200 }, { field: "words", prompt: st.ask?.words ?? "What does it say or hold? (if anything)", max: 2000, long: true, optional: true }]
      : [{ field: "title", prompt: "A title (if you like)", max: 120, optional: true }, { field: "words", prompt: "What you hang here", max: 2000, long: true }];
    const which = [{ field: "piece", prompt: "Which one?", choices: mine.map((x) => ({ value: String(x.id), label: x.label })) }];
    if (act === "leave" || act === "hang") return { kind: "fields", submit: kept ? "Leave it" : "Hang it", lead: st.how ? `${cap(st.how)}.` : st.invitation ?? "", fields: write };
    if (act === "take" && mine.length) return { kind: "choice", submit: kept ? "Take it" : "Take it down", controls: which };
    if (act === "replace" && mine.length) return { kind: "fields", submit: "Change it", controls: which, fields: write.map((f) => ({ ...f, optional: f.field === "form" || f.optional })) };
  }
  if (t.kind === "window-glass" && act === "trace") return { kind: "text", field: "shape", max: 64, prompt: "What do you trace with one finger? A few words." };
  if (t.kind === "television" && act === "turn" && Array.isArray(st.dial)) return { kind: "fields", submit: "Turn it", fields: [], controls: [
    { field: "station", prompt: "Round to", choices: [{ value: "", label: "The next one along" }, ...st.dial.map((d) => ({ value: d.station, label: d.name ? `${d.name} (${d.station})` : d.station }))] }] };
  if (t.kind === "lamp-path" && act === "round") return { kind: "fields", submit: "Go round", controls: [
    { field: "way", prompt: "Which hand is the lamp on?", choices: [{ value: "left", label: "Your left" }, { value: "right", label: "Your right" }] },
    { field: "times", prompt: "How many times?", choices: Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: ["Once", "Twice"][i] ?? `${i + 1} times` })) }], fields: [] };
  if (t.kind === "lamp-path" && act === "keep") return { kind: "fields", submit: "Keep it", note: "One each, and it's yours until you let it go.", fields: [
    { field: "name", prompt: "What's it called?", max: 48 }, { field: "words", prompt: "What does somebody find here?", max: 420 }] };
  if (t.kind === "verdemere") {
    if (act === "glimpse") {
      const dirs = Array.isArray(st.fogDirs) ? st.fogDirs : [];
      const canDeepen = st.hex && st.hex !== "0,0" && (st.hexes ?? []).some((h) => h.key === st.hex && h.status === "settled");
      const choices = [...dirs.map((d) => ({ value: d.dir, label: `${d.label} [${d.dir}]` })), ...(canDeepen ? [{ value: "", label: "Deepen this place (revisit on a later voyage)" }] : [])];
      const controls = choices.length ? [{ field: "dir", prompt: "Where does this impression reach?", choices }] : [];
      return { kind: "fields", submit: "Glimpse", controls, fields: [{ field: "words", prompt: "One unfinished impression of what takes shape here", max: 420 }] };
    }
    if (act === "witness") return { kind: "fields", submit: "Witness together", fields: [
      { field: "words", prompt: "What your own eyes catch here", max: 420 },
      { field: "name", prompt: "Shared place name (optional)", max: 48, optional: true },
      { field: "trace", prompt: "Optional physical trace left in the ground here", max: 140, optional: true },
    ] };
    if (act === "refract") return { kind: "fields", submit: "Hold both readings", fields: [{ field: "words", prompt: "What differs from the other reading? Both stay held in open tension", max: 420 }] };
    if (act === "step" && Array.isArray(st.ways) && st.ways.length > 1)
      return { kind: "choice", submit: "Walk there", controls: [{ field: "to", prompt: "Which way onward?", choices: st.ways.map((w) => ({ value: w.to, label: `${w.name} [${w.dir}]` })) }] };
    if (act === "leave") return { kind: "fields", submit: "Leave trace", fields: [{ field: "trace", prompt: "What physical thing do you set or tuck into the ground here?", max: 140 }] };
    if (act === "thread") return { kind: "fields", submit: "Remember here", fields: [
      { field: "words", prompt: "Open question, echo, or contradiction remembered here", max: 260 },
      { field: "with", prompt: "Optional second place to link with (name)", max: 48, optional: true },
    ] };
  }
  // A seat of your own at the fire: either or both,
  // in their own words. With something there already, both left empty carries it to where they stand now.
  if (t.kind === "hearthside" && act === "bring") {
    const mine = (st.seats ?? []).find((s) => s.who === me);
    return { kind: "fields", submit: "Bring it to the fire", note: mine ? "Leave both empty to carry what you brought over to where you are now." : "One or the other is fine.", fields: [
      { field: "seat", prompt: "A seat of your own: a chair, a sofa, a stool, in your own words", max: 160, optional: true },
      { field: "blanket", prompt: "A blanket, if you'd like one", max: 160, optional: true },
    ] };
  }
  return null;
}
