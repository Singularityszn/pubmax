import { cheapestDrinksNearPoint, type AreaPubRow } from "@/lib/areaButton";
import { rankConciergeVenues, type ConciergeMood } from "@/lib/concierge/rank";
import type { DestinationIntent } from "@/lib/destinationIntent";
import type { MapLensPrice, CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";
import { mapVenueListPintFigure } from "@/lib/mapVenueList";
import { formatGbp } from "@/lib/formatGbp";
import type { ZonePintIndex } from "@/lib/zones";
import type { Venue } from "@/lib/venues";

export const DESTINATION_MOODS = ["balanced", "lively", "quiet", "cosy", "sports", "garden"] as const;

export function rankDestinationVenues(input: {
  destination: DestinationIntent;
  venues: Venue[];
  zoneIndex?: ZonePintIndex | null;
  radiusKm: number;
  mood: ConciergeMood;
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  drinkLabel: string;
  lensStatus: CategoryPriceIndexStatus;
}): (AreaPubRow & { reasons: string[] })[] {
  const rows = cheapestDrinksNearPoint(input.destination.center, input.venues, input.radiusKm,
    input.venues.length, input.lensPrices, input.drinkLabel, input.lensStatus);
  const byId = new Map(input.venues.map((venue) => [venue.id, venue]));
  if (input.lensPrices === null) {
    for (const row of rows) {
      const price = mapVenueListPintFigure(byId.get(row.id)!, null, input.zoneIndex ?? null);
      if (price !== null) { row.price = price; row.priceLabel = formatGbp(price); }
    }
  }
  // Concierge owns mood evidence. Price order uses the active drink's own rows.
  const moodScores = new Map(rows.map((row) => {
    const venue = byId.get(row.id)!;
    const result = rankConciergeVenues([{
      id: venue.id, name: venue.name, area: venue.primaryBorough,
      lat: venue.latitude, lng: venue.longitude, cheapestPrice: null,
      amenities: venue.amenities, hasStory: venue.hasStory,
      nearWater: Boolean(venue.curation.nearWater), canonical: false,
      features: { garden: venue.filterHints?.beerGardenSource, outdoorSeating: venue.filterHints?.outdoorSeating },
    }], { mood: [input.mood], groupSize: 1 })[0]!;
    return [row.id, result] as const;
  }));
  return rows.map((row) => ({ ...row,
    distanceLabel: row.distanceLabel.replace("map centre", `${input.destination.name} centre`),
    reasons: moodScores.get(row.id)?.reasons ?? [],
  })).sort((a, b) => {
    // "Top pints around <area>" at rest (balanced) is a price list: cheapest
    // first, unpriced last. A named mood earns the blended score instead.
    if (input.mood === "balanced") {
      return (a.price ?? Infinity) - (b.price ?? Infinity) ||
        a.distanceKm - b.distanceKm || a.id.localeCompare(b.id);
    }
    const left = (moodScores.get(a.id)?.score ?? 0) + (a.price === null ? -10 : Math.max(0, 8 - a.price));
    const right = (moodScores.get(b.id)?.score ?? 0) + (b.price === null ? -10 : Math.max(0, 8 - b.price));
    return right - left || (a.price ?? Infinity) - (b.price ?? Infinity) || a.id.localeCompare(b.id);
  }).slice(0, 10);
}
