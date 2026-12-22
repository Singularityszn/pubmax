import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { decodeCrawl, type AltCrawlStyle, type UnpricedPlan } from "@/lib/crawlUrl";
import { initialFilters, type CrawlMode, type Filters } from "@/lib/venues";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

// Only the map reads a crawl link back. This stays out of lib/crawlUrl.ts, which
// every page that writes such a link loads, so those pages do not load the alias table.

/** Whether a pub that a link names has closed. An old link can hold an id that has since moved. */
export function isClosedLinkedStop(id: string): boolean {
  return isVerifiedClosedVenue(canonicalBundledVenueId(id));
}

// Convenience: fold a decoded URL onto the app defaults into full initial state.
// A pub that closed after the link was made is no stop: `closedStops` keeps its
// id so the map can name it. A link with no open pub left is no crawl at all.
export function seedCrawlState(search: string): {
  closedStops?: string[];
  unpricedPlan?: UnpricedPlan;
  mode: CrawlMode;
  filters: Filters;
  builtIds: string[];
  selectedVenueId: string;
  bandId: string;
  altStyle: AltCrawlStyle;
  landmarkId: string;
  crawlId: string;
  drinkMaxPence: number | null;
} {
  const decoded = decodeCrawl(new URLSearchParams(search));
  const linkedStops = decoded.builtIds ?? [];
  const closedStops = linkedStops.filter(isClosedLinkedStop);
  const builtIds = linkedStops.filter((id) => !closedStops.includes(id));
  const crawlClosed = closedStops.length > 0 && builtIds.length === 0;
  return {
    ...(closedStops.length > 0 ? { closedStops } : {}),
    ...(decoded.unpricedPlan && !crawlClosed ? { unpricedPlan: decoded.unpricedPlan } : {}),
    mode: crawlClosed ? "suggest" : decoded.mode ?? "suggest",
    filters: { ...initialFilters, ...decoded.filters },
    builtIds,
    selectedVenueId: decoded.selectedVenueId ?? "",
    bandId: decoded.bandId ?? "",
    altStyle: decoded.altStyle ?? "pint",
    landmarkId: decoded.landmarkId ?? "",
    crawlId: decoded.crawlId ?? "",
    drinkMaxPence: decoded.drinkMaxPence ?? null,
  };
}
