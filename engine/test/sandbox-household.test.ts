/**
 * A trial house's own house.json (the starter writes it once, at the first `up`) keeps what the base household says beyond
 * who lives there: where the house stands (household.place) and what it reads of the weather (household.feeds). The cast decides
 * who is who, and only that. Before 12-20 the household block was written fresh from the cast, and a house placed by its household
 * came up at Greenwich with no wind.
 *
 * The test runs the same house writer the starter runs (writeSandboxCast in tools/house.ts), against a base whose
 * engine/house.json names a place and a station, without starting a world. The page test below then starts a real trial house.
 */
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { windowLink } from "../../interaction/caller.ts";
import { addMember, castLine, findMember } from "../../tools/house-cast.ts";
import { writeSandboxCast } from "../../tools/house.ts";
import { bareEnv, removeTrialFolder, trialCommand } from "./helpers/trial.ts";

async function trialHousehold(base: Record<string, unknown>, cast?: string) {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-household-"));
  try {
    const root = join(dir, "root"), sb = join(dir, "sb");
    mkdirSync(join(root, "engine"), { recursive: true }); mkdirSync(sb);
    writeFileSync(join(root, "engine", "house.json"), JSON.stringify(base));
    await writeSandboxCast(sb, root, cast);
    return JSON.parse(readFileSync(join(sb, "house.json"), "utf8")).household;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const placed = {
  rooms: {},
  household: {
    humans: ["jo"], siblings: ["ellis"], approvers: { resources: ["jo"], irreversible: ["jo"] },
    rooms: { trailhead: { keeper: ["ellis"] } }, colours: { jo: "saffron", ellis: "slate blue" },
    place: { lat: 40.71, lon: -74.01, tz: "America/New_York" },
    feeds: { weather: { station: "KNYC", source: "weather.gov", wind_source: "the park's wind report" } },
  },
};

test("a trial house keeps the place and the station its base household gives it", async () => {
  const h = await trialHousehold(placed);
  expect(h.place).toEqual(placed.household.place);
  expect(h.feeds).toEqual(placed.household.feeds);
  expect(h.humans).toEqual(["jo"]);
  expect(h.siblings).toEqual(["ellis"]);
});

test("the cast still decides who is who: people, keepers and colours come from the cast, the place from the base", async () => {
  const h = await trialHousehold(placed, "sam:Sam:human,kit:Kit:agent");
  expect(h.humans).toEqual(["sam"]);
  expect(h.siblings).toEqual(["kit"]);
  expect(h.approvers).toEqual({ resources: ["sam"], irreversible: ["sam"] });
  expect(h.rooms).toEqual({});      // ellis kept the trailhead; ellis isn't in this cast
  expect(h.colours).toEqual({});
  expect(h.place).toEqual(placed.household.place);
});

test("a base with no place gives a trial house none", async () => {
  const { place, feeds, ...unplaced } = placed.household;
  const h = await trialHousehold({ ...placed, household: unplaced });
  expect(h.place).toBeUndefined();
  expect(h.feeds).toBeUndefined();
});

async function withNames(person: string, agent: string, check: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "household-names-"));
  try {
    const world = join(dir, "world");
    mkdirSync(world);
    await writeSandboxCast(world, join(import.meta.dir, "..", ".."), castLine(person, agent));
    check(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("sign-in keeps exact spellings distinct and refuses an ambiguous short name", () =>
  withNames("Remy", "Lyn River", (dir) => {
    const id = addMember(dir, "Rémy", "person");
    expect(id).not.toBe("remy");
    expect(findMember(dir, "Rémy")?.id).toBe(id);
    expect(findMember(dir, id)?.display).toBe("Rémy");
    expect(findMember(dir, "Remy")?.id).toBe("remy");
    expect(findMember(dir, "Rèmy")).toBeNull();

    expect(findMember(dir, "Lyn")?.id).toBe("lyn-river");
    addMember(dir, "Lyn Harbour", "person");
    expect(findMember(dir, "Lyn")).toBeNull();
    expect(findMember(dir, "Lyn River")?.kind).toBe("agent");
    expect(findMember(dir, "lyn-harbour")?.kind).toBe("human");
  }));

test("a fallback id for a name in another script never stands for a different name", () =>
  withNames("春", "Finch", (dir) => {
    expect(findMember(dir, "春")?.id).toBe("resident");
    expect(findMember(dir, "resident")?.display).toBe("春");
    for (const other of ["秋", "Женя", "???"]) expect(findMember(dir, other)).toBeNull();
    const id = addMember(dir, "Женя", "person");
    expect(findMember(dir, "ЖЕНЯ")?.id).toBe(id);
    expect(findMember(dir, id)?.display).toBe("Женя");
  }));

// Read the identity the page actually uses. The welcome line alone can name the right person while the page opens as someone else.
const sam = "sam:Sam:human", kit = "kit:Kit:agent", guest = "visitor-1:A visitor:human";
for (const cast of [[sam, kit, guest], [kit, guest, sam], [guest, sam, kit]]) {
  test(`the one-person page opens as Sam with ${cast[0]!.split(":")[0]} first in the cast`, async () => {
    const dir = mkdtempSync(join(homedir(), ".v35-cast-")); // the starter keeps state outside /tmp
    const base = 25200 + (process.pid % 500) * 4;
    const trial = (...args: string[]) => Bun.spawnSync(trialCommand(...args, "--dir", dir, "--port", String(base)), {
      env: { ...bareEnv(), HOME: dir, COMMONS_SANDBOX_CAST: cast.join(",") }, stdout: "pipe", stderr: "pipe",
    });
    try {
      const up = trial("up");
      if (up.exitCode !== 0) throw new Error(`trial house failed: ${up.stderr.toString()}${up.stdout.toString()}`);
      // A redirect can work even if the browser then gets a 404 for every file on disk.
      const porch = "http://127.0.0.1:" + (base + 3);
      const entry = await fetch(porch + "/");
      expect(entry.status).toBe(200);
      expect(await entry.text()).toContain("visit.js");
      const signed = await fetch(trial("key", "sam").stdout.toString().trim(), { redirect: "manual" });
      expect(signed.status).toBe(302);
      expect(new URL(signed.headers.get("location")!, porch).href).toBe(entry.url);
      const porchPath = new URL("../", entry.url).pathname;
      expect(porchPath).not.toBe("/");
      expect(signed.headers.get("set-cookie")).toContain("Path=" + porchPath + ";");
      for (const path of ["/visit/visit.css", "/visit/visit.js", "/base/ground/world.json"]) {
        const response = await fetch(porch + porchPath + path.slice(1));
        expect(response.status).toBe(200);
        await response.body?.cancel();
      }
      const link = windowLink(dir, base + 2);
      const login = await fetch(link, { redirect: "manual" });
      expect(login.status).toBe(302);
      const home = new URL(login.headers.get("location")!, link);
      const windowPath = new URL("../", home).pathname;
      expect(windowPath).not.toBe("/");
      expect(windowPath).not.toBe(porchPath);
      expect(login.headers.get("set-cookie")).toContain("Path=" + windowPath + ";");
      const me = new URL("../api/me", home);
      expect((await fetch(me)).status).toBe(403);
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      const built = await fetch(home, { headers: { cookie } });
      expect(built.status).toBe(200);
      expect(await built.text()).toContain("app.js");
      const page = await fetch(me, { headers: { cookie } });
      expect(await page.json()).toMatchObject({ ok: true, verified: true, name: "sam" });
      expect((await fetch(link, { redirect: "manual" })).status).toBe(403);
      expect(up.stdout.toString()).toContain("key sam ");
      expect(up.stdout.toString()).toMatch(/\/built\/index\.html\s+\(as sam\)/);
    } finally {
      trial("down");
      await removeTrialFolder(dir);
    }
  }, 120_000);
}
