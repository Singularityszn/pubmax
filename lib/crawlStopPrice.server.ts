import "server-only";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { CRAWL_PINT_DROP_SOURCE, type CrawlPriceEvidenceRef } from "@/lib/crawlPriceEvidence";
import { pintTrustFor } from "@/lib/pintTrust";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { REPORTED_PINT_LABEL } from "@/lib/overviewDisplayablePint";
import type { reportedPintEvidence } from "@/lib/reportedPintEvidence.server";
import { parsePriceUpdates } from "@/lib/priceUpdates";
import { venueUpdateKey } from "@/lib/pubMap";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import rawPriceUpdates from "@/public/data/price_updates/latest.json";

export type CrawlPriceSnapshot = {
  priceGbp: number;
  source: string;
  observedOn: string | null;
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
  if (measure !== "pint" || typeof source !== "string") return null;
  const price = comparablePint({ cheapestPrice: priceGbp, priceSource: source, measure });
  const day = typeof observedOn === "string" && /^\d{4}-\d{2}-\d{2}/.test(observedOn) ? observedOn.slice(0, 10) : null;
  return price === null ? null : { priceGbp: price, source, observedOn: day, measure };
}

export function withoutUndatedSnapshots<T extends { price_snapshot: CrawlPriceSnapshot | null }>(rows: T[]): T[] | null {
  const undated = (row: T) => row.price_snapshot !== null && row.price_snapshot.observedOn === null;
  return rows.some(undated) ? rows.map((row) => undated(row) ? { ...row, price_snapshot: null } : row) : null;
}

type SubmittedStop = {
  venueId: string;
  note?: string;
  priceGbp: number | null;
  priceEvidence?: CrawlPriceEvidenceRef;
};

export async function snapshotCrawlStops(stops: readonly SubmittedStop[]) {
  const now = Date.now();
  const reported = stops.filter((stop) => stop.priceEvidence?.source === REPORTED_PINT_LABEL);
  const reports = reported.length
    ? await import("@/lib/reportedPintEvidence.server").then(({ reportedPintEvidence }) =>
        reportedPintEvidence(reported.map((stop) => stop.venueId), now))
    : null;
  return Promise.all(stops.map(async (stop, position) => ({
    venueId: stop.venueId, note: stop.note, position,
    priceSnapshot: await snapshotStopPrice(stop, now, reports),
  })));
}

async function snapshotStopPrice(
  stop: SubmittedStop, now: number, reports: Awaited<ReturnType<typeof reportedPintEvidence>> | null,
): Promise<CrawlPriceSnapshot | null> {
  if (stop.priceGbp === null) return null;
  const venue = await lookupCanonicalVenue(stop.venueId);
  if (venue.status !== "found") return null;
  const { canonicalId, slimVenue } = venue;
  const expected = stop.priceEvidence;
  const match = (amount: number | null, source: string | undefined, observedAt: string | null | undefined) => {
    if (amount !== stop.priceGbp || !source) return null;
    if (expected && (expected.source !== source || expected.observedAt !== (observedAt ?? null))) return null;
    return readPriceSnapshot({ priceGbp: amount, source, observedOn: observedAt, measure: "pint" });
  };
  if (expected?.source === REPORTED_PINT_LABEL) {
    const current = reports?.(slimVenue);
    return current?.pence && current.source?.observedAt
      ? match(current.pence / 100, current.source.label, current.source.observedAt) : null;
  }
  const indexed = match(comparablePint(slimVenue), slimVenue.priceSource, slimVenue.priceObservedAt);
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
  if (drop && community && (!sourced || !update || observationOrderOf(drop.createdAt, now) >= observationOrderOf(update.observedAt, now))) return community;
  if (sourced || indexed) return sourced ?? indexed;

  const { lookupVenueDetail } = await import("@/lib/venueDetailIndex");
  const detail = await lookupVenueDetail(canonicalId);
  if (detail.status !== "found") return null;
  const detailUpdate = lookupSourced(venueUpdateKey(detail.venue));
  const detailSourced = detailUpdate ? match(detailUpdate.price, detailUpdate.source.label, detailUpdate.observedAt) : null;
  const evidence = selectedComparableVenuePint(detail.venue, null, false);
  return detailSourced ?? (evidence
    ? match(comparablePint(evidence), evidence.priceSource ?? undefined, evidence.priceObservedAt ?? undefined)
    : null);
}
