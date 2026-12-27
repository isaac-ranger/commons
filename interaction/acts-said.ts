/**
 * A thing's acts, said in words, and the act somebody meant. A verb a kind has a hint for is said with it: "bring, take (carry home)".
 * "take" at the fire carries your chair home, and people meaning to sit down in it have done just that. The verb itself is unchanged, and saying the hint with it, or by itself, works.
 */
type Offered = { acts: string[]; hint?: Record<string, string> };
/** A thing's acts in a line of words, a hint beside the ones that have one: "bring, take (carry home)". */
export const actsSaid = (t: Offered) => t.acts.map((a) => (t.hint?.[a] ? `${a} (${t.hint[a]})` : a)).join(", ");
/** The act somebody meant, when they've said it with its hint, or said only the hint. Anything else comes back as it was said. */
export const actMeant = (t: Offered | undefined, said: string) => {
  const s = said.trim().toLowerCase();
  return t?.acts.find((a) => t.hint?.[a] && [`${a} (${t.hint[a]})`, t.hint[a]].some((w) => w!.toLowerCase() === s)) ?? said;
};
