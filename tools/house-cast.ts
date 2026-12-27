#!/usr/bin/env bun
/**
 * Who lives in a house made by ./house, and their keys. ./house (tools/house.ts) uses it; a person never needs to.
 *
 *   bun tools/house-cast.ts cast "Your Name" ["Agent Name"]   the first cast, as the starter reads it (COMMONS_SANDBOX_CAST):
 *                                                             the person, the agent if named, and twelve places for visitors
 *   bun tools/house-cast.ts add DIR "Name" person|agent       one more member: their own key, nobody else's touched; prints the id
 *   bun tools/house-cast.ts find DIR "name"                   "id kind Display" for a name as typed, or exit 1
 *   bun tools/house-cast.ts people DIR                        "id kind Display", one line each, visitors left out
 *   bun tools/house-cast.ts keys DIR                          write DIR/keys/<id> for each agent that has none (0600, in a 0700 folder)
 *
 * A name is taken as typed for what the house shows. Its id (what the house files key it by) is made from it: lower case, letters
 * and digits, joined by hyphens; a name with no such letters gets "resident-<n>". DIR is the house's folder (~/commons-house), the
 * same as the starter's --dir (tools/house.ts trial): its world/ holds tokens.json (0600), principals.json, house.json and homes.json, which
 * the starter writes on the first start and this file only ever adds to.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const fail = (msg: string, code = 2): never => { console.error(`house: ${msg}`); process.exit(code); };
const VISITOR = /^visitor-[0-9]+$/;

/** What the house shows: the name as typed, trimmed, without the two characters the cast's own format uses (":" and ","). */
export const displayOf = (typed: string) => typed.replace(/[:,]/g, " ").replace(/\s+/g, " ").trim();

/** The id a name is kept under. */
export function idOf(typed: string, taken: Set<string>, fallback: string): string {
  let id = typed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!/^[a-z]/.test(id)) id = id ? `${fallback}-${id}` : fallback;
  if (VISITOR.test(id)) id = `${id}-resident`;
  let out = id, n = 2;
  while (taken.has(out)) out = `${id}-${n++}`;
  return out;
}

