// URL-only map arrival rules shared by the map and the root prompt budget.
// Keep map rendering, venue data and price helpers outside this module.

import { parseUkPlaceMapArrival } from "@/lib/ukPlaceMapArrival";
import { isUkNationalBrowse } from "@/lib/ukNationalBrowse";
import { CRAWL_ARRIVAL_PARAMS, searchHasArrivalParam, TRUSTED_HANDOFF_ARRIVAL_PARAMS } from "@/lib/mapArrivalParams";

// §4.5: did the page arrive with any crawl-shaping URL param (a shared/deep
// link)? If any are present the arrival is intentional and we never onboard.
// Module-level (pure) so the branch lives off PubMap's complexity budget.
// `drink=` counts (landing drink-shape taps) but is NOT a planner-open signal.
function hasCrawlArrivalParams(search: string): boolean {
  // Intentional deep links (landmark/band/food/log/etc.) must also suppress
  // curated onboarding — not only crawl planner params (#79 follow-up).
  return searchHasArrivalParam(search, CRAWL_ARRIVAL_PARAMS);
}

export type MapIntentQuery = string | { get(name: string): string | null };

export function hasMapLogIntent(query: MapIntentQuery): boolean {
  if (typeof query !== "string") return query.get("log") === "1";
  const normalized = query.startsWith("?") ? query.slice(1) : query;
  return new URLSearchParams(normalized).get("log") === "1";
}

/** A log request that names no drink asks for a pint. The open map then leaves its own drink behind. */
export function isPintLogRequest(query: MapIntentQuery): boolean {
  const params = typeof query === "string" ? new URLSearchParams(query) : query;
  return hasMapLogIntent(query) && params.get("drink") === null;
}

// Trusted-handoff arrival markers not already recognised by
// hasCrawlArrivalParams: the planner deep link (plan=1), the accepted-handoff
// sentinel (accept=1), and the fixed acceptance source (src=<source>).
/** Whether the frozen arrival search string alone marks an explicit Map arrival. */
export function searchHasExplicitMapIntent(search: string): boolean {
  return (
    hasCrawlArrivalParams(search) ||
    hasMapLogIntent(search) ||
    searchHasArrivalParam(search, TRUSTED_HANDOFF_ARRIVAL_PARAMS) ||
    parseUkPlaceMapArrival(search) !== null ||
    isUkNationalBrowse(search)
  );
}
