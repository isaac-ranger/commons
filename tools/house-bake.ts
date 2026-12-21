#!/usr/bin/env bun
/** The baked house's bytes, kept out of git and named by what they are (Godot's house is baked room by room, the page
 *  draws it, the window serves it). web/house/manifest.json is in git and pins every file by its sha256 and size; the files themselves live
 *  in the bake store (git-ignored) and are copied into web/house/ at install, or by `place` in a checkout.
 *
 *    bun tools/house-bake.ts add <manifest> <export.glb|.gltf> --room <room> --floors 0[,1] [--id <id>] [--bake <dir>] [--by <name>] [--from <commit>]
 *        hash an export into the store (a .gltf's buffers and images too, its uris rewritten to the hashed names) and write its piece
 *    bun tools/house-bake.ts add-all <manifest> <export dir> [--replace] [--bake <dir>] [--by <name>] [--from <commit>]
 *        a whole bake: <dir>/pieces.json lists [{ id?, room, floors, file }]; --replace drops pieces it doesn't list
 *    bun tools/house-bake.ts list <manifest>            every file the manifest names, one a line (the installer's list; names only, checked)
 *    bun tools/house-bake.ts verify <manifest> <dir>    every named file is in <dir> with its hash and size, and nothing a piece needs is unnamed
 *    bun tools/house-bake.ts place <manifest> [--bake <dir>]   copy the named files from the store next to the manifest, then verify
 *  exit 0 done, 1 refused (says why), 2 usage
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

/** Unset (--bake), the store is in the house's own folder in its home, as the door's state is (tools/come-in.ts). */
export const STORE = join(homedir(), ".commons", "bake", "house");
export const NAME = /^[0-9a-f]{64}\.(glb|gltf|bin|jpg|jpeg|png|webp|ktx2)$/;
export type Piece = { id: string; room: string; floors: number[]; file: string; sha256: string; bytes: number;
  bounds?: { min: number[]; max: number[] }; meshes?: number; lights?: number; images?: number; image_format?: string[];
  /** The season the piece was baked in, and the winter dusting its far land wears, as the bake said them (bake_gltf.gd, 11-20). */
  season?: string; dusting?: { line_m: number; feather_m: number } };
export const SEASONS = ["spring", "summer", "fall", "late-fall", "winter"];
export type Manifest = { schema: 1; frame: "plan"; baked_from?: string; godot?: string; by?: string; at?: string;
  files: Record<string, { bytes: number }>; pieces: Piece[] };

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };
export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** The manifest's own rules, before anything reads a file it names. */
export function check(m: any): Manifest {
  if (!m || typeof m !== "object") refuse("the manifest isn't an object");
  if (m.schema !== 1) refuse(`schema ${JSON.stringify(m.schema)}: only 1 is read`);
  if (m.frame !== "plan") refuse(`frame ${JSON.stringify(m.frame)}: only "plan" is drawn (world space is the plan's, untouched)`);
  if (!m.files || typeof m.files !== "object" || Array.isArray(m.files)) refuse("no files map");
  for (const [name, f] of Object.entries<any>(m.files)) {
    if (!NAME.test(name)) refuse(`${JSON.stringify(name)} isn't a file the store would name: <sha256>.<glb|gltf|bin|jpg|jpeg|png|webp|ktx2>`);
    if (!Number.isInteger(f?.bytes) || f.bytes <= 0) refuse(`${name}: bytes must be a positive whole number`);
  }
  if (!Array.isArray(m.pieces)) refuse("no pieces list");
  const ids = new Set<string>();
  for (const p of m.pieces) {
    const at = `piece ${JSON.stringify(p?.id)}`;
    if (typeof p?.id !== "string" || !p.id || ids.has(p.id)) refuse(`${at}: an id must be a name, and only one piece has it`);
    ids.add(p.id);
    if (typeof p.room !== "string" || !p.room) refuse(`${at}: no room`);
    if (!Array.isArray(p.floors) || !p.floors.length || p.floors.some((f: unknown) => !Number.isInteger(f) || (f as number) < 0))
      refuse(`${at}: floors must be listed, each a whole number from 0 (never guessed from height)`);
    if (!/\.(glb|gltf)$/.test(p.file ?? "") || !m.files[p.file]) refuse(`${at}: its file ${JSON.stringify(p.file)} must be a .glb or .gltf in files`);
    if (p.sha256 !== p.file.slice(0, 64)) refuse(`${at}: sha256 isn't the hash its file is named by`);
    if (p.bytes !== m.files[p.file].bytes) refuse(`${at}: bytes differ from files`);
    if (p.bounds !== undefined && !(["min", "max"] as const).every((k) => Array.isArray(p.bounds[k]) && p.bounds[k].length === 3 && p.bounds[k].every(Number.isFinite)))
      refuse(`${at}: bounds must be { min: [x,y,z], max: [x,y,z] }`);
    seasonal(p, at);
  }
  return m as Manifest;
}

