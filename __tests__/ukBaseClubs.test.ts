import { describe, expect, it } from "vitest";

import { isBeerPintBundleRow, isRecordedPintPrice, listedBeerPintRow } from "@/lib/beerPintServing";
import { basePubPint } from "@/lib/loggedPints";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import { ukBaseKindFilter } from "@/lib/ukBaseKindFilter";
import { parseUkBaseRestoreResponse } from "@/lib/ukBasePubById";
import { searchUkBasePubsByName } from "@/lib/ukBasePubSearch";
import { parseUkBaseShard, ukBasePubFromFeature, ukBasePubsToGeoJSON, type UkBasePub } from "@/lib/ukBasePubs";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { defaultVenueKindVisibility } from "@/lib/venueKindFilters";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";

import { addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";

const hall: UkBasePub = {
  id: "venue-uk-n6979189202", name: "Brighton Music Hall", address: "127-131, King's Road Arches, Brighton, BN1 2FN",
  lat: 50.82073, lng: -0.14664, curatedVenueId: "", kind: "club",
};
const tuple = ["n6979189202", hall.name, hall.address, hall.lat, hall.lng, ""];
const pint: UkPriceBundleRow = {
  venueId: hall.id, name: hall.name, publisher: "brightonmusichall.co.uk",
  sourceUrl: "https://www.brightonmusichall.co.uk/_files/ugd/79d6b2_d94f2f1a8beb496faef62ed3ad4049da.pdf",
  standing: "listed", lane: "site-harvest", observedAt: "2026-12-27T03:36:42.245Z", basis: null, sampleSize: null,
  category: "beer", drinkLabel: "Pravha", servingSize: "Pint", priceGbp: 6.6, menuOnly: true,
};

it("refuses a borrowed club menu, an unverified date or an invented serving", () => {
  const row = {
    ...pint, name: "Popworld Birmingham", venueId: "venue-uk-w32005713", publisher: "popworldparty.co.uk",
    sourceUrl: "https://www.popworldparty.co.uk/clubs/birmingham", observedAt: "2025-01-13",
    category: "alcohol-free", drinkLabel: "NO-JITO", servingSize: "Mocktail", priceGbp: 6.5,
  };
  const parsed = parseUkPriceBundleRows([row]);
  expect(parsed).toEqual([row]);
  expect(venueDisplayMenuUpdates(parsed)).toHaveLength(1);
  expect(namedBundleMenuUpdates(parsed)).toEqual([]);
  for (const change of [
    { sourceUrl: "https://www.popworldparty.co.uk/clubs/leeds" }, { venueId: "venue-uk-n13860435210" },
    { menuOnly: false }, { observedAt: "2026-12-27" }, { name: "Popworld Leeds" },
    { category: "beer", servingSize: "Pint" }, { drinkLabel: "Mojito" }, { priceColumn: 2 },
    { category: "cocktail", servingSize: "Glass" }, { category: "shot", servingSize: "Sharer" },
  ]) expect(parseUkPriceBundleRows([{ ...row, ...change }])).toEqual([]);
});

it("rejects a Holborn drink on another menu, as a pint or outside the printed section", () => {
  const drink = {
    ...pint, venueId: "venue-uk-n9712566017", name: "Lucky Voice Holborn", publisher: "luckyvoice.com",
    sourceUrl: "https://www.luckyvoice.com/documents/6a0acdc819f14aa256a053a4", observedAt: "2026-05-14",
    category: "alcohol-free", drinkLabel: "Soda Pop", priceGbp: 9.95, servingSize: "Non-alcoholic cocktail",
  };
  const rows = parseUkPriceBundleRows([drink]);
  expect(venueDisplayMenuUpdates(rows)).toHaveLength(1);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  for (const change of [
    { venueId: "venue-uk-n331880875" }, { category: "beer", servingSize: "Pint" },
    { drinkLabel: "Modelo" }, { servingSize: "Mixer" }, { sourceUrl: "https://www.luckyvoice.com/bars/holborn" },
    { observedAt: "2026-12-27" }, { menuOnly: false },
  ]) expect(parseUkPriceBundleRows([{ ...drink, ...change }])).toEqual([]);
});

describe("UK club locations", () => {
  it("keeps the club kind on the map, in search and on a cold visit, without a pint pin", () => {
    const pubs = parseUkBaseShard({
      pubs: [[...tuple, "club"]], listedPints: { n6979189202: [660, "2026-12-27"] },
      estimates: [[510, 0, 8, 2]], estimateBases: ["nearby"], estimateComputedAt: pint.observedAt,
    });
    expect(pubs).toEqual([hall]);
    const search = searchUkBasePubsByName({ query: "music hall", pubs, userLocation: null, mapCenter: [hall.lng, hall.lat] });
    expect(search.map((row) => row.pub)).toEqual([hall]);
    const feature = ukBasePubsToGeoJSON(pubs).features[0]!;
    expect(ukBasePubFromFeature(feature)).toEqual(hall);
    expect(parseUkBaseRestoreResponse({ pub: { ...hall, listedPint: [660, "2026-12-27"] } }, hall.id)).toEqual(hall);
    expect(buildUkBasePubListModel(pubs, null).rows[0]).toMatchObject({ priceLabel: "Club", rankGbp: null });
    const visibility = { ...defaultVenueKindVisibility(), club: false };
    expect(ukBaseKindFilter(visibility, "", new Map())?.hides(hall)).toBe(true);
    expect(ukBaseKindFilter({ ...visibility, club: true, bar: false }, "", new Map())?.hides(hall)).toBe(false);
  });

  it("rejects unreviewed, unnamed, promoted and mixed club records", () => {
    const invalid = [
      tuple, [...tuple, "bar"], [...tuple, "club", "bar"], [...tuple, "club", "ie"],
      ["n42", ...tuple.slice(1), "club"], [tuple[0], "", ...tuple.slice(2), "club"],
      [...tuple.slice(0, 5), "venue-test", "club"],
    ];
    expect(parseUkBaseShard({ pubs: invalid })).toEqual([]);
    expect(parseUkBaseRestoreResponse({ pub: { ...hall, kind: "pub" } }, hall.id)).toBeNull();
    expect(parseUkBaseRestoreResponse({ pub: { ...hall, id: "venue-uk-n42" } }, "venue-uk-n42")).toBeNull();
  });

  it("never accepts a contributed pint or assigns a club a price from a stale pin", async () => {
    const stale: UkBasePub = { ...hall, loggedPint: [205, "2026-12-21"] };
    expect(basePubPint(stale)).toBeUndefined();
    expect(ukBasePubsToGeoJSON([stale]).features[0]?.properties).not.toHaveProperty("listedPriceLabel");
    expect((await resolveWritableVenueId(hall.id, { pubsOnly: true })).ok).toBe(false);
  });

  it("keeps an explicit full pint on the club menu only", () => {
    const rows = parseUkPriceBundleRows([pint]);
    expect(rows).toEqual([pint]);
    expect(venueDisplayMenuUpdates(rows)).toMatchObject([{ drinkName: "Pravha", priceGbp: 6.6, servingSize: "Pint", menuOnly: true }]);
    expect(namedBundleMenuUpdates(rows)).toEqual([]);
    expect(isBeerPintBundleRow(pint)).toBe(false);
    expect(listedBeerPintRow(pint)).toBe(false);
    expect(isRecordedPintPrice(pint)).toBe(false);
    expect(currentBaseListedPint(rows)).toBeNull();
  });

  it("refuses an unrestricted club price, a different branch or a different menu", () => {
    expect(parseUkPriceBundleRows([
      { ...pint, menuOnly: undefined },
      { ...pint, venueId: "venue-uk-n4886571920" },
      { ...pint, venueId: "venue-uk-n1528989426" },
      { ...pint, sourceUrl: "https://www.brightonmusichall.co.uk/different.pdf" },
      { ...pint, servingSize: "unknown", priceColumn: 1 },
    ])).toEqual([]);
  });
});

it("keeps The Roxy's menu in London, apart from both Brighton and the pub next door", () => {
  const roxy = {
    ...pint, venueId: "venue-uk-n2993795433", name: "The Roxy", publisher: "theroxy.co.uk",
    sourceUrl: "https://www.theroxy.co.uk/food-and-drink", observedAt: "2026-12-27T04:45:47.903Z",
    drinkLabel: "Camden Hells Lager", priceGbp: 7.3,
  };
  const half = { ...roxy, servingSize: "Half pint", priceGbp: 5.1 };
  const zero = { ...roxy, category: "alcohol-free", drinkLabel: "ROMCOM", servingSize: "Mocktail", priceGbp: 7 };
  const club = parseUkPriceBundleRows([roxy, half, zero]);
  expect(club).toEqual([roxy, half, zero]);
  expect(venueDisplayMenuUpdates(club).map((row) => row.priceGbp)).toEqual([7.3, 5.1, 7]);
  expect(namedBundleMenuUpdates(club)).toEqual([]);
  expect(club.some(isBeerPintBundleRow)).toBe(false);
  expect(currentBaseListedPint(club)).toBeNull();
  expect(parseUkPriceBundleRows([
    { ...roxy, sourceUrl: pint.sourceUrl }, { ...pint, sourceUrl: roxy.sourceUrl },
    { ...roxy, publisher: pint.publisher }, { ...roxy, name: "Black Horse" },
    { ...roxy, venueId: "venue-uk-w244772119", menuOnly: undefined },
    { ...roxy, venueId: hall.id }, { ...roxy, menuOnly: undefined }, { ...roxy, priceColumn: 1 },
    { ...roxy, servingSize: "4 pint pitcher" }, { ...roxy, category: "wine", servingSize: "Pint" },
  ])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...zero, venueId: hall.id }, { ...zero, sourceUrl: pint.sourceUrl }])).toEqual([]);
});

