export type UkBaseIdSuccession = { from: string; to: string };

export type RetiredUkBaseVenue = { id: string; name: string; area: string; lat: number; lng: number };

export function ukBaseIdDepartures(
  previousRows: ReadonlyArray<ReadonlyArray<unknown>>,
  nextRows: ReadonlyArray<ReadonlyArray<unknown>>,
  liveCuratedIds: ReadonlySet<string>,
  twins?: ReadonlyMap<string, string>,
): Array<{
  pub: {
    osmId: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    curatedVenueId: string;
  };
  from: string;
  to: string | null;
}>;

export function planUkBaseVenueIdAliases(
  root: string,
  previousRows: ReadonlyArray<ReadonlyArray<unknown>>,
  nextRows: ReadonlyArray<ReadonlyArray<unknown>>,
  liveCuratedIds: ReadonlySet<string>,
  twins?: ReadonlyMap<string, string>,
): Promise<{
  superseded: UkBaseIdSuccession[];
  retired: RetiredUkBaseVenue[];
  doc: Record<string, unknown> | null;
}>;

export function venueAliasPairs(root: string, ukAliases?: Record<string, string>): Promise<Array<[string, string]>>;

export function publishUkBaseWithAliases<T>(options: {
  root: string;
  doc: Record<string, unknown> | null;
  joinedDoc?: Record<string, unknown>;
  publishShards: () => Promise<T>;
}): Promise<T>;
