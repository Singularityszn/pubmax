import { poundFigureFor } from "@/lib/formatGbp";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { filterVenuesForExperienceLens, type MapExperienceLens, type MapLensPrice } from "@/lib/mapExperienceLens";
import { pintPinBucket } from "@/lib/mapPinPrice";
import { filterVenuesByPriceBand, type MapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import type { PricedPoint } from "@/lib/nearMeAnswer";
import { isPubVenue } from "@/lib/venueKindFilters";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

/** A read that a filter waits on, or null when the filters can answer now. */
export type NearMeFilterRead = { of: "hours" | "drinks"; state: "reading" | "failed" } | null;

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
  /** The one beer whose own prices the pins print, or null. */
  namedBeer?: { label: string; prices: ReadonlyMap<string, MapLensPrice> } | null;
  /** True while a filter needs a fact that only a loaded pub carries. */
  needsLoadedFacts: boolean;
  /** Open now hides only pubs known to be closed. */
  openNow: boolean;
  maxPrice: number | null;
  /** The saved pubs while Saved only is on. */
  savedIds: ReadonlySet<string> | null;
  /** False while the reader has switched pubs off on the map. */
  pubsShown: boolean;
  read: NearMeFilterRead;
};

/** True while a filter can hide a pub, so the sheet never reads a short list as thin coverage. */
export function nearMeFiltersNarrow(filters: NearMeFilters): boolean {
  return !filters.pubsShown || nearMeLoadedOnly(filters) || filters.openNow || filters.savedIds !== null || filters.maxPrice !== null;
}

/** True when a pub the map has not loaded cannot answer the active filters, so the sheet leaves it out. */
export function nearMeLoadedOnly(filters: NearMeFilters): boolean {
  return filters.needsLoadedFacts || filters.experienceLens !== "all" || (filters.priceBand ?? "all") !== "all";
}

/** The loaded pubs the sheet may name under the active filters. */
export function nearMeMatchingPubs(filters: NearMeFilters, signals: NearMeSignals): Venue[] {
  if (!filters.pubsShown) return [];
  const pubs = filterVenuesForExperienceLens(filters.matching, filters.experienceLens, filters.noAlcoholPrices).filter(isPubVenue);
  return filterVenuesByPriceBand(pubs, filters.priceBand ?? "all", (venue) => pintPinBucket(venue, signals.get(venue.id)));
}

/** The pub at the price its pin prints: the named beer's own, or none. */
export function pointForNamedBeer(point: PricedPoint, namedBeer: NearMeFilters["namedBeer"]): PricedPoint {
  if (!namedBeer) return point;
  const price = namedBeer.prices.get(point.id);
  const { id, name, address, locality, lat, lng, borough, kind } = point;
  return {
    id, name, address, locality, lat, lng, borough, kind,
    cheapestPrice: price?.priceGbp ?? null,
    ...(price ? { priceSource: price.source, pintLabel: `${namedBeer.label} pint` } : {}),
  };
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
  if (!filters.pubsShown) return [];
  const matchingIds = new Set(matching.map((venue) => venue.id));
  const unloadedMayPass = !nearMeLoadedOnly(filters);
  return points.filter((point) => {
    if (filters.loaded.has(point.id)) return matchingIds.has(point.id);
    return unloadedMayPass &&
      (filters.maxPrice === null || (poundFigureFor(point.id, comparablePint(point)) ?? Infinity) <= filters.maxPrice) &&
      (!filters.savedIds || filters.savedIds.has(point.id));
  });
}
