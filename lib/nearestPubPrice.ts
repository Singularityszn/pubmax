import { favoritePintPriceEvidence, type Beer } from "@/lib/beers";
import { formatGbp, formatMoneyPence } from "@/lib/formatGbp";
import { basePubPint } from "@/lib/loggedPints";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import { priceBand, priceBandAreaForVenue, type PriceBand } from "@/lib/priceBand";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";
import { priceStandingFigure, priceStandingFor } from "@/lib/priceTier";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { zoneEstimatePinStandings } from "@/lib/zonePriceEstimate";
import type { ZonePintIndex } from "@/lib/zones";

/** `band` is null for an area estimate and for any drink that is not a pint. */
export type NearestPubPrice = { label: string; band: PriceBand | null };

/** What the map's pins price by. */
export type NearestPubPriceView = {
  /** The chosen drink, food or no-alcohol prices, or null while the pint is in view. */
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  favoriteBeer: Beer | undefined;
  /** The pins count drinks or units, so no pin wears a price. */
  counting: boolean;
  zoneIndex: ZonePintIndex | null;
  maxPrice: number;
};

/**
 * The figure the Near me sheet prints for its nearest pub: its price for the
 * drink in view, as the map's list names it. Null when the pub has none. An
 * area estimate is a pint price, so it never answers for another drink.
 */
export function nearestPubPrice(
  venue: Venue,
  signals: ReadonlyMap<string, VenueSignal>,
  { lensPrices, favoriteBeer, counting, zoneIndex, maxPrice }: NearestPubPriceView,
): NearestPubPrice | null {
  if (counting) return null;
  if (favoriteBeer) {
    const favorite = favoritePintPriceEvidence(venue, favoriteBeer.id);
    return favorite && {
      label: `${favoriteBeer.label} · ${formatGbp(favorite.priceGbp)}`,
      band: priceBand(favorite.priceGbp, priceBandAreaForVenue(venue.id, venue)),
    };
  }
  const evidence = mapVenueListPriceEvidence(venue, signals, lensPrices, zoneIndex, maxPrice);
  if (!evidence) return null;
  const recordedPint = lensPrices === null && !zoneEstimatePinStandings([venue], signals, zoneIndex, maxPrice)?.has(venue.id);
  return { label: evidence.priceLabel, band: recordedPint ? priceBand(evidence.priceGbp, priceBandAreaForVenue(venue.id, venue)) : null };
}

/** The same figure for a pub that the map has not loaded: its listed pint, else its area estimate. */
export function unloadedPubPrice(id: string, listedGbp: number | undefined, pub: UkBasePub | undefined): NearestPubPrice | null {
  if (pub?.currency === "EUR") {
    const pint = basePubPint(pub);
    return pint ? { label: formatMoneyPence(pint[0], pub.currency), band: null } : null;
  }
  if (listedGbp !== undefined) return { label: formatGbp(listedGbp), band: priceBand(listedGbp, priceBandAreaForVenue(id, pub)) };
  const label = priceStandingFigure(priceStandingFor({ estimate: pub?.estimate }));
  return label ? { label, band: null } : null;
}
