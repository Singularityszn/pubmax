export interface OsmPub {
  osmId: string;
  name: string;
  amenity: string | null;
  lat: number;
  lng: number;
  address: string | null;
  locality: string | null;
  postcode: string | null;
  website: string | null;
  openingHours: string | null;
  brewery: string | null;
  operator: string | null;
  outdoorSeating: boolean;
  smoking: Record<string, string> | null;
  cuisine: string | null;
  wikidata: string | null;
  wikipedia: string | null;
}

export function withoutContactTags<T>(raw: T): T;

export function normalizeOsmPubElement(
  element: unknown,
  options?: { fallbackCity?: string | null },
): OsmPub | null;

/** An `amenity=pub` with a position and no `name` tag. It never carries a name. */
export interface UnnamedOsmPub {
  nameEvidence?: string;
  osmId: string;
  amenity: "pub";
  lat: number;
  lng: number;
  address: string | null;
  postcode: string | null;
}

export function normalizeUnnamedOsmPubElement(element: unknown): UnnamedOsmPub | null;

export interface OsmVenue extends OsmPub {
  kind: string;
  taxonomyKey: string;
  shop: string | null;
  tourism: string | null;
  office: string | null;
  internetAccess?: string;
  internetAccessFee?: string;
  internetAccessSsid?: string;
  wheelchair?: string;
  capacity?: string;
  brand?: string;
  laptop?: string;
  laptopFriendly?: string;
  takeaway?: string;
  food?: string;
  alcohol?: string;
}

export function normalizeOsmVenueElement(
  element: unknown,
  options: { kind: string; taxonomyKey: string; fallbackCity?: string | null },
): OsmVenue | null;

export type OsmPubFactField =
  | "openingHours"
  | "hoursCheckDate"
  | "checkDate"
  | "wheelchair"
  | "liveSport"
  | "outdoorSeating"
  | "beerGarden"
  | "realAle"
  | "dog"
  | "menuUrl"
  | "facebook"
  | "instagram"
  | "twitter"
  | "operator"
  | "brand"
  | "brewery";

export const OSM_PUB_FACT_TAGS: ReadonlyArray<readonly [OsmPubFactField, readonly string[]]>;

/** The verbatim OSM facts one element states, or null when it states none. */
export function readOsmPubFacts(
  tags: Record<string, unknown> | undefined,
): Partial<Record<OsmPubFactField, string>> | null;

export function sortOsmPubs<T extends { osmId: string; lat: number; lng: number }>(pubs: T[]): T[];
