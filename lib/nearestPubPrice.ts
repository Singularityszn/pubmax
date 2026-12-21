import { formatPinPriceLabel } from "@/lib/mapGeoJson";
import { pinPriceStack } from "@/lib/mapPinPrice";
import { priceBand, priceBandAreaForVenue, type PriceBand } from "@/lib/priceBand";
import { priceStandingFigure } from "@/lib/priceTier";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";
import { zoneEstimatePinStandings } from "@/lib/zonePriceEstimate";
import type { ZonePintIndex } from "@/lib/zones";

/** `band` is null for an area estimate, which wears no price band. */
export type NearestPubPrice = { label: string; band: PriceBand | null };

/**
 * The figure the Near me sheet prints for its nearest pub: the pub's own price,
 * else the area estimate its pin wears. Null when the pub has neither.
 */
export function nearestPubPrice(
  venue: Venue,
  signals: ReadonlyMap<string, VenueSignal>,
  zoneIndex: ZonePintIndex | null,
  maxPrice: number,
): NearestPubPrice | null {
  const { sourcedPrice } = pinPriceStack(venue, signals.get(venue.id), null, null);
  const listed = formatPinPriceLabel(sourcedPrice);
  if (listed) return { label: listed, band: priceBand(sourcedPrice, priceBandAreaForVenue(venue.id)) };
  const estimate = zoneEstimatePinStandings([venue], signals, zoneIndex, maxPrice)?.get(venue.id);
  const label = estimate ? priceStandingFigure(estimate) : null;
  return label ? { label, band: null } : null;
}
