// Map pin filtering for PubMap. Slim pins (prices: []) must stay visible through
// filters whose evidence exists only after detail hydrates.

import type { PintCapSignals } from "@/lib/comparableVenuePint";
import { haversineKm } from "@/lib/haversine";
import { readMapSearchView } from "@/lib/mapSearchView";
import { anyAccessibilityFilterActive } from "@/lib/venueAccessibility";
import { filterVenues, initialFilters, type Filters, type Venue } from "@/lib/venues";

/**
 * Split venues into slim (no price rows yet) vs hydrated, and apply the right
 * filter cohort. Slim pins keep filters backed by slim hints or live signals.
 */
export function filterMapVenues(
  venues: readonly Venue[],
  filters: Filters,
  hasPintDrops: (venueId: string) => boolean,
  openNowState: (venueId: string) => boolean | "unknown" = () => "unknown",
  pintSignals: PintCapSignals | null = null,
): Venue[] {
  const slimPinFilters: Filters = {
    ...filters,
    canonicalOnly: false,
    requireNonAlcoholic: false,
    requireWater: false,
    requireHeritage: false,
    // Accessibility requires confirmed evidence even before detail hydrates.
    // openNow stays on for slim pins: match uses name+coords, which slim rows have.
  };

  const slim: Venue[] = [];
  const hydrated: Venue[] = [];
  for (const venue of venues) {
    // Slim pins are prices: [] — filterHints are still present on London slim
    // rows, so do NOT require !filterHints (that dead-ended the bypass).
    if (venue.prices.length === 0) slim.push(venue);
    else hydrated.push(venue);
  }

  const run = (query: string) => [
    ...filterVenues(slim, { ...slimPinFilters, query }, hasPintDrops, openNowState, pintSignals, false),
    ...filterVenues(hydrated, { ...filters, query }, hasPintDrops, openNowState, pintSignals, false),
  ];
  // A drink word or "under £N" is a view, not a name. Only the rest of the
  // query narrows: the whole text first, so "The Ale House" still finds itself,
  // then the words without the drink, so "wine soho" finds Soho.
  const search = readMapSearchView(filters.query);
  if (!search.nameText) return run("");
  if (search.areas.length > 0) {
    return run("").filter((venue) => search.areas.some(({ centre, radiusKm }) =>
      haversineKm([venue.longitude, venue.latitude], [centre.lng, centre.lat]) <= radiusKm));
  }
  const whole = run(search.text);
  if (search.nameText === search.text) return whole;
  const kept = new Set(whole.map((venue) => venue.id));
  return [...whole, ...run(search.nameText).filter((venue) => !kept.has(venue.id))];
}

/**
 * UK base pubs carry no sourced feature or accessibility evidence. Those
 * filters must hide the base layer rather than imply confirmed matches.
 */
export function mapFiltersSuspendUkBasePubs(filters: Filters): boolean {
  return Boolean(filters.lastOrders || filters.requireBeerGarden || filters.requireOutdoorSeating || filters.requireLiveSports || filters.requireDogFriendly || filters.requireDarts || filters.requirePool) || anyAccessibilityFilterActive({
    stepFree: filters.requireStepFree,
    accessibleToilet: filters.requireAccessibleToilet,
    seatedService: filters.requireSeatedService,
  });
}

/**
 * True while a filter asks for a fact that only a loaded venue row carries. A
 * pub known by its name, place and price alone cannot pass such a filter.
 */
export function mapFiltersNeedVenueFacts(filters: Filters): boolean {
  return mapFiltersSuspendUkBasePubs(filters)
    || Boolean((filters.drinkCategory && filters.drinkCategory !== "beer") || filters.drinkBrand || filters.drinkSubtype
      || filters.topShelfOnly || filters.requirePintDrops || filters.requireFood || filters.requireCocktails
      || filters.requireNonAlcoholic || filters.requireWater || filters.requireHeritage || filters.canonicalOnly
      || (filters.zone && filters.zone !== "all"));
}

/** What the search box and the crawl settings hold, which no filter control shows. */
const NOT_A_FILTER: ReadonlySet<string> = new Set(["query", "crawlStyle", "stopCount", "routeWindow"] satisfies (keyof Filters)[]);

/** True while a filter, and not only the words in the search box, can hide a venue. */
export function mapFiltersNarrow(filters: Filters): boolean {
  return Object.entries(filters).some(([key, value]) =>
    !NOT_A_FILTER.has(key) && value !== initialFilters[key as keyof Filters] && value !== "all");
}

/**
 * Keep a deep-linked / selected venue on the canvas even if filters exclude it.
 *
 * Returns `filtered` ITSELF whenever nothing has to be added. The canvas
 * rebuilds every pin's GeoJSON and re-sends the whole source to MapLibre's
 * worker in a layout effect keyed on this array's identity, so a fresh copy on
 * every selection put that rebuild inside the venue tap's own frame - the /map
 * INP tail. A tap on a pin that is already drawn changes nothing here.
 */
export function withForcedVenue(
  filtered: Venue[],
  allById: ReadonlyMap<string, Venue>,
  forcedId: string | null | undefined,
): Venue[] {
  const id = forcedId?.trim();
  if (!id) return filtered;
  if (filtered.some((venue) => venue.id === id)) return filtered;
  const forced = allById.get(id);
  if (!forced) return filtered;
  return [...filtered, forced];
}

/**
 * A list that keeps its identity while it holds the same members.
 *
 * Every read a venue sheet starts (its drops, its prices) rebuilds the venue
 * signals, and the filter pipeline re-runs on them. It almost always lets
 * through exactly the pins it let through before, but as a NEW array, so the
 * suggested crawl (a sort and score of every pub) and every memo keyed on the
 * list re-ran about a second after each tap (map-selection-inp).
 *
 * The answer always holds the input's members in the input's order; it is the
 * previous array only when that is already true, compared by reference so a
 * venue object replaced by a richer one still counts as a change. The held
 * value is a cache, so a render React discards can never make it wrong.
 */
export function createMemberStabilizer<T>(): (next: T[]) => T[] {
  let held: T[] | null = null;
  return (next) => {
    if (held && sameMembers(held, next)) return held;
    held = next;
    return next;
  };
}

function sameMembers<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}
