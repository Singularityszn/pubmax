import type { PartialBeerList } from "./lib/ownReadings.mjs";
import type { BranchIdentity } from "../lib/harvest/ukPriceCrawl.ts";
import type { UkPriceBundleRow } from "../lib/ukPriceBundle.ts";

export declare function ownSiteLaneAudit(report: Record<string, number>): {
  regionWinner: (row: UkPriceBundleRow) => UkPriceBundleRow | undefined;
  regionWinners: () => Set<UkPriceBundleRow>;
};

/** The drop counts the site-harvest lane writes into the build report. */
export type SiteHarvestLaneReport = {
  droppedRefusedHost: number;
  droppedOtherBranch: number;
  droppedUnresolvedVenue: number;
};

export declare function osmPubIdentities(
  snapshotPubs: ReadonlyArray<Record<string, unknown>>,
  reviewedOwners?: ReadonlyMap<string, string>,
  cityRows?: ReadonlyArray<Record<string, unknown>>,
): Map<string, BranchIdentity>;

export declare function siteHarvestContext(
  harvestRows: ReadonlyArray<Record<string, unknown>>,
  pubs: ReadonlyArray<{ ref: string; name: string; lat: number; lng: number }>,
  owners: Map<string, string>,
  snapshotPubs: ReadonlyArray<Record<string, unknown>>,
  drinkVenues?: ReadonlyArray<Record<string, unknown>>,
): { owners: Map<string, string>; servedRefs: Set<string>; pubIdentities: Map<string, BranchIdentity> };

export declare function reconcilePrintedMenuReadings(held: Map<string, UkPriceBundleRow>): void;

export declare function addSiteHarvestRows(
  harvestRows: ReadonlyArray<Record<string, unknown>>,
  options: {
    owners: ReadonlyMap<string, string>;
    servedRefs: ReadonlySet<string>;
    push: (row: UkPriceBundleRow) => void;
    report: SiteHarvestLaneReport;
    boundaries?: unknown;
    venueAliases?: Record<string, string>;
    pubIdentities?: ReadonlyMap<string, BranchIdentity>;
  },
): void;

export declare function addListingSiteRows(
  packs: ReadonlyArray<Record<string, unknown> | {
    listing: { sourceId: string; publisher: string };
    rows: ReadonlyArray<Record<string, unknown>>;
  }>,
  options: {
    owners: ReadonlyMap<string, string>;
    servedRefs: ReadonlySet<string>;
    venueAliases?: Record<string, string>;
    baselineDays?: ReadonlyMap<string, string>;
    beerBoards?: ReadonlyMap<string, PartialBeerList>;
    listing?: { sourceId: string; publisher: string };
    pubIdentities?: ReadonlyMap<string, BranchIdentity>;
    leftDays?: ReadonlyMap<string, string>;
    pinnedKeys?: ReadonlySet<string>;
    now?: number;
    push: (row: UkPriceBundleRow) => void;
    report: {
      droppedOtherBranch?: number;
      droppedUnnamed?: number;
      droppedRefusedHost: number;
      droppedUnresolvedVenue: number;
      droppedOlderThanOnRecord: number;
      droppedBeforeOperatorChange?: number;
      droppedReadDatedOnPriced?: number;
      droppedReadDatedUnsourced?: number;
    };
  },
): void;

export declare function curatedBaselineDays(
  rows: ReadonlyArray<Record<string, unknown>> | null | undefined,
  readings?: ReadonlyMap<string, readonly Record<string, unknown>[]>,
): Map<string, string>;

/** True for a site-harvest bundle row a region scrape pack produced. */
export declare function regionHarvestBundleRowTest(): (row: UkPriceBundleRow) => boolean;
