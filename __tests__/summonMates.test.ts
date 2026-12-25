import { describe, expect, it } from "vitest";

import {
  summonShareText,
  summonText,
} from "@/lib/summonMates";
import { selectSummonPrice } from "@/lib/summonPrice";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

// A price rides on a summon only when ONE row, the row behind the pub's
// listed figure, carries every fact the line prints: drink, stated measure,
// amount and the publisher's own page. A read date never removes it. Anything
// less and the invite goes without a price.
describe("summon price", () => {
  const SOURCE = "https://www.pint-prices.com/pub/1%20Conduit%20Street/The%20Lamb";

  function row(overrides: Partial<VenuePrice> = {}): VenuePrice {
    return {
      app_price_id: "app_price_lamb_1",
      pub_name: "The Lamb",
      pint_name: "Amstel",
      measure: "pint",
      price_gbp: 5.5,
      price_text: "£5.50",
      address: "94 Lamb's Conduit Street, London, WC1N 3LZ",
      latitude: 51.5226,
      longitude: -0.1188,
      primary_borough: "Camden",
      boroughs_visible: "Camden",
      estimated_average_price_text: "",
      pub_url: SOURCE,
      source_datasets: "individual_pub_page",
      data_quality_notes: "",
      scraped_at_values: "2026-11-09T13:07:13+00:00",
      ...overrides,
    } as VenuePrice;
  }

  function pub(...rows: VenuePrice[]): Venue {
    const [venue] = groupVenuePrices(rows);
    return { ...venue!, id: "pub-lamb" };
  }

  it("takes drink, measure, amount and source from the one row behind the listed figure", () => {
    const venue = pub(row({ app_price_id: "dear", pint_name: "Guinness", price_gbp: 6.8, price_text: "£6.80" }), row());
    expect(selectSummonPrice(venue)).toEqual({
      venueId: "pub-lamb",
      rowId: "app_price_lamb_1",
      drink: "Amstel",
      measure: "pint",
      amountGbp: 5.5,
      priceText: "£5.50",
      statement: null,
      sourceLabel: "Pint Prices",
      sourceUrl: SOURCE,
    });
    expect(summonText("The Lamb", "20:00", selectSummonPrice(venue))).toBe(
      `Come to The Lamb at 8pm? Amstel (pint): £5.50.`,
    );
  });

  it("shares the price and PUBMAXX link without publisher evidence", () => {
    const map = "https://pubmaxxing.com/map?sel=pub-lamb&meet=20%3A00";
    const shared = summonShareText("The Lamb", "20:00", selectSummonPrice(pub(row())), map);
    expect(shared).toBe(
      `Come to The Lamb at 8pm? It's on the PUBMAXX map: ${map} Amstel (pint): £5.50.`,
    );
    expect(shared).not.toContain(SOURCE);
    expect(shared).not.toMatch(/Pint Prices|read 9 November/);
  });

  it("quotes a conditional listing whole, conditions and all", () => {
    const statement = "£4.50 for members, Monday to Thursday before 7pm, £1 cup deposit";
    const evidence = selectSummonPrice(pub(row({ price_gbp: 4.5, price_text: statement })));
    expect(evidence).toMatchObject({ amountGbp: 4.5, priceText: statement, statement });
    expect(summonText("The Lamb", "20:00", evidence)).toBe(
      `Come to The Lamb at 8pm? Amstel (pint): ${statement}.`,
    );
  });

  it("never borrows another row's evidence for the cheapest figure", () => {
    const dear = row({ app_price_id: "dear", pint_name: "Guinness", price_gbp: 6.8, price_text: "£6.80" });
    expect(selectSummonPrice(pub(dear, row({ pub_url: "" })))).toBeNull();
    expect(selectSummonPrice(pub(dear, row({ measure: undefined })))).toBeNull();
  });

  it.each([
    ["no stated measure", { measure: undefined }],
    ["an unlabelled other measure", { measure: "other" }],
    ["a half sold under a pint", { pint_name: "Half of Amstel" }],
    ["a bottle sold under a pint", { pint_name: "Amstel 330ml bottle" }],
    ["a bottle labelled as a half", { measure: "half", pint_name: "Amstel 330ml bottle" }],
    ["a mismatched wine volume", { measure: "125ml", pint_name: "White wine 330ml" }],
    ["a mismatched half volume", { measure: "half", pint_name: "Amstel 568ml" }],
    ["a can labelled as a bottle", { measure: "bottle", pint_name: "Amstel 330ml can" }],
    ["a double labelled as a single", { measure: "single", pint_name: "Gin double" }],
    ["a parenthesised double labelled as a single", { measure: "single", pint_name: "Gin double (50ml)" }],
    ["a leading parenthesised double labelled as a single", { measure: "single", pint_name: "Double (50ml) gin" }],
    ["a bracketed double labelled as a single", { measure: "single", pint_name: "Gin double [50ml]" }],
    ["a double label before a volume", { measure: "single", pint_name: "Gin (double) 50ml" }],
    ["a double separated from its volume", { measure: "single", pint_name: "Gin double - 50ml" }],
    ["a double before its mixer", { measure: "single", pint_name: "Gin double with tonic" }],
    ["a hyphenated double gin", { measure: "single", pint_name: "Double-gin and tonic" }],
    ["a double with a serving separator", { measure: "single", pint_name: "Gin double / soda" }],
    ["a halfpint drink labelled as a pint", { pint_name: "Amstel halfpint" }],
    ["plural halfpints labelled as a pint", { pint_name: "Amstel halfpints" }],
    ["plural schooners in the drink name", { pint_name: "Amstel schooners" }],
    ["a third with conditions in the drink name", { pint_name: "Amstel third before 7pm" }],
    ["a pint name labelled as a half", { measure: "half", pint_name: "Amstel pint" }],
    ["a pint listing labelled as a half", { measure: "half", price_text: "£5.50 per pint" }],
    ["a mixed half and pint listing labelled as a half", { measure: "half", price_text: "Half pint £5.50 per pint" }],
    ["a single labelled as a double", { measure: "double", pint_name: "Gin single" }],
    ["a leading double labelled as a single", { measure: "single", pint_name: "Double gin and tonic" }],
    ["a spirit double labelled as a pint", { measure: "pint", pint_name: "Gin double" }],
    ["a spirit double listing labelled as a pint", { measure: "pint", pint_name: "Gordon's gin", price_text: "£5.50 double measure" }],
    ["a bottle listing labelled as a pint", { price_gbp: 5.5, price_text: "£5.50 per 330ml bottle" }],
    ["a half listing labelled as a pint", { price_text: "£5.50 a half" }],
    ["a conditional per-half listing labelled as a pint", { price_text: "£5.50 per half before 7pm" }],
    ["a conditional a-half listing labelled as a pint", { price_text: "£5.50 a half until 7pm" }],
    ["a weekday half listing labelled as a pint", { price_text: "£5.50 per half on weekdays" }],
    ["an unqualified half with a condition", { price_text: "£5.50 half before 7pm" }],
    ["plural halves with a condition", { price_text: "£5.50 halves before 7pm" }],
    ["a for-half listing with a condition", { price_text: "£5.50 for half before 7pm" }],
    ["an each-half listing with a condition", { price_text: "£5.50 each half before 7pm" }],
    ["a slash-separated half with a condition", { price_text: "£5.50/half before 7pm" }],
    ["a parenthesised half with a condition", { price_text: "£5.50 (a half) before 7pm" }],
    ["a parenthesised per-half with a condition", { price_text: "£5.50 (per half) on weekdays" }],
    ["a half separated from its condition by punctuation", { price_text: "£5.50 per half\u2014before 7pm" }],
    ["a drink name inside the half word", { pint_name: "Alf", price_text: "£5.50 per half before 7pm" }],
    ["a drink name at the start of the half word", { pint_name: "Hal", price_text: "£5.50 per half before 7pm" }],
    ["a half listing under a wine measure", { measure: "125ml", pint_name: "House wine", price_text: "£5.50 halves before 7pm" }],
    ["a half listing under a bottle measure", { measure: "bottle", pint_name: "Peroni", price_text: "£5.50 halves before 7pm" }],
    ["a half listing under a spirit measure", { measure: "single", pint_name: "Gin", price_text: "£5.50 halves before 7pm" }],
    ["a conditional schooner under a pint", { price_text: "£5.50 per schooner before 7pm" }],
    ["a conditional third under a pint", { price_text: "£5.50 a third before 7pm" }],
    ["conditional two-thirds under a pint", { price_text: "£5.50 per two-thirds on weekdays" }],
    ["a conditional small serving under a pint", { price_text: "£5.50 small before 7pm" }],
    ["a compound halfpint under a pint", { price_text: "£5.50 halfpint before 7pm" }],
    ["compound halfpints under a pint", { price_text: "£5.50 halfpints before 7pm" }],
    ["a conditional schooner under a half", { measure: "half", price_text: "£5.50 per schooner before 7pm" }],
    ["a conditional third under wine", { measure: "175ml", price_text: "£5.50 per third before 7pm" }],
    ["plural schooners under a pint", { price_text: "£5.50 schooners" }],
    ["a conditional single under a pint", { price_text: "£5.50 for a single before 7pm" }],
    ["a conditional single under a double", { measure: "double", price_text: "£5.50 for a single before 7pm" }],
    ["conditional singles under a double", { measure: "double", price_text: "£5.50 singles before 7pm" }],
    ["a conditional double under a single", { measure: "single", price_text: "£5.50 per double before 7pm" }],
    ["conditional doubles under a single", { measure: "single", price_text: "£5.50 doubles before 7pm" }],
    ["a matching half beside a conflicting schooner", { measure: "half", price_text: "£5.50 per half or schooner before 7pm" }],
    ["a matching double beside a conflicting single", { measure: "double", price_text: "£5.50 per single or double before 7pm" }],
    ["a can listing labelled as a bottle", { measure: "bottle", price_text: "£5.50 per 440ml can" }],
    ["a single listing labelled as a double", { measure: "double", pint_name: "Gordon's gin", price_text: "£5.50 single measure" }],
    ["markup in a publisher URL", { pub_url: "https://www.pint-prices.com/pub/<wrong>" }],
    ["no drink", { pint_name: " " }],
    ["no listing text", { price_text: "" }],
    ["a listing for another amount", { price_text: "£6.00" }],
    ["a listing that never states the amount", { price_text: "Two for £10 before 7pm" }],
    ["markup in the listing", { price_text: "£5.50 <b>members</b>" }],
    ["no publisher page", { pub_url: "" }],
    ["a figure out of the pint band", { price_gbp: 1.99, price_text: "£1.99" }],
    ["no figure", { price_gbp: null, price_text: "", estimated_average_price_text: "£5.28" }],
  ])("omits the price for %s", (_label, overrides) => {
    expect(selectSummonPrice(pub(row(overrides as Partial<VenuePrice>)))).toBeNull();
  });

  it("never quotes a superseded row, a non-pub or a drinker's logged figure", () => {
    const superseded = row({
      app_price_id: "old",
      price_gbp: 3.5,
      price_text: "£3.50",
      price_superseded: {
        reason: "operator_change",
        operator: "Old Co",
        left_on: "2026-10-01",
        evidence: "Sold.",
        evidence_urls: ["https://example.com/sold"],
        recorded_on: "2026-10-02",
      },
    });
    const live = pub(row());
    expect(selectSummonPrice({ ...live, prices: [superseded, ...live.prices] })?.rowId).toBe("app_price_lamb_1");
    expect(selectSummonPrice({ ...live, kind: "bar" })).toBeNull();
    expect(selectSummonPrice({ ...live, cheapestPrice: 4.2, latestContributorPrice: 4.2 })).toMatchObject({
      rowId: "app_price_lamb_1",
      amountGbp: 5.5,
    });
    expect(selectSummonPrice(null)).toBeNull();
  });
});
