import type { CityId } from "@/lib/cities";

export const CITY_VENUE_ID_PREFIX: Partial<Record<CityId, string>> = {
  manchester: "mcr",
  birmingham: "bhm",
  leeds: "lds",
  liverpool: "liv",
  oxford: "oxf",
  durham: "dur",
  glasgow: "glw",
  bristol: "bri",
  cambridge: "cam",
  bath: "bat",
  llandudno: "lla",
} as const;

const CITY_BY_PREFIX: ReadonlyMap<string, CityId> = new Map(
  Object.entries(CITY_VENUE_ID_PREFIX).map(([cityId, prefix]) => [
    prefix,
    cityId as CityId,
  ]),
);

const CITY_VENUE_ID_SUFFIX = "[a-z0-9]{1,12}$";
const CITY_PREFIXED_VENUE_ID_RE = new RegExp(`^venue-([a-z]{3})-${CITY_VENUE_ID_SUFFIX}`);

/**
 * The id prefix the UK-wide OSM base layer stamps. It is salted so it can never
 * collide with a curated `venue-…` id (the convention data/cities/README.md sets
 * for city packs). It lives here, beside the city prefixes, because this module
 * is what a reader asks "where does this id say it is?" - and the honest answer
 * for a base id is "nowhere in particular". A reader that needs only the prefix
 * imports it from here, so it does not load the base layer with it.
 */
export const UK_BASE_ID_PREFIX = "venue-uk-";
export const IE_BASE_ID_PREFIX = "venue-ie-";

/**
 * Is this a national base-layer pub rather than a curated city venue?
 *
 * It matters to anything that reads a city off an id: `venue-uk-n251829660`
 * carries no three-letter city prefix, so a London-by-default fallback labelled
 * every unpriced pub in the country a London one (review finding F-21).
 */
export function isNationalBaseVenueId(venueId: string): boolean {
  return venueId.startsWith(UK_BASE_ID_PREFIX) || venueId.startsWith(IE_BASE_ID_PREFIX);
}

/** Strict form for a national map link supplied across a network or sign-in boundary. */
export function isNationalPubLinkId(id: string): boolean {
  return /^venue-(?:uk|ie)-[nwr][1-9]\d{0,18}$/.test(id);
}

export function venueCityPrefix(venueId: string): string | null {
  return CITY_PREFIXED_VENUE_ID_RE.exec(venueId)?.[1] ?? null;
}

export function cityIdFromVenueId(venueId: string): CityId | null {
  const prefix = venueCityPrefix(venueId);
  return prefix ? CITY_BY_PREFIX.get(prefix) ?? null : null;
}

export function usesLondonPriceIndex(venueId: string): boolean {
  return !isNationalBaseVenueId(venueId) && !cityIdFromVenueId(venueId);
}

export function venueIdMatchesCity(venueId: string, cityId: CityId): boolean {
  const prefix = venueCityPrefix(venueId);
  if (cityId === "london") return prefix === null;
  return prefix === CITY_VENUE_ID_PREFIX[cityId];
}

/**
 * venueIdMatchesCity as a PostgreSQL regex, so a capped read can scope by city
 * before its LIMIT. London is every id that does not match `pattern`.
 */
export function cityVenueIdPattern(cityId: CityId): { pattern: string; negate: boolean } | null {
  if (cityId === "london") return { pattern: `^venue-[a-z]{3}-${CITY_VENUE_ID_SUFFIX}`, negate: true };
  const prefix = CITY_VENUE_ID_PREFIX[cityId];
  return prefix ? { pattern: `^venue-${prefix}-${CITY_VENUE_ID_SUFFIX}`, negate: false } : null;
}

/**
 * Friendly label when no source can name a venue id. It names a city only when
 * the id itself states one. A national id states none.
 */
export function unresolvedVenueLabel(venueId?: string | null): string {
  const cityId = venueId ? cityIdFromVenueId(venueId) : null;
  switch (cityId) {
    case "manchester":
      return "A Manchester pub";
    case "birmingham":
      return "A Birmingham pub";
    case "leeds":
      return "A Leeds pub";
    case "liverpool":
      return "A Liverpool pub";
    case "oxford":
      return "An Oxford pub";
    case "durham":
      return "A Durham pub";
    case "glasgow":
      return "A Glasgow pub";
    case "bristol":
      return "A Bristol pub";
    case "cambridge":
      return "A Cambridge pub";
    case "bath":
      return "A Bath pub";
    case "llandudno":
      return "A Llandudno pub";
    default:
      return venueId && !isNationalBaseVenueId(venueId) && !venueCityPrefix(venueId) ? "A London pub" : "A pub";
  }
}
