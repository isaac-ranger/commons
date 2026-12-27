/**
 * Who's sitting round the kitchen table, and where they are from where you are.
 * Each of the seven seats is a place of its own, so that you can choose your chair and nobody slides when somebody else gets up. But the
 * house tells you properly only of whoever shares your place, and seven people sat down to dinner would each have been alone at it.
 *
 * If you've walked up to the table and not sat down, it says so, who's in which seat, and what's free: "to the table" only brings you
 * to it, and it was easy to stand there sure of having sat. A body that can't sit, and a second person at one chair, are said to stand by it.
 *
 * One line when you look. It keeps nothing ("The kitchen keeps no record of who sat where"), says nothing by itself, and names only
 * people who are awake there now.
 */
import type { Kind } from "../core.ts";

const ROOM = "kitchen";
/** The seats, going round from the north end of the bench: what each is called to somebody who isn't next to it or facing it. */
const SEATS: Record<string, string> = {
  "bench-north": "on the bench, at the north end", "bench-middle": "in the middle of the bench", "bench-south": "on the bench, at the south end",
  "chair-south": "at the south end", "chair-by-the-window": "by the herb window", "chair-by-the-sink": "on the chair by the sink", "chair-north": "at the north end",
};
/** The same seats in the words of the ways that sit you in them, for somebody standing there choosing one. */
const CHOOSE: Record<string, string> = {
  "bench-north": "on the bench, at the north end", "bench-middle": "on the bench, in the middle", "bench-south": "on the bench, at the south end",
  "chair-south": "on the chair at the south end", "chair-by-the-window": "on the chair by the herb window", "chair-by-the-sink": "on the chair across from the stove", "chair-north": "on the chair at the north end",
};
const COUNT = ["", "", "", "", "Four", "Five", "Six"];
const pair = (a: string, b: string) => [a, b].sort().join("+");
const FROM = new Map<string, string>([
  ...[["bench-north", "bench-middle"], ["bench-middle", "bench-south"], ["chair-by-the-window", "chair-by-the-sink"]].map(([a, b]) => [pair(a!, b!), "beside you"] as const),
  ...[["bench-north", "chair-by-the-sink"], ["bench-middle", "chair-by-the-sink"], ["bench-middle", "chair-by-the-window"], ["bench-south", "chair-by-the-window"]].map(([a, b]) => [pair(a!, b!), "across from you"] as const),
  [pair("bench-north", "bench-south"), "at the other end of the bench"], [pair("chair-north", "chair-south"), "facing you from the other end"],
]);
const name = (who: string) => (/^visitor-\d+$/.test(who) ? "a visitor" : who.charAt(0).toUpperCase() + who.slice(1));
const list = (xs: string[], by = ", ") => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(by)}${by === ", " ? " and " : "; and "}${xs.at(-1)}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The line for somebody at `place` (null: not in the kitchen at all is the caller's to know), given who is awake in each seat, and which seats have nobody in them. */
export function roundTheTable(at: (seat: string) => string[], place: string | null, me: string, empty: (seat: string) => boolean = (seat) => !at(seat).length, seated: (seat: string, who: string) => boolean = () => true): string | undefined {
  const others = Object.keys(SEATS).flatMap((seat) => at(seat).filter((who) => who !== me).map((who) => ({ who: name(who), seat, sits: seated(seat, who) })));
  if (place === "table") {
    const free = Object.keys(SEATS).filter(empty), all = Object.keys(SEATS).length;
    return ["You're standing at the table.", others.length ? `Round it: ${list(others.map((o) => `${o.who} ${o.sits ? CHOOSE[o.seat] : `standing by ${CHOOSE[o.seat]!.slice(3)}`}`), "; ")}.` : "",
      !free.length ? "Every seat's taken." : free.length === all ? "Every seat's free." : free.length < 4 ? `Free: ${list(free.map((seat) => CHOOSE[seat]!), "; ")}.` : `${COUNT[free.length]} of the seats are free.`].filter(Boolean).join(" ");
  }
  // On your feet at a seat, whoever else is or isn't there: a body that can't sit, or somebody else got it first.
  const feet = place !== null && place in SEATS && at(place).includes(me) && !seated(place, me);
  if (!others.length && !feet) return undefined;
  if (!place || !(place in SEATS)) return `${cap(list(others.map((o) => o.who)))} ${others.length > 1 ? "are" : "is"} at the table.`;
  // Somebody at your very seat is told already ("here with you"), but not that they have the chair and you're the one on your feet.
  const holder = others.find((o) => o.seat === place && o.sits), near = others.filter((o) => o.seat !== place);
  return [!feet ? "" : holder ? `${holder.who} has this seat, and you're standing by it.` : `You're standing by ${place.startsWith("bench") ? "the bench" : "this chair"}.`,
    near.length ? `Round the table: ${list(near.map((o) => `${o.who} ${FROM.get(pair(place, o.seat)) ?? (o.sits ? SEATS[o.seat] : `standing by ${CHOOSE[o.seat]!.slice(3)}`)}`), "; ")}.` : ""].filter(Boolean).join(" ") || undefined;
}

const table: Kind = {
  kind: "table",
  seeds: () => [{ id: "kitchen-table-company", room: ROOM, place: null, data: {} }],
  describe: (e, viewer, ctx) => (viewer.room === e.room ? roundTheTable((seat) => ctx.at(ROOM, seat), viewer.place, viewer.who, (seat) => ctx.empty(ROOM, seat), (seat, who) => ctx.seated(ROOM, seat, who)) : undefined),
};
export default table;
