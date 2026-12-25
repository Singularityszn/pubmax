import { describe, expect, it } from "vitest";
import { legacyCheapestPriceEvidence, legacyCheapestPriceReadDay } from "@/lib/legacyPriceEvidence.mjs";
import { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";
import { selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import { pubPintRows } from "@/lib/pubPintRows";

describe("opening map price evidence", () => {
  it("uses the selected price row and refuses a mismatched revision", () => {
    const rows = [
      { price_gbp: 6, pint_name: "Ale", pub_url: "https://pub.example/menu", scraped_at_values: "2026-06-02" },
      { price_gbp: 6, pint_name: "Lager", pub_url: "https://other.example/menu", scraped_at_values: "2026-10-02" },
    ];
    expect(openingPriceEvidence(6, rows, "same", "other")).toBeNull();
    expect(openingPriceEvidence(6, rows, "same", "same")).toMatchObject({
      drink: "Ale", source: "pub.example", date: "2026-06-02",
    });
    expect(openingPriceEvidence(5, rows, "same", "same")).toBeNull();
  });
  it("refuses a row without its own name or source", () => {
    expect(openingPriceEvidence(6, [{ price_gbp: 6 }], "same", "same")).toBeNull();
    expect(openingPriceEvidence(6, [{ price_gbp: 6, pub_url: "https://pub.example/menu" }], "same", "same")).toBeNull();
    expect(openingPriceEvidence(6, [{ price_gbp: 6, pint_name: "Ale" }], "same", "same")).toBeNull();
  });
  it.each(["", "2026-02-30", "2999-01-01"])("keeps a named, sourced price whose read date is %j", (scraped_at_values) => {
    expect(openingPriceEvidence(6, [{ price_gbp: 6, pint_name: "Ale", pub_url: "https://pub.example/menu", scraped_at_values }], "same", "same"))
      .toEqual({ drink: "Ale", source: "pub.example", date: null });
  });
});

describe("listed minimum price projection", () => {
  it("retains the minimum row's own older read and publisher", () => {
    expect(legacyCheapestPriceEvidence([
      { price_gbp: 6, pub_url: "https://newer.example/menu", scraped_at_values: "2026-10-02T12:00:00Z" },
      { price_gbp: 2.95, pub_url: "https://www.pint-prices.com/pub/example", scraped_at_values: "2026-07-03T23:10:47+00:00" },
    ], 2.95)).toEqual({ priceSource: "Pint Prices", priceObservedAt: "2026-07-03T23:10:47.000Z" });
  });

  it("does not borrow a higher row's evidence for an undated or unnamed minimum", () => {
    expect(legacyCheapestPriceEvidence([
      { price_gbp: 6, pub_url: "https://newer.example/menu", scraped_at_values: "2026-10-02T12:00:00Z" },
      { price_gbp: 2.95 },
    ], 2.95)).toEqual({});
    expect(legacyCheapestPriceEvidence([{ price_gbp: 6 }], 2.95)).toEqual({});
  });

  it.each(["2026-01", "2026-02-30", "2026-02-30T12:00:00Z", "2999-01-01"])("refuses the original invalid observation %s before timestamp or London-day conversion", (scraped_at_values) => {
    const prices = [{ price_gbp: 3, pub_url: "https://pub.example/menu", scraped_at_values }];
    expect(legacyCheapestPriceEvidence(prices, 3)).toEqual({ priceSource: "pub.example" });
    expect(legacyCheapestPriceReadDay(prices, 3)).toBeNull();
  });

  it("keeps a valid read without turning invalid reads into newer evidence", () => {
    const prices = [{ price_gbp: 3, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-02T23:30:00Z|2026-02-30|2026-03|2999-01-01" }];
    expect(legacyCheapestPriceEvidence(prices, 3)).toEqual({ priceSource: "pub.example", priceObservedAt: "2026-01-02T23:30:00.000Z" });
    expect(legacyCheapestPriceReadDay(prices, 3)).toBe("2026-01-02");
  });

  it("uses one matching record on a tie without merging unrelated reads", () => {
    expect(legacyCheapestPriceEvidence([
      { price_gbp: 3, pub_url: "https://old.example/menu", scraped_at_values: "2026-07-03T23:10:47+00:00" },
      { price_gbp: 3, pub_url: "https://new.example/menu", scraped_at_values: "2026-10-02T12:00:00Z" },
    ], 3)).toEqual({ priceSource: "old.example", priceObservedAt: "2026-07-03T23:10:47.000Z" });
    expect(legacyCheapestPriceReadDay([
      { price_gbp: 3, pub_url: "https://old.example/menu", scraped_at_values: "2026-07-03T23:10:47+00:00" },
      { price_gbp: 3, pub_url: "https://new.example/menu", scraped_at_values: "2026-10-02T12:00:00Z" },
    ], 3)).toBe("2026-07-04");
  });

  it("names the kept row when a beer's older row ties the cheapest pint", () => {
    const row = (pint_name: string, price_gbp: number, day: string) => ({ pub_name: "Test Arms", address: "1 Test St", latitude: 51.5, longitude: -0.1,
      pint_name, price_gbp, pub_url: `https://${pint_name}-${day}.example/menu`, scraped_at_values: `${day}T12:00:00Z` }) as VenuePrice;
    const [venue] = groupVenuePrices([row("amstel", 5, "2026-10-01"), row("amstel", 7, "2026-12-01"), row("guinness", 5, "2026-11-01")]);
    expect(selectedVenuePintEvidence(venue!)).toMatchObject({ cheapestPint: "guinness", priceSource: "guinness-2026-11-01.example" });
  });

  it("on one read day, keeps the beer's row the pub's own page showed, then the dearer, never the cheaper", () => {
    const row = (app_price_id: string, price_gbp: number, ownPage: boolean) => ({ app_price_id, pub_name: "Test Arms", address: "1 Test St", latitude: 51.5, longitude: -0.1,
      pint_name: "BUD LIGHT", price_gbp, pub_url: "https://pub.example/menu", scraped_at_values: "2026-11-09T13:07:13+00:00",
      has_individual_pub_page_row: ownPage, data_quality_notes: ownPage ? "" : "not_found_on_individual_pub_page_extract" }) as VenuePrice;
    for (const rows of [[row("map", 2.49, false), row("page", 3.45, true)], [row("page", 3.45, true), row("map", 2.49, false)]]) {
      expect(groupVenuePrices(rows)[0]).toMatchObject({ cheapestPrice: 3.45, cheapestPint: "BUD LIGHT" });
    }
    const [first, second] = [row("a", 3.45, true), row("b", 2.49, true)];
    expect(groupVenuePrices([first, second])[0]?.cheapestPrice).toBe(3.45);
    expect(groupVenuePrices([second, first])[0]?.cheapestPrice).toBe(3.45);
  });

  it("reads no price off a row the borough map alone showed", () => {
    const row = (pint_name: string, price_gbp: number, ownPage: boolean) => ({ pub_name: "Test Arms", address: "1 Test St", latitude: 51.5, longitude: -0.1,
      pint_name, price_gbp, pub_url: "https://pub.example/menu", scraped_at_values: "2026-11-09T13:07:13+00:00", has_raw_embedded_map_row: true,
      has_individual_pub_page_row: ownPage, data_quality_notes: ownPage ? "" : "not_found_on_individual_pub_page_extract" }) as VenuePrice;
    const [venue] = groupVenuePrices([row("Jaipur", 2.09, false), row("Bud Light", 2.43, true)]);
    expect(venue).toMatchObject({ cheapestPrice: 2.43, cheapestPint: "Bud Light" });
    expect(pubPintRows(venue!.prices).map((pint) => pint.name)).toEqual(["Bud Light"]);
    const [mapOnly] = groupVenuePrices([row("Jaipur", 2.09, false)]);
    expect(mapOnly).toMatchObject({ name: "Test Arms", cheapestPrice: null, prices: [] });
    const ownSite = { ...row("Jaipur", 2.09, false), data_quality_notes: "not_found_on_individual_pub_page_extract|price:first_party_web|https://pub.example/menu|2026-11-09" };
    expect(groupVenuePrices([ownSite])[0]?.cheapestPrice).toBe(2.09);
  });

  it("takes a tied pint's own row, and a bottle alone keeps its own serving", () => {
    const bottle = { price_gbp: 3, pint_name: "BOTTLED BEER", measure: "bottle", pub_url: "https://pub.example/menu", scraped_at_values: "2026-10-01" };
    expect(legacyCheapestPriceEvidence([
      bottle,
      { price_gbp: 3, pint_name: "Lager", measure: "pint", pub_url: "https://pint.example/menu", scraped_at_values: "2026-10-02" },
    ], 3)).toEqual({ cheapestPint: "Lager", measure: "pint", priceSource: "pint.example", priceObservedAt: "2026-10-02T00:00:00.000Z" });
    expect(legacyCheapestPriceEvidence([bottle], 3))
      .toEqual({ cheapestPint: "BOTTLED BEER", measure: "bottle", priceSource: "pub.example", priceObservedAt: "2026-10-01T00:00:00.000Z" });
  });
});
