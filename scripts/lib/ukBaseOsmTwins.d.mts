export function reviewedOsmTwins(
  byRef: ReadonlyMap<string, { name: unknown; lat: unknown; lng: unknown }>,
): Map<string, string>;

export function mergeOsmTwins(rows: ReadonlyArray<ReadonlyArray<unknown>>): {
  rows: unknown[][];
  twins: Map<string, string>;
};
