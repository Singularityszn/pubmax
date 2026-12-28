import { expect, it } from "vitest";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { harvestSource, isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { beerBoardServings, ownReadingDays } from "../scripts/lib/ownReadings.mjs";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";

const sourceUrl = "https://pinpint.io/pint-prices/pub/first-and-last-warrenpoint-osmn10890424304/";
const readAt = "2026-12-20T00:19:13.948Z";
const named = {
  venueId: "venue-uk-n10890424304", sourceUrl, drinkLabel: "Guinness", category: "beer", servingSize: "Not stated",
  observedAt: "2026-12-09", checkedAge: "reported 8 days ago", readAt, priceGbp: 4.8, currency: "GBP", receiptSha256: "a".repeat(64),
  osmId: "node/10890424304", basis: "named", reportCount: 1,
};
const headline = {
  ...named, drinkLabel: "Beer", servingSize: "Pint", observedAt: "2026-12-10", checkedAge: "7 days ago", basis: "pint",
};
const tracker = {
  ...named, sourceUrl: "https://www.pinttracker.com/pubs/dungannon", servingSize: "Pint", basis: "pint",
  checkedAge: "Sent in 7 Sep 2026", observedAt: "2026-09-07T12:05:17.445Z", drinkLabel: "Harp", priceGbp: 5,
};

function collect(rows: (typeof named)[], sourceId = "pinpint-uk", source = "PinPint") {
  return directoryPriceRows({ source, sourceId, rows, readAt }, sourceId);
}

it.each([
  ["pinpint-uk", "PinPint", sourceUrl, ["/@someone", "/mine", "/profile.html", "/supabase/db", "/pint-prices/pub/example/"]],
  ["pint-tracker-ni", "Pint Tracker", tracker.sourceUrl, ["/pubs/dublin", "/pubs/belfast/reviews", "/api/pubs", "/account", "/terms"]],
] as const)("keeps %s on its approved public price paths", (id, label, url, blocked) => {
  expect(harvestSource(id)).toMatchObject({ kind: "price-listing", label, firstParty: false, access: { allowed: true, checkedOn: "2026-12-20" } });
  expect(openDataSourceUrl(id, url).href).toBe(url);
  for (const path of [...blocked, url + "?edit=1", url + "#ratings", url.replace("https:", "http:"), url.replace(".com/", ".com.example/").replace(".io/", ".io.example/")]) {
    expect(() => openDataSourceUrl(id, path)).toThrow();
  }
});

it("uses PinPint town tables only to discover pubs, never as individual price evidence", () => {
  const id = "pinpint-uk";
  for (const town of ["belfast", "great-tew", "london", "cardiff", "edinburgh"]) {
    const path = `/pint-prices/${town}/`;
    const url = openDataSourceUrl(id, path, "discovery");
    expect(url.href).toBe("https://pinpint.io" + path);
    expect(() => openDataSourceUrl(id, path)).toThrow();
    expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(false);
    expect(collect([{ ...named, sourceUrl: url.href }])).toEqual([]);
  }
  for (const path of ["/pint-prices/dublin/", "/pint-prices/london/?edit=1", "/pint-prices/london/#ratings",
    "/pint-prices/london/profile/", "/pint-prices/county/down/", "/mine", "//elsewhere.test/pint-prices/london/"]) {
    expect(() => openDataSourceUrl(id, path, "discovery")).toThrow();
  }
  expect(() => openDataSourceUrl("pint-tracker-ni", "/pint-prices/london/", "discovery")).toThrow();
});

it("uses the six Northern Ireland counties and the national table only to find Pint Tracker towns", () => {
  const id = "pint-tracker-ni";
  const counties = ["antrim", "armagh", "derry", "down", "fermanagh", "tyrone"];
  for (const path of [...counties.map((county) => "/pubs/county/" + county), "/cheapest-pint/northern-ireland"]) {
    const url = openDataSourceUrl(id, path, "discovery");
    expect(url.href).toBe("https://www.pinttracker.com" + path);
    expect(() => openDataSourceUrl(id, path)).toThrow();
    expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(false);
    expect(collect([{ ...tracker, sourceUrl: url.href }], id, "Pint Tracker")).toEqual([]);
  }
  for (const path of [
    "/pubs/county/dublin", "/pubs/county/tyrone/reviews", "/pubs/county/derry?edit=1",
    "/pubs/county/antrim#ratings", "/pubs/county/armagh/profile", "/cheapest-pint/ireland",
    "/cheapest-pint/northern-ireland/more", "/pubs/belfast", "//elsewhere.test/pubs/county/down",
  ]) {
    expect(() => openDataSourceUrl(id, path, "discovery")).toThrow();
  }
});

it.each([
  "armoy", "balnamore", "bushmills", "castlewellan", "church-bay", "coleraine", "downpatrick", "glenavy", "portstewart",
])("accepts GBP rows on the public %s town table only", (town) => {
  const sourceUrl = "https://www.pinttracker.com/pubs/" + town;
  expect(openDataSourceUrl("pint-tracker-ni", sourceUrl).href).toBe(sourceUrl);
  expect(() => openDataSourceUrl("pint-tracker-ni", sourceUrl + "/reviews")).toThrow();
  const price = { ...tracker, sourceUrl };
  expect(collect([price, { ...price, currency: "EUR" }], "pint-tracker-ni", "Pint Tracker")).toEqual([price]);
});

it("keeps the Pint Tracker date and only takes Northern Ireland GBP pints", () => {
  const prices = [tracker, { ...tracker, servingSize: "Half pint" }, { ...tracker, currency: "EUR" },
    { ...tracker, sourceUrl: "https://www.pinttracker.com/pubs/dublin" }, { ...tracker, receiptSha256: "" }];
  expect(collect(prices, "pint-tracker-ni", "Pint Tracker")).toEqual([tracker]);
});

it("uses the PinPint single-report pint and keeps the independently dated named amount off the pin", () => {
  const rows = collect([named, headline]);
  expect(rows).toEqual([named, headline]);
  const output: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 };
  addListingSiteRows(rows, {
    owners: new Map(), servedRefs: new Set(["n10890424304"]), report,
    listing: { sourceId: "pinpint-uk", publisher: "PinPint" }, push: (row) => output.push(row),
  });
  const parsed = parseUkPriceBundleRows(output);
  expect(parsed).toHaveLength(2);
  const menu = parsed.find((row) => row.drinkLabel === "Guinness")!;
  expect(menu).toMatchObject({ servingSize: "Not stated", observedAt: "2026-12-09", menuOnly: true });
  expect(venueDisplayMenuUpdates([menu])).toMatchObject([{ drinkName: "Guinness", menuOnly: true, priceGbp: 4.8 }]);
  expect(currentBaseListedPint([menu])).toBeNull();
  expect(currentBaseListedPint(parsed)).toMatchObject({ priceGbp: 4.8, servingSize: "Pint", drinkLabel: "Beer", observedAt: "2026-12-10" });
});

