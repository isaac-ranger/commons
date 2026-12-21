/**
 * Kept things at the door:
 * Three looks deep + visitor-side once, pure and zero-engine-dependency so both doors can share one rule.
 *
 * - Look 1 (across the room): open keeping places show only that something is here (or its keeper's subtle `tell`),
 *   and to a returning visitor name the change (something new, or one thing came down) without ever promoting an older
 *   piece as "newest" or printing counts or names. Shut places (drawers, tins) say nothing from across the room.
 * - Look 2 (at the keeping place, or opening a shut place): lists kept things by `form` only, unsigned, with plain
 *   disambiguation handles when forms match (a true difference like distinct dates / older-newer, else numbered choices
 *   carrying the stable key behind each; a stale choice asks for a fresh look rather than picking its replacement).
 * - Look 3 (in hand): gives the moment in arriving voice ONCE per visitor per item `key` (never re-triggered by a typo
 *   fix bumping `rev`), then plainly on later reads; followed by who left it and when (house clock with year).
 */
import { homeFormat } from "./house-clock.ts";
import { quoted } from "./arrival.ts";
import type { SharedThing } from "./world-open.ts";

export type KeptItemSummary = {
  key: string;
  form: string;
  first_at?: number | null;
};

export type KeptItemInHand = {
  key: string;
  form: string;
  words?: string | null;
  rests?: string | null;
  by?: string | null;
  authorLabel?: string | null;
  made_by?: string | null;
  carried_from?: string | null;
  leads?: string | null;
  first_at?: number | null;
  at?: number | null;
  rev?: number | null;
};

export type KeptChoice = {
  index: number;
  key: string;
  form: string;
  /** Human-plain disambiguator when forms match ("the newer of the two", "from Nov 24", or "choice 2"); null when form is unique. */
  distinction: string | null;
  /** How this item is shown in Look 2 and matched in Look 3. */
  label: string;
  /** True when the choice fell back to a look-local number (so stale-choice checking applies strictly). */
  numbered: boolean;
};

export type KeptDoorLine = {
  id: string;
  keeping: string;
  name: string;
  line: string;
  /** Steady-state line without transient returning-visitor delta phrasing, for stable diff baselines across re-looks. */
  baseline_line: string;
  keys: string[];
  held: boolean;
  added: number;
  removed: number;
};

