import { favoritePintPriceEvidence } from "@/lib/beers";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice, type VenuePriceLane } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import type { CheaperNearbyEvidence } from "@/lib/cheaperNearbyMatch";
export { cheaperNearbyFor, CHEAPER_NEARBY_KM, type CheaperNearbyEvidence } from "@/lib/cheaperNearbyMatch";

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null }>;

function evidence(priceGbp: number | null, source: string | null | undefined): CheaperNearbyEvidence | null {
  const named = source?.trim();
  if (priceGbp === null || !Number.isFinite(priceGbp) || !named) return null;
  return { priceGbp, source: named };
}

/**
 * A pint lane's figure with its source. Null for a figure that has not earned
 * the map (one unchecked report, a split, a model), so the comparison only
 * ever names a price a pin would print.
 */
export function pintLaneEvidence(lane: VenuePriceLane | null): CheaperNearbyEvidence | null {
  if (!lane) return null;
  const figure = venuePriceLaneObservedGbp(lane);
  switch (lane.lane) {
    case "contributor":
      return evidence(figure, "drinker report");
    case "listed":
      return evidence(figure, lane.listed.publisher);
    case "sourced":
      return evidence(figure, lane.sourcedPrice.sourceLabel);
    case "baseline":
      return evidence(figure, lane.publisher?.label ?? lane.listedIndex?.label);
    default:
      return null;
  }
}

/** The pint figure the map paints for one pub, through the sheet's one precedence. */
function pintCheaperEvidence(venue: Venue, signals: Signals, zoneIndex: ZonePintIndex | null): CheaperNearbyEvidence | null {
  const signal = signals.get(venue.id);
  return pintLaneEvidence(venuePriceLane(venue, signal?.latestContributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue, zoneIndex)));
}

/** A drink lens figure with its source. */
export function lensCheaperEvidence(price: MapLensPrice | null | undefined): CheaperNearbyEvidence | null {
  if (!price) return null;
  const found = evidence(price.priceGbp, price.source === "community" ? "drinker report" : "listed price");
  return found && price.source === "listed-menu" ? { ...found, drinkLabel: price.drinkLabel, servingSize: price.servingSize, namedWine: price.category === "wine" } : found;
}

/** The selected favourite pint's figure, the one its pin prints. Null where the pub does not pour it. */
function favoritePintCheaperEvidence(venue: Venue, beerId: string): CheaperNearbyEvidence | null {
  const found = favoritePintPriceEvidence(venue, beerId);
  if (!found) return null;
  return evidence(found.priceGbp, found.publisher?.label);
}

/**
 * One reader for the figure a pin prints: the drink lens's when it is on, else
 * the selected favourite pint's, else the pint lane's.
 */
export function laneEvidenceFor(
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
  signals: Signals,
  zoneIndex: ZonePintIndex | null,
  favoriteBeerId: string | null = null,
): (venue: Venue) => CheaperNearbyEvidence | null {
  return (venue) => {
    if (lensPrices) return lensCheaperEvidence(lensPrices.get(venue.id));
    if (favoriteBeerId) return favoritePintCheaperEvidence(venue, favoriteBeerId);
    return pintCheaperEvidence(venue, signals, zoneIndex);
  };
}
