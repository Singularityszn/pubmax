import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupCanonicalVenue } = vi.hoisted(() => ({ lookupCanonicalVenue: vi.fn() }));

vi.mock("@/lib/venueIndex", () => ({ lookupCanonicalVenue }));

import { GET } from "@/app/api/near-price-trust/route";
import { isoDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";

function request(query: string): Request {
  return new Request(`http://localhost/api/near-price-trust?${query}`);
}

function pin(id: string) {
  return {
    status: "found",
    slimVenue: { id, cheapestPrice: 4.5, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" },
  };
}

describe("GET /api/near-price-trust", () => {
  beforeEach(() => lookupCanonicalVenue.mockReset());

  it("trims and deduplicates IDs before reading display-safe evidence", async () => {
    lookupCanonicalVenue.mockImplementation(async (id: string) => pin(id));

    const response = await GET(request("venueId=%20venue-a%20&venueId=venue-a&venueId=venue-b"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    expect(await response.json()).toEqual({
      status: "ready",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [
        { venueId: "venue-a", price: 4.5, publisher: "Pint Prices", observedAt: "2026-10-02" },
        { venueId: "venue-b", price: 4.5, publisher: "Pint Prices", observedAt: "2026-10-02" },
      ],
    });
    expect(lookupCanonicalVenue).toHaveBeenCalledTimes(2);
  });
});
