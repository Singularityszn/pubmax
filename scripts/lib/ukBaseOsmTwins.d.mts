export function reviewedOsmTwins(
  byRef: ReadonlyMap<string, { name: unknown; address?: unknown; lat: unknown; lng: unknown }>,
): Map<string, string>;

export function mergeOsmTwins(rows: ReadonlyArray<ReadonlyArray<unknown>>): {
  rows: unknown[][];
  twins: Map<string, string>;
};

type Branch = { osmId: string; name: string; lat: number; lng: number; address?: string | null; website?: string | null; brand?: string | null };
export function reviewedBarTwins(pubs: readonly Branch[], bars: readonly Branch[]): Map<string, string>;
export function reviewedLeedsOwner(
  pub: Branch, curatedVenues: readonly { id: string; name: string; lat: number; lng: number }[],
): string | null;
