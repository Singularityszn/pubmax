import { expect, it } from "vitest";
import { isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";

const source = "London Pint Finder";
const sourceId = "london-pint-finder";
const readAt = "2026-12-20T00:53:30.105Z";
const packaged = {
  sourceUrl: "https://londonpintfinder.com/pub/the-horniman-node247957492/",
  venueId: "venue-uk-n247957492", osmId: "node/247957492",
  drinkLabel: "Bulmers Original", servingSize: "500ml", category: "other", priceGbp: 6.85,
  readAt, observedAt: "2026-07-24", currency: "GBP", receiptSha256: "a".repeat(64),
  basis: "packaged-menu", checkedAge: "Menu as of 2026-07-24", headlineStatus: "approx",
};
const pint = {
  ...packaged, venueId: "venue-7ytgs9", osmId: "way/341419642",
  sourceUrl: "https://londonpintfinder.com/pub/the-latchmere-way341419642/",
  category: "beer", servingSize: "Pint", drinkLabel: "Amstel", priceGbp: 5.80,
  basis: "headline", headlineStatus: "exact", dateBasis: "read", observedAt: readAt, checkedAge: "Page read",
};

function accepted(rows: (typeof packaged)[]) {
  return directoryPriceRows({ source, sourceId, readAt, rows }, sourceId);
}

function listed(rows: (typeof packaged)[], pinnedKeys = new Set<string>(), servedRefs = new Set(["n247957492"])) {
  const output: UkPriceBundleRow[] = [];
  addListingSiteRows(accepted(rows), {
    listing: { sourceId, publisher: source }, owners: new Map(), servedRefs, pinnedKeys,
    report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
    push: (row) => output.push(row),
  });
  return parseUkPriceBundleRows(output);
}

it("keeps the London offers index and the unmapped Roundabout out of pub prices", () => {
  for (const path of ["/happy-hour/", "/pub/the-roundabout-manualroundabout-old-street/"]) {
    const sourceUrl = openDataSourceUrl(sourceId, path, "discovery").href;
    expect(sourceUrl).toBe("https://londonpintfinder.com" + path);
    expect(() => openDataSourceUrl(sourceId, path)).toThrow();
    expect(isHarvestableDrinkUpdateUrl(sourceUrl)).toBe(false);
    expect(accepted([{ ...pint, sourceUrl }])).toEqual([]);
  }
  for (const path of ["/happy-hour/?edit=1", "/account/", "/pub/the-next-manual/", "/happy-hour/owner/"]) {
    expect(() => openDataSourceUrl(sourceId, path, "discovery")).toThrow();
  }
});

it("accepts individual pub pages with matching OSM evidence", () => {
  expect(openDataSourceUrl(sourceId, pint.sourceUrl).href).toBe(pint.sourceUrl);
  for (const path of ["/", "/account", "/pubs/", "/pub/example/", "/pub/the-latchmere-way341419642/?edit=1"]) {
    expect(() => openDataSourceUrl(sourceId, path)).toThrow();
  }
  expect(accepted([packaged, { ...packaged, osmId: "node/1" }, { ...packaged, venueId: "venue-uk-w247957492" },
    { ...packaged, receiptSha256: "" }, { ...packaged, currency: "EUR" }])).toEqual([packaged]);
});

it("retains actual bottle prices and rejects scaled estimates even in structured product data", () => {
  const scaled = { ...packaged, servingSize: "Pint", priceGbp: 7.78 };
  const rows = listed([packaged, scaled, { ...pint, headlineStatus: "approx" }, { ...scaled, basis: "headline" }]);
  expect(rows).toMatchObject([{ servingSize: "500ml", priceGbp: 6.85, observedAt: "2026-07-24" }]);
  expect(currentBaseListedPint(rows)).toBeNull();
});

it("keeps an undated pint off an existing pin and separates a glass from a pint", () => {
  const glass = { ...pint, basis: "other-drinks", drinkLabel: "Guinness", servingSize: "Glass", priceGbp: 6.4 };
  const rows = listed([pint, glass]);
  expect(rows).toHaveLength(2);
  expect(currentBaseListedPint(rows)?.priceGbp).toBe(5.8);
  expect(rows.find((r) => r.servingSize === "Glass")?.menuOnly).toBe(true);
  const extra = listed([pint, glass], new Set([pint.venueId + "|beer"]));
  expect(extra).toHaveLength(2);
  expect(extra.every((r) => r.menuOnly)).toBe(true);
  expect(currentBaseListedPint(extra)).toBeNull();
});

it("requires a date printed on the menu or a separate page read basis", () => {
  const dated = { ...packaged, basis: "draught-menu", headlineStatus: "exact", drinkLabel: "Example Bitter",
    category: "beer", servingSize: "Pint", priceGbp: 1.90, venueId: "venue-example", osmId: "way/912345678",
    sourceUrl: "https://londonpintfinder.com/pub/example-way912345678/", observedAt: "2026-07-23",
    checkedAge: "Menu as of 2026-07-23" };
  const rows = listed([dated, { ...pint, observedAt: "2026-07-24" }, { ...pint, dateBasis: "menu" },
    { ...dated, observedAt: readAt }, { ...dated, servingSize: "Pint", category: "cocktail" }]);
  expect(rows).toMatchObject([{ observedAt: "2026-07-23", priceGbp: 1.90 }]);
  expect(currentBaseListedPint(rows)?.priceGbp).toBe(1.90);
});

it("matches the former Great Marlborough Street building to its reviewed node only", () => {
  const branch = { ...packaged, venueId: "venue-uk-n14178744656", osmId: "way/54666911",
    sourceUrl: "https://londonpintfinder.com/pub/oneills-way54666911/" };
  expect(accepted([branch, { ...branch, venueId: "venue-uk-n14178744655" },
    { ...branch, sourceUrl: "https://londonpintfinder.com/pub/another-way54666911/" }])).toEqual([branch]);
});

it.each([
  ["the-lillie-langtry", "120935754", "w1547532718"],
  ["the-slug-and-lettuce", "202193348", "n14178896101"],
])("keeps a menu with a missing measure on its reviewed site for %s", (slug, oldWay, ref) => {
  const branch = {
    ...packaged, venueId: "venue-uk-" + ref, osmId: "way/" + oldWay,
    sourceUrl: "https://londonpintfinder.com/pub/" + slug + "-way" + oldWay + "/",
    category: "beer", drinkLabel: "Amstel", priceGbp: 3.85, servingSize: "Not stated",
    basis: "draught-menu", headlineStatus: "exact",
  };
  const rows = listed([
    branch,
    { ...branch, venueId: "venue-uk-n22222222" },
    { ...branch, venueId: "venue-unrelated" },
    { ...branch, sourceUrl: branch.sourceUrl.replace(slug, "another-branch") },
    { ...branch, osmId: "node/" + oldWay },
  ], new Set(), new Set([ref, "n22222222"]));
  expect(rows).toMatchObject([{ venueId: branch.venueId, menuOnly: true, servingSize: "Not stated" }]);
  expect(currentBaseListedPint(rows)).toBeNull();
});

it("keeps older named beers at All Bar One on the menu without replacing the current Guinness", () => {
  const extra = {
    ...packaged, basis: "draught-menu", headlineStatus: "exact", additional: true, category: "beer",
    drinkLabel: "Modelo Lager Keg", servingSize: "Pint", priceGbp: 7.65,
    osmId: "node/292615238", venueId: "venue-wimbledon",
    sourceUrl: "https://londonpintfinder.com/pub/all-bar-one-node292615238/",
  };
  const menu = listed([extra]);
  expect(menu).toMatchObject([{ drinkLabel: "Modelo Lager Keg", priceGbp: 7.65, menuOnly: true }]);
  expect(currentBaseListedPint(menu)).toBeNull();
});

it("requires a published observation date after the operator changes", () => {
  const output: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 };
  const dated = { ...packaged, venueId: pint.venueId, sourceUrl: pint.sourceUrl, osmId: pint.osmId };
  addListingSiteRows(accepted([pint, dated]), {
    listing: { sourceId, publisher: source }, owners: new Map(), servedRefs: new Set(),
    leftDays: new Map([[pint.venueId, "2023-10-29"]]), report, push: (row) => output.push(row),
  });
  expect(output).toMatchObject([{ drinkLabel: "Bulmers Original", servingSize: "500ml" }]);
  expect(report).toMatchObject({ droppedBeforeOperatorChange: 1 });
});

it("lists a pub that a review separated under its own id, never the curated venue it was stored under", () => {
  const separated = { ...pint, venueId: "venue-phqazo", osmId: "way/157771389",
    sourceUrl: "https://londonpintfinder.com/pub/the-coach-horses-way157771389/", priceGbp: 6.25 };
  expect(accepted([separated])).toHaveLength(1);
  expect(listed([separated], undefined, new Set(["w157771389"]))).toMatchObject([{ venueId: "venue-uk-w157771389", priceGbp: 6.25 }]);
});
