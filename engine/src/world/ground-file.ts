/**
 * The world's ground from its folder (base/ground: world.json and the grids it names), for engine/src/world/ground.ts. A grid piece
 * or a water's depths may say `file`: little-endian float32 at the grid's corners, row by row going south, as make_world.py writes.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GroundDoc } from "./ground.ts";

export function loadGroundDoc(path: string): GroundDoc {
  const dir = dirname(path), doc = JSON.parse(readFileSync(path, "utf8"));
  const grid = (g: { file?: string; nx: number; nz: number }, key: string) => {
    if (!g.file) return;
    const bytes = readFileSync(join(dir, g.file)), values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    if (values.length !== g.nx * g.nz) throw new Error(`ground: ${g.file} holds ${values.length} corners where ${g.nx} by ${g.nz} were said`);
    (g as Record<string, unknown>)[key] = values;
  };
  for (const p of doc.pieces) if (p.kind === "grid") grid(p, "heights");
  for (const w of doc.waters) if (w.bed.kind === "depths") grid(w.bed, "depths");
  return doc as GroundDoc;
}
