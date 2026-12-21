import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { windowApi } from "../window-api.ts";
import { baseHouseAt } from "../base-house.ts";

// /api/house tells a page of the household it belongs to, and tells a visitor nothing of who lives here.
const root = join(import.meta.dir, "..", "..");
const HOUSEHOLD = {
  household: {
    humans: ["jo"], siblings: ["ellis"],
    approvers: { resources: ["jo"], irreversible: ["jo"] },
    colours: { jo: "saffron", ellis: "a colour the base has no word for" },
    rooms: { trailhead: { keeper: ["ellis"] } },
  },
};
function pageAs(name: string, verified: boolean) {
  return windowApi({
    walks: baseHouseAt(root).walks,
    layout: join(root, "godot", "data", "house_layout.json"),
    web: join(root, "home", "web"), live: join(tmpdir(), "no-live"), now: () => 0,
    backend: { ask: async (q: any) => (q.op === "whoami" ? { ok: true, name, verified } : { ok: false, why: "unused" }), listen: () => () => {} },
  });
}
async function houseAs(name: string, verified: boolean, file: string | null) {
  const before = process.env.COMMONS_HOUSE;
  process.env.COMMONS_HOUSE = file ?? join(tmpdir(), "no-such-household", "house.json");
  try {
    const r = await pageAs(name, verified)("/api/house", new Request("http://127.0.0.1/api/house"));
    expect(r.status).toBe(200);
    return (await r.json()) as any;
  } finally { if (before === undefined) delete process.env.COMMONS_HOUSE; else process.env.COMMONS_HOUSE = before; }
}
function withHousehold(fn: (file: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "household-")), file = join(dir, "house.json");
    writeFileSync(file, JSON.stringify(HOUSEHOLD));
    try { await fn(file); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}

test("a verified member of the household is told who lives here, with each colour's word and the base's display", withHousehold(async (file) => {
  const h = (await houseAs("jo", true, file)).household;
  expect(h.humans).toEqual(["jo"]);
  expect(h.siblings).toEqual(["ellis"]);
  expect(h.approvers).toEqual({ resources: ["jo"], irreversible: ["jo"] });
  expect(h.colours.jo).toEqual({ word: "saffron", hex: "#f4c430" });
  expect(h.colours.ellis).toEqual({ word: "a colour the base has no word for", hex: null });
  expect(h.rooms.trailhead).toEqual(["ellis"]);
}));

test("a visitor is told nothing of who lives here", withHousehold(async (file) => {
  const body = await houseAs("visitor-1", true, file);
  expect(body.household).toBeNull();
  expect(JSON.stringify(body)).not.toContain("saffron");
}));

test("a name the house can't vouch for is told nothing, even a member's", withHousehold(async (file) => {
  expect((await houseAs("jo", false, file)).household).toBeNull();
}));

test("a house with no household tells nobody anything, and assumes nobody", async () => {
  expect((await houseAs("jo", true, null)).household).toBeNull();
});

// The sample pages use the same plan a visitor gets, with no household's walks laid over it.
// Rebuild both files from this response whenever a way, a place or the plan changes.
test("the two sample maps agree with the base house a visitor can walk", withHousehold(async (file) => {
  const before = process.env.COMMONS_HOUSEHOLD_WALKS;
  try {
    delete process.env.COMMONS_HOUSEHOLD_WALKS;
    const plan = await houseAs("visitor-1", true, file);
    expect(plan.household).toBeNull();
    for (const dir of ["shared", "visit/fixtures"]) {
      const saved = await Bun.file(join(root, "home", "web", dir, "house.fixture.json")).json();
      expect(saved).toEqual(plan);
    }
  } finally {
    if (before !== undefined) process.env.COMMONS_HOUSEHOLD_WALKS = before;
  }
}));
