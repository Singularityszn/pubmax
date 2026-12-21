import { comparablePint } from "@/lib/comparablePint.mjs";
import { filterVenuesForExperienceLens, type MapExperienceLens, type MapLensPrice } from "@/lib/mapExperienceLens";
import { pintPinBucket } from "@/lib/mapPinPrice";
import { filterVenuesByPriceBand, type MapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import type { PricedPoint } from "@/lib/nearMeAnswer";
import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import { isPubVenue } from "@/lib/venueKindFilters";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

export type NearMeSignals = ReadonlyMap<string, VenueSignal>;

/** What the Near me sheet needs to follow the filters its button count follows. */
export type NearMeFilters = {
  /** The loaded pubs that pass every pin filter. The button counts these. */
  matching: readonly Venue[];
  /** Every loaded pub, whether or not it passes. */
  loaded: ReadonlyMap<string, Venue>;
  experienceLens: MapExperienceLens;
  noAlcoholPrices: ReadonlyMap<string, MapLensPrice>;
  priceBand: MapPriceBandChoice | null;
  /** True while a filter needs a fact that only a loaded pub carries. */
  needsLoadedFacts: boolean;
  /** Open now hides only pubs known to be closed. */
  openNow: boolean;
  maxPrice: number;
  /** The saved pubs while Saved only is on. */
  savedIds: ReadonlySet<string> | null;
};

/** True while a filter can hide a pub, so the sheet never reads a short list as thin coverage. */
export function nearMeFiltersNarrow(filters: NearMeFilters): boolean {
  return filters.needsLoadedFacts || filters.openNow || filters.savedIds !== null ||
    filters.experienceLens !== "all" || (filters.priceBand ?? "all") !== "all" || hasPintPriceCap(filters.maxPrice);
}

/** The loaded pubs the sheet may name under the active filters. */
export function nearMeMatchingPubs(filters: NearMeFilters, signals: NearMeSignals): Venue[] {
  const pubs = filterVenuesForExperienceLens(filters.matching, filters.experienceLens, filters.noAlcoholPrices).filter(isPubVenue);
  return filterVenuesByPriceBand(pubs, filters.priceBand ?? "all", (venue) => pintPinBucket(venue, signals.get(venue.id)));
}

/**
 * The city's price list under the map's filters. The list reaches pubs the map
 * has not loaded. Such a pub passes only filters its own row can answer, so a
 * pub with no known garden never shows while Beer garden is on.
 */
export function pintsUnderFilters(
  points: readonly PricedPoint[],
  matching: readonly Venue[],
  filters: NearMeFilters,
): PricedPoint[] {
  const matchingIds = new Set(matching.map((venue) => venue.id));
  const unloadedMayPass = !filters.needsLoadedFacts && filters.experienceLens === "all" &&
    (filters.priceBand ?? "all") === "all";
  return points.filter((point) => {
    if (filters.loaded.has(point.id)) return matchingIds.has(point.id);
    return unloadedMayPass &&
      (!hasPintPriceCap(filters.maxPrice) || (comparablePint(point) ?? Infinity) <= filters.maxPrice) &&
      (!filters.savedIds || filters.savedIds.has(point.id));
  });
}
