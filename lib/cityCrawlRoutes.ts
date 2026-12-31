// The city crawls with a page of their own at /routes/{slug}. A leaf, so /crawls
// can link to a page without reading a price. The page checks the prices.

import type { Route } from "next";

import type { CityId } from "@/lib/cities";

/** A page needs this many stops with a recent listed pint. */
export const CITY_ROUTE_MIN_PRICED_STOPS = 3;

export const CITY_CRAWL_ROUTES = [
  { slug: "manchester-northern-quarter", city: "manchester", crawlId: "northern-quarter-first-night", title: "Manchester pub crawl: Northern Quarter" },
  { slug: "oxford-city-centre", city: "oxford", crawlId: "city-centre-snugs", title: "Oxford pub crawl: city centre" },
  { slug: "oxford-turf-tavern", city: "oxford", crawlId: "freshers-first-night", title: "Oxford pub crawl: from the Turf Tavern" },
] as const satisfies readonly { slug: string; city: CityId; crawlId: string; title: string }[];

export type CityCrawlRoute = (typeof CITY_CRAWL_ROUTES)[number];

export function cityCrawlRoutePath(slug: CityCrawlRoute["slug"]): Route {
  return `/routes/${slug}` as Route;
}

export function cityCrawlRouteFromSlug(slug: string): CityCrawlRoute | null {
  return CITY_CRAWL_ROUTES.find((route) => route.slug === slug) ?? null;
}

export function cityCrawlRouteForCrawl(city: CityId, crawlId: string): CityCrawlRoute | null {
  return CITY_CRAWL_ROUTES.find((route) => route.city === city && route.crawlId === crawlId) ?? null;
}
