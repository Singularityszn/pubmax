import { describe, expect, it } from "vitest";

import {
  resolveNearPriceTrust,
  type NearPriceTrustVenue,
} from "@/lib/nearPriceTrust";

function venue(
  prices: NearPriceTrustVenue["prices"],
  cheapestPrice = 4.5,
): NearPriceTrustVenue {
  return {
    id: "venue-abc123",
    cheapestPrice,
    prices,
  };
}

describe("near price trust", () => {
  it("names the publisher from the first exact-price row without exposing its URL", () => {
    const result = resolveNearPriceTrust(
      venue([
        {
          app_price_id: "price-1",
          pint_name: "House lager",
          price_gbp: 4.5,
          pub_url: "https://www.pint-prices.com/pub/test-arms",
        },
      ]),
      4.5,
    );

    expect(result).toEqual({
      venueId: "venue-abc123",
      price: 4.5,
      publisher: "Pint Prices",
      observedAt: null,
    });
    expect(result).not.toHaveProperty("sourceUrl");
  });

  it("reports no publisher when the exact-price row has no acceptable publisher URL", () => {
    const result = resolveNearPriceTrust(
      venue([
        {
          app_price_id: "price-1",
          pint_name: "House lager",
          price_gbp: 4.5,
          pub_url: "javascript:alert(1)",
        },
      ]),
      4.5,
    );

    expect(result).toEqual({
      venueId: "venue-abc123",
      price: 4.5,
      publisher: null,
      observedAt: null,
    });
  });

  it("returns no evidence when full detail no longer matches the card price", () => {
    const result = resolveNearPriceTrust(
      venue([
        {
          app_price_id: "price-1",
          pint_name: "House lager",
          price_gbp: 4.5,
          pub_url: "https://www.pint-prices.com/pub/test-arms",
        },
      ]),
      4.6,
    );

    expect(result).toBeNull();
  });
});
