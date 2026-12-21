/**
 * A held folder keeps its promises both ways: through the kernel's own handle where Linux has one, and by identity where a Mac
 * or Windows has none (COMMONS_HELD_BY_IDENTITY=1 walks that way here). Each case runs both ways: a folder reached through a link
 * is refused, a link inside it is never opened, and a folder swapped after it was held is never read.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { closeSync, mkdirSync, mkdtempSync, readSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byKernel, holdFolder, letGo, listIn, openIn } from "../held-folder.ts";
import { shownRoute } from "../shown.ts";
import { unsafeToKeepOnWindows } from "../whereabouts-service.ts";

const before = process.env["COMMONS_HELD_BY_IDENTITY"];
afterEach(() => { if (before === undefined) delete process.env["COMMONS_HELD_BY_IDENTITY"]; else process.env["COMMONS_HELD_BY_IDENTITY"] = before; });

const textOf = (fd: number) => { const b = Buffer.alloc(64); const n = readSync(fd, b, 0, 64, null); return b.subarray(0, n).toString(); };
const place = () => {
  const top = mkdtempSync(join(tmpdir(), "held-"));
  mkdirSync(join(top, "real")); writeFileSync(join(top, "real", "note.txt"), "the note");
  writeFileSync(join(top, "elsewhere.txt"), "not this one");
  symlinkSync(join(top, "elsewhere.txt"), join(top, "real", "link.txt"));
  symlinkSync(join(top, "real"), join(top, "linked"));
  return top;
};

for (const way of ["kernel", "identity"] as const) {
  describe(`held by ${way}`, () => {
    const setWay = () => { process.env["COMMONS_HELD_BY_IDENTITY"] = way === "identity" ? "1" : "0"; };

    test("a plain folder is held, listed, and a plain file in it opened", () => {
      setWay(); const top = place();
      try {
        if (way === "kernel" && !byKernel()) return;   // a machine with no /proc walks only the identity way
        expect(byKernel()).toBe(way === "kernel");
        const h = holdFolder(join(top, "real"))!;
        expect(h).not.toBeNull();
        const d = listIn(h)!; const names: string[] = []; for (let e; (e = d.readSync());) names.push(e.name); d.closeSync();
        expect(names.sort()).toEqual(["link.txt", "note.txt"]);
        const o = openIn(h, "note.txt")!;
        expect(o.st.isFile()).toBe(true); expect(textOf(o.fd)).toBe("the note"); closeSync(o.fd);
        letGo(h);
      } finally { rmSync(top, { recursive: true, force: true }); }
    });

    test("a link inside the folder is never opened, and no name reaches outside it", () => {
      setWay(); const top = place();
      try {
        const h = holdFolder(join(top, "real"))!;
        expect(openIn(h, "link.txt")).toBeNull();
        expect(openIn(h, "../elsewhere.txt")).toBeNull();
        expect(openIn(h, "..")).toBeNull();
        expect(openIn(h, "missing.txt")).toBeNull();
        letGo(h);
      } finally { rmSync(top, { recursive: true, force: true }); }
    });

    test("a folder that is itself a link is refused; one under a linked folder only when it must be exact", () => {
      setWay(); const top = place();
      try {
        expect(holdFolder(join(top, "linked"))).toBeNull();
        expect(holdFolder(join(top, "linked"), { exact: false })).toBeNull();   // the folder itself is the link
        mkdirSync(join(top, "real", "inner"));
        expect(holdFolder(join(top, "linked", "inner"))).toBeNull();            // exact: a link above it is somewhere else
        const loose = holdFolder(join(top, "linked", "inner"), { exact: false });
        expect(loose).not.toBeNull(); letGo(loose!);
      } finally { rmSync(top, { recursive: true, force: true }); }
    });

    test("a folder swapped after it was held is never read", () => {
      setWay(); const top = place();
      try {
        const h = holdFolder(join(top, "real"))!;
        renameSync(join(top, "real"), join(top, "moved"));
        mkdirSync(join(top, "real")); writeFileSync(join(top, "real", "note.txt"), "a swapped-in note");
        expect(openIn(h, "note.txt")).toBeNull();
        letGo(h);
      } finally { rmSync(top, { recursive: true, force: true }); }
    });

    test("shown files: a plain item is sent, a linked item and a linked store are not", async () => {
      setWay(); const top = mkdtempSync(join(tmpdir(), "shown-")), id = "abcdefghijklmnopqrst";
      try {
        mkdirSync(join(top, "store", id), { recursive: true });
        writeFileSync(join(top, "store", id, "0-hello.txt"), "hello");
        writeFileSync(join(top, "secret.txt"), "not shown");
        symlinkSync(join(top, "secret.txt"), join(top, "store", id, "1-secret.txt"));
        symlinkSync(join(top, "store"), join(top, "linked-store"));
        const ask = (dir: string, n: string) => shownRoute({ dir })(new Request(`http://127.0.0.1/shown/${id}/${n}`), `/shown/${id}/${n}`);
        const r = ask(join(top, "store"), "0");
        expect(r.status).toBe(200); expect(await r.text()).toBe("hello");
        expect(ask(join(top, "store"), "1").status).toBe(404);
        expect(ask(join(top, "linked-store"), "0").status).toBe(404);
      } finally { rmSync(top, { recursive: true, force: true }); }
    });
  });
}

// The world's folder check on Windows, walked here with a stand-in profile: only inside the person's own profile, never a link.
test("on Windows the house keeps its state only inside the person's own profile", () => {
  const top = mkdtempSync(join(tmpdir(), "profile-"));
  try {
    const profile = join(top, "you"), outside = join(top, "elsewhere");
    mkdirSync(join(profile, "commons-house", "world"), { recursive: true }); mkdirSync(outside);
    expect(unsafeToKeepOnWindows(join(profile, "commons-house", "world", "world.db"), profile)).toBeNull();
    expect(unsafeToKeepOnWindows(join(outside, "world.db"), profile)).toContain("isn't inside your own profile folder");
    expect(unsafeToKeepOnWindows(join(top, "you-too", "world.db"), profile)).not.toBeNull();   // a sibling whose name starts the same
    writeFileSync(join(outside, "real.db"), "");
    symlinkSync(join(outside, "real.db"), join(profile, "commons-house", "world", "linked.db"));
    expect(unsafeToKeepOnWindows(join(profile, "commons-house", "world", "linked.db"), profile)).toContain("is a link");
    expect(unsafeToKeepOnWindows(join(profile, "x.db"), "")).toContain("no profile folder");
  } finally { rmSync(top, { recursive: true, force: true }); }
});