const readJson = (p: string) => {
  try { return JSON.parse(readFileSync(p, "utf8")); }
  catch (e) { if (e instanceof SyntaxError) fail(`${p} can't be read as JSON (${e.message}). If it was edited by hand, look there for a missing comma, quote or bracket.`); throw e; }
};
/** Written whole beside itself, then moved into place, keeping the file's mode: a house never reads half a list. */
function writeJson(p: string, value: unknown) {
  const mode = existsSync(p) ? statSync(p).mode & 0o777 : 0o644;
  const tmp = `${p}.new-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, p.endsWith("tokens.json") ? 2 : 1), { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, p);
}

function state(dir: string) {
  const w = join(dir, "world");
  const files = { tokens: join(w, "tokens.json"), principals: join(w, "principals.json"), house: join(w, "house.json"), homes: join(w, "homes.json") };
  for (const f of Object.values(files)) if (!existsSync(f)) fail(`${dir} has no house in it yet (no ${f}). Start one with ./house.`);
  return { files, tokens: readJson(files.tokens) as Record<string, string>, principals: readJson(files.principals), house: readJson(files.house), homes: readJson(files.homes) };
}

const members = (s: ReturnType<typeof state>) =>
  (s.principals.principals as { name: string; kind: string; display_name: string }[]).filter((p) => !VISITOR.test(p.name) && p.kind !== "service");

export type Member = { id: string; kind: string; display: string };
const asMember = (m: { name: string; kind: string; display_name: string }): Member => ({ id: m.name, kind: m.kind, display: m.display_name });

/** The first cast, as the starter reads it (COMMONS_SANDBOX_CAST): the person, the agent if named, and twelve places for visitors. */
export function castLine(person: string, agent?: string): string {
  if (!person || !displayOf(person)) fail("a house needs its person's name.");
  const taken = new Set<string>();
  const pid = idOf(person, taken, "resident"); taken.add(pid);
  const parts = [`${pid}:${displayOf(person)}:human:commons/porch`];
  if (agent && displayOf(agent)) { const aid = idOf(agent, taken, "agent"); taken.add(aid); parts.push(`${aid}:${displayOf(agent)}:agent:commons/middle`); }
  for (let n = 1; n <= 12; n++) parts.push(`visitor-${n}:A visitor:human`);
  return parts.join(",");
}

/** One more member: their own key, nobody else's touched. Returns the id. */
export function addMember(dir: string, typed: string, kindWord: string): string {
  if (!dir || !typed || !displayOf(typed) || !["person", "agent"].includes(kindWord ?? "")) fail("add wants: DIR \"Name\" person|agent");
  const s = state(dir);
  const shown = displayOf(typed);
  const already = members(s).find((m) => m.display_name.toLowerCase() === shown.toLowerCase() || m.name === shown.toLowerCase());
  if (already) fail(`${shown} already lives here. A fresh sign-in link: ${process.platform === "win32" ? ".\\house" : "./house"} link ${already.name}`);
  const kind = kindWord === "agent" ? "agent" : "human";
  const id = idOf(typed, new Set(Object.keys(s.tokens)), kind === "agent" ? "agent" : "resident");
  // Their own key, and only theirs: every other line in every file stays as it was.
  const token = crypto.randomUUID() + crypto.randomUUID();
  const sha = new Bun.CryptoHasher("sha256").update(token).digest("hex");
  s.tokens[id] = token;
  s.principals.principals.push({ id: `${kind}:${id}`, name: id, display_name: shown, kind, token_sha256: sha });
  const hh = (s.house.household ??= {});
  if (kind === "agent") {
    hh.siblings = [...(hh.siblings ?? []), id];
    s.homes.homes = { ...(s.homes.homes ?? {}), [id]: "commons/middle" };
  } else {
    hh.humans = [...(hh.humans ?? []), id];
    hh.approvers = { resources: [...(hh.approvers?.resources ?? []), id], irreversible: [...(hh.approvers?.irreversible ?? []), id] };
    s.homes.arrive = { ...(s.homes.arrive ?? {}), [id]: "commons/porch" };
  }
  // The key first, so a house that stops between two writes never names someone who has no key.
  writeJson(s.files.tokens, s.tokens);
  writeJson(s.files.principals, s.principals);
  writeJson(s.files.homes, s.homes);
  writeJson(s.files.house, s.house);
  return id;
}

/**
 * Who a name as typed means. Exact before loose, so a near spelling never takes someone else's place ("Rémy" is Rémy even when
 * Remy came first): the id exactly, then the name as shown (any case), then the id any case. Only after those, the looser ways,
 * and only when they point at one resident: the name with its accents and marks taken off, then a first name alone ("sam" for
 * Sam Rivera). `several` is everyone a loose way pointed at when it pointed at more than one.
 */
export function lookup(dir: string, typed: string): { one: Member | null; several: Member[] } {
  if (!dir || !typed) fail("find wants: DIR \"name\"");
  const all = members(state(dir));
  const shown = displayOf(typed).toLowerCase(), bare = typed.trim();
  for (const exact of [(p: (typeof all)[number]) => p.name === bare, (p: (typeof all)[number]) => p.display_name.toLowerCase() === shown, (p: (typeof all)[number]) => p.name === bare.toLowerCase()]) {
    const m = all.find(exact); if (m) return { one: asMember(m), several: [] };
  }
  // The loose spelling keeps letters and digits of any script and drops only accents and marks; with nothing left it matches
  // nobody (an id's own fallback, "resident", would make every name in another script one name).
  const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join("-");
  const loose = fold(typed);
  for (const near of [loose ? all.filter((p) => fold(p.display_name) === loose) : [], all.filter((p) => p.display_name.toLowerCase().split(" ")[0] === shown)]) {
    if (near.length === 1) return { one: asMember(near[0]!), several: [] };
    if (near.length > 1) return { one: null, several: near.map(asMember) };
  }
  return { one: null, several: [] };
}

/** The member a name as typed means, or null (lookup above). */
export const findMember = (dir: string, typed: string): Member | null => lookup(dir, typed).one;

/** Everyone who lives here, visitors left out. */
export function peopleOf(dir: string): Member[] {
  if (!dir) fail("people wants: DIR");
  return members(state(dir)).map(asMember);
}

/** DIR/keys/<id> for each agent that has none (0600, in a 0700 folder). */
export function writeKeys(dir: string) {
  if (!dir) fail("keys wants: DIR");
  const s = state(dir), keys = join(dir, "keys");
  mkdirSync(keys, { recursive: true, mode: 0o700 }); chmodSync(keys, 0o700);
  for (const m of members(s)) {
    const f = join(keys, m.name);
    if (m.kind !== "agent" || existsSync(f)) continue;
    writeFileSync(f, s.tokens[m.name] + "\n", { mode: 0o600 }); chmodSync(f, 0o600);
  }
}

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  const line = (m: Member) => `${m.id} ${m.kind} ${m.display}`;
  switch (cmd) {
    case "cast": console.log(castLine(args[0]!, args[1])); break;
    case "add": console.log(addMember(args[0]!, args[1]!, args[2]!)); break;
    case "find": { const m = findMember(args[0]!, args[1]!); if (!m) process.exit(1); console.log(line(m)); break; }
    case "people": for (const m of peopleOf(args[0]!)) console.log(line(m)); break;
    case "keys": writeKeys(args[0]!); break;
    default: fail("house-cast: cast | add | find | people | keys");
  }
}
