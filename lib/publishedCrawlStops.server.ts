import "server-only";

import { CITIES } from "@/lib/cities";
import { curatedCrawlsForCityAsync } from "@/lib/cityStoryCatalog.async";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { loadHeritageCrawls } from "@/lib/heritageCrawls";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { LngLat } from "@/lib/walkRoute";

/** The open stops of every crawl we publish, in order. A crawl with its own stored walk is left out. */
export async function publishedCrawlStops(): Promise<{ id: string; stops: LngLat[] }[]> {
  const cities = await Promise.all(Object.values(CITIES).map(async ({ id }) =>
    (await curatedCrawlsForCityAsync(id)).map((crawl) => [id, crawl] as const)));
  const crawls: (readonly [string, CuratedCrawl])[] = [
    ...cities.flat(),
    ...(await loadHeritageCrawls()).map((crawl) => ["heritage", crawl] as const),
  ];
  const located = await Promise.all(crawls.filter(([, crawl]) => !crawl.walk).map(async ([group, crawl]) => {
    const found = await Promise.all(crawl.venueIds.filter((id) => !isVerifiedClosedVenue(id)).map(lookupCanonicalVenue));
    return {
      id: `${group}-${crawl.id}`,
      stops: found.flatMap((entry): LngLat[] => entry.status === "found" ? [[entry.venue.lng, entry.venue.lat]] : []),
    };
  }));
  return located.filter(({ stops }) => stops.length > 1);
}
