/**
 * The season check (seasons piece 3). DESIGN.md: "plain words that name a season are a fault, whatever season
 * it is". Plain words are what a walker is shown in every season: a place's `name` and `words`, a fixture's `name` and `detail`
 * (arrival.ts and tools/visit.ts read these; a walk file's `about` is the author's note and no walker is shown it). Words in a
 * `seasons` version are that season's and never read here. A fixture with an `only_in` list is there only in those steps; its
 * words are its owner's claim for them, read at their Seen, not by the list.
 *
 * The list (godot/data/season-words.json `words`) finds candidates by whole word, any case. It misses what only implies a
 * season (a red maple leaf, October light), so it is written down and grown, not trusted whole. An acquittal clears one
 * candidate that is true all year (a spring of water, a box labelled HALLOWEEN, a painting of autumn woods), keyed to its exact
 * sentence: edit the sentence and the review comes back. `waiting` is what is still to move, each line its room owner's; the
 * house's run must equal it exactly (interaction/test/season-check.test.ts), so a new fault and a moved one both show.
 *
 * `bun interaction/season-check.ts` prints the faults by owner.
 */
import { baseHouse } from "./base-house.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keepersOf } from "./keepers.ts";

export type Fault = { file: string; owner: string; at: string; word: string; sentence: string };
export type Acquittal = { file: string; at: string; word: string; sentence: string; why: string; by: string };
export type Waiting = { file: string; at: string; word: string; owner: string };
export type Ledger = { words: string[]; acquitted: Acquittal[]; waiting: Waiting[] };

/** The sentence a match sits in: split after . ! ? and a space, so a name with no full stop is its own sentence. */
function sentenceAt(text: string, index: number): string {
  let start = 0;
  for (const m of text.matchAll(/[.!?]["')\]]*\s+/g)) {
    const end = (m.index ?? 0) + m[0].length;
    if (end > index) return text.slice(start, m.index! + m[0].trimEnd().length).trim();
    start = end;
  }
  return text.slice(start).trim();
}

export function seasonFaults(walkDir: string, ledger: Ledger): Fault[] {
  const list = new RegExp(`\\b(?:${ledger.words.join("|")})\\b`, "gi");
  const cleared = new Set(ledger.acquitted.map((a) => `${a.file}\u0000${a.at}\u0000${a.word.toLowerCase()}\u0000${a.sentence}`));
  const files = readdirSync(walkDir).filter((f) => f.endsWith(".json")).sort();
  const read = (f: string) => JSON.parse(readFileSync(join(walkDir, f), "utf8"));
  const owners = new Map<string, string>();
  for (const f of files) if (!f.endsWith(".fixtures.json")) {
    const w = read(f);
    if (typeof w.room === "string") { const k = keepersOf(w.room, { walks: walkDir }); if (k.length) owners.set(w.room, k.join(", ")); }
  }
  const faults: Fault[] = [];
  for (const file of files) {
    const w = read(file);
    const owner = owners.get(w.room) ?? ""; // its keepers, by the household (interaction/keepers.ts)
    const look = (at: string, text: unknown) => {
      if (typeof text !== "string") return;
      for (const m of text.matchAll(list)) {
        const sentence = sentenceAt(text, m.index!);
        if (cleared.has(`${file}\u0000${at}\u0000${m[0].toLowerCase()}\u0000${sentence}`)) continue;
        faults.push({ file, owner, at, word: m[0], sentence });
      }
    };
    if (w.places && typeof w.places === "object" && !Array.isArray(w.places))
      for (const [id, p] of Object.entries<any>(w.places)) { look(`places.${id}.name`, p?.name); look(`places.${id}.words`, p?.words); }
    if (Array.isArray(w.fixtures))
      for (const fx of w.fixtures) {
        if (!fx || Array.isArray(fx.only_in)) continue;
        look(`fixtures.${fx.id}.name`, fx.name); look(`fixtures.${fx.id}.detail`, fx.detail);
      }
  }
  return faults;
}

if (import.meta.main) {
  const house = baseHouse();
  const faults = seasonFaults(house.walks, JSON.parse(readFileSync(house.seasonWords, "utf8")));
  const by = new Map<string, Fault[]>();
  for (const f of faults) by.set(f.owner || "(no owner)", [...(by.get(f.owner || "(no owner)") ?? []), f]);
  for (const [owner, fs] of [...by].sort()) {
    console.log(`${owner}: ${fs.length}`);
    for (const f of fs) console.log(`  ${f.file} ${f.at} [${f.word}] ${f.sentence}`);
  }
  console.log(`${faults.length} plain word${faults.length === 1 ? "" : "s"} naming a season`);
}
