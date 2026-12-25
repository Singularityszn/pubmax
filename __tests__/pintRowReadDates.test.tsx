import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DrinkBrandLandingContent from "@/components/drinks/DrinkBrandLandingContent";
import { buildDrinkBrandLanding } from "@/lib/drinkBrandLanding";
import { oldestPintRead } from "@/lib/drinks";
import { nearPriceTrustObservedAt, resolveNearPriceTrust } from "@/lib/nearPriceTrust";
import type { Venue, VenuePrice } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// A price is dated by the read of its own row. The 2 October re-collection did
// not re-read every row, and a row last read in July says July, never the
// dataset's collection day.

const JULY = "2026-07-03T11:15:56.000Z";
const OCTOBER = "2026-10-02T11:48:33.000Z";

function priceRow(id: string, price: number, read: string | undefined): VenuePrice {
  return {
    app_price_id: id,
    pub_name: id,
    pint_name: "GUINNESS",
    price_gbp: price,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    price_text: `£${price.toFixed(2)}`,
    pub_url: "https://www.pint-prices.com/pub/x",
    ...(read === undefined ? {} : { scraped_at_values: read }),
  } as VenuePrice;
}

function venue(id: string, price: number, read: string | undefined): Venue {
  return {
    id,
    name: `The ${id}`,
    primaryBorough: "Camden",
    cheapestPrice: price,
    prices: [priceRow(id, price, read)],
  } as Venue;
}

describe("a price is dated by its own row's read", () => {
  it("takes the oldest read of the prices it prints, and no day when one records none", () => {
    expect(oldestPintRead([OCTOBER, JULY])).toBe(JULY);
    expect(oldestPintRead([OCTOBER, null])).toBeNull();
    expect(oldestPintRead([])).toBeNull();
  });

  it("separates the winning pint date from the full comparison period", () => {
    const venues = Array.from({ length: 24 }, (_, index) =>
      venue(`pub-${String(index).padStart(2, "0")}`, 5 + index / 10, index === 3 ? JULY : OCTOBER),
    );
    const landing = buildDrinkBrandLanding("guinness", venues);
    expect(landing?.collectedAt).toBe(JULY);
    const html = renderToStaticMarkup(
      createElement(DrinkBrandLandingContent, { landing: landing!, mapSelectableVenueIds: null }),
    );
    expect(html).toContain("£5.00");
    expect(html).toContain(`checked <time dateTime="${OCTOBER}">2 October 2026</time>`);
    expect(html).not.toContain(`checked <time dateTime="${JULY}">`);
    expect(html).toContain("Prices recorded from 3 July 2026 to 2 October 2026.");
    // A missing date outside the visible top twenty still rules out a sample window.
    const partial = buildDrinkBrandLanding("guinness", [...venues, venue("undated", 9, undefined)]);
    const incomplete = renderToStaticMarkup(
      createElement(DrinkBrandLandingContent, { landing: defined(partial ?? undefined), mapSelectableVenueIds: null }),
    );
    expect(incomplete).not.toContain("Prices recorded");
    expect(incomplete).toContain(`dateTime="${OCTOBER}"`);
  });

  it("carries a near-you price's own read into the accepted venue's provenance", () => {
    const item = resolveNearPriceTrust(venue("near", 4, JULY));
    expect(item?.observedAt).toBe(JULY);
    expect(nearPriceTrustObservedAt(item ? [item] : [], "near")).toBe(JULY);
    expect(nearPriceTrustObservedAt([], "near")).toBeNull();
  });
});
