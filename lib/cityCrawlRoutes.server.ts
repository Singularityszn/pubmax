import "server-only";

import type { Route } from "next";

import { getCity } from "@/lib/cities";
import type { CityCrawlRoute } from "@/lib/cityCrawlRoutes";
import { curatedCrawlsForCityAsync } from "@/lib/cityStoryCatalog.async";
import { curatedCrawlMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { buildCrawlRoute, type CrawlRoute } from "@/lib/namedRoutes";
import { loadRegionalPubPints, REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPubPints.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { confirmedPubClosure, isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";
import { venueStreetLine } from "@/lib/venueStreetLine";

export async function cityRouteCrawl({ city, crawlId }: CityCrawlRoute): Promise<CuratedCrawl> {
  const crawl = (await curatedCrawlsForCityAsync(city)).find(({ id }) => id === crawlId);
  if (!crawl) throw new Error(`city crawl route: no ${city} crawl ${crawlId}`);
  return crawl;
}

/** The route with each pub's recent listed pint, or none. `open` means that every stop is a trading pub we hold, because the planner takes nothing else. */
export async function loadCityCrawlRoute(entry: CityCrawlRoute): Promise<{ route: CrawlRoute; venues: Venue[]; open: boolean }> {
  const [crawl, index, regions] = await Promise.all([
    cityRouteCrawl(entry), readCityVenueIndex(getCity(entry.city)), loadRegionalPubPints({ days: REGIONAL_PRICE_WINDOW_DAYS }),
  ]);
  if (!index?.size || !regions) throw new Error(`city crawl route: ${entry.city} data unavailable`);
  const venues = crawl.venueIds.flatMap((id) => {
    const held = index.get(id);
    if (!held) return [];
    const pin = slimVenueToPin(held.slimVenue);
    return [{ ...pin, address: venueStreetLine({ address: pin.address, name: pin.name, borough: pin.primaryBorough }) }];
  });
  const pints = new Map(regions.find(({ city }) => city === entry.city)?.pubs.map((pub) => [pub.id, pub]));
  const route = buildCrawlRoute(crawl, venues, ({ id }) => {
    const pint = pints.get(id);
    return pint ? {
      priceGbp: pint.priceGbp,
      drinkName: pint.pintName ? formatDrinkTagName(pint.pintName) : "Pint",
      source: pint.publisher?.label ?? null,
      readDay: pint.observedOn,
    } : null;
  }, `${curatedCrawlMapHref(crawl, entry.city)}&plan=1` as Route);
  const open = venues.length === crawl.venueIds.length
    && venues.every((venue) => isPublicRankablePub(venue) && !isVerifiedClosedVenue(venue.id) && !confirmedPubClosure(venue.id));
  return { route, venues, open };
}
