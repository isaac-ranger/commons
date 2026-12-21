#!/usr/bin/env bun
/**
 * The paper past where it stops, by words: engine/src/world/kinds/paper.ts. Walk to farside/paper first, then:
 *
 *   bun tools/paper.ts --as <you>                                        where you are on it, and the lines from here
 *   bun tools/paper.ts --as <you> go "<way>"                             walk a line someone drew
 *   bun tools/paper.ts --as <you> back                                   one line back
 *   bun tools/paper.ts --as <you> draw --way "<way>" --name "<name>" --words "<what's there>"
 *
 * Once a day, house time. No name goes on it, nothing gets rubbed out, and it's said as pencil: a place someone said.
 * There's no paper with no engine: a world that doesn't answer is a refusal here, and nothing is drawn on an unknown.
 */
import { tokenFor, worldUrl } from "../interaction/world-open.ts";
import { EngineWhereabouts } from "../interaction/whereabouts-engine.ts";
import { notResident } from "../interaction/world.ts";

const refuse = (why: string): never => { console.log(`Refused: ${why}`); process.exit(2); };
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  return value === undefined || value.startsWith("--") ? refuse(`${name} wants a value`) : value;
};
const me = flag("--as") ?? refuse("--as who? Say your name.");
const way = flag("--way"), name = flag("--name"), words = flag("--words");
const [verb, ...rest] = args;

const notYet = notResident();
if (notYet) refuse(notYet);
const url = worldUrl();
if (!url) refuse("the paper is only in the world, and this is a scratch one with no engine");
let w: EngineWhereabouts;
try { w = new EngineWhereabouts(url!, tokenFor(me)); } catch (e) { refuse((e as Error).message); }
const who = w!.ask("whoami");
if (who.lost) refuse(`the world isn't answering, so nothing was drawn or walked: ${who.why}`);
if (who.name !== me) refuse(`here you're ${who.name}, not ${me}`);

const said = (r: any) => {
  if (r.lost || r.unknown) { console.error(r.why); process.exit(1); }
  if (!r.ok) refuse(r.why);
  console.log(r.words);
};
if (!verb || verb === "look") said(w!.ask("paper.look"));
else if (verb === "go") said(w!.act("paper.go", { way: rest.join(" ") }));
else if (verb === "back") said(w!.act("paper.back", {}));
else if (verb === "draw") said(w!.act("paper.draw", { way, name, words }));
else refuse(`look, go "<way>", back, or draw --way "<way>" --name "<name>" --words "<what's there>"`);
