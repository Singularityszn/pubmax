import { favoritePintPriceEvidence } from "@/lib/beers";
import { haversineKm } from "@/lib/haversine";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { isPubVenue } from "@/lib/venueKindFilters";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice, type VenuePriceLane } from "@/lib/venuePriceLane";
import { formatFreshness, formatSourceReadAge, type Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

/** Past this walk, the nearest cheaper pub is named for what it is: the closest one. */
export const CHEAPER_NEARBY_KM = 1.5;

// About 5.5 km of latitude. A pub further away is not "nearby" in any sense,
// so the search never reads a price lane for the rest of the city.
const SEARCH_DEGREES = 0.05;

/** A pub's figure for the map's drink, with who said it and when. */
export type CheaperNearbyEvidence = {
  priceGbp: number;
  /** "drinker report", or the publisher's own name. */
  source: string;
  /** "logged 2 days ago", "source read 9 Nov". */
  dated: string;
};

export type CheaperNearby = {
  venueId: string;
  name: string;
  evidence: CheaperNearbyEvidence;
  km: number;
  label: "Cheaper nearby" | "Cheapest closest";
};

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null; latestContributorAt?: number | null }>;

function evidence(priceGbp: number | null, source: string | null | undefined, dated: string): CheaperNearbyEvidence | null {
  const named = source?.trim();
  if (priceGbp === null || !Number.isFinite(priceGbp) || !named || !dated) return null;
  return { priceGbp, source: named, dated };
}

/**
 * A pint lane's figure with its source and date. Null for a figure that has
 * not earned the map (one unchecked report, a split, an aged report, an old
 * listing, a model) and for one with no date, so the comparison only ever
 * names a current price a pin would print.
 */
export function pintLaneEvidence(
  lane: VenuePriceLane | null,
  contributorAt: string | number | null | undefined,
  now: Date = new Date(),
): CheaperNearbyEvidence | null {
  if (!lane) return null;
  const figure = venuePriceLaneObservedGbp(lane);
  switch (lane.lane) {
    case "contributor":
      return evidence(figure, "drinker report", formatFreshness(contributorAt ?? null, now));
    case "listed":
      return evidence(figure, lane.listed.publisher, formatSourceReadAge(lane.listed.observedAt, now));
    case "sourced":
      return evidence(figure, lane.sourcedPrice.sourceLabel, formatSourceReadAge(lane.sourcedPrice.observedAt, now));
    case "baseline": {
      const readOn = lane.observedOn ?? lane.listedIndex?.observedOn ?? null;
      const dated = readOn ? formatSourceReadAge(`${readOn}T12:00:00.000Z`, now) : "";
      return evidence(figure, lane.publisher?.label ?? lane.listedIndex?.label, dated);
    }
    default:
      return null;
  }
}

/** The pint figure the map paints for one pub, through the sheet's one precedence. */
function pintCheaperEvidence(
  venue: Venue,
  signals: Signals,
  zoneIndex: ZonePintIndex | null,
  now: Date = new Date(),
): CheaperNearbyEvidence | null {
  const signal = signals.get(venue.id);
  const lane = venuePriceLane(venue, signal?.latestContributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue, zoneIndex));
  return pintLaneEvidence(lane, signal?.latestContributorAt ?? venue.latestContributorAt, now);
}

/** A drink lens figure with its source and date, or null when it carries no date. */
export function lensCheaperEvidence(price: MapLensPrice | null | undefined, now: Date = new Date()): CheaperNearbyEvidence | null {
  if (!price) return null;
  return price.source === "community"
    ? evidence(price.priceGbp, "drinker report", formatFreshness(price.submittedAt ?? null, now))
    : evidence(price.priceGbp, "listed price", formatSourceReadAge(price.observedAt ?? null, now));
}

/** The selected favourite pint's figure, the one its pin prints. Null where the pub does not pour it. */
function favoritePintCheaperEvidence(venue: Venue, beerId: string, now: Date): CheaperNearbyEvidence | null {
  const found = favoritePintPriceEvidence(venue, beerId);
  if (!found) return null;
  return evidence(found.priceGbp, found.publisher?.label, formatSourceReadAge(found.observedAt ?? null, now));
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
  const now = new Date();
  return (venue) => {
    if (lensPrices) return lensCheaperEvidence(lensPrices.get(venue.id), now);
    if (favoriteBeerId) return favoritePintCheaperEvidence(venue, favoriteBeerId, now);
    return pintCheaperEvidence(venue, signals, zoneIndex, now);
  };
}

/**
 * The closest pub whose figure for the map's drink is strictly lower than
 * this pub's. Null when this pub has no dated figure or no pub nearby beats it.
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
    if (venue.id === selected.id || !isPubVenue(venue)) continue;
    if (Math.abs(venue.latitude - selected.latitude) > SEARCH_DEGREES) continue;
    if (Math.abs(venue.longitude - selected.longitude) > SEARCH_DEGREES * 1.6) continue;
    const there = evidenceFor(venue);
    if (!there || !(there.priceGbp < here.priceGbp)) continue;
    const km = haversineKm([selected.longitude, selected.latitude], [venue.longitude, venue.latitude]);
    if (best && (km > best.km || (km === best.km && there.priceGbp >= best.evidence.priceGbp))) continue;
    best = { venueId: venue.id, name: venue.name, evidence: there, km, label: "Cheaper nearby" };
  }
  if (best && best.km > CHEAPER_NEARBY_KM) best.label = "Cheapest closest";
  return best;
}
