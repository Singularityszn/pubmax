import "server-only";

import type { Route } from "next";

import { getCity, type CityId } from "@/lib/cities";
import type { CityCrawlRoute } from "@/lib/cityCrawlRoutes";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { curatedCrawlsForCityAsync } from "@/lib/cityStoryCatalog.async";
import { curatedCrawlMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { buildCrawlRoute, type CrawlRoute } from "@/lib/namedRoutes";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPriceWindow";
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

/** Where the address goes when a stop is lost: the stops left, in the planner. A `crawl` id would bring the lost one back. */
function plannerWithStops(city: CityId, venueIds: readonly string[]): Route {
  if (venueIds.length < 2) return "/crawls";
  return cityAwareMapPath(city, new URLSearchParams({ mode: "build", pubs: venueIds.join(","), plan: "1" }));
}

/** The route with each pub's recent listed pint, or none. `fallback` is set when a stop is no longer a trading pub we hold. */
export async function loadCityCrawlRoute(entry: CityCrawlRoute): Promise<{ route: CrawlRoute; venues: Venue[]; fallback: Route | null }> {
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
  const kept = venues.filter((venue) => isPublicRankablePub(venue) && !isVerifiedClosedVenue(venue.id) && !confirmedPubClosure(venue.id));
  const fallback = kept.length === crawl.venueIds.length ? null : plannerWithStops(entry.city, kept.map(({ id }) => id));
  return { route, venues, fallback };
}
