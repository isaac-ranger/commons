/**
 * The house's one way to find Python and to hand it the Python it carries (interaction/python.ts).
 * The carried source goes by stdin ahead of the question, so its size is no command line's business:
 * Windows allows 32,767 characters for a whole command line and the lake's fluids are more than twice that.
 */
import { describe, expect, test } from "bun:test";
import { callLife } from "../life-call.ts";
import { LAKE_FLUIDS_PYTHON } from "../lake-fluids-source.ts";
import { LIFE_PYTHON } from "../life-source.ts";
import { carriedPython, findPython, withLead } from "../python.ts";

const ECHO = [
  "import json, sys",
  "ask = json.load(sys.stdin)",
  "print(json.dumps({'main': __name__, 'ask': ask, 'left': sorted(k for k in globals() if k in ('_s', '_n'))}, ensure_ascii=False))",
].join("\n");
const any = (v: unknown): v is any => true;

describe("the machine's Python", () => {
  test("is found, and what is found runs as Python 3", () => {
    const python = findPython();
    expect(python).not.toBeNull();
    const run = Bun.spawnSync([...python!, "-I", "-c", "import sys; print(sys.version_info[0])"], { stdout: "pipe" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString().trim()).toBe("3");
    expect(findPython()).toBe(python);   // looked for once
  });
});

describe("Python the house carries", () => {
  test("runs as the main program and gets the question whole, other alphabets included", () => {
    const ask = { v: 1, name: "Zoë", place: "湖", note: "a \"quoted\" line\nand a second" };
    const got = callLife(ask, { ...carriedPython(ECHO), validate: any, timeoutMs: 10_000 });
    expect(got).toEqual({ ok: true, value: { main: "__main__", ask, left: [] } });
  });

  test("no command line carries the source: the command is the same few words for any source", () => {
    const small = carriedPython(ECHO), lake = carriedPython(LAKE_FLUIDS_PYTHON);
    expect(lake.command).toEqual(small.command);
    expect(lake.command.join(" ").length).toBeLessThan(400);
    expect(LAKE_FLUIDS_PYTHON.length).toBeGreaterThan(32_767);   // the reason: this alone is over Windows' limit
    expect(lake.lead.byteLength).toBeGreaterThan(new TextEncoder().encode(LAKE_FLUIDS_PYTHON).byteLength);
  });

  test("a source longer than any command line still runs", () => {
    const long = `# ${"x".repeat(200_000)}\n${ECHO}`;
    const got = callLife({ n: 1 }, { ...carriedPython(long), validate: any, timeoutMs: 10_000 });
    expect(got.ok).toBe(true);
  });

  test("the length is counted in bytes, so a source with other alphabets in it is read to its end", () => {
    const src = `# é湖\n${ECHO}`;
    const got = callLife({ n: 2 }, { ...carriedPython(src), validate: any, timeoutMs: 10_000 });
    expect(got).toEqual({ ok: true, value: { main: "__main__", ask: { n: 2 }, left: [] } });
  });

  test("without its lead the command has nothing to run (the lead is what carries the source)", () => {
    const { command } = carriedPython(ECHO);
    const got = callLife({ n: 3 }, { command, validate: any, timeoutMs: 10_000 });
    expect(got).toEqual({ ok: false, reason: "process" });
  });

  test("the lake's fluids and the living things' calendar both start this way and answer", () => {
    // Each refuses a question it can't read by its own manners (exit 2, nothing on stdout): reaching that refusal means the
    // carried source was compiled and run. The real questions are asked in the engine's own tests.
    for (const source of [LAKE_FLUIDS_PYTHON, LIFE_PYTHON]) {
      const run = carriedPython(source);
      const child = Bun.spawnSync([...run.command], { stdin: withLead(run.lead, new TextEncoder().encode("{}")), stdout: "pipe", stderr: "pipe", timeout: 20_000 });
      expect(child.stderr.toString()).not.toContain("SyntaxError");
      expect(child.stderr.toString()).not.toContain("Traceback");
      expect([0, 2]).toContain(child.exitCode);
    }
  });
});
