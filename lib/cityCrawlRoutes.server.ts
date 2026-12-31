import "server-only";

import type { Route } from "next";

import { getCity } from "@/lib/cities";
import { CITY_ROUTE_MIN_PRICED_STOPS, type CityCrawlRoute } from "@/lib/cityCrawlRoutes";
import { curatedCrawlsForCityAsync } from "@/lib/cityStoryCatalog.async";
import { curatedCrawlMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { buildCrawlRoute, type CrawlRoute } from "@/lib/namedRoutes";
import { loadRegionalPubPints, REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { venueStreetLine } from "@/lib/venueStreetLine";

export async function cityRouteCrawl({ city, crawlId }: CityCrawlRoute): Promise<CuratedCrawl> {
  const crawl = (await curatedCrawlsForCityAsync(city)).find(({ id }) => id === crawlId);
  if (!crawl) throw new Error(`city crawl route: no ${city} crawl ${crawlId}`);
  return crawl;
}

/** The route with each pub's published pint. `open` needs enough recent prices, and only pubs, because the planner takes no bars. */
export async function loadCityCrawlRoute(entry: CityCrawlRoute): Promise<{ route: CrawlRoute; venues: Venue[]; open: boolean }> {
  const [crawl, index, regions] = await Promise.all([
    cityRouteCrawl(entry), readCityVenueIndex(getCity(entry.city)), loadRegionalPubPints(),
  ]);
  const region = regions?.find(({ city }) => city === entry.city);
  if (!index?.size || !region) throw new Error(`city crawl route: ${entry.city} data unavailable`);
  const venues = crawl.venueIds.flatMap((id) => {
    const held = index.get(id);
    if (!held) return [];
    const pin = slimVenueToPin(held.slimVenue);
    return [{ ...pin, address: venueStreetLine({ address: pin.address, name: pin.name, borough: pin.primaryBorough }) }];
  });
  const pints = new Map(region.pubs.map((pub) => [pub.id, pub]));
  const route = buildCrawlRoute(crawl, venues, ({ id }) => {
    const pint = pints.get(id);
    return pint ? {
      priceGbp: pint.priceGbp,
      drinkName: pint.pintName ? formatDrinkTagName(pint.pintName) : "Pint",
      source: pint.publisher?.label ?? null,
      readDay: pint.observedOn,
    } : null;
  }, `${curatedCrawlMapHref(crawl, entry.city)}&plan=1` as Route);
  const firstDay = regionalWindowFirstDay(Date.now(), REGIONAL_PRICE_WINDOW_DAYS);
  const recent = route.stops.filter(({ pint }) => pint?.readDay && pint.readDay >= firstDay);
  const allPubs = venues.length === crawl.venueIds.length && venues.every(isPublicRankablePub);
  return { route, venues, open: allPubs && recent.length >= CITY_ROUTE_MIN_PRICED_STOPS };
}
