export declare const UK_BASE_OVERVIEW_BUDGET_BYTES: number;

type UkBaseOverviewSources = { places: unknown[][]; closedIds: ReadonlySet<string> };

export declare function readUkBaseOverviewSources(root: string): UkBaseOverviewSources;

export declare function buildUkBaseOverview(
  manifest: { urlPrefix: string; generatedFrom?: { count?: number } },
  shards: ReadonlyArray<{ id: string; rows: readonly unknown[]; listedPints?: Record<string, unknown> }>,
  sources: UkBaseOverviewSources,
): {
  version: 1;
  urlPrefix: string;
  count: number;
  cells: Array<[number, number, number]>;
  /** Aligned with `cells`: lowest listed pint in pence, pubs with a listed pint, area name. */
  pints: Array<[number, number, string] | 0>;
};
