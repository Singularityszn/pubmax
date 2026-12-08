import type { OsmPubFactField } from "./lib/osmPubNormalizer.mjs";

export const OSM_PUB_FACTS_LICENCE: {
  name: string;
  url: string;
  attribution: string;
  copyrightUrl: string;
};

export type FormerOperatorSite = { lat: number; lng: number; operator: string };

export function formerOperatorSites(datasetRows: ReadonlyArray<Record<string, unknown>>): FormerOperatorSite[];

export function buildOsmPubFacts(
  chunks: ReadonlyArray<{ timestamp: unknown; elements: unknown[] }>,
  bbox?: readonly number[],
  formerOperators?: ReadonlyArray<FormerOperatorSite>,
): {
  version: 1;
  licence: typeof OSM_PUB_FACTS_LICENCE;
  source: string;
  bbox: number[];
  extractedAt: string | null;
  counts: { pubs: number; withFacts: number; fields: Record<string, number> };
  rows: Array<{ osmId: string; readOn: string } & Partial<Record<OsmPubFactField, string>>>;
};
