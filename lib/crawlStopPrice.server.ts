import "server-only";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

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

export async function snapshotStopPrice(stop: { venueId: string; priceGbp: number | null }): Promise<CrawlPriceSnapshot | null> {
  if (stop.priceGbp === null) return null;
  const venue = await lookupCanonicalVenue(stop.venueId);
  if (venue.status !== "found") return null;
  const { slimVenue } = venue;
  if (comparablePint(slimVenue) !== stop.priceGbp) return null;
  return readPriceSnapshot({
    priceGbp: stop.priceGbp,
    source: slimVenue.priceSource,
    observedOn: slimVenue.priceObservedAt?.slice(0, 10),
    measure: "pint",
  });
}
