/** A person's own window lives under /w/<id>/, and the browser sends its cookie only there. So a page module that asks the house for anything
 *  asks through shared/service.js, which puts that path in; with the browser's own fetch every such call is refused as a stranger's. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

const WEB = join(import.meta.dir, "../../home/web");
const files = [...new Glob("**/*.{js,html}").scanSync(WEB)].filter((f) => !f.includes("vendor/") && !f.startsWith("built/house/"));
const asks = (t: string) => /\bfetch\(\s*[`"']\/api\//.test(t), through = (t: string) => /import\s*\{\s*request as fetch\s*\}\s*from\s*["'][^"']*shared\/service\.js["']|import\s*\{\s*request as fetch\s*\}\s*from\s*["']\.\/service\.js["']/.test(t);

test("every page module that asks the house for something asks by the window's own path", () => {
  const asking = files.filter((f) => asks(readFileSync(join(WEB, f), "utf8")));
  expect(asking).toContain("shared/do-here.js"); expect(asking).toContain("built/app.js"); expect(asking).toContain("lake/helm.js");
  expect(asking.filter((f) => !through(readFileSync(join(WEB, f), "utf8")))).toEqual([]);
});

test("and nothing opens a stream to the house, or hands somebody else the browser's own fetch, past it", () => {
  const past = files.filter((f) => { const t = readFileSync(join(WEB, f), "utf8"); return /new EventSource\(\s*[`"']\/api\//.test(t) || /globalThis\.fetch|window\.fetch/.test(t) && f !== "shared/service.js"; });
  expect(past).toEqual([]);
});
