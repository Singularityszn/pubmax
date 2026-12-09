import type { Route } from "playwright";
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
    unmatched: { "no-identity": number; "no-venue": number; ambiguous: number };
  };
  rows: CheapestPintPackRow[];
};

export declare function routeCheapestPintNavigation(route: Route): Promise<void>;
