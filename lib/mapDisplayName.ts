import { SITE_HEADLINE } from "@/lib/siteProductCopy";

/**
 * The `/map` document title. A phone that opens the home address is sent to
 * the map, and so is Google's phone crawler, so Google lists this document as
 * the home page. It carries the home headline for that reason.
 */
export const MAP_TITLE = SITE_HEADLINE;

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
  if (input.ukNationalBrowse) return "UK and Ireland";
  return input.cityDisplayName;
}
