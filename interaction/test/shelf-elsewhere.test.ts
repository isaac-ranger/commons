/**
 * An installed house's page before the talk moves (the house first, the talk and each seat's tools after a clean
 * day). The person's asks and the fridge live with the talk, so a new house's page has neither, and an empty list there would read as
 * "nothing needs you", which would be false. Told so (COMMONS_SHELF_ELSEWHERE), the page says where
 * they still are instead of showing nothing. Red before the routes knew "elsewhere".
 */
import { expect, test } from "bun:test";
import { asksRoute, asksStore, fridgeRoute } from "../house-state.ts";
import { needsYou } from "../../home/web/shared/needs.js";

test("told the shelf is elsewhere, the asks and the fridge answer that, and never ask the talk or the store", async () => {
  const asked: string[] = [];
  const fetchSpy = (async (u: string) => { asked.push(String(u)); return Response.json({ tasks: [] }); }) as unknown as typeof fetch;
  const asks = asksRoute({ ...asksStore({ COMMONS_SHELF_ELSEWHERE: "1" }), dir: "/nonexistent" } as any);
  const fridge = fridgeRoute({ commons: "http://127.0.0.1:9", token: "t", fetch: fetchSpy, ...({ elsewhere: true } as any) });
  const a: any = await (await asks(new Request("http://w/api/asks"))).json();
  const f: any = await (await fridge(new Request("http://w/api/fridge"))).json();
  expect(a).toMatchObject({ ok: true, elsewhere: true, open: [] });
  expect(f).toMatchObject({ ok: true, elsewhere: true, notes: [] });
  expect(asked).toEqual([]);
});

test("Needs you counts nothing it can't see as none: a shelf kept elsewhere is named, not read as empty or as a failure", () => {
  const n: any = needsYou("jo", { ok: true, elsewhere: true, notes: [] }, { ok: true, elsewhere: true, open: [], answered: [] }, 6, ["jo"]);
  expect(n.count).toBe(0);
  expect(n.unknown).toEqual([]);
  expect(n.elsewhere).toEqual(["the fridge", "the asks"]);
  // the asks are the person's alone, so an agent looking hears only about the fridge
  expect((needsYou("birch", { ok: true, elsewhere: true, notes: [] }, { ok: true, elsewhere: true, open: [] }) as any).elsewhere).toEqual(["the fridge"]);
});
