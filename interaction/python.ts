/**
 * Where Python is on this machine, and how the house hands it the Python it carries.
 *
 * The house runs Python two ways: a helper file an installation names (its asks, its while-you-were-out lines), and Python the
 * house carries inside its own source (the calendar of its living things, the lake's fluids). Both used to spell out
 * /usr/bin/python3, which a Windows machine does not have and a Mac has only as a stub until its tools are installed. And the
 * carried Python went in as one `-c` argument: the lake's is some 71,000 characters, and Windows allows 32,767 for a whole
 * command line.
 *
 * So there is one finder here, and the carried Python travels on stdin ahead of the question.
 */
import { existsSync } from "node:fs";

/** The fixed place, tried first: where it works, nothing on the PATH can stand in for it. */
const FIXED = "/usr/bin/python3";

/** A candidate is Python 3 only if it says so when run. Windows ships a `python3` that opens the Store and a Mac's fixed one may
 *  only offer to install itself; neither answers this. -X utf8: pipes speak UTF-8 whatever the machine's own code page is. */
function proves(argv: readonly string[]): boolean {
  try {
    const run = Bun.spawnSync([...argv, "-I", "-c", "import sys; print(sys.version_info[0])"],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 });
    return run.exitCode === 0 && run.stdout.toString().trim() === "3";
  } catch { return false; }
}

function candidates(): string[][] {
  const out: string[][] = [];
  if (existsSync(FIXED)) out.push([FIXED]);
  const onPath = (name: string, ...more: string[]) => { const at = Bun.which(name); if (at) out.push([at, ...more]); };
  if (process.platform === "win32") { onPath("py", "-3"); onPath("python"); onPath("python3"); }
  else onPath("python3");
  return out;
}

let found: readonly string[] | null | undefined;
/** How to start Python 3 here (the program, and what must follow it), or null when this machine has none that runs.
 *  Looked for once in a process; the place found is kept whole, so a later call does not search the PATH again. */
export function findPython(): readonly string[] | null {
  if (found !== undefined) return found;
  for (const argv of candidates()) if (proves(argv)) return (found = Object.freeze([...argv, "-X", "utf8"]));
  return (found = null);
}

/** What Python is started with to run carried source: read a length, then that many bytes of source from stdin, and run it as the
 *  main program. What follows on stdin is the caller's question, untouched. One line, no double quote: nothing for a shell-less
 *  spawn on any system to mangle. */
const LOADER = "import sys as _s; _n = int(_s.stdin.buffer.readline()); "
  + "_c = compile(_s.stdin.buffer.read(_n).decode('utf-8'), '<string>', 'exec'); del _s, _n; exec(_c)";

/** A way to run Python the house carries: the command, and the bytes that go to its stdin before the question.
 *  `command` is empty when this machine has no Python; a caller treats that as it treats a command that won't start. */
export type Carried = { command: readonly string[]; lead: Uint8Array };

const leads = new Map<string, Uint8Array>();
export function carriedPython(source: string): Carried {
  let lead = leads.get(source);
  if (!lead) {
    const body = new TextEncoder().encode(source), head = new TextEncoder().encode(`${body.byteLength}\n`);
    lead = new Uint8Array(head.byteLength + body.byteLength);
    lead.set(head); lead.set(body, head.byteLength);
    leads.set(source, lead);
  }
  const python = findPython();
  return { command: python ? [...python, "-I", "-B", "-c", LOADER] : [], lead };
}

/** The whole of stdin for one call: the carried source, then the question. */
export function withLead(lead: Uint8Array, question: Uint8Array): Uint8Array {
  const all = new Uint8Array(lead.byteLength + question.byteLength);
  all.set(lead); all.set(question, lead.byteLength);
  return all;
}
