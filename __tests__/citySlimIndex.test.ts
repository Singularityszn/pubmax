import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { defined } from "@/__tests__/helpers/defined";
import { buildCitySlim } from "@/scripts/build_city_slim_index.mjs";
import { CITIES } from "@/scripts/fetch_city_osm_pubs.mjs";
import { validateCityPackRow, validateCityVenuePacks } from "@/scripts/validate-data.mjs";

const ROOT = path.resolve(__dirname, "..");
const SLIM_PATH = path.join(ROOT, "public", "data", "cities", "manchester", "venues_slim.json");

const MANCHESTER_BBOX = {
  south: 53.38,
  west: -2.35,
  north: 53.55,
  east: -2.1,
};

it("keeps public venues in the Birmingham builder and excludes members' clubs", () => {
  const row = { lat: 52.48, lng: -1.89 };
  const { slim } = buildCitySlim(defined(CITIES.birmingham), { pubs: [
    { ...row, name: "Fixture Members Club", kind: "club" },
    { ...row, name: "Fixture Working Men's Club", kind: "bar" },
    { ...row, name: "Fixture Social Club" },
    { ...row, name: "Heartlands Club", osmId: "node/1946864088", kind: "bar" },
    { ...row, name: "Hall Green HG Club", id: "venue-bhm-9ix5to", kind: "bar" },
    { ...row, name: "The Crown Erdington", id: "venue-bhm-8b93dn", kind: "bar" },
    { ...row, name: "Fixture Shuffleboard Club", kind: "bar" },
    { ...row, name: "Fixture Arms", kind: "pub" },
  ] });
  expect(slim.map(({ name }: { name: string }) => name)).toEqual(["Fixture Shuffleboard Club", "Fixture Arms"]);
});

it("projects a reviewed pint onto the city pin for the exact venue identity", () => {
  const pub = { name: "Bundobust", address: "6, Mill Hill, Leeds, LS1 5DQ", lat: 53.7954782, lng: -1.5455559 };
  const row = {
    venueId: "venue-fla5g9", name: null, category: "beer",
    priceGbp: 6.5, lane: "drink-price-update", standing: "listed",
    sourceUrl: "https://bundobust.example/leeds/drinks", publisher: "Bundobust",
    observedAt: "2026-11-23", basis: null, sampleSize: null,
    drinkLabel: "Chai Stout", servingSize: "Pint",
  };
  const { slim } = buildCitySlim(defined(CITIES.leeds), {
    pubs: [pub, { ...pub, address: "10 Mill Hill", lat: 53.7959 }],
  }, [row]);
  expect(slim[0]).toMatchObject({ id: "venue-lds-1qq0i8s", cheapestPint: "Chai Stout", cheapestPrice: 6.5 });
  expect(slim[1]?.cheapestPrice).toBeNull();
  for (const observedAt of ["", "invalid", "2999-01-01"]) {
    const undated = buildCitySlim(defined(CITIES.leeds), { pubs: [pub] }, [{ ...row, observedAt }]).slim[0];
    expect(undated).toMatchObject({ cheapestPint: "Chai Stout", cheapestPrice: 6.5 });
    expect(undated).not.toHaveProperty("priceObservedAt");
  }
});

type SlimRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  cheapestPrice: number | null;
  borough: string;
  filterHints?: { searchText?: string };
};

