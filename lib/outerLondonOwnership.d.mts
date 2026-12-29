export interface OuterLondonCuratedVenue {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface OuterLondonPub {
  osmId?: string;
  name?: unknown;
  address?: unknown;
  lat: number;
  lng: number;
}

export function outerLondonOwnerForPub(
  pub: OuterLondonPub,
  curatedVenues: OuterLondonCuratedVenue[],
  venueAliases?: Readonly<Record<string, string>>,
): string | null;

export function outerLondonOwnerIndex(
  curatedVenues: readonly OuterLondonCuratedVenue[],
  venueAliases?: Readonly<Record<string, string>>,
): (pub: OuterLondonPub) => string | null;

export type LondonOsmCandidate = [osmId: string, owner: string, nearest?: string | null];
export function londonOsmCandidates(
  venues: readonly OuterLondonCuratedVenue[],
  pubs: readonly unknown[],
): LondonOsmCandidate[];
export function londonOsmOwner(
  candidate: LondonOsmCandidate,
  aliases: Readonly<Record<string, string>>,
  hasVenue: (id: string) => boolean,
): string | null;
export function londonOsmIdentity(
  venues: readonly OuterLondonCuratedVenue[],
  source: string,
  rows: readonly LondonOsmCandidate[],
): string;

export const NEAR_NAME_OWNER_RADIUS_M: number;

export function nearNameOwnerIndex(
  curatedVenues: ReadonlyArray<OuterLondonCuratedVenue>,
  options?: { radiusM?: number },
): (pub: OuterLondonPub) => string | null;