/** What a piece's main file points at outside itself. A .glb must point at nothing; a .gltf only at files the manifest names. */
export function needs(file: string, bytes: Uint8Array): string[] {
  let json: any;
  if (file.endsWith(".glb")) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 20 || dv.getUint32(0, true) !== 0x46546c67) refuse(`${file} isn't a .glb`);
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))));
  } else json = JSON.parse(new TextDecoder().decode(bytes));
  const uris = [...(json.buffers ?? []), ...(json.images ?? [])].map((x: any) => x.uri).filter((u: unknown): u is string => typeof u === "string");
  for (const u of uris) if (!u.startsWith("data:") && !NAME.test(u)) refuse(`${file} points at ${JSON.stringify(u)}, which isn't a hashed name`);
  return uris.filter((u) => !u.startsWith("data:"));
}

export const read = (path: string) => check(JSON.parse(readFileSync(path, "utf8")));
export const list = (m: Manifest) => Object.keys(m.files).sort();

/** Every named file is in dir with its bytes, and every piece finds what it points at. Returns how many files were checked. */
export function verify(m: Manifest, dir: string): number {
  for (const name of list(m)) {
    const path = join(dir, name);
    if (!existsSync(path)) refuse(`${name} isn't in ${dir}`);
    if (!lstatSync(path).isFile()) refuse(`${name} in ${dir} isn't a plain file (a link or a folder), so it isn't served`);
    const b = new Uint8Array(readFileSync(path));
    if (b.length !== m.files[name].bytes) refuse(`${name} is ${b.length} bytes, and the manifest says ${m.files[name].bytes}`);
    if (sha256(b) !== name.slice(0, 64)) refuse(`${name} isn't the bytes its name says (sha256 ${sha256(b)})`);
  }
  for (const p of m.pieces) for (const u of needs(p.file, new Uint8Array(readFileSync(join(dir, p.file)))))
    if (!m.files[u]) refuse(`piece ${p.id}: ${p.file} needs ${u}, which the manifest doesn't name`);
  return list(m).length;
}

export function place(manifestPath: string, store = STORE): number {
  const m = read(manifestPath), dir = dirname(manifestPath);
  for (const name of list(m)) {
    const to = join(dir, name);
    if (existsSync(to) && statSync(to).size === m.files[name].bytes && sha256(new Uint8Array(readFileSync(to))) === name.slice(0, 64)) continue;
    if (!existsSync(join(store, name))) refuse(`${name} isn't in the store (${store})`);
    const part = `${to}.${process.pid}.part`;
    copyFileSync(join(store, name), part);
    renameSync(part, to);
  }
  return verify(m, dir);
}

function stash(bytes: Uint8Array, ext: string, store: string): string {
  const name = `${sha256(bytes)}.${ext}`, to = join(store, name);
  if (!existsSync(to)) { const part = `${to}.${process.pid}.part`; writeFileSync(part, bytes); renameSync(part, to); }
  return name;
}
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/ktx2": "ktx2" };

/** A piece's season and dusting, when it has them: a season is one of the house's five steps, a dusting two metres' numbers. */
function seasonal(p: any, at: string): void {
  if (p.season !== undefined && !SEASONS.includes(p.season)) refuse(`${at}: season ${JSON.stringify(p.season)} isn't one of ${SEASONS.join(", ")}`);
  if (p.dusting !== undefined && !(p.dusting && typeof p.dusting === "object" && Number.isFinite(p.dusting.line_m) && p.dusting.line_m > 0
    && Number.isFinite(p.dusting.feather_m) && p.dusting.feather_m > 0 && Object.keys(p.dusting).length === 2))
    refuse(`${at}: a dusting must be { line_m, feather_m }, both metres above 0`);
}

