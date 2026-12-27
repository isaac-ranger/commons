/**
 * Household second bodies / mind-forms:
 * Data-driven, household-agnostic rules for the agent side. No household names or sentences live here:
 * every second figure comes from the household's `avatars/bodies.json` (found beside COMMONS_HOUSE, via
 * COMMONS_HOUSEHOLD_AVATARS, or held while a world is open), overlaid on the base kit's
 * `home/web/built/avatars/bodies.json`.
 *
 * Visibility matches `home/web/built/bodies.js` (`byTurns`) and `home/web/built/life.js` (`restOf`):
 * - `kind: "circles"` (or `when: "always"`): visible everywhere (rooms, halls, stairs, standing or seated).
 * - `when: "seated"`: visible when awake in an available seat slot (`posture: "sit"` + `seats` in the walk file,
 *   assigned in alphabetical name order), or stopped in a room listed in `atHome` (never in transit/passages).
 * - any other second figure (`kind: "shape"` without `when: "seated"`): visible whenever stopped outside passage spots
 *   (`halls`, `stairs`, or `commons/gallery*`).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { homeShapeOf, passingThrough } from "../home/web/shared/figure-pick.js";
import { householdFileBeside } from "./household-files.ts";
import { readWalk, type WalkOpts } from "./walks.ts";

export type MindFormWhen = "always" | "seated" | "stopped";

export type MindForm = {
  readonly id: string;
  readonly owner: string;
  readonly kind: string;
  readonly when: MindFormWhen;
  readonly atHome: readonly string[];
  readonly homeShape?: { short: string; noun: string; look: string | null };
  /** Tag phrase with leading "as ", e.g. "as a caustic" -> "Ellis (as a caustic)". */
  readonly short: string;
  /** Noun phrase without leading "as ", e.g. "a caustic" -> "Ellis shifted into a caustic." */
  readonly noun: string;
  /** One-sentence description shown on a standing look, if supplied in bodies.json. */
  readonly look: string | null;
};

/** Compact wire shape carried on world responses so downstream readers need not re-read bodies.json. */
export type VisibleForm = {
  id: string;
  short: string;
  noun: string;
  look?: string;
};

export type AvatarCatalog = {
  readonly generic: readonly string[];
  readonly personalFigures: ReadonlySet<string>;
  readonly nonSitters: ReadonlySet<string>;
  readonly mindForms: Readonly<Record<string, MindForm>>;
  readonly byOwner: Readonly<Record<string, MindForm>>;
  /** The small sound a body makes, by figure id, in its owner's words (`sound` in bodies.json): what you hear of someone you can't see (interaction/sounds.ts). */
  readonly sounds: Readonly<Record<string, string>>;
};

const BASE_BODIES = join(import.meta.dir, "..", "home", "web", "built", "avatars", "bodies.json");
const BASE_PLACE_NAMES = join(import.meta.dir, "..", "base", "place-names.json");
const CHECKOUT_HOUSEHOLD_BODIES = join(import.meta.dir, "..", "home", "web", "built", "avatars", "household", "bodies.json");

let placeNamesCache: Record<string, string> | null = null;
function placeLabel(room: string): string {
  if (!placeNamesCache) {
    try {
      const parsed = JSON.parse(readFileSync(BASE_PLACE_NAMES, "utf8")) as { names?: Record<string, string> };
      placeNamesCache = parsed?.names && typeof parsed.names === "object" ? parsed.names : {};
    } catch {
      placeNamesCache = {};
    }
  }
  return placeNamesCache[room] ?? room;
}

const WALKING_ALIASES = new Set(["walking", "walk", "body", "default", "null"]);
const MIND_ALIASES = new Set(["mind", "form", "concept"]);

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

// Held household avatars file for the active world (mirrors holdHouseholdSeats in engine/src/world/kinds/seat.ts).
const HELD = Symbol.for("commons.world.household-avatars");
const heldNow = (): string | null | undefined => (globalThis as any)[HELD] as string | null | undefined;
export function holdHouseholdAvatars(file: string | null): () => void {
  (globalThis as any)[HELD] = file;
  return () => { if ((globalThis as any)[HELD] === file) delete (globalThis as any)[HELD]; };
}

export function householdAvatarsFile(env: Record<string, string | undefined> = process.env): string | null {
  const held = env === process.env ? heldNow() : undefined;
  if (held !== undefined) return held;
  const direct = env.COMMONS_HOUSEHOLD_AVATARS?.trim();
  if (direct) return existsSync(direct) ? direct : null;
  const beside = householdFileBeside("avatars/bodies.json", env.COMMONS_HOUSE ?? null, env);
  if (beside) return beside;
  return existsSync(CHECKOUT_HOUSEHOLD_BODIES) ? CHECKOUT_HOUSEHOLD_BODIES : null;
}

