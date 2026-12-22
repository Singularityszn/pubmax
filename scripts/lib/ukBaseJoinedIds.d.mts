export const UK_BASE_JOINED_IDS_FILE: string;
export function planUkBaseJoinedIds(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  curatedById: ReadonlyMap<string, { lat: number; lng: number }>,
  aliasPairs: Iterable<readonly [string, string]>,
): { doc: { joined: Record<string, string> }; leftOut: string[] };
