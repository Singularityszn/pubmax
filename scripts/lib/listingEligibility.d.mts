import type { UkPriceBundleRow } from "../../lib/ukPriceBundle.ts";

export declare function allowedListingUrl(
  row: { sourceUrl?: unknown },
  source: { kind?: string; access: { allowed: boolean } } | undefined,
  host: string | null,
  isAllowed: (url: string) => boolean,
): URL | null;

export declare function listingPredatesOperator(
  row: { observedAt?: unknown; dateBasis?: string },
  url: URL,
  leftOn: string | undefined,
): boolean;

export declare function listingUrlReader(
  source: { url: string; access: { allowed: boolean } } | undefined,
  isAllowed: (url: string) => boolean,
): (row: { sourceUrl?: unknown }) => URL | null;

export declare function fillUnpricedGaps(
  readDated: ReadonlyArray<{ bundleRow: UkPriceBundleRow; row: Record<string, unknown>; sourceId: string }>,
  priced: ReadonlySet<string>,
  solePartialSource: ReadonlyMap<string, string>,
  push: (row: UkPriceBundleRow) => void,
  report: { droppedReadDatedOnPriced?: number; droppedReadDatedUnsourced?: number },
): void;
