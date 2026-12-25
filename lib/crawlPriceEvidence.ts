import { selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { REPORTED_PINT_LABEL } from "@/lib/overviewDisplayablePint";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

export const CRAWL_PINT_DROP_SOURCE = "Corroborated Pint Drop";
export const PUB_SENT_SOURCE = "Price sent by the pub";

export type CrawlPriceEvidenceRef = { source: string; observedAt: string | null };

export function crawlPriceEvidenceRef(value: unknown): CrawlPriceEvidenceRef | null {
  if (!value || typeof value !== "object") return null;
  const { source, observedAt } = value as Partial<CrawlPriceEvidenceRef>;
  if (typeof source !== "string" || !source.trim() || source.length > 300) return null;
  return { source, observedAt: typeof observedAt === "string" && observedAt.length <= 40 ? observedAt : null };
}

export function selectedCrawlPriceEvidence(
  venue: Venue & Partial<Pick<PricedVenue, "sourcedPrice">>,
  priceGbp: number | null,
  signal?: VenueSignal,
): CrawlPriceEvidenceRef | null {
  if (priceGbp === null) return null;
  if (signal?.latestContributorPrice === priceGbp) {
    const at = signal.latestContributorAt;
    const observedAt = typeof at === "number" && Number.isFinite(new Date(at).getTime()) ? new Date(at).toISOString() : null;
    return { source: REPORTED_PINT_LABEL, observedAt };
  }
  if (venue.sourcedPrice) {
    return { source: venue.sourcedPrice.sourceLabel, observedAt: venue.sourcedPrice.observedAt };
  }
  if (priceGbp === venue.latestContributorPrice && venue.latestContributorAt) {
    return { source: CRAWL_PINT_DROP_SOURCE, observedAt: venue.latestContributorAt };
  }
  const evidence = selectedComparableVenuePint(venue, null, false);
  if (!evidence || comparablePint(evidence) !== priceGbp) return null;
  return crawlPriceEvidenceRef({ source: evidence.priceSource, observedAt: evidence.priceObservedAt });
}
