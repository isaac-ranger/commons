/** The tin box's notebook in words, for the tool's stand-in and the engine's kind alike. */
import { homeZone } from "../interaction/house-clock.ts";
export type Signature = { by: string; at: string; note?: string };
export const NOTE_MAX = 140; // a line on a page; three of these and their names still fit the 700 a walk will read
export const NAME_MAX = 40;
export const SOURCE = "the trail's register";
const NAMES = ["", "one name", "two names", "three names", "four names", "five names"];
export const names = (n: number) => NAMES[n] ?? `${n} names`;
const house = (at: string, opts: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString("en-US", { timeZone: homeZone(), ...opts });
/** The house's calendar day: signing is once a day, house time. */
export const dayOf = (at: string) => house(at, { year: "numeric", month: "numeric", day: "numeric" });
export const entry = (s: Signature) => `${s.by}, ${house(s.at, { month: "short", day: "numeric" })}${s.note ? `: "${s.note}"` : ""}`;
/** What the catwalk says: how many, and the last three. */
export const notebookWords = (signed: Signature[]) => `The notebook in the tin box has ${names(signed.length)} in it. The last on the page: ${signed.slice(-3).map(entry).join("; ")}`;
