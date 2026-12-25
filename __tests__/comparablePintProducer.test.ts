import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { measureNamedInDrinkText } from "@/lib/drinkMeasure";
import { buildSlimPriceEvidence } from "@/scripts/build_slim_index.mjs";
import { applySlimListingPrices } from "@/lib/slimListedPints";
import { pinsToSlimVenues, slimVenueToPin } from "@/lib/slimPins";
import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import type { SlimVenue } from "@/lib/venuesSlim";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { buildLastOrdersPacks } from "@/scripts/build_last_orders_pack.mjs";
import { venueFromDetailArtifact } from "@/lib/venueDetailIndex";
import { legacyCheapestPriceEvidence } from "@/lib/legacyPriceEvidence.mjs";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { PINT_DATASET_TEST_NOW } from "@/__tests__/helpers/pintDatasetClock";
import { DAY_MS } from "@/lib/dayMs";
import { defined } from "@/__tests__/helpers/defined";

describe("selected serving evidence in the published price packs", () => {
  const listing: UkPriceBundleRow = {
    venueId: "venue-10x17k9", name: "The Kings Head", category: "beer",
    priceGbp: 6.45, lane: "listing-site", standing: "listed",
    sourceUrl: "https://guinndex.co.uk/pub/kings-head-chingford-london", publisher: "Guinndex",
    observedAt: "2026-11-07T18:27:36.845Z", basis: null, sampleSize: null,
    drinkLabel: "Guinness", servingSize: "Pint",
  };
  const listingNow = Date.parse("2026-11-10T08:00:00Z");
  const unpriced = (): SlimVenue => ({
    id: listing.venueId, name: "The Kings Head", lat: 51.6318915, lng: -0.0018325,
    borough: "Waltham Forest", cheapestPrice: null,
  });

  it("keeps the recorded Kings Head Guinness through detail loading and resume", () => {
    const row = unpriced();
    const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
    applySlimListingPrices([row], bundle, listingNow);
    expect(row).toMatchObject({
      cheapestPrice: 6.45, cheapestPint: "Guinness", measure: "pint",
      priceSource: "Guinndex", priceObservedAt: "2026-11-07",
    });
    const pin = slimVenueToPin(row);
    expect(comparableVenuePint(pin, null, false, listingNow)).toBe(6.45);
    const manifest = JSON.parse(readFileSync("data/generated/venue_detail_index.json", "utf8"));
    const entry = manifest.venues[row.id];
    const bytes = readFileSync("data/generated/venue_details.jsonl").subarray(entry.offset, entry.offset + entry.length);
    const detail = venueFromDetailArtifact(JSON.parse(bytes.toString("utf8")), row.id)!;
    expect(detail.cheapestPrice).toBeNull();
    expect(detail.prices.length).toBeGreaterThan(0);
    expect(detail.prices.every(({ price_gbp }) => price_gbp == null)).toBe(true);
    const hydrated = defined(mergeLazyDetailPins([pin], new Map([[row.id, detail]]))[0]);
    expect(hydrated).toMatchObject({
      cheapestPrice: 6.45, cheapestPint: "Guinness", measure: "pint",
      priceSource: "Guinndex", priceObservedAt: "2026-11-07",
    });
    expect(comparableVenuePint(hydrated, null, false, listingNow)).toBe(6.45);
    const snapshot = defined(pinsToSlimVenues([hydrated])[0]);
    expect(snapshot).toMatchObject(row);
    expect(comparableVenuePint(slimVenueToPin(snapshot), null, false, listingNow)).toBe(6.45);
    const resumed = defined(mergeLazyDetailPins([slimVenueToPin(snapshot)], new Map([[row.id, detail]]))[0]);
    expect(comparableVenuePint(resumed, null, false, listingNow)).toBe(6.45);
  });

  it.each([
    { lane: "estimate", standing: "estimate" },
    { category: "wine" },
    { servingSize: "Half pint" },
    { servingSize: "330ml" },
    { drinkLabel: "Guinness 330ml" },
    { drinkLabel: "" },
    { priceGbp: 0 },
    { priceGbp: Number.NaN },
    { sourceUrl: "invalid" },
    { publisher: null },
    { venueId: "another-pub" },
  ] satisfies Partial<UkPriceBundleRow>[])("leaves the pin unpriced for an ineligible listing: %j", (change) => {
    const row = unpriced();
    applySlimListingPrices([row], [{ ...listing, ...change }], listingNow);
    expect(row).toEqual(unpriced());
  });

  it("uses the sheet's listed pint and its own evidence even on an already priced pin", () => {
    const row: SlimVenue = {
      ...unpriced(), cheapestPrice: 6.2, cheapestPint: "Pale Ale", priceSource: "Pint Prices",
      priceObservedAt: "2026-09-01", measure: "pint", fairPint: [620, "https://prices.example/pale", "2026-09-01"],
    };
    const menu = { ...listing, drinkLabel: "Sol", servingSize: "unknown", priceGbp: 5.5, publisher: "Pub menu",
      lane: "site-harvest" as const, sourceUrl: "https://pub.example/menu" };
    applySlimListingPrices([row], [menu, { ...menu, priceGbp: 2.75, servingSize: "Half pint" }], listingNow);
    expect(row).toMatchObject({ cheapestPrice: 5.5, cheapestPint: "Sol", priceSource: "Pub menu", priceObservedAt: "2026-11-07", measure: "pint" });
    expect(row.fairPint).toEqual([550, menu.sourceUrl, menu.observedAt]);
    const pin = slimVenueToPin(row);
    const older = { ...pin, bundlePint: undefined, cheapestPrice: 6.2, cheapestPint: "Pale Ale",
      prices: [{ price_gbp: 6.2, pint_name: "Pale Ale", pub_url: "https://prices.example/pale" }] };
    const loaded = defined(mergeLazyDetailPins([pin], new Map([[pin.id, older as typeof pin]]))[0]);
    expect(loaded.cheapestPint).toBe("Sol");
    expect(comparableVenuePint(loaded, null, false, listingNow)).toBe(5.5);
    expect(pinsToSlimVenues([loaded])[0]).toMatchObject(row);
  });

  it("chooses the cheapest different drink in one reading but resolves a conflicting duplicate first", () => {
    const second = { ...listing, drinkLabel: "Stout", priceGbp: 6.9 };
    for (const rows of [[listing, second], [second, listing]]) {
      const row = unpriced();
      applySlimListingPrices([row], rows, listingNow);
      expect(row).toMatchObject({ cheapestPrice: 6.45, priceSource: "Guinndex", priceObservedAt: "2026-11-07" });
    }
    const row = unpriced();
    applySlimListingPrices([row], [listing, { ...listing, priceGbp: 6.9 }], listingNow);
    expect(row.cheapestPrice).toBe(6.9);
  });

  it("paints the freshest reading when two lanes price one pub", () => {
    const older = { ...listing, priceGbp: 5.5, observedAt: "2026-07-01T12:00:00.000Z" };
    const newer = {
      ...listing, lane: "site-harvest" as const, sourceUrl: "https://pub.example/menu",
      publisher: "Pub menu", priceGbp: 6.2, observedAt: "2026-11-07T12:00:00.000Z",
    };
    for (const rows of [[older, newer], [newer, older]]) {
      const row = unpriced();
      applySlimListingPrices([row], rows, listingNow);
      expect(row).toMatchObject({ cheapestPrice: 6.2, priceSource: "Pub menu", priceObservedAt: "2026-11-07" });
    }
  });

  it("keeps the first minimum row's publisher and date when a tied row is newer", () => {
    const firstRead = new Date(PINT_DATASET_TEST_NOW - DAY_MS).toISOString();
    const laterRead = new Date(PINT_DATASET_TEST_NOW).toISOString();
    const rows = [
      { price_gbp: 5, pint_name: "Lager", pub_url: "https://first.example/menu", scraped_at_values: firstRead },
      { price_gbp: 5, pint_name: "Stout", pub_url: "https://later.example/menu", scraped_at_values: laterRead },
    ];
    expect(priceRowReadDay(rows[0])).not.toBe(priceRowReadDay(rows[1]));
    expect(buildSlimPriceEvidence(rows, 5)).toEqual({ priceSource: "first.example", priceObservedAt: priceRowReadDay(rows[0]) });
    expect(legacyCheapestPriceEvidence(rows, 5)).toMatchObject({
      cheapestPint: "Lager", priceSource: "first.example", priceObservedAt: firstRead,
    });
  });
  it.each([
    ["Half-pint lager", "half"],
    ["half_pint lager", "half"],
    ["Half–pint lager", "half"],
    ["2 halves of stout", "half"],
    ["1/2 lager", "half"],
    ["lager ½", "half"],
    ["Schooner of IPA", "other"],
    ["Third of stout", "other"],
    ["stout 2/3", "other"],
  ])("retains %s for display, refuses its figure as a pint and loses a tie to a pint", (pint_name, measure) => {
    expect(measureNamedInDrinkText(pint_name)).toBe(measure);
    const short = { price_gbp: 3.4, pint_name, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-01" };
    const tied = buildSlimPriceEvidence([
      short,
      { price_gbp: 3.4, pint_name: "Lager", measure: "pint", pub_url: "https://other.example/menu", scraped_at_values: "2026-01-02" },
    ], 3.4);
    expect(tied).toEqual({ measure: "pint", priceSource: "other.example", priceObservedAt: "2026-01-02" });
    const evidence = buildSlimPriceEvidence([short], 3.4);
    expect(evidence).toEqual({ cheapestPint: pint_name, priceSource: "pub.example", priceObservedAt: "2026-01-01" });
    const slimRows = [
      { id: "half", cheapestPrice: 3.4, ...evidence },
      { id: "pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-01-01" },
    ];
    expect(comparablePint(slimRows[0])).toBeNull();
    const pack = buildLastOrdersPacks({
      facts: { extractedAt: "2026-01-01", rows: [1, 2].map((n) => ({ osmId: `node/${n}`, openingHours: "24/7" })) },
      pubs: slimRows.map((row, i) => ({ osmId: `node/${i + 1}`, name: row.id, lat: 51.5, lng: -0.1,
        curatedRef: { source: "curated-london-slim", id: row.id } })),
      slimRows,
      closed: {},
    });
    expect(pack.hours.rows.map((row) => row[0])).toEqual(["half", "pint"]);
    expect(pack.prices.rows).toEqual({ pint: [5, "2026-01-01"] });
  });
});
