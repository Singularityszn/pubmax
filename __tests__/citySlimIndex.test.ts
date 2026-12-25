
import { describe, expect, it } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { buildCitySlim } from "@/scripts/build_city_slim_index.mjs";
import { CITIES } from "@/scripts/fetch_city_osm_pubs.mjs";
import { validateCityPackRow } from "@/scripts/validate-data.mjs";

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

describe("manchester city slim index", () => {
  const pricedPub = {
    id: "venue-mcr-h1zk6u", name: "The Ford Madox Brown",
    lat: 53.4582074, lng: -2.2266611, borough: "Manchester",
    cheapestPrice: 3.5, cheapestPint: "Guinness", measure: "pint",
    priceSource: "Guinndex", priceObservedAt: "2026-04-12",
    filterHints: { searchText: "the ford madox brown manchester" },
  };
  const bounds = { latMin: 53.38, lonMin: -2.35, latMax: 53.55, lonMax: -2.1 };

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
