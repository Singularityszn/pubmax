import { comparablePint } from "@/lib/comparablePint.mjs";
import { haversineKm } from "@/lib/haversine";
import { legacyCheapestPriceEvidence, type LegacyPriceEvidenceRow } from "@/lib/legacyPriceEvidence.mjs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { loadNearbyPricedVenues, type SlimVenue } from "@/lib/venuesSlim";

export async function loadCoffeePintVenues(cafe: { lat: number; lng: number }): Promise<{ venues: SlimVenue[]; incomplete: boolean }> {
  const pack = await loadNearbyPricedVenues("london");
  if (pack.status !== "ready") throw new Error("Price pack unavailable");
  const venues = pack.rows.filter((venue) => !venue.retired && isPublicRankablePub(venue)
    && comparablePint(venue) !== null
    && haversineKm([cafe.lng, cafe.lat], [venue.lng, venue.lat]) <= 1);
  const results = await Promise.allSettled(venues.map(async (venue) => {
    if (venue.cheapestPint?.trim()) return venue;
    const response = await fetch(`/api/venue/${encodeURIComponent(venue.id)}`);
    if (!response.ok) throw new Error("Venue detail unavailable");
    const body: { venue?: { id?: string; prices?: LegacyPriceEvidenceRow[] }; priceDatasetDigest?: string | null } = await response.json();
    if (body.venue?.id !== venue.id || !Array.isArray(body.venue.prices)
      || (pack.priceDatasetDigest && body.priceDatasetDigest !== pack.priceDatasetDigest)) throw new Error("Price data mismatch");
    const evidence = legacyCheapestPriceEvidence(body.venue.prices, comparablePint(venue));
    if (evidence.priceSource !== venue.priceSource || (venue.priceObservedAt && evidence.priceObservedAt?.slice(0, 10) !== venue.priceObservedAt)) {
      throw new Error("Price evidence mismatch");
    }
    return { ...venue, ...evidence };
  }));
  return {
    venues: results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []),
    incomplete: results.some((result) => result.status === "rejected"),
  };
}