it("preserves the operator's alternatives, cans, and zero-alcohol rum punch", () => {
  const coffee = { ...pint, category: "coffee", servingSize: "Not stated" };
  const cans = { ...pint, category: "soft-drink", servingSize: "Can" };
  const menu = [
    { ...coffee, drinkLabel: "Americano / Flat White", priceGbp: 3.6 },
    { ...coffee, drinkLabel: "Cappuccino / Latte", priceGbp: 4 },
    { ...cans, drinkLabel: "Pepsi / Diet Pepsi / Fanta Can", priceGbp: 2.8 },
    { ...cans, drinkLabel: "Marlish Water Can - Still / Sparkling", priceGbp: 3.3 },
    { ...pint, category: "alcohol-free", servingSize: "Not stated", drinkLabel: "Virgin Rum Punch", priceGbp: 5.7 },
  ];
  expect(venueDisplayMenuUpdates(menu).map((row) => row.drinkName)).toEqual(menu.map((row) => row.drinkLabel));
  expect(venueDisplayMenuUpdates(menu.map((row) => ({ ...row, venueId: "venue-uk-n416683903" })))).toEqual([]);
});

it("only imports the menu on the reviewed object while the original branch is present", () => {
  const row = {
    ...pint, osmId: "node/6979189202", lat: hall.lat, lng: hall.lng, postcode: "BN1 2FN", host: pint.publisher,
  };
  const report = { droppedOtherBranch: 0, droppedUnresolvedVenue: 0, droppedRefusedHost: 0 };
  const wrong = [row, { ...row, postcode: "BN1 1AN" }, { ...row, osmId: "node/1528989426" }];
  const pushed: UkPriceBundleRow[] = [];
  addSiteHarvestRows(wrong, {
    servedRefs: new Set(["n6979189202"]), owners: new Map(), report, push: (item) => pushed.push(item),
  });
  expect(pushed).toEqual([]);
});
