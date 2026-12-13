import type { Route } from "next";
import { DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import type { CuratedCrawl } from "@/lib/curatedCrawls";

export function curatedCrawlsForBandIn(bandId: string | null | undefined, crawls: readonly CuratedCrawl[]): CuratedCrawl[] {
  return bandId ? crawls.filter((crawl) => crawl.placeStoryBandId === bandId) : [];
}

export function resolveCrawlHrefCity(cityId: CityId | string | null | undefined, venueIds: readonly string[]): CityId {
  const explicit = parseCityId(cityId);
  if (explicit) return explicit;
  for (const venueId of venueIds) {
    const fromVenue = cityIdFromVenueId(venueId);
    if (fromVenue) return fromVenue;
  }
  return DEFAULT_CITY_ID;
}

export function placeStoryMapHrefIn(
  bandId: string, crawlId: string | undefined, cityId: CityId | string | null | undefined,
  crawls: readonly CuratedCrawl[], fallbackCrawls: readonly CuratedCrawl[] = crawls,
): Route {
  const crawl = crawlId ? crawls.find((item) => item.id === crawlId) ??
    (cityId ? undefined : fallbackCrawls.find((item) => item.id === crawlId)) : undefined;
  if (crawl) {
    const params = new URLSearchParams();
    params.set("mode", "build");
    params.set("pubs", crawl.venueIds.join(","));
    params.set("crawl", crawl.id);
    params.set("band", bandId);
    return cityAwareMapPath(resolveCrawlHrefCity(cityId, crawl.venueIds), params);
  }
  return cityAwareMapPath(cityId, new URLSearchParams({ band: bandId }));
}