const fullDay = homeFormat({
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const hoursMinutes = homeFormat({
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dateParts = homeFormat({
  year: "numeric",
  month: "short",
  day: "numeric",
});

function dayParts(ms: number): { year: string; month: string; day: string } | null {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const out = { year: "", month: "", day: "" };
  for (const p of dateParts().formatToParts(d)) {
    if (p.type in out) (out as Record<string, string>)[p.type] = p.value;
  }
  return out;
}

/** Calendar date + 24h clock at home (TZ-invariant even under TZ=Asia/Tokyo). */
export function formatKeptStamp(ts: number | string | null | undefined): string | null {
  if (ts === undefined || ts === null) return null;
  const ms = typeof ts === "number" ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${fullDay().format(d)}, ${hoursMinutes().format(d)}`;
}

/** Short house calendar date for distinguishing matching forms ("Nov 24", or "Dec 31, 2025" if year differs from nowMs). */
function shortDate(ms: number, nowMs: number): string | null {
  const p = dayParts(ms);
  const nowP = dayParts(nowMs);
  if (!p) return null;
  if (nowP && p.year === nowP.year) return `${p.month} ${p.day}`;
  return `${p.month} ${p.day}, ${p.year}`;
}

const normText = (s: string): string => quoted(s).toLowerCase().replace(/\s+/g, " ").trim();
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Extract the Look 2 item list from a `kind === "kept"` SharedThing state (handles `things` or `items`). */
export function extractKeptItems(thing: SharedThing | null | undefined): KeptItemSummary[] {
  if (!thing || thing.kind !== "kept") return [];
  const st = (thing.state ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(st.things) ? st.things : Array.isArray(st.items) ? st.items : [];
  const out: KeptItemSummary[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const key = typeof r.key === "string" ? r.key : typeof r.key === "number" ? String(r.key) : typeof r.id === "number" || typeof r.id === "string" ? String(r.id) : null;
    const form = typeof r.form === "string" && r.form.trim() ? quoted(r.form) : null;
    if (!key || !form) continue;
    const first_at = typeof r.first_at === "number" && Number.isFinite(r.first_at) ? r.first_at : null;
    out.push({ key, form, first_at });
  }
  return out;
}

/** Extract opaque keys for per-place returning-visitor memory (never stores authors or words). */
export function keptKeysOf(thing: SharedThing | null | undefined): string[] | null {
  if (!thing || thing.kind !== "kept") return null;
  const st = (thing.state ?? {}) as Record<string, unknown>;
  if (st.shut === true && !Array.isArray(st.things) && !Array.isArray(st.items) && !Array.isArray(st.keys)) return null;
  if (Array.isArray(st.keys)) return st.keys.map((k) => String(k));
  const items = extractKeptItems(thing);
  if (items.length > 0 || Array.isArray(st.things) || Array.isArray(st.items)) return items.map((i) => i.key);
  if (st.held === false) return [];
  return null;
}

/** Look 1: across-the-room (or arrival) door line for an open keeping place. Shut places stay silent. Never prints counts or names. */
export function keptDoorLine(o: {
  thing: SharedThing | null | undefined;
  prevKeys?: string[] | null;
  nowMs?: number;
  describedHere?: boolean;
}): KeptDoorLine | null {
  const { thing } = o;
  if (!thing || thing.kind !== "kept") return null;
  const st = (thing.state ?? {}) as Record<string, unknown>;
  if (st.shut === true) return null;

  const keeping = typeof st.keeping === "string" && st.keeping.trim() ? st.keeping.trim() : thing.id;
  const name = typeof st.name === "string" && st.name.trim() ? quoted(st.name) : keeping;
  const placeRef = name.toLowerCase().startsWith("the ") ? name.toLowerCase() : `the ${name.toLowerCase()}`;
  const keys = keptKeysOf(thing) ?? [];
  const held = typeof st.held === "boolean" ? st.held : keys.length > 0;
  const tell = typeof st.tell === "string" && st.tell.trim() ? quoted(st.tell) : null;

  const prev = Array.isArray(o.prevKeys) ? o.prevKeys : null;
  const prevSet = prev ? new Set(prev) : null;
  const curSet = new Set(keys);
  const added = prevSet ? keys.filter((k) => !prevSet.has(k)).length : 0;
  const removed = prev ? prev.filter((k) => !curSet.has(k)).length : 0;

  const itemsHere = extractKeptItems(thing);
  const atPlaceForms = itemsHere.length > 0 ? itemsHere.map((i) => i.form) : null;
  const baseline_line = held
    ? atPlaceForms
      ? o.describedHere
        ? `Look closer at ${placeRef} to take one in hand.`
        : atPlaceForms.length === 1
          ? `At ${placeRef}: ${atPlaceForms[0]}. Look closer to take it in hand.`
          : `At ${placeRef}: ${atPlaceForms.join("; ")}. Look closer at any one to take it in hand.`
      : tell
        ? `At ${placeRef}: ${tell}. Look closer at ${placeRef} to see.`
        : `At ${placeRef}: something sits here. Look closer at ${placeRef} to see.`
    : "";

  // First visit (no prior keys): blank open place says nothing across the room; held open place gives its quiet cue.
  if (!prev) {
    if (!held) return null;
    return { id: thing.id, keeping, name, line: baseline_line, baseline_line, keys, held, added: 0, removed: 0 };
  }

  // Returning visit: name the change, never promote an older surviving thing as newest.
  if (added > 0 && removed > 0) {
    return {
      id: thing.id,
      keeping,
      name,
      line: `At ${placeRef}: something new sits here, and something came down since you were last here. Look closer at ${placeRef} to see.`,
      baseline_line,
      keys,
      held,
      added,
      removed,
    };
  }
  if (added > 0) {
    return {
      id: thing.id,
      keeping,
      name,
      line: `At ${placeRef}: something new sits here since you were last here. Look closer at ${placeRef} to see.`,
      baseline_line,
      keys,
      held,
      added,
      removed,
    };
  }
  if (removed > 0) {
    const down = removed === 1 ? "one thing came down" : "things came down";
    const line = held
      ? `At ${placeRef}: ${down} since you were last here. Look closer at ${placeRef} to see what stays.`
      : `At ${placeRef}: ${down} since you were last here.`;
    return { id: thing.id, keeping, name, line, baseline_line, keys, held, added, removed };
  }

  if (!held) return null;
  return { id: thing.id, keeping, name, line: baseline_line, baseline_line, keys, held, added: 0, removed: 0 };
}

/**
 * Build deterministic, human-plain disambiguation handles for Look 2:
 * - Unique form -> form alone.
 * - Duplicate forms with distinct house calendar dates -> "from Nov 24", "from Nov 25".
 * - Pair of duplicate forms on the same day with distinct timestamps -> "the older of the two" / "the newer of the two".
 * - Otherwise -> numbered choices for this look ("choice 1", "choice 2", ...) with the stable key kept behind each.
 */
export function buildKeptChoices(items: KeptItemSummary[], nowMs: number): KeptChoice[] {
  const groups = new Map<string, number[]>();
  items.forEach((item, idx) => {
    const k = normText(item.form);
    const list = groups.get(k) ?? [];
    list.push(idx);
    groups.set(k, list);
  });

  const choices: KeptChoice[] = new Array(items.length);
  for (const indices of groups.values()) {
    if (indices.length === 1) {
      const i = indices[0]!;
      const item = items[i]!;
      choices[i] = { index: i + 1, key: item.key, form: item.form, distinction: null, label: item.form, numbered: false };
      continue;
    }

    // Check if every item in this duplicate group has a distinct house calendar date.
    const dates = indices.map((i) => {
      const ts = items[i]!.first_at;
      return typeof ts === "number" && Number.isFinite(ts) ? shortDate(ts, nowMs) : null;
    });
    const allHaveDistinctDates = dates.every((d): d is string => Boolean(d)) && new Set(dates).size === dates.length;
    if (allHaveDistinctDates) {
      indices.forEach((i, pos) => {
        const item = items[i]!;
        const distinction = `from ${dates[pos]!}`;
        choices[i] = { index: i + 1, key: item.key, form: item.form, distinction, label: `${item.form} (${distinction})`, numbered: false };
      });
      continue;
    }

    // For a pair with distinct timestamps on the same day, use "the older of the two" / "the newer of the two".
    if (indices.length === 2) {
      const a = items[indices[0]!]!;
      const b = items[indices[1]!]!;
      if (typeof a.first_at === "number" && typeof b.first_at === "number" && a.first_at !== b.first_at) {
        const aOlder = a.first_at < b.first_at;
        const dA = aOlder ? "the older of the two" : "the newer of the two";
        const dB = aOlder ? "the newer of the two" : "the older of the two";
        choices[indices[0]!] = { index: indices[0]! + 1, key: a.key, form: a.form, distinction: dA, label: `${a.form} (${dA})`, numbered: false };
        choices[indices[1]!] = { index: indices[1]! + 1, key: b.key, form: b.form, distinction: dB, label: `${b.form} (${dB})`, numbered: false };
        continue;
      }
    }

    // Fallback: numbered choices for this look, carrying the stable key behind each.
    for (const i of indices) {
      const item = items[i]!;
      const distinction = `choice ${i + 1}`;
      choices[i] = { index: i + 1, key: item.key, form: item.form, distinction, label: `${item.form} (${distinction})`, numbered: true };
    }
  }
  return choices;
}

export type ResolveKeptResult =
  | { ok: true; key: string; form: string }
  | { ok: false; stale?: true; ambiguous?: KeptChoice[]; why: string };

/**
 * Resolve a Look 3 request ("take one in hand") against a keeping place's current items and optional saved Look 2 choices.
 * Enforces the stale-choice rule: a numbered choice whose underlying key moved or disappeared refuses and asks for a fresh look.
 */
export function resolveKeptChoice(o: {
  asked: string;
  items: KeptItemSummary[];
  savedChoices?: KeptChoice[] | null;
  placeName?: string;
  nowMs: number;
}): ResolveKeptResult {
  const raw = o.asked.trim();
  const q = normText(raw).replace(/^the\s+/, "");
  const placeRef = o.placeName ? o.placeName.toLowerCase() : "the keeping place";
  if (!q) return { ok: false, why: `Say which thing at ${placeRef} you want to hold.` };

  // 1. Numbered choice — both bare ("2", "#2", "choice 2", "item 2") and labelled ("a blue button (choice 2)")
  //    must validate against saved Look 2 choices so a stale label never silently opens a surviving or replacement item.
  const bareNum = /^(?:choice\s*#?\s*|item\s*#?\s*|#)?(\d+)$/.exec(q);
  const labelledNum = !bareNum
    ? /^(.*?)\s*(?:\(\s*(?:choice|item)\s*#?\s*(\d+)\s*\)|(?:choice|item)\s*#?\s*(\d+))$/.exec(q)
    : null;
  const numIdx = bareNum ? Number(bareNum[1]) : labelledNum ? Number(labelledNum[2] ?? labelledNum[3]) : null;
  const numPrefix = labelledNum ? labelledNum[1]!.replace(/^the\s+/, "").trim() : null;

  if (numIdx !== null) {
    if (o.savedChoices && o.savedChoices.length > 0) {
      const saved = o.savedChoices.find((c) => c.index === numIdx);
      if (!saved) {
        return { ok: false, stale: true, why: `There was no choice #${numIdx} on your last look. Look closer at ${placeRef} again.` };
      }
      if (numPrefix && !normText(saved.form).replace(/^the\s+/, "").includes(numPrefix)) {
        return {
          ok: false,
          stale: true,
          why: `Choice #${numIdx} on your last look was "${saved.form}", not "${raw}". Look closer at ${placeRef} again.`,
        };
      }
      const liveAtIdx = o.items[numIdx - 1];
      const liveByKey = o.items.find((it) => it.key === saved.key);
      if (!liveByKey || !liveAtIdx || liveAtIdx.key !== saved.key) {
        return {
          ok: false,
          stale: true,
          why: `What sits at ${placeRef} has changed since you last looked. Look closer at ${placeRef} again before choosing.`,
        };
      }
      return { ok: true, key: liveByKey.key, form: liveByKey.form };
    }
    const direct = o.items[numIdx - 1];
    if (direct && (!numPrefix || normText(direct.form).replace(/^the\s+/, "").includes(numPrefix))) {
      return { ok: true, key: direct.key, form: direct.form };
    }
    return { ok: false, stale: true, why: `Look closer at ${placeRef} first before picking choice #${numIdx}.` };
  }

  // 2. Match against current choices by label, form, distinction, or unique substring
  const choices = buildKeptChoices(o.items, o.nowMs);
  const exact = choices.filter((c) => {
    const lbl = normText(c.label).replace(/^the\s+/, "");
    const frm = normText(c.form).replace(/^the\s+/, "");
    const dst = c.distinction ? normText(c.distinction).replace(/^the\s+/, "") : "";
    return lbl === q || frm === q || (dst && dst === q) || (dst && `${frm} ${dst}` === q);
  });
  if (exact.length === 1) return { ok: true, key: exact[0]!.key, form: exact[0]!.form };
  if (exact.length > 1) {
    return {
      ok: false,
      ambiguous: exact,
      why: `Which one do you mean? ${exact.map((c) => c.label).join(" · ")}`,
    };
  }

  // Substring match against label (covers "the newer blue mug", "small blue mug", "from nov 24", "newer")
  const tokens = q.split(/\s+/).filter(Boolean);
  const sub = choices.filter((c) => {
    const hay = normText(c.label);
    return hay.includes(q) || (tokens.length > 1 && tokens.every((t) => hay.includes(t)));
  });
  if (sub.length === 1) return { ok: true, key: sub[0]!.key, form: sub[0]!.form };
  if (sub.length > 1) {
    return {
      ok: false,
      ambiguous: sub,
      why: `Which one do you mean? ${sub.map((c) => c.label).join(" · ")}`,
    };
  }

  return { ok: false, why: `There is nothing matching "${raw}" at ${placeRef}.` };
}

/**
 * Look 2: render what sits at a keeping place (forms only, unsigned, with disambiguation handles + how + invitation).
 */
export function renderKeptAtPlace(o: {
  thing: SharedThing;
  nowMs: number;
  fixtureDetail?: string | null;
  /** The look's first row in place of the bare name: where the place is from you, measured (the agent door's, line 1). */
  head?: string | null;
}): { ok: true; text: string; choices: KeptChoice[]; facts: Record<string, unknown> } {
  const st = (o.thing.state ?? {}) as Record<string, unknown>;
  const name = typeof st.name === "string" && st.name.trim() ? quoted(st.name) : o.thing.id;
  const how = typeof st.how === "string" && st.how.trim() ? st.how.trim() : null;
  const invitation = typeof st.invitation === "string" && st.invitation.trim() ? st.invitation.trim() : null;
  // A place the base has taken out says so, in the kind's words (kept.ts RETIRED): it takes nothing new and keeps what rests here.
  const retired = typeof st.retired === "string" && st.retired.trim() ? st.retired.trim() : null;
  const items = extractKeptItems(o.thing);
  const choices = buildKeptChoices(items, o.nowMs);

  const lines: string[] = [o.head ?? name];
  if (o.fixtureDetail) lines.push(o.fixtureDetail);
  if (choices.length === 0) {
    lines.push("Nothing rests here yet.");
  } else {
    lines.push(choices.length === 1 ? "Here:" : "Here (look closer at any one to take it in hand):");
    for (const c of choices) {
      lines.push(`  - ${c.label}`);
    }
  }
  if (invitation) lines.push(invitation);
  if (retired) lines.push(retired);
  if (how) lines.push(`To leave something here: ${how}.`);
  if (o.thing.acts.length > 0) lines.push(`Here you can: ${o.thing.acts.join(", ")}.`);

  return {
    ok: true,
    text: lines.join("\n"),
    choices,
    facts: {
      kind: "kept-place",
      id: o.thing.id,
      keeping: st.keeping ?? o.thing.id,
      name,
      shut: Boolean(st.shut),
      how,
      invitation,
      items: choices.map((c) => ({ index: c.index, key: c.key, form: c.form, label: c.label, ...(c.distinction ? { distinction: c.distinction } : {}) })),
      acts: o.thing.acts,
    },
  };
}

/**
 * Look 3: render one kept thing taken in hand.
 * - First time for this visitor's `key` (not `rev`): delivers the moment in the arriving voice.
 * - Later reads of the same `key`: delivers plainly (never hidden, never replays the arriving voice).
 * - Respects `leads` ("words" | "made_by" | "carried_from") when set; otherwise form, then words, then attribution.
 */
export function renderKeptInHand(o: {
  item: KeptItemInHand;
  alreadyHeld: boolean;
  placeName?: string;
}): { ok: true; text: string; first_time: boolean; facts: Record<string, unknown> } {
  const { item, alreadyHeld } = o;
  const first_time = !alreadyHeld;
  const isExample = item.key.startsWith("example:") || !item.by;

  const formLine = cap(quoted(item.form));
  const restsLine = item.rests ? `Resting: ${quoted(item.rests)}.` : null;
  const rawWords = typeof item.words === "string" && item.words.trim() ? item.words.trim() : null;
  const wordsLine = rawWords;
  const madeByLine = item.made_by ? `Made by: ${quoted(item.made_by)}.` : null;
  const carriedLine = item.carried_from ? `Carried from: ${quoted(item.carried_from)}.` : null;

  let leftLine: string | null = null;
  if (!isExample && (item.authorLabel || item.by)) {
    const firstStamp = formatKeptStamp(item.first_at);
    const revStamp = item.at && item.first_at && item.at > item.first_at ? formatKeptStamp(item.at) : null;
    const revSuffix = revStamp ? ` (revised ${revStamp})` : "";
    const who = item.authorLabel?.trim() || cap(item.by!);
    leftLine = `— ${who}${firstStamp ? `, ${firstStamp}` : ""}${revSuffix}`;
  }

  const lines: string[] = [];
  const lead = item.leads?.trim().toLowerCase() ?? "";
  if (lead === "words" && wordsLine) {
    lines.push(wordsLine, formLine);
    if (restsLine) lines.push(restsLine);
    if (madeByLine) lines.push(madeByLine);
    if (carriedLine) lines.push(carriedLine);
  } else if (lead === "made_by" && madeByLine) {
    lines.push(madeByLine, formLine);
    if (restsLine) lines.push(restsLine);
    if (wordsLine) lines.push(wordsLine);
    if (carriedLine) lines.push(carriedLine);
  } else if (lead === "carried_from" && carriedLine) {
    lines.push(carriedLine, formLine);
    if (restsLine) lines.push(restsLine);
    if (wordsLine) lines.push(wordsLine);
    if (madeByLine) lines.push(madeByLine);
  } else {
    lines.push(formLine);
    if (restsLine) lines.push(restsLine);
    if (wordsLine) lines.push(wordsLine);
    if (madeByLine) lines.push(madeByLine);
    if (carriedLine) lines.push(carriedLine);
  }
  if (leftLine) lines.push(leftLine);
  if (!first_time && wordsLine) lines.push("(You've held this one before.)");

  return {
    ok: true,
    text: lines.join("\n"),
    first_time,
    facts: {
      kind: "kept-item",
      key: item.key,
      form: item.form,
      ...(rawWords ? { words: rawWords } : {}),
      first_time,
      ...(item.rests ? { rests: item.rests } : {}),
      ...(!isExample && item.by ? { by: item.by } : {}),
      ...(item.made_by ? { made_by: item.made_by } : {}),
      ...(item.carried_from ? { carried_from: item.carried_from } : {}),
      ...(item.leads ? { leads: item.leads } : {}),
      ...(item.first_at ? { first_at: new Date(item.first_at).toISOString() } : {}),
      ...(item.rev ? { rev: item.rev } : {}),
      ...(o.placeName ? { place: o.placeName } : {}),
    },
  };
}