/** An export into the store, and its piece into the manifest (a piece with the same id is replaced). */
export async function add(manifestPath: string, exportPath: string, o: { room: string; floors: number[]; id?: string; store?: string; by?: string; from?: string; godot?: string }): Promise<Piece> {
  const store = o.store ?? STORE;
  const m = open(manifestPath, store), piece = await stage(m, exportPath, o, store);
  prune(m, store);
  save(m, manifestPath, o);
  return piece;
}

/** A whole bake at once: <dir>/pieces.json lists [{ id?, room, floors, file }] with files relative to <dir>, and the manifest is written once.
 *  With replace, pieces the bake doesn't list are dropped (a full bake is the whole house); without it they stay. */
export async function addAll(manifestPath: string, dir: string, o: { store?: string; by?: string; from?: string; godot?: string; replace?: boolean } = {}): Promise<Piece[]> {
  const store = o.store ?? STORE, list = JSON.parse(readFileSync(join(dir, "pieces.json"), "utf8"));
  if (!Array.isArray(list) || !list.length) refuse(`${join(dir, "pieces.json")} lists no pieces`);
  for (const [i, p] of list.entries()) {
    if (typeof p?.room !== "string" || !p.room || typeof p.file !== "string" || !/\.(glb|gltf)$/.test(p.file) || p.file.includes("..")
      || !Array.isArray(p.floors) || !p.floors.length || p.floors.some((f: unknown) => !Number.isInteger(f) || (f as number) < 0))
      refuse(`pieces.json entry ${i}: needs room, floors (whole numbers from 0, listed) and a .glb or .gltf file inside the folder`);
    seasonal(p, `pieces.json entry ${i}`);
  }
  const m = open(manifestPath, store), out: Piece[] = [];
  if (o.replace) m.pieces = [];
  for (const p of list) out.push(await stage(m, join(dir, p.file), { room: p.room, floors: p.floors, id: p.id, season: p.season, dusting: p.dusting }, store));
  prune(m, store);
  save(m, manifestPath, o);
  return out;
}

function open(manifestPath: string, store: string): Manifest {
  mkdirSync(store, { recursive: true });
  return existsSync(manifestPath) ? read(manifestPath) : { schema: 1, frame: "plan", files: {}, pieces: [] };
}
/** Only what some piece is, or points at, stays named; each .gltf is read once. */
function prune(m: Manifest, store: string): void {
  const keep = new Set(m.pieces.map((p) => p.file));
  for (const p of m.pieces) if (p.file.endsWith(".gltf")) for (const u of needs(p.file, new Uint8Array(readFileSync(join(store, p.file))))) keep.add(u);
  m.files = Object.fromEntries(Object.entries(m.files).filter(([n]) => keep.has(n)));
}
function save(m: Manifest, manifestPath: string, o: { by?: string; from?: string; godot?: string }): void {
  m.at = new Date().toISOString();
  if (o.by) m.by = o.by;
  if (o.from) m.baked_from = o.from;
  if (o.godot) m.godot = o.godot;
  check(m);
  mkdirSync(dirname(manifestPath), { recursive: true });
  const part = `${manifestPath}.${process.pid}.part`;
  writeFileSync(part, `${JSON.stringify(m, null, 1)}\n`);
  renameSync(part, manifestPath);
}

