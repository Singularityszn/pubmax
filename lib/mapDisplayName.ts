import { SITE_HEADLINE } from "@/lib/siteProductCopy";

/**
 * The `/map` document title. A phone that opens the home address is sent to
 * the map, and so is Google's phone crawler, so Google lists this document as
 * the home page. It carries the home headline for that reason.
 */
export const MAP_TITLE = SITE_HEADLINE;

/** The name of a view that no one place owns. */
export const WHOLE_MAP_NAME = "UK and Ireland";

export const NATIONAL_SEARCH_PLACEHOLDER = "Search pubs or towns";

/**
 * What one map is called, decided once. A place arrival names itself, an
 * explicit UK browse is the country, and everything else is the city. The held
 * loading frame and the live map both ask this, so a skeleton can never name a
 * different map from the one it is about to become.
 */
export function resolveMapDisplayName(input: {
  placeName?: string | null;
  ukNationalBrowse?: boolean;
  cityDisplayName: string;
}): string {
  const place = input.placeName?.trim();
  if (place) return place;
  if (input.ukNationalBrowse) return WHOLE_MAP_NAME;
  return input.cityDisplayName;
}

/**
 * The first-visit card's heading. It names the place when the reader stands in
 * it, chose it, or opened an address that names it. Otherwise nobody has said
 * where they want to go.
 */
export function arrivalCardTitle(placeName: string, { readerHere, placeNamed }: {
  readerHere: boolean;
  placeNamed: boolean;
}): string {
  if (placeName === WHOLE_MAP_NAME) return readerHere ? "Near you" : "Where to?";
  return readerHere || placeNamed ? placeName : "Where to?";
}

/** The heading of the pub list. A list of an older view, or of no map, names no place. */
export function pubListHeading(placeName?: string | null): string {
  return placeName && placeName !== WHOLE_MAP_NAME ? `Pubs near ${placeName}` : "Pubs in this view";
}