const stampOf = (f: string | null): string => {
  if (!f) return "-";
  try { const s = statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "missing"; }
};

type RawBodies = { generic?: unknown; figures?: Record<string, Record<string, unknown>> };
const readBodies = (f: string | null): RawBodies | null => {
  if (!f || !existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, "utf8")) as RawBodies; } catch { return null; }
};

const catalogCache = new Map<string, { stamp: string; value: AvatarCatalog }>();

export function loadAvatarCatalog(opts?: { baseFile?: string; householdFile?: string | null }): AvatarCatalog {
  const baseFile = opts?.baseFile ?? BASE_BODIES;
  const householdFile = opts && "householdFile" in opts ? (opts.householdFile ?? null) : householdAvatarsFile();
  const key = `${baseFile}\n${householdFile ?? ""}`;
  const stamp = `${stampOf(baseFile)}|${stampOf(householdFile)}`;
  const hit = catalogCache.get(key);
  if (hit?.stamp === stamp) return hit.value;

  const base = readBodies(baseFile);
  const ours = readBodies(householdFile);
  const figures: Record<string, Record<string, unknown>> = {};
  for (const src of [base, ours]) {
    if (!src?.figures || typeof src.figures !== "object") continue;
    for (const [id, rec] of Object.entries(src.figures)) {
      if (rec && typeof rec === "object") figures[id] = rec;
    }
  }

  const rawGeneric = Array.isArray(ours?.generic) ? ours.generic : Array.isArray(base?.generic) ? base.generic : [];
  const genericSet = new Set<string>();
  const generic: string[] = [];
  for (const id of rawGeneric) {
    if (typeof id === "string" && Object.hasOwn(figures, id) && !genericSet.has(id)) {
      genericSet.add(id);
      generic.push(id);
    }
  }

  const mindForms: Record<string, MindForm> = {};
  const byOwner: Record<string, MindForm> = {};
  const personalFigures = new Set<string>();
  const nonSitters = new Set<string>();
  const sounds: Record<string, string> = {};

  for (const [id, rec] of Object.entries(figures)) {
    if (typeof rec.sound === "string" && rec.sound.trim()) sounds[id] = rec.sound.trim();
    const owner = typeof rec.of === "string" && rec.of.trim() ? rec.of.trim() : null;
    if (owner) {
      const kind = typeof rec.kind === "string" && rec.kind.trim() ? rec.kind.trim() : "shape";
      const when: MindFormWhen =
        rec.when === "seated" ? "seated"
        : (rec.when === "always" || kind === "circles") ? "always"
        : "stopped";
      const atHome = Array.isArray(rec.atHome) ? rec.atHome.filter((r): r is string => typeof r === "string" && !!r.trim()) : [];
      const rawAs = typeof rec.as === "string" && rec.as.trim()
        ? rec.as.trim()
        : (typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : id);
      const noun = rawAs.startsWith("as ") ? rawAs.slice(3).trim() : rawAs;
      const short = rawAs.startsWith("as ") ? rawAs : `as ${rawAs}`;
      const look = typeof rec.look === "string" && rec.look.trim() ? rec.look.trim() : null;
      const home = homeShapeOf(rec);
      const homeNoun = home?.as.replace(/^as /, "");
      const form: MindForm = { id, owner, kind, when, atHome, short, noun, look,
        ...(home && homeNoun ? { homeShape: { short: `as ${homeNoun}`, noun: homeNoun, look: home.look } } : {}) };
      mindForms[id] = form;
      if (!Object.hasOwn(byOwner, owner)) byOwner[owner] = form;
    } else if (!genericSet.has(id)) {
      personalFigures.add(id);
    }
    // Mirror bodies.js canSit: procedural bodies (and skeletal bodies with no sit clip) do not claim chair slots.
    const kind = typeof rec.kind === "string" ? rec.kind : "";
    const clips = rec.clips && typeof rec.clips === "object" ? (rec.clips as Record<string, unknown>) : null;
    if (kind === "procedural" || (kind === "skeletal" && (!clips || !clips.sit))) {
      nonSitters.add(id);
    }
  }

  const value: AvatarCatalog = { generic, personalFigures, nonSitters, mindForms, byOwner, sounds };
  catalogCache.set(key, { stamp, value });
  return value;
}

export function mindFormById(id: string | null | undefined, catalog?: AvatarCatalog): MindForm | null {
  if (typeof id !== "string" || !id) return null;
  const cat = catalog ?? loadAvatarCatalog();
  return Object.hasOwn(cat.mindForms, id) ? cat.mindForms[id]! : null;
}

