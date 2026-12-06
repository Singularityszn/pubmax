import "server-only";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { CRAWL_PINT_DROP_SOURCE, type CrawlPriceEvidenceRef } from "@/lib/crawlPriceEvidence";
import { pintTrustFor } from "@/lib/pintTrust";
import { parsePriceUpdates } from "@/lib/priceUpdates";
import { venueUpdateKey } from "@/lib/pubMap";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import rawPriceUpdates from "@/public/data/price_updates/latest.json";

export type CrawlPriceSnapshot = {
  priceGbp: number;
  source: string;
  observedOn: string;
  measure: "pint";
};

export function cleanCrawlStopPrice(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

export function readPriceSnapshot(value: unknown): CrawlPriceSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const { priceGbp, source, observedOn, measure } = value as Partial<CrawlPriceSnapshot>;
  if (measure !== "pint" || typeof source !== "string" || typeof observedOn !== "string") return null;
  const price = comparablePint({ cheapestPrice: priceGbp, priceSource: source, priceObservedAt: observedOn, measure });
  return price === null ? null : { priceGbp: price, source, observedOn, measure };
}

export async function snapshotStopPrice(stop: {
  venueId: string;
  priceGbp: number | null;
  priceEvidence?: CrawlPriceEvidenceRef;
}): Promise<CrawlPriceSnapshot | null> {
  if (stop.priceGbp === null) return null;
  const venue = await lookupCanonicalVenue(stop.venueId);
  if (venue.status !== "found") return null;
  const { canonicalId, slimVenue } = venue;
  const now = Date.now();
  const expected = stop.priceEvidence;
  const match = (amount: number | null, source: string | undefined, observedAt: string | undefined) => {
    if (amount !== stop.priceGbp || !source || !observedAt) return null;
    if (expected && (expected.source !== source || expected.observedAt !== observedAt)) return null;
    if (comparablePint({ cheapestPrice: amount, priceSource: source, priceObservedAt: observedAt }, now) === null) return null;
    return readPriceSnapshot({ priceGbp: amount, source, observedOn: observedAt.slice(0, 10), measure: "pint" });
  };
  const indexed = match(comparablePint(slimVenue, now), slimVenue.priceSource, slimVenue.priceObservedAt);
  if (expected && indexed) return indexed;
  const updates = cityIdFromVenueId(canonicalId) || isNationalBaseVenueId(canonicalId)
    ? [] : parsePriceUpdates(rawPriceUpdates, now);
  const lookupSourced = (key: string) => updates.find((update) => update.venueKey === key);
  const update = lookupSourced(canonicalId);
  const sourced = update ? match(update.price, update.source.label, update.observedAt) : null;
  if (expected && sourced) return sourced;

  const { pintDropsStore } = await import("@/lib/pintDropsStore");
  const drops = await pintDropsStore().listVisible(canonicalId).catch(() => []);
  const trust = pintTrustFor(drops, now);
  const drop = trust.state === "confirmed" || trust.state === "corroborated" ? trust.drop : null;
  const community = drop ? match(drop.priceGbp, CRAWL_PINT_DROP_SOURCE, drop.createdAt) : null;
  if (drop && community && (!sourced || !update || Date.parse(drop.createdAt) >= Date.parse(update.observedAt))) return community;
  if (sourced || indexed) return sourced ?? indexed;

  const { lookupVenueDetail } = await import("@/lib/venueDetailIndex");
  const detail = await lookupVenueDetail(canonicalId);
  if (detail.status !== "found") return null;
  const detailUpdate = lookupSourced(venueUpdateKey(detail.venue));
  const detailSourced = detailUpdate ? match(detailUpdate.price, detailUpdate.source.label, detailUpdate.observedAt) : null;
  const evidence = selectedComparableVenuePint(detail.venue, null, false);
  return detailSourced ?? (evidence
    ? match(comparablePint(evidence, now), evidence.priceSource ?? undefined, evidence.priceObservedAt ?? undefined)
    : null);
}
