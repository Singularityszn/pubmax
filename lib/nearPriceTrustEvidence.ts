import { pintReadFromRows } from "@/lib/comparableVenuePint";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource, type LegacyPintPrice } from "@/lib/drinks";
import { legacyCheapestPriceRow } from "@/lib/legacyPriceEvidence.mjs";
import type { SlimVenue } from "@/lib/venuesSlim";

export type NearPriceTrustVenue = {
  id: string;
  cheapestPrice: number | null;
  prices: LegacyPintPrice[];
} & Pick<SlimVenue, "bundlePint" | "fairPint" | "priceSource" | "priceObservedAt">;

export type NearPriceTrustItem = {
  venueId: string;
  price: number;
  publisher: string | null;
  /** When this price's own row was last read at its source, or null when it records none. */
  observedAt: string | null;
  /** Set on a price that a second person confirmed or the pub sent. One without it is a single report. */
  confirmed?: true;
};

export type NearPriceTrustResponse = {
  status: "ready" | "degraded";
  /** Shared Venue Dataset collection day. Never a per-row observation day. */
  collectedAt: string;
  results: NearPriceTrustItem[];
};

/** The publisher and the day of the pint we show: the pin's own listing, or else the first row with that exact price. */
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
  if (!pintReadFromRows(venue)) {
    if (!venue.priceSource) return null;
    const readAt = venue.fairPint?.[2];
    return {
      venueId: venue.id,
      price: expectedPrice,
      publisher: venue.priceSource,
      observedAt: typeof readAt === "string" ? readAt : venue.priceObservedAt ?? null,
    };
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
