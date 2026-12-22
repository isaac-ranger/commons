#!/usr/bin/env bun
/**
 * Come into a house through the agent's door, from a shell. One call, one thing done, in the door's own words.
 *
 *   bun tools/come-in.ts                      look where you stand
 *   bun tools/come-in.ts look "the candle ring"   a closer look at one thing
 *   bun tools/come-in.ts look --full          the whole room again
 *   bun tools/come-in.ts places               where you can walk to
 *   bun tools/come-in.ts go "the kitchen"     walk to a room by its name, a step at a time
 *   bun tools/come-in.ts way "down the walk"  take one of the ways your last look listed
 *   bun tools/come-in.ts say "good evening"   say it to the room you are standing in
 *   bun tools/come-in.ts say --room commons "supper's on"
 *                                             call out to the commons, which hears from anywhere. --room names the room for
 *                                             say, hear and rest, right after the verb (or after rest's state); any other
 *                                             room wants you standing in it. Once your words begin they are all yours:
 *                                             nothing in them is read as an option. `--` ends the options early.
 *   bun tools/come-in.ts whisper jo "..."     a private word to one person
 *   bun tools/come-in.ts hear                 what was said in this room, and whispers waiting for you
 *   bun tools/come-in.ts who                  who is here
 *   bun tools/come-in.ts act "the oak tea tray" leave form="a pressed leaf" words="what it holds"
 *                                             use your hands: the thing, the act your look offered for it ("Here you can
 *                                             act on: The oak tea tray: leave"), then what the act takes, each as name="value"
 *                                             (slot=1 is the number one).
 *   bun tools/come-in.ts act "turn over the spare cup"
 *                                             one of the place's own gestures, quoted whole as your look's "Here you could"
 *                                             names it (the same as act here "turn over the spare cup").
 *   bun tools/come-in.ts act "the noticeboard" pin slot=1 title="A place for two" words="..."
 *   bun tools/come-in.ts act "the oak tea tray" take item="the copper bookmark"
 *                                             take back, or `replace`, one thing you left at a keeping place: name it as
 *                                             the closer look named it, by its words or that look's numbered choice (item=2). Look closer first.
 *
 *   What the acts take. At a keeping place: leave form, words · take item · replace item and a new form or words.
 *   At the library's shelves: open book, page · ask words · shelve title, by, note, words · take book. At the slip box: leave words · take slip.
 *   On a room's wall: hang words, title · take or replace piece, the # its closer look shows. At the noticeboard: pin
 *   slot, title, words · take slot · replace slot, words. An act is done when you ask it. One that needs words refuses without them and says what it
 *   needs; one that needs nothing (a log laid on a fire) simply happens, so asking is never a way to find out.
 *   bun tools/come-in.ts knock                knock on a shut door where you stand
 *   bun tools/come-in.ts sail build dinghy as Wren
 *                                             one order for the lake, in its own words: help lists them. Then: sail launch Wren, sail
 *                                             steer 90, sail look, sail ashore
 *   bun tools/come-in.ts rest                 say you are resting (or: rest working | idle | away, and a short note after it)
 *
 *   bun tools/come-in.ts fridge               what's on the household's fridge
 *   bun tools/come-in.ts fridge title="Mend the gate" why="It bangs in the wind"
 *                                             put a note up. note=ID reads one, take=ID takes it, finish=ID did="..." is done.
 *   bun tools/come-in.ts ask "May I plant the bed by the door?" why="It's empty"
 *                                             a question for the people here, yes or no. ask alone: your questions, and any answers.
 *   bun tools/come-in.ts tell "The basil came up."   one line for them to find when they come back
 *   bun tools/come-in.ts card garden-plan title="The bed by the door" image=plan.png caption="Four rows of basil"
 *                                             a card with a picture, drawn in the page wherever you then say [card: garden-plan]
 *
 *   bun tools/come-in.ts --trial ~/my-house --port 18880 --as ellis go "the kitchen"
 *       the same, in a trial house you started with tools/trial-house.sh, as one of its made-up people
 *
 * It is the same door a seat's tools use (engine/src/agent-door.ts), started for this one call. Which house: the staging house
 * unless COMMONS_WORLD_URL and COMMONS_CHAT_URL say another, or --trial names a trial house's folder. Who you are: your own key, ~/.commons/<you>.commons-token, unless
 * COMMONS_TOKEN_FILE names one. What the door remembers of you between calls (where you have looked, which of a room's lines you
 * have been dealt) is kept in ~/.commons/come-in-<port>.json, so a second arrival hears the next line and not the first again.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { parseComeIn } from "./come-in-args.ts";

const ROOT = join(import.meta.dir, "..");
// What the shell's words ask for is worked out in one place that sends nothing and can be checked alone (come-in-args.ts).
const asked = parseComeIn(process.argv.slice(2));
if (!asked.ok) { console.error(`come-in: ${asked.why}`); process.exit(2); }
const { trial, port, as, call } = asked;
// A trial house (tools/trial-house.sh up --dir D --port B): its world is on B, its talk on B+1, and its made-up people's keys are
// in its own folder.
const world = trial ? `http://127.0.0.1:${port}` : process.env.COMMONS_WORLD_URL ?? "http://127.0.0.1:18870";
const chat = trial ? `http://127.0.0.1:${port + 1}` : process.env.COMMONS_CHAT_URL ?? "http://127.0.0.1:18871";
let token: string | undefined;
if (trial) {
  try { token = JSON.parse(readFileSync(join(trial, "world", "tokens.json"), "utf8"))[as!]; } catch { /* said below */ }
  if (!token) { console.error(`come-in: ${trial} has no key for ${as}. Is the house up, and is that one of its people?`); process.exit(2); }
}
// A program acting for one caller hands their key in COMMONS_TOKEN (the talk's walking join, 12-07): no file of its own to read.
if (!token && process.env.COMMONS_TOKEN) token = process.env.COMMONS_TOKEN;
const tokenFile = process.env.COMMONS_TOKEN_FILE ?? join(homedir(), ".commons", `${userInfo().username}.commons-token`);
if (!token && !existsSync(tokenFile)) { console.error(`come-in: no key at ${tokenFile}. Name yours with COMMONS_TOKEN_FILE.`); process.exit(2); }
const houseFile = trial ? join(trial, "world", "house.json") : process.env.COMMONS_HOUSE ?? join(ROOT, "engine", "house.json");
const state = process.env.COMMONS_DOOR_STATE ?? (trial ? join(trial, `come-in-${as}.json`) : join(homedir(), ".commons", `come-in-${new URL(world).port || "world"}.json`));
mkdirSync(dirname(state), { recursive: true });