export function mindFormOfOwner(actor: string | null | undefined, catalog?: AvatarCatalog): MindForm | null {
  if (typeof actor !== "string" || !actor) return null;
  const cat = catalog ?? loadAvatarCatalog();
  return Object.hasOwn(cat.byOwner, actor) ? cat.byOwner[actor]! : null;
}

/** Passage spots where a settled-only shape keeps its walking body: halls, stairs, and Commons transit galleries. */
export function isPassageSpot(room: string | null | undefined, place?: string | null): boolean {
  return passingThrough(room, place);   // one rule with the page's picture
}

/** Whether a player wearing `avatar` (or their own default body `name` when null) can claim a seat slot, matching bodies.js `canSit`. */
export function figureCanSit(name: string, avatar: string | null | undefined, catalog?: AvatarCatalog): boolean {
  const cat = catalog ?? loadAvatarCatalog();
  const figId = avatar && typeof avatar === "string" ? avatar : name;
  return !cat.nonSitters.has(figId);
}

/** Whether `actor` currently holds a seat at `(room, place)`, matching `home/web/built/life.js` (`restOf` + alphabetical name order over all sitters at the spot, sleepers included). */
export function isSeatedAtSpot(
  walks: string,
  room: string,
  place: string,
  actor: string,
  sittersAtSpot: readonly string[],
  walkOpts?: WalkOpts,
): boolean {
  let pl: { posture?: unknown; seats?: unknown } | undefined;
  try { pl = readWalk(walks, room, walkOpts)?.places?.[place] as { posture?: unknown; seats?: unknown } | undefined; }
  catch { return false; }
  if (!pl || pl.posture !== "sit" || !Array.isArray(pl.seats) || pl.seats.length === 0) return false;
  const ordered = [...new Set(sittersAtSpot)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const idx = ordered.indexOf(actor);
  return idx >= 0 && idx < pl.seats.length;
}

/** Validate and normalize an avatar choice for `actor` against the loaded catalog and known household players. */
export function validateAvatarChoice(
  actor: string,
  raw: unknown,
  knownPlayers: ReadonlySet<string>,
  catalog?: AvatarCatalog,
): { ok: true; avatar: string | null } | { ok: false; why: string } {
  if (raw === null || raw === "") return { ok: true, avatar: null };
  if (typeof raw !== "string") {
    return { ok: false, why: 'say which avatar id (lowercase letters, digits, hyphens, underscores), "mind", or "walking"/null to reset' };
  }
  const cat = catalog ?? loadAvatarCatalog();
  const trimmed = raw.trim();
  if (!trimmed || WALKING_ALIASES.has(trimmed)) return { ok: true, avatar: null };
  if (MIND_ALIASES.has(trimmed)) {
    const own = mindFormOfOwner(actor, cat);
    if (!own) return { ok: false, why: 'you don\'t have a mind-form in this house; pick a shared avatar or "walking"/null for your walking body' };
    return { ok: true, avatar: own.id };
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(trimmed)) {
    return { ok: false, why: 'say which avatar id (lowercase letters, digits, hyphens, underscores), "mind", or "walking"/null to reset' };
  }
  const form = mindFormById(trimmed, cat);
  if (form) {
    if (form.owner !== actor) {
      return { ok: false, why: `that form belongs to ${cap(form.owner)}; you can wear your own form or your walking body` };
    }
    return { ok: true, avatar: form.id };
  }
  if (knownPlayers.has(trimmed) || cat.personalFigures.has(trimmed)) {
    return { ok: false, why: "that figure belongs to a person in the house; pick one of the shared avatars" };
  }
  if (cat.generic.includes(trimmed)) {
    return { ok: true, avatar: trimmed };
  }
  const own = mindFormOfOwner(actor, cat);
  const hint = own
    ? `use your mind-form ("${own.id}" or "mind"), a shared avatar, or "walking"/null`
    : 'pick one of the shared avatars or "walking"/null';
  return { ok: false, why: `unknown avatar "${trimmed}"; ${hint}` };
}

export type VisibilityContext = {
  room?: string | null;
  place?: string | null;
  seated?: boolean;
  asleep?: boolean;
  inTransit?: boolean;
};

/** Whether `avatar` resolves to a currently visible mind-form under `ctx` (matching `bodies.js` `byTurns`). */
export function visibleMindForm(
  avatar: string | null | undefined,
  ctx: VisibilityContext,
  catalog?: AvatarCatalog,
): MindForm | null {
  const form = mindFormById(avatar, catalog);
  if (!form) return null;
  if (form.when === "always") return form;
  if (ctx.inTransit) return null;
  if (form.when === "seated") {
    if (isPassageSpot(ctx.room, ctx.place)) return null;
    if (ctx.room && form.atHome.includes(ctx.room)) return form.homeShape ? { ...form, ...form.homeShape } : form;
    if (ctx.seated === true && !ctx.asleep) return form;
    return null;
  }
  // when === "stopped"
  if (isPassageSpot(ctx.room, ctx.place)) return null;
  return form;
}

export function toVisibleForm(form: MindForm | null): VisibleForm | undefined {
  if (!form) return undefined;
  return { id: form.id, short: form.short, noun: form.noun, ...(form.look ? { look: form.look } : {}) };
}

/** Format a companion's name using a pre-computed VisibleForm (preferred) or fallback catalog lookup. */
export function companionLabelWithForm(
  displayName: string,
  formOrAvatar: VisibleForm | string | null | undefined,
  ctx?: VisibilityContext,
): string {
  if (formOrAvatar && typeof formOrAvatar === "object") {
    return `${displayName} (${formOrAvatar.short})`;
  }
  const form = typeof formOrAvatar === "string" && ctx ? visibleMindForm(formOrAvatar, ctx) : null;
  return form ? `${displayName} (${form.short})` : displayName;
}

/** Room-bell line for an `avatar` world event (reads stamped wire metadata first so no split-brain with catalog). */
export function avatarShiftLine(whoDisplay: string, w: Record<string, unknown>): string {
  const avatar = w.avatar;
  const noun = typeof w.form_noun === "string" && w.form_noun ? w.form_noun : null;
  const short = typeof w.form_short === "string" && w.form_short ? w.form_short : null;
  const prevNoun = typeof w.prev_form_noun === "string" && w.prev_form_noun ? w.prev_form_noun : null;
  const showingNow = w.showing_now;
  const prevShowing = w.prev_showing;
  const when = w.form_when;
  const atHome = Array.isArray(w.form_at_home) ? (w.form_at_home as unknown[]).filter((r): r is string => typeof r === "string" && !!r) : [];

  if (typeof avatar === "string" && noun) {
    if (showingNow === false) {
      if (when === "seated") {
        const homeHint = atHome.length ? ` or ${typeof w.form_home_short === "string" ? w.form_home_short + " " : ""}in ${atHome.map(placeLabel).join("/")}` : "";
        return `${whoDisplay} chose to appear ${short ?? `as ${noun}`} when seated${homeHint}.`;
      }
      return `${whoDisplay} chose to appear ${short ?? `as ${noun}`} when settled.`;
    }
    return `${whoDisplay} shifted into ${noun}.`;
  }
  if ((avatar === null || avatar === undefined) && prevNoun) {
    if (prevShowing === false) {
      return `${whoDisplay} will stay in walking form.`;
    }
    return `${whoDisplay} is back in walking form.`;
  }
  return `${whoDisplay} changed how they look.`;
}

/** Plain confirmation line for an actor after switching or inspecting their own form. */
export function selfAvatarSummary(
  actor: string,
  avatar: string | null | undefined,
  opts?: {
    room?: string | null;
    place?: string | null;
    seated?: boolean;
    asleep?: boolean;
    inTransit?: boolean;
    form?: MindForm | null;
    visible?: VisibleForm | null;
    ownForm?: MindForm | null;
  },
): string {
  const cat = (!opts || (opts.form === undefined && opts.ownForm === undefined)) ? loadAvatarCatalog() : undefined;
  const form = opts?.form !== undefined ? opts.form : mindFormById(avatar, cat);
  const own = opts?.ownForm !== undefined ? opts.ownForm : mindFormOfOwner(actor, cat);
  if (form) {
    const showing = opts?.visible !== undefined
      ? opts.visible
      : visibleMindForm(form.id, {
          room: opts?.room,
          place: opts?.place,
          seated: opts?.seated,
          asleep: opts?.asleep,
          inTransit: opts?.inTransit,
        }, cat);
    if (showing) {
      return `You are wearing your mind-form: ${cap(actor)} (${showing.short}).`;
    }
    if (form.when === "seated") {
      if (form.homeShape) return `You're in your walking body here. You'll appear ${form.short} when seated and ${form.homeShape.short} at rest in ${form.atHome.map(placeLabel).join("/")}.`;
      const homeHint = form.atHome.length ? ` or in ${form.atHome.map(placeLabel).join("/")}` : "";
      return `Your room form is ${form.id} (${form.short}); you're in your walking body here and will shift when seated${homeHint}.`;
    }
    return `Your room form is ${form.id} (${form.short}); you're in your walking body while moving and will shift once settled.`;
  }
  if (typeof avatar === "string" && avatar) {
    return `You are wearing avatar "${avatar}".`;
  }
  return own
    ? `You are in your walking body (your mind-form is "${own.id}", ${own.short}).`
    : "You are in your walking body.";
}

/** Path helper for tests or tools that need the directory of a resolved file. */
export const avatarCatalogDir = (file: string | null): string | null => (file ? dirname(file) : null);
