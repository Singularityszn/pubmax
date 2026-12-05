/** Closed ids for the shipped Culture Crawl chips. */
export const CULTURE_CRAWL_CHIP_IDS = [
  "gallery-pint",
  "market-kebab",
  "river-historic",
  "sights-quiet",
] as const;
export type CultureCrawlChipId = (typeof CULTURE_CRAWL_CHIP_IDS)[number];

export function isCultureCrawlChipId(value: unknown): value is CultureCrawlChipId {
  return typeof value === "string" && (CULTURE_CRAWL_CHIP_IDS as readonly string[]).includes(value);
}

