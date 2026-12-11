import type { CityId } from "@/lib/cities";

// The closed night-area slug vocabulary, with no area data behind it.
//
// lib/nightAreas.ts owns the areas themselves: their notes, centres, gates and
// the derived city pack it reads. The analytics allowlist needs only the slugs,
// and it rides the root shell on every route, so importing them from there put
// every area's prose and the city pack JSON in front of every page. This leaf
// is the slugs alone; lib/nightAreas.ts re-exports them, so its callers keep
// one door.

/** London's hand-curated patches. Every other city's areas are derived below. */
export const LONDON_NIGHT_AREA_SLUGS = [
  "clapham", "victoria", "piccadilly-soho", "canary-wharf", "barnes", "chiswick",
  "shoreditch", "camden", "brixton", "bermondsey-london-bridge", "kings-cross", "islington",
  "dalston", "peckham", "greenwich", "hammersmith", "balham", "marylebone", "richmond", "putney",
] as const;
/** A London patch, for the London-only tables (weather points, late food). */
export type LondonNightAreaSlug = (typeof LONDON_NIGHT_AREA_SLUGS)[number];

/**
 * The areas DERIVED for the other cities out of the OpenStreetMap base layer.
 *
 * Written out here rather than read off the JSON because `NightAreaSlug` is a
 * closed union the whole tree narrows against, and a JSON import widens to
 * `string`. `__tests__/cityNightAreas.test.ts` fails when this list and
 * `public/data/night_areas/uk_cities.json` stop naming the same areas, so the
 * builder cannot add one without it landing here too.
 */
export const DERIVED_NIGHT_AREA_SLUGS = [
  "manchester-city-centre",
  "manchester-shaw-heath",
  "manchester-werneth",
  "manchester-portwood",
  "manchester-chorlton-on-medlock",
  "manchester-heaton-norris",
  "birmingham-city-centre",
  "birmingham-vauxhall",
  "birmingham-moseley",
  "birmingham-hockley-port",
  "birmingham-harborne",
  "birmingham-aston",
  "leeds-city-centre",
  "leeds-armley",
  "leeds-hyde-park",
  "leeds-hunslet",
  "leeds-holbeck",
  "leeds-burmantofts",
  "leeds-kirkstall",
  "bristol-city-centre",
  "bristol-montpelier",
  "bristol-hotwells",
  "bristol-bedminster",
  "bristol-barton-hill",
  "bristol-westbury-park",
  "bristol-eastville",
  "bristol-totterdown",
] as const;

export const NIGHT_AREA_SLUGS = [
  ...LONDON_NIGHT_AREA_SLUGS,
  ...DERIVED_NIGHT_AREA_SLUGS,
] as const;
export type NightAreaSlug = (typeof NIGHT_AREA_SLUGS)[number];

export function isNightAreaSlug(value: unknown): value is NightAreaSlug {
  return typeof value === "string" && (NIGHT_AREA_SLUGS as readonly string[]).includes(value);
}

export function nightAreaCityIdForSlug(value: string | null | undefined): CityId | null {
  if (!isNightAreaSlug(value)) return null;
  if ((LONDON_NIGHT_AREA_SLUGS as readonly string[]).includes(value)) return "london";
  return value.slice(0, value.indexOf("-")) as CityId;
}
