/** Project-local tool for people and agent harnesses; never posts as another principal. */
import { readFileSync, realpathSync } from "node:fs";
import { resolve, relative } from "node:path";
const action = process.argv[2] ?? "state";
if (!["state", "raise", "lower", "sail", "return"].includes(action)) throw new Error("Usage: bun tools/harbour.ts [state|raise|lower|sail|return] [request-id]");
const root = realpathSync(resolve(import.meta.dir, ".."));
const sandbox = resolve(root, "sandbox");
const file = realpathSync(resolve(sandbox, "interaction.json"));
if (realpathSync(sandbox) !== sandbox || relative(sandbox, file).startsWith("..")) throw new Error("Only the project runtime may control this harbour.");
const runtime = JSON.parse(readFileSync(file, "utf8"));
if (runtime.project !== "commons3d-bridge-v1" || typeof runtime.token !== "string" || !/^ws:\/\/127\.0\.0\.1:[0-9]+\/session$/.test(runtime.url)) throw new Error("Start the project house launcher first.");
const url = new URL(runtime.url);
if (url.port === "18810") throw new Error("The live Commons is not a harbour target.");
url.protocol = "http:"; url.pathname = "/harbour";
const id = process.argv[3] ?? crypto.randomUUID();
const response = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${runtime.token}`, "content-type": "application/json" }, body: JSON.stringify({ id, action }), signal: AbortSignal.timeout(5500) });
console.log(JSON.stringify({ request_id: id, ...(await response.json()) }));
if (!response.ok) process.exitCode = 1;
