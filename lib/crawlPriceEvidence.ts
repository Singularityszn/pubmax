import { selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { comparablePint } from "@/lib/comparablePint.mjs";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { Venue } from "@/lib/venues";

export const CRAWL_PINT_DROP_SOURCE = "Corroborated Pint Drop";

export type CrawlPriceEvidenceRef = { source: string; observedAt: string };

export function crawlPriceEvidenceRef(value: unknown): CrawlPriceEvidenceRef | null {
  if (!value || typeof value !== "object") return null;
  const { source, observedAt } = value as Partial<CrawlPriceEvidenceRef>;
  return typeof source === "string" && source.trim() && source.length <= 300 &&
    typeof observedAt === "string" && observedAt.length <= 40 && Number.isFinite(Date.parse(observedAt))
    ? { source, observedAt } : null;
}

export function selectedCrawlPriceEvidence(
  venue: Venue & Partial<Pick<PricedVenue, "sourcedPrice">>,
): CrawlPriceEvidenceRef | null {
  if (venue.sourcedPrice) {
    return { source: venue.sourcedPrice.sourceLabel, observedAt: venue.sourcedPrice.observedAt };
  }
  if (venue.cheapestPrice != null && venue.cheapestPrice === venue.latestContributorPrice && venue.latestContributorAt) {
    return { source: CRAWL_PINT_DROP_SOURCE, observedAt: venue.latestContributorAt };
  }
  const evidence = selectedVenuePintEvidence(venue);
  if (comparablePint({ cheapestPrice: venue.cheapestPrice, anchorLabel: venue.anchorLabel, ...evidence }) === null) return null;
  return crawlPriceEvidenceRef({ source: evidence.priceSource, observedAt: evidence.priceObservedAt });
}
