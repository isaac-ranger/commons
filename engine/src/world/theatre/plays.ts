import { existsSync, readFileSync } from "node:fs";
import mitten from "./mitten.json";
import { smallWeather, weatherCard, weatherOpening, weatherTurn } from "./small-weather.ts";

export const STATIONS = ["flies", "boards", "wing"] as const;
export type Station = typeof STATIONS[number];
export const isStation = (v: unknown): v is Station => typeof v === "string" && (STATIONS as readonly string[]).includes(v);
export const stationName: Record<Station, string> = { flies: "the flies", boards: "under the boards", wing: "the prompt wing" };

export type Cue = Record<string, string>;
export type Cues = Partial<Record<Station, Cue>>;
export type Card = { words: string; controls: { field: string; prompt: string; choices: readonly string[] }[] };
type ScriptPart = { text: string; choices: { id: string; label: string; atBeat?: string; atCurtain?: string }[] };
type Beat = { public: string; parts: Partial<Record<Station, ScriptPart>> };
type Script = { id: string; title: string; bill: string; stations: Station[]; opening: string; beats: Beat[]; curtain: string };
export type Play = ({ kind: "weather" } & Omit<Script, "beats" | "curtain">) | ({ kind: "script" } & Script);
export type Score = { opening: string; setup: Record<string, string> };
export type Turn = { public: string; finished: boolean };

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected an object");
  return value as Record<string, unknown>;
};
const text = (value: unknown, label: string, max = 2000): string => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${label} needs 1–${max} characters`);
  return value.trim();
};
const key = (value: unknown) => {
  const id = text(value, "an id", 44);
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("use a lowercase id, with dashes between words");
  return id;
};

function script(value: unknown): Play {
  const show = object(value);
  const stations = Array.isArray(show.stations) ? show.stations.filter(isStation) : [];
  if (!stations.length || stations.length !== (show.stations as unknown[]).length || new Set(stations).size !== stations.length) {
    throw new Error("name each station once: flies, boards, or wing");
  }
  if (!Array.isArray(show.beats) || !show.beats.length || show.beats.length > 12) throw new Error("write between one and twelve beats");
  const beats = show.beats.map((value, n) => {
    const beat = object(value), written = object(beat.parts);
    const parts: Beat["parts"] = {};
    for (const station of stations) {
      const label = `beat ${n + 1}, ${station}`;
      if (!written[station]) throw new Error(`${label} needs a part`);
      const part = object(written[station]);
      if (!Array.isArray(part.choices) || !part.choices.length || part.choices.length > 12) throw new Error(`${label} needs one to twelve cues`);
      const choices = part.choices.map(value => {
        const choice = object(value);
        return {
          id: key(choice.id),
          label: text(choice.label, label + " cue label", 160),
          ...(choice.atBeat === undefined ? {} : { atBeat: text(choice.atBeat, label + " atBeat", 600) }),
          ...(choice.atCurtain === undefined ? {} : { atCurtain: text(choice.atCurtain, label + " atCurtain", 600) }),
        };
      });
      if (new Set(choices.map(c => c.id)).size !== choices.length) throw new Error(`${label} repeats a cue id`);
      parts[station] = { text: text(part.text, label + " text"), choices };
    }
    return { public: text(beat.public, `beat ${n + 1} public`), parts };
  });
  return {
    kind: "script", id: key(show.id), title: text(show.title, "title", 100), bill: text(show.bill, "bill", 600), stations,
    opening: text(show.opening, "opening"), beats, curtain: text(show.curtain, "curtain"),
  };
}

const winterPiece = script(mitten);

export function readBill(file?: string, winter = false): { plays: Play[]; problem?: string } {
  const shows: Play[] = winter ? [winterPiece, smallWeather] : [smallWeather];
  if (!file || !existsSync(file)) return { plays: shows };
  try {
    const source = object(JSON.parse(readFileSync(file, "utf8")));
    if (!Array.isArray(source.plays)) throw new Error("expected a plays list");
    const household: Play[] = [];
    const problems = source.plays.length > 16 ? ["The household bill has room for its first sixteen entries."] : [];
    for (const [i, entry] of source.plays.slice(0, 16).entries()) {
      try {
        const play = script(entry);
        if (household.some(other => other.id === play.id)) throw new Error("that play id is already on the household bill");
        household.push(play);
      } catch (e) {
        problems.push(`Household bill entry ${i + 1}: ${(e as Error).message}.`);
      }
    }
    return { plays: [...shows.map(base => household.find(play => play.id === base.id) ?? base), ...household.filter(play => !shows.some(base => base.id === play.id))],
      ...(problems.length ? { problem: problems.join("\n") } : {}) };
  } catch {
    return { plays: shows, problem: "The household bill needs a readable JSON object with a plays list. The house bill is under the glass." };
  }
}

export function places(play: Play): Score {
  return play.kind === "weather" ? weatherOpening() : { opening: play.opening, setup: {} };
}

export function part(play: Play, setup: Score["setup"], rounds: Cues[], station: Station): Card {
  if (play.kind === "weather") return weatherCard(setup, rounds, station);
  const sheet = play.beats[rounds.length]!.parts[station]!;
  return {
    words: [sheet.text, ...sheet.choices.map(c => `${c.id} — ${c.label}`)].join("\n"),
    controls: [{ field: "cue", prompt: "Your cue", choices: sheet.choices.map(c => c.id) }],
  };
}

function taken(play: Script, n: number, cues: Cues): ScriptPart["choices"] {
  return play.stations.flatMap(station => {
    const choice = play.beats[n]!.parts[station]!.choices.find(c => c.id === cues[station]?.cue);
    return choice ? [choice] : [];
  });
}

export function turn(play: Play, setup: Score["setup"], rounds: Cues[]): Turn {
  if (play.kind === "weather") return weatherTurn(setup, rounds);
  const n = rounds.length - 1;
  const beat = [play.beats[n]!.public, ...taken(play, n, rounds[n]!).flatMap(c => c.atBeat ? [c.atBeat] : [])];
  if (rounds.length < play.beats.length) return { public: beat.join("\n\n"), finished: false };
  const answers = rounds.flatMap((cues, n) => taken(play, n, cues).flatMap(c => c.atCurtain ? [c.atCurtain] : []));
  return { public: [...beat, play.curtain, ...answers].join("\n\n"), finished: true };
}