it("rejects guessed measures, aggregates and wrong owner IDs in PinPint evidence", () => {
  expect(collect([named, { ...named, servingSize: "Pint" }, { ...named, osmId: "way/123" },
    { ...headline, drinkLabel: "Guinness" }, { ...headline, reportCount: 2 }, { ...headline, category: "wine" },
    { ...named, currency: "EUR" }, { ...named, receiptSha256: "bad" }])).toEqual([named]);
});

it("keeps a different unmeasured beer on a partial Belhaven list without restoring a duplicate", () => {
  const county = {
    ...named, venueId: "venue-uk-w107203632", osmId: "way/107203632",
    sourceUrl: "https://pinpint.io/pint-prices/pub/county-inn-peebles-osmw107203632/", drinkLabel: "Moretti",
  };
  const pub: UkPriceBundleRow = {
    venueId: county.venueId, name: "County Inn", category: "beer", drinkLabel: "Carling", servingSize: "Pint",
    priceGbp: 3.49, basis: null, sampleSize: null, lane: "site-harvest", standing: "listed", publisher: "belhaven.co.uk",
    sourceUrl: "https://www.belhaven.co.uk/pubs/scottish-borders/county-hotel", observedAt: "2026-12-19",
  };
  const output: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 };
  addListingSiteRows(collect([county, { ...county, drinkLabel: "Carling" }]), {
    owners: new Map(), servedRefs: new Set(["w107203632"]), report,
    listing: { sourceId: "pinpint-uk", publisher: "PinPint" }, push: (row) => output.push(row),
    baselineDays: ownReadingDays([pub], new Map()), beerBoards: beerBoardServings([pub], new Map()),
  });
  expect(parseUkPriceBundleRows(output)).toMatchObject([{ drinkLabel: "Moretti", servingSize: "Not stated", menuOnly: true }]);
  expect(currentBaseListedPint([pub, ...output])).toMatchObject({ drinkLabel: "Carling", priceGbp: 3.49 });
});
