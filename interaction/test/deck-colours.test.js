// A name says nothing about the clothes a person wears or where they stand.
import { afterEach, expect, test } from "bun:test";
import { PEOPLE, setCrewColours } from "../../home/web/lake/hands.js";
import { figureFor, loadFigures } from "../../home/web/shared/figure-pick.js";

afterEach(() => setCrewColours(null));

test("the lamp and badge follow a colour between two households", () => {
  setCrewColours({colours:{ellis:{word:"Soft Rose"}, jo:{word:"green"}}});
  const rose = PEOPLE.ellis;
  expect(rose.light).toBe(0xff7660);
  expect(rose.tone).toBe(0x933a3a);
  expect(rose.mark).not.toBe(PEOPLE.jo.mark);
  expect(rose.job).toBeUndefined();
  setCrewColours({colours:{jo:{word:"soft rose"}}});
  expect(PEOPLE.jo).toEqual(rose);
  expect(PEOPLE.ellis).toBeUndefined();
  setCrewColours(null);
  expect(Object.keys(PEOPLE)).toEqual([]);
});

test("a new colour can use the display light, an unknown one keeps the plain coat", () => {
  setCrewColours({colours:{jo:{word:"cream",hex:"#fff0cf"},ellis:{word:"constructor",hex:null}}});
  expect(PEOPLE.jo.light).toBe(0xfff0cf);
  expect(PEOPLE.ellis).toBeUndefined();
  expect(PEOPLE.constructor).toBeUndefined();
  setCrewColours({colours:{ellis:{word:"black",hex:"#000000"}}});
  expect(PEOPLE.ellis.light).toBe(0);
});

test("the sea kit travels with the chosen figure", async () => {
  const catalog = await loadFigures(new URL("https://example.invalid/avatars/"), async (url) =>
    Response.json(url.pathname.includes("/household/")
      ? {figures:{ellis:{file:"with-satchel.glb",seaKit:true}}}
      : {generic:["plain"],figures:{plain:{file:"coat.glb"}}}));
  const atWheel = (name, choice) => figureFor(name, catalog, choice, {hands:true});
  expect(atWheel("ellis").seaKit).toBe(true);
  expect(atWheel("ellis", "plain").seaKit).toBeUndefined();
  expect(atWheel("jo")).toBeNull();   // nobody chose for jo, so no figure and no kit
});
