import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ rows: [] as Array<Record<string, string | number>> }));

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  requiresSupabaseStore: () => false,
  requireSupabaseAdmin: () => ({
    from: () => {
      let cursor = "";
      let limit = 0;
      const query = {
        select: () => query,
        in: () => query,
        not: () => query,
        eq: () => query,
        order: () => query,
        limit: (value: number) => { limit = value; return query; },
        gt: (_column: string, value: string) => { cursor = value; return query; },
        then: (resolve: (value: unknown) => void) => resolve({
          data: database.rows.filter((row) => String(row.id) > cursor).slice(0, limit),
          error: null,
        }),
      };
      return query;
    },
  }),
}));

import {
  __resetCommunityPrices,
  readProvisionalCommunityPriceVenueIds,
  supabaseCommunityPriceStore,
} from "@/lib/communityPriceStore";

beforeEach(__resetCommunityPrices);

describe("durable venue price history", () => {
  it("retains an older corroborated category beyond a full page", async () => {
    database.rows = Array.from({ length: 1002 }, (_, index) => ({
      id: String(index).padStart(4, "0"),
      drink_category: index < 2 ? "beer" : "wine",
      price_pennies: index < 2 ? 500 : 700,
      submitted_at: new Date(1_700_000_000_000 + index * 1000).toISOString(),
      actor: `person-${index}`,
    }));
    const result = await supabaseCommunityPriceStore.latestForVenue(["venue-a"]);
    expect(result.degraded).toBe(false);
    expect(result.prices.find((price) => price.drinkCategory === "beer")).toMatchObject({
      priceGbp: 5,
      mapCandidate: { priceGbp: 5, corroborations: 2 },
    });
  });
  it("keeps a valid account report when a future report exists", async () => {
    database.rows = [
      { id: "a", venue_id: "venue-a", drink_category: "beer", price_pennies: 500, submitted_at: "2024-01-01T00:00:00Z", actor: "profile:alice" },
      { id: "b", venue_id: "venue-a", drink_category: "beer", price_pennies: 700, submitted_at: "2999-01-01T00:00:00Z", actor: "person" },
    ];
    expect((await supabaseCommunityPriceStore.latestForVenue(["venue-a"])).prices[0]?.priceGbp).toBe(5);
    expect((await readProvisionalCommunityPriceVenueIds(["venue-a"])).venueIds).toEqual(["venue-a"]);
  });

  it("keeps a provisional mark beyond the former history cap", async () => {
    database.rows = Array.from({ length: 12801 }, (_, index) => ({
      id: String(index).padStart(5, "0"), venue_id: "venue-a", drink_category: "beer",
      price_pennies: 500, submitted_at: "2024-01-01T00:00:00Z", actor: "person",
      hidden_at: index < 12800 ? "2024-01-02T00:00:00Z" : "",
    }));
    const result = await readProvisionalCommunityPriceVenueIds(["venue-a"]);
    expect(result).toEqual({ venueIds: ["venue-a"], degraded: false });
  });

});
