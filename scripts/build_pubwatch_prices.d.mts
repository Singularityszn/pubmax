import type { PubWatchObservation, PubWatchPriceRow } from "@/lib/harvest/pubwatch";

export type PubWatchCachedPage = {
  ref: string;
  facts: { path: string; readAt: string; rows: PubWatchPriceRow[] };
};

export type PubWatchPackRow = PubWatchObservation & { venueId: string; sourceUrl: string };

export declare function londonVenuePaths(sitemap: string): Map<string, string>;

export declare function buildPubWatchPack(
  cached: ReadonlyArray<PubWatchCachedPage>,
  origin: string,
): {
  source: string;
  sourceId: string;
  readAt: string;
  counts: { pagesRead: number; pricedPages: number; rows: number };
  rows: PubWatchPackRow[];
};

export declare function recheckPubWatchPack<T extends { counts: Record<string, number>; rows: PubWatchPackRow[] }>(pack: T): T;
