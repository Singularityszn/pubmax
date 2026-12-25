import { describe, expect, it, vi } from "vitest";

import {
  buildNearPriceTrustUrl,
  startNearPriceTrustRequest,
} from "@/components/nearme/useNearPriceTrust";
import type { NearMeCard } from "@/lib/nearMeAnswer";

function card(id: string, price: number): NearMeCard {
  return {
    id,
    name: id,
    borough: "Westminster", lat: 51.5, lng: -0.1,
    cheapestPrice: price,
  };
}

describe("near price trust client request", () => {
  it("deduplicates venue IDs without sending prices or location", () => {
    const url = buildNearPriceTrustUrl([
      card("venue-a", 3.5),
      card("venue-a", 9.99),
      card("venue-b", 4),
    ]);

    expect(url).toBe("/api/near-price-trust?venueId=venue-a&venueId=venue-b");
    expect(url).not.toContain("3.5");
    expect(url).not.toContain("9.99");
    expect(url).not.toMatch(/lat|lng|borough/i);
  });

  it("rejects a response that contains publisher data outside the display contract", async () => {
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: "ready",
          collectedAt: "2026-07-03",
          results: [{ venueId: "venue-a", price: 4.5, publisher: "Pint Prices", sourceUrl: "https://secret.example" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const request = startNearPriceTrustRequest("/api/near-price-trust?venueId=venue-a", fetcher);

    await expect(request.promise).rejects.toThrow("near price trust response invalid");
  });
});
