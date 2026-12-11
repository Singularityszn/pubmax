import { favoritePintPriceEvidence } from "@/lib/beers";
import { haversineKm } from "@/lib/haversine";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { isPubVenue } from "@/lib/venueKindFilters";
import { isVerifiedClosedCuratedVenue, isVerifiedClosedPub } from "@/lib/verifiedClosedPubs";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice, type VenuePriceLane } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

/** The furthest straight-line distance and smallest saving worth suggesting. */
export const CHEAPER_NEARBY_KM = 1.5;
const MIN_SAVING_PENCE = 20;

// About 5.5 km of latitude. A pub further away is not "nearby" in any sense,
// so the search never reads a price lane for the rest of the city.
const SEARCH_DEGREES = 0.05;

/** A pub's figure for the map's drink, with who said it. */
export type CheaperNearbyEvidence = {
  priceGbp: number;
  drinkLabel?: string;
  servingSize?: string | null;
  namedWine?: boolean;
  /** "drinker report", or the publisher's own name. */
  source: string;
};

export type CheaperNearby = {
  venueId: string;
  name: string;
  evidence: CheaperNearbyEvidence;
  km: number;
  label: "Cheaper nearby";
};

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

/**
 * The closest pub within walking range that saves at least 20p on the map's drink.
 */
export function cheaperNearbyFor(
  selected: Venue,
  venues: readonly Venue[],
  evidenceFor: (venue: Venue) => CheaperNearbyEvidence | null,
): CheaperNearby | null {
  if (!isPubVenue(selected)) return null;
  const here = evidenceFor(selected);
  if (!here) return null;
  let best: CheaperNearby | null = null;
  for (const venue of venues) {
    if (venue.id === selected.id || !isPubVenue(venue) || isVerifiedClosedCuratedVenue(venue.id) || isVerifiedClosedPub(venue.id)) continue;
    if (Math.abs(venue.latitude - selected.latitude) > SEARCH_DEGREES) continue;
    if (Math.abs(venue.longitude - selected.longitude) > SEARCH_DEGREES * 1.6) continue;
    const there = evidenceFor(venue);
    if (!there || Math.round(here.priceGbp * 100) - Math.round(there.priceGbp * 100) < MIN_SAVING_PENCE) continue;
    if ((here.namedWine || there.namedWine) && (!here.namedWine || !there.namedWine || !here.servingSize || here.servingSize !== there.servingSize)) continue;
    const km = haversineKm([selected.longitude, selected.latitude], [venue.longitude, venue.latitude]);
    if (!Number.isFinite(km) || km > CHEAPER_NEARBY_KM) continue;
    if (best && (km > best.km || (km === best.km && there.priceGbp >= best.evidence.priceGbp))) continue;
    best = { venueId: venue.id, name: venue.name, evidence: there, km, label: "Cheaper nearby" };
  }
  return best;
}
