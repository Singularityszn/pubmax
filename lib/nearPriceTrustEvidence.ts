import { legacyPintPriceObservedAt, namedLegacyPintPriceSource, type LegacyPintPrice } from "@/lib/drinks";
import { legacyCheapestPriceRow } from "@/lib/legacyPriceEvidence.mjs";

export type NearPriceTrustVenue = {
  id: string;
  cheapestPrice: number | null;
  prices: LegacyPintPrice[];
};

export type NearPriceTrustItem = {
  venueId: string;
  price: number;
  publisher: string | null;
  /** When this price's own row was last read at its source, or null when it records none. */
  observedAt: string | null;
};

export type NearPriceTrustResponse = {
  status: "ready" | "degraded";
  /** Shared Venue Dataset collection day. Never a per-row observation day. */
  collectedAt: string;
  results: NearPriceTrustItem[];
};

/** Same exact-price and first-row authority used by the Venue sheet. */
export function resolveNearPriceTrust(
  venue: NearPriceTrustVenue,
  expectedPrice: number | null = venue.cheapestPrice,
): NearPriceTrustItem | null {
  if (
    typeof expectedPrice !== "number" ||
    !Number.isFinite(expectedPrice) ||
    expectedPrice <= 0 ||
    venue.cheapestPrice !== expectedPrice
  ) {
    return null;
  }
  const row = legacyCheapestPriceRow(venue.prices, expectedPrice);
  if (!row) return null;
  return {
    venueId: venue.id,
    price: expectedPrice,
    publisher: namedLegacyPintPriceSource(row)?.label ?? null,
    observedAt: legacyPintPriceObservedAt(row),
  };
}
