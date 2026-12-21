/**
 * One bounded call to the shared life calendar. No state, clock or file is
 * committed here: the host validates the whole reply, then owns its transaction.
 * The actual calendar's request schema and release pin belong to that host.
 */
import { withLead } from "./python.ts";

export type LifeCallResult<T> = { ok: true; value: T } | {
  ok: false;
  reason: "configuration" | "input" | "size" | "process" | "reply";
};

export type LifeCallOptions<T> = {
  /** Fixed trusted argv for a pinned module/command, never a shell command. */
  command: readonly string[];
  /** Bytes for the command's stdin ahead of the request: the carried Python itself (interaction/python.ts). Not counted in maxBytes. */
  lead?: Uint8Array;
  /** Includes protocol/version and ecological response validation at integration. */
  validate: (value: unknown) => value is T;
  timeoutMs?: number;
  maxBytes?: number;
};

function jsonValue(value: unknown, ancestors = new Set<object>(), depth = 0): boolean {
  if (depth > 100) return false;
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  if (Array.isArray(value) && (Object.keys(value).length !== value.length
      || !Object.keys(value).every((key, i) => key === String(i)))) return false;
  ancestors.add(value);
  const valid = Object.values(value).every(v => jsonValue(v, ancestors, depth + 1));
  ancestors.delete(value);
  return valid;
}

export function callLife<T>(request: unknown, options: LifeCallOptions<T>): LifeCallResult<T> {
  const timeoutMs = options.timeoutMs ?? 1000;
  const maxBytes = options.maxBytes ?? 4 * 1024 * 1024;
  if (!options.command.length || !options.command.every(x => typeof x === "string" && x.length > 0)
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1
      || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return { ok: false, reason: "configuration" };
  let input: Uint8Array;
  try {
    if (!jsonValue(request)) return { ok: false, reason: "input" };
    input = new TextEncoder().encode(JSON.stringify(request));
  } catch { return { ok: false, reason: "input" }; }
  if (input.byteLength > maxBytes) return { ok: false, reason: "size" };

  let child: ReturnType<typeof Bun.spawnSync>;
  try {
    child = Bun.spawnSync([...options.command], {
      stdin: options.lead ? withLead(options.lead, input) : input, stdout: "pipe", stderr: "pipe", timeout: timeoutMs,
    });
  } catch { return { ok: false, reason: "process" }; }
  if (!child.success || child.exitCode !== 0) return { ok: false, reason: "process" };
  if (child.stdout.byteLength > maxBytes) return { ok: false, reason: "size" };
  try {
    // Fatal UTF-8 and a single complete JSON value: no partial prefix or noise.
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(child.stdout));
    if (!jsonValue(value) || !options.validate(value)) return { ok: false, reason: "reply" };
    return { ok: true, value };
  } catch { return { ok: false, reason: "reply" }; }
}
