import type { Locality } from "@/lib/localities";
import type { CrawlMode } from "@/lib/venues";

/** Landing drink-shape taps (`?drink=` / `?cocktails=1`) stay on the clean map. */
export function isDrinkShapeArrival(search: string): boolean {
  const params = new URLSearchParams(search);
  const pickedPlan = params.get("mode") === "build"
    && (params.get("pubs") ?? "").split(",").some((id) => id.trim());
  if (pickedPlan) return false;
  return /[?&]drink=/.test(search) || /[?&]cocktails=1(?:&|$)/.test(search);
}

/**
 * Curated / featured crawl deep-links (`?crawl=` or `?pubs=` + `mode=build`).
 * Map-first: show the polyline + mapped-route chip; keep the planner closed.
 */
export function isCuratedCrawlArrival(search: string): boolean {
  return /[?&]crawl=/.test(search) || (/[?&]pubs=/.test(search) && /[?&]mode=build/.test(search));
}

/**
 * Outer-borough / place browse deep-links (`?q=Barnet`, `?q=Croydon&mode=suggest`).
 * Map-first: frame the filtered venues; keep the planner closed.
 * Excludes drink / crawl / pubs arrivals that also carry `q=`.
 */
export function isBoroughBrowseArrival(search: string): boolean {
  if (!/[?&]q=/.test(search)) return false;
  if (isDrinkShapeArrival(search)) return false;
  if (isCuratedCrawlArrival(search)) return false;
  if (/[?&]pubs=/.test(search)) return false;
  return true;
}

/**
 * Borough browse (`?q=`): fit the filtered venue set once after load.
 * Query-venue framing owns the camera — not city bounds.
 */
export function shouldFitQueryVenuesOnArrival(search: string): boolean {
  return isBoroughBrowseArrival(search);
}

/**
 * What a URL-restored search query (`?q=`) should do to the camera once the map
 * is ready and the pins have matched. The query frames its matches without
 * opening a venue sheet. Only an explicit `sel` restores a sheet. A query
 * with no matches leaves the camera still.
 */
export type QueryRestoreFit = "fit-matches" | "none";

export function resolveQueryRestoreFit(matchCount: number): QueryRestoreFit {
  if (matchCount <= 0) return "none";
  return "fit-matches";
}

export type ArrivalQueryRestore = "wait" | "fit-matches" | "retire";

/**
 * Decide whether the frozen arrival query may still move the live Map.
 *
 * `arrivalSearch` is intentionally frozen at mount, but `currentQuery` belongs
 * to the reader after that. Clearing or changing search therefore retires the
 * one-shot restore. A Venue selection owns the camera too, so it also retires
 * restoration instead of leaving a latent replay after the sheet closes.
 */
export function resolveArrivalQueryRestore(input: {
  arrivalSearch: string;
  currentQuery: string;
  mapReady: boolean;
  selectedVenueId: string;
  didRestore: boolean;
  matchCount: number;
}): ArrivalQueryRestore {
  const arrivalParams = new URLSearchParams(input.arrivalSearch);
  const arrivalQuery = arrivalParams.get("q")?.trim() ?? "";
  if (
    !shouldFitQueryVenuesOnArrival(input.arrivalSearch) ||
    !arrivalQuery ||
    input.currentQuery.trim() !== arrivalQuery ||
    arrivalParams.get("sel")?.trim() ||
    input.selectedVenueId ||
    input.didRestore
  ) {
    return "retire";
  }
  if (!input.mapReady) return "wait";
  const fit = resolveQueryRestoreFit(input.matchCount);
  return fit === "none" ? "wait" : fit;
}

/**
 * Whether the planner (left drawer) should open on first paint.
 *
 * Arrival rules: docs/MAP_URL_PARAMS.md#history-and-filter-synchronisation.
 */
export function shouldOpenPlanningInitially(
  seededMode: CrawlMode,
  search: string,
): boolean {
  // Keep this in the initializer — do not force-close via useEffect
  // (react-hooks/set-state-in-effect).
  if (/[?&]plan=1(?:&|$)/.test(search)) return true;
  if (isDrinkShapeArrival(search)) return false;
  // Curated check before mode=build — curated URLs always carry mode=build.
  if (isCuratedCrawlArrival(search)) return false;
  // Borough browse always closes the planner (map-first), even with mode=/style=.
  if (isBoroughBrowseArrival(search)) return false;
  return (
    seededMode === "build" || /[?&]mode=/.test(search)
  );
}

/** Outer borough pins may all lie outside a phone's initial London tiles.
 * Use the map's own gazetteer to reach them, only for an exact borough. */
export function boroughQueryCenter(query: string, places: readonly Locality[]): [number, number] | null {
  const name = query.trim().toLowerCase();
  if (!name) return null;
  const matches = places.filter((place) => place.borough.toLowerCase() === name);
  if (!matches.length) return null;
  return [
    matches.reduce((sum, place) => sum + place.lng, 0) / matches.length,
    matches.reduce((sum, place) => sum + place.lat, 0) / matches.length,
  ];
}
