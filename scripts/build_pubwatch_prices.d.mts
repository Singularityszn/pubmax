import type { BranchIdentity } from "@/lib/harvest/ukPriceCrawl";
import type { PubWatchObservation, PubWatchPackName, PubWatchPriceRow } from "@/lib/harvest/pubwatch";

export type PubWatchCachedPage = {
  ref: string;
  facts: { path: string; readAt: string; rows: PubWatchPriceRow[] };
};

export type PubWatchPackRow = PubWatchObservation & { venueId: string; sourceUrl: string };

export declare function packVenuePaths(sitemap: string, pack?: PubWatchPackName): Map<string, string>;

export declare function buildPubWatchPack(
  cached: ReadonlyArray<PubWatchCachedPage>,
  origin: string,
  pack?: PubWatchPackName,
  osmPubs?: ReadonlyMap<string, string | BranchIdentity>,
): {
  source: string;
  sourceId: string;
  readAt: string;
  counts: { pagesRead: number; pricedPages: number; droppedUnnamed: number; rows: number };
  rows: PubWatchPackRow[];
};

export declare function recheckPubWatchPack<T extends { counts: Record<string, number>; rows: PubWatchPackRow[] }>(pack: T): T;
