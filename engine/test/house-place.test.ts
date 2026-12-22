/**
 * Where a house stands (`tools/house-place.ts`): resolving one plain answer into household.place + US feeds,
 * carrying them into a new house's world/house.json and house.conf, and ensuring the river bridge carries
 * unread silence once (at the jetty lantern) when no gauge is wired.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyHousePlace,
  distanceKm,
  feedEnvFromConf,
  looksLikeCoordinates,
  lookupHousePlace,
  parseLatLon,
  pickNearestGauge,
  readableSiteName,
} from "../../tools/house-place.ts";
import { writeSandboxCast } from "../../tools/house.ts";
import river, { lantern, riverCurrent } from "../src/world/kinds/river.ts";
import { closeHouses, doorHouse } from "./helpers/door-house.ts";

afterEach(closeHouses);

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("parseLatLon accepts leading +, Unicode minus, degree signs, N/S/E/W, and semicolon, rounding to a tenth", () => {
  expect(parseLatLon("45.5231, -122.6765")).toEqual({ lat: 45.5, lon: -122.7 });
  expect(parseLatLon("+40.0123,-80.0456")).toEqual({ lat: 40, lon: -80 });
  expect(parseLatLon("40.0123, \u221280.0456")).toEqual({ lat: 40, lon: -80 });
  expect(parseLatLon("40.0123; -80.0456")).toEqual({ lat: 40, lon: -80 });
  expect(parseLatLon("40.0123° N, 80.0456° W")).toEqual({ lat: 40, lon: -80 });
  expect(parseLatLon("51.5085 -0.1257")).toEqual({ lat: 51.5, lon: -0.1 });
  expect(parseLatLon("0.02, -0.02")).toEqual({ lat: 0, lon: 0 });
  expect(parseLatLon("Portland, OR")).toBeNull();
  expect(parseLatLon("95, 10")).toBeNull();
  expect(parseLatLon("10, 190")).toBeNull();
});

test("all five coordinate forms never leak exact digits to Open-Meteo or downstream APIs, and out-of-range pairs make zero calls", async () => {
  const checkedForms = [
    "+40.0123,-80.0456",
    "40.0123, \u221280.0456",
    "40.0123° N, 80.0456° W",
    "40.0123; -80.0456",
  ];
  for (const form of checkedForms) {
    const urls: string[] = [];
    const spyFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("0123") || url.includes("0456") || url.includes("geocoding-api")) {
        throw new Error(`leaked exact digits or called city search for ${form}: ${url}`);
      }
      if (url.startsWith("https://api.weather.gov/points/")) return new Response("Not Found", { status: 404 });
      if (url.startsWith("https://api.open-meteo.com/v1/forecast")) return jsonRes({ timezone: "America/New_York" });
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    const res = await lookupHousePlace(form, spyFetch, NOW);
    expect(res?.patch.place, form).toEqual({ lat: 40, lon: -80, tz: "America/New_York" });
    expect(urls, form).toEqual([
      "https://api.weather.gov/points/40.0,-80.0",
      "https://api.open-meteo.com/v1/forecast?latitude=40.0&longitude=-80.0&timezone=auto",
    ]);
  }

  // Out-of-range coordinates and unreadable degree/decimal strings are refused locally with zero network calls
  const calls: string[] = [];
  const record = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  for (const bad of ["40.0123, -200.0456", "95.1234, -80.0456", "40° 0' 44\" N, 80° 2' 44\" W", "+40.0123° N, -80.0456° W", "40.0123"]) {
    expect(looksLikeCoordinates(bad), bad).toBe(true);
    expect(await lookupHousePlace(bad, record), bad).toBeNull();
    expect(calls, bad).toEqual([]);
  }
  for (const ok of ["Portland, OR", "97201", "29 Palms, CA", "100 Mile House, BC", "Saint-Denis"]) {
    expect(looksLikeCoordinates(ok), ok).toBe(false);
  }
});

test("street addresses and fine postcodes stay here, including after a town name", async () => {
  const seen: string[] = [];
  const record = (async (input: string | URL | Request) => {
    seen.push(String(input));
    return jsonRes({ results: [] });
  }) as typeof fetch;
  for (const address of [
    "2727 Testtree Ave, Fictionville, WA", "17B Sample Street", "7, rue Exemple", "Beispielweg 42", "Unit 3, 20 Test Way",
    "Test Lane, Apt 3", "PO Box 44", "135 Broadway", "Testweg 17A, Example", "21B, Baker St", "123 Main St.", "１０１ Test Blvd", "12 Rue du Test, Paris",
    "Teststr. 5, Berlin", "Testplatz 12", "Testgatan 12b, Teststad", "Plaza de Prueba 3, Madrid", "3 impasse du Test", "4 Test Close", "12 Test Cir",
    "Via Prova, 10, Milano", "Calle Ejemplo, 5, Madrid", "Rua Exemplo, 12", "350 5th, New York", "17 Test Hill",
    "Testallee 34, Berlin", "Storgata 5, Oslo", "1 Test Loop", "Musterstr. 5", "12 Test Gardens", "8 Piazza Prova",
    "K1A-0B1", "EC1A 1BB", "SW1A 2AA", "London, sw1a2aa", "W1A 1AA", "K1A 0B1", "K1A0B1, Ottawa", "1012 AB", "1012ab", "90210-1234",
  ]) {
    expect(await lookupHousePlace(address, record), address).toBeNull();
    expect(seen, address).toEqual([]);
  }
  for (const town of ["Portland, OR", "97201", "29 Palms, CA", "100 Mile House, BC", "St. John's, NL", "Saint-Denis", "Straßeberg", "St. Louis, MO", "St. Paul 55101", "8001 Zürich", "25 de Mayo", "7 Mile Beach", "Broadway, 22815", "St Petersburg 33701"]) {
    seen.length = 0;
    await lookupHousePlace(town, record);
    expect(new URL(seen[0]!).searchParams.get("name"), town).toBe(town.split(",")[0]!);
  }
});

test("house place refuses locally with a useful hint and leaves the previous place in use", () => {
  const dir = mkdtempSync(join(tmpdir(), "house-place-command-"));
  try {
    const world = join(dir, "world"), calls = join(dir, "calls"), preload = join(dir, "observe.ts");
    const where = join(world, "house.json"), settings = join(dir, "house.conf");
    mkdirSync(world);
    const before = JSON.stringify({ household: { place: { lat: 50, lon: 1, tz: "UTC" } } });
    writeFileSync(join(world, "tokens.json"), "{}");
    writeFileSync(where, before);
    writeFileSync(settings, "port=19441\nfeeds=wind\n");
    writeFileSync(preload, `
      import { appendFileSync } from "node:fs";
      globalThis.fetch = async (url) => {
        appendFileSync(${JSON.stringify(calls)}, String(url) + "\\n");
        return Response.json({ results: [] });
      };
    `);
    const run = (value: string) => Bun.spawnSync([
      process.execPath, "--preload", preload, join(import.meta.dir, "../../tools/house.ts"), "place", "--dir", dir, value,
    ], { stdout: "pipe", stderr: "pipe" });
    for (const [input, why] of [["45.0123, -201.0456", "coordinates"], ["2727 Testtree Ave", "address"], ["SW1A 2AA", "postcode"]] as const) {
      writeFileSync(calls, "");
      const reply = run(input);
      expect(reply.exitCode).toBe(1);
      expect(reply.stderr.toString()).toContain(why);
      expect(reply.stderr.toString()).not.toContain(input);
      expect(readFileSync(calls, "utf8")).toBe("");
      expect(readFileSync(where, "utf8")).toBe(before);
      expect(readFileSync(settings, "utf8")).toBe("port=19441\nfeeds=wind\n");
    }
    // Prove that this is the command's fetch and that a normal lookup reaches it.
    run("Fictionville");
    expect(readFileSync(calls, "utf8")).toContain("name=Fictionville");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

test("readableSiteName formats ALL-CAPS USGS gauge titles cleanly while preserving US state codes", () => {
  expect(readableSiteName("WILLAMETTE RIVER AT PORTLAND, OR")).toBe("Willamette River at Portland, OR");
  expect(readableSiteName("Clear Creek near Town, CO")).toBe("Clear Creek near Town, CO");
});

const NOW = Date.parse("2026-12-22T01:00:00Z");

test("pickNearestGauge picks the closest fresh OGC site with valid discharge, skipping null/blank/wrong-unit/stale rows and keeping genuine zero", () => {
  const ogc = {
    features: [
      // Closest, but stale (>3h GAUGE_STALE_MIN)
      {
        properties: { monitoring_location_id: "USGS-14000000", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "50", time: "2026-12-21T21:30:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      // Closest fresh, but null / blank / boolean values must not coerce to 0
      {
        properties: { monitoring_location_id: "USGS-14000002", parameter_code: "00060", unit_of_measure: "ft^3/s", value: null, time: "2026-12-22T00:50:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      {
        properties: { monitoring_location_id: "USGS-14000003", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "  ", time: "2026-12-22T00:50:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      {
        properties: { monitoring_location_id: "USGS-14000004", parameter_code: "00060", unit_of_measure: "ft^3/s", value: false, time: "2026-12-22T00:50:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      // Wrong parameter or wrong unit
      {
        properties: { monitoring_location_id: "USGS-14000005", parameter_code: "00065", unit_of_measure: "ft", value: "4.2", time: "2026-12-22T00:50:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      // Closest fresh, but negative sentinel
      {
        properties: { monitoring_location_id: "USGS-14000001", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "-999999", time: "2026-12-22T00:45:00Z" },
        geometry: { type: "Point", coordinates: [-122.676, 45.523] },
      },
      // Farther valid gauge (~21 km east)
      {
        properties: { monitoring_location_id: "USGS-14142580", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "18.2", time: "2026-12-22T00:45:00Z" },
        geometry: { type: "Point", coordinates: [-122.400, 45.512] },
      },
      // Closer valid gauge (~1 km away)
      {
        properties: { monitoring_location_id: "USGS-14211720", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "21400", time: "2026-12-22T00:50:00Z" },
        geometry: { type: "Point", coordinates: [-122.669, 45.517] },
      },
    ],
  };
  const best = pickNearestGauge(ogc, 45.523, -122.676, NOW);
  expect(best?.site).toBe("14211720");
  expect(best!.km).toBeLessThan(2);
  expect(distanceKm(45.523, -122.676, 45.512, -122.400)).toBeGreaterThan(20);

  // Genuine numeric and string zero discharge readings are kept
  const dry = {
    features: [
      { properties: { monitoring_location_id: "USGS-14211721", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "0.00", time: "2026-12-22T00:50:00Z" }, geometry: { type: "Point", coordinates: [-122.670, 45.520] } },
      { properties: { monitoring_location_id: "USGS-14211722", parameter_code: "00060", unit_of_measure: "ft^3/s", value: 0, time: "2026-12-22T00:50:00Z" }, geometry: { type: "Point", coordinates: [-122.675, 45.523] } },
    ],
  };
  expect(pickNearestGauge(dry, 45.523, -122.676, NOW)?.site).toBe("14211722");
});

test("lookupHousePlace resolves a US city into place, nearest weather.gov station, and nearest USGS OGC river gauge", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://geocoding-api.open-meteo.com/")) {
      return jsonRes({
        results: [{ name: "Portland", admin1: "Oregon", country: "United States", country_code: "US", latitude: 45.52345, longitude: -122.67621, timezone: "America/Los_Angeles" }],
      });
    }
    if (url.startsWith("https://api.weather.gov/points/")) {
      return jsonRes({
        properties: { timeZone: "America/Los_Angeles", observationStations: "https://api.weather.gov/gridpoints/PQR/113,104/stations" },
      });
    }
    if (url === "https://api.weather.gov/gridpoints/PQR/113,104/stations") {
      return jsonRes({
        features: [{ properties: { stationIdentifier: "KPDX", name: "Portland International Airport" } }],
      });
    }
    if (url.startsWith("https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items")) {
      return jsonRes({
        features: [{
          properties: { monitoring_location_id: "USGS-14211720", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "21400", time: "2026-12-22T00:50:00Z" },
          geometry: { type: "Point", coordinates: [-122.669, 45.517] },
        }],
      });
    }
    if (url.startsWith("https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items")) {
      return jsonRes({
        features: [{ properties: { id: "USGS-14211720", monitoring_location_name: "WILLAMETTE RIVER AT PORTLAND, OR" } }],
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const res = await lookupHousePlace("Portland, OR", fakeFetch, NOW);
  expect(res).not.toBeNull();
  expect(res!.patch.place).toEqual({ lat: 45.5, lon: -122.7, tz: "America/Los_Angeles" });
  expect(res!.patch.feeds?.weather?.station).toBe("KPDX");
  expect(res!.patch.feeds?.river).toEqual({ site: "14211720", source: "Willamette River at Portland, OR (USGS 14211720)" });
  expect(res!.liveFeeds).toEqual(["wind", "fog", "river"]);
  expect(calls.some((u) => u.includes("open-meteo"))).toBe(true);
});

test("two typed places inside the same tenth give the exact same patch and every outbound URL carries only rounded coordinates", async () => {
  const run = async (typed: string) => {
    const urls: string[] = [];
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith("https://api.weather.gov/points/")) {
        return jsonRes({
          properties: { timeZone: "America/Los_Angeles", observationStations: "https://api.weather.gov/gridpoints/PQR/113,104/stations" },
        });
      }
      if (url === "https://api.weather.gov/gridpoints/PQR/113,104/stations") {
        return jsonRes({
          features: [{ properties: { stationIdentifier: "KPDX", name: "Portland International Airport" } }],
        });
      }
      if (url.startsWith("https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items")) {
        // Two gauges on opposite sides of the 45.5, -122.7 square: unrounded coords would split them, rounded picks one.
        return jsonRes({
          features: [
            { properties: { monitoring_location_id: "USGS-14000010", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "100", time: "2026-12-22T00:50:00Z" }, geometry: { type: "Point", coordinates: [-122.66, 45.53] } },
            { properties: { monitoring_location_id: "USGS-14000020", parameter_code: "00060", unit_of_measure: "ft^3/s", value: "200", time: "2026-12-22T00:50:00Z" }, geometry: { type: "Point", coordinates: [-122.71, 45.49] } },
          ],
        });
      }
      if (url.startsWith("https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items")) {
        return jsonRes({ features: [{ properties: { id: "USGS-14000020", monitoring_location_name: "SOUTH RIVER, OR" } }] });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const res = await lookupHousePlace(typed, fakeFetch, NOW);
    return { res, urls };
  };

  const a = await run("45.5312, -122.6618");
  const b = await run("45.4799, -122.7384");
  expect(a.res!.patch).toEqual(b.res!.patch);
  expect(a.res!.patch.place).toEqual({ lat: 45.5, lon: -122.7, tz: "America/Los_Angeles" });
  expect(a.urls).toEqual(b.urls);
  expect(a.urls.find((u) => u.includes("api.weather.gov/points/"))).toBe("https://api.weather.gov/points/45.5,-122.7");
  expect(a.urls.find((u) => u.includes("latest-continuous/items"))).toContain("bbox=-123.1,45.1,-122.3,45.9");
  for (const u of [...a.urls, ...b.urls]) {
    expect(u).not.toContain("5312");
    expect(u).not.toContain("6618");
    expect(u).not.toContain("4799");
    expect(u).not.toContain("7384");
  }
});

test("lookupHousePlace disambiguates comma-qualified cities like 'Portland, ME' and 'Washington, DC'", async () => {
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("https://geocoding-api.open-meteo.com/")) {
      return jsonRes({
        results: [
          { name: "Portland", admin1: "Oregon", country: "United States", country_code: "US", latitude: 45.5234, longitude: -122.6762, timezone: "America/Los_Angeles" },
          { name: "Portland", admin1: "Maine", country: "United States", country_code: "US", latitude: 43.6574, longitude: -70.2589, timezone: "America/New_York" },
        ],
      });
    }
    if (url.startsWith("https://api.weather.gov/points/")) return new Response("Not Found", { status: 404 });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const res = await lookupHousePlace("Portland, ME", fakeFetch, NOW);
  expect(res?.patch.place).toEqual({ lat: 43.7, lon: -70.3, tz: "America/New_York" });
  expect(res?.label).toContain("Maine");
});

test("lookupHousePlace outside the US sets place (for sun & sky) and plainly leaves wind and river unknown", async () => {
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("https://geocoding-api.open-meteo.com/")) {
      return jsonRes({
        results: [{ name: "London", admin1: "England", country: "United Kingdom", country_code: "GB", latitude: 51.50853, longitude: -0.12574, timezone: "Europe/London" }],
      });
    }
    if (url.startsWith("https://api.weather.gov/points/")) return new Response("Not Found", { status: 404 });
    throw new Error(`unexpected fetch: ${url}`);
  }) as typeof fetch;

  const res = await lookupHousePlace("London", fakeFetch);
  expect(res).not.toBeNull();
  expect(res!.patch.place).toEqual({ lat: 51.5, lon: -0.1, tz: "Europe/London" });
  expect(res!.patch.feeds).toBeUndefined();
  expect(res!.liveFeeds).toEqual([]);
  expect(res!.notes.join(" ")).toContain("US-only");
});

test("lookupHousePlace skips geocoding for raw lat,lon and resolves timezone via weather.gov in the US or Open-Meteo elsewhere", async () => {
  const seen: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    if (url.startsWith("https://api.weather.gov/points/")) return new Response("Not Found", { status: 404 });
    if (url.startsWith("https://api.open-meteo.com/v1/forecast")) return jsonRes({ timezone: "Asia/Tokyo" });
    throw new Error(`unexpected fetch: ${url}`);
  }) as typeof fetch;

  const res = await lookupHousePlace("35.6895, 139.6917", fakeFetch);
  expect(res!.patch.place).toEqual({ lat: 35.7, lon: 139.7, tz: "Asia/Tokyo" });
  expect(seen.some((u) => u.includes("geocoding-api"))).toBe(false);
  expect(seen.find((u) => u.includes("open-meteo.com/v1/forecast"))).toContain("latitude=35.7&longitude=139.7");
});

test("lookupHousePlace makes no network calls when skipped (empty input)", async () => {
  let calls = 0;
  const record = (async (_url: string | URL | Request) => { calls++; return new Response(); }) as typeof fetch;
  expect(await lookupHousePlace("   ", record)).toBeNull();
  expect(calls).toBe(0);
});

test("feedEnvFromConf turns saved house.conf feeds into world env flags", () => {
  expect(feedEnvFromConf("port=18880\nfeeds=wind,fog,river\n")).toEqual({
    COMMONS_WORLD_WIND: "live",
    COMMONS_WORLD_FOG: "live",
    COMMONS_WORLD_RIVER: "live",
  });
  expect(feedEnvFromConf("port=18880\nfeeds=wind,fog\n")).toEqual({
    COMMONS_WORLD_WIND: "live",
    COMMONS_WORLD_FOG: "live",
  });
  expect(feedEnvFromConf("port=18880\npictures=no\n")).toEqual({});
});

test("writeSandboxCast writes household.place and household.feeds from placePatch into world/house.json", async () => {
  const dir = mkdtempSync(join(tmpdir(), "house-place-cast-"));
  try {
    const root = join(dir, "root"), sb = join(dir, "sb");
    mkdirSync(join(root, "engine"), { recursive: true }); mkdirSync(sb);
    writeFileSync(join(root, "engine", "house.json"), JSON.stringify({ rooms: [], household: {} }));
    await writeSandboxCast(sb, root, "sam:Sam:human,kit:Kit:agent", {
      place: { lat: 45.5235, lon: -122.6762, tz: "America/Los_Angeles" },
      feeds: {
        weather: { station: "KPDX", source: "weather.gov", visibility_source: "KPDX visibility", wind_source: "KPDX wind report" },
        river: { site: "14211720", source: "Willamette River at Portland, OR (USGS 14211720)" },
      },
    });
    const written = JSON.parse(readFileSync(join(sb, "house.json"), "utf8"));
    expect(written.household.place).toEqual({ lat: 45.5235, lon: -122.6762, tz: "America/Los_Angeles" });
    expect(written.household.feeds.weather.station).toBe("KPDX");
    expect(written.household.feeds.river.site).toBe("14211720");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applyHousePlace sets, updates (clearing stale US feeds when moving abroad), and forgets place cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "house-place-apply-"));
  try {
    const worldDir = join(dir, "world");
    mkdirSync(worldDir, { recursive: true });
    const housePath = join(worldDir, "house.json");
    writeFileSync(housePath, JSON.stringify({ rooms: [], household: { humans: ["jo"], siblings: ["ellis"] } }));

    applyHousePlace(dir, {
      place: { lat: 45.5234, lon: -122.6762, tz: "America/Los_Angeles" },
      feeds: {
        weather: { station: "KPDX", source: "weather.gov", visibility_source: "KPDX visibility", wind_source: "KPDX wind report" },
        river: { site: "14211720", source: "Willamette River at Portland, OR (USGS 14211720)" },
      },
    });
    let hh = JSON.parse(readFileSync(housePath, "utf8")).household;
    expect(hh.humans).toEqual(["jo"]);
    expect(hh.place).toEqual({ lat: 45.5, lon: -122.7, tz: "America/Los_Angeles" });
    expect(hh.feeds.weather.station).toBe("KPDX");
    expect(hh.feeds.river.site).toBe("14211720");

    // Moving outside the US replaces place and clears old US feeds instead of stranding them
    applyHousePlace(dir, { place: { lat: 51.5085, lon: -0.1257, tz: "Europe/London" } });
    hh = JSON.parse(readFileSync(housePath, "utf8")).household;
    expect(hh.place).toEqual({ lat: 51.5, lon: -0.1, tz: "Europe/London" });
    expect(hh.feeds).toBeUndefined();

    // Forgetting clears place and feeds while keeping the household intact
    applyHousePlace(dir, null);
    hh = JSON.parse(readFileSync(housePath, "utf8")).household;
    expect(hh.place).toBeUndefined();
    expect(hh.feeds).toBeUndefined();
    expect(hh.humans).toEqual(["jo"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("river bridge carries unread silence once (at the jetty lantern) when no gauge is wired", async () => {
  for (const spot of ["river/south-end", "river/mid-bridge", "river/bank"]) {
    const { door } = doorHouse({ home: spot, at: Date.UTC(2026, 11, 21, 18, 0, 0), kinds: [river, lantern, riverCurrent] });
    const look = await door.look();
    expect(look.ok, spot).toBe(true);
    expect(look.text, spot).toContain("The jetty lantern burns cool and dim: the room has no recent reading");
    expect(look.text, spot).not.toContain("the gauge has not spoken lately");
  }
});
