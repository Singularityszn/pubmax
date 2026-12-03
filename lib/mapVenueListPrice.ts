import { formatGbp } from "@/lib/formatGbp";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { mapVenueListPintFigure, type MapVenueListVenueSignals } from "@/lib/mapVenueList";
import { compactVenueAnchor } from "@/lib/venueAnchorPresentation";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

export type MapListPriceEvidence = {
  priceGbp: number;
  priceLabel: string;
};

/** The figure a compact row prints, the same one the desktop row and the pin print. */
export function mapVenueListPriceEvidence(
  venue: Venue,
  venueSignals: MapVenueListVenueSignals | null,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
  zoneIndex: ZonePintIndex | null,
  maxPrice?: number,
): MapListPriceEvidence | null {
  if (lensPrices !== null) {
    const price = lensPrices.get(venue.id);
    return price ? { priceGbp: price.priceGbp, priceLabel: `${price.categoryLabel} · ${formatGbp(price.priceGbp)}` } : null;
  }
  const priceGbp = mapVenueListPintFigure(venue, venueSignals, zoneIndex, maxPrice);
  if (priceGbp === null) return null;
  const anchorLabel = compactVenueAnchor(venue)?.label;
  return { priceGbp, priceLabel: anchorLabel ? `${anchorLabel} · ${formatGbp(priceGbp)}` : formatGbp(priceGbp) };
}
