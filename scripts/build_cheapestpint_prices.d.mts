import type { CheapestPintObservation, CheapestPintPriceRow } from "@/lib/harvest/cheapestPint";

/** What a rendered pub page states. */
export type CheapestPintPageFacts = {
  path: string;
  readAt: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  rows: CheapestPintPriceRow[];
};

export type CheapestPintPackRow = CheapestPintObservation & { venueId: string; venueName: string; sourceUrl: string };

export declare function buildCheapestPintPack(
  cached: ReadonlyArray<CheapestPintPageFacts>,
  grid: Map<string, unknown[]>,
  origin: string,
  openWetherspoons?: ReadonlyArray<{ lat: number; lng: number }>,
  ownMenuVenues?: ReadonlySet<string>,
): {
  source: string;
  sourceId: string;
  readAt: string;
  counts: {
    pagesRead: number;
    pricedPages: number;
    matchedPubs: number;
    rows: number;
    undatedRows: number;
    leftWetherspoon: number;
    ownMenu: number;
    unmatched: { "no-identity": number; "no-venue": number; ambiguous: number };
  };
  rows: CheapestPintPackRow[];
};