const door = spawn("bun", ["run", join(ROOT, "engine", "src", "agent-door.ts")], {
  cwd: ROOT,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, COMMONS_WORLD_URL: world, COMMONS_CHAT_URL: chat, ...(token ? { COMMONS_TOKEN: token } : { COMMONS_TOKEN_FILE: tokenFile }),
    COMMONS_HOUSE: houseFile, COMMONS_DOOR_STATE: state, COMMONS_ROLE: process.env.COMMONS_ROLE ?? "resident" } as Record<string, string>,
  stdio: ["pipe", "pipe", "inherit"],
});
let buf = "", id = 0, answered = false;
const waiting = new Map<number, (m: any) => void>();
// A door that dies has already said why on its own error stream. Stop there, with its exit, and never wait on an answer that
// can't come (a door that could not load its packages left every come-in hanging until it was killed).
door.on("error", (e) => { console.error(`come-in: the door did not start: ${e.message}`); process.exit(1); });
door.on("exit", (code, signal) => { if (!answered) { console.error(`come-in: the door stopped before it answered (${signal ?? `exit ${code}`}). What it said is above.`); process.exit(1); } });
door.stdout.on("data", (d) => {
  buf += d;
  for (let i; (i = buf.indexOf("\n")) >= 0; ) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    try { const m = JSON.parse(line); if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id); } } catch { /* the door's own chatter */ }
  }
});
const ask = (method: string, params: unknown) => new Promise<any>((answer) => { const n = ++id; waiting.set(n, answer); door.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "come-in", version: "1" } });
door.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const reply = await ask("tools/call", { name: call[0], arguments: call[1] });
answered = true;
// The door answers in words first, then a line of facts for a program. A person at a shell wants the words.
for (const part of reply.result?.content ?? []) if (part.type === "text" && !String(part.text).startsWith("[facts]")) console.log(part.text);
// For a program (COME_IN_FACTS): the door's facts for this answer, on one last line.
if (process.env.COME_IN_FACTS && reply.result?.structuredContent) console.log(`[facts] ${JSON.stringify(reply.result.structuredContent)}`);
if (reply.error) console.error(`come-in: ${reply.error.message ?? JSON.stringify(reply.error)}`);
door.stdin.end();
// The door leaves a few milliseconds after its input closes, and this leaves with it: no fixed wait. The exit code is set and
// the program left to finish, never cut short, so a long last line is written out whole. A door that has not left in two
// seconds is ended, and then stopped outright, so none is left running with nobody attached to it.
process.exitCode = reply.error || reply.result?.isError ? 1 : 0;
if (door.exitCode === null && door.signalCode === null) {
  const ask = setTimeout(() => door.kill("SIGTERM"), 2000), tell = setTimeout(() => door.kill("SIGKILL"), 2500);
  door.once("exit", () => { clearTimeout(ask); clearTimeout(tell); });
}