/** One export into the store and its piece into m (a piece with the same id is replaced). Nothing is pruned or written here. */
async function stage(m: Manifest, exportPath: string, o: { room: string; floors: number[]; id?: string; season?: string; dusting?: Piece["dusting"] }, store: string): Promise<Piece> {
  const raw = new Uint8Array(readFileSync(exportPath)), files: Record<string, { bytes: number }> = {};
  let main: string, json: any;
  if (exportPath.endsWith(".glb")) {
    json = JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + new DataView(raw.buffer, raw.byteOffset).getUint32(12, true))));
    if (needs("export.glb", raw).length) refuse(`${exportPath} points at files outside itself; export it whole, or as .gltf`);
    main = stash(raw, "glb", store);
  } else {
    json = JSON.parse(new TextDecoder().decode(raw));
    for (const x of [...(json.buffers ?? []), ...(json.images ?? [])]) {
      if (typeof x.uri !== "string" || x.uri.startsWith("data:")) continue;
      const src = resolve(dirname(exportPath), decodeURIComponent(x.uri)), b = new Uint8Array(readFileSync(src));
      const ext = (x.mimeType && EXT[x.mimeType]) || extname(src).slice(1).toLowerCase();
      if (!NAME.test(`${"0".repeat(64)}.${ext}`)) refuse(`${x.uri}: a .${ext} isn't something the page loads`);
      x.uri = stash(b, ext, store);
      files[x.uri] = { bytes: b.length };
    }
    main = stash(new TextEncoder().encode(JSON.stringify(json)), "gltf", store);
  }
  files[main] = { bytes: statSync(join(store, main)).size };
  const { triangles } = await import("./frame-check.ts");
  const mesh = triangles(join(store, main).replace(/\.gltf$/, ".gltf")), lights = json.extensions?.KHR_lights_punctual?.lights?.length ?? 0;
  const formats = [...new Set((json.images ?? []).map((i: any) => i.mimeType ?? (typeof i.uri === "string" ? extname(i.uri).slice(1) : "embedded")))] as string[];
  const piece: Piece = { id: o.id ?? `${o.room}@${o.floors.join(",")}`, room: o.room, floors: o.floors, file: main, sha256: main.slice(0, 64),
    bytes: files[main].bytes, bounds: mesh.bounds, meshes: json.meshes?.length ?? 0, lights, images: json.images?.length ?? 0, image_format: formats,
    ...(o.season !== undefined ? { season: o.season } : {}), ...(o.dusting !== undefined ? { dusting: o.dusting } : {}) };
  m.pieces = [...m.pieces.filter((p) => p.id !== piece.id), piece];
  Object.assign(m.files, files);
  return piece;
}

if (import.meta.main) {
  const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const usage = () => { console.log(readFileSync(import.meta.path, "utf8").split("\n").filter((l) => l.startsWith(" *    bun")).map((l) => l.slice(3)).join("\n")); process.exit(2); };
  try {
    const cmd = args.shift(), store = opt("--bake") ?? STORE;
    if (cmd === "list" && args.length === 1) console.log(list(read(args[0])).join("\n"));
    else if (cmd === "verify" && args.length === 2) console.log(`verified: ${verify(read(args[0]), args[1])} files, each its hash and size`);
    else if (cmd === "place" && args.length === 1) console.log(`placed and verified: ${place(args[0], store)} files beside ${basename(args[0])}`);
    else if (cmd === "add") {
      const room = opt("--room"), floors = opt("--floors")?.split(",").map(Number), id = opt("--id"), by = opt("--by"), from = opt("--from"), godot = opt("--godot");
      if (args.length !== 2 || !room || !floors?.length || floors.some((f) => !Number.isInteger(f) || f < 0)) usage();
      const p = await add(args[0], args[1], { room: room!, floors: floors!, id, store, by, from, godot });
      console.log(`added ${p.id}: ${p.file} (${p.bytes} bytes, ${p.meshes} meshes, ${p.lights} lights, ${p.images} images ${p.image_format?.join("/")})`);
    } else if (cmd === "add-all") {
      const replace = args.includes("--replace") ? (args.splice(args.indexOf("--replace"), 1), true) : false, by = opt("--by"), from = opt("--from"), godot = opt("--godot");
      if (args.length !== 2) usage();
      const ps = await addAll(args[0], args[1], { store, by, from, godot, replace }), m = read(args[0]);
      const bytes = Object.values(m.files).reduce((s, f) => s + f.bytes, 0);
      console.log(`added ${ps.length} pieces; the manifest names ${m.pieces.length} pieces in ${list(m).length} files, ${(bytes / 1048576).toFixed(1)} MB`);
    } else usage();
  } catch (e) {
    if (e instanceof Refused) { console.log(`refused: ${e.message}`); process.exit(1); }
    throw e;
  }
}
