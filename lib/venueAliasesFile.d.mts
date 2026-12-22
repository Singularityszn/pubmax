export const CITY_VENUE_ALIASES_FILE: string;
export const UK_BASE_VENUE_ALIASES_FILE: string;
export const UK_BASE_JOINED_IDS_FILE: string;
export const VENUE_ALIAS_FILES: string[];
export const VENUE_ALIASES_TRACING_INCLUDES: string[];
export function flattenVenueAliasChains(pairs: Iterable<readonly [string, string]>): Map<string, string>;
