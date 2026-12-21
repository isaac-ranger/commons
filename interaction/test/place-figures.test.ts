/**
 * A household's figures reach the page from a pinned tar.
 *
 * The .glb files are too big for git, so a household's avatars/ folder keeps figures.sha256 and a store keeps <sha256>.tar.
 * home/tools/place-figures.sh puts the tar's figures beside the bodies.json that names them; the installer runs it
 * for a household folder that has the pin, and the starter (tools/house.ts place-figures) does the same on any system. Earlier the install had no step at all, and an installed house drew pegs.
 */
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

mkdirSync(join(homedir(), ".cache"), { recursive: true });
const root = mkdtempSync(join(homedir(), ".cache", "v35-place-figures-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const WIN = process.platform === "win32";
const SCRIPT = join(import.meta.dir, "..", "..", "home", "tools", "place-figures.sh");
const HOUSE_TS = join(import.meta.dir, "..", "..", "tools", "house.ts");
const TAR = WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const sh = (...argv: string[]) => { const r = Bun.spawnSync(argv); return { code: r.exitCode, err: r.stderr.toString() }; };

// Two placers keep the same promises: the starter's (tools/house.ts, every system) and the installer's (place-figures.sh, where there is bash).
const placers: [string, (dir: string, store: string) => string[]][] = [["the starter's placer", (dir, store) => [process.execPath, HOUSE_TS, "place-figures", dir, store]]];
if (!WIN) placers.push(["the installer's placer", (dir, store) => ["bash", SCRIPT, dir, store]]);

/** A store holding one tar made from `members`, and a household avatars folder pinned to it. */
function pinned(name: string, members: Record<string, string>) {
  const src = join(root, name, "src"), store = join(root, name, "store"), dir = join(root, name, "avatars");
  for (const d of [src, store, dir]) mkdirSync(d, { recursive: true });
  for (const [file, body] of Object.entries(members)) writeFileSync(join(src, file), body);
  // A link out of the folder, where the system lets a test make one (Windows asks for a privilege a test doesn't have).
  try { symlinkSync(WIN ? "C:\\Windows\\win.ini" : "/etc/hostname", join(src, "elsewhere.glb")); } catch { /* no link on this system */ }
  expect(Bun.spawnSync([TAR, "-cf", join("..", "store", "figures.tar"), "."], { cwd: src }).exitCode).toBe(0);   // from inside: no drive letter for tar to misread
  const digest = new Bun.CryptoHasher("sha256").update(readFileSync(join(store, "figures.tar"))).digest("hex");
  renameSync(join(store, "figures.tar"), join(store, digest + ".tar"));
  writeFileSync(join(dir, "figures.sha256"), digest + "\n");
  writeFileSync(join(dir, "bodies.json"), '{"figures":{"ellis":{"file":"ellis.glb"}}}');
  return { store, dir, digest };
}

for (const [who, place] of placers) {
  const tag = who.includes("starter") ? "starter" : "installer";

  test(`${who}: the pinned figures are placed beside the record, and nothing else from the tar is`, () => {
    const { store, dir } = pinned(`placed-${tag}`, { "ellis.glb": "five stones", "wren.vrm": "river quartz", "bodies.json": "{}" });
    const r = sh(...place(dir, store));
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "ellis.glb"), "utf8")).toBe("five stones");
    expect(readFileSync(join(dir, "wren.vrm"), "utf8")).toBe("river quartz");
    expect(readFileSync(join(dir, "bodies.json"), "utf8")).toContain("ellis.glb");   // the folder's record, not the tar's
    expect(existsSync(join(dir, "elsewhere.glb"))).toBe(false);                      // a link out of the folder isn't placed
    expect(sh(...place(dir, store)).code).toBe(0);                                   // placed once; a second run has nothing to do
  });

  test(`${who}: a stored tar whose bytes differ from the pin is refused, and nothing is placed`, () => {
    const { store, dir, digest } = pinned(`differs-${tag}`, { "ellis.glb": "five stones" });
    writeFileSync(join(store, digest + ".tar"), "not the figures");
    const r = sh(...place(dir, store));
    expect(r.code).toBe(1);
    expect(r.err).toContain("differ from the folder's checksum");
    expect(existsSync(join(dir, "ellis.glb"))).toBe(false);
  });

  test(`${who}: a pin with no tar in the store says which file is missing`, () => {
    const { store, dir, digest } = pinned(`missing-${tag}`, { "ellis.glb": "five stones" });
    rmSync(join(store, digest + ".tar"));
    const r = sh(...place(dir, store));
    expect(r.code).toBe(3);   // "not here yet" has an exit of its own: a house may start without its pictures, and nothing else wrong may pass
    expect(r.err).toContain(digest + ".tar");
  });
}