describe("manchester city slim index", () => {
  it("exists as a built artifact", () => {
    expect(existsSync(SLIM_PATH)).toBe(true);
  });

  it("has >100 venues with unique city-prefixed ids, in-bounds coords and sourced prices", () => {
    const payload = JSON.parse(readFileSync(SLIM_PATH, "utf8")) as { rows?: SlimRow[] };
    const rows = payload.rows ?? [];
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(100);

    const ids = new Set<string>();
    for (const row of rows) {
      expect(typeof row.id).toBe("string");
      expect(row.id.startsWith("venue-mcr-")).toBe(true);
      expect(ids.has(row.id)).toBe(false);
      ids.add(row.id);

      expect(typeof row.name).toBe("string");
      expect(row.name.length).toBeGreaterThan(0);
      expect(Number.isFinite(row.lat)).toBe(true);
      expect(Number.isFinite(row.lng)).toBe(true);
      expect(row.lat).toBeGreaterThanOrEqual(MANCHESTER_BBOX.south);
      expect(row.lat).toBeLessThanOrEqual(MANCHESTER_BBOX.north);
      expect(row.lng).toBeGreaterThanOrEqual(MANCHESTER_BBOX.west);
      expect(row.lng).toBeLessThanOrEqual(MANCHESTER_BBOX.east);

      if (row.cheapestPrice !== null) {
        expect(comparablePint(row)).toBe(row.cheapestPrice);
      }
      expect(row.borough).toBe("Manchester");
      expect(typeof row.filterHints?.searchText).toBe("string");
      expect(row.filterHints!.searchText!.length).toBeGreaterThan(0);
    }
    expect(ids.size).toBe(rows.length);
  });

  it("publishes the Ford Madox Brown full pint and keeps its cheaper half off the pin", async () => {
    const id = "venue-mcr-h1zk6u";
    const { rows } = await ukPriceBundleRowsFor(id);
    const bud = rows.filter((row) => row.drinkLabel === "Bud Light" &&
      row.sourceUrl === "https://chneau.github.io/spooners/?venue=5613");
    expect(bud).toHaveLength(2);
    expect(bud).toEqual(expect.arrayContaining([
      expect.objectContaining({ servingSize: "Half pint", priceGbp: 1 }),
      expect.objectContaining({ servingSize: "Pint", priceGbp: 1.99 }),
    ]));
    const payload = JSON.parse(readFileSync(SLIM_PATH, "utf8")) as { rows: SlimRow[] };
    expect(payload.rows.find((row) => row.id === id)).toMatchObject({
      cheapestPrice: 1.99,
      cheapestPint: "Bud Light",
      measure: "pint",
      priceSource: "Spooners",
      priceObservedAt: "2026-11-19",
    });
  });

  it("accepts the eleven published canonical packs and their matching core shards", () => {
    expect(validateCityVenuePacks().ok).toBe(true);
  });

  const pricedPub = {
    id: "venue-mcr-h1zk6u", name: "The Ford Madox Brown",
    lat: 53.4582074, lng: -2.2266611, borough: "Manchester",
    cheapestPrice: 3.5, cheapestPint: "Guinness", measure: "pint",
    priceSource: "Guinndex", priceObservedAt: "2026-04-12",
    filterHints: { searchText: "the ford madox brown manchester" },
  };
  const bounds = { latMin: 53.38, lonMin: -2.35, latMax: 53.55, lonMax: -2.1 };

  it("accepts a sourced pint, an undated sourced pint and an unpriced pub", () => {
    expect(validateCityPackRow("manchester", pricedPub, new Set(), bounds)).toEqual([]);
    expect(validateCityPackRow("manchester", { ...pricedPub, priceObservedAt: undefined }, new Set(), bounds)).toEqual([]);
    expect(validateCityPackRow("manchester", { ...pricedPub, cheapestPrice: null }, new Set(), bounds)).toEqual([]);
  });

  it.each([
    { cheapestPrice: 0 },
    { cheapestPrice: -1 },
    { cheapestPrice: "3.50" },
    { cheapestPrice: undefined },
    { priceSource: "" },
    { measure: "half-pint" },
    { cheapestPint: "Guinness 330ml bottle" },
    { kind: "restaurant" },
    { kind: "bar" },
  ])("rejects a city price with invalid evidence: %j", (change) => {
    expect(validateCityPackRow("manchester", { ...pricedPub, ...change }, new Set(), bounds)).not.toEqual([]);
  });
});
